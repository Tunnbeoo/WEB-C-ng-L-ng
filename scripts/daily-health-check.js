"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const https = require("https");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");

function runNodeCheck(relPath) {
  const full = path.join(ROOT, relPath);
  const res = spawnSync(process.execPath, ["-c", full], {
    cwd: ROOT,
    encoding: "utf8",
  });
  return {
    file: relPath,
    ok: res.status === 0,
    error: (res.stderr || res.stdout || "").trim(),
  };
}

function checkHtmlScripts(relPath) {
  const full = path.join(ROOT, relPath);
  const html = fs.readFileSync(full, "utf8");
  const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  let index = 0;
  const errors = [];
  while ((match = scriptRe.exec(html)) !== null) {
    index++;
    const body = match[1] || "";
    if (!body.trim()) continue;
    if (body.includes("<?")) {
      errors.push(`${relPath} script #${index}: contains literal '<?'`);
      continue;
    }
    try {
      new vm.Script(body, { filename: `${relPath}#script-${index}` });
    } catch (err) {
      errors.push(`${relPath} script #${index}: ${err.message}`);
    }
  }
  return { file: relPath, count: index, ok: errors.length === 0, errors };
}

function runTestSuite(relPath) {
  const full = path.join(ROOT, relPath);
  const start = Date.now();
  const res = spawnSync(process.execPath, [full], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120000,
  });
  const ms = Date.now() - start;
  const ok = res.status === 0;
  const tail = ((res.stdout || "") + "\n" + (res.stderr || ""))
    .trim()
    .split(/\r?\n/)
    .slice(-12)
    .join("\n");
  return { file: relPath, ok, status: res.status, ms, tail };
}

function runGit(args) {
  const res = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  return {
    ok: res.status === 0,
    stdout: (res.stdout || "").trim(),
    stderr: (res.stderr || "").trim(),
  };
}

function httpGetJsonWithRedirects(url, redirectsLeft) {
  return new Promise((resolve) => {
    const req = https.get(
      url,
      {
        headers: {
          "User-Agent": "dongque-daily-health-check",
          Accept: "application/vnd.github+json",
        },
        timeout: 5000,
      },
      (res) => {
        const status = res.statusCode || 0;
        const loc = res.headers && res.headers.location;
        if ([301, 302, 307, 308].includes(status) && loc && redirectsLeft > 0) {
          res.resume();
          let nextUrl = loc;
          try {
            nextUrl = new URL(loc, url).toString();
          } catch (_) {}
          return resolve(httpGetJsonWithRedirects(nextUrl, redirectsLeft - 1));
        }
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          if (status !== 200) {
            return resolve({ ok: false, reason: `http_${status}` });
          }
          try {
            return resolve({ ok: true, parsed: JSON.parse(data) });
          } catch (_) {
            return resolve({ ok: false, reason: "parse_error" });
          }
        });
      },
    );
    req.on("timeout", () => {
      req.destroy();
      resolve({ ok: false, reason: "timeout" });
    });
    req.on("error", (err) => {
      resolve({ ok: false, reason: err.code || "network_error" });
    });
  });
}

function mapActionsRuns(parsed) {
  return (parsed.workflow_runs || []).slice(0, 5).map((r) => ({
    name: r.name,
    status: r.status,
    conclusion: r.conclusion,
    branch: r.head_branch,
    at: r.created_at,
  }));
}

async function fetchGithubActions(originUrl) {
  const m = String(originUrl || "").match(/github\.com[:/]([^/]+)\/([^/.]+?)(?:\.git)?$/i);
  if (!m) return { skipped: true, reason: "no_github_remote" };
  const owner = m[1];
  const repo = m[2];
  const url = `https://api.github.com/repos/${owner}/${repo}/actions/runs?per_page=5`;
  const httpRes = await httpGetJsonWithRedirects(url, 3);
  if (httpRes.ok) {
    return { skipped: false, runs: mapActionsRuns(httpRes.parsed) };
  }
  // Fallback to authenticated gh CLI if anonymous API hits redirect/rate-limit/auth issues
  const ghRes = spawnSync("gh", ["api", `repos/${owner}/${repo}/actions/runs?per_page=5`], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 10000,
  });
  if (ghRes.status === 0 && ghRes.stdout) {
    try {
      return { skipped: false, runs: mapActionsRuns(JSON.parse(ghRes.stdout)) };
    } catch (_) {}
  }
  return { skipped: true, reason: httpRes.reason || "gh_fallback_failed" };
}

async function main() {
  let hasFailure = false;
  console.log("=== Dong Que Web Cong & Luong — Daily Health Check ===");
  console.log("Checked at:", new Date().toISOString());

  // 1. Syntax checks
  const syntaxTargets = ["Mã.js", "tests/server.js"];
  for (const optionalTarget of ["sheet/Cay Tram/Mã.js", "sheet/LVT/Mã.js"]) {
    if (fs.existsSync(path.join(ROOT, optionalTarget))) syntaxTargets.push(optionalTarget);
  }
  for (const target of syntaxTargets) {
    const r = runNodeCheck(target);
    console.log(`[SYNTAX] ${r.file}: ${r.ok ? "OK" : "FAIL"}`);
    if (!r.ok) {
      hasFailure = true;
      console.error(r.error);
    }
  }

  // 2. HTML <script> vm.Script & no '<?' checks
  for (const htmlFile of ["Index.html", "Attendance.html"]) {
    const r = checkHtmlScripts(htmlFile);
    console.log(`[VM] ${r.file} (${r.count} scripts): ${r.ok ? "OK" : "FAIL"}`);
    if (!r.ok) {
      hasFailure = true;
      r.errors.forEach((e) => console.error("  " + e));
    }
  }

  // 3. All tests/*.test.js
  const testDir = path.join(ROOT, "tests");
  const testFiles = fs
    .readdirSync(testDir)
    .filter((f) => f.endsWith(".test.js"))
    .sort()
    .map((f) => path.join("tests", f));

  let passCount = 0;
  let failCount = 0;
  for (const tf of testFiles) {
    const r = runTestSuite(tf);
    if (r.ok) {
      passCount++;
      console.log(`[TEST] ${tf}: PASS (${r.ms}ms)`);
    } else {
      failCount++;
      hasFailure = true;
      console.error(`[TEST] ${tf}: FAIL (exit ${r.status}, ${r.ms}ms)`);
      console.error(r.tail);
    }
  }
  console.log(`[SUMMARY] Suites: ${passCount}/${testFiles.length} PASS, ${failCount} FAIL`);

  // 4. Git status & recent commits
  const st = runGit(["status", "--short"]);
  const log = runGit(["log", "-n", "3", "--oneline"]);
  const origin = runGit(["remote", "get-url", "origin"]);
  console.log("[GIT] Dirty files:", st.stdout ? st.stdout.split(/\r?\n/).length : 0);
  if (st.stdout) console.log(st.stdout);
  if (log.stdout) {
    console.log("[GIT] Recent commits:");
    console.log(log.stdout);
  }

  // 5. GitHub Actions (best-effort)
  const gh = await fetchGithubActions(origin.stdout);
  if (gh.skipped) {
    console.log(`[CI] GitHub Actions check skipped (${gh.reason})`);
  } else {
    console.log("[CI] Latest GitHub Actions runs:");
    for (const run of gh.runs) {
      const bad = run.status === "completed" && run.conclusion && !["success", "skipped", "neutral"].includes(run.conclusion);
      if (bad) hasFailure = true;
      console.log(`  - ${run.name} (${run.branch}): ${run.status}/${run.conclusion || "running"}`);
    }
  }

  console.log(hasFailure ? "HEALTH_STATUS=FAIL" : "HEALTH_STATUS=OK");
  process.exit(hasFailure ? 1 : 0);
}

main().catch((err) => {
  console.error("HEALTH_STATUS=FAIL", err);
  process.exit(1);
});
