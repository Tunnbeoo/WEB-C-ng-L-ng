"use strict";

/**
 * Acceptance & regression test suite for Annual Salary Summary (Tổng hợp lương năm):
 * 1. Core aggregation with missing months (T01..T08 missing, T09..T11 present), payments, voided payments, orphan payments & null-estimate guard
 * 2. Supplementing missing months later via /api/admin/import-salary-sheet automatically updates annual report & missingMonths
 * 3. Lock-free /api/admin/annual-salary execution & 6-role RBAC scoping (branch + inside/outside teamScope + employee rejection)
 * 4. Edge cases: empty year (12 missing months), multi-branch partial month detection, team/employment/search filters
 * 5. Index.html annualSalaryPage() UI, nav/tabs/sections/_gasIdempotentReads, employee payrollHistory() yearly summary, GAS safety & tests/server.js HTTP round-trip
 *
 * Zero external npm dependencies (Node built-ins only).
 * Usage: node tests/annual-salary.test.js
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
  const hash = crypto.createHash("sha256").update(proof, "utf8").digest("hex");
  return { salt, iterations: 600000, proof: hash };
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

function createSandbox() {
  const maCode = fs.readFileSync(MA_JS_PATH, "utf8");
  const scriptProps = new Map();
  const scriptCache = new Map();
  const books = new Map();
  let bookSeq = 1;
  let scriptLockBusy = false;

  function makeSheet(name, initialRows = [[""]]) {
    let data = initialRows.map((r) => r.slice());
    return {
      getName: () => name,
      getLastRow: () => data.length,
      getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 1),
      getMaxRows: () => Math.max(data.length, 100),
      getMaxColumns: () => Math.max(data.reduce((m, r) => Math.max(m, r.length), 1), 26),
      clearContents: () => { data = [[""]]; },
      clear: () => { data = [[""]]; },
      getDataRange: () => ({
        getValues: () => data.map((r) => r.slice()),
      }),
      getRange: (r, c, nr = 1, nc = 1) => ({
        getValue: () => (data[r - 1] && data[r - 1][c - 1] !== undefined ? data[r - 1][c - 1] : ""),
        getValues: () => {
          const out = [];
          for (let i = 0; i < nr; i++) {
            const row = [];
            for (let j = 0; j < nc; j++) {
              const v = data[r - 1 + i] && data[r - 1 + i][c - 1 + j];
              row.push(v === undefined ? "" : v);
            }
            out.push(row);
          }
          return out;
        },
        setValue: (val) => {
          while (data.length < r) data.push([]);
          while (data[r - 1].length < c) data[r - 1].push("");
          data[r - 1][c - 1] = val;
        },
        setValues: (vals) => {
          for (let i = 0; i < vals.length; i++) {
            while (data.length < r + i) data.push([]);
            for (let j = 0; j < vals[i].length; j++) {
              while (data[r - 1 + i].length < c + j) data[r - 1 + i].push("");
              data[r - 1 + i][c - 1 + j] = vals[i][j];
            }
          }
        },
      }),
    };
  }

  function makeBook(id) {
    const sheets = new Map();
    const book = {
      getId: () => id,
      getSheets: () => [...sheets.values()],
      getSheetByName: (n) => sheets.get(n) || null,
      insertSheet: (n) => {
        const s = makeSheet(n);
        sheets.set(n, s);
        return s;
      },
    };
    books.set(id, book);
    return book;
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
      create: () => {
        const id = "BOOK_" + bookSeq++;
        const b = makeBook(id);
        b.insertSheet("Sheet1");
        return b;
      },
      openById: (id) => {
        if (!books.has(id)) throw new Error("Spreadsheet not found: " + id);
        return books.get(id);
      },
      flush: () => {},
    },
    Session: {
      getActiveUser: () => ({ getEmail: () => "owner@dongque.local" }),
      getEffectiveUser: () => ({ getEmail: () => "owner@dongque.local" }),
    },
    HtmlService: {
      createHtmlOutputFromFile: () => ({ setTitle: function () { return this; } }),
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(maCode, sandbox, { filename: "Mã.js" });
  const DQWEB = vm.runInContext("DQWEB", sandbox);

  function rpc(action, payload, token) {
    const out = DQWEB.call(action, payload || {}, token || "");
    return out === undefined ? out : JSON.parse(JSON.stringify(out));
  }

  function login(id, password) {
    const ch = rpc("/api/challenge", { id });
    const proof = deriveProof(password, ch.salt);
    const res = rpc("/api/login", { id, proof });
    assert.ok(res && res.token, "Login failed for " + id);
    return res.token;
  }

  function seedDb(dbObj) {
    dbObj._seedMergedV2 = 2;
    const dbId = scriptProps.get("DQ_DATABASE") || (() => {
      const b = sandbox.SpreadsheetApp.create("DB");
      scriptProps.set("DQ_DATABASE", b.getId());
      return b.getId();
    })();
    const book = books.get(dbId);
    const storage = book.getSheetByName("Storage") || book.insertSheet("Storage");
    if (!book.getSheetByName("Previous")) book.insertSheet("Previous");
    const raw = JSON.stringify(dbObj);
    const b64 = Buffer.from(raw, "utf8").toString("base64");
    const parts = b64.match(/[\s\S]{1,40000}/g) || [];
    const digest = crypto.createHash("sha256").update(b64, "utf8").digest("hex");
    storage.clearContents();
    storage.getRange(1, 1, parts.length + 1, 2).setValues([
      [parts.length, digest],
      ...parts.map((p) => [p, ""]),
    ]);
    scriptCache.clear();
    scriptProps.delete("DQ_DB_CACHE_REV");
  }

  return {
    sandbox,
    rpc,
    login,
    seedDb,
    setLockBusy: (busy) => { scriptLockBusy = !!busy; },
  };
}

function makeBaseUsers() {
  const ownerCred = makeCredential("owner1234");
  const accCred = makeCredential("acc1234");
  const mgrCred = makeCredential("mgr1234");
  const kitchenCred = makeCredential("kit1234");
  const supCred = makeCredential("sup1234");
  const empCred = makeCredential("emp1234");
  return [
    {
      id: "owner",
      name: "Chủ đầu tư",
      role: "admin",
      roleKey: "chu_dau_tu",
      isRootOwner: true,
      branches: ["NVK", "LVT", "CLT", "CTDM"],
      active: true,
      salt: ownerCred.salt,
      iterations: ownerCred.iterations,
      hash: ownerCred.proof,
      revision: 1,
    },
    {
      id: "ketoan_dq",
      name: "Kế toán ĐQ",
      role: "admin",
      roleKey: "ke_toan_dong_que",
      branches: ["NVK", "LVT"],
      active: true,
      salt: accCred.salt,
      iterations: accCred.iterations,
      hash: accCred.proof,
      revision: 1,
    },
    {
      id: "ql_nvk",
      name: "Quản lý NVK",
      role: "admin",
      roleKey: "quan_ly_dong_que",
      branches: ["NVK"],
      active: true,
      salt: mgrCred.salt,
      iterations: mgrCred.iterations,
      hash: mgrCred.proof,
      revision: 1,
    },
    {
      id: "bep_nvk",
      name: "Quản lý bếp NVK",
      role: "admin",
      roleKey: "quan_ly_bep_dong_que",
      branches: ["NVK"],
      teamScope: "inside",
      active: true,
      salt: kitchenCred.salt,
      iterations: kitchenCred.iterations,
      hash: kitchenCred.proof,
      revision: 1,
    },
    {
      id: "gs_nvk",
      name: "Giám sát NVK",
      role: "admin",
      roleKey: "giam_sat_dong_que",
      branches: ["NVK"],
      active: true,
      salt: supCred.salt,
      iterations: supCred.iterations,
      hash: supCred.proof,
      revision: 1,
    },
    {
      id: "nvk01",
      key: "NVK|01",
      name: "Nguyễn Văn A",
      role: "employee",
      roleKey: "nhan_vien_dong_que",
      branches: ["NVK"],
      active: true,
      salt: empCred.salt,
      iterations: empCred.iterations,
      hash: empCred.proof,
      revision: 1,
    },
  ];
}

function makeSeedDb() {
  return {
    version: 2,
    users: makeBaseUsers(),
    employeeGroups: {
      "NVK|01": { key: "NVK|01", branch: "NVK", name: "Nguyễn Văn A", team: "inside", employment: "PT", manual: true },
      "NVK|02": { key: "NVK|02", branch: "NVK", name: "Trần Thị B", team: "outside", employment: "PT", manual: true },
      "NVK|03": { key: "NVK|03", branch: "NVK", name: "Lê Văn C (chưa cài lương)", team: "outside", employment: "PT", manual: true },
      "LVT|10": { key: "LVT|10", branch: "LVT", name: "Phạm Minh D", team: "inside", employment: "PT", manual: true },
    },
    employeeAliases: {},
    deletedEmployees: {},
    salaryProfiles: {},
    batches: {
      // T09, T10, T11 present for NVK; T01..T08 and T12 missing!
      "2026-09|NVK": {
        branch: "NVK",
        period: "2026-09",
        published: true,
        locked: true,
        importedAt: "2026-10-01T00:00:00.000Z",
        rows: [
          { key: "NVK|01", name: "Nguyễn Văn A", date: "2026-09-10", regular: 100, ot: 10, days: 12 },
          { key: "NVK|02", name: "Trần Thị B", date: "2026-09-10", regular: 80, ot: 0, days: 10 },
          { key: "NVK|03", name: "Lê Văn C (chưa cài lương)", date: "2026-09-10", regular: 50, ot: 0, days: 6 },
        ],
      },
      "2026-10|NVK": {
        branch: "NVK",
        period: "2026-10",
        published: true,
        locked: false,
        importedAt: "2026-11-01T00:00:00.000Z",
        rows: [
          { key: "NVK|01", name: "Nguyễn Văn A", date: "2026-10-10", regular: 120, ot: 0, days: 15 },
          { key: "NVK|02", name: "Trần Thị B", date: "2026-10-10", regular: 100, ot: 5, days: 12 },
        ],
      },
      "2026-11|NVK": {
        branch: "NVK",
        period: "2026-11",
        published: false,
        locked: false,
        importedAt: "2026-12-01T00:00:00.000Z",
        rows: [
          { key: "NVK|01", name: "Nguyễn Văn A", date: "2026-11-10", regular: 110, ot: 0, days: 14 },
        ],
      },
      // LVT only has T09 -> makes T09 partial when viewing NVK+LVT vs all 4 branches
      "2026-09|LVT": {
        branch: "LVT",
        period: "2026-09",
        published: true,
        locked: false,
        importedAt: "2026-10-01T00:00:00.000Z",
        rows: [
          { key: "LVT|10", name: "Phạm Minh D", date: "2026-09-12", regular: 90, ot: 0, days: 11 },
        ],
      },
    },
    terms: {
      // NVK|01: hourly 30k, ot 45k -> T09 = 3,000,000 + 450,000 - 200,000 (held) - 100,000 (tet) = 3,150,000
      "2026-09|NVK|01": { type: "hourly", rate: 30000, hoursPerDay: 8, otRate: 45000, allowance: 0, advance: 0, adjustment: 0, heldSalary: 200000, tetReserve: 100000 },
      // NVK|01 T10: 120 * 30,000 = 3,600,000
      "2026-10|NVK|01": { type: "hourly", rate: 30000, hoursPerDay: 8, otRate: 45000, allowance: 0, advance: 0, adjustment: 0 },
      // NVK|01 T11: 110 * 30,000 = 3,300,000
      "2026-11|NVK|01": { type: "hourly", rate: 30000, hoursPerDay: 8, otRate: 45000, allowance: 0, advance: 0, adjustment: 0 },
      // NVK|02 T09: 80 * 25,000 = 2,000,000
      "2026-09|NVK|02": { type: "hourly", rate: 25000, hoursPerDay: 8, otRate: 37500, allowance: 0, advance: 0, adjustment: 0 },
      // NVK|02 T10: 100 * 25,000 + 5 * 37,500 = 2,687,500
      "2026-10|NVK|02": { type: "hourly", rate: 25000, hoursPerDay: 8, otRate: 37500, allowance: 0, advance: 0, adjustment: 0 },
      // LVT|10 T09: 90 * 30,000 = 2,700,000
      "2026-09|LVT|10": { type: "hourly", rate: 30000, hoursPerDay: 8, otRate: 45000, allowance: 0, advance: 0, adjustment: 0 },
    },
    payments: [
      // NVK|01 T09 paid in full (3,150,000 since estimate = 3,000,000 + 450,000 - 200,000 - 100,000 = 3,150,000)
      { id: "p1", key: "NVK|01", period: "2026-09", amount: 3150000, date: "2026-10-05", voided: false },
      // Voided payment should NOT be counted
      { id: "p1v", key: "NVK|01", period: "2026-09", amount: 9999999, date: "2026-10-05", voided: true },
      // NVK|01 T10 partial payment (2,000,000 out of 3,600,000 -> remaining 1,600,000)
      { id: "p2", key: "NVK|01", period: "2026-10", amount: 2000000, date: "2026-11-05", voided: false },
      // Orphan payment in T08 (batch T08 not yet imported!) -> should STILL be counted in totalPaid!
      { id: "p_orphan", key: "NVK|01", period: "2026-08", amount: 1500000, date: "2026-09-05", voided: false },
      // NVK|02 T09 overpaid (2,100,000 vs 2,000,000 -> overpaid 100,000, remaining 0)
      { id: "p3", key: "NVK|02", period: "2026-09", amount: 2100000, date: "2026-10-05", voided: false },
      // LVT|10 T09 paid in full
      { id: "p4", key: "LVT|10", period: "2026-09", amount: 2700000, date: "2026-10-05", voided: false },
    ],
    deductions: [],
    requests: [],
    retentions: {},
    notifications: [],
    audit: [],
  };
}

let passed = 0;
let failed = 0;

async function test(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name} (${Date.now() - t0} ms)`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}: ${err && err.stack ? err.stack : err}`);
  }
}

(async () => {
  console.log("=== ĐỒNG QUÊ Annual Salary Summary Acceptance Suite ===");

  await test("A1. Core annual aggregation, missing months (T01..T08, T12), voided & orphan payments, null-estimate guard", async () => {
    const env = createSandbox();
    env.seedDb(makeSeedDb());
    const ownerTok = env.login("owner", "owner1234");

    const rep = env.rpc("/api/admin/annual-salary", { year: "2026", branch: "NVK" }, ownerTok);
    assert.strictEqual(rep.year, "2026");
    assert.strictEqual(rep.branch, "NVK");
    assert.deepStrictEqual(rep.missingMonths, ["01", "02", "03", "04", "05", "06", "07", "08", "12"]);
    assert.deepStrictEqual(rep.completeMonths, ["09", "10", "11"]);
    assert.strictEqual(rep.totals.missingMonthCount, 9);
    assert.strictEqual(rep.totals.monthsWithAnyData, 3);

    const emp1 = rep.employees.find((e) => e.key === "NVK|01");
    assert.ok(emp1, "NVK|01 must be in report");
    assert.strictEqual(emp1.monthsWithPayroll, 3);
    assert.strictEqual(emp1.monthsPaid, 3, "T09 + T10 + orphan T08 = 3 paid months");
    assert.strictEqual(emp1.totalEstimate, 3150000 + 3600000 + 3300000);
    assert.strictEqual(emp1.totalPaid, 3150000 + 2000000 + 1500000, "Voided 9.99M ignored; orphan T08 1.5M included");
    assert.strictEqual(emp1.totalRemaining, 0 + 1600000 + 3300000);
    assert.strictEqual(emp1.totalRegular, 330);
    assert.strictEqual(emp1.totalOt, 10);
    assert.strictEqual(emp1.totalHeldSalary, 200000);
    assert.strictEqual(emp1.totalTetReserve, 100000);
    assert.strictEqual(emp1.months["08"].hasBatch, false);
    assert.strictEqual(emp1.months["08"].paid, 1500000);
    assert.strictEqual(emp1.months["01"], undefined);

    const emp2 = rep.employees.find((e) => e.key === "NVK|02");
    assert.ok(emp2);
    assert.strictEqual(emp2.totalEstimate, 2000000 + 2687500);
    assert.strictEqual(emp2.totalPaid, 2100000);
    assert.strictEqual(emp2.totalOverpaid, 100000);
    assert.strictEqual(emp2.totalRemaining, 2687500);

    // Employee without terms (estimate: null) must not leak NaN
    const emp3 = rep.employees.find((e) => e.key === "NVK|03");
    assert.ok(emp3);
    assert.strictEqual(emp3.totalEstimate, 0);
    assert.strictEqual(emp3.totalPaid, 0);
    assert.strictEqual(emp3.totalRemaining, 0);
    assert.ok(Number.isFinite(rep.totals.totalEstimate));
    assert.ok(Number.isFinite(rep.totals.totalPaid));
    assert.ok(Number.isFinite(rep.totals.totalRemaining));
  });

  await test("A2. Supplementing missing month (2026-01) later via /api/admin/import-salary-sheet auto-updates annual report", async () => {
    const env = createSandbox();
    env.seedDb(makeSeedDb());
    const ownerTok = env.login("owner", "owner1234");

    const before = env.rpc("/api/admin/annual-salary", { year: "2026", branch: "NVK" }, ownerTok);
    assert.ok(before.missingMonths.includes("01"), "2026-01 starts missing");

    // Verify locked-period integrity guard still blocks importing earlier month while 2026-09 is locked
    assert.throws(
      () =>
        env.rpc(
          "/api/admin/import-salary-sheet",
          {
            branch: "NVK",
            period: "2026-01",
            source: "BangLuong_T01_2026.xlsx",
            applyToTerms: true,
            importAttendance: true,
            rows: [
              { branch: "NVK", id: "01", name: "Nguyễn Văn A", type: "hourly", rate: 30000, regularHours: 100, otHours: 0, days: 12 },
            ],
          },
          ownerTok,
        ),
      /đã chốt/i,
    );

    // Unlock 2026-09, then supplement T01/2026 payroll sheet
    env.rpc("/api/admin/lock", { branch: "NVK", period: "2026-09", locked: false, reason: "Mở lại kỳ để bổ sung bảng lương T01", confirmed: true }, ownerTok);
    env.rpc(
      "/api/admin/import-salary-sheet",
      {
        branch: "NVK",
        period: "2026-01",
        source: "BangLuong_T01_2026.xlsx",
        applyToTerms: true,
        importAttendance: true,
        rows: [
          {
            branch: "NVK",
            id: "01",
            name: "Nguyễn Văn A",
            type: "hourly",
            rate: 30000,
            regularHours: 100,
            otHours: 0,
            days: 12,
          },
        ],
      },
      ownerTok,
    );

    const after = env.rpc("/api/admin/annual-salary", { year: "2026", branch: "NVK" }, ownerTok);
    assert.ok(!after.missingMonths.includes("01"), "2026-01 must no longer be missing");
    assert.ok(after.completeMonths.includes("01"), "2026-01 must now be complete for NVK");
    assert.strictEqual(after.totals.missingMonthCount, 8);
    assert.strictEqual(after.totals.monthsWithAnyData, 4);

    const emp1 = after.employees.find((e) => e.key === "NVK|01");
    assert.strictEqual(emp1.monthsWithPayroll, 4);
    assert.strictEqual(emp1.months["01"].hasBatch, true);
    assert.strictEqual(emp1.months["01"].estimate, 3000000);
    assert.strictEqual(emp1.totalEstimate, before.employees.find((e) => e.key === "NVK|01").totalEstimate + 3000000);
  });

  await test("A3. Lock-free /api/admin/annual-salary & 6-role RBAC scoping (branch + teamScope + employee rejection)", async () => {
    const env = createSandbox();
    env.seedDb(makeSeedDb());

    const ownerTok = env.login("owner", "owner1234");
    const accTok = env.login("ketoan_dq", "acc1234");
    const kitchenTok = env.login("bep_nvk", "kit1234");
    const supTok = env.login("gs_nvk", "sup1234");
    const empTok = env.login("nvk01", "emp1234");

    // Verify lock-free execution when ScriptLock is busy
    env.setLockBusy(true);
    const lockFreeRep = env.rpc("/api/admin/annual-salary", { year: "2026", branch: "NVK" }, ownerTok);
    assert.strictEqual(lockFreeRep.year, "2026");
    env.setLockBusy(false);

    // Accountant (NVK, LVT): sees NVK + LVT, T09 is complete (both NVK & LVT present), T10 is partial (NVK only, LVT missing)
    const accRep = env.rpc("/api/admin/annual-salary", { year: "2026" }, accTok);
    assert.deepStrictEqual(accRep.targetBranches, ["NVK", "LVT"]);
    assert.ok(accRep.completeMonths.includes("09"), "T09 complete for NVK+LVT");
    assert.ok(accRep.partialMonths.includes("10"), "T10 partial (LVT missing)");
    const m10 = accRep.months.find((m) => m.mm === "10");
    assert.deepStrictEqual(m10.missingBranches, ["LVT"]);

    // Accountant blocked from viewing CLT
    assert.throws(
      () => env.rpc("/api/admin/annual-salary", { year: "2026", branch: "CLT" }, accTok),
      /không có quyền/i,
    );

    // Kitchen manager (NVK, teamScope=inside): only sees NVK|01 (inside), NOT NVK|02 (outside)
    const kitRep = env.rpc("/api/admin/annual-salary", { year: "2026" }, kitchenTok);
    assert.deepStrictEqual(kitRep.employees.map((e) => e.key), ["NVK|01"]);

    // Supervisor (NVK): allowed to view NVK annual summary
    const supRep = env.rpc("/api/admin/annual-salary", { year: "2026" }, supTok);
    assert.strictEqual(supRep.employees.length, 3);

    // Plain employee rejected
    assert.throws(
      () => env.rpc("/api/admin/annual-salary", { year: "2026" }, empTok),
      /quyền|quản lý|đăng nhập/i,
    );

    // Verify tabs registry in dqResolveUserAccess_
    const users = makeBaseUsers();
    for (const u of users) {
      const acc = env.sandbox.dqResolveUserAccess_(u);
      if (u.role === "employee") {
        assert.strictEqual(acc.tabs.includes("annual_salary"), false, "Employee must NOT have annual_salary tab");
      } else {
        assert.strictEqual(acc.tabs.includes("annual_salary"), true, `Role ${u.roleKey} must have annual_salary tab`);
      }
    }
  });

  await test("A4. Edge cases: empty year (12 missing months) & team/search filters", async () => {
    const env = createSandbox();
    env.seedDb(makeSeedDb());
    const ownerTok = env.login("owner", "owner1234");

    const emptyYear = env.rpc("/api/admin/annual-salary", { year: "2024", branch: "NVK" }, ownerTok);
    assert.strictEqual(emptyYear.year, "2024");
    assert.strictEqual(emptyYear.employees.length, 0);
    assert.strictEqual(emptyYear.totals.missingMonthCount, 12);
    assert.strictEqual(emptyYear.totals.totalPaid, 0);
    assert.strictEqual(emptyYear.totals.totalEstimate, 0);

    const searchRes = env.rpc("/api/admin/annual-salary", { year: "2026", branch: "NVK", q: "tran thi b" }, ownerTok);
    assert.deepStrictEqual(searchRes.employees.map((e) => e.key), ["NVK|02"]);

    // Invalid branch must be rejected even for global owner
    assert.throws(
      () => env.rpc("/api/admin/annual-salary", { year: "2026", branch: "INVALID_BR" }, ownerTok),
      /Chi nhánh không hợp lệ/i,
    );
  });

  await test("A5. Index.html UI wiring, GAS safety & tests/server.js HTTP round-trip", async () => {
    const html = fs.readFileSync(INDEX_HTML_PATH, "utf8");
    const blocks = extractScriptBlocks(html);
    assert.ok(blocks.length >= 1, "Index.html must have script blocks");
    for (const b of blocks) {
      assert.strictEqual(b.code.includes("<\x3f"), false, "No literal <? in Index.html <script>");
      new vm.Script(b.code, { filename: "Index.html#script" });
    }
    const allCode = blocks.map((b) => b.code).join("\n");
    assert.ok(allCode.includes("async function annualSalaryPage()"), "annualSalaryPage() must be defined");
    assert.ok(allCode.includes('else if (tab === "annual_salary") await annualSalaryPage();'), "Tab routing must dispatch annual_salary");
    assert.ok(allCode.includes('["annual_salary", "02a", "Tổng hợp lương năm"]'), "sections must include annual_salary");
    assert.ok(allCode.includes('"/api/admin/annual-salary"'), "_gasIdempotentReads must include /api/admin/annual-salary");
    assert.ok(allCode.includes("Tổng hợp lương đã nhận theo năm"), "Employee payrollHistory() must show yearly summary");
    assert.ok(allCode.includes("branch: null,"), "dqAnnualState.branch must init to null so All Branches ('') is selectable");
    assert.ok(allCode.includes("branchBatchMissing") && allCode.includes("Không phát sinh"), "openEmpAnnualModal must distinguish non-worked months from missing branch payroll");
    assert.ok(html.includes("grid-template-columns: repeat(2, minmax(0, 1fr))"), "Mobile <=640px grid must use 2 columns to avoid tile clipping");

    // Start tests/server.js on ephemeral port and verify HTTP round-trip
    const serverMod = require(SERVER_JS_PATH);
    const srv = serverMod.createServer();
    await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const port = srv.address().port;
    const post = (p, body) =>
      new Promise((resolve, reject) => {
        const raw = JSON.stringify(body || {});
        const req = http.request(
          {
            hostname: "127.0.0.1",
            port,
            path: p,
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(raw),
            },
          },
          (res) => {
            let chunks = "";
            res.on("data", (c) => (chunks += c));
            res.on("end", () => {
              try {
                resolve({ status: res.statusCode, json: JSON.parse(chunks) });
              } catch (e) {
                reject(new Error(`Invalid JSON (${res.statusCode}): ${chunks.slice(0, 200)}`));
              }
            });
          },
        );
        req.on("error", reject);
        req.write(raw);
        req.end();
      });

    try {
      // Import 2026-09 batch for NVK via HTTP
      const imp = await post("/api/admin/import-salary-sheet", {
        branch: "NVK",
        period: "2026-09",
        source: "Test_T09_2026.xlsx",
        applyToTerms: true,
        importAttendance: true,
        rows: [
          { branch: "NVK", id: "01", name: "Nguyễn Văn A", type: "hourly", rate: 30000, regularHours: 100, otHours: 0, days: 12 },
        ],
      });
      assert.strictEqual(imp.status, 200);

      // Record payment for 2026-09
      const pay = await post("/api/admin/payment", {
        branch: "NVK",
        employeeId: "01",
        period: "2026-09",
        amount: 2500000,
        date: "2026-10-05",
        note: "Trả lương T9",
        confirmed: true,
      });
      assert.strictEqual(pay.status, 200);

      // Query /api/admin/annual-salary
      const ann = await post("/api/admin/annual-salary", { year: "2026", branch: "NVK" });
      assert.strictEqual(ann.status, 200);
      assert.strictEqual(ann.json.year, "2026");
      assert.ok(ann.json.missingMonths.includes("01") && ann.json.missingMonths.includes("08"));
      assert.ok(ann.json.completeMonths.includes("09"));
      const e1 = ann.json.employees.find((e) => e.key === "NVK|01");
      assert.ok(e1, "NVK|01 must exist in server.js annual report");
      assert.strictEqual(e1.totalEstimate, 3000000);
      assert.strictEqual(e1.totalPaid, 2500000);
      assert.strictEqual(e1.totalRemaining, 500000);

      // Invalid branch rejected via RPC error
      const badBr = await post("/api/admin/annual-salary", { year: "2026", branch: "INVALID_BR" });
      assert.strictEqual(badBr.status, 500);
      assert.match(String(badBr.json.__error || ""), /Chi nhánh không hợp lệ/i);
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }
  });

  await test("A6. DQPayrollDaily sheet-header branch detection, conflicting BL banner period & multi-file UI contracts", async () => {
    const html = fs.readFileSync(INDEX_HTML_PATH, "utf8");
    const blocks = extractScriptBlocks(html);
    const engineBlock = blocks.find((b) => b.id === "dq-payroll-daily-engine");
    assert.ok(engineBlock, "Missing #dq-payroll-daily-engine block");

    const sandbox = {
      console, Math, Date, Number, String, Boolean, Array, Object, Map, Set, RegExp, Error,
      TypeError, RangeError, JSON, Promise, Uint8Array, Uint16Array, Uint32Array, Int8Array,
      Int16Array, Int32Array, Float64Array, DataView, ArrayBuffer, TextEncoder, TextDecoder,
      Blob, DecompressionStream, ReadableStream, Response, setTimeout, clearTimeout,
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(engineBlock.code, sandbox, { filename: "Index.html#dq-payroll-daily-engine" });
    const eng = sandbox.DQPayrollDaily;

    // Synthetic WB2 sheets with conflicting BL banner months (T09 vs T08) and no branch in filename
    const synthSheets = [
      {
        name: "BL KHU TRONG",
        state: "visible",
        rows: [
          ["BẢNG LƯƠNG - CN: LÊ VĂN THỌ"],
          ["Tháng 09 năm 2026"],
          ["STT", "ID", "Họ và tên", "Chức vụ", "Lương cơ bản", "Ngày công thực tế", "Tổng lương", "Ứng lương", "Thực nhận"],
          [1, "10", "DÌ BÔNG", "BẾP CHÍNH", 7700000, 28, 7700000, 0, 7700000],
        ],
        formulas: [],
      },
      {
        name: "BL KHU NGOÀI",
        state: "visible",
        rows: [
          ["BẢNG LƯƠNG - CN: LÊ VĂN THỌ"],
          ["Tháng 08 năm 2026"],
          ["STT", "ID", "Họ và tên", "Chức vụ", "Lương cơ bản", "Ngày công thực tế", "Tổng lương", "Ứng lương", "Thực nhận"],
          [1, "20", "NGUYỄN VĂN C", "PHỤC VỤ", 30000, 120, 3600000, 500000, 3100000],
        ],
        formulas: [],
      },
    ];
    const noNameRes = eng.parsePayrollSheets(synthSheets, "", "", { fileName: "file_khong_ten.xlsx" });
    assert.strictEqual(noNameRes.detectedBranch, "LVT", "Must detect LVT from BL header even when filename lacks branch");
    assert.strictEqual(noNameRes.branchHint, "LVT");
    assert.strictEqual(noNameRes.employees.length, 2);

    const conflictBannerRes = eng.parsePayrollSheets(synthSheets, "", "", { fileName: "BANG_LUONG_T11.2026.xlsx" });
    assert.strictEqual(conflictBannerRes.detectedBranch, "LVT");
    assert.strictEqual(conflictBannerRes.detectedPeriod, "2026-11", "Filename period must win when BL banners disagree (09 vs 08)");

    // Static UI contracts for multi-file/multi-branch import
    const allCode = blocks.map((b) => b.code).join("\n");
    assert.ok(allCode.includes('id="impSalFile" type="file" accept=".xlsx,.xls,.csv" multiple'), "#impSalFile must support multiple");
    assert.ok(allCode.includes('id="impSalQueue"'), "Modal must include #impSalQueue");
    assert.ok(allCode.includes('id="annImportMultiBtn"'), "Annual summary must expose #annImportMultiBtn");
  });

  await test("A7. Multi-branch batch import (LVT + NVK) aggregates in /api/admin/annual-salary (all branches)", async () => {
    const env = createSandbox();
    env.seedDb(makeSeedDb());
    const ownerTok = env.login("owner", "owner1234");

    const lvtImp = env.rpc(
      "/api/admin/import-salary-sheet",
      {
        branch: "LVT",
        period: "2026-11",
        source: "BẢNG_LƯƠNG_LVT_T11.2026_.xlsx",
        applyToTerms: true,
        importDeductions: true,
        importAttendance: true,
        rows: [
          { branch: "LVT", id: "10", name: "DÌ BÔNG", type: "monthly", hoursPerDay: 9, rate: 7700000, regularHours: 252, estimate: 7700000, base: 7700000 },
        ],
      },
      ownerTok,
    );
    assert.strictEqual(lvtImp.branch, "LVT");
    assert.strictEqual(lvtImp.period, "2026-11");

    const nvkImp = env.rpc(
      "/api/admin/import-salary-sheet",
      {
        branch: "NVK",
        period: "2026-11",
        source: "BẢNG_LƯƠNG_NVK_T11.2026_.xlsx",
        applyToTerms: true,
        importDeductions: true,
        importAttendance: true,
        rows: [
          { branch: "NVK", id: "01", name: "Nguyễn Văn A", type: "hourly", rate: 35000, regularHours: 200, otHours: 0, estimate: 7000000 },
        ],
      },
      ownerTok,
    );
    assert.strictEqual(nvkImp.branch, "NVK");
    assert.strictEqual(nvkImp.period, "2026-11");

    const repAll = env.rpc("/api/admin/annual-salary", { year: "2026", branch: "" }, ownerTok);
    const novAll = repAll.months.find((m) => m.mm === "11");
    assert.ok(novAll.presentBranches.includes("LVT") && novAll.presentBranches.includes("NVK"), "T11/2026 must contain both LVT and NVK");
    assert.ok(repAll.employees.some((e) => e.key === "LVT|10"), "LVT|10 must be included in All Branches annual report");
    assert.ok(repAll.employees.some((e) => e.key === "NVK|01"), "NVK|01 must be included in All Branches annual report");
  });

  await test("A8. Dong Que WB2 Excel export (no LD NGOAI) formulas, ZIP XML & round-trip re-import", async () => {
    const env = createSandbox();
    const termsCfg = [
      { id: "01", group: { team: "inside", employment: "FT" }, terms: { type: "monthly", rate: 7500000, hoursPerDay: 9, otRate: null, standardDays: 28, allowance: 300000, otherBonus: 100000, advance: 500000, adjustment: 0, heldSalary: 200000, socialInsurance: 150000, note: "Vị trí: Bếp · STK: 0123456 (Vietinbank)" } },
      { id: "02", group: { team: "inside", employment: "OL" }, terms: { type: "monthly", ftKind: "stay", rate: 9000000, hoursPerDay: 12, otRate: null, standardDays: 28, allowance: 500000, advance: 0, adjustment: 0, note: "Vị trí: Bếp chính" } },
      { id: "03", group: { team: "inside", employment: "PT" }, terms: { type: "hourly", rate: 25000, hoursPerDay: 0, otRate: null, allowance: 50000, advance: 0, adjustment: 0, note: "Vị trí: Phụ bếp" } },
      { id: "04", group: { team: "outside", employment: "PT" }, terms: { type: "hourly", rate: 28000, hoursPerDay: 0, otRate: 35000, allowance: 0, advance: 0, adjustment: 0, note: "Vị trí: Phục vụ" } },
      { id: "05", group: { team: "outside", employment: "FT" }, terms: { type: "monthly", rate: 8400000, hoursPerDay: 9, otRate: null, standardDays: 28, allowance: 0, advance: 0, adjustment: 0, note: "Vị trí: Tổ trưởng sảnh" } },
      { id: "99", group: { team: "outside", employment: "PT" }, terms: { type: "hourly", rate: 50000, hoursPerDay: 0, otRate: null, allowance: 0, advance: 0, adjustment: 0, note: "LĐ ngoài · Thợ" } },
    ];
    env.seedDb({ version: 2, users: makeBaseUsers(), employeeGroups: {}, salaryProfiles: {}, batches: {}, terms: {}, payments: [] });
    const ownerTok = env.login("owner", "owner1234");

    env.rpc(
      "/api/admin/import",
      {
        version: 1,
        source: "dongque-chamcong",
        branch: "NVK",
        period: "2026-11",
        holidayDates: ["2026-11-20"],
        detail: [
          { "ID Người": "01", "Tên": "Nguyễn Văn Công", "Ngày": "01/11/2026", "Giờ vào": "08:00", "Giờ ra": "17:00", "Giờ thường": 9, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 9, "Loại ca": "FT" },
          { "ID Người": "01", "Tên": "Nguyễn Văn Công", "Ngày": "20/11/2026", "Giờ vào": "08:00", "Giờ ra": "17:00", "Giờ thường": 9, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 9, "Loại ca": "FT" },
          { "ID Người": "02", "Tên": "Trần Thị Ở Lại", "Ngày": "01/11/2026", "Giờ thường": 12, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 12, "Loại ca": "OL" },
          { "ID Người": "03", "Tên": "Lê Phụ Bếp PT", "Ngày": "01/11/2026", "Giờ vào": "17:00", "Giờ ra": "22:30", "Giờ thường": 5.5, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 5.5, "Loại ca": "PT" },
          { "ID Người": "04", "Tên": "Phạm Phục Vụ Ngoài", "Ngày": "01/11/2026", "Giờ vào": "17:00", "Giờ ra": "23:00", "Giờ thường": 6, "Giờ OT": 2, "Giờ tính công (đã gồm OT)": 8, "Loại ca": "PT" },
          { "ID Người": "05", "Tên": "Phạm Phục Vụ Ngoài", "Ngày": "01/11/2026", "Giờ thường": 9, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 9, "Loại ca": "FT" },
          { "ID Người": "99", "Tên": "Anh Thợ Sửa Điện [LĐ Ngoài]", "Ngày": "01/11/2026", "Giờ thường": 8, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 8, "Loại ca": "LĐ ngoài" },
        ],
      },
      ownerTok,
    );

    env.rpc("/api/admin/employee-groups-bulk", { keys: ["NVK|01", "NVK|02", "NVK|03"], team: "inside", updateEmployment: false }, ownerTok);
    env.rpc("/api/admin/employee-groups-bulk", { keys: ["NVK|04", "NVK|05"], team: "outside", updateEmployment: false }, ownerTok);
    env.rpc("/api/admin/employee-groups-bulk", { keys: ["NVK|01", "NVK|05"], employment: "FT", updateTeam: false }, ownerTok);
    env.rpc("/api/admin/employee-groups-bulk", { keys: ["NVK|02"], employment: "OL", updateTeam: false }, ownerTok);
    env.rpc("/api/admin/employee-groups-bulk", { keys: ["NVK|03", "NVK|04"], employment: "PT", updateTeam: false }, ownerTok);

    for (const c of termsCfg) {
      env.rpc("/api/admin/terms", { branch: "NVK", employeeId: c.id, period: "2026-11", terms: c.terms }, ownerTok);
    }
    const adminSt = env.rpc("/api/admin/state", {}, ownerTok);
    const batch = adminSt.batches.find((b) => b.branch === "NVK" && b.period === "2026-11");
    assert.ok(batch, "NVK 2026-11 batch must exist");

    const htmlSrc = fs.readFileSync(INDEX_HTML_PATH, "utf8");
    const blocks = extractScriptBlocks(htmlSrc);
    let capturedBlobParts = null;
    class MockBlob {
      constructor(parts, opts) { this.parts = parts; this.type = opts?.type || ""; capturedBlobParts = parts; }
    }
    const sandbox = {
      window: null,
      self: null,
      globalThis: null,
      document: { documentElement: { getAttribute: () => "light" }, querySelectorAll: () => [], addEventListener: () => {} },
      navigator: {},
      localStorage: { getItem: () => null, setItem: () => {} },
      sessionStorage: { getItem: () => null, setItem: () => {} },
      addEventListener: () => {},
      DOMParser: class FakeDomParser {},
      Blob: MockBlob,
      URL: { createObjectURL: () => "blob:mock", revokeObjectURL: () => {} },
      crypto: { randomUUID: () => crypto.randomUUID(), getRandomValues: (a) => crypto.randomFillSync(a) },
      Intl, Date, Math, Number, String, Boolean, Array, Object, Set, Map, RegExp, Error,
      TypeError, RangeError, JSON, Promise, Uint8Array, Uint16Array, Uint32Array, Int8Array,
      Int16Array, Int32Array, Float64Array, DataView, ArrayBuffer, TextEncoder, TextDecoder,
      DecompressionStream, ReadableStream, Response, setTimeout, clearTimeout, setInterval, clearInterval,
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    // Load script block 1 (main app helpers) and block 4 (DQPayrollDaily)
    vm.runInContext(blocks[1].code, sandbox, { filename: "Index.html#main" });
    vm.runInContext(blocks[4].code, sandbox, { filename: "Index.html#dq-payroll-daily" });
    const grpList = adminSt.employeeGroups || [];
    sandbox.employeeGroup = (k) => grpList.find((p) => p.key === k) || { key: k, team: "", employment: "" };

    const items = batch.employees.map((e) => ({ e, b: batch }));
    const sheets = sandbox.dqBuildDongQueWorkbookSheets(items);
    const sheetNames = Array.from(sheets, (s) => s.name);
    assert.deepStrictEqual(sheetNames.slice(0, 4), ["DSNV", "BL KHU TRONG", "BL KHU NGOÀI", "BÁO CÁO"]);
    assert.ok(!sheetNames.some((n) => /LĐ\s*NGOÀI|LD\s*NGOAI/i.test(n)), "Must NOT emit LĐ NGOÀI sheet");
    assert.strictEqual(sheets.length, 4 + 5, "Must emit 4 core sheets + 5 non-LD-NGOAI employee sheets");

    // Verify Excel constraints: <= 31 chars, unique case-insensitively, no illegal chars
    const seenLower = new Set();
    for (const n of sheetNames) {
      assert.ok(n.length >= 1 && n.length <= 31, `Invalid sheet name length: ${n}`);
      assert.ok(!/[\\/?*\[\]:]/.test(n), `Illegal XML char in sheet name: ${n}`);
      assert.ok(!seenLower.has(n.toLowerCase()), `Duplicate sheet name (case-insensitive): ${n}`);
      seenLower.add(n.toLowerCase());
    }

    // Build actual XLSX ZIP blob and inspect raw XML + round-trip via DQPayrollDaily
    sandbox.dqBuildXlsxBlob(sheets);
    assert.ok(Array.isArray(capturedBlobParts) && capturedBlobParts.length === 2, "Must generate ZIP Uint8Array parts");
    const zipBytes = Buffer.concat(capturedBlobParts.map((u8) => Buffer.from(u8)));

    // Minimal Node DecompressionStream-free XML reader for strict ZIP inspection
    const entries = {};
    let eocd = -1;
    for (let i = zipBytes.length - 22; i >= Math.max(0, zipBytes.length - 65558); i--) {
      if (zipBytes.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    assert.ok(eocd > 0, "Valid ZIP EOCD signature");
    const cdCnt = zipBytes.readUInt16LE(eocd + 10);
    let cdOff = zipBytes.readUInt32LE(eocd + 16);
    for (let i = 0; i < cdCnt; i++) {
      const cSz = zipBytes.readUInt32LE(cdOff + 20);
      const nLen = zipBytes.readUInt16LE(cdOff + 28);
      const eLen = zipBytes.readUInt16LE(cdOff + 30);
      const mLen = zipBytes.readUInt16LE(cdOff + 32);
      const lOff = zipBytes.readUInt32LE(cdOff + 42);
      const fname = zipBytes.slice(cdOff + 46, cdOff + 46 + nLen).toString("utf8");
      cdOff += 46 + nLen + eLen + mLen;
      const lnLen = zipBytes.readUInt16LE(lOff + 26);
      const leLen = zipBytes.readUInt16LE(lOff + 28);
      const ds = lOff + 30 + lnLen + leLen;
      entries[fname] = zipBytes.slice(ds, ds + cSz).toString("utf8");
    }

    const blInXml = entries["xl/worksheets/sheet2.xml"];
    const blOutXml = entries["xl/worksheets/sheet3.xml"];
    const bcXml = (entries["xl/worksheets/sheet4.xml"] || "").replace(/&apos;/g, "'");
    assert.ok(blInXml.includes("SUBTOTAL(9,") && blInXml.includes("VLOOKUP("), "BL KHU TRONG must use SUBTOTAL and VLOOKUP formulas");
    assert.ok(blOutXml.includes("SUBTOTAL(9,") && blOutXml.includes("VLOOKUP("), "BL KHU NGOÀI must use SUBTOTAL and VLOOKUP formulas");
    assert.ok(bcXml.includes("'BL KHU TRONG'!$N$5") && bcXml.includes("'BL KHU NGOÀI'!$N$5"), "BÁO CÁO must link BL KHU TRONG & BL KHU NGOÀI totals");

    // Verify cached netPay in BL KHU TRONG/NGOÀI equals estimate sum
    const insideNet = ["01", "02", "03"].reduce((s, id) => s + batch.employees.find((e) => e.key === `NVK|${id}`).estimate, 0);
    const outsideNet = ["04", "05"].reduce((s, id) => s + batch.employees.find((e) => e.key === `NVK|${id}`).estimate, 0);
    assert.ok(blInXml.includes(`>${insideNet}<`), `BL KHU TRONG cached total net must equal ${insideNet}`);
    assert.ok(blOutXml.includes(`>${outsideNet}<`), `BL KHU NGOÀI cached total net must equal ${outsideNet}`);

    // Round-trip re-import via DQPayrollDaily.parsePayrollWorkbookBuffer (using Node xmldom or minimal regex DOMParser fallback? Let's test via tests/payroll-daily-import's DOMParser shim)
    const { DOMParser: NodeDom } = (() => {
      // Minimal XML DOMParser for extractXlsxSheets inside Node test
      return {
        DOMParser: class {
          parseFromString(xmlStr) {
            const makeEl = (tag, attrsStr, inner) => {
              const attrs = {};
              for (const m of attrsStr.matchAll(/([A-Za-z0-9_:]+)="([^"]*)"/g)) attrs[m[1]] = m[2].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");
              return {
                _tag: tag,
                _inner: inner,
                getAttribute: (k) => (k in attrs ? attrs[k] : null),
                get textContent() { return inner.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'"); },
                getElementsByTagNameNS: (_ns, local) => {
                  const found = [];
                  const rx = new RegExp(`<(?:[A-Za-z0-9_]+:)?${local}\\b([^/>]*?)(?:\\/>|>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_]+:)?${local}>)`, "g");
                  for (const m of inner.matchAll(rx)) found.push(makeEl(local, m[1], m[2] || ""));
                  return found;
                },
              };
            };
            return makeEl("root", "", xmlStr);
          }
        },
      };
    })();
    sandbox.DOMParser = NodeDom;
    const rt = await sandbox.DQPayrollDaily.parsePayrollWorkbookBuffer(zipBytes.buffer.slice(zipBytes.byteOffset, zipBytes.byteOffset + zipBytes.byteLength), "BẢNG_LƯƠNG_NVK_T11.2026.xlsx", "", "");
    assert.strictEqual(rt.detectedBranch, "NVK");
    assert.strictEqual(rt.detectedPeriod, "2026-11");
    assert.strictEqual(rt.employees.length, 5, "Round-trip must re-import all 5 official employees (excluding LĐ Ngoài)");
    const rt01 = rt.employees.find((x) => x.id === "01");
    assert.ok(rt01 && rt01.dailyHours.length === 2, "NVK|01 must preserve both worked days");
    assert.ok(rt01.holidayDates.includes("2026-11-20"), "NVK|01 round-trip must recover holiday x2 date 2026-11-20");
    assert.strictEqual(rt01.rate, 7500000);
    assert.strictEqual(rt01.team, "inside");
    const rt04 = rt.employees.find((x) => x.id === "04");
    assert.ok(rt04 && rt04.team === "outside" && rt04.employment === "PT");
  });

  await test("A9. Annual salary keeps all 12 tiles clickable even with 4/4 branches loaded and updates immediately on re-import", async () => {
    const env = createSandbox();
    env.seedDb({ version: 2, users: makeBaseUsers(), employeeGroups: {}, salaryProfiles: {}, batches: {}, terms: {}, payments: [] });
    const ownerTok = env.login("owner", "owner1234");

    for (const br of ["NVK", "LVT", "CLT", "CTDM"]) {
      env.rpc(
        "/api/admin/import-salary-sheet",
        {
          branch: br,
          period: "2026-11",
          source: `BL_${br}_T11.xlsx`,
          applyToTerms: true,
          importAttendance: true,
          rows: [{ branch: br, id: "01", name: `NV ${br}`, type: "hourly", rate: 30000, regularHours: 100, estimate: 3000000 }],
        },
        ownerTok,
      );
    }
    const rep4 = env.rpc("/api/admin/annual-salary", { year: "2026", branch: "" }, ownerTok);
    const nov4 = rep4.months.find((m) => m.mm === "11");
    assert.strictEqual(nov4.status, "complete", "All 4 branches loaded -> complete status");
    assert.strictEqual(nov4.missingBranches.length, 0);

    // UI contract: Index.html allows clicking complete tiles & shows Nạp lại
    const htmlSrc = fs.readFileSync(INDEX_HTML_PATH, "utf8");
    assert.ok(htmlSrc.includes("const clickable = canImport;"), "All 12 tiles must remain clickable whenever canImport is true");
    assert.ok(!htmlSrc.includes('const clickable = canImport && (m.status === "missing" || m.status === "partial")'), "Must NOT lock complete tiles");
    assert.ok(htmlSrc.includes('"Nạp lại"'), "Employee annual modal must allow re-import on unlocked existing months");

    // Re-import NVK 2026-11 with corrected salary -> updates immediately without error
    env.rpc(
      "/api/admin/import-salary-sheet",
      {
        branch: "NVK",
        period: "2026-11",
        source: "BL_NVK_T11_FIXED.xlsx",
        applyToTerms: true,
        importAttendance: true,
        rows: [{ branch: "NVK", id: "01", name: "NV NVK", type: "hourly", rate: 35000, regularHours: 120, estimate: 4200000 }],
      },
      ownerTok,
    );
    const repAfter = env.rpc("/api/admin/annual-salary", { year: "2026", branch: "" }, ownerTok);
    const empNvk = repAfter.employees.find((e) => e.key === "NVK|01");
    assert.strictEqual(empNvk.totalEstimate, 4200000, "Re-importing NVK over 4/4 complete month must immediately update annual estimate");
    assert.strictEqual(repAfter.months.find((m) => m.mm === "11").status, "complete");
  });

  console.log(`\nAnnual Salary Summary Result: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  if (failed > 0) process.exit(1);
})();
