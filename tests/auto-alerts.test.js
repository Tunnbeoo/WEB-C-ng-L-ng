"use strict";

const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");
const maSrc = fs.readFileSync(path.join(ROOT, "Mã.js"), "utf8");

function createGasEnv(opts = {}) {
  const propsStore = {
    ...(opts.props || {}),
  };
  const cacheStore = {};
  const sentEmails = [];
  let scriptLockHeld = false;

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
  const storageRows = opts.storageJson ? [[opts.storageJson]] : [["", ""]];
  const prevRows = [["", ""]];
  const makeMockSheet = (name, rowsRef) => ({
    getName: () => name,
    setName: () => {},
    getSheetId: () => 1,
    isSheetHidden: () => false,
    getLastRow: () => rowsRef.length,
    getLastColumn: () => rowsRef[0]?.length || 1,
    getMaxRows: () => Math.max(rowsRef.length, 100),
    getMaxColumns: () => Math.max(rowsRef[0]?.length || 1, 25),
    getFrozenRows: () => 1,
    insertRowsAfter: () => {},
    insertColumnsAfter: () => {},
    setFrozenRows: () => {},
    getDataRange: () => ({ getValues: () => rowsRef.map((r) => r.slice()) }),
    getRange: (r, c, nr = 1, nc = 1) => ({
      getValues: () => rowsRef.slice(r - 1, r - 1 + nr).map((row) => row.slice(c - 1, c - 1 + nc)),
      getDisplayValues: () => rowsRef.slice(r - 1, r - 1 + nr).map((row) => row.slice(c - 1, c - 1 + nc).map((v) => String(v ?? ""))),
      setValues: (vals) => {
        for (let i = 0; i < vals.length; i++) rowsRef[r - 1 + i] = vals[i].slice();
        rowsRef.length = Math.max(r - 1 + vals.length, 1);
      },
      getFormulas: () => Array.from({ length: nr }, () => Array(nc).fill("")),
    }),
  });

  const dbBook = {
    getId: () => "MOCK_DB_BOOK_ID",
    getName: () => "Mock DB",
    getSheets: () => [makeMockSheet("Storage", storageRows), makeMockSheet("Previous", prevRows)],
    getSheetByName: (n) => (n === "Storage" ? makeMockSheet("Storage", storageRows) : n === "Previous" ? makeMockSheet("Previous", prevRows) : null),
    insertSheet: (n) => makeMockSheet(n, [["", ""]]),
  };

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
    Session: {
      getActiveUser: () => ({ getEmail: () => "trungdf555@gmail.com" }),
      getEffectiveUser: () => ({ getEmail: () => "owner@dongque.vn" }),
    },
    PropertiesService: { getScriptProperties: () => props },
    CacheService: { getScriptCache: () => cache },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => { scriptLockHeld = true; return true; },
        releaseLock: () => { scriptLockHeld = false; },
        hasLock: () => scriptLockHeld,
      }),
      getUserLock: () => ({ tryLock: () => true, releaseLock: () => {} }),
    },
    ScriptApp: {
      getScriptId: () => "MOCK_SCRIPT_ID",
      getService: () => ({ getUrl: () => "https://mock.gas/exec" }),
      getProjectTriggers: () => [],
      newTrigger: () => ({ timeBased: () => ({ everyDays: () => ({ atHour: () => ({ create: () => {} }) }), everyHours: () => ({ create: () => {} }) }) }),
      deleteTrigger: () => {},
    },
    SpreadsheetApp: {
      openById: (id) => {
        if (id === "MOCK_DB_BOOK_ID") return dbBook;
        throw new Error("Cannot open sheet " + id);
      },
      create: () => {
        propsStore.DQ_DATABASE = "MOCK_DB_BOOK_ID";
        return dbBook;
      },
      flush: () => {},
    },
    MailApp: {
      sendEmail: (to, subject, body) => {
        sentEmails.push({ to, subject, body });
      },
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
  return { ctx, propsStore, sentEmails, storageRows, clearCache: () => { Object.keys(cacheStore).forEach((k) => { if (!k.startsWith("session_")) delete cacheStore[k]; }); } };
}

function makeCred(pw) {
  const salt = crypto.randomBytes(32).toString("hex");
  const proof = crypto.pbkdf2Sync(pw, salt, 600000, 32, "sha256").toString("hex");
  return { salt, iterations: 600000, proof };
}

function setupAdmin(ctx) {
  const pw = "TestPass123!";
  const cred = makeCred(pw);
  ctx.dqWebCall("/api/setup", {
    id: "owner1",
    name: "Chủ đầu tư",
    credential: cred,
  }, "");
  const ch = ctx.dqWebCall("/api/challenge", { id: "owner1" }, "");
  const proof = crypto.pbkdf2Sync(pw, ch.salt, ch.iterations, 32, "sha256").toString("hex");
  const loginRes = ctx.dqWebCall("/api/login", { id: "owner1", proof }, "");
  return loginRes.token;
}

function readDb(storageRows) {
  const count = Number(storageRows[0][0]);
  const raw = storageRows.slice(1, count + 1).map((r) => r[0]).join("");
  return JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
}
function writeDb(env, db) {
  const b64 = Buffer.from(JSON.stringify(db), "utf8").toString("base64");
  const chunks = [];
  for (let i = 0; i < b64.length; i += 40000) chunks.push(b64.slice(i, i + 40000));
  const digest = crypto.createHash("sha256").update(b64, "utf8").digest("hex");
  env.storageRows.length = 0;
  env.storageRows.push([chunks.length, digest]);
  chunks.forEach((c) => env.storageRows.push([c]));
  env.clearCache();
}

const tests = [];
const t = (name, fn) => tests.push({ name, fn });

t("T1: silentWhenZero skips Zalo, Email, and Web notice when 0 issues", () => {
  const env = createGasEnv();
  const token = setupAdmin(env.ctx);
  const dbClean = readDb(env.storageRows);
  dbClean.batches = {};
  dbClean.employeeGroups = {};
  dbClean.salaryProfiles = {};
  dbClean.hrProfiles = {};
  dbClean.splitIdPairs = {
    "CLT|55||CLT|64": true,
    "NVK|11||NVK|16": true,
  };
  dbClean.users = (dbClean.users || []).filter((u) => u && u.id === "owner1");
  dbClean.notifications = [];
  writeDb(env, dbClean);

  env.ctx.dqWebCall("/api/admin/alerts/auto-config", {
    save: true,
    config: {
      enabled: true,
      silentWhenZero: true,
      includeSheetsCheck: false,
      zaloRecipientIds: ["grp-1"],
      emailTo: "owner@dongque.vn",
    },
  }, token);

  const res = env.ctx.DQ_KIEM_TRA_DINH_KY_HANG_NGAY();
  assert.strictEqual(res.ok, true, res.error || "expected ok");
  assert.strictEqual(res.silent, true, JSON.stringify(res.report?.items || []));
  assert.strictEqual(res.totalIssues, 0);
  assert.strictEqual(env.sentEmails.length, 0);
  const zaloCmds = Object.keys(env.propsStore).filter((k) => k.startsWith("DQ_ZALO_CMD_"));
  assert.strictEqual(zaloCmds.length, 0);
  const db = readDb(env.storageRows);
  assert.strictEqual((db.notifications || []).length, 0);
});

t("T2: Anomalies + Zalo online -> enqueues Zalo command, skips fallback Email, writes Web notice", () => {
  const env = createGasEnv({
    props: {
      DQ_ZALO_KEY_HASH: "hashed-key",
      DQ_ZALO_SNAPSHOT: JSON.stringify({
        at: new Date().toISOString(),
        campaigns: [{ id: "camp-1", name: "Nhóm QL", recipients: [{ id: "grp-ql", label: "Nhóm QL" }] }],
        history: [],
      }),
    },
  });
  const token = setupAdmin(env.ctx);
  const db = readDb(env.storageRows);
  db.employeeGroups = {
    "NVK|777": { key: "NVK|777", branch: "NVK", name: "Nguyen Van A", team: "outside", employment: "OL", manual: true },
    "NVK|778": { key: "NVK|778", branch: "NVK", name: "Nguyen Van A", team: "outside", employment: "OL" },
  };
  db.batches = {
    "2026-12|NVK": {
      period: "2026-12",
      branch: "NVK",
      locked: false,
      rows: [
        { employeeId: "777", name: "Nguyen Van A", date: "2026-12-05", in: "08:00", out: "", positionCode: "FT", note: "Thiếu giờ ra" },
      ],
    },
  };
  writeDb(env, db);

  env.ctx.dqWebCall("/api/admin/alerts/auto-config", {
    save: true,
    config: {
      enabled: true,
      silentWhenZero: true,
      includeSheetsCheck: false,
      zaloRecipientIds: ["grp-ql"],
      emailTo: "owner@dongque.vn",
    },
  }, token);

  const res = env.ctx.DQ_KIEM_TRA_DINH_KY_HANG_NGAY();
  assert.strictEqual(res.ok, true, res.error || "expected ok");
  assert.strictEqual(res.silent, false);
  assert.ok(res.totalIssues >= 3, "Expected duplicate_id + missing_punch + ol_ft_mismatch");
  const rules = new Set(res.report.items.map((x) => x.rule));
  assert.ok(rules.has("duplicate_id_candidate"), "missing duplicate_id_candidate");
  assert.ok(rules.has("missing_punch_time"), "missing missing_punch_time, got: " + JSON.stringify([...rules]));
  assert.ok(rules.has("ol_ft_mismatch"), "missing ol_ft_mismatch");

  assert.strictEqual(res.channels.zalo.sent, true);
  assert.strictEqual(res.channels.email.sent, false);
  assert.strictEqual(res.channels.web.sent, true);
  assert.strictEqual(env.sentEmails.length, 0);

  const zaloCmds = Object.keys(env.propsStore).filter((k) => k.startsWith("DQ_ZALO_CMD_"));
  assert.strictEqual(zaloCmds.length, 1);
  const cmd = JSON.parse(env.propsStore[zaloCmds[0]]);
  assert.strictEqual(cmd.kind, "create");
  assert.deepStrictEqual(cmd.payload.recipientIds, ["grp-ql"]);

  const dbAfter = readDb(env.storageRows);
  assert.strictEqual((dbAfter.notifications || []).length, 1);
  assert.strictEqual(dbAfter.notifications[0].ref.tab, "alerts");
});

t("T3: Anomalies + Zalo offline -> falls back to MailApp.sendEmail and writes Web notice", () => {
  const env = createGasEnv({
    props: {
      DQ_ZALO_KEY_HASH: "hashed-key",
      DQ_ZALO_SNAPSHOT: JSON.stringify({
        at: new Date(Date.now() - 10 * 60000).toISOString(), // 10 minutes ago -> offline
        campaigns: [],
        history: [],
      }),
    },
  });
  const token = setupAdmin(env.ctx);
  const db = readDb(env.storageRows);
  db.batches = {
    "2026-12|NVK": {
      period: "2026-12",
      branch: "NVK",
      locked: false,
      rows: [
        { employeeId: "12", name: "Tran Thi B", date: "2026-12-06", in: "08:00", out: "", positionCode: "PT", note: "Thiếu giờ ra" },
      ],
    },
  };
  writeDb(env, db);

  env.ctx.dqWebCall("/api/admin/alerts/auto-config", {
    save: true,
    config: {
      enabled: true,
      silentWhenZero: true,
      includeSheetsCheck: false,
      zaloRecipientIds: ["grp-ql"],
      emailTo: "fallback@dongque.vn",
    },
  }, token);

  const res = env.ctx.DQ_KIEM_TRA_DINH_KY_HANG_NGAY();
  assert.strictEqual(res.ok, true, res.error || "expected ok");
  assert.strictEqual(res.channels.zalo.sent, false);
  assert.strictEqual(res.channels.zalo.reason, "offline");
  assert.strictEqual(res.channels.email.sent, true);
  assert.strictEqual(res.channels.email.fallback, true);
  assert.strictEqual(res.channels.web.sent, true);
  assert.strictEqual(env.sentEmails.length, 1);
  assert.strictEqual(env.sentEmails[0].to, "fallback@dongque.vn");
});

t("T4: /api/admin/alerts/auto-config & auto-run work on Mã.js and tests/server.js", () => {
  const env = createGasEnv();
  const token = setupAdmin(env.ctx);
  const cfgRead = env.ctx.dqWebCall("/api/admin/alerts/auto-config", {}, token);
  assert.strictEqual(cfgRead.ok, true);
  assert.strictEqual(cfgRead.config.hour, 8);

  const cfgSave = env.ctx.dqWebCall("/api/admin/alerts/auto-config", {
    save: true,
    config: { hour: 9, emailTo: "test@dongque.vn", includeSheetsCheck: false },
  }, token);
  assert.strictEqual(cfgSave.config.hour, 9);
  assert.strictEqual(cfgSave.config.emailTo, "test@dongque.vn");

  const runRes = env.ctx.dqWebCall("/api/admin/alerts/auto-run", { forceSend: true }, token);
  assert.strictEqual(runRes.ok, true);
  assert.strictEqual(runRes.channels.email.sent, true);
  assert.strictEqual(runRes.channels.web.sent, true);

  // Parity on tests/server.js
  const { handleRpc } = require(path.join(ROOT, "tests/server.js"));
  handleRpc("/api/reset-mock");
  const sCfg = handleRpc("/api/admin/alerts/auto-config", {
    save: true,
    config: { hour: 8, emailTo: "mock@dongque.vn", includeSheetsCheck: false },
  });
  assert.strictEqual(sCfg.ok, true);
  assert.strictEqual(sCfg.config.emailTo, "mock@dongque.vn");
  const sRun = handleRpc("/api/admin/alerts/auto-run", { forceSend: true });
  assert.strictEqual(sRun.ok, true);
  assert.strictEqual(sRun.channels.email.sent, true);
  assert.strictEqual(sRun.channels.web.sent, true);
});

let passed = 0;
for (const tc of tests) {
  try {
    tc.fn();
    passed++;
    console.log("PASS:", tc.name);
  } catch (err) {
    console.error("FAIL:", tc.name, err);
    process.exitCode = 1;
  }
}
console.log(`auto-alerts.test.js: ${passed}/${tests.length} PASS`);
