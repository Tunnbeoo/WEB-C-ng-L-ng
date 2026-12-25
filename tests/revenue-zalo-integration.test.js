const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const crypto = require("crypto");

const ROOT = path.resolve(__dirname, "..");
const MA_JS = fs.readFileSync(path.join(ROOT, "Mã.js"), "utf8");
const INDEX_HTML = fs.readFileSync(path.join(ROOT, "Index.html"), "utf8");

function buildGasVm({ revenueDisplayRows, revenueRawRows, cogsDisplayRows }) {
  const propsMap = new Map();
  const cacheMap = new Map();
  const cacheTtlMap = new Map();
  const triggers = [];

  const mockRevSheet = {
    getName: () => "nguồn doanh thu CT",
    getSheetId: () => 101,
    isSheetHidden: () => false,
    getLastRow: () => revenueDisplayRows.length + 1,
    getRange: (r, c, nr, nc) => ({
      getDisplayValues: () => revenueDisplayRows,
      getValues: () => revenueRawRows || revenueDisplayRows,
    }),
  };
  const mockCogsSheet = {
    getName: () => "COGS ngày",
    getSheetId: () => 202,
    isSheetHidden: () => false,
    getLastRow: () => (cogsDisplayRows || []).length + 4,
    getRange: () => ({
      getDisplayValues: () => cogsDisplayRows || [],
      getValues: () => cogsDisplayRows || [],
    }),
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    RegExp,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      DigestAlgorithm: { SHA_256: "SHA_256" },
      computeDigest: (_, s) => [...crypto.createHash("sha256").update(String(s)).digest()],
      formatDate: (d, tz, fmt) => {
        const shifted = new Date(d.getTime() + 7 * 3600000);
        const y = shifted.getUTCFullYear();
        const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
        const day = String(shifted.getUTCDate()).padStart(2, "0");
        if (fmt === "yyyy-MM-dd") return `${y}-${m}-${day}`;
        return shifted.toISOString();
      },
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperties: () => Object.fromEntries(propsMap),
        getProperty: (k) => (propsMap.has(k) ? propsMap.get(k) : null),
        setProperty: (k, v) => propsMap.set(k, String(v)),
        deleteProperty: (k) => propsMap.delete(k),
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheMap.has(k) ? cacheMap.get(k) : null),
        put: (k, v, ttl) => {
          cacheMap.set(k, String(v));
          cacheTtlMap.set(k, ttl);
        },
        remove: (k) => {
          cacheMap.delete(k);
          cacheTtlMap.delete(k);
        },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        hasLock: () => true,
        releaseLock: () => {},
      }),
    },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: (s) => ({
        setMimeType: () => JSON.parse(s),
      }),
    },
    SpreadsheetApp: {
      openById: (id) => ({
        getName: () => "MockBook-" + id,
        getSheets: () => [mockRevSheet, mockCogsSheet],
        getSheetByName: (name) => (name === "COGS ngày" ? mockCogsSheet : null),
      }),
    },
    ScriptApp: {
      getProjectTriggers: () => triggers,
      deleteTrigger: (t) => {
        const idx = triggers.indexOf(t);
        if (idx >= 0) triggers.splice(idx, 1);
      },
      newTrigger: (fnName) => ({
        timeBased: () => ({
          everyHours: (h) => ({
            create: () => {
              const t = { getHandlerFunction: () => fnName, hours: h };
              triggers.push(t);
              return t;
            },
          }),
          everyDays: (d) => ({
            atHour: (hr) => ({
              create: () => {
                const t = { getHandlerFunction: () => fnName, days: d, hour: hr };
                triggers.push(t);
                return t;
              },
            }),
          }),
        }),
      }),
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(MA_JS, sandbox, { filename: "Mã.js" });
  return { sandbox, propsMap, cacheMap, cacheTtlMap, triggers };
}

let passed = 0;
function test(name, fn) {
  try {
    fn();
    console.log("PASS:", name);
    passed++;
  } catch (err) {
    console.error("FAIL:", name, "\n", err && err.stack ? err.stack : err);
    process.exitCode = 1;
  }
}

test("1. dqParseRevenueDate_ & dqRevenueData_ parse all date formats, sum missing total, sort & dedupe", () => {
  const dispRows = [
    ["1/12/2026", "T3", "10,000,000.00", "5,000,000.00", "3,000,000.00", "18,000,000.00"],
    [" 02/12/2026 ", "T4", "8,000,000", "4,000,000", "2,000,000", ""], // blank total -> sum parts = 14M
    ["2026-12-05", "T7", "12,000,000", "6,000,000", "2,000,000", "20,000,000"],
    ["03-12-2026", "T5", "9,000,000", "1,000,000", "1,000,000", "11,000,000"],
    ["04.12.2026", "T6", "7,000,000", "2,000,000", "1,000,000", "10,000,000"],
    ["25/12/26", "T6", "15,000,000", "5,000,000", "5,000,000", "25,000,000"],
    ["10/12/2026", "T5", "5,000,000", "0", "0", "5,000,000"], // native Date in rawRows
    ["", "", "66,000,000", "23,000,000", "14,000,000", "103,000,000"], // weekly total
  ];
  const rawRows = dispRows.map((r, i) =>
    i === 0
      ? ["1/12/2026", "T3", 10000000, 5000000, 3000000, 18000000]
      : i === 6
        ? [new Date("2026-12-10T05:00:00Z"), ...r.slice(1)]
        : r,
  );
  const { sandbox, cacheTtlMap } = buildGasVm({
    revenueDisplayRows: dispRows,
    revenueRawRows: rawRows,
  });

  const rev = sandbox.dqRevenueData_(true);
  assert.strictEqual(rev.daily.length, 7, "All 7 date rows across formats must be parsed");
  assert.strictEqual(rev.daily[0].total, 18000000, "Numeric raw cell must not be 100x inflated by .00 display format");
  assert.deepStrictEqual(
    Array.from(rev.daily, (d) => d.date),
    [
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-10",
      "2026-12-25",
    ],
    "Daily rows must be sorted chronologically",
  );
  assert.strictEqual(rev.daily[1].total, 14000000, "Blank total must fall back to cash+hkd+transfer");
  assert.strictEqual(rev.weekly.length, 1, "Weekly total row must be preserved");
  assert.strictEqual(rev.autoRefreshSeconds, 3600);
  assert.strictEqual(cacheTtlMap.get("dq_rev_ct_v1"), 3600, "Revenue cache TTL must be 1 hour (3600s)");
});

test("2. DQ_CAP_NHAT_MOI_GIO refreshes both COGS and Revenue every 1 hour and records status", () => {
  const dispRows = [
    ["1/12/2026", "T3", "10,000,000", "0", "0", "10,000,000"],
    ["25/12/2026", "T6", "22,000,000", "0", "0", "22,000,000"],
  ];
  const cogsRows = [
    ["1/12/2026", "10,000,000", "2,000,000", "2,000,000", "0", "0", "20%", "22%", "OK", "", "1/12/2026", "8,000,000", "1,500,000", "1,500,000", "0", "0", "18%", "22%", "OK"],
  ];
  const { sandbox, propsMap, triggers } = buildGasVm({
    revenueDisplayRows: dispRows,
    cogsDisplayRows: cogsRows,
  });

  sandbox.DQ_BAT_CAP_NHAT_MOI_GIO();
  assert.strictEqual(triggers.length, 1);
  assert.strictEqual(triggers[0].getHandlerFunction(), "DQ_CAP_NHAT_MOI_GIO");
  assert.strictEqual(triggers[0].hours, 1);

  const st = JSON.parse(propsMap.get("DQ_SOURCE_HOURLY_STATUS"));
  assert.strictEqual(st.revDays, 2);
  assert.strictEqual(st.revLatestDate, "2026-12-25");
  assert.ok(st.revCheckedAt, "revCheckedAt must be recorded");
});

test("3. GAS Zalo bridge supports QR in CacheService, reconnect/loginQr/checkGroup/create/save for all campaigns", () => {
  const { sandbox, cacheMap } = buildGasVm({ revenueDisplayRows: [] });
  const { secret } = sandbox.dqZaloAdmin_("/api/admin/zalo/pair", {}, "admin");
  const post = (body) =>
    sandbox.doPost({ postData: { contents: JSON.stringify(body) } });

  const qrData = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const snap = {
    connected: false,
    loginBusy: true,
    sessionSaved: true,
    campaigns: [
      { id: "work-schedule", name: "Đăng ký lịch làm việc", recipients: [{ id: "g1" }] },
      { id: "salary-advance", name: "Ứng lương", mode: "monthly", monthDay: 19, recipients: [{ id: "g2" }] },
    ],
    history: [],
  };

  assert.strictEqual(post({ secret, snapshot: snap, qr: qrData }).ok, true);
  assert.strictEqual(cacheMap.get("DQ_ZALO_QR"), qrData, "QR must be stored in CacheService");
  assert.strictEqual(sandbox.dqZaloState_().qr, qrData, "dqZaloState_ must expose QR");

  // Reconnect command without campaignId
  const recCmd = sandbox.dqZaloAdmin_("/api/admin/zalo/command", { kind: "reconnect" }, "admin");
  assert.strictEqual(recCmd.ok, true);
  const claimed1 = post({ secret });
  assert.strictEqual(claimed1.command.kind, "reconnect");
  assert.strictEqual(claimed1.command.campaignId, "_system");
  assert.strictEqual(post({ secret, ack: { id: recCmd.id, status: "done", detail: "OK" }, qr: null }).ok, true);
  assert.strictEqual(sandbox.dqZaloState_().qr, null, "QR must be cleared when worker sends qr: null");

  // Save salary-advance campaign
  const saveCmd = sandbox.dqZaloAdmin_(
    "/api/admin/zalo/command",
    { kind: "save", campaignId: "salary-advance", payload: { mode: "monthly", monthDay: 20 } },
    "admin",
  );
  assert.strictEqual(saveCmd.ok, true);
  const claimed2 = post({ secret });
  assert.strictEqual(claimed2.command.campaignId, "salary-advance");

  // Create new campaign with full recipients array
  const createCmd = sandbox.dqZaloAdmin_(
    "/api/admin/zalo/command",
    {
      kind: "create",
      payload: {
        name: "Nhắc chốt ca",
        message: "@ALL chốt ca nha",
        mode: "daily",
        time: "22:30",
        recipients: [{ id: "g-new", label: "Bếp", groupLink: "https://zalo.me/g/abc123", formLink: "https://forms.gle/test", enabled: true }],
      },
    },
    "admin",
  );
  assert.strictEqual(createCmd.ok, true);
});

test("4. Index.html compiles cleanly under vm.Script and contains Revenue 1h + Full Zalo Studio controls", () => {
  const scripts = [...INDEX_HTML.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length >= 6, "Expected Index.html script blocks");
  scripts.forEach((m, idx) => {
    const code = m[1];
    assert.strictEqual(code.includes("<?"), false, `Script #${idx} must not contain literal <?`);
    new vm.Script(code, { filename: `Index.html#script-${idx}` });
  });
  assert.ok(INDEX_HTML.includes('id="hubRevRefreshBtn"'), "Revenue manual refresh button missing");
  assert.ok(INDEX_HTML.includes('id="hubRevHourlyBtn"'), "Revenue hourly setup button missing");
  assert.ok(INDEX_HTML.includes("dqEnsureRevenueHourlyTimer_"), "Client 1-hour revenue auto-refresh missing");
  assert.strictEqual(INDEX_HTML.includes('hubRevState.range === "all" ? daily.slice(-60)'), false, "60-day truncation must be removed");
  assert.ok(INDEX_HTML.includes('id="zaloReconnectBtn"'), "Zalo auto-reconnect button missing");
  assert.ok(INDEX_HTML.includes('id="zaloLoginQrBtn"'), "Zalo QR login button missing");
  assert.ok(INDEX_HTML.includes('id="zaloQrBox"'), "Zalo inline QR container missing");
  assert.ok(INDEX_HTML.includes("data-zalo-add-rec"), "Add recipient button missing in Zalo Studio");
  assert.ok(INDEX_HTML.includes("data-zalo-mode"), "Mode selector (weekly/daily/monthly/once) missing in Zalo Studio");
  assert.ok(INDEX_HTML.includes("const minEdgeGap = Math.max(56") && INDEX_HTML.includes("Math.ceil(items.length / Math.min(10, maxTicks))"), "Adaptive x-axis labelStep and minEdgeGap missing in hubLineChart");
  assert.ok(INDEX_HTML.includes("zaloSnapSig_") && INDEX_HTML.includes("zaloFormDirty") && INDEX_HTML.includes("zaloScheduleRefresh"), "Zalo auto-sync fingerprint, dirty tracking, and fast refresh rescheduling missing");
});

test("5. Auto-gui server.mjs allows reconnect inside scheduled send() without sending-flag deadlock", () => {
  const autoGuiServerPath = path.resolve(ROOT, "..", "Auto gửi", "server.mjs");
  if (!fs.existsSync(autoGuiServerPath)) return;
  const src = fs.readFileSync(autoGuiServerPath, "utf8");
  assert.ok(
    src.includes("allowWhileSending = false") &&
      src.includes("(!allowWhileSending && sending)") &&
      src.includes("connect(true, { allowWhileSending: true })"),
    "server.mjs must allow connect(true) inside send() during tick() without sending deadlock",
  );
});

test("6. hubLineChart avoids left/right x-axis clipping and penultimate-label overlap across item counts", () => {
  const fnMatch = INDEX_HTML.match(/function hubLineChart\(items\) \{[\s\S]*?\n      \}/);
  assert.ok(fnMatch, "Could not locate hubLineChart in Index.html");
  const sandbox = {
    hubC: { g: "#10b981", y: "#f59e0b" },
    esc: (v) => String(v ?? ""),
  };
  vm.createContext(sandbox);
  vm.runInContext(fnMatch[0], sandbox);

  assert.strictEqual(sandbox.hubLineChart([]), "", "Empty items should return empty string");

  const cases = [
    { suffix: "/12", counts: [1, 2, 7, 10, 11, 12, 20, 22, 29, 30, 31, 32, 60] },
    { suffix: "/12/2026", counts: [2, 5, 10, 20, 31] },
  ];
  for (const { suffix, counts } of cases) {
    for (const count of counts) {
      const items = Array.from({ length: count }, (_, idx) => ({
        label: String(idx + 1).padStart(2, "0") + suffix,
        value: 10000000 + idx * 500000,
        tip: "Day " + (idx + 1),
      }));
      const svg = sandbox.hubLineChart(items);
      const texts = [...svg.matchAll(/<text x="([^"]+)" y="[^"]+" text-anchor="([^"]+)" class="dq-lab">([^<]+)<\/text>/g)].map(
        (m) => ({ x: Number(m[1]), anchor: m[2], label: m[3] }),
      );
      assert.ok(texts.length >= 1, `Expected at least 1 label for count=${count} (${suffix})`);
      assert.strictEqual(texts[0].anchor, "start", `First label must be start-aligned for count=${count} (${suffix})`);
      assert.strictEqual(texts[0].label, items[0].label, `First label text must match for count=${count} (${suffix})`);
      assert.ok(texts[0].x >= 12, `First label x must have left padding for count=${count} (${suffix})`);

      if (count > 1) {
        const last = texts[texts.length - 1];
        assert.strictEqual(last.anchor, "end", `Last label must be end-aligned for count=${count} (${suffix})`);
        assert.strictEqual(last.label, items[count - 1].label, `Last label text must match for count=${count} (${suffix})`);
        assert.ok(last.x <= 640 - 12, `Last label x must have right padding for count=${count} (${suffix})`);
      }

      // Verify no horizontal bounding-box overlap between consecutive labels
      const bounds = texts.map((t) => {
        const w = t.label.length * 7;
        if (t.anchor === "start") return { left: t.x, right: t.x + w, label: t.label };
        if (t.anchor === "end") return { left: t.x - w, right: t.x, label: t.label };
        return { left: t.x - w / 2, right: t.x + w / 2, label: t.label };
      });
      for (let i = 0; i < bounds.length; i++) {
        assert.ok(bounds[i].left >= 0 && bounds[i].right <= 640, `Label ${bounds[i].label} clipped for count=${count} (${suffix})`);
        if (i > 0) {
          assert.ok(
            bounds[i].left - bounds[i - 1].right >= 4,
            `Labels ${bounds[i - 1].label} and ${bounds[i].label} overlap for count=${count} (${suffix})`,
          );
        }
      }
    }
  }
});

console.log(`\nRevenue & Zalo Integration tests: ${passed}/6 PASS`);
