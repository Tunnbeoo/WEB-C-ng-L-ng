"use strict";

/**
 * Black-box acceptance & regression test suite for Milestone 4 (Advances & Deductions — R4):
 * 1. CRUD, all 5 categories, amount rules (0 VND allowed ONLY for uniform/asset_tool), lifecycle & merge/delete/restore hooks
 * 2. RBAC role-based confirmation + branch/dept scoping + strict dqRequireConfirm_ + locked period guards
 * 3. Payroll formula parity snapshot (pending/rejected = 0 impact) & exact aggregation across all 11 call sites
 * 4. Index.html deductionsPage(), nav/tabs registry, detail(), s5PayrollCsv, dqBuildPayrollXlsxSheets, GAS safety & tests/server.js parity
 *
 * Zero external npm dependencies (Node built-ins only).
 * Usage: node tests/module4-deductions.test.js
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

function createM4Sandbox() {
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

function seedM4World(DQWEB) {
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
      { "ID Người": "99101", "Tên": "NVK Bếp 99101", "Ngày": "05/10/2026", "Giờ thường": 9, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 9 },
    ],
  }, ownerToken);

  DQWEB.call("/api/admin/import", {
    version: 1,
    source: "dongque-chamcong",
    branch: "NVK",
    period: "2026-11",
    replace: true,
    holidayDates: ["2026-11-24"],
    detail: [
      { "ID Người": "99101", "Tên": "NVK Bếp 99101", "Ngày": "24/11/2026", "Giờ thường": 9, "Giờ OT": 2, "Giờ tính công (đã gồm OT)": 11 },
      { "ID Người": "99101", "Tên": "NVK Bếp 99101", "Ngày": "25/11/2026", "Giờ thường": 9, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 9 },
      { "ID Người": "99102", "Tên": "NVK Ngoài 99102", "Ngày": "25/11/2026", "Giờ thường": 8, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 8 },
      { "ID Người": "99103", "Tên": "NVK Ngoài 99103", "Ngày": "25/11/2026", "Giờ thường": 10, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 10 },
      { "ID Người": "99109", "Tên": "NVK Ngoài Dup", "Ngày": "25/11/2026", "Giờ thường": 4, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 4 },
    ],
  }, ownerToken);

  DQWEB.call("/api/admin/import", {
    version: 1,
    source: "dongque-chamcong",
    branch: "LVT",
    period: "2026-11",
    replace: true,
    detail: [
      { "ID Người": "99201", "Tên": "LVT Bếp 99201", "Ngày": "25/11/2026", "Giờ thường": 9, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 9 },
      { "ID Người": "99202", "Tên": "LVT Ngoài 99202", "Ngày": "25/11/2026", "Giờ thường": 8, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 8 },
    ],
  }, ownerToken);

  DQWEB.call("/api/admin/employee-group", { key: "NVK|99101", team: "inside", employment: "FT" }, ownerToken);
  DQWEB.call("/api/admin/employee-group", { key: "NVK|99102", team: "outside", employment: "PT" }, ownerToken);
  DQWEB.call("/api/admin/employee-group", { key: "NVK|99103", team: "outside", employment: "PT" }, ownerToken);
  DQWEB.call("/api/admin/employee-group", { key: "NVK|99109", team: "outside", employment: "PT" }, ownerToken);
  DQWEB.call("/api/admin/employee-group", { key: "LVT|99201", team: "inside", employment: "FT" }, ownerToken);
  DQWEB.call("/api/admin/employee-group", { key: "LVT|99202", team: "outside", employment: "PT" }, ownerToken);

  // Terms including allowance, otherBonus, heldSalary, tetReserve, socialInsurance, aiaInsurance, manual advance & adjustment
  DQWEB.call("/api/admin/terms", {
    branch: "NVK", period: "2026-11", employeeId: "99101",
    holidayDates: ["2026-11-24"],
    terms: {
      type: "monthly", rate: 8400000, hoursPerDay: 9, otRate: null,
      allowance: 300000, otherBonus: 150000, advance: 100000, adjustment: 50000,
      heldSalary: 200000, tetReserve: 100000, socialInsurance: 80000, aiaInsurance: 40000,
    },
  }, ownerToken);
  DQWEB.call("/api/admin/terms", {
    branch: "NVK", period: "2026-10", employeeId: "99101",
    terms: { type: "monthly", rate: 8400000, hoursPerDay: 9, otRate: null, allowance: 0, advance: 0, adjustment: 0 },
  }, ownerToken);
  for (const [br, empId, rate] of [
    ["NVK", "99102", 50000],
    ["NVK", "99103", 50000],
    ["NVK", "99109", 25000],
    ["LVT", "99201", 50000],
    ["LVT", "99202", 50000],
  ]) {
    DQWEB.call("/api/admin/terms", {
      branch: br, period: "2026-11", employeeId: empId,
      terms: { type: "hourly", rate, hoursPerDay: 0, otRate: rate, allowance: 0, advance: 0, adjustment: 0 },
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
  const emp101Token = mkUser({ branch: "NVK", employeeId: "99101", name: "NVK Bếp 99101" }, "emp-101");

  return { ownerToken, gmToken, bmNvkToken, accNvkToken, deptInNvkToken, deptOutNvkToken, emp101Token };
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

  console.log("=== ĐỒNG QUÊ Milestone 4 Advances & Deductions Acceptance Suite ===");

  // -------------------------------------------------------------------------
  // 1. CRUD, Categories, Amount Rules, Lifecycle & Merge/Delete/Restore Hooks
  // -------------------------------------------------------------------------
  await test("4.1 CRUD across all 5 categories, 0-VND uniform/asset_tool rule, lifecycle & merge/delete/restore hooks", async () => {
    const ctx = createM4Sandbox();
    const { DQWEB } = ctx;
    const tokens = seedM4World(DQWEB);

    // Reject amount <= 0 for advance, fine, other_deduction
    for (const cat of ["advance", "fine", "other_deduction"]) {
      for (const badAmt of [0, -50000]) {
        assert.throws(
          () => DQWEB.call("/api/admin/deductions/create", {
            employeeKey: "NVK|99102", period: "2026-11", category: cat,
            title: "Invalid " + cat, amount: badAmt, date: "2026-11-15",
          }, tokens.ownerToken),
          Error,
          `${cat} with amount=${badAmt} must throw`,
        );
      }
    }

    const getDedId = (r) => r?.id || r?.item?.id;

    // Allow amount === 0 for uniform & asset_tool (issuance tracking)
    const uniZero = DQWEB.call("/api/admin/deductions/create", {
      employeeKey: "NVK|99102", period: "2026-11", category: "uniform",
      title: "Áo đồng phục miễn phí", quantity: 2, amount: 0, date: "2026-11-15", note: "Cấp mới", status: "approved", // forced pending!
    }, tokens.ownerToken);
    assert.ok(getDedId(uniZero), "Created deduction must return item.id");
    assert.strictEqual(uniZero.item.status, "pending", "Created deduction MUST start in status='pending' even if caller passes status='approved'");
    assert.strictEqual(uniZero.item.amount, 0);
    assert.strictEqual(uniZero.item.quantity, 2);

    const assetZero = DQWEB.call("/api/admin/deductions/create", {
      employeeKey: "NVK|99102", period: "2026-11", category: "asset_tool",
      title: "Tạp dề công cụ", quantity: 1, amount: 0, date: "2026-11-15",
    }, tokens.ownerToken);
    assert.strictEqual(assetZero.item.status, "pending");

    // Create & confirm, create & reject, create & delete
    const adv = DQWEB.call("/api/admin/deductions/create", {
      employeeKey: "NVK|99102", period: "2026-11", category: "advance",
      title: "Tạm ứng giữa tháng", amount: 120000, date: "2026-11-15",
    }, tokens.bmNvkToken);
    const advId = getDedId(adv);
    const fine = DQWEB.call("/api/admin/deductions/create", {
      employeeKey: "NVK|99102", period: "2026-11", category: "fine",
      title: "Đi trễ", amount: 50000, date: "2026-11-16",
    }, tokens.bmNvkToken);
    const fineId = getDedId(fine);
    const other = DQWEB.call("/api/admin/deductions/create", {
      employeeKey: "NVK|99102", period: "2026-11", category: "other_deduction",
      title: "Phí khác", amount: 30000, date: "2026-11-17",
    }, tokens.bmNvkToken);
    const otherId = getDedId(other);

    const confAdv = DQWEB.call("/api/admin/deductions/confirm", { id: advId, confirmed: true }, tokens.accNvkToken);
    assert.strictEqual(confAdv.item.status, "approved");
    assert.strictEqual(confAdv.item.confirmedBy, "acc_nvk");
    // Re-confirming an approved item must fail
    assert.throws(() => DQWEB.call("/api/admin/deductions/confirm", { id: advId, confirmed: true }, tokens.ownerToken), Error);

    // Reject requires reason
    assert.throws(() => DQWEB.call("/api/admin/deductions/reject", { id: fineId, reason: "", confirmed: true }, tokens.accNvkToken), Error);
    const rejFine = DQWEB.call("/api/admin/deductions/reject", { id: fineId, reason: "Không đủ bằng chứng", confirmed: true }, tokens.accNvkToken);
    assert.strictEqual(rejFine.item.status, "rejected");
    assert.strictEqual(rejFine.item.rejectReason, "Không đủ bằng chứng");

    // Delete soft-deletes
    const delOther = DQWEB.call("/api/admin/deductions/delete", { id: otherId, confirmed: true }, tokens.accNvkToken);
    assert.strictEqual(delOther.ok, true);

    const listed = DQWEB.call("/api/admin/deductions", { branch: "NVK", period: "2026-11" }, tokens.ownerToken);
    assert.strictEqual(listed.items.some((x) => x.id === otherId), false, "Soft-deleted item must not appear in default list");

    // Merge migration hook: deduction on unlocked NVK|99109 migrates to NVK|99102; locked 2026-10 skips
    const dupDed = DQWEB.call("/api/admin/deductions/create", {
      employeeKey: "NVK|99109", period: "2026-11", category: "advance",
      title: "Tạm ứng NVK|99109", amount: 25000, date: "2026-11-18",
    }, tokens.ownerToken);
    const dupDedId = getDedId(dupDed);
    DQWEB.call("/api/admin/deductions/confirm", { id: dupDedId, confirmed: true }, tokens.ownerToken);
    DQWEB.call("/api/admin/merge-employee", {
      sourceKey: "NVK|99109", targetKey: "NVK|99102", displayName: "NVK Ngoài 99102", strategy: "prefer_target",
    }, tokens.ownerToken);
    const postMergeList = DQWEB.call("/api/admin/deductions", { branch: "NVK", period: "2026-11" }, tokens.ownerToken);
    const migratedItem = postMergeList.items.find((x) => x.id === dupDedId);
    assert.ok(migratedItem && migratedItem.employeeKey === "NVK|99102", "Merge must migrate unlocked deduction to targetKey");

    // Delete employee hook: soft-deletes pending items on unlocked periods while preserving approved historical records
    const pend103 = DQWEB.call("/api/admin/deductions/create", {
      employeeKey: "NVK|99103", period: "2026-11", category: "advance",
      title: "Pending 99103", amount: 40000, date: "2026-11-18",
    }, tokens.ownerToken);
    const pend103Id = getDedId(pend103);
    const app103 = DQWEB.call("/api/admin/deductions/create", {
      employeeKey: "NVK|99103", period: "2026-11", category: "fine",
      title: "Approved 99103", amount: 20000, date: "2026-11-18",
    }, tokens.ownerToken);
    const app103Id = getDedId(app103);
    DQWEB.call("/api/admin/deductions/confirm", { id: app103Id, confirmed: true }, tokens.ownerToken);

    DQWEB.call("/api/admin/delete-employee", { key: "NVK|99103", confirmed: true }, tokens.ownerToken);
    const backupAfterDel = DQWEB.call("/api/admin/backup", {}, tokens.ownerToken);
    const pendAfter = backupAfterDel.deductions.find((x) => x.id === pend103Id);
    const appAfter = backupAfterDel.deductions.find((x) => x.id === app103Id);
    assert.strictEqual(pendAfter.deleted, true, "Deleting employee must soft-delete pending deduction");
    assert.strictEqual(!!appAfter.deleted, false, "Deleting employee must preserve approved historical deduction");

    // Restore backup hook merges/restores deductions
    const restRes = DQWEB.call("/api/admin/restore-backup", {
      backup: {
        batches: {},
        deductions: [
          {
            id: "ded-restored-1",
            employeeKey: "LVT|99202",
            employeeName: "LVT Ngoài 99202",
            branch: "LVT",
            period: "2026-11",
            category: "uniform",
            title: "Áo phục hồi",
            quantity: 1,
            amount: 50000,
            date: "2026-11-10",
            note: "",
            status: "approved",
            deleted: false,
          },
        ],
      },
      overwrite: false,
      confirmed: true,
    }, tokens.ownerToken);
    assert.ok(restRes);
    const lvtList = DQWEB.call("/api/admin/deductions", { branch: "LVT", period: "2026-11" }, tokens.ownerToken);
    assert.ok(lvtList.items.some((x) => x.id === "ded-restored-1"), "restore-backup must restore deductions");
  });

  // -------------------------------------------------------------------------
  // 2. RBAC, Branch/Dept Scoping, Strict Confirmation & Locked Period Guards
  // -------------------------------------------------------------------------
  await test("4.2 RBAC (dept/branch/accountant/owner/employee), strict confirmation guards & locked period protection", async () => {
    const ctx = createM4Sandbox();
    const { DQWEB } = ctx;
    const tokens = seedM4World(DQWEB);

    // Dept manager inside NVK can create for NVK|99101 (inside), blocked for NVK|99102 (outside) and LVT|99201
    const getDedId = (r) => r?.id || r?.item?.id;
    const inCreated = DQWEB.call("/api/admin/deductions/create", {
      employeeKey: "NVK|99101", period: "2026-11", category: "uniform",
      title: "Áo bếp", amount: 100000, date: "2026-11-10",
    }, tokens.deptInNvkToken);
    const inCreatedId = getDedId(inCreated);
    assert.strictEqual(inCreated.ok, true);
    assert.ok(inCreatedId);

    assert.throws(
      () => DQWEB.call("/api/admin/deductions/create", {
        employeeKey: "NVK|99102", period: "2026-11", category: "advance",
        title: "Cross dept", amount: 50000, date: "2026-11-10",
      }, tokens.deptInNvkToken),
      Error,
      "Inside dept manager cannot create deduction for outside employee",
    );
    assert.throws(
      () => DQWEB.call("/api/admin/deductions/create", {
        employeeKey: "LVT|99201", period: "2026-11", category: "advance",
        title: "Cross branch", amount: 50000, date: "2026-11-10",
      }, tokens.deptInNvkToken),
      Error,
    );

    // Dept manager & Branch manager CANNOT confirm, reject, or delete
    for (const tok of [tokens.deptInNvkToken, tokens.bmNvkToken]) {
      assert.throws(() => DQWEB.call("/api/admin/deductions/confirm", { id: inCreatedId, confirmed: true }, tok), Error);
      assert.throws(() => DQWEB.call("/api/admin/deductions/reject", { id: inCreatedId, reason: "No", confirmed: true }, tok), Error);
      assert.throws(() => DQWEB.call("/api/admin/deductions/delete", { id: inCreatedId, confirmed: true }, tok), Error);
    }

    // Branch manager NVK cannot create for LVT
    assert.throws(
      () => DQWEB.call("/api/admin/deductions/create", {
        employeeKey: "LVT|99202", period: "2026-11", category: "advance",
        title: "Cross branch BM", amount: 50000, date: "2026-11-10",
      }, tokens.bmNvkToken),
      Error,
    );

    // Accountant NVK cannot create/confirm/reject/delete for LVT
    const lvtDed = DQWEB.call("/api/admin/deductions/create", {
      employeeKey: "LVT|99202", period: "2026-11", category: "advance",
      title: "LVT adv", amount: 50000, date: "2026-11-10",
    }, tokens.ownerToken);
    const lvtDedId = getDedId(lvtDed);
    assert.throws(() => DQWEB.call("/api/admin/deductions/confirm", { id: lvtDedId, confirmed: true }, tokens.accNvkToken), Error);
    assert.throws(() => DQWEB.call("/api/admin/deductions/reject", { id: lvtDedId, reason: "No", confirmed: true }, tokens.accNvkToken), Error);
    assert.throws(() => DQWEB.call("/api/admin/deductions/delete", { id: lvtDedId, confirmed: true }, tokens.accNvkToken), Error);

    // Employee blocked from all /api/admin/deductions*
    for (const [act, payload] of [
      ["/api/admin/deductions", {}],
      ["/api/admin/deductions/create", { employeeKey: "NVK|99101", period: "2026-11", category: "advance", title: "X", amount: 10000, date: "2026-11-10" }],
      ["/api/admin/deductions/confirm", { id: inCreatedId, confirmed: true }],
      ["/api/admin/deductions/reject", { id: inCreatedId, reason: "X", confirmed: true }],
      ["/api/admin/deductions/delete", { id: inCreatedId, confirmed: true }],
    ]) {
      assert.throws(() => DQWEB.call(act, payload, tokens.emp101Token), Error, `Employee must be blocked from ${act}`);
    }

    // Strict confirmation guard: omitting confirmed / confirmed: false / dryRun: true MUST reject!
    for (const badConf of [{}, { confirmed: false }, { dryRun: true }]) {
      assert.throws(
        () => DQWEB.call("/api/admin/deductions/confirm", { id: inCreatedId, ...badConf }, tokens.accNvkToken),
        Error,
        `confirm without confirmed:true (${JSON.stringify(badConf)}) must throw`,
      );
      assert.throws(
        () => DQWEB.call("/api/admin/deductions/reject", { id: inCreatedId, reason: "Test", ...badConf }, tokens.accNvkToken),
        Error,
        `reject without confirmed:true (${JSON.stringify(badConf)}) must throw`,
      );
      assert.throws(
        () => DQWEB.call("/api/admin/deductions/delete", { id: inCreatedId, ...badConf }, tokens.accNvkToken),
        Error,
        `delete without confirmed:true (${JSON.stringify(badConf)}) must throw`,
      );
    }
    // Verify status stayed pending after blocked strict-confirm attempts
    ctx.setBusy(true);
    const listLockFree = DQWEB.call("/api/admin/deductions", { branch: "NVK", period: "2026-11" }, tokens.deptInNvkToken);
    ctx.setBusy(false);
    assert.strictEqual(listLockFree.items.find((x) => x.id === inCreatedId).status, "pending");
    assert.strictEqual(listLockFree.items.every((x) => x.branch === "NVK"), true);

    // Locked period protection: publish then lock NVK 2026-11 -> create, confirm, delete MUST throw
    DQWEB.call("/api/admin/publish", { branch: "NVK", period: "2026-11", publish: true, ackWarnings: true, confirmed: true }, tokens.ownerToken);
    DQWEB.call("/api/admin/lock", { branch: "NVK", period: "2026-11", locked: true, confirmed: true }, tokens.accNvkToken);
    assert.throws(
      () => DQWEB.call("/api/admin/deductions/create", {
        employeeKey: "NVK|99101", period: "2026-11", category: "advance", title: "Locked", amount: 50000, date: "2026-11-10",
      }, tokens.ownerToken),
      Error,
      "Creating deduction in locked period must throw",
    );
    assert.throws(
      () => DQWEB.call("/api/admin/deductions/confirm", { id: inCreatedId, confirmed: true }, tokens.ownerToken),
      Error,
      "Confirming deduction in locked period must throw",
    );
    assert.throws(
      () => DQWEB.call("/api/admin/deductions/delete", { id: inCreatedId, confirmed: true }, tokens.ownerToken),
      Error,
      "Deleting deduction in locked period must throw",
    );
  });

  // -------------------------------------------------------------------------
  // 3. Payroll Formula Parity & Aggregation Across All Call Sites
  // -------------------------------------------------------------------------
  await test("4.3 Formula parity snapshot (pending/rejected=0 impact) & exact aggregation across all call sites", async () => {
    const ctx = createM4Sandbox();
    const { DQWEB } = ctx;
    const tokens = seedM4World(DQWEB);

    // 1. Baseline snapshot BEFORE any deductions
    const st0 = DQWEB.call("/api/admin/state", {}, tokens.ownerToken);
    const b0 = st0.batches.find((b) => b.branch === "NVK" && b.period === "2026-11");
    const snap101 = b0.employees.find((e) => e.key === "NVK|99101");
    assert.ok(snap101 && Number.isFinite(snap101.estimate) && snap101.estimate > 700000);

    // 2. Add pending advance (300,000) & rejected fine (200,000) -> MUST NOT alter base/overtime/holidayPay/estimate!
    const getDedId = (r) => r?.id || r?.item?.id;
    const dAdv = DQWEB.call("/api/admin/deductions/create", {
      employeeKey: "NVK|99101", period: "2026-11", category: "advance", title: "Tạm ứng 1", amount: 300000, date: "2026-11-15",
    }, tokens.deptInNvkToken);
    const dRej = DQWEB.call("/api/admin/deductions/create", {
      employeeKey: "NVK|99101", period: "2026-11", category: "fine", title: "Phạt bị từ chối", amount: 200000, date: "2026-11-16",
    }, tokens.deptInNvkToken);
    DQWEB.call("/api/admin/deductions/reject", { id: getDedId(dRej), reason: "Không đúng", confirmed: true }, tokens.accNvkToken);

    const stPending = DQWEB.call("/api/admin/state", {}, tokens.ownerToken);
    const empPending = stPending.batches.find((b) => b.branch === "NVK" && b.period === "2026-11").employees.find((e) => e.key === "NVK|99101");
    assert.strictEqual(empPending.base, snap101.base, "Pending/rejected deductions must preserve exact base");
    assert.strictEqual(empPending.overtime, snap101.overtime, "Pending/rejected deductions must preserve exact overtime");
    assert.strictEqual(empPending.holidayPay, snap101.holidayPay, "Pending/rejected deductions must preserve exact holidayPay");
    assert.strictEqual(empPending.estimate, snap101.estimate, "Pending/rejected deductions must preserve exact estimate");
    assert.strictEqual(empPending.deductionSummary.pendingCount, 1);
    assert.strictEqual(empPending.deductionSummary.pendingTotal, 300000);
    assert.strictEqual(empPending.deductionSummary.total, 0);

    // 3. Publish batch, then approve deductions -> must unpublish & set contentUpdatedAt; re-publish cleanly!
    DQWEB.call("/api/admin/publish", { branch: "NVK", period: "2026-11", publish: true, ackWarnings: true, confirmed: true }, tokens.bmNvkToken);

    const dUni = DQWEB.call("/api/admin/deductions/create", {
      employeeKey: "NVK|99101", period: "2026-11", category: "uniform", title: "Đồng phục", amount: 150000, date: "2026-11-16",
    }, tokens.bmNvkToken);
    const dAsset = DQWEB.call("/api/admin/deductions/create", {
      employeeKey: "NVK|99101", period: "2026-11", category: "asset_tool", title: "Dao bếp", amount: 50000, date: "2026-11-16",
    }, tokens.bmNvkToken);
    const dFine = DQWEB.call("/api/admin/deductions/create", {
      employeeKey: "NVK|99101", period: "2026-11", category: "fine", title: "Làm vỡ đồ", amount: 100000, date: "2026-11-17",
    }, tokens.bmNvkToken);
    const dOther = DQWEB.call("/api/admin/deductions/create", {
      employeeKey: "NVK|99101", period: "2026-11", category: "other_deduction", title: "Khấu trừ khác", amount: 25000, date: "2026-11-18",
    }, tokens.bmNvkToken);

    for (const id of [getDedId(dAdv), getDedId(dUni), getDedId(dAsset), getDedId(dFine), getDedId(dOther)]) {
      DQWEB.call("/api/admin/deductions/confirm", { id, confirmed: true }, tokens.accNvkToken);
    }

    const totalDed = 300000 + 150000 + 50000 + 100000 + 25000; // 625,000
    const expectedEstimate = snap101.estimate - totalDed;

    // Check unpublish + contentUpdatedAt on state, then re-publish
    const stUnpub = DQWEB.call("/api/admin/state", {}, tokens.ownerToken);
    const batchUnpub = stUnpub.batches.find((b) => b.branch === "NVK" && b.period === "2026-11");
    assert.strictEqual(batchUnpub.published, false, "Confirming deduction must reset published=false on unlocked batch");
    const empState = batchUnpub.employees.find((e) => e.key === "NVK|99101");
    assert.strictEqual(empState.base, snap101.base);
    assert.strictEqual(empState.overtime, snap101.overtime);
    assert.strictEqual(empState.holidayPay, snap101.holidayPay);
    assert.strictEqual(empState.terms.allowance, 300000);
    assert.strictEqual(empState.terms.otherBonus, 150000);
    assert.strictEqual(empState.terms.advance, 100000);
    assert.strictEqual(empState.terms.adjustment, 50000);
    assert.strictEqual(empState.estimate, expectedEstimate);
    assert.strictEqual(empState.deductionSummary.advance, 300000);
    assert.strictEqual(empState.deductionSummary.deductionsTotal, 325000);
    assert.strictEqual(empState.deductionSummary.total, 625000);

    // Re-publish -> verify no stale_published alert!
    DQWEB.call("/api/admin/publish", { branch: "NVK", period: "2026-11", publish: true, ackWarnings: true, confirmed: true }, tokens.bmNvkToken);
    const alertsAfterRepub = DQWEB.call("/api/admin/alerts", { branch: "NVK", period: "2026-11" }, tokens.ownerToken);
    assert.strictEqual(
      alertsAfterRepub.alerts.some((a) => a.rule === "stale_published"),
      false,
      "Re-publishing after deduction confirm must clear stale_published",
    );

    // Call site: /api/me
    const meRes = DQWEB.call("/api/me", {}, tokens.emp101Token);
    const meNov = meRes.entries.find((e) => e.period === "2026-11");
    assert.strictEqual(meNov.estimate, expectedEstimate, "/api/me estimate must include approved deductions");
    assert.strictEqual(meNov.deductionSummary.total, totalDed);

    // Call site: /api/mobile/sync (employee & portal)
    const mobEmp = DQWEB.call("/api/mobile/sync", { period: "2026-11" }, tokens.emp101Token);
    assert.strictEqual(mobEmp.payrollEntries[0].estimate, expectedEstimate, "/api/mobile/sync (employee) must include approved deductions");
    const mobPortal = DQWEB.call("/api/mobile/sync", { branch: "NVK", period: "2026-11" }, tokens.ownerToken);
    const mob101 = mobPortal.batches[0].employees.find((e) => e.key === "NVK|99101");
    assert.strictEqual(mob101.estimate, expectedEstimate, "/api/mobile/sync (portal) must include approved deductions");

    // Call site: /api/requests (salary estimate snapshot)
    const reqRes = DQWEB.call("/api/requests", {
      period: "2026-11", kind: "salary", target: "estimate", reason: "Kiểm tra thực nhận",
    }, tokens.emp101Token);
    const stReq = DQWEB.call("/api/admin/state", {}, tokens.ownerToken);
    const savedReq = stReq.requests.find((r) => r.id === reqRes.id);
    assert.strictEqual(savedReq.snapshot.value, expectedEstimate, "/api/requests snapshot must capture post-deduction estimate");

    // Call site: /api/admin/payment (prevents overpaying snap101.estimate; accepts expectedEstimate)
    assert.throws(
      () => DQWEB.call("/api/admin/payment", {
        branch: "NVK", period: "2026-11", employeeId: "99101", amount: snap101.estimate,
        date: "2026-11-28", note: "Overpay test", operationId: "op_m4_over_1", confirmed: true,
      }, tokens.accNvkToken),
      /vượt phần còn lại/,
      "/api/admin/payment must prevent paying pre-deduction gross estimate",
    );
    const payOk = DQWEB.call("/api/admin/payment", {
      branch: "NVK", period: "2026-11", employeeId: "99101", amount: expectedEstimate,
      date: "2026-11-28", note: "Đủ sau khấu trừ", operationId: "op_m4_ok_1", confirmed: true,
    }, tokens.accNvkToken);
    assert.strictEqual(payOk.ok, true);

    // Call site: DQWEB.syncPayrollRows()
    const syncRows = DQWEB.syncPayrollRows();
    const row101 = syncRows.find((r) => r[0] === "2026-11" && r[1] === "NVK" && r[2] === "99101");
    assert.ok(row101, "Expected 2026-11 NVK 99101 in syncPayrollRows()");
    assert.strictEqual(row101[10], 100000 + 300000, "syncPayrollRows col 10 (Ứng lương) must include approved advance");
    assert.strictEqual(row101[11], 50000 + 325000, "syncPayrollRows col 11 (Khấu trừ) must include approved deductionsTotal");
    assert.strictEqual(row101[16], expectedEstimate, "syncPayrollRows col 16 (Lương dự kiến) must match post-deduction estimate");

    // Call site: /api/admin/attendance-edit returns updated employee estimate
    const attEdit = DQWEB.call("/api/admin/attendance-edit", {
      branch: "NVK", period: "2026-11", employeeId: "99101", date: "2026-11-25", regular: 9, ot: 0, note: "Parity check", confirmed: true,
    }, tokens.deptInNvkToken);
    assert.strictEqual(attEdit.employee.estimate, expectedEstimate, "/api/admin/attendance-edit must include approved deductions");

    // Call site: /api/admin/lock locks consistently (re-publish after attendance-edit unpublished it)
    DQWEB.call("/api/admin/publish", { branch: "NVK", period: "2026-11", publish: true, ackWarnings: true, confirmed: true }, tokens.bmNvkToken);
    assert.strictEqual(
      DQWEB.call("/api/admin/lock", { branch: "NVK", period: "2026-11", locked: true, confirmed: true }, tokens.accNvkToken).ok,
      true,
    );
  });

  // -------------------------------------------------------------------------
  // 4. Frontend deductionsPage(), Exports, GAS Safety & tests/server.js Parity
  // -------------------------------------------------------------------------
  await test("4.4 Index.html deductionsPage(), nav/tabs, detail(), CSV/XLSX exports, GAS safety & tests/server.js HTTP round-trip", async () => {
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
    assert.ok(idemMatch && idemMatch[1].includes("/api/admin/deductions"), "_gasIdempotentReads must include /api/admin/deductions");
    assert.ok(retryMatch && retryMatch[1].includes("/api/admin/deductions"), "_gasSafeRetryActions must include /api/admin/deductions");

    assert.ok(mainCode.includes("deductionsPage"), "Index.html must define deductionsPage");
    const dedFn = sliceFn(mainCode, "deductionsPage");
    assert.ok(dedFn.includes("/api/admin/deductions"), "deductionsPage must call /api/admin/deductions");
    assert.ok(dedFn.includes("dqConfirm("), "deductionsPage must use dqConfirm( for confirm/reject/delete");
    assert.ok(mainCode.includes('case "deductions"') || mainCode.includes('tab === "deductions"'), "admin() must route 'deductions' tab");

    // Verify detail() & dqPayrollRowBreakdownHtml() reference deductionSummary
    const detailFn = sliceFn(blocks.slice(1, 4).map((b) => b.code).join("\n"), "detail");
    assert.ok(detailFn.includes("deductionSummary"), "detail() must display deductionSummary");
    const brkFn = sliceFn(mainCode, "dqPayrollRowBreakdownHtml");
    assert.ok(brkFn.includes("deductionSummary"), "dqPayrollRowBreakdownHtml() must display deductionSummary");

    // Execute dqBuildPayrollXlsxSheets in vm to verify export includes deductionSummary
    const xlsxFn = sliceFn(mainCode, "dqBuildPayrollXlsxSheets");
    const xlsxSb = { Math, Number, Array, Object, String, Boolean };
    vm.createContext(xlsxSb);
    vm.runInContext(xlsxFn, xlsxSb);
    const sheets = xlsxSb.dqBuildPayrollXlsxSheets([
      {
        b: { period: "2026-11", branch: "NVK", published: true, locked: false },
        e: {
          key: "NVK|99101",
          name: "Test Export",
          days: 28,
          regular: 18,
          ot: 2,
          adjustedCount: 0,
          base: 600000,
          effectiveOtRate: 30000,
          overtime: 60000,
          estimate: 610000,
          terms: { type: "monthly", hoursPerDay: 9, rate: 8400000, allowance: 300000, advance: 100000, adjustment: 50000, heldSalary: 0, tetReserve: 0, socialInsurance: 0, aiaInsurance: 0 },
          deductionSummary: { advance: 200000, deductionsTotal: 100000, total: 300000 },
          payment: { paid: 0, remaining: 610000 },
          rows: [],
        },
      },
    ]);
    const dataRow = sheets[0].rows[1];
    assert.strictEqual(dataRow[16], 300000, "dqBuildPayrollXlsxSheets Tạm ứng col must equal terms.advance + deductionSummary.advance (100k+200k)");
    assert.strictEqual(dataRow[21], 150000, "dqBuildPayrollXlsxSheets Khấu trừ khác col must equal terms.adjustment + deductionSummary.deductionsTotal (50k+100k)");

    // Check s5PayrollCsv includes deductionSummary
    assert.ok(mainCode.includes("deductionSummary") && /s5PayrollCsv[\s\S]{0,1800}deductionSummary/.test(mainCode), "s5PayrollCsv must include deductionSummary");

    // Check payrollFilters / setupPayrollGroups does not add extra <section> inside #content on payroll tab
    const pfFn = sliceFn(mainCode, "payrollFilters");
    assert.ok(pfFn.includes('querySelectorAll("#content > section")'));

    // Check backend tabs include "deductions" for roles with canViewDeductions
    const ctx = createM4Sandbox();
    for (const roleKey of ["chu_dau_tu", "tong_quan_ly", "quan_ly_chi_nhanh", "ke_toan", "quan_ly_bo_phan"]) {
      const acc = ctx.sandbox.dqResolveUserAccess_({ id: "u_" + roleKey, role: "admin", roleKey, branches: ["NVK"], teamScope: "inside" });
      assert.ok(acc.tabs.includes("deductions"), `Mã.js tabs for ${roleKey} must include 'deductions'`);
    }
    const empAcc = ctx.sandbox.dqResolveUserAccess_({ id: "NVK-1", key: "NVK|1", role: "employee", roleKey: "nhan_vien_dong_que" });
    assert.strictEqual(empAcc.tabs.includes("deductions"), false);

    // Verify tests/server.js no duplicate cases & HTTP /api/admin/deductions* + calculateEmployee integration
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
      await postJson("/api/admin/import-salary-sheet", {
        branch: "NVK",
        period: "2026-11",
        importAttendance: true,
        rows: [
          { id: "99101", name: "HTTP Ded 99101", type: "hourly", rate: 50000, dailyHours: [{ date: "2026-11-05", hours: 10 }] },
        ],
      });

      const st0 = await postJson("/api/admin/state", {});
      const baseEst = st0.json.batches.find((b) => b.branch === "NVK" && b.period === "2026-11").employees[0].estimate;
      assert.strictEqual(baseEst, 500000);

      const cr = await postJson("/api/admin/deductions/create", {
        employeeKey: "NVK|99101", period: "2026-11", category: "advance", title: "HTTP Adv", amount: 100000, date: "2026-11-10",
      });
      assert.strictEqual(cr.status, 200);
      assert.strictEqual(cr.json.item.status, "pending");

      // Pending must NOT reduce estimate in tests/server.js calculateEmployee
      const stPend = await postJson("/api/admin/state", {});
      assert.strictEqual(stPend.json.batches.find((b) => b.branch === "NVK" && b.period === "2026-11").employees[0].estimate, 500000);

      // Confirm -> reduces estimate by 100,000
      const dedId = cr.json.id || cr.json.item?.id;
      const conf = await postJson("/api/admin/deductions/confirm", { id: dedId, confirmed: true });
      assert.strictEqual(conf.status, 200);
      assert.strictEqual(conf.json.item.status, "approved");

      const stApp = await postJson("/api/admin/state", {});
      assert.strictEqual(stApp.json.batches.find((b) => b.branch === "NVK" && b.period === "2026-11").employees[0].estimate, 400000);

      const lst = await postJson("/api/admin/deductions", { branch: "NVK", period: "2026-11" });
      assert.strictEqual(lst.status, 200);
      assert.ok(lst.json.items.some((x) => x.id === dedId));
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }
  });

  console.log(`\nModule 4 Deductions Result: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error("Unhandled M4 test suite failure:", err);
  process.exit(1);
});
