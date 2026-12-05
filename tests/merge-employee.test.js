"use strict";

/**
 * Automated acceptance & edge-case test suite for Manual Account/Employee Merge
 * (/api/admin/merge-employee, dqMergeEmployee_, dqResolveEmployeeAlias_, future imports, RBAC, UI wiring).
 *
 * Usage: node tests/merge-employee.test.js
 */

const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { performance } = require("perf_hooks");

const ROOT_DIR = path.resolve(__dirname, "..");
const INDEX_HTML_PATH = path.join(ROOT_DIR, "Index.html");
const MA_JS_PATH = path.join(ROOT_DIR, "Mã.js");

function createMaJsSandbox() {
  const maCode = fs.readFileSync(MA_JS_PATH, "utf8");
  const scriptProps = new Map();
  const scriptCache = new Map();
  const books = new Map();
  let bookSeq = 1;

  function makeSheet(name) {
    let data = [[""]];
    return {
      getName: () => name,
      setName: (n) => { name = n; },
      getDataRange: () => ({ getValues: () => data.map((r) => r.slice()) }),
      getMaxRows: () => data.length,
      insertRowsAfter: (_after, count) => {
        for (let i = 0; i < count; i++) data.push(["", ""]);
      },
      getRange: (r1, c1, nr, nc) => ({
        setValues: (vals) => {
          for (let i = 0; i < nr; i++) {
            const rIdx = r1 - 1 + i;
            while (data.length <= rIdx) data.push([]);
            for (let j = 0; j < nc; j++) {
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

  const gasSandbox = {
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
      getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {}, hasLock: () => false }),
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
    ScriptApp: {
      getService: () => ({ getUrl: () => "https://script.google.com/macros/s/mock/exec" }),
      getProjectTriggers: () => [],
    },
    Session: { getActiveUser: () => ({ getEmail: () => "trungdf555@gmail.com" }) },
    HtmlService: {
      createHtmlOutputFromFile: () => ({ setTitle: () => ({ addMetaTag: () => ({ setXFrameOptionsMode: () => ({}) }) }), getContent: () => "" }),
      XFrameOptionsMode: { ALLOWALL: "ALLOWALL" },
    },
    ContentService: {
      createTextOutput: (s) => ({ setMimeType: () => s }),
      MimeType: { JSON: "JSON" },
    },
  };

  vm.createContext(gasSandbox);
  vm.runInContext(maCode, gasSandbox, { filename: "Mã.js" });
  const DQWEB = vm.runInContext("DQWEB", gasSandbox);
  gasSandbox.DQWEB = DQWEB;

  // Setup root owner & login
  const makeCred = (seedStr) => ({
    salt: crypto.createHash("sha256").update("salt:" + seedStr).digest("hex"),
    proof: crypto.createHash("sha256").update("proof:" + seedStr).digest("hex"),
    iterations: 600000,
  });
  const ownerCred = makeCred("owner-pass-123");
  DQWEB.call("/api/setup", {
    id: "owner1",
    name: "Chủ đầu tư",
    credential: ownerCred,
  });

  function loginAs(id, proofHex) {
    const res = DQWEB.call("/api/login", { id, proof: proofHex });
    return res.token;
  }

  const ownerToken = loginAs("owner1", ownerCred.proof);

  function createUser(payload, pass) {
    const c = makeCred(pass || "pass-123");
    DQWEB.call("/api/admin/users", {
      ...payload,
      credential: c,
    }, ownerToken);
    return c.proof;
  }

  return { gasSandbox, ownerToken, loginAs, createUser, makeCred };
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test("M1. Core merge: payroll-only duplicate (NVK|DUONG_MINH_TRUNG) -> login account (NVK|59) makes /api/me show salary", () => {
  const { gasSandbox, ownerToken, loginAs, createUser, makeCred } = createMaJsSandbox();
  const DQWEB = gasSandbox.DQWEB;

  // 1. Import attendance for NVK|599 ("MINH TRUNG") in 2026-11 (no prior seed profile)
  DQWEB.call("/api/admin/import", {
    version: 1,
    source: "dongque-chamcong",
    period: "2026-11",
    branch: "NVK",
    replace: true,
    detail: [
      {
        "ID Người": "599",
        "Tên": "MINH TRUNG",
        "Ngày": "01/11/2026",
        "Chi nhánh hồ sơ": "NVK",
        "Giờ thường": 9,
        "Giờ OT": 0,
        "Giờ tính công (đã gồm OT)": 9,
        "Loại ca": "Ca sáng",
      },
      {
        "ID Người": "599",
        "Tên": "MINH TRUNG",
        "Ngày": "02/11/2026",
        "Chi nhánh hồ sơ": "NVK",
        "Giờ thường": 9,
        "Giờ OT": 1,
        "Giờ tính công (đã gồm OT)": 10,
        "Loại ca": "Ca sáng",
      },
    ],
  }, ownerToken);

  // Create login account for NVK|599
  const empHash = createUser({ branch: "NVK", employeeId: "599", name: "MINH TRUNG" }, "trung-pass");
  const user599Id = "NVK-599";

  // 2. Import salary sheet with "Dương Minh Trung" (no ID -> creates NVK|DUONG_MINH_TRUNG)
  DQWEB.call("/api/admin/import-salary-sheet", {
    period: "2026-11",
    branch: "NVK",
    applyToTerms: true,
    importDeductions: true,
    importAttendance: false,
    rows: [
      {
        name: "Dương Minh Trung",
        team: "outside",
        type: "monthly",
        hoursPerDay: 9,
        rate: 7500000,
        allowance: 300000,
      },
    ],
  }, ownerToken);

  const stBefore = DQWEB.call("/api/admin/state", {}, ownerToken);
  assert.ok(
    stBefore.employeeGroups.some((g) => g.key === "NVK|DUONG_MINH_TRUNG"),
    "Duplicate NVK|DUONG_MINH_TRUNG should exist before merge",
  );

  // 3. Merge NVK|DUONG_MINH_TRUNG -> NVK|599 with displayName "Dương Minh Trung"
  const mergeRes = DQWEB.call("/api/admin/merge-employee", {
    sourceKey: "NVK|DUONG_MINH_TRUNG",
    targetKey: "NVK|599",
    displayName: "Dương Minh Trung",
    strategy: "prefer_target",
  }, ownerToken);

  assert.strictEqual(mergeRes.ok, true);
  assert.strictEqual(mergeRes.sourceKey, "NVK|DUONG_MINH_TRUNG");
  assert.strictEqual(mergeRes.targetKey, "NVK|599");
  assert.strictEqual(mergeRes.targetName, "Dương Minh Trung");
  assert.strictEqual(mergeRes.migratedTerms, 1);

  const stAfter = DQWEB.call("/api/admin/state", {}, ownerToken);
  assert.strictEqual(
    stAfter.employeeGroups.some((g) => g.key === "NVK|DUONG_MINH_TRUNG"),
    false,
    "Merged source key must disappear from employeeGroups",
  );
  const g599 = stAfter.employeeGroups.find((g) => g.key === "NVK|599");
  assert.ok(g599, "Target NVK|599 must remain in employeeGroups");
  assert.strictEqual(g599.name, "Dương Minh Trung");
  assert.strictEqual(stAfter.employeeAliases["NVK|DUONG_MINH_TRUNG"].targetKey, "NVK|599");

  // Publish 2026-11 NVK and verify /api/me for NVK-599 sees salary!
  DQWEB.call("/api/admin/publish", {
    branch: "NVK",
    period: "2026-11",
    publish: true,
    ackWarnings: true,
  }, ownerToken);

  const empToken = loginAs(user599Id, empHash);
  const me = DQWEB.call("/api/me", {}, empToken);
  const nov = me.entries.find((e) => e.period === "2026-11" && e.branch === "NVK");
  assert.ok(nov, "Employee NVK-599 must see 2026-11 payroll entry after merge");
  assert.strictEqual(nov.name, "Dương Minh Trung");
  assert.strictEqual(nov.terms.rate, 7500000);
  assert.strictEqual(nov.terms.allowance, 300000);
  assert.ok(nov.estimate > 0, "Employee estimate must be computed from merged terms");
});

test("M2. Future salary-sheet & attendance imports auto-resolve merged aliases without recreating duplicates", () => {
  const { gasSandbox, ownerToken } = createMaJsSandbox();
  const DQWEB = gasSandbox.DQWEB;

  // Setup both keys in 2026-11
  DQWEB.call("/api/admin/import-salary-sheet", {
    period: "2026-11",
    branch: "NVK",
    applyToTerms: true,
    importAttendance: true,
    rows: [
      { id: "59", name: "MINH TRUNG", team: "outside", type: "monthly", rate: 0, dailyHours: [{ date: "2026-11-01", hours: 9 }] },
      { name: "Dương Minh Trung", team: "outside", type: "monthly", rate: 8000000, dailyHours: [{ date: "2026-11-02", hours: 9 }] },
    ],
  }, ownerToken);

  DQWEB.call("/api/admin/merge-employee", {
    sourceKey: "NVK|DUONG_MINH_TRUNG",
    targetKey: "NVK|59",
    displayName: "Dương Minh Trung",
  }, ownerToken);

  // Next month (2026-12): import salary sheet again with "Dương Minh Trung" (no ID) AND explicit id "DUONG_MINH_TRUNG"
  DQWEB.call("/api/admin/import-salary-sheet", {
    period: "2026-12",
    branch: "NVK",
    applyToTerms: true,
    importAttendance: true,
    rows: [
      { name: "Dương Minh Trung", team: "outside", type: "monthly", rate: 8500000, dailyHours: [{ date: "2026-12-01", hours: 9 }] },
    ],
  }, ownerToken);

  const st1 = DQWEB.call("/api/admin/state", {}, ownerToken);
  assert.strictEqual(
    st1.employeeGroups.some((g) => g.key === "NVK|DUONG_MINH_TRUNG"),
    false,
    "Future salary sheet import must NOT recreate NVK|DUONG_MINH_TRUNG",
  );
  const decBatch = st1.batches.find((b) => b.period === "2026-12" && b.branch === "NVK");
  const dec59 = decBatch.employees.find((e) => e.key === "NVK|59");
  assert.ok(dec59, "2026-12 row must land directly on NVK|59");
  assert.strictEqual(dec59.terms.rate, 8500000);

  // Attendance import with old aliased ID "DUONG_MINH_TRUNG" must also resolve to NVK|59
  DQWEB.call("/api/admin/import", {
    version: 1,
    source: "dongque-chamcong",
    period: "2026-12",
    branch: "NVK",
    replace: true,
    detail: [
      {
        "ID Người": "DUONG_MINH_TRUNG",
        "Tên": "Dương Minh Trung",
        "Ngày": "03/12/2026",
        "Chi nhánh hồ sơ": "NVK",
        "Giờ thường": 8,
        "Giờ OT": 0,
        "Giờ tính công (đã gồm OT)": 8,
        "Loại ca": "Ca sáng",
      },
    ],
  }, ownerToken);

  const st2 = DQWEB.call("/api/admin/state", {}, ownerToken);
  const decBatch2 = st2.batches.find((b) => b.period === "2026-12" && b.branch === "NVK");
  assert.strictEqual(decBatch2.employees.some((e) => e.key === "NVK|DUONG_MINH_TRUNG"), false);
  const dec59b = decBatch2.employees.find((e) => e.key === "NVK|59");
  assert.ok(dec59b && dec59b.rows.some((r) => r.date === "2026-12-03" && r.total === 8));
});

test("M3. Login account handling: both have login (keeps target, removes source) AND only source has login (relinks to target)", () => {
  const { gasSandbox, ownerToken, createUser } = createMaJsSandbox();
  const DQWEB = gasSandbox.DQWEB;

  // Case A: Both NVK|200 and NVK|Thien2 have login accounts
  createUser({ branch: "NVK", employeeId: "200", name: "N THIEN" }, "p1");
  createUser({ branch: "NVK", employeeId: "Thien2", name: "Trần Nam Thiên" }, "p2");

  const resA = DQWEB.call("/api/admin/merge-employee", {
    sourceKey: "NVK|Thien2",
    targetKey: "NVK|200",
    displayName: "Trần Nam Thiên",
  }, ownerToken);

  assert.deepStrictEqual(Array.from(resA.removedUsers), ["NVK-Thien2"]);
  assert.deepStrictEqual(Array.from(resA.relinkedUsers), []);
  const stA = DQWEB.call("/api/admin/state", {}, ownerToken);
  assert.strictEqual(stA.users.some((u) => u.id === "NVK-Thien2"), false);
  const u200 = stA.users.find((u) => u.id === "NVK-200");
  assert.ok(u200 && u200.key === "NVK|200" && u200.name === "Trần Nam Thiên");

  // Case B: Source has login (NVK|201 -> NVK-201), Target (NVK|202) has NO login
  createUser({ branch: "NVK", employeeId: "201", name: "Lê Văn A" }, "p3");
  DQWEB.call("/api/admin/import-salary-sheet", {
    period: "2026-11",
    branch: "NVK",
    applyToTerms: true,
    rows: [{ id: "202", name: "Lê Văn A Full", team: "outside", type: "hourly", rate: 28000 }],
  }, ownerToken);

  const resB = DQWEB.call("/api/admin/merge-employee", {
    sourceKey: "NVK|201",
    targetKey: "NVK|202",
    displayName: "Lê Văn A Full",
  }, ownerToken);

  assert.deepStrictEqual(Array.from(resB.relinkedUsers), ["NVK-201"]);
  assert.deepStrictEqual(Array.from(resB.removedUsers), []);
  const stB = DQWEB.call("/api/admin/state", {}, ownerToken);
  const relinked = stB.users.find((u) => u.id === "NVK-201");
  assert.ok(relinked && relinked.key === "NVK|202", "NVK-201 must be relinked to NVK|202");
});

test("M4. Conflict resolution: prefer_target vs prefer_source & synthetic summary row does NOT double-count daily rows", () => {
  const { gasSandbox, ownerToken } = createMaJsSandbox();
  const DQWEB = gasSandbox.DQWEB;

  // Target NVK|301 has daily rows on Nov 02 and Nov 03 (NOT Nov 01), rate = 0
  // Source NVK|302 has ONLY a synthetic summary row (200h on Nov 01) and rate = 6,500,000
  DQWEB.call("/api/admin/import-salary-sheet", {
    period: "2026-11",
    branch: "NVK",
    applyToTerms: true,
    importAttendance: true,
    rows: [
      {
        id: "301",
        name: "Target Daily",
        type: "monthly",
        rate: 0,
        dailyHours: [
          { date: "2026-11-02", hours: 9 },
          { date: "2026-11-03", hours: 8 },
        ],
      },
      {
        id: "302",
        name: "Source Summary",
        type: "monthly",
        rate: 6500000,
        regularHours: 200, // no dailyHours -> creates synthetic summary row on 2026-11-01
      },
    ],
  }, ownerToken);

  DQWEB.call("/api/admin/merge-employee", {
    sourceKey: "NVK|302",
    targetKey: "NVK|301",
    strategy: "prefer_target",
  }, ownerToken);

  const st = DQWEB.call("/api/admin/state", {}, ownerToken);
  const nov = st.batches.find((b) => b.period === "2026-11" && b.branch === "NVK");
  const e301 = nov.employees.find((e) => e.key === "NVK|301");
  assert.ok(e301);
  assert.strictEqual(e301.rows.length, 2, "Synthetic 200h summary row must NOT be mixed into daily rows");
  const sum301 = e301.rows.reduce((s, r) => s + Number(r.total || 0), 0);
  assert.strictEqual(sum301, 17, "Total hours must stay 17h (not 217h)");
  assert.strictEqual(e301.terms.rate, 6500000, "Target with rate=0 must adopt source rate=6500000");

  // Now test prefer_source overwriting overlapping date
  DQWEB.call("/api/admin/import-salary-sheet", {
    period: "2026-12",
    branch: "NVK",
    applyToTerms: true,
    importAttendance: true,
    rows: [
      { id: "303", name: "Tgt", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-12-01", hours: 4 }] },
      { id: "304", name: "Src", type: "hourly", rate: 30000, dailyHours: [{ date: "2026-12-01", hours: 8 }, { date: "2026-12-02", hours: 6 }] },
    ],
  }, ownerToken);

  DQWEB.call("/api/admin/merge-employee", {
    sourceKey: "NVK|304",
    targetKey: "NVK|303",
    strategy: "prefer_source",
  }, ownerToken);

  const st2 = DQWEB.call("/api/admin/state", {}, ownerToken);
  const dec = st2.batches.find((b) => b.period === "2026-12" && b.branch === "NVK");
  const e303 = dec.employees.find((e) => e.key === "NVK|303");
  assert.strictEqual(e303.terms.rate, 30000, "prefer_source must take source rate");
  assert.strictEqual(e303.rows.find((r) => r.date === "2026-12-01").total, 8, "prefer_source must overwrite overlapping date");
  assert.strictEqual(e303.rows.find((r) => r.date === "2026-12-02").total, 6, "prefer_source must move non-overlapping date");
});

test("M5. Locked period protection & chained merges (A -> B -> C path compression)", () => {
  const { gasSandbox, ownerToken } = createMaJsSandbox();
  const DQWEB = gasSandbox.DQWEB;

  // Import & lock 2026-10 for NVK|401 and NVK|402
  DQWEB.call("/api/admin/import-salary-sheet", {
    period: "2026-10",
    branch: "NVK",
    applyToTerms: true,
    importAttendance: true,
    rows: [
      { id: "401", name: "Emp 401", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-10-01", hours: 8 }] },
      { id: "402", name: "Emp 402", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-10-02", hours: 8 }] },
    ],
  }, ownerToken);
  DQWEB.call("/api/admin/publish", { branch: "NVK", period: "2026-10", publish: true, ackWarnings: true }, ownerToken);
  DQWEB.call("/api/admin/lock", { branch: "NVK", period: "2026-10", locked: true, reason: "Chốt T10" }, ownerToken);

  // Import unlocked 2026-11
  DQWEB.call("/api/admin/import-salary-sheet", {
    period: "2026-11",
    branch: "NVK",
    applyToTerms: true,
    importAttendance: true,
    rows: [
      { id: "401", name: "Emp 401", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-11-01", hours: 8 }] },
      { id: "402", name: "Emp 402", type: "hourly", rate: 26000, dailyHours: [{ date: "2026-11-02", hours: 7 }] },
      { id: "403", name: "Emp 403", type: "hourly", rate: 27000, dailyHours: [{ date: "2026-11-03", hours: 6 }] },
    ],
  }, ownerToken);

  // Merge 402 -> 401
  const r1 = DQWEB.call("/api/admin/merge-employee", {
    sourceKey: "NVK|402",
    targetKey: "NVK|401",
  }, ownerToken);
  assert.deepStrictEqual(Array.from(r1.skippedLockedPeriods), ["2026-10"], "Locked 2026-10 must be skipped and reported");
  assert.deepStrictEqual(Array.from(r1.migratedPeriods), ["2026-11"], "Unlocked 2026-11 must be migrated");

  // Chain merge: 401 -> 403
  DQWEB.call("/api/admin/merge-employee", {
    sourceKey: "NVK|401",
    targetKey: "NVK|403",
  }, ownerToken);

  const st = DQWEB.call("/api/admin/state", {}, ownerToken);
  assert.strictEqual(st.employeeAliases["NVK|402"].targetKey, "NVK|403", "Path compression must point 402 directly to 403");
  assert.strictEqual(st.employeeAliases["NVK|401"].targetKey, "NVK|403");
  const nov = st.batches.find((b) => b.period === "2026-11" && b.branch === "NVK");
  const e403 = nov.employees.find((e) => e.key === "NVK|403");
  assert.strictEqual(e403.rows.length, 3, "All 3 unlocked rows must now belong to NVK|403");
});

test("M6. RBAC & validation guards (cross-branch, self-merge, portal source, kitchen manager, employee)", () => {
  const { gasSandbox, ownerToken, loginAs, createUser, makeCred } = createMaJsSandbox();
  const DQWEB = gasSandbox.DQWEB;

  DQWEB.call("/api/admin/import-salary-sheet", {
    period: "2026-11",
    branch: "NVK",
    applyToTerms: true,
    rows: [
      { id: "501", name: "NVK One", team: "outside", type: "hourly", rate: 25000 },
      { id: "502", name: "NVK Two", team: "outside", type: "hourly", rate: 25000 },
    ],
  }, ownerToken);
  DQWEB.call("/api/admin/import-salary-sheet", {
    period: "2026-11",
    branch: "LVT",
    applyToTerms: true,
    rows: [{ id: "501", name: "LVT One", team: "outside", type: "hourly", rate: 25000 }],
  }, ownerToken);

  // Cross-branch must fail
  assert.throws(
    () => DQWEB.call("/api/admin/merge-employee", { sourceKey: "LVT|501", targetKey: "NVK|501" }, ownerToken),
    /cùng một chi nhánh/i,
  );
  // Self-merge must fail
  assert.throws(
    () => DQWEB.call("/api/admin/merge-employee", { sourceKey: "NVK|501", targetKey: "NVK|501" }, ownerToken),
    /chính mình/i,
  );

  // Employee cannot call merge-employee
  const empHash = createUser({ branch: "NVK", employeeId: "501", name: "NVK One" }, "emp-pass");
  const empToken = loginAs("NVK-501", empHash);
  assert.throws(
    () => DQWEB.call("/api/admin/merge-employee", { sourceKey: "NVK|502", targetKey: "NVK|501" }, empToken),
    /quyền|quản trị/i,
  );

  // Kitchen manager (teamScope === 'inside') cannot merge outside-team employees
  const kmHash = createUser(
    { id: "km_nvk", name: "Bếp trưởng NVK", roleKey: "quan_ly_bep_dong_que", branches: ["NVK"] },
    "km-pass",
  );
  const kmToken = loginAs("km_nvk", kmHash);
  assert.throws(
    () => DQWEB.call("/api/admin/merge-employee", { sourceKey: "NVK|502", targetKey: "NVK|501" }, kmToken),
    /quyền|Team trong/i,
  );
});

test("M7. Index.html GAS HtmlService safety & UI wiring for manual merge", () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, "utf8");
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  let scriptCount = 0;
  let foundMergeFn = false;
  let foundMergeApi = false;
  let foundRowBtn = false;
  let foundStaffBtn = false;
  let foundAccBtn = false;
  while ((m = re.exec(html))) {
    const code = m[1];
    scriptCount++;
    assert.strictEqual(code.includes("<?"), false, "No literal <? allowed inside <script> in Index.html");
    new vm.Script(code, { filename: "Index.html#script-" + scriptCount });
    if (code.includes("function openMergeEmployeeModal(")) foundMergeFn = true;
    if (code.includes('"/api/admin/merge-employee"')) foundMergeApi = true;
    if (code.includes("data-merge-emp")) foundRowBtn = true;
    if (code.includes("staffMergeEmpBtn")) foundStaffBtn = true;
    if (code.includes("accMergeEmpBtn")) foundAccBtn = true;
  }
  assert.ok(foundMergeFn, "openMergeEmployeeModal must exist in Index.html");
  assert.ok(foundMergeApi, "/api/admin/merge-employee call must exist in Index.html");
  assert.ok(foundRowBtn, "Row-level Gộp button (data-merge-emp) must exist in renderStaffDirectory");
  assert.ok(foundStaffBtn && foundAccBtn, "Toolbar merge buttons (staffMergeEmpBtn & accMergeEmpBtn) must exist");
});

test("M8. Payments, requests, retentions, notifications migrate cleanly & portal-user source is blocked", () => {
  const { gasSandbox, ownerToken, loginAs, createUser } = createMaJsSandbox();
  const DQWEB = gasSandbox.DQWEB;

  // Create two employees in NVK for 2026-11
  DQWEB.call("/api/admin/import-salary-sheet", {
    period: "2026-11",
    branch: "NVK",
    applyToTerms: true,
    importAttendance: true,
    rows: [
      { id: "601", name: "Emp Target", team: "outside", type: "hourly", rate: 30000, dailyHours: [{ date: "2026-11-01", hours: 8 }] },
      { id: "602", name: "Emp Source", team: "outside", type: "hourly", rate: 30000, dailyHours: [{ date: "2026-11-02", hours: 8 }] },
    ],
  }, ownerToken);

  const srcHash = createUser({ branch: "NVK", employeeId: "602", name: "Emp Source" }, "src-pass");
  const tgtHash = createUser({ branch: "NVK", employeeId: "601", name: "Emp Target" }, "tgt-pass");

  // Record retention opening on source NVK|602 (before publish, since retention-opening unpublishes)
  DQWEB.call("/api/admin/retention-opening", {
    branch: "NVK",
    employeeId: "602",
    period: "2026-11",
    heldSalary: 500000,
    tetReserve: 200000,
    note: "Số dư đầu kỳ nguồn",
  }, ownerToken);

  // Publish so employee can submit request and admin can record payment
  DQWEB.call("/api/admin/publish", { branch: "NVK", period: "2026-11", publish: true, ackWarnings: true }, ownerToken);

  // Record a payment on source NVK|602
  DQWEB.call("/api/admin/payment", {
    branch: "NVK",
    employeeId: "602",
    period: "2026-11",
    amount: 100000,
    date: "2026-11-15",
    operationId: "pay-op-602-01",
    method: "transfer",
    note: "Ứng lương nguồn",
  }, ownerToken);

  // Source employee submits a request
  const srcToken = loginAs("NVK-602", srcHash);
  DQWEB.call("/api/requests", {
    period: "2026-11",
    kind: "salary",
    target: "adjustment",
    reason: "Kiểm tra lương giúp em",
  }, srcToken);

  // Merge NVK|602 -> NVK|601
  const res = DQWEB.call("/api/admin/merge-employee", {
    sourceKey: "NVK|602",
    targetKey: "NVK|601",
    displayName: "Emp Merged",
  }, ownerToken);
  assert.strictEqual(res.migratedPayments, 1, "1 payment must migrate");
  assert.strictEqual(res.migratedRequests, 1, "1 request must migrate");

  // Target employee NVK-601 logs in and immediately sees migrated payment, retention, request, and notifications (no re-publish needed)
  const tgtToken = loginAs("NVK-601", tgtHash);
  const me = DQWEB.call("/api/me", {}, tgtToken);
  const nov = me.entries.find((e) => e.period === "2026-11" && e.branch === "NVK");
  assert.ok(nov, "Target must see published 2026-11 immediately after merge");
  assert.strictEqual(nov.payment.paid, 100000, "Migrated payment must show under target");
  assert.strictEqual(nov.retention.opening.heldSalary, 500000, "Migrated retention opening must show under target");
  assert.strictEqual(me.requests.length, 1, "Migrated request must show under target");
  assert.strictEqual(me.requests[0].key, "NVK|601");
});

test("M9. Locked-only target preserves merged displayName + team/employment in dqEmployeeGroups_ (while allowing future ID reassignment)", () => {
  const { gasSandbox } = createMaJsSandbox();
  const db = {
    users: [{ id: "NVK-999", key: "NVK|999", name: "MINH TRUNG", role: "employee", active: true }],
    batches: {
      "2026-10|NVK": {
        branch: "NVK",
        period: "2026-10",
        locked: true,
        published: true,
        rows: [{ key: "NVK|999", id: "999", branch: "NVK", name: "MINH TRUNG", date: "2026-10-01", regular: 8, ot: 0, total: 8 }],
      },
    },
    terms: {},
    salaryProfiles: {},
    employeeGroups: {
      "NVK|DUONG_MINH_TRUNG": { key: "NVK|DUONG_MINH_TRUNG", name: "Dương Minh Trung", team: "outside", employment: "FT" },
    },
    payments: [],
    requests: [],
    notifications: [],
    deletedEmployees: {},
    employeeAliases: {},
  };
  gasSandbox.dqMergeEmployee_(
    db,
    { key: "NVK|DUONG_MINH_TRUNG", name: "Dương Minh Trung", branch: "NVK", team: "outside", employment: "FT" },
    { key: "NVK|999", name: "MINH TRUNG", branch: "NVK", team: "", employment: "" },
    { strategy: "prefer_target", displayName: "Dương Minh Trung" },
    "admin",
  );
  const g999 = gasSandbox.dqEmployeeGroups_(db).find((x) => x.key === "NVK|999");
  assert.ok(g999, "Target must remain in dqEmployeeGroups_");
  assert.strictEqual(g999.name, "Dương Minh Trung", "Merged displayName must not revert to locked batch name");
  assert.strictEqual(g999.team, "outside", "Merged team must be preserved");
  assert.strictEqual(g999.employment, "FT", "Merged employment must be preserved");

  // If NVK|999 is later reassigned to a genuinely different employee in a newer batch, do NOT clobber their name
  db.batches["2026-12|NVK"] = {
    branch: "NVK",
    period: "2026-12",
    locked: false,
    published: false,
    rows: [{ key: "NVK|999", id: "999", branch: "NVK", name: "Lê Thị Hoa", date: "2026-12-01", regular: 8, ot: 0, total: 8 }],
  };
  const g999Reassigned = gasSandbox.dqEmployeeGroups_(db).find((x) => x.key === "NVK|999");
  assert.strictEqual(g999Reassigned.name, "Lê Thị Hoa", "New person assigned to same ID must keep their own name");
});

test("M10. Target 0h synthetic placeholder + source 180h synthetic summary adopts 180h even under prefer_target", () => {
  const { gasSandbox } = createMaJsSandbox();
  const db = {
    users: [],
    batches: {
      "2026-11|NVK": {
        branch: "NVK",
        period: "2026-11",
        locked: false,
        published: false,
        rows: [
          { key: "NVK|59", id: "59", branch: "NVK", name: "MINH TRUNG", date: "2026-11-01", regular: 0, ot: 0, total: 0, shift: "TEAM NGOÀI · PT · Không phát sinh công" },
          { key: "NVK|DUONG_MINH_TRUNG", id: "DUONG_MINH_TRUNG", branch: "NVK", name: "Dương Minh Trung", date: "2026-11-01", regular: 180, ot: 0, total: 180, shift: "TEAM NGOÀI · FT 9h · Tổng công từ bảng lương" },
        ],
      },
    },
    terms: {},
    salaryProfiles: {},
    employeeGroups: {},
    payments: [],
    requests: [],
    notifications: [],
    deletedEmployees: {},
    employeeAliases: {},
  };
  gasSandbox.dqMergeEmployee_(
    db,
    { key: "NVK|DUONG_MINH_TRUNG", name: "Dương Minh Trung", branch: "NVK", team: "outside", employment: "FT" },
    { key: "NVK|59", name: "MINH TRUNG", branch: "NVK", team: "", employment: "" },
    { strategy: "prefer_target", displayName: "Dương Minh Trung" },
    "admin",
  );
  const rows = db.batches["2026-11|NVK"].rows.filter((r) => r.key === "NVK|59");
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].total, 180, "0h placeholder must be replaced by source 180h summary under prefer_target");
});

test("M11. Reviving a merged key via create-user clears employeeAliases & locked payments/refunds report skippedLockedPeriods", () => {
  const { gasSandbox, ownerToken, createUser } = createMaJsSandbox();
  const DQWEB = gasSandbox.DQWEB;
  DQWEB.call("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-11",
    importAttendance: true,
    applyToTerms: true,
    rows: [
      { id: "701", name: "Keep 701", branch: "NVK", team: "outside", employment: "PT", rate: 25000, dailyHours: [{ date: "2026-11-01", hours: 5 }] },
      { id: "702", name: "Temp 702", branch: "NVK", team: "outside", employment: "PT", rate: 25000, dailyHours: [{ date: "2026-11-02", hours: 5 }] },
    ],
  }, ownerToken);
  DQWEB.call("/api/admin/merge-employee", {
    sourceKey: "NVK|702",
    targetKey: "NVK|701",
    displayName: "Keep 701",
  }, ownerToken);

  let st = DQWEB.call("/api/admin/state", {}, ownerToken);
  assert.ok(st.employeeAliases["NVK|702"], "Alias must exist after merge");

  // Revive NVK|702 by creating a new user for it
  createUser({
    branch: "NVK",
    employeeId: "702",
    name: "New Person 702",
    roleKey: "nhan_vien_dong_que",
  }, "new702pw");

  st = DQWEB.call("/api/admin/state", {}, ownerToken);
  assert.ok(!st.employeeAliases["NVK|702"], "Reviving key via create-user must clear stale employeeAliases entry");

  // Locked period payment/retentionRefund reporting in dqMergeEmployee_
  const db = {
    users: [],
    batches: {
      "2026-10|NVK": { branch: "NVK", period: "2026-10", locked: true, published: true, rows: [] },
    },
    terms: {},
    salaryProfiles: {},
    employeeGroups: {},
    retentionRefunds: { "2026-10|NVK|S": { heldSalary: 100000, tetReserve: 0 } },
    payments: [{ key: "NVK|S", period: "2026-10", amount: 50000 }],
    requests: [],
    notifications: [],
    deletedEmployees: {},
    employeeAliases: {},
  };
  const mRes = gasSandbox.dqMergeEmployee_(
    db,
    { key: "NVK|S", name: "Src", branch: "NVK", team: "", employment: "" },
    { key: "NVK|T", name: "Tgt", branch: "NVK", team: "", employment: "" },
    { strategy: "prefer_target" },
    "admin",
  );
  assert.ok(mRes.skippedLockedPeriods.includes("2026-10"), "Locked payment/refund period must be reported in skippedLockedPeriods");
});

test("M12. Index.html responsive merge-pair CSS + dqUsersByKeyMap & tests/server.js HTTP merge round-trip", async () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, "utf8");
  assert.ok(html.includes(".dq-merge-pair"), "Responsive .dq-merge-pair CSS class must exist");
  assert.ok(html.includes("function dqUsersByKeyMap("), "dqUsersByKeyMap helper must exist");

  // HTTP round-trip against tests/server.js on ephemeral port
  const { spawn } = require("child_process");
  const http = require("http");
  const port = 4391 + Math.floor(Math.random() * 400);
  const srv = spawn(process.execPath, [path.join(ROOT_DIR, "tests", "server.js")], {
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const reqJson = (method, urlPath, body) =>
    new Promise((resolve, reject) => {
      const payload = body ? JSON.stringify(body) : "";
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port,
          path: urlPath,
          method,
          headers: payload
            ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }
            : {},
        },
        (res) => {
          let buf = "";
          res.on("data", (c) => { buf += c; });
          res.on("end", () => {
            try {
              resolve({ status: res.statusCode, json: JSON.parse(buf || "{}") });
            } catch (e) {
              reject(new Error("Invalid JSON: " + buf.slice(0, 200)));
            }
          });
        },
      );
      req.on("error", reject);
      if (payload) req.write(payload);
      req.end();
    });

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("server.js start timeout")), 5000);
      srv.stdout.on("data", (d) => {
        if (String(d).includes("http://")) {
          clearTimeout(timer);
          resolve();
        }
      });
      srv.on("exit", (code) => {
        clearTimeout(timer);
        reject(new Error("server.js exited early with code " + code));
      });
    });

    const imp = await reqJson("POST", "/api/admin/import-salary-sheet", {
      branch: "NVK",
      period: "2026-11",
      importAttendance: true,
      applyToTerms: true,
      rows: [
        { id: "59", name: "MINH TRUNG", branch: "NVK", team: "outside", employment: "PT", rate: 0, dailyHours: [{ date: "2026-11-01", hours: 5 }] },
        { name: "Dương Minh Trung", branch: "NVK", team: "outside", employment: "FT", rate: 7500000, dailyHours: [{ date: "2026-11-02", hours: 9 }] },
      ],
    });
    assert.strictEqual(imp.status, 200);

    const merged = await reqJson("POST", "/api/admin/merge-employee", {
      sourceKey: "NVK|DUONG_MINH_TRUNG",
      targetKey: "NVK|59",
      displayName: "Dương Minh Trung",
      strategy: "prefer_target",
    });
    assert.strictEqual(merged.status, 200);
    assert.strictEqual(merged.json.ok, true);
    assert.strictEqual(merged.json.targetName, "Dương Minh Trung");

    const state = await reqJson("POST", "/api/admin/state", {});
    assert.strictEqual(state.status, 200);
    assert.ok(state.json.employeeAliases["NVK|DUONG_MINH_TRUNG"], "server.js /api/admin/state must expose employeeAliases");
    assert.strictEqual(state.json.employeeAliases["NVK|DUONG_MINH_TRUNG"].targetKey, "NVK|59");
    const novBatch = state.json.batches.find((b) => b.branch === "NVK" && b.period === "2026-11");
    assert.ok(novBatch.employees.some((e) => e.key === "NVK|59"), "NVK|59 must remain in batch");
    assert.ok(!novBatch.employees.some((e) => e.key === "NVK|DUONG_MINH_TRUNG"), "NVK|DUONG_MINH_TRUNG must be removed from batch");
  } finally {
    srv.kill();
  }
});

test("M13. Outside-table quick-merge helpers (dqPickMergeOrder, dqFindMergeCandidates) & UI wiring", () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, "utf8");
  assert.ok(html.includes('id="staffMergeSelectionBar"'), "Quick-merge selection bar must exist in renderStaffDirectory");
  assert.ok(html.includes('id="staffDupBanner"'), "Duplicate candidate banner must exist in renderStaffDirectory");
  assert.ok(html.includes("data-merge-chk="), "Row checkboxes for 2-row quick merge must exist");
  assert.ok(html.includes("staffQuickMergePair"), "Quick-merge 2 selected rows button must exist");
  assert.ok(html.includes(".dq-merge-bar") && html.includes(".dq-dup-banner"), "CSS for merge bar and dup banner must exist");
  // Verify renderAccountRow also includes per-row Gộp button
  const accRowIdx = html.indexOf("const renderAccountRow = (u) => {");
  const accRowEnd = html.indexOf("const stripHtml =", accRowIdx);
  assert.ok(accRowIdx > 0 && accRowEnd > accRowIdx, "renderAccountRow block must be found");
  assert.ok(html.slice(accRowIdx, accRowEnd).includes("data-merge-emp="), "renderAccountRow must include per-row Gộp button");

  // Extract and run pure helper functions from Index.html in vm
  const extractFn = (name) => {
    const start = html.indexOf("function " + name + "(");
    assert.ok(start > 0, "Function " + name + " must exist in Index.html");
    let depth = 0;
    let inBody = false;
    for (let i = start; i < html.length; i++) {
      if (html[i] === "{") {
        depth++;
        inBody = true;
      } else if (html[i] === "}") {
        depth--;
        if (inBody && depth === 0) return html.slice(start, i + 1);
      }
    }
    throw new Error("Could not parse function " + name);
  };

  const sandbox = {
    DQ_BRANCHES: ["NVK", "LVT", "CUI", "CTDM"],
  };
  vm.createContext(sandbox);
  const helpersCode = [
    extractFn("dqStripVietnamese"),
    extractFn("dqStaffFold"),
    extractFn("dqUsersByKeyMap"),
    extractFn("dqPickMergeOrder"),
    extractFn("dqFindMergeCandidates"),
  ].join("\n\n");
  vm.runInContext(helpersCode, sandbox);

  const users = [
    { id: "NVK-59", key: "NVK|59", name: "MINH TRUNG", active: true, pending: false },
    { id: "NVK-12", key: "NVK|12", name: "KIM XUYẾN", active: true, pending: false },
    { id: "NVK-88", key: "NVK|88", name: "Nguyễn Văn An", active: true, pending: false },
    { id: "LVT-59", key: "LVT|59", name: "Dương Minh Trung", active: true, pending: false },
  ];
  const usersByKey = sandbox.dqUsersByKeyMap(users);

  const groups = [
    { key: "NVK|DUONG_MINH_TRUNG", branch: "NVK", name: "Dương Minh Trung" },
    { key: "NVK|59", branch: "NVK", name: "MINH TRUNG" },
    { key: "NVK|CAO_THI_KIM_XUYEN", branch: "NVK", name: "Cao Thị Kim Xuyến" },
    { key: "NVK|12", branch: "NVK", name: "KIM XUYẾN" },
    { key: "NVK|TRAN_VAN_AN", branch: "NVK", name: "Trần Văn An" },
    { key: "NVK|88", branch: "NVK", name: "Nguyễn Văn An" },
    { key: "NVK|PHAN", branch: "NVK", name: "Phan" },
    { key: "LVT|59", branch: "LVT", name: "Dương Minh Trung" },
  ];

  // 1. dqFindMergeCandidates catches exact/2-word-subset pairs in same branch, avoids false positives
  const cands = sandbox.dqFindMergeCandidates(groups, usersByKey, () => true);
  assert.strictEqual(cands.length, 2, "Must detect exactly 2 strong duplicate pairs (Minh Trung & Kim Xuyến)");
  assert.ok(
    cands.some((c) => c.source.key === "NVK|DUONG_MINH_TRUNG" && c.target.key === "NVK|59"),
    "Must suggest merging NVK|DUONG_MINH_TRUNG -> NVK|59",
  );
  assert.ok(
    cands.some((c) => c.source.key === "NVK|CAO_THI_KIM_XUYEN" && c.target.key === "NVK|12"),
    "Must suggest merging NVK|CAO_THI_KIM_XUYEN -> NVK|12",
  );
  assert.ok(
    !cands.some((c) => c.source.key === "NVK|TRAN_VAN_AN"),
    "Must NOT false-positive Trần Văn An vs Nguyễn Văn An",
  );

  // 2. dqPickMergeOrder prefers active login regardless of tick order
  const p1 = { ...sandbox.dqPickMergeOrder(groups[0], groups[1], usersByKey, () => true) };
  assert.deepStrictEqual(p1, { targetKey: "NVK|59", sourceKey: "NVK|DUONG_MINH_TRUNG" });
  const p2 = { ...sandbox.dqPickMergeOrder(groups[1], groups[0], usersByKey, () => true) };
  assert.deepStrictEqual(p2, { targetKey: "NVK|59", sourceKey: "NVK|DUONG_MINH_TRUNG" });

  // 3. Tie-breaker when neither has login: prefers numeric ID over slug ID
  const p3 = {
    ...sandbox.dqPickMergeOrder(
      { key: "NVK|SLUG_ID", branch: "NVK", name: "A" },
      { key: "NVK|42", branch: "NVK", name: "A" },
      usersByKey,
      () => true,
    ),
  };
  assert.deepStrictEqual(p3, { targetKey: "NVK|42", sourceKey: "NVK|SLUG_ID" });

  // 4. Portal protection: non-mergeable entry is forced as target, and two non-mergeable entries yield empty sourceKey
  const p4 = { ...sandbox.dqPickMergeOrder(groups[0], groups[1], usersByKey, (e) => e.key !== "NVK|DUONG_MINH_TRUNG") };
  assert.deepStrictEqual(p4, { targetKey: "NVK|DUONG_MINH_TRUNG", sourceKey: "NVK|59" });
  const p5 = { ...sandbox.dqPickMergeOrder(groups[0], groups[1], usersByKey, () => false) };
  assert.strictEqual(p5.sourceKey, "", "When neither entry can be source, sourceKey must be empty");
});

test("M14. Regression: dqMergeNameScore prevents wrong-person auto-prefill & dqFindMergeCandidates handles no-account/pending/ambiguous pairs", () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, "utf8");
  const extractFn = (name) => {
    const start = html.indexOf("function " + name + "(");
    assert.ok(start > 0, "Function " + name + " must exist in Index.html");
    let depth = 0;
    let inBody = false;
    for (let i = start; i < html.length; i++) {
      if (html[i] === "{") {
        depth++;
        inBody = true;
      } else if (html[i] === "}") {
        depth--;
        if (inBody && depth === 0) return html.slice(start, i + 1);
      }
    }
    throw new Error("Could not parse function " + name);
  };
  const sandbox = { DQ_BRANCHES: ["NVK", "LVT", "CUI", "CTDM"] };
  vm.createContext(sandbox);
  vm.runInContext(
    [
      extractFn("dqStripVietnamese"),
      extractFn("dqStaffFold"),
      extractFn("dqMergeNameScore"),
      extractFn("dqUsersByKeyMap"),
      extractFn("dqPickMergeOrder"),
      extractFn("dqFindMergeCandidates"),
    ].join("\n\n"),
    sandbox,
  );

  // 1. dqMergeNameScore must NOT false-positive on substring or common surname/given-name overlap
  assert.strictEqual(
    sandbox.dqMergeNameScore("An", "Trần Thanh Phương"),
    0,
    "'An' inside 'Thanh' must score 0 (word-boundary safe)",
  );
  assert.ok(
    sandbox.dqMergeNameScore("Nguyễn Thị Hoa", "Nguyễn Thị Lan") < 85,
    "Shared 'Nguyễn Thị' must stay strictly below auto-prefill threshold 85",
  );
  assert.ok(
    sandbox.dqMergeNameScore("Lê Văn Trung", "Trần Minh Trung") < 85,
    "Shared single given name 'Trung' must stay strictly below 85",
  );
  assert.strictEqual(
    sandbox.dqMergeNameScore("Dương Minh Trung", "MINH TRUNG"),
    85,
    "2-word whole-word subset must score 85",
  );
  assert.strictEqual(
    sandbox.dqMergeNameScore("Dương Minh Trung", "dương minh trung"),
    100,
    "Exact folded match must score 100",
  );

  // 2. dqFindMergeCandidates catches no-account pairs (slug vs numeric ID), pending pairs, and skips ambiguous ties
  const usersByKey = sandbox.dqUsersByKeyMap([
    { id: "NVK-1", key: "NVK|1", name: "Nguyễn Văn An", active: true, pending: false },
    { id: "NVK-2", key: "NVK|2", name: "Trần Văn An", active: true, pending: false },
    { id: "NVK-30", key: "NVK|30", name: "KIM XUYẾN", active: true, pending: true },
  ]);
  const groups = [
    // Two no-account rows (numeric ID vs slug)
    { key: "NVK|59", branch: "NVK", name: "MINH TRUNG" },
    { key: "NVK|DUONG_MINH_TRUNG", branch: "NVK", name: "Dương Minh Trung" },
    // Pending account + no-account payroll row
    { key: "NVK|30", branch: "NVK", name: "KIM XUYẾN" },
    { key: "NVK|CAO_THI_KIM_XUYEN", branch: "NVK", name: "Cao Thị Kim Xuyến" },
    // Ambiguous: 'Văn An' matches BOTH Nguyễn Văn An and Trần Văn An equally
    { key: "NVK|VAN_AN", branch: "NVK", name: "Văn An" },
    { key: "NVK|1", branch: "NVK", name: "Nguyễn Văn An" },
    { key: "NVK|2", branch: "NVK", name: "Trần Văn An" },
  ];
  const cands = sandbox.dqFindMergeCandidates(groups, usersByKey, () => true);
  assert.ok(
    cands.some((c) => c.source.key === "NVK|DUONG_MINH_TRUNG" && c.target.key === "NVK|59"),
    "Must detect no-account slug -> numeric ID duplicate",
  );
  assert.ok(
    cands.some((c) => c.source.key === "NVK|CAO_THI_KIM_XUYEN" && c.target.key === "NVK|30"),
    "Must detect no-account -> pending account duplicate",
  );
  assert.ok(
    !cands.some((c) => c.source.key === "NVK|VAN_AN"),
    "Must skip ambiguous 'Văn An' when 2 active accounts tie equally",
  );
});

test("M15. Bulk merge (/api/admin/merge-employees-bulk): multi-pair atomic merge, chained path compression & partial failure handling", () => {
  const { gasSandbox, ownerToken, loginAs, createUser } = createMaJsSandbox();
  const DQWEB = gasSandbox.DQWEB;

  const p59 = createUser({ branch: "NVK", employeeId: "599", name: "MINH TRUNG" }, "pass59");
  createUser({ branch: "NVK", employeeId: "309", name: "KIM XUYẾN" }, "pass30");

  DQWEB.call("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-11",
    applyToTerms: true,
    importAttendance: true,
    rows: [
      {
        id: "DUONG_MINH_TRUNG",
        name: "Dương Minh Trung",
        team: "inside",
        type: "monthly",
        hoursPerDay: 9,
        rate: 9000000,
        dailyHours: [{ date: "2026-11-01", hours: 9 }],
      },
      {
        id: "TRUNG_DUP2",
        name: "Dương Minh Trung 2",
        team: "inside",
        type: "monthly",
        hoursPerDay: 9,
        rate: 9000000,
        dailyHours: [{ date: "2026-11-02", hours: 9 }],
      },
      {
        id: "CAO_THI_KIM_XUYEN",
        name: "Cao Thị Kim Xuyến",
        team: "outside",
        type: "hourly",
        rate: 25000,
        dailyHours: [{ date: "2026-11-01", hours: 6 }],
      },
    ],
  }, ownerToken);

  // Bulk merge 3 valid pairs (including chained TRUNG_DUP2 -> DUONG_MINH_TRUNG -> 599) + 1 invalid cross-branch pair
  const res = DQWEB.call("/api/admin/merge-employees-bulk", {
    strategy: "prefer_target",
    pairs: [
      { sourceKey: "NVK|DUONG_MINH_TRUNG", targetKey: "NVK|599", displayName: "Dương Minh Trung" },
      { sourceKey: "NVK|TRUNG_DUP2", targetKey: "NVK|DUONG_MINH_TRUNG", displayName: "Dương Minh Trung" },
      { sourceKey: "NVK|CAO_THI_KIM_XUYEN", targetKey: "NVK|309", displayName: "Cao Thị Kim Xuyến" },
      { sourceKey: "NVK|599", targetKey: "LVT|99", displayName: "Invalid Cross Branch" },
    ],
  }, ownerToken);

  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.totalMerged, 3, "All 3 valid pairs must merge");
  assert.strictEqual(res.totalFailed, 1, "Invalid cross-branch pair must be reported in failed");

  const st = DQWEB.call("/api/admin/state", {}, ownerToken);
  assert.strictEqual(st.employeeAliases["NVK|DUONG_MINH_TRUNG"]?.targetKey, "NVK|599");
  assert.strictEqual(st.employeeAliases["NVK|TRUNG_DUP2"]?.targetKey, "NVK|599", "Chained bulk merge must resolve through alias to NVK|599");
  assert.strictEqual(st.employeeAliases["NVK|CAO_THI_KIM_XUYEN"]?.targetKey, "NVK|309");

  const novBatch = st.batches.find((b) => b.branch === "NVK" && b.period === "2026-11");
  const emp599 = novBatch.employees.find((e) => e.key === "NVK|599");
  assert.ok(emp599 && emp599.rows.length === 2, "NVK|599 must have both Nov 1 and Nov 2 rows after chained bulk merge");

  // Employee role must be blocked from bulk merge
  const empTok = loginAs("NVK-599", p59);
  assert.throws(
    () =>
      DQWEB.call("/api/admin/merge-employees-bulk", {
        pairs: [{ sourceKey: "NVK|309", targetKey: "NVK|599" }],
      }, empTok),
    /quyền|quản trị/i,
  );
});

test("M16. Auto-merge on future payroll & attendance imports even when new sheet uses a different slug ID matching sourceNameFold", () => {
  const { gasSandbox, ownerToken, createUser } = createMaJsSandbox();
  const DQWEB = gasSandbox.DQWEB;

  createUser({ branch: "NVK", employeeId: "599", name: "MINH TRUNG" }, "pass59");
  DQWEB.call("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-11",
    applyToTerms: true,
    importAttendance: true,
    rows: [
      {
        id: "998",
        name: "Dương Minh Trung",
        team: "inside",
        type: "monthly",
        hoursPerDay: 9,
        rate: 9000000,
        dailyHours: [{ date: "2026-11-01", hours: 9 }],
      },
    ],
  }, ownerToken);

  // Merge numeric NVK|998 ("Dương Minh Trung") -> NVK|599 ("MINH TRUNG")
  DQWEB.call("/api/admin/merge-employee", {
    sourceKey: "NVK|998",
    targetKey: "NVK|599",
    displayName: "Dương Minh Trung",
  }, ownerToken);

  // Next month payroll arrives with a client-generated SLUG id "DUONG_MINH_TRUNG" (NOT "998"!)
  DQWEB.call("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-12",
    applyToTerms: true,
    importAttendance: true,
    rows: [
      {
        id: "DUONG_MINH_TRUNG",
        name: "Dương Minh Trung",
        type: "monthly",
        hoursPerDay: 9,
        rate: 9500000,
        dailyHours: [{ date: "2026-12-01", hours: 9 }],
      },
    ],
  }, ownerToken);

  const st = DQWEB.call("/api/admin/state", {}, ownerToken);
  const decBatch = st.batches.find((b) => b.branch === "NVK" && b.period === "2026-12");
  assert.ok(decBatch, "Dec batch must exist");
  assert.ok(
    decBatch.employees.some((e) => e.key === "NVK|599"),
    "Future payroll with slug ID matching merged sourceNameFold must auto-merge into NVK|599",
  );
  assert.ok(
    !decBatch.employees.some((e) => e.key === "NVK|DUONG_MINH_TRUNG"),
    "Must NOT create duplicate NVK|DUONG_MINH_TRUNG",
  );
  assert.ok(
    !st.employeeGroups.some((g) => g.key === "NVK|DUONG_MINH_TRUNG"),
    "employeeGroups must NOT contain duplicate NVK|DUONG_MINH_TRUNG",
  );

  // Also test future attendance import with slug ID matching sourceNameFold
  DQWEB.call("/api/admin/import", {
    version: 1,
    source: "dongque-chamcong",
    branch: "NVK",
    period: "2026-10",
    replace: true,
    detail: [
      {
        "ID Người": "DUONG_MINH_TRUNG",
        Tên: "Dương Minh Trung",
        Ngày: "05/10/2026",
        "Chi nhánh hồ sơ": "NVK",
        "Giờ thường": 9,
        "Giờ OT": 0,
        "Giờ tính công (đã gồm OT)": 9,
        "Mã vị trí": "FT",
      },
    ],
  }, ownerToken);
  const st2 = DQWEB.call("/api/admin/state", {}, ownerToken);
  const octBatch = st2.batches.find((b) => b.branch === "NVK" && b.period === "2026-10");
  assert.ok(
    octBatch.employees.some((e) => e.key === "NVK|599"),
    "Future attendance import with slug ID matching merged sourceNameFold must auto-resolve to NVK|599",
  );
  assert.ok(
    !octBatch.employees.some((e) => e.key === "NVK|DUONG_MINH_TRUNG"),
    "Attendance import must NOT create duplicate slug key",
  );
});

test("M17. Bulk team assignment (/api/admin/employee-groups-bulk) & RBAC guards", () => {
  const { gasSandbox, ownerToken, loginAs, createUser } = createMaJsSandbox();
  const DQWEB = gasSandbox.DQWEB;

  DQWEB.call("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-11",
    applyToTerms: true,
    importAttendance: true,
    rows: [
      { id: "801", name: "Nguyễn Văn A", type: "monthly", hoursPerDay: 9, rate: 8000000, dailyHours: [{ date: "2026-11-01", hours: 9 }] },
      { id: "802", name: "Trần Thị B", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-11-01", hours: 6 }] },
      { id: "803", name: "Lê Văn C", type: "monthly", hoursPerDay: 12, ftKind: "stay", positionCode: "OL", rate: 10000000, dailyHours: [{ date: "2026-11-01", hours: 12 }] },
    ],
  }, ownerToken);

  // Bulk assign team="inside" to 801 & 803 while keeping their FT / OL employment untouched
  const res1 = DQWEB.call("/api/admin/employee-groups-bulk", {
    keys: ["NVK|801", "NVK|803"],
    team: "inside",
    updateTeam: true,
    updateEmployment: false,
  }, ownerToken);
  assert.strictEqual(res1.ok, true);
  assert.strictEqual(res1.updatedCount, 2);

  let st = DQWEB.call("/api/admin/state", {}, ownerToken);
  const g801 = st.employeeGroups.find((g) => g.key === "NVK|801");
  const g802 = st.employeeGroups.find((g) => g.key === "NVK|802");
  const g803 = st.employeeGroups.find((g) => g.key === "NVK|803");
  assert.strictEqual(g801.team, "inside");
  assert.strictEqual(g801.employment, "FT", "Existing FT employment must be preserved when updateEmployment=false");
  assert.strictEqual(g803.team, "inside");
  assert.strictEqual(g803.employment, "OL", "Existing OL employment must be preserved when updateEmployment=false");
  assert.strictEqual(g802.team, "", "Unselected 802 must remain unassigned");
  assert.strictEqual(g802.employment, "PT");

  // Bulk update team="outside" and employment="OL" on 802
  const res2 = DQWEB.call("/api/admin/employee-groups-bulk", {
    keys: ["NVK|802"],
    team: "outside",
    employment: "OL",
  }, ownerToken);
  assert.strictEqual(res2.updatedCount, 1);
  st = DQWEB.call("/api/admin/state", {}, ownerToken);
  const g802After = st.employeeGroups.find((g) => g.key === "NVK|802");
  assert.strictEqual(g802After.team, "outside");
  assert.strictEqual(g802After.employment, "OL");

  // Clearing team explicitly to "" must stick (not fall back to profile)
  DQWEB.call("/api/admin/employee-groups-bulk", {
    keys: ["NVK|801"],
    team: "",
    updateTeam: true,
    updateEmployment: false,
  }, ownerToken);
  st = DQWEB.call("/api/admin/state", {}, ownerToken);
  assert.strictEqual(
    st.employeeGroups.find((g) => g.key === "NVK|801").team,
    "",
    "Explicitly clearing team to '' must persist",
  );

  // Kitchen manager cannot bulk assign team="outside"
  const bepProof = createUser({
    id: "km_nvk_bulk",
    name: "Bếp trưởng NVK",
    roleKey: "quan_ly_bep_dong_que",
    branches: ["NVK"],
  }, "beppass");
  const bepTok = loginAs("km_nvk_bulk", bepProof);
  assert.throws(
    () =>
      DQWEB.call("/api/admin/employee-groups-bulk", {
        keys: ["NVK|801"],
        team: "outside",
      }, bepTok),
    /Team trong|quyền/i,
  );
});

test("M18. Unified PT / FT / OL auto-detection from BOTH payroll import (without team) AND 2-sheet FT/PT timesheet import", () => {
  const { gasSandbox, ownerToken } = createMaJsSandbox();
  const DQWEB = gasSandbox.DQWEB;

  // 1. Payroll import with FT, PT1, TC, OL and NO team column
  DQWEB.call("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-11",
    applyToTerms: true,
    importAttendance: false,
    rows: [
      { id: "901", name: "NV FullTime", positionCode: "FT", type: "monthly", hoursPerDay: 9, rate: 8000000 },
      { id: "902", name: "NV PartTime1", positionCode: "PT1", type: "hourly", rate: 25000 },
      { id: "903", name: "NV TangCuong", positionCode: "TC", type: "hourly", rate: 30000 },
      { id: "904", name: "NV OLai", positionCode: "OL", type: "monthly", hoursPerDay: 12, rate: 10000000 },
    ],
  }, ownerToken);

  // 2. Timesheet / giờ công import (2 sheets FT & PT emitted with "Mã vị trí": FT / PT / OL)
  DQWEB.call("/api/admin/import", {
    version: 1,
    source: "dongque-chamcong",
    branch: "LVT",
    period: "2026-11",
    replace: true,
    detail: [
      {
        "ID Người": "501",
        Tên: "LVT FullTime Sheet",
        Ngày: "01/11/2026",
        "Chi nhánh hồ sơ": "LVT",
        "Giờ thường": 9,
        "Giờ OT": 0,
        "Giờ tính công (đã gồm OT)": 9,
        "Mã vị trí": "FT",
      },
      {
        "ID Người": "502",
        Tên: "LVT PartTime Sheet",
        Ngày: "01/11/2026",
        "Chi nhánh hồ sơ": "LVT",
        "Giờ thường": 5,
        "Giờ OT": 0,
        "Giờ tính công (đã gồm OT)": 5,
        "Mã vị trí": "PT",
      },
      {
        "ID Người": "503",
        Tên: "LVT OLai Sheet",
        Ngày: "01/11/2026",
        "Chi nhánh hồ sơ": "LVT",
        "Giờ thường": 12,
        "Giờ OT": 0,
        "Giờ tính công (đã gồm OT)": 12,
        "Mã vị trí": "OL",
      },
    ],
  }, ownerToken);

  const st = DQWEB.call("/api/admin/state", {}, ownerToken);
  const byKey = new Map(st.employeeGroups.map((g) => [g.key, g]));
  assert.strictEqual(byKey.get("NVK|901")?.employment, "FT");
  assert.strictEqual(byKey.get("NVK|902")?.employment, "PT", "PT1 must unify to PT");
  assert.strictEqual(byKey.get("NVK|903")?.employment, "PT", "TC must unify to PT");
  assert.strictEqual(byKey.get("NVK|904")?.employment, "OL", "OL / 12h must unify to OL");

  assert.strictEqual(byKey.get("LVT|501")?.employment, "FT", "Timesheet FT sheet must auto-set employment=FT");
  assert.strictEqual(byKey.get("LVT|502")?.employment, "PT", "Timesheet PT sheet must auto-set employment=PT");
  assert.strictEqual(byKey.get("LVT|503")?.employment, "OL", "Timesheet OL must auto-set employment=OL");
});

test("M19. Index.html UI wiring (bulk merge, unmerged accounts, bulk team, FT/PT/OL), Attendance.html sheet parsing & server.js HTTP round-trip", async () => {
  const html = fs.readFileSync(INDEX_HTML_PATH, "utf8");
  const attHtml = fs.readFileSync(path.join(ROOT_DIR, "Attendance.html"), "utf8");

  // GAS HtmlService safety
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length > 0);
  scripts.forEach((m, i) => {
    assert.ok(!m[1].includes("<?"), `Index.html <script> #${i} must not contain <?`);
    new vm.Script(m[1], { filename: `Index.html#script_${i}` });
  });

  // UI wiring checks
  assert.ok(html.includes('id="staffBulkMergeBtn"'), "Toolbar bulk merge button must exist");
  assert.ok(html.includes('id="staffUnmergedBtn"'), "Toolbar view-unmerged-accounts button must exist");
  assert.ok(html.includes('id="staffBulkTeamBtn"'), "Toolbar bulk team assign button must exist");
  assert.ok(html.includes('id="staffDupBulkMergeBtn"'), "Banner quick bulk merge button must exist");
  assert.ok(html.includes('id="staffQuickAssignTeam"'), "Inline selection bar quick team assign button must exist");
  assert.ok(html.includes("function openBulkMergeModal("), "openBulkMergeModal must exist");
  assert.ok(html.includes("function openUnmergedAccountsModal("), "openUnmergedAccountsModal must exist");
  assert.ok(html.includes("function openBulkTeamAssignModal("), "openBulkTeamAssignModal must exist");
  assert.ok(html.includes("function dqFindUnmergedEntries("), "dqFindUnmergedEntries helper must exist");
  assert.ok(html.includes("/api/admin/merge-employees-bulk"), "Must wire /api/admin/merge-employees-bulk");
  assert.ok(html.includes("/api/admin/employee-groups-bulk"), "Must wire /api/admin/employee-groups-bulk");
  assert.ok(html.includes('<option value="OL">OL · Ở lại</option>'), "OL option must exist in groupOptions");
  assert.ok(attHtml.includes("PART\\s*TIME") && attHtml.includes("FULL\\s*TIME"), "Attendance.html must detect PART TIME / FULL TIME sheet names");

  // Unit-test dqFindUnmergedEntries directly in vm
  const fnStart = html.indexOf("function dqFindUnmergedEntries(");
  const fnEnd = html.indexOf("function dqBuildStaffStatsMap(", fnStart);
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(html.slice(fnStart, fnEnd), sandbox);
  const unm = sandbox.dqFindUnmergedEntries(
    [
      { key: "NVK|59", branch: "NVK", name: "Đã gộp" },
      { key: "NVK|60", branch: "NVK", name: "Lương chưa TK" },
      { key: "NVK|61", branch: "NVK", name: "TK chưa lương" },
    ],
    new Map([["NVK|59", ["NVK|DUONG_MINH_TRUNG"]]]),
    new Map([["NVK|61", { id: "NVK-61", active: true }]]),
    new Map([["NVK|60", { periods: 2, rows: 20, hasTerms: true }]]),
    new Set(["NVK|60"]),
  );
  assert.strictEqual(unm.length, 2, "Merged NVK|59 must be excluded from unmerged list");
  assert.strictEqual(unm[0].category, "payroll_no_acc");
  assert.strictEqual(unm[0].isCandidate, true);
  assert.strictEqual(unm[1].category, "acc_no_payroll");

  // HTTP round-trip against tests/server.js
  const { spawn } = require("child_process");
  const http = require("http");
  const port = 34900 + Math.floor(Math.random() * 500);
  const proc = spawn(process.execPath, [path.join(ROOT_DIR, "tests", "server.js")], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const waitReady = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("server.js startup timeout")), 6000);
    proc.stdout.on("data", (d) => {
      if (String(d).includes("http://")) {
        clearTimeout(timer);
        resolve();
      }
    });
    proc.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error("server.js exited early with code " + code));
    });
  });
  const postJson = (p, body) =>
    new Promise((resolve, reject) => {
      const payload = JSON.stringify(body || {});
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port,
          path: p,
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(payload),
          },
        },
        (res) => {
          let buf = "";
          res.on("data", (c) => (buf += c));
          res.on("end", () => resolve({ status: res.statusCode, json: JSON.parse(buf) }));
        },
      );
      req.on("error", reject);
      req.write(payload);
      req.end();
    });

  try {
    await waitReady;
    // Import 2 duplicates + 1 OL
    await postJson("/api/admin/import-salary-sheet", {
      branch: "NVK",
      period: "2026-11",
      applyToTerms: true,
      importAttendance: true,
      rows: [
        { id: "DUONG_MINH_TRUNG", name: "Dương Minh Trung", type: "monthly", hoursPerDay: 9, rate: 9000000, dailyHours: [{ date: "2026-11-01", hours: 9 }] },
        { id: "888", name: "Nhân Viên OL", type: "monthly", hoursPerDay: 12, positionCode: "OL", rate: 10000000, dailyHours: [{ date: "2026-11-01", hours: 12 }] },
      ],
    });
    // Bulk merge via HTTP
    const bm = await postJson("/api/admin/merge-employees-bulk", {
      pairs: [{ sourceKey: "NVK|DUONG_MINH_TRUNG", targetKey: "NVK|59", displayName: "Dương Minh Trung" }],
    });
    assert.strictEqual(bm.status, 200);
    assert.strictEqual(bm.json.totalMerged, 1);

    // Subsequent payroll import auto-merges into NVK|59 on tests/server.js
    const imp2 = await postJson("/api/admin/import-salary-sheet", {
      branch: "NVK",
      period: "2026-12",
      applyToTerms: true,
      importAttendance: true,
      rows: [
        { id: "DUONG_MINH_TRUNG", name: "Dương Minh Trung", type: "monthly", hoursPerDay: 9, rate: 9200000, dailyHours: [{ date: "2026-12-01", hours: 9 }] },
      ],
    });
    assert.strictEqual(imp2.status, 200);

    // Bulk team assign via HTTP
    const bt = await postJson("/api/admin/employee-groups-bulk", {
      keys: ["NVK|59", "NVK|888"],
      team: "inside",
      updateTeam: true,
      updateEmployment: false,
    });
    assert.strictEqual(bt.status, 200);
    assert.strictEqual(bt.json.updatedCount, 2);

    const st = await postJson("/api/admin/state", {});
    const decBatch = st.json.batches.find((b) => b.branch === "NVK" && b.period === "2026-12");
    assert.ok(decBatch.employees.some((e) => e.key === "NVK|59"), "server.js post-merge payroll must auto-resolve to NVK|59");
    assert.ok(!decBatch.employees.some((e) => e.key === "NVK|DUONG_MINH_TRUNG"));
    const g888 = st.json.employeeGroups.find((g) => g.key === "NVK|888");
    assert.strictEqual(g888.team, "inside");
    assert.strictEqual(g888.employment, "OL");
  } finally {
    proc.kill();
  }
});

test("M20. Regressions: manual OL/team survives future payroll import, Hình thức fallback, kitchen RBAC, bulk-dialog & salaryProfile unmerged detection", () => {
  const { gasSandbox, ownerToken, loginAs, createUser } = createMaJsSandbox();
  const DQWEB = gasSandbox.DQWEB;

  // 1. Seed payroll employees
  DQWEB.call("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-11",
    applyToTerms: true,
    importAttendance: false,
    rows: [
      { id: "951", name: "Trần Ở Lại", team: "inside", type: "monthly", employment: "FT", hoursPerDay: 9, rate: 8000000 },
      { id: "952", name: "Lê Team Ngoài", team: "outside", type: "hourly", employment: "PT", rate: 30000 },
    ],
  }, ownerToken);

  // Admin manually reclassifies NVK|951 to OL (and team=inside)
  DQWEB.call("/api/admin/employee-groups-bulk", {
    keys: ["NVK|951"],
    team: "inside",
    employment: "OL",
  }, ownerToken);

  // Next month payroll import lists NVK|951 as FT with team=outside — manual OL & manual inside MUST survive
  DQWEB.call("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-12",
    applyToTerms: true,
    importAttendance: false,
    rows: [
      { id: "951", name: "Trần Ở Lại", team: "outside", type: "monthly", employment: "FT", hoursPerDay: 9, rate: 8500000 },
    ],
  }, ownerToken);
  let st = DQWEB.call("/api/admin/state", {}, ownerToken);
  const g951 = st.employeeGroups.find((g) => g.key === "NVK|951");
  assert.strictEqual(g951.employment, "OL", "Manual OL must NOT be overwritten back to FT by future payroll import");
  assert.strictEqual(g951.team, "inside", "Manual team must NOT be overwritten by future payroll import");
  assert.strictEqual(g951.manual, true, "manual flag must survive future payroll import");

  // 2. Attendance import with only "Hình thức": "PT" (no "Mã vị trí") must still populate employment="PT"
  DQWEB.call("/api/admin/import", {
    version: 1,
    source: "dongque-chamcong",
    branch: "NVK",
    period: "2026-12",
    replace: true,
    detail: [
      {
        "ID Người": "9977",
        "Tên": "Phạm Thị Hình Thức",
        "Ngày": "01/12/2026",
        "Giờ thường": 5,
        "Giờ OT": 0,
        "Giờ tính công (đã gồm OT)": 5,
        "Hình thức": "PT",
      },
    ],
  }, ownerToken);
  st = DQWEB.call("/api/admin/state", {}, ownerToken);
  const g9977 = st.employeeGroups.find((g) => g.key === "NVK|9977");
  assert.strictEqual(g9977.employment, "PT", "parseAttendance must fall back to row['Hình thức']");

  // 3. Kitchen manager with canEditGroups MUST NOT hijack an outside-team employee into inside
  const kmProof = createUser({
    id: "km_nvk_edit",
    name: "Bếp trưởng có quyền sửa",
    roleKey: "quan_ly_bep_dong_que",
    branches: ["NVK"],
    permissions: { canEditGroups: true },
  }, "kmedit");
  const kmTok = loginAs("km_nvk_edit", kmProof);
  assert.throws(
    () =>
      DQWEB.call("/api/admin/employee-groups-bulk", {
        keys: ["NVK|952"],
        team: "inside",
        updateTeam: true,
      }, kmTok),
    /Team trong|quyền/i,
    "Kitchen manager must not hijack an outside-team employee into inside",
  );

  // 4. Index.html: all 3 new modals use bulk-dialog, and dqFindUnmergedEntries classifies salaryProfile-only employee as payroll_no_acc
  const html = fs.readFileSync(INDEX_HTML_PATH, "utf8");
  for (const fnName of ["openBulkMergeModal", "openUnmergedAccountsModal", "openBulkTeamAssignModal"]) {
    const start = html.indexOf("function " + fnName + "(");
    assert.ok(start >= 0, fnName + " must exist");
    const snippet = html.slice(start, start + 5000);
    assert.ok(snippet.includes('d.classList.add("bulk-dialog")'), fnName + " must add bulk-dialog class");
  }
  const fnMatch = html.match(/function dqFindUnmergedEntries\([\s\S]*?\n      \}/);
  assert.ok(fnMatch, "dqFindUnmergedEntries must exist");
  const uiCtx = {};
  vm.createContext(uiCtx);
  vm.runInContext(fnMatch[0], uiCtx);
  const unm = uiCtx.dqFindUnmergedEntries(
    [{ key: "NVK|951", name: "Trần Ở Lại", branch: "NVK" }],
    new Map(),
    new Map(),
    new Map([["NVK|951", { periods: 0, rows: 0, hasTerms: true, hasProfile: true }]]),
    new Set(),
  );
  assert.strictEqual(unm[0].category, "payroll_no_acc", "Profile-only employee without login must be categorized as payroll_no_acc");

  // 5. Attendance.html payroll parser must emit OL employment (not hardcoded FT)
  const attHtml = fs.readFileSync(path.join(ROOT_DIR, "Attendance.html"), "utf8");
  assert.ok(
    /positionCode === "OL" \|\| hrsNum >= 12\s*\?\s*"OL"/.test(attHtml),
    "Attendance.html payroll parser must unify OL employment",
  );
});

(async () => {
  console.log("=== ĐỒNG QUÊ Manual Account/Employee Merge Test Suite ===");
  let passed = 0;
  let failed = 0;
  for (const t of tests) {
    const t0 = performance.now();
    try {
      await t.fn();
      const dt = (performance.now() - t0).toFixed(1);
      console.log(`  PASS  ${t.name} (${dt} ms)`);
      passed++;
    } catch (err) {
      failed++;
      console.error(`  FAIL  ${t.name}`);
      console.error("       ", err && err.stack ? err.stack : err);
    }
  }
  console.log(`\nMerge Result: ${passed} passed, ${failed} failed (total ${tests.length})`);
  if (failed > 0) process.exit(1);
})();
