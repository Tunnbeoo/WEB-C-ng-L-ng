"use strict";

/**
 * Automated black-box acceptance & regression test suite for Daily Payroll Import & Display.
 * Zero external npm dependencies (uses Node built-ins: assert, crypto, fs, http, path, perf_hooks, vm, zlib).
 *
 * Usage: node tests/payroll-daily-import.test.js
 */

const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");
const vm = require("vm");
const zlib = require("zlib");
const { performance } = require("perf_hooks");

const ROOT_DIR = path.resolve(__dirname, "..");
const INDEX_HTML_PATH = path.join(ROOT_DIR, "Index.html");
const MA_JS_PATH = path.join(ROOT_DIR, "Mã.js");
const { createServer } = require("./server.js");

// ---------------------------------------------------------------------------
// 1. HTML / GAS Loaders & Pure-Node Binary Builders
// ---------------------------------------------------------------------------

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

function loadPayrollDailyEngineFromHtml(html) {
  const blocks = extractScriptBlocks(html);
  const engineBlock = blocks.find((b) => b.id === "dq-payroll-daily-engine");
  assert.ok(engineBlock, 'Missing <script id="dq-payroll-daily-engine"> in Index.html');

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
    DecompressionStream: typeof DecompressionStream === "function" ? DecompressionStream : undefined,
    ReadableStream: typeof ReadableStream === "function" ? ReadableStream : undefined,
    Response,
    performance,
    setTimeout,
    clearTimeout,
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  // Omit DOMParser and document intentionally to verify pure-JS compatibility.

  vm.createContext(sandbox);
  vm.runInContext(engineBlock.code, sandbox, { filename: "Index.html#dq-payroll-daily-engine" });
  assert.ok(
    sandbox.DQPayrollDaily && typeof sandbox.DQPayrollDaily === "object",
    "window.DQPayrollDaily must be exported by #dq-payroll-daily-engine",
  );
  return sandbox.DQPayrollDaily;
}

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
  return gasSandbox;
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

/**
 * Cell spec supports:
 * - number -> numeric <v>
 * - string -> inlineStr or sharedStrings
 * - { f, v, t } -> formula + cached value (number or string)
 * - { e: "#N/A" } -> error cell t="e"
 * - { raw: rawXml } -> custom <c> body
 */
function buildXlsx(sheetsSpec, opts = {}) {
  const sheetXmlFiles = [];
  const wbSheetsXml = [];
  const relsXml = [];
  const ctOverrides = [];
  const sharedStrings = [];

  sheetsSpec.forEach((sh, idx) => {
    const sNum = idx + 1;
    const rowsXml = (sh.rows || [])
      .map((row) => {
        const rNum = row.r;
        const cellsXml = Object.entries(row.cells)
          .map(([col, v]) => {
            const ref = `${col}${rNum}`;
            if (v && typeof v === "object") {
              if (v.e != null) {
                return `<c r="${ref}" t="e"><v>${escapeXml(v.e)}</v></c>`;
              }
              const fXml = v.f ? `<f>${escapeXml(v.f)}</f>` : "";
              if (typeof v.v === "number") {
                return `<c r="${ref}">${fXml}<v>${v.v}</v></c>`;
              }
              if (v.v != null) {
                return `<c r="${ref}" t="str">${fXml}<v>${escapeXml(String(v.v))}</v></c>`;
              }
              return `<c r="${ref}">${fXml}</c>`;
            }
            if (typeof v === "number") {
              return `<c r="${ref}"><v>${v}</v></c>`;
            }
            if (opts.useSharedStrings) {
              const ssIdx = sharedStrings.length;
              sharedStrings.push(String(v));
              return `<c r="${ref}" t="s"><v>${ssIdx}</v></c>`;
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
      deflate: !!opts.deflate,
    });
    const stateAttr = sh.state ? ` state="${escapeXml(sh.state)}"` : "";
    wbSheetsXml.push(`<sheet name="${escapeXml(sh.name)}" sheetId="${sNum}"${stateAttr} r:id="rId${sNum}"/>`);
    relsXml.push(
      `<Relationship Id="rId${sNum}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sNum}.xml"/>`,
    );
    ctOverrides.push(
      `<Override PartName="/xl/worksheets/sheet${sNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    );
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
    const ssEntries = sharedStrings
      .map((s) => `<si><t xml:space="preserve">${escapeXml(s)}</t><rPh sb="0" eb="1"><t>PHO</t></rPh></si>`)
      .join("");
    files.push({
      name: "xl/sharedStrings.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${ssEntries}</sst>`,
      deflate: !!opts.deflate,
    });
  }
  return buildZip(files);
}

/**
 * Minimal synthetic BIFF8 (.xls) OLE2 Compound Document builder.
 * Supports SST (UTF-16LE), BOUNDSHEET (hsState: 0=visible, 1=hidden, 2=veryHidden),
 * LABELSST (0x00FD), and NUMBER (0x0203).
 */
function buildMinimalBiff8Xls(sheetsSpec) {
  function biffRec(op, payload) {
    const hdr = Buffer.alloc(4);
    hdr.writeUInt16LE(op, 0);
    hdr.writeUInt16LE(payload.length, 2);
    return Buffer.concat([hdr, payload]);
  }
  function bofRec(substreamType) {
    const p = Buffer.alloc(16);
    p.writeUInt16LE(0x0600, 0);
    p.writeUInt16LE(substreamType, 2);
    return biffRec(0x0809, p);
  }

  // Collect shared strings
  const sstList = [];
  const sstMap = new Map();
  const intern = (s) => {
    const str = String(s);
    if (sstMap.has(str)) return sstMap.get(str);
    const idx = sstList.length;
    sstList.push(str);
    sstMap.set(str, idx);
    return idx;
  };
  for (const sh of sheetsSpec) {
    for (const row of sh.rows || []) {
      for (const cell of row) {
        if (typeof cell === "string") intern(cell);
      }
    }
  }

  // Build SST record
  const sstParts = [];
  const sstHdr = Buffer.alloc(8);
  sstHdr.writeUInt32LE(sstList.length, 0);
  sstHdr.writeUInt32LE(sstList.length, 4);
  sstParts.push(sstHdr);
  for (const s of sstList) {
    const strBuf = Buffer.from(s, "utf16le");
    const sh = Buffer.alloc(3);
    sh.writeUInt16LE(s.length, 0);
    sh.writeUInt8(1, 2); // UTF-16LE
    sstParts.push(sh, strBuf);
  }
  const sstRec = biffRec(0x00fc, Buffer.concat(sstParts));

  // Build sheet substreams first to know sizes
  const sheetStreams = sheetsSpec.map((sh) => {
    const recs = [bofRec(0x0010)];
    (sh.rows || []).forEach((row, rIdx) => {
      row.forEach((val, cIdx) => {
        if (val == null || val === "") return;
        if (typeof val === "number") {
          const p = Buffer.alloc(14);
          p.writeUInt16LE(rIdx, 0);
          p.writeUInt16LE(cIdx, 2);
          p.writeUInt16LE(0, 4);
          p.writeDoubleLE(val, 6);
          recs.push(biffRec(0x0203, p));
        } else {
          const idx = intern(String(val));
          const p = Buffer.alloc(10);
          p.writeUInt16LE(rIdx, 0);
          p.writeUInt16LE(cIdx, 2);
          p.writeUInt16LE(0, 4);
          p.writeUInt32LE(idx, 6);
          recs.push(biffRec(0x00fd, p));
        }
      });
    });
    recs.push(biffRec(0x000a, Buffer.alloc(0)));
    return Buffer.concat(recs);
  });

  // Build BOUNDSHEET records (compute offsets after globals)
  const globalsBof = bofRec(0x0005);
  const globalsEof = biffRec(0x000a, Buffer.alloc(0));
  const bsRecsStub = sheetsSpec.map((sh) => {
    const nameBuf = Buffer.from(sh.name, "utf16le");
    const p = Buffer.alloc(8 + nameBuf.length);
    p.writeUInt32LE(0, 0);
    p.writeUInt16LE(sh.hsState || 0, 4);
    p.writeUInt8(sh.name.length, 6);
    p.writeUInt8(1, 7);
    nameBuf.copy(p, 8);
    return biffRec(0x0085, p);
  });
  const globalsLen =
    globalsBof.length +
    bsRecsStub.reduce((a, b) => a + b.length, 0) +
    sstRec.length +
    globalsEof.length;

  let curOff = globalsLen;
  const bsRecs = bsRecsStub.map((rec, idx) => {
    const copy = Buffer.from(rec);
    copy.writeUInt32LE(curOff, 4); // offset at +4 (inside payload offset 0)
    curOff += sheetStreams[idx].length;
    return copy;
  });

  const rawWb = Buffer.concat([globalsBof, ...bsRecs, sstRec, globalsEof, ...sheetStreams]);
  // Pad workbook stream to >= 4096 bytes so it uses regular FAT sectors (not MiniFAT)
  const wbSize = Math.max(4096, rawWb.length);
  const wbPadded = Buffer.alloc(Math.ceil(wbSize / 512) * 512);
  rawWb.copy(wbPadded);
  const wbSectorCount = wbPadded.length / 512;

  // Layout: Sector 0 = FAT, Sector 1 = Directory, Sectors 2..(2+wbSectorCount-1) = Workbook
  const totalSectors = 2 + wbSectorCount;
  const fatSector = Buffer.alloc(512, 0xff); // -1 = FREESECT
  fatSector.writeInt32LE(-3, 0); // sector 0 = FATSECT
  fatSector.writeInt32LE(-2, 4); // sector 1 = ENDOFCHAIN (Directory)
  for (let i = 0; i < wbSectorCount; i++) {
    const sec = 2 + i;
    fatSector.writeInt32LE(i === wbSectorCount - 1 ? -2 : sec + 1, sec * 4);
  }

  // Directory sector (4 x 128-byte entries)
  const dirSector = Buffer.alloc(512);
  function writeDirEntry(slot, name, objType, startSec, size) {
    const base = slot * 128;
    const nameBuf = Buffer.from(name, "utf16le");
    nameBuf.copy(dirSector, base);
    dirSector.writeUInt16LE(nameBuf.length + 2, base + 64);
    dirSector.writeUInt8(objType, base + 66);
    dirSector.writeInt32LE(-1, base + 68);
    dirSector.writeInt32LE(-1, base + 72);
    dirSector.writeInt32LE(objType === 5 ? 1 : -1, base + 76);
    dirSector.writeInt32LE(startSec, base + 116);
    dirSector.writeUInt32LE(size, base + 120);
  }
  writeDirEntry(0, "Root Entry", 5, -2, 0);
  writeDirEntry(1, "Workbook", 2, 2, wbSize);

  // OLE2 Header (512 bytes)
  const header = Buffer.alloc(512, 0xff);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header, 0);
  header.fill(0, 8, 24);
  header.writeUInt16LE(0x003e, 0x18);
  header.writeUInt16LE(0x0003, 0x1a);
  header.writeUInt16LE(0xfffe, 0x1c);
  header.writeUInt16LE(9, 0x1e); // 512-byte sectors
  header.writeUInt16LE(6, 0x20); // 64-byte mini sectors
  header.fill(0, 0x22, 0x2c);
  header.writeInt32LE(1, 0x2c); // 1 FAT sector
  header.writeInt32LE(1, 0x30); // firstDirSec = 1
  header.writeUInt32LE(0, 0x34);
  header.writeUInt32LE(4096, 0x38); // miniCutoff
  header.writeInt32LE(-2, 0x3c); // no MiniFAT
  header.writeInt32LE(0, 0x40);
  header.writeInt32LE(-2, 0x44); // no DIFAT
  header.writeInt32LE(0, 0x48);
  header.writeInt32LE(0, 0x4c); // FAT sector 0

  assert.ok(totalSectors <= 128, "Test workbook exceeds single FAT sector");
  return Buffer.concat([header, fatSector, dirSector, wbPadded]);
}

function makeExcelSerial(y, m, d) {
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);
}

function httpRequestJson(port, method, reqPath, bodyObj) {
  return new Promise((resolve, reject) => {
    const payload = bodyObj ? JSON.stringify(bodyObj) : "";
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: reqPath,
        method,
        headers: bodyObj
          ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }
          : {},
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          try {
            resolve({ status: res.statusCode, data: JSON.parse(text), raw: text });
          } catch {
            resolve({ status: res.statusCode, data: null, raw: text });
          }
        });
      },
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// 2. Test Runner
// ---------------------------------------------------------------------------

async function runTests() {
  const results = [];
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

  console.log("=== ĐỒNG QUÊ Daily Payroll Import & Display Acceptance Suite ===");

  const indexHtml = fs.readFileSync(INDEX_HTML_PATH, "utf8");
  const ENG = loadPayrollDailyEngineFromHtml(indexHtml);

  // =========================================================================
  // Group A: Multi-day Parsing across .xlsx, .xls (BIFF8), and .csv
  // =========================================================================

  await test("A1. .xlsx wide format: Excel serial dates, explicit 0h vs blank, TOTAL stop row, hidden sheet skip, invalid date Nov 31 rejected", async () => {
    const d1 = makeExcelSerial(2026, 11, 1);
    const d2 = makeExcelSerial(2026, 11, 2);
    const d3 = makeExcelSerial(2026, 11, 3);
    const d4 = makeExcelSerial(2026, 11, 4);
    const wb = buildXlsx(
      [
        {
          name: "Hidden Old",
          state: "hidden",
          rows: [
            { r: 1, cells: { A: "ID", B: "Họ tên", C: "Mức lương", D: d1 } },
            { r: 2, cells: { A: "999", B: "Người Ẩn", C: 25000, D: 8 } },
          ],
        },
        {
          name: "Cây Trâm PT T11.2026",
          rows: [
            { r: 2, cells: { A: "BẢNG LƯƠNG THÁNG 11/2026" } },
            {
              r: 4,
              cells: {
                A: "STT",
                B: "ID",
                C: "Họ và tên",
                D: "Loại",
                E: "Lương",
                F: d1,
                G: d2,
                H: d3,
                I: d4,
                J: "31/11/2026", // invalid Nov 31 must be ignored
              },
            },
            {
              r: 5,
              cells: {
                A: 1,
                B: "101",
                C: "Nguyễn Văn An",
                D: "PT2",
                E: 25000,
                F: 8,
                G: 0, // explicit 0h
                H: "", // blank -> must NOT become 0h
                I: 6.5,
                J: 5, // under invalid Nov 31 col -> ignored
              },
            },
            {
              r: 6,
              cells: {
                A: 2,
                B: "102",
                C: "Trần Thị Bình",
                D: "PT1",
                E: 24000,
                F: "0h", // string 0h -> explicit 0
                G: "-", // dash -> blank, ignored
                H: 4,
                I: { e: "#N/A" }, // error cell -> ignored, not NaN
              },
            },
            { r: 7, cells: { A: "TỔNG CỘNG", C: "TỔNG CỘNG", E: 49000, F: 8, H: 4, I: 6.5 } },
            { r: 8, cells: { A: 99, B: "998", C: "Ghi chú sau TOTAL", E: 25000, F: 10 } },
          ],
        },
      ],
      { useSharedStrings: true, deflate: true },
    );

    const parsed = await ENG.parsePayrollWorkbookBuffer(wb, "NVK_Luong_T11.2026.xlsx", "NVK", "2026-11");
    assert.strictEqual(parsed.detectedPeriod, "2026-11");
    assert.strictEqual(parsed.employees.length, 2, "Hidden sheet and post-TOTAL rows must be excluded");

    const an = parsed.employees.find((e) => e.id === "101");
    assert.ok(an, "Expected employee 101");
    assert.deepStrictEqual(
      an.dailyHours.map((d) => ({ date: d.date, hours: d.hours })),
      [
        { date: "2026-11-01", hours: 8 },
        { date: "2026-11-02", hours: 0 },
        { date: "2026-11-04", hours: 6.5 },
      ],
    );
    assert.strictEqual(an.regularHours, 14.5);

    const binh = parsed.employees.find((e) => e.id === "102");
    assert.ok(binh, "Expected employee 102");
    assert.deepStrictEqual(
      binh.dailyHours.map((d) => ({ date: d.date, hours: d.hours })),
      [
        { date: "2026-11-01", hours: 0 },
        { date: "2026-11-03", hours: 4 },
      ],
    );
    assert.strictEqual(binh.regularHours, 4);
  });

  await test("A2. .xlsx WB2 workbook (BL KHU TRONG + individual sheets + DSNV): extracts daily 0h, skips hidden/veryHidden, enforces DSNV merge guard", async () => {
    const d1 = makeExcelSerial(2026, 10, 1);
    const d2 = makeExcelSerial(2026, 10, 2);
    const d3 = makeExcelSerial(2026, 10, 3);
    const wb2 = buildXlsx(
      [
        {
          name: "Củi PT T05.2026",
          state: "veryHidden",
          rows: [
            { r: 1, cells: { A: "ID", B: "Họ và tên", C: "Mức lương" } },
            { r: 2, cells: { A: "888", B: "Very Hidden Leak", C: 30000 } },
          ],
        },
        {
          name: "BL KHU TRONG",
          rows: [
            { r: 2, cells: { A: "Tháng 10 năm 2026" } },
            {
              r: 4,
              cells: {
                A: "STT",
                B: "ID",
                C: "Họ và tên",
                D: "Chức vụ",
                E: "Lương cơ bản",
                G: "Giờ công chuẩn",
                H: "Tổng giờ công/tháng",
              },
            },
            {
              r: 6,
              cells: {
                A: 1,
                B: "23",
                C: "Nguyễn Thị Ngoan",
                D: "Bếp",
                E: 7200000,
                G: 12,
                H: { f: "'NGOAN'!F10*G6", v: 18 },
              },
            },
          ],
        },
        {
          name: "NGOAN",
          rows: [
            { r: 2, cells: { C: "Tháng", D: 10, E: "Năm", F: 2026 } },
            { r: 4, cells: { A: "Tên:", B: "Nguyễn Thị Ngoan", C: "23" } },
            { r: 5, cells: { A: "Ngày", B: "Ca", E: "Giờ", F: "Ngày công" } },
            { r: 6, cells: { A: d1, B: "Ca thẳng", E: 12, F: 1 } },
            { r: 7, cells: { A: d2, B: "Nghỉ có ghi 0", E: 0, F: 0 } }, // explicit 0h
            { r: 8, cells: { A: d3, B: "Nửa ngày", E: 6.48, F: 0.5 } }, // day-unit F*12 = 6h
            { r: 37, cells: { A: "TỔNG", F: { f: "SUBTOTAL(9,F6:F8)", v: 1.5 } } },
          ],
        },
        {
          name: "DSNV",
          rows: [
            {
              r: 2,
              cells: {
                A: "STT",
                B: "ID",
                C: "Họ và tên",
                D: "Chức vụ",
                E: "Lương cơ bản",
                F: "Giờ chuẩn",
                G: "STK",
                H: "Ghi chú",
              },
            },
            // Same employee as BL KHU TRONG with different rate & 0 hours: MUST NOT overwrite BL rate/dailyHours!
            {
              r: 3,
              cells: {
                A: 1,
                B: "23",
                C: "Nguyễn Thị Ngoan",
                D: "Bếp",
                E: 9999999,
                F: 9,
                G: "123456",
                H: "Ghi chú DSNV",
              },
            },
            // DSNV-only employee not in BL -> appended with 0h & empty dailyHours
            {
              r: 4,
              cells: {
                A: 2,
                B: "77",
                C: "Lê Văn Dự Bị",
                D: "Phụ bếp",
                E: 6000000,
                F: 9,
              },
            },
          ],
        },
      ],
      { deflate: true },
    );

    const parsed = await ENG.parsePayrollWorkbookBuffer(wb2, "BANG_LUONG_NVK_T10.2026.xlsx", "NVK", "");
    assert.strictEqual(parsed.detectedPeriod, "2026-10");
    assert.ok(!parsed.employees.some((e) => e.id === "888"), "veryHidden sheet must be skipped");

    const ngoanList = parsed.employees.filter((e) => e.id === "23");
    assert.strictEqual(ngoanList.length, 1, "DSNV must not create duplicate row for BL employee 23");
    const ngoan = ngoanList[0];
    assert.strictEqual(ngoan.rate, 7200000, "DSNV must NEVER overwrite BL rate");
    assert.strictEqual(ngoan.hoursPerDay, 12, "DSNV must NEVER overwrite BL hoursPerDay");
    assert.deepStrictEqual(
      ngoan.dailyHours.map((d) => ({ date: d.date, hours: d.hours })),
      [
        { date: "2026-10-01", hours: 12 },
        { date: "2026-10-02", hours: 0 },
        { date: "2026-10-03", hours: 6 },
      ],
    );
    assert.strictEqual(ngoan.regularHours, 18);

    const dsnvOnly = parsed.employees.find((e) => e.id === "77");
    assert.ok(dsnvOnly, "DSNV-only employee 77 should be appended");
    assert.strictEqual(dsnvOnly.regularHours, 0);
    assert.deepStrictEqual(Array.from(dsnvOnly.dailyHours), []);
  });

  await test("A3. .xls (synthetic binary BIFF8 OLE2): multi-day varying hours, explicit 0h, hidden BOUNDSHEET (hsState=1) skipped", async () => {
    const xlsBuf = buildMinimalBiff8Xls([
      {
        name: "HiddenSheet",
        hsState: 1, // hidden
        rows: [
          ["ID", "Họ tên", "Mức lương", "01/11/2026"],
          ["900", "Ẩn BIFF8", 30000, 8],
        ],
      },
      {
        name: "BangLuong_T11",
        hsState: 0, // visible
        rows: [
          ["BẢNG LƯƠNG THÁNG 11/2026"],
          ["ID", "Họ và tên", "Loại", "Mức lương", "01/11/2026", "02/11/2026", "03/11/2026"],
          ["201", "Phạm Minh Khoa", "PT2", 26000, 7.5, 0, 9],
          ["TỔNG CỘNG", "", "", 26000, 7.5, 0, 9],
        ],
      },
    ]);

    const rawSheets = ENG.extractBiff8Sheets(xlsBuf);
    assert.strictEqual(rawSheets.length, 2);
    assert.strictEqual(rawSheets[0].state, "hidden");
    assert.strictEqual(rawSheets[1].state, "visible");

    const parsed = await ENG.parsePayrollWorkbookBuffer(xlsBuf, "LVT_T11_2026.xls", "LVT", "2026-11");
    assert.strictEqual(parsed.detectedPeriod, "2026-11");
    assert.strictEqual(parsed.employees.length, 1, "Hidden BIFF8 sheet must be skipped");
    const emp = parsed.employees[0];
    assert.strictEqual(emp.id, "201");
    assert.deepStrictEqual(
      emp.dailyHours.map((d) => ({ date: d.date, hours: d.hours })),
      [
        { date: "2026-11-01", hours: 7.5 },
        { date: "2026-11-02", hours: 0 },
        { date: "2026-11-03", hours: 9 },
      ],
    );
    assert.strictEqual(emp.regularHours, 16.5);
  });

  await test("A4. .csv wide format: UTF-16LE BOM, ';' delimiter, Vietnamese decimal comma ('7,5'), daily-only headers without ID/Mức lương", async () => {
    const csvText = [
      'Họ tên;01/11/2026;02/11/2026;03/11/2026',
      'Lê Thị Hương;"7,5";0;"8,25"',
      'Ngô Văn Hùng;"0h";"";6',
    ].join("\r\n");
    const utf16Bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(csvText, "utf16le")]);

    const parsed = await ENG.parsePayrollWorkbookBuffer(utf16Bytes, "chamcong_daily_only_T11.2026.csv", "NVK", "2026-11");
    assert.strictEqual(parsed.detectedPeriod, "2026-11");
    assert.strictEqual(parsed.employees.length, 2);

    const huong = parsed.employees[0];
    assert.strictEqual(huong.name, "Lê Thị Hương");
    assert.deepStrictEqual(
      huong.dailyHours.map((d) => ({ date: d.date, hours: d.hours })),
      [
        { date: "2026-11-01", hours: 7.5 },
        { date: "2026-11-02", hours: 0 },
        { date: "2026-11-03", hours: 8.25 },
      ],
    );
    assert.strictEqual(huong.regularHours, 15.75);

    const hung = parsed.employees[1];
    assert.deepStrictEqual(
      hung.dailyHours.map((d) => ({ date: d.date, hours: d.hours })),
      [
        { date: "2026-11-01", hours: 0 },
        { date: "2026-11-03", hours: 6 },
      ],
    );
    assert.strictEqual(hung.regularHours, 6);
  });

  await test("A5. .csv long format + detectHeader fallback guard: multi-shift same-day, 0h day, OT, chronological sort, rate/ch do not clobber dates", async () => {
    // 1. Long format with multi-shift same-day + explicit 0h + OT + out-of-order dates
    const longCsv = [
      "ID,Họ và tên,Loại,Mức lương,Ngày,Ca,Giờ vào,Giờ ra,Giờ công,OT",
      "301,Võ Thị Mai,PT2,25000,2026-11-05,Ca tối,17:00,22:00,5,1",
      "301,Võ Thị Mai,PT2,25000,2026-11-03,Nghỉ,, ,0,0",
      "301,Võ Thị Mai,PT2,25000,2026-11-05,Ca sáng,08:00,12:00,4,0",
      "301,Võ Thị Mai,PT2,25000,2026-11-01,Ca chiều,13:00,19:00,6,0",
    ].join("\n");

    const parsedLong = await ENG.parsePayrollWorkbookBuffer(Buffer.from(longCsv, "utf8"), "NVK_long_T11.2026.csv", "NVK", "2026-11");
    assert.strictEqual(parsedLong.employees.length, 1);
    const mai = parsedLong.employees[0];
    assert.strictEqual(mai.rate, 25000, "Repeated financial rate must not be summed across long-format rows");
    assert.strictEqual(mai.dailyHours.length, 3, "Three distinct dates sorted chronologically");
    assert.deepStrictEqual(
      mai.dailyHours.map((d) => d.date),
      ["2026-11-01", "2026-11-03", "2026-11-05"],
    );

    const d1 = mai.dailyHours[0];
    assert.strictEqual(d1.hours, 6);
    assert.strictEqual(d1.shifts, undefined, "Single-shift day must NOT attach shifts array");

    const d3 = mai.dailyHours[1];
    assert.strictEqual(d3.hours, 0);

    const d5 = mai.dailyHours[2];
    assert.strictEqual(d5.hours, 9);
    assert.strictEqual(d5.ot, 1);
    assert.ok(Array.isArray(d5.shifts) && d5.shifts.length === 2, "Same-day 2 shifts must attach shifts[]");
    assert.ok(d5.shift.includes("Ca tối") && d5.shift.includes("Ca sáng"));
    assert.strictEqual(mai.regularHours, 15);

    // 2. Fallback guard: narrow/wide table where column 4, 5, 6 are date columns must NOT be hijacked as finalRate=4 or ch=5/6
    const guardCsv = [
      "Họ tên,Nhóm,Chức vụ,Ghi chú,01/11/2026,02/11/2026,03/11/2026",
      "Trần Minh Đức,TEAM TRONG,Bếp,Tốt,8,9,7",
    ].join("\n");
    const parsedGuard = await ENG.parsePayrollWorkbookBuffer(Buffer.from(guardCsv, "utf8"), "guard_T11.2026.csv", "NVK", "2026-11");
    assert.strictEqual(parsedGuard.employees.length, 1);
    const duc = parsedGuard.employees[0];
    assert.strictEqual(duc.rate, 0, "finalRate fallback=4 must NOT read date column 4 (8h) as salary rate");
    assert.deepStrictEqual(
      duc.dailyHours.map((d) => ({ date: d.date, hours: d.hours })),
      [
        { date: "2026-11-01", hours: 8 },
        { date: "2026-11-02", hours: 9 },
        { date: "2026-11-03", hours: 7 },
      ],
    );
  });

  // =========================================================================
  // Group B: Mã.js VM Contract
  // =========================================================================

  let maGas;
  let ownerToken;

  await test("B1. Mã.js /api/admin/import-salary-sheet -> /api/admin/state: separate daily rows (incl. 0h), ot/shift/in/out, shifts only when >1, Test 7.2 dedup preserved", async () => {
    maGas = createMaJsSandbox();
    const sha256 = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
    const salt = "b".repeat(64);
    const proof = sha256(salt + ":testpass123");
    const setupRes = maGas.dqWebCall("/api/setup", {
      id: "owner1",
      name: "Chủ đầu tư",
      credential: { salt, proof, iterations: 600000 },
    });
    assert.strictEqual(setupRes.ok, true);
    ownerToken = maGas.dqWebCall("/api/login", { id: "owner1", proof }).token;
    assert.ok(ownerToken);

    const impRes = maGas.dqWebCall(
      "/api/admin/import-salary-sheet",
      {
        branch: "NVK",
        period: "2026-11",
        importAttendance: true,
        rows: [
          {
            id: "501",
            name: "Nguyễn Đa Ca",
            positionCode: "PT2",
            type: "hourly",
            rate: 25000,
            dailyHours: [
              { date: "2026-11-01", hours: 0, shift: "Nghỉ có lịch" },
              {
                date: "2026-11-02",
                hours: 6,
                ot: 1.5,
                shift: "Ca đơn",
                in: "08:00",
                out: "15:30",
                shifts: [{ shift: "Ca đơn", hours: 6, ot: 1.5 }],
              },
              {
                date: "2026-11-03",
                hours: 9,
                ot: 1,
                shift: "Ca sáng: 4h + Ca tối: 6h",
                in: "08:00",
                out: "22:00",
                shifts: [
                  { shift: "Ca sáng", hours: 4 },
                  { shift: "Ca tối", hours: 5, ot: 1 },
                ],
              },
              // Duplicate same-date entry -> last-wins dedup must keep 7h, not 4h
              { date: "2026-11-04", hours: 4 },
              { date: "2026-11-04", hours: 7 },
            ],
          },
          {
            id: "502",
            name: "Lê Tất Cả Không Giờ",
            positionCode: "PT1",
            type: "hourly",
            rate: 24000,
            dailyHours: [
              { date: "2026-11-01", hours: 0 },
              { date: "2026-11-02", hours: 0 },
            ],
          },
        ],
      },
      ownerToken,
    );
    assert.strictEqual(impRes.count, 2);
    assert.strictEqual(impRes.batchRows, 6, "Expected 4 deduplicated rows for 501 + 2 zero-hour rows for 502 = 6");

    const state = maGas.dqWebCall("/api/admin/state", { branch: "NVK", period: "2026-11" }, ownerToken);
    const batch = state.batches.find((b) => b.branch === "NVK" && b.period === "2026-11");
    assert.ok(batch);

    const emp501 = batch.employees.find((e) => e.key === "NVK|501");
    assert.ok(emp501);
    assert.strictEqual(emp501.rows.length, 4);
    assert.strictEqual(emp501.regular, 22, "0 + 6 + 9 + 7 = 22h");
    assert.strictEqual(emp501.ot, 2.5, "1.5 + 1 = 2.5h OT");

    const row1 = emp501.rows.find((r) => r.date === "2026-11-01");
    assert.strictEqual(row1.regular, 0);
    assert.ok(!row1.shift.includes("Tổng công từ bảng lương"), "Explicit 0h row must NOT trigger synthetic fallback");

    const row2 = emp501.rows.find((r) => r.date === "2026-11-02");
    assert.strictEqual(row2.ot, 1.5);
    assert.strictEqual(row2.in, "08:00");
    assert.strictEqual(row2.out, "15:30");
    assert.strictEqual(row2.shifts, undefined, "Single-shift day must NOT persist shifts[]");

    const row3 = emp501.rows.find((r) => r.date === "2026-11-03");
    assert.ok(Array.isArray(row3.shifts) && row3.shifts.length === 2, "Multi-shift day must persist shifts[]");

    const row4 = emp501.rows.find((r) => r.date === "2026-11-04");
    assert.strictEqual(row4.regular, 7, "Last-wins dedup on (brKey, key, date) must preserve 7h");

    const emp502 = batch.employees.find((e) => e.key === "NVK|502");
    assert.ok(emp502);
    assert.strictEqual(emp502.rows.length, 2, "Two 0h days must stay separated, NOT collapsed into synthetic fallback");
    assert.ok(emp502.rows.every((r) => r.regular === 0 && !r.shift.includes("Tổng công từ bảng lương")));
  });

  await test("B2. Mã.js /api/admin/attendance-edit: snapshots rawShifts & clears stale shifts on manual edit, restores rawShifts on reset: true", async () => {
    const editRes = maGas.dqWebCall(
      "/api/admin/attendance-edit",
      {
        branch: "NVK",
        period: "2026-11",
        employeeId: "501",
        changes: [
          { date: "2026-11-03", regular: 8, ot: 0, note: "Sửa lại còn 1 ca 8h" },
        ],
      },
      ownerToken,
    );
    assert.strictEqual(editRes.ok, true);
    const editedRow = editRes.employee.rows.find((r) => r.date === "2026-11-03");
    assert.strictEqual(editedRow.adjusted, true);
    assert.strictEqual(editedRow.regular, 8);
    assert.strictEqual(editedRow.shifts, undefined, "Manual edit must clear stale shifts[]");
    assert.ok(Array.isArray(editedRow.rawShifts) && editedRow.rawShifts.length === 2, "rawShifts snapshot must be saved");

    const resetRes = maGas.dqWebCall(
      "/api/admin/attendance-edit",
      {
        branch: "NVK",
        period: "2026-11",
        employeeId: "501",
        changes: [{ date: "2026-11-03", reset: true, note: "Khôi phục" }],
      },
      ownerToken,
    );
    assert.strictEqual(resetRes.ok, true);
    const resetRow = resetRes.employee.rows.find((r) => r.date === "2026-11-03");
    assert.strictEqual(resetRow.adjusted, false);
    assert.strictEqual(resetRow.regular, 9);
    assert.strictEqual(resetRow.ot, 1);
    assert.ok(Array.isArray(resetRow.shifts) && resetRow.shifts.length === 2, "Reset must restore rawShifts to shifts");
    assert.strictEqual(resetRow.rawShifts, undefined, "rawShifts must be cleaned after reset");
  });

  await test("B3. WB2 holiday x2 (>24h), DSNV 001/002 leading-zero + LĐ NGOÀI reset, totalCol=E guard, and Mã.js alias collision + rate>=500k guard", async () => {
    const s20261124 = makeExcelSerial(2026, 11, 24);
    const s20261101 = makeExcelSerial(2026, 11, 1);
    const s20261102 = makeExcelSerial(2026, 11, 2);
    const wbBuf = buildXlsx([
      {
        name: "BL KHU NGOÀI",
        rows: [
          { r: 2, cells: { A: "BẢNG LƯƠNG - CN: NGUYỄN VĂN KHỐI (Tháng 11 năm 2026 - Khu ngoài)" } },
          { r: 5, cells: { A: "STT", B: "ID", C: "Họ và tên", D: "Chức vụ", E: "Lương cơ bản", F: "Công chuẩn", G: "Giờ chuẩn", H: "Tổng giờ", K: "Phụ cấp", L: "Chuyên cần", Q: "Tạm ứng" } },
          { r: 6, cells: { B: "A1", C: "FULL TIME" } },
          { r: 7, cells: { A: 1, B: "10", C: "NGUYỄN THỊ HOÀNG TRINH", D: "Phục vụ", E: 6500000, F: 28, G: 9, H: { v: 45, f: "'HOÀNG TRINH'!$C$38" }, K: 300000, L: 200000, Q: 3000000 } },
          { r: 8, cells: { B: "A2", C: "PART TIME" } },
          { r: 9, cells: { A: 1, B: "65", C: "TRẦN HOÀNG HIỆP", D: "Bếp", E: 24000, H: { v: 27, f: "'HIỆP BẾP LÀNH'!$C$38" }, Q: 1000000 } },
          { r: 10, cells: { A: 2, B: "", C: "THUÝ THÀNH", D: "Bếp", E: 7500000, H: 0 } },
          { r: 11, cells: { A: 3, B: "64", C: "HUỲNH BẢO CÔNG", D: "Bếp", E: 8200000, F: 28, G: 12, H: { v: 24, f: "'BAO CÔNG'!$C$69" } } },
        ],
      },
      {
        name: "HOÀNG TRINH",
        rows: [
          { r: 4, cells: { B: "NGUYỄN THỊ HOÀNG TRINH", D: "10" } },
          { r: 5, cells: { A: "Ngày", E: "Số giờ công", F: "Số ngày công" } },
          { r: 6, cells: { A: s20261101, B: "CN", E: 16 } },
          { r: 7, cells: { A: s20261124, B: "T3", E: { v: 29.000000000000004, f: 'IF(OR(C7="",D7=""),"",(D7-C7)*24)*2' } } },
          { r: 38, cells: { A: "Tổng cộng:", C: { v: 45, f: "SUBTOTAL(9,$E6:$E36)" } } },
        ],
      },
      {
        name: "HIỆP BẾP LÀNH",
        rows: [
          { r: 4, cells: { B: "HIỆP BẾP LÀNH", D: "65" } },
          { r: 5, cells: { A: "Ngày", E: "Số giờ công" } },
          { r: 6, cells: { A: s20261101, B: "CN", E: 9 } },
          { r: 7, cells: { A: s20261124, B: "T3", E: { v: 18, f: 'IF(OR(C7="",D7=""),"",(D7-C7)*24)*2' } } },
          { r: 38, cells: { A: "Tổng cộng:", C: { v: 27, f: "SUBTOTAL(9,$E6:$E36)" } } },
        ],
      },
      {
        name: "BAO CÔNG",
        rows: [
          { r: 4, cells: { B: "HUỲNH BẢO CÔNG", D: "64" } },
          { r: 5, cells: { A: "Ngày", E: "Số giờ công", F: "Số ngày công" } },
          { r: 6, cells: { A: s20261101, B: "CN", E: 12, F: 1 } },
          // Stray F=1 with blank E must NOT add +12 phantom hours when C69=SUBTOTAL(9,$E6:$E67)
          { r: 7, cells: { A: s20261102, B: "T2", F: 1 } },
          { r: 8, cells: { A: s20261124, B: "T3", E: { v: 12, f: 'IF(OR(C8="",D8=""),"",(D8-C8)*24)*2' } } },
          { r: 69, cells: { A: "Tổng cộng:", C: { v: 24, f: "SUBTOTAL(9,$E6:$E67)" }, E: { v: 2, f: "SUM(F6:F67)" } } },
        ],
      },
      {
        name: "DSNV",
        rows: [
          { r: 2, cells: { A: "STT", B: "ID", C: "Tên nhân viên", D: "Chức vụ", H: "Lương cơ bản", M: "Giờ công chuẩn" } },
          { r: 3, cells: { A: "PART TIME" } },
          { r: 4, cells: { A: 29, B: "65", C: "TRẦN HOÀNG HIỆP", D: "Bếp", H: 24000 } },
          { r: 5, cells: { A: "LĐ NGOÀI" } },
          { r: 6, cells: { A: 73, B: "001", C: "Anh Sơn SC", D: "Thợ", H: 12000000 } },
          { r: 7, cells: { A: 74, B: "002", C: "Anh Ní", D: "Thợ", H: 500000 } },
        ],
      },
    ]);

    const parsed = await ENG.parsePayrollWorkbookBuffer(wbBuf.buffer.slice(wbBuf.byteOffset, wbBuf.byteOffset + wbBuf.byteLength), "BANG_LUONG_NVK_T11.2026.xlsx", "NVK", "2026-11", {});
    const trinh = parsed.employees.find((e) => e.id === "10");
    assert.ok(trinh, "HOÀNG TRINH must be parsed");
    assert.strictEqual(trinh.regularHours, 30.5, "16h + (29h/2 = 14.5h) = 30.5h regular");
    assert.deepStrictEqual(Array.from(trinh.holidayDates || []), ["2026-11-24"], "HOÀNG TRINH must have 2026-11-24 holidayDates");
    assert.strictEqual(trinh.dailyHours.find((d) => d.date === "2026-11-24").hours, 14.5);

    const hiep = parsed.employees.find((e) => e.id === "65");
    assert.ok(hiep, "TRẦN HOÀNG HIỆP must be parsed");
    assert.strictEqual(hiep.type, "hourly");
    assert.strictEqual(hiep.rate, 24000);
    assert.strictEqual(hiep.regularHours, 18, "9h + (18h/2 = 9h) = 18h regular");
    assert.deepStrictEqual(Array.from(hiep.holidayDates || []), ["2026-11-24"]);

    const thuyThanh = parsed.employees.find((e) => /THUÝ THÀNH/i.test(e.name));
    assert.ok(thuyThanh, "THUÝ THÀNH must be parsed");
    assert.strictEqual(thuyThanh.type, "monthly", "rate 7,500,000 under PT section must NOT be hourly");

    const baoCong = parsed.employees.find((e) => e.id === "64");
    assert.ok(baoCong, "HUỲNH BẢO CÔNG must be parsed");
    assert.strictEqual(baoCong.regularHours, 18, "12h + (12h/2 = 6h) = 18h; stray F=1 with blank E and helper E69=SUM(F) must NOT inflate hours");

    const anhSon = parsed.employees.find((e) => e.id === "001");
    assert.ok(anhSon, "Anh Sơn SC must preserve leading-zero id '001'");
    assert.strictEqual(anhSon.type, "monthly", "Anh Sơn SC (12,000,000) under LĐ NGOÀI after PART TIME must be monthly");
    const anhNi = parsed.employees.find((e) => e.id === "002");
    assert.ok(anhNi && anhNi.type === "monthly", "Anh Ní must preserve '002' and be monthly");

    // Now verify Mã.js alias collision guard + rate >= 500k guard + holidayPay math
    // Merge NVK|1 -> NVK|65 via real /api/admin/merge-employee (old ID of TRẦN HOÀNG HIỆP)
    const mergeRes = maGas.dqWebCall(
      "/api/admin/merge-employee",
      {
        sourceKey: "NVK|1",
        targetKey: "NVK|65",
        confirmed: true,
        confirmSummary: "Gộp NVK|1 vào NVK|65",
      },
      ownerToken,
    );
    assert.strictEqual(mergeRes.ok, true, "Merge NVK|1 -> NVK|65 should succeed");

    const impRes = maGas.dqWebCall(
      "/api/admin/import-salary-sheet",
      {
        branch: "NVK",
        period: "2026-12",
        source: "Regression T12",
        applyToTerms: true,
        importDeductions: true,
        importAttendance: true,
        rows: [
          {
            branch: "NVK",
            id: "65",
            name: "TRẦN HOÀNG HIỆP",
            team: "inside",
            type: "hourly",
            rate: 24000,
            advance: 1000000,
            holidayDates: ["2026-12-24"],
            dailyHours: [
              { date: "2026-12-01", hours: 9 },
              { date: "2026-12-24", hours: 9 },
            ],
          },
          // Simulate a rogue/legacy payload sending id="1" with Anh Sơn SC (12,000,000) & type="hourly"/PT
          {
            branch: "NVK",
            id: "1",
            name: "Anh Sơn SC",
            team: "outside",
            type: "hourly",
            employment: "PT",
            positionCode: "PT",
            rate: 12000000,
            dailyHours: [],
            regularHours: 0,
          },
          {
            branch: "NVK",
            id: "10",
            name: "NGUYỄN THỊ HOÀNG TRINH",
            team: "outside",
            type: "monthly",
            hoursPerDay: 9,
            standardDays: 28,
            rate: 6500000,
            allowance: 500000,
            advance: 3000000,
            holidayDates: ["2026-12-24"],
            dailyHours: [
              { date: "2026-12-01", hours: 16 },
              { date: "2026-12-24", hours: 14.5 },
            ],
          },
        ],
      },
      ownerToken,
    );
    assert.ok(impRes && impRes.count >= 3, "import-salary-sheet must return count >= 3");

    const stAfter = maGas.dqWebCall("/api/admin/state", {}, ownerToken);
    const bDec = stAfter.batches.find((b) => b.branch === "NVK" && b.period === "2026-12");
    assert.ok(bDec, "2026-12 NVK batch must exist");

    const hiepDec = bDec.employees.find((e) => e.key === "NVK|65");
    assert.ok(hiepDec, "NVK|65 must exist");
    assert.strictEqual(hiepDec.terms.rate, 24000, "NVK|65 rate must NOT be overwritten by Anh Sơn SC (12,000,000)");
    assert.strictEqual(hiepDec.terms.type, "hourly");
    assert.strictEqual(hiepDec.terms.advance, 1000000, "NVK|65 advance must NOT be overwritten");
    // 18h regular * 24000 = 432000 + 9h holiday * 24000 = 216000 -> gross 648000 - 1000000 = -352000
    assert.strictEqual(hiepDec.base, 432000);
    assert.strictEqual(hiepDec.holidayPay, 216000);

    const anhSonDec = stAfter.salaryProfiles.find((p) => p.key === "NVK|1");
    assert.ok(anhSonDec, "Anh Sơn SC must remain on NVK|1 instead of hijacking NVK|65");
    assert.strictEqual(anhSonDec.type, "monthly", "Server must auto-correct hourly rate >= 500,000 to monthly");
    assert.strictEqual(anhSonDec.employment, "FT", "Auto-corrected monthly rate >= 500k must NOT stay employment=PT");
    assert.strictEqual(anhSonDec.positionCode, "FT", "Auto-corrected monthly rate >= 500k must NOT stay positionCode=PT");

    // Re-import ONLY id="1" (Anh Sơn SC) without NVK|65 in the same batch: must STILL not hijack NVK|65
    const soloImp = maGas.dqWebCall(
      "/api/admin/import-salary-sheet",
      {
        branch: "NVK",
        period: "2026-12",
        source: "Solo DSNV",
        applyToTerms: true,
        importDeductions: true,
        importAttendance: false,
        rows: [
          {
            branch: "NVK",
            id: "1",
            name: "Anh Sơn SC",
            team: "outside",
            type: "hourly",
            employment: "PT",
            positionCode: "PT",
            rate: 12000000,
          },
        ],
      },
      ownerToken,
    );
    assert.ok(soloImp && soloImp.count >= 1);
    const stSolo = maGas.dqWebCall("/api/admin/state", {}, ownerToken);
    const hiepSolo = stSolo.batches.find((b) => b.branch === "NVK" && b.period === "2026-12").employees.find((e) => e.key === "NVK|65");
    assert.strictEqual(hiepSolo.terms.rate, 24000, "Solo import of aliased ID with different name must NOT hijack NVK|65");

    const trinhDec = bDec.employees.find((e) => e.key === "NVK|10");
    assert.ok(trinhDec, "NVK|10 must exist");
    const trinhUnit = 6500000 / 28 / 9;
    assert.strictEqual(trinhDec.base, Math.round(30.5 * trinhUnit));
    assert.strictEqual(trinhDec.holidayPay, Math.round(14.5 * trinhUnit));
  });

  // =========================================================================
  // Group C: UI Daily Cell Rendering, Static/GAS Checks & server.js HTTP Round-Trip
  // =========================================================================

  await test("C1. DQPayrollDaily.formatDailyRowChips & buildDailyHoursCellHtml: distinct chips, 0h, multi-shift, OT + FT12, synthetic summary, stale-shifts guard, zero nested <table>/<tr>", async () => {
    // 1. Standard employee with unsorted multi-day rows (0h, multi-shift, normal OT, adjusted stale-shifts guard)
    const empPt = {
      regular: 22.5,
      ot: 2,
      terms: { type: "hourly", hoursPerDay: 0, rate: 25000 },
      rows: [
        {
          date: "2026-11-03",
          regular: 9,
          ot: 0,
          shift: "Ca sáng: 4h + Ca tối: 5h",
          shifts: [
            { shift: "Ca sáng", hours: 4 },
            { shift: "Ca tối", hours: 5 },
          ],
        },
        { date: "2026-11-01", regular: 0, ot: 0, shift: "TEAM NGOÀI · PT2" },
        { date: "2026-11-02", regular: 5.5, ot: 2, shift: "Ca chiều" },
        {
          date: "2026-11-04",
          regular: 8,
          ot: 0,
          adjusted: true,
          // Stale shifts intentionally left on object -> must be suppressed because adjusted=true
          shifts: [
            { shift: "Ca 1", hours: 4 },
            { shift: "Ca 2", hours: 5 },
          ],
        },
      ],
    };
    const model = ENG.formatDailyRowChips(empPt);
    assert.deepStrictEqual(
      Array.from(model.items, (x) => x.date),
      ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04"],
      "Daily chips must be sorted chronologically",
    );
    assert.strictEqual(model.items[0].isZero, true);
    assert.ok(model.items[2].shifts && model.items[2].shifts.length === 2);
    assert.strictEqual(model.items[3].shifts, null, "Adjusted row must ignore stale shifts[]");

    const cellHtml = ENG.buildDailyHoursCellHtml(empPt);
    assert.ok(!/<table\b|<tr\b|<td\b/i.test(cellHtml), "Rendered daily cell MUST NOT contain nested <table>/<tr>/<td>");
    const chipCount = (cellHtml.match(/class="dq-day-chip(?:\s|")/g) || []).length;
    assert.strictEqual(chipCount, 4, "Must render 4 distinct .dq-day-chip badges (one per day)");
    assert.ok(cellHtml.includes("01/11") && cellHtml.includes("0h") && cellHtml.includes("is-zero"));
    assert.ok(cellHtml.includes("02/11") && cellHtml.includes("5.5h + 2h OT"));
    assert.ok(cellHtml.includes("03/11") && cellHtml.includes("2 ca: Ca sáng 4h + Ca tối 5h"));

    // 2. FT12 unadjusted OT rule ("OT chưa tính (FT 12h)")
    const empFt12 = {
      regular: 12,
      ot: 0,
      terms: { type: "monthly", hoursPerDay: 12, ftKind: "stay", rate: 7500000 },
      rows: [{ date: "2026-11-05", regular: 12, ot: 2, adjusted: false, shift: "TEAM TRONG · OL 12h" }],
    };
    const ft12Html = ENG.buildDailyHoursCellHtml(empFt12);
    assert.ok(ft12Html.includes("OT chưa tính (FT 12h)"), "FT12 unadjusted OT must display 'OT chưa tính (FT 12h)'");
    assert.ok(ft12Html.includes("is-ot-uncounted"));

    // 3. Synthetic summary-only row distinction
    const empSummary = {
      regular: 180,
      ot: 0,
      rows: [{ date: "2026-11-01", regular: 180, ot: 0, shift: "TEAM TRONG · FT 9h · Tổng công từ bảng lương" }],
    };
    const sumHtml = ENG.buildDailyHoursCellHtml(empSummary);
    assert.ok(sumHtml.includes("is-summary") && sumHtml.includes("Tổng hợp"));
  });

  await test("C2. Index.html & Mã.js GAS safety + UI wiring checks (no <? in <script>, valid vm.Script, payroll/detail/setupPayrollGroups)", async () => {
    const blocks = extractScriptBlocks(indexHtml);
    assert.ok(blocks.length >= 4, "Expected script blocks in Index.html");
    for (let i = 0; i < blocks.length; i++) {
      assert.ok(!/<\?/.test(blocks[i].code), `Index.html script[${i}] (${blocks[i].id || "inline"}) contains raw '<?' scriptlet`);
      new vm.Script(blocks[i].code, { filename: `Index.html#script[${i}]` });
    }
    const maCode = fs.readFileSync(MA_JS_PATH, "utf8");
    new vm.Script(maCode, { filename: "Mã.js" });

    assert.ok(indexHtml.includes("<th>Giờ công từng ngày</th>"), "payroll() table must expose 'Giờ công từng ngày' column");
    assert.ok(indexHtml.includes("window.DQPayrollDaily.buildDailyHoursCellHtml(e)"), "payroll() must invoke buildDailyHoursCellHtml(e)");
    assert.ok(
      indexHtml.includes('section.querySelector("thead tr")?.cells.length || 5'),
      "setupPayrollGroups() must compute colspan dynamically",
    );
    assert.ok(
      indexHtml.includes('r.in || r.out ? `${esc(r.in || "")}${r.in && r.out ? " – " : ""}${esc(r.out || "")}` : ""'),
      "detail() must suppress dangling ' – ' when in/out are empty",
    );
  });

  await test("C3. tests/server.js HTTP round-trip: POST /api/admin/import-salary-sheet -> GET /api/admin/state & /api/admin/attendance-edit", async () => {
    const server = createServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;

    try {
      const resetMock = await httpRequestJson(port, "POST", "/api/reset-mock", {});
      assert.strictEqual(resetMock.status, 200);

      const impResp = await httpRequestJson(port, "POST", "/api/admin/import-salary-sheet", {
        branch: "NVK",
        period: "2026-11",
        importAttendance: true,
        rows: [
          {
            id: "701",
            name: "Nguyễn HTTP Test",
            positionCode: "PT2",
            type: "hourly",
            rate: 25000,
            dailyHours: [
              { date: "2026-11-01", hours: 0, shift: "Nghỉ" },
              { date: "2026-11-02", hours: 8, ot: 1, shift: "Ca gộp", in: "08:00", out: "17:00" },
              {
                date: "2026-11-03",
                hours: 9,
                ot: 0,
                shift: "Ca sáng: 4h + Ca tối: 5h",
                shifts: [
                  { shift: "Ca sáng", hours: 4 },
                  { shift: "Ca tối", hours: 5 },
                ],
              },
            ],
          },
        ],
      });
      assert.strictEqual(impResp.status, 200);
      assert.strictEqual(impResp.data.ok, true);
      assert.strictEqual(impResp.data.batchRows, 3);

      const stateResp = await httpRequestJson(port, "GET", "/api/admin/state");
      assert.strictEqual(stateResp.status, 200);
      const batch = stateResp.data.batches.find((b) => b.branch === "NVK" && b.period === "2026-11");
      assert.ok(batch, "Expected NVK 2026-11 batch from /api/admin/state");
      const emp = batch.employees.find((e) => e.key === "NVK|701");
      assert.ok(emp, "Expected employee NVK|701");
      assert.strictEqual(emp.rows.length, 3, "Must return 3 separate daily rows (including 0h day)");
      assert.strictEqual(emp.regular, 17);
      assert.strictEqual(emp.ot, 1);
      assert.strictEqual(emp.base, 425000);
      assert.strictEqual(emp.estimate, 450000);
      assert.ok(Array.isArray(emp.rows[2].shifts) && emp.rows[2].shifts.length === 2);

      // Attendance edit -> clears shifts & snapshots rawShifts; reset -> restores rawShifts
      const editResp = await httpRequestJson(port, "POST", "/api/admin/attendance-edit", {
        branch: "NVK",
        period: "2026-11",
        employeeId: "701",
        changes: [{ date: "2026-11-03", regular: 7, ot: 0, note: "Chỉnh ca" }],
      });
      assert.strictEqual(editResp.status, 200);
      const stateAfterEdit = await httpRequestJson(port, "GET", "/api/admin/state");
      const empEdited = stateAfterEdit.data.batches
        .find((b) => b.branch === "NVK" && b.period === "2026-11")
        .employees.find((e) => e.key === "NVK|701");
      const editedDay3 = empEdited.rows.find((r) => r.date === "2026-11-03");
      assert.strictEqual(editedDay3.regular, 7);
      assert.strictEqual(editedDay3.shifts, undefined);
      assert.ok(Array.isArray(editedDay3.rawShifts) && editedDay3.rawShifts.length === 2);

      const resetResp = await httpRequestJson(port, "POST", "/api/admin/attendance-edit", {
        branch: "NVK",
        period: "2026-11",
        employeeId: "701",
        changes: [{ date: "2026-11-03", reset: true }],
      });
      assert.strictEqual(resetResp.status, 200);
      const stateAfterReset = await httpRequestJson(port, "GET", "/api/admin/state");
      const empReset = stateAfterReset.data.batches
        .find((b) => b.branch === "NVK" && b.period === "2026-11")
        .employees.find((e) => e.key === "NVK|701");
      const resetDay3 = empReset.rows.find((r) => r.date === "2026-11-03");
      assert.strictEqual(resetDay3.regular, 9);
      assert.ok(Array.isArray(resetDay3.shifts) && resetDay3.shifts.length === 2);
      assert.strictEqual(resetDay3.rawShifts, undefined);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nResult: ${passed} passed, ${failed} failed (total ${results.length})`);
  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error("Unhandled test suite failure:", err);
  process.exit(1);
});
