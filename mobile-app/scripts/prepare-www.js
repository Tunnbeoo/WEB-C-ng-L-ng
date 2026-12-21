const fs = require("fs");
const path = require("path");

const MOBILE_DIR = path.resolve(__dirname, "..");
const WWW_DIR = path.join(MOBILE_DIR, "www");
const RUNTIME_ITEMS = ["index.html", "manifest.json", "sw.js", "assets", "css", "js"];

fs.rmSync(WWW_DIR, { recursive: true, force: true });
fs.mkdirSync(WWW_DIR, { recursive: true });

for (const item of RUNTIME_ITEMS) {
  const src = path.join(MOBILE_DIR, item);
  const dst = path.join(WWW_DIR, item);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing runtime item: mobile-app/${item}`);
  }
  fs.cpSync(src, dst, { recursive: true });
}

console.log(`Prepared mobile-app/www (${RUNTIME_ITEMS.length} items).`);
