"use strict";

/**
 * Automated verification for:
 * 1. Lock-free /api/login, /api/logout, /api/me, /api/notifications, /api/challenge, /api/status
 *    even when ScriptLock is held by another operation ("Web đang bận").
 * 2. Fast dq_auth_meta_ login cache path & invalidation on password change.
 * 3. Index.html Modern SaaS 2026 UI & resilience wiring + GAS safety.
 *
 * Usage: node tests/login-lock-perf.test.js
 */

const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT_DIR = path.resolve(__dirname, "..");
const MA_JS_PATH = path.join(ROOT_DIR, "Mã.js");
const INDEX_HTML_PATH = path.join(ROOT_DIR, "Index.html");

function createLockTestSandbox() {
  const maCode = fs.readFileSync(MA_JS_PATH, "utf8");
  const scriptProps = new Map();
  const scriptCache = new Map();
  const books = new Map();
  let bookSeq = 1;
  let scriptLockBusy = false;
  let storageReads = 0;

  function makeSheet(name) {
    let data = [[""]];
    return {
      getName: () => name,
      setName: (n) => { name = n; },
      getDataRange: () => ({
        getValues: () => {
          if (name === "Storage") storageReads++;
          return data.map((r) => r.slice());
        },
      }),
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
    },
    SpreadsheetApp: {
      create: (title) => makeBook(title),
      openById: (id) => books.get(id) || null,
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
      XFrameOptionsMode: { ALLOWALL: "ALLOWALL" },
    },
    ContentService: {
      MimeType: { JSON: "JSON" },
      createTextOutput: (t) => ({ setMimeType: () => t }),
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(maCode, sandbox, { filename: "Mã.js" });
  const DQWEB = vm.runInContext("DQWEB", sandbox);

  return {
    DQWEB,
    scriptCache,
    scriptProps,
    setBusy: (v) => { scriptLockBusy = !!v; },
    getStorageReads: () => storageReads,
    resetStorageReads: () => { storageReads = 0; },
  };
}

function makeCredential(password) {
  const salt = crypto.randomBytes(32).toString("hex");
  const proof = crypto.pbkdf2Sync(password, salt, 600000, 32, "sha256").toString("hex");
  return { salt, iterations: 600000, proof };
}

function deriveProof(password, salt, iterations = 600000) {
  return crypto.pbkdf2Sync(password, salt, iterations, 32, "sha256").toString("hex");
}

function extractScriptBlocks(html) {
  const blocks = [];
  const re = /<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const tag = m[0].slice(0, m[0].indexOf(">") + 1);
    const idM = tag.match(/id="([^"]+)"/i);
    blocks.push({ id: idM ? idM[1] : "", code: m[1] });
  }
  return blocks;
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

  console.log("=== ĐỒNG QUÊ Lock-Free Login & SaaS 2026 UI Test Suite ===");

  await test("L1. /api/challenge, /api/login, /api/me, /api/notifications, /api/logout succeed while ScriptLock is busy", async () => {
    const ctx = createLockTestSandbox();
    const { DQWEB } = ctx;
    const cred = makeCredential("admin1234");
    DQWEB.call("/api/setup", { id: "admin", name: "Chủ đầu tư", credential: cred }, "");

    // Create an employee account as well
    const chAdmin = DQWEB.call("/api/challenge", { id: "admin" }, "");
    const loginAdmin = DQWEB.call("/api/login", { id: "admin", proof: deriveProof("admin1234", chAdmin.salt, chAdmin.iterations) }, "");
    assert.ok(loginAdmin.token, "Admin login should issue token");

    const empCred = makeCredential("emp1234");
    DQWEB.call("/api/admin/users", {
      branch: "NVK",
      employeeId: "59",
      name: "Dương Minh Trung",
      credential: empCred,
    }, loginAdmin.token);

    // Simulate another process holding ScriptLock ("Web đang bận")
    ctx.setBusy(true);

    // Write action MUST still reject when ScriptLock is busy
    assert.throws(
      () => DQWEB.call("/api/admin/terms", { key: "NVK|59", type: "hourly", rate: 25000 }, loginAdmin.token),
      /Web đang bận/,
      "Write endpoint must still guard against concurrent ScriptLock",
    );

    // Auth + read endpoints MUST succeed despite ScriptLock being busy!
    const statusRes = DQWEB.call("/api/status", {}, "");
    assert.strictEqual(statusRes.setupRequired, false);

    const chEmp = DQWEB.call("/api/challenge", { id: "NVK-59" }, "");
    assert.strictEqual(chEmp.salt, empCred.salt);

    const empLogin = DQWEB.call("/api/login", {
      id: "NVK-59",
      proof: deriveProof("emp1234", chEmp.salt, chEmp.iterations),
    }, "");
    assert.ok(empLogin.token, "Employee login must succeed even while ScriptLock is busy");
    assert.strictEqual(empLogin.user.id, "NVK-59");

    const meRes = DQWEB.call("/api/me", {}, empLogin.token);
    assert.ok(Array.isArray(meRes.entries));

    const notifRes = DQWEB.call("/api/notifications", {}, empLogin.token);
    assert.ok(Array.isArray(notifRes.notifications));

    const logoutRes = DQWEB.call("/api/logout", {}, empLogin.token);
    assert.strictEqual(logoutRes.ok, true);
  });

  await test("L2. Fast dq_auth_meta_ login bypasses Storage read on warm cache, rejects wrong password, and updates on password change", async () => {
    const ctx = createLockTestSandbox();
    const { DQWEB } = ctx;
    const cred = makeCredential("secret99");
    DQWEB.call("/api/setup", { id: "admin", name: "Chủ đầu tư", credential: cred }, "");

    ctx.resetStorageReads();
    const ch = DQWEB.call("/api/challenge", { id: "admin" }, "");
    // Wrong password must fail
    assert.throws(
      () => DQWEB.call("/api/login", { id: "admin", proof: deriveProof("wrongpass", ch.salt, ch.iterations) }, ""),
      /Tài khoản hoặc mật khẩu không đúng/,
    );
    // Correct password must succeed without hitting Storage sheet at all!
    const okLogin = DQWEB.call("/api/login", { id: "admin", proof: deriveProof("secret99", ch.salt, ch.iterations) }, "");
    assert.strictEqual(okLogin.user.id, "admin");
    assert.strictEqual(ctx.getStorageReads(), 0, "Warm cache login should not read Storage sheet");

    // Change password -> new authMeta rev must invalidate old password and accept new password
    const newCred = makeCredential("newpass99");
    DQWEB.call("/api/password", { credential: newCred }, okLogin.token);
    const ch2 = DQWEB.call("/api/challenge", { id: "admin" }, "");
    assert.strictEqual(ch2.salt, newCred.salt);
    assert.throws(
      () => DQWEB.call("/api/login", { id: "admin", proof: deriveProof("secret99", ch2.salt, ch2.iterations) }, ""),
      /Tài khoản hoặc mật khẩu không đúng/,
    );
    const okLogin2 = DQWEB.call("/api/login", { id: "admin", proof: deriveProof("newpass99", ch2.salt, ch2.iterations) }, "");
    assert.strictEqual(okLogin2.user.id, "admin");
  });

  await test("L3. Index.html SaaS 2026 UI wiring, resilience & GAS safety", async () => {
    const indexHtml = fs.readFileSync(INDEX_HTML_PATH, "utf8");
    const blocks = extractScriptBlocks(indexHtml);
    assert.ok(blocks.length >= 4);
    for (let i = 0; i < blocks.length; i++) {
      assert.ok(!/<\?/.test(blocks[i].code), `Index.html script[${i}] contains raw <?`);
      new vm.Script(blocks[i].code, { filename: `Index.html#script[${i}]` });
    }
    [
      "_gasInFlight",
      "_gasSafeRetryActions",
      "dqSkelGridHtml",
      "dqBindChartTooltips",
      "renderHubRevenueView",
      "dqHydrateHubCogs",
      "dqUpdatePayrollKpis",
      "dqPayrollRowBreakdownHtml",
      "dqPayrollEmpStatusPill",
      'id="statusFilter"',
      'id="payrollKpiStrip"',
      "st-badge st-draft",
      "st-badge st-published",
      "st-badge st-locked",
      "st-badge st-paid",
      "/api/admin/payments-bulk",
      "payBulkBar",
      "payCheckAll",
      "Gửi kiểm tra lương",
    ].forEach((needle) => {
      assert.ok(indexHtml.includes(needle), `Missing expected UI/resilience symbol: ${needle}`);
    });
  });

  console.log(`\nLogin & SaaS UI Result: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  if (failed > 0) process.exit(1);
}

run();
