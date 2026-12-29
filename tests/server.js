/**
 * Local Node HTTP test server for Đồng Quê Payroll & Reconciliation E2E / browser testing.
 * - Serves Index.html and Attendance.html from repo root on PORT (default 4173)
 * - Injects lightweight window.google.script.run mock shim into Index.html in memory
 *   (keeping Index.html on disk 100% clean for Google Apps Script!)
 * - Mocks /api/... & /api/rpc endpoints in memory for full UI + import flow testing
 */
const http = require("http");
const fs = require("fs");
const path = require("path");

const ROOT_DIR = path.resolve(__dirname, "..");
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || "127.0.0.1";

const DEFAULT_ADMIN_USER = {
  id: "admin",
  name: "Chủ đầu tư (Local Test)",
  role: "admin",
  roleKey: "chu_dau_tu",
  roleGroup: "owner",
  roleLabel: "Chủ đầu tư",
  isRootOwner: true,
  isGlobal: true,
  isPortalUser: true,
  branches: ["NVK", "LVT", "CLT", "CTDM"],
  teamScope: "all",
  changePassword: false,
  tabs: [
    "hub",
    "overview",
    "alerts",
    "payroll",
    "annual_salary",
    "reconcile",
    "deductions",
    "hr",
    "payments",
    "requests",
    "attendance",
    "accounts",
    "notifications",
    "zalo",
    "sheets",
    "audit",
  ],
  permissions: {
    canViewHub: true,
    canViewOverview: true,
    canViewPayroll: true,
    canReconcile: true,
    canViewPayments: true,
    canEditTerms: true,
    canImportSalary: true,
    canImportAttendance: true,
    canEditAttendance: true,
    canPublish: true,
    canLock: true,
    canEditRetention: true,
    canPay: true,
    canRespondRequests: true,
    canViewDeductions: true,
    canCreateDeduction: true,
    canConfirmDeduction: true,
    canDeleteDeduction: true,
    canViewHr: true,
    canEditHrFull: true,
    canViewAlerts: true,
    canViewAudit: true,
    canViewAccounts: true,
    canManageAccounts: true,
    canAssignRoles: true,
    canEditGroups: true,
    canViewSheets: true,
    canManageZalo: true,
    canBackup: true,
  },
};

const DQ_BRANCHES = ["NVK", "LVT", "CLT", "CTDM"];
const DQ_POSITION_CODES = ["PT", "PT1", "PT2", "PT3", "PT4", "TC", "FT", "OL"];

const DQ_ROLES = {
  chu_dau_tu: { key: "chu_dau_tu", group: "owner", label: "Chủ đầu tư", brand: "ALL", brandBranches: ["NVK", "LVT", "CLT", "CTDM"], teamScope: "all", legacyRole: "admin" },
  tong_quan_ly: { key: "tong_quan_ly", group: "owner", label: "Tổng quản lý", brand: "ALL", brandBranches: ["NVK", "LVT", "CLT", "CTDM"], teamScope: "all", legacyRole: "admin" },
  ke_toan_cui: { key: "ke_toan_cui", group: "accountant", label: "Kế toán (Củi)", brand: "CUI", brandBranches: ["CLT", "CTDM"], teamScope: "all", legacyRole: "admin" },
  ke_toan_dong_que: { key: "ke_toan_dong_que", group: "accountant", label: "Kế toán (Đồng Quê)", brand: "DONG_QUE", brandBranches: ["NVK", "LVT"], teamScope: "all", legacyRole: "admin" },
  ke_toan: { key: "ke_toan", group: "accountant", label: "Kế toán", brand: "MULTI", brandBranches: ["NVK", "LVT", "CLT", "CTDM"], teamScope: "all", legacyRole: "admin" },
  quan_ly_cui: { key: "quan_ly_cui", group: "manager", label: "Quản lý Củi", brand: "CUI", brandBranches: ["CLT", "CTDM"], teamScope: "all", legacyRole: "admin" },
  quan_ly_bep_cui: { key: "quan_ly_bep_cui", group: "manager", label: "Quản lý bếp Củi", brand: "CUI", brandBranches: ["CLT", "CTDM"], teamScope: "inside", legacyRole: "admin" },
  quan_ly_dong_que: { key: "quan_ly_dong_que", group: "manager", label: "Quản lý Đồng Quê", brand: "DONG_QUE", brandBranches: ["NVK", "LVT"], teamScope: "all", legacyRole: "admin" },
  quan_ly_bep_dong_que: { key: "quan_ly_bep_dong_que", group: "manager", label: "Quản lý bếp Đồng Quê", brand: "DONG_QUE", brandBranches: ["NVK", "LVT"], teamScope: "inside", legacyRole: "admin" },
  quan_ly_chi_nhanh: { key: "quan_ly_chi_nhanh", group: "manager", label: "Quản lý chi nhánh", brand: "MULTI", brandBranches: ["NVK", "LVT", "CLT", "CTDM"], teamScope: "all", legacyRole: "admin" },
  quan_ly_bo_phan: { key: "quan_ly_bo_phan", group: "manager", label: "Quản lý bộ phận", brand: "MULTI", brandBranches: ["NVK", "LVT", "CLT", "CTDM"], teamScope: "inside", legacyRole: "admin" },
  giam_sat_cui: { key: "giam_sat_cui", group: "supervisor", label: "Giám sát Củi", brand: "CUI", brandBranches: ["CLT", "CTDM"], teamScope: "all", legacyRole: "admin" },
  giam_sat_dong_que: { key: "giam_sat_dong_que", group: "supervisor", label: "Giám sát Đồng Quê", brand: "DONG_QUE", brandBranches: ["NVK", "LVT"], teamScope: "all", legacyRole: "admin" },
  nhan_vien_cui: { key: "nhan_vien_cui", group: "employee", label: "Nhân viên Củi", brand: "CUI", brandBranches: ["CLT", "CTDM"], teamScope: "self", legacyRole: "employee" },
  nhan_vien_dong_que: { key: "nhan_vien_dong_que", group: "employee", label: "Nhân viên Đồng Quê", brand: "DONG_QUE", brandBranches: ["NVK", "LVT"], teamScope: "self", legacyRole: "employee" },
};

function resolveUserAccess(u) {
  const userBranch = u && u.key ? dqNormalizeBranch(String(u.key).split("|")[0]) : "";
  const isRootOwner = !!(u && (u.isRootOwner === true || (!u.key && u.role === "admin" && !u.roleKey)));
  let roleKey = u && u.roleKey && DQ_ROLES[u.roleKey] ? u.roleKey : "";
  if (!roleKey) {
    if (u && u.role === "admin") roleKey = !u.key ? "chu_dau_tu" : "tong_quan_ly";
    else roleKey = ["CLT", "CTDM"].includes(userBranch) ? "nhan_vien_cui" : "nhan_vien_dong_que";
  }
  const def = DQ_ROLES[roleKey];
  const effectiveTeamScope =
    def.key === "quan_ly_bo_phan" && ["inside", "outside"].includes(u && u.teamScope)
      ? u.teamScope
      : def.teamScope;
  let branches = [];
  if (def.group === "owner") branches = DQ_BRANCHES.slice();
  else if (def.group === "employee") branches = DQ_BRANCHES.includes(userBranch) ? [userBranch] : [];
  else {
    const pool = def.brandBranches || [];
    if (Array.isArray(u && u.branches) && u.branches.length) {
      branches = [...new Set(u.branches.map(dqNormalizeBranch).filter((b) => pool.includes(b)))];
    }
    if (!branches.length) branches = userBranch && pool.includes(userBranch) ? [userBranch] : pool.slice();
  }
  const isOwner = def.group === "owner";
  const isAccountant = def.group === "accountant";
  const isDeptManager = def.group === "manager" && (effectiveTeamScope === "inside" || effectiveTeamScope === "outside");
  const isManager = def.group === "manager" && !isDeptManager;
  const isSupervisor = def.group === "supervisor";
  const isEmployee = def.group === "employee";
  const isPortalUser = !isEmployee;
  const tabs = isOwner
    ? ["hub", "overview", "alerts", "payroll", "annual_salary", "reconcile", "deductions", "hr", "payments", "requests", "attendance", "accounts", "notifications", "zalo", "sheets", "audit"]
    : isAccountant
      ? ["hub", "overview", "alerts", "payroll", "annual_salary", "reconcile", "deductions", "hr", "payments", "requests", "attendance", "notifications", "sheets", "audit"]
      : isManager
        ? ["hub", "overview", "alerts", "payroll", "annual_salary", "reconcile", "deductions", "hr", "requests", "attendance", "accounts", "notifications", "sheets", "zalo", "audit"]
        : isDeptManager
          ? ["alerts", "payroll", "annual_salary", "deductions", "hr", "requests", "attendance", "accounts", "notifications", "audit"]
          : isSupervisor
            ? ["overview", "payroll", "annual_salary", "reconcile", "requests", "attendance", "accounts", "notifications"]
            : [];
  if (isPortalUser && u && u.key) tabs.push("my_payroll");
  return {
    roleKey,
    roleGroup: def.group,
    roleLabel: def.label,
    brand: def.brand,
    teamScope: effectiveTeamScope,
    isRootOwner,
    isGlobal: isOwner,
    isPortalUser,
    branches,
    tabs,
    permissions: {
      canViewHub: isOwner || isAccountant || isManager,
      canViewOverview: isOwner || isAccountant || isManager || isSupervisor,
      canViewPayroll: isPortalUser,
      canReconcile: isOwner || isAccountant || isManager || isSupervisor,
      canViewPayments: isOwner || isAccountant,
      canEditTerms: isOwner || isAccountant || isManager || isSupervisor,
      canImportSalary: isOwner || isAccountant || isManager || isSupervisor,
      canImportAttendance: isOwner || isAccountant || isManager || isSupervisor,
      canEditAttendance: isOwner || isAccountant || isManager || isDeptManager || isSupervisor,
      canPublish: isOwner || isAccountant || isManager || isSupervisor,
      canLock: isOwner || isAccountant,
      canEditRetention: isOwner || isAccountant,
      canPay: isOwner || isAccountant,
      canRespondRequests: isPortalUser,
      canViewDeductions: isOwner || isAccountant || isManager || isDeptManager,
      canCreateDeduction: isOwner || isAccountant || isManager || isDeptManager,
      canConfirmDeduction: isOwner || isAccountant,
      canDeleteDeduction: isOwner || isAccountant,
      canViewHr: isOwner || isAccountant || isManager || isDeptManager,
      canEditHrFull: isOwner || isAccountant || isManager,
      canViewAlerts: isOwner || isAccountant || isManager || isDeptManager,
      canViewAudit: isOwner || isAccountant || isManager || isDeptManager,
      canViewAccounts: isOwner || isManager || isDeptManager || isSupervisor,
      canManageAccounts: isOwner || isManager || isSupervisor,
      canAssignRoles: isOwner,
      canEditGroups: isOwner || isManager || isAccountant || isSupervisor,
      canViewSheets: isOwner || isAccountant || isManager,
      canManageZalo: isOwner || isManager,
      canBackup: isOwner,
    },
  };
}

function dqRequireConfirmCompat(data, summaryText) {
  if (data && data.requireConfirm === true && data.confirmed !== true) {
    throw Object.assign(new Error("Thao tác nhạy cảm yêu cầu xác nhận."), { status: 400 });
  }
  if (data && (data.confirmed === false || data.dryRun === true)) {
    return { ok: false, confirmRequired: true, summary: summaryText || "Thao tác nhạy cảm yêu cầu xác nhận." };
  }
  return null;
}

function dqNormalizeBranch(v) {
  const raw = String(v || "").trim();
  if (!raw) return "";
  const s = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
  if (
    s === "CTDM" ||
    /\bCTDM\b/.test(s) ||
    s.includes("THU DAU") ||
    s.includes("CUI TDM") ||
    /\bTDM\b/.test(s)
  )
    return "CTDM";
  if (
    s === "CLT" ||
    /\bCLT\b/.test(s) ||
    s.includes("LAI THIEU") ||
    s.includes("CUI LT") ||
    (s.includes("CUI") && /(?:^|[^A-Z0-9])LT(?:$|[^A-Z0-9])/.test(s))
  )
    return "CLT";
  if (s === "LVT" || /\bLVT\b/.test(s) || s.includes("LE VAN THO")) return "LVT";
  if (
    s === "NVK" ||
    /\bNVK\b/.test(s) ||
    s.includes("CAY TRAM") ||
    s.includes("NGUYEN VAN KHOI")
  )
    return "NVK";
  return DQ_BRANCHES.includes(s) ? s : "";
}

function dqNormalizePositionCode(v) {
  const raw = String(v ?? "")
    .trim()
    .toUpperCase()
    .replace(/^(PT)\s*-?\s*([1-4])$/, "$1$2");
  return DQ_POSITION_CODES.includes(raw) ? raw : "";
}

function dqGroupFold(s) {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}
function dqIsResignedOrUnpaidLeaveText(val) {
  const f = dqGroupFold(val).toLowerCase();
  if (!f) return false;
  return /\bnghi\s*ngang\b|\bnghi\s*(phep\s*)?(khong|ko|k)\s*luong\b|\bnkl\b/.test(f);
}
function dqNamesLikelySame(a, b) {
  const fa = dqGroupFold(a).replace(/[^A-Z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  const fb = dqGroupFold(b).replace(/[^A-Z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  if (!fa || !fb) return true;
  if (fa === fb) return true;
  return (fa.length >= 4 && fb.includes(fa)) || (fb.length >= 4 && fa.includes(fb));
}

function slugIdLocal(nm) {
  return (
    dqGroupFold(nm)
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 34) || "NV"
  );
}

function standardDays(month, mode) {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(String(month || ""))) return 28;
  const [y, m] = month.split("-").map(Number);
  const total = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return mode === "full" ? total : total - 2;
}

function dqNormalizeHolidayDates(rawList, month) {
  if (!Array.isArray(rawList)) return [];
  const maxDay = month ? standardDays(month, "full") : 31;
  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    const dStr = String(item || "").trim();
    if (!/^20\d{2}-\d{2}-\d{2}$/.test(dStr)) continue;
    if (month && !dStr.startsWith(month + "-")) continue;
    const dayNum = Number(dStr.slice(8, 10));
    if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > maxDay) continue;
    if (!seen.has(dStr)) {
      seen.add(dStr);
      out.push(dStr);
    }
  }
  return out.sort();
}

function dqSanitizeShifts(rawShifts, fallbackShift) {
  if (!Array.isArray(rawShifts) || !rawShifts.length) return [];
  const fb = String(fallbackShift || "Ca").trim().slice(0, 120) || "Ca";
  const out = [];
  for (let i = 0; i < rawShifts.length; i++) {
    const s = rawShifts[i];
    if (!s || typeof s !== "object") continue;
    if (s.hours == null || String(s.hours).trim() === "") continue;
    const hVal = Number(s.hours);
    if (!Number.isFinite(hVal) || hVal < 0 || hVal > 24) continue;
    const hours = Math.round(hVal * 100) / 100;
    let ot = 0;
    if (s.ot != null && String(s.ot).trim() !== "") {
      const otNum = Number(s.ot);
      if (Number.isFinite(otNum) && otNum >= 0 && otNum <= 24) {
        ot = Math.round(Math.min(24 - hours, otNum) * 100) / 100;
      }
    }
    const shift = String(s.shift ?? "").trim().slice(0, 120) || fb;
    const inStr = String(s.in ?? "").trim().slice(0, 10);
    const outStr = String(s.out ?? "").trim().slice(0, 10);
    const entry = { shift, hours };
    if (ot > 0) entry.ot = ot;
    if (inStr) entry.in = inStr;
    if (outStr) entry.out = outStr;
    out.push(entry);
  }
  return out;
}

function nonNegNum(v, fallback = 0, max = 1e10) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) return fallback;
  return n;
}

function validateTerms(v) {
  const type = v?.type === "monthly" ? "monthly" : "hourly";
  const daysMode = v?.daysMode === "full" ? "full" : "minus2";
  const ftKind = v?.ftKind === "stay" ? "stay" : "normal";
  const positionCode = dqNormalizePositionCode(v?.positionCode);
  const holidayDates = Array.isArray(v?.holidayDates)
    ? dqNormalizeHolidayDates(v.holidayDates, "")
    : [];
  const hasStdDays =
    v?.standardDays !== undefined && v?.standardDays !== null && v?.standardDays !== "";
  const rawStd = hasStdDays ? Number(v.standardDays) : NaN;
  const stdDaysVal =
    hasStdDays && Number.isFinite(rawStd) && rawStd >= 1 && rawStd <= 31
      ? Math.round(rawStd * 100) / 100
      : null;
  const otherBonusVal = nonNegNum(v?.otherBonus, 0);
  const otRate =
    v?.otRate === null || v?.otRate === undefined || v?.otRate === ""
      ? null
      : nonNegNum(v.otRate, 0);
  return {
    type,
    ftKind,
    daysMode,
    rate: nonNegNum(v?.rate, 0),
    hoursPerDay: nonNegNum(v?.hoursPerDay, 0, 24),
    otRate,
    allowance: nonNegNum(v?.allowance, 0),
    advance: nonNegNum(v?.advance, 0),
    adjustment: nonNegNum(v?.adjustment, 0),
    heldSalary: nonNegNum(v?.heldSalary, 0),
    tetReserve: nonNegNum(v?.tetReserve, 0),
    socialInsurance: nonNegNum(v?.socialInsurance, 0),
    aiaInsurance: nonNegNum(v?.aiaInsurance, 0),
    ...(v?.incomeTaxOverride !== undefined && v?.incomeTaxOverride !== null && v?.incomeTaxOverride !== ""
      ? { incomeTaxOverride: nonNegNum(v.incomeTaxOverride, 0) }
      : {}),
    ...(otherBonusVal > 0 ? { otherBonus: otherBonusVal } : {}),
    ...(stdDaysVal !== null ? { standardDays: stdDaysVal } : {}),
    ...(positionCode ? { positionCode } : {}),
    ...(holidayDates.length ? { holidayDates } : {}),
    note: String(v?.note || "").slice(0, 1000),
  };
}

function otRateForTerms(periodMonth, terms, allowStayOt = false) {
  if (!terms) return 0;
  if (terms.type === "monthly") {
    if ((terms.hoursPerDay >= 12 || terms.ftKind === "stay") && !allowStayOt)
      return 0;
    if (terms.otRate != null && terms.otRate > 0) return terms.otRate;
    const otDays = standardDays(periodMonth, "minus2");
    return terms.hoursPerDay > 0 ? terms.rate / otDays / terms.hoursPerDay : 0;
  }
  return terms.otRate != null && terms.otRate > 0 ? terms.otRate : terms.rate;
}

const DQ_DEDUCTION_CATEGORIES = [
  "advance",
  "uniform",
  "asset_tool",
  "fine",
  "other_deduction",
];

function dqSummarizeApprovedDeductions(deductions, periodKey, empKey) {
  const out = {
    advance: 0,
    uniform: 0,
    asset_tool: 0,
    fine: 0,
    other_deduction: 0,
    deductionsTotal: 0,
    total: 0,
    pendingCount: 0,
    pendingTotal: 0,
    items: [],
  };
  const list = Array.isArray(deductions) ? deductions : [];
  for (let i = 0; i < list.length; i++) {
    const rec = list[i];
    if (!rec || rec.deleted === true) continue;
    if (rec.period !== periodKey || rec.employeeKey !== empKey) continue;
    const amt = Math.max(0, Number(rec.amount) || 0);
    if (rec.status === "pending") {
      out.pendingCount++;
      out.pendingTotal += amt;
      continue;
    }
    if (rec.status !== "approved") continue;
    if (rec.category === "advance") {
      out.advance += amt;
    } else if (
      rec.category === "uniform" ||
      rec.category === "asset_tool" ||
      rec.category === "fine" ||
      rec.category === "other_deduction"
    ) {
      out[rec.category] += amt;
      out.deductionsTotal += amt;
    } else {
      out.other_deduction += amt;
      out.deductionsTotal += amt;
    }
    out.total = out.advance + out.deductionsTotal;
    out.items.push({
      id: rec.id,
      category: rec.category,
      title: rec.title,
      quantity: rec.quantity || 1,
      amount: amt,
      date: rec.date || "",
      note: rec.note || "",
      confirmedAt: rec.confirmedAt || null,
      confirmedByName: rec.confirmedByName || rec.confirmedBy || "",
    });
  }
  return out;
}

function dqIsOtEligiblePosition(position, workType) {
  const pos = dqGroupFold(position || "");
  const wt = String(workType || "").trim().toUpperCase();
  if (
    pos.includes("THU NGAN") ||
    pos.includes("CASHIER") ||
    pos === "TN" ||
    wt === "TN"
  ) {
    return true;
  }
  const excluded = [
    "TIEP THUC",
    "GIAM SAT",
    "QUAN LY",
    "BEP",
    "PHU BEP",
    "CHAO",
    "BAR",
    "PHA CHE",
    "LE TAN",
    "TAP VU",
    "BAO VE",
    "KHO",
    "KE TOAN",
    "THUONG",
  ];
  if (excluded.some((kw) => pos.includes(kw))) return false;
  if (wt === "FT" || wt === "OL" || /\bFT\b|\bOL\b/.test(pos)) return false;
  if (
    wt === "PT" ||
    ["PT", "PT1", "PT2", "PT3", "PT4", "TC"].includes(wt) ||
    pos.includes("PHUC VU PT") ||
    pos.includes("PHUC VU")
  ) {
    return true;
  }
  return false;
}

function dqBuildCrossBranchActivityMap(d, period) {
  const map = new Map();
  if (!d || !period) return map;
  for (const b of Array.isArray(d.batches) ? d.batches : []) {
    if (!b || b.period !== period) continue;
    const br = dqNormalizeBranch(b.branch) || String(b.branch || "").toUpperCase();
    const rows = Array.isArray(b.rows) ? b.rows : [];
    const byEmp = new Map();
    for (const r of rows) {
      if (!r || !r.key) continue;
      const h = (Number(r.regular) || 0) + (Number(r.ot) || 0);
      const cur = byEmp.get(r.key) || { name: r.name || "", hours: 0 };
      cur.hours += h;
      if (!cur.name && r.name) cur.name = r.name;
      byEmp.set(r.key, cur);
    }
    for (const [, info] of byEmp.entries()) {
      if (info.hours <= 0) continue;
      const nf = dqGroupFold(info.name);
      if (!nf) continue;
      if (!map.has(nf)) map.set(nf, new Set());
      map.get(nf).add(br);
    }
    for (const e of Array.isArray(b.employees) ? b.employees : []) {
      if (!e || ((Number(e.regular) || 0) + (Number(e.ot) || 0) <= 0 && !(Number(e.base) > 0))) continue;
      const nf = dqGroupFold(e.name);
      if (!nf) continue;
      if (!map.has(nf)) map.set(nf, new Set());
      map.get(nf).add(br);
    }
  }
  return map;
}

function dqHasCrossBranchActivity(crossMap, branch, empName) {
  if (!crossMap || !empName) return false;
  const nf = dqGroupFold(empName);
  const set = crossMap.get(nf);
  if (!set || !set.size) return false;
  for (const b of set) {
    if (b && b !== branch) return true;
  }
  return false;
}

const DQ_DEFAULT_CUI_FT_TAX = 557000;
function dqIsCuiBranch(branch) {
  const br = dqNormalizeBranch(branch) || String(branch || "").trim().toUpperCase();
  return br === "CLT" || br === "CTDM";
}
function dqGetCuiFtTaxDefault(database) {
  const target = database || db;
  const raw = target && target.cuiFtTaxDefault !== undefined ? Number(target.cuiFtTaxDefault) : NaN;
  return Number.isFinite(raw) && raw >= 0 ? Math.round(raw) : DQ_DEFAULT_CUI_FT_TAX;
}
function dqCalcIncomeTax(branch, terms, grossTotal, cuiFtTaxDefault) {
  if (!dqIsCuiBranch(branch) || !terms || !(Number(grossTotal) > 0)) return 0;
  if (terms.type === "hourly") {
    return Math.round(Number(grossTotal) * 0.10);
  }
  if (
    terms.incomeTaxOverride !== undefined &&
    terms.incomeTaxOverride !== null &&
    terms.incomeTaxOverride !== "" &&
    Number.isFinite(Number(terms.incomeTaxOverride))
  ) {
    return Math.max(0, Math.round(Number(terms.incomeTaxOverride)));
  }
  const defTax =
    cuiFtTaxDefault !== undefined &&
    cuiFtTaxDefault !== null &&
    Number.isFinite(Number(cuiFtTaxDefault))
      ? Number(cuiFtTaxDefault)
      : dqGetCuiFtTaxDefault(db);
  return Math.max(0, Math.round(Number.isFinite(defTax) && defTax >= 0 ? defTax : DQ_DEFAULT_CUI_FT_TAX));
}

function dqCanonicalizeEmploymentFields(rec) {
  const r = rec && typeof rec === "object" ? rec : {};
  const rawEmp = String(r.employment || "").trim().toUpperCase();
  const rawPos = String(r.positionCode || "")
    .trim()
    .toUpperCase()
    .replace(/^(PT)\s*-?\s*([1-4])$/, "$1$2");
  const rawType = String(r.type || "").trim().toLowerCase();
  const rawFtKind = String(r.ftKind || "").trim().toLowerCase();
  const rawHours = Number(r.hoursPerDay ?? r.standardHours ?? 0);
  const isPtPos = ["PT", "PT1", "PT2", "PT3", "PT4", "TC"].includes(rawPos);
  if (
    rawEmp === "OL" ||
    rawPos === "OL" ||
    rawFtKind === "stay" ||
    /^(O\s*LAI|Ở\s*LẠI)$/.test(rawEmp) ||
    (rawType !== "hourly" && rawEmp !== "PT" && !isPtPos && rawHours >= 12)
  ) {
    return { type: "monthly", employment: "OL", positionCode: "OL", ftKind: "stay", hoursPerDay: 12 };
  }
  if (rawEmp === "PT" || rawType === "hourly" || isPtPos) {
    return { type: "hourly", employment: "PT", positionCode: isPtPos ? rawPos : "PT", ftKind: "normal", hoursPerDay: 0 };
  }
  return {
    type: "monthly",
    employment: "FT",
    positionCode: rawPos && rawPos !== "OL" ? rawPos : "FT",
    ftKind: "normal",
    hoursPerDay: rawHours > 0 && rawHours < 12 ? rawHours : 9,
  };
}
function dqSyncOpenTermsForEmployee(database, key, canon, nowIso) {
  if (!database || !database.terms || !Array.isArray(database.batches) || !key || !canon || !canon.employment) return;
  const branch = String(key.split("|")[0] || "").trim();
  const branchBatches = database.batches.filter((b) => b && b.branch === branch);
  const maxLocked = branchBatches
    .filter((b) => b.locked)
    .map((b) => b.period)
    .sort()
    .pop();
  for (const b of branchBatches) {
    if (b.locked) continue;
    if (maxLocked && b.period <= maxLocked) continue;
    if (!Array.isArray(b.rows) || !b.rows.some((r) => r && r.key === key)) continue;
    const slot = `${b.period}|${key}`;
    const t = database.terms[slot];
    if (!t) continue;
    t.type = canon.type;
    t.ftKind = canon.ftKind;
    t.hoursPerDay = canon.hoursPerDay;
    if (canon.employment === "OL" || ["", "OL", "FT", "PT"].includes(String(t.positionCode || "").toUpperCase())) {
      t.positionCode = canon.positionCode;
    }
    t.updatedAt = nowIso || new Date().toISOString();
  }
}
function dqSyncProfileFromGroup(database, key, team, employment, name, nowIso, actor) {
  if (!database || !key) return;
  const ts = nowIso || new Date().toISOString();
  const groupLabel = team === "inside" ? "TEAM TRONG" : team === "maintenance" ? "SỬA CHỮA" : team === "outside" ? "TEAM NGOÀI" : "";
  database.salaryProfiles = database.salaryProfiles || [];
  const sp = database.salaryProfiles.find((p) => p && p.key === key);
  const canon = employment
    ? dqCanonicalizeEmploymentFields({
        employment,
        positionCode: employment === "OL" ? "OL" : sp?.positionCode || "",
        hoursPerDay: employment === "OL" ? 12 : employment === "PT" ? 0 : sp?.hoursPerDay || 9,
      })
    : null;
  if (sp) {
    if (team) {
      sp.team = team;
      sp.group = groupLabel;
    } else {
      delete sp.team;
      sp.group = "";
    }
    if (canon) {
      sp.employment = canon.employment;
      sp.positionCode = canon.positionCode;
      sp.type = canon.type;
      sp.ftKind = canon.ftKind;
      sp.hoursPerDay = canon.hoursPerDay;
    }
    sp.manual = true;
    sp.updatedAt = ts;
    sp.updatedBy = actor || sp.updatedBy || "";
  } else if (team || canon) {
    const parts = key.split("|");
    database.salaryProfiles.push({
      key,
      branch: parts[0] || "",
      id: parts.slice(1).join("|"),
      name: name || key,
      group: groupLabel,
      ...(team ? { team } : {}),
      ...(canon || {}),
      manual: true,
      updatedAt: ts,
      updatedBy: actor || "",
    });
  }
  if (database.hrProfiles && database.hrProfiles[key]) {
    if (team !== undefined) database.hrProfiles[key].team = team;
    if (employment) database.hrProfiles[key].employment = employment;
    database.hrProfiles[key].updatedAt = ts;
  }
  if (canon) {
    dqSyncOpenTermsForEmployee(database, key, canon, ts);
  }
}

function calculateEmployee(batch, key, terms, pregroupedRows, approvedDedSummary, calcOpts) {
  const dedSum =
    approvedDedSummary && typeof approvedDedSummary === "object"
      ? approvedDedSummary
      : dqSummarizeApprovedDeductions(db?.deductions, batch.period, key);
  const rows = Array.isArray(pregroupedRows)
    ? pregroupedRows
    : (batch.rows || []).filter((r) => r.key === key);
  const days =
    Number(terms?.standardDays) > 0
      ? Number(terms.standardDays)
      : standardDays(batch.period, terms?.daysMode);
  const regular = rows.reduce((a, r) => a + Number(r.regular || 0), 0);
  const rawOt = rows.reduce((a, r) => a + Number(r.ot || 0), 0);
  const adjustedOt = rows
    .filter((r) => r.adjusted)
    .reduce((a, r) => a + (Number(r.ot) || 0), 0);
  const warnings = rows.filter((r) => r.warning).length;
  const adjustedCount = rows.filter((r) => r.adjusted).length;
  const problems = [];
  if (!terms) problems.push("Chưa cấu hình mức lương tháng này");
  else terms = validateTerms(terms);
  if (
    rows.some((r) => !Number.isFinite(r.regular) || !Number.isFinite(r.ot)) ||
    !Number.isFinite(regular) ||
    !Number.isFinite(rawOt)
  )
    problems.push("Giờ công chưa hợp lệ");
  if (terms?.type === "monthly" && !(terms.hoursPerDay > 0))
    problems.push("Thiếu giờ chuẩn/ngày");
  const isFT12 =
    terms?.type === "monthly" &&
    (terms.hoursPerDay >= 12 || terms.ftKind === "stay");
  const posForOt =
    (calcOpts && calcOpts.position) ||
    terms?.positionCode ||
    rows.map((r) => r?.positionCode).find(Boolean) ||
    "";
  const wtForOt =
    terms?.type === "hourly"
      ? "PT"
      : isFT12
        ? "OL"
        : terms?.type === "monthly"
          ? "FT"
          : "";
  const otEligible = dqIsOtEligiblePosition(posForOt, wtForOt);
  const ot = isFT12 || !otEligible ? adjustedOt : rawOt;
  const effectiveOtRate =
    isFT12 || !otEligible
      ? ot > 0
        ? otRateForTerms(batch.period, terms, true)
        : 0
      : otRateForTerms(batch.period, terms, false);
  const rawHolidayList =
    Array.isArray(terms?.holidayDates) && terms.holidayDates.length
      ? terms.holidayDates
      : Array.isArray(batch?.holidayDates) && batch.holidayDates.length
        ? batch.holidayDates
        : [];
  const holidayDates = dqNormalizeHolidayDates(rawHolidayList, batch.period);
  const holidaySet = holidayDates.length ? new Set(holidayDates) : null;
  let holidayBonusHours = 0;
  let holidayBonusOtHours = 0;
  if (holidaySet) {
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r && holidaySet.has(r.date)) {
        holidayBonusHours += Number(r.regular) || 0;
        if ((!isFT12 && otEligible) || r.adjusted) {
          holidayBonusOtHours += Number(r.ot) || 0;
        }
      }
    }
  }
  let base = null;
  let overtime = null;
  let holidayPay = 0;
  let estimate = null;
  let incomeTax = 0;
  let allowanceExcluded = false;
  if (!problems.length) {
    const hourlyBaseRate =
      terms.type === "hourly"
        ? terms.rate
        : terms.rate / days / terms.hoursPerDay;
    base = Math.round(regular * hourlyBaseRate);
    overtime = (isFT12 || !otEligible) && !(ot > 0) ? 0 : Math.round(ot * effectiveOtRate);
    holidayPay = holidaySet
      ? Math.round(
          holidayBonusHours * hourlyBaseRate +
            holidayBonusOtHours * effectiveOtRate,
        )
      : 0;
    const totalHours = regular + ot;
    const hasCrossBranchWork = !!(calcOpts && calcOpts.hasCrossBranchWork);
    allowanceExcluded = totalHours <= 0 && base <= 0 && !hasCrossBranchWork;
    const effectiveAllowance = allowanceExcluded ? 0 : terms.allowance;
    const grossTotal =
      base +
      overtime +
      holidayPay +
      effectiveAllowance +
      (terms.otherBonus ?? 0);
    incomeTax = dqCalcIncomeTax(
      batch.branch,
      terms,
      grossTotal,
      calcOpts && calcOpts.cuiFtTaxDefault,
    );
    estimate =
      grossTotal -
      terms.advance -
      terms.adjustment -
      (terms.heldSalary ?? 0) -
      (terms.tetReserve ?? 0) -
      (terms.socialInsurance ?? 0) -
      (terms.aiaInsurance ?? 0) -
      incomeTax -
      ((Number(dedSum.advance) || 0) + (Number(dedSum.deductionsTotal) || 0));
  }
  if (
    !problems.length &&
    ![base, overtime, holidayPay, estimate].every(Number.isFinite)
  ) {
    problems.push("Chưa tính được lương từ dữ liệu hiện tại");
    base = null;
    overtime = null;
    holidayPay = 0;
    estimate = null;
  }
  const rowPosCode =
    dqNormalizePositionCode(terms?.positionCode) ||
    rows.map((r) => dqNormalizePositionCode(r?.positionCode)).find(Boolean) ||
    null;
  const payRecords = (Array.isArray(db.payments) ? db.payments : []).filter(
    (p) => p && p.key === key && p.period === batch.period && !p.voided,
  );
  const paidAmt = payRecords.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const remAmt = Number.isFinite(estimate) ? Math.max(0, estimate - paidAmt) : null;
  const overAmt = Number.isFinite(estimate) ? Math.max(0, paidAmt - estimate) : null;
  return {
    key,
    name: rows[0]?.name || "",
    period: batch.period,
    branch: batch.branch,
    days,
    regular: Math.round(regular * 100) / 100,
    ot: Math.round(ot * 100) / 100,
    effectiveOtRate: Math.round(effectiveOtRate || 0),
    adjustedCount,
    warnings,
    problems,
    terms: terms || null,
    allowanceExcluded,
    positionCode: rowPosCode,
    holidayDates,
    holidayBonusHours:
      Math.round((holidayBonusHours + holidayBonusOtHours) * 100) / 100,
    holidayPay,
    base,
    overtime,
    incomeTax,
    estimate,
    deductionSummary: dedSum,
    rows,
    editHistory: [],
    retention: {
      key,
      period: batch.period,
      opening: null,
      addedHeld: 0,
      addedTet: 0,
      refundedHeld: 0,
      refundedTet: 0,
      heldBalance: null,
      tetBalance: null,
      problems: ["Chưa nhập số dư đầu kỳ phù hợp."],
      lines: [],
    },
    payment: {
      records: payRecords,
      paid: paidAmt,
      remaining: remAmt,
      overpaid: overAmt,
    },
    importedAt: batch.importedAt,
    publishedAt: batch.publishedAt || null,
  };
}

function createMockDb() {
  return {
    loggedOut: false,
    user: { ...DEFAULT_ADMIN_USER },
    batches: [],
    terms: {},
    salaryProfiles: [],
    employeeGroups: [],
    employeeAliases: {},
    users: [
      {
        id: "admin",
        name: "Chủ đầu tư (Local Test)",
        role: "admin",
        roleKey: "chu_dau_tu",
        active: true,
        pending: false,
        branches: ["NVK", "LVT", "CLT", "CTDM"],
      },
    ],
    payments: [],
    requests: [],
    notices: [],
    audit: [],
    deductions: [],
    hrProfiles: {},
    hrHistory: [],
    resignedArchive: {},
    uniformLedger: [],
    workflowSequence: 0,
  };
}

function summarizeUniformMock_(items) {
  const s = {
    shirtImport: 0,
    shirtIssue: 0,
    shirtExchange: 0,
    shirtStock: 0,
    apronImport: 0,
    apronIssue: 0,
    apronExchange: 0,
    apronStock: 0,
    totalCharged: 0,
  };
  for (const x of Array.isArray(items) ? items : []) {
    const qty = Math.max(0, Number(x.quantity || 0));
    const isApron = x.itemType === "apron";
    if (x.action === "import") {
      if (isApron) s.apronImport += qty;
      else s.shirtImport += qty;
    } else if (x.action === "exchange" || x.action === "doi_ao") {
      if (isApron) s.apronExchange += qty;
      else s.shirtExchange += qty;
    } else {
      if (isApron) s.apronIssue += qty;
      else s.shirtIssue += qty;
      s.totalCharged += Math.max(0, Number(x.amount || 0));
    }
  }
  s.shirtStock = s.shirtImport - s.shirtIssue;
  s.apronStock = s.apronImport - s.apronIssue;
  return s;
}

function dqScanMergeCandidates(d, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const branchFilter = o.branch ? dqNormalizeBranch(o.branch) : "";
  const deleted = d.deletedEmployees || {};
  const aliases = d.employeeAliases || {};
  const byName = new Map();
  const addRec = (rec) => {
    if (!rec || !rec.key || deleted[rec.key] || aliases[rec.key]) return;
    const br = dqNormalizeBranch(rec.branch || String(rec.key).split("|")[0]);
    if (branchFilter && br !== branchFilter) return;
    const nf = dqGroupFold(rec.name);
    if (!nf || nf.length < 3) return;
    if (!byName.has(nf)) byName.set(nf, []);
    const list = byName.get(nf);
    if (!list.some((x) => x.key === rec.key)) {
      list.push({
        key: rec.key,
        branch: br,
        id: String(rec.id || String(rec.key).split("|").slice(1).join("|")),
        name: String(rec.name || "").trim(),
        position: String(rec.position || ""),
        source: String(rec.source || ""),
        sourcePeriod: String(rec.sourcePeriod || ""),
      });
    }
  };
  (Array.isArray(d.employeeGroups) ? d.employeeGroups : []).forEach(addRec);
  (Array.isArray(d.salaryProfiles) ? d.salaryProfiles : Object.values(d.salaryProfiles || {})).forEach(addRec);
  const splitMap = d.splitIdPairs && typeof d.splitIdPairs === "object" ? d.splitIdPairs : {};
  const candidates = [];
  for (const [nameFold, items] of byName.entries()) {
    if (items.length < 2) continue;
    const sorted = items.slice().sort((a, b) =>
      String(b.sourcePeriod || "").localeCompare(String(a.sourcePeriod || "")) ||
      a.key.localeCompare(b.key),
    );
    const target = sorted[0];
    const unsplit = [target];
    for (let i = 1; i < sorted.length; i++) {
      const src = sorted[i];
      const pairKey = [src.key, target.key].sort().join("||");
      if (splitMap[pairKey]) continue;
      unsplit.push(src);
    }
    if (unsplit.length < 2) continue;
    candidates.push({
      nameFold,
      name: target.name,
      count: unsplit.length,
      items: unsplit,
    });
  }
  const arch = d.resignedArchive && typeof d.resignedArchive === "object" ? d.resignedArchive : {};
  const archiveMatches = [];
  for (const [archKey, archRec] of Object.entries(arch)) {
    if (!archRec || !archKey) continue;
    const liveItems = byName.get(archKey) || [];
    if (!liveItems.length) continue;
    const diffId = liveItems.filter((x) => x.key !== archRec.lastKey);
    if (diffId.length) {
      archiveMatches.push({
        nameFold: archKey,
        name: archRec.name || diffId[0].name,
        archivedKey: archRec.lastKey,
        lastActivePeriod: archRec.lastActivePeriod || "",
        liveItems,
      });
    }
  }
  return { ok: true, candidates, archiveMatches };
}

function dqMockEmpTeam(d, key) {
  if (!key) return "";
  const g = (d.employeeGroups || []).find((x) => x && x.key === key);
  if (g && g.team) return g.team;
  const p = (d.salaryProfiles || []).find((x) => x && x.key === key);
  return (p && p.team) || "";
}

function dqRecordAudit(d, u, entry) {
  d.audit = Array.isArray(d.audit) ? d.audit : [];
  d.workflowSequence = (d.workflowSequence || 0) + 1;
  const actorObj =
    typeof u === "object" && u
      ? u
      : { id: String(u || "admin"), name: String(u || "admin") };
  const ua = resolveUserAccess(actorObj);
  const e = entry || {};
  const empKey = String(e.employeeKey || "").trim();
  const rawBr = e.branch ? String(e.branch).trim() : "";
  const inferredBranch =
    rawBr && rawBr !== "ALL"
      ? dqNormalizeBranch(rawBr) || rawBr
      : empKey && empKey.includes("|")
        ? dqNormalizeBranch(empKey.split("|")[0]) || empKey.split("|")[0]
        : "ALL";
  const inferredTeam =
    e.team !== undefined
      ? String(e.team || "")
      : empKey
        ? dqMockEmpTeam(d, empKey)
        : "";
  const sumStr = String(e.summary || "").slice(0, 500);
  const rec = {
    id: "audit-" + d.workflowSequence,
    at: new Date().toISOString(),
    actor: String(actorObj.id || "admin"),
    actorName: String(actorObj.name || actorObj.id || "admin"),
    role: ua.roleKey,
    roleLabel: ua.roleLabel,
    branch: String(inferredBranch || "ALL"),
    team: inferredTeam,
    action: String(e.action || "unknown"),
    targetType: String(e.targetType || ""),
    targetId: String(e.targetId || ""),
    targetName: String(e.targetName || ""),
    employeeKey: empKey,
    period: String(e.period || ""),
    beforeData: e.beforeData !== undefined ? e.beforeData : null,
    afterData: e.afterData !== undefined ? e.afterData : null,
    summary: sumStr,
    reason: String(e.reason || "").slice(0, 500),
    confirmed: e.confirmed === true,
    detail: String(e.detail || sumStr || "").slice(0, 1500),
  };
  d.audit.push(rec);
  if (d.audit.length > 3000) d.audit = d.audit.slice(-3000);
  if (d.audit.length > 1) {
    let serializedLen = JSON.stringify(d.audit).length;
    while (serializedLen > 350000 && d.audit.length > 1) {
      const avg = Math.max(100, Math.floor(serializedLen / d.audit.length));
      const drop = Math.max(1, Math.min(d.audit.length - 1, Math.ceil((serializedLen - 350000) / avg)));
      d.audit = d.audit.slice(drop);
      serializedLen = JSON.stringify(d.audit).length;
    }
  }
  return rec;
}

function dqQueryAudit(d, u, uAccess, b) {
  const teamByKey = new Map((d.employeeGroups || []).map((g) => [g.key, g.team]));
  const entryBranchOf = (entry) => {
    if (!entry) return "";
    if (entry.branch && entry.branch !== "ALL") return dqNormalizeBranch(entry.branch) || entry.branch;
    if (entry.employeeKey && entry.employeeKey.includes("|")) {
      return dqNormalizeBranch(entry.employeeKey.split("|")[0]) || entry.employeeKey.split("|")[0];
    }
    const m = String(entry.detail || entry.targetId || "").match(/\b(NVK|LVT|CLT|CTDM)(?:\||-|\b)/);
    return m ? m[1] : "";
  };
  const scoped = (Array.isArray(d.audit) ? d.audit : []).filter((entry) => {
    if (!entry) return false;
    if (uAccess.isGlobal) return true;
    if (entry.actor === u.id) return true;
    const br = entryBranchOf(entry);
    if (!br || !uAccess.branches.includes(br)) return false;
    if (uAccess.teamScope === "inside" || uAccess.teamScope === "outside") {
      const team = entry.team || (entry.employeeKey ? (teamByKey.get(entry.employeeKey) || dqMockEmpTeam(d, entry.employeeKey)) : "");
      return team === uAccess.teamScope;
    }
    return true;
  });
  const compositeActors = new Map();
  const compositeMeta = new Map();
  const compositeKeyOf = (entry) => {
    const tType = String(entry.targetType || "").trim();
    const tKey = String(entry.employeeKey || entry.targetId || "").trim();
    if (!tType || !tKey || tKey === "-" || tType === "system") return "";
    return tType + "|" + (entry.period || "-") + "|" + tKey;
  };
  for (const entry of scoped) {
    const ck = compositeKeyOf(entry);
    if (!ck) continue;
    let set = compositeActors.get(ck);
    if (!set) {
      set = new Set();
      compositeActors.set(ck, set);
    }
    if (entry.actor) set.add(entry.actor);
    const prev = compositeMeta.get(ck);
    compositeMeta.set(ck, {
      compositeKey: ck,
      targetType: entry.targetType,
      period: entry.period || "",
      targetId: entry.targetId || "",
      targetName: entry.targetName || entry.employeeKey || entry.targetId || "",
      employeeKey: entry.employeeKey || "",
      branch: entryBranchOf(entry) || entry.branch || "ALL",
      count: (prev ? prev.count : 0) + 1,
      lastAt: prev && prev.lastAt > String(entry.at || "") ? prev.lastAt : String(entry.at || ""),
    });
  }
  const concurrentEdits = [];
  for (const [ck, actorSet] of compositeActors.entries()) {
    if (actorSet.size >= 2) {
      concurrentEdits.push({ ...compositeMeta.get(ck), actors: [...actorSet] });
    }
  }
  concurrentEdits.sort((a, z) => String(z.lastAt).localeCompare(String(a.lastAt)));

  const actionsSet = new Set();
  const actorsMap = new Map();
  const branchesSet = new Set();
  for (const entry of scoped) {
    if (entry.action) actionsSet.add(entry.action);
    if (entry.actor && !actorsMap.has(entry.actor)) {
      actorsMap.set(entry.actor, { id: entry.actor, name: entry.actorName || entry.actor });
    }
    const br = entryBranchOf(entry);
    if (br) branchesSet.add(br);
  }
  const fromDate = String(b?.fromDate || "").trim();
  const toDate = String(b?.toDate || "").trim();
  const branchFilter = b?.branch ? dqNormalizeBranch(b.branch) || String(b.branch).trim().toUpperCase() : "";
  const actorFilter = String(b?.actor || "").trim();
  const empFilter = String(b?.employee || "").trim();
  const empFilterFold = dqGroupFold(empFilter);
  const actionFilter = String(b?.action || "").trim();
  const targetTypeFilter = String(b?.targetType || "").trim();
  const qFilter = dqGroupFold(b?.q || "");
  const vnDateOf = (iso) => {
    const ms = Date.parse(String(iso || ""));
    if (!Number.isFinite(ms)) return String(iso || "").slice(0, 10);
    return new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
  };
  const filtered = [];
  for (let i = scoped.length - 1; i >= 0; i--) {
    const entry = scoped[i];
    if (fromDate && vnDateOf(entry.at) < fromDate) continue;
    if (toDate && vnDateOf(entry.at) > toDate) continue;
    if (branchFilter && entryBranchOf(entry) !== branchFilter && entry.branch !== branchFilter) continue;
    if (actorFilter && entry.actor !== actorFilter) continue;
    if (actionFilter && entry.action !== actionFilter) continue;
    if (targetTypeFilter && entry.targetType !== targetTypeFilter) continue;
    if (empFilter) {
      const ek = String(entry.employeeKey || "");
      if (ek !== empFilter && !ek.includes(empFilter) && !String(entry.targetId || "").includes(empFilter) && !dqGroupFold(entry.targetName || "").includes(empFilterFold)) {
        continue;
      }
    }
    if (qFilter) {
      const hay = dqGroupFold([entry.actor, entry.actorName, entry.roleLabel, entry.branch, entry.action, entry.targetType, entry.targetId, entry.targetName, entry.employeeKey, entry.period, entry.summary, entry.reason, entry.detail].join(" "));
      if (!hay.includes(qFilter)) continue;
    }
    const ck = compositeKeyOf(entry);
    const actors = ck ? compositeActors.get(ck) : null;
    const isConc = !!(actors && actors.size >= 2);
    filtered.push({ ...entry, concurrentEdit: isConc, concurrentActors: isConc ? [...actors] : [] });
  }
  const page = Math.max(1, parseInt(b?.page, 10) || 1);
  const pageSize = Math.min(200, Math.max(1, parseInt(b?.pageSize, 10) || 50));
  return {
    ok: true,
    total: filtered.length,
    page,
    pageSize,
    items: filtered.slice((page - 1) * pageSize, page * pageSize),
    facets: {
      actions: [...actionsSet].sort(),
      actors: [...actorsMap.values()].sort((a, z) => String(a.id).localeCompare(String(z.id))),
      branches: [...branchesSet].sort(),
    },
    concurrentEdits,
  };
}

function dqBuildAnnualSalaryReport(d, uAccess, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const normBr = (v) => (v ? dqNormalizeBranch(v) || String(v).trim() : "");
  const allowedBranches = Array.isArray(uAccess.branches) && uAccess.branches.length
    ? uAccess.branches.slice()
    : uAccess.isGlobal
      ? DQ_BRANCHES.slice()
      : [];
  const reqBranch = normBr(o.branch);
  if (reqBranch) {
    if (!DQ_BRANCHES.includes(reqBranch)) {
      throw Object.assign(new Error("Chi nhánh không hợp lệ: " + reqBranch + "."), { status: 400 });
    }
    if (!uAccess.isGlobal && !allowedBranches.includes(reqBranch)) {
      throw Object.assign(new Error("Bạn không có quyền xem dữ liệu chi nhánh " + reqBranch + "."), { status: 403 });
    }
  }
  const targetBranches = reqBranch ? [reqBranch] : allowedBranches;
  const targetBranchSet = new Set(targetBranches);

  const groupList = Array.isArray(d.employeeGroups) ? d.employeeGroups : Object.values(d.employeeGroups || {});
  const groupByKey = new Map(groupList.filter((g) => g && g.key).map((g) => [g.key, g]));
  const isDeptScoped =
    !uAccess.isGlobal && (uAccess.teamScope === "inside" || uAccess.teamScope === "outside");
  const inTeamScope = (k) => {
    if (!isDeptScoped) return true;
    const g = groupByKey.get(k);
    return !!(g && g.team === uAccess.teamScope);
  };

  const batchList = Array.isArray(d.batches) ? d.batches : Object.values(d.batches || {});
  const batchByKey = new Map();
  const yearSet = new Set([String(new Date().getFullYear())]);
  const batchYearSet = new Set();
  for (const b of batchList) {
    if (!b || !/^\d{4}-\d{2}$/.test(String(b.period || ""))) continue;
    const br = normBr(b.branch);
    batchByKey.set(b.period + "|" + br, b);
    if (!targetBranchSet.has(br)) continue;
    const y = String(b.period).slice(0, 4);
    yearSet.add(y);
    const hasData = (Array.isArray(b.rows) && b.rows.length > 0) || (Array.isArray(b.employees) && b.employees.length > 0);
    if (hasData) batchYearSet.add(y);
  }
  for (const p of Array.isArray(d.payments) ? d.payments : []) {
    if (!p || p.voided || !/^\d{4}-\d{2}$/.test(String(p.period || ""))) continue;
    const br = normBr(String(p.key || "").split("|")[0]);
    if (!targetBranchSet.has(br)) continue;
    yearSet.add(String(p.period).slice(0, 4));
  }
  const availableYears = [...yearSet].sort((a, z) => z.localeCompare(a));
  const latestBatchYear = [...batchYearSet].sort((a, z) => z.localeCompare(a))[0];
  const reqYear = o.year != null ? String(o.year).trim() : "";
  const year = /^\d{4}$/.test(reqYear) ? reqYear : latestBatchYear || availableYears[0];
  if (!availableYears.includes(year)) {
    availableYears.push(year);
    availableYears.sort((a, z) => z.localeCompare(a));
  }

  const filterTeam = o.team != null ? String(o.team).trim() : "";
  const filterEmp = o.employment != null ? String(o.employment).trim().toUpperCase() : "";
  const filterQ = dqGroupFold(o.q || "");

  const usersByKey = new Map();
  for (const usr of Array.isArray(d.users) ? d.users : []) {
    if (usr && usr.key && !usersByKey.has(usr.key)) usersByKey.set(usr.key, usr);
  }
  const profilesByKey = new Map();
  for (const pr of Array.isArray(d.salaryProfiles) ? d.salaryProfiles : Object.values(d.salaryProfiles || {})) {
    if (pr && pr.key) profilesByKey.set(pr.key, pr);
  }

  const months = [];
  const monthByMm = new Map();
  for (let m = 1; m <= 12; m++) {
    const mm = String(m).padStart(2, "0");
    const period = year + "-" + mm;
    const meta = {
      month: m,
      mm,
      period,
      presentBranches: [],
      missingBranches: [],
      publishedBranches: [],
      lockedBranches: [],
      employeeCount: 0,
      totalEstimate: 0,
      totalPaid: 0,
      totalRemaining: 0,
      totalOverpaid: 0,
      status: "missing",
    };
    months.push(meta);
    monthByMm.set(mm, meta);
  }

  const empMap = new Map();
  const empKeysByBaseKey = new Map();
  const getOrCreateEmp = (baseKey, fallbackName, metaInfo) => {
    const cleanFallback = String(fallbackName || "").trim();
    const isRealName = Boolean(
      cleanFallback &&
        cleanFallback !== baseKey &&
        cleanFallback !== String(baseKey || "").split("|").slice(1).join("|"),
    );
    const existingKeys = empKeysByBaseKey.get(baseKey) || [];
    let matchedKey = "";
    if (existingKeys.length) {
      if (!isRealName) {
        matchedKey = existingKeys[0];
      } else {
        for (const ek of existingKeys) {
          const ex = empMap.get(ek);
          if (ex && (!ex.name || ex.name === ek || ex.name === ex.employeeId || dqNamesLikelySame(ex.name, cleanFallback))) {
            matchedKey = ek;
            break;
          }
        }
      }
    }
    if (matchedKey && empMap.has(matchedKey)) {
      const existing = empMap.get(matchedKey);
      const isNewerWork = Boolean(
        metaInfo &&
          metaInfo.hasWork &&
          metaInfo.period &&
          (!existing.latestActivePeriod || metaInfo.period >= existing.latestActivePeriod),
      );
      if (
        isRealName &&
        (!existing.name ||
          existing.name === matchedKey ||
          existing.name === existing.employeeId ||
          isNewerWork)
      ) {
        existing.name = cleanFallback;
      }
      if (isNewerWork) {
        existing.latestActivePeriod = metaInfo.period;
        if (metaInfo.team) existing.team = metaInfo.team;
        if (metaInfo.employment) existing.employment = metaInfo.employment;
      }
      return existing;
    }
    let targetKey = baseKey;
    let isSplit = false;
    if (existingKeys.length > 0 && isRealName) {
      isSplit = true;
      const slug = dqGroupFold(cleanFallback).replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || String(existingKeys.length + 1);
      targetKey = baseKey + "::" + slug;
      if (empMap.has(targetKey)) {
        targetKey = baseKey + "::" + slug + "_" + (existingKeys.length + 1);
      }
      for (const ek of existingKeys) {
        const ex = empMap.get(ek);
        if (ex) {
          ex.idSplitConflict = true;
          ex.baseKey = baseKey;
        }
      }
    }
    const parts = String(baseKey || "").split("|");
    const br = normBr(parts[0]) || parts[0] || "";
    const empId = parts.slice(1).join("|");
    const grp = groupByKey.get(baseKey);
    const prof = profilesByKey.get(baseKey);
    const usr = usersByKey.get(baseKey);
    const displayName =
      (isRealName ? cleanFallback : "") ||
      String(prof?.name || "").trim() ||
      String(grp?.name || "").trim() ||
      String(usr?.name || "").trim() ||
      cleanFallback ||
      baseKey;
    const rec = {
      key: targetKey,
      baseKey,
      idSplitConflict: isSplit,
      branch: br,
      employeeId: empId,
      name: displayName,
      team: (metaInfo && metaInfo.team) || grp?.team || "",
      employment: (metaInfo && metaInfo.employment) || grp?.employment || "",
      latestActivePeriod: metaInfo && metaInfo.hasWork ? metaInfo.period || "" : "",
      months: {},
      monthsWithPayroll: 0,
      monthsPaid: 0,
      monthsPublished: 0,
      totalEstimate: 0,
      totalPaid: 0,
      totalRemaining: 0,
      totalOverpaid: 0,
      totalRegular: 0,
      totalOt: 0,
      totalDays: 0,
      totalHeldSalary: 0,
      totalTetReserve: 0,
    };
    empMap.set(targetKey, rec);
    existingKeys.push(targetKey);
    empKeysByBaseKey.set(baseKey, existingKeys);
    return rec;
  };

  const batchCountedEmpPeriod = new Set();
  const crossMapByMm = new Map();
  for (const meta of months) {
    const period = meta.period;
    const mm = meta.mm;
    const crossMap = dqBuildCrossBranchActivityMap(d, period);
    crossMapByMm.set(mm, crossMap);
    for (const br of targetBranches) {
      const batch = batchByKey.get(period + "|" + br);
      const hasRows = !!(batch && Array.isArray(batch.rows) && batch.rows.length > 0);
      const hasEmps = !!(batch && Array.isArray(batch.employees) && batch.employees.length > 0);
      if (!hasRows && !hasEmps) {
        meta.missingBranches.push(br);
        continue;
      }
      meta.presentBranches.push(br);
      if (batch.published) meta.publishedBranches.push(br);
      if (batch.locked) meta.lockedBranches.push(br);

      let empEntries = [];
      if (hasRows) {
        const rowsByKey = new Map();
        for (const r of batch.rows) {
          if (!r || !r.key) continue;
          if (!rowsByKey.has(r.key)) rowsByKey.set(r.key, []);
          rowsByKey.get(r.key).push(r);
        }
        empEntries = [...rowsByKey.keys()]
          .filter(inTeamScope)
          .map((k) => {
            const kRows = rowsByKey.get(k) || [];
            const hr = (d.hrProfiles && d.hrProfiles[k]) || {};
            const grp = groupByKey.get(k) || {};
            const nm = kRows[0]?.name || profilesByKey.get(k)?.name || grp.name || "";
            const hasCrossBranchWork = dqHasCrossBranchActivity(crossMap, br, nm);
            const pos = hr.position || profilesByKey.get(k)?.positionCode || grp.positionCode || "";
            return calculateEmployee(
              batch,
              k,
              (d.terms || {})[period + "|" + k],
              kRows,
              dqSummarizeApprovedDeductions(d?.deductions, period, k),
              { hasCrossBranchWork, position: pos },
            );
          });
      } else {
        empEntries = batch.employees.filter((e) => e && e.key && inTeamScope(e.key));
      }

      for (const c of empEntries) {
        const k = c.key;
        const est = Number.isFinite(c.estimate) ? c.estimate : null;
        const allPayRecords = (Array.isArray(d.payments) ? d.payments : []).filter(
          (p) => p && p.key === k && p.period === period,
        );
        const payRecords = allPayRecords.filter((p) => !p.voided);
        const paid = allPayRecords.length
          ? payRecords.reduce((s, p) => s + (Number(p.amount) || 0), 0)
          : Number(c.payment?.paid) || 0;
        const rem = Number.isFinite(est) ? Math.max(0, est - paid) : null;
        const over = Number.isFinite(est) ? Math.max(0, paid - est) : null;
        const reg = Number(c.regular) || 0;
        const ot = Number(c.ot) || 0;
        const days = Number(c.days) || 0;
        const held = Number(c.terms && c.terms.heldSalary) || 0;
        const tet = Number(c.terms && c.terms.tetReserve) || 0;
        const payCnt = payRecords.length || (paid > 0 ? 1 : 0);
        const hasCrossBranchWork = dqHasCrossBranchActivity(crossMap, br, c.name || groupByKey.get(k)?.name || "");
        const emp = getOrCreateEmp(k, c.name, {
          period,
          hasWork: reg + ot > 0 || (Number(c.base) || 0) > 0 || hasCrossBranchWork,
          team: c.terms?.team || groupByKey.get(k)?.team || "",
          employment: c.terms?.employment || groupByKey.get(k)?.employment || "",
        });
        const zeroWorkThisMonth = reg + ot <= 0 && (Number(c.base) || 0) <= 0 && !hasCrossBranchWork;
        const monthNote = String((d.terms && d.terms[period + "|" + k]?.note) || c.terms?.note || "").trim();
        const markedResignedOrUnpaid = dqIsResignedOrUnpaidLeaveText((c.name || emp.name || "") + " " + monthNote);

        emp.months[mm] = {
          period,
          hasBatch: true,
          published: !!batch.published,
          locked: !!batch.locked,
          estimate: est,
          paid,
          remaining: rem,
          overpaid: over,
          regular: reg,
          ot,
          days,
          heldSalary: held,
          tetReserve: tet,
          paymentCount: payCnt,
          allowanceExcluded: !!(c.allowanceExcluded || zeroWorkThisMonth),
          hasCrossBranchWork,
          resignedInMonth: zeroWorkThisMonth,
          note: monthNote,
          markedResignedOrUnpaid,
        };
        emp.monthsWithPayroll += 1;
        if (paid > 0) emp.monthsPaid += 1;
        if (batch.published) emp.monthsPublished += 1;
        if (est != null) emp.totalEstimate += est;
        emp.totalPaid += paid;
        if (rem != null) emp.totalRemaining += rem;
        if (over != null) emp.totalOverpaid += over;
        emp.totalRegular += reg;
        emp.totalOt += ot;
        emp.totalDays += days;
        emp.totalHeldSalary += held;
        emp.totalTetReserve += tet;

        meta.employeeCount += 1;
        if (est != null) meta.totalEstimate += est;
        meta.totalPaid += paid;
        if (rem != null) meta.totalRemaining += rem;
        if (over != null) meta.totalOverpaid += over;
        batchCountedEmpPeriod.add(period + "|" + k);
      }
    }
    if (targetBranches.length > 0 && meta.presentBranches.length === targetBranches.length) {
      meta.status = "complete";
    } else if (meta.presentBranches.length > 0) {
      meta.status = "partial";
    } else {
      meta.status = "missing";
    }
  }

  for (const p of Array.isArray(d.payments) ? d.payments : []) {
    if (!p || p.voided) continue;
    const period = String(p.period || "");
    if (!period.startsWith(year + "-") || period.length !== 7) continue;
    const mm = period.slice(5, 7);
    const meta = monthByMm.get(mm);
    if (!meta) continue;
    const k = String(p.key || "");
    const br = normBr(k.split("|")[0]);
    if (!targetBranchSet.has(br) || !inTeamScope(k)) continue;
    if (batchCountedEmpPeriod.has(period + "|" + k)) continue;
    const amt = Number(p.amount) || 0;
    if (amt <= 0) continue;
    const emp = getOrCreateEmp(k, "");
    if (!emp.months[mm]) {
      emp.months[mm] = {
        period,
        hasBatch: false,
        published: false,
        locked: false,
        estimate: null,
        paid: 0,
        remaining: null,
        overpaid: null,
        regular: 0,
        ot: 0,
        days: 0,
        heldSalary: 0,
        tetReserve: 0,
        paymentCount: 0,
      };
      emp.monthsPaid += 1;
    }
    emp.months[mm].paid += amt;
    emp.months[mm].paymentCount += 1;
    emp.totalPaid += amt;
    meta.totalPaid += amt;
  }

  const archiveMap = d.resignedArchive && typeof d.resignedArchive === "object" ? d.resignedArchive : {};
  const archivedEmployees = [];
  const allEmployeesRaw = [...empMap.values()]
    .filter((e) => {
      if (filterTeam === "__none__" && e.team) return false;
      if (filterTeam && filterTeam !== "__none__" && e.team !== filterTeam) return false;
      if (filterEmp && e.employment !== filterEmp) return false;
      if (filterQ && !dqGroupFold(e.name + " " + e.key).includes(filterQ)) return false;
      return true;
    })
    .map((e) => {
      const mNums = months
        .filter((m) => m.status !== "missing" && m.presentBranches.includes(e.branch))
        .map((m) => m.mm);
      let consecZero = 0;
      let lastActivePeriod = "";
      let resignedSincePeriod = "";
      let resignedOver1Month = false;
      let rejoinedInMonth = false;
      let resignedReason = "";
      for (const mm of mNums) {
        const md = e.months[mm];
        const hasCross = dqHasCrossBranchActivity(crossMapByMm.get(mm), e.branch, e.name);
        const worked = Boolean(
          !(md && md.markedResignedOrUnpaid) &&
            (hasCross || (md && (md.regular > 0 || md.ot > 0 || md.paid > 0 || md.hasCrossBranchWork))),
        );
        if (worked) {
          if (resignedOver1Month) rejoinedInMonth = true;
          consecZero = 0;
          resignedOver1Month = false;
          resignedReason = "";
          lastActivePeriod = year + "-" + mm;
        } else if (lastActivePeriod || (md && (md.hasBatch || md.markedResignedOrUnpaid))) {
          consecZero += 1;
          if (consecZero === 1) resignedSincePeriod = year + "-" + mm;
          if (consecZero >= 1) {
            resignedOver1Month = true;
            rejoinedInMonth = false;
            resignedReason = md && md.markedResignedOrUnpaid
              ? "Nghỉ ngang / Nghỉ không lương"
              : "Không có dữ liệu tháng kế tiếp";
          }
        }
      }
      const nameOrHrUnpaid = dqIsResignedOrUnpaidLeaveText(
        e.name +
          " " +
          String((d.hrProfiles && d.hrProfiles[e.key]?.note) || "") +
          " " +
          String((profilesByKey.get(e.key)?.note) || ""),
      );
      if (nameOrHrUnpaid) {
        resignedOver1Month = true;
        rejoinedInMonth = false;
        if (!resignedSincePeriod) {
          resignedSincePeriod = mNums.length ? year + "-" + mNums[mNums.length - 1] : year;
        }
        resignedReason = "Nghỉ ngang / Nghỉ không lương";
      }
      const archEntry = archiveMap[dqGroupFold(e.name)];
      const restoredFromArchive = !!(archEntry && (archEntry.lastKey !== e.key || rejoinedInMonth));
      if (resignedOver1Month) {
        archivedEmployees.push({
          key: e.key,
          branch: e.branch,
          employeeId: e.employeeId,
          name: e.name,
          lastActivePeriod,
          resignedSincePeriod,
          resignedReason: resignedReason || "Không có dữ liệu tháng kế tiếp",
          totalPaid: e.totalPaid,
          totalEstimate: e.totalEstimate,
          totalRegular: Math.round(e.totalRegular * 100) / 100,
          totalOt: Math.round(e.totalOt * 100) / 100,
        });
      }
      return {
        ...e,
        lastActivePeriod,
        resignedSincePeriod,
        resignedOver1Month,
        resignedReason: resignedOver1Month ? (resignedReason || "Không có dữ liệu tháng kế tiếp") : "",
        rejoinedInMonth,
        restoredFromArchive,
        totalRegular: Math.round(e.totalRegular * 100) / 100,
        totalOt: Math.round(e.totalOt * 100) / 100,
        totalDays: Math.round(e.totalDays * 100) / 100,
      };
    })
    .sort(
      (a, z) =>
        z.totalPaid - a.totalPaid ||
        z.totalEstimate - a.totalEstimate ||
        String(a.name).localeCompare(String(z.name), "vi"),
    );

  for (const [nf, arch] of Object.entries(archiveMap)) {
    if (!arch || !nf) continue;
    if (reqBranch && arch.branch && normBr(arch.branch) !== reqBranch) continue;
    if (!targetBranchSet.has(normBr(arch.branch) || arch.branch)) continue;
    if (archivedEmployees.some((a) => dqGroupFold(a.name) === nf)) continue;
    archivedEmployees.push({
      key: arch.lastKey || "",
      branch: arch.branch || "",
      employeeId: arch.employeeId || "",
      name: arch.name || nf,
      lastActivePeriod: arch.lastActivePeriod || "",
      resignedSincePeriod: arch.resignedSincePeriod || "",
      totalPaid: Number(arch.totalPaid) || 0,
      totalEstimate: Number(arch.totalEstimate) || 0,
      totalRegular: Number(arch.totalRegular) || 0,
      totalOt: Number(arch.totalOt) || 0,
    });
  }

  const excludeResigned = o.excludeResignedOver1Month === true;
  const employees = excludeResigned
    ? allEmployeesRaw.filter((e) => !e.resignedOver1Month)
    : allEmployeesRaw;

  const missingMonths = months.filter((m) => m.status === "missing").map((m) => m.mm);
  const partialMonths = months.filter((m) => m.status === "partial").map((m) => m.mm);
  const completeMonths = months.filter((m) => m.status === "complete").map((m) => m.mm);

  const totals = {
    employeeCount: employees.length,
    archivedCount: archivedEmployees.length,
    totalPaid: employees.reduce((s, e) => s + e.totalPaid, 0),
    totalEstimate: employees.reduce((s, e) => s + e.totalEstimate, 0),
    totalRemaining: employees.reduce((s, e) => s + e.totalRemaining, 0),
    totalOverpaid: employees.reduce((s, e) => s + e.totalOverpaid, 0),
    totalRegular: Math.round(employees.reduce((s, e) => s + e.totalRegular, 0) * 100) / 100,
    totalOt: Math.round(employees.reduce((s, e) => s + e.totalOt, 0) * 100) / 100,
    totalHeldSalary: employees.reduce((s, e) => s + e.totalHeldSalary, 0),
    totalTetReserve: employees.reduce((s, e) => s + e.totalTetReserve, 0),
    monthsWithAnyData: completeMonths.length + partialMonths.length,
    missingMonthCount: missingMonths.length,
    partialMonthCount: partialMonths.length,
    completeMonthCount: completeMonths.length,
  };

  return {
    year,
    availableYears,
    branch: reqBranch || "",
    targetBranches,
    months,
    missingMonths,
    partialMonths,
    completeMonths,
    employees,
    archivedEmployees,
    totals,
  };
}

function dqComputeAlerts(d, uAccess, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const normBr = (v) => (v ? dqNormalizeBranch(v) || String(v).trim() : "");
  const filterBranch = normBr(o.branch);
  const filterPeriod = o.period ? String(o.period).trim() : "";
  const filterCategory = o.category ? String(o.category).trim() : "";
  const filterSeverity = o.severity ? String(o.severity).trim() : "";
  const includeSheetsCheck = o.includeSheetsCheck === true;

  const teamOfKey = (key) => {
    const g = (d.employeeGroups || []).find((x) => x && x.key === key);
    if (g && (g.team === "inside" || g.team === "outside")) return g.team;
    const p = (d.salaryProfiles || []).find((x) => x && x.key === key);
    if (p && (p.team === "inside" || p.team === "outside")) return p.team;
    return "";
  };
  const checkDeptScope = (key) => {
    if (!uAccess || uAccess.isGlobal) return true;
    if (uAccess.teamScope !== "inside" && uAccess.teamScope !== "outside") return true;
    return teamOfKey(key) === uAccess.teamScope;
  };
  const isBranchAllowed = (br) => {
    if (!br) return !!(uAccess && uAccess.isGlobal);
    return !!(
      (uAccess && uAccess.isGlobal) ||
      (Array.isArray(uAccess?.branches) && uAccess.branches.includes(br))
    );
  };
  const isEmpInScope = (key) => {
    const br = String(key || "").split("|")[0];
    if (!isBranchAllowed(br)) return false;
    if (filterBranch && br !== filterBranch) return false;
    return checkDeptScope(key);
  };

  const alertMap = new Map();
  const isValidIsoPeriod = (p) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(p || ""));
  const isValidIsoDate = (s) =>
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    !Number.isNaN(Date.parse(s + "T00:00:00Z")) &&
    new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;
  const addAlert = (a) => {
    if (!a || !a.id || alertMap.has(a.id)) return;
    if (filterCategory && a.category !== filterCategory) return;
    if (filterSeverity && a.severity !== filterSeverity) return;
    alertMap.set(a.id, a);
  };

  const deleted = d.deletedEmployees || {};
  const allGroups = (d.employeeGroups || []).filter(
    (g) => g && g.key && !deleted[g.key] && isEmpInScope(g.key),
  );
  const allBatches = Array.isArray(d.batches) ? d.batches : [];
  const periodsWithBatches = new Set();
  for (const b of allBatches) {
    if (b && isValidIsoPeriod(b.period)) {
      periodsWithBatches.add(String(b.period));
    }
  }

  const targetPeriods = filterPeriod ? [filterPeriod] : [...periodsWithBatches].sort();
  const scopedBranchList = filterBranch
    ? isBranchAllowed(filterBranch)
      ? [filterBranch]
      : []
    : uAccess?.isGlobal
      ? ["NVK", "LVT", "CLT", "CTDM"]
      : (uAccess?.branches || []).slice();

  for (const per of targetPeriods) {
    if (!periodsWithBatches.has(per)) continue;
    for (const br of scopedBranchList) {
      const hasBatch = allBatches.some((b) => b && b.period === per && b.branch === br);
      if (hasBatch) continue;
      const activeInBr = allGroups.filter(
        (g) => g.branch === br && (!g.sourcePeriod || String(g.sourcePeriod) <= per),
      );
      if (activeInBr.length > 0) {
        addAlert({
          id: "missing_branch_batch|" + per + "|" + br,
          category: "missing_attendance",
          rule: "missing_branch_batch",
          severity: "high",
          title: "Chi nhánh " + br + " chưa có bảng công kỳ " + per,
          detail: activeInBr.length + " nhân viên đang hoạt động tại " + br + " chưa có chấm công.",
          branch: br,
          employeeKey: "",
          period: per,
          targetTab: "payroll",
          targetId: per + "|" + br,
        });
      }
    }
  }

  for (let bIdx = 0; bIdx < allBatches.length; bIdx++) {
    const batch = allBatches[bIdx];
    if (!batch || typeof batch !== "object") continue;
    const bPeriod = String(batch.period || "").trim();
    const bBranch = normBr(batch.branch || "");
    if (filterBranch && bBranch !== filterBranch) continue;
    if (filterPeriod && bPeriod !== filterPeriod) continue;
    if (bBranch && !isBranchAllowed(bBranch)) continue;

    if (!isValidIsoPeriod(bPeriod)) {
      addAlert({
        id: "malformed_db_record|batch|" + (batch.id || bIdx),
        category: "sync_or_format_error",
        rule: "malformed_db_record",
        severity: "high",
        title: "Kỳ bảng công không hợp lệ: " + bPeriod,
        detail: "Định dạng kỳ lương phải là YYYY-MM.",
        branch: bBranch,
        employeeKey: "",
        period: bPeriod,
        targetTab: "payroll",
        targetId: String(batch.id || bIdx),
      });
      continue;
    }

    const rows = Array.isArray(batch.rows) ? batch.rows : [];
    const rowsByKey = new Map();
    let hasScopedRows = false;

    for (let idx = 0; idx < rows.length; idx++) {
      const r = rows[idx];
      if (!r || !r.key || deleted[r.key]) {
        if (!r || !r.key) {
          addAlert({
            id: "malformed_db_record|row_nokey|" + bPeriod + "|" + bBranch + "|" + idx,
            category: "sync_or_format_error",
            rule: "malformed_db_record",
            severity: "high",
            title: "Dòng chấm công thiếu mã nhân viên (" + bBranch + " · " + bPeriod + ")",
            detail: "Dòng thứ " + (idx + 1) + " bị thiếu employee key.",
            branch: bBranch,
            employeeKey: "",
            period: bPeriod,
            targetTab: "payroll",
            targetId: bPeriod + "|" + bBranch,
          });
        }
        continue;
      }
      if (!isEmpInScope(r.key)) continue;
      hasScopedRows = true;
      if (!rowsByKey.has(r.key)) rowsByKey.set(r.key, []);
      rowsByKey.get(r.key).push(r);

      const dateStr = String(r.date || "").trim();
      const regNum = Number(r.regular);
      const otNum = Number(r.ot);
      if (
        !isValidIsoDate(dateStr) ||
        r.regular === null ||
        r.ot === null ||
        !Number.isFinite(regNum) ||
        !Number.isFinite(otNum)
      ) {
        addAlert({
          id: "malformed_db_record|row|" + bPeriod + "|" + r.key + "|" + (dateStr || idx),
          category: "sync_or_format_error",
          rule: "malformed_db_record",
          severity: "high",
          title: "Dữ liệu chấm công sai định dạng: " + (r.name || r.key),
          detail: "Ngày (" + (dateStr || "trống") + ") hoặc giờ công không hợp lệ.",
          branch: bBranch,
          employeeKey: r.key,
          period: bPeriod,
          targetTab: "payroll",
          targetId: r.key,
        });
      }

      const hasIn = !!String(r.in || "").trim();
      const hasOut = !!String(r.out || "").trim();
      if ((hasIn && !hasOut) || (!hasIn && hasOut)) {
        addAlert({
          id: "incomplete_checkin_out|" + r.key + "|" + (dateStr || idx),
          category: "missing_attendance",
          rule: "incomplete_checkin_out",
          severity: "high",
          title: "Thiếu giờ vào/ra: " + (r.name || r.key) + " (" + (dateStr || bPeriod) + ")",
          detail: hasIn
            ? "Có giờ vào (" + r.in + ") nhưng thiếu giờ ra."
            : "Có giờ ra (" + r.out + ") nhưng thiếu giờ vào.",
          branch: bBranch,
          employeeKey: r.key,
          period: bPeriod,
          targetTab: "payroll",
          targetId: r.key,
        });
      }

      const warnText = String(r.warning || "").trim();
      if (warnText) {
        addAlert({
          id: "attendance_warning|" + r.key + "|" + (dateStr || idx),
          category: "missing_attendance",
          rule: "attendance_warning",
          severity: /lỗi|thiếu|sai|không hợp lệ|bất thường/i.test(warnText)
            ? "high"
            : "medium",
          title: "Cảnh báo chấm công: " + (r.name || r.key) + " (" + (dateStr || bPeriod) + ")",
          detail: warnText,
          branch: bBranch,
          employeeKey: r.key,
          period: bPeriod,
          targetTab: "payroll",
          targetId: r.key,
        });
      }

      if (
        r.total !== undefined &&
        r.total !== null &&
        r.total !== "" &&
        Number.isFinite(regNum) &&
        Number.isFinite(otNum) &&
        Number.isFinite(Number(r.total)) &&
        Math.abs(regNum + otNum - Number(r.total)) > 0.04
      ) {
        addAlert({
          id: "row_hours_mismatch|" + r.key + "|" + (dateStr || idx),
          category: "payroll_mismatch",
          rule: "row_hours_mismatch",
          severity: "high",
          title: "Sai lệch tổng giờ dòng công: " + (r.name || r.key),
          detail: "Công thường + OT ≠ tổng dòng công.",
          branch: bBranch,
          employeeKey: r.key,
          period: bPeriod,
          targetTab: "payroll",
          targetId: r.key,
        });
      }
    }

    for (const g of allGroups) {
      if (g.branch !== bBranch) continue;
      if (g.sourcePeriod && String(g.sourcePeriod) > bPeriod) continue;
      if (!rowsByKey.has(g.key)) {
        addAlert({
          id: "employee_no_attendance|" + bPeriod + "|" + g.key,
          category: "missing_attendance",
          rule: "employee_no_attendance",
          severity: "medium",
          title: "Chưa có dòng chấm công: " + (g.name || g.key) + " (" + bPeriod + ")",
          detail: "Nhân viên chưa có bản ghi chấm công trong kỳ " + bPeriod + ".",
          branch: bBranch,
          employeeKey: g.key,
          period: bPeriod,
          targetTab: "payroll",
          targetId: g.key,
        });
      }
    }

    if (
      batch.published === true &&
      batch.contentUpdatedAt &&
      batch.publishedAt &&
      String(batch.contentUpdatedAt) > String(batch.publishedAt) &&
      (uAccess?.isGlobal ||
        (uAccess?.teamScope !== "inside" && uAccess?.teamScope !== "outside") ||
        hasScopedRows)
    ) {
      addAlert({
        id: "stale_published|" + bPeriod + "|" + bBranch,
        category: "payroll_mismatch",
        rule: "stale_published",
        severity: "high",
        title: "Bảng lương đã công bố có thay đổi nội dung mới (" + bBranch + " · " + bPeriod + ")",
        detail: "Dữ liệu công/lương thay đổi sau lần công bố cuối.",
        branch: bBranch,
        employeeKey: "",
        period: bPeriod,
        targetTab: "payroll",
        targetId: bPeriod + "|" + bBranch,
      });
    }

    for (const [key, empRows] of rowsByKey.entries()) {
      const terms = d.terms?.[bPeriod + "|" + key] || null;
      const empName = empRows[0]?.name || key;

      if (
        terms &&
        terms.rate !== undefined &&
        terms.rate !== null &&
        (!Number.isFinite(Number(terms.rate)) || Number(terms.rate) < 0)
      ) {
        addAlert({
          id: "malformed_db_record|terms|" + bPeriod + "|" + key,
          category: "sync_or_format_error",
          rule: "malformed_db_record",
          severity: "high",
          title: "Mức lương lưu không hợp lệ: " + empName,
          detail: "Giá trị rate = " + String(terms.rate) + " cho kỳ " + bPeriod + ".",
          branch: bBranch,
          employeeKey: key,
          period: bPeriod,
          targetTab: "payroll",
          targetId: key,
        });
      }

      if (!terms || !(Number(terms.rate) > 0)) {
        addAlert({
          id: "missing_salary_config|" + bPeriod + "|" + key,
          category: "incomplete_profile",
          rule: "missing_salary_config",
          severity: "high",
          title: "Chưa cấu hình mức lương: " + empName + " (" + bPeriod + ")",
          detail: "Chưa có mức lương (> 0) cho kỳ " + bPeriod + ".",
          branch: bBranch,
          employeeKey: key,
          period: bPeriod,
          targetTab: "payroll",
          targetId: key,
        });
      }

      let emp = { estimate: null, problems: [] };
      try {
        emp = calculateEmployee(batch, key, terms, empRows);
      } catch (err) {
        emp = { estimate: null, problems: ["Cấu hình lương chưa hợp lệ: " + err.message] };
      }
      const calcErrs = (emp.problems || []).filter((p) =>
        /Giờ công chưa hợp lệ|Thiếu giờ chuẩn\/ngày|Chưa tính được lương từ dữ liệu hiện tại|Cấu hình lương chưa hợp lệ/i.test(
          String(p || ""),
        ),
      );
      if (calcErrs.length > 0) {
        addAlert({
          id: "calc_problem|" + bPeriod + "|" + key,
          category: "payroll_mismatch",
          rule: "calc_problem",
          severity: "critical",
          title: "Lỗi tính lương: " + empName + " (" + bPeriod + ")",
          detail: calcErrs.join("; "),
          branch: bBranch,
          employeeKey: key,
          period: bPeriod,
          targetTab: "payroll",
          targetId: key,
        });
      }

      if (Number.isFinite(emp.estimate) && emp.estimate < 0) {
        addAlert({
          id: "negative_net_pay|" + bPeriod + "|" + key,
          category: "payroll_mismatch",
          rule: "negative_net_pay",
          severity: "critical",
          title: "Thực nhận âm: " + empName + " (" + bPeriod + ")",
          detail: "Thực nhận ước tính âm.",
          branch: bBranch,
          employeeKey: key,
          period: bPeriod,
          targetTab: "payroll",
          targetId: key,
        });
      }

      const paid = (d.payments || [])
        .filter((p) => p && p.key === key && p.period === bPeriod && !p.voided)
        .reduce((s, p) => s + Number(p.amount || 0), 0);
      const remaining = Number.isFinite(emp.estimate) ? Math.max(0, emp.estimate - paid) : 0;
      const overpaid = Number.isFinite(emp.estimate) ? Math.max(0, paid - emp.estimate) : 0;

      if (overpaid > 0) {
        addAlert({
          id: "overpaid_salary|" + bPeriod + "|" + key,
          category: "payroll_mismatch",
          rule: "overpaid_salary",
          severity: "high",
          title: "Chi trả vượt lương: " + empName + " (" + bPeriod + ")",
          detail: "Đã chi vượt " + Math.round(overpaid).toLocaleString("vi-VN") + "đ.",
          branch: bBranch,
          employeeKey: key,
          period: bPeriod,
          targetTab: "payments",
          targetId: key,
        });
      }

      if (Number(emp.estimate) > 0 && remaining > 0) {
        if (batch.locked) {
          addAlert({
            id: "locked_unpaid|" + bPeriod + "|" + key,
            category: "unpaid_payroll",
            rule: "locked_unpaid",
            severity: "critical",
            title: "Kỳ đã khóa sổ nhưng chưa thanh toán hết: " + empName,
            detail: "Còn lại " + Math.round(remaining).toLocaleString("vi-VN") + "đ.",
            branch: bBranch,
            employeeKey: key,
            period: bPeriod,
            targetTab: "payments",
            targetId: key,
          });
        } else if (batch.published) {
          addAlert({
            id: "published_unpaid|" + bPeriod + "|" + key,
            category: "unpaid_payroll",
            rule: "published_unpaid",
            severity: "medium",
            title: "Kỳ đã công bố còn lương chưa thanh toán: " + empName,
            detail: "Còn lại " + Math.round(remaining).toLocaleString("vi-VN") + "đ.",
            branch: bBranch,
            employeeKey: key,
            period: bPeriod,
            targetTab: "payments",
            targetId: key,
          });
        }
      }
    }
  }

  for (const [slot, t] of Object.entries(d.terms || {})) {
    const parts = String(slot || "").split("|");
    if (parts.length < 3) continue;
    const tPeriod = parts[0];
    const tKey = parts.slice(1).join("|");
    if (deleted[tKey] || !isEmpInScope(tKey)) continue;
    if (filterPeriod && tPeriod !== filterPeriod) continue;
    const tBr = normBr(tKey.split("|")[0]);
    if (!isValidIsoPeriod(tPeriod)) {
      addAlert({
        id: "malformed_db_record|terms_period|" + slot,
        category: "sync_or_format_error",
        rule: "malformed_db_record",
        severity: "high",
        title: "Kỳ mức lương không hợp lệ: " + slot,
        detail: "Kỳ lương phải có định dạng YYYY-MM hợp lệ.",
        branch: tBr,
        employeeKey: tKey,
        period: tPeriod,
        targetTab: "payroll",
        targetId: tKey,
      });
    }
    if (
      t &&
      t.rate !== undefined &&
      t.rate !== null &&
      (!Number.isFinite(Number(t.rate)) || Number(t.rate) < 0)
    ) {
      addAlert({
        id: "malformed_db_record|terms|" + tPeriod + "|" + tKey,
        category: "sync_or_format_error",
        rule: "malformed_db_record",
        severity: "high",
        title: "Mức lương lưu không hợp lệ: " + tKey,
        detail: "Giá trị rate = " + String(t.rate) + " cho kỳ " + tPeriod + ".",
        branch: tBr,
        employeeKey: tKey,
        period: tPeriod,
        targetTab: "payroll",
        targetId: tKey,
      });
    }
  }

  const userKeySet = new Set((d.users || []).map((x) => x && x.key).filter(Boolean));
  for (const g of allGroups) {
    if (!g.team || !g.employment) {
      addAlert({
        id: "missing_group_or_employment|" + g.key,
        category: "incomplete_profile",
        rule: "missing_group_or_employment",
        severity: "medium",
        title: "Chưa phân nhóm/loại hình: " + (g.name || g.key),
        detail: "Thiếu team bộ phận hoặc hình thức làm việc.",
        branch: g.branch,
        employeeKey: g.key,
        period: filterPeriod || "",
        targetTab: "accounts",
        targetId: g.key,
      });
    }
    if (!userKeySet.has(g.key)) {
      addAlert({
        id: "pending_or_missing_account|missing|" + g.key,
        category: "incomplete_profile",
        rule: "pending_or_missing_account",
        severity: "low",
        title: "Nhân viên chưa có tài khoản đăng nhập: " + (g.name || g.key),
        detail: "Chưa tạo hoặc kích hoạt tài khoản.",
        branch: g.branch,
        employeeKey: g.key,
        period: filterPeriod || "",
        targetTab: "accounts",
        targetId: g.key,
      });
    }
  }
  for (const uRec of d.users || []) {
    if (!uRec || uRec.pending !== true) continue;
    const uBr = normBr(uRec.branch || String(uRec.key || "").split("|")[0] || "");
    if (uBr && !isBranchAllowed(uBr)) continue;
    if (filterBranch && uBr !== filterBranch) continue;
    if (
      !uAccess?.isGlobal &&
      (uAccess?.teamScope === "inside" || uAccess?.teamScope === "outside") &&
      uRec.key &&
      !checkDeptScope(uRec.key)
    ) {
      continue;
    }
    addAlert({
      id: "pending_or_missing_account|pending|" + uRec.id,
      category: "incomplete_profile",
      rule: "pending_or_missing_account",
      severity: "low",
      title: "Tài khoản đang chờ duyệt: " + (uRec.name || uRec.id),
      detail: "Đăng ký đang chờ xác minh.",
      branch: uBr,
      employeeKey: uRec.key || "",
      period: filterPeriod || "",
      targetTab: "accounts",
      targetId: uRec.id,
    });
  }

  if (d.hourlyStatus && (d.hourlyStatus.state === "error" || d.hourlyStatus.state === "stale")) {
    addAlert({
      id: "hourly_sync_error|" + d.hourlyStatus.state,
      category: "sync_or_format_error",
      rule: "hourly_sync_error",
      severity: d.hourlyStatus.state === "error" ? "critical" : "high",
      title:
        d.hourlyStatus.state === "error"
          ? "Đồng bộ nguồn tự động mỗi giờ đang lỗi"
          : "Đồng bộ nguồn tự động mỗi giờ bị trễ (stale)",
      detail: d.hourlyStatus.message || "Kiểm tra trigger đồng bộ.",
      branch: filterBranch || "",
      employeeKey: "",
      period: filterPeriod || "",
      targetTab: "sheets",
      targetId: "hourly_sync",
    });
  }

  if (d.branchSyncStatus) {
    const bs = d.branchSyncStatus;
    if (Array.isArray(bs.canKiemTra) && bs.canKiemTra.length > 0) {
      addAlert({
        id: "branch_sync_error|global",
        category: "sync_or_format_error",
        rule: "branch_sync_error",
        severity: "high",
        title: "Đồng bộ chi nhánh có mục cần kiểm tra (" + bs.canKiemTra.length + ")",
        detail: bs.canKiemTra.slice(0, 3).join("; "),
        branch: filterBranch || "",
        employeeKey: "",
        period: filterPeriod || "",
        targetTab: "sheets",
        targetId: "branch_sync",
      });
    }
    if (Array.isArray(bs.results)) {
      for (const rItem of bs.results) {
        if (!rItem) continue;
        const rBr = normBr(rItem.branch || rItem.key || "");
        if (rBr && !isBranchAllowed(rBr)) continue;
        if (filterBranch && rBr && rBr !== filterBranch) continue;
        const hasCkt = Array.isArray(rItem.canKiemTra) && rItem.canKiemTra.length > 0;
        if (rItem.error || rItem.ok === false || hasCkt) {
          addAlert({
            id: "branch_sync_error|" + (rBr || rItem.key || "item"),
            category: "sync_or_format_error",
            rule: "branch_sync_error",
            severity: "high",
            title: "Lỗi đồng bộ lịch/dữ liệu chi nhánh " + (rBr || rItem.key || ""),
            detail: rItem.error || "Đồng bộ trả về lỗi.",
            branch: rBr,
            employeeKey: "",
            period: filterPeriod || "",
            targetTab: "sheets",
            targetId: rBr || "branch_sync",
          });
        }
      }
    }
  }

  if (includeSheetsCheck) {
    const health = d.sheetsHealth || handleRpc("/api/admin/sheets/health", {});
    for (const src of health?.sources || []) {
      if (!src) continue;
      const srcBr = src.key === "CHUNG" ? "" : normBr(src.key);
      if (srcBr && !isBranchAllowed(srcBr)) continue;
      if (filterBranch && srcBr && srcBr !== filterBranch) continue;
      if (!src.connected) {
        addAlert({
          id: "sheets_health_error|disconnected|" + src.key,
          category: "sync_or_format_error",
          rule: "sheets_health_error",
          severity: "critical",
          title: "Không kết nối được nguồn Google Sheets: " + (src.label || src.key),
          detail: src.error || "Kiểm tra kết nối file.",
          branch: srcBr,
          employeeKey: "",
          period: filterPeriod || "",
          targetTab: "sheets",
          targetId: src.key,
        });
      } else if (Array.isArray(src.formatIssues) && src.formatIssues.length > 0) {
        addAlert({
          id: "sheets_health_error|format|" + src.key,
          category: "sync_or_format_error",
          rule: "sheets_health_error",
          severity: "high",
          title: "Cảnh báo định dạng Google Sheets: " + (src.label || src.key),
          detail: src.formatIssues.slice(0, 3).join("; "),
          branch: srcBr,
          employeeKey: "",
          period: filterPeriod || "",
          targetTab: "sheets",
          targetId: src.key,
        });
      }
    }
  }

  const sevRank = { critical: 0, high: 1, medium: 2, low: 3 };
  const alerts = [...alertMap.values()].sort((a, b) => {
    const dr = (sevRank[a.severity] ?? 9) - (sevRank[b.severity] ?? 9);
    if (dr !== 0) return dr;
    const dp = String(b.period || "").localeCompare(String(a.period || ""));
    if (dp !== 0) return dp;
    return String(a.id).localeCompare(String(b.id));
  });

  const byCategory = {
    missing_attendance: 0,
    payroll_mismatch: 0,
    unpaid_payroll: 0,
    incomplete_profile: 0,
    sync_or_format_error: 0,
  };
  let critical = 0;
  let high = 0;
  let medium = 0;
  let low = 0;
  for (const a of alerts) {
    if (a.severity === "critical") critical++;
    else if (a.severity === "high") high++;
    else if (a.severity === "medium") medium++;
    else if (a.severity === "low") low++;
    if (Object.prototype.hasOwnProperty.call(byCategory, a.category)) {
      byCategory[a.category]++;
    }
  }

  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    counts: {
      total: alerts.length,
      critical,
      high,
      medium,
      low,
      byCategory,
    },
    alerts,
  };
}

let db = createMockDb();

const MOBILE_DIR = path.join(ROOT_DIR, "mobile-app");
const DQ_BRANCH_LABELS = {
  NVK: "NVK · Cây Trâm",
  LVT: "LVT",
  CLT: "Củi Lái Thiêu",
  CTDM: "Củi Thủ Dầu Một",
};
const DEFAULT_EMPLOYEE_USER = {
  id: "NVK-01",
  key: "NVK|01",
  name: "Nguyễn Văn A (Demo NV)",
  role: "employee",
  roleKey: "nhan_vien_dong_que",
  roleGroup: "employee",
  roleLabel: "Nhân viên Đồng Quê",
  isPortalUser: false,
  isGlobal: false,
  branches: ["NVK"],
  teamScope: "self",
  changePassword: false,
};

function dqDemoEmployeeEntry() {
  return {
    branch: "NVK",
    period: "2026-12",
    key: "NVK|01",
    name: "Nguyễn Văn A (Demo NV)",
    team: "outside",
    employment: "FT",
    salaryType: "monthly",
    days: 26,
    regular: 208,
    ot: 12,
    holidayDays: 1,
    rate: 7800000,
    base: 7800000,
    overtime: 675000,
    allowance: 500000,
    bonus: 300000,
    advance: 1000000,
    adjustment: 150000,
    bhxh: 630000,
    estimate: 7495000,
    retention: { monthHold: 0, balance: 1500000 },
    payment: {
      paid: 5000000,
      remaining: 2495000,
      records: [
        { id: "pay_demo_1", at: "2026-12-15T10:30:00.000Z", amount: 5000000, byName: "Kế toán (Demo)", note: "Tạm ứng lương đợt 1" },
      ],
    },
    dailyRows: [
      { date: "2026-12-01", in: "08:00", out: "17:00", hours: 8, note: "" },
      { date: "2026-12-02", in: "08:02", out: "17:05", hours: 8, note: "" },
      { date: "2026-12-03", in: "08:00", out: "19:00", hours: 10, note: "OT 2h" },
      { date: "2026-12-04", in: "08:00", out: "", hours: 0, note: "Thiếu giờ ra" },
      { date: "2026-12-24", in: "08:00", out: "17:00", hours: 8, isHoliday: true, note: "Lễ x2" },
    ],
    deductions: [
      { id: "ded_demo_1", category: "advance", categoryLabel: "Tạm ứng", amount: 1000000, date: "2026-12-10", note: "Tạm ứng giữa tháng", status: "confirmed" },
      { id: "ded_demo_2", category: "uniform", categoryLabel: "Đồng phục", amount: 150000, date: "2026-12-05", note: "Áo đồng phục bổ sung", status: "confirmed" },
    ],
  };
}

function handleRpc(action, data = {}, token = "") {
  switch (action) {
    case "/api/status":
      return {
        setupRequired: false,
        secure: true,
        local: true,
        csrf: "local-mock-csrf",
        user: db.loggedOut ? null : db.user,
      };
    case "/api/challenge":
      return {
        salt: "0".repeat(64),
        iterations: 600000,
      };
    case "/api/login": {
      const loginId = String((data && data.id) || "").trim();
      if (/^(NVK|LVT|CLT|CTDM)-/i.test(loginId) || loginId.toLowerCase() === "employee") {
        db.loggedOut = false;
        return {
          token: "local-mock-emp-token",
          user: { ...DEFAULT_EMPLOYEE_USER, id: loginId || "NVK-01" },
        };
      }
      db.loggedOut = false;
      return {
        token: "local-mock-token",
        user: db.user,
      };
    }
    case "/api/logout":
      db.loggedOut = true;
      return { ok: true };
    case "/api/password":
      return { ok: true };
    case "/api/setup":
      db.loggedOut = false;
      return { ok: true, user: db.user };
    case "/api/admin/state": {
      const crossByPeriod = new Map();
      const batchesOut = db.batches.map((b) => {
        if (!Array.isArray(b.rows)) return b;
        if (!crossByPeriod.has(b.period)) {
          crossByPeriod.set(b.period, dqBuildCrossBranchActivityMap(db, b.period));
        }
        const crossMap = crossByPeriod.get(b.period);
        const rowsByKey = new Map();
        for (let i = 0; i < b.rows.length; i++) {
          const r = b.rows[i];
          if (!r || !r.key) continue;
          let list = rowsByKey.get(r.key);
          if (!list) {
            list = [];
            rowsByKey.set(r.key, list);
          }
          list.push(r);
        }
        const employees = [...rowsByKey.keys()].map((k) => {
          const kRows = rowsByKey.get(k) || [];
          const hr = (db.hrProfiles && db.hrProfiles[k]) || {};
          const grp = (db.employeeGroups || []).find((g) => g && g.key === k) || {};
          const sal = (db.salaryProfiles || []).find((s) => s && s.key === k) || {};
          const nm = kRows[0]?.name || sal.name || grp.name || "";
          const br = dqNormalizeBranch(b.branch) || b.branch;
          const calcOut = calculateEmployee(
            b,
            k,
            db.terms[`${b.period}|${k}`],
            kRows,
            undefined,
            {
              hasCrossBranchWork: dqHasCrossBranchActivity(crossMap, br, nm),
              position: hr.position || sal.positionCode || grp.positionCode || "",
            },
          );
          return {
            ...calcOut,
            team: grp.team || sal.team || hr.team || "",
            employment: grp.employment || sal.employment || hr.employment || "",
          };
        });
        return {
          ...b,
          rows: undefined,
          employees,
        };
      });
      return {
        branches: ["NVK", "LVT", "CLT", "CTDM"],
        batches: batchesOut,
        terms: db.terms,
        salaryProfiles: db.salaryProfiles,
        employeeGroups: db.employeeGroups,
        employeeAliases: db.employeeAliases || {},
        users: db.users,
        payments: db.payments,
        requests: db.requests,
        notices: db.notices,
        audit: db.audit,
        cuiFtTaxDefault: dqGetCuiFtTaxDefault(db),
        serverTime: new Date().toISOString(),
      };
    }
    case "/api/admin/cui-tax-config": {
      const nextTax = Math.max(0, Math.round(Number(data?.ftTax)));
      if (!Number.isFinite(nextTax)) {
        throw new Error("Mức thuế FT/OL Củi không hợp lệ.");
      }
      const prevTax = dqGetCuiFtTaxDefault(db);
      db.cuiFtTaxDefault = nextTax;
      dqRecordAudit(db, db.user, {
        action: "cui-tax-config",
        targetType: "config",
        targetId: "cuiFtTaxDefault",
        targetName: "Thuế FT/OL chi nhánh Củi",
        branch: "CTDM",
        beforeData: { cuiFtTaxDefault: prevTax },
        afterData: { cuiFtTaxDefault: nextTax },
        summary: `Đổi mức thuế FT/OL Củi từ ${prevTax}đ sang ${nextTax}đ`,
        confirmed: true,
      });
      return { ok: true, cuiFtTaxDefault: nextTax };
    }
    case "/api/admin/attendance":
      return fs.readFileSync(path.join(ROOT_DIR, "Attendance.html"), "utf8");
    case "/api/admin/import-salary-sheet": {
      const defaultBranch =
        dqNormalizeBranch(data.branch) ||
        String(data.branch || "NVK").trim().toUpperCase();
      const month = String(data.period || "2026-11");
      if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) {
        throw new Error("Tháng phải có dạng YYYY-MM.");
      }
      const rows = Array.isArray(data.rows) ? data.rows : [];
      const applyToTerms = data.applyToTerms !== false;
      const importDeductions = data.importDeductions === true;
      const importAttendance = data.importAttendance === true;
      const batchHolidayDates = dqNormalizeHolidayDates(data.holidayDates, month);
      const hasBatchHolidayProp = Array.isArray(data.holidayDates);
      const sourceName = String(data.source || "Bảng lương tháng " + month).trim().slice(0, 120);
      const nowIso = new Date().toISOString();
      const maxMonthDays = standardDays(month, "full");

      let profileCount = 0;
      let appliedTerms = 0;
      let batchRows = 0;
      const attendanceByBranch = {};
      const attendanceSlotIndex = new Map();
      const attendanceHasKey = new Set();

      const upsertAttendanceRow = (brKey, rowObj) => {
        attendanceByBranch[brKey] = attendanceByBranch[brKey] || [];
        const slotKey = brKey + "|" + rowObj.key + "|" + rowObj.date;
        if (attendanceSlotIndex.has(slotKey)) {
          attendanceByBranch[brKey][attendanceSlotIndex.get(slotKey)] = rowObj;
        } else {
          attendanceSlotIndex.set(slotKey, attendanceByBranch[brKey].length);
          attendanceByBranch[brKey].push(rowObj);
        }
        attendanceHasKey.add(brKey + "|" + rowObj.key);
      };

      const knownByBranchName = new Map();
      const knownKeysSet = new Set();
      const pushDir = (br, keyVal, nm) => {
        const f = dqGroupFold(nm);
        if (!br || !f) return;
        const dk = br + "|" + f;
        const arr = knownByBranchName.get(dk) || [];
        if (!arr.includes(keyVal)) arr.push(keyVal);
        knownByBranchName.set(dk, arr);
      };
      (db.employeeGroups || []).forEach((g) => {
        knownKeysSet.add(g.key);
        pushDir(g.branch || String(g.key || "").split("|")[0], g.key, g.name);
      });
      const resolveAlias = (k) => {
        const aliases = db.employeeAliases || {};
        let cur = String(k || "");
        const seen = new Set([cur]);
        for (let i = 0; i < 10; i++) {
          const next = aliases[cur]?.targetKey;
          if (!next || seen.has(next)) break;
          seen.add(next);
          cur = next;
        }
        return cur;
      };
      const aliasTargetByBranchName = new Map();
      for (const [aliasKey, info] of Object.entries(db.employeeAliases || {})) {
        if (!info || !info.targetKey) continue;
        const aBr = String(aliasKey).split("|")[0];
        const resolved = resolveAlias(info.targetKey);
        if (aBr && info.sourceNameFold && resolved) {
          const dk = aBr + "|" + info.sourceNameFold;
          const arr = aliasTargetByBranchName.get(dk) || [];
          if (!arr.includes(resolved)) arr.push(resolved);
          aliasTargetByBranchName.set(dk, arr);
        }
      }
      (db.batches || []).forEach((bt) => {
        (bt.rows || []).forEach((rw) => pushDir(bt.branch, rw.key, rw.name));
      });

      const processedInImport = new Map();
      const idConflicts = [];
      const rejoinedFromArchive = [];
      const prevPunchMapByBranch = new Map();
      for (const bt of db.batches || []) {
        if (!bt || bt.period !== month || !Array.isArray(bt.rows)) continue;
        const pm = prevPunchMapByBranch.get(bt.branch) || new Map();
        for (const rw of bt.rows) {
          if (rw && rw.key && rw.date) pm.set(`${rw.key}|${rw.date}`, rw);
        }
        prevPunchMapByBranch.set(bt.branch, pm);
      }
      const namesLikelySame = (a, b) => {
        if (!a || !b) return false;
        if (a === b) return true;
        return (a.length >= 4 && b.includes(a)) || (b.length >= 4 && a.includes(b));
      };

      rows.forEach((r) => {
        const rowBranch = dqNormalizeBranch(r.branch || defaultBranch) || defaultBranch;
        let rawEmpId = String(r.id ?? r.employeeId ?? "")
          .trim()
          .replace(/^['‘’"“”`]+/, "")
          .trim();
        const nameFold = dqGroupFold(r.name);
        const dirKey = rowBranch + "|" + nameFold;
        if (!rawEmpId) {
          const cands = knownByBranchName.get(dirKey) || [];
          if (rowBranch !== "CTDM" && cands.length === 1) {
            rawEmpId = cands[0].split("|").slice(1).join("|");
          } else {
            const aliasCands = aliasTargetByBranchName.get(dirKey) || [];
            rawEmpId =
              aliasCands.length === 1
                ? aliasCands[0].split("|").slice(1).join("|")
                : slugIdLocal(r.name);
          }
        }
        let key = `${rowBranch}|${rawEmpId}`;
        const aliasedKey = resolveAlias(key);
        if (aliasedKey !== key) {
          const aliasInfo = (db.employeeAliases || {})[key] || null;
          const aliasSrcFold = aliasInfo?.sourceNameFold || "";
          const targetProf = db.salaryProfiles.find((p) => p.key === aliasedKey);
          const targetGrp = db.employeeGroups.find((g) => g.key === aliasedKey);
          const targetKnownNameFold = dqGroupFold(targetProf?.name || targetGrp?.name || "");
          const prevProc = processedInImport.get(aliasedKey);
          const aliasNameMismatch =
            !!nameFold &&
            (((aliasSrcFold || targetKnownNameFold) &&
              (!aliasSrcFold || !namesLikelySame(nameFold, aliasSrcFold)) &&
              (!targetKnownNameFold || !namesLikelySame(nameFold, targetKnownNameFold))) ||
              (prevProc && prevProc.nameFold && !namesLikelySame(nameFold, prevProc.nameFold)));
          if (!aliasNameMismatch) {
            key = aliasedKey;
          }
        }
        const curIdPart = key.split("|").slice(1).join("|");
        if (!/^\d+$/.test(curIdPart)) {
          const aliasCands = aliasTargetByBranchName.get(dirKey) || [];
          const numericAliasCands = aliasCands.filter((c) => /^\d+$/.test(String(c).split("|").slice(1).join("|")));
          if (numericAliasCands.length === 1) {
            key = numericAliasCands[0];
          } else if (aliasCands.length === 1 && !knownKeysSet.has(key)) {
            key = aliasCands[0];
          } else {
            const knownCands = knownByBranchName.get(dirKey) || [];
            const numericKnownCands = knownCands.filter((c) => {
              const cid = String(c).split("|").slice(1).join("|");
              if (!/^\d+$/.test(cid)) return false;
              const kp = db.salaryProfiles.find((p) => p.key === c);
              const kg = db.employeeGroups.find((g) => g.key === c);
              const kn = dqGroupFold(kp?.name || kg?.name || "");
              return !kn || !nameFold || namesLikelySame(nameFold, kn);
            });
            if (numericKnownCands.length === 1) {
              key = numericKnownCands[0];
            } else if (knownCands.length === 1 && !knownKeysSet.has(key)) {
              key = knownCands[0];
            }
          }
        }
        const rowHasAttendance =
          (Array.isArray(r.dailyHours) && r.dailyHours.length > 0) ||
          Number(r.regularHours || 0) > 0;
        let prevProcSame = processedInImport.get(key);
        if (
          prevProcSame &&
          prevProcSame.nameFold &&
          nameFold &&
          !namesLikelySame(prevProcSame.nameFold, nameFold)
        ) {
          const origKey = key;
          const origIdPart = key.split("|").slice(1).join("|");
          key = `${rowBranch}|${origIdPart}__${slugIdLocal(r.name)}`;
          idConflicts.push({
            key: origKey,
            splitToKey: key,
            branch: rowBranch,
            id: origIdPart,
            previousName: prevProcSame.rawName || prevProcSame.nameFold,
            newName: String(r.name || "").trim(),
          });
          prevProcSame = processedInImport.get(key);
        }
        if (prevProcSame && prevProcSame.hasAttendance && !rowHasAttendance) {
          return;
        }
        processedInImport.set(key, {
          nameFold: nameFold || prevProcSame?.nameFold || "",
          rawName: String(r.name || "").trim() || prevProcSame?.rawName || "",
          hasAttendance: rowHasAttendance || !!prevProcSame?.hasAttendance,
        });
        const idPart = key.split("|").slice(1).join("|");
        const empName = String(r.name || idPart).trim().slice(0, 120);
        const rawGroup = String(r.group || r.team || "").trim().toUpperCase();
        const prevProfile = db.salaryProfiles.find((p) => p.key === key) || null;
        const prevGroupEntry = db.employeeGroups.find((g) => g.key === key) || null;
        const team =
          rawGroup === "INSIDE" || rawGroup.includes("TRONG")
            ? "inside"
            : rawGroup === "OUTSIDE" ||
                rawGroup.includes("NGOAI") ||
                rawGroup.includes("NGOÀI")
              ? "outside"
              : prevProfile?.team || prevGroupEntry?.team || "";
        const groupLabel =
          team === "inside"
            ? "TEAM TRONG"
            : team === "outside"
              ? "TEAM NGOÀI"
              : String(r.group || prevProfile?.group || "").trim().slice(0, 40);
        const rawPos = dqNormalizePositionCode(r.positionCode || r.level || r.employment || "");
        const rate = nonNegNum(r.rate, 0);
        const rawType =
          r.type === "hourly" ||
          ["PT", "PT1", "PT2", "PT3", "PT4", "TC"].includes(rawPos) ||
          String(r.employment || "").toUpperCase() === "PT"
            ? "hourly"
            : "monthly";
        const type = rawType === "hourly" && rate >= 500000 ? "monthly" : rawType;
        const effectiveRawPos =
          type === "monthly" &&
          ["PT", "PT1", "PT2", "PT3", "PT4", "TC"].includes(rawPos)
            ? ""
            : rawPos;
        const effectiveRawEmp =
          type === "monthly" &&
          String(r.employment || "").trim().toUpperCase() === "PT"
            ? ""
            : r.employment || "";
        const hoursPerDay = type === "monthly" ? nonNegNum(r.hoursPerDay > 0 ? r.hoursPerDay : 9, 9, 24) : 0;
        const ftKind =
          type === "monthly" &&
          (r.ftKind === "stay" ||
            effectiveRawPos === "OL" ||
            String(effectiveRawEmp).trim().toUpperCase() === "OL" ||
            hoursPerDay >= 12)
            ? "stay"
            : "normal";
        const employment =
          type === "hourly" ? "PT" : ftKind === "stay" ? "OL" : "FT";
        const positionCode =
          ftKind === "stay" || employment === "OL"
            ? "OL"
            : effectiveRawPos || (type === "hourly" ? "PT" : "FT");

        const prevExistingName = String(prevGroupEntry?.name || prevProfile?.name || "").trim();
        const idOwnerChanged = Boolean(
          prevExistingName &&
            nameFold &&
            !namesLikelySame(dqGroupFold(prevExistingName), nameFold),
        );
        const hasNewerProfile = Boolean(
          prevProfile && prevProfile.sourcePeriod && String(month) < String(prevProfile.sourcePeriod),
        );
        const skipZeroHrOverwrite = Boolean(!rowHasAttendance && prevProfile && idOwnerChanged);
        const prevIsManual = !!(
          !idOwnerChanged &&
          prevGroupEntry &&
          (prevGroupEntry.manual === true ||
            prevGroupEntry.source === "Quản trị cập nhật trên web")
        );
        const finalTeam = prevIsManual ? prevGroupEntry.team || team || "" : team || (!idOwnerChanged ? prevGroupEntry?.team : "") || "";
        const finalEmp = prevIsManual
          ? String(prevGroupEntry.employment || "").trim().toUpperCase() || employment
          : employment || (!idOwnerChanged ? String(prevGroupEntry?.employment || "").trim().toUpperCase() : "") || "";
        const finalCanon = finalEmp
          ? dqCanonicalizeEmploymentFields({
              employment: finalEmp,
              positionCode: finalEmp === "OL" ? "OL" : positionCode,
              type: finalEmp === "PT" ? "hourly" : "monthly",
              ftKind: finalEmp === "OL" ? "stay" : ftKind,
              hoursPerDay: finalEmp === "OL" ? 12 : finalEmp === "PT" ? 0 : hoursPerDay,
            })
          : { type, employment, positionCode, ftKind, hoursPerDay };
        const finalGroupLabel =
          finalTeam === "inside"
            ? "TEAM TRONG"
            : finalTeam === "maintenance"
              ? "SỬA CHỮA"
              : finalTeam === "outside"
                ? "TEAM NGOÀI"
                : groupLabel;

        const profile = {
          key,
          branch: rowBranch,
          id: idPart,
          name: empName,
          group: finalGroupLabel,
          ...(finalTeam ? { team: finalTeam } : {}),
          employment: finalCanon.employment,
          positionCode: finalCanon.positionCode,
          type: finalCanon.type,
          hoursPerDay: finalCanon.hoursPerDay,
          ftKind: finalCanon.ftKind,
          rate,
          manual: true,
          sourcePeriod: month,
          source: String(r.source || sourceName).slice(0, 160),
          updatedAt: nowIso,
          updatedBy: db.user.id,
        };
        if (!hasNewerProfile && !skipZeroHrOverwrite) {
          const existingIdx = db.salaryProfiles.findIndex((p) => p.key === key);
          if (existingIdx >= 0) db.salaryProfiles[existingIdx] = profile;
          else db.salaryProfiles.push(profile);
        }
        profileCount++;

        if ((finalTeam || finalCanon.employment || idOwnerChanged) && !hasNewerProfile && !skipZeroHrOverwrite) {
          const prevNameFold = dqGroupFold(prevGroupEntry?.name || prevProfile?.name || "");
          const isNumericKey = /^\d+$/.test(idPart);
          const nameChangedOnReusedId =
            isNumericKey &&
            !!nameFold &&
            !!prevNameFold &&
            !namesLikelySame(nameFold, prevNameFold);
          if (nameChangedOnReusedId) {
            idConflicts.push({
              key,
              previousName: prevGroupEntry?.name || prevProfile?.name || "",
              currentName: empName,
              period: month,
            });
          }
          const gEntry = {
            key,
            branch: rowBranch,
            name: empName || prevGroupEntry?.name || idPart,
            team: nameChangedOnReusedId
              ? team || prevGroupEntry?.team || ""
              : prevIsManual
                ? prevGroupEntry.team || team || ""
                : team || prevGroupEntry?.team || "",
            employment: nameChangedOnReusedId
              ? employment || prevGroupEntry?.employment || ""
              : prevIsManual
                ? prevGroupEntry.employment || employment || ""
                : employment || prevGroupEntry?.employment || "",
            ...(prevIsManual && !nameChangedOnReusedId ? { manual: true } : {}),
            positionCode,
            source: nameChangedOnReusedId
              ? sourceName
              : prevIsManual
                ? prevGroupEntry.source || "Quản trị cập nhật trên web"
                : sourceName,
            sourcePeriod: month,
            updatedAt: nowIso,
            updatedBy: db.user.id,
          };
          const gIdx = db.employeeGroups.findIndex((g) => g.key === key);
          if (gIdx >= 0) db.employeeGroups[gIdx] = gEntry;
          else db.employeeGroups.push(gEntry);
          if (nameChangedOnReusedId && db.hrProfiles && db.hrProfiles[key]) {
            db.hrProfiles[key].name = empName;
            db.hrProfiles[key].updatedAt = nowIso;
          }
        }
        const archStore = db.resignedArchive && typeof db.resignedArchive === "object" ? db.resignedArchive : {};
        if (nameFold && archStore[nameFold]) {
          const archRec = archStore[nameFold];
          archRec.restoredAt = nowIso;
          archRec.restoredKey = key;
          rejoinedFromArchive.push({
            name: empName,
            previousKey: archRec.lastKey || "",
            newKey: key,
            lastActivePeriod: archRec.lastActivePeriod || "",
          });
        }

        if (applyToTerms) {
          const slot = `${month}|${key}`;
          const prev = db.terms[slot] || {};
          const pickNum = (field) =>
            importDeductions && r[field] != null && r[field] !== ""
              ? Number(r[field])
              : Number(prev[field] ?? 0);
          const rowHolidayDates = dqNormalizeHolidayDates(
            Array.isArray(r.holidayDates)
              ? r.holidayDates
              : hasBatchHolidayProp
                ? batchHolidayDates
                : prev.holidayDates,
            month,
          );
          const monthFullDays = standardDays(month, "full");
          const rawStdDays =
            r.standardDays !== undefined && r.standardDays !== null && r.standardDays !== ""
              ? Number(r.standardDays)
              : prev.standardDays !== undefined && prev.standardDays !== null
                ? Number(prev.standardDays)
                : null;
          const validStdDays =
            rawStdDays !== null &&
            Number.isFinite(rawStdDays) &&
            rawStdDays >= 1 &&
            rawStdDays <= 31
              ? Math.round(rawStdDays * 100) / 100
              : null;
          const daysModeVal =
            r.daysMode === "full" || r.daysMode === "minus2"
              ? r.daysMode
              : validStdDays === monthFullDays
                ? "full"
                : validStdDays === monthFullDays - 2
                  ? "minus2"
                  : prev.daysMode || "minus2";
          const customStdDays =
            validStdDays !== null && validStdDays !== standardDays(month, daysModeVal)
              ? validStdDays
              : null;
          const rawOtherBonus =
            importDeductions && r.otherBonus != null && r.otherBonus !== ""
              ? Number(r.otherBonus)
              : Number(prev.otherBonus ?? 0);
          const otherBonusVal =
            Number.isFinite(rawOtherBonus) && rawOtherBonus > 0 ? rawOtherBonus : 0;
          const negBonusAdj =
            Number.isFinite(rawOtherBonus) && rawOtherBonus < 0
              ? Math.abs(rawOtherBonus)
              : 0;

          db.terms[slot] = {
            ...validateTerms({
              type,
              ftKind,
              daysMode: daysModeVal,
              rate,
              hoursPerDay,
              otRate: prev.otRate ?? null,
              allowance: pickNum("allowance"),
              advance: pickNum("advance"),
              adjustment: pickNum("adjustment") + negBonusAdj,
              heldSalary: pickNum("heldSalary"),
              tetReserve: pickNum("tetReserve"),
              socialInsurance: pickNum("socialInsurance"),
              aiaInsurance: pickNum("aiaInsurance"),
              ...(prev.incomeTaxOverride !== undefined && prev.incomeTaxOverride !== null && prev.incomeTaxOverride !== ""
                ? { incomeTaxOverride: prev.incomeTaxOverride }
                : {}),
              ...(otherBonusVal > 0 ? { otherBonus: otherBonusVal } : {}),
              ...(customStdDays !== null ? { standardDays: customStdDays } : {}),
              positionCode,
              ...(rowHolidayDates.length ? { holidayDates: rowHolidayDates } : {}),
              note: String(
                r.note || prev.note || `Nạp bảng lương ${month} (${sourceName})`,
              ).slice(0, 1000),
            }),
            updatedAt: nowIso,
          };
          appliedTerms++;

          const existingBatch = db.batches.find(
            (b) => b.period === month && b.branch === rowBranch,
          );
          if (existingBatch && !existingBatch.locked) {
            if (hasBatchHolidayProp) {
              if (batchHolidayDates.length) existingBatch.holidayDates = batchHolidayDates;
              else delete existingBatch.holidayDates;
            }
            existingBatch.published = false;
            existingBatch.publishedAt = null;
            existingBatch.updatedAt = nowIso;
          }
        }

        if (
          importAttendance &&
          (Array.isArray(r.dailyHours) || Number(r.regularHours || 0) >= 0)
        ) {
          const shiftLabel =
            (team === "inside" ? "TEAM TRONG" : team === "outside" ? "TEAM NGOÀI" : "Củi") +
            " · " +
            (type === "monthly"
              ? positionCode + " " + hoursPerDay + "h"
              : positionCode + " theo giờ");
          let addedForPerson = 0;
          for (const dh of Array.isArray(r.dailyHours) ? r.dailyHours : []) {
            const rawDateStr = String(dh?.date || "").trim();
            if (!/^20\d{2}-\d{2}-\d{2}$/.test(rawDateStr)) continue;
            const dayNum = Number(rawDateStr.slice(8, 10));
            if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > maxMonthDays)
              continue;
            const dStr = rawDateStr.startsWith(month + "-")
              ? rawDateStr
              : month + "-" + String(dayNum).padStart(2, "0");
            if (dh?.hours == null || dh?.hours === "" || String(dh.hours).trim() === "")
              continue;
            const hVal = Number(dh.hours);
            if (!Number.isFinite(hVal) || hVal < 0 || hVal > 24) continue;
            const regVal = Math.round(hVal * 100) / 100;
            let otVal = 0;
            if (dh?.ot != null && dh?.ot !== "" && String(dh.ot).trim() !== "") {
              const rawOt = Number(dh.ot);
              if (Number.isFinite(rawOt) && rawOt >= 0 && rawOt <= 24) {
                otVal = Math.round(Math.min(24 - regVal, rawOt) * 100) / 100;
              }
            }
            const totalVal = Math.round((regVal + otVal) * 100) / 100;
            const prevRow = prevPunchMapByBranch.get(rowBranch)?.get(`${key}|${dStr}`);
            const inStr = String(dh?.in || prevRow?.in || "").trim().slice(0, 10);
            const outStr = String(dh?.out || prevRow?.out || "").trim().slice(0, 10);
            const dhShift = String(dh?.shift ?? prevRow?.shift ?? "").trim().slice(0, 200) || shiftLabel;
            const rawShiftsInput =
              Array.isArray(dh?.shifts) && dh.shifts.length > 0
                ? dh.shifts
                : Array.isArray(prevRow?.shifts)
                  ? prevRow.shifts
                  : [];
            const shiftsArr = dqSanitizeShifts(rawShiftsInput, dhShift);
            upsertAttendanceRow(rowBranch, {
              key,
              id: idPart,
              branch: rowBranch,
              name: empName,
              date: dStr,
              regular: regVal,
              ot: otVal,
              total: totalVal,
              rawHours: totalVal,
              positionCode,
              adjusted: false,
              adjustmentNote: "",
              warning: "",
              shift: dhShift,
              ...(shiftsArr.length > 1 ? { shifts: shiftsArr } : {}),
              in: inStr,
              out: outStr,
            });
            addedForPerson++;
          }
          if (!addedForPerson && !attendanceHasKey.has(rowBranch + "|" + key)) {
            const summaryHrs = Math.max(
              0,
              Math.round(Number(r.regularHours || 0) * 100) / 100,
            );
            if (summaryHrs > 0) {
              const pmSplit = String(month).match(/^(\d{4})-(\d{2})$/);
              const daysInM = pmSplit
                ? new Date(Number(pmSplit[1]), Number(pmSplit[2]), 0).getDate()
                : 30;
              const baseCap =
                type === "hourly"
                  ? 8
                  : Number(hoursPerDay) > 0
                    ? Math.min(24, Number(hoursPerDay))
                    : 9;
              const dailyCap =
                summaryHrs > baseCap * daysInM
                  ? Math.min(24, Math.ceil((summaryHrs / daysInM) * 100) / 100)
                  : baseCap;
              let remHrs = summaryHrs;
              for (let dIdx = 1; dIdx <= daysInM && remHrs > 0.001; dIdx++) {
                const dayHrs =
                  dIdx === daysInM
                    ? Math.min(24, Math.round(remHrs * 100) / 100)
                    : Math.round(Math.min(dailyCap, remHrs) * 100) / 100;
                if (!(dayHrs > 0)) break;
                const dStr = month + "-" + String(dIdx).padStart(2, "0");
                upsertAttendanceRow(rowBranch, {
                  key,
                  id: idPart,
                  branch: rowBranch,
                  name: empName,
                  date: dStr,
                  regular: dayHrs,
                  ot: 0,
                  total: dayHrs,
                  rawHours: dayHrs,
                  positionCode,
                  adjusted: false,
                  adjustmentNote: "",
                  warning: "",
                  shift: shiftLabel + " · Phân bổ từ tổng công",
                  in: "",
                  out: "",
                });
                remHrs = Math.round((remHrs - dayHrs) * 100) / 100;
              }
            } else {
              upsertAttendanceRow(rowBranch, {
                key,
                id: idPart,
                branch: rowBranch,
                name: empName,
                date: month + "-01",
                regular: 0,
                ot: 0,
                total: 0,
                rawHours: 0,
                positionCode,
                adjusted: false,
                adjustmentNote: "",
                warning: "",
                shift: shiftLabel + " · Không phát sinh công",
                in: "",
                out: "",
              });
            }
          }
        }
      });

      if (importAttendance) {
        for (const [brKey, rowsList] of Object.entries(attendanceByBranch)) {
          if (!rowsList.length) continue;
          const bIdx = db.batches.findIndex(
            (b) => b.branch === brKey && b.period === month,
          );
          const batchObj = {
            id: `${brKey}-${month}`,
            branch: brKey,
            period: month,
            published: false,
            publishedAt: null,
            locked: false,
            source: sourceName,
            ...(batchHolidayDates.length ? { holidayDates: batchHolidayDates } : {}),
            rows: rowsList,
            importedAt: nowIso,
            updatedAt: nowIso,
            contentUpdatedAt: nowIso,
          };
          if (bIdx >= 0) db.batches[bIdx] = batchObj;
          else db.batches.push(batchObj);
          batchRows += rowsList.length;
        }
      }

      dqRecordAudit(db, db.user, {
        action: "import-salary-sheet",
        targetType: "salary_sheet",
        targetId: `${month}|${defaultBranch}`,
        targetName: `${defaultBranch} · ${month}`,
        branch: defaultBranch,
        period: month,
        beforeData: null,
        afterData: { profileCount, appliedTerms, batchRows },
        summary: `Nạp bảng lương ${defaultBranch} ${month} (${profileCount} hồ sơ)`,
      });
      const mergeScan = dqScanMergeCandidates(db, { branch: defaultBranch });
      return {
        ok: true,
        count: profileCount,
        branch: defaultBranch,
        period: month,
        appliedTerms,
        batchRows,
        idConflicts,
        rejoinedFromArchive,
        nameMatchCandidates: mergeScan.candidates,
      };
    }
    case "/api/admin/attendance-edit": {
      const month = String(data.period || "");
      const branch = dqNormalizeBranch(data.branch) || String(data.branch || "").toUpperCase();
      const empId = String(data.employeeId || "").trim();
      const key = `${branch}|${empId}`;
      const batch = db.batches.find((b) => b.branch === branch && b.period === month);
      if (!batch || !Array.isArray(batch.rows)) {
        throw new Error("Chưa có kỳ công của quán/tháng này.");
      }
      const confirmReq = dqRequireConfirmCompat(data, `Chỉnh sửa giờ công ${key} kỳ ${month}.`);
      if (confirmReq) return confirmReq;
      const rawChanges = Array.isArray(data.changes)
        ? data.changes
        : data.date
          ? [data]
          : [];
      const r2 = (n) => Math.round(n * 100) / 100;
      const now = new Date().toISOString();
      const existingName =
        batch.rows.find((r) => r.key === key)?.name ||
        db.salaryProfiles.find((p) => p.key === key)?.name ||
        empId;
      for (const item of rawChanges) {
        const dStr = String(item?.date || "").trim();
        if (!/^20\d{2}-\d{2}-\d{2}$/.test(dStr) || !dStr.startsWith(month + "-")) continue;
        const existing = batch.rows.find((r) => r.key === key && r.date === dStr);
        if (item.reset === true) {
          if (!existing) throw new Error("Không có dữ liệu gốc để khôi phục cho ngày " + dStr);
          if (existing.rawRegular != null && existing.rawOt != null) {
            existing.regular = existing.rawRegular;
            existing.ot = existing.rawOt;
            existing.total = r2(existing.regular + existing.ot);
            existing.warning = existing.rawWarning ?? "";
          } else {
            const rawH = Number.isFinite(existing.rawHours) ? existing.rawHours : existing.total;
            existing.regular = r2(rawH);
            existing.ot = 0;
            existing.total = r2(rawH);
          }
          if (Array.isArray(existing.rawShifts) && existing.rawShifts.length > 1) {
            existing.shifts = existing.rawShifts;
          } else {
            delete existing.shifts;
          }
          delete existing.rawShifts;
          existing.adjusted = false;
          existing.adjustmentNote = "";
          continue;
        }
        const regular = r2(nonNegNum(item.regular, 0, 24));
        const ot = r2(Math.min(24 - regular, nonNegNum(item.ot ?? 0, 0, 24)));
        const total = r2(regular + ot);
        const shiftVal =
          item.shift !== undefined ? String(item.shift || "").slice(0, 200) : undefined;
        const inVal = item.in !== undefined ? String(item.in || "").slice(0, 10) : undefined;
        const outVal = item.out !== undefined ? String(item.out || "").slice(0, 10) : undefined;
        const editedShifts = Array.isArray(item.shifts)
          ? dqSanitizeShifts(
              item.shifts,
              shiftVal !== undefined ? shiftVal : existing?.shift || "Điều chỉnh thủ công",
            )
          : null;
        if (existing) {
          if (existing.rawRegular == null) existing.rawRegular = existing.regular;
          if (existing.rawOt == null) existing.rawOt = existing.ot;
          if (existing.rawWarning == null) existing.rawWarning = existing.warning || "";
          if (existing.rawHours == null) existing.rawHours = existing.total;
          if (existing.rawShifts == null && Array.isArray(existing.shifts)) {
            existing.rawShifts = existing.shifts;
          }
          existing.regular = regular;
          existing.ot = ot;
          existing.total = total;
          existing.adjusted = true;
          existing.adjustedAt = now;
          existing.adjustmentNote = String(item.note ?? "").trim() || "Điều chỉnh giờ công trực tiếp";
          if (shiftVal !== undefined) existing.shift = shiftVal;
          if (editedShifts && editedShifts.length > 1) existing.shifts = editedShifts;
          else delete existing.shifts;
          if (inVal !== undefined) existing.in = inVal;
          if (outVal !== undefined) existing.out = outVal;
        } else {
          batch.rows.push({
            key,
            id: empId,
            branch,
            name: existingName,
            date: dStr,
            regular,
            ot,
            total,
            rawHours: 0,
            rawRegular: 0,
            rawOt: 0,
            rawWarning: "",
            adjusted: true,
            adjustedAt: now,
            adjustmentNote: String(item.note ?? "").trim() || "Bổ sung giờ công trực tiếp",
            warning: "",
            shift: shiftVal || "Điều chỉnh thủ công",
            ...(editedShifts && editedShifts.length > 1 ? { shifts: editedShifts } : {}),
            in: inVal || "",
            out: outVal || "",
          });
        }
      }
      batch.rows.sort((a, z) => a.key.localeCompare(z.key) || a.date.localeCompare(z.date));
      batch.updatedAt = now;
      batch.contentUpdatedAt = now;
      dqRecordAudit(db, db.user, {
        action: "attendance-edit",
        targetType: "attendance",
        targetId: `${month}|${key}`,
        targetName: existingName,
        branch,
        employeeKey: key,
        period: month,
        beforeData: { count: rawChanges.length },
        afterData: { count: rawChanges.length, dates: rawChanges.map((c) => c?.date).filter(Boolean) },
        summary: `Sửa ${rawChanges.length} ngày công cho ${existingName} (${month}|${key})`,
        confirmed: data.confirmed === true,
      });
      return { ok: true };
    }
    case "/api/admin/import": {
      const branch = dqNormalizeBranch(data.branch) || String(data.branch || "NVK").toUpperCase();
      const period = String(data.period || "2026-11");
      const nowIso = new Date().toISOString();
      let employees = [];
      if (Array.isArray(data.employees) && data.employees.length) {
        employees = data.employees.map((e) => ({
          ...e,
          problems: Array.isArray(e.problems) ? e.problems : [],
          regular: Number(e.regular ?? e.regularHours ?? 0),
          ot: Number(e.ot ?? 0),
          warnings: Number(e.warnings ?? 0),
          adjustedCount: Number(e.adjustedCount ?? 0),
        }));
      } else if (Array.isArray(data.detail) && data.detail.length) {
        const byKey = new Map();
        for (const r of data.detail) {
          const rawId = String(r?.["ID Người"] ?? r?.id ?? "").trim().replace(/^'+/, "");
          if (!rawId) continue;
          const id = /^\d+$/.test(rawId) ? String(parseInt(rawId, 10)) : rawId;
          const empKey = `${branch}|${id}`;
          const name = String(r?.["Tên"] ?? r?.name ?? id).trim();
          const dm = String(r?.["Ngày"] ?? r?.date ?? "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
          const dateIso = dm ? `${dm[3]}-${dm[2]}-${dm[1]}` : String(r?.date || "").slice(0, 10);
          const reg = Number(r?.["Giờ thường"] ?? r?.regular ?? 0) || 0;
          const ot = Number(r?.["Giờ OT"] ?? r?.ot ?? 0) || 0;
          const warn = String(r?.["Cảnh báo"] ?? r?.warning ?? "").trim();
          if (!byKey.has(empKey)) {
            byKey.set(empKey, {
              key: empKey,
              id,
              name,
              dept: String(r?.["Bộ phận"] ?? r?.dept ?? "").trim(),
              team: String(r?.["Team"] ?? r?.team ?? "").trim(),
              regular: 0,
              ot: 0,
              warnings: 0,
              adjustedCount: 0,
              problems: [],
              rows: [],
            });
          }
          const emp = byKey.get(empKey);
          emp.regular = Math.round((emp.regular + reg) * 100) / 100;
          emp.ot = Math.round((emp.ot + ot) * 100) / 100;
          if (warn) emp.warnings += 1;
          const rawHoursVal = r?.["Giờ quẹt gốc"] ?? r?.rawHours;
          const rawHoursNum =
            rawHoursVal !== undefined && rawHoursVal !== null && rawHoursVal !== ""
              ? Number(rawHoursVal)
              : NaN;
          const totalVal = Math.round((reg + ot) * 100) / 100;
          const rawHours =
            Number.isFinite(rawHoursNum) && rawHoursNum >= 0 && rawHoursNum <= 24
              ? rawHoursNum
              : totalVal;
          const rawRegVal = r?.["Giờ thường gốc"] ?? r?.rawRegular;
          const rawRegNum =
            rawRegVal !== undefined && rawRegVal !== null && rawRegVal !== ""
              ? Number(rawRegVal)
              : NaN;
          const rawOtVal = r?.["Giờ OT gốc"] ?? r?.rawOt;
          const rawOtNum =
            rawOtVal !== undefined && rawOtVal !== null && rawOtVal !== ""
              ? Number(rawOtVal)
              : NaN;
          const adjNote = String(
            r?.["Báo cáo tăng cường / Thay đổi"] ?? r?.adjustmentNote ?? "",
          ).slice(0, 500);
          const adjusted =
            r?.adjusted === true ||
            String(r?.["Đã đổi giờ thực tế"] || "").trim().toUpperCase() === "CÓ" ||
            adjNote.indexOf("Đã đổi:") >= 0 ||
            adjNote.indexOf("Tăng cường") >= 0;
          const posCode = dqNormalizePositionCode(
            r?.["Mã vị trí"] ?? r?.positionCode ?? r?.["Hình thức"] ?? "",
          );
          const rawShifts = Array.isArray(r?.shifts)
            ? dqSanitizeShifts(r.shifts, r?.["Loại ca"] ?? r?.shift ?? "Ca")
            : [];
          const punchesText = String(r?.["Các lần quẹt"] ?? r?.punches ?? "")
            .trim()
            .slice(0, 120);
          if (adjusted) emp.adjustedCount += 1;
          emp.rows.push({
            date: dateIso,
            shift: String(r?.["Loại ca"] ?? r?.shift ?? ""),
            in: String(r?.["Giờ vào"] ?? r?.in ?? ""),
            out: String(r?.["Giờ ra"] ?? r?.out ?? ""),
            regular: reg,
            ot,
            total: totalVal,
            rawHours,
            ...(Number.isFinite(rawRegNum) && Number.isFinite(rawOtNum)
              ? { rawRegular: rawRegNum, rawOt: rawOtNum }
              : !adjusted
                ? { rawRegular: reg, rawOt: ot }
                : {}),
            ...(posCode ? { positionCode: posCode } : {}),
            ...(rawShifts.length > 1 ? { shifts: rawShifts } : {}),
            ...(punchesText ? { punches: punchesText } : {}),
            adjusted,
            adjustmentNote: adjNote,
            warning: warn,
          });
        }
        employees = [...byKey.values()];
      }
      const flatRows = [];
      for (const emp of employees) {
        const empTeamNorm = /TRONG/i.test(emp.team || "")
          ? "inside"
          : /NGO[ÀA]I/i.test(emp.team || "")
            ? "outside"
            : "";
        for (const row of emp.rows || []) {
          flatRows.push({
            ...row,
            key: emp.key,
            id: emp.id,
            branch,
            name: emp.name,
          });
        }
        if (emp.key && Array.isArray(db.employeeGroups) && !db.employeeGroups.some((g) => g && g.key === emp.key)) {
          db.employeeGroups.push({
            key: emp.key,
            branch,
            id: emp.id,
            name: emp.name,
            team: empTeamNorm,
            employment: "",
            manual: false,
            source: data.source || "Attendance",
          });
        }
      }
      const bIdx = db.batches.findIndex(
        (b) => b.branch === branch && b.period === period,
      );
      const batchObj = {
        id: `${branch}-${period}`,
        branch,
        period,
        published: false,
        locked: false,
        source: data.source || "Attendance",
        holidayDates: Array.isArray(data.holidayDates) ? data.holidayDates : [],
        employees,
        ...(flatRows.length ? { rows: flatRows } : {}),
        importedAt: nowIso,
        updatedAt: nowIso,
        contentUpdatedAt: nowIso,
      };
      if (bIdx >= 0) db.batches[bIdx] = batchObj;
      else db.batches.push(batchObj);
      dqRecordAudit(db, db.user, {
        action: "import",
        targetType: "batch",
        targetId: `${period}|${branch}`,
        targetName: `${branch} · ${period}`,
        branch,
        period,
        beforeData: null,
        afterData: { employeeCount: employees.length, branch, period },
        summary: `Nhập chấm công ${period}|${branch} (${employees.length} NV)`,
      });
      return { ok: true, count: employees.length, branch, period };
    }
    case "/api/admin/merge-employee": {
      const sourceKey = String(data.sourceKey || "").trim();
      const targetKey = String(data.targetKey || "").trim();
      if (!sourceKey || !targetKey || !sourceKey.includes("|") || !targetKey.includes("|")) {
        throw Object.assign(new Error("Thiếu Quán + ID của nhân sự nguồn hoặc nhân sự đích."), { status: 400 });
      }
      if (sourceKey === targetKey) {
        throw Object.assign(new Error("Không thể gộp một nhân sự với chính mình."), { status: 400 });
      }
      const sBranch = sourceKey.split("|")[0];
      const tBranch = targetKey.split("|")[0];
      if (sBranch !== tBranch) {
        throw Object.assign(new Error("Chỉ được gộp hai nhân sự trong cùng một chi nhánh."), { status: 400 });
      }
      const targetId = targetKey.split("|").slice(1).join("|");
      const strategy = data.strategy === "prefer_source" ? "prefer_source" : "prefer_target";
      const srcGroup = db.employeeGroups.find((g) => g.key === sourceKey);
      const tgtGroup = db.employeeGroups.find((g) => g.key === targetKey);
      const finalName = String(data.displayName || "").trim() || tgtGroup?.name || srcGroup?.name || targetId;
      const nowIso = new Date().toISOString();
      const migratedPeriods = [];
      const skippedLockedPeriods = [];
      let movedRows = 0;
      for (const batch of db.batches) {
        if (!batch || batch.branch !== tBranch || !Array.isArray(batch.rows)) continue;
        const srcRows = batch.rows.filter((r) => r && r.key === sourceKey);
        const tgtRows = batch.rows.filter((r) => r && r.key === targetKey);
        if (!srcRows.length && !tgtRows.length) continue;
        if (batch.locked) {
          if (srcRows.length) skippedLockedPeriods.push(batch.period);
          continue;
        }
        const other = batch.rows.filter((r) => !r || (r.key !== sourceKey && r.key !== targetKey));
        const byDate = new Map();
        for (const r of tgtRows) byDate.set(r.date, { ...r, name: finalName });
        for (const r of srcRows) {
          const rewritten = { ...r, key: targetKey, id: targetId, name: finalName };
          if (!byDate.has(r.date) || strategy === "prefer_source") {
            byDate.set(r.date, rewritten);
            movedRows++;
          }
        }
        batch.rows = other.concat([...byDate.values()]);
        if (srcRows.length) {
          batch.updatedAt = nowIso;
          batch.contentUpdatedAt = nowIso;
          migratedPeriods.push(batch.period);
        }
      }
      let migratedTerms = 0;
      for (const [slot, val] of Object.entries(db.terms)) {
        if (!slot.endsWith("|" + sourceKey)) continue;
        const per = slot.slice(0, slot.length - sourceKey.length - 1);
        const tSlot = per + "|" + targetKey;
        if (!db.terms[tSlot] || strategy === "prefer_source" || (!(Number(db.terms[tSlot].rate || 0) > 0) && Number(val?.rate || 0) > 0)) {
          db.terms[tSlot] = { ...val, updatedAt: nowIso };
          const termBatch = db.batches.find((b) => b && b.period === per && b.branch === tBranch);
          if (termBatch) {
            termBatch.updatedAt = nowIso;
            termBatch.contentUpdatedAt = nowIso;
          }
        }
        delete db.terms[slot];
        migratedTerms++;
      }
      db.employeeGroups = db.employeeGroups.filter((g) => g.key !== sourceKey);
      if (tgtGroup) {
        tgtGroup.name = finalName;
        tgtGroup.team = strategy === "prefer_source" ? (srcGroup?.team || tgtGroup.team) : (tgtGroup.team || srcGroup?.team || "");
        tgtGroup.employment = strategy === "prefer_source" ? (srcGroup?.employment || tgtGroup.employment) : (tgtGroup.employment || srcGroup?.employment || "");
      }
      db.salaryProfiles = db.salaryProfiles.filter((p) => p.key !== sourceKey);
      const tgtUsers = db.users.filter((u) => u && u.key === targetKey);
      const srcUsers = db.users.filter((u) => u && u.key === sourceKey);
      let removedUsers = [];
      let relinkedUsers = [];
      if (tgtUsers.length) {
        tgtUsers.forEach((u) => { u.name = finalName; });
        if (srcUsers.length) {
          removedUsers = srcUsers.map((u) => u.id);
          db.users = db.users.filter((u) => !u || u.key !== sourceKey);
        }
      } else if (srcUsers.length) {
        srcUsers[0].key = targetKey;
        srcUsers[0].name = finalName;
        relinkedUsers = [srcUsers[0].id];
      }
      let migratedDeductions = 0;
      for (const ded of db.deductions || []) {
        if (!ded || ded.deleted === true || ded.employeeKey !== sourceKey) continue;
        const lockedB = db.batches.find((b) => b && b.period === ded.period && b.branch === tBranch && b.locked);
        if (lockedB) {
          if (ded.period && !skippedLockedPeriods.includes(ded.period)) skippedLockedPeriods.push(ded.period);
          continue;
        }
        ded.employeeKey = targetKey;
        ded.employeeName = finalName;
        migratedDeductions++;
      }
      db.employeeAliases = db.employeeAliases || {};
      for (const info of Object.values(db.employeeAliases)) {
        if (info && info.targetKey === sourceKey) info.targetKey = targetKey;
      }
      db.employeeAliases[sourceKey] = {
        targetKey,
        sourceName: srcGroup?.name || "",
        sourceNameFold: dqGroupFold(srcGroup?.name || ""),
        mergedAt: nowIso,
        mergedBy: db.user.id,
      };
      const result = {
        ok: true,
        sourceKey,
        sourceName: srcGroup?.name || "",
        targetKey,
        targetName: finalName,
        strategy,
        migratedPeriods,
        skippedLockedPeriods,
        movedRows,
        migratedTerms,
        migratedDeductions,
        removedUsers,
        relinkedUsers,
      };
      dqRecordAudit(db, db.user, {
        action: "merge-employee",
        targetType: "employee",
        targetId: targetKey,
        targetName: finalName,
        branch: tBranch,
        employeeKey: targetKey,
        beforeData: { sourceKey, targetKey },
        afterData: { targetKey, targetName: finalName, movedRows, migratedTerms },
        summary: `Gộp nhân sự ${sourceKey} → ${targetKey}`,
        detail: JSON.stringify(result),
      });
      return result;
    }
    case "/api/admin/merge-employees-bulk": {
      const pairs = Array.isArray(data.pairs) ? data.pairs : [];
      if (!pairs.length) {
        throw Object.assign(new Error("Cần ít nhất 1 cặp để gộp hàng loạt."), { status: 400 });
      }
      const merged = [];
      const failed = [];
      for (const item of pairs) {
        try {
          const res = handleRpc("/api/admin/merge-employee", {
            sourceKey: item?.sourceKey,
            targetKey: item?.targetKey,
            displayName: item?.displayName,
            strategy: item?.strategy || data.strategy || "prefer_target",
          });
          merged.push(res);
        } catch (e) {
          failed.push({
            sourceKey: String(item?.sourceKey || ""),
            targetKey: String(item?.targetKey || ""),
            error: e.message || String(e),
          });
        }
      }
      if (!merged.length) {
        throw Object.assign(new Error(failed[0]?.error || "Không có cặp nào hợp lệ."), { status: 400 });
      }
      return {
        ok: true,
        totalMerged: merged.length,
        totalFailed: failed.length,
        merged,
        failed,
      };
    }
    case "/api/admin/employee-group": {
      const key = String(data.key || "").trim();
      let g = db.employeeGroups.find((x) => x.key === key);
      if (!g) {
        const batchRow = (db.batches || [])
          .flatMap((b) => [...(b.rows || []), ...(b.employees || [])])
          .find((r) => r && r.key === key);
        if (batchRow) {
          g = { key, branch: key.split("|")[0], id: key.split("|").slice(1).join("|"), name: batchRow.name || key, team: "", employment: batchRow.employment || "" };
          db.employeeGroups.push(g);
        }
      }
      if (!g) throw Object.assign(new Error("Không tìm thấy Quán + ID nhân viên."), { status: 400 });
      if (!["", "inside", "outside", "maintenance"].includes(data.team || "") || !["", "FT", "PT", "OL"].includes(data.employment || "")) {
        throw Object.assign(new Error("Phân loại không hợp lệ."), { status: 400 });
      }
      const beforeGroup = { team: g.team, employment: g.employment };
      g.team = data.team || "";
      g.employment = data.employment || "";
      g.manual = true;
      g.source = "Quản trị cập nhật trên web";
      dqSyncProfileFromGroup(db, key, g.team, g.employment, g.name, new Date().toISOString(), db.user?.id || "admin");
      dqRecordAudit(db, db.user, {
        action: "employee-group",
        targetType: "employee",
        targetId: key,
        targetName: g.name || key,
        branch: key.split("|")[0],
        team: g.team,
        employeeKey: key,
        beforeData: beforeGroup,
        afterData: { team: g.team, employment: g.employment },
        summary: `Phân loại ${key}: ${g.team || "—"} · ${g.employment || "—"}`,
      });
      return { ok: true };
    }
    case "/api/admin/employee-groups-bulk": {
      const keys = [...new Set((Array.isArray(data.keys) ? data.keys : []).map((k) => String(k || "").trim()).filter(Boolean))];
      if (!keys.length) throw Object.assign(new Error("Chọn ít nhất 1 nhân sự."), { status: 400 });
      const updateTeam = data.updateTeam !== false && data.team !== undefined;
      const updateEmployment = data.updateEmployment !== false && data.employment !== undefined;
      if (!updateTeam && !updateEmployment) {
        throw Object.assign(new Error("Chọn ít nhất Team hoặc hình thức FT/PT/OL."), { status: 400 });
      }
      const nextTeam = updateTeam ? String(data.team || "").trim() : "";
      const nextEmp = updateEmployment ? String(data.employment || "").trim().toUpperCase() : "";
      if (updateTeam && !["", "inside", "outside", "maintenance"].includes(nextTeam)) {
        throw Object.assign(new Error("Team không hợp lệ."), { status: 400 });
      }
      if (updateEmployment && !["", "FT", "PT", "OL"].includes(nextEmp)) {
        throw Object.assign(new Error("Hình thức FT/PT/OL không hợp lệ."), { status: 400 });
      }
      const updatedKeys = [];
      for (const k of keys) {
        const g = db.employeeGroups.find((x) => x.key === k);
        if (!g) continue;
        if (updateTeam) g.team = nextTeam;
        if (updateEmployment) g.employment = nextEmp;
        g.manual = true;
        g.source = "Quản trị cập nhật trên web";
        dqSyncProfileFromGroup(db, k, g.team, g.employment, g.name, new Date().toISOString(), db.user?.id || "admin");
        updatedKeys.push(k);
      }
      if (!updatedKeys.length) {
        throw Object.assign(new Error("Không tìm thấy nhân sự hợp lệ."), { status: 400 });
      }
      dqRecordAudit(db, db.user, {
        action: "employee-groups-bulk",
        targetType: "employee_batch",
        targetId: `bulk-${updatedKeys.length}`,
        targetName: `${updatedKeys.length} nhân sự`,
        branch: "ALL",
        beforeData: null,
        afterData: { count: updatedKeys.length, sampleKeys: updatedKeys.slice(0, 15) },
        summary: `Phân team hàng loạt ${updatedKeys.length} nhân sự`,
      });
      return {
        ok: true,
        updatedCount: updatedKeys.length,
        updatedKeys,
        ...(updateTeam ? { team: nextTeam } : {}),
        ...(updateEmployment ? { employment: nextEmp } : {}),
      };
    }
    case "/api/admin/publish": {
      const confirmReq = dqRequireConfirmCompat(data, `Cập nhật công bố ${data.branch} · ${data.period}.`);
      if (confirmReq) return confirmReq;
      const b = db.batches.find(
        (x) => x.branch === data.branch && x.period === data.period,
      );
      const prevPub = !!b?.published;
      if (b) b.published = !!data.publish;
      dqRecordAudit(db, db.user, {
        action: "publish",
        targetType: "batch",
        targetId: `${data.period}|${data.branch}`,
        targetName: `${data.branch} · ${data.period}`,
        branch: data.branch,
        period: data.period,
        beforeData: { published: prevPub },
        afterData: { published: !!b?.published },
        summary: `${b?.published ? "Công bố" : "Thu hồi công bố"} ${data.branch} · ${data.period}`,
        confirmed: data.confirmed === true,
      });
      return { ok: true, published: !!b?.published };
    }
    case "/api/admin/lock": {
      const confirmReq = dqRequireConfirmCompat(data, `Chốt/mở kỳ ${data.branch} · ${data.period}.`);
      if (confirmReq) return confirmReq;
      const b = db.batches.find(
        (x) => x.branch === data.branch && x.period === data.period,
      );
      const prevLock = !!b?.locked;
      const nextLock = data.locked !== undefined ? !!data.locked : !!data.lock;
      if (b) b.locked = nextLock;
      dqRecordAudit(db, db.user, {
        action: nextLock ? "lock" : "reopen",
        targetType: "batch",
        targetId: `${data.period}|${data.branch}`,
        targetName: `${data.branch} · ${data.period}`,
        branch: data.branch,
        period: data.period,
        beforeData: { locked: prevLock },
        afterData: { locked: nextLock },
        summary: `${nextLock ? "Chốt kỳ" : "Mở lại kỳ"} ${data.branch} · ${data.period}`,
        reason: String(data.reason || ""),
        confirmed: data.confirmed === true,
      });
      return { ok: true, locked: !!b?.locked };
    }
    case "/api/admin/payment": {
      const confirmReq = dqRequireConfirmCompat(data, `Ghi thanh toán ${data.branch}|${data.employeeId}.`);
      if (confirmReq) return confirmReq;
      const key = `${data.branch}|${data.employeeId}`;
      const amt = Number(data.amount || 0);
      const pid = "pay_" + Date.now();
      db.payments.push({
        id: pid,
        operationId: data.operationId,
        key,
        period: data.period,
        amount: amt,
        date: data.date || new Date().toISOString().slice(0, 10),
        note: data.note || "",
        voided: false,
      });
      const hrProfPay = db.hrProfiles && db.hrProfiles[key];
      if (hrProfPay && hrProfPay.status === "resigned" && hrProfPay.resignType === "resigned_approved") {
        const batch = (db.batches || []).find((b) => b && b.branch === data.branch && b.period === data.period);
        if (batch) {
          let est = 0;
          if (Array.isArray(batch.rows)) {
            const kRows = batch.rows.filter((r) => r && r.key === key);
            est = kRows.length ? Number(calculateEmployee(batch, key, db.terms[`${data.period}|${key}`], kRows).estimate || 0) : 0;
          } else if (Array.isArray(batch.employees)) {
            const empObj = batch.employees.find((e) => e && e.key === key);
            est = empObj ? Number(empObj.estimate ?? (Number(empObj.regular || 0) * 30000)) : 0;
          }
          const totalPaid = (db.payments || []).filter((p) => p && !p.voided && p.key === key && p.period === data.period).reduce((s, p) => s + Number(p.amount || 0), 0);
          if (Math.max(0, est - totalPaid) <= 0) {
            hrProfPay.settledAndRemovedFromPayroll = true;
            hrProfPay.settledAt = new Date().toISOString();
            if (!batch.locked) {
              if (Array.isArray(batch.rows)) batch.rows = batch.rows.filter((r) => r && r.key !== key);
              if (Array.isArray(batch.employees)) batch.employees = batch.employees.filter((e) => e && e.key !== key);
            }
          }
        }
      }
      dqRecordAudit(db, db.user, {
        action: "payment",
        targetType: "payment",
        targetId: pid,
        targetName: key,
        branch: data.branch,
        employeeKey: key,
        period: data.period,
        beforeData: null,
        afterData: { amount: amt, date: data.date },
        summary: `Thanh toán ${amt.toLocaleString("vi-VN")} đ cho ${key}`,
        reason: String(data.note || ""),
        confirmed: data.confirmed === true,
      });
      return { ok: true };
    }
    case "/api/admin/payments-bulk": {
      const confirmReq = dqRequireConfirmCompat(data, "Thanh toán hàng loạt.");
      if (confirmReq) return confirmReq;
      const items = Array.isArray(data?.items) ? data.items : [];
      let count = 0;
      let totalPaid = 0;
      items.forEach((it, idx) => {
        const key = `${it.branch}|${it.employeeId}`;
        const amt = Number(it.amount || 0);
        if (amt <= 0) return;
        if (db.payments.some((p) => p.operationId === it.operationId)) return;
        db.payments.push({
          id: "pay_bulk_" + Date.now() + "_" + idx,
          operationId: it.operationId,
          key,
          period: it.period,
          amount: amt,
          date: data.date || new Date().toISOString().slice(0, 10),
          note: it.note || data.note || "Thanh toán hàng loạt",
          voided: false,
        });
        count++;
        totalPaid += amt;
      });
      if (count > 0) {
        dqRecordAudit(db, db.user, {
          action: "payments-bulk",
          targetType: "payment_batch",
          targetId: String(data.date || "bulk"),
          targetName: `${count} nhân sự`,
          branch: "ALL",
          beforeData: null,
          afterData: { count, totalPaid, date: data.date },
          summary: `Thanh toán hàng loạt ${count} nhân sự (${totalPaid.toLocaleString("vi-VN")} đ)`,
          reason: String(data.note || ""),
          confirmed: data.confirmed === true,
        });
      }
      return { ok: true, count, skipped: items.length - count, totalPaid };
    }
    case "/api/admin/payment-void": {
      const confirmReq = dqRequireConfirmCompat(data, `Hủy thanh toán ${data.id}.`);
      if (confirmReq) return confirmReq;
      const p = db.payments.find((x) => x.id === data.id);
      if (p) {
        p.voided = true;
        p.voidReason = String(data.reason || "");
        dqRecordAudit(db, db.user, {
          action: "payment-void",
          targetType: "payment",
          targetId: p.id,
          targetName: p.key,
          branch: String(p.key || "").split("|")[0],
          employeeKey: p.key,
          period: p.period,
          beforeData: { voided: false, amount: p.amount },
          afterData: { voided: true, voidReason: p.voidReason },
          summary: `Hủy thanh toán ${p.id}`,
          reason: p.voidReason,
          confirmed: data.confirmed === true,
        });
      }
      return { ok: true, id: data.id };
    }
    case "/api/admin/terms": {
      const confirmReq = dqRequireConfirmCompat(data, `Cập nhật mức lương ${data.branch}|${data.employeeId}.`);
      if (confirmReq) return confirmReq;
      const key = `${data.branch}|${data.employeeId}`;
      const slot = `${data.period}|${key}`;
      const oldTerms = db.terms[slot] || null;
      const nowIso = new Date().toISOString();
      const savedTerms = { ...validateTerms(data.terms || {}), updatedAt: nowIso };
      db.terms[slot] = savedTerms;
      const canonTerms = dqCanonicalizeEmploymentFields({
        type: savedTerms.type,
        ftKind: savedTerms.ftKind,
        hoursPerDay: savedTerms.hoursPerDay,
        positionCode: savedTerms.positionCode,
      });
      const spT = (db.salaryProfiles || []).find((p) => p && p.key === key);
      if (spT) {
        spT.type = canonTerms.type;
        spT.ftKind = canonTerms.ftKind;
        spT.hoursPerDay = canonTerms.hoursPerDay;
        spT.employment = canonTerms.employment;
        spT.positionCode = canonTerms.positionCode;
        spT.updatedAt = nowIso;
      }
      const egT = (db.employeeGroups || []).find((g) => g && g.key === key);
      if (egT) {
        egT.employment = canonTerms.employment;
        egT.positionCode = canonTerms.positionCode;
        egT.manual = true;
        egT.updatedAt = nowIso;
      }
      if (db.hrProfiles && db.hrProfiles[key]) {
        db.hrProfiles[key].employment = canonTerms.employment;
      }
      const termBatch = db.batches.find((b) => b && b.period === data.period && b.branch === data.branch);
      if (termBatch) {
        termBatch.updatedAt = nowIso;
        termBatch.contentUpdatedAt = nowIso;
      }
      dqRecordAudit(db, db.user, {
        action: "terms",
        targetType: "terms",
        targetId: slot,
        targetName: key,
        branch: data.branch,
        employeeKey: key,
        period: data.period,
        beforeData: oldTerms,
        afterData: db.terms[slot],
        summary: `Cập nhật mức lương ${key} (${data.period})`,
        confirmed: data.confirmed === true,
      });
      return { ok: true };
    }
    case "/api/admin/retention-opening":
    case "/api/admin/retention-refund": {
      const confirmReq = dqRequireConfirmCompat(data, "Cập nhật khoản giữ.");
      if (confirmReq) return confirmReq;
      const nowIso = new Date().toISOString();
      const key = `${data.branch}|${data.employeeId}`;
      const retBatch = db.batches.find((b) => b && b.period === data.period && b.branch === data.branch);
      if (retBatch) {
        retBatch.updatedAt = nowIso;
        retBatch.contentUpdatedAt = nowIso;
      }
      dqRecordAudit(db, db.user, {
        action: action.endsWith("opening") ? "retention-opening" : "retention-refund",
        targetType: "retention",
        targetId: key,
        targetName: key,
        branch: data.branch,
        employeeKey: key,
        period: data.period || "",
        beforeData: null,
        afterData: { heldSalary: Number(data.heldSalary || 0), tetReserve: Number(data.tetReserve || 0) },
        summary: `Cập nhật khoản giữ ${key}`,
        confirmed: data.confirmed === true,
      });
      return { ok: true };
    }
    case "/api/admin/delete-employee": {
      const confirmReq = dqRequireConfirmCompat(data, `Xóa nhân sự ${data.key}.`);
      if (confirmReq) return confirmReq;
      const g = (db.employeeGroups || []).find((x) => x.key === data.key);
      db.employeeGroups = (db.employeeGroups || []).filter((x) => x.key !== data.key);
      db.salaryProfiles = (db.salaryProfiles || []).filter((p) => p.key !== data.key);
      if (db.hrProfiles && data.key in db.hrProfiles) delete db.hrProfiles[data.key];
      if (Array.isArray(db.users)) db.users = db.users.filter((u) => !u || u.key !== data.key);
      if (data.dropUnpaidSalary === true) {
        for (const batch of db.batches || []) {
          if (!batch || batch.locked) continue;
          if (Array.isArray(batch.rows)) batch.rows = batch.rows.filter((r) => r && r.key !== data.key);
          if (Array.isArray(batch.employees)) batch.employees = batch.employees.filter((e) => e && e.key !== data.key);
          if (db.terms && `${batch.period}|${data.key}` in db.terms) {
            delete db.terms[`${batch.period}|${data.key}`];
          }
        }
      }
      const nowDel = new Date().toISOString();
      for (const ded of db.deductions || []) {
        if (!ded || ded.deleted === true || ded.employeeKey !== data.key) continue;
        if (ded.status !== "pending") continue;
        const br = ded.branch || String(data.key || "").split("|")[0];
        if (db.batches.some((b) => b && b.period === ded.period && b.branch === br && b.locked)) continue;
        ded.deleted = true;
        ded.deletedAt = nowDel;
        ded.deletedBy = db.user?.id || "admin";
      }
      dqRecordAudit(db, db.user, {
        action: "delete-employee",
        targetType: "employee",
        targetId: data.key,
        targetName: g?.name || data.key,
        branch: String(data.key || "").split("|")[0],
        employeeKey: data.key,
        beforeData: g || null,
        afterData: { deleted: true },
        summary: `Xóa nhân sự ${data.key}`,
        confirmed: data.confirmed === true,
      });
      return { ok: true };
    }
    case "/api/admin/payroll/round-hours": {
      const branch = dqNormalizeBranch(data?.branch) || String(data?.branch || "").trim().toUpperCase();
      const month = String(data?.period || "").trim();
      if (!branch || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) {
        throw Object.assign(new Error("Thiếu thông tin chi nhánh hoặc kỳ lương."), { status: 400 });
      }
      const batch = (db.batches || []).find((b) => b && b.branch === branch && b.period === month);
      if (!batch || !Array.isArray(batch.rows)) {
        throw Object.assign(new Error("Không tìm thấy bảng lương kỳ này."), { status: 404 });
      }
      if (batch.locked) {
        throw Object.assign(new Error("Kỳ lương đã chốt khóa."), { status: 409 });
      }
      const mode = String(data?.mode || "ft9_grace").trim();
      const validModes = ["ft9_grace", "half_nearest", "half_up", "hour_nearest", "hour_up"];
      if (!validModes.includes(mode)) {
        throw Object.assign(new Error("Chế độ làm tròn không hợp lệ."), { status: 400 });
      }
      const scope = data?.scope === "all" ? "all" : "ft";
      const modeLabels = {
        ft9_grace: "FT >= 8.5h -> 9h",
        half_nearest: "0.5h gần nhất",
        half_up: "Lên 0.5h",
        hour_nearest: "1h gần nhất",
        hour_up: "Lên 1h",
      };
      const nowIso = new Date().toISOString();
      let updatedRows = 0;
      const updatedEmpSet = new Set();
      for (const r of batch.rows) {
        if (!r || !r.key) continue;
        const t = (db.terms && db.terms[month + "|" + r.key]) || {};
        const isPt = t.type === "hourly" || (!t.type && r.positionCode === "PT");
        if (scope === "ft" && isPt) continue;
        const curReg = Math.round(Number(r.regular || 0) * 100) / 100;
        if (!(curReg > 0) || curReg > 24) continue;
        const stdH = Number(t.hoursPerDay) > 0 ? Number(t.hoursPerDay) : 9;
        let nextReg = curReg;
        if (mode === "ft9_grace") {
          if (stdH >= 9 && curReg >= stdH - 0.5 && curReg < stdH) nextReg = stdH;
        } else if (mode === "half_nearest") {
          nextReg = Math.round(curReg * 2) / 2;
        } else if (mode === "half_up") {
          nextReg = Math.ceil(curReg * 2) / 2;
        } else if (mode === "hour_nearest") {
          nextReg = Math.round(curReg);
        } else if (mode === "hour_up") {
          nextReg = Math.ceil(curReg);
        }
        nextReg = Math.max(0, Math.min(24, Math.round(nextReg * 100) / 100));
        if (nextReg === curReg) continue;
        if (r.rawRegular == null) r.rawRegular = curReg;
        if (r.rawOt == null) r.rawOt = Number(r.ot || 0);
        if (r.rawHours == null) r.rawHours = Number(r.total ?? curReg);
        r.regular = nextReg;
        r.total = Math.round((nextReg + (Number(r.ot) || 0)) * 100) / 100;
        r.adjusted = true;
        r.adjustmentNote = `Làm tròn giờ làm thủ công (${modeLabels[mode]})`;
        r.adjustedBy = db.user?.id || "admin";
        r.adjustedAt = nowIso;
        updatedRows++;
        updatedEmpSet.add(r.key);
      }
      batch.published = false;
      batch.publishedAt = null;
      batch.updatedAt = nowIso;
      batch.contentUpdatedAt = nowIso;
      dqRecordAudit(db, db.user, {
        action: "payroll-round-hours",
        targetType: "batch",
        targetId: `${month}|${branch}`,
        targetName: `${branch} · ${month}`,
        branch,
        period: month,
        summary: `Làm tròn giờ làm (${modeLabels[mode]}, ${scope}): ${updatedRows} dòng / ${updatedEmpSet.size} NV`,
        confirmed: true,
      });
      return { ok: true, updatedRows, updatedEmployees: updatedEmpSet.size };
    }
    case "/api/admin/payroll/recalc-from-profile": {
      const branch = dqNormalizeBranch(data?.branch) || String(data?.branch || "").trim().toUpperCase();
      const month = String(data?.period || "").trim();
      const key = `${branch}|${String(data?.employeeId || "").trim()}`;
      if (!branch || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || !String(data?.employeeId || "").trim()) {
        throw Object.assign(new Error("Thiếu thông tin chi nhánh, kỳ lương hoặc mã nhân viên."), { status: 400 });
      }
      const branchBatches = (db.batches || []).filter((b) => b && b.branch === branch);
      const locked = branchBatches.filter((b) => b.locked && b.period >= month).sort((a, b) => a.period.localeCompare(b.period))[0];
      if (locked) {
        throw Object.assign(new Error(`Kỳ ${locked.period} của ${branch} đã chốt. Mở lại kỳ này trước khi sửa dữ liệu.`), { status: 400 });
      }
      const batch = branchBatches.find((b) => b.period === month);
      if (!batch || !Array.isArray(batch.rows)) {
        throw Object.assign(new Error("Không tìm thấy bảng lương kỳ này."), { status: 404 });
      }
      const includeManualAdjusted = data?.includeManualAdjusted === true;
      const grp = (db.employeeGroups || []).find((g) => g && g.key === key) || {};
      const sp = (db.salaryProfiles || []).find((p) => p && p.key === key) || {};
      const hr = (db.hrProfiles && db.hrProfiles[key]) || {};
      const t = (db.terms && db.terms[`${month}|${key}`]) || {};
      const empTeam = grp.team || sp.team || hr.team || "";
      const rawEmp = grp.employment || sp.employment || hr.employment || (t.type === "hourly" ? "PT" : t.ftKind === "stay" || Number(t.hoursPerDay) >= 12 ? "OL" : "FT");
      const canon = dqCanonicalizeEmploymentFields({
        employment: rawEmp,
        positionCode: sp.positionCode || t.positionCode || "",
        type: t.type || sp.type || "",
        ftKind: t.ftKind || sp.ftKind || "",
        hoursPerDay: t.hoursPerDay || sp.hoursPerDay || 0,
      });
      const teamLabel = empTeam === "inside" ? "TEAM TRONG" : empTeam === "maintenance" ? "SỬA CHỮA" : "TEAM NGOÀI";
      const parseClockMin = (str) => {
        const m = String(str || "").trim().match(/^(\d{1,2}):(\d{2})/);
        return m ? Number(m[1]) * 60 + Number(m[2]) : null;
      };
      const posUpper = String(canon.positionCode || hr.position || "").trim().toUpperCase();
      const isCashier = posUpper === "TN" || /THU\s*NGAN|THU\s*NGÂN/i.test(String(hr.position || ""));
      const nowIso = new Date().toISOString();
      let updatedRows = 0;
      for (const r of batch.rows) {
        if (!r || r.key !== key) continue;
        if (r.adjusted && !includeManualAdjusted) continue;
        if (r.rawRegular == null) r.rawRegular = Number(r.regular || 0);
        if (r.rawOt == null) r.rawOt = Number(r.ot || 0);
        if (r.rawHours == null) r.rawHours = Number(r.total ?? (Number(r.regular || 0) + Number(r.ot || 0)));
        let rawH = Number(r.rawHours || 0);
        const hasSplitShifts = Array.isArray(r.shifts) && r.shifts.length > 1;
        if (hasSplitShifts) {
          let shiftSum = 0;
          let allTimed = true;
          for (const sh of r.shifts) {
            const sIn = parseClockMin(sh?.in);
            const sOut = parseClockMin(sh?.out);
            if (sIn != null && sOut != null) {
              const sDiff = sOut >= sIn ? sOut - sIn : sOut + 1440 - sIn;
              shiftSum += sDiff / 60;
            } else {
              allTimed = false;
              shiftSum += Number(sh?.hours || 0) + Number(sh?.ot || 0);
            }
          }
          const shiftSumRound = Math.round(shiftSum * 100) / 100;
          if (allTimed && shiftSumRound > 0) rawH = shiftSumRound;
          else if (!(rawH > 0) && shiftSumRound > 0) rawH = shiftSumRound;
        } else if (r.in && r.out) {
          const inM = parseClockMin(r.in);
          const outM = parseClockMin(r.out);
          if (inM != null && outM != null) {
            const diff = outM >= inM ? outM - inM : outM + 1440 - inM;
            const clockH = Math.round((diff / 60) * 100) / 100;
            if (clockH > rawH) rawH = clockH;
          }
        }
        if (!(rawH > 0)) {
          rawH = Math.round((Number(r.rawRegular || 0) + Number(r.rawOt || 0)) * 100) / 100;
        }
        const spanInM = parseClockMin(r.in);
        const spanOutM = parseClockMin(r.out);
        const spanClockH =
          spanInM != null && spanOutM != null
            ? (spanOutM >= spanInM ? spanOutM - spanInM : spanOutM + 1440 - spanInM) / 60
            : 0;
        let nextReg = 0;
        let nextOt = 0;
        if (canon.employment === "OL") {
          nextReg = rawH > 0 ? Math.min(12, Math.round(rawH * 100) / 100) : 0;
          nextOt = 0;
          r.shift = `${teamLabel} - Ở lại (OL 12h), không OT`;
          r.positionCode = "OL";
          r.employment = "OL";
        } else if (canon.employment === "PT") {
          nextReg = rawH > 0 ? Math.round(rawH * 100) / 100 : 0;
          nextOt = Number(r.rawOt || 0);
          r.shift = `${teamLabel} - PT`;
          r.positionCode = ["PT", "PT1", "PT2", "PT3", "PT4", "TC"].includes(r.positionCode) ? r.positionCode : "PT";
          r.employment = "PT";
        } else {
          const stdH = canon.hoursPerDay > 0 && canon.hoursPerDay < 12 ? canon.hoursPerDay : 9;
          const isFtSplit0823 =
            (hasSplitShifts && spanClockH > 12 && (spanInM == null || spanInM < 11 * 60)) ||
            /làm ca gãy 12h/i.test(String(r.shift || ""));
          if (isFtSplit0823) {
            nextReg = rawH > 0 ? Math.min(12, Math.round(rawH * 100) / 100) : 0;
            nextOt = isCashier ? Math.max(0, Math.round((rawH - 12) * 100) / 100) : 0;
            r.shift = `${teamLabel} - FT ${stdH}h làm ca gãy 12h${nextOt > 0 ? ` (+${nextOt}h OT)` : ", không OT"}`;
          } else {
            const effH = rawH > 0 && stdH >= 9 && rawH >= stdH - 0.5 && rawH < stdH ? stdH : rawH;
            if (effH > 0) {
              nextReg = Math.min(stdH, Math.round(effH * 100) / 100);
              nextOt = isCashier ? Math.max(0, Math.round((effH - stdH) * 100) / 100) : 0;
            }
            r.shift = `${teamLabel} - FT ${stdH}h${nextOt > 0 ? ` (+${nextOt}h OT)` : ", không OT"}`;
          }
          r.positionCode = canon.positionCode && canon.positionCode !== "OL" ? canon.positionCode : "FT";
          r.employment = "FT";
        }
        r.regular = nextReg;
        r.ot = nextOt;
        r.total = Math.round((nextReg + nextOt) * 100) / 100;
        if (hasSplitShifts && r.shifts.length === 2) {
          const s0 = r.shifts[0];
          const s1 = r.shifts[1];
          const s0In = parseClockMin(s0?.in);
          const s0Out = parseClockMin(s0?.out);
          const s1In = parseClockMin(s1?.in);
          const s1Out = parseClockMin(s1?.out);
          const s0HasPair = s0In != null && s0Out != null;
          const s1HasPair = s1In != null && s1Out != null;
          let h1 = 0;
          let h2 = 0;
          if (!s0HasPair && s1HasPair) {
            const d2 = (s1Out >= s1In ? s1Out - s1In : s1Out + 1440 - s1In) / 60;
            h2 = Math.round(Math.min(nextReg, Math.max(0, d2)) * 100) / 100;
            h1 = Math.round(Math.max(0, nextReg - h2) * 100) / 100;
          } else {
            const d1 = s0HasPair
              ? (s0Out >= s0In ? s0Out - s0In : s0Out + 1440 - s0In) / 60
              : Number(s0?.hours || 0);
            h1 = Math.round(Math.min(nextReg, Math.max(0, d1)) * 100) / 100;
            h2 = Math.round(Math.max(0, nextReg - h1) * 100) / 100;
          }
          s0.hours = h1;
          delete s0.ot;
          s1.hours = h2;
          if (nextOt > 0) s1.ot = nextOt;
          else delete s1.ot;
        }
        if (r.warning && /lệch|team|ft|ol/i.test(r.warning)) r.warning = "";
        updatedRows++;
      }
      if (db.terms && db.terms[`${month}|${key}`]) {
        const curT = db.terms[`${month}|${key}`];
        curT.type = canon.type;
        curT.ftKind = canon.ftKind;
        curT.hoursPerDay = canon.hoursPerDay;
        curT.positionCode = canon.positionCode;
        curT.updatedAt = nowIso;
      }
      batch.published = false;
      batch.publishedAt = null;
      batch.updatedAt = nowIso;
      batch.contentUpdatedAt = nowIso;
      dqRecordAudit(db, db.user, {
        action: "payroll-recalc-from-profile",
        targetType: "employee",
        targetId: `${month}|${key}`,
        targetName: grp.name || sp.name || key,
        branch,
        team: empTeam,
        employeeKey: key,
        period: month,
        summary: `Tính lại ${updatedRows} ngày công theo hồ sơ (${teamLabel} · ${canon.employment})`,
        confirmed: true,
      });
      return { ok: true, updatedRows, team: empTeam, employment: canon.employment };
    }
    case "/api/admin/payroll/split-summary-rows": {
      const branch = dqNormalizeBranch(data?.branch) || String(data?.branch || "").trim().toUpperCase();
      const month = String(data?.period || "").trim();
      if (!branch || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) {
        throw Object.assign(new Error("Thiếu thông tin chi nhánh hoặc kỳ lương."), { status: 400 });
      }
      const batch = (db.batches || []).find((b) => b && b.branch === branch && b.period === month);
      if (!batch || !Array.isArray(batch.rows)) {
        throw Object.assign(new Error("Không tìm thấy bảng lương kỳ này."), { status: 404 });
      }
      if (batch.locked) {
        throw Object.assign(new Error("Kỳ lương đã chốt khóa."), { status: 409 });
      }
      const daysInM = standardDays(month, "full");
      const newRows = [];
      let splitEmployees = 0;
      let createdRows = 0;
      const seenEmp = new Set();
      for (const r of batch.rows) {
        if (!r) continue;
        const regVal = Math.max(0, Math.round(Number(r.regular || 0) * 100) / 100);
        const isSummaryRow =
          (String(r.shift || "").includes("Tổng công từ bảng lương") && regVal > 0) ||
          regVal > 24;
        if (!isSummaryRow) {
          newRows.push(r);
          continue;
        }
        const t = (db.terms && db.terms[month + "|" + r.key]) || {};
        const baseCap =
          t.type === "hourly"
            ? 8
            : Number(t.hoursPerDay) > 0
              ? Math.min(24, Number(t.hoursPerDay))
              : 9;
        const dailyCap =
          regVal > baseCap * daysInM
            ? Math.min(24, Math.ceil((regVal / daysInM) * 100) / 100)
            : baseCap;
        let remHrs = regVal;
        const nextShift = String(r.shift || "").replace("Tổng công từ bảng lương", "Phân bổ từ tổng công");
        if (!seenEmp.has(r.key)) {
          seenEmp.add(r.key);
          splitEmployees++;
        }
        for (let dIdx = 1; dIdx <= daysInM && remHrs > 0.001; dIdx++) {
          const dayHrs =
            dIdx === daysInM
              ? Math.min(24, Math.round(remHrs * 100) / 100)
              : Math.round(Math.min(dailyCap, remHrs) * 100) / 100;
          if (!(dayHrs > 0)) break;
          const dStr = month + "-" + String(dIdx).padStart(2, "0");
          newRows.push({
            ...r,
            date: dStr,
            regular: dayHrs,
            ot: 0,
            total: dayHrs,
            rawHours: dayHrs,
            shift: nextShift,
          });
          createdRows++;
          remHrs = Math.round((remHrs - dayHrs) * 100) / 100;
        }
      }
      batch.rows = newRows;
      const nowIso = new Date().toISOString();
      batch.published = false;
      batch.publishedAt = null;
      batch.updatedAt = nowIso;
      batch.contentUpdatedAt = nowIso;
      dqRecordAudit(db, db.user, {
        action: "payroll-split-summary-rows",
        targetType: "batch",
        targetId: `${month}|${branch}`,
        targetName: `${branch} · ${month}`,
        branch,
        period: month,
        summary: `Tách ${splitEmployees} NV tổng công thành ${createdRows} dòng ngày công`,
        confirmed: true,
      });
      return { ok: true, splitEmployees, createdRows };
    }
    case "/api/admin/payroll/remove-employee": {
      const br = dqNormalizeBranch(data?.branch) || String(data?.key || "").split("|")[0];
      const per = String(data?.period || "").trim();
      const key = String(data?.key || "").trim();
      if (!br || !/^\d{4}-(0[1-9]|1[0-2])$/.test(per) || !key) {
        throw Object.assign(new Error("Thiếu thông tin chi nhánh, kỳ lương hoặc mã NV."), { status: 400 });
      }
      const batch = (db.batches || []).find((b) => b && b.branch === br && b.period === per);
      if (!batch) throw Object.assign(new Error("Không tìm thấy bảng lương kỳ này."), { status: 404 });
      if (batch.locked) throw Object.assign(new Error("Kỳ lương đã chốt khóa."), { status: 400 });
      const confirmReq = dqRequireConfirmCompat(data, `Xóa ${key} khỏi bảng lương ${br} · ${per}.`);
      if (confirmReq) return confirmReq;
      const beforeLen = (batch.rows || []).length;
      batch.rows = (batch.rows || []).filter((r) => r && r.key !== key);
      const removedRows = beforeLen - batch.rows.length;
      if (db.terms && db.terms[`${per}|${key}`]) delete db.terms[`${per}|${key}`];
      batch.published = false;
      batch.updatedAt = new Date().toISOString();
      dqRecordAudit(db, db.user, {
        action: "payroll-remove-employee",
        targetType: "payroll_row",
        targetId: `${per}|${key}`,
        targetName: key,
        branch: br,
        period: per,
        employeeKey: key,
        beforeData: { removedRows },
        afterData: { removed: true },
        summary: `Xóa ${key} khỏi bảng lương ${br} · ${per}`,
        confirmed: data?.confirmed === true,
      });
      return { ok: true, removedRows, branch: br, period: per, key };
    }
    case "/api/admin/split-employee-id": {
      const pairs = Array.isArray(data?.pairs) ? data.pairs : [];
      if (!pairs.length) throw Object.assign(new Error("Thiếu danh sách cặp cần tách."), { status: 400 });
      db.splitIdPairs = db.splitIdPairs && typeof db.splitIdPairs === "object" ? db.splitIdPairs : {};
      db.employeeAliases = db.employeeAliases && typeof db.employeeAliases === "object" ? db.employeeAliases : {};
      const nowIso = new Date().toISOString();
      const splitPairs = [];
      for (const p of pairs) {
        const srcKey = String(p?.sourceKey || "").trim();
        const tgtKey = String(p?.targetKey || "").trim();
        if (!srcKey || !tgtKey) continue;
        const br = dqNormalizeBranch(srcKey.split("|")[0]) || srcKey.split("|")[0];
        if (db.employeeAliases[srcKey]?.targetKey === tgtKey) delete db.employeeAliases[srcKey];
        if (db.employeeAliases[tgtKey]?.targetKey === srcKey) delete db.employeeAliases[tgtKey];
        let sepKey = srcKey;
        if (srcKey === tgtKey) {
          const prevName = String(p?.previousName || "").trim();
          const newName = String(p?.newName || "").trim();
          const idPart = srcKey.split("|").slice(1).join("|");
          const slug = dqGroupFold(prevName || "OLD").replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 32) || "OLD";
          sepKey = `${br}|${idPart}__${slug}`;
          for (const batch of db.batches || []) {
            if (!batch || batch.locked || batch.branch !== br || !Array.isArray(batch.rows)) continue;
            let movedAny = false;
            for (const rw of batch.rows) {
              if (!rw || rw.key !== srcKey) continue;
              const rn = String(rw.name || "").trim();
              if (prevName && dqNamesLikelySame(rn, prevName) && (!newName || !dqNamesLikelySame(rn, newName))) {
                rw.key = sepKey;
                rw.id = `${idPart}__${slug}`;
                movedAny = true;
              }
            }
            if (movedAny && db.terms && db.terms[`${batch.period}|${srcKey}`] && !db.terms[`${batch.period}|${sepKey}`]) {
              db.terms[`${batch.period}|${sepKey}`] = JSON.parse(JSON.stringify(db.terms[`${batch.period}|${srcKey}`]));
            }
          }
          if (prevName && !(db.employeeGroups || []).some((g) => g && g.key === sepKey)) {
            db.employeeGroups = db.employeeGroups || [];
            db.employeeGroups.push({
              key: sepKey,
              branch: br,
              id: `${idPart}__${slug}`,
              name: prevName,
              team: "",
              employment: "",
              source: "Tách trùng ID",
              updatedAt: nowIso,
              updatedBy: db.user?.id || "admin",
            });
          }
        }
        const pairKey = [sepKey, tgtKey].sort().join("||");
        db.splitIdPairs[pairKey] = {
          sourceKey: sepKey,
          targetKey: tgtKey,
          previousName: String(p?.previousName || ""),
          newName: String(p?.newName || ""),
          splitAt: nowIso,
        };
        splitPairs.push({ sourceKey: sepKey, targetKey: tgtKey, pairKey });
      }
      return { ok: true, totalSplit: splitPairs.length, splitPairs };
    }
    case "/api/admin/delete-user": {
      const confirmReq = dqRequireConfirmCompat(data, `Xóa tài khoản ${data.id}.`);
      if (confirmReq) return confirmReq;
      const target = (db.users || []).find((u) => u.id === data.id);
      db.users = (db.users || []).filter((u) => u.id !== data.id);
      dqRecordAudit(db, db.user, {
        action: "delete-user",
        targetType: "user",
        targetId: data.id,
        targetName: target?.name || data.id,
        branch: "ALL",
        beforeData: target ? { id: target.id, roleKey: target.roleKey } : null,
        afterData: { deleted: true },
        summary: `Xóa tài khoản ${data.id}`,
        confirmed: data.confirmed === true,
      });
      return { ok: true };
    }
    case "/api/admin/restore-backup": {
      const confirmReq = dqRequireConfirmCompat(data, "Khôi phục dữ liệu sao lưu.");
      if (confirmReq) return confirmReq;
      const src = data && typeof data === "object" ? data.backup || data : {};
      const overwrite = data?.overwrite === true;
      db.deductions = Array.isArray(db.deductions) ? db.deductions : [];
      if (Array.isArray(src.deductions)) {
        for (const ded of src.deductions) {
          if (!ded || typeof ded !== "object" || !ded.id) continue;
          const dedBr = ded.branch || String(ded.employeeKey || "").split("|")[0];
          if (ded.period && dedBr && db.batches.some((b) => b && b.period === ded.period && b.branch === dedBr && b.locked)) {
            continue;
          }
          const idx = db.deductions.findIndex((x) => x && x.id === ded.id);
          if (idx >= 0) {
            if (overwrite) db.deductions[idx] = ded;
          } else {
            db.deductions.push(ded);
          }
        }
      }
      dqRecordAudit(db, db.user, {
        action: "restore-backup",
        targetType: "backup",
        targetId: "restore",
        targetName: "Khôi phục dữ liệu",
        branch: "ALL",
        beforeData: { overwrite: !!data.overwrite },
        afterData: { batches: 0, terms: 0, profiles: 0, users: 0 },
        summary: "Khôi phục dữ liệu sao lưu",
        confirmed: data.confirmed === true,
      });
      return { ok: true, batches: 0, terms: 0, profiles: 0, users: 0 };
    }
    case "/api/admin/users": {
      const roleKey = data.roleKey && DQ_ROLES[data.roleKey] ? data.roleKey : "nhan_vien_dong_que";
      const def = DQ_ROLES[roleKey];
      const id = data.id || `${data.branch}-${data.employeeId}`;
      const u = {
        id,
        name: data.name || id,
        ...(data.employeeId ? { key: `${data.branch}|${data.employeeId}` } : {}),
        role: def.legacyRole,
        roleKey,
        branches: Array.isArray(data.branches) ? data.branches : def.brandBranches.slice(),
        ...(def.key === "quan_ly_bo_phan" ? { teamScope: ["inside", "outside"].includes(data.teamScope) ? data.teamScope : "inside" } : {}),
        active: true,
        pending: false,
      };
      db.users.push(u);
      dqRecordAudit(db, db.user, {
        action: "create-user",
        targetType: "user",
        targetId: u.id,
        targetName: u.name,
        branch: u.branches.length === 1 ? u.branches[0] : "ALL",
        employeeKey: u.key || "",
        beforeData: null,
        afterData: { id: u.id, roleKey: u.roleKey, branches: u.branches, teamScope: u.teamScope },
        summary: `Cấp tài khoản ${u.id} (${def.label})`,
      });
      return { ok: true, id: u.id, user: { ...u, ...resolveUserAccess(u) } };
    }
    case "/api/admin/update-user": {
      const target = db.users.find((x) => x.id === data.id);
      if (!target) throw Object.assign(new Error("Không tìm thấy tài khoản."), { status: 400 });
      const before = { name: target.name, roleKey: target.roleKey, branches: target.branches, teamScope: target.teamScope };
      if (data.name !== undefined) target.name = data.name;
      if (data.roleKey && DQ_ROLES[data.roleKey]) {
        target.roleKey = data.roleKey;
        target.role = DQ_ROLES[data.roleKey].legacyRole;
      }
      if (Array.isArray(data.branches)) target.branches = data.branches;
      if (target.roleKey === "quan_ly_bo_phan" && ["inside", "outside"].includes(data.teamScope)) {
        target.teamScope = data.teamScope;
      } else if (target.roleKey !== "quan_ly_bo_phan") {
        delete target.teamScope;
      }
      dqRecordAudit(db, db.user, {
        action: "update-user",
        targetType: "user",
        targetId: target.id,
        targetName: target.name,
        branch: Array.isArray(target.branches) && target.branches.length === 1 ? target.branches[0] : "ALL",
        beforeData: before,
        afterData: { name: target.name, roleKey: target.roleKey, branches: target.branches, teamScope: target.teamScope },
        summary: `Cập nhật tài khoản ${target.id}`,
      });
      return { ok: true, user: { ...target, ...resolveUserAccess(target) }, selfUpdated: target.id === db.user?.id };
    }
    case "/api/admin/role": {
      const target = db.users.find((x) => x.id === data.id);
      if (!target) throw Object.assign(new Error("Không tìm thấy tài khoản."), { status: 400 });
      const before = { roleKey: target.roleKey, branches: target.branches, teamScope: target.teamScope };
      if (data.roleKey && DQ_ROLES[data.roleKey]) {
        target.roleKey = data.roleKey;
        target.role = DQ_ROLES[data.roleKey].legacyRole;
      }
      if (Array.isArray(data.branches)) target.branches = data.branches;
      if (target.roleKey === "quan_ly_bo_phan") {
        target.teamScope = ["inside", "outside"].includes(data.teamScope) ? data.teamScope : (target.teamScope || "inside");
      } else {
        delete target.teamScope;
      }
      dqRecordAudit(db, db.user, {
        action: "role",
        targetType: "user",
        targetId: target.id,
        targetName: target.name,
        branch: Array.isArray(target.branches) && target.branches.length === 1 ? target.branches[0] : "ALL",
        beforeData: before,
        afterData: { roleKey: target.roleKey, branches: target.branches, teamScope: target.teamScope },
        summary: `Phân quyền ${target.id}`,
      });
      return { ok: true, user: { ...target, ...resolveUserAccess(target) }, selfUpdated: target.id === db.user?.id };
    }
    case "/api/admin/audit": {
      const u = db.user || DEFAULT_ADMIN_USER;
      return dqQueryAudit(db, u, resolveUserAccess(u), data);
    }
    case "/api/admin/alerts": {
      const u = db.user || DEFAULT_ADMIN_USER;
      const access = resolveUserAccess(u);
      if (!access.permissions?.canViewAlerts) {
        throw Object.assign(new Error("Bạn không có quyền xem trung tâm cảnh báo."), { status: 403 });
      }
      return dqComputeAlerts(db, access, data);
    }
    case "/api/admin/alerts/auto-config": {
      const u = db.user || DEFAULT_ADMIN_USER;
      const access = resolveUserAccess(u);
      if (!access.isGlobal && !access.permissions?.canManageZalo) {
        throw Object.assign(new Error("Bạn không có quyền cấu hình tự động báo."), { status: 403 });
      }
      const prev = db.alertAutoConfig || {
        enabled: true,
        hour: 8,
        silentWhenZero: true,
        minSeverity: "high",
        zaloCampaignId: "",
        zaloRecipientIds: [],
        emailTo: "",
        includeSheetsCheck: true,
      };
      if (data && data.save === true) {
        const o = data.config && typeof data.config === "object" ? data.config : data;
        const hr = Number(o.hour !== undefined ? o.hour : prev.hour);
        const sev = String(o.minSeverity !== undefined ? o.minSeverity : prev.minSeverity).trim().toLowerCase();
        db.alertAutoConfig = {
          enabled: o.enabled !== undefined ? Boolean(o.enabled) : prev.enabled,
          hour: Number.isInteger(hr) && hr >= 0 && hr <= 23 ? hr : prev.hour,
          silentWhenZero: o.silentWhenZero !== undefined ? Boolean(o.silentWhenZero) : prev.silentWhenZero,
          minSeverity: ["critical", "high", "medium"].includes(sev) ? sev : prev.minSeverity,
          zaloCampaignId: o.zaloCampaignId !== undefined ? String(o.zaloCampaignId || "").trim() : prev.zaloCampaignId,
          zaloRecipientIds: o.zaloRecipientIds !== undefined
            ? (Array.isArray(o.zaloRecipientIds) ? o.zaloRecipientIds : []).map((x) => String(x || "").trim()).filter(Boolean)
            : prev.zaloRecipientIds,
          emailTo: o.emailTo !== undefined ? String(o.emailTo || "").trim() : prev.emailTo,
          includeSheetsCheck: o.includeSheetsCheck !== undefined ? Boolean(o.includeSheetsCheck) : prev.includeSheetsCheck,
        };
      } else {
        db.alertAutoConfig = prev;
      }
      return {
        ok: true,
        config: db.alertAutoConfig,
        lastRun: db.alertAutoLastRun || null,
        zalo: db.mockZaloState || { paired: false, snapshot: null, commands: [] },
      };
    }
    case "/api/admin/alerts/auto-run": {
      const u = db.user || DEFAULT_ADMIN_USER;
      const access = resolveUserAccess(u);
      if (!access.isGlobal && !access.permissions?.canManageZalo) {
        throw Object.assign(new Error("Bạn không có quyền chạy kiểm tra tự động báo."), { status: 403 });
      }
      const cfg = db.alertAutoConfig || {
        enabled: true,
        hour: 8,
        silentWhenZero: true,
        minSeverity: "high",
        zaloCampaignId: "",
        zaloRecipientIds: [],
        emailTo: "",
        includeSheetsCheck: true,
      };
      const baseRes = dqComputeAlerts(db, access, { includeSheetsCheck: cfg.includeSheetsCheck });
      const alertMap = new Map();
      (baseRes?.alerts || []).forEach((it) => { if (it?.id && !alertMap.has(it.id)) alertMap.set(it.id, it); });
      const mergeRes = dqScanMergeCandidates(db, {});
      for (const c of mergeRes?.candidates || []) {
        const id = "duplicate_id_candidate|" + c.sourceKey + "|" + c.targetKey;
        if (!alertMap.has(id)) {
          alertMap.set(id, {
            id,
            category: "duplicate_or_conflict",
            rule: "duplicate_id_candidate",
            severity: "high",
            title: "Nghi ngờ trùng ID: " + (c.name || c.sourceKey),
            detail: (c.branch || "") + ": " + c.sourceKey + " ↔ " + c.targetKey,
            branch: c.branch || "",
            employeeKey: c.targetKey || c.sourceKey || "",
          });
        }
      }
      const allowedSev = cfg.minSeverity === "critical"
        ? new Set(["critical"])
        : cfg.minSeverity === "medium"
          ? new Set(["critical", "high", "medium"])
          : new Set(["critical", "high"]);
      const items = [...alertMap.values()].filter((a) => allowedSev.has(a.severity));
      const bySeverity = { critical: 0, high: 0, medium: 0, low: 0 };
      items.forEach((it) => { if (bySeverity[it.severity] !== undefined) bySeverity[it.severity]++; });
      const vnDate = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
      const report = {
        checkedAt: new Date().toISOString(),
        minSeverity: cfg.minSeverity,
        totalIssues: items.length,
        bySeverity,
        items,
        subject: "[Đồng Quê] Cảnh báo tự động: " + items.length + " vấn đề cần kiểm tra (" + vnDate + ")",
        summaryText: items.length
          ? "[Đồng Quê] Cảnh báo tự động ngày " + vnDate + " (" + items.length + " vấn đề)\n" + items.slice(0, 5).map((x, i) => (i + 1) + ". " + x.title).join("\n")
          : "[Đồng Quê] Kiểm tra thủ công ngày " + vnDate + ": Hệ thống ổn định (0 cảnh báo).",
      };
      if (items.length === 0 && cfg.silentWhenZero && !(data && data.forceSend === true)) {
        const silentChannels = {
          zalo: { sent: false, reason: "silent_zero" },
          email: { sent: false, reason: "silent_zero" },
          web: { sent: false, reason: "silent_zero" },
        };
        db.alertAutoLastRun = { checkedAt: report.checkedAt, okCount: 3, totalCount: 3, totalIssues: 0, bySeverity, channels: silentChannels };
        return { ok: true, silent: true, totalIssues: 0, report, channels: silentChannels };
      }
      const zaloState = db.mockZaloState || { paired: false, snapshot: null };
      const zaloOnline = Boolean(zaloState.paired && zaloState.snapshot?.at && Date.now() - Date.parse(zaloState.snapshot.at) <= 90000);
      const channels = {
        zalo: zaloOnline && (cfg.zaloRecipientIds.length || cfg.zaloCampaignId)
          ? { sent: true, mode: cfg.zaloRecipientIds.length ? "create" : "sendNow" }
          : { sent: false, reason: !zaloState.paired ? "not_paired" : !zaloOnline ? "offline" : "no_target" },
        email: { sent: false, reason: "not_needed" },
        web: { sent: true },
      };
      if (!channels.zalo.sent || (data && data.testEmail === true)) {
        channels.email = cfg.emailTo
          ? { sent: true, fallback: !channels.zalo.sent, to: cfg.emailTo }
          : { sent: false, reason: "no_email_to" };
      }
      db.notifications = db.notifications || [];
      db.notifications.push({
        id: "notice-auto-" + Date.now(),
        target: "admin",
        title: report.subject,
        message: report.summaryText,
        ref: { tab: "alerts" },
        at: new Date().toISOString(),
        readBy: [],
      });
      db.alertAutoLastRun = {
        checkedAt: report.checkedAt,
        lastNotifiedAt: new Date().toISOString(),
        okCount: 3,
        totalCount: 3,
        totalIssues: items.length,
        bySeverity,
        channels,
      };
      return { ok: true, silent: false, totalIssues: items.length, report, channels };
    }
    case "/api/admin/annual-salary": {
      const u = db.user || DEFAULT_ADMIN_USER;
      const access = resolveUserAccess(u);
      if (!access.permissions?.canViewPayroll) {
        throw Object.assign(new Error("Bạn không có quyền xem tổng hợp lương năm."), { status: 403 });
      }
      return dqBuildAnnualSalaryReport(db, access, data);
    }
    case "/api/admin/scan-merge-candidates": {
      const u = db.user || DEFAULT_ADMIN_USER;
      const access = resolveUserAccess(u);
      if (!access.permissions?.canViewHr && !access.permissions?.canViewPayroll) {
        throw Object.assign(new Error("Bạn không có quyền quét trùng tên."), { status: 403 });
      }
      return dqScanMergeCandidates(db, data || {});
    }
    case "/api/admin/branch-revenue": {
      const u = db.user || DEFAULT_ADMIN_USER;
      const access = resolveUserAccess(u);
      if (!access.permissions?.canViewPayroll && !access.permissions?.canViewRevenue) {
        throw Object.assign(new Error("Bạn không có quyền xem doanh thu chi nhánh."), { status: 403 });
      }
      const reqBr = dqNormalizeBranch(data?.branch) || String(data?.branch || "NVK").toUpperCase();
      const reqPer = String(data?.period || "").trim();
      const mockKey = `${reqPer}|${reqBr}`;
      const mockRev =
        (db.mockBranchRevenue && db.mockBranchRevenue[mockKey] != null
          ? Number(db.mockBranchRevenue[mockKey])
          : db.mockBranchRevenue && db.mockBranchRevenue[reqBr] != null
            ? Number(db.mockBranchRevenue[reqBr])
            : 0) || 0;
      return {
        ok: true,
        branch: reqBr,
        period: reqPer,
        revenue: mockRev,
        source: mockRev > 0 ? "sheets_revenue_mock" : "empty",
      };
    }
    case "/api/admin/uniform-ledger": {
      const u = db.user || DEFAULT_ADMIN_USER;
      const access = resolveUserAccess(u);
      if (!access.permissions?.canViewDeductions && !access.permissions?.canCreateDeduction) {
        throw Object.assign(new Error("Bạn không có quyền truy cập sổ đồng phục."), { status: 403 });
      }
      db.uniformLedger = Array.isArray(db.uniformLedger) ? db.uniformLedger : [];
      if (data?.action) {
        const act = String(data.action).trim().toLowerCase();
        const itemType = String(data.itemType || "shirt").trim().toLowerCase() === "apron" ? "apron" : "shirt";
        const qty = Math.max(1, Math.round(Number(data.quantity || 1)));
        const br = dqNormalizeBranch(data.branch) || String(data.branch || "NVK").toUpperCase();
        const unitPrice = act === "exchange" || act === "doi_ao" ? 0 : itemType === "apron" ? 60000 : 125000;
        const rec = {
          id: "uni-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
          action: act,
          itemType,
          quantity: qty,
          unitPrice,
          amount: act === "import" || act === "exchange" || act === "doi_ao" ? 0 : unitPrice * qty,
          branch: br,
          period: String(data.period || ""),
          employeeKey: String(data.employeeKey || ""),
          employeeName: String(data.employeeName || ""),
          note: String(data.note || ""),
          createdAt: new Date().toISOString(),
          createdBy: u.id,
        };
        db.uniformLedger.push(rec);
        return { ok: true, item: rec, summary: summarizeUniformMock_(db.uniformLedger) };
      }
      const brFilter = data?.branch ? dqNormalizeBranch(data.branch) : "";
      const items = db.uniformLedger.filter((x) => !brFilter || x.branch === brFilter);
      return { ok: true, items, summary: summarizeUniformMock_(items) };
    }
    case "/api/admin/deductions/import-batch": {
      const u = db.user || DEFAULT_ADMIN_USER;
      const access = resolveUserAccess(u);
      if (!access.permissions?.canCreateDeduction) {
        throw Object.assign(new Error("Không có quyền nhập hàng loạt tạm ứng/đồng phục."), { status: 403 });
      }
      const defaultBr = dqNormalizeBranch(data?.branch) || String(data?.branch || "NVK").toUpperCase();
      const per = String(data?.period || "").trim();
      const now = new Date().toISOString();
      const advRows = Array.isArray(data?.advances) ? data.advances : [];
      const uniRows = Array.isArray(data?.uniforms) ? data.uniforms : [];
      const stockRows = Array.isArray(data?.stockImports) ? data.stockImports : [];
      const allowSkipUnmatched = data?.allowSkipUnmatched === true;
      db.deductions = Array.isArray(db.deductions) ? db.deductions : [];
      db.uniformLedger = Array.isArray(db.uniformLedger) ? db.uniformLedger : [];

      const stripRoleSuffixMock = (nameFold) => {
        const tokens = String(nameFold || "").toUpperCase().split(" ").filter(Boolean);
        const roleStop = {
          PV: 1, TT: 1, LT: 1, TN: 1, GS: 1, QL: 1, BAR: 1, BEP: 1, TVU: 1,
          SC: 1, BV: 1, KT: 1, OL: 1, FT: 1, PT: 1, NVK: 1, LVT: 1, CLT: 1, CTDM: 1,
        };
        const rolePhrases = {
          "PHUC VU": 1, "TIEP THUC": 1, "LE TAN": 1, "TIEN THAN": 1,
          "THU NGAN": 1, "TAP VU": 1, "BAO VE": 1, "SUA CHUA": 1,
        };
        let changed = true;
        while (changed && tokens.length > 1) {
          changed = false;
          if (tokens.length > 2) {
            const last2 = tokens[tokens.length - 2] + " " + tokens[tokens.length - 1];
            if (rolePhrases[last2]) {
              tokens.pop();
              tokens.pop();
              changed = true;
              continue;
            }
          }
          if (roleStop[tokens[tokens.length - 1]]) {
            tokens.pop();
            changed = true;
          }
        }
        return tokens.join(" ");
      };

      const candMap = new Map();
      const addCand = (key, branch, name, inAtt) => {
        if (!key) return;
        const cbr = dqNormalizeBranch(branch) || String(key).split("|")[0];
        const cid = String(key).split("|").slice(1).join("|");
        const prev = candMap.get(key);
        if (!prev) {
          candMap.set(key, { key, branch: cbr, id: cid, name: String(name || key).trim(), inAttendance: Boolean(inAtt) });
        } else {
          if (inAtt) prev.inAttendance = true;
          if (name && (!prev.name || prev.name === key)) prev.name = String(name).trim();
        }
      };
      for (const bt of db.batches || []) {
        if (!bt) continue;
        const isTarget = bt.period === per;
        if (Array.isArray(bt.rows)) {
          for (const r of bt.rows) {
            if (r && r.key) addCand(r.key, bt.branch, r.name, isTarget);
          }
        }
        if (Array.isArray(bt.employees)) {
          for (const e of bt.employees) {
            if (e && e.key) addCand(e.key, bt.branch, e.name, isTarget);
          }
        }
      }
      for (const [k, g] of Object.entries(db.employeeGroups || {})) {
        if (g) addCand(k, g.branch, g.name, false);
      }
      for (const [k, p] of Object.entries(db.salaryProfiles || {})) {
        if (p) addCand(k, p.branch, p.name, false);
      }
      for (const [k, h] of Object.entries(db.hrProfiles || {})) {
        if (h) addCand(k, h.branch, h.name, false);
      }
      const candidates = [...candMap.values()];

      const resolveMockEmp = (row) => {
        const br = dqNormalizeBranch(row?.branch || defaultBr) || defaultBr;
        const explicitKey = String(row?.employeeKey || "").trim();
        const rawId = String(row?.employeeId || row?.id || "").trim();
        const rawName = String(row?.employeeName || row?.name || "").trim();
        const idFold = dqGroupFold(rawId).replace(/\s+/g, "").toUpperCase();
        const nameFold = dqGroupFold(rawName).toUpperCase();
        const nameClean = stripRoleSuffixMock(nameFold);
        const isNumId = /^\d+$/.test(rawId);
        const numIdTrim = isNumId ? String(Number(rawId)) : "";

        if (
          row?.isBranchTransfer === true ||
          (br && idFold && idFold === br && (!nameFold || nameFold.replace(/\s+/g, "") === br))
        ) {
          return { skip: true, reason: "Xuất chuyển chi nhánh (" + br + ")" };
        }
        if (explicitKey && explicitKey.includes("|")) {
          const exBr = dqNormalizeBranch(explicitKey.split("|")[0]) || br;
          const found = candMap.get(explicitKey);
          return {
            key: explicitKey,
            branch: exBr,
            name: found?.name || rawName || explicitKey,
            matchedBy: rawId && explicitKey === `${exBr}|${rawId}` ? "id" : "name",
          };
        }
        if (rawId) {
          const idHit = candidates.find((c) => {
            if (c.branch !== br) return false;
            if (c.id.toUpperCase() === rawId.toUpperCase()) return true;
            if (isNumId && /^\d+$/.test(c.id) && String(Number(c.id)) === numIdTrim) return true;
            return false;
          });
          if (idHit) {
            return { key: idHit.key, branch: idHit.branch, name: idHit.name || rawName || idHit.key, matchedBy: "id" };
          }
        }
        const qTokens = nameClean ? nameClean.split(" ").filter(Boolean) : [];
        const qSpaceless = nameClean.replace(/\s+/g, "");
        const scoreCand = (c) => {
          const cFold = dqGroupFold(c.name || "").toUpperCase();
          const cClean = stripRoleSuffixMock(cFold);
          if (!cClean) return 0;
          const cTokens = cClean.split(" ").filter(Boolean);
          const cSpaceless = cClean.replace(/\s+/g, "");
          if (nameClean && cClean === nameClean) return 100;
          if (nameFold && cFold === nameFold) return 98;
          if (qTokens.length >= 2 && cTokens.length >= qTokens.length) {
            if (cTokens.slice(cTokens.length - qTokens.length).join(" ") === qTokens.join(" ")) return 92;
          }
          if (qTokens.length >= 2 && qTokens.every((t) => cTokens.includes(t))) return 86;
          if (qSpaceless.length >= 4 && (cSpaceless.endsWith(qSpaceless) || qSpaceless.endsWith(cSpaceless))) return 84;
          if (idFold.length >= 4 && !isNumId && cSpaceless.endsWith(idFold)) return 80;
          if (qTokens.length >= 2 && cTokens.length === 1 && qTokens[qTokens.length - 1] === cTokens[0] && cTokens[0].length >= 2) return 76;
          return 0;
        };
        const sameHits = [];
        const otherHits = [];
        for (const c of candidates) {
          const sc = scoreCand(c);
          if (sc < 75) continue;
          const hit = { c, sc, inAttendance: c.inAttendance };
          if (c.branch === br) sameHits.push(hit);
          else otherHits.push(hit);
        }
        const sortHits = (arr) => arr.sort((a, b) => b.sc - a.sc || (b.inAttendance ? 1 : 0) - (a.inAttendance ? 1 : 0));
        sortHits(sameHits);
        if (sameHits.length && sameHits[0].sc >= 75) {
          return { key: sameHits[0].c.key, branch: sameHits[0].c.branch, name: sameHits[0].c.name, matchedBy: "name" };
        }
        sortHits(otherHits);
        if (otherHits.length && otherHits[0].sc >= 86) {
          return { key: otherHits[0].c.key, branch: otherHits[0].c.branch, name: otherHits[0].c.name, matchedBy: "name" };
        }
        if (isNumId || !allowSkipUnmatched) {
          const fallbackKey = `${br}|${String(rawId || slugIdLocal(rawName)).trim()}`;
          return { key: fallbackKey, branch: br, name: rawName || fallbackKey, matchedBy: "id" };
        }
        return { unmatched: true, reason: `Không khớp nhân viên cho "${rawName || rawId}"` };
      };

      let createdAdvances = 0;
      let createdUniforms = 0;
      let createdFreeExchanges = 0;
      let collectedCount = 0;
      let duplicateCount = 0;
      let matchedByNameCount = 0;
      const created = [];
      const skipped = [];
      const unmatched = [];
      const autoApprove = data?.autoApprove !== false && !!access.permissions?.canConfirmDeduction;

      for (const a of advRows) {
        if (a?.skip === true) { skipped.push({ employeeName: a.employeeName || "", reason: a.skipReason || "Bỏ qua" }); continue; }
        const amt = Math.round(Number(a.amount || 0));
        if (amt <= 0) continue;
        const emp = resolveMockEmp(a);
        if (emp.skip) { skipped.push({ employeeName: a.employeeName || "", reason: emp.reason }); continue; }
        if (emp.unmatched) { unmatched.push({ employeeName: a.employeeName || "", employeeId: a.employeeId || "", reason: emp.reason }); continue; }
        if (emp.matchedBy === "name") matchedByNameCount++;
        const rec = {
          id: "ded-adv-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
          branch: emp.branch,
          period: per,
          employeeKey: emp.key,
          employeeName: emp.name,
          category: "advance",
          title: String(a.title || "Đăng ký ứng lương").slice(0, 140),
          quantity: 1,
          amount: amt,
          date: String(a.date || now.slice(0, 10)),
          note: String(a.note || "").slice(0, 400),
          status: autoApprove ? "approved" : "pending",
          createdBy: u.id,
          createdByName: u.name || u.id,
          createdAt: now,
          confirmedBy: autoApprove ? u.id : null,
          confirmedAt: autoApprove ? now : null,
          deleted: false,
        };
        db.deductions.push(rec);
        created.push(rec);
        createdAdvances++;
      }

      for (const un of uniRows) {
        if (un?.skip === true || un?.isBranchTransfer === true) {
          skipped.push({ employeeName: un?.employeeName || un?.employeeId || "", reason: un?.skipReason || "Bỏ qua" });
          continue;
        }
        const shirtQty = Math.max(0, Math.round(Number(un.shirts ?? un.shirtQty ?? 0)));
        const apronQty = Math.max(0, Math.round(Number(un.aprons ?? un.apronQty ?? 0)));
        const exchQty = Math.max(0, Math.round(Number(un.exchangeQty || 0)));
        const impShirt = Math.max(0, Math.round(Number(un.importShirtQty || 0)));
        const impApron = Math.max(0, Math.round(Number(un.importApronQty || 0)));
        const isExchange = String(un.actionType || "").toLowerCase() === "exchange";
        const customAmt = Math.max(0, Math.round(Number(un.amount || 0)));
        const rowBr = dqNormalizeBranch(un.branch || defaultBr) || defaultBr;
        if (impShirt > 0) db.uniformLedger.push({ id: "uni-imp-s-" + Math.random().toString(36).slice(2, 7), action: "import", itemType: "shirt", quantity: impShirt, unitPrice: 0, amount: 0, branch: rowBr, period: per, createdAt: now });
        if (impApron > 0) db.uniformLedger.push({ id: "uni-imp-a-" + Math.random().toString(36).slice(2, 7), action: "import", itemType: "apron", quantity: impApron, unitPrice: 0, amount: 0, branch: rowBr, period: per, createdAt: now });

        if (shirtQty <= 0 && apronQty <= 0 && exchQty <= 0 && customAmt <= 0) continue;
        const emp = resolveMockEmp(un);
        if (emp.skip) { skipped.push({ employeeName: un?.employeeName || un?.employeeId || "", reason: emp.reason }); continue; }
        if (emp.unmatched) { unmatched.push({ employeeName: un?.employeeName || "", employeeId: un?.employeeId || "", branch: rowBr, reason: emp.reason }); continue; }
        if (emp.matchedBy === "name") matchedByNameCount++;

        const isCollected =
          un.collected === true ||
          (/da thu/i.test(dqGroupFold(un.statusText || "")) && !/chua thu/i.test(dqGroupFold(un.statusText || "")));
        const paymentMethod = String(un.paymentMethod || "").trim();

        if (exchQty > 0 || isExchange) {
          db.uniformLedger.push({ id: "uni-ex-" + Math.random().toString(36).slice(2, 7), action: "exchange", itemType: "shirt", quantity: exchQty || shirtQty || 1, unitPrice: 0, amount: 0, branch: emp.branch, period: per, employeeKey: emp.key, employeeName: emp.name, createdAt: now });
          createdFreeExchanges++;
          if (isExchange) continue;
        }
        const amt = customAmt > 0 ? customAmt : shirtQty * 125000 + apronQty * 60000;
        const dateStr = String(un.date || now.slice(0, 10));
        if (isCollected) {
          const dupCol = db.uniformLedger.some(
            (l) =>
              l &&
              l.period === per &&
              l.employeeKey === emp.key &&
              l.date === dateStr &&
              l.collected === true &&
              Number(l.totalAmount || l.amount || 0) === amt,
          );
          if (dupCol) {
            duplicateCount++;
            skipped.push({ employeeName: emp.name, reason: "Trùng dòng đồng phục đã thu" });
            continue;
          }
          if (shirtQty > 0) {
            db.uniformLedger.push({ id: "uni-is-s-" + Math.random().toString(36).slice(2, 7), action: "issue", itemType: "shirt", quantity: shirtQty, unitPrice: 125000, amount: shirtQty * 125000, totalAmount: amt, date: dateStr, collected: true, paymentMethod, deductedFromPayroll: false, branch: emp.branch, period: per, employeeKey: emp.key, employeeName: emp.name, createdAt: now });
          }
          if (apronQty > 0) {
            db.uniformLedger.push({ id: "uni-is-a-" + Math.random().toString(36).slice(2, 7), action: "issue", itemType: "apron", quantity: apronQty, unitPrice: 60000, amount: apronQty * 60000, totalAmount: amt, date: dateStr, collected: true, paymentMethod, deductedFromPayroll: false, branch: emp.branch, period: per, employeeKey: emp.key, employeeName: emp.name, createdAt: now });
          }
          if (shirtQty <= 0 && apronQty <= 0 && amt > 0) {
            db.uniformLedger.push({ id: "uni-is-o-" + Math.random().toString(36).slice(2, 7), action: "issue", itemType: "other", quantity: 1, unitPrice: amt, amount: amt, totalAmount: amt, date: dateStr, collected: true, paymentMethod, deductedFromPayroll: false, branch: emp.branch, period: per, employeeKey: emp.key, employeeName: emp.name, createdAt: now });
          }
          collectedCount++;
          continue;
        }
        if (amt > 0) {
          const dupDed = db.deductions.some(
            (ex) =>
              ex &&
              !ex.deleted &&
              ex.status !== "rejected" &&
              ex.category === "uniform" &&
              ex.period === per &&
              ex.employeeKey === emp.key &&
              ex.date === dateStr &&
              Number(ex.amount || 0) === amt,
          );
          if (dupDed) {
            duplicateCount++;
            skipped.push({ employeeName: emp.name, reason: "Trùng khoản khấu trừ đồng phục đã nạp" });
            continue;
          }
          if (shirtQty > 0) {
            db.uniformLedger.push({ id: "uni-is-s-" + Math.random().toString(36).slice(2, 7), action: "issue", itemType: "shirt", quantity: shirtQty, unitPrice: 125000, amount: shirtQty * 125000, totalAmount: amt, date: dateStr, collected: false, paymentMethod: "", deductedFromPayroll: true, branch: emp.branch, period: per, employeeKey: emp.key, employeeName: emp.name, createdAt: now });
          }
          if (apronQty > 0) {
            db.uniformLedger.push({ id: "uni-is-a-" + Math.random().toString(36).slice(2, 7), action: "issue", itemType: "apron", quantity: apronQty, unitPrice: 60000, amount: apronQty * 60000, totalAmount: amt, date: dateStr, collected: false, paymentMethod: "", deductedFromPayroll: true, branch: emp.branch, period: per, employeeKey: emp.key, employeeName: emp.name, createdAt: now });
          }
          const rec = {
            id: "ded-uni-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
            branch: emp.branch,
            period: per,
            employeeKey: emp.key,
            employeeName: emp.name,
            category: "uniform",
            title: `Đồng phục (${shirtQty} áo, ${apronQty} tạp dề)`,
            quantity: Math.max(1, shirtQty + apronQty),
            amount: amt,
            date: dateStr,
            note: String(un.note || "").slice(0, 400),
            status: autoApprove ? "approved" : "pending",
            createdBy: u.id,
            createdByName: u.name || u.id,
            createdAt: now,
            confirmedBy: autoApprove ? u.id : null,
            confirmedAt: autoApprove ? now : null,
            deleted: false,
          };
          db.deductions.push(rec);
          created.push(rec);
          createdUniforms++;
        }
      }

      for (const stk of stockRows) {
        const sQ = Math.max(0, Math.round(Number(stk?.shirts || 0)));
        const aQ = Math.max(0, Math.round(Number(stk?.aprons || 0)));
        const sBr = dqNormalizeBranch(stk?.branch || defaultBr) || defaultBr;
        if (sQ > 0) db.uniformLedger.push({ id: "uni-imp-s-" + Math.random().toString(36).slice(2, 7), action: "import", itemType: "shirt", quantity: sQ, unitPrice: 125000, amount: sQ * 125000, branch: sBr, period: per, createdAt: now });
        if (aQ > 0) db.uniformLedger.push({ id: "uni-imp-a-" + Math.random().toString(36).slice(2, 7), action: "import", itemType: "apron", quantity: aQ, unitPrice: 60000, amount: aQ * 60000, branch: sBr, period: per, createdAt: now });
      }

      return {
        ok: true,
        count: created.length,
        createdAdvances,
        createdUniforms,
        createdFreeExchanges,
        collectedCount,
        duplicateCount,
        matchedByNameCount,
        skippedCount: skipped.length + unmatched.length,
        skipped,
        unmatched,
        autoApprove,
        items: created,
      };
    }
    case "/api/admin/deductions": {
      const u = db.user || DEFAULT_ADMIN_USER;
      const access = resolveUserAccess(u);
      if (!access.permissions?.canViewDeductions) {
        throw Object.assign(new Error("Bạn không có quyền xem tạm ứng & khấu trừ."), { status: 403 });
      }
      const fBr = data?.branch ? dqNormalizeBranch(data.branch) || String(data.branch).trim() : "";
      const fPer = data?.period ? String(data.period).trim() : "";
      const fCat = data?.category ? String(data.category).trim() : "";
      const fSt = data?.status ? String(data.status).trim() : "";
      const fQ = dqGroupFold(data?.q || "");
      const isDeptScoped =
        !access.isGlobal && (access.teamScope === "inside" || access.teamScope === "outside");
      const items = (db.deductions || [])
        .filter((rec) => {
          if (!rec || rec.deleted === true) return false;
          const br = dqNormalizeBranch(rec.branch) || String(rec.employeeKey || "").split("|")[0];
          if (!access.isGlobal && !access.branches.includes(br)) return false;
          if (isDeptScoped && dqMockEmpTeam(db, rec.employeeKey) !== access.teamScope) return false;
          if (fBr && br !== fBr) return false;
          if (fPer && rec.period !== fPer) return false;
          if (fCat && rec.category !== fCat) return false;
          if (fSt && fSt !== "all" && rec.status !== fSt) return false;
          if (fQ) {
            const hay = dqGroupFold([rec.employeeKey, rec.employeeName, rec.title, rec.note].join(" "));
            if (!hay.includes(fQ)) return false;
          }
          return true;
        })
        .slice()
        .sort((a, z) => String(z.createdAt || "").localeCompare(String(a.createdAt || "")));
      const summary = {
        totalCount: items.length,
        pendingCount: 0,
        pendingTotal: 0,
        approvedCount: 0,
        approvedTotal: 0,
        approvedAdvance: 0,
        approvedDeductions: 0,
        rejectedCount: 0,
        byCategory: { advance: 0, uniform: 0, asset_tool: 0, fine: 0, other_deduction: 0 },
      };
      for (const rec of items) {
        const amt = Math.max(0, Number(rec.amount) || 0);
        if (rec.status === "pending") {
          summary.pendingCount++;
          summary.pendingTotal += amt;
        } else if (rec.status === "approved") {
          summary.approvedCount++;
          summary.approvedTotal += amt;
          if (rec.category === "advance") summary.approvedAdvance += amt;
          else summary.approvedDeductions += amt;
        } else if (rec.status === "rejected") summary.rejectedCount++;
        if (Object.prototype.hasOwnProperty.call(summary.byCategory, rec.category)) summary.byCategory[rec.category] += amt;
      }
      return { ok: true, items, summary };
    }
    case "/api/admin/deductions/create": {
      const u = db.user || DEFAULT_ADMIN_USER;
      const access = resolveUserAccess(u);
      if (!access.permissions?.canCreateDeduction) {
        throw Object.assign(new Error("Bạn không có quyền tạo khoản tạm ứng/khấu trừ."), { status: 403 });
      }
      const key =
        data?.employeeKey && String(data.employeeKey).includes("|")
          ? String(data.employeeKey).trim()
          : `${dqNormalizeBranch(data?.branch) || data?.branch}|${String(data?.employeeId || "").trim()}`;
      const br = key.split("|")[0];
      if (!access.isGlobal && !access.branches.includes(br)) {
        throw Object.assign(new Error("Không có quyền chi nhánh " + br), { status: 403 });
      }
      if (!access.isGlobal && (access.teamScope === "inside" || access.teamScope === "outside")) {
        if (dqMockEmpTeam(db, key) !== access.teamScope) {
          throw Object.assign(new Error("Ngoài phạm vi bộ phận."), { status: 403 });
        }
      }
      const per = String(data?.period || "").trim();
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(per)) {
        throw Object.assign(new Error("Kỳ lương không hợp lệ."), { status: 400 });
      }
      if (db.batches.some((b) => b && b.branch === br && b.locked && b.period >= per)) {
        throw Object.assign(new Error("Kỳ đã khóa."), { status: 400 });
      }
      const cat = String(data?.category || "").trim();
      if (!DQ_DEDUCTION_CATEGORIES.includes(cat)) {
        throw Object.assign(new Error("Loại không hợp lệ."), { status: 400 });
      }
      const title = String(data?.title || "").trim();
      if (!title) throw Object.assign(new Error("Thiếu tiêu đề."), { status: 400 });
      const rawAmt = Number(data?.amount);
      if (cat === "uniform" || cat === "asset_tool") {
        if (!Number.isFinite(rawAmt) || rawAmt < 0) throw Object.assign(new Error("Số tiền không hợp lệ."), { status: 400 });
      } else if (!Number.isFinite(rawAmt) || rawAmt <= 0) {
        throw Object.assign(new Error("Số tiền phải > 0."), { status: 400 });
      }
      db.workflowSequence = (db.workflowSequence || 0) + 1;
      const now = new Date().toISOString();
      const empName =
        (db.employeeGroups || []).find((g) => g.key === key)?.name ||
        (db.salaryProfiles || []).find((p) => p.key === key)?.name ||
        String(data?.employeeName || "") ||
        key;
      const item = {
        id: "ded-" + db.workflowSequence,
        employeeKey: key,
        employeeName: empName,
        branch: br,
        period: per,
        category: cat,
        title,
        quantity: Math.max(1, Math.round(Number(data?.quantity || 1))),
        amount: Math.round(rawAmt),
        date: String(data?.date || now.slice(0, 10)),
        note: String(data?.note || "").slice(0, 500),
        status: "pending",
        createdBy: u.id,
        createdByName: u.name || u.id,
        createdAt: now,
        confirmedBy: null,
        confirmedByName: null,
        confirmedAt: null,
        rejectedBy: null,
        rejectedByName: null,
        rejectedAt: null,
        rejectReason: "",
        deleted: false,
        deletedAt: null,
        deletedBy: null,
      };
      db.deductions = Array.isArray(db.deductions) ? db.deductions : [];
      db.deductions.push(item);
      dqRecordAudit(db, u, {
        action: "deduction-create",
        targetType: "deduction",
        targetId: item.id,
        targetName: item.title,
        branch: br,
        employeeKey: key,
        period: per,
        beforeData: null,
        afterData: item,
        summary: `Tạo khoản ${item.title}`,
      });
      return { ok: true, item };
    }
    case "/api/admin/deductions/confirm": {
      const u = db.user || DEFAULT_ADMIN_USER;
      const access = resolveUserAccess(u);
      if (!access.permissions?.canConfirmDeduction) {
        throw Object.assign(new Error("Không có quyền xác nhận."), { status: 403 });
      }
      if (data?.confirmed !== true) {
        throw Object.assign(new Error("Yêu cầu xác nhận (confirmed: true)."), { status: 400 });
      }
      const rec = (db.deductions || []).find((x) => x && x.id === data?.id && x.deleted !== true);
      if (!rec) throw Object.assign(new Error("Không tìm thấy."), { status: 404 });
      if (!access.isGlobal && !access.branches.includes(rec.branch)) {
        throw Object.assign(new Error("Không có quyền chi nhánh."), { status: 403 });
      }
      if (rec.status !== "pending") throw Object.assign(new Error("Đã xử lý."), { status: 400 });
      if (db.batches.some((b) => b && b.branch === rec.branch && b.locked && b.period >= rec.period)) {
        throw Object.assign(new Error("Kỳ đã khóa."), { status: 400 });
      }
      const now = new Date().toISOString();
      rec.status = "approved";
      rec.confirmedBy = u.id;
      rec.confirmedByName = u.name || u.id;
      rec.confirmedAt = now;
      const batch = db.batches.find((b) => b && b.period === rec.period && b.branch === rec.branch);
      if (batch) {
        batch.published = false;
        batch.publishedAt = null;
        batch.updatedAt = now;
        batch.contentUpdatedAt = now;
      }
      dqRecordAudit(db, u, {
        action: "deduction-approve",
        targetType: "deduction",
        targetId: rec.id,
        targetName: rec.title,
        branch: rec.branch,
        employeeKey: rec.employeeKey,
        period: rec.period,
        beforeData: { status: "pending" },
        afterData: { status: "approved", confirmedAt: now },
        summary: `Duyệt khoản ${rec.title}`,
        confirmed: true,
      });
      return { ok: true, item: rec };
    }
    case "/api/admin/deductions/reject": {
      const u = db.user || DEFAULT_ADMIN_USER;
      const access = resolveUserAccess(u);
      if (!access.permissions?.canConfirmDeduction) {
        throw Object.assign(new Error("Không có quyền từ chối."), { status: 403 });
      }
      if (data?.confirmed !== true) {
        throw Object.assign(new Error("Yêu cầu xác nhận (confirmed: true)."), { status: 400 });
      }
      const rec = (db.deductions || []).find((x) => x && x.id === data?.id && x.deleted !== true);
      if (!rec) throw Object.assign(new Error("Không tìm thấy."), { status: 404 });
      if (!access.isGlobal && !access.branches.includes(rec.branch)) {
        throw Object.assign(new Error("Không có quyền chi nhánh."), { status: 403 });
      }
      if (rec.status !== "pending") throw Object.assign(new Error("Đã xử lý."), { status: 400 });
      const reason = String(data?.reason || "").trim();
      if (!reason) throw Object.assign(new Error("Thiếu lý do từ chối."), { status: 400 });
      const now = new Date().toISOString();
      rec.status = "rejected";
      rec.rejectedBy = u.id;
      rec.rejectedByName = u.name || u.id;
      rec.rejectedAt = now;
      rec.rejectReason = reason;
      dqRecordAudit(db, u, {
        action: "deduction-reject",
        targetType: "deduction",
        targetId: rec.id,
        targetName: rec.title,
        branch: rec.branch,
        employeeKey: rec.employeeKey,
        period: rec.period,
        beforeData: { status: "pending" },
        afterData: { status: "rejected", rejectReason: reason },
        summary: `Từ chối khoản ${rec.title}`,
        reason,
        confirmed: true,
      });
      return { ok: true, item: rec };
    }
    case "/api/admin/deductions/delete": {
      const u = db.user || DEFAULT_ADMIN_USER;
      const access = resolveUserAccess(u);
      if (!access.permissions?.canDeleteDeduction) {
        throw Object.assign(new Error("Không có quyền xóa."), { status: 403 });
      }
      if (data?.confirmed !== true) {
        throw Object.assign(new Error("Yêu cầu xác nhận (confirmed: true)."), { status: 400 });
      }
      const rec = (db.deductions || []).find((x) => x && x.id === data?.id && x.deleted !== true);
      if (!rec) throw Object.assign(new Error("Không tìm thấy."), { status: 404 });
      if (!access.isGlobal && !access.branches.includes(rec.branch)) {
        throw Object.assign(new Error("Không có quyền chi nhánh."), { status: 403 });
      }
      if (db.batches.some((b) => b && b.branch === rec.branch && b.locked && b.period >= rec.period)) {
        throw Object.assign(new Error("Kỳ đã khóa."), { status: 400 });
      }
      const now = new Date().toISOString();
      const wasApproved = rec.status === "approved";
      rec.deleted = true;
      rec.deletedAt = now;
      rec.deletedBy = u.id;
      if (wasApproved) {
        const batch = db.batches.find((b) => b && b.period === rec.period && b.branch === rec.branch);
        if (batch) {
          batch.published = false;
          batch.publishedAt = null;
          batch.updatedAt = now;
          batch.contentUpdatedAt = now;
        }
      }
      dqRecordAudit(db, u, {
        action: "deduction-delete",
        targetType: "deduction",
        targetId: rec.id,
        targetName: rec.title,
        branch: rec.branch,
        employeeKey: rec.employeeKey,
        period: rec.period,
        beforeData: { status: rec.status },
        afterData: { deleted: true },
        summary: `Xóa khoản ${rec.title}`,
        confirmed: true,
      });
      return { ok: true, id: rec.id };
    }
    case "/api/admin/hr/profiles": {
      const u = db.user || DEFAULT_ADMIN_USER;
      const access = resolveUserAccess(u);
      if (!access.permissions?.canViewHr) {
        throw Object.assign(new Error("Bạn không có quyền xem hồ sơ nhân sự."), { status: 403 });
      }
      const branchFilter = String(data?.branch || "").trim().toUpperCase();
      const statusFilter = String(data?.status || "").trim();
      const q = String(data?.q || "").trim().toLowerCase();
      const deleted = db.deletedEmployees || {};
      const profilesMap = db.hrProfiles && typeof db.hrProfiles === "object" ? db.hrProfiles : {};
      const salList = Array.isArray(db.salaryProfiles) ? db.salaryProfiles : Object.values(db.salaryProfiles || {});
      const salByKey = new Map(salList.filter((s) => s && s.key).map((s) => [s.key, s]));
      const dedAssetCounts = {};
      (db.deductions || []).forEach((rec) => {
        if (!rec || rec.deleted === true || rec.status === "rejected") return;
        if (rec.category !== "uniform" && rec.category !== "asset_tool") return;
        dedAssetCounts[rec.employeeKey] = (dedAssetCounts[rec.employeeKey] || 0) + 1;
      });
      const empMap = new Map();
      (db.employeeGroups || []).forEach((g) => {
        if (!g || !g.key || deleted[g.key]) return;
        empMap.set(g.key, {
          key: g.key,
          branch: g.branch || String(g.key).split("|")[0],
          id: g.id || String(g.key).split("|").slice(1).join("|"),
          name: g.name || "",
          team: g.team || "",
          employment: g.employment || "",
          positionCode: g.positionCode || "",
        });
      });
      (db.batches || []).forEach((b) => {
        (b?.rows || []).forEach((r) => {
          if (!r || !r.key || deleted[r.key] || empMap.has(r.key)) return;
          empMap.set(r.key, {
            key: r.key,
            branch: b.branch || String(r.key).split("|")[0],
            id: String(r.key).split("|").slice(1).join("|"),
            name: r.name || "",
            team: dqMockEmpTeam(db, r.key),
            employment: r.employment || "",
            positionCode: r.positionCode || "",
          });
        });
      });
      salList.forEach((s) => {
        if (!s || !s.key || deleted[s.key] || empMap.has(s.key)) return;
        empMap.set(s.key, {
          key: s.key,
          branch: s.branch || String(s.key).split("|")[0],
          id: s.id || String(s.key).split("|").slice(1).join("|"),
          name: s.name || "",
          team: s.team || "",
          employment: s.employment || "",
          positionCode: s.positionCode || "",
        });
      });
      const items = [];
      empMap.forEach((emp) => {
        if (!access.isGlobal && !access.branches.includes(emp.branch)) return;
        if (!access.isGlobal && (access.teamScope === "inside" || access.teamScope === "outside") && emp.team !== access.teamScope) return;
        if (branchFilter && branchFilter !== "ALL" && emp.branch !== branchFilter) return;
        const p = profilesMap[emp.key] || {};
        const sal = salByKey.get(emp.key) || {};
        const empStatus = p.status || "active";
        if (statusFilter && empStatus !== statusFilter) return;
        const name = emp.name || p.name || "";
        const id = emp.id || p.empId || "";
        if (q && !name.toLowerCase().includes(q) && !String(id).toLowerCase().includes(q) && !String(p.phone || "").toLowerCase().includes(q)) return;
        const missingFields = [];
        if (!String(p.phone || "").trim()) missingFields.push("SĐT");
        if (!String(p.idCard || "").trim()) missingFields.push("CCCD");
        if (!String(p.joinDate || "").trim()) missingFields.push("Ngày vào làm");
        if (!String(p.position || emp.positionCode || "").trim()) missingFields.push("Chức vụ");
        items.push({
          key: emp.key,
          branch: emp.branch,
          id,
          name,
          team: emp.team || p.team || "",
          employment: emp.employment || p.employment || "",
          position: p.position || emp.positionCode || "",
          phone: p.phone || "",
          email: p.email || "",
          idCard: p.idCard || "",
          joinDate: p.joinDate || "",
          leaveDate: p.leaveDate || "",
          status: empStatus,
          resignType: p.resignType || "",
          transferredFrom: p.transferredFrom || "",
          transferredAt: p.transferredAt || "",
          transferNote: p.transferNote || "",
          settledAndRemovedFromPayroll: !!p.settledAndRemovedFromPayroll,
          baseRate: p.baseRate !== undefined ? Number(p.baseRate || 0) : Number(sal.rate || 0),
          assetCount: dedAssetCounts[emp.key] || 0,
          missingFields,
          updatedAt: p.updatedAt || "",
        });
      });
      return { ok: true, items, total: items.length };
    }
    case "/api/admin/hr/profile": {
      const u = db.user || DEFAULT_ADMIN_USER;
      const access = resolveUserAccess(u);
      if (!access.permissions?.canViewHr) {
        throw Object.assign(new Error("Bạn không có quyền xem hồ sơ nhân sự."), { status: 403 });
      }
      const empKey = String(data?.empKey || "").trim();
      if (!empKey) throw Object.assign(new Error("Thiếu mã nhân viên (empKey)"), { status: 400 });
      const salList = Array.isArray(db.salaryProfiles) ? db.salaryProfiles : Object.values(db.salaryProfiles || {});
      const sal = salList.find((s) => s && s.key === empKey) || {};
      let empInfo = (db.employeeGroups || []).find((x) => x && x.key === empKey);
      if (!empInfo) {
        for (const b of db.batches || []) {
          const r = (b?.rows || []).find((x) => x && x.key === empKey);
          if (r) {
            empInfo = {
              key: empKey,
              branch: b.branch || String(empKey).split("|")[0],
              id: String(empKey).split("|").slice(1).join("|"),
              name: r.name || "",
              team: dqMockEmpTeam(db, empKey),
              employment: r.employment || "",
              positionCode: r.positionCode || "",
            };
            break;
          }
        }
      }
      const branch = dqNormalizeBranch((empInfo && empInfo.branch) || sal.branch || empKey.split("|")[0] || "") || String(empKey.split("|")[0] || "").trim().toUpperCase();
      if (!access.isGlobal && branch && !access.branches.includes(branch)) {
        throw Object.assign(new Error("Không có quyền truy cập chi nhánh khác"), { status: 403 });
      }
      if (!access.isGlobal && (access.teamScope === "inside" || access.teamScope === "outside")) {
        if (dqMockEmpTeam(db, empKey) !== access.teamScope) {
          throw Object.assign(new Error("Không có quyền truy cập hồ sơ ngoài bộ phận được phân."), { status: 403 });
        }
      }
      if (!db.hrProfiles || typeof db.hrProfiles !== "object") db.hrProfiles = {};
      if (!Array.isArray(db.hrHistory)) db.hrHistory = [];
      const baseline = {
        empKey,
        branch,
        empId: String((empInfo && empInfo.id) || sal.id || empKey.split("|")[1] || "").trim(),
        name: String((empInfo && empInfo.name) || sal.name || "").trim(),
        team: String((empInfo && empInfo.team) || sal.team || "").trim(),
        employment: String((empInfo && empInfo.employment) || sal.employment || "").trim(),
        position: String((empInfo && empInfo.positionCode) || sal.positionCode || "").trim(),
        baseRate: Number(sal.rate || 0),
        status: "active",
      };
      const assets = (db.deductions || []).filter(
        (rec) => rec && rec.deleted !== true && rec.employeeKey === empKey && rec.status !== "rejected" && (rec.category === "uniform" || rec.category === "asset_tool"),
      );
      if (data?.profile && typeof data.profile === "object") {
        const inp = data.profile;
        const prev = Object.assign({}, baseline, db.hrProfiles[empKey] || {});
        if (!access.permissions?.canEditHrFull) {
          const inpBranch =
            inp.branch !== undefined
              ? dqNormalizeBranch(inp.branch) || String(inp.branch || "").trim().toUpperCase()
              : prev.branch;
          const inpRate = inp.baseRate !== undefined ? Number(inp.baseRate) : Number(prev.baseRate || 0);
          const changedRestricted =
            (inp.branch !== undefined && inpBranch !== String(prev.branch || "").trim().toUpperCase()) ||
            (inp.team !== undefined && String(inp.team || "").trim() !== String(prev.team || "").trim()) ||
            (inp.baseRate !== undefined && (!Number.isFinite(inpRate) || inpRate !== Number(prev.baseRate || 0))) ||
            (inp.employment !== undefined && String(inp.employment || "").trim() !== String(prev.employment || "").trim()) ||
            (inp.position !== undefined && String(inp.position || "").trim() !== String(prev.position || "").trim()) ||
            (inp.status !== undefined && String(inp.status || "").trim() !== String(prev.status || "active").trim()) ||
            (inp.joinDate !== undefined && String(inp.joinDate || "").trim() !== String(prev.joinDate || "").trim()) ||
            (inp.leaveDate !== undefined && String(inp.leaveDate || "").trim() !== String(prev.leaveDate || "").trim());
          if (changedRestricted) {
            throw Object.assign(
              new Error("Quản lý bộ phận chỉ được cập nhật thông tin liên hệ nhân sự, không được chỉnh sửa mức lương, chi nhánh, bộ phận hoặc trạng thái."),
              { status: 403 },
            );
          }
        }
        let nextBaseRate = Number(prev.baseRate || 0);
        if (inp.baseRate !== undefined) {
          const r = Number(inp.baseRate);
          if (!Number.isFinite(r) || r < 0) {
            throw Object.assign(new Error("Mức lương không hợp lệ."), { status: 400 });
          }
          nextBaseRate = r;
        }
        const nextStatus = String(inp.status !== undefined ? inp.status : (prev.status || "active")).trim();
        if (!["active", "on_leave", "resigned"].includes(nextStatus)) {
          throw Object.assign(new Error("Trạng thái nhân sự không hợp lệ."), { status: 400 });
        }
        const rawNextBranch = String(inp.branch || prev.branch || branch).trim().toUpperCase();
        const nextBranch = dqNormalizeBranch(rawNextBranch) || rawNextBranch;
        if (!access.isGlobal && !access.branches.includes(nextBranch)) {
          throw Object.assign(new Error("Không có quyền truy cập chi nhánh khác"), { status: 403 });
        }
        const confirmReq = dqRequireConfirmCompat(data, "Cập nhật hồ sơ nhân sự " + empKey);
        if (confirmReq) return confirmReq;
        const canFull = !!access.permissions?.canEditHrFull;
        const now = new Date().toISOString();
        const prevBrCode = String(prev.branch || branch || "").trim().toUpperCase();
        const didTransfer = canFull && nextBranch && prevBrCode && nextBranch !== prevBrCode;
        const next = {
          empKey,
          branch: canFull ? nextBranch : prev.branch,
          empId: String(inp.empId || prev.empId || empKey.split("|")[1] || "").trim(),
          name: String(inp.name || prev.name || "").trim(),
          phone: String(inp.phone !== undefined ? inp.phone : (prev.phone || "")).trim(),
          email: String(inp.email !== undefined ? inp.email : (prev.email || "")).trim(),
          idCard: String(inp.idCard !== undefined ? inp.idCard : (prev.idCard || "")).trim(),
          address: String(inp.address !== undefined ? inp.address : (prev.address || "")).trim(),
          dob: String(inp.dob !== undefined ? inp.dob : (prev.dob || "")).trim(),
          gender: String(inp.gender !== undefined ? inp.gender : (prev.gender || "")).trim(),
          emergencyContact: String(inp.emergencyContact !== undefined ? inp.emergencyContact : (prev.emergencyContact || "")).trim(),
          position: canFull ? String(inp.position !== undefined ? inp.position : (prev.position || "")).trim() : String(prev.position || "").trim(),
          team: canFull ? String(inp.team !== undefined ? inp.team : (prev.team || "")).trim() : String(prev.team || "").trim(),
          employment: canFull ? String(inp.employment !== undefined ? inp.employment : (prev.employment || "")).trim() : String(prev.employment || "").trim(),
          joinDate: canFull ? String(inp.joinDate !== undefined ? inp.joinDate : (prev.joinDate || "")).trim() : String(prev.joinDate || "").trim(),
          leaveDate: canFull ? String(inp.leaveDate !== undefined ? inp.leaveDate : (prev.leaveDate || "")).trim() : String(prev.leaveDate || "").trim(),
          status: canFull ? nextStatus : String(prev.status || "active").trim(),
          resignType: canFull ? (nextStatus === "active" ? "" : String(inp.resignType !== undefined ? inp.resignType : (prev.resignType || "")).trim()) : String(prev.resignType || "").trim(),
          transferredFrom: canFull ? (inp.clearTransfer === true ? "" : didTransfer ? prevBrCode : String(inp.transferredFrom !== undefined ? inp.transferredFrom : (prev.transferredFrom || "")).trim()) : String(prev.transferredFrom || "").trim(),
          transferredAt: canFull ? (inp.clearTransfer === true ? "" : didTransfer ? now : String(inp.transferredAt !== undefined ? inp.transferredAt : (prev.transferredAt || "")).trim()) : String(prev.transferredAt || "").trim(),
          transferNote: canFull ? (inp.clearTransfer === true ? "" : String(inp.transferNote !== undefined ? inp.transferNote : (prev.transferNote || "")).trim()) : String(prev.transferNote || "").trim(),
          settledAndRemovedFromPayroll: canFull && nextStatus === "active" ? false : !!(inp.settledAndRemovedFromPayroll !== undefined ? inp.settledAndRemovedFromPayroll : prev.settledAndRemovedFromPayroll),
          baseRate: canFull ? nextBaseRate : Number(prev.baseRate || 0),
          note: String(inp.note !== undefined ? inp.note : (prev.note || "")).trim(),
          updatedAt: now,
          updatedBy: u.name || u.username || u.key || u.id,
        };
        if (
          canFull &&
          ((inp.team !== undefined && ["", "inside", "outside", "maintenance"].includes(next.team)) ||
            (inp.employment !== undefined && ["", "FT", "PT", "OL"].includes(next.employment)))
        ) {
          db.employeeGroups = db.employeeGroups || [];
          let eg = db.employeeGroups.find((x) => x && x.key === empKey);
          const nextTeamVal = inp.team !== undefined ? next.team : (eg?.team || "");
          const nextEmpVal = inp.employment !== undefined ? next.employment : (eg?.employment || "");
          if (eg) {
            eg.team = nextTeamVal;
            eg.employment = nextEmpVal;
            eg.manual = true;
            eg.source = "Quản trị cập nhật trên web";
            eg.updatedAt = now;
          } else {
            eg = {
              key: empKey,
              branch: next.branch,
              id: next.empId,
              name: next.name || empKey,
              team: nextTeamVal,
              employment: nextEmpVal,
              manual: true,
              source: "Quản trị cập nhật trên web",
              updatedAt: now,
            };
            db.employeeGroups.push(eg);
          }
          dqSyncProfileFromGroup(db, empKey, nextTeamVal, nextEmpVal, next.name, now, u.id);
        }
        const trackedFields = [
          ["branch", "Chi nhánh"],
          ["position", "Chức vụ"],
          ["team", "Bộ phận"],
          ["employment", "Loại nhân viên"],
          ["baseRate", "Mức lương"],
          ["status", "Trạng thái"],
        ];
        const reason = String(data.reason || "Cập nhật hồ sơ nhân sự").trim();
        trackedFields.forEach(([fKey, fLabel]) => {
          const oldVal = prev[fKey] !== undefined ? String(prev[fKey]) : "";
          const newVal = next[fKey] !== undefined ? String(next[fKey]) : "";
          if (oldVal !== newVal && (oldVal !== "" || newVal !== "0")) {
            db.hrHistory.unshift({
              id: "HRH-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
              empKey,
              branch: next.branch,
              empId: next.empId,
              empName: next.name,
              field: fKey,
              fieldLabel: fLabel,
              oldValue: oldVal,
              newValue: newVal,
              reason,
              changedBy: u.name || u.username || u.key || u.id,
              changedByRole: access.roleKey,
              changedAt: now,
            });
          }
        });
        if (db.hrHistory.length > 3000) db.hrHistory = db.hrHistory.slice(0, 3000);
        while (db.hrHistory.length > 0 && JSON.stringify(db.hrHistory).length > 250000) {
          const drop = Math.max(1, Math.floor(db.hrHistory.length * 0.1));
          db.hrHistory.length = Math.max(0, db.hrHistory.length - drop);
        }
        db.hrProfiles[empKey] = next;
        dqRecordAudit(db, u, {
          action: "hr-profile-update",
          targetType: "hr_profile",
          targetId: empKey,
          targetName: next.name || empKey,
          branch: next.branch,
          team: next.team,
          employeeKey: empKey,
          beforeData: prev,
          afterData: next,
          reason,
          summary: "Cập nhật hồ sơ nhân sự: " + (next.name || empKey),
          confirmed: data?.confirmed === true,
        });
      }
      const history = db.hrHistory.filter((h) => h && h.empKey === empKey);
      return {
        ok: true,
        profile: Object.assign({}, baseline, db.hrProfiles[empKey] || {}),
        history,
        assets,
      };
    }
    case "/api/admin/sheets/health": {
      return {
        safeMode: true,
        checkedAt: new Date().toISOString(),
        hourly: { state: "ok", message: "Local mock COGS" },
        overallStatus: "ok",
        sources: [
          { key: "NVK", label: "NVK · Cây Trâm", connected: true, readOnly: true, title: "Bảng nguồn Cây Trâm (Local Mock)", sheetCount: 1, error: "", formatIssues: [] },
          { key: "LVT", label: "LVT", connected: true, readOnly: true, title: "Bảng nguồn LVT (Local Mock)", sheetCount: 1, error: "", formatIssues: [] },
          { key: "CHUNG", label: "File chung hai quán", connected: true, readOnly: true, title: "File chung COGS & Tổng hợp (Local Mock)", sheetCount: 1, error: "", formatIssues: [] },
        ],
      };
    }
    case "/api/admin/integrations/status": {
      return {
        ok: true,
        checkedAt: new Date().toISOString(),
        integrations: [
          { id: "zalo_laptop_agent", label: "Zalo Auto gửi (Laptop Agent)", status: "unconfigured", readyToConfigure: true, missingFields: ["DQ_ZALO_KEY_HASH", "DQ_ZALO_SNAPSHOT"], description: "Gửi nhắc lịch làm việc định kỳ qua công cụ Auto gửi trên laptop." },
          { id: "zalo_oa_api", label: "Zalo Official Account (OA API)", status: "unconfigured", readyToConfigure: true, missingFields: ["DQ_ZALO_OA_APP_ID", "DQ_ZALO_OA_SECRET", "DQ_ZALO_OA_ACCESS_TOKEN"], description: "Kênh gửi thông báo & nhắc việc qua Zalo OA API khi có thông số kết nối thực tế." },
          { id: "payslip_delivery", label: "Gửi phiếu lương tự động", status: "unconfigured", readyToConfigure: true, missingFields: ["DQ_PAYSLIP_WEBHOOK_URL"], description: "Gửi phiếu lương hàng tháng cho nhân viên qua Zalo/Webhook sau khi công bố." },
        ],
      };
    }
    case "/api/admin/integrations/check": {
      const id = String(data?.integrationId || data?.id || "").trim();
      if (!["zalo_laptop_agent", "zalo_oa_api", "payslip_delivery"].includes(id)) {
        throw Object.assign(new Error("Mã tích hợp không hợp lệ."), { status: 400 });
      }
      return {
        ok: true,
        id,
        status: "unconfigured",
        reachable: false,
        readyToConfigure: true,
        missingFields: [],
        message: "Chưa có thông số kết nối thực tế — bỏ qua an toàn, không lỗi.",
      };
    }
    case "/api/admin/zalo/state": {
      if (!db._zaloMock) {
        db._zaloMock = {
          paired: true,
          qr: null,
          snapshot: {
            at: new Date().toISOString(),
            connected: true,
            loginBusy: false,
            sessionSaved: true,
            autoReconnect: true,
            accountId: "demo-zalo-01",
            connectionText: "Đã đăng nhập tài khoản cá nhân (tự động duy trì phiên)",
            problem: "",
            groups: {
              "https://zalo.me/g/llmrprpzoybqujpvxapv": { id: "g1", name: "Đồng Quê Cây Trâm" },
              "https://zalo.me/g/zvelvy153": { id: "g2", name: "Đồng Quê LVT" },
            },
            campaigns: [
              {
                id: "work-schedule",
                name: "Đăng ký lịch làm việc",
                message: "@ALL a gửi các bạn link đăng kí lịch nha, thứ 7 22h a sẽ chốt lịch",
                mentionAll: true,
                mode: "weekly",
                days: [4],
                time: "21:30",
                monthDay: 19,
                date: "",
                enabled: true,
                revision: 1,
                nextRun: new Date(Date.now() + 86400000).toISOString(),
                recipients: [
                  { id: "group-1", label: "Cây Trâm", groupLink: "https://zalo.me/g/llmrprpzoybqujpvxapv", formLink: "https://forms.gle/Zjovybfqr48sYxqz5", enabled: true },
                  { id: "group-2", label: "LVT", groupLink: "https://zalo.me/g/zvelvy153", formLink: "https://docs.google.com/forms/d/e/demo/viewform", enabled: true },
                ],
              },
              {
                id: "salary-advance",
                name: "Ứng lương",
                message: "@ALL a gửi các bạn link đăng kí ứng lương nha, 22h ngày 23 chốt danh sách",
                mentionAll: true,
                mode: "monthly",
                days: [4],
                time: "22:00",
                monthDay: 19,
                date: "",
                enabled: true,
                revision: 1,
                nextRun: new Date(Date.now() + 5 * 86400000).toISOString(),
                recipients: [
                  { id: "sa-1", label: "Cây Trâm", groupLink: "https://zalo.me/g/llmrprpzoybqujpvxapv", formLink: "https://docs.google.com/forms/d/demo-nvk/edit", enabled: true },
                  { id: "sa-2", label: "LVT", groupLink: "https://zalo.me/g/zvelvy153", formLink: "https://docs.google.com/forms/d/demo-lvt/edit", enabled: true },
                ],
              },
            ],
            history: [
              { at: new Date(Date.now() - 3600000).toISOString(), campaignId: "work-schedule", label: "Đồng Quê Cây Trâm", status: "sent", detail: "Zalo đã xác nhận gửi tin nhắn." },
            ],
          },
          commands: [],
        };
      }
      db._zaloMock.snapshot.at = new Date().toISOString();
      return db._zaloMock;
    }
    case "/api/admin/zalo/pair":
      return { secret: "a".repeat(72) };
    case "/api/admin/zalo/command": {
      if (!db._zaloMock) handleRpc("/api/admin/zalo/state", {}, sessionToken);
      const zm = db._zaloMock;
      const cmdId = "cmd_" + Date.now();
      const kind = String(data?.kind || "");
      let detail = "Đã áp dụng trên máy gửi (local mock).";
      if (kind === "reconnect") {
        zm.snapshot.connected = true;
        zm.qr = null;
        detail = "Đã tự động kết nối lại Zalo thành công.";
      } else if (kind === "loginQr") {
        zm.snapshot.connected = false;
        zm.qr = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
        detail = "Đang tạo mã QR Zalo — quét ngay trên Web.";
      } else if (kind === "checkGroup") {
        detail = "Đã xác minh nhóm Zalo thành công.";
      } else if (kind === "save") {
        const idx = zm.snapshot.campaigns.findIndex((c) => c.id === data.campaignId);
        if (idx >= 0) {
          zm.snapshot.campaigns[idx] = {
            ...zm.snapshot.campaigns[idx],
            ...data.payload,
            revision: (zm.snapshot.campaigns[idx].revision || 0) + 1,
          };
          detail = "Đã lưu lịch thành công.";
        }
      } else if (kind === "create") {
        const newId = "web-" + Date.now().toString(36);
        zm.snapshot.campaigns.push({
          id: newId,
          ...data.payload,
          revision: 1,
          nextRun: new Date(Date.now() + 86400000).toISOString(),
        });
        detail = "Đã tạo lịch mới.";
      } else if (kind === "delete") {
        zm.snapshot.campaigns = zm.snapshot.campaigns.filter((c) => c.id !== data.campaignId);
        detail = "Đã xóa lịch.";
      }
      zm.commands.unshift({
        id: cmdId,
        at: new Date().toISOString(),
        kind,
        campaignId: data?.campaignId || "_system",
        status: "done",
        detail,
      });
      return { ok: true, id: cmdId };
    }
    case "/api/admin/backup":
      return { ...db, exportedAt: new Date().toISOString() };
    case "/api/admin/overview":
      return { revenue: [], cogs: [] };
    case "/api/admin/revenue":
    case "/api/admin/revenue/setup-hourly": {
      const daily = [];
      for (let m = 10; m <= 12; m++) {
        const maxD = m === 12 ? 25 : m === 11 ? 30 : 31;
        for (let d = 1; d <= maxD; d++) {
          const dt = `2026-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
          const base = 18000000 + ((d * 1370000 + m * 900000) % 9500000);
          const cash = Math.round(base * 0.44);
          const hkd = Math.round(base * 0.31);
          const transfer = base - cash - hkd;
          daily.push({ date: dt, total: base, cash, hkd, transfer });
        }
      }
      const weekly = [];
      for (let i = 0; i < daily.length; i += 7) {
        const chunk = daily.slice(i, i + 7);
        weekly.push({
          start: chunk[0].date,
          end: chunk[chunk.length - 1].date,
          total: chunk.reduce((s, x) => s + x.total, 0),
        });
      }
      const nowIso = new Date().toISOString();
      return {
        ok: true,
        triggerCreated: action === "/api/admin/revenue/setup-hourly",
        sheetUrl: "https://docs.google.com/spreadsheets/d/local-mock-revenue",
        checkedAt: nowIso,
        autoRefreshSeconds: 3600,
        hourlyStatus: {
          state: "ok",
          checkedAt: nowIso,
          revCheckedAt: nowIso,
          revDays: daily.length,
          revLatestDate: daily[daily.length - 1].date,
          message: "Lượt đọc tự động gần nhất thành công.",
        },
        daily,
        weekly,
      };
    }
    case "/api/admin/sheets":
    case "/api/admin/sheets-catalog":
    case "/api/admin/sheets/catalog":
      return {
        sources: [
          {
            key: "NVK",
            label: "Cây Trâm (NVK)",
            title: "Bảng nguồn Cây Trâm (Local Mock)",
            url: "https://docs.google.com/spreadsheets/d/local-mock-nvk",
            sheets: [{ id: 1, name: "Nguồn doanh thu CT", rows: 61, columns: 6, hidden: false }],
          },
          {
            key: "CHUNG",
            label: "File chung Đồng Quê",
            title: "File chung COGS & Tổng hợp (Local Mock)",
            url: "https://docs.google.com/spreadsheets/d/local-mock-chung",
            sheets: [{ id: 2, name: "COGS ngày", rows: 20, columns: 5, hidden: false }],
          },
        ],
      };
    case "/api/admin/sheets/table": {
      const month = String((data && data.month) || "2026-11");
      const [yy, mm] = month.split("-");
      const rows = [["Ngày", "Chi nhánh", "Doanh thu", "CP Dự kiến", "CP Thực tế"]];
      ["NVK", "LVT", "CLT", "CTDM"].forEach((br, idx) => {
        for (let d = 1; d <= 5; d++) {
          const rev = (14 + idx * 2 + d) * 1000000;
          const cost = Math.round(rev * (0.21 + idx * 0.01));
          rows.push([`${String(d).padStart(2, "0")}/${mm}/${yy}`, br, rev, cost, cost]);
        }
      });
      const srcKey = String((data && data.source) || "CHUNG");
      return {
        source: srcKey,
        label: srcKey === "NVK" ? "Cây Trâm (NVK)" : "File chung Đồng Quê",
        title: "Dữ liệu nguồn (Local Mock)",
        url: "https://docs.google.com/spreadsheets/d/local-mock",
        checkedAt: new Date().toISOString(),
        start: 1,
        end: rows.length,
        head: rows.slice(0, 1),
        sheet: { id: Number(data?.sheetId ?? -1), name: "Báo cáo tháng hiện tại", rows: rows.length, columns: 5 },
        rows,
        hourly: { status: "ok", message: "Local mock COGS" },
      };
    }
    case "/api/admin/zalo":
      return { templates: [], logs: [], employees: [] };
    case "/api/employee/payroll":
      return { entries: [] };
    case "/api/me": {
      const empKey = DEFAULT_EMPLOYEE_USER.key;
      const entries = (db.batches || [])
        .filter((b) => b && b.published && Array.isArray(b.rows) && b.rows.some((r) => r.key === empKey))
        .map((b) => {
          const kRows = b.rows.filter((r) => r.key === empKey);
          const c = calculateEmployee(b, empKey, db.terms[`${b.period}|${empKey}`], kRows);
          return {
            ...c,
            retention: { monthHold: 0, balance: 0 },
            payment: { paid: 0, remaining: c.estimate || 0, records: [] },
            dailyRows: kRows.map((r) => ({ date: r.date, in: r.in || "", out: r.out || "", hours: r.hours || 0, note: r.note || "" })),
          };
        });
      return {
        entries: entries.length ? entries : [dqDemoEmployeeEntry()],
        requests: (db.requests || []).filter((r) => r.key === empKey),
        notifications: db.notifications || [],
      };
    }
    case "/api/requests": {
      const reqItem = {
        id: "req_" + Date.now(),
        key: DEFAULT_EMPLOYEE_USER.key,
        name: DEFAULT_EMPLOYEE_USER.name,
        branch: "NVK",
        period: String(data.period || "2026-12"),
        date: String(data.date || ""),
        note: String(data.note || data.reason || "").trim(),
        status: "pending",
        at: new Date().toISOString(),
      };
      db.requests = db.requests || [];
      db.requests.push(reqItem);
      return { ok: true, id: reqItem.id, request: reqItem };
    }
    case "/api/admin/request": {
      const reqItem = (db.requests || []).find((r) => r.id === data.id);
      if (reqItem) {
        reqItem.status = data.status === "approved" || data.action === "approve" ? "approved" : "rejected";
        reqItem.respondedAt = new Date().toISOString();
        reqItem.responseNote = String(data.note || "");
      }
      return { ok: true, request: reqItem || null };
    }
    case "/api/mobile/schema":
      return {
        schemaVersion: 1,
        serverTime: new Date().toISOString(),
        webAppUrl: "/api/exec",
        branches: DQ_BRANCHES,
        branchLabels: DQ_BRANCH_LABELS,
        roles: DQ_ROLES,
      };
    case "/api/mobile/sync": {
      const syncedAt = new Date().toISOString();
      if (token === "local-mock-emp-token") {
        const me = handleRpc("/api/me", data, token);
        return {
          schemaVersion: 1,
          syncedAt,
          scope: "employee",
          user: DEFAULT_EMPLOYEE_USER,
          branches: ["NVK"],
          branchLabels: DQ_BRANCH_LABELS,
          payrollEntries: me.entries,
          requests: me.requests,
          notifications: me.notifications,
        };
      }
      return {
        schemaVersion: 1,
        syncedAt,
        scope: "portal",
        user: db.user,
        branches: DQ_BRANCHES,
        branchLabels: DQ_BRANCH_LABELS,
        batches: db.batches || [],
        employeeGroups: db.employeeGroups || [],
        salaryProfiles: db.salaryProfiles || [],
        users: db.users || [],
        payments: db.payments || [],
        requests: db.requests || [],
        notifications: db.notifications || [],
      };
    }
    case "/api/reset-mock":
      db = createMockDb();
      return { ok: true };
    default:
      return { ok: true };
  }
}

const GAS_SHIM_SCRIPT = `<script id="dq-mock-gas-shim">
(function () {
  if (window.google && window.google.script && window.google.script.run) return;
  try {
    if (!sessionStorage.getItem("dq-gas-token")) {
      sessionStorage.setItem("dq-gas-token", "local-mock-token");
    }
  } catch (e) {}
  function makeRunner(onSuccess, onFailure) {
    return {
      withSuccessHandler: function (fn) {
        return makeRunner(fn, onFailure);
      },
      withFailureHandler: function (fn) {
        return makeRunner(onSuccess, fn);
      },
      dqWebCall: function (action, data, token) {
        fetch("/api/rpc", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: action, data: data || {}, token: token || "" })
        })
          .then(function (res) {
            return res.json().then(function (payload) {
              if (!res.ok || (payload && payload.__error)) {
                throw new Error((payload && payload.__error) || ("HTTP " + res.status));
              }
              return payload;
            });
          })
          .then(function (result) {
            if (typeof onSuccess === "function") onSuccess(result);
          })
          .catch(function (err) {
            if (typeof onFailure === "function") onFailure(err);
          });
      }
    };
  }
  window.google = window.google || {};
  window.google.script = window.google.script || {};
  window.google.script.run = makeRunner(null, null);
})();
</script>`;

function serveIndex(res) {
  const html = fs.readFileSync(path.join(ROOT_DIR, "Index.html"), "utf8");
  // Inject shim right after <head> so window.google.script.run exists before boot(),
  // while leaving Index.html on disk untouched for GAS.
  const injected = html.replace(/<head([^>]*)>/i, `<head$1>\n${GAS_SHIM_SCRIPT}`);
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(injected);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

const MOBILE_MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function serveMobileStatic(urlPath, res) {
  let rel = urlPath.slice("/mobile".length);
  try {
    rel = decodeURIComponent(rel);
  } catch (e) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Bad Request");
  }
  if (!rel || rel === "/") rel = "/index.html";
  const safeRel = rel.replace(/^\/+/, "");
  const resolved = path.resolve(MOBILE_DIR, safeRel);
  const mobileRootWithSep = MOBILE_DIR.endsWith(path.sep) ? MOBILE_DIR : MOBILE_DIR + path.sep;
  if (resolved !== MOBILE_DIR && !resolved.startsWith(mobileRootWithSep)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Forbidden");
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Not found");
  }
  const ext = path.extname(resolved).toLowerCase();
  const contentType = MOBILE_MIME_TYPES[ext] || "application/octet-stream";
  res.writeHead(200, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
  });
  return res.end(fs.readFileSync(resolved));
}

function createServer() {
  return http.createServer(async (req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    try {
      if (req.method === "OPTIONS" && urlPath === "/api/exec") {
        res.writeHead(204, {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Allow-Methods": "POST, OPTIONS",
        });
        return res.end();
      }
      if (req.method === "POST" && urlPath === "/api/exec") {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");
        res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
        try {
          const body = await readJsonBody(req);
          const action = body && typeof body.action === "string" ? body.action : "";
          if (!action.startsWith("/api/")) {
            throw new Error("Endpoint không hợp lệ.");
          }
          const payload =
            body.payload && typeof body.payload === "object" && !Array.isArray(body.payload)
              ? body.payload
              : body;
          const data = handleRpc(action, payload, body.token || "");
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          return res.end(JSON.stringify({ ok: true, data }));
        } catch (err) {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          return res.end(JSON.stringify({ ok: false, error: String((err && err.message) || err || "Lỗi xử lý") }));
        }
      }
      if (req.method === "GET" && urlPath === "/mobile") {
        res.writeHead(302, { Location: "/mobile/" });
        return res.end();
      }
      if (req.method === "GET" && urlPath.startsWith("/mobile/")) {
        return serveMobileStatic(urlPath, res);
      }
      if (req.method === "GET" && (urlPath === "/" || urlPath === "/index.html" || urlPath === "/Index.html")) {
        return serveIndex(res);
      }
      if (req.method === "GET" && (urlPath === "/attendance" || urlPath === "/Attendance.html")) {
        const html = fs.readFileSync(path.join(ROOT_DIR, "Attendance.html"), "utf8");
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        });
        return res.end(html);
      }
      if (req.method === "GET" && urlPath === "/health") {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        return res.end(JSON.stringify({ ok: true, port: PORT }));
      }
      if (req.method === "POST" && urlPath === "/api/rpc") {
        const body = await readJsonBody(req);
        const result = handleRpc(body.action, body.data);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        return res.end(JSON.stringify(result));
      }
      if (urlPath.startsWith("/api/")) {
        const body = req.method === "POST" ? await readJsonBody(req) : {};
        const result = handleRpc(urlPath, body);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        return res.end(JSON.stringify(result));
      }
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ __error: err.message || "Server error" }));
    }
  });
}

if (require.main === module) {
  const server = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`DQ local test server listening on http://${HOST}:${PORT}`);
  });
}

module.exports = { createServer, handleRpc, createMockDb, DQ_ROLES, resolveUserAccess, dqRecordAudit, dqQueryAudit };
