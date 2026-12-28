const assert = require("assert");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { execFileSync } = require("child_process");
const { createServer } = require("./server");

const ROOT_DIR = path.resolve(__dirname, "..");
const MOBILE_DIR = path.join(ROOT_DIR, "mobile-app");

function request(port, method, urlPath, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: urlPath,
        method,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

async function run() {
  let passed = 0;
  function check(name, fn) {
    try {
      const r = fn();
      if (r && typeof r.then === "function") {
        return r.then(() => {
          console.log(`PASS: ${name}`);
          passed++;
        });
      }
      console.log(`PASS: ${name}`);
      passed++;
    } catch (err) {
      console.error(`FAIL: ${name}`);
      console.error(err);
      process.exitCode = 1;
    }
    return Promise.resolve();
  }

  await check("1. .claspignore excludes mobile-app/**", () => {
    const ignoreText = fs.readFileSync(path.join(ROOT_DIR, ".claspignore"), "utf8");
    assert.ok(ignoreText.includes("mobile-app/**"), ".claspignore must include mobile-app/**");
  });

  await check("2. Required mobile-app files & valid manifest.json", () => {
    const required = [
      "index.html",
      "manifest.json",
      "sw.js",
      "README.md",
      "capacitor.config.json",
      "package.json",
      "scripts/prepare-www.js",
      "assets/icon.svg",
      "css/tokens.css",
      "css/app.css",
      "js/app.js",
      "js/api.js",
      "js/config.js",
      "js/format.js",
      "js/views/login.js",
      "js/views/manager.js",
      "js/views/employee.js",
    ];
    for (const rel of required) {
      assert.ok(fs.existsSync(path.join(MOBILE_DIR, rel)), `Missing mobile-app/${rel}`);
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(MOBILE_DIR, "manifest.json"), "utf8"));
    assert.strictEqual(manifest.display, "standalone");
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0);
    const capCfg = JSON.parse(fs.readFileSync(path.join(MOBILE_DIR, "capacitor.config.json"), "utf8"));
    assert.strictEqual(capCfg.webDir, "www");
    assert.strictEqual(capCfg.plugins?.CapacitorHttp?.enabled, true);
    const pkg = JSON.parse(fs.readFileSync(path.join(MOBILE_DIR, "package.json"), "utf8"));
    assert.ok(pkg.dependencies?.["@capacitor/core"]);
    assert.ok(fs.existsSync(path.join(ROOT_DIR, ".github/workflows/build-mobile-app.yml")), "Missing GitHub Actions mobile build workflow");
  });

  await check("3. sw.js, scripts/prepare-www.js and mobile-app/js/**/*.js syntax valid & prepare-www works", () => {
    execFileSync(process.execPath, ["-c", path.join(MOBILE_DIR, "sw.js")], { stdio: "pipe" });
    execFileSync(process.execPath, ["-c", path.join(MOBILE_DIR, "scripts/prepare-www.js")], { stdio: "pipe" });
    const jsFiles = [
      "js/app.js",
      "js/api.js",
      "js/config.js",
      "js/format.js",
      "js/views/login.js",
      "js/views/manager.js",
      "js/views/employee.js",
    ];
    for (const rel of jsFiles) {
      execFileSync(process.execPath, ["--check", path.join(MOBILE_DIR, rel)], { stdio: "pipe" });
    }
    execFileSync(process.execPath, [path.join(MOBILE_DIR, "scripts/prepare-www.js")], { stdio: "pipe" });
    assert.ok(fs.existsSync(path.join(MOBILE_DIR, "www/index.html")));
    assert.ok(fs.existsSync(path.join(MOBILE_DIR, "www/js/config.js")));
    fs.rmSync(path.join(MOBILE_DIR, "www"), { recursive: true, force: true });
  });

  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;

  try {
    await check("4. Static serving /mobile/ & MIME types & path traversal guard", async () => {
      const htmlRes = await request(port, "GET", "/mobile/");
      assert.strictEqual(htmlRes.status, 200);
      assert.ok(htmlRes.headers["content-type"].includes("text/html"));
      assert.ok(htmlRes.body.includes('rel="manifest"'));

      const manifestRes = await request(port, "GET", "/mobile/manifest.json");
      assert.strictEqual(manifestRes.status, 200);
      assert.ok(manifestRes.headers["content-type"].includes("application/json"));

      const cssRes = await request(port, "GET", "/mobile/css/tokens.css");
      assert.strictEqual(cssRes.status, 200);
      assert.ok(cssRes.headers["content-type"].includes("text/css"));

      const jsRes = await request(port, "GET", "/mobile/js/app.js");
      assert.strictEqual(jsRes.status, 200);
      assert.ok(jsRes.headers["content-type"].includes("application/javascript"));

      const travRes = await request(port, "GET", "/mobile/%2e%2e/Index.html");
      assert.strictEqual(travRes.status, 403, `Expected 403, got ${travRes.status}`);
    });

    await check("5. POST /api/exec supports schema, manager/employee login, sync, me, state, deductions & rejects invalid", async () => {
      const post = async (action, payload = {}, token = "") => {
        const res = await request(
          port,
          "POST",
          "/api/exec",
          JSON.stringify({ action, payload, token }),
          { "Content-Type": "text/plain;charset=utf-8" },
        );
        assert.strictEqual(res.status, 200);
        return JSON.parse(res.body);
      };

      const schema = await post("/api/mobile/schema");
      assert.strictEqual(schema.ok, true);
      assert.strictEqual(schema.data.schemaVersion, 1);

      const mgrLogin = await post("/api/login", { id: "admin", proof: "0".repeat(64) });
      assert.strictEqual(mgrLogin.ok, true);
      assert.strictEqual(mgrLogin.data.user.isPortalUser, true);

      const mgrSync = await post("/api/mobile/sync", {}, mgrLogin.data.token);
      assert.strictEqual(mgrSync.ok, true);
      assert.strictEqual(mgrSync.data.scope, "portal");

      const empLogin = await post("/api/login", { id: "NVK-01", proof: "0".repeat(64) });
      assert.strictEqual(empLogin.ok, true);
      assert.strictEqual(empLogin.data.user.isPortalUser, false);

      const empSync = await post("/api/mobile/sync", {}, empLogin.data.token);
      assert.strictEqual(empSync.ok, true);
      assert.strictEqual(empSync.data.scope, "employee");

      const me = await post("/api/me", {}, empLogin.data.token);
      assert.strictEqual(me.ok, true);
      assert.ok(Array.isArray(me.data.entries) && me.data.entries.length > 0);

      const state = await post("/api/admin/state", {}, mgrLogin.data.token);
      assert.strictEqual(state.ok, true);

      const ded = await post("/api/admin/deductions", {}, mgrLogin.data.token);
      assert.strictEqual(ded.ok, true);

      const bad = await post("/bad/action", {});
      assert.strictEqual(bad.ok, false);
      assert.ok(bad.error);
    });

    await check("6. HR team 'maintenance' (Sửa chữa), branch transfer & 3 resign workflows (paused / resigned_approved / quit_abrupt)", async () => {
      const post = async (action, payload = {}, token = "local-mock-token") => {
        const res = await request(
          port,
          "POST",
          "/api/exec",
          JSON.stringify({ action, payload, token }),
          { "Content-Type": "text/plain;charset=utf-8" },
        );
        assert.strictEqual(res.status, 200);
        const parsed = JSON.parse(res.body);
        assert.strictEqual(parsed.ok, true, `${action} failed: ${parsed.error}`);
        return parsed.data;
      };

      await post("/api/reset-mock");
      await post("/api/admin/import", {
        branch: "NVK",
        period: "2026-12",
        employees: [
          { key: "NVK|101", id: "101", name: "Nguyen Sua Chua", regular: 8, ot: 0, estimate: 240000, employment: "FT" },
          { key: "NVK|102", id: "102", name: "Tran Tam Nghi", regular: 8, ot: 0, estimate: 240000, employment: "FT" },
          { key: "NVK|103", id: "103", name: "Le Nghi Duyet", regular: 8, ot: 0, estimate: 240000, employment: "FT" },
          { key: "NVK|104", id: "104", name: "Pham Nghi Ngang", regular: 8, ot: 0, estimate: 240000, employment: "FT" },
        ],
      });
      await post("/api/admin/publish", { branch: "NVK", period: "2026-12", published: true });

      // 1) Maintenance team & branch transfer
      await post("/api/admin/employee-group", { key: "NVK|101", team: "maintenance", employment: "FT" });
      const transferRes = await post("/api/admin/hr/profile", {
        empKey: "NVK|101",
        confirmed: true,
        profile: { team: "maintenance", branch: "LVT", transferNote: "Ho tro LVT" },
      });
      assert.strictEqual(transferRes.profile.team, "maintenance");
      assert.strictEqual(transferRes.profile.branch, "LVT");
      assert.strictEqual(transferRes.profile.transferredFrom, "NVK");

      // 2) Tạm nghỉ (paused) -> keeps all data
      const pauseRes = await post("/api/admin/hr/profile", {
        empKey: "NVK|102",
        confirmed: true,
        profile: { status: "on_leave", resignType: "paused" },
      });
      assert.strictEqual(pauseRes.profile.status, "on_leave");
      assert.strictEqual(pauseRes.profile.resignType, "paused");

      // 3) Nghỉ đã duyệt (resigned_approved) -> moves out of active HR, auto-removes from payroll once fully paid
      const resApp = await post("/api/admin/hr/profile", {
        empKey: "NVK|103",
        confirmed: true,
        profile: { status: "resigned", resignType: "resigned_approved", leaveDate: "2026-12-21" },
      });
      assert.strictEqual(resApp.profile.status, "resigned");
      const stBeforePay = await post("/api/admin/state");
      const emp103 = stBeforePay.batches.find((b) => b.branch === "NVK" && b.period === "2026-12").employees.find((e) => e.key === "NVK|103");
      assert.ok(emp103 && emp103.estimate > 0, "resigned_approved keeps salary before payment");

      await post("/api/admin/payment", {
        branch: "NVK",
        employeeId: "103",
        period: "2026-12",
        amount: emp103.estimate,
        date: "2026-12-21",
        operationId: "mob_test_settle_103",
        confirmed: true,
      });
      const prof103After = await post("/api/admin/hr/profile", { empKey: "NVK|103" });
      assert.strictEqual(prof103After.profile.settledAndRemovedFromPayroll, true);
      const stAfterPay = await post("/api/admin/state");
      const emp103After = stAfterPay.batches.find((b) => b.branch === "NVK" && b.period === "2026-12").employees.find((e) => e.key === "NVK|103");
      assert.strictEqual(emp103After, undefined, "settled resigned_approved employee removed from payroll");

      // 4) Nghỉ ngang (quit_abrupt) -> drops unpaid salary & deletes HR/group
      await post("/api/admin/delete-employee", {
        key: "NVK|104",
        confirmed: true,
        dropUnpaidSalary: true,
        reason: "quit_abrupt",
      });
      const stAfterQuit = await post("/api/admin/state");
      const emp104After = stAfterQuit.batches.find((b) => b.branch === "NVK" && b.period === "2026-12").employees.find((e) => e.key === "NVK|104");
      assert.strictEqual(emp104After, undefined, "quit_abrupt drops unpaid salary from unlocked batch");
    });

    await check("7. Mobile daily attendance detail uses emp.rows/entry.rows & GAS auto-deploy workflow exists", () => {
      const mgrSrc = fs.readFileSync(path.join(MOBILE_DIR, "js/views/manager.js"), "utf8");
      const empSrc = fs.readFileSync(path.join(MOBILE_DIR, "js/views/employee.js"), "utf8");
      assert.ok(mgrSrc.includes("Array.isArray(emp?.rows)"), "manager.js must read emp.rows for daily attendance");
      assert.ok(mgrSrc.includes("r.regular ?? r.hours"), "manager.js must render r.regular hours");
      assert.ok(empSrc.includes("Array.isArray(entry.rows)"), "employee.js must read entry.rows for daily attendance");
      assert.ok(empSrc.includes("r.regular ?? r.hours"), "employee.js must render r.regular hours");

      const gasWfPath = path.join(ROOT_DIR, ".github/workflows/deploy-gas.yml");
      assert.ok(fs.existsSync(gasWfPath), "Missing .github/workflows/deploy-gas.yml");
      const gasWf = fs.readFileSync(gasWfPath, "utf8");
      assert.ok(gasWf.includes("clasp@3.4.1 push"), "GAS workflow must push via clasp@3.4.1 matching v3 ~/.clasprc.json");
      assert.ok(gasWf.includes("deploy -i"), "GAS workflow must preserve live deployment ID with -i");
      assert.ok(
        gasWf.includes("for f in tests/*.test.js") && !gasWf.includes("Skipping $f"),
        "GAS workflow must run all tests/*.test.js suites without skipping",
      );
      assert.ok(
        gasWf.includes('node -c "sheet/Cay Tram/Mã.js"') && gasWf.includes('node -c "sheet/LVT/Mã.js"'),
        "GAS workflow must syntax-check in-repo branch scripts",
      );
      const claspIgnore = fs.readFileSync(path.join(ROOT_DIR, ".claspignore"), "utf8");
      assert.ok(claspIgnore.includes(".github/**"), ".claspignore must exclude .github/**");
      assert.ok(claspIgnore.includes("sheet/**"), ".claspignore must exclude sheet/**");
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  console.log(`\nmobile-pwa.test.js: ${passed} passed`);
  if (process.exitCode) process.exit(process.exitCode);
}

run();
