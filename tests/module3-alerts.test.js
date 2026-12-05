"use strict";

/**
 * Black-box acceptance & regression test suite for Milestone 3 (Alert Center — R3):
 * 1. Zero-false-positive baseline on clean data (incl. payment-after-publish & later-onboarded staff)
 * 2. All 5 alert categories & sub-rules detected accurately (missing_attendance, payroll_mismatch, unpaid_payroll, incomplete_profile, sync_or_format_error)
 * 3. Priority sorting (critical -> high -> medium -> low), deduplication, counts & deep-link metadata
 * 4. Lock-free /api/admin/alerts execution & 6-role RBAC scoping (branch + inside/outside teamScope + employee rejection)
 * 5. Index.html alertsPage() UI, nav/tabs registry, _gasIdempotentReads, GAS safety & tests/server.js /api/admin/alerts HTTP round-trip
 *
 * Zero external npm dependencies (Node built-ins only).
 * Usage: node tests/module3-alerts.test.js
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

const EXT_BOOK_IDS = {
  NVK: "1IirHRGyc462QGDjLREEQSl5EPZEPI7HzFkBcXc5hrzk",
  LVT: "1OzFUi4PZBxShnLezj_BWBJ40rOkysZwzKs_psKvRJSM",
  CHUNG: "1kA6eV8mSe4aY0SXp5Xty-qOSIi_N0cb6JRHYQ3svGNE",
};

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

function createM3Sandbox(opts = {}) {
  const maCode = fs.readFileSync(MA_JS_PATH, "utf8");
  const scriptProps = new Map();
  const scriptCache = new Map();
  const books = new Map();
  let bookSeq = 1;
  let scriptLockBusy = false;

  if (opts.initialProps) {
    for (const [k, v] of Object.entries(opts.initialProps)) {
      if (v != null) scriptProps.set(k, String(v));
    }
  }

  function makeSheet(name, initialRows = [[""]]) {
    let data = initialRows.map((r) => r.slice());
    const sheetId = Math.floor(Math.random() * 100000) + 1;
    const makeRange = (r1, c1, nr, nc) => ({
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
      getDisplayValues: () => {
        const out = [];
        for (let i = 0; i < nr; i++) {
          const row = data[r1 - 1 + i] || [];
          const line = [];
          for (let j = 0; j < nc; j++) {
            const v = row[c1 - 1 + j];
            line.push(v == null ? "" : String(v));
          }
          out.push(line);
        }
        return out;
      },
      getValue: () => (data[r1 - 1] || [])[c1 - 1] ?? "",
      setValues: (vals) => {
        for (let i = 0; i < vals.length; i++) {
          const rIdx = r1 - 1 + i;
          while (data.length <= rIdx) data.push([]);
          for (let j = 0; j < vals[i].length; j++) {
            data[rIdx][c1 - 1 + j] = vals[i][j];
          }
        }
      },
    });
    return {
      getSheetId: () => sheetId,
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
      getRange: (a1OrR, c1, nr, nc) => {
        if (typeof a1OrR === "string") return makeRange(1, 1, 1, 2);
        return makeRange(a1OrR, c1, nr || 1, nc || 1);
      },
    };
  }

  function makeBook(title, customId = "", sheetSpecs = null) {
    const id = customId || "book-" + bookSeq++;
    const sheets = sheetSpecs
      ? sheetSpecs.map((s) => makeSheet(s.name, s.rows || [[""]]))
      : [makeSheet("Sheet1")];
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

  let extBehavior = opts.externalSheets || {};
  function setExternalSheets(next) {
    extBehavior = next || {};
    for (const [key, bookId] of Object.entries(EXT_BOOK_IDS)) {
      books.delete(bookId);
      const spec = extBehavior[key];
      if (spec && spec !== "throw" && spec !== "missing") {
        makeBook(spec.title || key + " Sheet", bookId, spec.sheets || []);
      }
    }
  }
  setExternalSheets(extBehavior);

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
      formatDate: (d, _tz, fmt) => {
        const dt = new Date(d.getTime() + 7 * 3600000);
        const y = dt.getUTCFullYear();
        const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
        const day = String(dt.getUTCDate()).padStart(2, "0");
        if (fmt === "yyyy-MM-dd") return `${y}-${m}-${day}`;
        return dt.toISOString();
      },
    },
    SpreadsheetApp: {
      create: (title) => makeBook(title),
      openById: (id) => {
        for (const [key, extId] of Object.entries(EXT_BOOK_IDS)) {
          if (id === extId) {
            if (extBehavior[key] === "throw") throw new Error("Mock permission denied for " + key);
            if (extBehavior[key] === "missing" || !extBehavior[key]) return null;
          }
        }
        return books.get(id) || null;
      },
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
    setExternalSheets,
  };
}

function loginAs(DQWEB, id, password) {
  const ch = DQWEB.call("/api/challenge", { id }, "");
  const proof = deriveProof(password, ch.salt);
  return DQWEB.call("/api/login", { id, proof }, "").token;
}

function writeCleanDbToStorage(ctx, dbObj) {
  dbObj._seedMergedV2 = 2;
  const dbId = ctx.scriptProps.get("DQ_DATABASE");
  const book = ctx.books.get(dbId);
  const sh = book.getSheetByName("Storage");
  const b64 = Buffer.from(JSON.stringify(dbObj), "utf8").toString("base64");
  const parts = b64.match(/[\s\S]{1,40000}/g) || [];
  const hash = Array.from(crypto.createHash("sha256").update(b64, "utf8").digest())
    .map((b) => (b < 0 ? b + 256 : b).toString(16).padStart(2, "0")).join("");
  ctx.scriptProps.delete("DQ_DB_CACHE_REV");
  sh.getRange(1, 1, parts.length + 1, 2).setValues([[parts.length, hash], ...parts.map((p) => [p, ""])]);
}

function buildCleanExternalSheets() {
  return {
    NVK: {
      title: "NVK Clean",
      sheets: [
        { name: "nguồn doanh thu CT", rows: [["Ngày", "Thứ", "TM", "HKD", "CK", "Tổng"], ["05/11/2026", "T5", "1000000", "2000000", "3000000", "6000000"]] },
        { name: "02_HoSoNhanVien", rows: [["Code", "ID", "Họ tên"], ["NV", "101", "NVK Bếp 101"]] },
        {
          name: "04_LichLam",
          rows: [
            ["Lịch tuần", "", "", "T2", "T3", "T4", "T5", "T6", "T7", "CN"],
            ["Code", "Họ tên", "Loại", "02/11/2026", "03/11/2026", "04/11/2026", "05/11/2026", "06/11/2026", "07/11/2026", "08/11/2026"],
            ["NV", "NVK Bếp 101", "FT", "Ca 1", "Ca 1", "Ca 1", "Ca 1", "Ca 1", "Ca 1", "OFF"],
          ],
        },
      ],
    },
    LVT: {
      title: "LVT Clean",
      sheets: [
        { name: "02_HoSoNhanVien", rows: [["Code", "ID", "Họ tên"], ["NV", "201", "LVT Bếp 201"]] },
        {
          name: "04_LichLam",
          rows: [
            ["Lịch tuần", "", "", "T2", "T3", "T4", "T5", "T6", "T7", "CN"],
            ["Code", "Họ tên", "Loại", "02/11/2026", "03/11/2026", "04/11/2026", "05/11/2026", "06/11/2026", "07/11/2026", "08/11/2026"],
            ["NV", "LVT Bếp 201", "FT", "Ca 1", "Ca 1", "Ca 1", "Ca 1", "Ca 1", "Ca 1", "OFF"],
          ],
        },
      ],
    },
    CHUNG: {
      title: "CHUNG Clean",
      sheets: [
        {
          name: "COGS ngày",
          rows: [
            ["H1"], ["H2"], ["H3"], ["H4"],
            ["05/11/2026", "10000000", "2000000", "2100000", "0", "0", "21%", "22%", "OK", "", "05/11/2026", "8000000", "1600000", "1700000", "0", "0", "21%", "22%", "OK"],
          ],
        },
      ],
    },
  };
}

function makeStoredUser(id, name, roleKey, branches, pass, extra = {}) {
  const cred = makeCredential(pass);
  const hash = crypto.createHash("sha256").update(cred.proof, "utf8").digest("hex");
  return {
    id,
    name,
    role: roleKey.startsWith("nhan_vien_") ? "employee" : "admin",
    roleKey,
    branches,
    salt: cred.salt,
    hash,
    iterations: 600000,
    active: true,
    pending: false,
    needsReset: false,
    revision: "rev_" + id,
    ...extra,
  };
}

function createCleanBaseDb(ctx, nowIso) {
  const deletedEmployees = {};
  for (const p of ctx.sandbox.dqEmployeeGroupSource_()) {
    if (p && p.key) deletedEmployees[p.key] = { key: p.key, deletedAt: nowIso };
  }
  return {
    version: 2,
    _seedMergedV2: 2,
    users: [
      makeStoredUser("owner_root", "Chủ đầu tư Gốc", "chu_dau_tu", ["NVK", "LVT", "CLT", "CTDM"], "owner-pass-1", { isRootOwner: true }),
      makeStoredUser("gm_user", "Tổng quản lý", "tong_quan_ly", ["NVK", "LVT", "CLT", "CTDM"], "gm-pass-1"),
      makeStoredUser("bm_nvk", "QL CN NVK", "quan_ly_chi_nhanh", ["NVK"], "bm-pass-1"),
      makeStoredUser("acc_nvk", "Kế toán NVK", "ke_toan", ["NVK"], "acc-pass-1"),
      makeStoredUser("dept_in_nvk", "QL Bếp NVK", "quan_ly_bo_phan", ["NVK"], "dept-in-1", { teamScope: "inside" }),
      makeStoredUser("dept_out_nvk", "QL Ngoài NVK", "quan_ly_bo_phan", ["NVK"], "dept-out-1", { teamScope: "outside" }),
      makeStoredUser("NVK-99101", "NVK Bếp 99101", "nhan_vien_dong_que", ["NVK"], "emp-101", { key: "NVK|99101" }),
      makeStoredUser("NVK-99102", "NVK Ngoài 99102", "nhan_vien_dong_que", ["NVK"], "emp-102", { key: "NVK|99102" }),
      makeStoredUser("NVK-99300", "NVK Mới T12", "nhan_vien_dong_que", ["NVK"], "emp-300", { key: "NVK|99300" }),
    ],
    employeeGroups: {
      "NVK|99101": { key: "NVK|99101", branch: "NVK", name: "NVK Bếp 99101", team: "inside", employment: "FT", sourcePeriod: "2026-11" },
      "NVK|99102": { key: "NVK|99102", branch: "NVK", name: "NVK Ngoài 99102", team: "outside", employment: "PT", sourcePeriod: "2026-11" },
      "NVK|99300": { key: "NVK|99300", branch: "NVK", name: "NVK Mới T12", team: "outside", employment: "PT", sourcePeriod: "2026-12" },
    },
    salaryProfiles: {
      "NVK|99101": { key: "NVK|99101", branch: "NVK", id: "99101", name: "NVK Bếp 99101", type: "monthly", hoursPerDay: 9, rate: 7500000, team: "inside", employment: "FT", sourcePeriod: "2026-11" },
      "NVK|99102": { key: "NVK|99102", branch: "NVK", id: "99102", name: "NVK Ngoài 99102", type: "hourly", hoursPerDay: 0, rate: 25000, team: "outside", employment: "PT", sourcePeriod: "2026-11" },
      "NVK|99300": { key: "NVK|99300", branch: "NVK", id: "99300", name: "NVK Mới T12", type: "hourly", hoursPerDay: 0, rate: 25000, team: "outside", employment: "PT", sourcePeriod: "2026-12" },
    },
    batches: {
      "2026-11|NVK": {
        branch: "NVK",
        period: "2026-11",
        published: true,
        publishedAt: "2026-11-30T10:00:00.000Z",
        contentUpdatedAt: "2026-11-30T09:00:00.000Z",
        updatedAt: "2026-11-30T12:00:00.000Z", // later payment did NOT stale content!
        locked: true,
        lockedAt: "2026-11-30T12:00:00.000Z",
        importedAt: "2026-11-30T08:00:00.000Z",
        rows: [
          { key: "NVK|99101", id: "99101", branch: "NVK", name: "NVK Bếp 99101", date: "2026-11-05", regular: 9, ot: 0, total: 9, in: "08:00", out: "17:00", warning: "" },
          { key: "NVK|99102", id: "99102", branch: "NVK", name: "NVK Ngoài 99102", date: "2026-11-05", regular: 8, ot: 0, total: 8, in: "09:00", out: "17:00", warning: "" },
        ],
      },
    },
    terms: {
      "2026-11|NVK|99101": { type: "monthly", ftKind: "normal", daysMode: "minus2", rate: 7500000, hoursPerDay: 9, otRate: null, allowance: 0, advance: 0, adjustment: 0, heldSalary: 0, tetReserve: 0, socialInsurance: 0, aiaInsurance: 0 },
      "2026-11|NVK|99102": { type: "hourly", ftKind: "normal", daysMode: "minus2", rate: 25000, hoursPerDay: 0, otRate: 25000, allowance: 0, advance: 0, adjustment: 0, heldSalary: 0, tetReserve: 0, socialInsurance: 0, aiaInsurance: 0 },
    },
    payments: [
      // NVK|99101: 9h * (7,500,000 / 28 / 9) = Math.round(9 * 7500000 / 28 / 9) = 267857
      { id: "pay_clean_1", operationId: "op_clean_1", key: "NVK|99101", period: "2026-11", amount: 267857, date: "2026-11-30", note: "Đủ", actor: "acc_nvk", at: "2026-11-30T12:00:00.000Z", voided: false },
      // NVK|99102: 8h * 25,000 = 200,000
      { id: "pay_clean_2", operationId: "op_clean_2", key: "NVK|99102", period: "2026-11", amount: 200000, date: "2026-11-30", note: "Đủ", actor: "acc_nvk", at: "2026-11-30T12:00:00.000Z", voided: false },
    ],
    requests: [],
    notifications: [],
    deletedEmployees,
    employeeAliases: {},
    retentionOpenings: {},
    retentionRefunds: {},
    audit: [],
    workflowSequence: 10,
  };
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

  console.log("=== ĐỒNG QUÊ Milestone 3 Alert Center Acceptance Suite ===");

  // -------------------------------------------------------------------------
  // 1. Zero-False-Positive Baseline on Clean Data
  // -------------------------------------------------------------------------
  await test("3.1 Zero-false-positive baseline on clean paid/published data (incl. payment after publish & later-onboarded sourcePeriod)", async () => {
    const nowIso = new Date().toISOString();
    const ctx = createM3Sandbox({
      externalSheets: buildCleanExternalSheets(),
      initialProps: {
        DQ_SOURCE_HOURLY_STATUS: JSON.stringify({ checkedAt: nowIso, title: "Clean", rows: 5 }),
        DQ_BRANCH_SYNC_STATUS: JSON.stringify({ at: nowIso, results: [{ quan: "NVK", canKiemTra: [] }] }),
      },
    });
    const { DQWEB } = ctx;

    // Initialize Storage book via setup, then replace with completely clean isolated DB
    DQWEB.call("/api/setup", { id: "owner_root", name: "Chủ đầu tư Gốc", credential: makeCredential("owner-pass-1") }, "");
    writeCleanDbToStorage(ctx, createCleanBaseDb(ctx, nowIso));
    const ownerToken = loginAs(DQWEB, "owner_root", "owner-pass-1");

    const res = DQWEB.call("/api/admin/alerts", { includeSheetsCheck: true }, ownerToken);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(
      res.alerts.length,
      0,
      `Clean DB with paid published batch & sourcePeriod=2026-12 employee MUST produce 0 alerts, got: ${JSON.stringify(res.alerts)}`,
    );
    assert.strictEqual(res.counts.total, 0);
  });

  // -------------------------------------------------------------------------
  // 2. All 5 Alert Categories Detected Accurately + Stale Published Rule
  // -------------------------------------------------------------------------
  await test("3.2 All 5 alert categories (16+ sub-rules) detected accurately with no false stale_published on payment", async () => {
    const nowIso = new Date().toISOString();
    const ctx = createM3Sandbox({
      externalSheets: {
        NVK: {
          title: "NVK Bad",
          sheets: [
            { name: "nguồn doanh thu CT", rows: [["Ngày", "Thứ", "TM", "HKD", "CK", "Tổng"], ["99/99/2026", "T5", "BAD", "2000", "3000", "6000"]] },
          ],
        },
        LVT: "throw",
        CHUNG: {
          title: "CHUNG OK",
          sheets: [
            { name: "COGS ngày", rows: [["H1"], ["H2"], ["H3"], ["H4"], ["05/11/2026", "10000000", "2000000", "2100000", "0", "0", "21%", "22%", "OK", "", "05/11/2026", "8000000", "1600000", "1700000", "0", "0", "21%", "22%", "OK"]] },
          ],
        },
      },
      initialProps: {
        DQ_SOURCE_HOURLY_STATUS: JSON.stringify({ error: "Timed out", checkedAt: nowIso }),
        DQ_BRANCH_SYNC_STATUS: JSON.stringify({ at: nowIso, results: [{ quan: "NVK", canKiemTra: ["Lỗi 04_LichLam"] }] }),
      },
    });
    const { DQWEB } = ctx;
    DQWEB.call("/api/setup", { id: "owner_root", name: "Chủ đầu tư Gốc", credential: makeCredential("owner-pass-1") }, "");

    const db = createCleanBaseDb(ctx, nowIso);
    // Add pending user
    db.users.push(makeStoredUser("pending_1", "Chờ duyệt", "nhan_vien_dong_que", ["NVK"], "p1", { active: false, pending: true }));

    // Employee missing attendance in 2026-11 NVK + missing team/employment + missing account
    db.employeeGroups["NVK|99104"] = { key: "NVK|99104", branch: "NVK", name: "NVK Thiếu công 99104", team: "", employment: "", sourcePeriod: "2026-11" };
    db.salaryProfiles["NVK|99104"] = { key: "NVK|99104", branch: "NVK", id: "99104", name: "NVK Thiếu công 99104", type: "hourly", hoursPerDay: 0, rate: 25000, team: "", employment: "", sourcePeriod: "2026-11" };
    // Active LVT employee with NO 2026-11|LVT batch (triggers missing_branch_batch)
    db.employeeGroups["LVT|99201"] = { key: "LVT|99201", branch: "LVT", name: "LVT Bếp 99201", team: "inside", employment: "FT", sourcePeriod: "2026-11" };
    db.salaryProfiles["LVT|99201"] = { key: "LVT|99201", branch: "LVT", id: "99201", name: "LVT Bếp 99201", type: "monthly", hoursPerDay: 9, rate: 7500000, team: "inside", employment: "FT", sourcePeriod: "2026-11" };

    // Create 2026-11|CLT batch covering payroll_mismatch, unpaid_payroll, missing_attendance row issues, malformed_db_record
    db.employeeGroups["CLT|99301"] = { key: "CLT|99301", branch: "CLT", name: "CLT CalcProb", team: "inside", employment: "FT", sourcePeriod: "2026-11" };
    db.employeeGroups["CLT|99302"] = { key: "CLT|99302", branch: "CLT", name: "CLT NegOverpay", team: "outside", employment: "PT", sourcePeriod: "2026-11" };
    db.employeeGroups["CLT|99303"] = { key: "CLT|99303", branch: "CLT", name: "CLT MissingTerms", team: "outside", employment: "PT", sourcePeriod: "2026-11" };
    db.employeeGroups["CLT|99304"] = { key: "CLT|99304", branch: "CLT", name: "CLT LockedUnpaid", team: "inside", employment: "FT", sourcePeriod: "2026-11" };

    db.batches["2026-11|CLT"] = {
      branch: "CLT",
      period: "2026-11",
      published: true,
      publishedAt: "2026-11-28T10:00:00.000Z",
      contentUpdatedAt: "2026-11-29T10:00:00.000Z", // contentUpdatedAt > publishedAt -> stale_published!
      updatedAt: "2026-11-29T10:00:00.000Z",
      locked: false,
      importedAt: "2026-11-28T08:00:00.000Z",
      rows: [
        // 99301: incomplete check-in/out + warning + row_hours_mismatch (9+1 !== 11) + calc_problem (hoursPerDay=0)
        { key: "CLT|99301", id: "99301", branch: "CLT", name: "CLT CalcProb", date: "2026-11-05", regular: 9, ot: 1, total: 11, in: "08:00", out: "", warning: "Thiếu giờ ra" },
        // 99302: negative_net_pay (advance 500000 > 200000) + malformed date
        { key: "CLT|99302", id: "99302", branch: "CLT", name: "CLT NegOverpay", date: "2026-11-31", regular: 8, ot: 0, total: 8, in: "08:00", out: "16:00", warning: "" },
        // 99303: missing terms (triggers missing_salary_config)
        { key: "CLT|99303", id: "99303", branch: "CLT", name: "CLT MissingTerms", date: "2026-11-05", regular: 8, ot: 0, total: 8, in: "08:00", out: "16:00", warning: "" },
        // 99304: published_unpaid (since CLT is unlocked & published) + overpaid on NVK|99102 below
        { key: "CLT|99304", id: "99304", branch: "CLT", name: "CLT LockedUnpaid", date: "2026-11-05", regular: 8, ot: 0, total: 8, in: "08:00", out: "16:00", warning: "" },
      ],
    };
    db.terms["2026-11|CLT|99301"] = { type: "monthly", ftKind: "normal", daysMode: "minus2", rate: 7500000, hoursPerDay: 0, allowance: 0, advance: 0, adjustment: 0 };
    db.terms["2026-11|CLT|99302"] = { type: "hourly", ftKind: "normal", daysMode: "minus2", rate: 25000, hoursPerDay: 0, otRate: 25000, allowance: 0, advance: 500000, adjustment: 0 };
    db.terms["2026-11|CLT|99304"] = { type: "hourly", ftKind: "normal", daysMode: "minus2", rate: 25000, hoursPerDay: 0, otRate: 25000, allowance: 0, advance: 0, adjustment: 0 };

    // Create 2026-11|CTDM locked unpaid batch (locked_unpaid = critical) & overpaid on NVK|99102
    db.employeeGroups["CTDM|99401"] = { key: "CTDM|99401", branch: "CTDM", name: "CTDM LockedUnpaid", team: "outside", employment: "PT", sourcePeriod: "2026-11" };
    db.batches["2026-11|CTDM"] = {
      branch: "CTDM",
      period: "2026-11",
      published: true,
      publishedAt: "2026-11-28T10:00:00.000Z",
      contentUpdatedAt: "2026-11-28T09:00:00.000Z",
      updatedAt: "2026-11-28T10:00:00.000Z",
      locked: true,
      importedAt: "2026-11-28T08:00:00.000Z",
      rows: [
        { key: "CTDM|99401", id: "99401", branch: "CTDM", name: "CTDM LockedUnpaid", date: "2026-11-05", regular: 8, ot: 0, total: 8, in: "08:00", out: "16:00", warning: "" },
      ],
    };
    db.terms["2026-11|CTDM|99401"] = { type: "hourly", ftKind: "normal", daysMode: "minus2", rate: 25000, hoursPerDay: 0, otRate: 25000, allowance: 0, advance: 0, adjustment: 0 };

    // Overpaid on NVK|99102
    db.payments.push({ id: "pay_over_1", operationId: "op_over_1", key: "NVK|99102", period: "2026-11", amount: 50000, date: "2026-11-30", note: "Trả dư", actor: "acc_nvk", at: "2026-11-30T13:00:00.000Z", voided: false });

    writeCleanDbToStorage(ctx, db);
    const ownerToken = loginAs(DQWEB, "owner_root", "owner-pass-1");

    const res = DQWEB.call("/api/admin/alerts", { includeSheetsCheck: true }, ownerToken);
    assert.strictEqual(res.ok, true);
    const codes = new Set(res.alerts.map((a) => a.code || a.rule || a.subType || a.type));
    const cats = new Set(res.alerts.map((a) => a.category));

    for (const cat of ["missing_attendance", "payroll_mismatch", "unpaid_payroll", "incomplete_profile", "sync_or_format_error"]) {
      assert.ok(cats.has(cat), `Missing alert category '${cat}' in ${JSON.stringify([...cats])}`);
    }

    const expectedSubRules = [
      "missing_branch_batch",
      "employee_no_attendance",
      "incomplete_checkin_out",
      "attendance_warning",
      "calc_problem",
      "row_hours_mismatch",
      "negative_net_pay",
      "overpaid_salary",
      "stale_published",
      "locked_unpaid",
      "published_unpaid",
      "missing_salary_config",
      "missing_group_or_employment",
      "pending_or_missing_account",
      "hourly_sync_error",
      "branch_sync_error",
      "sheets_health_error",
      "malformed_db_record",
    ];
    for (const rule of expectedSubRules) {
      assert.ok(
        codes.has(rule) || res.alerts.some((a) => String(a.id || "").includes(rule)),
        `Expected alert sub-rule '${rule}' to be detected; got codes=${JSON.stringify([...codes])}`,
      );
    }

    // Verify NVK batch (contentUpdatedAt <= publishedAt, updatedAt > publishedAt) did NOT trigger stale_published!
    const nvkStale = res.alerts.filter((a) => (a.code === "stale_published" || String(a.id).includes("stale_published")) && a.branch === "NVK");
    assert.strictEqual(nvkStale.length, 0, "NVK payment-after-publish MUST NOT trigger stale_published");
  });

  // -------------------------------------------------------------------------
  // 3. Priority Sorting, Deduplication, Counts & Deep-Link Metadata
  // -------------------------------------------------------------------------
  await test("3.3 Alert sorting (critical->high->medium->low), deduplication, counts & deep-link targetTab metadata", async () => {
    const nowIso = new Date().toISOString();
    const ctx = createM3Sandbox({
      externalSheets: buildCleanExternalSheets(),
      initialProps: {
        DQ_SOURCE_HOURLY_STATUS: JSON.stringify({ error: "Sync err", checkedAt: nowIso }),
      },
    });
    const { DQWEB } = ctx;
    DQWEB.call("/api/setup", { id: "owner_root", name: "Chủ đầu tư Gốc", credential: makeCredential("owner-pass-1") }, "");

    const db = createCleanBaseDb(ctx, nowIso);
    db.employeeGroups["NVK|99104"] = { key: "NVK|99104", branch: "NVK", name: "NVK Unlinked 99104", team: "", employment: "", sourcePeriod: "2026-11" };
    db.salaryProfiles["NVK|99104"] = { key: "NVK|99104", branch: "NVK", id: "99104", name: "NVK Unlinked 99104", type: "hourly", hoursPerDay: 0, rate: 25000, team: "", employment: "", sourcePeriod: "2026-11" };
    db.batches["2026-11|NVK"].rows.push({
      key: "NVK|99105", id: "99105", branch: "NVK", name: "NVK Neg 99105", date: "2026-11-05", regular: 8, ot: 0, total: 8, in: "08:00", out: "", warning: "Warn",
    });
    db.terms["2026-11|NVK|99105"] = { type: "hourly", ftKind: "normal", daysMode: "minus2", rate: 25000, hoursPerDay: 0, otRate: 25000, allowance: 0, advance: 500000, adjustment: 0 };
    writeCleanDbToStorage(ctx, db);
    const ownerToken = loginAs(DQWEB, "owner_root", "owner-pass-1");

    const res = DQWEB.call("/api/admin/alerts", {}, ownerToken);
    assert.ok(res.alerts.length >= 4);

    // Deduplication
    const ids = res.alerts.map((a) => a.id);
    assert.strictEqual(new Set(ids).size, ids.length, "Alert IDs must be deduplicated");

    // Priority order
    const rank = { critical: 0, high: 1, medium: 2, low: 3 };
    for (let i = 1; i < res.alerts.length; i++) {
      assert.ok(
        rank[res.alerts[i - 1].severity] <= rank[res.alerts[i].severity],
        `Alerts out of severity order at index ${i}: ${res.alerts[i - 1].severity} before ${res.alerts[i].severity}`,
      );
    }

    // Counts parity
    assert.strictEqual(res.counts.total, res.alerts.length);
    assert.strictEqual(res.counts.critical, res.alerts.filter((a) => a.severity === "critical").length);
    assert.strictEqual(res.counts.high, res.alerts.filter((a) => a.severity === "high").length);
    assert.strictEqual(res.counts.medium, res.alerts.filter((a) => a.severity === "medium").length);
    assert.strictEqual(res.counts.low, res.alerts.filter((a) => a.severity === "low").length);

    // Deep-link metadata
    for (const a of res.alerts) {
      assert.ok(typeof a.targetTab === "string" && a.targetTab.length > 0, `Alert ${a.id} missing targetTab`);
      assert.strictEqual(typeof a.branch, "string", `Alert ${a.id} branch must be string`);
      assert.ok(
        a.branch.length > 0 || a.targetId === "hourly_sync" || a.targetId === "branch_sync",
        `Alert ${a.id} missing branch or global targetId`,
      );
      assert.ok(typeof a.title === "string" && a.title.length > 0, `Alert ${a.id} missing title`);
    }

    // Category & severity filters
    const onlyCrit = DQWEB.call("/api/admin/alerts", { severity: "critical" }, ownerToken);
    assert.ok(onlyCrit.alerts.every((a) => a.severity === "critical"));
    const onlyProf = DQWEB.call("/api/admin/alerts", { category: "incomplete_profile" }, ownerToken);
    assert.ok(onlyProf.alerts.length >= 1 && onlyProf.alerts.every((a) => a.category === "incomplete_profile"));
  });

  // -------------------------------------------------------------------------
  // 4. Lock-Free Execution & 6-Role RBAC Scoping
  // -------------------------------------------------------------------------
  await test("3.4 /api/admin/alerts is lock-free and enforces branch + inside/outside teamScope RBAC", async () => {
    const nowIso = new Date().toISOString();
    const ctx = createM3Sandbox({
      externalSheets: buildCleanExternalSheets(),
      initialProps: {
        DQ_SOURCE_HOURLY_STATUS: JSON.stringify({ checkedAt: nowIso, title: "Clean", rows: 5 }),
      },
    });
    const { DQWEB } = ctx;
    DQWEB.call("/api/setup", { id: "owner_root", name: "Chủ đầu tư Gốc", credential: makeCredential("owner-pass-1") }, "");

    const db = createCleanBaseDb(ctx, nowIso);
    // Add inside alert on NVK|99101 (incomplete out), outside alert on NVK|99102 (warning), and LVT alert on LVT|99201 (missing batch)
    db.batches["2026-11|NVK"].rows[0].out = ""; // NVK|99101 inside
    db.batches["2026-11|NVK"].rows[1].warning = "Cảnh báo ngoài"; // NVK|99102 outside
    db.employeeGroups["LVT|99201"] = { key: "LVT|99201", branch: "LVT", name: "LVT Bếp 99201", team: "inside", employment: "FT", sourcePeriod: "2026-11" };
    db.salaryProfiles["LVT|99201"] = { key: "LVT|99201", branch: "LVT", id: "99201", name: "LVT Bếp 99201", type: "monthly", hoursPerDay: 9, rate: 7500000, team: "inside", employment: "FT", sourcePeriod: "2026-11" };
    writeCleanDbToStorage(ctx, db);

    const bmToken = loginAs(DQWEB, "bm_nvk", "bm-pass-1");
    const accToken = loginAs(DQWEB, "acc_nvk", "acc-pass-1");
    const inToken = loginAs(DQWEB, "dept_in_nvk", "dept-in-1");
    const outToken = loginAs(DQWEB, "dept_out_nvk", "dept-out-1");
    const empToken = loginAs(DQWEB, "NVK-99102", "emp-102");

    // Lock-free under busy ScriptLock
    ctx.setBusy(true);
    const bmRes = DQWEB.call("/api/admin/alerts", {}, bmToken);
    ctx.setBusy(false);
    assert.strictEqual(bmRes.ok, true);
    assert.strictEqual(bmRes.alerts.some((a) => a.branch === "LVT"), false, "NVK branch manager must NOT see LVT alerts");
    assert.ok(bmRes.alerts.some((a) => a.employeeKey === "NVK|99101") && bmRes.alerts.some((a) => a.employeeKey === "NVK|99102"));

    const accRes = DQWEB.call("/api/admin/alerts", {}, accToken);
    assert.strictEqual(accRes.alerts.some((a) => a.branch === "LVT"), false, "NVK accountant must NOT see LVT alerts");

    const inRes = DQWEB.call("/api/admin/alerts", {}, inToken);
    assert.ok(inRes.alerts.some((a) => a.employeeKey === "NVK|99101"), "Inside dept manager must see NVK|99101 inside alert");
    assert.strictEqual(inRes.alerts.some((a) => a.employeeKey === "NVK|99102"), false, "Inside dept manager must NOT see NVK|99102 outside alert");
    assert.strictEqual(inRes.alerts.some((a) => a.branch === "LVT"), false);

    const outRes = DQWEB.call("/api/admin/alerts", {}, outToken);
    assert.ok(outRes.alerts.some((a) => a.employeeKey === "NVK|99102"), "Outside dept manager must see NVK|99102 outside alert");
    assert.strictEqual(outRes.alerts.some((a) => a.employeeKey === "NVK|99101"), false, "Outside dept manager must NOT see NVK|99101 inside alert");
    assert.strictEqual(outRes.alerts.some((a) => a.branch === "LVT"), false);

    assert.throws(() => DQWEB.call("/api/admin/alerts", {}, empToken), Error, "Employee must be rejected from /api/admin/alerts");
  });

  // -------------------------------------------------------------------------
  // 5. Frontend alertsPage(), Tabs Registry, GAS Safety & tests/server.js Parity
  // -------------------------------------------------------------------------
  await test("3.5 Index.html alertsPage() UI, nav/tabs registry, _gasIdempotentReads, GAS safety & tests/server.js /api/admin/alerts round-trip", async () => {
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
    assert.ok(idemMatch && idemMatch[1].includes("/api/admin/alerts"), "_gasIdempotentReads must include /api/admin/alerts");
    assert.ok(retryMatch && retryMatch[1].includes("/api/admin/alerts"), "_gasSafeRetryActions must include /api/admin/alerts");

    // Check navigation & tabs registration for "alerts"
    assert.ok(mainCode.includes("alertsPage"), "Index.html must define alertsPage");
    const alertsFn = sliceFn(mainCode, "alertsPage");
    assert.ok(alertsFn.includes("/api/admin/alerts"), "alertsPage must call /api/admin/alerts");
    assert.ok(alertsFn.includes("Xử lý ngay"), "alertsPage must render 'Xử lý ngay' deep-link action");
    assert.ok(mainCode.includes('case "alerts"') || mainCode.includes('tab === "alerts"'), "admin() must route 'alerts' tab");

    // Check backend + frontend tabs include "alerts" for roles with canViewAlerts
    const ctx = createM3Sandbox();
    for (const roleKey of ["chu_dau_tu", "tong_quan_ly", "quan_ly_chi_nhanh", "ke_toan", "quan_ly_bo_phan"]) {
      const acc = ctx.sandbox.dqResolveUserAccess_({ id: "u_" + roleKey, role: "admin", roleKey, branches: ["NVK"], teamScope: "inside" });
      assert.ok(acc.tabs.includes("alerts"), `Mã.js dqResolveUserAccess_ tabs for ${roleKey} must include 'alerts'`);
    }
    const empAcc = ctx.sandbox.dqResolveUserAccess_({ id: "NVK-1", key: "NVK|1", role: "employee", roleKey: "nhan_vien_dong_que" });
    assert.strictEqual(empAcc.tabs.includes("alerts"), false, "Employee tabs must NOT include 'alerts'");

    // Check tests/server.js no duplicate cases & /api/admin/alerts HTTP round-trip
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
      const res = await postJson("/api/admin/alerts", {});
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.json.ok, true);
      assert.ok(res.json.counts && Array.isArray(res.json.alerts), "tests/server.js /api/admin/alerts must return { ok: true, counts, alerts }");

      const rpcRes = await postJson("/api/rpc", { action: "/api/admin/alerts", data: {} });
      assert.strictEqual(rpcRes.status, 200);
      assert.strictEqual(rpcRes.json.ok, true);
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }
  });

  console.log(`\nModule 3 Alerts Result: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error("Unhandled M3 test suite failure:", err);
  process.exit(1);
});
