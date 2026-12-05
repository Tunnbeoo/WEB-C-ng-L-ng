"use strict";

/**
 * Black-box acceptance & regression test suite for Milestone 1 (Foundation):
 * 1. 6-role RBAC & branch/department scoping (Mã.js + Index.html DQ_ROLES / resolveUserAccess)
 * 2. Mandatory confirmation guards (backend compat/dryRun/confirmed:false + Index.html dqConfirm)
 * 3. Google Sheets Safe Mode & read-only format validation (/api/admin/sheets/health)
 * 4. Third-party integration stubs (/api/admin/integrations/status & /api/admin/integrations/check)
 * 5. GAS & guardrails parity + tests/server.js M1 HTTP/RPC smoke checks
 *
 * Zero external npm dependencies (Node built-ins only).
 * Usage: node tests/module1-foundation.test.js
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
const ATTENDANCE_HTML_PATH = path.join(ROOT_DIR, "Attendance.html");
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

function loadIndexRbacFromHtml(indexHtml) {
  const blocks = extractScriptBlocks(indexHtml);
  assert.ok(blocks.length >= 4, "Expected at least 4 script blocks in Index.html");
  const mainCode = blocks[1].code;
  const startIdx = mainCode.indexOf("const DQ_BRANCHES =");
  assert.ok(startIdx >= 0, "Missing DQ_BRANCHES in Index.html script[1]");
  const resolveFn = sliceFn(mainCode, "resolveUserAccess");
  const resolveEndIdx = mainCode.indexOf(resolveFn) + resolveFn.length;
  const snippet = mainCode.slice(startIdx, resolveEndIdx);
  const sandbox = { console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, RegExp, JSON };
  vm.createContext(sandbox);
  vm.runInContext(
    snippet + "\nthis.__DQ_EXPORTS = { DQ_BRANCHES, DQ_ROLES, resolveUserAccess, dqNormalizeBranch };",
    sandbox,
    { filename: "Index.html#rbac" },
  );
  return sandbox.__DQ_EXPORTS;
}

function createM1Sandbox(opts = {}) {
  const maCode = fs.readFileSync(MA_JS_PATH, "utf8");
  const scriptProps = new Map();
  const scriptCache = new Map();
  const books = new Map();
  let bookSeq = 1;
  let scriptLockBusy = false;
  let storageReads = 0;
  let externalWrites = [];

  if (opts.initialProps) {
    for (const [k, v] of Object.entries(opts.initialProps)) {
      if (v != null) scriptProps.set(k, String(v));
    }
  }

  function makeSheet(name, initialRows = [[""]], isExternal = false, bookKey = "") {
    let data = initialRows.map((r) => r.slice());
    let hidden = false;
    const sheetId = Math.floor(Math.random() * 100000) + 1;
    const recordExtWrite = (op) => {
      if (isExternal) externalWrites.push({ bookKey, sheet: name, op });
    };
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
      getValue: () => {
        const row = data[r1 - 1] || [];
        return row[c1 - 1] ?? "";
      },
      getFormulas: () => {
        const out = [];
        for (let i = 0; i < nr; i++) {
          out.push(new Array(nc).fill(""));
        }
        return out;
      },
      setValues: (vals) => {
        recordExtWrite("setValues");
        for (let i = 0; i < vals.length; i++) {
          const rIdx = r1 - 1 + i;
          while (data.length <= rIdx) data.push([]);
          for (let j = 0; j < vals[i].length; j++) {
            data[rIdx][c1 - 1 + j] = vals[i][j];
          }
        }
      },
      clearContent: () => {
        recordExtWrite("clearContent");
      },
      setNote: () => {
        recordExtWrite("setNote");
      },
      setNumberFormat: () => {
        recordExtWrite("setNumberFormat");
      },
    });

    return {
      getSheetId: () => sheetId,
      getName: () => name,
      setName: (n) => { recordExtWrite("setName"); name = n; },
      isSheetHidden: () => hidden,
      hideSheet: () => { recordExtWrite("hideSheet"); hidden = true; },
      showColumns: () => { recordExtWrite("showColumns"); },
      hideColumns: () => { recordExtWrite("hideColumns"); },
      setFrozenRows: () => { recordExtWrite("setFrozenRows"); },
      getLastRow: () => data.length,
      getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 0),
      getFrozenRows: () => 1,
      getFormUrl: () => (name === "Đăng kí lịch" ? "https://docs.google.com/forms/d/mock/viewform" : null),
      getDataRange: () => ({
        getValues: () => {
          if (name === "Storage") storageReads++;
          return data.map((r) => r.slice());
        },
        getDisplayValues: () => data.map((r) => r.map((v) => (v == null ? "" : String(v)))),
      }),
      getMaxRows: () => Math.max(data.length, 100),
      getMaxColumns: () => Math.max(data.reduce((m, r) => Math.max(m, r.length), 0), 26),
      insertRowsAfter: (_after, count) => {
        recordExtWrite("insertRowsAfter");
        for (let i = 0; i < count; i++) data.push(["", ""]);
      },
      insertColumnsAfter: () => {
        recordExtWrite("insertColumnsAfter");
      },
      copyTo: (targetBook) => {
        recordExtWrite("copyTo");
        return targetBook.insertSheet(name + "_copy");
      },
      getRange: (a1OrR, c1, nr, nc) => {
        if (typeof a1OrR === "string") {
          if (a1OrR === "A1:B1") return makeRange(1, 1, 1, 2);
          return makeRange(1, 1, 1, 1);
        }
        return makeRange(a1OrR, c1, nr || 1, nc || 1);
      },
    };
  }

  function makeBook(title, customId = "", sheetSpecs = null, isExternal = false, bookKey = "") {
    const id = customId || "book-" + bookSeq++;
    const sheets = sheetSpecs
      ? sheetSpecs.map((s) => makeSheet(s.name, s.rows || [[""]], isExternal, bookKey))
      : [makeSheet("Sheet1", [[""]], isExternal, bookKey)];
    const bk = {
      getId: () => id,
      getName: () => title,
      getSheets: () => sheets,
      getSheetByName: (n) => sheets.find((s) => s.getName() === n) || null,
      insertSheet: (n) => {
        if (isExternal) externalWrites.push({ bookKey, sheet: n, op: "insertSheet" });
        const sh = makeSheet(n, [[""]], isExternal, bookKey);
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
        makeBook(spec.title || key + " Sheet", bookId, spec.sheets || [], true, key);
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
      getUserLock: () => ({
        tryLock: () => true,
        releaseLock: () => {},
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
            if (extBehavior[key] === "throw") {
              throw new Error("Mock permission denied for " + key);
            }
            if (extBehavior[key] === "missing" || !extBehavior[key]) {
              return null;
            }
          }
        }
        return books.get(id) || null;
      },
      flush: () => {},
    },
    DriveApp: { getFilesByName: () => ({ hasNext: () => false }) },
    FormApp: {
      openByUrl: () => {
        externalWrites.push({ bookKey: "FORM", sheet: "Form", op: "openByUrl" });
        throw new Error("FormApp should not be mutated in Safe Mode");
      },
    },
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
    setBusy: (v) => { scriptLockBusy = !!v; },
    setExternalSheets,
    getExternalWrites: () => externalWrites.slice(),
    clearExternalWrites: () => { externalWrites = []; },
    getStorageReads: () => storageReads,
    resetStorageReads: () => { storageReads = 0; },
  };
}

function loginAs(DQWEB, id, password) {
  const ch = DQWEB.call("/api/challenge", { id }, "");
  const proof = deriveProof(password, ch.salt, ch.iterations);
  const res = DQWEB.call("/api/login", { id, proof }, "");
  return res.token;
}

function seedBaseUsersAndData(DQWEB) {
  const ownerCred = makeCredential("owner-pass-1");
  DQWEB.call("/api/setup", { id: "owner_root", name: "Chủ đầu tư Gốc", credential: ownerCred }, "");
  const ownerToken = loginAs(DQWEB, "owner_root", "owner-pass-1");

  // Import attendance for NVK (inside + outside) and LVT (inside + outside) in 2026-11
  const importBranch = (branch, rows) => {
    DQWEB.call("/api/admin/import", {
      version: 1,
      source: "dongque-chamcong",
      branch,
      period: "2026-11",
      replace: true,
      detail: rows,
    }, ownerToken);
  };

  importBranch("NVK", [
    { "ID Người": "101", "Tên": "NVK Bếp 101", "Ngày": "05/11/2026", "Giờ thường": 9, "Giờ OT": 1, "Giờ tính công (đã gồm OT)": 10, "Loại ca": "Bếp" },
    { "ID Người": "102", "Tên": "NVK Ngoài 102", "Ngày": "05/11/2026", "Giờ thường": 8, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 8, "Loại ca": "PV" },
  ]);
  importBranch("LVT", [
    { "ID Người": "201", "Tên": "LVT Bếp 201", "Ngày": "05/11/2026", "Giờ thường": 9, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 9, "Loại ca": "Bếp" },
    { "ID Người": "202", "Tên": "LVT Ngoài 202", "Ngày": "05/11/2026", "Giờ thường": 8, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 8, "Loại ca": "PV" },
  ]);

  // Assign inside/outside teams cleanly
  DQWEB.call("/api/admin/employee-group", { key: "NVK|101", team: "inside", employment: "FT" }, ownerToken);
  DQWEB.call("/api/admin/employee-group", { key: "NVK|102", team: "outside", employment: "PT" }, ownerToken);
  DQWEB.call("/api/admin/employee-group", { key: "LVT|201", team: "inside", employment: "FT" }, ownerToken);
  DQWEB.call("/api/admin/employee-group", { key: "LVT|202", team: "outside", employment: "PT" }, ownerToken);

  // Set terms for all 4 employees
  for (const [br, empId, type, rate, hpd] of [
    ["NVK", "101", "monthly", 7500000, 9],
    ["NVK", "102", "hourly", 25000, 0],
    ["LVT", "201", "monthly", 7500000, 9],
    ["LVT", "202", "hourly", 25000, 0],
  ]) {
    DQWEB.call("/api/admin/terms", {
      branch: br,
      period: "2026-11",
      employeeId: empId,
      terms: { type, rate, hoursPerDay: hpd, otRate: type === "hourly" ? rate : null, allowance: 0, advance: 0, adjustment: 0 },
    }, ownerToken);
  }

  // Create accounts for all 6 canonical roles
  const createRoleAccount = (payload, pass) => {
    DQWEB.call("/api/admin/users", { ...payload, credential: makeCredential(pass) }, ownerToken);
    return loginAs(DQWEB, payload.id || `${payload.branch}-${payload.employeeId}`, pass);
  };

  const gmToken = createRoleAccount({
    id: "gm_user",
    name: "Tổng quản lý Test",
    roleKey: "tong_quan_ly",
  }, "gm-pass-1");

  const bmNvkToken = createRoleAccount({
    id: "bm_nvk",
    name: "Quản lý CN NVK",
    roleKey: "quan_ly_chi_nhanh",
    branches: ["NVK"],
  }, "bm-pass-1");

  const accNvkToken = createRoleAccount({
    id: "acc_nvk",
    name: "Kế toán NVK",
    roleKey: "ke_toan",
    branches: ["NVK"],
  }, "acc-pass-1");

  const deptInNvkToken = createRoleAccount({
    id: "dept_in_nvk",
    name: "QL Bộ phận Bếp NVK",
    roleKey: "quan_ly_bo_phan",
    branches: ["NVK"],
    teamScope: "inside",
  }, "dept-in-1");

  const deptOutNvkToken = createRoleAccount({
    id: "dept_out_nvk",
    name: "QL Bộ phận Ngoài NVK",
    roleKey: "quan_ly_bo_phan",
    branches: ["NVK"],
    teamScope: "outside",
  }, "dept-out-1");

  const empNvkToken = createRoleAccount({
    branch: "NVK",
    employeeId: "102",
    name: "NVK Ngoài 102",
  }, "emp-pass-1");

  return {
    ownerToken,
    gmToken,
    bmNvkToken,
    accNvkToken,
    deptInNvkToken,
    deptOutNvkToken,
    empNvkToken,
  };
}

function assertConfirmBlocked(fn, label) {
  let threw = false;
  let res = null;
  try {
    res = fn();
  } catch (e) {
    threw = true;
  }
  if (!threw) {
    assert.ok(
      res && res.confirmRequired === true && res.ok !== true,
      `${label}: expected Error or { confirmRequired: true }, got ${JSON.stringify(res)}`,
    );
  }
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

  console.log("=== ĐỒNG QUÊ Milestone 1 Foundation Acceptance Suite ===");

  // -------------------------------------------------------------------------
  // 1. 6-Role RBAC & Permission Matrix Parity (Mã.js + Index.html)
  // -------------------------------------------------------------------------
  await test("1.1 6-role RBAC matrix parity (Mã.js dqResolveUserAccess_ & Index.html DQ_ROLES/resolveUserAccess) + legacy roles", async () => {
    const ctx = createM1Sandbox();
    const { sandbox } = ctx;
    const indexHtml = fs.readFileSync(INDEX_HTML_PATH, "utf8");
    const feRbac = loadIndexRbacFromHtml(indexHtml);

    const expectedMatrix = [
      {
        label: "chu_dau_tu",
        user: { id: "u1", role: "admin", roleKey: "chu_dau_tu", isRootOwner: true },
        group: "owner",
        teamScope: "all",
        branches: ["NVK", "LVT", "CLT", "CTDM"],
        perms: {
          canViewHub: true, canViewOverview: true, canViewPayroll: true, canReconcile: true,
          canImportAttendance: true, canEditAttendance: true, canImportSalary: true, canEditTerms: true,
          canPublish: true, canLock: true, canEditRetention: true, canViewPayments: true, canPay: true,
          canViewDeductions: true, canCreateDeduction: true, canConfirmDeduction: true, canDeleteDeduction: true,
          canViewAlerts: true, canViewAudit: true, canViewAccounts: true, canManageAccounts: true,
          canAssignRoles: true, canEditGroups: true, canViewSheets: true, canManageZalo: true, canBackup: true,
        },
      },
      {
        label: "tong_quan_ly",
        user: { id: "u2", role: "admin", roleKey: "tong_quan_ly" },
        group: "owner",
        teamScope: "all",
        branches: ["NVK", "LVT", "CLT", "CTDM"],
        perms: {
          canViewHub: true, canViewOverview: true, canViewPayroll: true, canReconcile: true,
          canImportAttendance: true, canEditAttendance: true, canImportSalary: true, canEditTerms: true,
          canPublish: true, canLock: true, canEditRetention: true, canViewPayments: true, canPay: true,
          canViewDeductions: true, canCreateDeduction: true, canConfirmDeduction: true, canDeleteDeduction: true,
          canViewAlerts: true, canViewAudit: true, canViewAccounts: true, canManageAccounts: true,
          canAssignRoles: true, canEditGroups: true, canViewSheets: true, canManageZalo: true, canBackup: true,
        },
      },
      {
        label: "quan_ly_chi_nhanh (multi-branch subset)",
        user: { id: "u3", role: "admin", roleKey: "quan_ly_chi_nhanh", branches: ["NVK", "CLT"] },
        group: "manager",
        teamScope: "all",
        branches: ["NVK", "CLT"],
        perms: {
          canViewHub: true, canViewOverview: true, canViewPayroll: true, canReconcile: true,
          canImportAttendance: true, canEditAttendance: true, canImportSalary: true, canEditTerms: true,
          canPublish: true, canLock: false, canEditRetention: false, canViewPayments: false, canPay: false,
          canViewDeductions: true, canCreateDeduction: true, canConfirmDeduction: false, canDeleteDeduction: false,
          canViewAlerts: true, canViewAudit: true, canViewAccounts: true, canManageAccounts: true,
          canAssignRoles: false, canEditGroups: true, canViewSheets: true, canManageZalo: true, canBackup: false,
        },
      },
      {
        label: "ke_toan (multi-branch subset)",
        user: { id: "u4", role: "admin", roleKey: "ke_toan", branches: ["LVT", "CTDM"] },
        group: "accountant",
        teamScope: "all",
        branches: ["LVT", "CTDM"],
        perms: {
          canViewHub: true, canViewOverview: true, canViewPayroll: true, canReconcile: true,
          canImportAttendance: true, canEditAttendance: true, canImportSalary: true, canEditTerms: true,
          canPublish: true, canLock: true, canEditRetention: true, canViewPayments: true, canPay: true,
          canViewDeductions: true, canCreateDeduction: true, canConfirmDeduction: true, canDeleteDeduction: true,
          canViewAlerts: true, canViewAudit: true, canViewAccounts: false, canManageAccounts: false,
          canAssignRoles: false, canEditGroups: true, canViewSheets: true, canManageZalo: false, canBackup: false,
        },
      },
      {
        label: "quan_ly_bo_phan (inside)",
        user: { id: "u5", role: "admin", roleKey: "quan_ly_bo_phan", branches: ["NVK", "LVT"], teamScope: "inside" },
        group: "manager",
        teamScope: "inside",
        branches: ["NVK", "LVT"],
        perms: {
          canViewHub: false, canViewOverview: false, canViewPayroll: true, canReconcile: false,
          canImportAttendance: false, canEditAttendance: true, canImportSalary: false, canEditTerms: false,
          canPublish: false, canLock: false, canEditRetention: false, canViewPayments: false, canPay: false,
          canViewDeductions: true, canCreateDeduction: true, canConfirmDeduction: false, canDeleteDeduction: false,
          canViewAlerts: true, canViewAudit: true, canViewAccounts: true, canManageAccounts: false,
          canAssignRoles: false, canEditGroups: false, canViewSheets: false, canManageZalo: false, canBackup: false,
        },
      },
      {
        label: "quan_ly_bo_phan (outside)",
        user: { id: "u6", role: "admin", roleKey: "quan_ly_bo_phan", branches: ["CLT"], teamScope: "outside" },
        group: "manager",
        teamScope: "outside",
        branches: ["CLT"],
        perms: {
          canViewHub: false, canViewOverview: false, canViewPayroll: true, canReconcile: false,
          canImportAttendance: false, canEditAttendance: true, canImportSalary: false, canEditTerms: false,
          canPublish: false, canLock: false, canEditRetention: false, canViewPayments: false, canPay: false,
          canViewDeductions: true, canCreateDeduction: true, canConfirmDeduction: false, canDeleteDeduction: false,
          canViewAlerts: true, canViewAudit: true, canViewAccounts: true, canManageAccounts: false,
          canAssignRoles: false, canEditGroups: false, canViewSheets: false, canManageZalo: false, canBackup: false,
        },
      },
      {
        label: "nhan_vien_dong_que",
        user: { id: "NVK-10", key: "NVK|10", role: "employee", roleKey: "nhan_vien_dong_que" },
        group: "employee",
        teamScope: "self",
        branches: ["NVK"],
        perms: {
          canViewHub: false, canViewOverview: false, canViewPayroll: false, canReconcile: false,
          canImportAttendance: false, canEditAttendance: false, canImportSalary: false, canEditTerms: false,
          canPublish: false, canLock: false, canEditRetention: false, canViewPayments: false, canPay: false,
          canViewDeductions: false, canCreateDeduction: false, canConfirmDeduction: false, canDeleteDeduction: false,
          canViewAlerts: false, canViewAudit: false, canViewAccounts: false, canManageAccounts: false,
          canAssignRoles: false, canEditGroups: false, canViewSheets: false, canManageZalo: false, canBackup: false,
        },
      },
      {
        label: "nhan_vien_cui",
        user: { id: "CLT-20", key: "CLT|20", role: "employee", roleKey: "nhan_vien_cui" },
        group: "employee",
        teamScope: "self",
        branches: ["CLT"],
        perms: {
          canViewHub: false, canViewOverview: false, canViewPayroll: false, canReconcile: false,
          canImportAttendance: false, canEditAttendance: false, canImportSalary: false, canEditTerms: false,
          canPublish: false, canLock: false, canEditRetention: false, canViewPayments: false, canPay: false,
          canViewDeductions: false, canCreateDeduction: false, canConfirmDeduction: false, canDeleteDeduction: false,
          canViewAlerts: false, canViewAudit: false, canViewAccounts: false, canManageAccounts: false,
          canAssignRoles: false, canEditGroups: false, canViewSheets: false, canManageZalo: false, canBackup: false,
        },
      },
    ];

    for (const tc of expectedMatrix) {
      assert.ok(feRbac.DQ_ROLES[tc.user.roleKey], `Index.html DQ_ROLES missing ${tc.user.roleKey}`);
      const be = sandbox.dqResolveUserAccess_(tc.user);
      const fe = feRbac.resolveUserAccess(tc.user);
      for (const [side, acc] of [["Mã.js", be], ["Index.html", fe]]) {
        assert.strictEqual(acc.roleGroup, tc.group, `${side} ${tc.label} roleGroup`);
        assert.strictEqual(acc.teamScope, tc.teamScope, `${side} ${tc.label} teamScope`);
        assert.deepStrictEqual([...acc.branches].sort(), [...tc.branches].sort(), `${side} ${tc.label} branches`);
        for (const [permKey, expectedVal] of Object.entries(tc.perms)) {
          assert.strictEqual(
            acc.permissions[permKey],
            expectedVal,
            `${side} ${tc.label} permissions.${permKey} expected ${expectedVal}, got ${acc.permissions[permKey]}`,
          );
        }
      }
    }

    // Legacy roles preserved
    for (const legacyKey of [
      "ke_toan_cui", "ke_toan_dong_que", "quan_ly_cui", "quan_ly_dong_que",
      "quan_ly_bep_cui", "quan_ly_bep_dong_que", "giam_sat_cui", "giam_sat_dong_que",
    ]) {
      assert.ok(feRbac.DQ_ROLES[legacyKey], `Legacy role ${legacyKey} must exist in Index.html DQ_ROLES`);
      const beLeg = sandbox.dqResolveUserAccess_({ role: "admin", roleKey: legacyKey });
      assert.strictEqual(beLeg.roleKey, legacyKey);
    }
    assert.strictEqual(sandbox.dqResolveUserAccess_({ role: "admin", roleKey: "quan_ly_bep_cui" }).permissions.canReconcile, false);
    assert.strictEqual(sandbox.dqResolveUserAccess_({ role: "admin", roleKey: "giam_sat_cui" }).permissions.canReconcile, true);
  });

  // -------------------------------------------------------------------------
  // 2. Branch & Department Scoping Enforced Across Backend Endpoints
  // -------------------------------------------------------------------------
  await test("1.2 Branch & dept scoping on state, attendance-edit, terms, lock, payment, users, update-user, role", async () => {
    const ctx = createM1Sandbox();
    const { DQWEB } = ctx;
    const tokens = seedBaseUsersAndData(DQWEB);

    // /api/admin/state scoping
    const stBm = DQWEB.call("/api/admin/state", {}, tokens.bmNvkToken);
    assert.ok(stBm.batches.length >= 1 && stBm.batches.every((b) => b.branch === "NVK"), "Branch manager NVK state must only include NVK batches");
    assert.ok(stBm.employeeGroups.every((g) => g.branch === "NVK"), "Branch manager NVK must only see NVK employeeGroups");

    const stIn = DQWEB.call("/api/admin/state", {}, tokens.deptInNvkToken);
    assert.ok(stIn.batches.length >= 1 && stIn.batches.every((b) => b.branch === "NVK"), "Inside dept manager NVK must only see NVK batches");
    const stInNov = stIn.batches.find((b) => b.branch === "NVK" && b.period === "2026-11");
    assert.ok(stInNov, "Inside dept manager must see 2026-11 NVK batch");
    assert.ok(stInNov.employees.some((e) => e.key === "NVK|101"), "Inside dept manager must see NVK|101");
    assert.strictEqual(stInNov.employees.some((e) => e.key === "NVK|102"), false, "Inside dept manager must NOT see NVK|102 (outside)");
    assert.ok(stIn.employeeGroups.every((g) => g.branch === "NVK" && g.team === "inside"), "Inside dept manager employeeGroups must only contain NVK inside");
    assert.ok(stIn.employeeGroups.some((g) => g.key === "NVK|101"));
    assert.strictEqual(stIn.employeeGroups.some((g) => g.key === "NVK|102"), false);

    const stOut = DQWEB.call("/api/admin/state", {}, tokens.deptOutNvkToken);
    assert.ok(stOut.batches.length >= 1 && stOut.batches.every((b) => b.branch === "NVK"), "Outside dept manager NVK must only see NVK batches");
    const stOutNov = stOut.batches.find((b) => b.branch === "NVK" && b.period === "2026-11");
    assert.ok(stOutNov, "Outside dept manager must see 2026-11 NVK batch");
    assert.ok(stOutNov.employees.some((e) => e.key === "NVK|102"), "Outside dept manager must see NVK|102");
    assert.strictEqual(stOutNov.employees.some((e) => e.key === "NVK|101"), false, "Outside dept manager must NOT see NVK|101 (inside)");
    assert.ok(stOut.employeeGroups.every((g) => g.branch === "NVK" && g.team === "outside"), "Outside dept manager employeeGroups must only contain NVK outside");
    assert.ok(stOut.employeeGroups.some((g) => g.key === "NVK|102"));
    assert.strictEqual(stOut.employeeGroups.some((g) => g.key === "NVK|101"), false);

    // Employee blocked from all /api/admin/* endpoints
    for (const [act, body] of [
      ["/api/admin/state", {}],
      ["/api/admin/attendance-edit", { branch: "NVK", period: "2026-11", employeeId: "102", date: "2026-11-05", regular: 8 }],
      ["/api/admin/terms", { branch: "NVK", period: "2026-11", employeeId: "102", terms: { type: "hourly", rate: 30000 } }],
      ["/api/admin/lock", { branch: "NVK", period: "2026-11", locked: true }],
      ["/api/admin/payment", { branch: "NVK", period: "2026-11", employeeId: "102", amount: 10000, date: "2026-11-10", operationId: "op_emp_block_1" }],
      ["/api/admin/users", { branch: "NVK", employeeId: "199", name: "X", credential: makeCredential("pass123") }],
      ["/api/admin/sheets/health", {}],
      ["/api/admin/integrations/status", {}],
    ]) {
      assert.throws(() => DQWEB.call(act, body, tokens.empNvkToken), Error, `Employee must be blocked from ${act}`);
    }

    // /api/admin/attendance-edit cross-branch & cross-dept rejection
    assert.throws(
      () => DQWEB.call("/api/admin/attendance-edit", {
        branch: "LVT", period: "2026-11", employeeId: "201", date: "2026-11-05", regular: 7,
      }, tokens.bmNvkToken),
      Error,
      "Branch manager NVK cannot edit LVT attendance",
    );
    assert.throws(
      () => DQWEB.call("/api/admin/attendance-edit", {
        branch: "NVK", period: "2026-11", employeeId: "102", date: "2026-11-05", regular: 7,
      }, tokens.deptInNvkToken),
      Error,
      "Inside dept manager cannot edit outside employee NVK|102",
    );
    assert.throws(
      () => DQWEB.call("/api/admin/attendance-edit", {
        branch: "NVK", period: "2026-11", employeeId: "101", date: "2026-11-05", regular: 7,
      }, tokens.deptOutNvkToken),
      Error,
      "Outside dept manager cannot edit inside employee NVK|101",
    );
    assert.throws(
      () => DQWEB.call("/api/admin/attendance-edit", {
        branch: "LVT", period: "2026-11", employeeId: "202", date: "2026-11-05", regular: 7,
      }, tokens.deptOutNvkToken),
      Error,
      "Outside dept manager NVK cannot edit LVT outside employee",
    );
    // Allowed dept edit succeeds
    const okInEdit = DQWEB.call("/api/admin/attendance-edit", {
      branch: "NVK", period: "2026-11", employeeId: "101", date: "2026-11-05", regular: 8.5, note: "Đúng bộ phận inside",
    }, tokens.deptInNvkToken);
    assert.strictEqual(okInEdit.ok, true);

    const okOutEdit = DQWEB.call("/api/admin/attendance-edit", {
      branch: "NVK", period: "2026-11", employeeId: "102", date: "2026-11-05", regular: 7.5, note: "Đúng bộ phận outside",
    }, tokens.deptOutNvkToken);
    assert.strictEqual(okOutEdit.ok, true);

    // /api/admin/terms scoping
    assert.throws(
      () => DQWEB.call("/api/admin/terms", {
        branch: "NVK", period: "2026-11", employeeId: "101", terms: { type: "monthly", rate: 8000000, hoursPerDay: 9, allowance: 0, advance: 0, adjustment: 0 },
      }, tokens.deptInNvkToken),
      Error,
      "Dept manager cannot edit pay terms",
    );
    assert.throws(
      () => DQWEB.call("/api/admin/terms", {
        branch: "LVT", period: "2026-11", employeeId: "201", terms: { type: "monthly", rate: 8000000, hoursPerDay: 9, allowance: 0, advance: 0, adjustment: 0 },
      }, tokens.bmNvkToken),
      Error,
      "Branch manager NVK cannot edit LVT terms",
    );
    assert.strictEqual(
      DQWEB.call("/api/admin/terms", {
        branch: "NVK", period: "2026-11", employeeId: "102", terms: { type: "hourly", rate: 26000, hoursPerDay: 0, otRate: 26000, allowance: 0, advance: 0, adjustment: 0 },
      }, tokens.bmNvkToken).ok,
      true,
    );

    // Publish NVK before testing payment & lock
    assert.strictEqual(
      DQWEB.call("/api/admin/publish", { branch: "NVK", period: "2026-11", publish: true, ackWarnings: true }, tokens.bmNvkToken).ok,
      true,
    );

    // /api/admin/payment scoping
    assert.throws(
      () => DQWEB.call("/api/admin/payment", {
        branch: "NVK", period: "2026-11", employeeId: "102", amount: 50000, date: "2026-11-10", operationId: "op_bm_fail_1",
      }, tokens.bmNvkToken),
      Error,
      "Branch manager cannot record payment",
    );
    assert.throws(
      () => DQWEB.call("/api/admin/payment", {
        branch: "LVT", period: "2026-11", employeeId: "202", amount: 50000, date: "2026-11-10", operationId: "op_acc_cross_1",
      }, tokens.accNvkToken),
      Error,
      "Accountant NVK cannot record payment for LVT",
    );
    assert.strictEqual(
      DQWEB.call("/api/admin/payment", {
        branch: "NVK", period: "2026-11", employeeId: "102", amount: 50000, date: "2026-11-10", note: "Thanh toán test", operationId: "op_acc_ok_1",
      }, tokens.accNvkToken).ok,
      true,
    );

    // /api/admin/lock scoping
    assert.throws(
      () => DQWEB.call("/api/admin/lock", { branch: "NVK", period: "2026-11", locked: true }, tokens.bmNvkToken),
      Error,
      "Branch manager cannot lock payroll",
    );
    assert.throws(
      () => DQWEB.call("/api/admin/lock", { branch: "LVT", period: "2026-11", locked: true }, tokens.accNvkToken),
      Error,
      "Accountant NVK cannot lock LVT payroll",
    );
    assert.strictEqual(
      DQWEB.call("/api/admin/lock", { branch: "NVK", period: "2026-11", locked: true }, tokens.accNvkToken).ok,
      true,
    );

    // /api/admin/users, /api/admin/update-user, /api/admin/role scoping
    assert.throws(
      () => DQWEB.call("/api/admin/users", {
        branch: "LVT", employeeId: "202", name: "LVT 202", credential: makeCredential("pass1234"),
      }, tokens.bmNvkToken),
      Error,
      "Branch manager NVK cannot create LVT employee account",
    );
    assert.throws(
      () => DQWEB.call("/api/admin/users", {
        branch: "NVK", employeeId: "101", name: "NVK 101", roleKey: "ke_toan", credential: makeCredential("pass1234"),
      }, tokens.bmNvkToken),
      Error,
      "Branch manager cannot assign roles",
    );
    assert.strictEqual(
      DQWEB.call("/api/admin/users", {
        branch: "NVK", employeeId: "101", name: "NVK Bếp 101", credential: makeCredential("emp101pass"),
      }, tokens.bmNvkToken).id,
      "NVK-101",
    );
    assert.throws(
      () => DQWEB.call("/api/admin/users", {
        branch: "NVK", employeeId: "109", name: "Acc fail", credential: makeCredential("pass1234"),
      }, tokens.accNvkToken),
      Error,
      "Accountant cannot create user accounts",
    );
    assert.throws(
      () => DQWEB.call("/api/admin/users", {
        branch: "NVK", employeeId: "109", name: "Dept fail", credential: makeCredential("pass1234"),
      }, tokens.deptInNvkToken),
      Error,
      "Dept manager cannot create user accounts",
    );
    assert.throws(
      () => DQWEB.call("/api/admin/update-user", { id: "acc_nvk", name: "Hacked" }, tokens.bmNvkToken),
      Error,
      "Branch manager cannot update portal user",
    );
    assert.throws(
      () => DQWEB.call("/api/admin/role", { id: "NVK-101", roleKey: "quan_ly_chi_nhanh", branches: ["NVK"] }, tokens.bmNvkToken),
      Error,
      "Branch manager cannot call /api/admin/role",
    );
  });

  // -------------------------------------------------------------------------
  // 3. u.teamScope Persistence, Warm-Cache Auth Meta, and tong_quan_ly Guard
  // -------------------------------------------------------------------------
  await test("1.3 teamScope persistence across users/role/update-user & dqBuildAuthMeta_ warm-cache login + tong_quan_ly vs chu_dau_tu", async () => {
    const ctx = createM1Sandbox();
    const { DQWEB } = ctx;
    const tokens = seedBaseUsersAndData(DQWEB);

    // Warm-cache login for dept_out_nvk MUST preserve teamScope === "outside" without reading Storage
    ctx.resetStorageReads();
    const chOut = DQWEB.call("/api/challenge", { id: "dept_out_nvk" }, "");
    const loginOut = DQWEB.call("/api/login", {
      id: "dept_out_nvk",
      proof: deriveProof("dept-out-1", chOut.salt, chOut.iterations),
    }, "");
    assert.strictEqual(loginOut.user.teamScope, "outside", "Warm-cache login must preserve teamScope='outside'");
    assert.strictEqual(ctx.getStorageReads(), 0, "Warm-cache login should not read Storage");

    const statusOut = DQWEB.call("/api/status", {}, loginOut.token);
    assert.strictEqual(statusOut.user.teamScope, "outside", "/api/status must preserve teamScope='outside'");

    // Update role via /api/admin/role to quan_ly_bo_phan with teamScope='inside', then update-user to 'outside'
    const r1 = DQWEB.call("/api/admin/role", {
      id: "bm_nvk", roleKey: "quan_ly_bo_phan", branches: ["NVK", "LVT"], teamScope: "inside",
    }, tokens.ownerToken);
    assert.strictEqual(r1.user.teamScope, "inside");

    const r2 = DQWEB.call("/api/admin/update-user", {
      id: "bm_nvk", roleKey: "quan_ly_bo_phan", branches: ["NVK"], teamScope: "outside",
    }, tokens.ownerToken);
    assert.strictEqual(r2.user.teamScope, "outside");

    // Re-login after role/update-user change: warm cache must reflect teamScope='outside'
    ctx.resetStorageReads();
    const chBm = DQWEB.call("/api/challenge", { id: "bm_nvk" }, "");
    const loginBm = DQWEB.call("/api/login", {
      id: "bm_nvk",
      proof: deriveProof("bm-pass-1", chBm.salt, chBm.iterations),
    }, "");
    assert.strictEqual(loginBm.user.teamScope, "outside");
    assert.strictEqual(ctx.getStorageReads(), 0);

    // Non-dept role clears teamScope back to 'all'
    const r3 = DQWEB.call("/api/admin/role", {
      id: "bm_nvk", roleKey: "quan_ly_chi_nhanh", branches: ["NVK"],
    }, tokens.ownerToken);
    assert.strictEqual(r3.user.teamScope, "all");

    // tong_quan_ly MUST be blocked from creating/modifying/changing role/deleting chu_dau_tu
    assert.throws(
      () => DQWEB.call("/api/admin/users", {
        id: "new_investor", name: "Fake Investor", roleKey: "chu_dau_tu", credential: makeCredential("pass1234"),
      }, tokens.gmToken),
      Error,
      "tong_quan_ly cannot create chu_dau_tu",
    );
    assert.throws(
      () => DQWEB.call("/api/admin/update-user", { id: "owner_root", name: "Hacked Owner" }, tokens.gmToken),
      Error,
      "tong_quan_ly cannot update chu_dau_tu",
    );
    assert.throws(
      () => DQWEB.call("/api/admin/role", { id: "owner_root", roleKey: "tong_quan_ly" }, tokens.gmToken),
      Error,
      "tong_quan_ly cannot change role of chu_dau_tu",
    );
    assert.throws(
      () => DQWEB.call("/api/admin/role", { id: "acc_nvk", roleKey: "chu_dau_tu" }, tokens.gmToken),
      Error,
      "tong_quan_ly cannot promote anyone to chu_dau_tu",
    );
    assert.throws(
      () => DQWEB.call("/api/admin/delete-user", { id: "owner_root" }, tokens.gmToken),
      Error,
      "tong_quan_ly cannot delete chu_dau_tu",
    );
  });

  // -------------------------------------------------------------------------
  // 4. Mandatory Confirmation Guards (Backend + Index.html)
  // -------------------------------------------------------------------------
  await test("2.1 Backend confirmation guards: confirmed:false / dryRun:true / requireConfirm:true reject without mutating; legacy & confirmed:true succeed", async () => {
    const ctx = createM1Sandbox();
    const { DQWEB } = ctx;
    const tokens = seedBaseUsersAndData(DQWEB);

    // attendance-edit guard
    const findNvkNov = (st) => st.batches.find((b) => b.branch === "NVK" && b.period === "2026-11");
    const beforeAtt = findNvkNov(DQWEB.call("/api/admin/state", {}, tokens.ownerToken))
      .employees.find((e) => e.key === "NVK|102").regular;

    for (const guardFields of [{ confirmed: false }, { dryRun: true }, { requireConfirm: true }]) {
      assertConfirmBlocked(
        () => DQWEB.call("/api/admin/attendance-edit", {
          branch: "NVK", period: "2026-11", employeeId: "102", date: "2026-11-05", regular: 4, ...guardFields,
        }, tokens.ownerToken),
        "attendance-edit " + JSON.stringify(guardFields),
      );
      const afterBlocked = findNvkNov(DQWEB.call("/api/admin/state", {}, tokens.ownerToken))
        .employees.find((e) => e.key === "NVK|102").regular;
      assert.strictEqual(afterBlocked, beforeAtt, "attendance-edit guard must not mutate hours");
    }
    // confirmed: true succeeds
    assert.strictEqual(
      DQWEB.call("/api/admin/attendance-edit", {
        branch: "NVK", period: "2026-11", employeeId: "102", date: "2026-11-05", regular: 7, confirmed: true,
      }, tokens.ownerToken).ok,
      true,
    );

    // terms guard
    for (const guardFields of [{ confirmed: false }, { dryRun: true }, { requireConfirm: true }]) {
      assertConfirmBlocked(
        () => DQWEB.call("/api/admin/terms", {
          branch: "NVK", period: "2026-11", employeeId: "102", terms: { type: "hourly", rate: 99000 }, ...guardFields,
        }, tokens.ownerToken),
        "terms " + JSON.stringify(guardFields),
      );
      const rateNow = findNvkNov(DQWEB.call("/api/admin/state", {}, tokens.ownerToken))
        .employees.find((e) => e.key === "NVK|102").terms.rate;
      assert.strictEqual(rateNow, 25000, "terms guard must not mutate rate");
    }

    // publish guard
    for (const guardFields of [{ confirmed: false }, { dryRun: true }, { requireConfirm: true }]) {
      assertConfirmBlocked(
        () => DQWEB.call("/api/admin/publish", {
          branch: "NVK", period: "2026-11", publish: true, ackWarnings: true, ...guardFields,
        }, tokens.ownerToken),
        "publish " + JSON.stringify(guardFields),
      );
      const pubNow = findNvkNov(DQWEB.call("/api/admin/state", {}, tokens.ownerToken)).published;
      assert.strictEqual(pubNow, false, "publish guard must not mutate published flag");
    }
    // Legacy omit confirmed still succeeds
    assert.strictEqual(
      DQWEB.call("/api/admin/publish", { branch: "NVK", period: "2026-11", publish: true, ackWarnings: true }, tokens.ownerToken).ok,
      true,
    );

    // payment guard
    const payCountBefore = findNvkNov(DQWEB.call("/api/admin/state", {}, tokens.ownerToken))
      .employees.find((e) => e.key === "NVK|102").payment.records.length;
    for (const guardFields of [{ confirmed: false }, { dryRun: true }, { requireConfirm: true }]) {
      assertConfirmBlocked(
        () => DQWEB.call("/api/admin/payment", {
          branch: "NVK", period: "2026-11", employeeId: "102", amount: 50000, date: "2026-11-10", note: "Thanh toán test",
          operationId: "op_guard_" + Object.keys(guardFields)[0], ...guardFields,
        }, tokens.ownerToken),
        "payment " + JSON.stringify(guardFields),
      );
      const payCountAfter = findNvkNov(DQWEB.call("/api/admin/state", {}, tokens.ownerToken))
        .employees.find((e) => e.key === "NVK|102").payment.records.length;
      assert.strictEqual(payCountAfter, payCountBefore, "payment guard must not insert payment");
    }

    // lock guard
    for (const guardFields of [{ confirmed: false }, { dryRun: true }, { requireConfirm: true }]) {
      assertConfirmBlocked(
        () => DQWEB.call("/api/admin/lock", {
          branch: "NVK", period: "2026-11", locked: true, ...guardFields,
        }, tokens.ownerToken),
        "lock " + JSON.stringify(guardFields),
      );
      const lockedNow = findNvkNov(DQWEB.call("/api/admin/state", {}, tokens.ownerToken)).locked;
      assert.strictEqual(!!lockedNow, false, "lock guard must not lock batch");
    }

    // delete-employee guard
    for (const guardFields of [{ confirmed: false }, { dryRun: true }, { requireConfirm: true }]) {
      assertConfirmBlocked(
        () => DQWEB.call("/api/admin/delete-employee", { key: "LVT|202", ...guardFields }, tokens.ownerToken),
        "delete-employee " + JSON.stringify(guardFields),
      );
      assert.ok(
        DQWEB.call("/api/admin/state", {}, tokens.ownerToken).employeeGroups.some((g) => g.key === "LVT|202"),
        "delete-employee guard must not remove LVT|202",
      );
    }

    // restore-backup guard
    const backupSnap = DQWEB.call("/api/admin/backup", {}, tokens.ownerToken);
    for (const guardFields of [{ confirmed: false }, { dryRun: true }, { requireConfirm: true }]) {
      assertConfirmBlocked(
        () => DQWEB.call("/api/admin/restore-backup", {
          backup: { ...backupSnap, employeeGroups: { ...backupSnap.employeeGroups, "CLT|999": { key: "CLT|999", branch: "CLT", name: "Test Restore" } } },
          ...guardFields,
        }, tokens.ownerToken),
        "restore-backup " + JSON.stringify(guardFields),
      );
      assert.strictEqual(
        DQWEB.call("/api/admin/state", {}, tokens.ownerToken).employeeGroups.some((g) => g.key === "CLT|999"),
        false,
        "restore-backup guard must not restore CLT|999",
      );
    }
  });

  await test("2.2 Index.html sensitive action handlers wire dqConfirm(", async () => {
    const indexHtml = fs.readFileSync(INDEX_HTML_PATH, "utf8");
    const blocks = extractScriptBlocks(indexHtml);
    const mainCode = blocks[1].code;

    for (const fnName of [
      "openAttendanceEditor",
      "lockEditor",
      "terms",
      "paymentForm",
      "voidPayment",
      "retentionForm",
      "openBackupRestoreModal",
      "paymentsPage",
    ]) {
      const fnBody = sliceFn(mainCode, fnName);
      assert.ok(fnBody.includes("dqConfirm("), `Index.html ${fnName} must invoke dqConfirm(`);
    }
    const allJs = blocks.slice(1, 4).map((b) => b.code).join("\n");
    const delEmpFn = sliceFn(allJs, "deleteEmployeeEntry");
    assert.ok(delEmpFn.includes("dqConfirm("), "deleteEmployeeEntry must invoke dqConfirm(");
  });

  // -------------------------------------------------------------------------
  // 5. Google Sheets Safe Mode & Read-Only Format Validation
  // -------------------------------------------------------------------------
  await test("3.1 DQ_SHEETS_SAFE_MODE defaults to true and blocks writes in sync & write() external __DQ_WEB_DB", async () => {
    const ctx = createM1Sandbox({
      externalSheets: {
        NVK: {
          title: "NVK Real Sheet",
          sheets: [
            { name: "nguồn doanh thu CT", rows: [["Ngày", "Thứ", "TM", "HKD", "CK", "Tổng"], ["05/11/2026", "T5", "1000", "2000", "3000", "6000"]] },
            { name: "02_HoSoNhanVien", rows: [["Code", "ID", "Họ tên"], ["NV", "101", "Test"]] },
            { name: "04_LichLam", rows: [["Code", "Họ tên", "Loại", "05/11/2026"], ["NV", "Test", "FT", "Ca 1"]] },
            { name: "Đăng kí lịch", rows: [["Timestamp", "Tên", "Ca Làm Việc [Thứ 2 02/11]"]] },
          ],
        },
        LVT: {
          title: "LVT Real Sheet",
          sheets: [
            { name: "02_HoSoNhanVien", rows: [["Code", "ID", "Họ tên"], ["NV", "201", "Test LVT"]] },
            { name: "04_LichLam", rows: [["Code", "Họ tên", "Loại", "05/11/2026"], ["NV", "Test LVT", "FT", "Ca 1"]] },
            { name: "Đăng kí lịch", rows: [["Timestamp", "Tên", "Ca Làm Việc [Thứ 2 02/11]"]] },
          ],
        },
        CHUNG: {
          title: "CHUNG Real Sheet",
          sheets: [
            { name: "COGS ngày", rows: [["H1"], ["H2"], ["H3"], ["H4"], ["05/11/2026", "10000000", "2000000", "2100000", "0", "0", "21%", "22%", "OK", "", "05/11/2026", "8000000", "1600000", "1700000", "0", "0", "21%", "22%", "OK"]] },
          ],
        },
      },
    });
    const { sandbox, DQWEB } = ctx;

    assert.strictEqual(sandbox.dqIsSheetsSafeMode_(), true, "DQ_SHEETS_SAFE_MODE must default to true");

    // Setup & write(db) MUST NOT write __DQ_WEB_DB to external CHUNG spreadsheet
    seedBaseUsersAndData(DQWEB);
    assert.strictEqual(
      ctx.getExternalWrites().length,
      0,
      `Safe Mode write(db) must NEVER write to external NVK/LVT/CHUNG sheets (got ${JSON.stringify(ctx.getExternalWrites())})`,
    );

    // dqSyncPayroll_, dqSyncSchedule_, DQ_DONG_BO_LICH_LUONG MUST skip writes & return { safeMode: true, skippedWrite: true }
    const syncPayRes = sandbox.dqSyncPayroll_([["2026-11", "NVK", "101", "Test"]]);
    assert.strictEqual(syncPayRes.safeMode, true);
    assert.strictEqual(syncPayRes.skippedWrite, true);

    const syncSchedRes = sandbox.dqSyncSchedule_({ key: "NVK", id: EXT_BOOK_IDS.NVK });
    assert.strictEqual(syncSchedRes.safeMode, true);
    assert.strictEqual(syncSchedRes.skippedWrite, true);

    const syncJobRes = sandbox.DQ_DONG_BO_LICH_LUONG();
    assert.strictEqual(syncJobRes.safeMode, true);
    assert.strictEqual(syncJobRes.skippedWrite, true);

    assert.strictEqual(ctx.getExternalWrites().length, 0, "External sheets must have 0 writes in Safe Mode");
  });

  await test("3.2 /api/admin/sheets/health (lock-free) detects connection failures & malformed dates/numbers without writing or creating fake data", async () => {
    const ctx = createM1Sandbox({
      externalSheets: {
        NVK: {
          title: "NVK Sheet",
          sheets: [
            {
              name: "nguồn doanh thu CT",
              rows: [
                ["Ngày", "Thứ", "TM", "HKD", "CK", "Tổng"],
                ["32/13/2026", "T5", "KHONG_PHAI_SO", "2000", "3000", "6000"], // malformed date + number
              ],
            },
            { name: "02_HoSoNhanVien", rows: [["Code", "ID", "Họ tên"]] },
          ],
        },
        LVT: "throw", // connection failure
        CHUNG: {
          title: "CHUNG Sheet",
          sheets: [
            {
              name: "COGS ngày",
              rows: [
                ["H1"], ["H2"], ["H3"], ["H4"],
                ["99/99/2026", "NOT_A_NUM", "2000", "2100", "0", "0", "21%", "22%", "OK", "", "05/11/2026", "8000", "1600", "1700", "0", "0", "21%", "22%", "OK"],
              ],
            },
          ],
        },
      },
    });
    const { DQWEB } = ctx;
    const tokens = seedBaseUsersAndData(DQWEB);
    ctx.clearExternalWrites();

    // Must work even while ScriptLock is busy (lock-free!)
    ctx.setBusy(true);
    const healthBad = DQWEB.call("/api/admin/sheets/health", {}, tokens.ownerToken);
    ctx.setBusy(false);

    assert.strictEqual(healthBad.safeMode, true);
    assert.ok(["warn", "error"].includes(healthBad.overallStatus), `Expected warn/error, got ${healthBad.overallStatus}`);
    const nvkSrc = healthBad.sources.find((s) => s.key === "NVK");
    const lvtSrc = healthBad.sources.find((s) => s.key === "LVT");
    const chungSrc = healthBad.sources.find((s) => s.key === "CHUNG");
    assert.ok(nvkSrc && nvkSrc.connected === true && nvkSrc.readOnly === true);
    assert.ok(Array.isArray(nvkSrc.formatIssues) && nvkSrc.formatIssues.length > 0, "NVK malformed date/number must be reported in formatIssues");
    assert.ok(lvtSrc && lvtSrc.connected === false && lvtSrc.error, "LVT throw must report connected:false + error");
    assert.ok(chungSrc && chungSrc.connected === true && chungSrc.formatIssues.length > 0, "CHUNG malformed date/number must be reported in formatIssues");
    assert.strictEqual(ctx.getExternalWrites().length, 0, "/api/admin/sheets/health must be strictly read-only");

    // Dept manager & employee blocked from /api/admin/sheets/health
    assert.throws(() => DQWEB.call("/api/admin/sheets/health", {}, tokens.deptInNvkToken), Error);
    assert.throws(() => DQWEB.call("/api/admin/sheets/health", {}, tokens.empNvkToken), Error);

    // Valid sheets produce overallStatus === "ok" with 0 formatIssues
    ctx.setExternalSheets({
      NVK: {
        title: "NVK OK",
        sheets: [
          { name: "nguồn doanh thu CT", rows: [["Ngày", "Thứ", "TM", "HKD", "CK", "Tổng"], ["05/11/2026", "T5", "1000000", "2000000", "3000000", "6000000"]] },
          { name: "02_HoSoNhanVien", rows: [["Code", "ID", "Họ tên"], ["NV", "101", "A"]] },
          {
            name: "04_LichLam",
            rows: [
              ["Lịch tuần", "", "", "T2", "T3", "T4", "T5", "T6", "T7", "CN"],
              ["Code", "Họ tên", "Loại", "02/11/2026", "03/11/2026", "04/11/2026", "05/11/2026", "06/11/2026", "07/11/2026", "08/11/2026"],
              ["NV", "A", "FT", "Ca 1", "Ca 1", "Ca 1", "Ca 1", "Ca 1", "Ca 1", "OFF"],
            ],
          },
        ],
      },
      LVT: {
        title: "LVT OK",
        sheets: [
          { name: "02_HoSoNhanVien", rows: [["Code", "ID", "Họ tên"], ["NV", "201", "B"]] },
          {
            name: "04_LichLam",
            rows: [
              ["Lịch tuần", "", "", "T2", "T3", "T4", "T5", "T6", "T7", "CN"],
              ["Code", "Họ tên", "Loại", "02/11/2026", "03/11/2026", "04/11/2026", "05/11/2026", "06/11/2026", "07/11/2026", "08/11/2026"],
              ["NV", "B", "FT", "Ca 1", "Ca 1", "Ca 1", "Ca 1", "Ca 1", "Ca 1", "OFF"],
            ],
          },
        ],
      },
      CHUNG: {
        title: "CHUNG OK",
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
    });
    const healthOk = DQWEB.call("/api/admin/sheets/health", {}, tokens.ownerToken);
    assert.strictEqual(healthOk.overallStatus, "ok", `Expected ok on clean sheets, got ${JSON.stringify(healthOk)}`);
    assert.ok(healthOk.sources.every((s) => s.connected && (!s.formatIssues || s.formatIssues.length === 0)));
  });

  // -------------------------------------------------------------------------
  // 6. Third-Party Integration Stubs
  // -------------------------------------------------------------------------
  await test("4.1 /api/admin/integrations/status (lock-free) & /api/admin/integrations/check handle unconfigured integrations safely", async () => {
    const ctx = createM1Sandbox();
    const { DQWEB } = ctx;
    const tokens = seedBaseUsersAndData(DQWEB);

    ctx.setBusy(true);
    const st = DQWEB.call("/api/admin/integrations/status", {}, tokens.ownerToken);
    ctx.setBusy(false);

    const list = Array.isArray(st.integrations) ? st.integrations : Array.isArray(st.items) ? st.items : st;
    assert.ok(Array.isArray(list) || (st && typeof st === "object"), "integrations/status must return structured state");
    const byId = Array.isArray(list)
      ? Object.fromEntries(list.map((x) => [x.id, x]))
      : st.byId || st;

    for (const id of ["zalo_laptop_agent", "zalo_oa_api", "payslip_delivery"]) {
      const item = byId[id];
      assert.ok(item, `Missing integration stub '${id}' in /api/admin/integrations/status`);
      assert.strictEqual(item.status, "unconfigured", `${id} must be 'unconfigured' when unconfigured`);
      assert.strictEqual(item.readyToConfigure, true, `${id} must have readyToConfigure: true`);

      const chk = DQWEB.call("/api/admin/integrations/check", { integrationId: id, id }, tokens.ownerToken);
      assert.strictEqual(chk.ok, true);
      assert.strictEqual(chk.status, "unconfigured");
      assert.strictEqual(chk.readyToConfigure, true);
    }

    // RBAC guard
    assert.throws(() => DQWEB.call("/api/admin/integrations/status", {}, tokens.empNvkToken), Error);
    assert.throws(() => DQWEB.call("/api/admin/integrations/status", {}, tokens.deptInNvkToken), Error);
  });

  // -------------------------------------------------------------------------
  // 7. GAS Safety, Guardrails Parity & tests/server.js Smoke Check
  // -------------------------------------------------------------------------
  await test("5.1 Index.html & Attendance.html GAS safety, script[1], _gasIdempotentReads, dark-mode rule & tests/server.js M1 smoke check", async () => {
    const indexHtml = fs.readFileSync(INDEX_HTML_PATH, "utf8");
    const attHtml = fs.readFileSync(ATTENDANCE_HTML_PATH, "utf8");

    const idxBlocks = extractScriptBlocks(indexHtml);
    assert.ok(idxBlocks.length >= 7, "Expected >= 7 script blocks in Index.html");
    for (let i = 0; i < idxBlocks.length; i++) {
      assert.ok(!/<\?/.test(idxBlocks[i].code), `Index.html script[${i}] contains literal '<?'`);
      new vm.Script(idxBlocks[i].code, { filename: `Index.html#script[${i}]` });
    }
    assert.ok(
      idxBlocks[1].code.includes("DQ_BRANCHES") && idxBlocks[1].code.includes("function boot("),
      "document.scripts[1] in Index.html must remain main app script",
    );
    const prefersDarkMatches = indexHtml.match(/prefers-color-scheme:\s*dark/gi) || [];
    assert.ok(
      prefersDarkMatches.length <= 1,
      "Index.html must not add new @media (prefers-color-scheme: dark) blocks; use html[data-theme='dark']",
    );

    // Check _gasIdempotentReads & _gasSafeRetryActions include M1 read endpoints
    const idemMatch = idxBlocks[1].code.match(/const\s+_gasIdempotentReads\s*=\s*new\s+Set\(\[([\s\S]*?)\]\)/);
    const retryMatch = idxBlocks[1].code.match(/const\s+_gasSafeRetryActions\s*=\s*new\s+Set\(\[([\s\S]*?)\]\)/);
    assert.ok(idemMatch && retryMatch, "Missing _gasIdempotentReads or _gasSafeRetryActions in Index.html");
    for (const needle of ["/api/admin/sheets/health", "/api/admin/integrations/status"]) {
      assert.ok(idemMatch[1].includes(needle), `_gasIdempotentReads must include ${needle}`);
      assert.ok(retryMatch[1].includes(needle), `_gasSafeRetryActions must include ${needle}`);
    }

    const attBlocks = extractScriptBlocks(attHtml);
    assert.ok(attBlocks.length >= 2);
    for (let i = 0; i < attBlocks.length; i++) {
      assert.ok(!/<\?/.test(attBlocks[i].code), `Attendance.html script[${i}] contains literal '<?'`);
      new vm.Script(attBlocks[i].code, { filename: `Attendance.html#script[${i}]` });
    }

    // Check tests/server.js has no duplicate case "/api/..."
    const serverSrc = fs.readFileSync(SERVER_JS_PATH, "utf8");
    const caseRe = /case\s+"(\/api\/[^"]+)"\s*:/g;
    const seenCases = new Set();
    let cm;
    while ((cm = caseRe.exec(serverSrc))) {
      assert.ok(!seenCases.has(cm[1]), `Duplicate case "${cm[1]}" in tests/server.js`);
      seenCases.add(cm[1]);
    }

    // Smoke-test M1 endpoints on tests/server.js HTTP server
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
      const h = await postJson("/api/admin/sheets/health", {});
      assert.strictEqual(h.status, 200);
      assert.strictEqual(h.json.safeMode, true, "tests/server.js /api/admin/sheets/health must return safeMode: true");

      const st = await postJson("/api/admin/integrations/status", {});
      assert.strictEqual(st.status, 200);
      assert.ok(st.json && (Array.isArray(st.json.integrations) || st.json.zalo_laptop_agent), "tests/server.js /api/admin/integrations/status must return structured status");

      const chk = await postJson("/api/admin/integrations/check", { integrationId: "zalo_oa_api", id: "zalo_oa_api" });
      assert.strictEqual(chk.status, 200);
      assert.strictEqual(chk.json.status, "unconfigured");
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }
  });

  console.log(`\nModule 1 Foundation Result: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error("Unhandled M1 test suite failure:", err);
  process.exit(1);
});
