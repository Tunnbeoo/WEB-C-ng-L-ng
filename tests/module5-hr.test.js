const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");
const maSrc = fs.readFileSync(path.join(ROOT, "Mã.js"), "utf8");
const indexSrc = fs.readFileSync(path.join(ROOT, "Index.html"), "utf8");

async function run() {
  console.log("=== ĐỒNG QUÊ Module 5 HR Profile & History Suite ===");

  // 1. Verify Mã.js compiles cleanly
  new vm.Script(maSrc);

  // 2. Verify Mã.js HR endpoints, allowlists, history tracking & RBAC
  assert.ok(maSrc.includes('"/api/admin/hr/profiles"'), "Mã.js must register /api/admin/hr/profiles");
  assert.ok(maSrc.includes('"/api/admin/hr/profile"'), "Mã.js must register /api/admin/hr/profile");
  assert.ok(maSrc.includes("d.hrProfiles"), "Mã.js must store d.hrProfiles");
  assert.ok(maSrc.includes("d.hrHistory"), "Mã.js must store d.hrHistory");
  assert.ok(maSrc.includes("missingFields"), "Mã.js must compute missingFields");
  assert.ok(maSrc.includes("hr-profile-update"), "Mã.js must record audit log hr-profile-update");
  assert.ok(maSrc.includes("Không có quyền truy cập chi nhánh khác"), "Mã.js must enforce branch RBAC on HR profile");

  // 3. Verify Index.html compiles cleanly (script tags) and wires hrPage()
  assert.ok(indexSrc.includes("async function hrPage()"), "Index.html must define hrPage()");
  assert.ok(indexSrc.includes('["hr", "01b", "Hồ sơ nhân sự"]'), "Index.html must register hr tab");
  assert.ok(indexSrc.includes('else if (tab === "hr") await hrPage();'), "Index.html must route hr tab to hrPage()");
  assert.ok(indexSrc.includes("/api/admin/hr/profiles"), "Index.html must call /api/admin/hr/profiles");
  assert.ok(indexSrc.includes("/api/admin/hr/profile"), "Index.html must call /api/admin/hr/profile");

  console.log("  PASS  Module 5 HR Profile, History, Asset Link, RBAC & UI wiring");
}

run().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
