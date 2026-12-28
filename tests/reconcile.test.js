"use strict";

/**
 * Standalone black-box acceptance & integration test suite for ĐỒNG QUÊ Payroll/Attendance Reconciliation.
 * Zero external npm dependencies (uses Node built-ins: assert, fs, path, vm, zlib, perf_hooks).
 *
 * Usage: node tests/reconcile.test.js
 */

const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const zlib = require("zlib");
const { performance } = require("perf_hooks");

const ROOT_DIR = path.resolve(__dirname, "..");
const INDEX_HTML_PATH = path.join(ROOT_DIR, "Index.html");
const ATTENDANCE_HTML_PATH = path.join(ROOT_DIR, "Attendance.html");
const MA_JS_PATH = path.join(ROOT_DIR, "Mã.js");

const WB1_PATH =
  process.env.DQ_TEST_WB1 ||
  "C:/Users/LEGION/.gemini/antigravity/brain/18f5322f-a4c2-4d87-b861-b4ccbed7763e/.user_uploaded/media_1796384442472_1a5e5ac6.xlsx";
const WB2_PATH =
  process.env.DQ_TEST_WB2 ||
  "C:/Users/LEGION/.gemini/antigravity/brain/18f5322f-a4c2-4d87-b861-b4ccbed7763e/.user_uploaded/media_1796384450981_e7b0045e.xlsx";

// ---------------------------------------------------------------------------
// 1. Pure-Node ZIP + XML XLSX Reader & Minimal XLSX Writer (Independent Oracle)
// ---------------------------------------------------------------------------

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
  if (eocd < 0) throw new Error("Invalid ZIP: EOCD signature not found");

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
    if (method === 8) {
      payload = zlib.inflateRawSync(payload);
    } else if (method !== 0) {
      throw new Error(`Unsupported ZIP compression method ${method} for ${name}`);
    }
    entries.set(name, Buffer.from(payload));
  }
  return entries;
}

function unescapeXml(str) {
  return String(str || "")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function escapeXml(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, ">")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function colLettersToIndex(col) {
  let n = 0;
  for (let i = 0; i < col.length; i++) n = n * 26 + (col.charCodeAt(i) - 64);
  return n - 1;
}

function indexToColLetters(idx) {
  let s = "";
  let n = idx + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function parseSharedStringsPure(xmlStr) {
  if (!xmlStr) return [];
  const out = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = siRe.exec(xmlStr))) {
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tm;
    let text = "";
    while ((tm = tRe.exec(m[1]))) text += unescapeXml(tm[1]);
    out.push(text);
  }
  return out;
}

function parseAttr(attrs, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`(?:^|\\s)${escaped}="([^"]*)"`, "i").exec(attrs);
  return m ? unescapeXml(m[1]) : "";
}

function extractXlsxSheetsPureNode(buf) {
  const entries = readZipEntriesPure(buf);
  assert.ok(entries.has("xl/workbook.xml"), "Missing xl/workbook.xml in exported XLSX");
  assert.ok(entries.has("xl/_rels/workbook.xml.rels"), "Missing xl/_rels/workbook.xml.rels in exported XLSX");

  const wbXml = entries.get("xl/workbook.xml").toString("utf8");
  const relsXml = entries.get("xl/_rels/workbook.xml.rels").toString("utf8");
  const ssXml = entries.has("xl/sharedStrings.xml") ? entries.get("xl/sharedStrings.xml").toString("utf8") : "";
  const sharedStrings = parseSharedStringsPure(ssXml);

  const relMap = new Map();
  const relRe = /<Relationship\b([^>]+)\/?>/g;
  let m;
  while ((m = relRe.exec(relsXml))) {
    const id = parseAttr(m[1], "Id");
    let target = parseAttr(m[1], "Target");
    if (id && target) {
      target = target.startsWith("/") ? target.slice(1) : "xl/" + target.replace(/^\.\//, "");
      relMap.set(id, target);
    }
  }

  const sheets = [];
  const sheetRe = /<sheet\b([^>]+)\/?>/g;
  while ((m = sheetRe.exec(wbXml))) {
    const name = parseAttr(m[1], "name");
    const state = parseAttr(m[1], "state") || "visible";
    const rid = parseAttr(m[1], "r:id") || parseAttr(m[1], "id");
    const sheetPath = relMap.get(rid);
    if (!sheetPath || !entries.has(sheetPath)) continue;

    const sheetXml = entries.get(sheetPath).toString("utf8");
    const rows = [];
    const cellsByRef = new Map();
    const rowRe = /<row\b([^>]*)>([\s\S]*?)<\/row>/g;
    let rm;
    while ((rm = rowRe.exec(sheetXml))) {
      const rAttr = parseAttr(rm[1], "r");
      const rIdx = rAttr ? Number(rAttr) - 1 : rows.length;
      while (rows.length <= rIdx) rows.push([]);
      const rowArr = rows[rIdx];

      const cRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
      let cm;
      while ((cm = cRe.exec(rm[2]))) {
        const attrs = cm[1];
        const body = cm[2] || "";
        const ref = parseAttr(attrs, "r");
        const colM = /^([A-Z]+)(\d+)$/.exec(ref);
        const cIdx = colM ? colLettersToIndex(colM[1]) : rowArr.length;
        const t = parseAttr(attrs, "t");
        const s = parseAttr(attrs, "s");

        const vM = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
        const fM = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(body);
        const isM = /<is\b[^>]*>([\s\S]*?)<\/is>/.exec(body);

        const rawV = vM ? unescapeXml(vM[1]) : null;
        const formula = fM ? unescapeXml(fM[1]) : null;
        let val = "";

        if (t === "s" && rawV !== null) {
          val = sharedStrings[Number(rawV)] ?? "";
        } else if (t === "inlineStr" && isM) {
          const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
          let tm;
          while ((tm = tRe.exec(isM[1]))) val += unescapeXml(tm[1]);
        } else if (t === "str" && rawV !== null) {
          val = rawV;
        } else if (t === "b" && rawV !== null) {
          val = rawV === "1" || rawV.toLowerCase() === "true";
        } else if (rawV !== null && rawV !== "") {
          const num = Number(rawV);
          val = Number.isNaN(num) ? rawV : num;
        }

        while (rowArr.length <= cIdx) rowArr.push("");
        rowArr[cIdx] = val;
        if (ref) {
          cellsByRef.set(ref, {
            ref,
            val,
            rawV,
            numericV: rawV !== null && rawV !== "" && !Number.isNaN(Number(rawV)) ? Number(rawV) : null,
            formula,
            t,
            s,
          });
        }
      }
    }
    sheets.push({ name, state, path: sheetPath, rows, cellsByRef });
  }
  return { sheets, sharedStrings, entries };
}

// CRC32 + minimal stored ZIP builder for synthetic test workbooks
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipBufferPure(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, content } of files) {
    const nameBuf = Buffer.from(name, "utf8");
    const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const crc = crc32(dataBuf);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // UTF-8
    lh.writeUInt16LE(0, 8); // stored
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(dataBuf.length, 18);
    lh.writeUInt32LE(dataBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, dataBuf);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(dataBuf.length, 20);
    ch.writeUInt32LE(dataBuf.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt32LE(offset, 42);
    centralParts.push(ch, nameBuf);

    offset += 30 + nameBuf.length + dataBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function buildMinimalXlsx(sheetsSpec) {
  const sheetXmlFiles = [];
  const wbSheetsXml = [];
  const relsXml = [];
  const ctOverrides = [];

  sheetsSpec.forEach((sh, idx) => {
    const sNum = idx + 1;
    const rowsXml = sh.rows
      .map((row) => {
        const rNum = row.r;
        const cellsXml = Object.entries(row.cells)
          .map(([col, v]) => {
            const ref = `${col}${rNum}`;
            if (v && typeof v === "object" && typeof v.f === "string") {
              if (typeof v.v === "number") {
                return `<c r="${ref}"><f>${escapeXml(v.f)}</f><v>${v.v}</v></c>`;
              }
              return `<c r="${ref}" t="str"><f>${escapeXml(v.f)}</f><v>${escapeXml(String(v.v == null ? "" : v.v))}</v></c>`;
            }
            if (typeof v === "number") {
              return `<c r="${ref}"><v>${v}</v></c>`;
            }
            return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(String(v))}</t></is></c>`;
          })
          .join("");
        return `<row r="${rNum}">${cellsXml}</row>`;
      })
      .join("");

    sheetXmlFiles.push({
      name: `xl/worksheets/sheet${sNum}.xml`,
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`,
    });
    const stateAttr = sh.state ? ` state="${sh.state}"` : "";
    wbSheetsXml.push(`<sheet name="${escapeXml(sh.name)}" sheetId="${sNum}"${stateAttr} r:id="rId${sNum}"/>`);
    relsXml.push(
      `<Relationship Id="rId${sNum}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sNum}.xml"/>`,
    );
    ctOverrides.push(
      `<Override PartName="/xl/worksheets/sheet${sNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    );
  });

  return buildZipBufferPure([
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
  ]);
}

function toArrayBuffer(nodeBuf) {
  return nodeBuf.buffer.slice(nodeBuf.byteOffset, nodeBuf.byteOffset + nodeBuf.byteLength);
}

async function blobToBuffer(blobOrBytes) {
  if (Buffer.isBuffer(blobOrBytes)) return blobOrBytes;
  if (blobOrBytes instanceof Uint8Array) return Buffer.from(blobOrBytes);
  if (blobOrBytes instanceof ArrayBuffer) return Buffer.from(new Uint8Array(blobOrBytes));
  if (blobOrBytes && typeof blobOrBytes.arrayBuffer === "function") {
    return Buffer.from(await blobOrBytes.arrayBuffer());
  }
  if (blobOrBytes && blobOrBytes.blob && typeof blobOrBytes.blob.arrayBuffer === "function") {
    return Buffer.from(await blobOrBytes.blob.arrayBuffer());
  }
  if (blobOrBytes && blobOrBytes.blobBytes) {
    return Buffer.from(blobOrBytes.blobBytes);
  }
  if (blobOrBytes && blobOrBytes.bytes) {
    return Buffer.from(blobOrBytes.bytes);
  }
  throw new Error("Unsupported export output type; expected Blob, ArrayBuffer, or Uint8Array");
}

// ---------------------------------------------------------------------------
// 2. HTML Static Contract & Engine Sandbox Loader
// ---------------------------------------------------------------------------

function extractScriptBlocks(html) {
  const blocks = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] || "";
    const idM = /\bid\s*=\s*["']([^"']+)["']/i.exec(attrs);
    blocks.push({
      id: idM ? idM[1] : null,
      attrs,
      code: m[2],
      index: m.index,
    });
  }
  return blocks;
}

function loadReconcileEngineFromHtml(html) {
  const blocks = extractScriptBlocks(html);
  const diagIdx = html.indexOf("document.scripts[1]");
  assert.ok(diagIdx > 0, "Index.html should still contain document.scripts[1] diagnostic block");

  // Ensure original scripts[0] and scripts[1] precede any dq-reconcile-* scripts
  assert.ok(
    blocks.length >= 4 &&
      blocks[1].code.includes("DQ_BRANCHES") &&
      blocks[1].code.includes("function boot"),
    "document.scripts[1] must remain the main application script containing DQ_BRANCHES and boot() — do not insert <script> before it",
  );

  const reconcileScripts = blocks.filter((b) => b.id && b.id.startsWith("dq-reconcile-"));
  for (const rs of reconcileScripts) {
    assert.ok(
      rs.index > blocks[1].index,
      `Script #${rs.id} must be appended after document.scripts[1]`,
    );
    // GAS HtmlService scriptlet check: no unescaped <?xml or <? inside inline scripts
    assert.ok(
      !/<\?xml/i.test(rs.code),
      `Script #${rs.id} contains unescaped '<?xml' which breaks Google Apps Script HtmlService template parser`,
    );
    assert.ok(
      !/<\?(?!=)/i.test(rs.code),
      `Script #${rs.id} contains raw '<?' sequence; use '\\x3c?' instead`,
    );
  }

  const engineBlock = blocks.find((b) => b.id === "dq-reconcile-engine");
  assert.ok(engineBlock, 'Missing <script id="dq-reconcile-engine"> in Index.html');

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
    WeakMap,
    WeakSet,
    RegExp,
    Error,
    TypeError,
    RangeError,
    JSON,
    Promise,
    Uint8Array,
    Uint16Array,
    Uint32Array,
    Int8Array,
    Int16Array,
    Int32Array,
    Float64Array,
    DataView,
    ArrayBuffer,
    TextEncoder,
    TextDecoder,
    Blob,
    DecompressionStream,
    CompressionStream: typeof CompressionStream === "function" ? CompressionStream : undefined,
    Response,
    ReadableStream: typeof ReadableStream === "function" ? ReadableStream : undefined,
    performance,
    setTimeout,
    clearTimeout,
    atob: (b64) => Buffer.from(b64, "base64").toString("binary"),
    btoa: (str) => Buffer.from(str, "binary").toString("base64"),
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  // Intentionally omit DOMParser / document to prove pure-JS Worker safety!

  vm.createContext(sandbox);
  vm.runInContext(engineBlock.code, sandbox, { filename: "Index.html#dq-reconcile-engine" });

  assert.ok(sandbox.DQReconcile && typeof sandbox.DQReconcile === "object", "window.DQReconcile must be exported");
  return sandbox.DQReconcile;
}

// ---------------------------------------------------------------------------
// 3. Engine Contract Adapters (Strict: throws clearly if method missing)
// ---------------------------------------------------------------------------

function requireFn(obj, names, label) {
  for (const name of names) {
    if (typeof obj[name] === "function") return obj[name].bind(obj);
  }
  throw new AssertionErrorLike(`DQReconcile missing required method ${label} (tried: ${names.join(", ")})`);
}

class AssertionErrorLike extends assert.AssertionError {
  constructor(message) {
    super({ message });
  }
}

function makeExcelSerial(year, month, day) {
  const utcMs = Date.UTC(year, month - 1, day);
  const epochMs = Date.UTC(1899, 11, 30);
  return Math.round((utcMs - epochMs) / 86400000);
}

// ---------------------------------------------------------------------------
// 4. Test Runner
// ---------------------------------------------------------------------------

async function runTests() {
  const results = [];
  const metrics = {};

  async function test(name, fn) {
    const t0 = performance.now();
    try {
      await fn();
      const ms = performance.now() - t0;
      results.push({ name, ok: true, ms });
      console.log(`  PASS  ${name} (${ms.toFixed(1)} ms)`);
    } catch (err) {
      const ms = performance.now() - t0;
      results.push({ name, ok: false, ms, err });
      console.error(`  FAIL  ${name} (${ms.toFixed(1)} ms)\n    ${err && err.stack ? err.stack : err}`);
    }
  }

  console.log("=== ĐỒNG QUÊ Reconciliation Acceptance Suite ===");

  let html;
  let engine;

  await test("0. Index.html GAS HtmlService safety & DQReconcile sandbox load (no DOMParser)", async () => {
    html = fs.readFileSync(INDEX_HTML_PATH, "utf8");
    engine = loadReconcileEngineFromHtml(html);
  });

  if (!engine) {
    console.error("\nEngine not loaded; aborting remaining runtime checks.");
    process.exit(1);
  }

  let wb1Buf;
  let wb2Buf;
  if (fs.existsSync(WB1_PATH) && fs.existsSync(WB2_PATH)) {
    wb1Buf = fs.readFileSync(WB1_PATH);
    wb2Buf = fs.readFileSync(WB2_PATH);
  } else {
    const { buildSyntheticReferenceWorkbooks } = require("./fixtures/reconcile-fixtures");
    const synth = buildSyntheticReferenceWorkbooks({ buildMinimalXlsx, makeExcelSerial });
    wb1Buf = synth.wb1Buf;
    wb2Buf = synth.wb2Buf;
    console.log("  [INFO] Using deterministic synthetic WB1/WB2 reference workbooks");
  }

  const parseWorkbook = requireFn(engine, ["parseXlsxBuffer", "parseWorkbook"], "parseXlsxBuffer");
  const normalizeForMatch = requireFn(engine, ["normalizeForMatch"], "normalizeForMatch");
  const matchWorkbooks = requireFn(engine, ["matchWorkbooks", "matchRecords"], "matchWorkbooks");
  const reconcileAndCalculate = requireFn(engine, ["reconcileAndCalculate", "reconcileWorkbooks"], "reconcileAndCalculate");
  const buildReconcileXlsxBlob = requireFn(engine, ["buildReconcileXlsxBlob"], "buildReconcileXlsxBlob");
  const extractXlsxSheetsPure = requireFn(engine, ["extractXlsxSheetsPure"], "extractXlsxSheetsPure");

  function calcSingleRecord(rec, opts) {
    const synthWb = {
      sourceKind: rec.sourceKind || "attendance",
      fileName: "synth.xlsx",
      period: opts.period || "2026-11",
      daysInMonth: opts.daysInMonth || 30,
      standardDays: opts.standardDays || rec.standardDays || 28,
      detectedHolidays: opts.detectedHolidays || [],
      records: [rec],
    };
    const isPayrollOnly = rec.sourceKind === "payroll";
    const m = isPayrollOnly ? matchWorkbooks(null, synthWb) : matchWorkbooks(synthWb, null);
    const res = reconcileAndCalculate(m, {
      activePeriod: opts.period || "2026-11",
      standardDays: opts.standardDays || rec.standardDays || 28,
      priorityMode: isPayrollOnly ? "payroll" : "attendance",
      wdMode: opts.wdMode || "exact",
      holidayDays: opts.holidayDays || new Set(),
      holidayAlreadyMultipliedMap: opts.holidayAlreadyMultipliedMap || {},
    });
    return res.rows[0];
  }

  let wb1Parsed;
  let wb2Parsed;
  let matchResult;
  let reconciled;

  // -------------------------------------------------------------------------
  // Group 1: WB1 Parsing (Cây_Trâm_Giờ_Công_T11-_2026_Chuẩn.xlsx)
  // -------------------------------------------------------------------------
  await test("1.1 WB1 parsing: 50 employees (26 PT + 24 FT/OL), period 2026-11, standardDays 28", async () => {
    const t0 = performance.now();
    wb1Parsed = await parseWorkbook(toArrayBuffer(wb1Buf), {
      sourceKind: "attendance",
      fileName: "Cây_Trâm_Giờ_Công_T11-_2026_Chuẩn.xlsx",
    });
    metrics.wb1ParseMs = performance.now() - t0;

    assert.strictEqual(wb1Parsed.sourceKind, "attendance");
    assert.strictEqual(wb1Parsed.period, "2026-11");
    assert.strictEqual(wb1Parsed.daysInMonth, 30);
    assert.strictEqual(wb1Parsed.standardDays, 28);
    assert.strictEqual(wb1Parsed.records.length, 50, `Expected 50 employees in WB1, got ${wb1Parsed.records.length}`);

    const ptSheetRows = wb1Parsed.records.filter((r) => /PT/i.test(r.sheetName));
    const ftSheetRows = wb1Parsed.records.filter((r) => /FT/i.test(r.sheetName));
    assert.strictEqual(ptSheetRows.length, 26, `Expected 26 PT sheet rows, got ${ptSheetRows.length}`);
    assert.strictEqual(ftSheetRows.length, 24, `Expected 24 FT sheet rows, got ${ftSheetRows.length}`);

    // Level / PositionCode coverage
    const codes = new Set(wb1Parsed.records.map((r) => r.positionCode));
    for (const expectedCode of ["PT1", "PT2", "PT3", "PT4", "TC", "FT", "OL"]) {
      assert.ok(codes.has(expectedCode), `Expected positionCode '${expectedCode}' in WB1 parsed records (got ${[...codes]})`);
    }

    // Thành Bếp Nướng standardHoursPerDay === 13
    const thanh = wb1Parsed.records.find((r) => /thành bếp nướng/i.test(r.name));
    assert.ok(thanh, "Expected Thành Bếp Nướng in WB1");
    assert.strictEqual(thanh.standardHoursPerDay, 13, `Thành Bếp Nướng standardHoursPerDay should be 13, got ${thanh.standardHoursPerDay}`);
    assert.strictEqual(thanh.payType, "monthly");

    // Placeholder '31' in FT sheet must be ignored
    for (const r of wb1Parsed.records) {
      assert.ok(!r.dailyRawHours[31], `Day 31 should not exist in 30-day 2026-11 WB1 for ${r.name}`);
    }

    // Positive Bù/Trừ Lương (AV > 0) -> otherBonus
    const hiep = wb1Parsed.records.find((r) => /Trần Hoàng Hiệp/i.test(r.name));
    assert.ok(hiep, "Expected Trần Hoàng Hiệp in WB1");
    assert.strictEqual(hiep.otherBonus, 1000000);
    assert.strictEqual(hiep.penaltyDeduction, 0);
  });

  await test("1.2 WB1 holiday detection (2026-11-24 Lễ x2), de-doubling & formula parity <= 1 VNĐ", async () => {
    assert.ok(Array.isArray(wb1Parsed.detectedHolidays) && wb1Parsed.detectedHolidays.length >= 1, "Expected detectedHolidays on WB1");
    const h24 = wb1Parsed.detectedHolidays.find((h) => h.day === 24);
    assert.ok(h24, "Expected day 24 (2026-11-24) detected as holiday");
    assert.strictEqual(h24.date, "2026-11-24");
    assert.strictEqual(h24.multiplier, 2);
    assert.strictEqual(h24.alreadyMultipliedInCells, true, "WB1 day 24 cells are pre-doubled in Excel");

    // AD28=48 -> 24, AD32=36 -> 18, AD33=36 -> 18, AE14=39.28 -> 19.64
    const beHai = wb1Parsed.records.find((r) => /Nguyễn Thị Bé Hai/i.test(r.name));
    assert.ok(beHai, "Expected Nguyễn Thị Bé Hai");
    assert.strictEqual(beHai.dailyLiteralHours[24], 48);
    assert.strictEqual(beHai.dailyRawHours[24], 24);

    const anhSon = wb1Parsed.records.find((r) => /^Anh Sơn$/i.test(r.name.trim()));
    const anhNi = wb1Parsed.records.find((r) => /^Anh Ní$/i.test(r.name.trim()));
    assert.ok(anhSon && anhNi, "Expected Anh Sơn and Anh Ní");
    assert.strictEqual(anhSon.dailyLiteralHours[24], 36);
    assert.strictEqual(anhSon.dailyRawHours[24], 18);
    assert.strictEqual(anhNi.dailyLiteralHours[24], 36);
    assert.strictEqual(anhNi.dailyRawHours[24], 18);

    const quyen = wb1Parsed.records.find((r) => /Mai Công Quyền/i.test(r.name));
    assert.ok(quyen, "Expected Mai Công Quyền");
    assert.ok(Math.abs(quyen.dailyLiteralHours[24] - 39.28) < 1e-6);
    assert.ok(Math.abs(quyen.dailyRawHours[24] - 19.64) < 1e-6);

    // Formula parity with WB1 reported gross/net (<= 1 VNĐ)
    const holidaySet = new Set([24]);
    // 4 rows in WB1 Cây Trâm FT have allowance in col AS that WB1's own Excel formula AV omitted (+AS missing)
    const wb1OmittedAllowanceRows = new Set([9, 17, 29, 30]);
    for (const r of wb1Parsed.records) {
      const calc = calcSingleRecord(r, {
        period: "2026-11",
        daysInMonth: 30,
        holidayDays: holidaySet,
        holidayAlreadyMultipliedMap: { 24: true },
        wdMode: "exact",
        standardDays: 28,
      });
      if (r.reportedGross != null) {
        assert.ok(
          Math.abs((calc.basePay + calc.holidayPay) - r.reportedGross) <= 1,
          `WB1 base+holiday parity failed for ${r.name}: calc=${calc.basePay + calc.holidayPay} vs reported=${r.reportedGross}`,
        );
      }
      if (r.reportedNet != null) {
        if (/FT/i.test(r.sheetName) && wb1OmittedAllowanceRows.has(r.rowNumber)) {
          // Either matches reportedNet directly or differs by exactly r.allowance (the omitted +AS in WB1 sheet)
          const diff = Math.abs(calc.netPay - r.reportedNet);
          assert.ok(
            diff <= 1 || Math.abs(diff - r.allowance) <= 1,
            `WB1 FT omitted-AS row ${r.rowNumber} (${r.name}) unexpected diff=${diff} (allowance=${r.allowance})`,
          );
        } else {
          assert.ok(
            Math.abs(calc.netPay - r.reportedNet) <= 1,
            `WB1 netPay parity failed for ${r.name} (r${r.rowNumber}): calc=${calc.netPay} vs reported=${r.reportedNet}`,
          );
        }
      }
    }
  });

  await test("1.3 Synthetic WB1 negative Bù/Trừ Lương (AV < 0) routes to penaltyDeduction & non-doubled holiday detection", async () => {
    const d1 = makeExcelSerial(2026, 11, 1);
    const d2 = makeExcelSerial(2026, 11, 2); // Marked Lễ x2 with normal 8h (not pre-doubled)
    const synthBuf = buildMinimalXlsx([
      {
        name: "Cây Trâm PT T11.2026",
        rows: [
          { r: 3, cells: { I: "Lễ" } },
          { r: 4, cells: { G: "Month", H: 11, I: 2, J: 2026 } },
          {
            r: 6,
            cells: {
              A: "No", B: "Name", C: "Position", D: "Code", E: "NGÀY SINH", F: "DOC", G: "Level",
              H: d1, I: d2, AM: "WD", AN: "WH", AR: "$/h", AS: "Lương", AT: "Trừ Tiền ĐP", AU: "Ứng Lương", AV: "Bù/Trừ Lương", AW: "Thực Nhận Còn Lại",
            },
          },
          {
            r: 7,
            cells: {
              A: 1, B: "Nguyễn Văn Test", C: "Phục vụ", D: "", G: "PT2",
              H: 6, I: 8, AM: 2, AN: 14, AR: 25000, AS: 350000, AT: 50000, AU: 0, AV: -250000, AW: 50000,
            },
          },
        ],
      },
    ]);

    const parsedSynth = await parseWorkbook(toArrayBuffer(synthBuf), {
      sourceKind: "attendance",
      fileName: "synth-wb1.xlsx",
    });
    assert.strictEqual(parsedSynth.records.length, 1);
    const rec = parsedSynth.records[0];
    assert.strictEqual(rec.positionCode, "PT2");
    assert.strictEqual(rec.otherBonus, 0, "Negative AV must NOT go into otherBonus");
    assert.strictEqual(rec.penaltyDeduction, 250000, "Negative AV must route Math.abs(AV) to penaltyDeduction");

    const h2 = parsedSynth.detectedHolidays.find((h) => h.day === 2);
    assert.ok(h2, "Expected day 2 holiday detected");
    assert.strictEqual(h2.alreadyMultipliedInCells, false, "8h in holiday cell must NOT trigger alreadyMultipliedInCells=true");
    assert.strictEqual(rec.dailyRawHours[2], 8);
    assert.strictEqual(rec.dailyLiteralHours[2], 8);

    const calc = calcSingleRecord(rec, {
      period: "2026-11",
      daysInMonth: 30,
      holidayDays: new Set([2]),
      holidayAlreadyMultipliedMap: { 2: false },
      wdMode: "exact",
    });
    // Base hours = 6 + 8 = 14 -> 350,000; holiday bonus = 8 -> 200,000; gross = 550,000; ded = 50,000 + 250,000 = 300,000; net = 250,000
    assert.strictEqual(calc.basePay, 350000);
    assert.strictEqual(calc.holidayPay, 200000);
    assert.strictEqual(calc.netPay, 250000);
  });

  // -------------------------------------------------------------------------
  // Group 2: WB2 Parsing (BẢNG_LƯƠNG_NVK_T10.2026.xlsx)
  // -------------------------------------------------------------------------
  await test("2.1 WB2 parsing: skips hidden Củi sheets, reads DSNV (72), emits 54 active (52 BL + 2 LĐ NGOÀI), separates catalogOnlyRecords", async () => {
    const t0 = performance.now();
    wb2Parsed = await parseWorkbook(toArrayBuffer(wb2Buf), {
      sourceKind: "payroll",
      fileName: "BẢNG_LƯƠNG_NVK_T10.2026.xlsx",
    });
    metrics.wb2ParseMs = performance.now() - t0;

    assert.strictEqual(wb2Parsed.sourceKind, "payroll");
    assert.strictEqual(wb2Parsed.period, "2026-10");
    assert.strictEqual(wb2Parsed.daysInMonth, 31);

    // Must not contain any records from hidden sheets Củi PT/FT T05.2026
    for (const r of wb2Parsed.records) {
      assert.ok(!/Củi/i.test(r.sheetName), `Hidden sheet ${r.sheetName} leaked into records`);
    }

    assert.strictEqual(wb2Parsed.records.length, 54, `Expected 54 active records (52 BL + 2 LĐ NGOÀI), got ${wb2Parsed.records.length}`);

    const contractors = wb2Parsed.records.filter((r) => r.externalContractor === true);
    assert.strictEqual(contractors.length, 2, `Expected 2 externalContractor records (001, 002), got ${contractors.length}`);
    assert.ok(contractors.some((r) => r.id === "001" && /Anh Sơn/i.test(r.name)));
    assert.ok(contractors.some((r) => r.id === "002" && /Anh Ní/i.test(r.name)));

    // catalogOnlyRecords must exist and represent DSNV-only rows not in BL/LĐ NGOÀI
    assert.ok(Array.isArray(wb2Parsed.catalogOnlyRecords), "Expected catalogOnlyRecords array on WB2 parsed result");
    assert.ok(
      wb2Parsed.catalogOnlyRecords.length >= 15 && wb2Parsed.catalogOnlyRecords.length <= 25,
      `Expected ~20 DSNV-only records in catalogOnlyRecords, got ${wb2Parsed.catalogOnlyRecords.length}`,
    );
    const totalCatalogCount = wb2Parsed.records.length + wb2Parsed.catalogOnlyRecords.length;
    assert.ok(
      totalCatalogCount >= 72,
      `Expected DSNV + LĐ NGOÀI total >= 72, got ${totalCatalogCount}`,
    );
  });

  await test("2.2 WB2 individual sheets: C4/D4 IDs, split shifts summed per day, NGOAN & day-unit sheets prioritize col F * stdHours over col E", async () => {
    // NGOAN (ID 23, stdHours 12):
    // Day 1 (r6/r7): r6 has F=0.6 (E=""), r7 has E=1.46666 (F=""). Wait: r6 F=0.6*12=7.2; r7 F is empty -> fallback E or only F?
    // Day 5 (r14): E=6.483333, F=0.5 -> MUST use F*12 = 6.0 (NOT E=6.4833!)
    const ngoan = wb2Parsed.records.find((r) => r.id === "23" || /NGUYỄN THỊ NGOAN/i.test(r.name));
    assert.ok(ngoan, "Expected NGUYỄN THỊ NGOAN (ID 23) in WB2");
    assert.strictEqual(ngoan.standardHoursPerDay, 12);
    assert.ok(
      Math.abs((ngoan.dailyRawHours[5] || 0) - 6.0) < 1e-4,
      `NGOAN day 5 must prioritize col F (0.5 * 12 = 6.0) over col E (6.4833), got ${ngoan.dailyRawHours[5]}`,
    );

    // Day-unit total hours for NGOAN: BL KHU TRONG H13 = 12 * 27.85 = 334.2 (approx, depending on row 7 fallback; verify close to reportedWH)
    const ngoanSum = Object.values(ngoan.dailyRawHours).reduce((a, b) => a + b, 0);
    assert.ok(ngoanSum > 300, `Expected NGOAN summed hours > 300, got ${ngoanSum}`);

    // Verify all 6 day-unit sheets (NGOAN, THẮM, DÌ 2, DÌ 5, DÌ LỆ, CHỊ QUYÊN) loaded daily hours
    for (const namePat of [/NGOAN/i, /THẮM/i, /BÉ HAI/i, /DÌ NĂM/i, /HỒ THỊ LỆ/i, /MINH QUYÊN/i]) {
      const rec = wb2Parsed.records.find((r) => namePat.test(r.name));
      assert.ok(rec, `Expected ${namePat} in WB2 records`);
      const nonZeroDays = Object.values(rec.dailyRawHours).filter((h) => h > 0).length;
      assert.ok(nonZeroDays >= 10, `Expected >= 10 working days parsed for ${rec.name}, got ${nonZeroDays}`);
    }

    // Verify D4 ID sheet (e.g., YẾN LINH ID 28 or NGOAN ID 23) and split-shift summing on an E-unit sheet (e.g., YẾN NHI / MINH TRUNG)
    const yenLinh = wb2Parsed.records.find((r) => r.id === "28");
    assert.ok(yenLinh && Object.values(yenLinh.dailyRawHours).some((h) => h > 0), "Expected YẾN LINH (ID 28) daily hours parsed");

    const minhTrung = wb2Parsed.records.find((r) => r.id === "59");
    assert.ok(minhTrung, "Expected MINH TRUNG (ID 59)");
    const minhTrungHours = Object.values(minhTrung.dailyRawHours).reduce((a, b) => a + b, 0);
    assert.ok(
      minhTrung.reportedWH != null && Math.abs(minhTrungHours - minhTrung.reportedWH) <= 0.5,
      `MINH TRUNG summed split shifts (${minhTrungHours}) should match reportedWH (${minhTrung.reportedWH})`,
    );

    // WB2 formula parity check (floor_half) on BL KHU TRONG + BL KHU NGOÀI
    // Note: 3 rows in WB2 BL have broken/stale cached formulas in source (NGUYỄN THANH NHÂN N14 cleared to 0;
    // NGUYỄN TRỌNG PHÚC H16 -> PHÚC BN!C69=0 while col F has entries; MÃ QUỐC BẢO H31 -> BIN!C38 cached 0 while BIN has 12.25h)
    for (const r of wb2Parsed.records) {
      if (r.externalContractor || r.reportedGross == null) continue;
      const calc = calcSingleRecord(r, {
        period: "2026-10",
        daysInMonth: 31,
        holidayDays: new Set(),
        wdMode: "floor_half",
        standardDays: r.standardDays || 29,
      });
      if ((/NGUYỄN THANH NHÂN|NGUYỄN TRỌNG PHÚC|MÃ QUỐC BẢO/i.test(r.name)) && r.reportedGross === 0) {
        assert.ok(calc.totalBaseHours > 0, `Expected recovered daily hours > 0 for WB2 broken/stale-cache row ${r.name}`);
        continue;
      }
      assert.ok(
        Math.abs(calc.grossPay - r.reportedGross) <= 2,
        `WB2 gross parity failed for ${r.name} (ID ${r.id}): calc=${calc.grossPay} vs reported=${r.reportedGross}`,
      );
      if (r.reportedNet != null) {
        assert.ok(
          Math.abs(calc.netPay - r.reportedNet) <= 2,
          `WB2 net parity failed for ${r.name} (ID ${r.id}): calc=${calc.netPay} vs reported=${r.reportedNet}`,
        );
      }
    }
  });

  // -------------------------------------------------------------------------
  // Group 3: Bijective 1-to-1 Matching & Discrepancies
  // -------------------------------------------------------------------------
  await test("3.1 Normalization & Bijective 1-to-1 matching: exact pairs, fuzzy pairs (needsConfirmation), no double links, no false positives", async () => {
    assert.strictEqual(normalizeForMatch("Nguyễn Thị Thiên ****"), "NGUYEN THI THIEN");
    assert.strictEqual(normalizeForMatch("Cô Hiền ( Tạp Vụ )"), "CO HIEN");
    assert.ok(normalizeForMatch("Dì 5").includes("NAM") || normalizeForMatch("Dì 5") === normalizeForMatch("DÌ NĂM"));

    const t0 = performance.now();
    matchResult = matchWorkbooks(wb1Parsed, wb2Parsed);
    metrics.matchMs = performance.now() - t0;

    reconciled = reconcileAndCalculate(matchResult, {
      priorityMode: "hybrid",
      wdMode: "exact",
      activePeriod: "2026-11",
      standardDays: 28,
      holidayDays: new Set([24]),
      holidayAlreadyMultipliedMap: { 24: true },
    });

    const rows = reconciled.rows;
    assert.ok(Array.isArray(rows) && rows.length > 50, "Expected reconciled rows array");

    // Cross-month periodMismatch flag (2026-11 vs 2026-10)
    assert.strictEqual(reconciled.periodMismatch, true, "Expected periodMismatch === true for 2026-11 vs 2026-10");
    assert.strictEqual(reconciled.activePeriod, "2026-11");

    // Bijective check: no att.uid appears twice, no pay.uid appears twice
    const seenAtt = new Set();
    const seenPay = new Set();
    for (const row of rows) {
      if (row.attendance) {
        assert.ok(!seenAtt.has(row.attendance.uid), `Duplicate attendance link for ${row.attendance.name} (${row.attendance.uid})`);
        seenAtt.add(row.attendance.uid);
      }
      if (row.payroll) {
        assert.ok(!seenPay.has(row.payroll.uid), `Duplicate payroll link for ${row.payroll.name} (${row.payroll.uid})`);
        seenPay.add(row.payroll.uid);
      }
    }
    assert.strictEqual(seenAtt.size, wb1Parsed.records.length, "All 50 WB1 attendance records must appear exactly once");
    assert.strictEqual(seenPay.size, wb2Parsed.records.length, "All 54 WB2 payroll records must appear exactly once");

    const findMatchedRow = (attPat) => rows.find((r) => r.attendance && attPat.test(r.attendance.name));

    // Exact name matches
    for (const exactPat of [/Nguyễn Hoàng Sơn/i, /Phan Ngọc Trâm Anh/i]) {
      const mRow = findMatchedRow(exactPat);
      assert.ok(mRow && mRow.payroll, `Expected exact match for ${exactPat}`);
      assert.strictEqual(mRow.matchType, "name_exact");
    }

    // Fuzzy suggestions requiring confirmation
    const expectedFuzzyPairs = [
      [/Bùi Thị Yến Linh/i, /YẾN LINH/i],
      [/Gia hy/i, /TRẦN GIA HY/i],
      [/^Dì 5$/i, /DÌ NĂM/i],
      [/Vũ Thị Lan/i, /VI THỊ LAN/i],
      [/Thành Bếp Nướng/i, /^THÀNH$/i],
      [/Cô Hiền \( Tạp Vụ \)/i, /CÔ HIỀN/i],
      [/Nguyễn Thị Thiên \*\*\*\*/i, /NGUYỄN THỊ THIÊN/i],
    ];
    for (const [attPat, payPat] of expectedFuzzyPairs) {
      const mRow = findMatchedRow(attPat);
      assert.ok(mRow && mRow.payroll, `Expected fuzzy match for ${attPat} -> ${payPat}`);
      assert.ok(
        payPat.test(mRow.payroll.name),
        `Expected ${attPat} matched with ${payPat}, got ${mRow.payroll.name}`,
      );
      assert.strictEqual(
        mRow.needsConfirmation,
        true,
        `Fuzzy/noisy match ${mRow.attendance.name} <-> ${mRow.payroll.name} must have needsConfirmation === true`,
      );
    }

    // Single-file employees must NOT be falsely auto-matched
    for (const singlePat of [/Cao Thị Kim Xuyến/i, /Nguyễn Anh Khang/i, /Võ Đặng Anh Đào/i]) {
      const mRow = findMatchedRow(singlePat);
      assert.ok(mRow, `Expected attendance-only row for ${singlePat}`);
      assert.strictEqual(
        mRow.payroll,
        null,
        `Single-file employee ${mRow.attendance.name} must NOT be falsely auto-matched (got ${mRow.payroll?.name})`,
      );
      assert.strictEqual(mRow.matchType, "attendance_only");
    }
  });

  await test("3.2 Rate discrepancies flagged & manual link / priority / cell override updates state", async () => {
    const thu = reconciled.rows.find((r) => r.attendance && /Trần Thị Thu/i.test(r.attendance.name));
    assert.ok(thu && thu.payroll, "Expected matched Trần Thị Thu");
    assert.strictEqual(thu.attendance.rate, 26000);
    assert.strictEqual(thu.payroll.rate, 24000);
    assert.strictEqual(thu.rateConflict, true, "Trần Thị Thu rate diff (26000 vs 24000) must be flagged");

    const trinh = reconciled.rows.find((r) => r.attendance && /Nguyễn Thị Hoàng Trinh/i.test(r.attendance.name));
    assert.ok(trinh && trinh.payroll, "Expected matched Nguyễn Thị Hoàng Trinh");
    assert.strictEqual(trinh.attendance.rate, 6400000);
    assert.strictEqual(trinh.payroll.rate, 6500000);
    assert.strictEqual(trinh.rateConflict, true, "Trinh rate diff (6400000 vs 6500000) must be flagged");

    // Verify confirmedUids clears needsConfirmation
    const yLinh = reconciled.rows.find((r) => r.attendance && /Bùi Thị Yến Linh/i.test(r.attendance.name));
    assert.strictEqual(yLinh.needsConfirmation, true);
    const confirmedState = reconcileAndCalculate(matchResult, {
      priorityMode: "hybrid",
      wdMode: "exact",
      activePeriod: "2026-11",
      standardDays: 28,
      holidayDays: new Set([24]),
      holidayAlreadyMultipliedMap: { 24: true },
      confirmedUids: new Set([yLinh.rowUid]),
    });
    const yLinhAfter = confirmedState.rows.find((r) => r.rowUid === yLinh.rowUid);
    assert.strictEqual(yLinhAfter.needsConfirmation, false);

    // Verify cell override via rowOverrides (dailyHours & rate)
    const beforeNet = thu.netPay;
    const beforeDay1 = thu.dailyBaseHours[1] || 0;
    const overriddenState = reconcileAndCalculate(matchResult, {
      priorityMode: "hybrid",
      wdMode: "exact",
      activePeriod: "2026-11",
      standardDays: 28,
      holidayDays: new Set([24]),
      holidayAlreadyMultipliedMap: { 24: true },
      rowOverrides: {
        [thu.rowUid]: { dailyHours: { 1: beforeDay1 + 4 }, rate: 30000 },
      },
    });
    const thuAfter = overriddenState.rows.find((r) => r.rowUid === thu.rowUid);
    assert.strictEqual(thuAfter.rate, 30000, "Rate override must update rate to 30000");
    assert.ok(thuAfter.netPay > beforeNet, "Editing day 1 hours +4 & rate override must increase netPay immediately");

    // Verify priorityMode switching: attendance vs payroll
    const attPriState = reconcileAndCalculate(matchResult, {
      priorityMode: "attendance",
      wdMode: "exact",
      activePeriod: "2026-11",
      standardDays: 28,
      holidayDays: new Set([24]),
    });
    const payPriState = reconcileAndCalculate(matchResult, {
      priorityMode: "payroll",
      wdMode: "exact",
      activePeriod: "2026-11",
      standardDays: 28,
      holidayDays: new Set([24]),
    });
    const thuAtt = attPriState.rows.find((r) => r.rowUid === thu.rowUid);
    const thuPay = payPriState.rows.find((r) => r.rowUid === thu.rowUid);
    assert.strictEqual(thuAtt.rate, 26000, "priorityMode='attendance' must select WB1 rate 26000");
    assert.strictEqual(thuPay.rate, 24000, "priorityMode='payroll' must select WB2 rate 24000");

    // Verify manualLinks (same payType: Cao Thị Kim Xuyến PT <-> HUỲNH NGỌC MINH THƯ PT)
    const xuyen = reconciled.rows.find((r) => r.attendance && /Cao Thị Kim Xuyến/i.test(r.attendance.name));
    const minhThu = reconciled.rows.find((r) => r.payroll && /HUỲNH NGỌC MINH THƯ/i.test(r.payroll.name));
    assert.ok(xuyen && !xuyen.payroll && minhThu && !minhThu.attendance, "Expected unmatched PT pair for manual link");
    const manualLinkedState = reconcileAndCalculate(matchResult, {
      priorityMode: "hybrid",
      activePeriod: "2026-11",
      manualLinks: { [xuyen.attendance.uid]: minhThu.payroll.uid },
    });
    assert.strictEqual(
      manualLinkedState.rows.length,
      reconciled.rows.length - 1,
      "manualLinks must merge 2 single-source rows into 1 (row count - 1)",
    );
    const mergedManual = manualLinkedState.rows.find(
      (r) => r.attendance?.uid === xuyen.attendance.uid && r.payroll?.uid === minhThu.payroll.uid,
    );
    assert.ok(mergedManual, "Expected merged row from manualLinks");
    assert.strictEqual(mergedManual.status, "manual_linked");
    assert.strictEqual(mergedManual.matchType, "manual");
    assert.strictEqual(mergedManual.needsConfirmation, false);

    // Verify unlinkedUids splits an exact matched pair back into 2 single-source rows
    const sonExact = reconciled.rows.find((r) => r.attendance && /Nguyễn Hoàng Sơn/i.test(r.attendance.name));
    assert.ok(sonExact && sonExact.payroll, "Expected matched Nguyễn Hoàng Sơn");
    const unlinkedState = reconcileAndCalculate(matchResult, {
      priorityMode: "hybrid",
      activePeriod: "2026-11",
      unlinkedUids: new Set([sonExact.rowUid]),
    });
    assert.strictEqual(
      unlinkedState.rows.length,
      reconciled.rows.length + 1,
      "unlinkedUids must split 1 matched pair into 2 unmatched rows (row count + 1)",
    );
    const sonAttOnly = unlinkedState.rows.find((r) => r.attendance?.uid === sonExact.attendance.uid && !r.payroll);
    const sonPayOnly = unlinkedState.rows.find((r) => r.payroll?.uid === sonExact.payroll.uid && !r.attendance);
    assert.ok(sonAttOnly && sonAttOnly.matchType === "attendance_only");
    assert.ok(sonPayOnly && sonPayOnly.matchType === "payroll_only");

    // Verify cross-payType (PT vs FT) manual linking protection (never multiply hourly hours by monthly salary!)
    const khangPt = reconciled.rows.find((r) => r.attendance && /Nguyễn Anh Khang/i.test(r.attendance.name));
    const nhanFt = reconciled.rows.find((r) => r.payroll && /Nguyễn Thanh Nhân/i.test(r.payroll.name));
    assert.ok(khangPt && khangPt.attendance.payType === "hourly");
    assert.ok(nhanFt && nhanFt.payroll.payType === "monthly");
    const crossPayState = reconcileAndCalculate(matchResult, {
      priorityMode: "hybrid",
      activePeriod: "2026-11",
      manualLinks: { [khangPt.attendance.uid]: nhanFt.payroll.uid },
    });
    const crossRow = crossPayState.rows.find(
      (r) => r.attendance?.uid === khangPt.attendance.uid && r.payroll?.uid === nhanFt.payroll.uid,
    );
    if (crossRow) {
      // If allowed in state, must flag payTypeMismatch and NEVER multiply hourly hours by 7,000,000 monthly rate
      assert.strictEqual(crossRow.payTypeMismatch, true, "Cross-payType manual link must flag payTypeMismatch === true");
      assert.ok(crossRow.rate < 500000, `Cross-payType PT+FT link must not apply monthly rate (${crossRow.rate}) as hourly rate`);
    } else {
      // Or if blocked from linking, both remain separate unmatched rows
      assert.ok(
        crossPayState.rows.some((r) => r.attendance?.uid === khangPt.attendance.uid && !r.payroll),
        "Blocked cross-payType link must keep PT row unlinked",
      );
    }

    // Verify id_name_conflict (same ID, mismatched name)
    const d1 = makeExcelSerial(2026, 11, 1);
    const conflictAttBuf = buildMinimalXlsx([
      {
        name: "Cây Trâm PT T11.2026",
        rows: [
          { r: 4, cells: { G: "Month", H: 11, J: 2026 } },
          { r: 6, cells: { A: "No", B: "Name", C: "Position", D: "Code", G: "Level", H: d1, AM: "WD", AN: "WH", AR: "$/h", AS: "Lương", AW: "Thực Nhận" } },
          { r: 7, cells: { A: 1, B: "Nguyễn Văn A", C: "Phục vụ", D: "101", G: "PT1", H: 8, AM: 1, AN: 8, AR: 25000, AS: 200000, AW: 200000 } },
        ],
      },
    ]);
    const conflictPayBuf = buildMinimalXlsx([
      {
        name: "DSNV",
        rows: [
          { r: 2, cells: { A: "STT", B: "ID", C: "Tên nhân viên", D: "Chức vụ", F: "Level", H: "Lương cơ bản" } },
          { r: 3, cells: { A: 1, B: "101", C: "Trần Thị B", D: "Phục vụ", F: "PT1", H: 25000 } },
        ],
      },
      {
        name: "BL KHU TRONG",
        rows: [
          { r: 2, cells: { A: "Tháng 11 năm 2026" } },
          { r: 4, cells: { A: "STT", B: "ID", C: "Họ và tên", D: "Chức vụ", E: "Lương cơ bản", H: "Tổng giờ công/tháng", N: "Tổng lương", T: "Thực nhận" } },
          { r: 7, cells: { A: 1, B: "101", C: "Trần Thị B", D: "Phục vụ", E: 25000, H: 8, N: 200000, T: 200000 } },
        ],
      },
      {
        name: "TRAN B",
        rows: [
          { r: 2, cells: { C: "Tháng", D: 11, E: "Năm", F: 2026 } },
          { r: 4, cells: { A: "Tên nhân viên:", B: "Trần Thị B", D: "101" } },
          { r: 5, cells: { A: "Ngày", B: "Thứ", C: "Giờ vào", D: "Giờ ra", E: "Số giờ công", F: "Số ngày công" } },
          { r: 6, cells: { A: d1, E: 8 } },
        ],
      },
    ]);
    const confAtt = await parseWorkbook(toArrayBuffer(conflictAttBuf), { sourceKind: "attendance", fileName: "conf-att.xlsx" });
    const confPay = await parseWorkbook(toArrayBuffer(conflictPayBuf), { sourceKind: "payroll", fileName: "conf-pay.xlsx" });
    const confMatch = matchWorkbooks(confAtt, confPay);
    const confCalc = reconcileAndCalculate(confMatch, { activePeriod: "2026-11" });
    assert.strictEqual(confCalc.rows.length, 1);
    assert.strictEqual(confCalc.rows[0].status, "id_name_conflict");
    assert.strictEqual(confCalc.rows[0].needsConfirmation, true);
    assert.strictEqual(confCalc.rows[0].nameMismatch, true);
  });

  // -------------------------------------------------------------------------
  // Group 4: Calculation across PT, PT1, PT2, PT3, FT, OL & Holiday x2
  // -------------------------------------------------------------------------
  await test("4.1 Exact vs floor_half modes (0 VNĐ drift invariant) & Holiday x2 across PT, PT1, PT2, PT3, FT, OL", async () => {
    const positionSamples = ["PT", "PT1", "PT2", "PT3", "FT", "OL"];
    for (const pos of positionSamples) {
      const isMonthly = pos === "FT" || pos === "OL";
      const sampleRec = {
        uid: `test-${pos}`,
        id: `T-${pos}`,
        name: `Test ${pos}`,
        positionCode: pos,
        payType: isMonthly ? "monthly" : "hourly",
        standardDays: 28,
        standardHoursPerDay: pos === "OL" ? 12 : pos === "FT" ? 9 : 0,
        rate: isMonthly ? 7000000 : 25000,
        allowance: 500000,
        attendanceBonus: 300000,
        recruitmentBonus: 0,
        otherBonus: 0,
        uniformDeduction: 0,
        advance: 0,
        heldSalary: 0,
        tetReserve: 0,
        socialInsurance: 0,
        aiaInsurance: 0,
        penaltyDeduction: 0,
        lateHours: 0,
        dailyRawHours: { 1: 8, 2: 8, 3: 8, 24: 10 },
        dailyLiteralHours: { 1: 8, 2: 8, 3: 8, 24: 10 },
      };

      // Mode: exact — Holiday OFF vs Holiday ON (day 24)
      const exactOff = calcSingleRecord(sampleRec, { period: "2026-11", daysInMonth: 30, holidayDays: new Set(), wdMode: "exact", standardDays: 28 });
      const exactOn = calcSingleRecord(sampleRec, { period: "2026-11", daysInMonth: 30, holidayDays: new Set([24]), wdMode: "exact", standardDays: 28 });

      assert.strictEqual(exactOff.holidayPay, 0);
      assert.strictEqual(exactOff.totalEffectiveHours, 34);
      assert.strictEqual(exactOn.totalEffectiveHours, 44);
      assert.strictEqual(exactOn.totalHolidayBonusHours, 10);

      // Day 24 pay delta must equal 1 day's pay at day 24's hours (doubling day 24 without 4x double-multiplication!)
      const expectedDay24Pay = isMonthly
        ? Math.round((sampleRec.rate / 28) * (10 / sampleRec.standardHoursPerDay))
        : Math.round(10 * sampleRec.rate);
      assert.ok(
        Math.abs((exactOn.grossPay - exactOff.grossPay) - expectedDay24Pay) <= 1,
        `${pos} (exact): Holiday x2 delta (${exactOn.grossPay - exactOff.grossPay}) must equal single day-24 pay (${expectedDay24Pay})`,
      );

      // Mode: floor_half — basePay + holidayPay === baseSalaryTotal (0 VNĐ drift!)
      if (isMonthly) {
        const fhOn = calcSingleRecord(sampleRec, { period: "2026-11", daysInMonth: 30, holidayDays: new Set([24]), wdMode: "floor_half", standardDays: 28 });
        const expectedWD = Math.floor((44 / sampleRec.standardHoursPerDay) * 2) / 2;
        assert.strictEqual(fhOn.workingDays, expectedWD);
        const expectedTotalBase = Math.round((sampleRec.rate / 28) * expectedWD);
        assert.strictEqual(
          fhOn.basePay + fhOn.holidayPay,
          expectedTotalBase,
          `${pos} (floor_half): basePay (${fhOn.basePay}) + holidayPay (${fhOn.holidayPay}) must equal baseSalaryTotal (${expectedTotalBase}) with 0 VNĐ drift`,
        );
      }
    }
  });

  await test("4.2 Toggling alreadyMultipliedInCells flips raw vs literal interpretation cleanly (no 4x double-multiplication)", async () => {
    const t0 = performance.now();
    // With alreadyMultipliedInCells: true (default for WB1 day 24), AD28 literal 48 -> raw 24 -> effective 48 when holiday ON, 24 when OFF
    const beHaiRow = reconciled.rows.find((r) => r.attendance && /Nguyễn Thị Bé Hai/i.test(r.attendance.name));
    assert.ok(beHaiRow, "Expected Bé Hai row");
    assert.strictEqual(beHaiRow.dailyBaseHours[24], 24, "When alreadyMultipliedInCells=true, base raw hours on day 24 must be 24");

    const stateOn = reconcileAndCalculate(matchResult, {
      priorityMode: "hybrid",
      activePeriod: "2026-11",
      standardDays: 28,
      holidayDays: new Set([24]),
      holidayAlreadyMultipliedMap: { 24: true },
    });
    const beHaiOn = stateOn.rows.find((r) => r.rowUid === beHaiRow.rowUid);
    assert.strictEqual(beHaiOn.dailyEffectiveHours[24], 48, "Holiday ON with alreadyMultiplied=true must yield effective 48 (not 96!)");

    const stateOff = reconcileAndCalculate(matchResult, {
      priorityMode: "hybrid",
      activePeriod: "2026-11",
      standardDays: 28,
      holidayDays: new Set(),
      holidayAlreadyMultipliedMap: { 24: true },
    });
    const beHaiOff = stateOff.rows.find((r) => r.rowUid === beHaiRow.rowUid);
    assert.strictEqual(beHaiOff.dailyEffectiveHours[24], 24, "Holiday OFF with alreadyMultiplied=true must yield base 24");

    // Flip alreadyMultipliedInCells to false (treat Excel cell 48 as literal raw hours!)
    const stateLiteral = reconcileAndCalculate(matchResult, {
      priorityMode: "hybrid",
      activePeriod: "2026-11",
      standardDays: 28,
      holidayDays: new Set([24]),
      holidayAlreadyMultipliedMap: { 24: false },
    });
    const beHaiLit = stateLiteral.rows.find((r) => r.rowUid === beHaiRow.rowUid);
    assert.strictEqual(beHaiLit.dailyBaseHours[24], 48, "When alreadyMultipliedInCells=false, raw hours become literal 48");
    assert.strictEqual(beHaiLit.dailyEffectiveHours[24], 96, "Holiday ON with alreadyMultiplied=false doubles literal 48 -> 96");
    metrics.recalcMs = performance.now() - t0;
  });

  await test("4.3 Day 31 outside-period handling (excluded by default in 30-day 2026-11, included when toggled)", async () => {
    // Switch a payroll-prioritized row or find one with day 31 hours in WB2 (e.g. Phan Ngọc Trâm Anh or similar)
    const withDay31 = reconciled.rows.find((r) => r.payroll && (r.payroll.dailyRawHours[31] || 0) > 0);
    assert.ok(withDay31, "Expected at least one WB2 record with hours on day 31");

    const statePriPayExcl = reconcileAndCalculate(matchResult, {
      priorityMode: "payroll",
      activePeriod: "2026-11",
      includeDay31OutsidePeriod: false,
      holidayDays: new Set(),
    });
    const rowExcl = statePriPayExcl.rows.find((r) => r.rowUid === withDay31.rowUid);
    assert.strictEqual(
      rowExcl.outsideDay31Hours,
      withDay31.payroll.dailyRawHours[31],
      "Out-of-period day 31 hours must be tracked for audit",
    );

    const statePriPayIncl = reconcileAndCalculate(matchResult, {
      priorityMode: "payroll",
      activePeriod: "2026-11",
      includeDay31OutsidePeriod: true,
      holidayDays: new Set(),
    });
    const rowIncl = statePriPayIncl.rows.find((r) => r.rowUid === withDay31.rowUid);
    assert.ok(
      Math.abs((rowIncl.totalBaseHours - rowExcl.totalBaseHours) - withDay31.payroll.dailyRawHours[31]) < 1e-4,
      "Toggling includeDay31OutsidePeriod must add day 31 hours into totalBaseHours",
    );
  });

  // -------------------------------------------------------------------------
  // Group 5: XLSX Export & Pure-Node Re-parse Verification
  // -------------------------------------------------------------------------
  await test("5.1 Export XLSX via buildReconcileXlsxBlob, unzip & verify all 4 sheets, TỔNG CỘNG <v>, and exact totals", async () => {
    const finalState = reconcileAndCalculate(matchResult, {
      priorityMode: "hybrid",
      activePeriod: "2026-11",
      standardDays: 28,
      holidayDays: new Set([24]),
      holidayAlreadyMultipliedMap: { 24: true },
      wdMode: "exact",
    });

    const t0 = performance.now();
    const exportedRes = await buildReconcileXlsxBlob(finalState, {
      branch: "NVK",
      period: "2026-11",
      auditLogs: [{ ts: "2026-12-04T12:00:00Z", action: "holiday_toggle", detail: "Bật Lễ x2 ngày 24/11" }],
    });
    const exportedBuf = await blobToBuffer(exportedRes);
    metrics.exportMs = performance.now() - t0;

    assert.ok(exportedBuf.length > 5000, "Exported XLSX buffer seems unexpectedly small");

    // 1. Parse via independent pure-Node ZIP/XML parser
    const parsedNode = extractXlsxSheetsPureNode(exportedBuf);
    const expectedSheetNames = [
      "Bang luong tong hop",
      "Chi tiet ngay cong",
      "Doi chieu lech 2 nguon",
      "Nhat ky chinh sua",
    ];
    assert.deepStrictEqual(
      parsedNode.sheets.map((s) => s.name),
      expectedSheetNames,
      "Exported workbook must contain exact 4 standard sheets in order",
    );

    // 2. Also verify engine's own extractXlsxSheetsPure (pure-JS, zero DOMParser) reads it cleanly!
    const parsedByEngine = await extractXlsxSheetsPure(toArrayBuffer(exportedBuf));
    assert.strictEqual(parsedByEngine.length, 4, "Engine extractXlsxSheetsPure must read all 4 sheets");

    // 3. Verify Bang luong tong hop rows & TỔNG CỘNG numeric <v>
    const summarySheet = parsedNode.sheets[0];
    const headerRow = summarySheet.rows.find((r) => r.some((c) => /ID/i.test(String(c))) && r.some((c) => /Thực nhận/i.test(String(c)))) || [];
    assert.ok(headerRow.some((c) => /ID/i.test(String(c))));
    assert.ok(headerRow.some((c) => /Thực nhận/i.test(String(c))));

    const totalRowIdx = summarySheet.rows.findIndex((r) => r.some((c) => /TỔNG CỘNG/i.test(String(c))));
    assert.ok(totalRowIdx > 1, "Expected TỔNG CỘNG row in Bang luong tong hop");
    const totalExcelRowNum = totalRowIdx + 1;

    // Check EVERY numeric/formula total column in TỔNG CỘNG row (cols 9..24) has numeric <v> + SUM formula <f> + exact match
    const expectedColSpecs = [
      { headerPat: /Tổng giờ gốc/i, round: 2, sumFn: (r) => r.totalBaseHours || 0 },
      { headerPat: /Giờ Lễ x2/i, round: 2, sumFn: (r) => r.totalHolidayBonusHours || 0 },
      { headerPat: /Tổng giờ tính lương/i, round: 2, sumFn: (r) => r.totalEffectiveHours || 0 },
      { headerPat: /Ngày công \(WD\)/i, round: 2, sumFn: (r) => Math.round((r.workingDays || 0) * 100) / 100 },
      { headerPat: /Lương cơ bản/i, round: 0, sumFn: (r) => r.basePay || 0 },
      { headerPat: /Lương ngày Lễ x2/i, round: 0, sumFn: (r) => r.holidayPay || 0 },
      { headerPat: /Phụ cấp/i, round: 0, sumFn: (r) => (r.allowance || 0) + (r.recruitmentBonus || 0) },
      { headerPat: /Chuyên cần/i, round: 0, sumFn: (r) => r.attendanceBonus || 0 },
      { headerPat: /Thưởng \/ Bù/i, round: 0, sumFn: (r) => r.otherBonus || 0 },
      { headerPat: /Trừ ĐP/i, round: 0, sumFn: (r) => r.uniformDeduction || 0 },
      { headerPat: /Ứng lương/i, round: 0, sumFn: (r) => r.advance || 0 },
      { headerPat: /Lương giữ/i, round: 0, sumFn: (r) => r.heldSalary || 0 },
      { headerPat: /Giữ Tết/i, round: 0, sumFn: (r) => r.tetReserve || 0 },
      { headerPat: /BHXH \/ AIA/i, round: 0, sumFn: (r) => (r.socialInsurance || 0) + (r.aiaInsurance || 0) },
      { headerPat: /Khấu trừ khác/i, round: 0, sumFn: (r) => (r.penaltyDeduction || 0) + (r.lateDeduction || 0) },
      { headerPat: /Thực nhận/i, round: 0, sumFn: (r) => r.netPay || 0 },
    ];
    for (const spec of expectedColSpecs) {
      const colIdx = headerRow.findIndex((c) => spec.headerPat.test(String(c)));
      assert.ok(colIdx >= 0, `Expected column matching ${spec.headerPat} in Bang luong tong hop`);
      const cellRef = `${indexToColLetters(colIdx)}${totalExcelRowNum}`;
      const cell = summarySheet.cellsByRef.get(cellRef);
      assert.ok(
        cell && typeof cell.numericV === "number" && !Number.isNaN(cell.numericV),
        `TỔNG CỘNG cell ${cellRef} (${headerRow[colIdx]}) must contain a numeric <v> tag (got ${JSON.stringify(cell)})`,
      );
      assert.ok(
        cell.formula && /^SUM\(/i.test(cell.formula),
        `TỔNG CỘNG cell ${cellRef} (${headerRow[colIdx]}) should contain a SUM(...) formula <f> (got ${cell.formula})`,
      );
      const rawExpected = finalState.rows.reduce((sum, r) => sum + spec.sumFn(r), 0);
      const expectedVal = spec.round === 2 ? Math.round(rawExpected * 100) / 100 : Math.round(rawExpected);
      assert.ok(
        Math.abs(cell.numericV - expectedVal) <= 1,
        `Exported TỔNG CỘNG ${headerRow[colIdx]} (${cell.numericV}) must match state sum (${expectedVal})`,
      );
    }

    // 4. Verify Chi tiet ngay cong marks day 24 with (Lễ x2)
    const detailSheet = parsedNode.sheets[1];
    const detailText = detailSheet.rows.slice(0, 3).flat().join(" | ");
    assert.ok(/Lễ\s*x2/i.test(detailText), "Chi tiet ngay cong header must mark holiday day with 'Lễ x2'");

    // 5. Verify Doi chieu lech 2 nguon has real discrepancies listed (> 1 data row)
    const diffSheet = parsedNode.sheets[2];
    assert.ok(diffSheet.rows.length > 5, "Expected discrepancy rows listed in Doi chieu lech 2 nguon");

    // 6. Verify Nhat ky chinh sua has rows
    const logSheet = parsedNode.sheets[3];
    assert.ok(logSheet.rows.length >= 2, "Expected at least header + holiday/audit entry in Nhat ky chinh sua");
  });

  await test("5.2 Zero-discrepancy clean dataset exports non-empty placeholder row in Doi chieu lech 2 nguon", async () => {
    const d1 = makeExcelSerial(2026, 11, 1);
    const cleanAttBuf = buildMinimalXlsx([
      {
        name: "Cây Trâm PT T11.2026",
        rows: [
          { r: 4, cells: { G: "Month", H: 11, J: 2026 } },
          {
            r: 6,
            cells: { A: "No", B: "Name", C: "Phục vụ", D: "Code", G: "Level", H: d1, AM: "WD", AN: "WH", AR: "$/h", AS: "Lương", AW: "Thực Nhận" },
          },
          {
            r: 7,
            cells: { A: 1, B: "Lê Văn Sạch", C: "Phục vụ", D: "999", G: "PT1", H: 8, AM: 1, AN: 8, AR: 25000, AS: 200000, AW: 200000 },
          },
        ],
      },
    ]);
    const cleanPayBuf = buildMinimalXlsx([
      {
        name: "DSNV",
        rows: [
          { r: 2, cells: { A: "STT", B: "ID", C: "Tên nhân viên", D: "Chức vụ", F: "Level", H: "Lương cơ bản" } },
          { r: 3, cells: { A: 1, B: "999", C: "Lê Văn Sạch", D: "Phục vụ", F: "PT1", H: 25000 } },
        ],
      },
      {
        name: "BL KHU TRONG",
        rows: [
          { r: 2, cells: { A: "Tháng 11 năm 2026" } },
          { r: 4, cells: { A: "STT", B: "ID", C: "Họ và tên", D: "Chức vụ", E: "Lương cơ bản", H: "Tổng giờ công/tháng", N: "Tổng lương", T: "Thực nhận" } },
          { r: 7, cells: { A: 1, B: "999", C: "Lê Văn Sạch", D: "Phục vụ", E: 25000, H: 8, N: 200000, T: 200000 } },
        ],
      },
      {
        name: "SACH",
        rows: [
          { r: 2, cells: { C: "Tháng", D: 11, E: "Năm", F: 2026 } },
          { r: 4, cells: { A: "Tên nhân viên:", B: "Lê Văn Sạch", D: "999" } },
          { r: 5, cells: { A: "Ngày", B: "Thứ", C: "Giờ vào", D: "Giờ ra", E: "Số giờ công", F: "Số ngày công" } },
          { r: 6, cells: { A: d1, E: 8 } },
        ],
      },
    ]);

    const cAtt = await parseWorkbook(toArrayBuffer(cleanAttBuf), { sourceKind: "attendance", fileName: "clean-att.xlsx" });
    const cPay = await parseWorkbook(toArrayBuffer(cleanPayBuf), { sourceKind: "payroll", fileName: "clean-pay.xlsx" });
    const cleanMatch = matchWorkbooks(cAtt, cPay);
    const cleanRec = reconcileAndCalculate(cleanMatch, { priorityMode: "hybrid", activePeriod: "2026-11", holidayDays: new Set() });

    const cleanBlob = await buildReconcileXlsxBlob(cleanRec, { branch: "NVK", period: "2026-11" });
    const cleanNode = extractXlsxSheetsPureNode(await blobToBuffer(cleanBlob));
    const diffSheet = cleanNode.sheets.find((s) => s.name === "Doi chieu lech 2 nguon");
    assert.ok(diffSheet && diffSheet.rows.length >= 2, "0-discrepancy Doi chieu lech 2 nguon must not have an empty body");
    assert.ok(
      diffSheet.rows.some((r) => /Không có chênh lệch/i.test(r.join(" "))),
      `Expected placeholder 'Không có chênh lệch giữa 2 nguồn', got ${JSON.stringify(diffSheet.rows)}`,
    );
  });

  // -------------------------------------------------------------------------
  // Group 6: Performance Check
  // -------------------------------------------------------------------------
  await test("6. Performance check: parse + match + recalc + export stay fast (< 4000 ms total)", async () => {
    const totalMs = (metrics.wb1ParseMs || 0) + (metrics.wb2ParseMs || 0) + (metrics.matchMs || 0) + (metrics.recalcMs || 0) + (metrics.exportMs || 0);
    console.log(
      `    [Perf] wb1Parse=${(metrics.wb1ParseMs || 0).toFixed(1)}ms, wb2Parse=${(metrics.wb2ParseMs || 0).toFixed(1)}ms, match=${(metrics.matchMs || 0).toFixed(1)}ms, recalc=${(metrics.recalcMs || 0).toFixed(1)}ms, export=${(metrics.exportMs || 0).toFixed(1)}ms, total=${totalMs.toFixed(1)}ms`,
    );
    assert.ok(totalMs < 4000, `Expected combined parse+match+recalc+export < 4000ms, took ${totalMs.toFixed(1)}ms`);
  });

  // -------------------------------------------------------------------------
  // Group 7: Mã.js & Attendance.html Parity & GAS Contract Tests
  // -------------------------------------------------------------------------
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
      const id = "book-" + (bookSeq++);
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
          putAll: (obj) => { Object.keys(obj).forEach((k) => scriptCache.set(k, String(obj[k]))); },
          getAll: (keys) => {
            const out = {};
            keys.forEach((k) => { if (scriptCache.has(k)) out[k] = scriptCache.get(k); });
            return out;
          },
        }),
      },
      LockService: {
        getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }),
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
      DriveApp: {
        getFilesByName: () => ({ hasNext: () => false }),
      },
      ScriptApp: {
        getService: () => ({ getUrl: () => "https://script.google.com/macros/s/mock/exec" }),
        getProjectTriggers: () => [],
      },
      Session: {
        getActiveUser: () => ({ getEmail: () => "trungdf555@gmail.com" }),
      },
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
    return gasSandbox;
  }

  let maGas;
  let ownerToken;

  await test("7.1 Mã.js RBAC (dqResolveUserAccess_): grants reconcile to owner/accountant/non-kitchen manager/supervisor, excludes isKitchenManager & employee", async () => {
    maGas = createMaJsSandbox();
    const checkRole = (u, expectTab, expectPerm) => {
      const access = maGas.dqResolveUserAccess_(u);
      assert.strictEqual(
        access.tabs.includes("reconcile"),
        expectTab,
        `Role ${u.roleKey || u.role} tabs.includes('reconcile') expected ${expectTab}, got ${JSON.stringify(access.tabs)}`,
      );
      assert.strictEqual(
        access.permissions.canReconcile,
        expectPerm,
        `Role ${u.roleKey || u.role} permissions.canReconcile expected ${expectPerm}`,
      );
    };

    checkRole({ role: "admin", roleKey: "chu_dau_tu" }, true, true);
    checkRole({ role: "admin", roleKey: "tong_quan_ly" }, true, true);
    checkRole({ role: "admin", roleKey: "ke_toan_dong_que" }, true, true);
    checkRole({ role: "admin", roleKey: "ke_toan_cui" }, true, true);
    checkRole({ role: "admin", roleKey: "quan_ly_dong_que" }, true, true);
    checkRole({ role: "admin", roleKey: "quan_ly_cui" }, true, true);
    checkRole({ role: "admin", roleKey: "giam_sat_dong_que" }, true, true);
    checkRole({ role: "admin", roleKey: "giam_sat_cui" }, true, true);

    // Kitchen managers MUST remain excluded from reconcile
    checkRole({ role: "admin", roleKey: "quan_ly_bep_dong_que" }, false, false);
    checkRole({ role: "admin", roleKey: "quan_ly_bep_cui" }, false, false);
    // Employees MUST remain excluded
    checkRole({ role: "employee", key: "NVK|10" }, false, false);
  });

  await test("7.2 Mã.js contracts: parseAttendance <= 24h, /api/admin/terms, /api/admin/import-salary-sheet (dedup, otherBonus, daysMode) & calculate() holiday x2", async () => {
    const sha256 = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
    const salt = "a".repeat(64);
    const proof = sha256(salt + ":testpass123");
    const setupRes = maGas.dqWebCall("/api/setup", {
      id: "owner1",
      name: "Chủ đầu tư",
      credential: { salt, proof, iterations: 600000 },
    });
    assert.strictEqual(setupRes.ok, true, "Expected ok: true from /api/setup");
    const loginRes = maGas.dqWebCall("/api/login", { id: "owner1", proof });
    assert.ok(loginRes.token, "Expected session token from /api/login");
    ownerToken = loginRes.token;

    // 1. parseAttendance rejects > 24h and accepts <= 24h with holidayDates
    assert.throws(
      () =>
        maGas.dqWebCall(
          "/api/admin/import",
          {
            version: 1,
            source: "dongque-chamcong",
            branch: "NVK",
            period: "2026-11",
            detail: [
              {
                "ID Người": "901",
                "Tên": "Test Over24",
                "Ngày": "24/11/2026",
                "Giờ thường": 25,
                "Giờ OT": 0,
                "Giờ tính công (đã gồm OT)": 25,
              },
            ],
          },
          ownerToken,
        ),
      /số không âm|24|nhỏ hơn|tối đa/i,
      "parseAttendance must reject > 24h/day",
    );

    const impRes = maGas.dqWebCall(
      "/api/admin/import",
      {
        version: 1,
        source: "dongque-chamcong",
        branch: "NVK",
        period: "2026-11",
        holidayDates: ["2026-11-24"],
        detail: [
          {
            "ID Người": "901",
            "Tên": "Nguyễn PT2",
            "Ngày": "24/11/2026",
            "Mã vị trí": "PT2",
            "Giờ thường": 10,
            "Giờ OT": 0,
            "Giờ tính công (đã gồm OT)": 10,
          },
          {
            "ID Người": "901",
            "Tên": "Nguyễn PT2",
            "Ngày": "25/11/2026",
            "Mã vị trí": "PT2",
            "Giờ thường": 5,
            "Giờ OT": 0,
            "Giờ tính công (đã gồm OT)": 5,
          },
        ],
      },
      ownerToken,
    );
    assert.ok(impRes.rows === 2 || impRes.imported === 2 || impRes.ok !== false);

    // 2. /api/admin/terms preserves positionCode & holidayDates
    const termsRes = maGas.dqWebCall(
      "/api/admin/terms",
      {
        branch: "NVK",
        period: "2026-11",
        employeeId: "901",
        positionCode: "PT2",
        holidayDates: ["2026-11-24"],
        terms: {
          type: "hourly",
          rate: 25000,
          hoursPerDay: 0,
          otRate: 25000,
          allowance: 0,
          advance: 0,
          adjustment: 0,
        },
      },
      ownerToken,
    );
    assert.strictEqual(termsRes.ok, true);

    // 3. /api/admin/import-salary-sheet deduplicates (key, date) & accepts otherBonus / daysMode
    const sheetImpRes = maGas.dqWebCall(
      "/api/admin/import-salary-sheet",
      {
        branch: "NVK",
        period: "2026-11",
        importDeductions: true,
        importAttendance: true,
        holidayDates: ["2026-11-24"],
        rows: [
          {
            id: "901",
            name: "Nguyễn PT2",
            positionCode: "PT2",
            type: "hourly",
            rate: 25000,
            otherBonus: 500000,
            dailyHours: [
              { date: "2026-11-24", hours: 8 },
              { date: "2026-11-24", hours: 10 }, // duplicate (key, date) -> last-wins = 10h!
              { date: "2026-11-25", hours: 5 },
            ],
          },
          {
            id: "902",
            name: "Trần OL",
            positionCode: "OL",
            type: "monthly",
            rate: 7500000,
            hoursPerDay: 12,
            daysMode: "full",
            otherBonus: -200000,
            dailyHours: [
              { date: "2026-11-24", hours: 12 },
            ],
          },
        ],
      },
      ownerToken,
    );
    assert.strictEqual(sheetImpRes.count, 2);
    assert.strictEqual(sheetImpRes.batchRows, 3, "Duplicate (NVK|901, 2026-11-24) must deduplicate to 3 total rows (2 + 1)");

    // 4. calculate() via /api/admin/state: historical 2026-09 has holidayPay === 0; 2026-11 has holiday x2 + otherBonus
    const adminState = maGas.dqWebCall("/api/admin/state", { branch: "NVK", period: "2026-11" }, ownerToken);
    const nvk202611 = adminState.batches.find((b) => b.period === "2026-11" && b.branch === "NVK");
    assert.ok(nvk202611, "Expected 2026-11|NVK batch in admin state");

    const emp901 = nvk202611.employees.find((e) => e.key === "NVK|901");
    assert.ok(emp901, "Expected calculated payroll for NVK|901");
    assert.strictEqual(emp901.positionCode, "PT2");
    assert.strictEqual(emp901.regular, 15, "Deduplicated (NVK|901, 2026-11-24) last-wins 10h + 25/11 5h = 15h");
    assert.strictEqual(emp901.base, 375000);
    assert.strictEqual(emp901.holidayPay, 250000, "Day 24 (10h * 25,000) holiday x2 bonus must be 250,000");
    assert.strictEqual(emp901.terms.otherBonus, 500000);
    assert.strictEqual(emp901.estimate, 375000 + 250000 + 500000);

    const emp902 = nvk202611.employees.find((e) => e.key === "NVK|902");
    assert.ok(emp902, "Expected calculated payroll for NVK|902");
    assert.strictEqual(emp902.positionCode, "OL");
    assert.strictEqual(emp902.days, 30, "daysMode='full' for 2026-11 must use 30 standard days");
    assert.strictEqual(emp902.terms.adjustment, 200000, "Negative otherBonus (-200000) must fold into adjustment");
    assert.strictEqual(emp902.holidayPay, 250000, "OL 12h/12h day 24 at 7,500,000/30 = 250,000 holidayPay");

    // Historical batch from seed (2026-09|NVK) without holidayDates must have holidayPay === 0
    const nvk202609 = adminState.batches.find((b) => b.period === "2026-09" && b.branch === "NVK");
    assert.ok(nvk202609 && nvk202609.employees.length > 0, "Expected historical 2026-09|NVK batch from seed");
    for (const hr of nvk202609.employees) {
      assert.strictEqual(hr.holidayPay, 0, `Historical 2026-09 row ${hr.key} must have holidayPay === 0`);
    }
  });

  await test("7.3 Attendance.html: no literal <? scriptlets, hidden sheets skipped, and emitted detail obeys <= 24h invariant", async () => {
    const attHtml = fs.readFileSync(ATTENDANCE_HTML_PATH, "utf8");
    const attBlocks = extractScriptBlocks(attHtml);
    assert.ok(attBlocks.length >= 2, "Expected script blocks in Attendance.html");
    for (let i = 0; i < attBlocks.length; i++) {
      assert.ok(!/<\?/.test(attBlocks[i].code), `Attendance.html script[${i}] contains literal '<?'`);
      new vm.Script(attBlocks[i].code, { filename: `Attendance.html#script[${i}]` });
    }

    // Minimal XML DOMParser stub for Attendance.html's extractSheetsFromXlsxBuffer
    function createXmlDomParser() {
      function parseAttrs(str) {
        const attrs = Object.create(null);
        const re = /([^\s=/>]+)\s*=\s*"([^"]*)"/g;
        let m;
        while ((m = re.exec(str))) attrs[m[1]] = unescapeXml(m[2]);
        return attrs;
      }
      function makeNode(tag, attrs, children) {
        return {
          tagName: tag,
          attrs,
          children,
          textContent: "",
          getAttribute: (k) => (attrs[k] != null ? attrs[k] : null),
          getAttributeNS: (_ns, k) => (attrs["r:" + k] != null ? attrs["r:" + k] : attrs[k] != null ? attrs[k] : null),
          getElementsByTagName: (name) => {
            const out = [];
            const want = name.toLowerCase();
            const walk = (n) => {
              for (const ch of n.children) {
                if (want === "*" || ch.tagName.toLowerCase() === want || ch.tagName.toLowerCase().endsWith(":" + want)) {
                  out.push(ch);
                }
                walk(ch);
              }
            };
            walk({ children });
            return out;
          },
        };
      }
      return class DOMParserStub {
        parseFromString(xmlStr) {
          const root = makeNode("#document", {}, []);
          const stack = [root];
          const tokRe = /<(\/?)([^\s>/!?]+)([^>]*?)(\/?)>|([^<]+)/g;
          let m;
          while ((m = tokRe.exec(String(xmlStr || "")))) {
            if (m[5] !== undefined) {
              const txt = unescapeXml(m[5]);
              for (let i = stack.length - 1; i >= 1; i--) stack[i].textContent += txt;
            } else if (m[1] === "/") {
              if (stack.length > 1) stack.pop();
            } else {
              const node = makeNode(m[2], parseAttrs(m[3] || ""), []);
              stack[stack.length - 1].children.push(node);
              if (m[4] !== "/") stack.push(node);
            }
          }
          return root;
        }
      };
    }

    const domEls = new Map();
    function makeEl(id) {
      if (domEls.has(id)) return domEls.get(id);
      const el = {
        id,
        value: id === "payrollBranch" ? "NVK" : id === "dailyLateGrace" ? "5" : id === "longShiftThreshold" ? "11.5" : "",
        checked: id === "longShiftRound",
        disabled: false,
        hidden: false,
        textContent: "",
        innerHTML: "",
        dataset: {},
        options: [],
        style: { setProperty: () => {} },
        classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false },
        setAttribute: () => {},
        getAttribute: () => null,
        removeAttribute: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        appendChild: () => {},
        prepend: () => {},
        replaceChildren: () => {},
        querySelector: () => makeEl("anon"),
        querySelectorAll: () => [],
      };
      domEls.set(id, el);
      return el;
    }

    const attSandbox = {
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
      Uint8Array,
      Uint16Array,
      Uint32Array,
      DataView,
      ArrayBuffer,
      TextEncoder,
      TextDecoder,
      Blob: function BlobShim(parts, opts) {
        return new Blob((parts || []).map((p) => (p && typeof p === "object" && p.byteLength != null ? new Uint8Array(p) : p)), opts);
      },
      DecompressionStream: function DecompressionStreamShim(format) {
        if (format !== "deflate-raw") return new DecompressionStream(format);
        const chunks = [];
        return new TransformStream({
          transform(chunk) { chunks.push(Buffer.from(chunk)); },
          flush(controller) {
            const out = zlib.inflateRawSync(Buffer.concat(chunks));
            controller.enqueue(new Uint8Array(out.buffer, out.byteOffset, out.byteLength));
          },
        });
      },
      ReadableStream: typeof ReadableStream === "function" ? ReadableStream : undefined,
      Response,
      DOMParser: createXmlDomParser(),
      localStorage: { getItem: () => null, setItem: () => {} },
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
      addEventListener: () => {},
      postMessage: () => {},
      parent: { postMessage: () => {} },
      document: {
        documentElement: { setAttribute: () => {}, getAttribute: () => "light" },
        body: makeEl("body"),
        createElement: () => makeEl("created"),
        getElementById: (id) => makeEl(id),
        querySelector: (sel) => makeEl(sel.replace(/^#/, "")),
        querySelectorAll: () => [],
      },
      setTimeout,
      clearTimeout,
    };
    attSandbox.window = attSandbox;
    attSandbox.self = attSandbox;
    vm.createContext(attSandbox);
    vm.runInContext(attBlocks[0].code, attSandbox, { filename: "Attendance.html#script[0]" });

    // 1. Verify WB2 hidden sheets (Củi PT/FT T05.2026) are skipped by extractSheetsFromXlsxBuffer
    const wb2AttSheets = await attSandbox.extractSheetsFromXlsxBuffer(toArrayBuffer(wb2Buf));
    assert.ok(
      !wb2AttSheets.some((s) => /Củi/i.test(s.name)),
      "Attendance.html extractSheetsFromXlsxBuffer must skip hidden Củi PT/FT T05.2026 sheets",
    );

    // 2. Verify WB1 parsing + calculation in Attendance.html produces <= 24h detail rows and detects 2026-11-24 holiday
    const wb1AttSheets = await attSandbox.extractSheetsFromXlsxBuffer(toArrayBuffer(wb1Buf));
    const wb1Records = attSandbox.parseDailyHoursMatrixRows(wb1AttSheets, "Cây_Trâm_Giờ_Công_T11-_2026_Chuẩn.xlsx");
    assert.ok(wb1Records.length > 100, `Expected > 100 daily matrix records from WB1, got ${wb1Records.length}`);

    // Verify PT1/PT2/PT3/PT4/TC/FT/OL recognized in Attendance.html
    const attPosCodes = new Set(wb1Records.map((r) => r.positionCode).filter(Boolean));
    for (const c of ["PT1", "PT2", "PT3", "PT4", "TC", "FT", "OL"]) {
      assert.ok(attPosCodes.has(c), `Attendance.html must recognize positionCode '${c}' (got ${[...attPosCodes]})`);
    }

    // Assign rawPunches & run calculate() directly inside Attendance.html sandbox
    attSandbox.__testRecs = wb1Records;
    vm.runInContext(`rawPunches = __testRecs; rawFileName = "Cây_Trâm_Giờ_Công_T11-_2026_Chuẩn.xlsx"; calculate();`, attSandbox);
    const attResult = vm.runInContext(`result`, attSandbox);

    assert.ok(
      Array.isArray(attResult.holidayDates) && attResult.holidayDates.includes("2026-11-24"),
      `Attendance.html result.holidayDates must include 2026-11-24 (got ${JSON.stringify(attResult.holidayDates)})`,
    );
    assert.ok(attResult.detail.length > 100, "Expected Attendance.html result.detail rows");
    for (const row of attResult.detail) {
      assert.ok(row["Giờ thường"] >= 0 && row["Giờ thường"] <= 24, `Attendance.html Giờ thường must be <= 24 (got ${row["Giờ thường"]} for ${row["Tên"]})`);
      assert.ok(row["Giờ OT"] >= 0 && row["Giờ OT"] <= 24, `Attendance.html Giờ OT must be <= 24 (got ${row["Giờ OT"]} for ${row["Tên"]})`);
      assert.ok(
        row["Giờ tính công (đã gồm OT)"] >= 0 && row["Giờ tính công (đã gồm OT)"] <= 24,
        `Attendance.html Giờ tính công must be <= 24 (got ${row["Giờ tính công (đã gồm OT)"]} for ${row["Tên"]})`,
      );
    }
  });

  // -------------------------------------------------------------------------
  // Summary
  // -------------------------------------------------------------------------
  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nResult: ${passed} passed, ${failed} failed (total ${results.length})`);
  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error("Unhandled test suite failure:", err);
  process.exit(1);
});
