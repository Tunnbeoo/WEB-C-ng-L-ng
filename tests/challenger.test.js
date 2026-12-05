"use strict";

/**
 * Adversarial & Edge-Case Regression Suite for ĐỒNG QUÊ Reconciliation (DQReconcile).
 * Zero external npm dependencies (uses Node built-ins: assert, fs, path, vm, zlib, perf_hooks).
 *
 * Usage: node tests/challenger.test.js
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const zlib = require("zlib");
const { performance } = require("perf_hooks");

const ROOT_DIR = path.resolve(__dirname, "..");
const INDEX_HTML_PATH = path.join(ROOT_DIR, "Index.html");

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

function loadEngine(html, opts = {}) {
  const blocks = extractScriptBlocks(html);
  const engineBlock = blocks.find((b) => b.id === "dq-reconcile-engine");
  assert.ok(engineBlock, "Missing #dq-reconcile-engine");
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object,
    Map, Set, WeakMap, WeakSet, RegExp, Error, TypeError, RangeError,
    JSON, Promise, Uint8Array, Uint16Array, Uint32Array, Int8Array,
    Int16Array, Int32Array, Float64Array, DataView, ArrayBuffer,
    TextEncoder, TextDecoder, Blob,
    DecompressionStream: opts.noDecompressionStream ? undefined : DecompressionStream,
    Response, ReadableStream, performance, setTimeout, clearTimeout,
    atob: (b64) => Buffer.from(b64, "base64").toString("binary"),
    btoa: (str) => Buffer.from(str, "binary").toString("base64"),
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(engineBlock.code, sandbox, { filename: "Index.html#dq-reconcile-engine" });
  return sandbox.DQReconcile;
}

function escapeXml(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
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
  const lp = [];
  const cp = [];
  let off = 0;
  for (const { name, content, deflate } of files) {
    const nb = Buffer.from(name, "utf8");
    const rb = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const db = deflate ? zlib.deflateRawSync(rb) : rb;
    const method = deflate ? 8 : 0;
    const crc = crc32(rb);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(db.length, 18);
    lh.writeUInt32LE(rb.length, 22);
    lh.writeUInt16LE(nb.length, 26);
    lp.push(lh, nb, db);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(db.length, 20);
    ch.writeUInt32LE(rb.length, 24);
    ch.writeUInt16LE(nb.length, 28);
    ch.writeUInt32LE(off, 42);
    cp.push(ch, nb);
    off += 30 + nb.length + db.length;
  }
  const cb = Buffer.concat(cp);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cb.length, 12);
  eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...lp, cb, eocd]);
}

function buildMinimalXlsx(sheetsSpec, opts = {}) {
  const sheetXmlFiles = [];
  const wbSheetsXml = [];
  const relsXml = [];
  const ctOverrides = [];
  const sharedStrings = [];

  sheetsSpec.forEach((sh, idx) => {
    const sNum = idx + 1;
    const rowsXml = (sh.rows || []).map((row) => {
      const rNum = row.r;
      const cellsXml = Object.entries(row.cells).map(([col, v]) => {
        const ref = `${col}${rNum}`;
        if (typeof v === "number") return `<c r="${ref}"><v>${v}</v></c>`;
        if (opts.useSharedStrings) {
          const ssIdx = sharedStrings.length;
          sharedStrings.push(String(v));
          return `<c r="${ref}" t="s"><v>${ssIdx}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(String(v))}</t></is></c>`;
      }).join("");
      return `<row r="${rNum}">${cellsXml}</row>`;
    }).join("");
    sheetXmlFiles.push({
      name: `xl/worksheets/sheet${sNum}.xml`,
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`,
      deflate: !!opts.deflate,
    });
    wbSheetsXml.push(`<sheet name="${escapeXml(sh.name)}" sheetId="${sNum}" r:id="rId${sNum}"/>`);
    relsXml.push(`<Relationship Id="rId${sNum}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sNum}.xml"/>`);
    ctOverrides.push(`<Override PartName="/xl/worksheets/sheet${sNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
  });

  const files = [
    {
      name: "[Content_Types].xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${ctOverrides.join("")}</Types>`,
    },
    {
      name: "_rels/.rels",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: "xl/workbook.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${wbSheetsXml.join("")}</sheets></workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relsXml.join("")}</Relationships>`,
    },
    ...sheetXmlFiles,
  ];
  if (opts.useSharedStrings) {
    files.push({
      name: "xl/sharedStrings.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${sharedStrings.map(s => `<si><t xml:space="preserve">${escapeXml(s)}</t></si>`).join("")}</sst>`,
      deflate: !!opts.deflate,
    });
  }
  return buildZip(files);
}

function readZipEntries(buf) {
  const bytes = Buffer.from(buf);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  const entryCount = dv.getUint16(eocd + 10, true);
  let offset = dv.getUint32(eocd + 16, true);
  const entries = new Map();
  for (let i = 0; i < entryCount; i++) {
    const method = dv.getUint16(offset + 10, true);
    const compSize = dv.getUint32(offset + 20, true);
    const nl = dv.getUint16(offset + 28, true);
    const el = dv.getUint16(offset + 30, true);
    const cl = dv.getUint16(offset + 32, true);
    const localOffset = dv.getUint32(offset + 42, true);
    const name = bytes.toString("utf8", offset + 46, offset + 46 + nl);
    offset += 46 + nl + el + cl;
    const dataStart = localOffset + 30 + dv.getUint16(localOffset + 26, true) + dv.getUint16(localOffset + 28, true);
    let payload = bytes.subarray(dataStart, dataStart + compSize);
    if (method === 8) payload = zlib.inflateRawSync(payload);
    entries.set(name, Buffer.from(payload));
  }
  return entries;
}

function assertWellFormedXml(xml, label) {
  for (let i = 0; i < xml.length; i++) {
    const c = xml.charCodeAt(i);
    if (c <= 0x08 || c === 0x0b || c === 0x0c || (c >= 0x0e && c <= 0x1f) || c === 0xfffe || c === 0xffff) {
      throw new Error(`${label}: Illegal XML char 0x${c.toString(16)} at ${i}`);
    }
  }
  assert.ok(!xml.includes("]]>"), `${label}: Unescaped ']]>'`);
  const badAmp = xml.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, "");
  assert.ok(!badAmp.includes("&"), `${label}: Unescaped '&'`);
}

function toAB(buf) {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

function makeExcelSerial(y, m, d) {
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);
}

async function run() {
  const html = fs.readFileSync(INDEX_HTML_PATH, "utf8");
  const ENG = loadEngine(html);
  const results = [];

  async function test(name, fn) {
    const t0 = performance.now();
    try {
      await fn();
      results.push({ name, ok: true });
      console.log(`  PASS  ${name} (${(performance.now() - t0).toFixed(1)} ms)`);
    } catch (err) {
      results.push({ name, ok: false, err });
      console.error(`  FAIL  ${name} (${(performance.now() - t0).toFixed(1)} ms)\n    ${err && err.message ? err.message : err}`);
    }
  }

  console.log("=== ĐỒNG QUÊ Challenger Edge-Case & Regression Suite ===");

  await test("C1. Malicious XML chars (&<>\"']]>, control chars, </t></c>) export valid XML & roundtrip", async () => {
    const d1 = makeExcelSerial(2026, 11, 1);
    const evil1 = `Nguyễn & <script>alert(1)</script> "A" 'B'`;
    const evil2 = `Trần ]]>\x00\x07</t></is></c></row> Văn`;
    const wb = buildMinimalXlsx([{
      name: "Cây Trâm PT T11.2026",
      rows: [
        { r: 4, cells: { G: "Month", H: 11, J: 2026 } },
        { r: 6, cells: { A: "No", B: "Name", D: "Code", G: "Level", H: d1, AR: "$/h", AZ: "Ghi Chú" } },
        { r: 7, cells: { A: 1, B: evil1, D: "1", G: "PT1", H: 8, AR: 25000, AZ: evil2 } },
      ],
    }], { useSharedStrings: true, deflate: true });

    const parsed = await ENG.parseXlsxBuffer(toAB(wb), { sourceKind: "attendance", fileName: "evil.xlsx" });
    assert.strictEqual(parsed.records[0].name, evil1);
    const r = ENG.reconcileAndCalculate(ENG.matchWorkbooks(parsed, null), { activePeriod: "2026-11", holidayDays: new Set() });
    const exp = await ENG.buildReconcileXlsxBlob(r, { branch: "NVK", period: "2026-11" });
    const entries = readZipEntries(exp.blobBytes);
    for (const [k, v] of entries.entries()) {
      if (k.endsWith(".xml") || k.endsWith(".rels")) assertWellFormedXml(v.toString("utf8"), k);
    }
    const rep = await ENG.extractXlsxSheetsPure(toAB(Buffer.from(exp.blobBytes)));
    assert.strictEqual(rep[0].rows[1][2], evil1);
  });

  await test("C2. Regression: unlinking a manually-linked row via unlinkedUids must split it back into 2 rows", async () => {
    const d1 = makeExcelSerial(2026, 11, 1);
    const pa = await ENG.parseXlsxBuffer(toAB(buildMinimalXlsx([{
      name: "Cây Trâm PT T11.2026",
      rows: [
        { r: 4, cells: { G: "Month", H: 11, J: 2026 } },
        { r: 6, cells: { A: "No", B: "Name", D: "Code", G: "Level", H: d1, AR: "$/h" } },
        { r: 7, cells: { A: 1, B: "Người Công", D: "", G: "PT1", H: 8, AR: 25000 } },
      ],
    }])), { sourceKind: "attendance", fileName: "a.xlsx" });
    const pp = await ENG.parseXlsxBuffer(toAB(buildMinimalXlsx([{
      name: "BL KHU TRONG",
      rows: [
        { r: 2, cells: { A: "Tháng 11 năm 2026" } },
        { r: 4, cells: { A: "STT", B: "ID", C: "Họ và tên", E: "Lương cơ bản", H: "Tổng giờ công/tháng" } },
        { r: 7, cells: { A: 1, B: "99", C: "Người Lương", E: 25000, H: 8 } },
      ],
    }])), { sourceKind: "payroll", fileName: "p.xlsx" });
    const m = ENG.matchWorkbooks(pa, pp);
    const linked = ENG.reconcileAndCalculate(m, { manualLinks: { [pa.records[0].uid]: pp.records[0].uid } });
    assert.strictEqual(linked.rows.length, 1);
    const rowUid = linked.rows[0].rowUid;

    // UI "Tách riêng" adds rowUid to unlinkedUids:
    const afterUnlink = ENG.reconcileAndCalculate(m, {
      manualLinks: { [pa.records[0].uid]: pp.records[0].uid },
      unlinkedUids: new Set([rowUid]),
    });
    assert.strictEqual(afterUnlink.rows.length, 2, `Expected unlinking '${rowUid}' to produce 2 rows, got ${afterUnlink.rows.length}`);
  });

  await test("C3. Regression: rowCalcCache must not return stale status when fuzzy/exact row becomes manual_linked", async () => {
    const att = { sourceKind: "attendance", period: "2026-11", daysInMonth: 30, detectedHolidays: [], records: [
      { uid: "att:1", sourceKind: "attendance", id: "", name: "Nguyen Van A", normName: "NGUYEN VAN A", positionCode: "PT1", payType: "hourly", rate: 25000, dailyRawHours: { 1: 8 }, dailyLiteralHours: { 1: 8 } },
    ] };
    const pay = { sourceKind: "payroll", period: "2026-11", daysInMonth: 30, detectedHolidays: [], records: [
      { uid: "pay:1", sourceKind: "payroll", id: "10", name: "Nguyen Van A", normName: "NGUYEN VAN A", positionCode: "PT1", payType: "hourly", rate: 25000, dailyRawHours: { 1: 8 }, dailyLiteralHours: { 1: 8 } },
    ] };
    const m = ENG.matchWorkbooks(att, pay);
    const cache = new Map();
    const r1 = ENG.reconcileAndCalculate(m, { activePeriod: "2026-11", rowCalcCache: cache });
    assert.strictEqual(r1.rows[0].status, "id_filled_from_peer");

    const r2 = ENG.reconcileAndCalculate(m, {
      activePeriod: "2026-11",
      manualLinks: { "att:1": "pay:1" },
      rowCalcCache: cache,
    });
    assert.strictEqual(r2.rows[0].status, "manual_linked", `Expected status='manual_linked', got stale '${r2.rows[0].status}'`);
  });

  await test("C4. Regression: Sheet 2 ('Chi tiet ngay cong') must include out-of-period days when includeDay31OutsidePeriod=true", async () => {
    const pFeb = { sourceKind: "attendance", fileName: "f.xlsx", period: "2026-02", daysInMonth: 28, detectedHolidays: [], records: [
      { uid: "a1", id: "1", name: "Hai", normName: "HAI", positionCode: "PT1", payType: "hourly", rate: 25000, dailyRawHours: { 1: 8, 28: 8 }, dailyLiteralHours: { 1: 8, 28: 8 } },
    ] };
    const pOct = { sourceKind: "payroll", fileName: "o.xlsx", period: "2026-10", daysInMonth: 31, detectedHolidays: [], records: [
      { uid: "p1", id: "1", name: "Hai", normName: "HAI", positionCode: "PT1", payType: "hourly", rate: 25000, dailyRawHours: { 1: 8, 28: 8, 29: 8, 30: 8, 31: 8 }, dailyLiteralHours: { 1: 8, 28: 8, 29: 8, 30: 8, 31: 8 } },
    ] };
    const m = ENG.matchWorkbooks(pFeb, pOct);
    const r = ENG.reconcileAndCalculate(m, { activePeriod: "2026-02", priorityMode: "payroll", includeDay31OutsidePeriod: true });
    assert.strictEqual(r.rows[0].totalBaseHours, 40);

    const exp = await ENG.buildReconcileXlsxBlob(r, { branch: "NVK", period: "2026-02" });
    const rep = await ENG.extractXlsxSheetsPure(toAB(Buffer.from(exp.blobBytes)));
    const s2 = rep[1];
    const dayCols = s2.rows[0].length - 7;
    const rowSum = s2.rows[1].slice(4, 4 + dayCols).reduce((a, b) => a + (Number(b) || 0), 0);
    const exportedTotal = s2.rows[1][4 + dayCols];
    assert.strictEqual(rowSum, exportedTotal, `Sheet 2 daily sum (${rowSum}) != Tổng giờ gốc (${exportedTotal})`);
  });

  await test("C5. Regression: NaN / negative rate or override fields must never leak NaN into netPay", async () => {
    const att = { sourceKind: "attendance", period: "2026-11", daysInMonth: 30, detectedHolidays: [], records: [
      { uid: "a1", id: "1", name: "Test NaN", normName: "TEST NAN", positionCode: "OL", payType: "monthly", standardDays: NaN, standardHoursPerDay: NaN, rate: NaN, dailyRawHours: { 1: 12 }, dailyLiteralHours: { 1: 12 } },
    ] };
    const m = ENG.matchWorkbooks(att, null);
    const r = ENG.reconcileAndCalculate(m, {
      activePeriod: "2026-11",
      rowOverrides: { [m.rows[0].rowUid]: { rate: NaN, dailyHours: { 1: NaN } } },
    });
    assert.ok(Number.isFinite(r.rows[0].netPay), `netPay must be finite, got ${r.rows[0].netPay}`);
    assert.ok(Number.isFinite(r.totals.netPay), `totals.netPay must be finite, got ${r.totals.netPay}`);
  });

  await test("C6. Regression: comma-formatted string cells ('1,200,000') must not become NaN in reportedNet", async () => {
    const d1 = makeExcelSerial(2026, 11, 1);
    const wb = buildMinimalXlsx([{
      name: "Cây Trâm PT T11.2026",
      rows: [
        { r: 4, cells: { G: "Month", H: 11, J: 2026 } },
        { r: 6, cells: { A: "No", B: "Name", D: "Code", G: "Level", H: d1, AR: "$/h", AW: "Thực Nhận" } },
        { r: 7, cells: { A: 1, B: "Comma Cell", D: "1", G: "PT1", H: 8, AR: 25000, AW: "1,200,000" } },
      ],
    }]);
    const parsed = await ENG.parseXlsxBuffer(toAB(wb), { sourceKind: "attendance", fileName: "comma.xlsx" });
    const rec = parsed.records[0];
    assert.ok(!Number.isNaN(rec.reportedNet), `reportedNet must not be NaN, got ${rec.reportedNet}`);
  });

  await test("C7. Duplicate IDs within same workbook & id_name_conflict flagging", async () => {
    const d1 = makeExcelSerial(2026, 11, 1);
    const pa = await ENG.parseXlsxBuffer(toAB(buildMinimalXlsx([{
      name: "Cây Trâm PT T11.2026",
      rows: [
        { r: 4, cells: { G: "Month", H: 11, J: 2026 } },
        { r: 6, cells: { A: "No", B: "Name", D: "Code", G: "Level", H: d1, AR: "$/h" } },
        { r: 7, cells: { A: 1, B: "Nguyễn Văn A", D: "001", G: "PT1", H: 8, AR: 25000 } },
        { r: 8, cells: { A: 2, B: "Trần Thị B", D: "1", G: "PT2", H: 6, AR: 26000 } },
      ],
    }])), { sourceKind: "attendance", fileName: "dupA.xlsx" });
    const pp = await ENG.parseXlsxBuffer(toAB(buildMinimalXlsx([{
      name: "BL KHU TRONG",
      rows: [
        { r: 2, cells: { A: "Tháng 11 năm 2026" } },
        { r: 4, cells: { A: "STT", B: "ID", C: "Họ và tên", E: "Lương cơ bản", H: "Tổng giờ công/tháng" } },
        { r: 7, cells: { A: 1, B: "1", C: "Phạm Minh Khác Tên", E: 25000, H: 8 } },
      ],
    }])), { sourceKind: "payroll", fileName: "dupP.xlsx" });
    const r = ENG.reconcileAndCalculate(ENG.matchWorkbooks(pa, pp), { activePeriod: "2026-11" });
    assert.strictEqual(r.rows.length, 2);
    const matched = r.rows.find((x) => x.attendance && x.payroll);
    assert.strictEqual(matched.status, "id_name_conflict");
    assert.strictEqual(matched.needsConfirmation, true);
  });

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nChallenger Result: ${results.length - failed} passed, ${failed} failed (total ${results.length})`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => { console.error(err); process.exit(1); });
