"use strict";

/**
 * Deterministic, zero-PII synthetic WB1 (attendance matrix) and WB2 (accounting workbook)
 * builders used by tests/reconcile.test.js when private local reference Excel files are absent
 * (e.g. Antigravity Remote and GitHub Actions CI).
 */

function colLetters(idx) {
  let s = "";
  let n = idx + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function buildSyntheticReferenceWorkbooks({ buildMinimalXlsx, makeExcelSerial }) {
  // =========================================================================
  // 1. Synthetic WB1 — Cây_Trâm_Giờ_Công_T11-_2026_Chuẩn.xlsx (50 employees)
  // =========================================================================
  const wb1StdDays = 28;
  const wb1DaySerials = {};
  for (let d = 1; d <= 30; d++) {
    wb1DaySerials[d] = makeExcelSerial(2026, 11, d);
  }

  function makeWb1Sheet(sheetName, isPt, rowsSpec, includePlaceholder31) {
    const dateStartIdx = 7; // Col H
    const day24Col = colLetters(dateStartIdx + 23); // Col AE
    const extraOffset = includePlaceholder31 ? 1 : 0;
    const cWDIdx = dateStartIdx + 30 + extraOffset;
    const cWHIdx = cWDIdx + 1;
    const cStdHrsIdx = cWHIdx + 1;
    const cRateIdx = cStdHrsIdx + 1;
    const cGrossIdx = cRateIdx + 1;
    const cUniformIdx = cGrossIdx + 1;
    const cAdvIdx = cUniformIdx + 1;
    const cAdjIdx = cAdvIdx + 1;
    const cAllowanceIdx = cAdjIdx + 1;
    const cAttBonusIdx = cAllowanceIdx + 1;
    const cNetIdx = cAttBonusIdx + 1;

    const headerCells = {
      A: "No",
      B: "Name",
      C: "Position",
      D: "Code",
      E: "NGÀY SINH",
      F: "DOC",
      G: "Level",
    };
    for (let d = 1; d <= 30; d++) {
      headerCells[colLetters(dateStartIdx + d - 1)] = wb1DaySerials[d];
    }
    if (includePlaceholder31) {
      headerCells[colLetters(dateStartIdx + 30)] = "31";
    }
    headerCells[colLetters(cWDIdx)] = "WD";
    headerCells[colLetters(cWHIdx)] = "WH";
    if (!isPt) {
      headerCells[colLetters(cStdHrsIdx)] = "Hrs công chuẩn";
    }
    headerCells[colLetters(cRateIdx)] = isPt ? "$/h" : "Lương cơ bản";
    headerCells[colLetters(cGrossIdx)] = "Lương";
    headerCells[colLetters(cUniformIdx)] = "Trừ Tiền ĐP";
    headerCells[colLetters(cAdvIdx)] = "Ứng Lương";
    headerCells[colLetters(cAdjIdx)] = "Bù/Trừ Lương";
    headerCells[colLetters(cAllowanceIdx)] = "Phụ Cấp";
    headerCells[colLetters(cAttBonusIdx)] = "Chuyên Cần";
    headerCells[colLetters(cNetIdx)] = "Thực Nhận Còn Lại";

    const sheetRows = [
      { r: 2, cells: { A: "CÂY TRÂM - BẢNG GIỜ CÔNG T11.2026" } },
      { r: 3, cells: { [day24Col]: "Lễ" } },
      { r: 4, cells: { G: "Month", H: 11, I: "Year", J: 2026, L: "Công chuẩn", M: wb1StdDays, [day24Col]: 2 } },
      { r: 6, cells: headerCells },
    ];

    rowsSpec.forEach((emp, i) => {
      const rNum = 7 + i;
      const cells = {
        A: i + 1,
        B: emp.name,
        C: emp.position,
        D: "", // Keep WB1 Code blank to match exact/fuzzy/noise rules identically to production WB1
        G: emp.level,
      };
      let rawSum = 0;
      let rawDay24 = 0;
      Object.entries(emp.rawDays).forEach(([dayStr, rawHrs]) => {
        const d = Number(dayStr);
        const lit = d === 24 ? Number((rawHrs * 2).toFixed(4)) : rawHrs;
        cells[colLetters(dateStartIdx + d - 1)] = lit;
        rawSum += rawHrs;
        if (d === 24) rawDay24 += rawHrs;
      });
      if (includePlaceholder31) {
        cells[colLetters(dateStartIdx + 30)] = 9; // Must be ignored by parser
      }
      const effHrs = rawSum + rawDay24;
      const stdHrs = isPt ? 0 : emp.stdHrs || (emp.level === "OL" ? 12 : 9);
      const wd = isPt ? effHrs / 8 : effHrs / stdHrs;
      const baseAndHoliday = isPt
        ? Math.round(rawSum * emp.rate) + Math.round(rawDay24 * emp.rate)
        : Math.round((emp.rate / wb1StdDays) * (rawSum / stdHrs)) +
          Math.round((emp.rate / wb1StdDays) * (rawDay24 / stdHrs));
      const allowance = emp.allowance || 0;
      const attBonus = emp.attBonus || 0;
      const uniform = emp.uniform || 0;
      const advance = emp.advance || 0;
      const adj = emp.adj || 0; // positive -> otherBonus, negative -> penaltyDeduction
      const net = baseAndHoliday + allowance + attBonus + adj - uniform - advance;

      cells[colLetters(cWDIdx)] = Number(wd.toFixed(4));
      cells[colLetters(cWHIdx)] = Number(effHrs.toFixed(4));
      if (!isPt) cells[colLetters(cStdHrsIdx)] = stdHrs;
      cells[colLetters(cRateIdx)] = emp.rate;
      cells[colLetters(cGrossIdx)] = baseAndHoliday;
      cells[colLetters(cUniformIdx)] = uniform;
      cells[colLetters(cAdvIdx)] = advance;
      cells[colLetters(cAdjIdx)] = adj;
      cells[colLetters(cAllowanceIdx)] = allowance;
      cells[colLetters(cAttBonusIdx)] = attBonus;
      cells[colLetters(cNetIdx)] = net;

      sheetRows.push({ r: rNum, cells });
    });

    return { name: sheetName, rows: sheetRows };
  }

  // 26 PT rows (covering PT1, PT2, PT3, PT4, TC)
  const ptBaseDays = { 1: 6, 2: 6, 3: 6, 4: 6, 5: 6, 24: 8 };
  const wb1PtRows = [
    { name: "Trần Hoàng Hiệp", position: "Phục vụ", level: "PT2", rate: 25000, adj: 1000000, rawDays: ptBaseDays },
    { name: "Mai Công Quyền", position: "Phục vụ", level: "PT2", rate: 25000, rawDays: { 1: 6, 2: 6, 3: 6, 24: 19.64 } },
    { name: "Nguyễn Hoàng Sơn", position: "Phục vụ", level: "PT1", rate: 24000, rawDays: ptBaseDays },
    { name: "Phan Ngọc Trâm Anh", position: "Thu ngân", level: "PT3", rate: 26000, rawDays: ptBaseDays },
    { name: "Bùi Thị Yến Linh", position: "Phục vụ", level: "PT2", rate: 25000, rawDays: ptBaseDays },
    { name: "Gia hy", position: "Phục vụ", level: "PT1", rate: 23000, rawDays: ptBaseDays },
    { name: "Nguyễn Thị Thiên ****", position: "Phục vụ", level: "PT2", rate: 25000, rawDays: ptBaseDays },
    { name: "Trần Thị Thu", position: "Thu ngân", level: "PT3", rate: 26000, rawDays: ptBaseDays },
    { name: "Cao Thị Kim Xuyến", position: "Phục vụ", level: "PT1", rate: 23000, rawDays: ptBaseDays },
    { name: "Nguyễn Anh Khang", position: "Tiếp thực", level: "PT4", rate: 22000, rawDays: ptBaseDays },
    { name: "Võ Đặng Anh Đào", position: "Bar", level: "TC", rate: 28000, rawDays: ptBaseDays },
  ];
  const ptLevels = ["PT1", "PT2", "PT3", "PT4", "TC"];
  for (let i = 1; i <= 15; i++) {
    const code = String(i).padStart(2, "0");
    wb1PtRows.push({
      name: `Đoàn Minh Khuê ${code}`,
      position: i % 2 === 0 ? "Phục vụ" : "Bếp",
      level: ptLevels[(i - 1) % ptLevels.length],
      rate: 24000,
      rawDays: { 1: 5, 2: 5, 3: 5, 24: 6 },
    });
  }

  // 24 FT/OL rows (covering FT, OL)
  const wb1FtRows = [
    { name: "Thành Bếp Nướng", position: "Bếp Nướng", level: "OL", stdHrs: 13, rate: 9100000, rawDays: { 1: 13, 2: 13, 3: 13, 24: 13 } },
    { name: "Nguyễn Thị Bé Hai", position: "Tạp vụ", level: "OL", stdHrs: 12, rate: 8400000, rawDays: { 1: 12, 2: 12, 3: 12, 24: 24 } },
    { name: "Anh Sơn", position: "Kỹ thuật", level: "FT", stdHrs: 9, rate: 7200000, rawDays: { 1: 9, 2: 9, 3: 9, 24: 18 } },
    { name: "Anh Ní", position: "Kỹ thuật", level: "FT", stdHrs: 9, rate: 7200000, rawDays: { 1: 9, 2: 9, 3: 9, 24: 18 } },
    { name: "Dì 5", position: "Tạp vụ", level: "OL", stdHrs: 12, rate: 8400000, rawDays: { 1: 12, 2: 12, 24: 12 } },
    { name: "Vũ Thị Lan", position: "Tạp vụ", level: "OL", stdHrs: 12, rate: 8400000, rawDays: { 1: 12, 2: 12, 24: 12 } },
    { name: "Cô Hiền ( Tạp Vụ )", position: "Tạp vụ", level: "OL", stdHrs: 12, rate: 7800000, rawDays: { 1: 12, 2: 12, 24: 12 } },
    { name: "Nguyễn Thị Hoàng Trinh", position: "Thu ngân", level: "FT", stdHrs: 9, rate: 6400000, rawDays: { 1: 9, 2: 9, 3: 9, 24: 9 } },
    { name: "Nguyễn Thị Ngoan", position: "Tạp vụ", level: "OL", stdHrs: 12, rate: 8400000, rawDays: { 1: 12, 2: 12, 24: 12 } },
    { name: "Lê Thị Thắm", position: "Tạp vụ", level: "OL", stdHrs: 12, rate: 8400000, rawDays: { 1: 12, 2: 12, 24: 12 } },
    { name: "Hồ Thị Lệ", position: "Tạp vụ", level: "OL", stdHrs: 12, rate: 8400000, rawDays: { 1: 12, 2: 12, 24: 12 } },
    { name: "Minh Quyên", position: "Tạp vụ", level: "OL", stdHrs: 12, rate: 8400000, rawDays: { 1: 12, 2: 12, 24: 12 } },
    { name: "Minh Trung", position: "Quản lý", level: "FT", stdHrs: 9, rate: 7000000, rawDays: { 1: 9, 2: 9, 24: 9 } },
  ];
  for (let i = 1; i <= 11; i++) {
    const code = String(i).padStart(2, "0");
    const isOl = i % 2 === 0;
    const stdHrs = isOl ? 12 : 9;
    wb1FtRows.push({
      name: `Trịnh Văn Bách ${code}`,
      position: isOl ? "Bếp" : "Quản lý",
      level: isOl ? "OL" : "FT",
      stdHrs,
      rate: isOl ? 8400000 : 7000000,
      rawDays: { 1: stdHrs, 2: stdHrs, 24: stdHrs },
    });
  }

  const wb1Buf = buildMinimalXlsx([
    makeWb1Sheet("Cây Trâm PT T11.2026", true, wb1PtRows, false),
    makeWb1Sheet("Cây Trâm FT T11.2026", false, wb1FtRows, true),
  ]);

  // =========================================================================
  // 2. Synthetic WB2 — BẢNG_LƯƠNG_NVK_T10.2026.xlsx (52 BL + 2 LĐ + 20 DSNV)
  // =========================================================================
  const wb2StdDays = 29;
  const wb2Serial = (day) => makeExcelSerial(2026, 10, day);

  function makeIndivSheet({ sheetName, empName, empId, idInD4, unitMode, entries }) {
    const r4 = { A: "Tên nhân viên:", B: empName };
    if (idInD4) r4.D = empId;
    else r4.C = empId;

    const rows = [
      { r: 2, cells: { C: "Tháng", D: 10, E: "Năm", F: 2026 } },
      { r: 4, cells: r4 },
      { r: 5, cells: { A: "Ngày", B: "Thứ", C: "Giờ vào", D: "Giờ ra", E: "Số giờ công", F: "Số ngày công" } },
    ];
    let totalE = 0;
    let totalF = 0;
    entries.forEach((ent, i) => {
      const cells = { A: wb2Serial(ent.day), B: "T", C: "08:00", D: "17:00" };
      if (ent.e != null) {
        cells.E = ent.e;
        totalE += ent.e;
      }
      if (ent.f != null) {
        cells.F = ent.f;
        totalF += ent.f;
      }
      rows.push({ r: 6 + i, cells });
    });
    const lastDataRow = Math.max(6, 5 + entries.length);
    const totalRowNum = 38; // Must be >= 35 for parseWb2AccountingWorkbook formula scan
    rows.push({
      r: totalRowNum,
      cells: {
        A: "TỔNG CỘNG",
        C: unitMode === "days"
          ? { f: `SUBTOTAL(9,$F$6:$F$${lastDataRow})`, v: Number(totalF.toFixed(4)) }
          : { f: `SUBTOTAL(9,$E$6:$E$${lastDataRow})`, v: Number(totalE.toFixed(4)) },
      },
    });
    return { name: sheetName, rows };
  }

  function dayEntriesRange(days, eVal, fVal) {
    return days.map((d) => ({ day: d, e: eVal, f: fVal }));
  }

  // NGOAN (ID 23, stdHrs 12): Day 5 has E=6.483333, F=0.5 -> must pick F*12=6.0; total > 300h
  const ngoanEntries = [];
  for (let d = 1; d <= 28; d++) {
    if (d === 5) ngoanEntries.push({ day: 5, e: 6.483333, f: 0.5 });
    else ngoanEntries.push({ day: d, e: 12, f: 1.0 });
  }
  // MINH TRUNG (ID 59, stdHrs 9): split shifts on Day 1 summed (4.5 + 4.5 = 9)
  const minhTrungEntries = [
    { day: 1, e: 4.5 },
    { day: 1, e: 4.5 },
    ...dayEntriesRange([2, 3, 4, 5, 6, 7, 8, 9, 10], 9, null),
  ];

  const insideEmps = [
    {
      id: "23", name: "NGUYỄN THỊ NGOAN", sheet: "NGOAN", idInD4: true, dept: "Tạp vụ", level: "OL",
      isPt: false, stdHrs: 12, rate: 8400000, unitMode: "days", entries: ngoanEntries,
    },
    {
      id: "16", name: "LÊ THỊ THẮM", sheet: "THAM", dept: "Tạp vụ", level: "OL",
      isPt: false, stdHrs: 12, rate: 8400000, unitMode: "days", entries: dayEntriesRange([1,2,3,4,5,6,7,8,9,10,11,12], 12, 1.0),
    },
    {
      id: "20", name: "NGUYỄN THỊ BÉ HAI", sheet: "BE HAI", dept: "Tạp vụ", level: "OL",
      isPt: false, stdHrs: 12, rate: 8400000, unitMode: "days", entries: dayEntriesRange([1,2,3,4,5,6,7,8,9,10,11,12], 12, 1.0),
    },
    {
      id: "21", name: "DÌ NĂM", sheet: "DI NAM", dept: "Tạp vụ", level: "OL",
      isPt: false, stdHrs: 12, rate: 8400000, unitMode: "days", entries: dayEntriesRange([1,2,3,4,5,6,7,8,9,10,11,12], 12, 1.0),
    },
    {
      id: "22", name: "HỒ THỊ LỆ", sheet: "HO THI LE", dept: "Tạp vụ", level: "OL",
      isPt: false, stdHrs: 12, rate: 8400000, unitMode: "days", entries: dayEntriesRange([1,2,3,4,5,6,7,8,9,10,11,12], 12, 1.0),
    },
    {
      id: "24", name: "MINH QUYÊN", sheet: "MINH QUYEN", dept: "Tạp vụ", level: "OL",
      isPt: false, stdHrs: 12, rate: 8400000, unitMode: "days", entries: dayEntriesRange([1,2,3,4,5,6,7,8,9,10,11,12], 12, 1.0),
    },
    {
      id: "33", name: "VI THỊ LAN", sheet: "VI THI LAN", dept: "Tạp vụ", level: "OL",
      isPt: false, stdHrs: 12, rate: 8400000, unitMode: "hours", entries: dayEntriesRange([1,2,3,4,5], 12, null),
    },
    {
      id: "34", name: "THÀNH", sheet: "THANH", dept: "Bếp Nướng", level: "OL",
      isPt: false, stdHrs: 13, rate: 9100000, unitMode: "hours", entries: dayEntriesRange([1,2,3,4,5], 13, null),
    },
    {
      id: "35", name: "CÔ HIỀN", sheet: "CO HIEN", dept: "Tạp vụ", level: "OL",
      isPt: false, stdHrs: 12, rate: 7800000, unitMode: "hours", entries: dayEntriesRange([1,2,3,4,5], 12, null),
    },
    {
      id: "40", name: "NGUYỄN THANH NHÂN", sheet: "NHAN", dept: "Bếp", level: "FT",
      isPt: false, stdHrs: 9, rate: 7000000, unitMode: "hours", entries: dayEntriesRange([1,2,3,4,5], 9, null), brokenZero: true,
    },
    {
      id: "41", name: "NGUYỄN TRỌNG PHÚC", sheet: "PHUC BN", dept: "Bếp", level: "FT",
      isPt: false, stdHrs: 9, rate: 7000000, unitMode: "hours", entries: dayEntriesRange([1,2,3,4,5], 9, null), brokenZero: true,
    },
    {
      id: "42", name: "MÃ QUỐC BẢO", sheet: "BIN", dept: "Bếp", level: "FT",
      isPt: false, stdHrs: 9, rate: 7000000, unitMode: "hours", entries: dayEntriesRange([1,2,3,4,5], 9, null), brokenZero: true,
    },
  ];
  for (let i = 1; i <= 14; i++) {
    const num = String(i).padStart(2, "0");
    insideEmps.push({
      id: String(100 + i),
      name: `Lưu Công Bếp ${num}`,
      sheet: `BEP ${num}`,
      dept: "Bếp",
      level: "FT",
      isPt: false,
      stdHrs: 9,
      rate: 7000000,
      unitMode: "hours",
      entries: dayEntriesRange([1, 2], 9, null),
    });
  }

  const outsideEmps = [
    {
      id: "59", name: "MINH TRUNG", sheet: "MINH TRUNG", dept: "Quản lý", level: "FT",
      isPt: false, stdHrs: 9, rate: 7000000, unitMode: "hours", entries: minhTrungEntries,
    },
    {
      id: "38", name: "Nguyễn Thị Hoàng Trinh", sheet: "HOANG TRINH", dept: "Thu ngân", level: "FT",
      isPt: false, stdHrs: 9, rate: 6500000, unitMode: "hours", entries: dayEntriesRange([1,2,3,4,5], 9, null),
    },
    {
      id: "28", name: "YẾN LINH", sheet: "YEN LINH", idInD4: true, dept: "Phục vụ", level: "PT2",
      isPt: true, stdHrs: 0, rate: 25000, unitMode: "hours", entries: dayEntriesRange([1,2,3,4,5], 8, null),
    },
    {
      id: "30", name: "Nguyễn Hoàng Sơn", sheet: "HOANG SON", dept: "Phục vụ", level: "PT1",
      isPt: true, stdHrs: 0, rate: 24000, unitMode: "hours", entries: dayEntriesRange([1,2,3,4,5], 8, null),
    },
    {
      id: "31", name: "Phan Ngọc Trâm Anh", sheet: "TRAM ANH", dept: "Thu ngân", level: "PT3",
      isPt: true, stdHrs: 0, rate: 26000, unitMode: "hours", entries: dayEntriesRange([1,2,3,4,31], 6, null),
    },
    {
      id: "32", name: "TRẦN GIA HY", sheet: "GIA HY", dept: "Phục vụ", level: "PT1",
      isPt: true, stdHrs: 0, rate: 23000, unitMode: "hours", entries: dayEntriesRange([1,2,3,4], 6, null),
    },
    {
      id: "36", name: "NGUYỄN THỊ THIÊN", sheet: "THIEN", dept: "Phục vụ", level: "PT2",
      isPt: true, stdHrs: 0, rate: 25000, unitMode: "hours", entries: dayEntriesRange([1,2,3,4], 6, null),
    },
    {
      id: "37", name: "Trần Thị Thu", sheet: "THU", dept: "Thu ngân", level: "PT3",
      isPt: true, stdHrs: 0, rate: 24000, unitMode: "hours", entries: dayEntriesRange([1,2,3,4], 6, null),
    },
    {
      id: "39", name: "HUỲNH NGỌC MINH THƯ", sheet: "MINH THU", dept: "Phục vụ", level: "PT2",
      isPt: true, stdHrs: 0, rate: 25000, unitMode: "hours", entries: dayEntriesRange([1,2,3,4], 6, null),
    },
  ];
  for (let i = 1; i <= 17; i++) {
    const num = String(i).padStart(2, "0");
    outsideEmps.push({
      id: String(200 + i),
      name: `Châu Ngọc Quầy ${num}`,
      sheet: `QUAY ${num}`,
      dept: "Phục vụ",
      level: "PT2",
      isPt: true,
      stdHrs: 0,
      rate: 25000,
      unitMode: "hours",
      entries: dayEntriesRange([1, 2], 6, null),
    });
  }
  // Verify counts: insideEmps=26, outsideEmps=26 -> 52 BL rows total

  function buildBlSheet(sheetName, emps) {
    const rows = [
      { r: 1, cells: { A: `NVK - ${sheetName}` } },
      { r: 2, cells: { A: "Tháng 10 năm 2026", F: "Ngày công chuẩn", G: wb2StdDays } },
      {
        r: 4,
        cells: {
          A: "STT",
          B: "ID",
          C: "Họ và tên",
          D: "Chức vụ",
          E: "Lương cơ bản",
          F: "Ngày công chuẩn",
          G: "Giờ công chuẩn",
          H: "Tổng giờ công/tháng",
          I: "Ngày công thực tế",
          J: "Phụ cấp nhà ở",
          K: "Chuyên cần",
          L: "Tổng lương",
          M: "BHXH",
          N: "Lương giữ",
          O: "Ứng lương",
          P: "Thực nhận",
        },
      },
    ];
    let rNum = 5;
    const ftList = emps.filter((e) => !e.isPt);
    const ptList = emps.filter((e) => e.isPt);

    const writeGroup = (label, code, list) => {
      if (!list.length) return;
      rows.push({ r: rNum++, cells: { B: code, C: label } });
      list.forEach((emp, idx) => {
        const sumE = emp.entries.reduce((s, x) => s + (x.e || 0), 0);
        const sumF = emp.entries.reduce((s, x) => s + (x.f || 0), 0);
        const totalHours = emp.unitMode === "days" ? sumF * emp.stdHrs : sumE;
        const wd = emp.isPt ? totalHours / 8 : Math.floor((totalHours / emp.stdHrs) * 2) / 2;
        const gross = emp.brokenZero
          ? 0
          : emp.isPt
            ? Math.round(totalHours * emp.rate)
            : Math.round((emp.rate / wb2StdDays) * wd);
        const allowance = emp.allowance || 0;
        const attBonus = emp.attBonus || 0;
        const bhxh = emp.bhxh || 0;
        const held = emp.held || 0;
        const advance = emp.advance || 0;
        const net = emp.brokenZero ? 0 : gross + allowance + attBonus - bhxh - held - advance;
        const whFormula = emp.unitMode === "days"
          ? `'${emp.sheet}'!C38*G${rNum}`
          : `'${emp.sheet}'!C38`;
        rows.push({
          r: rNum,
          cells: {
            A: idx + 1,
            B: emp.id,
            C: emp.name,
            D: emp.dept,
            E: emp.rate,
            F: emp.isPt ? "" : wb2StdDays,
            G: emp.isPt ? "" : emp.stdHrs,
            H: { f: whFormula, v: emp.brokenZero ? 0 : Number(totalHours.toFixed(4)) },
            I: emp.isPt ? "" : wd,
            J: allowance,
            K: attBonus,
            L: gross,
            M: bhxh,
            N: held,
            O: advance,
            P: net,
          },
        });
        rNum++;
      });
    };

    writeGroup("FULL TIME", "A1", ftList);
    writeGroup("PART TIME", "A2", ptList);
    return { name: sheetName, rows };
  }

  // DSNV: 52 BL + 2 LĐ NGOÀI + 20 DSNV-only = 74 rows
  const dsnvRows = [
    { r: 2, cells: { A: "STT", B: "ID", C: "Tên nhân viên", D: "Chức vụ", F: "Level", G: "Giờ công chuẩn", H: "Lương cơ bản" } },
  ];
  let dsnvR = 3;
  dsnvRows.push({ r: dsnvR++, cells: { A: "KHU TRONG" } });
  insideEmps.forEach((emp, i) => {
    dsnvRows.push({ r: dsnvR++, cells: { A: i + 1, B: emp.id, C: emp.name, D: emp.dept, F: emp.level, G: emp.stdHrs || 0, H: emp.rate } });
  });
  dsnvRows.push({ r: dsnvR++, cells: { A: "KHU NGOÀI" } });
  outsideEmps.forEach((emp, i) => {
    dsnvRows.push({ r: dsnvR++, cells: { A: i + 1, B: emp.id, C: emp.name, D: emp.dept, F: emp.level, G: emp.stdHrs || 0, H: emp.rate } });
  });
  dsnvRows.push({ r: dsnvR++, cells: { A: "LĐ NGOÀI" } });
  dsnvRows.push({ r: dsnvR++, cells: { A: 1, B: "001", C: "Anh Sơn", D: "Kỹ thuật", F: "FT", G: 9, H: 12000000 } });
  dsnvRows.push({ r: dsnvR++, cells: { A: 2, B: "002", C: "Anh Ní", D: "Kỹ thuật", F: "FT", G: 9, H: 11000000 } });
  for (let i = 1; i <= 20; i++) {
    const num = String(i).padStart(2, "0");
    dsnvRows.push({
      r: dsnvR++,
      cells: { A: i + 2, B: String(900 + i), C: `Danh Mục Cũ ${num}`, D: "Phục vụ", F: "PT1", G: 0, H: 24000 },
    });
  }

  const ldNgoaiSheet = {
    name: "LĐ NGOÀI",
    rows: [
      { r: 2, cells: { A: "STT", B: "ID", C: "Họ và tên", D: "Chức vụ", E: "Lương cơ bản", F: "Ngày công", G: "Ứng lương", H: "Thực nhận" } },
      { r: 3, cells: { A: 1, B: "001", C: "Anh Sơn", D: "Kỹ thuật", E: 12000000, F: 0, G: 2000000, H: 10000000 } },
      { r: 4, cells: { A: 2, B: "002", C: "Anh Ní", D: "Kỹ thuật", E: 11000000, F: 0, G: 1000000, H: 10000000 } },
    ],
  };

  const wb2Sheets = [
    { name: "Củi PT T05.2026", state: "hidden", rows: [{ r: 1, cells: { A: "Hidden", B: "Legacy Củi PT" } }] },
    { name: "Củi FT T05.2026", state: "hidden", rows: [{ r: 1, cells: { A: "Hidden", B: "Legacy Củi FT" } }] },
    { name: "DSNV", rows: dsnvRows },
    buildBlSheet("BL KHU TRONG", insideEmps),
    buildBlSheet("BL KHU NGOÀI", outsideEmps),
    ldNgoaiSheet,
    ...[...insideEmps, ...outsideEmps].map((emp) =>
      makeIndivSheet({
        sheetName: emp.sheet,
        empName: emp.name,
        empId: emp.id,
        idInD4: emp.idInD4,
        unitMode: emp.unitMode,
        entries: emp.entries,
      }),
    ),
  ];

  const wb2Buf = buildMinimalXlsx(wb2Sheets);
  return { wb1Buf, wb2Buf };
}

module.exports = { buildSyntheticReferenceWorkbooks };
