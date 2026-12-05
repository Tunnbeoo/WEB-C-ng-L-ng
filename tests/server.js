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
    "payroll",
    "reconcile",
    "payments",
    "requests",
    "attendance",
    "accounts",
    "notifications",
    "zalo",
    "sheets",
    "audit",
  ],
};

const DQ_BRANCHES = ["NVK", "LVT", "CLT", "CTDM"];
const DQ_POSITION_CODES = ["PT", "PT1", "PT2", "PT3", "PT4", "TC", "FT", "OL"];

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
    s.includes("CUI LT")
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

function calculateEmployee(batch, key, terms, pregroupedRows) {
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
  const ot = isFT12 ? adjustedOt : rawOt;
  const effectiveOtRate = isFT12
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
        if (!isFT12 || r.adjusted) {
          holidayBonusOtHours += Number(r.ot) || 0;
        }
      }
    }
  }
  let base = null;
  let overtime = null;
  let holidayPay = 0;
  let estimate = null;
  if (!problems.length) {
    const hourlyBaseRate =
      terms.type === "hourly"
        ? terms.rate
        : terms.rate / days / terms.hoursPerDay;
    base = Math.round(regular * hourlyBaseRate);
    overtime = isFT12 && !(ot > 0) ? 0 : Math.round(ot * effectiveOtRate);
    holidayPay = holidaySet
      ? Math.round(
          holidayBonusHours * hourlyBaseRate +
            holidayBonusOtHours * effectiveOtRate,
        )
      : 0;
    estimate =
      base +
      overtime +
      holidayPay +
      terms.allowance +
      (terms.otherBonus ?? 0) -
      terms.advance -
      terms.adjustment -
      (terms.heldSalary ?? 0) -
      (terms.tetReserve ?? 0) -
      (terms.socialInsurance ?? 0) -
      (terms.aiaInsurance ?? 0);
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
    positionCode: rowPosCode,
    holidayDates,
    holidayBonusHours:
      Math.round((holidayBonusHours + holidayBonusOtHours) * 100) / 100,
    holidayPay,
    base,
    overtime,
    estimate,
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
      records: [],
      paid: 0,
      remaining: Number.isFinite(estimate) ? Math.max(0, estimate) : null,
      overpaid: Number.isFinite(estimate) ? 0 : null,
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
    payments: {},
    requests: [],
    notices: [],
    audit: [],
  };
}

let db = createMockDb();

function handleRpc(action, data = {}) {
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
    case "/api/login":
      db.loggedOut = false;
      return {
        token: "local-mock-token",
        user: db.user,
      };
    case "/api/logout":
      db.loggedOut = true;
      return { ok: true };
    case "/api/password":
      return { ok: true };
    case "/api/setup":
      db.loggedOut = false;
      return { ok: true, user: db.user };
    case "/api/admin/state": {
      const batchesOut = db.batches.map((b) => {
        if (!Array.isArray(b.rows)) return b;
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
        const employees = [...rowsByKey.keys()].map((k) =>
          calculateEmployee(
            b,
            k,
            db.terms[`${b.period}|${k}`],
            rowsByKey.get(k) || [],
          ),
        );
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
        serverTime: new Date().toISOString(),
      };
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

      rows.forEach((r) => {
        const rowBranch = dqNormalizeBranch(r.branch || defaultBranch) || defaultBranch;
        let rawEmpId = String(r.id ?? r.employeeId ?? "")
          .trim()
          .replace(/^['‘’"“”`]+/, "")
          .trim();
        const dirKey = rowBranch + "|" + dqGroupFold(r.name);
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
        let key = resolveAlias(`${rowBranch}|${rawEmpId}`);
        if (!knownKeysSet.has(key)) {
          const curIdPart = key.split("|").slice(1).join("|");
          if (!/^\d+$/.test(curIdPart)) {
            const aliasCands = aliasTargetByBranchName.get(dirKey) || [];
            if (aliasCands.length === 1) key = aliasCands[0];
          }
        }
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
        const type =
          r.type === "hourly" ||
          ["PT", "PT1", "PT2", "PT3", "PT4", "TC"].includes(rawPos) ||
          String(r.employment || "").toUpperCase() === "PT"
            ? "hourly"
            : "monthly";
        const rate = nonNegNum(r.rate, 0);
        const hoursPerDay = type === "monthly" ? nonNegNum(r.hoursPerDay ?? 9, 9, 24) : 0;
        const ftKind =
          type === "monthly" &&
          (r.ftKind === "stay" ||
            rawPos === "OL" ||
            String(r.employment || "").trim().toUpperCase() === "OL" ||
            hoursPerDay >= 12)
            ? "stay"
            : "normal";
        const employment =
          type === "hourly" ? "PT" : ftKind === "stay" ? "OL" : "FT";
        const positionCode =
          rawPos || (type === "hourly" ? "PT" : ftKind === "stay" ? "OL" : "FT");

        const profile = {
          key,
          branch: rowBranch,
          id: idPart,
          name: empName,
          group: groupLabel,
          ...(team ? { team } : {}),
          employment,
          positionCode,
          type,
          hoursPerDay,
          ftKind,
          rate,
          manual: true,
          sourcePeriod: month,
          source: String(r.source || sourceName).slice(0, 160),
          updatedAt: nowIso,
          updatedBy: db.user.id,
        };
        const existingIdx = db.salaryProfiles.findIndex((p) => p.key === key);
        if (existingIdx >= 0) db.salaryProfiles[existingIdx] = profile;
        else db.salaryProfiles.push(profile);
        profileCount++;

        if (team || employment) {
          const prevIsManual = !!(
            prevGroupEntry &&
            (prevGroupEntry.manual === true ||
              prevGroupEntry.source === "Quản trị cập nhật trên web")
          );
          const gEntry = {
            key,
            branch: rowBranch,
            name: prevGroupEntry?.name || empName,
            team: prevIsManual
              ? prevGroupEntry.team || team || ""
              : team || prevGroupEntry?.team || "",
            employment: prevIsManual
              ? prevGroupEntry.employment || employment || ""
              : employment || prevGroupEntry?.employment || "",
            ...(prevIsManual ? { manual: true } : {}),
            positionCode,
            source: prevIsManual
              ? prevGroupEntry.source || "Quản trị cập nhật trên web"
              : sourceName,
            sourcePeriod: month,
            updatedAt: nowIso,
            updatedBy: db.user.id,
          };
          const gIdx = db.employeeGroups.findIndex((g) => g.key === key);
          if (gIdx >= 0) db.employeeGroups[gIdx] = gEntry;
          else db.employeeGroups.push(gEntry);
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
            const dStr = String(dh?.date || "").trim();
            if (!/^20\d{2}-\d{2}-\d{2}$/.test(dStr) || !dStr.startsWith(month + "-"))
              continue;
            const dayNum = Number(dStr.slice(8, 10));
            if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > maxMonthDays)
              continue;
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
            const inStr = String(dh?.in ?? "").trim().slice(0, 10);
            const outStr = String(dh?.out ?? "").trim().slice(0, 10);
            const dhShift = String(dh?.shift ?? "").trim().slice(0, 200) || shiftLabel;
            const shiftsArr = dqSanitizeShifts(dh?.shifts, dhShift);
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
            upsertAttendanceRow(rowBranch, {
              key,
              id: idPart,
              branch: rowBranch,
              name: empName,
              date: month + "-01",
              regular: summaryHrs,
              ot: 0,
              total: summaryHrs,
              rawHours: summaryHrs,
              positionCode,
              adjusted: false,
              adjustmentNote: "",
              warning: "",
              shift:
                shiftLabel +
                (summaryHrs > 0 ? " · Tổng công từ bảng lương" : " · Không phát sinh công"),
              in: "",
              out: "",
            });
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
          };
          if (bIdx >= 0) db.batches[bIdx] = batchObj;
          else db.batches.push(batchObj);
          batchRows += rowsList.length;
        }
      }

      db.audit.unshift({
        at: nowIso,
        by: db.user.name,
        action: "import_salary_sheet",
        detail: `${defaultBranch} ${month}: ${profileCount} NV`,
      });
      return {
        ok: true,
        count: profileCount,
        branch: defaultBranch,
        period: month,
        appliedTerms,
        batchRows,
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
      return { ok: true };
    }
    case "/api/admin/import": {
      const branch = String(data.branch || "NVK").toUpperCase();
      const period = String(data.period || "2026-11");
      const nowIso = new Date().toISOString();
      const employees = (Array.isArray(data.employees) ? data.employees : []).map((e) => ({
        ...e,
        problems: Array.isArray(e.problems) ? e.problems : [],
        regular: Number(e.regular ?? e.regularHours ?? 0),
        ot: Number(e.ot ?? 0),
        warnings: Number(e.warnings ?? 0),
        adjustedCount: Number(e.adjustedCount ?? 0),
      }));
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
        importedAt: nowIso,
        updatedAt: nowIso,
      };
      if (bIdx >= 0) db.batches[bIdx] = batchObj;
      else db.batches.push(batchObj);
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
        if (srcRows.length) migratedPeriods.push(batch.period);
      }
      let migratedTerms = 0;
      for (const [slot, val] of Object.entries(db.terms)) {
        if (!slot.endsWith("|" + sourceKey)) continue;
        const per = slot.slice(0, slot.length - sourceKey.length - 1);
        const tSlot = per + "|" + targetKey;
        if (!db.terms[tSlot] || strategy === "prefer_source" || (!(Number(db.terms[tSlot].rate || 0) > 0) && Number(val?.rate || 0) > 0)) {
          db.terms[tSlot] = { ...val, updatedAt: nowIso };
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
        removedUsers,
        relinkedUsers,
      };
      db.audit.push({ at: nowIso, actor: db.user.id, action: "merge-employee", detail: JSON.stringify(result) });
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
      const g = db.employeeGroups.find((x) => x.key === key);
      if (!g) throw Object.assign(new Error("Không tìm thấy Quán + ID nhân viên."), { status: 400 });
      if (!["", "inside", "outside"].includes(data.team || "") || !["", "FT", "PT", "OL"].includes(data.employment || "")) {
        throw Object.assign(new Error("Phân loại không hợp lệ."), { status: 400 });
      }
      g.team = data.team || "";
      g.employment = data.employment || "";
      g.manual = true;
      g.source = "Quản trị cập nhật trên web";
      const spSingle = (db.salaryProfiles || []).find((p) => p.key === key);
      if (spSingle) {
        if (g.team) {
          spSingle.team = g.team;
          spSingle.group = g.team === "inside" ? "TEAM TRONG" : "TEAM NGOÀI";
        } else {
          delete spSingle.team;
        }
        if (g.employment) spSingle.employment = g.employment;
      }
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
      if (updateTeam && !["", "inside", "outside"].includes(nextTeam)) {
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
        const spBulk = (db.salaryProfiles || []).find((p) => p.key === k);
        if (spBulk) {
          if (g.team) {
            spBulk.team = g.team;
            spBulk.group = g.team === "inside" ? "TEAM TRONG" : "TEAM NGOÀI";
          } else {
            delete spBulk.team;
          }
          if (g.employment) spBulk.employment = g.employment;
        }
        updatedKeys.push(k);
      }
      if (!updatedKeys.length) {
        throw Object.assign(new Error("Không tìm thấy nhân sự hợp lệ."), { status: 400 });
      }
      return {
        ok: true,
        updatedCount: updatedKeys.length,
        updatedKeys,
        ...(updateTeam ? { team: nextTeam } : {}),
        ...(updateEmployment ? { employment: nextEmp } : {}),
      };
    }
    case "/api/admin/backup":
      return { ...db, exportedAt: new Date().toISOString() };
    case "/api/admin/overview":
      return { revenue: [], cogs: [] };
    case "/api/admin/revenue": {
      const daily = [];
      for (let m = 10; m <= 11; m++) {
        const maxD = m === 11 ? 30 : 31;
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
      return {
        sheetUrl: "https://docs.google.com/spreadsheets/d/local-mock-revenue",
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

function createServer() {
  return http.createServer(async (req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    try {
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

module.exports = { createServer, handleRpc, createMockDb };
