"use strict";

/**
 * Black-box acceptance & regression test suite for Milestone 2 (Activity Audit Log — R2):
 * 1. Structured audit recording & before/after capture across all mutations + no double-recording
 * 2. Bulk compactness & cache size guard (<= 3000 entries & <= 350,000 serialized bytes)
 * 3. Query API (/api/admin/audit) lock-free execution, filtering, pagination & 6-role RBAC scoping + /api/admin/state last 100
 * 4. Concurrent / multi-manager edit detection & composite key isolation (no false collision across periods or targetTypes)
 * 5. Index.html audit() UI wiring, GAS safety & tests/server.js /api/admin/audit HTTP round-trip
 *
 * Zero external npm dependencies (Node built-ins only).
 * Usage: node tests/module2-audit.test.js
 */

const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");
const vm = require("vm");

const ROOT_DIR = path.resolve(__dirname, "..");
const MA_JS_PATH = path.join(ROOT_DIR, "Mã.js");
const INDEX_HTML_PATH = path.join(ROOT_DIR, "Index.html");
const SERVER_JS_PATH = path.join(ROOT_DIR, "tests", "server.js");

function makeCredential(password) {
  const salt = crypto.createHash("sha256").update("salt:" + password).digest("hex");
  const proof = crypto.createHash("sha256").update("proof:" + password + ":" + salt).digest("hex");
  return { salt, iterations: 600000, proof };
}

function deriveProof(password, salt) {
  return crypto.createHash("sha256").update("proof:" + password + ":" + salt).digest("hex");
}

function extractScriptBlocks(html) {
  const blocks = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] || "";
    const idM = /\bid\s*=\s*["']([^"']+)["']/i.exec(attrs);
    blocks.push({ id: idM ? idM[1] : null, attrs, code: m[2], index: m.index });
  }
  return blocks;
}

function sliceFn(code, fnName) {
  const startRe = new RegExp(`(?:async\\s+)?function\\s+${fnName}\\s*\\(`);
  const m = startRe.exec(code);
  if (!m) throw new Error("Function not found: " + fnName);
  let i = code.indexOf("{", m.index);
  let depth = 0, inStr = null, esc = false;
  for (; i < code.length; i++) {
    const ch = code[i];
    if (esc) { esc = false; continue; }
    if (inStr) {
      if (ch === "\\") esc = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") { inStr = ch; continue; }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return code.slice(m.index, i + 1);
    }
  }
  throw new Error("Unclosed function: " + fnName);
}

function createM2Sandbox() {
  const maCode = fs.readFileSync(MA_JS_PATH, "utf8");
  const scriptProps = new Map();
  const scriptCache = new Map();
  const books = new Map();
  let bookSeq = 1;
  let scriptLockBusy = false;

  function makeSheet(name) {
    let data = [[""]];
    return {
      getSheetId: () => 1,
      getName: () => name,
      setName: (n) => { name = n; },
      isSheetHidden: () => false,
      hideSheet: () => {},
      getLastRow: () => data.length,
      getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 0),
      getFrozenRows: () => 1,
      getDataRange: () => ({ getValues: () => data.map((r) => r.slice()) }),
      getMaxRows: () => Math.max(data.length, 100),
      insertRowsAfter: (_after, count) => {
        for (let i = 0; i < count; i++) data.push(["", ""]);
      },
      getRange: (r1, c1, nr, nc) => ({
        getValues: () => {
          const out = [];
          for (let i = 0; i < nr; i++) {
            const row = data[r1 - 1 + i] || [];
            const line = [];
            for (let j = 0; j < nc; j++) line.push(row[c1 - 1 + j] ?? "");
            out.push(line);
          }
          return out;
        },
        setValues: (vals) => {
          for (let i = 0; i < vals.length; i++) {
            const rIdx = r1 - 1 + i;
            while (data.length <= rIdx) data.push([]);
            for (let j = 0; j < vals[i].length; j++) {
              data[rIdx][c1 - 1 + j] = vals[i][j];
            }
          }
        },
      }),
    };
  }

  function makeBook(title) {
    const id = "book-" + bookSeq++;
    const sheets = [makeSheet("Sheet1")];
    const bk = {
      getId: () => id,
      getName: () => title,
      getSheets: () => sheets,
      getSheetByName: (n) => sheets.find((s) => s.getName() === n) || null,
      insertSheet: (n) => {
        const sh = makeSheet(n);
        sheets.push(sh);
        return sh;
      },
    };
    books.set(id, bk);
    return bk;
  }

  const sandbox = {
    console,
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    RegExp,
    Error,
    TypeError,
    JSON,
    Promise,
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (scriptProps.has(k) ? scriptProps.get(k) : null),
        setProperty: (k, v) => { scriptProps.set(k, String(v)); },
        deleteProperty: (k) => { scriptProps.delete(k); },
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (scriptCache.has(k) ? scriptCache.get(k) : null),
        put: (k, v) => { scriptCache.set(k, String(v)); },
        remove: (k) => { scriptCache.delete(k); },
        putAll: (obj) => { Object.keys(obj).forEach((k) => scriptCache.set(k, String(obj[k]))); },
        getAll: (keys) => {
          const out = {};
          keys.forEach((k) => { if (scriptCache.has(k)) out[k] = scriptCache.get(k); });
          return out;
        },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => !scriptLockBusy,
        releaseLock: () => {},
        hasLock: () => !scriptLockBusy,
      }),
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: "SHA_256" },
      Charset: { UTF_8: "UTF_8" },
      computeDigest: (_alg, str) => Array.from(crypto.createHash("sha256").update(String(str), "utf8").digest()),
      getUuid: () => crypto.randomUUID(),
      base64Encode: (str) => Buffer.from(String(str), "utf8").toString("base64"),
      base64Decode: (b64) => Buffer.from(String(b64), "base64"),
      newBlob: (bytes) => ({ getDataAsString: () => Buffer.from(bytes).toString("utf8") }),
    },
    SpreadsheetApp: {
      create: (title) => makeBook(title),
      openById: (id) => books.get(id) || null,
      flush: () => {},
    },
    DriveApp: { getFilesByName: () => ({ hasNext: () => false }) },
    Session: {
      getActiveUser: () => ({ getEmail: () => "trungdf555@gmail.com" }),
      getEffectiveUser: () => ({ getEmail: () => "trungdf555@gmail.com" }),
    },
    ScriptApp: {
      getScriptId: () => "dq-test-script",
      getService: () => ({ getUrl: () => "https://script.google.com/macros/s/test/exec" }),
      getProjectTriggers: () => [],
    },
    HtmlService: {
      createHtmlOutputFromFile: () => ({ setTitle: () => ({ addMetaTag: () => ({ setXFrameOptionsMode: () => ({}) }) }), getContent: () => "" }),
      createTemplateFromFile: () => ({ getRawContent: () => "" }),
      XFrameOptionsMode: { ALLOWALL: "ALLOWALL" },
    },
    ContentService: {
      createTextOutput: (t) => ({ setMimeType: () => t }),
      MimeType: { JSON: "JSON" },
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(maCode, sandbox, { filename: "Mã.js" });

  return {
    sandbox,
    DQWEB: vm.runInContext("DQWEB", sandbox),
    scriptProps,
    scriptCache,
    books,
    setBusy: (v) => { scriptLockBusy = !!v; },
  };
}

function loginAs(DQWEB, id, password) {
  const ch = DQWEB.call("/api/challenge", { id }, "");
  const proof = deriveProof(password, ch.salt);
  return DQWEB.call("/api/login", { id, proof }, "").token;
}

function seedM2World(DQWEB) {
  DQWEB.call("/api/setup", { id: "owner_root", name: "Chủ đầu tư Gốc", credential: makeCredential("owner-pass-1") }, "");
  const ownerToken = loginAs(DQWEB, "owner_root", "owner-pass-1");

  // Import 2026-10 & 2026-11 for NVK and 2026-11 for LVT
  DQWEB.call("/api/admin/import", {
    version: 1,
    source: "dongque-chamcong",
    branch: "NVK",
    period: "2026-10",
    replace: true,
    detail: [
      { "ID Người": "101", "Tên": "NVK Bếp 101", "Ngày": "05/10/2026", "Giờ thường": 9, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 9, "Loại ca": "Bếp" },
      { "ID Người": "102", "Tên": "NVK Ngoài 102", "Ngày": "05/10/2026", "Giờ thường": 8, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 8, "Loại ca": "PV" },
    ],
  }, ownerToken);

  DQWEB.call("/api/admin/import", {
    version: 1,
    source: "dongque-chamcong",
    branch: "NVK",
    period: "2026-11",
    replace: true,
    detail: [
      { "ID Người": "101", "Tên": "NVK Bếp 101", "Ngày": "05/11/2026", "Giờ thường": 9, "Giờ OT": 1, "Giờ tính công (đã gồm OT)": 10, "Loại ca": "Bếp" },
      { "ID Người": "102", "Tên": "NVK Ngoài 102", "Ngày": "05/11/2026", "Giờ thường": 8, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 8, "Loại ca": "PV" },
      { "ID Người": "103", "Tên": "NVK Ngoài 103", "Ngày": "05/11/2026", "Giờ thường": 6, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 6, "Loại ca": "PV" },
    ],
  }, ownerToken);

  DQWEB.call("/api/admin/import", {
    version: 1,
    source: "dongque-chamcong",
    branch: "LVT",
    period: "2026-11",
    replace: true,
    detail: [
      { "ID Người": "201", "Tên": "LVT Bếp 201", "Ngày": "05/11/2026", "Giờ thường": 9, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 9, "Loại ca": "Bếp" },
      { "ID Người": "202", "Tên": "LVT Ngoài 202", "Ngày": "05/11/2026", "Giờ thường": 8, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 8, "Loại ca": "PV" },
    ],
  }, ownerToken);

  DQWEB.call("/api/admin/employee-group", { key: "NVK|101", team: "inside", employment: "FT" }, ownerToken);
  DQWEB.call("/api/admin/employee-group", { key: "NVK|102", team: "outside", employment: "PT" }, ownerToken);
  DQWEB.call("/api/admin/employee-group", { key: "NVK|103", team: "outside", employment: "PT" }, ownerToken);
  DQWEB.call("/api/admin/employee-group", { key: "LVT|201", team: "inside", employment: "FT" }, ownerToken);
  DQWEB.call("/api/admin/employee-group", { key: "LVT|202", team: "outside", employment: "PT" }, ownerToken);

  for (const [per, br, empId, type, rate, hpd] of [
    ["2026-10", "NVK", "101", "monthly", 7500000, 9],
    ["2026-10", "NVK", "102", "hourly", 25000, 0],
    ["2026-11", "NVK", "101", "monthly", 7500000, 9],
    ["2026-11", "NVK", "102", "hourly", 25000, 0],
    ["2026-11", "NVK", "103", "hourly", 26000, 0],
    ["2026-11", "LVT", "201", "monthly", 7500000, 9],
    ["2026-11", "LVT", "202", "hourly", 25000, 0],
  ]) {
    DQWEB.call("/api/admin/terms", {
      branch: br, period: per, employeeId: empId,
      terms: { type, rate, hoursPerDay: hpd, otRate: type === "hourly" ? rate : null, allowance: 0, advance: 0, adjustment: 0 },
    }, ownerToken);
  }

  const mkUser = (payload, pass) => {
    DQWEB.call("/api/admin/users", { ...payload, credential: makeCredential(pass) }, ownerToken);
    return loginAs(DQWEB, payload.id || `${payload.branch}-${payload.employeeId}`, pass);
  };

  const gmToken = mkUser({ id: "gm_user", name: "Tổng quản lý", roleKey: "tong_quan_ly" }, "gm-pass-1");
  const bmNvkToken = mkUser({ id: "bm_nvk", name: "QL CN NVK", roleKey: "quan_ly_chi_nhanh", branches: ["NVK"] }, "bm-pass-1");
  const accNvkToken = mkUser({ id: "acc_nvk", name: "Kế toán NVK", roleKey: "ke_toan", branches: ["NVK"] }, "acc-pass-1");
  const deptInNvkToken = mkUser({ id: "dept_in_nvk", name: "QL Bếp NVK", roleKey: "quan_ly_bo_phan", branches: ["NVK"], teamScope: "inside" }, "dept-in-1");
  const deptOutNvkToken = mkUser({ id: "dept_out_nvk", name: "QL Ngoài NVK", roleKey: "quan_ly_bo_phan", branches: ["NVK"], teamScope: "outside" }, "dept-out-1");
  const empNvkToken = mkUser({ branch: "NVK", employeeId: "102", name: "NVK Ngoài 102" }, "emp-pass-1");

  return { ownerToken, gmToken, bmNvkToken, accNvkToken, deptInNvkToken, deptOutNvkToken, empNvkToken };
}

function assertStructuredAuditShape(entry, label) {
  assert.ok(entry && typeof entry === "object", `${label}: missing audit entry`);
  assert.ok(typeof entry.id === "string" && entry.id.length > 0, `${label}: missing entry.id`);
  assert.ok(typeof entry.at === "string" && /^\d{4}-\d{2}-\d{2}T/.test(entry.at), `${label}: invalid entry.at (${entry.at})`);
  assert.ok(typeof entry.actor === "string" && entry.actor.length > 0, `${label}: missing entry.actor`);
  assert.ok(typeof entry.actorName === "string" && entry.actorName.length > 0, `${label}: missing entry.actorName`);
  assert.ok(typeof entry.role === "string" && entry.role.length > 0, `${label}: missing entry.role`);
  assert.ok(typeof entry.roleLabel === "string" && entry.roleLabel.length > 0, `${label}: missing entry.roleLabel`);
  assert.ok(typeof entry.branch === "string" && entry.branch.length > 0, `${label}: missing entry.branch`);
  assert.strictEqual(typeof entry.team, "string", `${label}: entry.team must be string`);
  assert.ok(typeof entry.action === "string" && entry.action.length > 0, `${label}: missing entry.action`);
  assert.ok(typeof entry.targetType === "string" && entry.targetType.length > 0, `${label}: missing entry.targetType`);
  assert.ok("targetId" in entry, `${label}: missing targetId key`);
  assert.ok("employeeKey" in entry, `${label}: missing employeeKey key`);
  assert.ok("period" in entry, `${label}: missing period key`);
  assert.ok("beforeData" in entry, `${label}: missing beforeData key`);
  assert.ok("afterData" in entry, `${label}: missing afterData key`);
  assert.ok(typeof entry.summary === "string" && entry.summary.length > 0, `${label}: missing entry.summary`);
  assert.strictEqual(typeof entry.confirmed, "boolean", `${label}: entry.confirmed must be boolean`);
}

async function run() {
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    const t0 = Date.now();
    try {
      await fn();
      console.log(`  PASS  ${name} (${Date.now() - t0} ms)`);
      passed++;
    } catch (e) {
      console.error(`  FAIL  ${name}:`, e && e.stack ? e.stack : e);
      failed++;
    }
  }

  console.log("=== ĐỒNG QUÊ Milestone 2 Activity Audit Log Acceptance Suite ===");

  // -------------------------------------------------------------------------
  // 1. Structured Audit Recording, Before/After Capture & No Double-Recording
  // -------------------------------------------------------------------------
  await test("2.1 Structured audit capture (beforeData/afterData/actor/role/branch/team/confirmed) across all mutations & no double-recording", async () => {
    const ctx = createM2Sandbox();
    const { DQWEB } = ctx;
    const tokens = seedM2World(DQWEB);

    const getAudit = () => DQWEB.call("/api/admin/backup", {}, tokens.ownerToken).audit;

    // 1) attendance-edit
    let nBefore = getAudit().length;
    DQWEB.call("/api/admin/attendance-edit", {
      branch: "NVK", period: "2026-11", employeeId: "102", date: "2026-11-05", regular: 7, ot: 1,
      note: "Sửa giờ công test", confirmed: true,
    }, tokens.deptOutNvkToken);
    let a = getAudit();
    assert.strictEqual(a.length, nBefore + 1, "attendance-edit must append exactly 1 audit entry");
    let last = a[a.length - 1];
    assertStructuredAuditShape(last, "attendance-edit");
    assert.strictEqual(last.actor, "dept_out_nvk");
    assert.strictEqual(last.role, "quan_ly_bo_phan");
    assert.strictEqual(last.branch, "NVK");
    assert.strictEqual(last.team, "outside");
    assert.strictEqual(last.employeeKey, "NVK|102");
    assert.strictEqual(last.period, "2026-11");
    assert.strictEqual(last.confirmed, true);
    assert.ok(last.beforeData && last.afterData, "attendance-edit must capture beforeData and afterData");

    // 2) terms
    nBefore = a.length;
    DQWEB.call("/api/admin/terms", {
      branch: "NVK", period: "2026-11", employeeId: "102",
      terms: { type: "hourly", rate: 28000, hoursPerDay: 0, otRate: 28000, allowance: 50000, advance: 0, adjustment: 0 },
      confirmed: true,
    }, tokens.bmNvkToken);
    a = getAudit();
    assert.strictEqual(a.length, nBefore + 1);
    last = a[a.length - 1];
    assertStructuredAuditShape(last, "terms");
    assert.strictEqual(last.actor, "bm_nvk");
    assert.strictEqual(last.branch, "NVK");
    assert.strictEqual(last.employeeKey, "NVK|102");
    assert.strictEqual(last.period, "2026-11");
    assert.strictEqual(last.beforeData.rate, 25000);
    assert.strictEqual(last.afterData.rate, 28000);

    // 3) publish
    nBefore = a.length;
    DQWEB.call("/api/admin/publish", {
      branch: "NVK", period: "2026-11", publish: true, ackWarnings: true, confirmed: true,
    }, tokens.bmNvkToken);
    a = getAudit();
    assert.strictEqual(a.length, nBefore + 1);
    last = a[a.length - 1];
    assertStructuredAuditShape(last, "publish");
    assert.strictEqual(last.beforeData.published, false);
    assert.strictEqual(last.afterData.published, true);
    assert.strictEqual(last.branch, "NVK");
    assert.strictEqual(last.period, "2026-11");

    // 4) payment + idempotent retry (NO double-recording & NO audit on duplicate!)
    nBefore = a.length;
    const payRes = DQWEB.call("/api/admin/payment", {
      branch: "NVK", period: "2026-11", employeeId: "102", amount: 50000,
      date: "2026-11-10", note: "Trả lương đợt 1", operationId: "op_m2_single_1", confirmed: true,
    }, tokens.accNvkToken);
    a = getAudit();
    assert.strictEqual(a.length, nBefore + 1, "payment must record EXACTLY 1 audit entry (no double-record in dispatch + workflowAction)");
    last = a[a.length - 1];
    assertStructuredAuditShape(last, "payment");
    assert.strictEqual(last.actor, "acc_nvk");
    assert.strictEqual(last.branch, "NVK");
    assert.strictEqual(last.employeeKey, "NVK|102");
    assert.strictEqual(last.period, "2026-11");

    // Duplicate retry must be a no-op in audit
    const dupRes = DQWEB.call("/api/admin/payment", {
      branch: "NVK", period: "2026-11", employeeId: "102", amount: 50000,
      date: "2026-11-10", note: "Trả lương đợt 1", operationId: "op_m2_single_1", confirmed: true,
    }, tokens.accNvkToken);
    assert.strictEqual(dupRes.duplicate, true);
    assert.strictEqual(getAudit().length, nBefore + 1, "Duplicate idempotent payment retry MUST NOT add an audit entry");

    // 5) payment-void (exactly 1 audit entry, with reason + before/after)
    nBefore = getAudit().length;
    DQWEB.call("/api/admin/payment-void", {
      id: payRes.id, reason: "Nhập nhầm số tiền", confirmed: true,
    }, tokens.accNvkToken);
    a = getAudit();
    assert.strictEqual(a.length, nBefore + 1, "payment-void must record exactly 1 audit entry");
    last = a[a.length - 1];
    assertStructuredAuditShape(last, "payment-void");
    assert.ok(last.reason.includes("Nhập nhầm") || last.afterData?.voided === true);

    // 6) payments-bulk (exactly 1 audit entry)
    nBefore = getAudit().length;
    DQWEB.call("/api/admin/payments-bulk", {
      date: "2026-11-11",
      note: "Thanh toán hàng loạt NVK",
      confirmed: true,
      items: [
        { branch: "NVK", employeeId: "102", period: "2026-11", amount: 40000, operationId: "op_m2_bulk_1" },
        { branch: "NVK", employeeId: "103", period: "2026-11", amount: 30000, operationId: "op_m2_bulk_2" },
      ],
    }, tokens.accNvkToken);
    a = getAudit();
    assert.strictEqual(a.length, nBefore + 1, "payments-bulk must record exactly 1 audit entry");
    assertStructuredAuditShape(a[a.length - 1], "payments-bulk");

    // 7) employee request + admin request response (no double-record)
    nBefore = getAudit().length;
    const reqCreate = DQWEB.call("/api/requests", {
      period: "2026-11", kind: "attendance", target: "2026-11-05", reason: "Kiểm tra lại giờ ngày 05",
    }, tokens.empNvkToken);
    a = getAudit();
    assert.strictEqual(a.length, nBefore + 1, "/api/requests must record exactly 1 audit entry");
    assertStructuredAuditShape(a[a.length - 1], "requests");

    nBefore = a.length;
    DQWEB.call("/api/admin/request", {
      id: reqCreate.id, status: "resolved", reply: "Đã kiểm tra và cập nhật",
    }, tokens.bmNvkToken);
    a = getAudit();
    assert.strictEqual(a.length, nBefore + 1, "/api/admin/request must record exactly 1 audit entry");
    assertStructuredAuditShape(a[a.length - 1], "admin-request");

    // 8) lock + reopen
    nBefore = a.length;
    DQWEB.call("/api/admin/lock", {
      branch: "NVK", period: "2026-11", locked: true, reason: "Chốt kỳ T11", confirmed: true,
    }, tokens.accNvkToken);
    a = getAudit();
    assert.strictEqual(a.length, nBefore + 1);
    last = a[a.length - 1];
    assertStructuredAuditShape(last, "lock");
    assert.strictEqual(last.beforeData.locked, false);
    assert.strictEqual(last.afterData.locked, true);

    nBefore = a.length;
    DQWEB.call("/api/admin/lock", {
      branch: "NVK", period: "2026-11", locked: false, reason: "Mở lại chỉnh sửa", confirmed: true,
    }, tokens.accNvkToken);
    a = getAudit();
    assert.strictEqual(a.length, nBefore + 1);
    assert.strictEqual(a[a.length - 1].beforeData.locked, true);
    assert.strictEqual(a[a.length - 1].afterData.locked, false);

    // 9) retention-opening & retention-refund
    nBefore = a.length;
    DQWEB.call("/api/admin/retention-opening", {
      branch: "NVK", employeeId: "101", period: "2026-11", heldSalary: 500000, tetReserve: 200000, note: "Đầu kỳ", confirmed: true,
    }, tokens.accNvkToken);
    a = getAudit();
    assert.strictEqual(a.length, nBefore + 1);
    assertStructuredAuditShape(a[a.length - 1], "retention-opening");
    assert.strictEqual(a[a.length - 1].employeeKey, "NVK|101");

    nBefore = a.length;
    DQWEB.call("/api/admin/retention-refund", {
      branch: "NVK", employeeId: "101", period: "2026-11", heldSalary: 100000, tetReserve: 0, note: "Hoàn một phần", confirmed: true,
    }, tokens.accNvkToken);
    a = getAudit();
    assert.strictEqual(a.length, nBefore + 1);
    assertStructuredAuditShape(a[a.length - 1], "retention-refund");

    // 10) employee-group, merge-employee, delete-employee, update-user, role
    nBefore = a.length;
    DQWEB.call("/api/admin/employee-group", { key: "LVT|202", team: "outside", employment: "PT" }, tokens.ownerToken);
    a = getAudit();
    assert.strictEqual(a.length, nBefore + 1);
    assertStructuredAuditShape(a[a.length - 1], "employee-group");

    DQWEB.call("/api/admin/import", {
      version: 1, source: "dongque-chamcong", branch: "LVT", period: "2026-10", replace: true,
      detail: [
        { "ID Người": "LVT_DUP", "Tên": "LVT Ngoài 202", "Ngày": "06/10/2026", "Giờ thường": 5, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 5 },
      ],
    }, tokens.ownerToken);
    nBefore = getAudit().length;
    DQWEB.call("/api/admin/merge-employee", {
      sourceKey: "LVT|LVT_DUP", targetKey: "LVT|202", displayName: "LVT Ngoài 202", strategy: "prefer_target",
    }, tokens.ownerToken);
    a = getAudit();
    assert.strictEqual(a.length, nBefore + 1);
    assertStructuredAuditShape(a[a.length - 1], "merge-employee");

    nBefore = a.length;
    DQWEB.call("/api/admin/delete-employee", { key: "NVK|103", confirmed: true }, tokens.ownerToken);
    a = getAudit();
    assert.strictEqual(a.length, nBefore + 1);
    assertStructuredAuditShape(a[a.length - 1], "delete-employee");

    nBefore = a.length;
    DQWEB.call("/api/admin/update-user", { id: "bm_nvk", name: "QL CN NVK Updated" }, tokens.ownerToken);
    a = getAudit();
    assert.strictEqual(a.length, nBefore + 1);
    assertStructuredAuditShape(a[a.length - 1], "update-user");

    nBefore = a.length;
    DQWEB.call("/api/admin/role", { id: "bm_nvk", roleKey: "quan_ly_chi_nhanh", branches: ["NVK"] }, tokens.ownerToken);
    a = getAudit();
    assert.strictEqual(a.length, nBefore + 1);
    assertStructuredAuditShape(a[a.length - 1], "role");
  });

  // -------------------------------------------------------------------------
  // 2. Bulk Compactness & Cache Size Guard
  // -------------------------------------------------------------------------
  await test("2.2 Bulk operations store compact summary beforeData/afterData & audit array obeys 3000-entry and 350KB size guard", async () => {
    const ctx = createM2Sandbox();
    const { DQWEB, books, scriptProps, scriptCache } = ctx;
    const tokens = seedM2World(DQWEB);

    // Large import (30 rows) + salary-sheet import (10 rows) + restore-backup
    const detail30 = Array.from({ length: 30 }, (_, i) => ({
      "ID Người": "901",
      "Tên": "Bulk Perf 901",
      "Ngày": `${String(i + 1).padStart(2, "0")}/11/2026`,
      "Giờ thường": 8,
      "Giờ OT": 0,
      "Giờ tính công (đã gồm OT)": 8,
    }));
    DQWEB.call("/api/admin/import", {
      version: 1, source: "dongque-chamcong", branch: "CLT", period: "2026-11", replace: true, detail: detail30,
    }, tokens.ownerToken);

    const salaryRows = Array.from({ length: 10 }, (_, i) => ({
      id: String(910 + i),
      name: "Bulk Salary " + i,
      type: "hourly",
      rate: 25000,
      team: "outside",
      employment: "PT",
    }));
    DQWEB.call("/api/admin/import-salary-sheet", {
      branch: "CLT", period: "2026-11", applyToTerms: true, importAttendance: false, rows: salaryRows,
    }, tokens.ownerToken);

    const backupSnap = DQWEB.call("/api/admin/backup", {}, tokens.ownerToken);
    DQWEB.call("/api/admin/restore-backup", {
      backup: { batches: {}, terms: {}, salaryProfiles: { "CLT|998": { key: "CLT|998", branch: "CLT", name: "Restored 998", type: "hourly", rate: 25000 } } },
      overwrite: false,
      confirmed: true,
    }, tokens.ownerToken);

    const auditAfterBulk = DQWEB.call("/api/admin/backup", {}, tokens.ownerToken).audit;
    const bulkEntries = auditAfterBulk.slice(-3);
    for (const entry of bulkEntries) {
      assertStructuredAuditShape(entry, entry.action);
      const serialized = JSON.stringify(entry);
      assert.ok(serialized.length < 5000, `Bulk audit entry ${entry.action} too large (${serialized.length} bytes)`);
      assert.strictEqual(Array.isArray(entry.afterData?.rows), false, `${entry.action} must NOT embed raw rows array in afterData`);
      assert.strictEqual(!!entry.afterData?.backup, false, `${entry.action} must NOT embed raw backup in afterData`);
    }

    // Seed Storage with 3050 entries & verify >3000 cap trims oldest cleanly on next mutation
    const dbObj = DQWEB.call("/api/admin/backup", {}, tokens.ownerToken);
    const padAudit = Array.from({ length: 3050 }, (_, idx) => ({
      id: "aud_old_" + idx,
      at: "2026-11-01T00:00:00.000Z",
      actor: "owner_root",
      actorName: "Chủ đầu tư Gốc",
      role: "chu_dau_tu",
      roleLabel: "Chủ đầu tư",
      branch: "NVK",
      team: "",
      action: "terms",
      targetType: "terms",
      targetId: "2026-11|NVK|101",
      employeeKey: "NVK|101",
      period: "2026-11",
      beforeData: null,
      afterData: { idx },
      summary: "Old #" + idx,
      confirmed: true,
      detail: "Old #" + idx,
    }));
    dbObj.audit = padAudit;

    const dbId = scriptProps.get("DQ_DATABASE");
    const book = books.get(dbId);
    const sh = book.getSheetByName("Storage");
    const b64 = Buffer.from(JSON.stringify(dbObj), "utf8").toString("base64");
    const parts = b64.match(/[\s\S]{1,40000}/g) || [];
    const hash = Array.from(crypto.createHash("sha256").update(b64, "utf8").digest())
      .map((b) => (b < 0 ? b + 256 : b).toString(16).padStart(2, "0")).join("");
    // Invalidate DB cache rev so load() reads the seeded Storage rows directly (keep session_* in scriptCache)
    scriptProps.delete("DQ_DB_CACHE_REV");
    sh.getRange(1, 1, parts.length + 1, 2).setValues([[parts.length, hash], ...parts.map((p) => [p, ""])]);

    // Perform one mutation -> dqRecordAudit_ must cap at <= 3000
    DQWEB.call("/api/admin/employee-group", { key: "NVK|102", team: "outside", employment: "PT" }, tokens.ownerToken);
    const trimmedCountAudit = DQWEB.call("/api/admin/backup", {}, tokens.ownerToken).audit;
    assert.ok(trimmedCountAudit.length <= 3000, `Expected audit.length <= 3000, got ${trimmedCountAudit.length}`);
    assert.strictEqual(trimmedCountAudit[trimmedCountAudit.length - 1].action, "employee-group", "Newest entry must be preserved after trim");

    // Seed >350,000 bytes (500 entries x ~900 bytes = ~450KB) & verify byte budget trim
    const dbByteObj = DQWEB.call("/api/admin/backup", {}, tokens.ownerToken);
    const bigPad = "X".repeat(700);
    dbByteObj.audit = Array.from({ length: 500 }, (_, idx) => ({
      id: "aud_big_" + idx,
      at: "2026-11-01T00:00:00.000Z",
      actor: "owner_root",
      actorName: "Chủ đầu tư Gốc",
      role: "chu_dau_tu",
      roleLabel: "Chủ đầu tư",
      branch: "NVK",
      team: "",
      action: "terms",
      targetType: "terms",
      targetId: "2026-11|NVK|101",
      employeeKey: "NVK|101",
      period: "2026-11",
      beforeData: { pad: bigPad },
      afterData: { idx },
      summary: "Big #" + idx,
      confirmed: true,
      detail: "Big #" + idx,
    }));
    const b64Byte = Buffer.from(JSON.stringify(dbByteObj), "utf8").toString("base64");
    const partsByte = b64Byte.match(/[\s\S]{1,40000}/g) || [];
    const hashByte = Array.from(crypto.createHash("sha256").update(b64Byte, "utf8").digest())
      .map((b) => (b < 0 ? b + 256 : b).toString(16).padStart(2, "0")).join("");
    scriptProps.delete("DQ_DB_CACHE_REV");
    sh.getRange(1, 1, partsByte.length + 1, 2).setValues([[partsByte.length, hashByte], ...partsByte.map((p) => [p, ""])]);

    DQWEB.call("/api/admin/employee-group", { key: "NVK|101", team: "inside", employment: "FT" }, tokens.ownerToken);
    const trimmedByteAudit = DQWEB.call("/api/admin/backup", {}, tokens.ownerToken).audit;
    const totalAuditBytes = JSON.stringify(trimmedByteAudit).length;
    assert.ok(totalAuditBytes <= 350000, `Expected serialized audit <= 350000 bytes, got ${totalAuditBytes}`);
    assert.strictEqual(trimmedByteAudit[trimmedByteAudit.length - 1].action, "employee-group", "Newest entry must survive byte-budget trim");
  });

  // -------------------------------------------------------------------------
  // 3. Query API (/api/admin/audit), Filtering, Lock-Free & RBAC Scoping
  // -------------------------------------------------------------------------
  await test("2.3 /api/admin/audit (lock-free) filtering, pagination, RBAC scoping & /api/admin/state scoped last 100", async () => {
    const ctx = createM2Sandbox();
    const { DQWEB } = ctx;
    const tokens = seedM2World(DQWEB);

    // Create distinct auditable events across NVK (inside/outside) & LVT (inside/outside)
    DQWEB.call("/api/admin/attendance-edit", {
      branch: "NVK", period: "2026-11", employeeId: "101", date: "2026-11-05", regular: 8, note: "Audit inside NVK", confirmed: true,
    }, tokens.deptInNvkToken);
    DQWEB.call("/api/admin/attendance-edit", {
      branch: "NVK", period: "2026-11", employeeId: "102", date: "2026-11-05", regular: 7, note: "Audit outside NVK", confirmed: true,
    }, tokens.deptOutNvkToken);
    DQWEB.call("/api/admin/attendance-edit", {
      branch: "LVT", period: "2026-11", employeeId: "201", date: "2026-11-05", regular: 8, note: "Audit inside LVT", confirmed: true,
    }, tokens.gmToken);
    DQWEB.call("/api/admin/terms", {
      branch: "LVT", period: "2026-11", employeeId: "202",
      terms: { type: "hourly", rate: 27000, hoursPerDay: 0, otRate: 27000, allowance: 0, advance: 0, adjustment: 0 },
      confirmed: true,
    }, tokens.ownerToken);

    // Lock-free execution under busy ScriptLock
    ctx.setBusy(true);
    const allRes = DQWEB.call("/api/admin/audit", { page: 1, pageSize: 50 }, tokens.ownerToken);
    ctx.setBusy(false);

    assert.strictEqual(allRes.ok, true);
    assert.ok(allRes.total >= 4);
    assert.ok(Array.isArray(allRes.items) && allRes.items.length > 0);
    assert.ok(allRes.facets && Array.isArray(allRes.facets.actions) && Array.isArray(allRes.facets.actors) && Array.isArray(allRes.facets.branches));

    // Pagination check
    const p1 = DQWEB.call("/api/admin/audit", { page: 1, pageSize: 2 }, tokens.ownerToken);
    const p2 = DQWEB.call("/api/admin/audit", { page: 2, pageSize: 2 }, tokens.ownerToken);
    assert.strictEqual(p1.items.length, 2);
    assert.strictEqual(p2.items.length, 2);
    assert.notStrictEqual(p1.items[0].id, p2.items[0].id, "Page 1 and Page 2 must return distinct entries");

    // Filters: branch, actor, employee, action, targetType, q, fromDate/toDate
    const byBranch = DQWEB.call("/api/admin/audit", { branch: "LVT" }, tokens.ownerToken);
    assert.ok(byBranch.items.length >= 2 && byBranch.items.every((x) => x.branch === "LVT"));

    const byActor = DQWEB.call("/api/admin/audit", { actor: "dept_in_nvk" }, tokens.ownerToken);
    assert.ok(byActor.items.length >= 1 && byActor.items.every((x) => x.actor === "dept_in_nvk"));

    const byEmp = DQWEB.call("/api/admin/audit", { employee: "NVK|102" }, tokens.ownerToken);
    assert.ok(byEmp.items.some((x) => x.employeeKey === "NVK|102"));

    const byAction = DQWEB.call("/api/admin/audit", { action: "attendance-edit" }, tokens.ownerToken);
    assert.ok(byAction.items.length >= 3 && byAction.items.every((x) => x.action === "attendance-edit"));

    const byQ = DQWEB.call("/api/admin/audit", { q: "Audit outside NVK" }, tokens.ownerToken);
    assert.ok(byQ.items.some((x) => x.employeeKey === "NVK|102"));

    const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
    const byDateMatch = DQWEB.call("/api/admin/audit", { fromDate: today, toDate: today }, tokens.ownerToken);
    assert.ok(byDateMatch.items.length >= 4);
    const byDateFuture = DQWEB.call("/api/admin/audit", { fromDate: "2099-01-01", toDate: "2099-01-31" }, tokens.ownerToken);
    assert.strictEqual(byDateFuture.total, 0);

    // RBAC Scoping:
    // 1) Branch manager NVK & Accountant NVK see NVK only (no LVT)
    for (const tok of [tokens.bmNvkToken, tokens.accNvkToken]) {
      const r = DQWEB.call("/api/admin/audit", { pageSize: 200 }, tok);
      assert.strictEqual(r.items.some((x) => x.branch === "LVT"), false, "NVK-scoped role must NOT see LVT audit entries");
      assert.ok(r.items.some((x) => x.branch === "NVK"), "NVK-scoped role must see NVK audit entries");
    }

    // 2) Dept manager inside NVK sees NVK inside (not NVK outside, not LVT)
    const rIn = DQWEB.call("/api/admin/audit", { pageSize: 200 }, tokens.deptInNvkToken);
    assert.strictEqual(rIn.items.some((x) => x.branch === "LVT"), false, "Inside dept manager NVK must NOT see LVT");
    assert.strictEqual(rIn.items.some((x) => x.employeeKey === "NVK|102"), false, "Inside dept manager NVK must NOT see outside employee NVK|102");
    assert.ok(rIn.items.some((x) => x.employeeKey === "NVK|101"), "Inside dept manager NVK must see inside employee NVK|101");

    // 3) Dept manager outside NVK sees NVK outside (not NVK inside, not LVT)
    const rOut = DQWEB.call("/api/admin/audit", { pageSize: 200 }, tokens.deptOutNvkToken);
    assert.strictEqual(rOut.items.some((x) => x.branch === "LVT"), false, "Outside dept manager NVK must NOT see LVT");
    assert.strictEqual(rOut.items.some((x) => x.employeeKey === "NVK|101"), false, "Outside dept manager NVK must NOT see inside employee NVK|101");
    assert.ok(rOut.items.some((x) => x.employeeKey === "NVK|102"), "Outside dept manager NVK must see outside employee NVK|102");

    // 4) Employee rejected
    assert.throws(() => DQWEB.call("/api/admin/audit", {}, tokens.empNvkToken), Error, "Employee must be rejected from /api/admin/audit");

    // 5) /api/admin/state returns RBAC-scoped <= 100 audit entries
    const stIn = DQWEB.call("/api/admin/state", {}, tokens.deptInNvkToken);
    assert.ok(Array.isArray(stIn.audit) && stIn.audit.length <= 100);
    assert.strictEqual(stIn.audit.some((x) => x.employeeKey === "NVK|102"), false);
  });

  // -------------------------------------------------------------------------
  // 4. Concurrent / Multi-Manager Edit Visibility & Composite Key Isolation
  // -------------------------------------------------------------------------
  await test("2.4 Concurrent edit detection flags same (targetType, period, employeeKey) by 2+ actors without colliding across months or targetTypes", async () => {
    const ctx = createM2Sandbox();
    const { DQWEB } = ctx;
    const tokens = seedM2World(DQWEB);

    // A) True collision: 2 actors edit attendance of NVK|102 in 2026-11
    DQWEB.call("/api/admin/attendance-edit", {
      branch: "NVK", period: "2026-11", employeeId: "102", date: "2026-11-05", regular: 7, note: "BM edit", confirmed: true,
    }, tokens.bmNvkToken);
    DQWEB.call("/api/admin/attendance-edit", {
      branch: "NVK", period: "2026-11", employeeId: "102", date: "2026-11-05", regular: 6.5, note: "Dept edit", confirmed: true,
    }, tokens.deptOutNvkToken);

    // B) Cross-month isolation: owner edits NVK|101 attendance in 2026-10; dept_in_nvk edits NVK|101 attendance in 2026-11
    // (First ensure 2026-10 vs 2026-11 have only 1 actor each on NVK|101 attendance!)
    DQWEB.call("/api/admin/attendance-edit", {
      branch: "NVK", period: "2026-10", employeeId: "101", date: "2026-10-05", regular: 8, note: "Oct owner", confirmed: true,
    }, tokens.ownerToken);
    DQWEB.call("/api/admin/attendance-edit", {
      branch: "NVK", period: "2026-11", employeeId: "101", date: "2026-11-05", regular: 8, note: "Nov dept", confirmed: true,
    }, tokens.deptInNvkToken);

    // C) Cross-targetType isolation: owner already set terms for LVT|201 in 2026-11 (seedM2World);
    // now gm_user edits attendance-edit for LVT|201 in 2026-11 -> different targetType ("terms" vs "attendance")!
    DQWEB.call("/api/admin/attendance-edit", {
      branch: "LVT", period: "2026-11", employeeId: "201", date: "2026-11-05", regular: 7.5, note: "GM att edit", confirmed: true,
    }, tokens.gmToken);

    const res = DQWEB.call("/api/admin/audit", { pageSize: 200 }, tokens.ownerToken);
    assert.ok(Array.isArray(res.concurrentEdits), "Response must include concurrentEdits array");

    // Verify true collision on (attendance, 2026-11, NVK|102)
    const nov102Items = res.items.filter(
      (it) => it.employeeKey === "NVK|102" && it.period === "2026-11" && it.action === "attendance-edit",
    );
    assert.strictEqual(nov102Items.length, 2);
    for (const it of nov102Items) {
      assert.strictEqual(it.concurrentEdit, true, "NVK|102 2026-11 attendance-edit must be flagged concurrentEdit: true");
      assert.ok(
        Array.isArray(it.concurrentActors) && it.concurrentActors.includes("bm_nvk") && it.concurrentActors.includes("dept_out_nvk"),
        `Expected concurrentActors to contain bm_nvk & dept_out_nvk, got ${JSON.stringify(it.concurrentActors)}`,
      );
    }

    // Verify NO false collision across 2026-10 vs 2026-11 on NVK|101 attendance
    const oct101 = res.items.find((it) => it.employeeKey === "NVK|101" && it.period === "2026-10" && it.action === "attendance-edit");
    const nov101 = res.items.find((it) => it.employeeKey === "NVK|101" && it.period === "2026-11" && it.action === "attendance-edit");
    assert.ok(oct101 && nov101);
    assert.ok(!oct101.concurrentEdit, "Different month (2026-10) must NOT falsely collide with 2026-11");
    assert.ok(!nov101.concurrentEdit, "Different month (2026-11) must NOT falsely collide with 2026-10");

    // Verify NO false collision across targetType (terms vs attendance) on LVT|201 2026-11
    const lvt201Att = res.items.find((it) => it.employeeKey === "LVT|201" && it.period === "2026-11" && it.action === "attendance-edit");
    const lvt201Terms = res.items.find((it) => it.employeeKey === "LVT|201" && it.period === "2026-11" && it.action === "terms");
    assert.ok(lvt201Att && lvt201Terms);
    assert.ok(!lvt201Att.concurrentEdit, "Different targetType (attendance vs terms) must NOT falsely collide");
    assert.ok(!lvt201Terms.concurrentEdit, "Different targetType (terms vs attendance) must NOT falsely collide");
  });

  // -------------------------------------------------------------------------
  // 5. Frontend audit() UI Wiring, GAS Safety & tests/server.js Parity
  // -------------------------------------------------------------------------
  await test("2.5 Index.html audit() UI wiring, GAS safety, _gasIdempotentReads & tests/server.js /api/admin/audit round-trip", async () => {
    const indexHtml = fs.readFileSync(INDEX_HTML_PATH, "utf8");
    const blocks = extractScriptBlocks(indexHtml);
    assert.ok(blocks.length >= 7);
    for (let i = 0; i < blocks.length; i++) {
      assert.ok(!/<\?/.test(blocks[i].code), `Index.html script[${i}] contains literal '<?'`);
      new vm.Script(blocks[i].code, { filename: `Index.html#script[${i}]` });
    }

    const mainCode = blocks[1].code;
    const idemMatch = mainCode.match(/const\s+_gasIdempotentReads\s*=\s*new\s+Set\(\[([\s\S]*?)\]\)/);
    const retryMatch = mainCode.match(/const\s+_gasSafeRetryActions\s*=\s*new\s+Set\(\[([\s\S]*?)\]\)/);
    assert.ok(idemMatch && idemMatch[1].includes("/api/admin/audit"), "_gasIdempotentReads must include /api/admin/audit");
    assert.ok(retryMatch && retryMatch[1].includes("/api/admin/audit"), "_gasSafeRetryActions must include /api/admin/audit");

    const auditFn = sliceFn(mainCode, "audit");
    for (const needle of [
      "/api/admin/audit",
      "#auditFrom",
      "#auditTo",
      "#auditBranch",
      "#auditActor",
      "#auditEmp",
      "#auditAction",
      "#auditQ",
      "concurrentEdit",
    ]) {
      assert.ok(auditFn.includes(needle), `audit() UI must contain '${needle}'`);
    }
    assert.ok(
      mainCode.includes("beforeData") && mainCode.includes("afterData"),
      "Index.html must support beforeData/afterData diff rendering",
    );

    // Verify tests/server.js has no duplicate cases and handles /api/admin/audit over HTTP
    const serverSrc = fs.readFileSync(SERVER_JS_PATH, "utf8");
    const caseRe = /case\s+"(\/api\/[^"]+)"\s*:/g;
    const seenCases = new Set();
    let cm;
    while ((cm = caseRe.exec(serverSrc))) {
      assert.ok(!seenCases.has(cm[1]), `Duplicate case "${cm[1]}" in tests/server.js`);
      seenCases.add(cm[1]);
    }

    const { createServer } = require("./server.js");
    const srv = createServer();
    await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const port = srv.address().port;
    const postJson = (urlPath, payload) =>
      new Promise((resolve, reject) => {
        const body = JSON.stringify(payload || {});
        const req = http.request(
          { hostname: "127.0.0.1", port, path: urlPath, method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } },
          (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () => {
              try {
                resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
              } catch (e) {
                reject(e);
              }
            });
          },
        );
        req.on("error", reject);
        req.write(body);
        req.end();
      });

    try {
      await postJson("/api/reset-mock", {});
      // Seed an import + attendance-edit via mock HTTP server, then query /api/admin/audit
      await postJson("/api/admin/import-salary-sheet", {
        branch: "NVK",
        period: "2026-11",
        importAttendance: true,
        rows: [
          { id: "101", name: "HTTP Test 101", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-11-05", hours: 8 }] },
        ],
      });
      await postJson("/api/admin/attendance-edit", {
        branch: "NVK", period: "2026-11", employeeId: "101", date: "2026-11-05", regular: 7, note: "HTTP edit", confirmed: true,
      });

      const directRes = await postJson("/api/admin/audit", { branch: "NVK" });
      assert.strictEqual(directRes.status, 200);
      assert.strictEqual(directRes.json.ok, true);
      assert.ok(Array.isArray(directRes.json.items) && directRes.json.items.length >= 1, "tests/server.js /api/admin/audit must return items");
      assert.ok(directRes.json.facets && Array.isArray(directRes.json.concurrentEdits), "tests/server.js /api/admin/audit must include facets & concurrentEdits");

      const rpcRes = await postJson("/api/rpc", { action: "/api/admin/audit", data: { action: "attendance-edit" } });
      assert.strictEqual(rpcRes.status, 200);
      assert.strictEqual(rpcRes.json.ok, true);
      assert.ok(rpcRes.json.items.some((x) => x.action === "attendance-edit"));
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }
  });

  console.log(`\nModule 2 Audit Result: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error("Unhandled M2 test suite failure:", err);
  process.exit(1);
});
