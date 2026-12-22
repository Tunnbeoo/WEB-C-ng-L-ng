import { branchLabel, escHtml, fmtDate, fmtHours, fmtPeriod, fmtVnd } from "../format.js";
import { postAction } from "../api.js";

const EMP_TABS = [
  {
    id: "hours",
    label: "Giờ công",
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
  },
  {
    id: "salary",
    label: "Lương",
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/></svg>`,
  },
  {
    id: "deductions",
    label: "Khấu trừ",
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/></svg>`,
  },
];

export function renderEmployeePortal(root, ctx) {
  let tab = "hours";
  let selectedPeriod = "";

  function getEntries() {
    return Array.isArray(ctx.data?.entries) ? ctx.data.entries : [];
  }

  function getActiveEntry() {
    const list = getEntries();
    if (!list.length) return null;
    if (selectedPeriod) {
      const found = list.find((e) => e.period === selectedPeriod);
      if (found) return found;
    }
    const sorted = [...list].sort((a, b) => String(b.period || "").localeCompare(String(a.period || "")));
    selectedPeriod = sorted[0].period || "";
    return sorted[0];
  }

  function renderHoursTab(entry) {
    if (!entry) {
      return `<div class="card empty-state">Kỳ lương ${escHtml(fmtPeriod(selectedPeriod || "2026-12"))} chưa được công bố.</div>`;
    }
    const rawDaily =
      Array.isArray(entry.rows) && entry.rows.length
        ? entry.rows
        : Array.isArray(entry.dailyRows)
          ? entry.dailyRows
          : [];
    const daily = rawDaily
      .slice()
      .sort((a, b) => String(a?.date || "").localeCompare(String(b?.date || "")));
    const holidaySet = new Set(Array.isArray(entry.holidayDates) ? entry.holidayDates : []);
    const holidayDays = Number(
      entry.holidayDays || daily.filter((r) => r.isHoliday || holidaySet.has(r.date)).length || 0,
    );
    return `
      <div class="kpi-grid">
        <div class="kpi-card">
          <span class="kpi-label">Ngày công</span>
          <span class="kpi-value">${escHtml(entry.days ?? 0)} ngày</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Giờ công</span>
          <span class="kpi-value">${escHtml(fmtHours(entry.regular || 0))}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Tăng ca (OT)</span>
          <span class="kpi-value">${escHtml(fmtHours(entry.ot || 0))}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Ngày Lễ (x2)</span>
          <span class="kpi-value">${escHtml(holidayDays)} ngày</span>
        </div>
      </div>

      <div class="section-head">
        <h2 class="section-title">Chi tiết từng ngày</h2>
        <button type="button" class="btn btn-outline btn-sm" id="empReqBtn">Báo sai công / lương</button>
      </div>

      <div class="list-stack">
        ${
          daily.length
            ? daily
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
                  const missing = !isSynthetic && !hasValidShift && (!r.in || !r.out);
                  const timeText =
                    Array.isArray(r.shifts) && r.shifts.length > 1
                      ? r.shifts.map((s) => `${s.in || "—"}–${s.out || "—"}`).join(" · ")
                      : `Vào: ${r.in || "—"} · Ra: ${r.out || "—"}`;
                  const hoursLabel = ot > 0 ? `${fmtHours(reg)} + ${fmtHours(ot)} OT` : fmtHours(reg);
                  const badge = isHoliday
                    ? `<span class="badge badge-success num">Lễ x2 · ${escHtml(hoursLabel)}</span>`
                    : r.warning || missing
                      ? `<span class="badge badge-warning num">${escHtml(hoursLabel)}</span>`
                      : `<span class="badge badge-neutral num">${escHtml(hoursLabel)}</span>`;
                  return `
                    <div class="item-card">
                      <div class="item-top">
                        <div>
                          <div class="item-title num">${escHtml(fmtDate(r.date))}</div>
                          <div class="item-meta num">${escHtml(timeText)}</div>
                        </div>
                        ${badge}
                      </div>
                      ${r.note ? `<div class="section-sub">${escHtml(r.note)}</div>` : ""}
                    </div>
                  `;
                })
                .join("")
            : `<div class="card empty-state">Chưa có bảng công chi tiết từng ngày cho kỳ này.</div>`
        }
      </div>
    `;
  }

  function renderSalaryTab(entry) {
    if (!entry) {
      return `<div class="card empty-state">Kỳ lương ${escHtml(fmtPeriod(selectedPeriod || "2026-12"))} chưa được công bố.</div>`;
    }
    const pay = entry.payment || {};
    const ret = entry.retention || {};
    const records = Array.isArray(pay.records) ? pay.records : [];
    const totalDed = Number(entry.advance || 0) + Number(entry.adjustment || 0);
    return `
      <div class="card card-hero">
        <div style="font-size:12px;opacity:.9;">Thực lĩnh kỳ ${escHtml(fmtPeriod(entry.period))}</div>
        <div class="num" style="font-size:28px;font-weight:800;margin:4px 0 8px;">${escHtml(fmtVnd(entry.estimate || 0))}</div>
        <div class="strip-3">
          <div class="strip-cell" style="background:rgba(255,255,255,0.16);border-color:transparent;">
            <div class="k" style="color:inherit;opacity:.85;">Đã trả</div>
            <div class="v" style="color:inherit;">${escHtml(fmtVnd(pay.paid || 0))}</div>
          </div>
          <div class="strip-cell" style="background:rgba(255,255,255,0.16);border-color:transparent;">
            <div class="k" style="color:inherit;opacity:.85;">Còn lại</div>
            <div class="v" style="color:inherit;">${escHtml(fmtVnd(pay.remaining ?? entry.estimate ?? 0))}</div>
          </div>
          <div class="strip-cell" style="background:rgba(255,255,255,0.16);border-color:transparent;">
            <div class="k" style="color:inherit;opacity:.85;">Quỹ giữ Tết</div>
            <div class="v" style="color:inherit;">${escHtml(fmtVnd(ret.balance || 0))}</div>
          </div>
        </div>
      </div>

      <div class="card">
        <h3 class="section-title" style="margin-bottom:10px;">Chi tiết phiếu lương</h3>
        <div class="kv-row"><span class="kv-k">Lương cơ bản</span><span class="kv-v money">${escHtml(fmtVnd(entry.base || 0))}</span></div>
        <div class="kv-row"><span class="kv-k">Tăng ca (OT)</span><span class="kv-v money">${escHtml(fmtVnd(entry.overtime || 0))}</span></div>
        <div class="kv-row"><span class="kv-k">Phụ cấp</span><span class="kv-v money">${escHtml(fmtVnd(entry.allowance || 0))}</span></div>
        <div class="kv-row"><span class="kv-k">Thưởng</span><span class="kv-v money">${escHtml(fmtVnd(entry.bonus || 0))}</span></div>
        <div class="kv-row"><span class="kv-k">Tạm ứng &amp; Khấu trừ</span><span class="kv-v money" style="color:var(--error);">-${escHtml(fmtVnd(totalDed))}</span></div>
        <div class="kv-row"><span class="kv-k">BHXH</span><span class="kv-v money" style="color:var(--error);">-${escHtml(fmtVnd(entry.bhxh || 0))}</span></div>
        <div class="kv-row"><span class="kv-k">Giữ Tết trong kỳ</span><span class="kv-v money">${escHtml(fmtVnd(ret.monthHold || 0))}</span></div>
      </div>

      <div class="card">
        <h3 class="section-title" style="margin-bottom:10px;">Lịch sử thanh toán</h3>
        ${
          records.length
            ? records
                .map(
                  (r) => `
                <div class="kv-row">
                  <div>
                    <div class="item-title num">${escHtml(fmtDate(r.at))}</div>
                    <div class="item-meta">${escHtml(r.note || r.byName || "Thanh toán lương")}</div>
                  </div>
                  <div class="money" style="color:var(--success-text);">${escHtml(fmtVnd(r.amount || 0))}</div>
                </div>
              `,
                )
                .join("")
            : `<div class="section-sub">Chưa có giao dịch thanh toán nào trong kỳ này.</div>`
        }
      </div>
    `;
  }

  function renderDeductionsTab(entry) {
    const list = Array.isArray(entry?.deductions) ? entry.deductions : [];
    const total = list.reduce((s, x) => s + Number(x.amount || 0), 0);
    return `
      <div class="card">
        <div class="kv-row">
          <span class="kv-k">Tổng tạm ứng &amp; khấu trừ đã duyệt</span>
          <span class="kv-v money" style="color:var(--error);">${escHtml(fmtVnd(total))}</span>
        </div>
      </div>
      <div class="list-stack">
        ${
          list.length
            ? list
                .map(
                  (d) => `
                <div class="item-card">
                  <div class="item-top">
                    <div>
                      <div class="item-title">${escHtml(d.categoryLabel || d.category || "Khấu trừ")}</div>
                      <div class="item-meta num">${escHtml(fmtDate(d.date || d.at))}</div>
                    </div>
                    <div class="money" style="color:var(--error);">${escHtml(fmtVnd(d.amount || 0))}</div>
                  </div>
                  ${d.note ? `<div class="section-sub">${escHtml(d.note)}</div>` : ""}
                </div>
              `,
                )
                .join("")
            : `<div class="card empty-state">Không có khoản tạm ứng hoặc khấu trừ nào trong kỳ này.</div>`
        }
      </div>
    `;
  }

  function openRequestSheet(entry) {
    ctx.openSheet("Gửi yêu cầu kiểm tra công / lương", `
      <form id="empReqForm" class="list-stack">
        <div class="field">
          <label for="reqDate">Ngày cần kiểm tra</label>
          <input id="reqDate" class="input" type="date" value="${escHtml((entry?.period || "2026-12") + "-01")}" required />
        </div>
        <div class="field">
          <label for="reqNote">Nội dung cần kiểm tra</label>
          <textarea id="reqNote" class="textarea" placeholder="VD: Ngày 04/12 mình có chấm công ra lúc 17:00 nhưng bị thiếu giờ ra..." required></textarea>
        </div>
        <button type="submit" class="btn btn-primary btn-full">Gửi yêu cầu</button>
      </form>
    `, (panel) => {
      panel.querySelector("#empReqForm")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const date = panel.querySelector("#reqDate")?.value || "";
        const note = panel.querySelector("#reqNote")?.value || "";
        try {
          await postAction("/api/requests", { period: entry?.period || selectedPeriod, date, note });
          ctx.closeSheet();
          ctx.toast("Đã gửi yêu cầu kiểm tra tới quản lý.");
          await ctx.refresh();
        } catch (err) {
          ctx.toast(err.message || "Không gửi được yêu cầu.");
        }
      });
    });
  }

  function draw() {
    const entries = getEntries();
    const entry = getActiveEntry();
    const periods = [...new Set(entries.map((e) => e.period).filter(Boolean))].sort().reverse();
    const branchCode = (ctx.user?.branches && ctx.user.branches[0]) || entry?.branch || "NVK";

    root.innerHTML = `
      <header class="topbar">
        <div class="topbar-row">
          <div class="brand-wrap">
            <div class="brand-badge">ĐQ</div>
            <div class="brand-text">
              <div class="brand-title">Xin chào, ${escHtml(ctx.user?.name || "Nhân viên")}</div>
              <div class="brand-sub">${escHtml(ctx.user?.id || "")} · ${escHtml(branchLabel(branchCode))}</div>
            </div>
          </div>
          <div class="topbar-actions">
            ${
              periods.length
                ? `<select id="empPeriodSel" class="period-select" aria-label="Chọn kỳ lương">
                    ${periods.map((p) => `<option value="${escHtml(p)}" ${p === selectedPeriod ? "selected" : ""}>${escHtml(fmtPeriod(p))}</option>`).join("")}
                  </select>`
                : ""
            }
            <button type="button" class="icon-btn" id="empThemeBtn" title="Đổi giao diện">${ctx.themeIcon()}</button>
            <button type="button" class="icon-btn" id="empLogoutBtn" title="Đăng xuất">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
            </button>
          </div>
        </div>
      </header>

      <main class="main">
        ${tab === "hours" ? renderHoursTab(entry) : tab === "salary" ? renderSalaryTab(entry) : renderDeductionsTab(entry)}
      </main>

      <nav class="bottom-nav cols-3" aria-label="Điều hướng nhân viên">
        ${EMP_TABS.map(
          (t) => `
          <button type="button" class="nav-item ${tab === t.id ? "active" : ""}" data-emp-tab="${t.id}">
            ${t.icon}
            <span>${t.label}</span>
          </button>
        `,
        ).join("")}
      </nav>
    `;

    root.querySelector("#empPeriodSel")?.addEventListener("change", (e) => {
      selectedPeriod = e.target.value;
      draw();
    });
    root.querySelector("#empThemeBtn")?.addEventListener("click", () => {
      ctx.toggleTheme();
      draw();
    });
    root.querySelector("#empLogoutBtn")?.addEventListener("click", () => ctx.logout());
    root.querySelector("#empReqBtn")?.addEventListener("click", () => openRequestSheet(entry));
    root.querySelectorAll("[data-emp-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        tab = btn.getAttribute("data-emp-tab");
        draw();
      });
    });
  }

  draw();
}
