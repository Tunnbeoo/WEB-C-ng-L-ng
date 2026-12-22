import {
  BRANCH_FULL_LABELS,
  branchLabel,
  escHtml,
  fmtDate,
  fmtHours,
  fmtPeriod,
  fmtShortVnd,
  fmtTime,
  fmtVnd,
  initials,
  teamLabel,
} from "../format.js";
import { getApiUrl, isNativeApp, postAction, setApiUrl } from "../api.js";

const ALL_MGR_TABS = [
  {
    id: "overview",
    label: "Tổng quan",
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>`,
  },
  {
    id: "attendance",
    label: "Chấm công",
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="M9 16l2 2 4-4"/></svg>`,
  },
  {
    id: "payroll",
    label: "Bảng lương",
    perm: "canViewPayroll",
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/><path d="M16 14h2"/></svg>`,
  },
  {
    id: "hr",
    label: "Nhân sự",
    perm: "canViewHr",
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  },
  {
    id: "more",
    label: "Thêm",
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/><circle cx="5" cy="12" r="1.5"/></svg>`,
  },
];

function teamBadgeHtml(team) {
  if (team === "inside") return `<span class="badge badge-info">Team trong</span>`;
  if (team === "outside") return `<span class="badge badge-success">Team ngoài</span>`;
  if (team === "maintenance") return `<span class="badge badge-violet">Sửa chữa</span>`;
  return `<span class="badge badge-neutral">Chưa phân</span>`;
}

function statusBadgeHtml(item) {
  if (item.status === "on_leave") return `<span class="badge badge-warning">Tạm nghỉ</span>`;
  if (item.status === "resigned") {
    return item.settledAndRemovedFromPayroll
      ? `<span class="badge badge-neutral">Đã nghỉ · Đã tất toán</span>`
      : `<span class="badge badge-error">Đã nghỉ · Chờ tất toán</span>`;
  }
  return `<span class="badge badge-success">Đang làm</span>`;
}

export function renderManagerApp(root, ctx) {
  let tab = "overview";
  let moreSub = "menu";
  let branch = "ALL";
  let period = "";
  let search = "";
  let teamFilter = "all"; // all | inside | outside | maintenance
  let empTypeFilter = "all"; // all | FT | PT | OL
  let hrStatusTab = "active"; // active | on_leave | resigned
  let onlyDebt = false;
  let dedStatus = "pending";
  let dedCat = "all";

  const perms = ctx.user?.permissions || {};
  const canEditHr = !!(perms.canEditHrFull || perms.canEditGroups || ctx.user?.isGlobal);
  const canDeleteHr = !!(perms.canEditHrFull || perms.canManageAccounts || ctx.user?.isGlobal);
  const canPay = !!(perms.canPay || ctx.user?.isGlobal);
  const allowedBranches =
    Array.isArray(ctx.user?.branches) && ctx.user.branches.length
      ? ctx.user.branches
      : ["NVK", "LVT", "CLT", "CTDM"];

  const visibleTabs = ALL_MGR_TABS.filter((t) => !t.perm || perms[t.perm] !== false || ctx.user?.isGlobal);

  function getBatches() {
    return Array.isArray(ctx.data?.state?.batches) ? ctx.data.state.batches : [];
  }

  function getHrListRaw() {
    const profiles = ctx.data?.hrProfiles?.items || ctx.data?.hrProfiles?.profiles;
    if (Array.isArray(profiles) && profiles.length) return profiles;
    return Array.isArray(ctx.data?.state?.employeeGroups) ? ctx.data.state.employeeGroups : [];
  }

  function getHrMap() {
    const m = new Map();
    for (const p of getHrListRaw()) {
      if (p && p.key) m.set(p.key, p);
    }
    return m;
  }

  function getPeriods() {
    const set = new Set(getBatches().map((b) => b.period).filter(Boolean));
    set.add(new Date().toISOString().slice(0, 7));
    return [...set].sort().reverse();
  }

  function getActivePeriod() {
    const list = getPeriods();
    if (period && list.includes(period)) return period;
    const withData = getBatches()
      .filter((b) => Array.isArray(b.employees) && b.employees.length)
      .map((b) => b.period)
      .sort()
      .reverse()[0];
    period = withData || list[0] || "";
    return period;
  }

  function getScopedBatches() {
    const p = getActivePeriod();
    return getBatches().filter(
      (b) => (!p || b.period === p) && allowedBranches.includes(b.branch) && (branch === "ALL" || b.branch === branch),
    );
  }

  function getScopedEmployees() {
    const hrMap = getHrMap();
    const out = [];
    for (const b of getScopedBatches()) {
      for (const e of b.employees || []) {
        const hr = hrMap.get(e.key) || {};
        out.push({
          ...e,
          team: hr.team || e.team || "",
          employment: hr.employment || e.employment || "",
          status: hr.status || "active",
          resignType: hr.resignType || "",
          transferredFrom: hr.transferredFrom || "",
          branch: b.branch,
          period: b.period,
          batch: b,
        });
      }
    }
    return out;
  }

  function filterEmployees(list) {
    const q = search.trim().toLowerCase();
    return list.filter((e) => {
      if (teamFilter !== "all" && String(e.team || "") !== teamFilter) return false;
      if (empTypeFilter !== "all" && String(e.employment || "").toUpperCase() !== empTypeFilter) return false;
      if (onlyDebt && Number(e.payment?.remaining ?? e.estimate ?? 0) <= 0) return false;
      if (q) {
        const hay = `${e.name || ""} ${e.key || ""} ${e.id || ""} ${e.position || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function getFilteredHrList() {
    const q = search.trim().toLowerCase();
    return getHrListRaw().filter((item) => {
      const br = item.branch || String(item.key || "").split("|")[0];
      if (!allowedBranches.includes(br)) return false;
      if (branch !== "ALL" && br !== branch) return false;
      const st = item.status || "active";
      if (st !== hrStatusTab) return false;
      if (teamFilter !== "all" && String(item.team || "") !== teamFilter) return false;
      if (empTypeFilter !== "all" && String(item.employment || "").toUpperCase() !== empTypeFilter) return false;
      if (q) {
        const hay = `${item.name || ""} ${item.key || ""} ${item.position || ""} ${item.phone || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderOverview() {
    const p = getActivePeriod();
    const emps = getScopedEmployees();
    const totalPayroll = emps.reduce((s, e) => s + Number(e.estimate || 0), 0);
    const totalPaid = emps.reduce((s, e) => s + Number(e.payment?.paid || 0), 0);
    const revData = ctx.data?.revenue || {};
    const revBranches = revData.branches || revData.byBranch || {};
    const revSummary = revData.summary || {};
    const totalRev =
      branch === "ALL"
        ? Number(revSummary.totalRevenue || 0)
        : Number(revBranches[branch]?.revenue || revBranches[branch]?.total || 0);
    const ratio = totalRev > 0 ? ((totalPayroll / totalRev) * 100).toFixed(1).replace(".", ",") + "%" : "—";

    const hrList = getHrListRaw().filter((item) => {
      const br = item.branch || String(item.key || "").split("|")[0];
      return allowedBranches.includes(br) && (branch === "ALL" || br === branch);
    });
    const activeCount = hrList.filter((x) => (x.status || "active") === "active").length;
    const pausedCount = hrList.filter((x) => x.status === "on_leave").length;
    const resignedCount = hrList.filter((x) => x.status === "resigned").length;
    const alerts = Array.isArray(ctx.data?.alerts?.alerts) ? ctx.data.alerts.alerts : [];

    const branchStats = allowedBranches.map((br) => {
      const b = getBatches().find((x) => x.branch === br && x.period === p);
      const list = b?.employees || [];
      const paySum = list.reduce((s, e) => s + Number(e.estimate || 0), 0);
      const paidSum = list.reduce((s, e) => s + Number(e.payment?.paid || 0), 0);
      const brRev = Number(revBranches[br]?.revenue || revBranches[br]?.total || 0);
      const brHr = hrList.filter((x) => (x.branch || String(x.key || "").split("|")[0]) === br);
      const brActive = brHr.filter((x) => (x.status || "active") === "active").length;
      const brPaused = brHr.filter((x) => x.status === "on_leave").length;
      const brResigned = brHr.filter((x) => x.status === "resigned").length;
      return { br, b, list, paySum, paidSum, brRev, brActive, brPaused, brResigned };
    });
    const maxPay = Math.max(1, ...branchStats.map((x) => x.paySum), ...branchStats.map((x) => x.brRev));

    return `
      <div class="card card-hero view-enter">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <span style="font-size:12px;font-weight:600;opacity:.92;">Tổng quan ${branch === "ALL" ? `${allowedBranches.length} chi nhánh` : branchLabel(branch)} · ${escHtml(fmtPeriod(p))}</span>
          <span class="badge" style="background:rgba(255,255,255,0.2);color:inherit;">${escHtml(ctx.user?.roleLabel || "Quản lý")}</span>
        </div>
        <div class="num" style="font-size:24px;font-weight:800;margin:6px 0 8px;">${escHtml(fmtVnd(totalPayroll))}</div>
        <div class="strip-3">
          <div class="strip-cell" style="background:rgba(255,255,255,0.16);border-color:transparent;">
            <div class="k" style="color:inherit;opacity:.88;">Doanh thu</div>
            <div class="v" style="color:inherit;">${escHtml(totalRev > 0 ? fmtShortVnd(totalRev) : "—")}</div>
          </div>
          <div class="strip-cell" style="background:rgba(255,255,255,0.16);border-color:transparent;">
            <div class="k" style="color:inherit;opacity:.88;">CPNS / DT</div>
            <div class="v" style="color:inherit;">${escHtml(ratio)}</div>
          </div>
          <div class="strip-cell" style="background:rgba(255,255,255,0.16);border-color:transparent;">
            <div class="k" style="color:inherit;opacity:.88;">Đã trả</div>
            <div class="v" style="color:inherit;">${escHtml(fmtShortVnd(totalPaid))}</div>
          </div>
        </div>
      </div>

      <div class="kpi-grid view-enter">
        <div class="kpi-card">
          <span class="kpi-label">Đang làm việc</span>
          <span class="kpi-value" style="color:var(--success-text);">${activeCount}</span>
          <span class="kpi-note">Nhân sự hoạt động</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Tạm nghỉ / Đã nghỉ</span>
          <span class="kpi-value">${pausedCount} <span style="font-size:13px;color:var(--text-muted);font-weight:500;">/ ${resignedCount}</span></span>
          <span class="kpi-note">Tạm nghỉ · Đã nghỉ</span>
        </div>
      </div>

      <div class="section-head">
        <h2 class="section-title">Chi tiết ${allowedBranches.length} chi nhánh được phân quyền</h2>
        <span class="section-sub">${escHtml(fmtPeriod(p))}</span>
      </div>
      <div class="list-stack view-enter">
        ${branchStats
          .map(({ br, b, list, paySum, paidSum, brRev, brActive, brPaused, brResigned }) => {
            const pct = Math.min(100, Math.round((Math.max(paySum, brRev) / maxPay) * 100));
            const status = b?.locked
              ? `<span class="badge badge-info">Đã chốt</span>`
              : b?.published
                ? `<span class="badge badge-success">Đã công bố</span>`
                : list.length
                  ? `<span class="badge badge-warning">Nháp</span>`
                  : `<span class="badge badge-neutral">Chưa nhập</span>`;
            const brRatio = brRev > 0 ? ((paySum / brRev) * 100).toFixed(1).replace(".", ",") + "%" : "—";
            return `
              <button type="button" class="item-card clickable" data-jump-branch="${escHtml(br)}">
                <div class="item-top">
                  <div>
                    <div class="item-title">${escHtml(BRANCH_FULL_LABELS[br] || br)}</div>
                    <div class="item-meta num">${brActive} làm · ${brPaused} tạm nghỉ · ${brResigned} nghỉ</div>
                  </div>
                  ${status}
                </div>
                <div class="strip-3">
                  <div class="strip-cell">
                    <div class="k">Quỹ lương</div>
                    <div class="v">${escHtml(fmtShortVnd(paySum))}</div>
                  </div>
                  <div class="strip-cell">
                    <div class="k">Đã trả</div>
                    <div class="v" style="color:var(--success-text);">${escHtml(fmtShortVnd(paidSum))}</div>
                  </div>
                  <div class="strip-cell">
                    <div class="k">CPNS/DT</div>
                    <div class="v">${escHtml(brRatio)}</div>
                  </div>
                </div>
                <div class="bar-track"><div class="bar-fill" style="width:${pct}%;"></div></div>
              </button>
            `;
          })
          .join("")}
      </div>

      <div class="section-head">
        <h2 class="section-title">Trung tâm cảnh báo</h2>
        <span class="badge ${alerts.length ? "badge-warning" : "badge-success"}">${alerts.length} mục</span>
      </div>
      <div class="list-stack">
        ${
          alerts.length
            ? alerts
                .slice(0, 6)
                .map(
                  (a) => `
                <div class="item-card">
                  <div class="item-top">
                    <div>
                      <div class="item-title">${escHtml(a.title || a.category || "Cảnh báo")}</div>
                      <div class="item-meta">${escHtml(a.detail || a.message || "")}</div>
                    </div>
                    <span class="badge ${a.severity === "high" ? "badge-error" : "badge-warning"}">${escHtml(a.count ?? 1)}</span>
                  </div>
                </div>
              `,
                )
                .join("")
            : `<div class="card empty-state">Không có cảnh báo bất thường trong kỳ ${escHtml(fmtPeriod(p))}.</div>`
        }
      </div>
    `;
  }

  function renderFilterBar(includeDebt) {
    return `
      <div class="list-stack" style="gap:8px;">
        <input id="mgrSearchInput" class="input" type="search" value="${escHtml(search)}" placeholder="Tìm theo tên hoặc mã nhân viên..." />
        <div class="chips-scroll">
          <button type="button" class="chip ${teamFilter === "all" ? "active" : ""}" data-team="all">Tất cả team</button>
          <button type="button" class="chip ${teamFilter === "inside" ? "active" : ""}" data-team="inside">Team trong</button>
          <button type="button" class="chip ${teamFilter === "outside" ? "active" : ""}" data-team="outside">Team ngoài</button>
          <button type="button" class="chip ${teamFilter === "maintenance" ? "active" : ""}" data-team="maintenance">Sửa chữa</button>
          <button type="button" class="chip ${empTypeFilter === "FT" ? "active" : ""}" data-emptype="FT">FT</button>
          <button type="button" class="chip ${empTypeFilter === "PT" ? "active" : ""}" data-emptype="PT">PT</button>
          <button type="button" class="chip ${empTypeFilter === "OL" ? "active" : ""}" data-emptype="OL">OL</button>
          ${includeDebt ? `<button type="button" class="chip ${onlyDebt ? "active" : ""}" data-debt="1">Chỉ còn nợ</button>` : ""}
        </div>
      </div>
    `;
  }

  function renderAttendanceCardsHtml() {
    const emps = filterEmployees(getScopedEmployees());
    if (!emps.length) return `<div class="card empty-state">Không tìm thấy nhân viên phù hợp.</div>`;
    return emps
      .map((e) => {
        const workedDays = getEmployeeDailyRows(e).filter(
          (r) => Number(r?.regular ?? r?.hours ?? 0) + Number(r?.ot || 0) > 0,
        ).length;
        const dayBadge = workedDays > 0 ? `${workedDays} ngày làm` : `${e.days ?? 0} ngày`;
        return `
      <button type="button" class="item-card clickable" data-att-key="${escHtml(e.key)}" data-att-branch="${escHtml(e.branch)}">
        <div class="item-top">
          <div>
            <div class="item-title">${escHtml(e.name || e.key)}</div>
            <div class="item-meta">${escHtml(e.key)} · ${escHtml(e.employment || "—")} · ${escHtml(teamLabel(e.team))}</div>
          </div>
          <span class="badge badge-neutral num">${escHtml(dayBadge)}</span>
        </div>
        <div class="kv-row">
          <span class="kv-k">Giờ công: <strong class="num">${escHtml(fmtHours(e.regular || 0))}</strong></span>
          <span class="kv-v">OT: ${escHtml(fmtHours(e.ot || 0))}</span>
        </div>
      </button>
    `;
      })
      .join("");
  }

  function renderAttendance() {
    const p = getActivePeriod();
    const batches = getScopedBatches();
    return `
      <div class="section-head view-enter">
        <h2 class="section-title">Trạng thái nhập công</h2>
        <span class="section-sub">${escHtml(fmtPeriod(p))}</span>
      </div>
      <div class="list-stack">
        ${
          batches.length
            ? batches
                .map(
                  (b) => `
                <div class="item-card">
                  <div class="item-top">
                    <div>
                      <div class="item-title">${escHtml(BRANCH_FULL_LABELS[b.branch] || b.branch)}</div>
                      <div class="item-meta num">${escHtml(b.importedAt ? "Cập nhật " + fmtDate(b.importedAt) : "Chưa rõ thời gian")} · ${(b.employees || []).length} NV</div>
                    </div>
                    <span class="badge badge-success">Đã nhập</span>
                  </div>
                </div>
              `,
                )
                .join("")
            : `<div class="card empty-state">Chưa có file chấm công cho kỳ ${escHtml(fmtPeriod(p))}. Hãy nhập từ bản Web Desktop.</div>`
        }
      </div>
      ${renderFilterBar(false)}
      <div id="mgrListContainer" class="list-stack">${renderAttendanceCardsHtml()}</div>
    `;
  }

  function renderPayrollCardsHtml() {
    const emps = filterEmployees(getScopedEmployees());
    if (!emps.length) return `<div class="card empty-state">Chưa có dữ liệu bảng lương cho bộ lọc hiện tại.</div>`;
    return emps
      .map((e) => {
        const rem = Number(e.payment?.remaining ?? e.estimate ?? 0);
        const paid = Number(e.payment?.paid || 0);
        const badge =
          rem <= 0 && Number(e.estimate || 0) > 0
            ? `<span class="badge badge-success">Đã trả đủ</span>`
            : paid > 0
              ? `<span class="badge badge-warning">Trả 1 phần</span>`
              : `<span class="badge badge-neutral">Chưa trả</span>`;
        return `
          <button type="button" class="item-card clickable" data-pay-key="${escHtml(e.key)}" data-pay-branch="${escHtml(e.branch)}">
            <div class="item-top">
              <div>
                <div class="item-title">${escHtml(e.name || e.key)}</div>
                <div class="item-meta">${escHtml(e.key)} · ${escHtml(e.employment || "—")} · ${escHtml(teamLabel(e.team))} · ${escHtml(e.days ?? 0)} công</div>
              </div>
              ${badge}
            </div>
            <div class="kv-row">
              <span class="kv-k">Thực lĩnh</span>
              <span class="kv-v money" style="color:var(--heading);">${escHtml(fmtVnd(e.estimate || 0))}</span>
            </div>
            <div class="kv-row">
              <span class="kv-k">Còn phải trả</span>
              <span class="kv-v money">${escHtml(fmtVnd(rem))}</span>
            </div>
          </button>
        `;
      })
      .join("");
  }

  function renderPayroll() {
    const p = getActivePeriod();
    const emps = filterEmployees(getScopedEmployees());
    const totalEst = emps.reduce((s, e) => s + Number(e.estimate || 0), 0);
    const totalPaid = emps.reduce((s, e) => s + Number(e.payment?.paid || 0), 0);
    const totalRem = emps.reduce((s, e) => s + Number(e.payment?.remaining ?? e.estimate ?? 0), 0);

    return `
      <div class="section-head view-enter">
        <h2 class="section-title">Bảng lương ${escHtml(fmtPeriod(p))}</h2>
        <span class="badge badge-neutral num">${emps.length} NV</span>
      </div>
      <div class="strip-3">
        <div class="strip-cell">
          <div class="k">Tổng thực lĩnh</div>
          <div class="v">${escHtml(fmtShortVnd(totalEst))}</div>
        </div>
        <div class="strip-cell">
          <div class="k">Đã trả</div>
          <div class="v" style="color:var(--success-text);">${escHtml(fmtShortVnd(totalPaid))}</div>
        </div>
        <div class="strip-cell">
          <div class="k">Còn lại</div>
          <div class="v" style="color:var(--warning-text);">${escHtml(fmtShortVnd(totalRem))}</div>
        </div>
      </div>
      ${renderFilterBar(true)}
      <div id="mgrListContainer" class="list-stack">${renderPayrollCardsHtml()}</div>
    `;
  }

  function renderHrCardsHtml() {
    const list = getFilteredHrList();
    if (!list.length) return `<div class="card empty-state">Không có nhân sự nào trong mục này.</div>`;
    return list
      .slice(0, 100)
      .map((item) => {
        const br = item.branch || String(item.key || "").split("|")[0];
        const transferPill = item.transferredFrom
          ? `<span class="badge badge-info">Chuyển ${escHtml(item.transferredFrom)} → ${escHtml(br)}</span>`
          : `<span class="badge badge-neutral">Tại ${escHtml(br)}</span>`;
        return `
          <button type="button" class="item-card clickable" data-hr-key="${escHtml(item.key)}">
            <div class="item-top">
              <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                <div class="brand-badge" style="width:38px;height:38px;border-radius:999px;font-size:12px;">${escHtml(initials(item.name || item.key))}</div>
                <div style="min-width:0;">
                  <div class="item-title" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml(item.name || item.key)}</div>
                  <div class="item-meta">${escHtml(item.key || "")} · ${escHtml(item.employment || "—")} ${item.position ? "· " + escHtml(item.position) : ""}</div>
                </div>
              </div>
              ${statusBadgeHtml(item)}
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;">
              ${transferPill}
              ${teamBadgeHtml(item.team)}
            </div>
          </button>
        `;
      })
      .join("");
  }

  function renderHr() {
    const allHr = getHrListRaw().filter((item) => {
      const br = item.branch || String(item.key || "").split("|")[0];
      return allowedBranches.includes(br) && (branch === "ALL" || br === branch);
    });
    const cActive = allHr.filter((x) => (x.status || "active") === "active").length;
    const cLeave = allHr.filter((x) => x.status === "on_leave").length;
    const cResigned = allHr.filter((x) => x.status === "resigned").length;

    return `
      <div class="section-head view-enter">
        <h2 class="section-title">Quản lý nhân sự</h2>
        <span class="badge badge-neutral num">${allHr.length} hồ sơ</span>
      </div>
      <div class="seg-tabs">
        <button type="button" class="seg-btn ${hrStatusTab === "active" ? "active" : ""}" data-hr-st="active">Đang làm (${cActive})</button>
        <button type="button" class="seg-btn ${hrStatusTab === "on_leave" ? "active" : ""}" data-hr-st="on_leave">Tạm nghỉ (${cLeave})</button>
        <button type="button" class="seg-btn ${hrStatusTab === "resigned" ? "active" : ""}" data-hr-st="resigned">Đã nghỉ (${cResigned})</button>
      </div>
      ${renderFilterBar(false)}
      <div id="mgrListContainer" class="list-stack">${renderHrCardsHtml()}</div>
    `;
  }

  function openResignModal(emp) {
    const today = new Date().toISOString().slice(0, 10);
    ctx.openModal(`Xử lý nghỉ việc · ${emp.name || emp.key}`, `
      <div class="section-sub">Chọn 1 trong 3 hình thức xử lý cho <strong>${escHtml(emp.name || emp.key)}</strong> (${escHtml(emp.key)}):</div>
      <div class="list-stack">
        <button type="button" class="choice-card danger" id="optQuitAbrupt">
          <div style="font-weight:700;color:var(--error-text);">a. Nghỉ ngang (Bỏ lương &amp; Xóa toàn bộ)</div>
          <div style="font-size:12px;color:var(--text-secondary);">Bỏ lương các kỳ chưa chốt và xóa toàn bộ hồ sơ, phân loại, tài khoản liên quan.</div>
        </button>

        <button type="button" class="choice-card warning" id="optResignApproved">
          <div style="font-weight:700;color:var(--warning-text);">b. Nghỉ đã duyệt (Giữ lương đến khi tất toán)</div>
          <div style="font-size:12px;color:var(--text-secondary);">Xóa khỏi danh sách Đang làm, giữ nguyên lương. Sau khi thanh toán đủ 100% sẽ tự động xóa khỏi bảng lương.</div>
        </button>

        <button type="button" class="choice-card info" id="optPauseLeave">
          <div style="font-weight:700;color:var(--info-text);">c. Tạm nghỉ (Giữ nguyên toàn bộ thông tin)</div>
          <div style="font-size:12px;color:var(--text-secondary);">Chuyển sang trạng thái Tạm nghỉ, giữ nguyên 100% hồ sơ, công và lương, không xóa dữ liệu nào.</div>
        </button>

        <div id="resignConfirmBox" style="display:none;" class="card list-stack">
          <div style="font-size:13px;font-weight:600;color:var(--error-text);">Xác nhận xóa vĩnh viễn toàn bộ dữ liệu và bỏ lương chưa chốt của nhân viên này?</div>
          <div style="display:flex;gap:8px;">
            <button type="button" class="btn btn-outline btn-sm" id="cancelAbruptBtn" style="flex:1;">Hủy</button>
            <button type="button" class="btn btn-danger-soft btn-sm" id="confirmAbruptBtn" style="flex:1;">Xác nhận Nghỉ ngang</button>
          </div>
        </div>
      </div>
    `, (dialog) => {
      dialog.querySelector("#optQuitAbrupt")?.addEventListener("click", () => {
        const box = dialog.querySelector("#resignConfirmBox");
        if (box) box.style.display = "flex";
      });
      dialog.querySelector("#cancelAbruptBtn")?.addEventListener("click", () => {
        const box = dialog.querySelector("#resignConfirmBox");
        if (box) box.style.display = "none";
      });
      dialog.querySelector("#confirmAbruptBtn")?.addEventListener("click", async () => {
        try {
          await postAction("/api/admin/delete-employee", {
            key: emp.key,
            confirmed: true,
            dropUnpaidSalary: true,
            reason: "quit_abrupt",
          });
          ctx.closeModal();
          ctx.closeSheet();
          ctx.toast("Đã xử lý Nghỉ ngang & xóa toàn bộ dữ liệu liên quan.");
          await ctx.refresh();
        } catch (err) {
          ctx.toast(err.message || "Không thể xử lý nghỉ ngang.");
        }
      });

      dialog.querySelector("#optResignApproved")?.addEventListener("click", async () => {
        try {
          await postAction("/api/admin/hr/profile", {
            empKey: emp.key,
            confirmed: true,
            reason: "Nghỉ đã duyệt trên Mobile",
            profile: {
              status: "resigned",
              resignType: "resigned_approved",
              leaveDate: today,
            },
          });
          ctx.closeModal();
          ctx.closeSheet();
          ctx.toast("Đã chuyển sang Đã nghỉ (Chờ tất toán lương).");
          await ctx.refresh();
        } catch (err) {
          ctx.toast(err.message || "Không thể cập nhật trạng thái.");
        }
      });

      dialog.querySelector("#optPauseLeave")?.addEventListener("click", async () => {
        try {
          await postAction("/api/admin/hr/profile", {
            empKey: emp.key,
            confirmed: true,
            reason: "Tạm nghỉ trên Mobile",
            profile: {
              status: "on_leave",
              resignType: "paused",
            },
          });
          ctx.closeModal();
          ctx.closeSheet();
          ctx.toast("Đã chuyển sang Tạm nghỉ (giữ nguyên dữ liệu).");
          await ctx.refresh();
        } catch (err) {
          ctx.toast(err.message || "Không thể cập nhật trạng thái.");
        }
      });
    });
  }

  function openHrProfileSheet(p) {
    const curBr = p.branch || String(p.key || "").split("|")[0];
    ctx.openSheet(p.name || p.key, `
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        ${statusBadgeHtml(p)}
        ${p.transferredFrom ? `<span class="badge badge-info">Chuyển từ ${escHtml(p.transferredFrom)} → ${escHtml(curBr)}</span>` : `<span class="badge badge-neutral">Đang làm tại ${escHtml(curBr)}</span>`}
        ${teamBadgeHtml(p.team)}
      </div>

      <div class="card" style="padding:10px 12px;">
        <div class="kv-row"><span class="kv-k">Mã nhân viên</span><span class="kv-v num">${escHtml(p.key || "")}</span></div>
        <div class="kv-row"><span class="kv-k">Hình thức / Chức vụ</span><span class="kv-v">${escHtml(p.employment || "—")} · ${escHtml(p.position || "—")}</span></div>
        <div class="kv-row"><span class="kv-k">SĐT</span><span class="kv-v num">${escHtml(p.phone || "—")}</span></div>
        ${p.transferNote ? `<div class="kv-row"><span class="kv-k">Ghi chú chuyển CN</span><span class="kv-v">${escHtml(p.transferNote)}</span></div>` : ""}
      </div>

      ${
        canEditHr
          ? `<form id="hrUpdateForm" class="card list-stack" style="padding:12px;">
              <div class="field">
                <label for="hrTeamSel">Bộ phận (Team)</label>
                <select id="hrTeamSel" class="input">
                  <option value="" ${!p.team ? "selected" : ""}>Chưa phân</option>
                  <option value="inside" ${p.team === "inside" ? "selected" : ""}>Team trong</option>
                  <option value="outside" ${p.team === "outside" ? "selected" : ""}>Team ngoài</option>
                  <option value="maintenance" ${p.team === "maintenance" ? "selected" : ""}>Sửa chữa</option>
                </select>
              </div>
              <div class="field">
                <label for="hrBranchSel">Chi nhánh công tác (Điều chuyển)</label>
                <select id="hrBranchSel" class="input">
                  ${allowedBranches
                    .map((b) => `<option value="${escHtml(b)}" ${b === curBr ? "selected" : ""}>${escHtml(BRANCH_FULL_LABELS[b] || b)}</option>`)
                    .join("")}
                </select>
              </div>
              <div class="field">
                <label for="hrTransferNote">Lý do chuyển chi nhánh (nếu đổi)</label>
                <input id="hrTransferNote" class="input" type="text" value="${escHtml(p.transferNote || "")}" placeholder="VD: Hỗ trợ ca tối cuối tuần" />
              </div>
              <button type="submit" class="btn btn-primary btn-full">Lưu phân loại / điều chuyển</button>
            </form>`
          : ""
      }

      ${
        canDeleteHr
          ? (p.status || "active") === "active"
            ? `<button type="button" class="btn btn-danger-soft btn-full" id="hrResignBtn">Xử lý nghỉ việc / Tạm nghỉ (3 tùy chọn)</button>`
            : `<button type="button" class="btn btn-outline btn-full" id="hrResumeBtn">Cho nhân viên đi làm lại (Đang làm)</button>`
          : ""
      }
    `, (panel) => {
      panel.querySelector("#hrUpdateForm")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const nextTeam = panel.querySelector("#hrTeamSel")?.value || "";
        const nextBr = panel.querySelector("#hrBranchSel")?.value || curBr;
        const tNote = panel.querySelector("#hrTransferNote")?.value || "";
        try {
          await postAction("/api/admin/hr/profile", {
            empKey: p.key,
            confirmed: true,
            reason: nextBr !== curBr ? "Điều chuyển chi nhánh trên Mobile" : "Cập nhật bộ phận trên Mobile",
            profile: {
              team: nextTeam,
              branch: nextBr,
              transferNote: tNote,
            },
          });
          ctx.closeSheet();
          ctx.toast(nextBr !== curBr ? `Đã điều chuyển sang ${nextBr}.` : "Đã cập nhật hồ sơ.");
          await ctx.refresh();
        } catch (err) {
          ctx.toast(err.message || "Không thể cập nhật hồ sơ.");
        }
      });

      panel.querySelector("#hrResignBtn")?.addEventListener("click", () => openResignModal(p));

      panel.querySelector("#hrResumeBtn")?.addEventListener("click", async () => {
        try {
          await postAction("/api/admin/hr/profile", {
            empKey: p.key,
            confirmed: true,
            reason: "Đi làm lại trên Mobile",
            profile: { status: "active", resignType: "" },
          });
          ctx.closeSheet();
          ctx.toast("Đã chuyển nhân viên về Đang làm.");
          await ctx.refresh();
        } catch (err) {
          ctx.toast(err.message || "Không thể cập nhật.");
        }
      });
    });
  }

  function renderDeductionsSub() {
    const all = Array.isArray(ctx.data?.deductions?.items) ? ctx.data.deductions.items : [];
    const filtered = all.filter((item) => {
      const br = item.branch || String(item.key || "").split("|")[0];
      if (!allowedBranches.includes(br)) return false;
      if (branch !== "ALL" && br !== branch) return false;
      if (dedStatus !== "all" && item.status !== dedStatus) return false;
      if (dedCat !== "all" && item.category !== dedCat) return false;
      return true;
    });
    const countOf = (st) =>
      all.filter((x) => {
        const br = x.branch || String(x.key || "").split("|")[0];
        return allowedBranches.includes(br) && (branch === "ALL" || br === branch) && x.status === st;
      }).length;

    return `
      <div class="section-head view-enter">
        <button type="button" class="btn btn-outline btn-sm" data-more-sub="menu">‹ Quay lại</button>
        <h2 class="section-title" style="flex:1;">Tạm ứng &amp; Khấu trừ</h2>
        <button type="button" class="btn btn-primary btn-sm" id="addDedBtn">+ Thêm</button>
      </div>
      <div class="chips-scroll">
        <button type="button" class="chip ${dedStatus === "pending" ? "active" : ""}" data-ded-status="pending">Chờ duyệt (${countOf("pending")})</button>
        <button type="button" class="chip ${dedStatus === "confirmed" ? "active" : ""}" data-ded-status="confirmed">Đã duyệt (${countOf("confirmed")})</button>
        <button type="button" class="chip ${dedStatus === "rejected" ? "active" : ""}" data-ded-status="rejected">Từ chối (${countOf("rejected")})</button>
      </div>
      <div class="chips-scroll">
        <button type="button" class="chip ${dedCat === "all" ? "active" : ""}" data-ded-cat="all">Tất cả loại</button>
        <button type="button" class="chip ${dedCat === "advance" ? "active" : ""}" data-ded-cat="advance">Tạm ứng</button>
        <button type="button" class="chip ${dedCat === "uniform" ? "active" : ""}" data-ded-cat="uniform">Đồng phục</button>
        <button type="button" class="chip ${dedCat === "asset_tool" ? "active" : ""}" data-ded-cat="asset_tool">Tài sản</button>
        <button type="button" class="chip ${dedCat === "penalty" ? "active" : ""}" data-ded-cat="penalty">Phạt</button>
      </div>
      <div class="list-stack">
        ${
          filtered.length
            ? filtered
                .map(
                  (d) => `
                <div class="item-card">
                  <div class="item-top">
                    <div>
                      <div class="item-title">${escHtml(d.name || d.key || "Nhân viên")}</div>
                      <div class="item-meta">${escHtml(d.categoryLabel || d.category || "Khấu trừ")} · ${escHtml(fmtDate(d.date || d.at))}</div>
                    </div>
                    <div class="money" style="color:var(--error);">${escHtml(fmtVnd(d.amount || 0))}</div>
                  </div>
                  ${d.note ? `<div class="section-sub">${escHtml(d.note)}</div>` : ""}
                  ${
                    d.status === "pending"
                      ? `<div style="display:flex;gap:8px;margin-top:4px;">
                          <button type="button" class="btn btn-primary btn-sm" style="flex:1;" data-ded-confirm="${escHtml(d.id)}">Duyệt</button>
                          <button type="button" class="btn btn-danger-soft btn-sm" style="flex:1;" data-ded-reject="${escHtml(d.id)}">Từ chối</button>
                        </div>`
                      : ""
                  }
                </div>
              `,
                )
                .join("")
            : `<div class="card empty-state">Không có khoản nào trong mục này.</div>`
        }
      </div>
    `;
  }

  function renderMore() {
    if (moreSub === "deductions") return renderDeductionsSub();
    if (moreSub === "payments") {
      const emps = getScopedEmployees().filter((e) => Number(e.payment?.paid || 0) > 0);
      return `
        <div class="section-head view-enter">
          <button type="button" class="btn btn-outline btn-sm" data-more-sub="menu">‹ Quay lại</button>
          <h2 class="section-title" style="flex:1;">Tiền lương đã thanh toán</h2>
        </div>
        <div class="list-stack">
          ${
            emps.length
              ? emps
                  .map(
                    (e) => `
                  <div class="item-card">
                    <div class="item-top">
                      <div>
                        <div class="item-title">${escHtml(e.name || e.key)}</div>
                        <div class="item-meta">${escHtml(e.key)} · Còn lại: ${escHtml(fmtVnd(e.payment?.remaining ?? 0))}</div>
                      </div>
                      <div class="money" style="color:var(--success-text);">${escHtml(fmtVnd(e.payment?.paid || 0))}</div>
                    </div>
                  </div>
                `,
                  )
                  .join("")
              : `<div class="card empty-state">Chưa có giao dịch thanh toán trong kỳ này.</div>`
          }
        </div>
      `;
    }
    if (moreSub === "requests") {
      const reqs = Array.isArray(ctx.data?.state?.requests) ? ctx.data.state.requests : [];
      return `
        <div class="section-head view-enter">
          <button type="button" class="btn btn-outline btn-sm" data-more-sub="menu">‹ Quay lại</button>
          <h2 class="section-title" style="flex:1;">Yêu cầu kiểm tra</h2>
        </div>
        <div class="list-stack">
          ${
            reqs.length
              ? reqs
                  .map(
                    (r) => `
                  <div class="item-card">
                    <div class="item-top">
                      <div>
                        <div class="item-title">${escHtml(r.name || r.key || "Nhân viên")}</div>
                        <div class="item-meta num">${escHtml(fmtDate(r.date || r.at))}</div>
                      </div>
                      <span class="badge ${r.status === "approved" ? "badge-success" : r.status === "rejected" ? "badge-error" : "badge-warning"}">${escHtml(r.status || "pending")}</span>
                    </div>
                    <div class="section-sub">${escHtml(r.note || "")}</div>
                    ${
                      r.status === "pending"
                        ? `<div style="display:flex;gap:8px;margin-top:4px;">
                            <button type="button" class="btn btn-primary btn-sm" style="flex:1;" data-req-act="approved" data-req-id="${escHtml(r.id)}">Duyệt</button>
                            <button type="button" class="btn btn-danger-soft btn-sm" style="flex:1;" data-req-act="rejected" data-req-id="${escHtml(r.id)}">Từ chối</button>
                          </div>`
                        : ""
                    }
                  </div>
                `,
                  )
                  .join("")
              : `<div class="card empty-state">Chưa có yêu cầu kiểm tra từ nhân viên.</div>`
          }
        </div>
      `;
    }
    if (moreSub === "audit") {
      const logs = Array.isArray(ctx.data?.audit?.entries) ? ctx.data.audit.entries : [];
      return `
        <div class="section-head view-enter">
          <button type="button" class="btn btn-outline btn-sm" data-more-sub="menu">‹ Quay lại</button>
          <h2 class="section-title" style="flex:1;">Nhật ký hoạt động</h2>
        </div>
        <div class="list-stack">
          ${
            logs.length
              ? logs
                  .slice(0, 30)
                  .map(
                    (l) => `
                  <div class="item-card">
                    <div class="item-top">
                      <div class="item-title">${escHtml(l.summary || l.action || "Thao tác")}</div>
                      <span class="badge badge-neutral num">${escHtml(fmtTime(l.at) || fmtDate(l.at))}</span>
                    </div>
                    <div class="item-meta">${escHtml(l.actorName || l.actorId || "")} · ${escHtml(l.branch || "")}</div>
                  </div>
                `,
                  )
                  .join("")
              : `<div class="card empty-state">Chưa có nhật ký hoạt động.</div>`
          }
        </div>
      `;
    }
    if (moreSub === "settings") {
      return `
        <div class="section-head view-enter">
          <button type="button" class="btn btn-outline btn-sm" data-more-sub="menu">‹ Quay lại</button>
          <h2 class="section-title" style="flex:1;">Cài đặt &amp; Tài khoản</h2>
        </div>
        <div class="card list-stack">
          <div class="kv-row"><span class="kv-k">Tài khoản</span><span class="kv-v">${escHtml(ctx.user?.name || "")}</span></div>
          <div class="kv-row"><span class="kv-k">Vai trò</span><span class="kv-v">${escHtml(ctx.user?.roleLabel || ctx.user?.role || "")}</span></div>
          <div class="kv-row"><span class="kv-k">Chi nhánh</span><span class="kv-v">${escHtml(allowedBranches.join(", "))}</span></div>
        </div>
        <div class="card list-stack">
          <div class="field">
            <label for="cfgApiUrl">URL Web App GAS (/exec)</label>
            <input id="cfgApiUrl" class="input" type="url" value="${escHtml(getApiUrl())}" />
          </div>
          <button type="button" class="btn btn-outline btn-full" id="cfgSaveApiBtn">Lưu cấu hình máy chủ</button>
          ${isNativeApp() ? "" : `<a href="/" class="btn btn-outline btn-full" style="text-decoration:none;">Mở bản Web Desktop</a>`}
          <button type="button" class="btn btn-danger-soft btn-full" id="cfgLogoutBtn">Đăng xuất</button>
        </div>
      `;
    }

    const pendingDed = (ctx.data?.deductions?.items || []).filter((x) => x.status === "pending").length;
    const pendingReq = (ctx.data?.state?.requests || []).filter((x) => x.status === "pending").length;
    return `
      <h2 class="section-title view-enter">Chức năng mở rộng</h2>
      <div class="list-stack view-enter">
        <button type="button" class="item-card clickable" data-more-sub="deductions">
          <div class="item-top">
            <div>
              <div class="item-title">Tạm ứng &amp; Khấu trừ</div>
              <div class="item-meta">Duyệt, từ chối và tạo khoản khấu trừ mới</div>
            </div>
            <span class="badge ${pendingDed ? "badge-warning" : "badge-neutral"}">${pendingDed} chờ</span>
          </div>
        </button>
        <button type="button" class="item-card clickable" data-more-sub="payments">
          <div class="item-top">
            <div>
              <div class="item-title">Tiền lương đã thanh toán</div>
              <div class="item-meta">Theo dõi đã trả và số dư còn lại</div>
            </div>
            <span class="badge badge-neutral">›</span>
          </div>
        </button>
        <button type="button" class="item-card clickable" data-more-sub="requests">
          <div class="item-top">
            <div>
              <div class="item-title">Yêu cầu kiểm tra</div>
              <div class="item-meta">Phản hồi thắc mắc công / lương từ nhân viên</div>
            </div>
            <span class="badge ${pendingReq ? "badge-warning" : "badge-neutral"}">${pendingReq}</span>
          </div>
        </button>
        <button type="button" class="item-card clickable" data-more-sub="audit">
          <div class="item-top">
            <div>
              <div class="item-title">Nhật ký hoạt động</div>
              <div class="item-meta">Lịch sử thao tác dữ liệu toàn hệ thống</div>
            </div>
            <span class="badge badge-neutral">›</span>
          </div>
        </button>
        <button type="button" class="item-card clickable" data-more-sub="settings">
          <div class="item-top">
            <div>
              <div class="item-title">Cài đặt &amp; Tài khoản</div>
              <div class="item-meta">Kết nối GAS (/exec), thông tin quyền, Đăng xuất</div>
            </div>
            <span class="badge badge-neutral">›</span>
          </div>
        </button>
      </div>
    `;
  }

  function openPayrollSheet(emp) {
    const rem = Number(emp.payment?.remaining ?? emp.estimate ?? 0);
    const empId = emp.key.split("|").slice(1).join("|");
    const todayIso = new Date().toISOString().slice(0, 10);
    ctx.openSheet(`${emp.name || emp.key}`, `
      <div class="section-sub">${escHtml(emp.key)} · ${escHtml(BRANCH_FULL_LABELS[emp.branch] || emp.branch)} · Kỳ ${escHtml(fmtPeriod(emp.period))}</div>
      <div class="card" style="padding:10px 12px;">
        <div class="kv-row"><span class="kv-k">Ngày công / Giờ công</span><span class="kv-v num">${escHtml(emp.days ?? 0)} ngày · ${escHtml(fmtHours(emp.regular || 0))}</span></div>
        <div class="kv-row"><span class="kv-k">Lương cơ bản</span><span class="kv-v money">${escHtml(fmtVnd(emp.base || 0))}</span></div>
        <div class="kv-row"><span class="kv-k">OT (${escHtml(fmtHours(emp.ot || 0))})</span><span class="kv-v money">${escHtml(fmtVnd(emp.overtime || 0))}</span></div>
        <div class="kv-row"><span class="kv-k">Phụ cấp &amp; Thưởng</span><span class="kv-v money">${escHtml(fmtVnd(Number(emp.allowance || 0) + Number(emp.bonus || 0)))}</span></div>
        <div class="kv-row"><span class="kv-k">Khấu trừ &amp; BHXH</span><span class="kv-v money" style="color:var(--error);">-${escHtml(fmtVnd(Number(emp.advance || 0) + Number(emp.adjustment || 0) + Number(emp.bhxh || 0)))}</span></div>
        <div class="kv-row"><span class="kv-k"><strong>Thực lĩnh</strong></span><span class="kv-v money" style="color:var(--primary);">${escHtml(fmtVnd(emp.estimate || 0))}</span></div>
        <div class="kv-row"><span class="kv-k">Đã trả / Còn lại</span><span class="kv-v money">${escHtml(fmtVnd(emp.payment?.paid || 0))} / ${escHtml(fmtVnd(rem))}</span></div>
      </div>

      ${
        rem > 0 && canPay
          ? `<form id="payForm" class="list-stack">
              <div class="field">
                <label for="payAmt">Số tiền thanh toán (₫)</label>
                <input id="payAmt" class="input num" type="number" min="1000" step="1000" value="${Math.round(rem)}" required />
              </div>
              <div class="field">
                <label for="payNote">Ghi chú</label>
                <input id="payNote" class="input" type="text" placeholder="VD: Chuyển khoản tất toán lương" />
              </div>
              <button type="submit" class="btn btn-primary btn-full">Ghi nhận thanh toán</button>
            </form>`
          : rem <= 0
            ? `<div class="alert-box alert-success">Nhân viên này đã được thanh toán đủ trong kỳ.</div>`
            : `<div class="section-sub">Tài khoản của bạn không có quyền ghi nhận thanh toán.</div>`
      }
    `, (panel) => {
      panel.querySelector("#payForm")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const amount = Number(panel.querySelector("#payAmt")?.value || 0);
        const note = panel.querySelector("#payNote")?.value || "";
        try {
          await postAction("/api/admin/payment", {
            branch: emp.branch,
            employeeId: empId,
            key: emp.key,
            period: emp.period,
            amount,
            date: todayIso,
            operationId: "mob_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8),
            note,
            confirmed: true,
          });
          ctx.closeSheet();
          ctx.toast("Đã ghi nhận thanh toán.");
          await ctx.refresh();
        } catch (err) {
          ctx.toast(err.message || "Không thể ghi nhận thanh toán.");
        }
      });
    });
  }

  function getEmployeeDailyRows(emp) {
    const src =
      Array.isArray(emp?.rows) && emp.rows.length
        ? emp.rows
        : Array.isArray(emp?.dailyRows) && emp.dailyRows.length
          ? emp.dailyRows
          : (emp?.batch?.rows || []).filter((r) => r && r.key === emp.key);
    return src.slice().sort((a, b) => String(a?.date || "").localeCompare(String(b?.date || "")));
  }

  function openAttendanceSheet(emp) {
    const rows = getEmployeeDailyRows(emp);
    const holidaySet = new Set(Array.isArray(emp?.holidayDates) ? emp.holidayDates : []);
    const workedDays = rows.filter(
      (r) => Number(r?.regular ?? r?.hours ?? 0) + Number(r?.ot || 0) > 0,
    ).length;
    ctx.openSheet(`Chi tiết công · ${emp.name || emp.key}`, `
      <div class="section-sub">${escHtml(emp.key)} · ${workedDays ? `${escHtml(workedDays)} ngày làm · ` : ""}chuẩn ${escHtml(emp.days ?? 0)} ngày · ${escHtml(fmtHours(emp.regular || 0))} · OT ${escHtml(fmtHours(emp.ot || 0))}</div>
      <div class="list-stack">
        ${
          rows.length
            ? rows
                .map((r) => {
                  const reg = Number(r.regular ?? r.hours ?? 0);
                  const ot = Number(r.ot || 0);
                  const isHoliday = Boolean(r.isHoliday || holidaySet.has(r.date));
                  const isSynthetic = /tong cong|phan bo/i.test(
                    String(r.note || "")
                      .normalize("NFD")
                      .replace(/[\u0300-\u036f]/g, ""),
                  );
                  const hasValidShift = Array.isArray(r.shifts) && r.shifts.some((s) => s && s.in && s.out);
                  const missingPunch = !isSynthetic && !hasValidShift && (!r.in || !r.out);
                  const timeText =
                    Array.isArray(r.shifts) && r.shifts.length > 1
                      ? r.shifts.map((s) => `${s.in || "—"}–${s.out || "—"}`).join(" · ")
                      : `Vào ${r.in || "—"} · Ra ${r.out || "—"}`;
                  const hoursLabel = ot > 0 ? `${fmtHours(reg)} + ${fmtHours(ot)} OT` : fmtHours(reg);
                  const badgeCls = isHoliday
                    ? "badge-success"
                    : r.warning || missingPunch
                      ? "badge-warning"
                      : "badge-neutral";
                  return `
                <div class="kv-row">
                  <div>
                    <div class="item-title num">${escHtml(fmtDate(r.date))}${isHoliday ? ` <span class="badge badge-success" style="margin-left:4px">Lễ x2</span>` : ""}</div>
                    <div class="item-meta num">${escHtml(timeText)}</div>
                    ${r.note ? `<div class="item-meta">${escHtml(r.note)}</div>` : ""}
                  </div>
                  <span class="badge ${badgeCls} num">${escHtml(hoursLabel)}</span>
                </div>
              `;
                })
                .join("")
            : `<div class="section-sub">Chưa có dòng công chi tiết từng ngày.</div>`
        }
      </div>
    `);
  }

  function openAddDeductionSheet() {
    const emps = getScopedEmployees();
    ctx.openSheet("Thêm tạm ứng / khấu trừ", `
      <form id="addDedForm" class="list-stack">
        <div class="field">
          <label for="dedEmpKey">Mã nhân viên (VD: NVK|01)</label>
          <input id="dedEmpKey" class="input" list="dedEmpList" value="${escHtml(emps[0]?.key || "NVK|01")}" required />
          <datalist id="dedEmpList">
            ${emps.map((e) => `<option value="${escHtml(e.key)}">${escHtml(e.name || e.key)}</option>`).join("")}
          </datalist>
        </div>
        <div class="field">
          <label for="dedCatSel">Loại khoản</label>
          <select id="dedCatSel" class="input">
            <option value="advance">Tạm ứng</option>
            <option value="uniform">Đồng phục</option>
            <option value="asset_tool">Tài sản / Công cụ</option>
            <option value="penalty">Phạt</option>
            <option value="other">Khác</option>
          </select>
        </div>
        <div class="field">
          <label for="dedAmt">Số tiền (₫)</label>
          <input id="dedAmt" class="input num" type="number" min="1000" step="1000" placeholder="500000" required />
        </div>
        <div class="field">
          <label for="dedNote">Ghi chú</label>
          <input id="dedNote" class="input" type="text" placeholder="Lý do tạm ứng / khấu trừ" />
        </div>
        <button type="submit" class="btn btn-primary btn-full">Tạo khoản</button>
      </form>
    `, (panel) => {
      panel.querySelector("#addDedForm")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          await postAction("/api/admin/deductions/create", {
            key: panel.querySelector("#dedEmpKey")?.value.trim(),
            category: panel.querySelector("#dedCatSel")?.value,
            amount: Number(panel.querySelector("#dedAmt")?.value || 0),
            note: panel.querySelector("#dedNote")?.value || "",
            period: getActivePeriod(),
          });
          ctx.closeSheet();
          ctx.toast("Đã tạo khoản mới.");
          await ctx.refresh();
        } catch (err) {
          ctx.toast(err.message || "Không thể tạo khoản.");
        }
      });
    });
  }

  function bindListCardClicks() {
    root.querySelectorAll("[data-pay-key]").forEach((el) => {
      el.addEventListener("click", () => {
        const key = el.getAttribute("data-pay-key");
        const br = el.getAttribute("data-pay-branch");
        const emp = getScopedEmployees().find((x) => x.key === key && x.branch === br);
        if (emp) openPayrollSheet(emp);
      });
    });
    root.querySelectorAll("[data-att-key]").forEach((el) => {
      el.addEventListener("click", () => {
        const key = el.getAttribute("data-att-key");
        const br = el.getAttribute("data-att-branch");
        const emp = getScopedEmployees().find((x) => x.key === key && x.branch === br);
        if (emp) openAttendanceSheet(emp);
      });
    });
    root.querySelectorAll("[data-hr-key]").forEach((el) => {
      el.addEventListener("click", () => {
        const key = el.getAttribute("data-hr-key");
        const p = getHrListRaw().find((x) => x.key === key);
        if (p) openHrProfileSheet(p);
      });
    });
  }

  function draw() {
    const periods = getPeriods();
    const activePeriod = getActivePeriod();
    const branchChips = allowedBranches.length > 1 ? ["ALL", ...allowedBranches] : allowedBranches;

    let bodyHtml = "";
    if (tab === "overview") bodyHtml = renderOverview();
    else if (tab === "attendance") bodyHtml = renderAttendance();
    else if (tab === "payroll") bodyHtml = renderPayroll();
    else if (tab === "hr") bodyHtml = renderHr();
    else bodyHtml = renderMore();

    root.innerHTML = `
      <header class="topbar">
        <div class="topbar-row">
          <div class="brand-wrap">
            <div class="brand-badge">ĐQ</div>
            <div class="brand-text">
              <div class="brand-title">Đồng Quê · ${escHtml(ctx.user?.roleLabel || "Quản lý")}</div>
              <div class="brand-sub">${ctx.syncing ? "Đang đồng bộ..." : "Đồng bộ lúc " + escHtml(ctx.lastSyncTime || "vừa xong")}</div>
            </div>
          </div>
          <div class="topbar-actions">
            <button type="button" class="icon-btn" id="mgrSyncBtn" title="Làm mới dữ liệu">
              <svg class="${ctx.syncing ? "spin" : ""}" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
            </button>
            <button type="button" class="icon-btn" id="mgrThemeBtn" title="Đổi giao diện Sáng / Tối">${ctx.themeIcon()}</button>
            <button type="button" class="avatar-pill" id="mgrAvatarBtn" title="Tài khoản &amp; Cài đặt">
              <span>${escHtml(initials(ctx.user?.name))}</span>
            </button>
          </div>
        </div>
        <div class="scope-bar">
          <div class="chips-scroll" role="tablist" aria-label="Chi nhánh">
            ${branchChips
              .map(
                (b) => `
              <button type="button" class="chip ${branch === b ? "active" : ""}" data-branch="${escHtml(b)}">${escHtml(branchLabel(b))}</button>
            `,
              )
              .join("")}
          </div>
          <select id="mgrPeriodSel" class="period-select" aria-label="Kỳ lương">
            ${periods.map((p) => `<option value="${escHtml(p)}" ${p === activePeriod ? "selected" : ""}>${escHtml(fmtPeriod(p))}</option>`).join("")}
          </select>
        </div>
      </header>

      <main class="main">${bodyHtml}</main>

      <nav class="bottom-nav cols-${visibleTabs.length}" aria-label="Điều hướng chính">
        ${visibleTabs
          .map(
            (t) => `
          <button type="button" class="nav-item ${tab === t.id ? "active" : ""}" data-tab="${t.id}">
            ${t.icon}
            <span>${t.label}</span>
          </button>
        `,
          )
          .join("")}
      </nav>
    `;

    root.querySelector("#mgrSyncBtn")?.addEventListener("click", () => ctx.refresh());
    root.querySelector("#mgrThemeBtn")?.addEventListener("click", () => {
      ctx.toggleTheme();
      draw();
    });
    root.querySelector("#mgrAvatarBtn")?.addEventListener("click", () => {
      tab = "more";
      moreSub = "settings";
      draw();
    });
    root.querySelector("#mgrPeriodSel")?.addEventListener("change", (e) => {
      period = e.target.value;
      draw();
    });
    root.querySelectorAll("[data-branch]").forEach((el) => {
      el.addEventListener("click", () => {
        branch = el.getAttribute("data-branch");
        draw();
      });
    });
    root.querySelectorAll("[data-jump-branch]").forEach((el) => {
      el.addEventListener("click", () => {
        branch = el.getAttribute("data-jump-branch");
        tab = visibleTabs.some((t) => t.id === "payroll") ? "payroll" : "attendance";
        draw();
      });
    });
    root.querySelectorAll("[data-tab]").forEach((el) => {
      el.addEventListener("click", () => {
        tab = el.getAttribute("data-tab");
        if (tab === "more") moreSub = "menu";
        draw();
      });
    });
    root.querySelectorAll("[data-hr-st]").forEach((el) => {
      el.addEventListener("click", () => {
        hrStatusTab = el.getAttribute("data-hr-st");
        draw();
      });
    });
    root.querySelector("#mgrSearchInput")?.addEventListener("input", (e) => {
      search = e.target.value;
      const box = root.querySelector("#mgrListContainer");
      if (box) {
        box.innerHTML =
          tab === "hr" ? renderHrCardsHtml() : tab === "payroll" ? renderPayrollCardsHtml() : renderAttendanceCardsHtml();
        bindListCardClicks();
      }
    });
    root.querySelectorAll("[data-team]").forEach((el) => {
      el.addEventListener("click", () => {
        teamFilter = el.getAttribute("data-team");
        draw();
      });
    });
    root.querySelectorAll("[data-emptype]").forEach((el) => {
      el.addEventListener("click", () => {
        const val = el.getAttribute("data-emptype");
        empTypeFilter = empTypeFilter === val ? "all" : val;
        draw();
      });
    });
    root.querySelectorAll("[data-debt]").forEach((el) => {
      el.addEventListener("click", () => {
        onlyDebt = !onlyDebt;
        draw();
      });
    });
    bindListCardClicks();

    root.querySelectorAll("[data-more-sub]").forEach((el) => {
      el.addEventListener("click", () => {
        moreSub = el.getAttribute("data-more-sub");
        draw();
      });
    });
    root.querySelectorAll("[data-ded-status]").forEach((el) => {
      el.addEventListener("click", () => {
        dedStatus = el.getAttribute("data-ded-status");
        draw();
      });
    });
    root.querySelectorAll("[data-ded-cat]").forEach((el) => {
      el.addEventListener("click", () => {
        dedCat = el.getAttribute("data-ded-cat");
        draw();
      });
    });
    root.querySelector("#addDedBtn")?.addEventListener("click", () => openAddDeductionSheet());
    root.querySelectorAll("[data-ded-confirm]").forEach((el) => {
      el.addEventListener("click", async () => {
        try {
          await postAction("/api/admin/deductions/confirm", { id: el.getAttribute("data-ded-confirm") });
          ctx.toast("Đã duyệt khoản.");
          await ctx.refresh();
        } catch (err) {
          ctx.toast(err.message);
        }
      });
    });
    root.querySelectorAll("[data-ded-reject]").forEach((el) => {
      el.addEventListener("click", async () => {
        try {
          await postAction("/api/admin/deductions/reject", { id: el.getAttribute("data-ded-reject"), reason: "Từ chối trên Mobile" });
          ctx.toast("Đã từ chối khoản.");
          await ctx.refresh();
        } catch (err) {
          ctx.toast(err.message);
        }
      });
    });
    root.querySelectorAll("[data-req-act]").forEach((el) => {
      el.addEventListener("click", async () => {
        try {
          await postAction("/api/admin/request", {
            id: el.getAttribute("data-req-id"),
            status: el.getAttribute("data-req-act"),
          });
          ctx.toast("Đã cập nhật yêu cầu.");
          await ctx.refresh();
        } catch (err) {
          ctx.toast(err.message);
        }
      });
    });
    root.querySelector("#cfgSaveApiBtn")?.addEventListener("click", () => {
      const val = root.querySelector("#cfgApiUrl")?.value || "";
      setApiUrl(val);
      ctx.toast("Đã lưu URL máy chủ GAS.");
    });
    root.querySelector("#cfgLogoutBtn")?.addEventListener("click", () => ctx.logout());
  }

  draw();
}
