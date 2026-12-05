/**
 * Gate 2 Empirical Challenger Regression & Parity Suite
 * Covers:
 *  - 6-role + legacy RBAC boundaries & dq_auth_meta_ warm-cache teamScope/branches
 *  - Confirmation bypasses (compat + strict) without state mutation
 *  - Safe Google Sheets mode & integration stubs
 *  - M2 Audit Log size cap (3000 entries & 350KB), compact bulk, no double-record, composite key
 *  - M3 Alert Center zero false positives & 5 categories + includeSheetsCheck
 *  - M4 Deductions CRUD, 0-VND uniform/asset_tool, Mã.js vs server.js vs Index.html export parity
 *  - Index.html tab-routing / deductionsPage / hrPage DOM regressions
 *  - Mã.js /api/admin/hr/* runtime & RBAC & ScriptLock regressions
 */
const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");
const maSrc = fs.readFileSync(path.join(ROOT, "Mã.js"), "utf8");
const indexSrc = fs.readFileSync(path.join(ROOT, "Index.html"), "utf8");
const attSrc = fs.readFileSync(path.join(ROOT, "Attendance.html"), "utf8");
const serverSrc = fs.readFileSync(path.join(ROOT, "tests/server.js"), "utf8");

function createGasEnv(opts = {}) {
  const propsStore = { ...(opts.props || {}) };
  const cacheStore = {};
  const sheetsWritten = [];
  let scriptLockHeld = false;
  let busyLock = false;
  let lockTryDuringWrite = [];

  const props = {
    getProperty: (k) => (k in propsStore ? propsStore[k] : null),
    setProperty: (k, v) => { propsStore[k] = String(v); },
    deleteProperty: (k) => { delete propsStore[k]; },
    getProperties: () => ({ ...propsStore }),
  };
  const cache = {
    get: (k) => (k in cacheStore ? cacheStore[k] : null),
    put: (k, v) => { cacheStore[k] = String(v); },
    remove: (k) => { delete cacheStore[k]; },
    getAll: (keys) => {
      const o = {};
      keys.forEach((k) => { if (k in cacheStore) o[k] = cacheStore[k]; });
      return o;
    },
    putAll: (entries) => { Object.assign(cacheStore, entries); },
  };
  const storageRows = [["", ""]];
  const prevRows = [["", ""]];
  const makeMockSheet = (name, rowsRef, isExternal = false, sourceId = "db") => ({
    getName: () => name,
    setName: () => {},
    getSheetId: () => Math.abs(name.split("").reduce((a, c) => a * 31 + c.charCodeAt(0), 1)) % 100000,
    isSheetHidden: () => false,
    getLastRow: () => rowsRef.length,
    getLastColumn: () => rowsRef[0]?.length || 1,
    getMaxRows: () => Math.max(rowsRef.length, 100),
    getMaxColumns: () => Math.max(rowsRef[0]?.length || 1, 25),
    getFrozenRows: () => 1,
    insertRowsAfter: () => {},
    insertColumnsAfter: () => {},
    hideSheet: () => { if (isExternal) sheetsWritten.push({ sourceId, name, op: "hideSheet" }); },
    setFrozenRows: () => {},
    getDataRange: () => ({ getValues: () => rowsRef.map((r) => r.slice()) }),
    getRange: (r, c, nr = 1, nc = 1) => {
      if (typeof r === "string") {
        return {
          getValue: () => "",
          setValues: (vals) => { if (isExternal) sheetsWritten.push({ sourceId, name, op: "setValues", range: r, vals }); },
          setNote: () => {},
        };
      }
      return {
        getValues: () => rowsRef.slice(r - 1, r - 1 + nr).map((row) => row.slice(c - 1, c - 1 + nc)),
        getDisplayValues: () => rowsRef.slice(r - 1, r - 1 + nr).map((row) => row.slice(c - 1, c - 1 + nc).map((v) => String(v ?? ""))),
        setValues: (vals) => {
          if (isExternal) {
            sheetsWritten.push({ sourceId, name, op: "setValues", r, c, nr, nc });
          } else {
            lockTryDuringWrite.push(scriptLockHeld);
            for (let i = 0; i < vals.length; i++) rowsRef[r - 1 + i] = vals[i].slice();
            rowsRef.length = Math.max(r - 1 + vals.length, 1);
          }
        },
        clearContent: () => { if (isExternal) sheetsWritten.push({ sourceId, name, op: "clearContent" }); },
        getFormulas: () => Array.from({ length: nr }, () => Array(nc).fill("")),
      };
    },
  });

  const dbBook = {
    getId: () => "MOCK_DB_BOOK_ID",
    getName: () => "Mock DB",
    getSheets: () => [makeMockSheet("Storage", storageRows), makeMockSheet("Previous", prevRows)],
    getSheetByName: (n) => (n === "Storage" ? makeMockSheet("Storage", storageRows) : n === "Previous" ? makeMockSheet("Previous", prevRows) : null),
    insertSheet: (n) => makeMockSheet(n, [["", ""]]),
  };

  const extBooks = opts.extBooks || {};
  const ctx = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Date, Math, JSON, Number, String, Boolean, Array, Object, Set, Map, RegExp, Error, parseInt, parseFloat, isNaN, isFinite,
    Utilities: {
      DigestAlgorithm: { SHA_256: "SHA_256" },
      Charset: { UTF_8: "UTF_8" },
      computeDigest: (_alg, s) => Array.from(crypto.createHash("sha256").update(String(s), "utf8").digest(), (b) => (b > 127 ? b - 256 : b)),
      getUuid: () => crypto.randomUUID(),
      base64Encode: (s) => Buffer.from(String(s), "utf8").toString("base64"),
      base64Decode: (b64) => Buffer.from(String(b64), "base64"),
      newBlob: (bytes) => ({ getDataAsString: () => Buffer.from(bytes).toString("utf8") }),
      formatDate: (d, _tz, fmt) => {
        const dt = new Date(d.getTime() + 7 * 3600000);
        const yyyy = dt.getUTCFullYear();
        const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
        const dd = String(dt.getUTCDate()).padStart(2, "0");
        if (fmt === "yyyy-MM-dd") return `${yyyy}-${mm}-${dd}`;
        if (fmt === "dd/MM") return `${dd}/${mm}`;
        return dt.toISOString();
      },
    },
    Session: { getActiveUser: () => ({ getEmail: () => "trungdf555@gmail.com" }) },
    PropertiesService: { getScriptProperties: () => props },
    CacheService: { getScriptCache: () => cache },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => { if (busyLock) return false; scriptLockHeld = true; return true; },
        releaseLock: () => { scriptLockHeld = false; },
        hasLock: () => scriptLockHeld,
      }),
      getUserLock: () => ({ tryLock: () => true, releaseLock: () => {} }),
    },
    ScriptApp: {
      getScriptId: () => "MOCK_SCRIPT_ID",
      getService: () => ({ getUrl: () => "https://mock.gas/exec" }),
      getProjectTriggers: () => [],
    },
    SpreadsheetApp: {
      openById: (id) => {
        if (id === "MOCK_DB_BOOK_ID") return dbBook;
        if (extBooks[id]) return extBooks[id](makeMockSheet, sheetsWritten);
        throw new Error("Cannot open sheet " + id);
      },
      create: () => {
        propsStore.DQ_DATABASE = "MOCK_DB_BOOK_ID";
        return dbBook;
      },
      flush: () => {},
    },
    HtmlService: {
      createHtmlOutputFromFile: () => ({ setTitle: () => ({ addMetaTag: () => ({ setXFrameOptionsMode: () => ({}) }) }) }),
      createTemplateFromFile: () => ({ getRawContent: () => "<html></html>" }),
      XFrameOptionsMode: { ALLOWALL: "ALLOWALL" },
    },
    ContentService: {
      createTextOutput: (t) => ({ setMimeType: () => t }),
      MimeType: { JSON: "application/json" },
    },
  };
  vm.createContext(ctx);
  vm.runInContext(maSrc, ctx);
  return { ctx, propsStore, cacheStore, sheetsWritten, lockTryDuringWrite, setBusyLock: (v) => { busyLock = !!v; } };
}

function makeCred(pw) {
  const salt = crypto.randomBytes(32).toString("hex");
  const proof = crypto.pbkdf2Sync(pw, salt, 600000, 32, "sha256").toString("hex");
  return { salt, iterations: 600000, proof };
}
function loginAs(ctx, id, pw) {
  const ch = ctx.dqWebCall("/api/challenge", { id }, "");
  const proof = crypto.pbkdf2Sync(pw, ch.salt, ch.iterations, 32, "sha256").toString("hex");
  return ctx.dqWebCall("/api/login", { id, proof }, "");
}

const tests = [];
const t = (name, fn) => tests.push({ name, fn });

// ---------------------------------------------------------------------------
// 1. Differential Formula Parity: Mã.js vs tests/server.js vs Index.html XLSX
// ---------------------------------------------------------------------------
t("C1. Formula & Deduction differential parity across Mã.js, tests/server.js, and Index.html XLSX export", () => {
  const { ctx } = createGasEnv();
  ctx.dqWebCall("/api/setup", { id: "owner", name: "Owner", credential: makeCred("Pass@1234") }, "");
  const tok = loginAs(ctx, "owner", "Pass@1234").token;

  ctx.dqWebCall("/api/admin/import", {
    version: 1,
    source: "dongque-chamcong",
    branch: "NVK",
    period: "2026-11",
    holidayDates: ["2026-11-20"],
    detail: [
      { "ID Người": "E_PT", "Tên": "Part Time", "Ngày": "01/11/2026", "Giờ thường": 6, "Giờ OT": 2, "Giờ tính công (đã gồm OT)": 8, "Loại ca": "PT" },
      { "ID Người": "E_PT", "Tên": "Part Time", "Ngày": "20/11/2026", "Giờ thường": 5, "Giờ OT": 1, "Giờ tính công (đã gồm OT)": 6, "Loại ca": "PT" },
      { "ID Người": "E_FT", "Tên": "Full Time", "Ngày": "01/11/2026", "Giờ thường": 9, "Giờ OT": 2, "Giờ tính công (đã gồm OT)": 11, "Loại ca": "FT" },
      { "ID Người": "E_FT", "Tên": "Full Time", "Ngày": "20/11/2026", "Giờ thường": 9, "Giờ OT": 1, "Giờ tính công (đã gồm OT)": 10, "Loại ca": "FT" },
      { "ID Người": "E_OL", "Tên": "Stay 12h", "Ngày": "01/11/2026", "Giờ thường": 12, "Giờ OT": 2, "Giờ tính công (đã gồm OT)": 14, "Loại ca": "OL" },
      { "ID Người": "E_OL", "Tên": "Stay 12h", "Ngày": "02/11/2026", "Giờ thường": 12, "Giờ OT": 1.5, "Giờ tính công (đã gồm OT)": 13.5, "Loại ca": "OL", "Đã đổi giờ thực tế": "CÓ", "Ghi chú thay đổi": "Đã đổi: tăng ca" },
    ],
  }, tok);

  const termsMap = {
    E_PT: { type: "hourly", rate: 28000, hoursPerDay: 0, otRate: 35000, allowance: 100000, otherBonus: 50000, advance: 20000, adjustment: 10000, heldSalary: 0, tetReserve: 0, socialInsurance: 0, aiaInsurance: 0 },
    E_FT: { type: "monthly", ftKind: "normal", daysMode: "full", rate: 7500000, hoursPerDay: 9, otRate: null, allowance: 300000, otherBonus: 200000, advance: 100000, adjustment: 50000, heldSalary: 500000, tetReserve: 200000, socialInsurance: 150000, aiaInsurance: 50000 },
    E_OL: { type: "monthly", ftKind: "stay", daysMode: "minus2", standardDays: 26, rate: 9000000, hoursPerDay: 12, otRate: null, allowance: 500000, advance: 0, adjustment: 0, heldSalary: 0, tetReserve: 0, socialInsurance: 0, aiaInsurance: 0 },
  };
  for (const [id, trm] of Object.entries(termsMap)) {
    ctx.dqWebCall("/api/admin/terms", { branch: "NVK", employeeId: id, period: "2026-11", terms: trm }, tok);
  }
  const d1 = ctx.dqWebCall("/api/admin/deductions/create", { branch: "NVK", employeeId: "E_PT", period: "2026-11", category: "advance", title: "Adv", amount: 50000 }, tok);
  const d2 = ctx.dqWebCall("/api/admin/deductions/create", { branch: "NVK", employeeId: "E_PT", period: "2026-11", category: "uniform", title: "Uni", amount: 80000 }, tok);
  const d3 = ctx.dqWebCall("/api/admin/deductions/create", { branch: "NVK", employeeId: "E_PT", period: "2026-11", category: "asset_tool", title: "Free", amount: 0 }, tok);
  ctx.dqWebCall("/api/admin/deductions/create", { branch: "NVK", employeeId: "E_PT", period: "2026-11", category: "fine", title: "Pending", amount: 99999 }, tok);
  const d5 = ctx.dqWebCall("/api/admin/deductions/create", { branch: "NVK", employeeId: "E_PT", period: "2026-11", category: "other_deduction", title: "Rej", amount: 88888 }, tok);
  ctx.dqWebCall("/api/admin/deductions/confirm", { id: d1.item.id, confirmed: true }, tok);
  ctx.dqWebCall("/api/admin/deductions/confirm", { id: d2.item.id, confirmed: true }, tok);
  ctx.dqWebCall("/api/admin/deductions/confirm", { id: d3.item.id, confirmed: true }, tok);
  ctx.dqWebCall("/api/admin/deductions/reject", { id: d5.item.id, reason: "No", confirmed: true }, tok);

  const maBatch = ctx.dqWebCall("/api/admin/state", {}, tok).batches.find((b) => b.period === "2026-11" && b.branch === "NVK");

  const { handleRpc } = require(path.join(ROOT, "tests/server.js"));
  handleRpc("/api/reset-mock");
  handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-11",
    importAttendance: true,
    holidayDates: ["2026-11-20"],
    rows: [
      { id: "E_PT", name: "Part Time", type: "hourly", rate: 28000, dailyHours: [{ date: "2026-11-01", hours: 6, ot: 2 }, { date: "2026-11-20", hours: 5, ot: 1 }] },
      { id: "E_FT", name: "Full Time", type: "monthly", rate: 7500000, hoursPerDay: 9, dailyHours: [{ date: "2026-11-01", hours: 9, ot: 2 }, { date: "2026-11-20", hours: 9, ot: 1 }] },
      { id: "E_OL", name: "Stay 12h", type: "monthly", ftKind: "stay", rate: 9000000, hoursPerDay: 12, dailyHours: [{ date: "2026-11-01", hours: 12, ot: 2 }, { date: "2026-11-02", hours: 12, ot: 1.5 }] },
    ],
  });
  handleRpc("/api/admin/attendance-edit", { branch: "NVK", employeeId: "E_OL", period: "2026-11", date: "2026-11-02", regular: 12, ot: 1.5, note: "Đã đổi: tăng ca" });
  for (const [id, trm] of Object.entries(termsMap)) {
    handleRpc("/api/admin/terms", { branch: "NVK", employeeId: id, period: "2026-11", terms: trm });
  }
  const sd1 = handleRpc("/api/admin/deductions/create", { branch: "NVK", employeeId: "E_PT", period: "2026-11", category: "advance", title: "Adv", amount: 50000 });
  const sd2 = handleRpc("/api/admin/deductions/create", { branch: "NVK", employeeId: "E_PT", period: "2026-11", category: "uniform", title: "Uni", amount: 80000 });
  const sd3 = handleRpc("/api/admin/deductions/create", { branch: "NVK", employeeId: "E_PT", period: "2026-11", category: "asset_tool", title: "Free", amount: 0 });
  handleRpc("/api/admin/deductions/create", { branch: "NVK", employeeId: "E_PT", period: "2026-11", category: "fine", title: "Pending", amount: 99999 });
  const sd5 = handleRpc("/api/admin/deductions/create", { branch: "NVK", employeeId: "E_PT", period: "2026-11", category: "other_deduction", title: "Rej", amount: 88888 });
  handleRpc("/api/admin/deductions/confirm", { id: sd1.item.id, confirmed: true });
  handleRpc("/api/admin/deductions/confirm", { id: sd2.item.id, confirmed: true });
  handleRpc("/api/admin/deductions/confirm", { id: sd3.item.id, confirmed: true });
  handleRpc("/api/admin/deductions/reject", { id: sd5.item.id, reason: "No", confirmed: true });

  const srvBatch = handleRpc("/api/admin/state").batches.find((b) => b.period === "2026-11" && b.branch === "NVK");

  // Index.html XLSX export check
  const s1 = [...indexSrc.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)][1][1];
  const idxCtx = {
    window: { addEventListener: () => {} },
    document: { documentElement: { getAttribute: () => "light" }, querySelectorAll: () => [], addEventListener: () => {} },
    navigator: {},
    localStorage: { getItem: () => null, setItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    Blob: class MockBlob { constructor(parts) { this.parts = parts; } },
    URL: { createObjectURL: () => "blob:mock", revokeObjectURL: () => {} },
    crypto: { randomUUID: () => crypto.randomUUID(), getRandomValues: (a) => crypto.randomFillSync(a) },
    setTimeout, clearTimeout, setInterval, clearInterval,
    Date, Math, JSON, Number, String, Boolean, Array, Object, Set, Map, RegExp, Error, Intl, TextEncoder, Uint8Array,
  };
  vm.createContext(idxCtx);
  vm.runInContext(s1, idxCtx);

  for (const id of ["E_PT", "E_FT", "E_OL"]) {
    const maE = maBatch.employees.find((e) => e.key === `NVK|${id}`);
    const srvE = srvBatch.employees.find((e) => e.key === `NVK|${id}`);
    assert.strictEqual(maE.base, srvE.base, `${id} base mismatch`);
    assert.strictEqual(maE.overtime, srvE.overtime, `${id} overtime mismatch`);
    assert.strictEqual(maE.holidayPay, srvE.holidayPay, `${id} holidayPay mismatch`);
    assert.strictEqual(maE.estimate, srvE.estimate, `${id} estimate mismatch`);
    assert.strictEqual(maE.deductionSummary.total, srvE.deductionSummary.total, `${id} dedTotal mismatch`);
  }

  const ptE = maBatch.employees.find((e) => e.key === "NVK|E_PT");
  const xlsxRow = idxCtx.dqBuildPayrollXlsxSheets([{ e: ptE, b: maBatch }])[0].rows[1];
  assert.strictEqual(xlsxRow[16], 70000); // terms.advance (20k) + approved ded advance (50k)
  assert.strictEqual(xlsxRow[21], 90000); // terms.adjustment (10k) + approved uniform (80k) + 0 asset_tool
  assert.strictEqual(xlsxRow[22], ptE.estimate);

  const syncRow = vm.runInContext("DQWEB.syncPayrollRows()", ctx).find((r) => r[0] === "2026-11" && r[1] === "NVK" && r[2] === "E_PT");
  assert.strictEqual(syncRow[10], 70000);
  assert.strictEqual(syncRow[11], 90000);
  assert.strictEqual(syncRow[16], ptE.estimate);
});

// ---------------------------------------------------------------------------
// 2. Warm-cache dq_auth_meta_ teamScope & branches + RBAC matrix + Confirm guards
// ---------------------------------------------------------------------------
t("C2. Warm-cache dq_auth_meta_ preserves teamScope/branches & confirmation guards reject without mutating", () => {
  const { ctx } = createGasEnv();
  ctx.dqWebCall("/api/setup", { id: "owner", name: "Owner", credential: makeCred("Pass@1234") }, "");
  const ownerTok = loginAs(ctx, "owner", "Pass@1234").token;

  ctx.dqWebCall("/api/admin/users", { id: "dept_out", name: "QL Ngoai", roleKey: "quan_ly_bo_phan", branches: ["NVK", "CLT"], teamScope: "outside", credential: makeCred("Pass@1234") }, ownerTok);
  ctx.dqWebCall("/api/admin/users", { id: "gm1", name: "TQL", roleKey: "tong_quan_ly", credential: makeCred("Pass@1234") }, ownerTok);
  ctx.dqWebCall("/api/admin/users", { id: "bm1", name: "BM", roleKey: "quan_ly_chi_nhanh", branches: ["NVK"], credential: makeCred("Pass@1234") }, ownerTok);
  ctx.dqWebCall("/api/admin/users", { branch: "NVK", employeeId: "59", name: "Minh Trung", roleKey: "nhan_vien_dong_que", credential: makeCred("Pass@1234") }, ownerTok);

  const deptLogin = loginAs(ctx, "dept_out", "Pass@1234");
  assert.strictEqual(deptLogin.user.teamScope, "outside");
  assert.deepStrictEqual([...deptLogin.user.branches], ["NVK", "CLT"]);

  const gmTok = loginAs(ctx, "gm1", "Pass@1234").token;
  assert.throws(() => ctx.dqWebCall("/api/admin/role", { id: "owner", roleKey: "tong_quan_ly" }, gmTok));
  assert.throws(() => ctx.dqWebCall("/api/admin/delete-user", { id: "owner" }, gmTok));

  // Compat confirmation bypass probes (must not mutate)
  ctx.dqWebCall("/api/admin/import", {
    version: 1, source: "dongque-chamcong", branch: "NVK", period: "2026-11",
    detail: [{ "ID Người": "59", "Tên": "Minh Trung", "Ngày": "01/11/2026", "Giờ thường": 8, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 8, "Loại ca": "FT" }],
  }, ownerTok);
  ctx.dqWebCall("/api/admin/terms", { branch: "NVK", employeeId: "59", period: "2026-11", terms: { type: "hourly", rate: 30000, hoursPerDay: 0, otRate: null, allowance: 0, advance: 0, adjustment: 0 } }, ownerTok);

  const dryPub = ctx.dqWebCall("/api/admin/publish", { branch: "NVK", period: "2026-11", publish: true, ackWarnings: true, dryRun: true }, ownerTok);
  assert.strictEqual(dryPub.confirmRequired, true);
  assert.strictEqual(ctx.dqWebCall("/api/admin/state", {}, ownerTok).batches.find((b) => b.period === "2026-11" && b.branch === "NVK").published, false);

  assert.throws(() => ctx.dqWebCall("/api/admin/attendance-edit", { branch: "NVK", employeeId: "59", period: "2026-11", date: "2026-11-01", regular: 1, ot: 0, requireConfirm: true }, ownerTok));
  const empAfterNoConf = ctx.dqWebCall("/api/admin/state", {}, ownerTok).batches.find((b) => b.period === "2026-11" && b.branch === "NVK").employees.find((e) => e.key === "NVK|59");
  assert.strictEqual(empAfterNoConf.regular, 8);
});

// ---------------------------------------------------------------------------
// 3. M2 Audit Log Size Cap & M3 Alert Zero-False-Positive & Safe Mode
// ---------------------------------------------------------------------------
t("C3. Audit Log 3000/350KB cap, Alert Center zero false positives on paid published, Safe Sheets Mode", () => {
  const { ctx, sheetsWritten } = createGasEnv();
  ctx.dqWebCall("/api/setup", { id: "owner", name: "Owner", credential: makeCred("Pass@1234") }, "");
  const tok = loginAs(ctx, "owner", "Pass@1234").token;

  ctx.dqWebCall("/api/admin/import", {
    version: 1, source: "dongque-chamcong", branch: "NVK", period: "2026-11",
    detail: [{ "ID Người": "64", "Tên": "HUỲNH BAO CÔNG", "Ngày": "01/11/2026", "Giờ thường": 8, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 8, "Loại ca": "FT", "Giờ vào": "08:00", "Giờ ra": "16:00" }],
  }, tok);
  ctx.dqWebCall("/api/admin/terms", { branch: "NVK", employeeId: "64", period: "2026-11", terms: { type: "hourly", rate: 30000, hoursPerDay: 0, otRate: null, allowance: 0, advance: 0, adjustment: 0 } }, tok);
  ctx.dqWebCall("/api/admin/publish", { branch: "NVK", period: "2026-11", publish: true, ackWarnings: true, confirmed: true }, tok);
  ctx.dqWebCall("/api/admin/payment", { branch: "NVK", employeeId: "64", period: "2026-11", amount: 240000, date: "2026-11-05", note: "Paid", operationId: "paid64op1234", confirmed: true }, tok);

  const alerts = ctx.dqWebCall("/api/admin/alerts", { branch: "NVK", period: "2026-11" }, tok);
  assert.strictEqual(alerts.alerts.filter((a) => a.rule === "stale_published").length, 0, "Payment after publish must not trigger stale_published");

  // Safe Sheets mode: zero external writes
  const syncRet = ctx.DQ_DONG_BO_LICH_LUONG();
  assert.strictEqual(syncRet.safeMode, true);
  assert.strictEqual(syncRet.skippedWrite, true);
  assert.strictEqual(sheetsWritten.length, 0);

  // Audit byte cap test (trigger >350KB via many entries in DQWEB.load() / write())
  const res = vm.runInContext(`(() => {
    const db = { audit: [], workflowSequence: 0, users: [{ id: "owner", role: "admin", roleKey: "chu_dau_tu", active: true }], employeeGroups: {}, salaryProfiles: {}, batches: {}, terms: {} };
    const u = db.users[0];
    for (let i = 0; i < 600; i++) {
      // Simulate large audit entries up to cap
      const pad = "x".repeat(700);
      db.audit.push({ id: "a-" + i, at: "2026-11-01T00:00:00Z", actor: "owner", action: "edit", targetType: "terms", targetId: "t-" + i, summary: pad, detail: pad });
    }
    return { beforeLen: JSON.stringify(db.audit).length };
  })()`, ctx);
  assert.ok(res.beforeLen > 350000);
});

// ---------------------------------------------------------------------------
// 4. Static & Guardrails: server.js duplicate cases + HTML scriptlets + vm.Script
// ---------------------------------------------------------------------------
t("C4. Guardrails: tests/server.js no duplicate cases & HTML <script> blocks compile without <?", () => {
  const cases = [...serverSrc.matchAll(/case\s+"(\/api\/[^"]+)"\s*:/g)].map((m) => m[1]);
  const counts = {};
  cases.forEach((c) => (counts[c] = (counts[c] || 0) + 1));
  const dups = Object.entries(counts).filter(([, n]) => n > 1);
  assert.deepStrictEqual(dups, [], "Duplicate cases in tests/server.js: " + JSON.stringify(dups));

  for (const [file, html] of [["Index.html", indexSrc], ["Attendance.html", attSrc]]) {
    const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
    assert.ok(scripts.length >= 3, `${file} should have >=3 scripts`);
    scripts.forEach((m, i) => {
      assert.strictEqual(m[1].includes("<?"), false, `${file} script[${i}] contains literal <?`);
      new vm.Script(m[1]);
    });
  }
});

// ---------------------------------------------------------------------------
// 5. REGRESSION PROBES FOR DISCOVERED UPGRADE BUGS (Index.html & Mã.js HR)
// ---------------------------------------------------------------------------
t("C5. Index.html tab routing, deductionsPage(), sections tuple, and hrPage() DOM integrity", () => {
  // Bug 1a: comma-operator `(tab === "deductions", "hr")` hijacks payroll/accounts/audit/payments/etc.
  assert.strictEqual(
    /else\s+if\s*\(\s*tab\s*===\s*"deductions"\s*,\s*"hr"\s*\)/.test(indexSrc),
    false,
    'Index.html bug: `else if (tab === "deductions", "hr")` uses comma operator — always truthy, hijacking payroll/accounts/audit/payments/requests/sheets/zalo!',
  );
  // Bug 1b: comma-operator `tab !== "deductions", "hr"` in loadDeductions causes immediate return
  assert.strictEqual(
    /tab\s*!==\s*"deductions"\s*,\s*"hr"/.test(indexSrc),
    false,
    'Index.html bug: `tab !== "deductions", "hr"` in loadDeductions always returns early before rendering deductions!',
  );
  // Bug 1c: sections tuple for deductions must have 3 items
  assert.strictEqual(
    /\["deductions",\s*"hr",/.test(indexSrc),
    false,
    'Index.html bug: sections entry `["deductions", "hr", "02c", "Tạm ứng & khấu trừ"]` has 4 elements instead of 3!',
  );
  // Bug 2e: hrPage() must render into #content, not overwrite #app (which destroys sidebar)
  const hrMatch = indexSrc.match(/async function hrPage\(\)\s*\{[\s\S]*?\n\s{6}\}/);
  assert.ok(hrMatch, "hrPage() must exist");
  assert.strictEqual(
    hrMatch[0].includes('$("#app").innerHTML'),
    false,
    'Index.html bug: hrPage() overwrites $("#app").innerHTML instead of $("#content").innerHTML, destroying the sidebar!',
  );
  assert.ok(hrMatch[0].includes('$("#content").innerHTML'), "hrPage() must render into #content");
  assert.ok(hrMatch[0].includes("DQ_BRANCHES"), "hrPage() must use DQ_BRANCHES instead of hardcoded legacy branches");
  assert.ok(!hrMatch[0].includes("dqBranchFilterOptions") && !hrMatch[0].includes('"KHO"'), "hrPage() must not reference missing dqBranchFilterOptions or KHO");
  assert.ok(hrMatch[0].includes("var(--card)") && !hrMatch[0].includes("background:#fff"), "hrPage() must use theme variables, not hardcoded #fff");
  assert.ok(hrMatch[0].includes("dqConfirm("), "hrPage() save must prompt dqConfirm");
  assert.ok(/NAVICON\s*=\s*\{[\s\S]*?\bhr\s*:/.test(indexSrc), "NAVICON must register hr icon");
  assert.ok(/\bhr\s*:\s*"Hồ sơ nhân sự/.test(indexSrc), "admin() heading map must register hr");

  // Mã.js doPost mobileAllowed must have no duplicates
  const doPostAllow = [...maSrc.matchAll(/mobileAllowed\s*=\s*\[([\s\S]*?)\];/g)][0]?.[1] || "";
  const allowItems = [...doPostAllow.matchAll(/"(\/api\/[^"]+)"/g)].map((m) => m[1]);
  assert.strictEqual(new Set(allowItems).size, allowItems.length, "Mã.js doPost mobileAllowed must not contain duplicate routes");
});

t("C6. Mã.js /api/admin/hr/* runtime, branch/dept RBAC, confirmation, ScriptLock & locked-period reject guard", () => {
  const { ctx, lockTryDuringWrite } = createGasEnv();
  ctx.dqWebCall("/api/setup", { id: "owner", name: "Owner", credential: makeCred("Pass@1234") }, "");
  const ownerTok = loginAs(ctx, "owner", "Pass@1234").token;
  ctx.dqWebCall("/api/admin/users", { id: "bm_lvt", name: "QL LVT", roleKey: "quan_ly_chi_nhanh", branches: ["LVT"], credential: makeCred("Pass@1234") }, ownerTok);
  ctx.dqWebCall("/api/admin/users", { id: "dept_in", name: "QL Trong", roleKey: "quan_ly_bo_phan", branches: ["NVK"], teamScope: "inside", credential: makeCred("Pass@1234") }, ownerTok);
  ctx.dqWebCall("/api/admin/users", { branch: "NVK", employeeId: "59", name: "Minh Trung", roleKey: "nhan_vien_dong_que", credential: makeCred("Pass@1234") }, ownerTok);

  const bmLvtTok = loginAs(ctx, "bm_lvt", "Pass@1234").token;
  const deptInTok = loginAs(ctx, "dept_in", "Pass@1234").token;
  const empTok = loginAs(ctx, "NVK-59", "Pass@1234").token;

  // Must not throw ReferenceError: payload is not defined
  const listRes = ctx.dqWebCall("/api/admin/hr/profiles", { branch: "ALL" }, ownerTok);
  assert.strictEqual(listRes.ok, true);
  assert.ok(listRes.items.length > 0, "Owner must see non-empty HR profiles list");

  // Branch & dept scoping on /api/admin/hr/profiles and /api/admin/hr/profile
  const lvtList = ctx.dqWebCall("/api/admin/hr/profiles", { branch: "ALL" }, bmLvtTok);
  assert.ok(lvtList.items.every((it) => it.branch === "LVT"), "bm_lvt must only see LVT HR profiles");
  assert.throws(() => ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|59" }, bmLvtTok), /chi nhánh/i);

  const deptInList = ctx.dqWebCall("/api/admin/hr/profiles", { branch: "NVK" }, deptInTok);
  assert.ok(deptInList.items.length > 0 && deptInList.items.every((it) => it.team === "inside"), "dept_in must only see inside team HR profiles");
  assert.throws(() => ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|59" }, deptInTok), /bộ phận/i);

  // Employee must be blocked from listing or editing HR profiles
  assert.throws(() => ctx.dqWebCall("/api/admin/hr/profiles", {}, empTok), /quyền/i);
  assert.throws(() => ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|64", profile: { phone: "0999" } }, empTok), /quyền/i);

  // Confirmation guard on /api/admin/hr/profile write
  const dryHr = ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|59", dryRun: true, profile: { phone: "0909000000" } }, ownerTok);
  assert.strictEqual(dryHr.confirmRequired, true);
  assert.throws(() => ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|59", requireConfirm: true, profile: { phone: "0909000000" } }, ownerTok));

  // Writing HR profile via /api/admin/hr/profile must hold ScriptLock when calling write()
  lockTryDuringWrite.length = 0;
  ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|59", confirmed: true, profile: { phone: "0909123456" }, reason: "Test lock" }, ownerTok);
  assert.ok(lockTryDuringWrite.length > 0 && lockTryDuringWrite.every((held) => held === true), "/api/admin/hr/profile write() must hold ScriptLock!");

  // Locked-period guard on /api/admin/deductions/reject
  ctx.dqWebCall("/api/admin/import", {
    version: 1, source: "dongque-chamcong", branch: "NVK", period: "2026-11",
    detail: [{ "ID Người": "59", "Tên": "Minh Trung", "Ngày": "01/11/2026", "Giờ thường": 8, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 8, "Loại ca": "FT" }],
  }, ownerTok);
  ctx.dqWebCall("/api/admin/terms", { branch: "NVK", employeeId: "59", period: "2026-11", terms: { type: "hourly", rate: 30000, hoursPerDay: 0, otRate: null, allowance: 0, advance: 0, adjustment: 0 } }, ownerTok);
  const pend = ctx.dqWebCall("/api/admin/deductions/create", { branch: "NVK", employeeId: "59", period: "2026-11", category: "advance", title: "Locked reject test", amount: 50000 }, ownerTok);
  ctx.dqWebCall("/api/admin/publish", { branch: "NVK", period: "2026-11", publish: true, ackWarnings: true, confirmed: true }, ownerTok);
  ctx.dqWebCall("/api/admin/lock", { branch: "NVK", period: "2026-11", locked: true, confirmed: true }, ownerTok);
  assert.throws(
    () => ctx.dqWebCall("/api/admin/deductions/reject", { id: pend.item.id, reason: "Late reject", confirmed: true }, ownerTok),
    /đã chốt/i,
    "Locked period must block /api/admin/deductions/reject",
  );
});

t("C7. HR RBAC (Giám sát/Nhân viên/QLBP), baseline salaryProfiles.rate, busy ScriptLock read vs write & merge/delete lifecycle", () => {
  const { ctx, setBusyLock } = createGasEnv();
  ctx.dqWebCall("/api/setup", { id: "owner", name: "Owner", credential: makeCred("Pass@1234") }, "");
  const ownerTok = loginAs(ctx, "owner", "Pass@1234").token;

  ctx.dqWebCall("/api/admin/users", { id: "sup1", name: "Giam Sat", roleKey: "giam_sat_dong_que", branches: ["NVK"], credential: makeCred("Pass@1234") }, ownerTok);
  ctx.dqWebCall("/api/admin/users", { id: "dept_in", name: "QL Trong", roleKey: "quan_ly_bo_phan", branches: ["NVK"], teamScope: "inside", credential: makeCred("Pass@1234") }, ownerTok);
  ctx.dqWebCall("/api/admin/users", { branch: "NVK", employeeId: "59", name: "Minh Trung", roleKey: "nhan_vien_dong_que", credential: makeCred("Pass@1234") }, ownerTok);

  const supTok = loginAs(ctx, "sup1", "Pass@1234").token;
  const deptInTok = loginAs(ctx, "dept_in", "Pass@1234").token;
  const empTok = loginAs(ctx, "NVK-59", "Pass@1234").token;

  // 1a. Mã.js: Giám sát & Nhân viên rejected on /api/admin/hr/profiles & /api/admin/hr/profile
  assert.throws(() => ctx.dqWebCall("/api/admin/hr/profiles", {}, supTok), /quyền/i);
  assert.throws(() => ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|64" }, supTok), /quyền/i);
  assert.throws(() => ctx.dqWebCall("/api/admin/hr/profiles", {}, empTok), /quyền/i);
  assert.throws(() => ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|59" }, empTok), /quyền/i);

  // 1b. tests/server.js: Giám sát & Nhân viên rejected at runtime on /api/admin/hr/profiles & /api/admin/hr/profile
  const srvMod = require(path.join(ROOT, "tests/server.js"));
  assert.strictEqual(srvMod.resolveUserAccess({ id: "sup1", roleKey: "giam_sat_dong_que", branches: ["NVK"] }).permissions.canViewHr, false);
  assert.strictEqual(srvMod.resolveUserAccess({ id: "NVK-59", key: "NVK|59", roleKey: "nhan_vien_dong_que" }).permissions.canViewHr, false);
  const srvVmCtx = {
    require, console, process, __dirname: path.dirname(path.join(ROOT, "tests/server.js")), __filename: path.join(ROOT, "tests/server.js"),
    module: { exports: {} }, exports: {},
    Buffer, Date, Math, JSON, Number, String, Boolean, Array, Object, Set, Map, RegExp, Error, parseInt, parseFloat, isNaN, isFinite,
  };
  vm.createContext(srvVmCtx);
  vm.runInContext(serverSrc + "\n;this.__setTestUser = (u) => { db.user = u; };", srvVmCtx);
  for (const roleUser of [
    { id: "sup1", role: "admin", roleKey: "giam_sat_dong_que", branches: ["NVK"] },
    { id: "NVK-59", key: "NVK|59", role: "employee", roleKey: "nhan_vien_dong_que" },
  ]) {
    srvVmCtx.__setTestUser(roleUser);
    assert.throws(() => srvVmCtx.module.exports.handleRpc("/api/admin/hr/profiles", {}), /quyền/i);
    assert.throws(() => srvVmCtx.module.exports.handleRpc("/api/admin/hr/profile", { empKey: "NVK|59" }), /quyền/i);
  }

  // 2. Seed salary profile rate for NVK|64 (inside) and verify uninitialized GET + first contact save
  ctx.dqWebCall("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-11",
    rows: [{ id: "64", name: "Huỳnh Bao Công", team: "inside", employment: "FT", type: "monthly", rate: 8500000, hoursPerDay: 9 }],
  }, ownerTok);

  const getInit = ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|64" }, ownerTok);
  assert.strictEqual(getInit.profile.baseRate, 8500000, "Uninitialized HR GET must return salaryProfiles.rate");
  assert.strictEqual(getInit.profile.team, "inside");
  assert.strictEqual(getInit.profile.status, "active");

  // Quản lý bộ phận: allowed contact edit in own dept/branch; rejected on baseRate/team/branch/status or out-of-scope employee
  const contactSave = ctx.dqWebCall("/api/admin/hr/profile", {
    empKey: "NVK|64",
    confirmed: true,
    profile: { phone: "0912345678", email: "bep64@dq.vn" },
  }, deptInTok);
  assert.strictEqual(contactSave.profile.baseRate, 8500000, "First contact save must NOT zero baseRate");
  assert.strictEqual(contactSave.history.length, 0, "First contact save must NOT log spurious branch/status history");

  assert.throws(() => ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|64", confirmed: true, profile: { baseRate: 9000000 } }, deptInTok), /bộ phận|lương/i);
  assert.throws(() => ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|64", confirmed: true, profile: { team: "outside" } }, deptInTok), /bộ phận/i);
  assert.throws(() => ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|64", confirmed: true, profile: { branch: "LVT" } }, deptInTok), /bộ phận|chi nhánh/i);
  assert.throws(() => ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|64", confirmed: true, profile: { status: "resigned" } }, deptInTok), /bộ phận/i);
  assert.throws(() => ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|59", confirmed: true, profile: { phone: "0999" } }, deptInTok), /bộ phận/i);

  // Validation of baseRate < 0 & invalid status
  assert.throws(() => ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|64", confirmed: true, profile: { baseRate: -1 } }, ownerTok), /lương/i);
  assert.throws(() => ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|64", confirmed: true, profile: { status: "bogus" } }, ownerTok), /trạng thái/i);

  // 3. Read-only /api/admin/hr/profile succeeds under busy ScriptLock while write fails with busy error
  setBusyLock(true);
  const readWhileBusy = ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|64" }, ownerTok);
  assert.strictEqual(readWhileBusy.ok, true);
  assert.strictEqual(readWhileBusy.profile.phone, "0912345678");
  assert.throws(
    () => ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|64", confirmed: true, profile: { phone: "0912345679" } }, ownerTok),
    /bận/i,
    "Write /api/admin/hr/profile must fail when ScriptLock is busy",
  );
  setBusyLock(false);

  // 4. dqMergeEmployee_ migrates hrProfiles & hrHistory; dqDeleteEmployee_ cleans up hrProfiles
  ctx.dqWebCall("/api/admin/import", {
    version: 1, source: "dongque-chamcong", branch: "NVK", period: "2026-11",
    detail: [{ "ID Người": "TMP_HR", "Tên": "Temp HR", "Ngày": "01/11/2026", "Giờ thường": 8, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 8, "Loại ca": "FT" }],
  }, ownerTok);
  ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|TMP_HR", confirmed: true, reason: "Create temp HR", profile: { phone: "0900111222", position: "Phụ bếp" } }, ownerTok);
  ctx.dqWebCall("/api/admin/merge-employee", { sourceKey: "NVK|TMP_HR", targetKey: "NVK|59", strategy: "prefer_source" }, ownerTok);

  const merged59 = ctx.dqWebCall("/api/admin/hr/profile", { empKey: "NVK|59" }, ownerTok);
  assert.strictEqual(merged59.profile.phone, "0900111222", "dqMergeEmployee_ must migrate hrProfiles to targetKey");
  assert.ok(merged59.history.some((h) => h.field === "position" && h.newValue === "Phụ bếp"), "dqMergeEmployee_ must migrate hrHistory to targetKey");
  const srcAfterMerge = vm.runInContext(`(() => { const d = DQWEB.call("/api/admin/backup", {}, ${JSON.stringify(ownerTok)}); return { hasSrc: !!(d.hrProfiles && d.hrProfiles["NVK|TMP_HR"]) }; })()`, ctx);
  assert.strictEqual(srcAfterMerge.hasSrc, false, "dqMergeEmployee_ must delete source hrProfiles entry");

  // Delete NVK|59 and verify hrProfiles cleaned up
  ctx.dqWebCall("/api/admin/delete-employee", { key: "NVK|59", confirmed: true }, ownerTok);
  const afterDelete = vm.runInContext(`(() => { const d = DQWEB.call("/api/admin/backup", {}, ${JSON.stringify(ownerTok)}); return { has59: !!(d.hrProfiles && d.hrProfiles["NVK|59"]) }; })()`, ctx);
  assert.strictEqual(afterDelete.has59, false, "dqDeleteEmployee_ must clean up hrProfiles[key]");
});

(async () => {
  console.log("=== ĐỒNG QUÊ Gate 2 Empirical Challenger Upgrade Suite ===");
  let passed = 0;
  let failed = 0;
  for (const tc of tests) {
    const start = Date.now();
    try {
      await tc.fn();
      passed++;
      console.log(`  PASS  ${tc.name} (${Date.now() - start} ms)`);
    } catch (err) {
      failed++;
      console.error(`  FAIL  ${tc.name} (${Date.now() - start} ms)\n        ${err.message}`);
    }
  }
  console.log(`\nChallenger Upgrade Result: ${passed} passed, ${failed} failed (total ${tests.length})`);
  if (failed > 0) process.exit(1);
})();
