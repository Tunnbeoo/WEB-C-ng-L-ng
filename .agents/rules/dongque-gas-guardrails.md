# Đồng Quê Web App Guardrails

## 1. Google Apps Script Auth & LockService (`Mã.js`)
- Never gate read-only or auth endpoints (`/api/status`, `/api/challenge`, `/api/login`, `/api/logout`, `/api/me`, `/api/notifications`, `/api/admin/state`, `/api/admin/revenue`) behind `LockService.getScriptLock()`.
- Keep `dqBuildAuthMeta_` under 88 KB for `CacheService` and always verify `authMeta.rev === (props().getProperty("DQ_DB_CACHE_REV") || "")` before trusting cached auth metadata.

## 2. `Index.html` GAS HtmlService & Payroll DOM Contracts
- Never emit literal `<?` inside `<script>` blocks; every `<script>` block must parse cleanly under Node `vm.Script`.
- `payrollFilters()` and `setupPayrollGroups()` map `document.querySelectorAll("#content > section")` 1-to-1 to `adminData.batches[i]`. Never insert extra `<section>` elements above batch cards in `#content` (use `<div>` for KPI strips and banners).
- Preserve `<th>Giờ công từng ngày</th>`, `window.DQPayrollDaily.buildDailyHoursCellHtml(e)`, and `section.querySelector("thead tr")?.cells.length || 5` in `payroll()` / `setupPayrollGroups()`.

## 3. Theme & Responsive Parity (`Index.html`)
- Control theming solely via `html[data-theme="light"]` and `html[data-theme="dark"]` (never hardcode `@media (prefers-color-scheme: dark)` overrides).
- When styling badges or chips (such as `.dq-day-chip`), always define corresponding `html[data-theme="dark"]` styles and check Mobile (`390x844`) drawer close controls.

## 4. Local Mock Server (`tests/server.js`)
- Before adding a `case "/api/..."` handler in `handleRpc()`, check for existing duplicate `case` stubs earlier in the `switch` statement.

## 5. Employment (`OL` / `FT` / `PT`) Single Source of Truth & GAS Deploy
- Keep `OL` (Ở lại: `type: "monthly"`, `ftKind: "stay"`, `hoursPerDay: 12`, `positionCode: "OL"`), `FT` (`type: "monthly"`, `ftKind: "normal"`, `hoursPerDay < 12`), and `PT` (`type: "hourly"`) strictly separated in `Mã.js`, `tests/server.js`, `Attendance.html`, and `Index.html`. Never store or display `FT` for `stay` / `12h` employees.
- Treat `employeeGroups[key]` (`manual: true`) as the highest-priority source for `team` and `employment`; sync changes two-way across `salaryProfiles`, `hrProfiles`, and **open** `terms` (a period `p` is locked iff any locked batch on that branch has `batch.period >= p`, never `p >= lockedFrom`).
- In `Attendance.html`, `getPayrollProfile()` must verify `profileNameScore >= 45` when `normName` is non-empty even when `activeBranch` is set, and `tryMergeWorkbookProfiles()` must not overwrite `manual: true` profiles.
- After completing a task and passing 100% of test gates, automatically run `clasp push`, update the live Web App deployment via `clasp deployments` + `clasp deploy -i <liveDeploymentId> -d "..."` (never omit `-i` unless explicitly creating a brand-new URL), and `git add` + `git commit` + `git push` to `origin` (after checking `git status --short` for no secrets or temp files).
