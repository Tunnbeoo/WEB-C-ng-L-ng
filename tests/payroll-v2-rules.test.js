"use strict";

/**
 * Acceptance & Regression Suite for Đồng Quê Payroll & Attendance v2 Rules (Req 1–9).
 * Covers:
 *  - Req 1a/1b: 0h/0 base pay excludes allowance unless working at another branch
 *  - Req 2/3: Annual Salary v2 6-sheet formatted .xlsx + >1 month resignation archive & new-ID restore
 *  - Req 4/8: Monthly payroll export preserves Giờ vào/Giờ ra, missing punch notes, Lễ x2, branch revenue C1
 *  - Req 5: Advance & Uniform template (hidden DM_NHAN_VIEN, 125k shirt / 60k apron / 0 exchange) + batch import
 *  - Req 6/7: Machine ID owner conflict fix (NVK|16), DQReconcile distinct-ID guard & /api/admin/scan-merge-candidates
 *  - Req 9: Attendance OT role whitelist (Phục vụ PT & Thu ngân FT/PT), 23:30/23:59 caps, 00:15 multi-role alert
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const zlib = require("zlib");

const ROOT_DIR = path.resolve(__dirname, "..");
const serverMod = require("./server.js");
const maSrc = fs.readFileSync(path.join(ROOT_DIR, "Mã.js"), "utf8");
const indexHtml = fs.readFileSync(path.join(ROOT_DIR, "Index.html"), "utf8");
const attHtml = fs.readFileSync(path.join(ROOT_DIR, "Attendance.html"), "utf8");

function readZipEntriesPure(buf) {
  const bytes = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Invalid ZIP: EOCD not found");
  const entryCount = dv.getUint16(eocd + 10, true);
  let offset = dv.getUint32(eocd + 16, true);
  const entries = new Map();
  for (let i = 0; i < entryCount; i++) {
    if (offset + 46 > bytes.length || dv.getUint32(offset, true) !== 0x02014b50) break;
    const method = dv.getUint16(offset + 10, true);
    const compSize = dv.getUint32(offset + 20, true);
    const nl = dv.getUint16(offset + 28, true);
    const el = dv.getUint16(offset + 30, true);
    const cl = dv.getUint16(offset + 32, true);
    const localOffset = dv.getUint32(offset + 42, true);
    const name = bytes.toString("utf8", offset + 46, offset + 46 + nl);
    offset += 46 + nl + el + cl;
    const lfnLen = dv.getUint16(localOffset + 26, true);
    const lexLen = dv.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lfnLen + lexLen;
    let payload = bytes.subarray(dataStart, dataStart + compSize);
    if (method === 8) payload = zlib.inflateRawSync(payload);
    entries.set(name, Buffer.from(payload));
  }
  return entries;
}

function makeFakeElement(id = "") {
  return {
    id,
    value: "",
    textContent: "",
    innerHTML: "",
    checked: false,
    disabled: false,
    files: [],
    dataset: {},
    style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener() {},
    removeEventListener() {},
    appendChild() {},
    setAttribute() {},
    getAttribute: () => "",
    querySelector: () => makeFakeElement(),
    querySelectorAll: () => [],
  };
}

function loadIndexSandbox() {
  const scripts = [...indexHtml.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
  function FakeBlob(parts, opts) {
    this._parts = parts || [];
    this.type = opts?.type || "";
  }
  const elMap = new Map();
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Promise,
    performance: { now: () => Date.now() },
    setTimeout: () => 0,
    clearTimeout() {},
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Int32Array,
    DataView,
    ArrayBuffer,
    Blob: FakeBlob,
    URL: { createObjectURL: () => "blob:mock", revokeObjectURL() {} },
    localStorage: {
      _d: {},
      getItem(k) { return k in this._d ? this._d[k] : null; },
      setItem(k, v) { this._d[k] = String(v); },
      removeItem(k) { delete this._d[k]; },
    },
    sessionStorage: {
      _d: {},
      getItem(k) { return k in this._d ? this._d[k] : null; },
      setItem(k, v) { this._d[k] = String(v); },
    },
    navigator: { clipboard: { writeText: async () => {} } },
    location: { protocol: "http:", hash: "", search: "", href: "http://127.0.0.1:4173/" },
    history: { replaceState() {} },
    document: {
      documentElement: { setAttribute() {}, dataset: {} },
      body: makeFakeElement("body"),
      getElementById(id) {
        if (!elMap.has(id)) elMap.set(id, makeFakeElement(id));
        return elMap.get(id);
      },
      querySelector: () => makeFakeElement(),
      querySelectorAll: () => [],
      createElement: (tag) => {
        const el = makeFakeElement(tag);
        if (String(tag).toLowerCase() === "textarea") {
          let _html = "";
          Object.defineProperty(el, "innerHTML", {
            get: () => _html,
            set: (v) => {
              _html = String(v ?? "");
              el.value = _html
                .replace(/&nbsp;/gi, " ")
                .replace(/&amp;/gi, "&")
                .replace(/&lt;/gi, "<")
                .replace(/&gt;/gi, ">")
                .replace(/&quot;/gi, '"')
                .replace(/&#39;/gi, "'");
            },
          });
        }
        return el;
      },
      addEventListener() {},
    },
    addEventListener() {},
    postMessage() {},
    requestAnimationFrame: (cb) => { if (typeof cb === "function") cb(); return 1; },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const idx of [1, 4, 5, 6]) {
    vm.runInContext(scripts[idx][1], sandbox, { filename: `Index.html#script${idx}` });
  }
  return sandbox;
}

function loadAttendanceRulesSandbox() {
  const scripts = [...attHtml.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
  const elMap = new Map();
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    ArrayBuffer,
    DataView,
    performance: { now: () => Date.now() },
    setTimeout: () => 0,
    clearTimeout() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    localStorage: {
      _d: {},
      getItem(k) { return k in this._d ? this._d[k] : null; },
      setItem(k, v) { this._d[k] = String(v); },
    },
    parent: { postMessage() {} },
    document: {
      documentElement: { setAttribute() {}, dataset: {} },
      body: makeFakeElement("body"),
      getElementById(id) {
        if (!elMap.has(id)) elMap.set(id, makeFakeElement(id));
        return elMap.get(id);
      },
      querySelector: () => makeFakeElement(),
      querySelectorAll: () => [],
      createElement: (tag) => {
        const el = makeFakeElement(tag);
        if (String(tag).toLowerCase() === "textarea") {
          let _html = "";
          Object.defineProperty(el, "innerHTML", {
            get: () => _html,
            set: (v) => {
              _html = String(v ?? "");
              el.value = _html
                .replace(/&nbsp;/gi, " ")
                .replace(/&amp;/gi, "&")
                .replace(/&lt;/gi, "<")
                .replace(/&gt;/gi, ">")
                .replace(/&quot;/gi, '"')
                .replace(/&#39;/gi, "'");
            },
          });
        }
        return el;
      },
      addEventListener() {},
    },
    addEventListener() {},
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(scripts[0][1], sandbox, { filename: "Attendance.html#script0" });
  return sandbox;
}

function createServerState(setupFn) {
  const { handleRpc, createMockDb } = serverMod;
  const mockDb = createMockDb();
  if (typeof setupFn === "function") setupFn(mockDb);
  // Swap module db via /api/admin/import-salary-sheet etc. Wait: tests/server.js uses internal `db`,
  // let's expose a fresh sandboxed copy of tests/server.js per test so tests stay isolated.
  const srvSrc = fs.readFileSync(path.join(ROOT_DIR, "tests/server.js"), "utf8");
  const mod = { exports: {} };
  const fn = new Function("require", "module", "exports", "__dirname", "__filename", srvSrc);
  fn(require, mod, mod.exports, path.join(ROOT_DIR, "tests"), path.join(ROOT_DIR, "tests/server.js"));
  return mod.exports;
}

function extractZipBuffer(blob) {
  const parts = (blob._parts || []).map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p)));
  return Buffer.concat(parts);
}

let passed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log("=== ĐỒNG QUÊ Payroll & Attendance v2 Acceptance Suite (Req 1–9) ===");

test("Req 1a & 1b: 0h/0 base cuts allowance; cross-branch work keeps active & allowance", () => {
  const srv = createServerState();
  // Import NVK 2026-11: ID 01 has 0h with 500k allowance, ID 02 has 0h at NVK + 180h at LVT with 500k allowance
  const res1 = srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-11",
    importAttendance: true,
    importDeductions: true,
    rows: [
      { branch: "NVK", id: "01", name: "NGUYỄN VĂN NGHỈ", type: "monthly", hoursPerDay: 9, rate: 7500000, allowance: 500000, regularHours: 0 },
      { branch: "NVK", id: "02", name: "TRẦN CHUYỂN QUÁN", type: "monthly", hoursPerDay: 9, rate: 7500000, allowance: 500000, regularHours: 0 },
    ],
  });
  assert.strictEqual(res1.ok, true);
  const res2 = srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "LVT",
    period: "2026-11",
    importAttendance: true,
    importDeductions: true,
    rows: [
      {
        branch: "LVT",
        id: "202",
        name: "TRẦN CHUYỂN QUÁN",
        type: "monthly",
        hoursPerDay: 9,
        rate: 7500000,
        allowance: 500000,
        dailyHours: [{ date: "2026-11-05", hours: 9, ot: 0 }],
      },
    ],
  });
  assert.strictEqual(res2.ok, true);

  const st = srv.handleRpc("/api/admin/state", {});
  const nvkBatch = st.batches.find((b) => b.branch === "NVK" && b.period === "2026-11");
  const emp1 = nvkBatch.employees.find((e) => e.key === "NVK|01");
  const emp2 = nvkBatch.employees.find((e) => e.key === "NVK|02");
  assert.strictEqual(emp1.allowanceExcluded, true, "NVK|01 with 0h & no cross-branch work must exclude allowance");
  assert.strictEqual(emp1.estimate, 0, "NVK|01 estimate must be 0 when allowance is excluded");
  assert.strictEqual(emp2.allowanceExcluded, false, "NVK|02 active at LVT must NOT exclude allowance");
  assert.strictEqual(emp2.estimate, 500000, "NVK|02 allowance must still be preserved");

  const rep = srv.handleRpc("/api/admin/annual-salary", { year: "2026" });
  const r2 = rep.employees.find((e) => e.key === "NVK|02");
  assert.strictEqual(r2.months["11"].hasCrossBranchWork, true);
  assert.strictEqual(r2.months["11"].resignedInMonth, false);
});

test("Req 2 & 3: Annual salary >1 month archive, new-ID rejoin restore & 6-sheet v2 .xlsx export", () => {
  const srv = createServerState();
  // T08 worked, T09 0h, T10 0h -> resigned > 1 month! Then returns in T11 as NVK|999
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-08",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "10", name: "PHẠM THỊ QUAY LẠI", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-08-05", hours: 8, ot: 0 }] },
      { branch: "NVK", id: "11", name: "LÊ VĂN NGHỈ LUÔN", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-08-05", hours: 8, ot: 0 }] },
    ],
  });
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-09",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "10", name: "PHẠM THỊ QUAY LẠI", type: "hourly", rate: 25000, regularHours: 0 },
      { branch: "NVK", id: "11", name: "LÊ VĂN NGHỈ LUÔN", type: "hourly", rate: 25000, regularHours: 0 },
    ],
  });
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-10",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "10", name: "PHẠM THỊ QUAY LẠI", type: "hourly", rate: 25000, regularHours: 0 },
      { branch: "NVK", id: "11", name: "LÊ VĂN NGHỈ LUÔN", type: "hourly", rate: 25000, regularHours: 0 },
    ],
  });

  const repFiltered = srv.handleRpc("/api/admin/annual-salary", { year: "2026", excludeResignedOver1Month: true });
  assert.strictEqual(repFiltered.employees.some((e) => e.key === "NVK|11"), false, "Resigned >1 month must be filtered out when requested");
  assert.strictEqual(repFiltered.archivedEmployees.some((a) => a.name.includes("NGHỈ LUÔN")), true, "Archived list must retain resigned >1 month employee");

  // Rejoin under a DIFFERENT ID (NVK|999) in 2026-11 -> restores & flags rejoined/restored
  const rejoinImp = srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-11",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "999", name: "PHẠM THỊ QUAY LẠI", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-11-05", hours: 8, ot: 0 }] },
    ],
  });
  assert.strictEqual(rejoinImp.ok, true);
  const repAfterRejoin = srv.handleRpc("/api/admin/annual-salary", { year: "2026", excludeResignedOver1Month: true });
  assert(repAfterRejoin.employees.some((e) => e.key === "NVK|999"), "Returned employee under new ID must appear in active annual report");

  // Index.html annual salary v2 xlsx export
  const idx = loadIndexSandbox();
  const sheets = idx.dqBuildAnnualSalaryXlsxSheets(repFiltered);
  const sheetNames = [...sheets].map((s) => s.name);
  assert.deepStrictEqual(
    sheetNames,
    ["Tổng hợp toàn bộ", "CN NVK", "CN LVT", "CN CTDM", "CN CLT", "Lưu trữ nghỉ việc"],
    "Annual salary workbook must contain exact 6 v2 tabs",
  );
  assert.strictEqual(sheets[1].freezeCol, 3);
  assert.strictEqual(sheets[1].freezeRow, 7);
  assert.strictEqual(sheets[1].autoFilter, "A7:Y7");
  const blob = idx.dqBuildXlsxBlob(sheets);
  const zip = readZipEntriesPure(extractZipBuffer(blob));
  const sheet2Xml = zip.get("xl/worksheets/sheet2.xml").toString("utf8");
  const stylesXml = zip.get("xl/styles.xml").toString("utf8");
  assert(sheet2Xml.includes('topLeftCell="D8"'), "Branch sheet (CN NVK) must freeze at D8");
  assert(sheet2Xml.includes('autoFilter ref="A7:Y7"'), "Branch sheet (CN NVK) must include AutoFilter A7:Y7");
  assert(stylesXml.includes("1F4E78"), "Styles must use header #1F4E78");
  assert(stylesXml.includes("EDF2F8"), "Styles must use KPI #EDF2F8");
  assert(stylesXml.includes("2E75B6"), "Styles must use highlighted total #2E75B6");
});

test("Req 4 & 8: Payroll export preserves Giờ vào/Giờ ra, missing punch notes, Lễ x2 & C1 revenue", () => {
  const idx = loadIndexSandbox();
  const batch = {
    branch: "NVK",
    period: "2026-11",
    holidayDates: ["2026-11-24"],
    employees: [
      {
        key: "NVK|16",
        name: "LÊ THỊ THẮM",
        positionCode: "PT",
        base: 240000,
        overtime: 0,
        holidayPay: 0,
        estimate: 240000,
        regular: 8,
        ot: 0,
        terms: { type: "hourly", rate: 30000, hoursPerDay: 0, allowance: 500000 },
        rows: [
          { date: "2026-11-23", regular: 8, ot: 0, in: "14:00", out: "22:00", shift: "14-23" },
          { date: "2026-11-24", regular: 8, ot: 0, in: "14:00", out: "", shift: "Thiếu giờ ra" },
        ],
      },
    ],
  };
  const sheets = idx.dqBuildDongQueWorkbookSheets(
    [{ b: batch, e: batch.employees[0] }],
    { revenue: 850000000, revenueSource: "Sheet doanh thu" },
  );
  const baoCao = sheets.find((s) => s.name === "BÁO CÁO");
  assert(baoCao, "Must contain BÁO CÁO sheet");
  assert.strictEqual(baoCao.rows[0][2]?.v ?? baoCao.rows[0][2], 850000000, "BÁO CÁO!C1 must hold branch revenue");
  const empSheet = sheets.find((s) => s.name.includes("LÊ THỊ THẮM"));
  assert(empSheet, "Must export individual employee sheet");
  // Row index 5 is Day 1 (row 6 in sheet), so Day 23 is 5 + 22 = 27, Day 24 is 5 + 23 = 28.
  const d23 = empSheet.rows[27];
  const d24 = empSheet.rows[28];
  assert(Math.abs(Number(d23[2]?.v ?? d23[2]) - 14 / 24) < 1e-9, "23/11 Giờ vào must equal 14:00 (14/24 Excel time)");
  assert(Math.abs(Number(d23[3]?.v ?? d23[3]) - 22 / 24) < 1e-9, "23/11 Giờ ra must equal 22:00 (22/24 Excel time)");
  assert(Math.abs(Number(d24[2]?.v ?? d24[2]) - 14 / 24) < 1e-9, "24/11 single-punch Giờ vào must equal 14:00 (14/24 Excel time)");
  assert(String(d24[6]?.v ?? d24[6]).includes("Lễ x2"), "24/11 note must mark Lễ x2");
  assert(String(d24[6]?.v ?? d24[6]).includes("Thiếu giờ ra"), "24/11 note must note missing punch out");
});

test("Req 5: Advance & Uniform workbook has hidden DM_NHAN_VIEN, 125k/60k/0đ pricing & deducts from payroll", () => {
  const idx = loadIndexSandbox();
  const sheets = idx.dqBuildAdvanceUniformWorkbookSheets(
    [{ id: "16", name: "LÊ THỊ THẮM", branch: "NVK", department: "Phục vụ PT" }],
    "NVK",
    "2026-11",
  );
  assert.deepStrictEqual(
    [...sheets].map((s) => s.name),
    ["ĐĂNG KÍ ỨNG LƯƠNG", "ĐỒNG PHỤC", "DM_NHAN_VIEN"],
  );
  assert.strictEqual(sheets[2].hidden, true, "DM_NHAN_VIEN must be marked hidden");
  const blob = idx.dqBuildXlsxBlob(sheets);
  const zip = readZipEntriesPure(extractZipBuffer(blob));
  const wbXml = zip.get("xl/workbook.xml").toString("utf8");
  assert(wbXml.includes('name="DM_NHAN_VIEN"') && wbXml.includes('state="hidden"'), "workbook.xml must encode DM_NHAN_VIEN with state='hidden'");
  const uniSheetXml = zip.get("xl/worksheets/sheet2.xml").toString("utf8");
  assert(uniSheetXml.includes("125000") && uniSheetXml.includes("60000"), "Uniform sheet must use 125k shirt & 60k apron pricing");

  const srv = createServerState();
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-11",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "16", name: "LÊ THỊ THẮM", type: "hourly", rate: 30000, dailyHours: [{ date: "2026-11-10", hours: 10, ot: 0 }] },
    ],
  });
  const batchRes = srv.handleRpc("/api/admin/deductions/import-batch", {
    branch: "NVK",
    period: "2026-11",
    autoApprove: true,
    advances: [{ employeeId: "16", employeeName: "LÊ THỊ THẮM", amount: 100000 }],
    uniforms: [
      { employeeId: "16", employeeName: "LÊ THỊ THẮM", importShirtQty: 10, shirtQty: 1, apronQty: 1, exchangeQty: 1 },
    ],
  });
  assert.strictEqual(batchRes.createdAdvances, 1);
  assert.strictEqual(batchRes.createdUniforms, 1);
  assert.strictEqual(batchRes.createdFreeExchanges, 1);

  const ledger = srv.handleRpc("/api/admin/uniform-ledger", { branch: "NVK" });
  assert.strictEqual(ledger.summary.shirtStock, 9, "10 imported - 1 issued = 9 stock");
  assert.strictEqual(ledger.summary.totalCharged, 185000, "1 shirt (125k) + 1 apron (60k) + 1 exchange (0đ) = 185k");

  const st = srv.handleRpc("/api/admin/state", {});
  const emp = st.batches[0].employees.find((e) => e.key === "NVK|16");
  // Base = 10 * 30,000 = 300,000; Deductions = 100,000 advance + 185,000 uniform -> estimate = 15,000
  assert.strictEqual(emp.estimate, 15000, "Approved advance + uniform must subtract directly from estimate");
});

test("Req 6 & 7: Machine ID owner update (NVK|16), distinct-ID guard & /api/admin/scan-merge-candidates", () => {
  const srv = createServerState();
  // Seed stale owner NVK|16 MAI XUÂN PHÚC
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-10",
    importAttendance: true,
    rows: [{ branch: "NVK", id: "16", name: "MAI XUÂN PHÚC", type: "hourly", rate: 28000, regularHours: 100 }],
  });
  // Import machine attendance 2026-11 where ID 16 now belongs to LÊ THỊ THẮM, plus duplicate-name NVK|88
  const imp = srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-11",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "16", name: "LÊ THỊ THẮM", type: "hourly", rate: 30000, dailyHours: [{ date: "2026-11-16", hours: 10, ot: 0, in: "12:00", out: "22:00" }] },
      { branch: "NVK", id: "88", name: "NGUYỄN THỊ LAN", type: "hourly", rate: 25000, regularHours: 20 },
      { branch: "NVK", id: "89", name: "NGUYỄN THỊ LAN", type: "hourly", rate: 25000, regularHours: 30 },
    ],
  });
  assert.strictEqual(imp.idConflicts.length, 1, "Must detect owner change on reused numeric ID 16");
  assert.strictEqual(imp.idConflicts[0].previousName, "MAI XUÂN PHÚC");
  assert.strictEqual(imp.idConflicts[0].currentName, "LÊ THỊ THẮM");

  const st = srv.handleRpc("/api/admin/state", {});
  const grp16 = st.employeeGroups.find((g) => g.key === "NVK|16");
  assert.strictEqual(grp16.name, "LÊ THỊ THẮM", "employeeGroups[NVK|16].name must update to latest machine owner");

  const scan = srv.handleRpc("/api/admin/scan-merge-candidates", { branch: "NVK" });
  assert(scan.candidates.some((c) => c.name.includes("LAN") && c.count === 2), "Must flag duplicate-name candidates across different IDs");

  // Re-import salary summary without in/out -> existing in/out must be preserved
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-11",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "16", name: "LÊ THỊ THẮM", type: "hourly", rate: 30000, dailyHours: [{ date: "2026-11-16", hours: 10, ot: 0 }] },
    ],
  });
  const st2 = srv.handleRpc("/api/admin/state", {});
  const row16 = st2.batches.find((b) => b.period === "2026-11").employees.find((e) => e.key === "NVK|16").rows[0];
  assert.strictEqual(row16.in, "12:00", "Existing Giờ vào must be preserved across re-import");
  assert.strictEqual(row16.out, "22:00", "Existing Giờ ra must be preserved across re-import");

  // Check DQReconcile matchWorkbooks distinct-ID confirmation guard
  const idx = loadIndexSandbox();
  const match = idx.DQReconcile.matchWorkbooks(
    { records: [{ uid: "w1_1", id: "16", name: "LÊ THỊ THẮM", normName: "LE THI THAM", workType: "PT", rate: 30000 }] },
    { records: [{ uid: "w2_1", id: "99", name: "LÊ THỊ THẮM", normName: "LE THI THAM", workType: "PT", rate: 30000 }] },
  );
  assert.strictEqual(match.rows[0].needsConfirmation, true, "Matching same name with distinct numeric IDs must require manual confirmation");
  assert.strictEqual(match.rows[0].idMismatch, true);
});

test("Req 9: Attendance OT role whitelist, 23:30/23:59 caps & 00:15 multi-role popup detector", () => {
  const att = loadAttendanceRulesSandbox();
  const rules = att.DQAttendanceRules;
  assert.strictEqual(rules.isOtEligibleRole("PHỤC VỤ PT", "PT", "PT"), true);
  assert.strictEqual(rules.isOtEligibleRole("THU NGÂN", "FT", "FT"), true, "Thu ngân FT must be OT eligible");
  assert.strictEqual(rules.isOtEligibleRole("THU NGÂN", "PT", "PT"), true, "Thu ngân PT must be OT eligible");
  assert.strictEqual(rules.isOtEligibleRole("TIẾP THỰC", "PT", "PT"), false, "Tiếp thực must NOT get OT");
  assert.strictEqual(rules.isOtEligibleRole("PHỤC VỤ FT", "FT", "FT"), false, "Phục vụ FT must NOT get OT");
  assert.strictEqual(rules.isOtEligibleRole("GIÁM SÁT", "FT", "FT"), false, "Giám sát must NOT get OT");
  assert.strictEqual(rules.isOtEligibleRole("QUẢN LÝ", "FT", "FT"), false, "Quản lý must NOT get OT");
  assert.strictEqual(rules.isOtEligibleRole("BẾP", "FT", "FT"), false, "Bếp must NOT get OT");

  // Mon-Fri cap 23:30 (Wed 2026-11-18), Sat-Sun cap 23:59 (Sat 2026-11-21)
  const wed = new Date(2026, 10, 18);
  const wedStart = new Date(2026, 10, 18, 18, 0, 0);
  const wedLate = new Date(2026, 10, 19, 0, 20, 0);
  const wedCapped = rules.applyCheckoutCapToPairs(wed, wedStart, wedLate, false);
  assert.strictEqual(wedCapped.capped, true);
  assert.strictEqual(wedCapped.capLabel, "23:30");
  assert.strictEqual(wedCapped.hours, 5.5, "Wednesday 18:00 -> 00:20 must cap to 23:30 = 5.5h");
  const wedApproved = rules.applyCheckoutCapToPairs(wed, wedStart, wedLate, true);
  assert.strictEqual(wedApproved.capped, false);
  assert(wedApproved.hours > 6.3, "Approved 00:15 exception must unlock hours past 23:30");

  const sat = new Date(2026, 10, 21);
  const satStart = new Date(2026, 10, 21, 18, 0, 0);
  const satLate = new Date(2026, 10, 22, 0, 20, 0);
  const satCapped = rules.applyCheckoutCapToPairs(sat, satStart, satLate, false);
  assert.strictEqual(satCapped.capped, true);
  assert.strictEqual(satCapped.capLabel, "23:59");

  // 00:15 multi-role alert (Phục vụ + Quản lý/Giám sát clocking out >= 00:15 or missing out)
  const alerts = rules.detect0015MultiRoleAlerts([
    {
      id: "16",
      name: "NV PHỤC VỤ",
      dept: "PHỤC VỤ PT",
      position: "PT",
      dateIso: "2026-11-18",
      dateText: "18/11/2026",
      dayDate: wed,
      punches: [wedStart, new Date(2026, 10, 19, 0, 18, 0)],
      inTime: "18:00",
      outTime: "00:18",
    },
    {
      id: "05",
      name: "QL SẢNH",
      dept: "QUẢN LÝ",
      position: "FT",
      dateIso: "2026-11-18",
      dateText: "18/11/2026",
      dayDate: wed,
      punches: [new Date(2026, 10, 18, 14, 0, 0)], // missing checkout at 00:15
      inTime: "14:00",
      outTime: "",
    },
  ], new Set());
  assert.strictEqual(alerts.length, 1, "Must detect 00:15 multi-role alert when Phục vụ + Quản lý/Giám sát hit >=00:15 or missing out");
  assert.strictEqual(alerts[0].staff.length, 2);

  // Single-punch Attendance.html source check: Giờ vào populated when 1 punch exists
  assert(
    /!isPlaceholderOnly && g\.punches\.length\s*\?\s*fmtTime\(g\.punches\[0\]\)/.test(attHtml),
    "Attendance.html must keep Giờ vào when only 1 punch is present",
  );
});

test("Req 10: Annual salary uses latest active name, archives mid-year rejoin then year-end resign, and canonicalizes T3-T5 slug IDs without overwriting newer profiles", () => {
  const srv = createServerState();
  // 1) Import T11 first with NVK|16 = LÊ THỊ THẮM, NVK|3 = DƯƠNG NGUYÊN HẠO (0h), NVK|11 = MAI XUÂN PHÚC
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-11",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "16", name: "LÊ THỊ THẮM", type: "monthly", hoursPerDay: 12, ftKind: "stay", rate: 14650000, dailyHours: [{ date: "2026-11-05", hours: 12, ot: 0 }] },
      { branch: "NVK", id: "3", name: "DƯƠNG NGUYÊN HẠO", type: "monthly", hoursPerDay: 12, ftKind: "stay", rate: 6500000, regularHours: 0 },
      { branch: "NVK", id: "11", name: "MAI XUÂN PHÚC", type: "monthly", hoursPerDay: 9, ftKind: "normal", rate: 6700000, dailyHours: [{ date: "2026-11-05", hours: 9, ot: 0 }] },
    ],
  });
  // 2) Import T10 with NVK|3 = 0h (so NVK|3 has 2 consecutive 0h months T10 & T11), plus NVK|16 = MAI XUÂN PHÚC (earlier owner on ID 16)
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-10",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "16", name: "MAI XUÂN PHÚC", type: "monthly", hoursPerDay: 9, ftKind: "normal", rate: 6700000, dailyHours: [{ date: "2026-10-05", hours: 9, ot: 0 }] },
      { branch: "NVK", id: "3", name: "DƯƠNG NGUYÊN HẠO", type: "monthly", hoursPerDay: 12, ftKind: "stay", rate: 6500000, regularHours: 0 },
    ],
  });
  // 3) Import T03-style slug IDs (no numeric ID column): LE_THI_THAM, DUONG_NGUYEN_HAO, MAI_XUAN_PHUC
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-03",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "LE_THI_THAM", name: "Lê Thị Thắm", type: "monthly", hoursPerDay: 12, ftKind: "stay", rate: 14650000, dailyHours: [{ date: "2026-03-05", hours: 12, ot: 0 }] },
      { branch: "NVK", id: "DUONG_NGUYEN_HAO", name: "Dương Nguyên Hạo", type: "monthly", hoursPerDay: 12, ftKind: "stay", rate: 7500000, dailyHours: [{ date: "2026-03-05", hours: 12, ot: 0 }] },
      { branch: "NVK", id: "MAI_XUAN_PHUC", name: "Mai Xuân Phúc", type: "monthly", hoursPerDay: 9, ftKind: "normal", rate: 6700000, dailyHours: [{ date: "2026-03-05", hours: 9, ot: 0 }] },
    ],
  });
  // Also simulate mid-year gap + rejoin + year-end resign on NVK|3: T04=0h, T05=0h, T06=12h, T07=12h
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK", period: "2026-04", importAttendance: true,
    rows: [{ branch: "NVK", id: "3", name: "DƯƠNG NGUYÊN HẠO", type: "monthly", hoursPerDay: 12, ftKind: "stay", rate: 7500000, regularHours: 0 }],
  });
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK", period: "2026-05", importAttendance: true,
    rows: [{ branch: "NVK", id: "3", name: "DƯƠNG NGUYÊN HẠO", type: "monthly", hoursPerDay: 12, ftKind: "stay", rate: 7500000, regularHours: 0 }],
  });
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK", period: "2026-06", importAttendance: true,
    rows: [{ branch: "NVK", id: "3", name: "DƯƠNG NGUYÊN HẠO", type: "monthly", hoursPerDay: 12, ftKind: "stay", rate: 7500000, dailyHours: [{ date: "2026-06-05", hours: 12, ot: 0 }] }],
  });

  // Check salaryProfiles[NVK|16] was NOT overwritten by 2026-10/2026-03
  const st = srv.handleRpc("/api/admin/state", {});
  const prof16 = st.salaryProfiles.find((p) => p.key === "NVK|16");
  assert.strictEqual(prof16.name, "LÊ THỊ THẮM", "Older period import must not overwrite newer 2026-11 salaryProfile name");
  assert.strictEqual(prof16.sourcePeriod, "2026-11");

  // Annual-salary call with UI default (excludeResignedOver1Month: true)
  const repDefault = srv.handleRpc("/api/admin/annual-salary", { year: "2026", excludeResignedOver1Month: true });
  const emp16 = repDefault.employees.find((e) => (e.baseKey || e.key) === "NVK|16" && e.name === "LÊ THỊ THẮM");
  assert(emp16, "NVK|16 (LÊ THỊ THẮM) must appear in active report");
  assert.strictEqual(emp16.name, "LÊ THỊ THẮM", "NVK|16 must display LÊ THỊ THẮM");
  assert(emp16.months["03"] && emp16.months["03"].regular === 12, "T03 slug LE_THI_THAM must canonicalize into NVK|16");
  assert(!emp16.months["10"], "T10 MAI XUÂN PHÚC must be split into a separate record and NOT merged into LÊ THỊ THẮM");
  assert.strictEqual(emp16.idSplitConflict, true, "NVK|16 must be flagged idSplitConflict=true when MAI XUÂN PHÚC also used ID 16 in T10");
  assert(repDefault.archivedEmployees.some((a) => a.name === "MAI XUÂN PHÚC" && a.employeeId === "16"), "Split MAI XUÂN PHÚC from T10 (missing in T11) must be archived separately");

  // NVK|3 rejoined in T06 then had 0h in T10 & T11 -> must be archived & excluded by default
  assert.strictEqual(repDefault.employees.some((e) => e.key === "NVK|3"), false, "NVK|3 with 0h in T10 & T11 must be excluded by default even if rejoined earlier in T06");
  assert.strictEqual(repDefault.archivedEmployees.some((a) => a.key === "NVK|3"), true, "NVK|3 must appear in archivedEmployees");
});

test("Req 11: Exclude employees missing next-month data or marked nghỉ ngang / nghỉ không lương unless working cross-branch", () => {
  const srv = createServerState();
  // T10: 3 employees at NVK
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-10",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "101", name: "NGUYỄN VĂN A", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-10-05", hours: 8, ot: 0 }] },
      { branch: "NVK", id: "102", name: "TRẦN THỊ B", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-10-05", hours: 8, ot: 0 }] },
      { branch: "NVK", id: "103", name: "LÊ VĂN C", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-10-05", hours: 8, ot: 0 }] },
    ],
  });
  // T11 at NVK: 101 is ABSENT (only 1 month missing); 102 is ABSENT at NVK; 103 is present with "nghĩ không lương" / "nghỉ ngang"
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-11",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "103", name: "LÊ VĂN C - nghĩ không lương", type: "hourly", rate: 25000, note: "Nghỉ ngang", dailyHours: [{ date: "2026-11-02", hours: 4, ot: 0 }] },
      { branch: "NVK", id: "104", name: "PHẠM THỊ D", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-11-05", hours: 8, ot: 0 }] },
    ],
  });
  // T11 at LVT: TRẦN THỊ B works cross-branch at LVT
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "LVT",
    period: "2026-11",
    importAttendance: true,
    rows: [
      { branch: "LVT", id: "202", name: "TRẦN THỊ B", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-11-05", hours: 8, ot: 0 }] },
    ],
  });

  const rep = srv.handleRpc("/api/admin/annual-salary", { year: "2026", branch: "NVK", excludeResignedOver1Month: true });
  // 101 (missing in T11) & 103 (nghĩ không lương / nghỉ ngang) must be excluded & archived with reasons
  assert.strictEqual(rep.employees.some((e) => e.key === "NVK|101"), false, "101 missing in T11 must be excluded");
  assert.strictEqual(rep.employees.some((e) => e.key === "NVK|103"), false, "103 marked nghỉ ngang / nghĩ không lương must be excluded");
  const arch101 = rep.archivedEmployees.find((a) => a.key === "NVK|101");
  const arch103 = rep.archivedEmployees.find((a) => a.key === "NVK|103");
  assert(arch101 && arch101.resignedReason === "Không có dữ liệu tháng kế tiếp");
  assert(arch103 && arch103.resignedReason === "Nghỉ ngang / Nghỉ không lương");
  // 102 (worked at LVT in T11) & 104 (active in T11) remain active
  assert.strictEqual(rep.employees.some((e) => e.key === "NVK|102"), true, "102 working cross-branch at LVT in T11 must stay active");
  assert.strictEqual(rep.employees.some((e) => e.key === "NVK|104"), true, "104 active in T11 must stay active");
});

test("Req 12: Auto-split duplicate IDs by name within same-file import & across months, while keeping same-person casing unified", () => {
  const srv = createServerState();
  // 1) Same-file import: two different people share ID 16 in 2026-11
  const sameFileImp = srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-11",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "16", name: "LÊ THỊ THẮM", type: "monthly", hoursPerDay: 12, ftKind: "stay", rate: 14650000, dailyHours: [{ date: "2026-11-05", hours: 12, ot: 0 }] },
      { branch: "NVK", id: "16", name: "MAI XUÂN PHÚC", type: "monthly", hoursPerDay: 9, ftKind: "normal", rate: 6700000, dailyHours: [{ date: "2026-11-05", hours: 9, ot: 0 }] },
    ],
  });
  assert.strictEqual(sameFileImp.ok, true);
  assert(sameFileImp.idConflicts.some((c) => c.key === "NVK|16" && c.splitToKey === "NVK|16__MAI_XUAN_PHUC"), "Same-file duplicate ID 16 must split second person to NVK|16__MAI_XUAN_PHUC");

  // 2) Cross-month duplicate ID 25: NGUYỄN VĂN X in 2026-10, TRẦN THỊ Y in 2026-11
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-10",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "25", name: "NGUYỄN VĂN X", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-10-05", hours: 8, ot: 0 }] },
      { branch: "NVK", id: "30", name: "Lê Thị Hồng", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-10-05", hours: 8, ot: 0 }] },
    ],
  });
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-11",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "25", name: "TRẦN THỊ Y", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-11-05", hours: 9, ot: 0 }] },
      { branch: "NVK", id: "30", name: "LÊ THỊ HỒNG", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-11-05", hours: 9, ot: 0 }] },
    ],
  });

  const rep = srv.handleRpc("/api/admin/annual-salary", { year: "2026", branch: "NVK", excludeResignedOver1Month: true });
  const emp25Y = rep.employees.find((e) => e.name === "TRẦN THỊ Y");
  assert(emp25Y && emp25Y.idSplitConflict === true, "TRẦN THỊ Y must stay active with idSplitConflict=true");
  assert.strictEqual(emp25Y.totalRegular, 9, "TRẦN THỊ Y must only have her T11 9h, not NGUYỄN VĂN X's T10 8h");
  const arch25X = rep.archivedEmployees.find((a) => a.name === "NGUYỄN VĂN X");
  assert(arch25X && arch25X.totalRegular === 8, "NGUYỄN VĂN X must be split separately and archived with his T10 8h");

  // 3) Same person with different casing (Lê Thị Hồng vs LÊ THỊ HỒNG) stays unified
  const emp30 = rep.employees.find((e) => e.key === "NVK|30");
  assert(emp30 && !emp30.idSplitConflict, "Same person with different casing must stay unified without idSplitConflict");
  assert.strictEqual(emp30.totalRegular, 17, "NVK|30 must sum T10 (8h) + T11 (9h) = 17h");
});

test("Req 13: Remove employee from monthly payroll, split-employee-id, and scan-merge-candidates skips split/aliased pairs", () => {
  const srv = createServerState();
  // 1) Import NVK 2026-10 (MAI XUÂN PHÚC on ID 16) and 2026-11 (LÊ THỊ THẮM on ID 16 + extra NVK|99)
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-10",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "16", name: "MAI XUÂN PHÚC", type: "monthly", hoursPerDay: 9, ftKind: "normal", rate: 6700000, dailyHours: [{ date: "2026-10-05", hours: 9, ot: 0 }] },
    ],
  });
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-11",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "16", name: "LÊ THỊ THẮM", type: "monthly", hoursPerDay: 12, ftKind: "stay", rate: 14650000, dailyHours: [{ date: "2026-11-05", hours: 12, ot: 0 }] },
      { branch: "NVK", id: "99", name: "NGUYỄN VĂN XÓA", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-11-05", hours: 8, ot: 0 }] },
    ],
  });

  // Remove NVK|99 from 2026-11 payroll
  const remConfirm = srv.handleRpc("/api/admin/payroll/remove-employee", {
    branch: "NVK",
    period: "2026-11",
    key: "NVK|99",
    confirmed: false,
  });
  assert.strictEqual(remConfirm.confirmRequired, true, "Remove from payroll must require confirmation");
  const remOk = srv.handleRpc("/api/admin/payroll/remove-employee", {
    branch: "NVK",
    period: "2026-11",
    key: "NVK|99",
    confirmed: true,
  });
  assert.strictEqual(remOk.ok, true);
  assert.strictEqual(remOk.removedRows, 1);
  const stAfterRem = srv.handleRpc("/api/admin/state", {});
  const nvk11 = stAfterRem.batches.find((b) => b.branch === "NVK" && b.period === "2026-11");
  assert.strictEqual(nvk11.employees.some((e) => e.key === "NVK|99"), false, "NVK|99 must be removed from 2026-11 payroll");

  // Lock 2026-11 and verify remove-employee rejects locked period
  srv.handleRpc("/api/admin/lock", { branch: "NVK", period: "2026-11", lock: true });
  assert.throws(
    () => srv.handleRpc("/api/admin/payroll/remove-employee", { branch: "NVK", period: "2026-11", key: "NVK|16", confirmed: true }),
    /khóa|chốt/i,
  );
  srv.handleRpc("/api/admin/lock", { branch: "NVK", period: "2026-11", lock: false });

  // 2) Split same-ID conflict on NVK|16 (MAI XUÂN PHÚC vs LÊ THỊ THẮM)
  const splitRes = srv.handleRpc("/api/admin/split-employee-id", {
    pairs: [{ sourceKey: "NVK|16", targetKey: "NVK|16", previousName: "MAI XUÂN PHÚC", newName: "LÊ THỊ THẮM" }],
  });
  assert.strictEqual(splitRes.ok, true);
  assert.strictEqual(splitRes.splitPairs[0].sourceKey, "NVK|16__MAI_XUAN_PHUC");
  const stAfterSplit = srv.handleRpc("/api/admin/state", {});
  const nvk10 = stAfterSplit.batches.find((b) => b.branch === "NVK" && b.period === "2026-10");
  assert(nvk10.employees.some((e) => e.key === "NVK|16__MAI_XUAN_PHUC"), "2026-10 MAI XUÂN PHÚC must move to NVK|16__MAI_XUAN_PHUC");

  // 3) Add a same-name duplicate pair (NVK|116 vs NVK|16) and split them -> scan-merge-candidates must skip them
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-09",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "116", name: "LÊ THỊ THẮM", type: "monthly", hoursPerDay: 12, ftKind: "stay", rate: 14650000, dailyHours: [{ date: "2026-09-05", hours: 12, ot: 0 }] },
    ],
  });
  const scanBefore = srv.handleRpc("/api/admin/scan-merge-candidates", { branch: "NVK" });
  assert(scanBefore.candidates.some((c) => c.items.some((x) => x.key === "NVK|116")), "Before split, scan finds duplicate-name pair");
  srv.handleRpc("/api/admin/split-employee-id", {
    pairs: [{ sourceKey: "NVK|116", targetKey: "NVK|16", previousName: "LÊ THỊ THẮM", newName: "LÊ THỊ THẮM" }],
  });
  const scanAfter = srv.handleRpc("/api/admin/scan-merge-candidates", { branch: "NVK" });
  assert.strictEqual(scanAfter.candidates.some((c) => c.items.some((x) => x.key === "NVK|116")), false, "After split, scan-merge-candidates must skip split pair");
});

test("Req 14: WB2 dynamic header mapping handles 21-col/23-col T7 layouts, banner stdDays & hours_f col F", async () => {
  const idx = loadIndexSandbox();
  // Build a minimal WB2 workbook with:
  // - BL KHU TRONG (21 cols A..U, banner Ngày công chuẩn=29, no Ngày công chuẩn col, Thực nhận at col 18)
  // - BL KHU NGOÀI (23 cols A..W, with Số giờ đi trễ col 10, Trừ đi trễ col 18, Trừ chuyên cần col 19, Thực nhận col 20)
  // - Individual sheet Bao Công with col F = "Số giờ công chốt" (6h/shift) and SUBTOTAL(9,$F6:$F7)
  const sheets = [
    {
      name: "BL KHU TRONG",
      rows: [
        ["BẢNG LƯƠNG - CN: NGUYỄN VĂN KHỐI"],
        ["Tháng 07 năm 2026"],
        ["", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "Ngày công chuẩn", "", 29],
        ["STT", "ID", "Họ và tên", "Chức vụ", "Lương cơ bản", "Giờ công chuẩn", "Tổng giờ công/tháng", "Ngày công thực tế", "Giờ công lẻ", "Tiền giờ công lẻ", "Phụ Cấp nhà ở", "Chuyên cần", "Phụ cấp tuyển dụng", "Tổng lương", "Bhxh", "Lương giữ/ tháng", "Ứng lương", "Trừ chuyên cần", "Thực nhận", "Ghi chú", "Ký nhận"],
        ["", "", "", "", 8000000, "", "", "", "", 0, 0, 0, 0, 7954023, 0, 0, 3000000, 0, 4954023],
        ["", "A", "KHU TRONG"],
        ["", "A1", "FULL TIME"],
        [1, 64, "HUỲNH BAO CÔNG", "Bếp", 8000000, 12, 12, 1, 0, 0, 0, 0, 0, 7954023, 0, 0, 3000000, 0, 4954023, "0", ""],
      ],
      formulas: [
        [], [], [], [], [], [], [],
        ["", "", "", "", "", "", "'Bao Công'!$C$9"],
      ],
    },
    {
      name: "BL KHU NGOÀI",
      rows: [
        ["BẢNG LƯƠNG - CN: NGUYỄN VĂN KHỐI"],
        ["Tháng 07 năm 2026"],
        ["", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "Ngày công chuẩn", 29],
        ["STT", "ID", "Họ và tên", "Chức vụ", "Lương cơ bản", "Giờ công chuẩn", "Tổng giờ công/tháng", "Ngày công thực tế", "Giờ công lẻ", "Tiền giờ công lẻ", "Số giờ đi trễ/ về sớm", "Phụ Cấp nhà ở", "Chuyên cần", "Phụ cấp tuyển dụng", "Tổng lương", "Bhxh", "Lương giữ/ tháng", "Ứng lương", "Trừ đi trễ/ về sớm", "Trừ chuyên cần", "Thực nhận", "Ghi chú", "Ký nhận"],
        ["", "", "", "", 14150000, "", "", "", "", 0, 0, 0, 1000000, 0, 16125862, 535000, 3000000, 7000000, 64655, 500000, 5026207],
        ["", "B", "KHU NGOÀI"],
        ["", "B1", "FULL TIME"],
        [1, 49, "HUỲNH VĂN KHUYA", "Quản lý", 14150000, 12, 372, 31, 0, 0, 0, 0, 1000000, 0, 16125862, 535000, 3000000, 7000000, 64655, 500000, 5026207, "Lương giữ 2tr", ""],
      ],
      formulas: [[], [], [], [], [], [], [], []],
    },
    {
      name: "Bao Công",
      rows: [
        ["BẢNG CHẤM CÔNG"],
        ["", "", "Tháng", 7, "Năm", 2026],
        [],
        ["Tên nhân viên:", "HUỲNH BAO CÔNG", 64],
        ["Ngày", "Thứ", "Giờ vào", "Giờ ra", "Số giờ công", "Số giờ công chốt", "Ghi chú"],
        [46205, "T5", 0.3333333333, 0.5833333333, 6.02, 6, ""],
        [46205, "T5", 0.7083333333, 0.9583333333, 6.05, 6, ""],
        [],
        ["Tổng cộng:", "", 12],
      ],
      formulas: [
        [], [], [], [], [], [], [], [],
        ["", "", "SUBTOTAL(9,$F6:$F7)"],
      ],
    },
  ];

  // Test DQPayrollDaily directly via parsePayrollSheets
  const res = idx.DQPayrollDaily.parsePayrollSheets(sheets, "NVK", "2026-07", {});
  assert.strictEqual(res.employees.length, 2, "Section rows A/KHU TRONG and B/KHU NGOÀI must be skipped");
  const cong = res.employees.find((e) => e.id === "64");
  const khuya = res.employees.find((e) => e.id === "49");
  assert(cong, "Bao Công must be parsed");
  assert.strictEqual(cong.standardDays, 29, "Banner Ngày công chuẩn=29 must be applied");
  assert.strictEqual(cong.regularHours, 12, "Col F Số giờ công chốt (6+6=12h) must NOT be multiplied by 12");
  assert.strictEqual(cong.advance, 3000000, "21-col Ứng lương must be 3,000,000");
  assert.strictEqual(cong.adjustment, 0, "21-col Thực nhận (4,954,023) must NOT leak into adjustment");
  assert.strictEqual(cong.note, "Vị trí: Bếp", "Literal VLOOKUP '0' note must be stripped");

  assert(khuya, "Khuya must be parsed");
  assert.strictEqual(khuya.standardDays, 29, "23-col banner Ngày công chuẩn=29 must be applied");
  assert.strictEqual(khuya.allowance, 1000000, "23-col Chuyên cần must be 1,000,000");
  assert.strictEqual(khuya.socialInsurance, 535000, "23-col BHXH must be 535,000 (not Tổng lương 16.1M)");
  assert.strictEqual(khuya.heldSalary, 3000000, "23-col Lương giữ must be 3,000,000");
  assert.strictEqual(khuya.advance, 7000000, "23-col Ứng lương must be 7,000,000");
  assert.strictEqual(khuya.adjustment, 564655, "23-col Trừ đi trễ (64,655) + Trừ chuyên cần (500,000) must be 564,655");
});

test("Req 15: 2-mode hours/payroll export, Củi 10% PT / 557k FT-OL tax + config, and daily import splitting", () => {
  const srv = createServerState();
  // 1) Import Củi (CTDM) PT, FT, OL, and 0h FT + summary-only 120h FT (no dailyHours)
  const impCtdm = srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "CTDM",
    period: "2026-12",
    importAttendance: true,
    rows: [
      // FT with 120h summary-only (no dailyHours) -> must split into <= 9h/day across 2026-12-01..14
      { branch: "CTDM", id: "85", name: "ANH DƯƠNG", type: "monthly", hoursPerDay: 9, standardDays: 29, rate: 7000000, regularHours: 120 },
      // OL 12h/day -> fixed 557,000 tax
      { branch: "CTDM", id: "86", name: "CHỊ LIÊN OL", type: "monthly", hoursPerDay: 12, ftKind: "stay", standardDays: 29, rate: 8000000, dailyHours: [{ date: "2026-12-01", hours: 12, ot: 0 }] },
      // PT with 200h * 25,000 = 5,000,000 + 500,000 allowance = 5,500,000 gross -> 10% = 550,000 tax
      { branch: "CTDM", id: "87", name: "PHÚC PT", type: "hourly", rate: 25000, allowance: 500000, dailyHours: [{ date: "2026-12-01", hours: 8, ot: 0 }, { date: "2026-12-02", hours: 8, ot: 0 }] },
      // Inactive 0h FT -> 0 tax
      { branch: "CTDM", id: "88", name: "NGHỈ 0H", type: "monthly", hoursPerDay: 9, standardDays: 29, rate: 7000000, regularHours: 0 },
    ],
  });
  assert.strictEqual(impCtdm.ok, true);

  // Also import NVK (non-Củi) PT & FT -> tax must remain 0
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-12",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "101", name: "NVK FT", type: "monthly", hoursPerDay: 9, standardDays: 29, rate: 7000000, dailyHours: [{ date: "2026-12-01", hours: 9, ot: 0 }] },
      { branch: "NVK", id: "102", name: "NVK PT", type: "hourly", rate: 25000, dailyHours: [{ date: "2026-12-01", hours: 8, ot: 0 }] },
    ],
  });

  const st1 = srv.handleRpc("/api/admin/state", {});
  assert.strictEqual(st1.cuiFtTaxDefault, 557000, "Default Củi FT/OL tax must be 557,000");

  const ctdmBatch = st1.batches.find((b) => b.branch === "CTDM" && b.period === "2026-12");
  const anhDuong = ctdmBatch.employees.find((e) => e.key === "CTDM|85");
  const chiLien = ctdmBatch.employees.find((e) => e.key === "CTDM|86");
  const phucPt = ctdmBatch.employees.find((e) => e.key === "CTDM|87");
  const nghi0h = ctdmBatch.employees.find((e) => e.key === "CTDM|88");

  // Daily splitting check on Anh Dương (120h / 9h cap -> 13 days * 9h + 1 day * 3h = 14 rows)
  assert.strictEqual(anhDuong.rows.length, 14, "120h summary-only FT 9h must split into 14 daily rows");
  assert(anhDuong.rows.every((r) => r.regular <= 9 && r.regular > 0), "Every split day must be <= 9h");
  assert.strictEqual(anhDuong.regular, 120, "Split days must sum to exact 120h");
  assert(anhDuong.rows.every((r) => String(r.shift).includes("Phân bổ từ tổng công")), "Split rows must be labeled Phân bổ từ tổng công");

  // Tax check on Củi
  assert.strictEqual(anhDuong.incomeTax, 557000, "CTDM FT must have 557,000 default tax");
  assert.strictEqual(chiLien.incomeTax, 557000, "CTDM OL must have 557,000 default tax");
  const ptGross = phucPt.base + phucPt.overtime + phucPt.holidayPay + (phucPt.terms?.allowance || 0);
  assert.strictEqual(phucPt.incomeTax, Math.round(ptGross * 0.1), "CTDM PT must have 10% of total gross tax");
  assert.strictEqual(phucPt.estimate, ptGross - phucPt.incomeTax, "CTDM PT estimate must deduct 10% tax");
  assert.strictEqual(nghi0h.incomeTax, 0, "0h inactive Củi FT must have 0 tax");

  // Non-Củi NVK tax must be 0
  const nvkBatch = st1.batches.find((b) => b.branch === "NVK" && b.period === "2026-12");
  assert.strictEqual(nvkBatch.employees.find((e) => e.key === "NVK|101").incomeTax, 0, "NVK FT must have 0 tax");
  assert.strictEqual(nvkBatch.employees.find((e) => e.key === "NVK|102").incomeTax, 0, "NVK PT must have 0 tax");

  // Change Củi FT/OL default tax via /api/admin/cui-tax-config & per-employee override
  const cfgRes = srv.handleRpc("/api/admin/cui-tax-config", { ftTax: 600000 });
  assert.strictEqual(cfgRes.ok, true);
  assert.strictEqual(cfgRes.cuiFtTaxDefault, 600000);
  srv.handleRpc("/api/admin/terms", {
    branch: "CTDM",
    period: "2026-12",
    employeeId: "86",
    confirmed: true,
    terms: { ...chiLien.terms, incomeTaxOverride: 450000 },
  });
  const st2 = srv.handleRpc("/api/admin/state", {});
  const ctdm2 = st2.batches.find((b) => b.branch === "CTDM" && b.period === "2026-12");
  assert.strictEqual(ctdm2.employees.find((e) => e.key === "CTDM|85").incomeTax, 600000, "Updated Củi FT default tax 600k must apply");
  assert.strictEqual(ctdm2.employees.find((e) => e.key === "CTDM|86").incomeTax, 450000, "Per-employee incomeTaxOverride must apply");
  assert.strictEqual(ctdm2.employees.find((e) => e.key === "CTDM|87").incomeTax, Math.round(ptGross * 0.1), "PT Củi stays 10%");

  // 2) 2-mode export verification in Index.html
  const idx = loadIndexSandbox();
  const items = ctdm2.employees.map((e) => ({ b: ctdm2, e }));
  const hoursOnlySheets = idx.dqBuildHoursOnlyWorkbookSheets(items);
  assert.strictEqual(hoursOnlySheets[0].name, "TỔNG HỢP GIỜ CÔNG", "Hours-only workbook must start with TỔNG HỢP GIỜ CÔNG");
  const hrsHdrs = hoursOnlySheets[0].rows[3].map((c) => c?.v ?? c);
  assert(!hrsHdrs.some((h) => /lương|thuế|ứng|khấu trừ|thực nhận/i.test(String(h))), "Hours-only headers must contain ZERO salary/tax/deduction columns");

  const fullSheets = idx.dqBuildDongQueWorkbookSheets(items);
  const blIn = fullSheets.find((s) => s.name === "BL KHU TRONG") || fullSheets.find((s) => s.name === "BL KHU NGOÀI");
  const blHdrs = blIn.rows[3].map((c) => c?.v ?? c);
  assert(blHdrs.includes("Thuế TNCN"), "Full payroll workbook for Củi must include Thuế TNCN column");
});

test("Req 16: Cross-month dailyHours remapping (T11 file -> T12 period) & /api/admin/payroll/split-summary-rows", () => {
  const srv = createServerState();
  // 1) Cross-month import: Củi FT T11.2026 Anh Dương (2026-11-07..21) imported into 2026-12
  const dailyT11 = [
    { date: "2026-11-07", hours: 9 }, { date: "2026-11-08", hours: 9 }, { date: "2026-11-09", hours: 9 },
    { date: "2026-11-10", hours: 9 }, { date: "2026-11-11", hours: 9 }, { date: "2026-11-12", hours: 9 },
    { date: "2026-11-13", hours: 9 }, { date: "2026-11-14", hours: 9 }, { date: "2026-11-15", hours: 9 },
    { date: "2026-11-16", hours: 9 }, { date: "2026-11-17", hours: 0 }, { date: "2026-11-18", hours: 9 },
    { date: "2026-11-19", hours: 9 }, { date: "2026-11-20", hours: 9 }, { date: "2026-11-21", hours: 3 },
  ];
  const imp = srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "CTDM",
    period: "2026-12",
    importAttendance: true,
    rows: [
      { branch: "CTDM", id: "65", name: "Anh Dương", type: "monthly", hoursPerDay: 9, standardDays: 29, rate: 7000000, dailyHours: dailyT11 },
    ],
  });
  assert.strictEqual(imp.ok, true);
  assert.strictEqual(imp.batchRows, 15, "All 15 dailyHours from T11 must remap to 2026-12");

  const st1 = srv.handleRpc("/api/admin/state", {});
  const ctdm12 = st1.batches.find((b) => b.branch === "CTDM" && b.period === "2026-12");
  const duong = ctdm12.employees.find((e) => e.key === "CTDM|65");
  assert.strictEqual(duong.rows.length, 15);
  assert.strictEqual(duong.regular, 120);
  assert.strictEqual(duong.rows[0].date, "2026-12-07");
  assert.strictEqual(duong.rows[10].date, "2026-12-17");
  assert.strictEqual(duong.rows[10].regular, 0);
  assert.strictEqual(duong.rows[14].date, "2026-12-21");
  assert.strictEqual(duong.rows[14].regular, 3);

  // 2) Legacy batch with single 24h 'Tổng công từ bảng lương' row -> split-summary-rows splits it into 9+9+6=24h
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "CTDM",
    period: "2026-10",
    importAttendance: true,
    rows: [
      {
        branch: "CTDM",
        id: "65",
        name: "Anh Dương",
        type: "monthly",
        hoursPerDay: 9,
        standardDays: 29,
        rate: 7000000,
        dailyHours: [{ date: "2026-10-01", hours: 24, shift: "TEAM TRONG · FT 9h · Tổng công từ bảng lương" }],
      },
    ],
  });
  const splitRes = srv.handleRpc("/api/admin/payroll/split-summary-rows", { branch: "CTDM", period: "2026-10" });
  assert.strictEqual(splitRes.ok, true);
  assert.strictEqual(splitRes.splitEmployees, 1);
  assert.strictEqual(splitRes.createdRows, 3);
  const st2 = srv.handleRpc("/api/admin/state", {});
  const ctdm10 = st2.batches.find((b) => b.branch === "CTDM" && b.period === "2026-10");
  const duong10 = ctdm10.employees.find((e) => e.key === "CTDM|65");
  assert.strictEqual(duong10.rows.length, 3);
  assert.strictEqual(duong10.regular, 24);
  assert(duong10.rows.every((r) => r.regular <= 9));
});

test("Req 17: FT 9h 30-min grace rule, /api/admin/payroll/round-hours & sticky modal close bar", () => {
  // 1) Verify Attendance.html contains FT >= ftStd - 0.5 grace rule
  const attHtmlSrc = fs.readFileSync(path.join(ROOT_DIR, "Attendance.html"), "utf8");
  assert(
    attHtmlSrc.includes("effActual >= ftStd - 0.5 && effActual < ftStd"),
    "Attendance.html must auto-grant full 9h for FT when within 30 minutes of ftStd",
  );

  // 2) Verify Index.html modal() injects sticky .dq-modal-closebar with data-close
  assert(
    indexHtml.includes("dq-modal-closebar") && indexHtml.includes("dq-modal-x"),
    "Index.html must include sticky modal close bar CSS & button",
  );

  // 3) Verify /api/admin/payroll/round-hours
  const srv = createServerState();
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-12",
    importAttendance: true,
    rows: [
      {
        branch: "NVK",
        id: "7",
        name: "Bếp FT 9h",
        type: "monthly",
        hoursPerDay: 9,
        standardDays: 29,
        rate: 8500000,
        dailyHours: [
          { date: "2026-12-07", hours: 8.96 },
          { date: "2026-12-08", hours: 8.93 },
          { date: "2026-12-09", hours: 8.5 },
          { date: "2026-12-10", hours: 8.2 },
        ],
      },
      {
        branch: "NVK",
        id: "90",
        name: "Phục vụ PT",
        type: "hourly",
        rate: 25000,
        dailyHours: [{ date: "2026-12-07", hours: 8.87 }],
      },
    ],
  });

  // ft9_grace with scope="ft": rounds 8.96, 8.93, 8.5 -> 9; leaves 8.2 untouched; skips PT 8.87
  const r1 = srv.handleRpc("/api/admin/payroll/round-hours", {
    branch: "NVK",
    period: "2026-12",
    mode: "ft9_grace",
    scope: "ft",
  });
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r1.updatedRows, 3);
  assert.strictEqual(r1.updatedEmployees, 1);

  const st1 = srv.handleRpc("/api/admin/state", {});
  const nvk12 = st1.batches.find((b) => b.branch === "NVK" && b.period === "2026-12");
  const ftEmp = nvk12.employees.find((e) => e.key === "NVK|7");
  const ptEmp = nvk12.employees.find((e) => e.key === "NVK|90");
  assert.strictEqual(ftEmp.rows.find((x) => x.date === "2026-12-07").regular, 9);
  assert.strictEqual(ftEmp.rows.find((x) => x.date === "2026-12-08").regular, 9);
  assert.strictEqual(ftEmp.rows.find((x) => x.date === "2026-12-09").regular, 9);
  assert.strictEqual(ftEmp.rows.find((x) => x.date === "2026-12-10").regular, 8.2);
  assert.strictEqual(ptEmp.rows[0].regular, 8.87);

  // half_nearest with scope="all": rounds 8.2 -> 8, PT 8.87 -> 9
  const r2 = srv.handleRpc("/api/admin/payroll/round-hours", {
    branch: "NVK",
    period: "2026-12",
    mode: "half_nearest",
    scope: "all",
  });
  assert.strictEqual(r2.updatedRows, 2);
  const st2 = srv.handleRpc("/api/admin/state", {});
  const nvk12b = st2.batches.find((b) => b.branch === "NVK" && b.period === "2026-12");
  assert.strictEqual(nvk12b.employees.find((e) => e.key === "NVK|7").rows.find((x) => x.date === "2026-12-10").regular, 8);
  assert.strictEqual(nvk12b.employees.find((e) => e.key === "NVK|90").rows[0].regular, 9);
});

test("Req 18: Củi Lái Thiêu (CLT) Hikvision HTML-XLS Báo Cáo Chi Chép Gốc parsing, branch auto-detect & import", () => {
  const att = loadAttendanceRulesSandbox();
  // 1) Branch normalization across Attendance.html, Index.html, and server.js
  assert.strictEqual(att.dqNormalizeBranch("CUI LT_Cửa1_Bộ Đọc Thẻ đầu vào.1"), "CLT");
  assert.strictEqual(att.dqNormalizeBranch("CUI_LT_Cua1"), "CLT");
  assert.strictEqual(att.dqNormalizeBranch("Củi LT T12.xls"), "CLT");
  assert.strictEqual(att.dqNormalizeBranch("CUI TDM_Cửa1_Bộ Đọc Thẻ đầu vào.1"), "CTDM");
  assert.strictEqual(att.dqNormalizeBranch("CUI RESULT"), "");

  const idx = loadIndexSandbox();
  assert.strictEqual(idx.dqNormalizeBranch("CUI LT_Cửa1_Bộ Đọc Thẻ đầu vào.1"), "CLT");
  assert.strictEqual(idx.dqNormalizeBranch("CUI RESULT"), "");

  // 2) Malformed Hikvision HTML-Excel ("Báo Cáo Chi Chép Gốc"): missing opening <tr> on rows 2..N,
  // leading apostrophe IDs ('3, '5, '20, '76, '185), overnight 00:04:52, 6s duplicate punch, 3 punches, 1 punch
  const sampleHtml = `
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
<head><meta content='application/vnd.ms-excel;charset=UTF-8' http-equiv=Content-type /></head>
<body>
<table border="1" class="Detail1">
<tr><td align="center" colspan=11><b>Báo Cáo Chi Chép Gốc</b></td></tr>
<tr>
<td>ID Người</td><td>Tên</td><td>Bộ phận</td><td>Thời gian</td>
<td>Tình trạng chuyên cần</td><td>Điểm kiểm tra chấm công.</td>
<td>Tên tùy chỉnh</td><td>Nguồn dữ liệu</td><td>Loại xử lý</td><td>Nhiệt độ</td><td>Bất thường</td>
</tr>
</table>
<table border="1" class="Detail2">
<tr>
<td>'3</td><td>THAI</td><td>Tổ Chức Mới</td><td>2026-12-21 16:52:25</td><td>Không có</td><td>CUI LT_Cửa1_Bộ Đọc Thẻ đầu vào.1</td><td>-</td><td>Nhật ký quẹt thẻ</td><td>-</td><td>-</td><td>-</td>
</tr>
<td>'5</td><td>phi long</td><td>Tổ Chức Mới</td><td>2026-12-01 00:04:52</td><td>Không có</td><td>CUI LT_Cửa1_Bộ Đọc Thẻ đầu vào.1</td><td>-</td><td>Nhật ký quẹt thẻ</td><td>-</td><td>-</td><td>-</td>
</tr>
<td>'5</td><td>phi long</td><td>Tổ Chức Mới</td><td>2026-12-01 16:59:19</td><td>Không có</td><td>CUI LT_Cửa1_Bộ Đọc Thẻ đầu vào.1</td><td>-</td><td>Nhật ký quẹt thẻ</td><td>-</td><td>-</td><td>-</td>
</tr>
<td>'5</td><td>phi long</td><td>Tổ Chức Mới</td><td>2026-12-01 23:20:41</td><td>Không có</td><td>CUI LT_Cửa1_Bộ Đọc Thẻ đầu vào.1</td><td>-</td><td>Nhật ký quẹt thẻ</td><td>-</td><td>-</td><td>-</td>
</tr>
<td>'20</td><td>to hien duc</td><td>Tổ Chức Mới</td><td>2026-12-02 18:06:19</td><td>Không có</td><td>CUI LT_Cửa1_Bộ Đọc Thẻ đầu vào.1</td><td>-</td><td>Nhật ký quẹt thẻ</td><td>-</td><td>-</td><td>-</td>
</tr>
<td>'20</td><td>to hien duc</td><td>Tổ Chức Mới</td><td>2026-12-02 18:06:25</td><td>Không có</td><td>CUI LT_Cửa1_Bộ Đọc Thẻ đầu vào.1</td><td>-</td><td>Nhật ký quẹt thẻ</td><td>-</td><td>-</td><td>-</td>
</tr>
<td>'76</td><td>co my</td><td>Tổ Chức Mới</td><td>2026-12-04 08:23:33</td><td>Không có</td><td>CUI LT_Cửa1_Bộ Đọc Thẻ đầu vào.1</td><td>-</td><td>Nhật ký quẹt thẻ</td><td>-</td><td>-</td><td>-</td>
</tr>
<td>'76</td><td>co my</td><td>Tổ Chức Mới</td><td>2026-12-04 12:46:37</td><td>Không có</td><td>CUI LT_Cửa1_Bộ Đọc Thẻ đầu vào.1</td><td>-</td><td>Nhật ký quẹt thẻ</td><td>-</td><td>-</td><td>-</td>
</tr>
<td>'76</td><td>co my</td><td>Tổ Chức Mới</td><td>2026-12-04 23:05:24</td><td>Không có</td><td>CUI LT_Cửa1_Bộ Đọc Thẻ đầu vào.1</td><td>-</td><td>Nhật ký quẹt thẻ</td><td>-</td><td>-</td><td>-</td>
</tr>
<td>'185</td><td>AN</td><td>Tổ Chức Mới</td><td>2026-12-03 18:47:00</td><td>Không có</td><td>CUI LT_Cửa1_Bộ Đọc Thẻ đầu vào.1</td><td>-</td><td>Nhật ký quẹt thẻ</td><td>-</td><td>-</td><td>-</td>
</tr>
</table>
</body></html>`;

  // Even with a generic filename without "CLT" or "Lái Thiêu", checkpoint detects CLT
  const punches = att.extractPunches(sampleHtml, "export_raw.xls");
  assert.strictEqual(punches.length, 10, "Must parse all 10 punches despite missing <tr> tags");
  assert.strictEqual(punches[0].id, "3");
  assert.strictEqual(punches[0].name, "THAI");
  assert.strictEqual(punches[0].checkpoint, "CUI LT_Cửa1_Bộ Đọc Thẻ đầu vào.1");
  assert.strictEqual(punches[1].id, "5");
  assert.strictEqual(punches[9].id, "185");
  assert.strictEqual(punches[9].name, "AN");
  assert.strictEqual(att.detectPayrollBranch(punches, "export_raw.xls"), "CLT");

  // 3) Edge cases: empty HTML, non-table HTML, no Detail2 class, single table with colspan title,
  // mid-table colspan separator (must not drift), NVK empty dept (must NOT become "Củi"), and non-11-col header
  assert.strictEqual(att.extractPunches("", "empty.xls").length, 0);
  assert.strictEqual(att.extractPunches("<html><body>no table</body></html>", "none.xls").length, 0);
  const noDetail2Class = sampleHtml.replace('class="Detail2"', 'class="RawData"');
  assert.strictEqual(att.extractPunches(noDetail2Class, "export.xls").length, 10);

  const singleTableNoClasses = `<table>
<tr><td colspan=11><b>Báo Cáo Chi Chép Gốc</b></td></tr>
<tr><td>ID Người</td><td>Tên</td><td>Bộ phận</td><td>Thời gian</td><td>Tình trạng</td><td>Điểm kiểm tra chấm công.</td><td>Tên tùy chỉnh</td><td>Nguồn</td><td>Loại</td><td>Nhiệt độ</td><td>Bất thường</td></tr>
<tr><td>'3</td><td>THAI</td><td>Tổ Chức Mới</td><td>2026-12-21 16:52:25</td><td>Không có</td><td>CUI LT_Cửa1</td><td>-</td><td>Thẻ</td><td>-</td><td>-</td><td>-</td></tr>
<td>'5</td><td>phi long</td><td>Tổ Chức Mới</td><td>2026-12-01 16:59:19</td><td>Không có</td><td>CUI LT_Cửa1</td><td>-</td><td>Thẻ</td><td>-</td><td>-</td><td>-</td></tr>
</table>`;
  assert.strictEqual(att.extractPunches(singleTableNoClasses, "export.xls").length, 2);

  const midSeparatorHtml = `<table class="Detail1">
<tr><td>ID Người</td><td>Tên</td><td>Bộ phận</td><td>Thời gian</td><td>Tình trạng</td><td>Điểm kiểm tra chấm công.</td><td>Tên tùy chỉnh</td><td>Nguồn</td><td>Loại</td><td>Nhiệt độ</td><td>Bất thường</td></tr>
</table>
<table class="Detail2">
<tr><td>'3</td><td>THAI</td><td>Tổ Chức Mới</td><td>2026-12-21 16:52:25</td><td>Không có</td><td>CUI LT_Cửa1</td><td>-</td><td>Thẻ</td><td>-</td><td>-</td><td>-</td></tr>
<tr><td colspan=11>--- Trang 2 ---</td></tr>
<td>'5</td><td>phi long</td><td>Tổ Chức Mới</td><td>2026-12-01 16:59:19</td><td>Không có</td><td>CUI LT_Cửa1</td><td>-</td><td>Thẻ</td><td>-</td><td>-</td><td>-</td></tr>
</table>`;
  assert.strictEqual(att.extractPunches(midSeparatorHtml, "export.xls").length, 2);

  const nvkEmptyDeptHtml = `<table class="Detail2">
<tr><td>'12</td><td>NGUYEN VAN A</td><td></td><td>2026-12-01 08:00:00</td><td>Không có</td><td>NVK_Cua1</td><td>-</td><td>Thẻ</td><td>-</td><td>-</td><td>-</td></tr>
</table>`;
  const nvkPunches = att.extractPunches(nvkEmptyDeptHtml, "NVK_T12.xls");
  assert.strictEqual(nvkPunches.length, 1);
  assert.strictEqual(nvkPunches[0].dept, "", "Empty Bộ phận in NVK raw-xls must stay empty, not default to Củi");

  const sixColHtml = `<table class="Detail1">
<tr><td>ID Người</td><td>Tên</td><td>Bộ phận</td><td>Thời gian</td><td>Tình trạng</td><td>Điểm kiểm tra chấm công.</td></tr>
</table>
<table class="Detail2">
<tr><td>'5</td><td>phi long</td><td>Tổ Chức Mới</td><td>2026-12-01 16:59:19</td><td>Không có</td><td>CUI LT_Cửa1</td></tr>
</table>`;
  const sixColPunches = att.extractPunches(sixColHtml, "raw6.xls");
  assert.strictEqual(sixColPunches.length, 1);
  assert.strictEqual(att.detectPayrollBranch(sixColPunches, "raw6.xls"), "CLT");

  // 4) Profile matching for known CLT employee (id 5 = phi long PT, id 20 = to hien duc FT 9h,
  // duplicate name 36 minh tri vs 57 minh tri must not cross-match)
  const p5 = att.getPayrollProfile("5", "phi long", punches[1].deptHint);
  assert(p5 && p5.branch === "CLT" && p5.workType === "PT", "ID 5 phi long must match CLT PT profile");
  const p20 = att.getPayrollProfile("20", "to hien duc", punches[4].deptHint);
  assert(p20 && p20.branch === "CLT" && p20.workType === "FT", "ID 20 to hien duc must match CLT FT profile");
  const p36 = att.getPayrollProfile("36", "minh tri", punches[0].deptHint);
  assert(p36 && p36.branch === "CLT" && p36.id === "36", "ID 36 minh tri must match CLT profile");
  assert.strictEqual(att.getPayrollProfile("57", "minh tri", punches[0].deptHint), null, "ID 57 minh tri must NOT inherit ID 36 profile");

  // 5) End-to-end /api/admin/import into 2026-12|CLT
  const srv = createServerState();
  const imp = srv.handleRpc("/api/admin/import", {
    branch: "CLT",
    period: "2026-12",
    replace: true,
    detail: [
      {
        "ID Người": "5",
        Tên: "phi long",
        "Bộ phận": "Tổ Chức Mới",
        Ngày: "01/12/2026",
        "Loại ca": "TEAM NGOÀI - PT theo giờ (17-23)",
        "Giờ vào": "16:59",
        "Giờ ra": "23:20",
        "Giờ thường": 6,
        "Giờ OT": 0.35,
        "Giờ tính công (đã gồm OT)": 6.35,
      },
      {
        "ID Người": "3",
        Tên: "THAI",
        "Bộ phận": "Tổ Chức Mới",
        Ngày: "21/12/2026",
        "Loại ca": "KHÁC/CHƯA XÁC ĐỊNH - linh động (chưa có HS)",
        "Giờ vào": "16:52",
        "Giờ ra": "",
        "Giờ thường": 0,
        "Giờ OT": 0,
        "Giờ tính công (đã gồm OT)": 0,
        "Cảnh báo": "Thiếu giờ ra (chỉ có 1 lượt quẹt)",
      },
    ],
  });
  assert.strictEqual(imp.count, 2);
  const st = srv.handleRpc("/api/admin/state", {});
  const clt12 = st.batches.find((b) => b.branch === "CLT" && b.period === "2026-12");
  assert(clt12, "CLT 2026-12 batch must be stored");
  assert(clt12.employees.some((e) => e.key === "CLT|5" && e.name === "phi long"));
  assert(clt12.employees.some((e) => e.key === "CLT|3" && e.name === "THAI"));

  // 6) File input accept includes .html,.htm on both Index.html and Attendance.html
  assert(attHtml.includes('id="fileInput" type="file" accept=".xls,.xlsx,.csv,.txt,.html,.htm"'));
  assert(indexHtml.includes('id="attendanceUpload" type="file" accept=".xls,.xlsx,.csv,.txt,.html,.htm"'));
});

test("Req 19: OL vs FT strict separation, Single Source of Truth sync, getPayrollProfile name guard & recalc-from-profile", () => {
  // 1) Seed normalization: BASE_PAYROLL_PROFILES in Attendance.html and seed.salaryProfiles in Mã.js
  // must have ZERO stay/12h records labeled as FT
  const attHtmlSrc = fs.readFileSync(path.join(ROOT_DIR, "Attendance.html"), "utf8");
  const maJsSrc = fs.readFileSync(path.join(ROOT_DIR, "Mã.js"), "utf8");
  const baseStart = attHtmlSrc.indexOf("const BASE_PAYROLL_PROFILES = {");
  const baseEnd = attHtmlSrc.indexOf("const PAYROLL_PROFILES =", baseStart);
  const baseBlock = attHtmlSrc.slice(baseStart, baseEnd);
  const badBaseMatches = baseBlock.match(/\{[^{}]*(?:"ftKind"\s*:\s*"stay"|"standardHours"\s*:\s*12)[^{}]*"workType"\s*:\s*"FT"[^{}]*\}/g) || [];
  assert.strictEqual(badBaseMatches.length, 0, "BASE_PAYROLL_PROFILES must have 0 stay/12h records with workType: FT");

  const seedAnchor = maJsSrc.indexOf('"NVK|64": {');
  const seedStart = maJsSrc.lastIndexOf("salaryProfiles: {", seedAnchor);
  const seedEnd = maJsSrc.indexOf("\n    },", seedAnchor);
  const seedBlock = maJsSrc.slice(seedStart, seedEnd);
  const badSeedMatches = seedBlock.match(/\{[^{}]*(?:"ftKind"\s*:\s*"stay"|"hoursPerDay"\s*:\s*12)[^{}]*"employment"\s*:\s*"FT"[^{}]*\}/g) || [];
  assert.strictEqual(badSeedMatches.length, 0, "seed.salaryProfiles in Mã.js must have 0 stay/12h records with employment: FT");

  // 2) Attendance.html getPayrollProfile name-collision guard & mergePayrollProfiles manual protection
  const att = loadAttendanceRulesSandbox();
  const nvkLan = att.getPayrollProfile("2", "VI THỊ LAN", "NVK");
  assert(nvkLan && nvkLan.branch === "NVK" && nvkLan.workType === "OL" && nvkLan.team === "TEAM TRONG", "NVK|2 VI THỊ LAN must resolve to NVK TEAM TRONG OL");
  // Even if activeBranch/hint is CTDM, ID 2 with name "VI THỊ LAN" must NOT match CTDM|2 ("Thế Bảo" TEAM NGOÀI FT 9h)
  const wrongCross = att.getPayrollProfile("2", "VI THỊ LAN", "CTDM");
  assert.strictEqual(wrongCross, null, "ID 2 VI THỊ LAN under CTDM branch hint must NOT match CTDM|2 Thế Bảo");
  const ctdmBao = att.getPayrollProfile("2", "Thế Bảo", "CTDM");
  assert(ctdmBao && ctdmBao.branch === "CTDM" && ctdmBao.team === "TEAM NGOÀI", "CTDM|2 Thế Bảo must match when name matches");

  // mergePayrollProfiles must enforce OL invariant & respectManual=true must not overwrite manual profiles
  att.mergePayrollProfiles([
    { branch: "NVK", id: "2", name: "VI THỊ LAN", team: "inside", workType: "OL", hoursPerDay: 9, manual: true },
  ], "Web", false, false);
  const afterManual = att.getPayrollProfile("2", "VI THỊ LAN", "NVK");
  assert.strictEqual(afterManual.workType, "OL");
  assert.strictEqual(afterManual.standardHours, 12, "OL profile must always normalize standardHours to 12");
  assert.strictEqual(afterManual.ftKind, "stay");
  att.mergePayrollProfiles([
    { branch: "NVK", id: "2", name: "VI THỊ LAN", team: "outside", workType: "FT", hoursPerDay: 9, manual: false },
  ], "Excel", false, true);
  const afterExcel = att.getPayrollProfile("2", "VI THỊ LAN", "NVK");
  assert.strictEqual(afterExcel.team, "TEAM TRONG", "respectManual=true must protect manual Web team");
  assert.strictEqual(afterExcel.workType, "OL", "respectManual=true must protect manual Web OL workType");

  // 3) Backend two-way sync: employee-group -> salaryProfiles + hrProfiles + unlocked terms (locked preserved)
  const srv = createServerState();
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-11",
    importAttendance: true,
    rows: [
      { branch: "NVK", id: "2", name: "VI THI LAN TVU", team: "outside", employment: "FT", type: "monthly", hoursPerDay: 9, standardDays: 28, rate: 7500000, dailyHours: [{ date: "2026-11-01", hours: 9, shift: "TEAM NGOÀI - FT 9h, không OT" }] },
    ],
  });
  srv.handleRpc("/api/admin/publish", { branch: "NVK", period: "2026-11", published: true, confirmed: true });
  srv.handleRpc("/api/admin/lock", { branch: "NVK", period: "2026-11", locked: true, confirmed: true });

  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-12",
    importAttendance: true,
    rows: [
      {
        branch: "NVK",
        id: "2",
        name: "VI THI LAN TVU",
        team: "outside",
        employment: "FT",
        type: "monthly",
        hoursPerDay: 9,
        standardDays: 29,
        rate: 7500000,
        dailyHours: [{ date: "2026-12-01", hours: 9, in: "08:06", out: "22:58", shift: "TEAM NGOÀI - FT 9h, không OT" }],
      },
    ],
  });

  // Update employee-group to inside + OL -> syncs salaryProfiles + unlocked 2026-12 terms, preserves locked 2026-11 terms
  srv.handleRpc("/api/admin/employee-group", { key: "NVK|2", team: "inside", employment: "OL" });
  const stSync = srv.handleRpc("/api/admin/state", {});
  const sp2 = stSync.salaryProfiles.find((p) => p.key === "NVK|2");
  assert.strictEqual(sp2.team, "inside");
  assert.strictEqual(sp2.employment, "OL");
  assert.strictEqual(sp2.positionCode, "OL");
  assert.strictEqual(sp2.ftKind, "stay");
  assert.strictEqual(sp2.hoursPerDay, 12);
  assert.strictEqual(stSync.terms["2026-12|NVK|2"].hoursPerDay, 12, "Unlocked 2026-12 terms must sync to 12h");
  assert.strictEqual(stSync.terms["2026-12|NVK|2"].ftKind, "stay", "Unlocked 2026-12 terms must sync to stay");
  assert.strictEqual(stSync.terms["2026-11|NVK|2"].hoursPerDay, 9, "Locked 2026-11 terms must remain untouched");

  // 4) import-salary-sheet must protect prevIsManual on salaryProfiles & enforce positionCode="OL" when ftKind="stay"
  srv.handleRpc("/api/admin/import-salary-sheet", {
    branch: "NVK",
    period: "2026-12",
    importAttendance: false,
    rows: [
      { branch: "NVK", id: "2", name: "VI THI LAN TVU", team: "outside", employment: "FT", positionCode: "FT", type: "monthly", hoursPerDay: 9, rate: 7500000 },
      { branch: "NVK", id: "32", name: "PHẠM THỊ ÁNH DUNG", team: "inside", employment: "FT", positionCode: "FT", ftKind: "stay", type: "monthly", hoursPerDay: 12, rate: 8000000 },
    ],
  });
  const stAfterImp = srv.handleRpc("/api/admin/state", {});
  const sp2After = stAfterImp.salaryProfiles.find((p) => p.key === "NVK|2");
  assert.strictEqual(sp2After.team, "inside", "import-salary-sheet must preserve manual team on salaryProfiles");
  assert.strictEqual(sp2After.employment, "OL", "import-salary-sheet must preserve manual OL on salaryProfiles");
  const sp32After = stAfterImp.salaryProfiles.find((p) => p.key === "NVK|32");
  assert.strictEqual(sp32After.employment, "OL");
  assert.strictEqual(sp32After.positionCode, "OL", "stay/12h row in import-salary-sheet must never keep positionCode: FT");

  // 5) /api/admin/payroll/recalc-from-profile recalculates unlocked rows from 08:06-22:58 (14.87h) -> 12h OL & TEAM TRONG, rejects locked period
  const recalcRes = srv.handleRpc("/api/admin/payroll/recalc-from-profile", {
    branch: "NVK",
    period: "2026-12",
    employeeId: "2",
    confirmed: true,
  });
  assert.strictEqual(recalcRes.ok, true);
  assert.strictEqual(recalcRes.updatedRows, 1);
  const stRecalc = srv.handleRpc("/api/admin/state", {});
  const nvk12 = stRecalc.batches.find((b) => b.branch === "NVK" && b.period === "2026-12");
  const lanRow = nvk12.employees.find((e) => e.key === "NVK|2").rows[0];
  assert.strictEqual(lanRow.regular, 12, "08:06-22:58 recalculated as OL 12h must give 12h regular");
  assert.strictEqual(lanRow.ot, 0);
  assert(lanRow.shift.includes("TEAM TRONG") && lanRow.shift.includes("Ở lại (OL 12h)"), "Recalculated shift must reflect TEAM TRONG + Ở lại (OL 12h)");

  assert.throws(
    () => srv.handleRpc("/api/admin/payroll/recalc-from-profile", { branch: "NVK", period: "2026-11", employeeId: "2", confirmed: true }),
    /đã chốt/i,
    "Locked period recalc-from-profile must be rejected",
  );

  // 6) Index.html mismatch detector & clean OL labels
  const idxHtmlSrc = fs.readFileSync(path.join(ROOT_DIR, "Index.html"), "utf8");
  const fnMatch = idxHtmlSrc.match(/function dqDetectAttendanceRowMismatch\(row, empProfile\)\s*\{[\s\S]*?\n      \}/);
  assert(fnMatch, "Index.html must define dqDetectAttendanceRowMismatch");
  const fnCtx = {};
  require("vm").runInNewContext(fnMatch[0], fnCtx);
  assert.strictEqual(
    fnCtx.dqDetectAttendanceRowMismatch({ shift: "TEAM NGOÀI - FT 9h, không OT" }, { team: "inside", employment: "OL" }).length,
    2,
    "Must detect both Team mismatch and FT vs OL mismatch",
  );
  assert.strictEqual(
    fnCtx.dqDetectAttendanceRowMismatch({ shift: "TEAM TRONG - Ở lại (OL 12h), không OT" }, { team: "inside", employment: "OL" }).length,
    0,
    "Matching TEAM TRONG + OL 12h must have 0 mismatches",
  );
});

test("Req 20: Uniform workbook ('Cấp Phát' + 'Tổng Hợp' + 'DM Giá') import with đã thu/chưa thu & attendance name-matching", () => {
  // 1) Load DQPayrollDaily from Index.html
  const idxHtml = fs.readFileSync(path.join(ROOT_DIR, "Index.html"), "utf8");
  const mDaily = idxHtml.match(/<script id="dq-payroll-daily-engine">([\s\S]*?)<\/script>/);
  assert(mDaily, "Must find dq-payroll-daily-engine script in Index.html");
  const sandbox = { window: {}, globalThis: {} };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  require("vm").runInNewContext(mDaily[1], sandbox);
  const daily = sandbox.DQPayrollDaily;
  assert(typeof daily.parseAdvanceUniformSheets === "function", "DQPayrollDaily.parseAdvanceUniformSheets must exist");
  assert(typeof daily.matchUniformEmployee === "function", "DQPayrollDaily.matchUniformEmployee must exist");

  // 2) Construct exact workbook sheets from user's uniform file
  const capPhatRows = [
    ["Ngày cấp", "Mã NV", "Họ và tên", "Chi nhánh", "Bộ phận", "Mặt hàng", "Số lượng", "Đơn giá (VNĐ)", "Thành tiền (VNĐ)", "Kỳ lương trừ", "Số tiền trừ kỳ này (VNĐ)", "Còn phải trừ (VNĐ)", "Người cấp", "Nhân viên xác nhận", "Ghi chú"],
    ["12/7/2026", "91", "Thanh Quý", "NVK", "Tiến Than", "Áo Đồng Phục", 2, 125000, 250000, "", 250000, 0, "", "", ""],
    ["12/7/2026", "91", "Thanh Quý", "NVK", "Tiến Than", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/7/2026", "88", "Mỹ Nhi", "NVK", "Phục Vụ", "Áo Đồng Phục", 2, 125000, 250000, "", 250000, 0, "", "", ""],
    ["12/7/2026", "88", "Mỹ Nhi", "NVK", "Phục Vụ", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/7/2026", "48", "Thanh nhân", "NVK", "Phục Vụ", "Áo Đồng Phục", 2, 125000, 250000, "", 250000, 0, "", "", ""],
    ["12/7/2026", "48", "Thanh nhân", "NVK", "Phục Vụ", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/7/2026", "77", "Hoàng Sơn", "NVK", "Phục Vụ", "Áo Đồng Phục", 2, 125000, 250000, "", 250000, 0, "", "", ""],
    ["12/7/2026", "77", "Hoàng Sơn", "NVK", "Phục Vụ", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/7/2026", "82", "Cẩm Tú", "NVK", "Phục Vụ", "Áo Đồng Phục", 2, 125000, 250000, "", 250000, 0, "", "", ""],
    ["12/7/2026", "82", "Cẩm Tú", "NVK", "Phục Vụ", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/7/2026", "84", "Quỳnh Trâm", "NVK", "Tiếp Thực", "Áo Đồng Phục", 2, 125000, 250000, "", 250000, 0, "", "", ""],
    ["12/7/2026", "84", "Quỳnh Trâm", "NVK", "Tiếp Thực", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/7/2026", "62", "Yến Nhi", "NVK", "Bar", "Áo Đồng Phục", 2, 125000, 250000, "", 250000, 0, "", "", ""],
    ["12/7/2026", "62", "Yến Nhi", "NVK", "Bar", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/7/2026", "90", "Bích Vân", "NVK", "Tiếp Thực", "Áo Đồng Phục", 2, 125000, 250000, "", 250000, 0, "", "", ""],
    ["12/7/2026", "90", "Bích Vân", "NVK", "Tiếp Thực", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/7/2026", "89", "Anh Đào", "NVK", "Lễ Tân", "Áo Đồng Phục", 2, 125000, 250000, "", 250000, 0, "", "", ""],
    ["12/7/2026", "89", "Anh Đào", "NVK", "Lễ Tân", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/7/2026", "MD", "Minh Đức", "NVK", "Tiếp Thực", "Áo Đồng Phục", 2, 125000, 250000, "", 250000, 0, "", "", ""],
    ["12/7/2026", "MD", "Minh Đức", "NVK", "Tiếp Thực", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/7/2026", "80", "Kiều Vy", "NVK", "Tiếp Thực", "Áo Đồng Phục", 2, 125000, 250000, "", 250000, 0, "", "", ""],
    ["12/7/2026", "80", "Kiều Vy", "NVK", "Tiếp Thực", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/7/2026", "81", "Thị Thu", "NVK", "Tiếp Thực", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/7/2026", "50", "Khánh Tiên", "NVK", "Phục Vụ", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/7/2026", "70", "Gia Hy", "NVK", "Phục Vụ", "Áo Đồng Phục", 2, 125000, 250000, "", 250000, 0, "", "", ""],
    ["12/7/2026", "70", "Gia Hy", "NVK", "Phục Vụ", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/7/2026", "78", "Anh Khang", "NVK", "Phục Vụ", "Áo Đồng Phục", 2, 125000, 250000, "", 250000, 0, "", "", ""],
    ["12/7/2026", "78", "Anh Khang", "NVK", "Phục Vụ", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/7/2026", "LVT", "LVT", "LVT", "", "Tạp dề", 9, 60000, 540000, "", 540000, 0, "", "", ""],
    ["12/7/2026", "17", "Công Quyền", "NVK", "Phục Vụ", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/7/2026", "28", "Yến Linh", "NVK", "Bar", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/7/2026", "8", "Xuân Định", "NVK", "Phục Vụ", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/13/2026", "93", "Uyên Vy", "NVK", "Lễ Tân", "Áo Đồng Phục", 2, 125000, 250000, "", 250000, 0, "", "", ""],
    ["12/13/2026", "93", "Uyên Vy", "NVK", "Lễ Tân", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/15/2026", "thanhtu", "Thanh Tú", "LVT", "Phục Vụ", "Áo Đồng Phục", 2, 125000, 250000, "", 250000, 0, "", "", ""],
    ["12/15/2026", "thanhtu", "Thanh Tú", "LVT", "Phục Vụ", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
    ["12/17/2026", "gianghi", "Gia Nghi", "LVT", "Phục Vụ", "Áo Đồng Phục", 2, 125000, 250000, "", 250000, 0, "", "", ""],
    ["12/17/2026", "thiloan", "Thị Loan", "LVT", "Phục Vụ", "Áo Đồng Phục", 2, 125000, 250000, "", 250000, 0, "", "", ""],
    ["12/17/2026", "hanni", "hân Ni", "LVT", "Phục Vụ", "Áo Đồng Phục", 2, 125000, 250000, "", 250000, 0, "", "", ""],
    ["12/17/2026", "hanni", "hân Ni", "LVT", "Phục Vụ", "Tạp dề", 1, 60000, 60000, "", 60000, 0, "", "", ""],
  ];
  const tongHopRows = [
    ["TỔNG HỢP ĐỒNG PHỤC"],
    [],
    ["Tổng giá trị đã cấp phát", 6300000],
    [], [], [], [], [],
    ["Mã NV", "Họ và tên", "Tổng cấp phát", "Tổng trừ kỳ này", "Còn phải trừ", "Ghi chú thu/ chưa thu", "tài khoản/ tiền mặt"],
    ["91", "Thanh Quý", 310000, 310000, 0, "đã thu", "tài khoản"],
    ["88", "Mỹ Nhi", 310000, 310000, 0, "chưa thu", ""],
    ["48", "Thanh nhân", 310000, 310000, 0, "chưa thu", ""],
    ["77", "Hoàng Sơn", 310000, 310000, 0, "chưa thu", ""],
    ["82", "Cẩm Tú", 310000, 310000, 0, "đã thu", "tiền mặt"],
    ["84", "Quỳnh Trâm", 310000, 310000, 0, "đã thu", "tiền mặt"],
    ["62", "Yến Nhi", 310000, 310000, 0, "đã thu", "tiền mặt"],
    ["90", "Bích Vân", 310000, 310000, 0, "chưa thu", ""],
    ["89", "Anh Đào", 310000, 310000, 0, "chưa thu", ""],
    ["80", "Kiều Vy", 310000, 310000, 0, "đã thu", "tiền mặt"],
    ["81", "Thị Thu", 60000, 60000, 0, "chưa thu", ""],
    ["50", "Khánh Tiên", 60000, 60000, 0, "chưa thu", ""],
    ["70", "Gia Hy", 310000, 310000, 0, "chưa thu", ""],
    ["78", "Anh Khang", 310000, 310000, 0, "đã thu", "tiền mặt"],
    ["17", "Công Quyền", 60000, 60000, 0, "đã thu", "tiền mặt"],
    ["28", "Yến Linh", 60000, 60000, 0, "chưa thu", ""],
    ["8", "Xuân Định", 60000, 60000, 0, "chưa thu", ""],
    ["LVT", "LVT", 540000, 540000, 0, "chưa thu", ""],
    ["MD", "Minh Đức", 310000, 310000, 0, "chưa thu", ""],
    ["88", "Mỹ Nhi", 310000, 310000, 0, "chưa thu", ""],
    ["93", "Uyên Vy", 310000, 310000, 0, "chưa thu", ""],
    ["thanhtu", "Thanh Tú", 310000, 310000, 0, "chưa thu", ""],
    ["gianghi", "Gia Nghi", 250000, 250000, 0, "chưa thu", ""],
    ["thiloan", "Thị Loan", 250000, 250000, 0, "chưa thu", ""],
    ["hanni", "hân Ni", 310000, 310000, 0, "chưa thu", ""],
  ];
  const dmGiaRows = [
    ["Mặt hàng", "Đơn giá"],
    ["Áo đồng phục", 125000],
    ["Tạp dề", 60000],
  ];

  const parsed = daily.parseAdvanceUniformSheets(
    [
      { name: "Cấp Phát", rows: capPhatRows },
      { name: "DM Giá", rows: dmGiaRows },
      { name: "Tổng Hợp", rows: tongHopRows },
    ],
    "NVK",
    "2026-12",
  );

  assert.strictEqual(parsed.format, "cap_phat");
  assert.strictEqual(parsed.uniforms.length, 24, "Must aggregate 40 rows into 24 unique entries (no Mỹ Nhi duplicate)");
  const collectedRows = parsed.uniforms.filter((u) => !u.skip && u.collected);
  const uncollectedRows = parsed.uniforms.filter((u) => !u.skip && !u.collected);
  const skippedRows = parsed.uniforms.filter((u) => u.skip);
  assert.strictEqual(collectedRows.length, 7, "7 employees marked 'đã thu'");
  assert.strictEqual(uncollectedRows.length, 16, "16 employees marked 'chưa thu'");
  assert.strictEqual(skippedRows.length, 1, "1 branch transfer row (LVT|LVT) auto-skipped");
  assert.strictEqual(
    collectedRows.reduce((s, u) => s + u.amount, 0),
    1920000,
    "Collected total must be 1,920,000đ",
  );
  assert.strictEqual(
    uncollectedRows.reduce((s, u) => s + u.amount, 0),
    3840000,
    "Uncollected deduction total must be 3,840,000đ",
  );
  const myNhiEntries = parsed.uniforms.filter((u) => u.employeeId === "88");
  assert.strictEqual(myNhiEntries.length, 1, "Mỹ Nhi must not be duplicated from Tổng Hợp");
  assert.strictEqual(myNhiEntries[0].amount, 310000);
  const thanhQuy = parsed.uniforms.find((u) => u.employeeId === "91");
  assert.strictEqual(thanhQuy.collected, true);
  assert.strictEqual(thanhQuy.paymentMethod, "tài khoản");
  assert.strictEqual(thanhQuy.date, "2026-12-07");
  const uyenVy = parsed.uniforms.find((u) => u.employeeId === "93");
  assert.strictEqual(uyenVy.date, "2026-12-13");

  // 3) End-to-end backend import-batch with attendance name-matching & deduction effect
  const srv = require("./server");
  srv.handleRpc("/api/reset-mock", {});
  srv.handleRpc("/api/admin/import", {
    branch: "NVK",
    period: "2026-12",
    detail: [
      { id: "91", name: "Thanh Quý", date: "2026-12-07", regular: 8, ot: 0 },
      { id: "88", name: "Mỹ Nhi", date: "2026-12-07", regular: 8, ot: 0 },
      { id: "66", name: "Lê Minh Đức TT", date: "2026-12-07", regular: 8, ot: 0 },
    ],
  });
  srv.handleRpc("/api/admin/import", {
    branch: "LVT",
    period: "2026-12",
    detail: [
      { id: "12", name: "Nguyễn Thị Thanh Tú", date: "2026-12-15", regular: 8, ot: 0 },
      { id: "15", name: "Võ Gia Nghi", date: "2026-12-17", regular: 8, ot: 0 },
      { id: "18", name: "Trần Thị Loan", date: "2026-12-17", regular: 8, ot: 0 },
      { id: "21", name: "Nguyễn Hân Ni", date: "2026-12-17", regular: 8, ot: 0 },
    ],
  });
  for (const [br, id] of [["NVK", "91"], ["NVK", "88"], ["NVK", "66"], ["LVT", "12"]]) {
    srv.handleRpc("/api/admin/terms", {
      branch: br,
      period: "2026-12",
      employeeId: id,
      terms: { type: "hourly", rate: 30000, allowance: 0, advance: 0, adjustment: 0 },
    });
  }

  const impRes = srv.handleRpc("/api/admin/deductions/import-batch", {
    branch: "NVK",
    period: "2026-12",
    allowSkipUnmatched: true,
    uniforms: parsed.uniforms,
  });
  assert.strictEqual(impRes.ok, true);
  assert.strictEqual(impRes.collectedCount, 7, "7 collected employees must NOT be deducted");
  assert.strictEqual(impRes.count, 16, "16 uncollected employees must create 16 uniform deductions");
  assert.strictEqual(impRes.matchedByNameCount, 5, "MD, thanhtu, gianghi, thiloan, hanni must match by name (5)");
  assert.strictEqual(impRes.skippedCount, 1, "LVT|LVT transfer row must be skipped");

  const dedKeys = new Map(impRes.items.map((x) => [x.employeeKey, x.amount]));
  assert.strictEqual(dedKeys.get("NVK|91"), undefined, "Thanh Quý (đã thu) must have NO deduction");
  assert.strictEqual(dedKeys.get("NVK|88"), 310000, "Mỹ Nhi (chưa thu) must be deducted 310,000đ");
  assert.strictEqual(dedKeys.get("NVK|66"), 310000, "Minh Đức (MD) must map to NVK|66 and deduct 310,000đ");
  assert.strictEqual(dedKeys.get("LVT|12"), 310000, "Thanh Tú (thanhtu) must map to LVT|12 and deduct 310,000đ");
  assert.strictEqual(dedKeys.get("LVT|15"), 250000, "Gia Nghi (gianghi) must map to LVT|15 and deduct 250,000đ");
  assert.strictEqual(dedKeys.get("LVT|18"), 250000, "Thị Loan (thiloan) must map to LVT|18 and deduct 250,000đ");
  assert.strictEqual(dedKeys.get("LVT|21"), 310000, "hân Ni (hanni) must map to LVT|21 and deduct 310,000đ");

  // 4) Re-importing the exact same uniform file must NOT double-deduct
  const reImp = srv.handleRpc("/api/admin/deductions/import-batch", {
    branch: "NVK",
    period: "2026-12",
    allowSkipUnmatched: true,
    uniforms: parsed.uniforms,
  });
  assert.strictEqual(reImp.ok, true);
  assert.strictEqual(reImp.count, 0, "Re-importing identical uniform batch must create 0 duplicate deductions");
  assert.strictEqual(reImp.collectedCount, 0, "Re-importing identical collected entries must not duplicate ledger");
  assert.strictEqual(reImp.duplicateCount, 23, "All 23 prior uniform rows (16 chưa thu + 7 đã thu) must be flagged as duplicates");
});

test("Req 21: Uniform edge cases (surname Tống, Đôi giày/đối chiếu, Kiểm áo+Tổng Hợp, mixed exchange+issue, multi-word dept) & direct Mã.js VM parity", () => {
  const mDaily = indexHtml.match(/<script id="dq-payroll-daily-engine">([\s\S]*?)<\/script>/);
  assert(mDaily, "Must find dq-payroll-daily-engine script in Index.html");
  const sandbox = { window: {}, globalThis: {} };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(mDaily[1], sandbox);
  const daily = sandbox.DQPayrollDaily;

  // Edge 1: Vietnamese surname "Tống" must NOT be dropped & "Đôi giày bảo hộ" / "chờ đối chiếu" must NOT be treated as free exchange
  const edgeParsed = daily.parseAdvanceUniformSheets([
    {
      name: "Cấp Phát",
      rows: [
        ["Ngày cấp","Mã NV","Họ và tên","Chi nhánh","Bộ phận","Mặt hàng","Số lượng","Đơn giá (VNĐ)","Thành tiền (VNĐ)","Kỳ lương trừ","Số tiền trừ kỳ này (VNĐ)","Còn phải trừ (VNĐ)","Người cấp","Nhân viên xác nhận","Ghi chú"],
        ["12/7/2026","","Tống Minh Quân","NVK","Phục Vụ","Áo Đồng Phục",2,125000,250000,"",250000,0,"","",""],
        ["12/7/2026","99","Nguyễn An","NVK","Phục Vụ","Đôi giày bảo hộ",1,100000,100000,"",100000,0,"","","chờ đối chiếu"],
        ["12/7/2026","70","Gia Hy","NVK","Phục Vụ","Đổi Áo Đồng Phục",1,0,0,"",0,0,"","","đổi size"],
        ["12/7/2026","70","Gia Hy","NVK","Phục Vụ","Tạp dề",1,60000,60000,"",60000,0,"","",""],
      ],
    },
    {
      name: "Tổng Hợp",
      rows: [
        ["Mã NV","Họ và tên","Tổng cấp phát","Tổng trừ kỳ này","Còn phải trừ","Ghi chú thu/ chưa thu","tài khoản/ tiền mặt"],
        ["","Tống Minh Quân",250000,250000,0,"chưa thu",""],
        ["99","Nguyễn An",100000,100000,0,"chưa thu",""],
        ["70","Gia Hy",60000,60000,0,"chưa thu",""],
      ],
    },
  ], "NVK", "2026-12");
  assert.strictEqual(edgeParsed.uniforms.length, 3, "Tống Minh Quân, Nguyễn An, Gia Hy must all be parsed");
  const uTong = edgeParsed.uniforms.find((u) => u.employeeName === "Tống Minh Quân");
  const uAn = edgeParsed.uniforms.find((u) => u.employeeId === "99");
  const uHy = edgeParsed.uniforms.find((u) => u.employeeId === "70");
  assert(uTong && uTong.amount === 250000, "Surname Tống must not be dropped as summary row");
  assert(uAn && uAn.actionType === "issue" && uAn.amount === 100000, "Đôi giày bảo hộ + chờ đối chiếu must remain paid issue");
  assert(uHy && uHy.actionType === "issue" && uHy.amount === 60000 && uHy.aprons === 1, "Exchange row + paid apron row must resolve to issue 60,000đ");

  // Edge 2: "Kiểm áo đồng phục" + "Tổng Hợp" (without "Cấp Phát") must fall back to "Tổng Hợp"
  const sumOnly = daily.parseAdvanceUniformSheets([
    { name: "Kiểm áo đồng phục", rows: [["STT","Đối tượng","Size"],[1,"Nam","XL"]] },
    {
      name: "Tổng Hợp",
      rows: [
        ["Mã NV","Họ và tên","Tổng cấp phát","Tổng trừ kỳ này","Còn phải trừ","Ghi chú thu/ chưa thu","tài khoản/ tiền mặt"],
        ["91","Thanh Quý",310000,310000,0,"đã thu","tài khoản"],
        ["88","Mỹ Nhi",310000,310000,0,"chưa thu",""],
      ],
    },
  ], "NVK", "2026-12");
  assert.strictEqual(sumOnly.uniforms.length, 2, "Must parse Tổng Hợp when Cấp Phát is absent even if Kiểm áo đồng phục exists");
  assert.strictEqual(sumOnly.uniforms.find((u) => u.employeeId === "91").collected, true);
  assert.strictEqual(sumOnly.uniforms.find((u) => u.employeeId === "88").collected, false);

  // Edge 3: Multi-word department suffix in attendance name ("Đức Tiếp Thực" matches "Minh Đức")
  const mMultiDept = daily.matchUniformEmployee(
    { branch: "NVK", employeeId: "MD", employeeName: "Minh Đức" },
    [{ key: "NVK|66", branch: "NVK", id: "66", name: "Đức Tiếp Thực", inAttendance: true }],
  );
  assert.strictEqual(mMultiDept.matched, true, "Minh Đức must match Đức Tiếp Thực");
  assert.strictEqual(mMultiDept.candidate.key, "NVK|66");

  // Edge 4: Direct Mã.js GAS mock VM runtime verification of /api/admin/deductions/import-batch + calculate()
  const crypto = require("crypto");
  const props = new Map();
  const cache = new Map();
  const books = new Map();
  let bSeq = 1;
  const makeSheet = (name) => {
    let grid = [[""]];
    return {
      getSheetId: () => 1,
      getName: () => name,
      setName: (n) => { name = n; },
      isSheetHidden: () => false,
      hideSheet: () => {},
      getLastRow: () => grid.length,
      getLastColumn: () => grid.reduce((m, r) => Math.max(m, r.length), 0),
      getFrozenRows: () => 1,
      getDataRange: () => ({ getValues: () => grid.map((r) => r.slice()) }),
      getMaxRows: () => Math.max(grid.length, 100),
      insertRowsAfter: (_a, c) => { for (let i = 0; i < c; i++) grid.push(["", ""]); },
      clearContents: () => { grid = [[""]]; },
      getRange: (r, c, nr = 1, nc = 1) => ({
        getValues: () => {
          const out = [];
          for (let i = 0; i < nr; i++) {
            const row = [];
            for (let j = 0; j < nc; j++) row.push((grid[r - 1 + i] && grid[r - 1 + i][c - 1 + j]) ?? "");
            out.push(row);
          }
          return out;
        },
        setValues: (vals) => {
          for (let i = 0; i < vals.length; i++) {
            while (grid.length <= r - 1 + i) grid.push([]);
            for (let j = 0; j < vals[i].length; j++) grid[r - 1 + i][c - 1 + j] = vals[i][j];
          }
        },
        setValue: (v) => {
          while (grid.length <= r - 1) grid.push([]);
          grid[r - 1][c - 1] = v;
        },
      }),
    };
  };
  const makeBook = (title) => {
    const id = "vm-book-" + bSeq++;
    const shList = [makeSheet("Sheet1")];
    const bk = {
      getId: () => id,
      getName: () => title,
      getSheets: () => shList.slice(),
      getSheetByName: (n) => shList.find((s) => s.getName() === n) || null,
      insertSheet: (n) => { const s = makeSheet(n); shList.push(s); return s; },
    };
    books.set(id, bk);
    return bk;
  };
  const gasCtx = {
    console, Math, Date, Number, String, Boolean, Array, Object, Map, Set, RegExp, Error, TypeError, JSON, Promise,
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props.get(k) ?? null, setProperty: (k, v) => props.set(k, String(v)), deleteProperty: (k) => props.delete(k) }) },
    CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) ?? null, put: (k, v) => cache.set(k, String(v)), remove: (k) => cache.delete(k), putAll: (o) => Object.keys(o).forEach((k) => cache.set(k, String(o[k]))), getAll: () => ({}) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {}, hasLock: () => true }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: "SHA_256" },
      Charset: { UTF_8: "UTF_8" },
      computeDigest: (_a, s) => Array.from(crypto.createHash("sha256").update(String(s), "utf8").digest()),
      getUuid: () => crypto.randomUUID(),
      base64Encode: (s) => Buffer.from(String(s), "utf8").toString("base64"),
      base64Decode: (s) => Buffer.from(String(s), "base64"),
      newBlob: (b) => ({ getDataAsString: () => Buffer.from(b).toString("utf8") }),
    },
    SpreadsheetApp: { create: (t) => makeBook(t), openById: (id) => books.get(id) || null, flush: () => {} },
    DriveApp: { getFilesByName: () => ({ hasNext: () => false }) },
    Session: { getActiveUser: () => ({ getEmail: () => "trungdf555@gmail.com" }), getEffectiveUser: () => ({ getEmail: () => "trungdf555@gmail.com" }) },
    ScriptApp: { getScriptId: () => "dq-vm-test", getService: () => ({ getUrl: () => "https://script.google.com/macros/s/test/exec" }), getProjectTriggers: () => [] },
    HtmlService: { createHtmlOutputFromFile: () => ({ setTitle: () => ({ addMetaTag: () => ({ setXFrameOptionsMode: () => ({}) }) }) }), createTemplateFromFile: () => ({ getRawContent: () => "" }), XFrameOptionsMode: { ALLOWALL: "ALLOWALL" } },
    ContentService: { createTextOutput: (t) => ({ setMimeType: () => t }), MimeType: { JSON: "JSON" } },
  };
  vm.createContext(gasCtx);
  vm.runInContext(maSrc + "\nthis.__DQWEB = DQWEB;", gasCtx);
  const dqweb = gasCtx.__DQWEB;
  const callMa = (action, payload, token = "") => dqweb.call(action, payload, token);

  // Bootstrap & login as owner in Mã.js
  const salt = crypto.createHash("sha256").update("salt:p1").digest("hex");
  const proof = crypto.createHash("sha256").update("proof:p1:" + salt).digest("hex");
  callMa("/api/setup", {
    id: "owner1",
    name: "Minh Trung",
    credential: { salt, iterations: 600000, proof },
  });
  const ch = callMa("/api/challenge", { id: "owner1" });
  const tok = callMa("/api/login", { id: "owner1", proof: crypto.createHash("sha256").update("proof:p1:" + ch.salt).digest("hex") }).token;
  assert(tok, "Mã.js owner login must return token");

  // Import attendance & set hourly terms (20h * 30,000 = 600,000đ base)
  callMa("/api/admin/import", {
    version: 1,
    source: "dongque-chamcong",
    branch: "NVK",
    period: "2026-12",
    replace: true,
    detail: [
      { "ID Người": "91", "Tên": "Thanh Quý", "Ngày": "07/12/2026", "Giờ thường": 20, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 20 },
      { "ID Người": "88", "Tên": "Mỹ Nhi", "Ngày": "07/12/2026", "Giờ thường": 20, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 20 },
      { "ID Người": "66", "Tên": "Đức Tiếp Thực", "Ngày": "07/12/2026", "Giờ thường": 20, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 20 },
      { "ID Người": "99", "Tên": "Nguyễn An", "Ngày": "07/12/2026", "Giờ thường": 20, "Giờ OT": 0, "Giờ tính công (đã gồm OT)": 20 },
    ],
  }, tok);
  for (const id of ["91", "88", "66", "99"]) {
    callMa("/api/admin/terms", {
      branch: "NVK",
      period: "2026-12",
      employeeId: id,
      terms: {
        type: "hourly",
        rate: 30000,
        hoursPerDay: 9,
        otRate: null,
        allowance: 0,
        advance: 0,
        adjustment: 0,
      },
    }, tok);
  }

  // Import uniforms directly into Mã.js
  const maBatch = callMa("/api/admin/deductions/import-batch", {
    branch: "NVK",
    period: "2026-12",
    allowSkipUnmatched: true,
    uniforms: [
      { branch: "NVK", employeeId: "91", employeeName: "Thanh Quý", shirts: 2, aprons: 1, amount: 310000, date: "2026-12-07", collected: true, statusText: "đã thu", paymentMethod: "tài khoản" },
      { branch: "NVK", employeeId: "88", employeeName: "Mỹ Nhi", shirts: 2, aprons: 1, amount: 310000, date: "2026-12-07", collected: false, statusText: "chưa thu" },
      { branch: "NVK", employeeId: "MD", employeeName: "Minh Đức", shirts: 2, aprons: 1, amount: 310000, date: "2026-12-07", collected: false, statusText: "chưa thu" },
      { branch: "NVK", employeeId: "99", employeeName: "Nguyễn An", shirts: 0, aprons: 0, otherItems: ["1 Đôi giày bảo hộ"], amount: 100000, date: "2026-12-07", collected: false, statusText: "chưa thu", note: "chờ đối chiếu" },
      { branch: "LVT", employeeId: "LVT", employeeName: "LVT", shirts: 0, aprons: 9, amount: 540000, date: "2026-12-07" },
    ],
  }, tok);
  assert.strictEqual(maBatch.ok, true, "Mã.js import-batch must succeed");
  assert.strictEqual(maBatch.collectedCount, 1, "Mã.js: 1 đã thu");
  assert.strictEqual(maBatch.count, 3, "Mã.js: 3 chưa thu deductions created");
  assert.strictEqual(maBatch.matchedByNameCount, 1, "Mã.js: MD -> NVK|66 Đức Tiếp Thực matched by name");

  // Verify calculate() net pay impact in Mã.js /api/admin/state
  const stRes = callMa("/api/admin/state", {}, tok);
  const emps = stRes.batches.find((b) => b.branch === "NVK" && b.period === "2026-12").employees;
  const byKey = new Map(emps.map((e) => [e.key, e]));
  assert.strictEqual(byKey.get("NVK|91").estimate, 600000, "Mã.js calculate(): Thanh Quý (đã thu) must have 0đ deducted (estimate = 600,000đ)");
  assert.strictEqual(byKey.get("NVK|88").estimate, 290000, "Mã.js calculate(): Mỹ Nhi (chưa thu) must deduct 310,000đ (600k - 310k = 290k)");
  assert.strictEqual(byKey.get("NVK|66").estimate, 290000, "Mã.js calculate(): Minh Đức -> NVK|66 must deduct 310,000đ (290k)");
  assert.strictEqual(byKey.get("NVK|99").estimate, 500000, "Mã.js calculate(): Nguyễn An (note 'chờ đối chiếu') must NOT be zeroed as exchange (600k - 100k = 500k)");

  // Re-import identical batch in Mã.js -> 0 duplicates created
  const maReImp = callMa("/api/admin/deductions/import-batch", {
    branch: "NVK",
    period: "2026-12",
    allowSkipUnmatched: true,
    uniforms: [
      { branch: "NVK", employeeId: "91", employeeName: "Thanh Quý", shirts: 2, aprons: 1, amount: 310000, date: "2026-12-07", collected: true, statusText: "đã thu", paymentMethod: "tài khoản" },
      { branch: "NVK", employeeId: "88", employeeName: "Mỹ Nhi", shirts: 2, aprons: 1, amount: 310000, date: "2026-12-07", collected: false, statusText: "chưa thu" },
    ],
  }, tok);
  assert.strictEqual(maReImp.ok, true);
  assert.strictEqual(maReImp.count, 0, "Mã.js re-import must not double-deduct");
  assert.strictEqual(maReImp.duplicateCount, 2, "Mã.js re-import must report 2 duplicates skipped");
});

test("Req 22: General split-shift analyzer, 3/2-punch -3h rules, nickname/alias matching, multi-punch persistence, recalc-from-profile & 2-row Excel export", () => {
  const crypto = require("crypto");
  const att = loadAttendanceRulesSandbox();

  // Route #id selectors to the shared elMap used by getElementById
  att.document.querySelector = (sel) =>
    typeof sel === "string" && sel.startsWith("#")
      ? att.document.getElementById(sel.slice(1))
      : makeFakeElement();

  // 1) Set default UI control values in Attendance.html sandbox and compute real punch scenarios
  const setVal = (id, val, prop = "value") => {
    att.document.getElementById(id)[prop] = val;
  };
  setVal("cutoff", "4");
  setVal("dupMin", "2");
  setVal("dailyLateGrace", "15");
  setVal("longShiftThreshold", "11.5");
  setVal("longShiftRound", true, "checked");
  setVal("payrollBranch", "AUTO");
  setVal("attendanceMonth", "");
  setVal("penaltyExemptIds", "");

  const mkP = (id, name, dept, ymd, hms) => {
    const [y, m, d] = ymd.split("-").map(Number);
    const [hh, mm, ss] = hms.split(":").map(Number);
    return {
      id: String(id),
      name,
      dept,
      deptHint: dept,
      time: new Date(y, m - 1, d, hh, mm, ss || 0),
      source: "raw-xls",
      hasExplicitId: true,
    };
  };

  // Profile nickname/alias matching & collision guards
  att.document.getElementById("payrollBranch").dataset = { guess: "NVK" };
  assert.strictEqual(att.getPayrollProfile("59", "Tunn", "DQ-NVK/TEAM NGOAI")?.name, "MINH TRUNG");
  assert.strictEqual(att.getPayrollProfile("16", "THAM 6 LAU", "DQ-NVK/TEAM TRONG")?.name, "LÊ THỊ THẮM");
  assert.strictEqual(att.getPayrollProfile("42", "CHI QUYEN", "DQ-NVK/TEAM TRONG")?.name, "LÊ THỊ MINH QUYÊN");
  assert.strictEqual(att.getPayrollProfile("33", "DI 2", "DQ-NVK/TEAM TRONG")?.name, "NGUYỄN THỊ BÉ HAI");
  assert.strictEqual(att.getPayrollProfile("56", "DI 5", "DQ-NVK/TEAM TRONG")?.name, "DÌ NĂM");
  assert.strictEqual(att.getPayrollProfile("13", "DI LE TVU", "DQ-NVK/TEAM TRONG")?.name, "HỒ THỊ LỆ");
  assert.strictEqual(att.getPayrollProfile("61", "luan bepnuong", "DQ-NVK/TEAM TRONG")?.name, "VŨ LUÂN");
  assert.strictEqual(att.getPayrollProfile("64", "ANH CONG BEP", "DQ-NVK/TEAM TRONG")?.name, "HUỲNH BAO CÔNG");
  assert.strictEqual(att.getPayrollProfile("77", "son pv", "DQ-NVK/TEAM NGOAI")?.name, "NGUYỄN HOÀNG SƠN");
  assert.strictEqual(att.getPayrollProfile("48", "nhan pv", "DQ-NVK/TEAM NGOAI")?.name, "NGUYỄN THANH NHÂN");
  assert.strictEqual(att.getPayrollProfile("70", "hy pv", "DQ-NVK/TEAM NGOAI")?.name, "TRẦN GIA HY");
  // Strict collision guards MUST remain blocked
  assert.strictEqual(att.getPayrollProfile("16", "MAI XUÂN PHÚC", "NVK"), null, "Different full names reusing ID 16 must be blocked");
  // Restore AUTO guess before testing cross-branch hint collisions
  att.document.getElementById("payrollBranch").dataset = { guess: "" };
  assert.strictEqual(att.getPayrollProfile("2", "VI THỊ LAN", "CTDM"), null, "Cross-branch ID 2 collision must be blocked");
  assert.strictEqual(att.getPayrollProfile("57", "minh tri", "CLT"), null, "Distinct numeric ID 57 must not match ID 36");

  const samplePunches = [
    // Tunn (ID 59 -> MINH TRUNG FT 9h)
    mkP(59, "Tunn", "DQ-NVK/TEAM NGOAI", "2026-12-01", "14:11:49"),
    mkP(59, "Tunn", "DQ-NVK/TEAM NGOAI", "2026-12-01", "23:31:17"),
    mkP(59, "Tunn", "DQ-NVK/TEAM NGOAI", "2026-12-08", "14:22:09"),
    mkP(59, "Tunn", "DQ-NVK/TEAM NGOAI", "2026-12-08", "20:22:31"),
    mkP(59, "Tunn", "DQ-NVK/TEAM NGOAI", "2026-12-08", "23:32:00"),
    mkP(59, "Tunn", "DQ-NVK/TEAM NGOAI", "2026-12-09", "14:30:55"),
    mkP(59, "Tunn", "DQ-NVK/TEAM NGOAI", "2026-12-09", "23:27:05"),
    mkP(59, "Tunn", "DQ-NVK/TEAM NGOAI", "2026-12-19", "08:30:36"),
    mkP(59, "Tunn", "DQ-NVK/TEAM NGOAI", "2026-12-19", "14:50:52"),
    mkP(59, "Tunn", "DQ-NVK/TEAM NGOAI", "2026-12-19", "17:19:09"),
    mkP(59, "Tunn", "DQ-NVK/TEAM NGOAI", "2026-12-19", "23:48:36"),
    mkP(59, "Tunn", "DQ-NVK/TEAM NGOAI", "2026-12-20", "08:37:23"),
    mkP(59, "Tunn", "DQ-NVK/TEAM NGOAI", "2026-12-20", "14:41:23"),
    mkP(59, "Tunn", "DQ-NVK/TEAM NGOAI", "2026-12-20", "23:49:00"),
    // THAM 6 LAU (ID 16 -> OL 12h) break out at 14:31:32
    mkP(16, "THAM 6 LAU", "DQ-NVK/TEAM TRONG", "2026-12-07", "07:54:31"),
    mkP(16, "THAM 6 LAU", "DQ-NVK/TEAM TRONG", "2026-12-07", "14:31:32"),
    mkP(16, "THAM 6 LAU", "DQ-NVK/TEAM TRONG", "2026-12-07", "17:14:43"),
    mkP(16, "THAM 6 LAU", "DQ-NVK/TEAM TRONG", "2026-12-07", "23:36:44"),
    // CHI QUYEN (ID 42 -> OL 12h) 4-punch 14:40 & 3-punch missing morning break-out (17:09)
    mkP(42, "CHI QUYEN", "DQ-NVK/TEAM TRONG", "2026-12-12", "07:43:33"),
    mkP(42, "CHI QUYEN", "DQ-NVK/TEAM TRONG", "2026-12-12", "14:40:32"),
    mkP(42, "CHI QUYEN", "DQ-NVK/TEAM TRONG", "2026-12-12", "17:07:43"),
    mkP(42, "CHI QUYEN", "DQ-NVK/TEAM TRONG", "2026-12-12", "23:33:44"),
    mkP(42, "CHI QUYEN", "DQ-NVK/TEAM TRONG", "2026-12-10", "07:55:24"),
    mkP(42, "CHI QUYEN", "DQ-NVK/TEAM TRONG", "2026-12-10", "17:09:08"),
    mkP(42, "CHI QUYEN", "DQ-NVK/TEAM TRONG", "2026-12-10", "22:57:26"),
    // nhan pv (ID 48 -> OL 12h) 4-punch 08-20 & 3-punch missing evening out
    mkP(48, "nhan pv", "DQ-NVK/TEAM NGOAI", "2026-12-11", "08:10:48"),
    mkP(48, "nhan pv", "DQ-NVK/TEAM NGOAI", "2026-12-11", "14:06:48"),
    mkP(48, "nhan pv", "DQ-NVK/TEAM NGOAI", "2026-12-11", "17:03:42"),
    mkP(48, "nhan pv", "DQ-NVK/TEAM NGOAI", "2026-12-11", "20:01:26"),
    mkP(48, "nhan pv", "DQ-NVK/TEAM NGOAI", "2026-12-10", "08:05:00"),
    mkP(48, "nhan pv", "DQ-NVK/TEAM NGOAI", "2026-12-10", "14:29:00"),
    mkP(48, "nhan pv", "DQ-NVK/TEAM NGOAI", "2026-12-10", "17:02:00"),
    // ANH CONG BEP (ID 64 -> OL 12h) duplicate taps 14:03/14:09 & 14:03/14:10
    mkP(64, "ANH CONG BEP", "DQ-NVK/TEAM TRONG", "2026-12-02", "08:11:30"),
    mkP(64, "ANH CONG BEP", "DQ-NVK/TEAM TRONG", "2026-12-02", "14:03:39"),
    mkP(64, "ANH CONG BEP", "DQ-NVK/TEAM TRONG", "2026-12-02", "14:09:18"),
    mkP(64, "ANH CONG BEP", "DQ-NVK/TEAM TRONG", "2026-12-02", "17:13:17"),
    mkP(64, "ANH CONG BEP", "DQ-NVK/TEAM TRONG", "2026-12-02", "23:13:22"),
    mkP(64, "ANH CONG BEP", "DQ-NVK/TEAM TRONG", "2026-12-04", "08:12:56"),
    mkP(64, "ANH CONG BEP", "DQ-NVK/TEAM TRONG", "2026-12-04", "14:03:01"),
    mkP(64, "ANH CONG BEP", "DQ-NVK/TEAM TRONG", "2026-12-04", "14:10:07"),
    mkP(64, "ANH CONG BEP", "DQ-NVK/TEAM TRONG", "2026-12-04", "23:01:46"),
    // son pv (ID 77 -> OL 12h) 5-punch & 2-punch 08-23
    mkP(77, "son pv", "DQ-NVK/TEAM NGOAI", "2026-12-01", "08:05:34"),
    mkP(77, "son pv", "DQ-NVK/TEAM NGOAI", "2026-12-01", "14:53:01"),
    mkP(77, "son pv", "DQ-NVK/TEAM NGOAI", "2026-12-01", "17:55:08"),
    mkP(77, "son pv", "DQ-NVK/TEAM NGOAI", "2026-12-01", "18:02:30"),
    mkP(77, "son pv", "DQ-NVK/TEAM NGOAI", "2026-12-01", "21:30:22"),
    mkP(77, "son pv", "DQ-NVK/TEAM NGOAI", "2026-12-02", "07:45:45"),
    mkP(77, "son pv", "DQ-NVK/TEAM NGOAI", "2026-12-02", "23:31:07"),
    // hy pv (ID 70 -> PT) 4-punch break subtracted
    mkP(70, "hy pv", "DQ-NVK/TEAM NGOAI", "2026-12-14", "10:43:54"),
    mkP(70, "hy pv", "DQ-NVK/TEAM NGOAI", "2026-12-14", "14:16:01"),
    mkP(70, "hy pv", "DQ-NVK/TEAM NGOAI", "2026-12-14", "18:00:01"),
    mkP(70, "hy pv", "DQ-NVK/TEAM NGOAI", "2026-12-14", "22:08:04"),
  ];

  att.__sample = samplePunches;
  vm.runInContext(`rawFileName = "1_-25_T12.xls"; rawPunches = __sample; calculate();`, att);
  const det = vm.runInContext("result.detail", att);
  const findRow = (id, dateStr) => det.find((r) => String(r["ID Người"]) === String(id) && r["Ngày"] === dateStr);

  // Tunn checks
  const t01 = findRow(59, "01/12/2026");
  assert.strictEqual(t01["Hình thức"], "FT");
  assert.strictEqual(t01["Giờ thường"], 9);
  assert(!/23:30/.test(t01["Cảnh báo"]), "FT 9h Tunn 01/12 must not get PT 23:30 cap warning");
  const t08 = findRow(59, "08/12/2026");
  assert.strictEqual(t08["Giờ thường"], 9, "Afternoon 3-punch Tunn 08/12 must NOT subtract 3h break");
  const t09 = findRow(59, "09/12/2026");
  assert.strictEqual(t09["Giờ thường"], 9, "FT 9h grace rule: 8.94h -> 9.00h");
  const t19 = findRow(59, "19/12/2026");
  assert.strictEqual(t19["Giờ thường"], 12);
  assert.strictEqual(t19["Giờ OT"], 0);
  assert(/FT 9h làm ca gãy 12h/.test(t19["Loại ca"]), "Tunn 19/12 label must mark FT 9h làm ca gãy 12h");
  assert.strictEqual(t19.shifts.length, 2);
  assert.strictEqual(t19.shifts[0].in, "08:30");
  assert.strictEqual(t19.shifts[0].out, "14:50");
  assert.strictEqual(t19.shifts[1].in, "17:19");
  assert.strictEqual(t19.shifts[1].out, "23:48");
  assert(Math.abs(t19.shifts[0].hours + t19.shifts[1].hours - 12) < 0.001);
  const t20 = findRow(59, "20/12/2026");
  assert.strictEqual(t20["Giờ thường"], 12);
  assert(/Thiếu lượt lên ca chiều/.test(t20["Cảnh báo"]));
  assert.strictEqual(t20.shifts.length, 2);
  assert.strictEqual(t20.shifts[1].in, "");
  assert.strictEqual(t20.shifts[1].out, "23:49");
  assert(Math.abs(t20.shifts[0].hours + t20.shifts[1].hours - 12) < 0.001);

  // Other employees checks
  assert.strictEqual(findRow(16, "07/12/2026")["Giờ thường"], 12, "THAM 6 LAU 14:31:32 break-out must count 12h");
  assert.strictEqual(findRow(42, "12/12/2026")["Giờ thường"], 12, "CHI QUYEN 14:40:32 break-out must count 12h");
  const q10 = findRow(42, "10/12/2026");
  assert.strictEqual(q10["Giờ thường"], 12);
  assert(/Thiếu lượt xuống ca sáng/.test(q10["Cảnh báo"]));
  assert.strictEqual(q10.shifts[0].out, "");
  assert.strictEqual(q10.shifts[1].in, "17:09");
  assert(Math.abs(findRow(48, "11/12/2026")["Giờ thường"] - 8.89) <= 0.02, "nhan pv 11/12 4-punch 08-20 must subtract break (~8.89h)");
  const n10 = findRow(48, "10/12/2026");
  assert(Math.abs(n10["Giờ thường"] - 6.4) <= 0.02, "nhan pv 10/12 missing evening out must count morning half (~6.40h)");
  assert(/Thiếu giờ ra ca chiều/.test(n10["Cảnh báo"]));
  const c02 = findRow(64, "02/12/2026");
  assert.strictEqual(c02["Giờ thường"], 12);
  assert.strictEqual(c02["Xuống ca nghỉ"], "14:03:39");
  assert.strictEqual(c02["Lên ca lại"], "17:13:17");
  const c04 = findRow(64, "04/12/2026");
  assert(c04["Giờ thường"] >= 11.8 && c04["Giờ thường"] <= 12);
  assert(/Thiếu lượt lên ca chiều/.test(c04["Cảnh báo"]), "ANH CONG BEP 04/12 dup 14:03/14:10 must cluster & warn missing break-in");
  assert(Math.abs(findRow(77, "01/12/2026")["Giờ thường"] - 10.38) <= 0.02, "son pv 01/12 must cluster 17:55/18:02 & subtract break (~10.38h)");
  const s02 = findRow(77, "02/12/2026");
  assert.strictEqual(s02["Giờ thường"], 12);
  assert(/Thiếu 2 lượt quẹt giữa ca/.test(s02["Cảnh báo"]));
  assert(Math.abs(findRow(70, "14/12/2026")["Giờ thường"] - 7.67) <= 0.02, "hy pv PT 4-punch must subtract break (~7.67h)");

  // 2) Verify tests/server.js + Mã.js persist shifts[] & punches and preserve FT 9h ca gãy 12h on recalc-from-profile
  const srv = createServerState();
  const importPayload = {
    version: 1,
    source: "dongque-chamcong",
    branch: "NVK",
    period: "2026-12",
    replace: true,
    detail: [t01, t19, t20],
  };
  srv.handleRpc("/api/admin/import", importPayload);
  const stBefore = srv.handleRpc("/api/admin/state", {});
  const tEmp = stBefore.batches.find((b) => b.branch === "NVK" && b.period === "2026-12").employees.find((e) => e.key === "NVK|59");
  const r19 = tEmp.rows.find((x) => x.date === "2026-12-19");
  const r20 = tEmp.rows.find((x) => x.date === "2026-12-20");
  assert.strictEqual(r19.shifts.length, 2, "server.js /api/admin/import must persist shifts[]");
  assert(r19.punches.includes("14:50:52") && r19.punches.includes("17:19:09"), "server.js /api/admin/import must persist punches");
  assert.strictEqual(r20.shifts.length, 2);

  // Recalc from FT 9h profile must keep 12h for 19/12 & 20/12 (NOT flatten to 9h or out-in 15.3h)
  srv.handleRpc("/api/admin/employee-groups-bulk", { keys: ["NVK|59"], team: "outside", employment: "FT", updateTeam: true, updateEmployment: true });
  const rc = srv.handleRpc("/api/admin/payroll/recalc-from-profile", { branch: "NVK", period: "2026-12", employeeId: "59" });
  assert.strictEqual(rc.ok, true);
  const stAfter = srv.handleRpc("/api/admin/state", {});
  const tEmpAfter = stAfter.batches.find((b) => b.branch === "NVK" && b.period === "2026-12").employees.find((e) => e.key === "NVK|59");
  assert.strictEqual(tEmpAfter.rows.find((x) => x.date === "2026-12-19").regular, 12);
  assert.strictEqual(tEmpAfter.rows.find((x) => x.date === "2026-12-20").regular, 12);
  assert.strictEqual(tEmpAfter.rows.find((x) => x.date === "2026-12-01").regular, 9);

  // Direct Mã.js VM parity for parseAttendance + recalc-from-profile
  const props = new Map();
  const cache = new Map();
  const books = new Map();
  let bSeq = 1;
  const makeSheet = (name) => {
    let grid = [[""]];
    return {
      getName: () => name,
      setName: (n) => { name = n; },
      isSheetHidden: () => false,
      hideSheet: () => {},
      getLastRow: () => grid.length,
      getLastColumn: () => grid.reduce((m, r) => Math.max(m, r.length), 0),
      getFrozenRows: () => 1,
      getDataRange: () => ({ getValues: () => grid.map((r) => r.slice()) }),
      getMaxRows: () => Math.max(grid.length, 100),
      insertRowsAfter: (_a, c) => { for (let i = 0; i < c; i++) grid.push(["", ""]); },
      clearContents: () => { grid = [[""]]; },
      getRange: (r, c, nr = 1, nc = 1) => ({
        getValues: () => {
          const out = [];
          for (let i = 0; i < nr; i++) {
            const row = [];
            for (let j = 0; j < nc; j++) row.push((grid[r - 1 + i] && grid[r - 1 + i][c - 1 + j]) ?? "");
            out.push(row);
          }
          return out;
        },
        setValues: (vals) => {
          for (let i = 0; i < vals.length; i++) {
            while (grid.length <= r - 1 + i) grid.push([]);
            for (let j = 0; j < vals[i].length; j++) grid[r - 1 + i][c - 1 + j] = vals[i][j];
          }
        },
        setValue: (v) => {
          while (grid.length <= r - 1) grid.push([]);
          grid[r - 1][c - 1] = v;
        },
      }),
    };
  };
  const makeBook = (title) => {
    const id = "vm-book-22-" + bSeq++;
    const shList = [makeSheet("Sheet1")];
    const bk = {
      getId: () => id,
      getName: () => title,
      getSheets: () => shList.slice(),
      getSheetByName: (n) => shList.find((s) => s.getName() === n) || null,
      insertSheet: (n) => { const s = makeSheet(n); shList.push(s); return s; },
    };
    books.set(id, bk);
    return bk;
  };
  const gasCtx = {
    console, Math, Date, Number, String, Boolean, Array, Object, Map, Set, RegExp, Error, TypeError, JSON, Promise,
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props.get(k) ?? null, setProperty: (k, v) => props.set(k, String(v)), deleteProperty: (k) => props.delete(k) }) },
    CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) ?? null, put: (k, v) => cache.set(k, String(v)), remove: (k) => cache.delete(k), putAll: (o) => Object.keys(o).forEach((k) => cache.set(k, String(o[k]))), getAll: () => ({}) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {}, hasLock: () => true }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: "SHA_256" }, Charset: { UTF_8: "UTF_8" },
      computeDigest: (_a, s) => Array.from(crypto.createHash("sha256").update(String(s), "utf8").digest()),
      getUuid: () => crypto.randomUUID(),
      base64Encode: (s) => Buffer.from(String(s), "utf8").toString("base64"),
      base64Decode: (s) => Buffer.from(String(s), "base64"),
      newBlob: (b) => ({ getDataAsString: () => Buffer.from(b).toString("utf8") }),
    },
    SpreadsheetApp: { create: (t) => makeBook(t), openById: (id) => books.get(id) || null, flush: () => {} },
    DriveApp: { getFilesByName: () => ({ hasNext: () => false }) },
    Session: { getActiveUser: () => ({ getEmail: () => "trungdf555@gmail.com" }), getEffectiveUser: () => ({ getEmail: () => "trungdf555@gmail.com" }) },
    ScriptApp: { getScriptId: () => "dq-vm-22", getService: () => ({ getUrl: () => "https://script.google.com/macros/s/t/exec" }), getProjectTriggers: () => [] },
    HtmlService: { createHtmlOutputFromFile: () => ({ setTitle: () => ({ addMetaTag: () => ({ setXFrameOptionsMode: () => ({}) }) }) }), createTemplateFromFile: () => ({ getRawContent: () => "" }), XFrameOptionsMode: { ALLOWALL: "ALLOWALL" } },
    ContentService: { createTextOutput: (t) => ({ setMimeType: () => t }), MimeType: { JSON: "JSON" } },
  };
  vm.createContext(gasCtx);
  vm.runInContext(maSrc + "\nthis.__DQWEB = DQWEB;", gasCtx);
  const callMa = (a, p, tok = "") => gasCtx.__DQWEB.call(a, p, tok);
  const salt = crypto.createHash("sha256").update("salt:22").digest("hex");
  const proof = crypto.createHash("sha256").update("proof:22:" + salt).digest("hex");
  callMa("/api/setup", { id: "owner22", name: "Owner", credential: { salt, iterations: 600000, proof } });
  const ch = callMa("/api/challenge", { id: "owner22" });
  const tok = callMa("/api/login", { id: "owner22", proof: crypto.createHash("sha256").update("proof:22:" + ch.salt).digest("hex") }).token;
  callMa("/api/admin/import", importPayload, tok);
  const maState = callMa("/api/admin/state", {}, tok);
  const maEmp = maState.batches.find((b) => b.branch === "NVK" && b.period === "2026-12").employees.find((e) => e.key === "NVK|59");
  assert.strictEqual(maEmp.rows.find((x) => x.date === "2026-12-19").shifts.length, 2, "Mã.js parseAttendance must persist shifts[]");
  assert(maEmp.rows.find((x) => x.date === "2026-12-19").punches.includes("14:50:52"), "Mã.js parseAttendance must persist punches");
  callMa("/api/admin/employee-groups-bulk", { keys: ["NVK|59"], team: "outside", employment: "FT", updateTeam: true, updateEmployment: true }, tok);
  callMa("/api/admin/payroll/recalc-from-profile", { branch: "NVK", period: "2026-12", employeeId: "59" }, tok);
  const maState2 = callMa("/api/admin/state", {}, tok);
  const maEmp2 = maState2.batches.find((b) => b.branch === "NVK" && b.period === "2026-12").employees.find((e) => e.key === "NVK|59");
  assert.strictEqual(maEmp2.rows.find((x) => x.date === "2026-12-19").regular, 12);
  assert.strictEqual(maEmp2.rows.find((x) => x.date === "2026-12-20").regular, 12);

  // 3) Verify Index.html 2-row Excel BẢNG CHẤM CÔNG export & exact BL formula reference + round-trip
  const idxScripts = [...indexHtml.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const idxSandbox = {
    window: null, self: null, globalThis: null,
    document: { documentElement: { getAttribute: () => "light" }, querySelectorAll: () => [], addEventListener: () => {} },
    navigator: {},
    localStorage: { getItem: () => null, setItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    addEventListener: () => {},
    DOMParser: class {},
    Blob: class { constructor(p) { this.parts = p; } },
    URL: { createObjectURL: () => "blob:mock", revokeObjectURL: () => {} },
    crypto: { randomUUID: () => crypto.randomUUID(), getRandomValues: (a) => crypto.randomFillSync(a) },
    Intl, Date, Math, Number, String, Boolean, Array, Object, Set, Map, RegExp, Error,
    TypeError, RangeError, JSON, Promise, Uint8Array, Uint16Array, Uint32Array, Int8Array,
    Int16Array, Int32Array, Float64Array, DataView, ArrayBuffer, TextEncoder, TextDecoder,
    DecompressionStream, ReadableStream, Response, setTimeout, clearTimeout, setInterval, clearInterval,
  };
  idxSandbox.window = idxSandbox;
  idxSandbox.self = idxSandbox;
  idxSandbox.globalThis = idxSandbox;
  vm.createContext(idxSandbox);
  vm.runInContext(idxScripts[1], idxSandbox, { filename: "Index.html#main" });
  vm.runInContext(idxScripts[4], idxSandbox, { filename: "Index.html#dq-payroll-daily" });
  idxSandbox.employeeGroup = (k) => (maState2.employeeGroups || []).find((g) => g.key === k) || { key: k, team: "outside", employment: "FT" };
  const batch12 = maState2.batches.find((b) => b.branch === "NVK" && b.period === "2026-12");
  const wbSheets = idxSandbox.dqBuildDongQueWorkbookSheets(batch12.employees.map((e) => ({ e, b: batch12 })));
  const blOut = wbSheets[2];
  const tunnSheet = wbSheets[4];
  // 31 days + 2 extra split rows (19/12 & 20/12) => total row = 7 + 31 + 2 = 40
  const totalRowIdx = tunnSheet.rows.findIndex((row) => row && row[0] && row[0].v === "Tổng cộng:");
  assert.strictEqual(totalRowIdx + 1, 40, "Tunn timecard total row must shift to 40 for 2 extra split-shift rows");
  assert.strictEqual(tunnSheet.rows[totalRowIdx][2].f, "SUBTOTAL(9,$E$6:$E$38)", "SUBTOTAL must sum rows 6..38");
  assert.strictEqual(tunnSheet.rows[totalRowIdx][2].v, 33, "Tunn total (9 + 12 + 12 = 33h)");
  const blOutFormula = JSON.stringify(blOut.rows);
  assert(blOutFormula.includes("!$C$40"), "BL KHU NGOÀI must reference !$C$40");
  // Check 19/12 (2 rows, row 2 uses =A...) and 20/12 (2 rows, Ca 2 missing In)
  const dec19Rows = tunnSheet.rows.slice(5, 38).filter((r) => r[0] && Math.round(Number(r[0].v)) === Math.round(Number(tunnSheet.rows[23][0].v)));
  assert.strictEqual(dec19Rows.length, 2, "19/12 must emit 2 rows");
  assert(/^A\d+$/.test(dec19Rows[1][0].f), "2nd row of 19/12 must reuse =A<prev>");
  assert.strictEqual(dec19Rows[0][4].v + dec19Rows[1][4].v, 12);
  const dec20Row1Idx = tunnSheet.rows.findIndex((r, i) => i >= 5 && r[0] && r[0].f && r[0].f.endsWith("+1") && r[6] && /Ca 1/.test(r[6].v) && r[0].v > dec19Rows[0][0].v);
  assert(dec20Row1Idx >= 0, "20/12 Ca 1 row must exist");
  const dec20Row2 = tunnSheet.rows[dec20Row1Idx + 1];
  assert.strictEqual(dec20Row2[2].v, "", "20/12 Ca 2 must leave Giờ vào empty");
  assert(/Thiếu lượt lên ca chiều/.test(dec20Row2[6].v), "20/12 Ca 2 note must explain missing afternoon break-in");
  assert.strictEqual(tunnSheet.rows[dec20Row1Idx][4].v + dec20Row2[4].v, 12);

  // Round-trip re-import via parsePayrollSheets
  const rtParsed = idxSandbox.DQPayrollDaily.parsePayrollSheets(
    wbSheets.map((s) => ({
      name: s.name,
      rows: s.rows.map((r) => r.map((c) => (c && typeof c === "object" ? (c.v ?? "") : (c ?? "")))),
      formulas: s.rows.map((r) => r.map((c) => (c && typeof c === "object" && c.f ? c.f : ""))),
    })),
    "NVK",
    "2026-12",
    { fileName: "BANG_LUONG_NVK_T12.2026.xlsx" },
  );
  const rtTunn = rtParsed.employees.find((e) => String(e.id) === "59");
  assert(rtTunn, "Round-trip WB2 parse must retain ID 59");
  const rt19 = rtTunn.dailyHours.find((d) => d.date === "2026-12-19");
  const rt20 = rtTunn.dailyHours.find((d) => d.date === "2026-12-20");
  assert.strictEqual(rt19.hours, 12);
  assert.strictEqual(rt19.shifts.length, 2, "Round-trip 19/12 must keep 2 shifts");
  assert.strictEqual(rt20.hours, 12);
  assert.strictEqual(rt20.shifts.length, 2, "Round-trip 20/12 must keep 2 shifts");
});

console.log(`\nPayroll v2 Rules Result: ${passed} passed, ${process.exitCode ? 1 : 0} failed`);
