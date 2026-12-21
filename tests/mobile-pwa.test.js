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
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  console.log(`\nmobile-pwa.test.js: ${passed} passed`);
  if (process.exitCode) process.exit(process.exitCode);
}

run();
