"use strict";

/**
 * Gate 2 Empirical Challenger & Regression Suite for Daily Payroll Import & Display.
 * Zero external npm dependencies (Node built-ins only).
 *
 * Usage: node tests/challenger-daily-import.test.js
 */

const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const zlib = require("zlib");

const ROOT_DIR = path.resolve(__dirname, "..");
const INDEX_HTML_PATH = path.join(ROOT_DIR, "Index.html");
const MA_JS_PATH = path.join(ROOT_DIR, "Mã.js");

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

function loadPayrollDailyEngine(html) {
  const blocks = extractScriptBlocks(html);
  const eng = blocks.find((b) => b.id === "dq-payroll-daily-engine");
  assert.ok(eng, 'Missing <script id="dq-payroll-daily-engine">');
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Map, Set,
    WeakMap, WeakSet, RegExp, Error, TypeError, RangeError, JSON, Promise,
    Uint8Array, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array,
    Float64Array, DataView, ArrayBuffer, TextEncoder, TextDecoder, Blob,
    Response, setTimeout, clearTimeout,
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(eng.code, sandbox, { filename: "Index.html#dq-payroll-daily-engine" });
  return sandbox.DQPayrollDaily;
}

function escapeXml(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(files) {
  const lp = [], cp = [];
  let off = 0;
  for (const { name, content, deflate } of files) {
    const nb = Buffer.from(name, "utf8");
    const rb = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const db = deflate ? zlib.deflateRawSync(rb) : rb;
    const method = deflate ? 8 : 0;
    const crc = crc32(rb);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(method, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(db.length, 18);
    lh.writeUInt32LE(rb.length, 22); lh.writeUInt16LE(nb.length, 26);
    lp.push(lh, nb, db);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(method, 10); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(db.length, 20); ch.writeUInt32LE(rb.length, 24);
    ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    cp.push(ch, nb);
    off += 30 + nb.length + db.length;
  }
  const cb = Buffer.concat(cp);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10); eocd.writeUInt32LE(cb.length, 12);
  eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...lp, cb, eocd]);
}

function makeExcelSerial(y, m, d) {
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);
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

async function runTests() {
  const indexHtml = fs.readFileSync(INDEX_HTML_PATH, "utf8");
  const ENG = loadPayrollDailyEngine(indexHtml);
  const results = [];

  async function test(name, fn) {
    try {
      await fn();
      results.push({ name, ok: true });
      console.log(`  PASS  ${name}`);
    } catch (err) {
      results.push({ name, ok: false, err });
      console.error(`  FAIL  ${name}\n    ${err && err.message ? err.message : err}`);
    }
  }

  console.log("=== ĐỒNG QUÊ Gate 2 Empirical Challenger Suite ===");

  // -------------------------------------------------------------------------
  // Reproducible Bug Regressions (R1-R4)
  // -------------------------------------------------------------------------

  await test("R1. inferPeriodFromText detects period in underscore-separated filenames (e.g. NVK_summary_T11.2026.csv)", async () => {
    const csv = "ID,Họ tên,Mức lương,WH\n101,An,25000,160";
    const r1 = await ENG.parsePayrollWorkbookBuffer(Buffer.from(csv, "utf8"), "NVK_summary_T11.2026.csv", "NVK", "");
    assert.strictEqual(r1.detectedPeriod, "2026-11", "Expected detectedPeriod 2026-11 for _T11.2026 filename");

    const r2 = await ENG.parsePayrollWorkbookBuffer(Buffer.from(csv, "utf8"), "BangLuong_LVT_2026-11.csv", "", "");
    assert.strictEqual(r2.branchHint, "LVT");
    assert.strictEqual(r2.detectedPeriod, "2026-11", "Expected detectedPeriod 2026-11 for _2026-11 filename");
  });

  await test("R2. CSV ';' delimiter works even when row 1 title banner contains an unquoted comma", async () => {
    const csv = [
      "BẢNG LƯƠNG THÁNG 11/2026, CHI NHÁNH NVK",
      "ID;Họ tên;01/11/2026;02/11/2026",
      '101;Nguyễn Văn A;"7,5";8',
    ].join("\n");
    const res = await ENG.parsePayrollWorkbookBuffer(Buffer.from(csv, "utf8"), "NVK T11.2026.csv", "NVK", "2026-11");
    assert.strictEqual(res.employees.length, 1, "Expected 1 employee from semicolon CSV with comma banner");
    assert.deepStrictEqual(res.employees[0].dailyHours.map((d) => d.hours), [7.5, 8]);
  });

  await test("R3. Employee with Vietnamese surname 'Tống' (folds to TONG) must NOT be dropped as 'Tổng cộng' row", async () => {
    const csv = [
      "ID,Họ tên,Loại,Mức lương,2026-11-01,2026-11-02",
      "401,Tống Văn An,PT2,25000,8,6",
      "TỔNG CỘNG,,,,8,6",
    ].join("\n");
    const res = await ENG.parsePayrollWorkbookBuffer(Buffer.from(csv, "utf8"), "NVK T11.2026.csv", "NVK", "2026-11");
    assert.strictEqual(res.employees.length, 1, "Employee 'Tống Văn An' must not be dropped");
    assert.strictEqual(res.employees[0].name, "Tống Văn An");
  });

  await test("R4. WB2 individual sheet SUBTOTAL(9,F6:F36) in column F (index 5) triggers day-unit mode without *G6 in BL", async () => {
    const d1 = makeExcelSerial(2026, 10, 1);
    const d2 = makeExcelSerial(2026, 10, 2);
    const buildSheet = (rows) =>
      rows
        .map(
          (r) =>
            `<row r="${r.r}">${Object.entries(r.c)
              .map(([col, v]) => {
                if (v && typeof v === "object" && v.f) return `<c r="${col}${r.r}"><f>${escapeXml(v.f)}</f><v>${v.v}</v></c>`;
                if (typeof v === "number") return `<c r="${col}${r.r}"><v>${v}</v></c>`;
                return `<c r="${col}${r.r}" t="inlineStr"><is><t>${escapeXml(v)}</t></is></c>`;
              })
              .join("")}</row>`,
        )
        .join("");

    const wb = buildZip([
      { name: "[Content_Types].xml", content: `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>` },
      { name: "_rels/.rels", content: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
      { name: "xl/workbook.xml", content: `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="BL KHU TRONG" sheetId="1" r:id="rId1"/><sheet name="LAN" sheetId="2" r:id="rId2"/></sheets></workbook>` },
      { name: "xl/_rels/workbook.xml.rels", content: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>` },
      {
        name: "xl/worksheets/sheet1.xml",
        content: `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${buildSheet([
          { r: 2, c: { A: "Tháng 10 năm 2026" } },
          { r: 4, c: { A: "STT", B: "ID", C: "Họ và tên", D: "Chức vụ", E: "Lương cơ bản", G: "Giờ công chuẩn", H: "Tổng giờ công/tháng" } },
          { r: 6, c: { A: 1, B: "24", C: "Lê Thị Lan", D: "Bếp", E: 7200000, G: 12, H: { f: "'LAN'!F37*12", v: 18 } } },
        ])}</sheetData></worksheet>`,
      },
      {
        name: "xl/worksheets/sheet2.xml",
        content: `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${buildSheet([
          { r: 2, c: { C: "Tháng", D: 10, E: "Năm", F: 2026 } },
          { r: 4, c: { A: "Tên:", B: "Lê Thị Lan", C: "24" } },
          { r: 5, c: { A: "Ngày", B: "Ca", E: "Giờ", F: "Ngày công" } },
          { r: 6, c: { A: d1, B: "Ca thẳng", E: 12.96, F: 1 } },
          { r: 7, c: { A: d2, B: "Nửa ngày", E: 6.48, F: 0.5 } },
          { r: 37, c: { A: "TỔNG", F: { f: "SUBTOTAL(9,F6:F7)", v: 1.5 } } },
        ])}</sheetData></worksheet>`,
      },
    ]);
    const res = await ENG.parsePayrollWorkbookBuffer(wb, "WB2 T10.2026.xlsx", "NVK", "2026-10");
    const lan = res.employees.find((e) => e.id === "24");
    assert.ok(lan);
    assert.strictEqual(lan.regularHours, 18, `Expected 18h from day-unit col F, got ${lan.regularHours}`);
  });

  // -------------------------------------------------------------------------
  // Adversarial & Boundary Probes (P1-P8)
  // -------------------------------------------------------------------------

  await test("P1. XLSX inlineStr+<rPh>, t='b', t='e', shared formula <f/>, WB1 X2 holiday de-doubling", async () => {
    const d1 = makeExcelSerial(2026, 11, 1);
    const d2 = makeExcelSerial(2026, 11, 2);
    const d3 = makeExcelSerial(2026, 11, 3);
    const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
<row r="1"><c r="A1" t="inlineStr"><is><t>BẢNG LƯƠNG THÁNG 11/2026</t></is></c></row>
<row r="2"><c r="G2" t="inlineStr"><is><t>Lễ</t></is></c></row>
<row r="3"><c r="G3" t="inlineStr"><is><t>X2</t></is></c></row>
<row r="4">
  <c r="A4" t="inlineStr"><is><t>ID</t></is></c>
  <c r="B4" t="inlineStr"><is><r><t>Họ </t></r><r><t>tên</t></r><rPh sb="0" eb="2"><t>HO</t></rPh></is></c>
  <c r="C4" t="inlineStr"><is><t>Loại</t></is></c>
  <c r="D4" t="inlineStr"><is><t>Mức lương</t></is></c>
  <c r="E4"><v>${d1}</v></c>
  <c r="F4"><v>${d2}</v></c>
  <c r="G4"><v>${d3}</v></c>
  <c r="H4" t="inlineStr"><is><t>Tổng giờ</t></is></c>
</row>
<row r="5">
  <c r="A5" t="inlineStr"><is><t>101</t></is></c>
  <c r="B5" t="inlineStr"><is><t>Nguyễn Văn </t><rPh sb="0" eb="1"><t>PHO</t></rPh><t>A</t></is></c>
  <c r="C5" t="inlineStr"><is><t>PT2</t></is></c>
  <c r="D5"><v>25000</v></c>
  <c r="E5"><v>8</v></c>
  <c r="F5" t="b"><v>1</v></c>
  <c r="G5"><v>16</v></c>
  <c r="H5"><f t="shared" ref="H5:H6" si="0">SUM(E5:G5)</f><v>24</v></c>
</row>
<row r="6">
  <c r="A6" t="inlineStr"><is><t>102</t></is></c>
  <c r="B6" t="inlineStr"><is><t>Trần Thị B</t></is></c>
  <c r="C6" t="inlineStr"><is><t>PT1</t></is></c>
  <c r="D6"><v>24000</v></c>
  <c r="E6"><v>6</v></c>
  <c r="F6" t="e"><v>#N/A</v></c>
  <c r="G6"><v>12</v></c>
  <c r="H6"><f t="shared" si="0"/><v>18</v></c>
</row>
</sheetData></worksheet>`;
    const wb = buildZip([
      { name: "[Content_Types].xml", content: `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>` },
      { name: "_rels/.rels", content: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
      { name: "xl/workbook.xml", content: `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>` },
      { name: "xl/_rels/workbook.xml.rels", content: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>` },
      { name: "xl/worksheets/sheet1.xml", content: sheetXml, deflate: true },
    ]);
    const res = await ENG.parsePayrollWorkbookBuffer(wb, "NVK T11.2026.xlsx", "NVK", "2026-11");
    assert.strictEqual(res.employees.length, 2);
    assert.strictEqual(res.employees[0].name, "Nguyễn Văn A");
    assert.deepStrictEqual(res.employees[0].dailyHours.map((d) => [d.date, d.hours]), [["2026-11-01", 8], ["2026-11-03", 8]]);
    assert.deepStrictEqual(res.employees[1].dailyHours.map((d) => [d.date, d.hours]), [["2026-11-01", 6], ["2026-11-03", 6]]);
  });

  await test("P2. CSV UTF-16BE BOM + tab delimiter + quoted commas/newlines + decimal comma vs currency", async () => {
    const csvText = [
      "ID\tHọ tên\tMức lương\t01/11/2026\t02/11/2026",
      '501\t"Nguyễn, Văn\nBình"\t"25,000"\t"8,5"\t"0"',
      '502\t"Lê Thị Cúc"\t"1,200,000"\t"0,5"\t24',
    ].join("\r\n");
    const le = Buffer.from(csvText, "utf16le");
    const be = Buffer.alloc(le.length);
    for (let i = 0; i + 1 < le.length; i += 2) { be[i] = le[i + 1]; be[i + 1] = le[i]; }
    const buf = Buffer.concat([Buffer.from([0xfe, 0xff]), be]);
    const res = await ENG.parsePayrollWorkbookBuffer(buf, "NVK T11.2026.csv", "NVK", "2026-11");
    assert.strictEqual(res.employees.length, 2);
    assert.strictEqual(res.employees[0].name, "Nguyễn, Văn\nBình");
    assert.strictEqual(res.employees[0].rate, 25000);
    assert.deepStrictEqual(res.employees[0].dailyHours.map((d) => [d.date, d.hours]), [["2026-11-01", 8.5], ["2026-11-02", 0]]);
    assert.strictEqual(res.employees[1].rate, 1200000);
    assert.deepStrictEqual(res.employees[1].dailyHours.map((d) => [d.date, d.hours]), [["2026-11-01", 0.5], ["2026-11-02", 24]]);
  });

  await test("P3. Day-of-month 1..31 calendar validation (Feb 28/29, Apr 30) & hours bounds (24h, -1, 25)", async () => {
    const csvFeb = "Họ tên,1,28,29,30,31\nAn,8,8,8,8,8";
    const r26 = await ENG.parsePayrollWorkbookBuffer(Buffer.from(csvFeb, "utf8"), "chamcong T02.2026.csv", "NVK", "2026-02");
    assert.deepStrictEqual(r26.employees[0].dailyHours.map((d) => d.date), ["2026-02-01", "2026-02-28"]);
    const r24 = await ENG.parsePayrollWorkbookBuffer(Buffer.from(csvFeb, "utf8"), "chamcong T02.2024.csv", "NVK", "2024-02");
    assert.deepStrictEqual(r24.employees[0].dailyHours.map((d) => d.date), ["2024-02-01", "2024-02-28", "2024-02-29"]);
    const rApr = await ENG.parsePayrollWorkbookBuffer(Buffer.from(csvFeb, "utf8"), "chamcong T04.2026.csv", "NVK", "2026-04");
    assert.deepStrictEqual(rApr.employees[0].dailyHours.map((d) => d.date), ["2026-04-01", "2026-04-28", "2026-04-29", "2026-04-30"]);

    const csvBounds = [
      "ID,Họ tên,Mức lương,Ngày,Ca,Giờ công,OT",
      "601,Test Boundary,25000,2026-11-01,Ca 1,24,0",
      "601,Test Boundary,25000,2026-11-02,Ca xấu,-1,0",
      "601,Test Boundary,25000,2026-11-03,Ca quá,25,0",
      "601,Test Boundary,25000,2026-11-04,Ca sáng,14,0",
      "601,Test Boundary,25000,2026-11-04,Ca tối,12,2",
    ].join("\n");
    const rB = await ENG.parsePayrollWorkbookBuffer(Buffer.from(csvBounds, "utf8"), "NVK T11.2026.csv", "NVK", "2026-11");
    assert.deepStrictEqual(rB.employees[0].dailyHours.map((d) => [d.date, d.hours, d.ot || 0]), [
      ["2026-11-01", 24, 0],
      ["2026-11-04", 24, 0],
    ]);
  });

  await test("P4. BIFF8 .xls RK + MULRK + LABEL + BLANK + BOOLERR + MiniFAT (<4096 bytes)", async () => {
    function biffRec(op, payload) {
      const hdr = Buffer.alloc(4);
      hdr.writeUInt16LE(op, 0); hdr.writeUInt16LE(payload.length, 2);
      return Buffer.concat([hdr, payload]);
    }
    function bofRec(t) {
      const p = Buffer.alloc(16); p.writeUInt16LE(0x0600, 0); p.writeUInt16LE(t, 2);
      return biffRec(0x0809, p);
    }
    const rkInt = (n) => ((n << 2) | 2) >>> 0;
    const rkInt100 = (n) => ((Math.round(n * 100) << 2) | 3) >>> 0;
    const labelCell = (r, c, str) => {
      const b = Buffer.from(str, "utf16le");
      const p = Buffer.alloc(9 + b.length);
      p.writeUInt16LE(r, 0); p.writeUInt16LE(c, 2); p.writeUInt16LE(0, 4);
      p.writeUInt16LE(str.length, 6); p.writeUInt8(1, 8); b.copy(p, 9);
      return biffRec(0x0204, p);
    };
    const rkCell = (r, c, rk) => {
      const p = Buffer.alloc(10);
      p.writeUInt16LE(r, 0); p.writeUInt16LE(c, 2); p.writeUInt16LE(0, 4); p.writeUInt32LE(rk, 6);
      return biffRec(0x027e, p);
    };
    const mulrkRow = (r, c0, rks) => {
      const p = Buffer.alloc(6 + rks.length * 6);
      p.writeUInt16LE(r, 0); p.writeUInt16LE(c0, 2);
      rks.forEach((rk, i) => { p.writeUInt16LE(0, 4 + i * 6); p.writeUInt32LE(rk, 4 + i * 6 + 2); });
      p.writeUInt16LE(c0 + rks.length - 1, 4 + rks.length * 6);
      return biffRec(0x00bd, p);
    };
    const blankCell = (r, c) => { const p = Buffer.alloc(6); p.writeUInt16LE(r, 0); p.writeUInt16LE(c, 2); return biffRec(0x0201, p); };
    const boolErrCell = (r, c) => { const p = Buffer.alloc(8); p.writeUInt16LE(r, 0); p.writeUInt16LE(c, 2); p.writeUInt8(0x2a, 6); p.writeUInt8(1, 7); return biffRec(0x0205, p); };

    const shRecs = Buffer.concat([
      bofRec(0x0010),
      labelCell(0, 0, "ID"), labelCell(0, 1, "Họ tên"), labelCell(0, 2, "Mức lương"),
      labelCell(0, 3, "01/11/2026"), labelCell(0, 4, "02/11/2026"), labelCell(0, 5, "03/11/2026"), labelCell(0, 6, "04/11/2026"),
      labelCell(1, 0, "701"), labelCell(1, 1, "Đỗ Thị Hạnh"),
      rkCell(1, 2, rkInt(25000)),
      mulrkRow(1, 3, [rkInt100(7.5), rkInt(0)]),
      blankCell(1, 5),
      boolErrCell(1, 6),
      biffRec(0x000a, Buffer.alloc(0)),
    ]);
    const shName = "Bảng lương";
    const shNameBuf = Buffer.from(shName, "utf16le");
    const bsStub = Buffer.alloc(8 + shNameBuf.length);
    bsStub.writeUInt16LE(0, 4); bsStub.writeUInt8(shName.length, 6); bsStub.writeUInt8(1, 7); shNameBuf.copy(bsStub, 8);
    const bsRecStub = biffRec(0x0085, bsStub);
    const gBof = bofRec(0x0005), gEof = biffRec(0x000a, Buffer.alloc(0));
    bsRecStub.writeUInt32LE(gBof.length + bsRecStub.length + gEof.length, 4);
    const wbStream = Buffer.concat([gBof, bsRecStub, gEof, shRecs]);

    const miniSecs = Math.ceil(wbStream.length / 64);
    const miniStream = Buffer.alloc(Math.ceil((miniSecs * 64) / 512) * 512);
    wbStream.copy(miniStream);
    const miniStreamSecs = miniStream.length / 512;
    const miniFatSec = Buffer.alloc(512, 0xff);
    for (let i = 0; i < miniSecs; i++) miniFatSec.writeInt32LE(i === miniSecs - 1 ? -2 : i + 1, i * 4);
    const fatSec = Buffer.alloc(512, 0xff);
    fatSec.writeInt32LE(-3, 0); fatSec.writeInt32LE(-2, 4); fatSec.writeInt32LE(-2, 8);
    for (let i = 0; i < miniStreamSecs; i++) fatSec.writeInt32LE(i === miniStreamSecs - 1 ? -2 : 3 + i + 1, (3 + i) * 4);
    const dirSec = Buffer.alloc(512);
    const writeDir = (slot, name, type, start, size) => {
      const base = slot * 128, nb = Buffer.from(name, "utf16le");
      nb.copy(dirSec, base); dirSec.writeUInt16LE(nb.length + 2, base + 64); dirSec.writeUInt8(type, base + 66);
      dirSec.writeInt32LE(-1, base + 68); dirSec.writeInt32LE(-1, base + 72); dirSec.writeInt32LE(type === 5 ? 1 : -1, base + 76);
      dirSec.writeInt32LE(start, base + 116); dirSec.writeUInt32LE(size, base + 120);
    };
    writeDir(0, "Root Entry", 5, 3, miniStream.length);
    writeDir(1, "Workbook", 2, 0, wbStream.length);
    const hdr = Buffer.alloc(512, 0xff);
    Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(hdr, 0);
    hdr.fill(0, 8, 24);
    hdr.writeUInt16LE(0x003e, 0x18); hdr.writeUInt16LE(0x0003, 0x1a); hdr.writeUInt16LE(0xfffe, 0x1c);
    hdr.writeUInt16LE(9, 0x1e); hdr.writeUInt16LE(6, 0x20); hdr.fill(0, 0x22, 0x2c);
    hdr.writeInt32LE(1, 0x2c); hdr.writeInt32LE(1, 0x30); hdr.writeUInt32LE(0, 0x34);
    hdr.writeUInt32LE(4096, 0x38); hdr.writeInt32LE(2, 0x3c); hdr.writeInt32LE(1, 0x40);
    hdr.writeInt32LE(-2, 0x44); hdr.writeInt32LE(0, 0x48); hdr.writeInt32LE(0, 0x4c);
    const xlsBuf = Buffer.concat([hdr, fatSec, dirSec, miniFatSec, miniStream]);

    const res = await ENG.parsePayrollWorkbookBuffer(xlsBuf, "NVK T11.2026.xls", "NVK", "2026-11");
    assert.strictEqual(res.employees.length, 1);
    assert.strictEqual(res.employees[0].name, "Đỗ Thị Hạnh");
    assert.strictEqual(res.employees[0].rate, 25000);
    assert.deepStrictEqual(res.employees[0].dailyHours.map((d) => [d.date, d.hours]), [["2026-11-01", 7.5], ["2026-11-02", 0]]);
  });

  await test("P5. XSS escaping & legacy/FT12/0h/multi-shift/adjusted rendering in buildDailyHoursCellHtml & detail()", async () => {
    const xssEmp = {
      name: '<img src=x onerror="alert(1)">',
      key: 'NVK|"<script>alert(1)</script>',
      period: "2026-11",
      branch: "NVK",
      regular: 9,
      ot: 0,
      days: 28,
      base: 5000000,
      overtime: 0,
      estimate: 5000000,
      effectiveOtRate: 0,
      adjustedCount: 1,
      warnings: 1,
      terms: { type: "monthly", rate: 7500000, hoursPerDay: 12, ftKind: "stay", allowance: 0, advance: 0, heldSalary: 0, tetReserve: 0, socialInsurance: 0, aiaInsurance: 0, adjustment: 0, note: '<svg onload=alert(1)>' },
      rows: [
        { date: "2026-11-01", regular: 0, ot: 0, total: 0, shift: "Nghỉ", in: "", out: "", adjusted: false },
        {
          date: '2026-11-02" onmouseover="alert(1)',
          regular: 9,
          ot: 1,
          total: 10,
          shift: '<script>alert(1)</script>',
          in: "08:00",
          out: "",
          warning: '<script>xss</script>',
          shifts: [
            { shift: '<img src=x onerror=alert(1)>', hours: 4 },
            { shift: 'Ca "tối"', hours: 5, ot: 1 },
          ],
        },
        {
          date: "2026-11-03",
          regular: 12,
          ot: 0,
          total: 12,
          adjusted: true,
          shifts: [{ shift: "Stale1", hours: 6 }, { shift: "Stale2", hours: 6 }],
        },
      ],
    };
    const cellHtml = ENG.buildDailyHoursCellHtml(xssEmp);
    assert.ok(!/<script|<img|<svg/i.test(cellHtml), "Unescaped HTML tag in buildDailyHoursCellHtml");
    assert.ok(cellHtml.includes("OT chưa tính (FT 12h)"));
    assert.ok(!cellHtml.includes("Stale1"));

    const mainCode = extractScriptBlocks(indexHtml)[1].code;
    const detailSrc = sliceFn(mainCode, "detail");
    const uiCtx = {
      console, Math, Number, String, Array, Object,
      esc: (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
      money: (v) => (v == null || !Number.isFinite(Number(v)) ? "—" : Number(v).toLocaleString("vi-VN") + " đ"),
      paymentDetail: () => "", retentionDetail: () => "", reportButtons: () => "", renderAttendanceEditHistoryHtml: () => "",
      userAccess: () => ({ permissions: { canEditAttendance: true } }),
    };
    vm.createContext(uiCtx);
    vm.runInContext(detailSrc, uiCtx);
    const dHtml = uiCtx.detail(xssEmp, false, false);
    assert.ok(!/<img|<svg|<script/i.test(dHtml), "Unescaped HTML tag in detail()");
    assert.ok(!dHtml.includes(" – <"), "Dangling ' – ' in detail()");
    assert.ok(/<td data-l="Giờ thường">0<\/td>/.test(dHtml), "0h row must render 0 in detail()");
  });

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nChallenger Result: ${passed} passed, ${failed} failed (total ${results.length})`);
  if (failed > 0) process.exit(1);
}

runTests().catch((err) => { console.error(err); process.exit(1); });
