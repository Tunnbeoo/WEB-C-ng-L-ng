// ================================================
// QUẢN LÝ NHÂN SỰ + COGS + DASHBOARD PRO v3.5
// AUTO WEEKLY + STATUS FILTER
// Chỉ NV đang hoạt động mới được tính vào hệ thống
// Trạng thái có chữ "Nghỉ" / "Tạm Nghỉ" / "Thôi việc" / "Ngưng hợp tác" => loại khỏi bảng vận hành
// Target COGS tổng: 8%
// ================================================

// VERSION: PRO v3.1 - FIX Google Sheets Table typed-column number format error
function onOpen() {
  initializeShiftTimeMap();
  const ui = SpreadsheetApp.getUi();
  ui.createMenu("Quản Lý Nhân Sự")
    .addItem("Tạo đăng ký & lịch làm", "taoDangKyVaLichLam")
    .addItem("Cập nhật toàn bộ", "capNhatHeThong")
    .addItem("Cập nhật giờ công sheet 10", "capNhatTongCongThang")
    .addItem("Làm mới giao diện các sheet", "lamMoiGiaoDienCacSheet")
    .addSeparator()
    .addSubMenu(ui.createMenu("Tự động chốt lịch trên Sheets")
      .addItem("Cài chốt lịch T7 22:01", "caiTuDongLichTuan")
      .addItem("Gỡ tự động chốt lịch", "goTuDongLichTuan"))
    .addToUi();
}

// Menu đã gộp các nút trùng. Các hàm cũ vẫn giữ để nút/trigger đang gán không bị lỗi.
// Đổi ngày trên FORM nằm trong project riêng: 02_Form_TuDongDoiTuan.gs.
const AUTO_LICH_TZ = "Asia/Ho_Chi_Minh";
const AUTO_LICH_CUTOFF_HOUR = 22;
const AUTO_LICH_CUTOFF_MINUTE = 0;
const AUTO_LICH_LAST_CUTOFF_PROP = "AUTO_LICH_LAST_CUTOFF";
const AUTO_LICH_WEEKLY_HANDLER = "xuLyLichTuanTuDong";
const AUTO_LICH_FOLLOWUP_HANDLER = "xuLyLichTuanSauCutoff_";

/**
 * Cài trigger một lần.
 * Google Apps Script có thể chạy lệch vài phút so với nearMinute().
 * Dữ liệu vẫn luôn chốt CHÍNH XÁC theo Timestamp <= 22:00:00 Thứ 7.
 */
function caiTuDongLichTuan() {
  goTuDongLichTuan_(true);

  ScriptApp.newTrigger(AUTO_LICH_WEEKLY_HANDLER)
    .timeBased()
    .inTimezone(AUTO_LICH_TZ)
    .onWeekDay(ScriptApp.WeekDay.SATURDAY)
    .atHour(22)
    .nearMinute(1)
    .create();

  thongBaoAnToan_(
    "Đã cài tự động lịch tuần.\n\n" +
    "- Chốt dữ liệu: đúng 22:00 Thứ 7\n" +
    "- Tự chạy: khoảng 22:01 Thứ 7 (Google có thể lệch vài phút)\n" +
    "- Chu kỳ lấy Timestamp: sau 22:00 T7 tuần trước đến 22:00 T7 tuần này\n" +
    "- Dữ liệu cũ được giữ lại và ẩn, không xóa."
  );
}

function goTuDongLichTuan() {
  const removed = goTuDongLichTuan_(false);
  thongBaoAnToan_("Đã gỡ " + removed + " trigger tự động lịch tuần.");
}

function goTuDongLichTuan_(silent) {
  let removed = 0;
  ScriptApp.getProjectTriggers().forEach(trigger => {
    const fn = trigger.getHandlerFunction();
    if (fn === AUTO_LICH_WEEKLY_HANDLER || fn === AUTO_LICH_FOLLOWUP_HANDLER) {
      ScriptApp.deleteTrigger(trigger);
      removed++;
    }
  });
  if (!silent) Logger.log("Đã gỡ " + removed + " trigger lịch tuần");
  return removed;
}

/** Manual fallback: chốt theo cutoff 22:00 gần nhất và chạy full pipeline. */
function chotLichTuanNgay() {
  const result = xuLyLichTuanChot_(new Date(), true);
  thongBaoAnToan_(result.message);
}

/** Handler trigger tuần. */
function xuLyLichTuanTuDong() {
  const now = new Date();
  const local = getLocalDateParts_(now);

  // nearMinute(1) đôi lúc có thể chạy hơi sớm. Nếu chưa qua 22:01 thì đặt one-time trigger đúng sau cutoff.
  if (local.weekday === 6 && (local.hour * 60 + local.minute) < (22 * 60 + 1)) {
    lapTriggerSauCutoffHomNay_();
    Logger.log("Trigger tuần chạy sớm; đã hẹn lại one-time sau 22:01 Thứ 7.");
    return;
  }

  xuLyLichTuanChot_(now, false);
}

function xuLyLichTuanSauCutoff_() {
  xuLyLichTuanChot_(new Date(), false);
}

function lapTriggerSauCutoffHomNay_() {
  ScriptApp.getProjectTriggers().forEach(trigger => {
    if (trigger.getHandlerFunction() === AUTO_LICH_FOLLOWUP_HANDLER) {
      ScriptApp.deleteTrigger(trigger);
    }
  });

  const local = getLocalDateParts_(new Date());
  if (local.weekday !== 6) return;

  const y = String(local.year).padStart(4, "0");
  const m = String(local.month).padStart(2, "0");
  const d = String(local.day).padStart(2, "0");
  const runAt = new Date(`${y}-${m}-${d}T22:01:30+07:00`);

  if (runAt.getTime() <= Date.now()) return;

  ScriptApp.newTrigger(AUTO_LICH_FOLLOWUP_HANDLER)
    .timeBased()
    .at(runAt)
    .create();
}

/**
 * Full pipeline sau khi chốt form.
 * manualForce=true cho phép chạy lại cùng cutoff khi cần test/sửa dữ liệu.
 */
function xuLyLichTuanChot_(referenceDate, manualForce) {
  const args = arguments;
  return capNhatAnToan_("xuLyLichTuanChot_", "", () => xuLyLichTuanChot_GiuCu_.apply(null, args));
}

function xuLyLichTuanChot_GiuCu_(referenceDate, manualForce) {
  const lock = { tryLock: () => true, releaseLock: () => {} }; // Khóa do capNhatAnToan_ quản lý.
  if (!lock.tryLock(30000)) {
    return { ok: false, message: "Hệ thống đang có tiến trình khác chạy. Thử lại sau khoảng 1 phút." };
  }

  try {
    const window = getWeeklyFormWindow_(referenceDate);
    const cutoffKey = Utilities.formatDate(window.end, AUTO_LICH_TZ, "yyyy-MM-dd HH:mm:ss");
    const props = PropertiesService.getScriptProperties();
    const lastCutoff = props.getProperty(AUTO_LICH_LAST_CUTOFF_PROP) || "";

    if (!manualForce && lastCutoff === cutoffKey) {
      const msg = "Chu kỳ " + cutoffKey + " đã được xử lý trước đó, bỏ qua để tránh chạy trùng.";
      Logger.log(msg);
      return { ok: true, message: msg };
    }

    if (giaoDichGiuCu_) saoLuuTruocCapNhat_("registration");
    const imported = taoDangKyLichTheoChuKy_GiuCu_(window, true);
    if (!imported.ok) {
      Logger.log(imported.message);
      if (imported.formRows === 0 && /Không có đăng ký|chưa có phản hồi/i.test(imported.message)) {
        const emptyFormSheet = timSheetFormDangKy_(SpreadsheetApp.getActive());
        if (emptyFormSheet) {
          donCotVaDuLieuDangKyLich_(emptyFormSheet, { resetEmpty: true, referenceDate: referenceDate || new Date() });
        }
        return { ok: true, unchanged: true, message: imported.message };
      }
      return imported;
    }

    initializeShiftTimeMap();
    updateLichLam();
    capNhatMuiTenNgay();
    capNhatCaHomNay();
    capNhatTongHopLichLam();
    capNhatCOGSTongHop();
    capNhatTongCongThang();
    capNhatDashboard();

    const activeFormSheet = timSheetFormDangKy_(SpreadsheetApp.getActive());
    if (activeFormSheet) {
      donCotVaDuLieuDangKyLich_(activeFormSheet, { resetEmpty: true, referenceDate: referenceDate || new Date() });
    }

    props.setProperty(AUTO_LICH_LAST_CUTOFF_PROP, cutoffKey);

    const msg =
      "Đã chốt lịch tuần tự động thành công.\n" +
      "Chu kỳ Timestamp: " + formatDateTimeVN_(window.start) + " (không gồm) → " + formatDateTimeVN_(window.end) + " (có gồm)\n" +
      "Dòng form hợp lệ: " + imported.formRows + "\n" +
      "Dòng đăng ký lịch tạo ra: " + imported.outputRows + "\n" +
      "Tuần lịch: " + (imported.weekKey || "-");

    Logger.log(msg.replace(/\n/g, " | "));
    return { ok: true, message: msg };
  } catch (err) {
    Logger.log("Lỗi chốt lịch tuần tự động: " + (err && err.stack ? err.stack : err));
    return { ok: false, message: "Lỗi chốt lịch tuần: " + err };
  } finally {
    lock.releaseLock();
  }
}

function getLocalDateParts_(dateValue) {
  const text = Utilities.formatDate(dateValue, AUTO_LICH_TZ, "yyyy|MM|dd|HH|mm|ss");
  const p = text.split("|").map(Number);
  const pseudo = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return {
    year: p[0],
    month: p[1],
    day: p[2],
    hour: p[3],
    minute: p[4],
    second: p[5],
    weekday: pseudo.getUTCDay()
  };
}

/**
 * Chu kỳ: (T7 tuần trước 22:00:00, T7 hiện tại/gần nhất 22:00:00]
 * Vì start là tối T7 nên toàn bộ Chủ Nhật kế tiếp được bắt vào chu kỳ.
 */
function getWeeklyFormWindow_(referenceDate) {
  const parts = getLocalDateParts_(referenceDate || new Date());
  const pseudoToday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const diffToSaturday = (parts.weekday - 6 + 7) % 7;
  const satPseudo = new Date(pseudoToday.getTime() - diffToSaturday * 86400000);

  let y = satPseudo.getUTCFullYear();
  let m = satPseudo.getUTCMonth() + 1;
  let d = satPseudo.getUTCDate();
  let end = new Date(`${String(y).padStart(4,"0")}-${String(m).padStart(2,"0")}-${String(d).padStart(2,"0")}T22:00:00+07:00`);

  // Nếu đang là Thứ 7 nhưng chưa tới 22:00 thì cutoff hợp lệ gần nhất là Thứ 7 tuần trước.
  if (referenceDate.getTime() < end.getTime()) {
    end = new Date(end.getTime() - 7 * 86400000);
  }

  const start = new Date(end.getTime() - 7 * 86400000);
  return { start, end };
}

function formatDateTimeVN_(dateValue) {
  return Utilities.formatDate(dateValue, AUTO_LICH_TZ, "dd/MM/yyyy HH:mm:ss");
}

function parseFormTimestamp_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) return value;

  const text = String(value || "").trim();
  if (!text) return null;

  // dd/MM/yyyy HH:mm:ss
  let m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) {
    return new Date(
      `${m[3]}-${String(m[2]).padStart(2,"0")}-${String(m[1]).padStart(2,"0")}T${String(m[4]).padStart(2,"0")}:${m[5]}:${m[6] || "00"}+07:00`
    );
  }

  // yyyy-MM-dd HH:mm:ss
  m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) {
    return new Date(
      `${m[1]}-${String(m[2]).padStart(2,"0")}-${String(m[3]).padStart(2,"0")}T${String(m[4]).padStart(2,"0")}:${m[5]}:${m[6] || "00"}+07:00`
    );
  }

  const parsed = new Date(text);
  return isNaN(parsed.getTime()) ? null : parsed;
}

function timSheetFormDangKy_(ss) {
  if (!ss) return null;
  let formSheet = ss.getSheetByName("Đăng kí lịch") ||
                  ss.getSheetByName("Đăng ký lịch") ||
                  ss.getSheetByName("Form_Responses") ||
                  ss.getSheetByName("Form Responses") ||
                  ss.getSheetByName("FormResponses");
  if (formSheet) return formSheet;
  const sheets = ss.getSheets();
  for (const s of sheets) {
    const name = s.getName();
    if (/^(LS_FORM_|__GIU_CU_|__DangKyLuu_)/.test(name)) continue;
    if (/form/i.test(name)) return s;
    try {
      const lastCol = s.getLastColumn();
      if (lastCol <= 0) continue;
      const headerRow = s.getRange(1, 1, 1, Math.min(10, lastCol)).getDisplayValues()[0].join(" ").toLowerCase();
      if (headerRow.includes("timestamp") || headerRow.includes("dấu thời gian") || headerRow.includes("form_responses")) {
        return s;
      }
    } catch (e) {}
  }
  return null;
}

/** Giải ngày dd/MM (hoặc dd/MM/yyyy) trong tiêu đề cột Ca Làm Việc, an toàn qua mốc chuyển năm Tháng 12 -> Tháng 1. */
function giaiNgayHeaderCa_(header, refDate) {
  const s = String(header || "");
  const m = s.match(/(?:^|[\s\[])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?:\s*\]|$)/);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ref = refDate ? new Date(refDate) : new Date();
  const parts = getLocalDateParts_(ref);
  const refPseudo = Date.UTC(parts.year, parts.month - 1, parts.day);
  const years = m[3] ? [Number(m[3])] : [parts.year - 1, parts.year, parts.year + 1];
  const candidates = years
    .map(y => new Date(Date.UTC(y, month - 1, day)))
    .filter(d => d.getUTCMonth() === month - 1 && d.getUTCDate() === day);
  if (!candidates.length) return null;
  candidates.sort((a, b) => Math.abs(a.getTime() - refPseudo) - Math.abs(b.getTime() - refPseudo));
  const best = candidates[0];
  const iso = `${String(best.getUTCFullYear()).padStart(4, "0")}-${String(best.getUTCMonth() + 1).padStart(2, "0")}-${String(best.getUTCDate()).padStart(2, "0")}`;
  return new Date(iso + "T12:00:00+07:00");
}

/** Tạo đúng 7 tiêu đề cột chuẩn cho tuần bắt đầu từ Thứ 2. */
function taoTieuDeCaTuan_(mondayDate) {
  const mon = mondayDate instanceof Date ? mondayDate : new Date(String(mondayDate) + "T12:00:00+07:00");
  const monYmd = Utilities.formatDate(mon, AUTO_LICH_TZ, "yyyy-MM-dd");
  const baseUtc = Date.parse(monYmd + "T00:00:00Z");
  const labels = ["Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "Chủ Nhật"];
  return labels.map((label, i) => {
    const d = new Date(baseUtc + i * 86400000);
    const dd = String(d.getUTCDate()).padStart(2, "0");
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    return `Ca Làm Việc [${label} ${dd}/${mm}]`;
  });
}

/** Tính ngày Thứ 2 của tuần đích trên sheet Đăng kí lịch theo mốc thời gian & chế độ resetEmpty. */
function tinhTuanDangKyTuMoc_(refDate, resetEmpty, headers) {
  const ref = refDate ? new Date(refDate) : new Date();
  const parts = getLocalDateParts_(ref);
  const day = parts.weekday;
  const openNow = day >= 2 && day <= 6 && (day !== 6 || parts.hour < AUTO_LICH_CUTOFF_HOUR);
  const mondayPseudo = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  mondayPseudo.setUTCDate(mondayPseudo.getUTCDate() - ((day + 6) % 7) - (day === 1 ? 7 : 0));
  const offsetDays = !openNow && resetEmpty === true ? 14 : 7;
  const targetUtc = new Date(mondayPseudo.getTime() + offsetDays * 86400000);
  const iso = `${String(targetUtc.getUTCFullYear()).padStart(4, "0")}-${String(targetUtc.getUTCMonth() + 1).padStart(2, "0")}-${String(targetUtc.getUTCDate()).padStart(2, "0")}`;
  return new Date(iso + "T12:00:00+07:00");
}

function getStrictRegistrationCycleStart_(refDate) {
  const ref = refDate ? new Date(refDate) : new Date();
  const parts = getLocalDateParts_(ref);
  const day = parts.weekday;
  const mondayPseudo = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  mondayPseudo.setUTCDate(mondayPseudo.getUTCDate() - ((day + 6) % 7) - (day === 1 ? 7 : 0));
  const tueUtc = new Date(mondayPseudo.getTime() + 86400000);
  const iso = `${String(tueUtc.getUTCFullYear()).padStart(4, "0")}-${String(tueUtc.getUTCMonth() + 1).padStart(2, "0")}-${String(tueUtc.getUTCDate()).padStart(2, "0")}`;
  return new Date(iso + "T00:00:00.000+07:00");
}

/**
 * Dọn cột cũ/dư và dữ liệu tuần cũ trên "Đăng kí lịch", đưa 7 cột ca hoạt động về D:J.
 * Nếu cột gắn Form không xóa được: xóa nội dung/validation + ẩn K:AL (gồm dòng 1),
 * xóa dữ liệu + ẩn 7 cột cuối nhưng bảo toàn tiêu đề dòng 1.
 */
function donCotVaDuLieuDangKyLich_(formSheet, opts) {
  if (!formSheet) return 0;
  const options = opts || {};
  const resetEmpty = options.resetEmpty === true;
  const refDate = options.referenceDate ? new Date(options.referenceDate) : new Date();
  const raw = formSheet.getDataRange().getValues();
  const rawHeaders = raw[0] || [];
  const metaHeaders = [
    rawHeaders[0] || "Dấu thời gian",
    rawHeaders[1] || "Họ Và Tên",
    rawHeaders[2] || "Chức vụ"
  ];
  const targetMonday = tinhTuanDangKyTuMoc_(refDate, resetEmpty, rawHeaders);
  const targetHeaders = [...metaHeaders, ...taoTieuDeCaTuan_(targetMonday)];

  let keptRows = [];
  if (!resetEmpty) {
    if (Array.isArray(options.keptRows)) {
      keptRows = options.keptRows.map(r => {
        const out = r.slice(0, 10);
        while (out.length < 10) out.push("");
        return out;
      });
    } else {
      const cols = Array.from({ length: 7 }, () => []);
      rawHeaders.forEach((v, j) => {
        if (j < 3) return;
        const m = String(v || "").match(/Ca Làm Việc.*\[(?:Thứ\s*([2-7])|Chủ\s*Nhật|CN)\s+/i);
        if (m) cols[m[1] ? Number(m[1]) - 2 : 6].push(j);
      });
      const cycleStartMs = getStrictRegistrationCycleStart_(refDate).getTime();
      const winStartMs = options.window && options.window.start ? Math.max(options.window.start.getTime(), cycleStartMs) : cycleStartMs;
      const winEndMs = options.window && options.window.end ? options.window.end.getTime() : Infinity;
      for (let i = 1; i < raw.length; i++) {
        const r = raw[i];
        const ts = parseFormTimestamp_(r[0]);
        if (!ts || ts.getTime() < winStartMs || ts.getTime() > winEndMs) continue;
        keptRows.push([
          r[0],
          r[1] ?? "",
          r[2] ?? "",
          ...cols.map(indices => {
            for (let k = indices.length - 1; k >= 0; k--) {
              const v = r[indices[k]];
              if (v !== "" && v != null) return v;
            }
            return "";
          })
        ]);
      }
    }
  }

  const outValues = resetEmpty ? [targetHeaders] : [targetHeaders, ...keptRows];
  const prevLastRow = Math.max(raw.length, formSheet.getLastRow());

  try { formSheet.setFrozenRows(1); } catch (e) {}
  if (formSheet.getMaxRows() > 0) {
    try { formSheet.showRows(1, formSheet.getMaxRows()); } catch (e) {}
  }

  // Xóa các cột ca cũ từ phải sang trái để 7 cột ca mới dồn về D:J (nếu không bị khóa Form).
  const curMaxCols0 = formSheet.getMaxColumns();
  const hdr0 = curMaxCols0 > 0 ? formSheet.getRange(1, 1, 1, curMaxCols0).getValues()[0] : [];
  const shiftCols0 = hdr0
    .map((v, idx) => (idx >= 3 && /Ca Làm Việc/i.test(String(v || "")) ? idx + 1 : -1))
    .filter(c => c > 0);
  const olderShiftCols = shiftCols0.length > 7 ? shiftCols0.slice(0, -7) : [];
  for (let i = olderShiftCols.length - 1; i >= 0; i--) {
    try { formSheet.deleteColumn(olderShiftCols[i]); } catch (e) {}
  }
  for (let c = formSheet.getMaxColumns(); c > 10; c--) {
    try { formSheet.deleteColumn(c); } catch (e) {}
  }

  if (formSheet.getMaxColumns() < 10) {
    formSheet.insertColumnsAfter(formSheet.getMaxColumns(), 10 - formSheet.getMaxColumns());
  }
  formSheet.showColumns(1, 10);

  // Fallback nếu còn cột gắn Form không xóa được (> 10 cột).
  const remMaxCols = formSheet.getMaxColumns();
  if (remMaxCols > 10) {
    const curHdr = formSheet.getRange(1, 1, 1, remMaxCols).getValues()[0];
    const curShiftCols = curHdr
      .map((v, idx) => (idx >= 3 && /Ca Làm Việc/i.test(String(v || "")) ? idx + 1 : -1))
      .filter(c => c > 0);
    const activeRightmost = new Set(curShiftCols.slice(-7));
    const remMaxRows = formSheet.getMaxRows();
    if (remMaxRows > 1) {
      const extraData = formSheet.getRange(2, 11, remMaxRows - 1, remMaxCols - 10);
      extraData.clearContent();
      if (typeof extraData.clearDataValidations === "function") extraData.clearDataValidations();
    }
    for (let c = 11; c <= remMaxCols; c++) {
      if (!activeRightmost.has(c)) {
        const hdrCell = formSheet.getRange(1, c);
        hdrCell.clearContent();
        if (typeof hdrCell.clearDataValidations === "function") hdrCell.clearDataValidations();
      }
    }
    formSheet.hideColumns(11, remMaxCols - 10);
  }

  const clearRows = Math.max(0, formSheet.getMaxRows() - 1);
  const clearCols = Math.max(10, formSheet.getMaxColumns());
  if (clearRows > 0) {
    const bodyRng = formSheet.getRange(2, 1, clearRows, clearCols);
    bodyRng.clearContent();
    if (typeof bodyRng.clearDataValidations === "function") bodyRng.clearDataValidations();
  }

  if (formSheet.getMaxRows() < outValues.length) {
    formSheet.insertRowsAfter(formSheet.getMaxRows(), outValues.length - formSheet.getMaxRows());
  }
  formSheet.getRange(1, 1, outValues.length, 10).setValues(outValues);

  if (outValues.length === 1 && formSheet.getMaxRows() > 2) {
    const delCount = Math.min(Math.max(0, prevLastRow - 1), formSheet.getMaxRows() - 2);
    if (delCount > 0) formSheet.deleteRows(2, delCount);
  }

  return outValues.length - 1;
}

/** Đồng bộ 7 cột ca hoạt động về A:J và dọn bỏ phản hồi/cột cũ ngoài chu kỳ hiện tại. */
function dongBoCotHienThiDangKyLich_(formSheet, window) {
  if (!formSheet) return 0;
  const refDate = window && window.end ? window.end : new Date();
  return donCotVaDuLieuDangKyLich_(formSheet, { resetEmpty: false, referenceDate: refDate, window });
}

function suaDashboardVaDangKyLich() {
  const ss = SpreadsheetApp.getActive();
  const formSheet = timSheetFormDangKy_(ss);
  const synced = formSheet ? dongBoCotHienThiDangKyLich_(formSheet, cuaSoCapNhatLichMoi_(new Date())) : 0;
  try { capNhatDashboard(); } catch (e) { Logger.log("Bỏ qua làm mới Dashboard: " + e); }
  return { ok: true, synced };
}

function datLaiDangKyLichTuanMoi() {
  const ss = SpreadsheetApp.getActive();
  const formSheet = timSheetFormDangKy_(ss);
  if (!formSheet) return { ok: false, message: 'Không tìm thấy sheet "Đăng kí lịch".' };
  donCotVaDuLieuDangKyLich_(formSheet, { resetEmpty: true, referenceDate: new Date() });
  return { ok: true };
}

/** Dọn cột và phản hồi form cũ, chỉ giữ phản hồi của chu kỳ hiện tại tại A:J. */
function anDangKyFormCu_(formSheet, window) {
  if (!formSheet) return;
  dongBoCotHienThiDangKyLich_(formSheet, window);
}

function anDangKyNhanVienNghi_() {
  const ss = SpreadsheetApp.getActive();
  const hsSheet = ss.getSheetByName("02_HoSoNhanVien");
  const dkSheet = ss.getSheetByName("03_DangKyLich");
  if (!hsSheet || !dkSheet || dkSheet.getLastRow() <= 1) return;

  const hs = hsSheet.getDataRange().getValues();
  const hsCol = buildHoSoColumnIndexMap(hs);
  const inactive = new Set();

  for (let i = hsCol.dataStartRow; i < hs.length; i++) {
    const maNV = String(hs[i][hsCol.maNV] || "").trim();
    if (maNV && !isNhanVienDangHoatDong_(hs[i], hsCol)) inactive.add(maNV);
  }
  if (!inactive.size) return;

  const ids = dkSheet.getRange(2, 2, dkSheet.getLastRow() - 1, 1).getDisplayValues().flat();
  for (let i = 0; i < ids.length; i++) {
    if (inactive.has(String(ids[i] || "").trim())) {
      try { dkSheet.hideRows(i + 2); } catch (err) {}
    }
  }
}

function capNhatHeThong() {
  const args = arguments;
  return capNhatAnToan_("capNhatHeThong", "", () => capNhatHeThongGiuCu_.apply(null, args));
}

function capNhatHeThongGiuCu_() {

  initializeShiftTimeMap();
  updateLichLam();             // Tạo lại lịch tuần hiện tại
  capNhatMuiTenNgay();         // Mũi tên ngày hiện tại
  capNhatCaHomNay();           // Đồng bộ ca hôm nay sang Sheet 07

  // Lưu lịch tuần hiện tại vào bảng lịch tháng trước khi tính COGS.
  // Bảng tháng là nguồn dữ liệu lịch sử để COGS tháng không bị mất các tuần cũ.
  capNhatTongHopLichLam();

  // Một lần tính duy nhất cho Ngày + Tuần + Tháng + Doanh thu.
  capNhatCOGSTongHop();

  capNhatTongCongThang();      // Tổng công tháng
  anDangKyNhanVienNghi_();     // Giữ lịch sử đăng ký nhưng ẩn NV đã nghỉ
  capNhatDashboard();          // Dashboard
}

function capNhatTatCa() {
  const args = arguments;
  return capNhatAnToan_("capNhatTatCa", "", () => capNhatTatCaGiuCu_.apply(null, args));
}

function capNhatTatCaGiuCu_() {
  capNhatHeThong();
}

function onEdit(e) {
  const args = arguments;
  return capNhatAnToan_("onEdit", "", () => onEditGiuCu_.apply(null, args));
}

function onEditGiuCu_(e) {
  if (!e || !e.range) return;

  const sheet = e.range.getSheet();
  const sheetName = sheet.getName();
  const range = e.range;
  const row = range.getRow();
  const col = range.getColumn();

  if (sheetName === "01_Dashboard") {
    return;
  }

  const refreshScheduleOnly = () => {
    capNhatMuiTenNgay();
    capNhatCaHomNay();
    capNhatTongHopLichLam();
    capNhatCOGSTongHop();
    capNhatDashboard();
  };

  const refreshRevenueOnly = () => {
    capNhatTyLeCOGS_();
    capNhatDashboard();
  };

  // ===== Sheet hồ sơ / cấu hình: sửa là cập nhật toàn bộ =====
  if (sheetName === "02_HoSoNhanVien" || sheetName === "08_DanhMuc" || sheetName === "09_CauHinhLuong") {
    capNhatHeThong();
    return;
  }

  // ===== Sheet đăng ký lịch =====
  if (sheetName === "03_DangKyLich") {
    if (row > 1) {
      capNhatHeThong();
    }
    return;
  }

  // ===== Sheet lịch làm tuần =====
  if (sheetName === "04_LichLam") {
    if (row >= 3 && col >= 4 && col <= sheet.getLastColumn()) {
      const editedValues = range.getDisplayValues();
      for (let r = 0; r < editedValues.length; r++) {
        for (let c = 0; c < editedValues[r].length; c++) {
          toMauO(sheet, row + r, col + c, editedValues[r][c] || "");
        }
      }
      refreshScheduleOnly();
    }
    return;
  }

  // ===== Sheet tổng hợp lịch tháng =====
  if (sheetName.indexOf("Tổng Hợp Lịch Làm - ") === 0) {
    if (row >= 3 && col >= 9) {
      const editedValues = range.getDisplayValues();
      for (let r = 0; r < editedValues.length; r++) {
        for (let c = 0; c < editedValues[r].length; c++) {
          toMauO(sheet, row + r, col + c, editedValues[r][c] || "");
        }
      }
      capNhatCOGSTongHop();
        capNhatDashboard();
    }
    return;
  }

  // ===== Sheet chấm công: cập nhật tổng công + dashboard =====
  if (["Chấm Công", "Cham Cong", "ChamCong"].includes(sheetName)) {
    capNhatTongCongThang();
    capNhatDashboard();
    return;
  }

  // ===== Sheet COGS tổng hợp: chỉ nhập doanh thu cột C =====
  if (sheetName === COGS_TONG_HOP_SHEET) {
    if (row >= 4 && col === 3) {
      refreshRevenueOnly();
    }
    return;
  }
}

function thietKeDashboard() {
  const args = arguments;
  return capNhatAnToan_("thietKeDashboard", "dashboard", () => thietKeDashboardGiuCu_.apply(null, args));
}

function thietKeDashboardGiuCu_() {
  const ss = SpreadsheetApp.getActive();
  let dash = ss.getSheetByName("01_Dashboard");
  if (!dash) dash = batBuocSheetGoc_(ss,"01_Dashboard");

  dash.getCharts().forEach(chart => dash.removeChart(chart));
  dash.getRange(1, 1, Math.max(dash.getMaxRows(), 70), Math.max(dash.getMaxColumns(), 36)).breakApart();
  dash.clear();
  dash.setConditionalFormatRules([]);
  dash.setHiddenGridlines(true);
  dash.setFrozenRows(2);

  // Nhận diện layout để lần sau chỉ cập nhật dữ liệu, không dựng lại chart.
  dash.getRange("Z1").setValue("DASHBOARD_PRO_V3");

  // ===== Tiêu đề =====
  dash.getRange("A1:R1").merge();
  dash.getRange("A1")
    .setValue("DASHBOARD QUẢN LÝ NHÂN SỰ & COGS")
    .setBackground("#1F4E78")
    .setFontColor("#FFFFFF")
    .setFontWeight("bold")
    .setFontSize(17)
    .setHorizontalAlignment("center")
    .setVerticalAlignment("middle");

  dash.getRange("A2:R2").merge();
  dash.getRange("A2")
    .setBackground("#D9EAF7")
    .setFontColor("#1F1F1F")
    .setFontWeight("bold")
    .setHorizontalAlignment("center")
    .setVerticalAlignment("middle");

  // ===== Khung KPI =====
  const cardRanges = [
    "A4:C6", "D4:F6", "G4:I6", "J4:L6", "M4:O6", "P4:R6",
    "A8:C10", "D8:F10", "G8:I10", "J8:L10", "M8:O10", "P8:R10",
    "A12:C14", "D12:F14", "G12:I14", "J12:L14", "M12:O14", "P12:R14"
  ];
  cardRanges.forEach(a1 => {
    dash.getRange(a1).merge()
      .setBorder(true, true, true, true, true, true)
      .setHorizontalAlignment("center")
      .setVerticalAlignment("middle")
      .setWrap(true);
  });

  // ===== Tiêu đề các bảng =====
  setDashboardSectionTitle_(dash, "A16:F16", "CA LÀM HÔM NAY");
  setDashboardSectionTitle_(dash, "G16:L16", "NHÂN SỰ THEO CHỨC VỤ");
  setDashboardSectionTitle_(dash, "M16:R16", "TOP 5 CHI PHÍ NHÂN SỰ THÁNG");
  setDashboardSectionTitle_(dash, "A26:H26", "COGS 7 NGÀY GẦN NHẤT");
  setDashboardSectionTitle_(dash, "J26:R26", "COGS 4 TUẦN GẦN NHẤT");
  setDashboardSectionTitle_(dash, "A36:I36", "BIỂU ĐỒ DOANH THU & COGS");
  setDashboardSectionTitle_(dash, "J36:R36", "CƠ CẤU NHÂN SỰ");

  // ===== Kích thước giao diện =====
  dash.setRowHeight(1, 42);
  dash.setRowHeight(2, 30);
  for (let r = 4; r <= 14; r++) dash.setRowHeight(r, 24);
  dash.setRowHeights(16, 1, 28);
  dash.setRowHeights(26, 1, 28);
  dash.setRowHeights(36, 1, 28);

  dash.setColumnWidths(1, 18, 100);
  dash.setColumnWidth(1, 92);
  dash.setColumnWidth(2, 105);
  dash.setColumnWidth(3, 95);
  dash.setColumnWidth(4, 105);
  dash.setColumnWidth(7, 115);
  dash.setColumnWidth(10, 105);
  dash.setColumnWidth(13, 90);
  dash.setColumnWidth(14, 145);
  dash.setColumnWidth(15, 110);
  dash.setColumnWidth(16, 120);

  // Helper data cho chart: AD:AJ. Ẩn khỏi giao diện.
  if (dash.getMaxColumns() < 36) {
    dash.insertColumnsAfter(dash.getMaxColumns(), 36 - dash.getMaxColumns());
  }
  dash.hideColumns(26, 11);

  capNhatDashboard(true);
  taoBieuDoDashboard_();
}

function capNhatDashboard(skipEnsure) {
  const args = arguments;
  return capNhatAnToan_("capNhatDashboard", "dashboard", () => capNhatDashboardGiuCu_.apply(null, args));
}

function capNhatDashboardGiuCu_(skipEnsure) {
  const ss = SpreadsheetApp.getActive();
  let dash = ss.getSheetByName("01_Dashboard");
  if (!dash) {
    thietKeDashboard();
    return;
  }

  if (!skipEnsure && String(dash.getRange("Z1").getDisplayValue() || "") !== "DASHBOARD_PRO_V3") {
    thietKeDashboard();
    return;
  }

  const cogsSheet = ss.getSheetByName(COGS_TONG_HOP_SHEET);
  const hsSheet = ss.getSheetByName("02_HoSoNhanVien");
  const lichSheet = ss.getSheetByName("04_LichLam");
  const legacyCogsSheet = null;

  if (!cogsSheet || !hsSheet || !lichSheet) {
    Logger.log("Thiếu dữ liệu để cập nhật dashboard");
    return;
  }

  const tz = "Asia/Ho_Chi_Minh";
  const now = new Date();
  const summary = getDashboardSummary_();
  const roleRows = getDashboardRoleRows_();
  const todayShiftRows = getDashboardTodayShiftRows_();
  const weeklyRows = getDashboardWeeklyRows_();
  const recentDayRows = getDashboardRecentDayRows_(7);
  const topCogsRows = getDashboardTopCogsRows_(legacyCogsSheet, 5);

  dash.getRange("A2").setValue(
    "Cập nhật lần cuối: " + Utilities.formatDate(now, tz, "dd/MM/yyyy HH:mm:ss") +
    "   |   Target COGS: 8%   |   Doanh thu nhập tại 12_COGS_TongHop!C:C"
  );

  // ===== KPI hàng 1 =====
  setDashboardCard_(dash, "A4:C6", "TỔNG NHÂN VIÊN", summary.totalEmployees, "#D9EAD3", false, false);
  setDashboardCard_(dash, "D4:F6", "ĐI LÀM HÔM NAY", summary.todayWorking, "#D9EAF7", false, false);
  setDashboardCard_(dash, "G4:I6", "OFF / CHƯA CÓ CA", summary.todayOff, "#FCE5CD", false, false);
  setDashboardCard_(dash, "J4:L6", "DOANH THU HÔM NAY", summary.todayRevenue, "#FFF2CC", true, false);
  setDashboardCard_(dash, "M4:O6", "COGS HÔM NAY", summary.todayCogs, "#F4CCCC", true, false);
  setDashboardCard_(dash, "P4:R6", "COGS % HÔM NAY", summary.todayRatio, getKpiColor_(summary.todayRatio, COGS_TARGET_TONG, summary.todayRevenue), false, true);

  // ===== KPI tuần + tháng =====
  setDashboardCard_(dash, "A8:C10", "DOANH THU TUẦN", summary.weekRevenue, "#FFF2CC", true, false);
  setDashboardCard_(dash, "D8:F10", "COGS TUẦN", summary.weekCogs, "#F4CCCC", true, false);
  setDashboardCard_(dash, "G8:I10", "COGS % TUẦN", summary.weekRatio, getKpiColor_(summary.weekRatio, COGS_TARGET_TONG, summary.weekRevenue), false, true);
  setDashboardCard_(dash, "J8:L10", "DOANH THU THÁNG", summary.monthRevenue, "#FFF2CC", true, false);
  setDashboardCard_(dash, "M8:O10", "COGS THÁNG", summary.monthCogs, "#F4CCCC", true, false);
  setDashboardCard_(dash, "P8:R10", "COGS % THÁNG", summary.monthRatio, getKpiColor_(summary.monthRatio, COGS_TARGET_TONG, summary.monthRevenue), false, true);

  // ===== KPI kiểm soát =====
  setDashboardCard_(dash, "A12:C14", "TARGET COGS", COGS_TARGET_TONG, "#EADCF8", false, true);
  setDashboardCard_(dash, "D12:F14", "NGÂN SÁCH COGS THÁNG", summary.monthBudget, "#D9EAF7", true, false);
  setDashboardCard_(dash, "G12:I14", "CHÊNH LỆCH VS TARGET", summary.monthDiff, summary.monthDiff > 0 ? "#F4CCCC" : "#D9EAD3", true, false);
  setDashboardCard_(dash, "J12:L14", "TRẠNG THÁI THÁNG", summary.monthStatus, getKpiColor_(summary.monthRatio, COGS_TARGET_TONG, summary.monthRevenue), false, false);
  setDashboardCard_(dash, "M12:O14", "COGS TEAM TRONG", summary.monthInside, "#E8F5E9", true, false);
  setDashboardCard_(dash, "P12:R14", "COGS TEAM NGOÀI", summary.monthOutside, "#D9EAF7", true, false);

  // ===== Xóa dữ liệu bảng cũ nhưng giữ layout =====
  dash.getRange("A17:F24").clearContent().clearFormat();
  dash.getRange("G17:L24").clearContent().clearFormat();
  dash.getRange("M17:R24").clearContent().clearFormat();
  dash.getRange("A27:H34").clearContent().clearFormat();
  dash.getRange("J27:R34").clearContent().clearFormat();

  // ===== Bảng ca hôm nay =====
  writeDashboardTable_(dash, 17, 1, ["Ca làm", "Số NV", "Tỷ trọng"], todayShiftRows, 7);
  if (todayShiftRows.length) setNumberFormatSafe_(dash.getRange(18, 3, todayShiftRows.length, 1), "0.0%");

  // ===== Bảng chức vụ =====
  writeDashboardTable_(dash, 17, 7, ["Chức vụ", "Số NV", "Tỷ trọng"], roleRows, 7);
  if (roleRows.length) setNumberFormatSafe_(dash.getRange(18, 9, roleRows.length, 1), "0.0%");

  // ===== Top chi phí =====
  writeDashboardTable_(dash, 17, 13, ["Mã NV", "Họ tên", "Chức vụ", "COGS tháng"], topCogsRows, 7);
  if (topCogsRows.length) setNumberFormatSafe_(dash.getRange(18, 16, topCogsRows.length, 1), "#,##0 [$₫-vi-VN]");

  // ===== 7 ngày gần nhất =====
  writeDashboardTable_(dash, 27, 1, ["Ngày", "Doanh thu", "COGS", "COGS %", "Trạng thái"], recentDayRows, 7);
  if (recentDayRows.length) {
    setNumberFormatSafe_(dash.getRange(28, 1, recentDayRows.length, 1), "dd/MM/yyyy");
    setNumberFormatSafe_(dash.getRange(28, 2, recentDayRows.length, 2), "#,##0 [$₫-vi-VN]");
    setNumberFormatSafe_(dash.getRange(28, 4, recentDayRows.length, 1), "0.00%");
    applyDashboardStatusColors_(dash, 28, 4, 5, recentDayRows);
  }

  // ===== 4 tuần gần nhất =====
  const displayWeeks = weeklyRows.slice(-4);
  writeDashboardTable_(dash, 27, 10, ["Tuần", "Từ ngày", "Đến ngày", "Doanh thu", "COGS", "COGS %", "Chênh lệch"], displayWeeks, 7);
  if (displayWeeks.length) {
    setNumberFormatSafe_(dash.getRange(28, 11, displayWeeks.length, 2), "dd/MM/yyyy");
    setNumberFormatSafe_(dash.getRange(28, 13, displayWeeks.length, 2), "#,##0 [$₫-vi-VN]");
    setNumberFormatSafe_(dash.getRange(28, 15, displayWeeks.length, 1), "0.00%");
    setNumberFormatSafe_(dash.getRange(28, 16, displayWeeks.length, 1), "#,##0 [$₫-vi-VN]");
  }

  // ===== Helper chart =====
  capNhatDuLieuBieuDoDashboard_(dash, recentDayRows, roleRows);
}

function setDashboardCard_(sheet, a1Notation, title, value, bgColor, isCurrency, isPercent) {
  const range = sheet.getRange(a1Notation);
  const display = formatDashboardValue_(value, isCurrency, isPercent);
  const fullText = title + "\n" + display;

  range
    .setBackground(bgColor)
    .setFontColor("#1F1F1F")
    .setBorder(true, true, true, true, true, true)
    .setHorizontalAlignment("center")
    .setVerticalAlignment("middle")
    .setWrap(true);

  range.setRichTextValue(
    SpreadsheetApp.newRichTextValue()
      .setText(fullText)
      .setTextStyle(0, title.length, SpreadsheetApp.newTextStyle().setBold(true).setFontSize(10).build())
      .setTextStyle(title.length + 1, fullText.length, SpreadsheetApp.newTextStyle().setBold(true).setFontSize(isCurrency ? 15 : 18).build())
      .build()
  );
}

function setDashboardSectionTitle_(sheet, a1Notation, title) {
  sheet.getRange(a1Notation)
    .merge()
    .setValue(title)
    .setBackground("#1F4E78")
    .setFontColor("#FFFFFF")
    .setFontWeight("bold")
    .setHorizontalAlignment("center")
    .setVerticalAlignment("middle")
    .setBorder(true, true, true, true, true, true);
}

function writeDashboardTable_(sheet, startRow, startCol, headers, rows, maxDataRows) {
  const width = headers.length;
  const maxRows = maxDataRows || 7;

  sheet.getRange(startRow, startCol, 1, width)
    .setValues([headers])
    .setBackground("#2F855A")
    .setFontColor("#FFFFFF")
    .setFontWeight("bold")
    .setHorizontalAlignment("center")
    .setVerticalAlignment("middle")
    .setBorder(true, true, true, true, true, true);

  const safeRows = (rows && rows.length ? rows : [["Không có dữ liệu", ...Array(width - 1).fill("")]]).slice(0, maxRows);
  sheet.getRange(startRow + 1, startCol, safeRows.length, width)
    .setValues(safeRows)
    .setHorizontalAlignment("center")
    .setVerticalAlignment("middle")
    .setBorder(true, true, true, true, true, true);

  if (safeRows.length < maxRows) {
    sheet.getRange(startRow + 1 + safeRows.length, startCol, maxRows - safeRows.length, width)
      .setBackground("#FFFFFF")
      .setBorder(true, true, true, true, true, true);
  }
}

function formatDashboardValue_(value, isCurrency, isPercent) {
  if (isPercent) {
    const pct = Number(value) || 0;
    return (pct * 100).toFixed(2) + "%";
  }
  if (isCurrency) {
    const num = Math.round(Number(value) || 0);
    return (num || 0).toLocaleString("vi-VN") + " đ";
  }
  return String(value === undefined || value === null || value === "" ? 0 : value);
}

function getKpiColor_(ratio, target, revenue) {
  if (!(Number(revenue) > 0)) return "#EDEDED";
  const num = Number(ratio) || 0;
  if (num > target) return "#F4CCCC";
  if (num >= target * 0.95) return "#FFF2CC";
  return "#D9EAD3";
}

function getCogsStatusText_(ratio, revenue) {
  if (!(Number(revenue) > 0)) return "CHƯA CÓ DOANH THU";
  const num = Number(ratio) || 0;
  if (num > COGS_TARGET_TONG) return "VƯỢT TARGET";
  if (num >= COGS_TARGET_TONG * 0.95) return "SÁT NGƯỠNG";
  return "TRONG TARGET";
}

function getDashboardSummary_() {
  const ss = SpreadsheetApp.getActive();
  const hsSheet = ss.getSheetByName("02_HoSoNhanVien");
  const lichSheet = ss.getSheetByName("04_LichLam");
  const cogsSheet = ss.getSheetByName(COGS_TONG_HOP_SHEET);

  const hs = hsSheet.getDataRange().getDisplayValues();
  const hsCol = buildHoSoColumnIndexMap(hs);
  let totalEmployees = 0;
  for (let i = hsCol.dataStartRow; i < hs.length; i++) {
    if (!isNhanVienDangHoatDong_(hs[i], hsCol)) continue;
    if (String(hs[i][hsCol.maNV] || "").trim()) totalEmployees++;
  }

  const todayStats = getDashboardTodayScheduleStats_(lichSheet);
  const cogsStats = getDashboardCogsStats_(cogsSheet);

  return {
    totalEmployees,
    todayWorking: todayStats.working,
    todayOff: todayStats.off,
    todayRevenue: cogsStats.todayRevenue,
    todayCogs: cogsStats.todayCogs,
    todayRatio: cogsStats.todayRatio,
    weekRevenue: cogsStats.weekRevenue,
    weekCogs: cogsStats.weekCogs,
    weekRatio: cogsStats.weekRatio,
    monthRevenue: cogsStats.monthRevenue,
    monthCogs: cogsStats.monthCogs,
    monthRatio: cogsStats.monthRatio,
    monthBudget: Math.round(cogsStats.monthRevenue * COGS_TARGET_TONG),
    monthDiff: cogsStats.monthDiff,
    monthStatus: getCogsStatusText_(cogsStats.monthRatio, cogsStats.monthRevenue),
    monthInside: cogsStats.monthInside,
    monthOutside: cogsStats.monthOutside
  };
}

function getDashboardTodayScheduleStats_(lichSheet) {
  const result = { working: 0, off: 0, shiftCounts: {} };
  if (!lichSheet) return result;

  const data = lichSheet.getDataRange().getDisplayValues();
  const headers = data[1] || [];
  const today = Utilities.formatDate(new Date(), "Asia/Ho_Chi_Minh", "dd/MM");
  let todayCol = -1;

  for (let c = 3; c < headers.length; c++) {
    if (String(headers[c] || "").includes(today)) {
      todayCol = c;
      break;
    }
  }
  if (todayCol === -1) return result;

  for (let r = 2; r < data.length; r++) {
    const maNV = String(data[r][0] || "").trim();
    if (!maNV) continue;
    const ca = normalizeShiftValue(String(data[r][todayCol] || "").trim());
    if (!ca || ca.toUpperCase() === "OFF") {
      result.off++;
      continue;
    }
    result.working++;
    result.shiftCounts[ca] = (result.shiftCounts[ca] || 0) + 1;
  }
  return result;
}

function getDashboardCogsStats_(sheet) {
  const result = {
    todayRevenue: 0,
    todayCogs: 0,
    todayRatio: 0,
    monthRevenue: 0,
    monthCogs: 0,
    monthRatio: 0,
    monthDiff: 0,
    monthInside: 0,
    monthOutside: 0,
    weekRevenue: 0,
    weekCogs: 0,
    weekRatio: 0,
    weekDiff: 0,
    dailyRows: [],
    weeklyRows: []
  };
  if (!sheet || sheet.getLastRow() < 4) return result;

  const rows = sheet.getRange(4, 1, sheet.getLastRow() - 3, 11).getValues();
  const validRows = rows.filter(r => r[0] instanceof Date && !isNaN(r[0].getTime()));
  const currentWeek = getCOGSWeekLabel_(new Date());
  const todayKey = getCOGSDateKey_(new Date());
  const weekMap = {};

  for (let i = 0; i < validRows.length; i++) {
    const row = validRows[i];
    const date = row[0];
    const revenue = Number(row[2]) || 0;
    const inside = Number(row[3]) || 0;
    const outside = Number(row[4]) || 0;
    const cogs = Number(row[5]) || 0;
    const ratio = revenue > 0 ? cogs / revenue : 0;
    const weekLabel = String(row[10] || "").trim();
    const dateKey = getCOGSDateKey_(date);

    result.dailyRows.push([date, revenue, cogs, ratio, getCogsStatusText_(ratio, revenue)]);
    result.monthRevenue += revenue;
    result.monthCogs += cogs;
    result.monthInside += inside;
    result.monthOutside += outside;

    if (dateKey === todayKey) {
      result.todayRevenue = revenue;
      result.todayCogs = cogs;
      result.todayRatio = ratio;
    }

    if (weekLabel) {
      if (!weekMap[weekLabel]) {
        const monday = getWeekStartMonday(date);
        weekMap[weekLabel] = {
          label: weekLabel,
          from: monday,
          to: new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6, 12, 0, 0, 0),
          revenue: 0,
          cogs: 0
        };
      }
      weekMap[weekLabel].revenue += revenue;
      weekMap[weekLabel].cogs += cogs;
    }
  }

  result.monthRatio = result.monthRevenue > 0 ? result.monthCogs / result.monthRevenue : 0;
  result.monthDiff = result.monthRevenue > 0 ? Math.round(result.monthCogs - result.monthRevenue * COGS_TARGET_TONG) : 0;

  const weekValues = Object.values(weekMap).sort((a, b) => a.from.getTime() - b.from.getTime());
  result.weeklyRows = weekValues
    .filter(w => w.revenue > 0 || w.cogs > 0)
    .map(w => [
      w.label,
      w.from,
      w.to,
      Math.round(w.revenue),
      Math.round(w.cogs),
      w.revenue > 0 ? w.cogs / w.revenue : 0,
      w.revenue > 0 ? Math.round(w.cogs - w.revenue * COGS_TARGET_TONG) : 0
    ]);

  const current = result.weeklyRows.find(r => r[0] === currentWeek);
  if (current) {
    result.weekRevenue = current[3];
    result.weekCogs = current[4];
    result.weekRatio = current[5];
    result.weekDiff = current[6];
  }

  return result;
}

function getDashboardRoleRows_() {
  const ss = SpreadsheetApp.getActive();
  const hsSheet = ss.getSheetByName("02_HoSoNhanVien");
  if (!hsSheet) return [];
  const hs = hsSheet.getDataRange().getDisplayValues();
  const hsCol = buildHoSoColumnIndexMap(hs);
  const map = {};
  let total = 0;

  for (let i = hsCol.dataStartRow; i < hs.length; i++) {
    if (!isNhanVienDangHoatDong_(hs[i], hsCol)) continue;
    const maNV = String(hs[i][hsCol.maNV] || "").trim();
    if (!maNV) continue;
    const role = String(hs[i][hsCol.chucVu] || "").trim() || "Chưa rõ";
    map[role] = (map[role] || 0) + 1;
    total++;
  }

  return Object.keys(map)
    .sort((a, b) => map[b] - map[a])
    .map(role => [role, map[role], total > 0 ? map[role] / total : 0]);
}

function getDashboardTodayShiftRows_() {
  const ss = SpreadsheetApp.getActive();
  const lichSheet = ss.getSheetByName("04_LichLam");
  const stats = getDashboardTodayScheduleStats_(lichSheet);
  const total = stats.working;
  return Object.keys(stats.shiftCounts)
    .sort((a, b) => stats.shiftCounts[b] - stats.shiftCounts[a])
    .map(key => [key, stats.shiftCounts[key], total > 0 ? stats.shiftCounts[key] / total : 0]);
}

function getDashboardWeeklyRows_() {
  const ss = SpreadsheetApp.getActive();
  const cogsSheet = ss.getSheetByName(COGS_TONG_HOP_SHEET);
  return getDashboardCogsStats_(cogsSheet).weeklyRows;
}

function getDashboardRecentDayRows_(limit) {
  const ss = SpreadsheetApp.getActive();
  const cogsSheet = ss.getSheetByName(COGS_TONG_HOP_SHEET);
  const rows = getDashboardCogsStats_(cogsSheet).dailyRows;
  return rows
    .filter(r => (Number(r[1]) || 0) > 0 || (Number(r[2]) || 0) > 0)
    .slice(-limit);
}

function getDashboardTopCogsRows_(legacyCogsSheet, limit) {
  const ss = SpreadsheetApp.getActive();
  const hsSheet = ss.getSheetByName("02_HoSoNhanVien");
  if (!hsSheet) return [];

  const hs = hsSheet.getDataRange().getDisplayValues();
  const hsCol = buildHoSoColumnIndexMap(hs);
  const infoMap = {};
  for (let i = hsCol.dataStartRow; i < hs.length; i++) {
    if (!isNhanVienDangHoatDong_(hs[i], hsCol)) continue;
    const maNV = String(hs[i][hsCol.maNV] || "").trim();
    if (!maNV) continue;
    infoMap[maNV] = {
      hoTen: String(hs[i][hsCol.hoTen] || "").trim(),
      chucVu: String(hs[i][hsCol.chucVu] || "").trim()
    };
  }

  const monthCosts = duLieuCOGSNhanVienTuLichThang_().slice(1);
  const ids = monthCosts.map(r=>r[0]);
  const cogsValues = monthCosts.map(r=>r[18]);
  const rows = [];

  for (let i = 0; i < ids.length; i++) {
    const maNV = String(ids[i] || "").trim();
    if (!maNV || !infoMap[maNV]) continue;
    const cogs = Number(String(cogsValues[i] || "").replace(/[^\d-]/g, "")) || 0;
    if (cogs <= 0) continue;
    const info = infoMap[maNV] || { hoTen: "", chucVu: "" };
    rows.push([maNV, info.hoTen, info.chucVu, cogs]);
  }

  rows.sort((a, b) => b[3] - a[3]);
  return rows.slice(0, limit);
}

function applyDashboardStatusColors_(sheet, startRow, ratioCol, statusCol, rows) {
  for (let i = 0; i < rows.length; i++) {
    const revenue = Number(rows[i][1]) || 0;
    const ratio = Number(rows[i][3]) || 0;
    const bg = getKpiColor_(ratio, COGS_TARGET_TONG, revenue);
    sheet.getRange(startRow + i, ratioCol, 1, 2)
      .setBackground(bg)
      .setFontWeight("bold");
  }
}

function capNhatDuLieuBieuDoDashboard_(dash, recentDayRows, roleRows) {
  // Fixed ranges để chart không phải xóa/tạo lại mỗi lần onEdit.
  dash.getRange("AD1:AF8").clearContent();
  dash.getRange("AH1:AI15").clearContent();

  dash.getRange("AD1:AF1").setValues([["Ngày", "Doanh thu", "COGS"]]);
  const dayRows = recentDayRows.slice(-7).map(r => [r[0], r[1], r[2]]);
  if (dayRows.length) {
    dash.getRange(2, 30, dayRows.length, 3).setValues(dayRows);
    setNumberFormatSafe_(dash.getRange(2, 30, dayRows.length, 1), "dd/MM");
  }

  dash.getRange("AH1:AI1").setValues([["Chức vụ", "Số lượng"]]);
  const roles = roleRows.slice(0, 14).map(r => [r[0], r[1]]);
  if (roles.length) dash.getRange(2, 34, roles.length, 2).setValues(roles);
}

function taoBieuDoDashboard_() {
  const ss = SpreadsheetApp.getActive();
  const dash = ss.getSheetByName("01_Dashboard");
  if (!dash) return;

  dash.getCharts().forEach(chart => dash.removeChart(chart));

  const chart1 = dash.newChart()
    .setChartType(Charts.ChartType.COLUMN)
    .addRange(dash.getRange("AD1:AF8"))
    .setOption("title", "Doanh thu & COGS - 7 ngày gần nhất")
    .setOption("legend", { position: "bottom" })
    .setOption("backgroundColor", "#FFFFFF")
    .setOption("useFirstColumnAsDomain", true)
    .setPosition(37, 1, 0, 0)
    .build();
  dash.insertChart(chart1);

  const chart2 = dash.newChart()
    .setChartType(Charts.ChartType.PIE)
    .addRange(dash.getRange("AH1:AI15"))
    .setOption("title", "Cơ cấu nhân sự theo chức vụ")
    .setOption("legend", { position: "right" })
    .setOption("backgroundColor", "#FFFFFF")
    .setPosition(37, 10, 0, 0)
    .build();
  dash.insertChart(chart2);
}

function capNhatThongTinTongQuan() {
  const args = arguments;
  return capNhatAnToan_("capNhatThongTinTongQuan", "dashboard", () => capNhatThongTinTongQuanGiuCu_.apply(null, args));
}

function capNhatThongTinTongQuanGiuCu_() {

  const ss = SpreadsheetApp.getActive();

  const dash = ss.getSheetByName("01_Dashboard");
  const lich = ss.getSheetByName("04_LichLam");

  const data = lich.getDataRange().getValues();

  // tìm cột có mũi tên
  const arrowRow = data[0];

  let todayCol = -1;

  for (let c = 3; c < arrowRow.length; c++) {

    if (arrowRow[c] == "⬇") {

      todayCol = c;

      break;

    }

  }

  if (todayCol == -1) return;

  const todayText = data[1][todayCol];

  let tongNV = 0;

  let diLam = 0;

  let off = 0;

  for (let r = 2; r < data.length; r++) {

    if (!data[r][0]) continue;

    tongNV++;

    const ca = String(data[r][todayCol]).trim().toUpperCase();

    if (ca == "OFF") {

      off++;

    } else {

      diLam++;

    }

  }

  dash.getRange("B2").setValue(todayText);

  dash.getRange("B3").setValue(tongNV);

  dash.getRange("B4").setValue(diLam);

  dash.getRange("B5").setValue(off);

}

function capNhatTongChiPhiTuan() {
  const args = arguments;
  return capNhatAnToan_("capNhatTongChiPhiTuan", "", () => capNhatTongChiPhiTuanGiuCu_.apply(null, args));
}

function capNhatTongChiPhiTuanGiuCu_() {
  return capNhatCOGSTongHop();
}

const COGS_TONG_HOP_SHEET = "12_COGS_TongHop";
const COGS_TARGET_TONG = 0.08;
function setNumberFormatSafe_(range, format) {
  try {
    for(let c=0;c<range.getNumColumns();c++) range.offset(0,c,range.getNumRows(),1).setNumberFormat(format);
    // Google Sheets có thể queue lệnh định dạng và chỉ ném lỗi ở lệnh tiếp theo.
    // flush() buộc lỗi xảy ra ngay trong try/catch này.
    SpreadsheetApp.flush();
    return true;
  } catch (err) {
    const msg = String(err && err.message ? err.message : err);
    const lower = msg.toLowerCase();
    if (
      lower.includes("typed column") ||
      lower.includes("column type") ||
      lower.includes("number format") ||
      msg.includes("cột đã nhập") ||
      msg.includes("kiểu dữ liệu") ||
      msg.includes("định dạng số")
    ) {
      Logger.log(
        "Bỏ qua định dạng số tại " + range.getA1Notation() +
        " vì vùng này thuộc cột có kiểu dữ liệu của Google Sheets Table."
      );
      return false;
    }
    throw err;
  }
}


function capNhatCOGSTheoNgay() {
  const args = arguments;
  return capNhatAnToan_("capNhatCOGSTheoNgay", "", () => capNhatCOGSTheoNgayGiuCu_.apply(null, args));
}

function capNhatCOGSTheoNgayGiuCu_() {
  return capNhatCOGSTongHop();
}

function parseNumberCOGS_(value) {
  if (typeof value === "number") return isNaN(value) ? 0 : value;
  const text = String(value || "").trim();
  if (!text) return 0;
  const normalized = text
    .replace(/\s/g, "")
    .replace(",", ".")
    .replace(/[^\d.-]/g, "");
  const n = Number(normalized);
  return isNaN(n) ? 0 : n;
}

function buildCOGSShiftMaps_(cfg) {
  const byCode = {};
  const byTime = {};

  for (let i = 0; i < cfg.length; i++) {
    const code = String(cfg[i][0] || "").trim().toUpperCase();
    if (!/^C\d+$/i.test(code)) continue;

    const startMatch = String(cfg[i][2] || "").match(/(\d{2}:\d{2})/);
    const endMatch = String(cfg[i][3] || "").match(/(\d{2}:\d{2})/);
    if (!startMatch || !endMatch) continue;

    const timeKey = startMatch[1] + " - " + endMatch[1];
    let hours = parseNumberCOGS_(cfg[i][5]);

    // Nếu cột số giờ đang trống thì mới fallback sang chênh lệch giờ vào/ra.
    // Bình thường ưu tiên số giờ chuẩn đã cấu hình (vd 08:00-23:00 có thể là 12h, không phải 15h).
    if (!(hours > 0)) {
      hours = tinhSoGio(startMatch[1], endMatch[1]);
    }

    byCode[code] = hours;
    byTime[timeKey] = hours;
  }

  return { byCode, byTime };
}

function getCOGSShiftHours_(cellValue, shiftMaps) {
  const raw = String(cellValue || "").trim();
  if (!raw || raw.toUpperCase() === "OFF") return 0;

  const codeMatch = raw.match(/\b(C\d+)\b/i);
  if (codeMatch) {
    const code = codeMatch[1].toUpperCase();
    if (shiftMaps.byCode[code] !== undefined) {
      return Number(shiftMaps.byCode[code]) || 0;
    }
  }

  const timeMatch = raw.match(/(\d{2}:\d{2})\s*[-–]\s*(\d{2}:\d{2})/);
  if (timeMatch) {
    const timeKey = timeMatch[1] + " - " + timeMatch[2];
    if (shiftMaps.byTime[timeKey] !== undefined) {
      return Number(shiftMaps.byTime[timeKey]) || 0;
    }
    return tinhSoGio(timeMatch[1], timeMatch[2]);
  }

  const onlyCode = raw.toUpperCase();
  if (shiftMaps.byCode[onlyCode] !== undefined) {
    return Number(shiftMaps.byCode[onlyCode]) || 0;
  }

  return 0;
}

function buildCOGSEmployeeMap_(hs, hsCol, daysInMonth) {
  const result = {};
  const teamTrongKeys = ["bep", "tapvu", "bepnuong"];
  const standardPaidDays = Math.max(daysInMonth - 2, 1); // chuẩn 2 OFF/tháng cho lương tháng

  for (let i = hsCol.dataStartRow; i < hs.length; i++) {
    if (!isNhanVienDangHoatDong_(hs[i], hsCol)) continue;
    const maNV = String(hs[i][hsCol.maNV] || "").trim();
    if (!maNV) continue;

    const level = String(hs[i][hsCol.level] || "").trim();
    const chucVu = String(hs[i][hsCol.chucVu] || "").trim();

    const tongLuong =
      toNumberVND(hs[i][hsCol.luongCoBan]) +
      toNumberVND(hs[i][hsCol.phuCap]) +
      toNumberVND(hs[i][hsCol.chuyenCan]) -
      toNumberVND(hs[i][hsCol.bhxh]) -
      toNumberVND(hs[i][hsCol.luongGiu]);

    const roleKey = removeVietnameseMarks(chucVu)
      .toLowerCase()
      .replace(/\s+/g, "");

    const team = teamTrongKeys.some(k => roleKey.includes(k)) ? "Trong" : "Ngoài";
    const loaiLuong = getLuongType(level);

    result[maNV] = {
      maNV,
      chucVu,
      level,
      team,
      loaiLuong,
      donGia: tongLuong,
      chiPhiNgayLuongThang: loaiLuong === "Tháng"
        ? tongLuong / standardPaidDays
        : 0
    };
  }

  return result;
}

function getCOGSWeekLabel_(dateValue) {
  const tz = "Asia/Ho_Chi_Minh";
  const monday = getWeekStartMonday(dateValue);
  if (!monday) return "";
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6, 12, 0, 0, 0);
  return Utilities.formatDate(monday, tz, "dd/MM") + " - " + Utilities.formatDate(sunday, tz, "dd/MM");
}

function getCOGSDateKey_(dateValue) {
  if (!(dateValue instanceof Date) || isNaN(dateValue.getTime())) return "";
  return Utilities.formatDate(dateValue, "Asia/Ho_Chi_Minh", "yyyy-MM-dd");
}

function capNhatCOGSTongHop() {
  const args = arguments;
  return capNhatAnToan_("capNhatCOGSTongHop", "cogs", () => capNhatCOGSTongHopGiuCu_.apply(null, args));
}

function capNhatCOGSTongHopGiuCu_() {
  const ss = SpreadsheetApp.getActive();
  const tz = "Asia/Ho_Chi_Minh";
  const today = new Date();
  const currentYear = Number(Utilities.formatDate(today, tz, "yyyy"));
  const currentMonth = Number(Utilities.formatDate(today, tz, "MM"));
  const todayDay = Number(Utilities.formatDate(today, tz, "dd"));
  const daysInMonth = new Date(currentYear, currentMonth, 0).getDate();

  const hsSheet = ss.getSheetByName("02_HoSoNhanVien");
  const cfgSheet = ss.getSheetByName("09_CauHinhLuong");
  const legacyCogsSheet = null;

  if (!hsSheet || !cfgSheet) {
    thongBaoAnToan_("Thiếu sheet 02_HoSoNhanVien hoặc 09_CauHinhLuong");
    return false;
  }

  const monthStr = String(currentMonth).padStart(2, "0");
  const monthlyScheduleName = "Tổng Hợp Lịch Làm - " + monthStr + "/" + currentYear;
  let monthlyScheduleSheet = ss.getSheetByName(monthlyScheduleName);

  // COGS tháng phải dùng bảng lịch tháng để giữ được các tuần cũ.
  if (!monthlyScheduleSheet) {
    capNhatTongHopLichLam();
    monthlyScheduleSheet = ss.getSheetByName(monthlyScheduleName);
  }

  if (!monthlyScheduleSheet) {
    thongBaoAnToan_("Không tạo/đọc được sheet " + monthlyScheduleName);
    return false;
  }

  const hs = hsSheet.getDataRange().getValues();
  const hsCol = buildHoSoColumnIndexMap(hs);
  const cfg = cfgSheet.getDataRange().getDisplayValues();
  const employeeMap = buildCOGSEmployeeMap_(hs, hsCol, daysInMonth);
  const shiftMaps = buildCOGSShiftMaps_(cfg);

  const monthlyData = monthlyScheduleSheet.getDataRange().getDisplayValues();
  const monthlyHeader = monthlyData[1] || [];
  const dayColMap = {};

  for (let c = 8; c < monthlyHeader.length; c++) {
    const match = String(monthlyHeader[c] || "").trim().match(/^Ngày\s+(\d{1,2})$/i);
    if (match) dayColMap[Number(match[1])] = c;
  }

  const daily = {};
  for (let day = 1; day <= daysInMonth; day++) {
    daily[day] = { trong: 0, ngoai: 0, total: 0 };
  }

  const perEmployeeMonth = {};
  Object.keys(employeeMap).forEach(ma => perEmployeeMonth[ma] = 0);

  for (let r = 2; r < monthlyData.length; r++) {
    const maNV = String(monthlyData[r][0] || "").trim();
    if (!maNV || !employeeMap[maNV]) continue;

    const emp = employeeMap[maNV];

    for (let day = 1; day <= daysInMonth; day++) {
      // COGS thực tế/tháng hiện tại chỉ tính từ ngày 1 đến hôm nay.
      if (day > todayDay) continue;

      const col = dayColMap[day];
      if (col === undefined) continue;

      const shiftCell = String(monthlyData[r][col] || "").trim();
      if (!shiftCell || shiftCell.toUpperCase() === "OFF") continue;

      let cost = 0;

      if (emp.loaiLuong === "Tháng") {
        cost = emp.chiPhiNgayLuongThang;
      } else {
        const hours = getCOGSShiftHours_(shiftCell, shiftMaps);
        cost = hours * emp.donGia;
      }

      cost = Math.round(cost);
      if (!(cost > 0)) continue;

      daily[day].total += cost;
      if (emp.team === "Trong") daily[day].trong += cost;
      else daily[day].ngoai += cost;

      perEmployeeMonth[maNV] = (perEmployeeMonth[maNV] || 0) + cost;
    }
  }

  // ===== Sheet tổng hợp COGS + Doanh thu =====
  let summarySheet = ss.getSheetByName(COGS_TONG_HOP_SHEET);
  if (!summarySheet) {
    summarySheet = batBuocSheetGoc_(ss,COGS_TONG_HOP_SHEET);
  }

  // Giữ lại doanh thu đã nhập theo đúng ngày khi chạy cập nhật lại.
  const revenueByDate = {};
  const oldCostsByDate = {};
  if (summarySheet.getLastRow() >= 4) {
    const oldRows = summarySheet
      .getRange(4, 1, Math.max(summarySheet.getLastRow() - 3, 1), 11)
      .getValues();
    const oldFormulas = summarySheet.getRange(4, 1, oldRows.length, 11).getFormulas();

    for (let i = 0; i < oldRows.length; i++) {
      const d = oldRows[i][0];
      if (!(d instanceof Date) || isNaN(d.getTime())) continue;
      const key = getCOGSDateKey_(d);
      if (!key) continue;
      const revenue = oldRows[i][2];
      if (revenue !== "" && revenue !== null) revenueByDate[key] = oldFormulas[i][2] || revenue;
      oldCostsByDate[key] = oldRows[i].slice(3, 6);
    }
  }

  // Gỡ merge/freeze cũ trước khi dựng lại layout để chạy nhiều lần không lỗi.
  // Không freeze cột ở sheet này vì A1:K1 và A2:K2 là ô hợp nhất.
  // Google Sheets không cho đường freeze cắt ngang một merged range.
  try {
    summarySheet.setFrozenColumns(0);
    SpreadsheetApp.flush();
  } catch (err) {
    Logger.log("Không thể bỏ cố định cột cũ ở COGS Tổng Hợp: " + err);
  }

  summarySheet.getRange("A1:S40").breakApart();
  summarySheet.clear();
  summarySheet.setConditionalFormatRules([]);

  summarySheet.getRange("A1:K1").merge();
  summarySheet.getRange("A1")
    .setValue("COGS NHÂN SỰ & DOANH THU - THÁNG " + monthStr + "/" + currentYear)
    .setBackground("#1F4E78")
    .setFontColor("#FFFFFF")
    .setFontWeight("bold")
    .setHorizontalAlignment("center")
    .setVerticalAlignment("middle");

  summarySheet.getRange("A2:K2").merge();
  summarySheet.getRange("A2")
    .setValue("Chỉ nhập DOANH THU ở cột C. COGS ngày/tuần/tháng tự tính từ lịch làm.")
    .setBackground("#D9EAF7")
    .setFontWeight("bold")
    .setHorizontalAlignment("center");

  const dailyHeaders = [[
    "Ngày",
    "Thứ",
    "Doanh thu (nhập)",
    "COGS Trong",
    "COGS Ngoài",
    "Tổng COGS",
    "COGS %",
    "Target",
    "Mức Target",
    "Chênh lệch",
    "Tuần"
  ]];

  summarySheet.getRange(3, 1, 1, dailyHeaders[0].length).setValues(dailyHeaders);
  summarySheet.getRange(3, 1, 1, dailyHeaders[0].length)
    .setBackground("#2F855A")
    .setFontColor("#FFFFFF")
    .setFontWeight("bold")
    .setHorizontalAlignment("center");

  const thuMap = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
  const dailyRows = [];

  for (let day = 1; day <= daysInMonth; day++) {
    const date = new Date(currentYear, currentMonth - 1, day, 12, 0, 0, 0);
    const key = getCOGSDateKey_(date);
    const revenue = Object.prototype.hasOwnProperty.call(revenueByDate, key)
      ? revenueByDate[key]
      : "";

    const oldCosts = oldCostsByDate[key] || [];
    daily[day].trong = giuGiaTriCu_(daily[day].trong, oldCosts[0]);
    daily[day].ngoai = giuGiaTriCu_(daily[day].ngoai, oldCosts[1]);
    daily[day].total = daily[day].trong + daily[day].ngoai;
    dailyRows.push([
      date,
      thuMap[date.getDay()],
      revenue,
      Math.round(daily[day].trong),
      Math.round(daily[day].ngoai),
      Math.round(daily[day].total),
      "",
      COGS_TARGET_TONG,
      "",
      "",
      getCOGSWeekLabel_(date)
    ]);
  }

  summarySheet.getRange(4, 1, dailyRows.length, dailyHeaders[0].length).setValues(dailyRows);
  setNumberFormatSafe_(summarySheet.getRange(4, 1, dailyRows.length, 1), "dd/MM/yyyy");
  setNumberFormatSafe_(summarySheet.getRange(4, 3, dailyRows.length, 4), "#,##0 [$₫-vi-VN]");
  setNumberFormatSafe_(summarySheet.getRange(4, 7, dailyRows.length, 2), "0.00%");
  setNumberFormatSafe_(summarySheet.getRange(4, 9, dailyRows.length, 2), "#,##0 [$₫-vi-VN]");
  summarySheet.getRange(4, 1, dailyRows.length, dailyHeaders[0].length)
    .setHorizontalAlignment("center")
    .setVerticalAlignment("middle")
    .setBorder(true, true, true, true, true, true);

  // Cột nhập doanh thu nổi bật, ngày tương lai làm nhạt.
  summarySheet.getRange(4, 3, dailyRows.length, 1).setBackground("#FFF2CC").setFontWeight("bold");
  if (todayDay < daysInMonth) {
    summarySheet.getRange(4 + todayDay, 1, daysInMonth - todayDay, dailyHeaders[0].length)
      .setBackground("#F3F4F6")
      .setFontColor("#777777");
    // Giữ cột doanh thu tương lai dễ nhìn nếu cần nhập trước.
    summarySheet.getRange(4 + todayDay, 3, daysInMonth - todayDay, 1)
      .setBackground("#FFF8DC")
      .setFontColor("#777777");
  }

  // Chỉ cố định 3 hàng đầu. Không cố định cột để tránh cắt ngang A1:K1 / A2:K2 đã merge.
  summarySheet.setFrozenRows(3);
  summarySheet.setFrozenColumns(0);
  summarySheet.setColumnWidth(1, 95);
  summarySheet.setColumnWidth(2, 55);
  summarySheet.setColumnWidth(3, 145);
  summarySheet.setColumnWidths(4, 3, 125);
  summarySheet.setColumnWidths(7, 2, 90);
  summarySheet.setColumnWidths(9, 2, 125);
  summarySheet.setColumnWidth(11, 115);

  capNhatTyLeCOGS_();
  Logger.log("Đã cập nhật COGS Ngày/Tuần/Tháng và giữ doanh thu đã nhập.");
  return true;
}

function capNhatTyLeCOGS_() {
  const args = arguments;
  return capNhatAnToan_("capNhatTyLeCOGS_", "cogs", () => capNhatTyLeCOGS_GiuCu_.apply(null, args));
}

function capNhatTyLeCOGS_GiuCu_() {
  const ss = SpreadsheetApp.getActive();
  const sheet = ss.getSheetByName(COGS_TONG_HOP_SHEET);
  if (!sheet || sheet.getLastRow() < 4) return;

  const lastRow = sheet.getLastRow();
  const raw = sheet.getRange(4, 1, lastRow - 3, 11).getValues();
  const validRows = raw.filter(r => r[0] instanceof Date && !isNaN(r[0].getTime()));
  if (!validRows.length) return;

  const metricRows = [];
  const weeklyMap = {};
  let totalRevenue = 0;
  let totalCogs = 0;

  for (let i = 0; i < validRows.length; i++) {
    const row = validRows[i];
    const revenue = Number(row[2]) || 0;
    const total = Number(row[5]) || 0;
    const weekLabel = String(row[10] || "").trim();

    const ratio = revenue > 0 ? total / revenue : "";
    const targetValue = revenue > 0 ? revenue * COGS_TARGET_TONG : "";
    const diff = revenue > 0 ? targetValue - total : "";
    metricRows.push([ratio, COGS_TARGET_TONG, targetValue, diff]);

    totalRevenue += revenue;
    totalCogs += total;

    // Chỉ hiện tuần đã có COGS hoặc có doanh thu, tránh liệt kê tuần tương lai rỗng.
    if (weekLabel && (revenue > 0 || total > 0)) {
      if (!weeklyMap[weekLabel]) {
        const monday = getWeekStartMonday(row[0]);
        const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6, 12, 0, 0, 0);
        weeklyMap[weekLabel] = {
          label: weekLabel,
          from: monday,
          to: sunday,
          revenue: 0,
          cogs: 0
        };
      }
      weeklyMap[weekLabel].revenue += revenue;
      weeklyMap[weekLabel].cogs += total;
    }
  }

  sheet.getRange(4, 7, metricRows.length, 4).setValues(metricRows);
  setNumberFormatSafe_(sheet.getRange(4, 7, metricRows.length, 2), "0.00%");
  setNumberFormatSafe_(sheet.getRange(4, 9, metricRows.length, 2), "#,##0 [$₫-vi-VN]");

  // Ghi màu theo cả vùng thay vì gọi từng ô, giảm hơn 60 lượt dịch vụ/tháng.
  const colors=metricRows.map((row,i)=>{const revenue=Number(validRows[i][2])||0,ratio=row[0];
    return !(revenue>0)||ratio===''?['#FFFFFF','#000000']:ratio>COGS_TARGET_TONG?['#F4CCCC','#9C0006']:ratio>=COGS_TARGET_TONG*0.95?['#FFF2CC','#7F6000']:['#D9EAD3','#274E13'];
  });
  sheet.getRange(4,7,metricRows.length,4).setBackgrounds(colors.map(c=>Array(4).fill(c[0]))).setFontColors(colors.map(c=>Array(4).fill(c[1])));

  // ===== Tổng hợp tuần =====
  sheet.getRange("M1:S10").getMergedRanges().forEach(r=>r.breakApart());
  sheet.getRange("M1:S10").clearContent();
  sheet.getRange("M1:S10").clearFormat();
  sheet.getRange("M1:S1").merge();
  sheet.getRange("M1")
    .setValue("COGS THEO TUẦN")
    .setBackground("#1F4E78")
    .setFontColor("#FFFFFF")
    .setFontWeight("bold")
    .setHorizontalAlignment("center");

  const weekHeaders = [["Tuần", "Từ ngày", "Đến ngày", "Doanh thu", "COGS", "COGS %", "Chênh lệch"]];
  sheet.getRange("M3:S3").setValues(weekHeaders)
    .setBackground("#2F855A")
    .setFontColor("#FFFFFF")
    .setFontWeight("bold")
    .setHorizontalAlignment("center");

  const weeks = Object.values(weeklyMap).sort((a, b) => a.from.getTime() - b.from.getTime());
  const weekRows = weeks.map(w => [
    w.label,
    w.from,
    w.to,
    Math.round(w.revenue),
    Math.round(w.cogs),
    w.revenue > 0 ? w.cogs / w.revenue : "",
    w.revenue > 0 ? Math.round(w.revenue * COGS_TARGET_TONG - w.cogs) : ""
  ]);

  if (weekRows.length) {
    sheet.getRange(4, 13, weekRows.length, 7).setValues(weekRows);
    setNumberFormatSafe_(sheet.getRange(4, 14, weekRows.length, 2), "dd/MM/yyyy");
    setNumberFormatSafe_(sheet.getRange(4, 16, weekRows.length, 2), "#,##0 [$₫-vi-VN]");
    setNumberFormatSafe_(sheet.getRange(4, 18, weekRows.length, 1), "0.00%");
    setNumberFormatSafe_(sheet.getRange(4, 19, weekRows.length, 1), "#,##0 [$₫-vi-VN]");
    sheet.getRange(4, 13, weekRows.length, 7).setBorder(true, true, true, true, true, true);
  }

  // ===== Tổng hợp tháng =====
  sheet.getRange("M12:N18").breakApart().clearContent().clearFormat();
  sheet.getRange("M12:N12").merge();
  sheet.getRange("M12")
    .setValue("COGS THEO THÁNG")
    .setBackground("#1F4E78")
    .setFontColor("#FFFFFF")
    .setFontWeight("bold")
    .setHorizontalAlignment("center");

  const totalRatio = totalRevenue > 0 ? totalCogs / totalRevenue : "";
  const totalDiff = totalRevenue > 0 ? totalRevenue * COGS_TARGET_TONG - totalCogs : "";

  const monthRows = [
    ["Doanh thu tháng", Math.round(totalRevenue)],
    ["COGS tháng", Math.round(totalCogs)],
    ["COGS %", totalRatio],
    ["Target", COGS_TARGET_TONG],
    ["Chênh lệch", totalDiff]
  ];

  sheet.getRange(13, 13, monthRows.length, 2).setValues(monthRows);
  sheet.getRange("M13:M17").setFontWeight("bold").setBackground("#D9EAF7");
  setNumberFormatSafe_(sheet.getRange("N13:N14"), "#,##0 [$₫-vi-VN]");
  setNumberFormatSafe_(sheet.getRange("N15:N16"), "0.00%");
  setNumberFormatSafe_(sheet.getRange("N17"), "#,##0 [$₫-vi-VN]");
  sheet.getRange("M13:N17").setBorder(true, true, true, true, true, true);

  if (totalRatio !== "") {
    if (totalRatio > COGS_TARGET_TONG) {
      sheet.getRange("N15:N17").setBackground("#F4CCCC").setFontColor("#9C0006").setFontWeight("bold");
    } else if (totalRatio >= COGS_TARGET_TONG * 0.95) {
      sheet.getRange("N15:N17").setBackground("#FFF2CC").setFontColor("#7F6000").setFontWeight("bold");
    } else {
      sheet.getRange("N15:N17").setBackground("#D9EAD3").setFontColor("#274E13").setFontWeight("bold");
    }
  }

  sheet.setColumnWidth(13, 120);
  sheet.setColumnWidths(14, 2, 95);
  sheet.setColumnWidths(16, 2, 120);
  sheet.setColumnWidth(18, 90);
  sheet.setColumnWidth(19, 125);


}

function parseScheduleDateHeader(header) {
  if (header instanceof Date && !isNaN(header.getTime())) {
    return new Date(
      header.getFullYear(),
      header.getMonth(),
      header.getDate(),
      12, 0, 0, 0
    );
  }

  const text = String(header || "")
    .replace(/^Ca\s*Làm\s*Việc\s*\[/i, "")
    .replace(/\]$/, "")
    .trim();

  const dateMatch = text.match(/(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{2,4}))?/);

  if (dateMatch) {
    const day = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    const year = dateMatch[3]
      ? Number(dateMatch[3].length === 2 ? `20${dateMatch[3]}` : dateMatch[3])
      : new Date().getFullYear();
    const parsed = new Date(year, month - 1, day, 12, 0, 0, 0);

    if (!isNaN(parsed.getTime())) {
      return parsed;
    }
  }

  return text;
}

function normalizeScheduleDate(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    const p = getLocalDateParts_(value);
    return new Date(`${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}T12:00:00+07:00`);
  }

  const text = String(value || "").trim();
  const match = text.match(/(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{2,4}))?/);

  if (match) {
    const day = Number(match[1]);
    const month = Number(match[2]);
    let year = getLocalDateParts_(new Date()).year;

    if (match[3]) {
      year = Number(match[3].length === 2 ? `20${match[3]}` : match[3]);
    }

    const parsed = new Date(`${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T12:00:00+07:00`);
    if (!isNaN(parsed.getTime())) {
      return parsed;
    }
  }

  return null;
}

function normalizeHeaderKey(text) {
  return removeVietnameseMarks(String(text || ""))
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function findColumnIndexByHeader(headerKeys, candidates, fallbackIndex) {
  const normalizedCandidates = candidates.map(c => normalizeHeaderKey(c));

  for (let i = 0; i < normalizedCandidates.length; i++) {
    const candidate = normalizedCandidates[i];
    const exactIndex = headerKeys.indexOf(candidate);
    if (exactIndex !== -1) return exactIndex;
  }

  for (let c = 0; c < headerKeys.length; c++) {
    const key = headerKeys[c];
    for (let i = 0; i < normalizedCandidates.length; i++) {
      if (key.includes(normalizedCandidates[i])) {
        return c;
      }
    }
  }

  return fallbackIndex;
}

function buildHoSoColumnIndexMap(hsData) {
  let headerRowIndex = 0;
  let headerKeys = (hsData[0] || []).map(normalizeHeaderKey);
  let bestScore = -1;

  const scanRows = Math.min(5, hsData.length);
  for (let r = 0; r < scanRows; r++) {
    const keys = (hsData[r] || []).map(normalizeHeaderKey);
    let score = 0;
    if (keys.includes("manv")) score += 2;
    if (keys.includes("hoten") || keys.includes("ten")) score += 1;
    if (keys.includes("chucvu")) score += 1;
    if (keys.includes("luongcoban") || keys.includes("luongcb")) score += 1;
    if (keys.includes("phucap") || keys.includes("phucapnhao")) score += 1;

    if (score > bestScore) {
      bestScore = score;
      headerRowIndex = r;
      headerKeys = keys;
    }
  }

  const colMap = {
    maNV: findColumnIndexByHeader(headerKeys, ["Mã NV", "Mã nhân viên", "Ma NV"], 0),
    level: findColumnIndexByHeader(headerKeys, ["Level", "Loại", "Loai"], 3),
    hoTen: findColumnIndexByHeader(headerKeys, ["Họ tên", "Tên", "Ho ten"], 2),
    chucVu: findColumnIndexByHeader(headerKeys, ["Chức vụ", "Vai trò", "Chuc vu"], 4),
    trangThai: findColumnIndexByHeader(headerKeys, ["Trạng thái", "Trang thai", "Tình trạng", "Tinh trang", "Status"], 9),
    caMacDinh: findColumnIndexByHeader(headerKeys, ["Ca mặc định", "Ca mac dinh", "Ca"], 7),
    luongCoBan: findColumnIndexByHeader(headerKeys, ["Lương cơ bản", "Lương CB", "Luong co ban"], 12),
    phuCap: findColumnIndexByHeader(headerKeys, ["Phụ cấp", "Phụ cấp nhà ở", "Phu cap", "Phu cap nha o"], 13),
    chuyenCan: findColumnIndexByHeader(headerKeys, ["Chuyên cần", "Chuyen can"], 14),
    bhxh: findColumnIndexByHeader(headerKeys, ["BHXH", "Bảo hiểm", "Bao hiem"], 15),
    luongGiu: findColumnIndexByHeader(headerKeys, ["Lương giữ", "Lương tạm giữ", "Luong giu", "Luong tam giu"], 16),
    gioCongChuan: findColumnIndexByHeader(headerKeys, ["Giờ công chuẩn", "Giờ công", "Gio cong chuan", "Gio cong"], 17)
  };

  colMap.headerRow = headerRowIndex;
  colMap.dataStartRow = headerRowIndex + 1;
  return colMap;
}

/**
 * Nhân viên chỉ được đưa vào các bảng vận hành khi còn hoạt động.
 * - Trống / Đang làm / trạng thái khác không mang nghĩa nghỉ: vẫn tính (tương thích dữ liệu cũ).
 * - Nghỉ, Tạm Nghỉ, Đã nghỉ, Nghỉ việc, Thôi việc, Ngưng hợp tác: loại khỏi hệ thống.
 */
function isNhanVienDangHoatDong_(row, hsCol) {
  if (!row || !hsCol) return false;
  const col = hsCol.trangThai;
  const raw = col !== undefined && col !== null ? String(row[col] || "").trim() : "";
  if (!raw) return true;

  const key = normalizeHeaderKey(raw);
  if (!key) return true;

  const inactiveKeys = [
    "nghi",
    "tamnghi",
    "danghi",
    "nghiviec",
    "thoiviec",
    "ngunghoptac",
    "khongconlam"
  ];

  if (key.includes("nghi")) return false;
  if (inactiveKeys.some(k => key.includes(k))) return false;
  return true;
}

function toNumberVND(value) {
  if (typeof value === "number") return value;

  const text = String(value || "").trim();
  if (!text) return 0;

  // VND thường không có phần thập phân; bỏ mọi ký tự trừ số và dấu âm.
  // Ví dụ: "8.000.000 đ" -> "8000000", "4,000,000" -> "4000000".
  const normalized = text.replace(/[^\d-]/g, "");
  const parsed = Number(normalized);
  return isNaN(parsed) ? 0 : parsed;
}

function getWeekStartMonday(dateValue) {
  const date = new Date(dateValue);
  if (isNaN(date.getTime())) return null;

  const day = date.getDay();
  const diffToMonday = day === 0 ? -6 : (1 - day);
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate() + diffToMonday);
  monday.setHours(0, 0, 0, 0);
  return monday;
}

function buildWeekKey(dateValue) {
  const monday = getWeekStartMonday(dateValue);
  if (!monday) return "";
  const y = monday.getFullYear();
  const m = String(monday.getMonth() + 1).padStart(2, "0");
  const d = String(monday.getDate()).padStart(2, "0");
  return `WEEK|${y}-${m}-${d}`;
}

function removeVietnameseMarks(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");
}

function normalizeHumanName(text) {
  return removeVietnameseMarks(text)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .trim();
}

function parsePunchDateTime(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return value;
  }

  const text = String(value || "").trim();
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/);
  if (!match) return null;

  return new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6])
  );
}

function capNhatTongCongThang() {
  const args = arguments;
  return capNhatAnToan_("capNhatTongCongThang", "attendance", () => capNhatTongCongThangGiuCu_.apply(null, args));
}

function capNhatTongCongThangGiuCu_() {
  return tongHopCongTheoID_();
}

function taoDangKyLich() {
  const args = arguments;
  return capNhatAnToan_("taoDangKyLich", "", () => taoDangKyLichGiuCu_.apply(null, args));
}

function taoDangKyLichGiuCu_() {
  const result = taoDangKyLichTheoChuKy_(getCurrentRegistrationWindow_(new Date()), false);
  return result;
}

function taoDangKyLichTheoChuKy_(window, silent) {
  const args = arguments;
  return capNhatAnToan_("taoDangKyLichTheoChuKy_", "registration", () => taoDangKyLichTheoChuKy_GiuCu_.apply(null, args));
}

function taoDangKyLichTheoChuKy_GiuCu_(window, silent) {
  const ss = SpreadsheetApp.getActive();
  const dkSheet = ss.getSheetByName("03_DangKyLich");
  const hsSheet = ss.getSheetByName("02_HoSoNhanVien");

  let formSheet = ss.getSheetByName("Đăng kí lịch") ||
                  ss.getSheetByName("Đăng ký lịch") ||
                  ss.getSheetByName("Form_Responses") ||
                  ss.getSheetByName("Form Responses") ||
                  ss.getSheetByName("FormResponses");

  if (!formSheet) {
    const sheets = ss.getSheets();
    for (const s of sheets) {
      const name = s.getName();
      if (/^(LS_FORM_|__GIU_CU_)/.test(name)) continue;
      if (/form/i.test(name)) {
        formSheet = s;
        break;
      }
      try {
        const headerRow = s.getRange(1, 1, 1, Math.min(10, s.getLastColumn())).getDisplayValues()[0].join(" ").toLowerCase();
        if (headerRow.includes("timestamp") || headerRow.includes("dấu thời gian") || headerRow.includes("form_responses")) {
          formSheet = s;
          break;
        }
      } catch (e) {}
    }
  }

  if (!formSheet) {
    const msg = 'Không tìm thấy sheet phản hồi Form (ví dụ "Đăng kí lịch").';
    if (!silent) thongBaoAnToan_(msg);
    return { ok: false, message: msg, formRows: 0, outputRows: 0, weekKey: "" };
  }

  if (!dkSheet || !hsSheet) {
    const msg = 'Thiếu sheet "03_DangKyLich" hoặc "02_HoSoNhanVien".';
    if (!silent) thongBaoAnToan_(msg);
    return { ok: false, message: msg, formRows: 0, outputRows: 0, weekKey: "" };
  }

  const formData = formSheet.getDataRange().getValues();
  const hsData = hsSheet.getDataRange().getValues();
  const hsCol = buildHoSoColumnIndexMap(hsData);

  if (formData.length <= 1 && !ss.getSheets().some(s => s.getName().startsWith("LS_FORM_" + formSheet.getSheetId() + "_"))) {
    const msg = "Sheet Form chưa có phản hồi.";
    if (!silent) thongBaoAnToan_(msg);
    return { ok: false, message: msg, formRows: 0, outputRows: 0, weekKey: "" };
  }

  // Map tên -> mã NV để không phải quét hồ sơ lặp lại.
  const employeeCodeByName = {};
  for (let k = hsCol.dataStartRow; k < hsData.length; k++) {
    if (!isNhanVienDangHoatDong_(hsData[k], hsCol)) continue;
    const maNV = String(hsData[k][hsCol.maNV] || "").trim();
    const name = String(hsData[k][hsCol.hoTen] || "").trim();
    if (!maNV || !name) continue;
    const key=normalizeHumanName(name);
    employeeCodeByName[key]=Object.prototype.hasOwnProperty.call(employeeCodeByName,key)?null:maNV;
  }

  const filteredFormRows = thuThapPhanHoiTheoChuKy_(ss, formSheet, window);

  // Ẩn dữ liệu form cũ theo Timestamp nhưng không xóa.
  anDangKyFormCu_(formSheet, window);

  if (!filteredFormRows.length) {
    const msg =
      "Không có đăng ký trong chu kỳ " +
      formatDateTimeVN_(window.start) + " → " + formatDateTimeVN_(window.end) + ".";
    if (!silent) thongBaoAnToan_(msg);
    return { ok: false, message: msg, formRows: 0, outputRows: 0, weekKey: "" };
  }

  // Giữ đúng thứ tự thời gian; nếu một NV gửi lại form thì dòng mới hơn nằm sau và sẽ ghi đè lịch cũ ở bước tạo lịch.
  filteredFormRows.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());

  const output = [];
  const weekKeySet = new Set();

  for (const item of filteredFormRows) {
    const row = item.row;
    const timestamp = item.timestamp;
    const hoTen = String(row[item.nameCol] || "").trim();
    const chucVu = String(row[item.roleCol] || "").trim();
    const maNV = employeeCodeByName[normalizeHumanName(hoTen)] || "";
    // NV nghỉ/tạm nghỉ hoặc không còn trong hồ sơ hoạt động: bỏ qua toàn bộ phản hồi.
    if (!maNV) continue;

    for (let j = 0; j < row.length; j++) {
      const ngay = ngayDangKyDungTuan_(item.headers[j], timestamp, window.allowNextWeek);
      if (!ngay || (window.minimumWeek && buildWeekKey(ngay)<window.minimumWeek)) continue;
      const caDangKy = String(row[j] || "").trim();
      if (!caDangKy) continue;

      const weekKey = buildWeekKey(ngay);
      if (!weekKey) continue;

      weekKeySet.add(weekKey);
      output.push([
        timestamp,
        maNV,
        hoTen,
        chucVu,
        ngay,
        caDangKy,
        "Đã duyệt",
        weekKey
      ]);
    }
  }

  if (!output.length) {
    const msg = "Có phản hồi Form trong chu kỳ nhưng không tìm thấy ca/ngày đăng ký hợp lệ.";
    if (!silent) thongBaoAnToan_(msg);
    return { ok: false, message: msg, formRows: filteredFormRows.length, outputRows: 0, weekKey: "" };
  }

  // Nếu form có nhiều nhóm ngày, lấy tuần lịch mới nhất. Chủ Nhật vẫn cùng WEEK key với T2 trước đó.
  const latestWeekKey = Array.from(weekKeySet).sort().pop();
  const weeklyOutput = output.filter(r => String(r[7] || "") === latestWeekKey)
    .sort((a, b) => b[0].getTime() - a[0].getTime()); // Với khóa mới, ưu tiên phản hồi mới nhất.

  if (!weeklyOutput.length) {
    const msg = "Không có dữ liệu tuần lịch hợp lệ để ghi.";
    if (!silent) thongBaoAnToan_(msg);
    return { ok: false, message: msg, formRows: filteredFormRows.length, outputRows: 0, weekKey: latestWeekKey || "" };
  }

  // GIỮ TUẦN CŨ, KHÔNG XÓA. Chỉ thay dữ liệu của đúng tuần đang import để manual rerun không nhân đôi.
  const existingRows = [];
  if (dkSheet.getLastRow() > 1) {
    const oldData = dkSheet.getRange(2, 1, dkSheet.getLastRow() - 1, Math.max(8, dkSheet.getLastColumn())).getValues();
    for (let i = 0; i < oldData.length; i++) {
      const oldRow = oldData[i].slice(0, 8);
      const hasData = oldRow.some(v => String(v || "").trim() !== "");
      if (!hasData) continue;
      // Giữ đăng ký và trạng thái đã duyệt; chỉ bổ sung khóa còn thiếu.
      existingRows.push(oldRow);
    }
  }

  const registrationKey = row => String(row[1] || "").trim() + "|" +
    getCOGSDateKey_(normalizeScheduleDate(row[4])) + "|" + String(row[7] || "").trim() + "|" + String(row[0] instanceof Date ? row[0].getTime() : row[0] || "");
  const finalRows = existingRows.slice();
  const knownRegistrations = new Set(existingRows.map(registrationKey));
  weeklyOutput.forEach(row => {
    const key = registrationKey(row);
    if (!knownRegistrations.has(key)) { finalRows.push(row); knownRegistrations.add(key); }
  });

  if(JSON.stringify(existingRows)!==JSON.stringify(finalRows)){
    const end=dkSheet.getLastRow();
    if(dkSheet.getMaxRows()<finalRows.length+1)dkSheet.insertRowsAfter(dkSheet.getMaxRows(),finalRows.length+1-dkSheet.getMaxRows());
    if(end>1)dkSheet.getRange(2,1,end-1,8).clearContent();
    dkSheet.getRange(2,1,finalRows.length,8).setValues(finalRows);
  }

  // Hiện tuần mới, ẩn toàn bộ tuần cũ. Không xóa dữ liệu cũ.
  if (dkSheet.getLastRow() > 1) {
    dkSheet.showRows(2, dkSheet.getLastRow() - 1);
  }
  for (let i = 0; i < finalRows.length; i++) {
    const rowWeekKey = String(finalRows[i][7] || "").trim();
    if (rowWeekKey && rowWeekKey !== latestWeekKey) {
      dkSheet.hideRows(i + 2);
    }
  }

  const msg =
    "Đã lấy " + filteredFormRows.length + " phản hồi Form trong chu kỳ Timestamp và tạo " +
    weeklyOutput.length + " dòng đăng ký cho " + latestWeekKey +
    ". Dữ liệu tuần cũ vẫn được giữ và đã ẩn.";
  Logger.log(msg);
  if (!silent) thongBaoAnToan_(msg);

  return {
    ok: true,
    message: msg,
    formRows: filteredFormRows.length,
    outputRows: weeklyOutput.length,
    weekKey: latestWeekKey
  };
}

function duyetLich() {
  const args = arguments;
  return capNhatAnToan_("duyetLich", "", () => duyetLichGiuCu_.apply(null, args));
}

function duyetLichGiuCu_() {
  updateLichLam();
}

function taoLichLam() {
  const args = arguments;
  return capNhatAnToan_("taoLichLam", "schedule", () => taoLichLamGiuCu_.apply(null, args));
}

function danhSachMaNVHoatDong_() {
  const ss = SpreadsheetApp.getActive();
  const hsSheet = ss.getSheetByName("02_HoSoNhanVien");
  const active = new Set();
  if (!hsSheet) return active;
  const hsData = hsSheet.getDataRange().getValues();
  if (!hsData || hsData.length <= 1) return active;
  const hsCol = buildHoSoColumnIndexMap(hsData);
  for (let i = hsCol.dataStartRow; i < hsData.length; i++) {
    if (!isNhanVienDangHoatDong_(hsData[i], hsCol)) continue;
    const maNV = String(hsData[i][hsCol.maNV] || "").trim();
    const hoTen = String(hsData[i][hsCol.hoTen] || "").trim();
    if (maNV && hoTen) active.add(maNV);
  }
  return active;
}

function danhSachMaNVNghi_() {
  const ss = SpreadsheetApp.getActive();
  const hsSheet = ss.getSheetByName("02_HoSoNhanVien");
  const inactive = new Set();
  if (!hsSheet) return inactive;
  const hsData = hsSheet.getDataRange().getValues();
  if (!hsData || hsData.length <= 1) return inactive;
  const hsCol = buildHoSoColumnIndexMap(hsData);
  for (let i = hsCol.dataStartRow; i < hsData.length; i++) {
    const maNV = String(hsData[i][hsCol.maNV] || "").trim();
    const hoTen = String(hsData[i][hsCol.hoTen] || "").trim();
    if (maNV && (!isNhanVienDangHoatDong_(hsData[i], hsCol) || !hoTen)) inactive.add(maNV);
  }
  return inactive;
}

function donDongNgoaiHoSoLichLam_(lichSheet, hsSheet) {
  if (!lichSheet || !hsSheet) return 0;
  const hsData = hsSheet.getDataRange().getValues();
  if (!hsData || hsData.length <= 1) return 0;
  const hsCol = buildHoSoColumnIndexMap(hsData);
  const activeIds = new Set();
  for (let i = hsCol.dataStartRow; i < hsData.length; i++) {
    if (!isNhanVienDangHoatDong_(hsData[i], hsCol)) continue;
    const maNV = String(hsData[i][hsCol.maNV] || "").trim();
    const hoTen = String(hsData[i][hsCol.hoTen] || "").trim();
    if (maNV && hoTen) activeIds.add(maNV);
  }
  // An toàn: không xóa sạch 04_LichLam nếu 02_HoSoNhanVien không có nhân viên hoạt động nào.
  if (!activeIds.size) return 0;
  const lichData = lichSheet.getDataRange().getValues();
  if (lichData.length <= 2) return 0;
  const lastCol = Math.max(lichSheet.getLastColumn(), (lichData[1] || []).length, 1);
  const body = lichData.slice(2);
  const kept = body.filter(row => {
    const id = String(row[0] || "").trim();
    return Boolean(id && activeIds.has(id));
  });
  if (kept.length === body.length) return 0;
  lichSheet.getRange(3, 1, Math.max(lichSheet.getLastRow() - 2, 1), lastCol).clearContent().clearFormat();
  if (kept.length) {
    const normalized = kept.map(row => {
      const out = row.slice(0, lastCol);
      while (out.length < lastCol) out.push("");
      return out;
    });
    lichSheet.getRange(3, 1, normalized.length, lastCol).setValues(normalized);
  }
  return body.length - kept.length;
}

function taoLichLamGiuCu_(uuTienDangKyMoi) {

  initializeShiftTimeMap(); // Khởi tạo globalShiftTimeMap

  const ss = SpreadsheetApp.getActive();

  const dkSheet = ss.getSheetByName("03_DangKyLich");
  const lichSheet = ss.getSheetByName("04_LichLam");
  const hsSheet = ss.getSheetByName("02_HoSoNhanVien");
  const dmSheet = ss.getSheetByName("08_DanhMuc");
  const configSheet = ss.getSheetByName("09_CauHinhLuong");

  const savedSchedule = lichSheet.getDataRange().getValues();
  const savedShifts = new Map();
  for (let r = 2; r < savedSchedule.length; r++) {
    const id = String(savedSchedule[r][0] || "").trim();
    if (!id) continue;
    for (let c = 3; c < (savedSchedule[1] || []).length; c++) {
      const date = normalizeScheduleDate(savedSchedule[1][c]);
      if (date && savedSchedule[r][c] !== "") savedShifts.set(id + "|" + getCOGSDateKey_(date), savedSchedule[r][c]);
    }
  }
  const data = dkSheet.getDataRange().getValues();
  const hsData = hsSheet.getDataRange().getValues();
  const dmData = dmSheet.getDataRange().getValues();
  const configData = configSheet.getDataRange().getDisplayValues();
  const hsCol = buildHoSoColumnIndexMap(hsData);

  if (data.length <= 1) {
    donDongNgoaiHoSoLichLam_(lichSheet, hsSheet);
    Logger.log("Không có dữ liệu");
    return;
  }

  const rawRows = data.slice(1);
  const weekKeys = rawRows
    .map(r => String(r[7] || "").trim())
    .filter(k => /^WEEK\|\d{4}-\d{2}-\d{2}$/.test(k));

  const activeWeekKey = weekKeys.length ? weekKeys.sort().pop() : "";
  const workingRows = (activeWeekKey
    ? rawRows.filter(r => String(r[7] || "").trim() === activeWeekKey)
    : rawRows).sort((a,b)=>Number(parseFormTimestamp_(a[0])||0)-Number(parseFormTimestamp_(b[0])||0));

  if (!workingRows.length) {
    donDongNgoaiHoSoLichLam_(lichSheet, hsSheet);
    Logger.log("Không có dữ liệu lịch trong tuần đang hoạt động");
    return;
  }

  const roleDefaultShift = {};
  for (let i = 1; i < dmData.length; i++) {
    const role = String(dmData[i][0]).trim();
    const shift = String(dmData[i][3]).trim();
    if (role) {
      roleDefaultShift[role] = shift;
    }
  }

  const employeeDefaultShift = {};
  const employeeInfo = {};
  const employeeNameToCodes = {};

  for (let i = 0; i < configData.length; i++) {
    const maCa = String(configData[i][0] || "").trim();
    if (!maCa || maCa.toUpperCase() === "OFF") continue;

    const gioVao = String(configData[i][2] || "").trim();
    const gioRa = String(configData[i][3] || "").trim();

    if (!gioVao || !gioRa) continue;

    const vao = gioVao.substring(0, 5);
    const ra = gioRa.substring(0, 5);

    const khungGio = `${vao} - ${ra}`;

    globalShiftTimeMap[maCa] = khungGio;
  }

  for (let i = hsCol.dataStartRow; i < hsData.length; i++) {

    if (!isNhanVienDangHoatDong_(hsData[i], hsCol)) continue;
    const maNV = String(hsData[i][hsCol.maNV] || "").trim();
    const hoTen = String(hsData[i][hsCol.hoTen] || "").trim();
    if (!maNV || !hoTen) continue;

    const chucVu = String(hsData[i][hsCol.chucVu] || "").trim();
    const caMacDinh = String(hsData[i][hsCol.caMacDinh] || "").trim();

    employeeInfo[maNV] = { maNV, hoTen, chucVu };
    employeeDefaultShift[maNV] =
      caMacDinh || roleDefaultShift[chucVu] || "";

    const normalizedName = hoTen.replace(/\s+/g, " ").trim().toUpperCase();
    if (!employeeNameToCodes[normalizedName]) {
      employeeNameToCodes[normalizedName] = [];
    }
    employeeNameToCodes[normalizedName].push(maNV);
  }

  // Chỉ dựng lại khi đã có nhân viên và ngày hợp lệ; nếu chỉ thiếu ngày hợp lệ vẫn dọn NV mồ côi.
  if (!Object.keys(employeeInfo).length) return;
  if (!workingRows.some(r => normalizeScheduleDate(r[4]))) {
    donDongNgoaiHoSoLichLam_(lichSheet, hsSheet);
    return;
  }
  if (lichSheet.getLastRow() > 1) {
    lichSheet.getRange(
  3,
  1,
  Math.max(lichSheet.getLastRow() - 2, 1),
  lichSheet.getLastColumn()
).clearContent().clearFormat();
  }

    const thuMap = [
  "Chủ Nhật",
  "Thứ 2",
  "Thứ 3",
  "Thứ 4",
  "Thứ 5",
  "Thứ 6",
  "Thứ 7"
];

  // Lấy danh sách ngày từ Sheet 3
  const ngaySet = new Set();
  const danhSachNgayRaw = [];

  for (let i = 0; i < workingRows.length; i++) {
    const ngayValue = workingRows[i][4];
    const ngayDate = normalizeScheduleDate(ngayValue);

    if (ngayDate && !isNaN(ngayDate.getTime())) {
      const ngayKey = ngayDate.getTime();
      if (!ngaySet.has(ngayKey)) {
        ngaySet.add(ngayKey);
        danhSachNgayRaw.push(ngayDate);
      }
    }
  }

  danhSachNgayRaw.sort((a, b) => a.getTime() - b.getTime());

  const danhSachNgay = danhSachNgayRaw.map(d => {
    return `${thuMap[d.getDay()]} ${Utilities.formatDate(
      d,
      "Asia/Ho_Chi_Minh",
      "dd/MM/yyyy"
    )}`;
  });

  // Header
  const header = ["Mã NV", "Họ tên", "Chức vụ", ...danhSachNgay];

lichSheet.getRange(2, 1, 1, header.length).setValues([header]);

  const regMap = {};

  for (let i = 0; i < workingRows.length; i++) {
    const maNV = String(workingRows[i][1] || "").trim();
    const hoTen = String(workingRows[i][2] || "").trim();
    const trangThai = String(workingRows[i][6]).trim();
    const ngayValue = workingRows[i][4];
    const ngayDate = normalizeScheduleDate(ngayValue);
    const ca = String(workingRows[i][5]).trim();

    if (!ngayDate || !ca) continue;

    const normalizedName = hoTen.replace(/\s+/g, " ").trim().toUpperCase();
    const nameCodes = employeeNameToCodes[normalizedName] || [];
    const regKey = maNV || (nameCodes.length === 1 ? nameCodes[0] : "");

    if (!regKey) continue;

    const ngayText = `${thuMap[ngayDate.getDay()]} ${Utilities.formatDate(
      ngayDate,
      "Asia/Ho_Chi_Minh",
      "dd/MM/yyyy"
    )}`;

    const key = `${regKey}|${ngayText}`;
    regMap[key] = { ca, trangThai };
  }

  const output = [];

  Object.keys(employeeInfo).forEach(maNV => {

    const nv = employeeInfo[maNV];

      

    const defaultShift = employeeDefaultShift[maNV] || "";
    const row = [nv.maNV, nv.hoTen, nv.chucVu];

    danhSachNgay.forEach(ngay => {

      const reg = regMap[`${maNV}|${ngay}`] || null;
      const regByName = reg || regMap[`${nv.hoTen.replace(/\s+/g, " ").trim().toUpperCase()}|${ngay}`];
      const activeReg = regByName || reg;

      let ca = "";

      if (activeReg) {
        const caValue = String(activeReg.ca).trim();
        if (caValue.toUpperCase() === "OFF") {

  ca = "OFF";

} else if (activeReg.trangThai === "Đã duyệt") {

  ca = globalShiftTimeMap[caValue] || caValue;

} else if (activeReg.trangThai === "Chờ duyệt") {

  ca = globalShiftTimeMap[defaultShift] || defaultShift;

    }
  }

  const savedDate = normalizeScheduleDate(ngay);
  const savedKey = maNV + "|" + (savedDate ? getCOGSDateKey_(savedDate) : "");
  // Nút cập nhật giữ ca đã có, kể cả OFF và ca sửa tay.
  row.push(uuTienDangKyMoi && activeReg ? ca : savedShifts.has(savedKey) ? savedShifts.get(savedKey) : ca);
});

    output.push(row);
  });

if (!output.length) {
  Logger.log("Không có lịch để tạo");
  return;
}

  lichSheet.getRange(
  3,
  1,
  output.length,
  output[0].length
).setValues(output);

const range = lichSheet.getRange(
  2,
  1,
  output.length + 1,
  output[0].length
);

range
  .setHorizontalAlignment("center")
  .setVerticalAlignment("middle");

  // Tô màu


  for (let r = 0; r < output.length; r++) {
  for (let c = 3; c < output[r].length; c++) {

  toMauO(
    lichSheet,
    r + 3,
    c + 1,
    output[r][c]
  );

  }
}

  Logger.log(
  `Đã tạo ${output.length} lịch làm`
);


  capNhatMuiTenNgay();
  return {ok: true, outputRows: output.length, weekKey: activeWeekKey};
}

function updateLichLam() {
  const args = arguments;
  return capNhatAnToan_("updateLichLam", "", () => updateLichLamGiuCu_.apply(null, args));
}

function updateLichLamGiuCu_() {
  return napDangKyMoiVaTaoLich_();
}

const shiftColors = {
    "08:00 - 17:00": "#D9EAD3",
    "14:00 - 23:00": "#D9EAF7",
    "17:00 - 23:00": "#FFF2CC",
    "18:00 - 23:00": "#FCE5CD",
    "08:00 - 23:00": "#EADCF8",
    "11:00 - 23:00": "#F4CCCC",
    "11:00 - 20:00": "#D0E0E3",
    "10:00 - 22:00": "#beef82",
    "OFF": "#ff0000"
  };

function normalizeShiftValue(value) {
  let key = String(value || "").trim();
  if (!key) return "";

  // OFF luôn trả về OFF
  if (key.toUpperCase() === "OFF") return "OFF";
  
  // Dạng mới cũ tương thích: C1 + 08:00-17:00 hoặc C1 08:00-17:00
  const plusMatch = key.match(/^(C\d+)\s*\+\s*(\d{2}:\d{2})\s*[-–]\s*(\d{2}:\d{2})$/i);
  if (plusMatch) {
    return `${plusMatch[2]} - ${plusMatch[3]}`;
  }

  // Dạng cũ nhưng gộp 1 dòng: C1 08:00-17:00
  const compactMatch = key.match(/^(C\d+)\s*(\d{2}:\d{2})\s*[-–]\s*(\d{2}:\d{2})$/i);
  if (compactMatch) {
    return `${compactMatch[2]} - ${compactMatch[3]}`;
  }

  // Chuẩn hóa khoảng thời gian dạng HH:MM-HH:MM hoặc HH:MM - HH:MM
  const timeMatch = key.match(/(\d{2}:\d{2})\s*[-–]\s*(\d{2}:\d{2})/);
  if (timeMatch) {
    return `${timeMatch[1]} - ${timeMatch[2]}`;
  }

  // Nếu giá trị chứa mã ca và khung giờ, trích khoảng thời gian
  const codeAndTimeMatch = key.match(/([^\s]+)\s+(\d{2}:\d{2})\s*[-–]\s*(\d{2}:\d{2})/);
  if (codeAndTimeMatch) {
    return `${codeAndTimeMatch[2]} - ${codeAndTimeMatch[3]}`;
  }

  // Nếu chỉ là mã ca, thử ánh xạ sang khung giờ
  const codeKey = key.toUpperCase();
  if (globalShiftTimeMap[codeKey]) {
    return globalShiftTimeMap[codeKey];
  }

  // Nếu mã ca kèm mã ca khác dạng C2/C3, thử tách ký tự đầu
  const onlyCodeMatch = key.match(/^([A-Za-z0-9]+)$/);
  if (onlyCodeMatch) {
    const code = onlyCodeMatch[1].toUpperCase();
    if (globalShiftTimeMap[code]) {
      return globalShiftTimeMap[code];
    }
  }

  return key;
}

function toMauO(sheet, row, col, value) {
  let colorKey = normalizeShiftValue(value);

  // Chuyển đổi sang chữ hoa để so sánh thống nhất với OFF
  if (colorKey.toUpperCase() === "OFF") {
    colorKey = "OFF";
  }

  sheet.getRange(row, col).setBackground(
    shiftColors[colorKey] || "#FFFFFF"
  );
}

function capNhatMuiTenNgay() {
  const args = arguments;
  return capNhatAnToan_("capNhatMuiTenNgay", "schedule", () => capNhatMuiTenNgayGiuCu_.apply(null, args));
}

function capNhatMuiTenNgayGiuCu_() {

  const sh = SpreadsheetApp
    .getActive()
    .getSheetByName("04_LichLam");

  const homNay = Utilities.formatDate(
    new Date(),
    "Asia/Ho_Chi_Minh",
    "dd/MM"
  );

  // Xóa mũi tên cũ
  sh.getRange("D1:J1").clearContent();

  const headers =
    sh.getRange("D2:J2")
      .getDisplayValues()[0];

  for (let i = 0; i < headers.length; i++) {

    const match =
      headers[i].match(/\d{2}\/\d{2}/);

    if (
      match &&
      match[0] === homNay
    ) {

      sh.getRange(
        1,
        i + 4
      ).setValue("⬇");

      break;
    }
  }
}

// Giữ tên hàm để nút/trigger cũ không lỗi; không còn dùng sheet 07.
function capNhatCaHomNay() { return true; }
function capNhatCaHomNayGiuCu_() { return true; }

function danhDauNgayHomNay() {
  const args = arguments;
  return capNhatAnToan_("danhDauNgayHomNay", "schedule", () => danhDauNgayHomNayGiuCu_.apply(null, args));
}

function danhDauNgayHomNayGiuCu_() {

  const sh = SpreadsheetApp
    .getActiveSpreadsheet()
    .getSheetByName("04_LichLam");

  const today = Utilities.formatDate(
    new Date(),
    "Asia/Ho_Chi_Minh",
    "dd/MM"
  );

  const headers = sh
    .getRange("D2:J2")
    .getValues()[0];

  sh.getRange("D1:J1").clearContent();

  for (let i = 0; i < headers.length; i++) {

    const ngayHeader =
      Utilities.formatDate(
        new Date(headers[i]),
        "Asia/Ho_Chi_Minh",
        "dd/MM"
      );

    if (ngayHeader === today) {

      sh.getRange(1, i + 4)
        .setValue("⬇");

      break;
    }
  }
}

// =====================
// Hàm tính giờ
// =====================

function tinhSoGio(start, end) {

  const a =
    start.match(/(\d+):(\d+)/);

  const b =
    end.match(/(\d+):(\d+)/);

  if (!a || !b) return 0;

  let s =
    Number(a[1]) +
    Number(a[2]) / 60;

  let e =
    Number(b[1]) +
    Number(b[2]) / 60;

  let diff = e - s;

  if (diff < 0)
    diff += 24;

  return diff;

}

let globalShiftTimeMap = {};

function initializeShiftTimeMap() {
  const ss = SpreadsheetApp.getActive();
  const configSheet = ss.getSheetByName("09_CauHinhLuong");
  if (!configSheet) {
    Logger.log("Sheet '09_CauHinhLuong' not found.");
    return;
  }
  const configData = configSheet.getDataRange().getDisplayValues();

  // Clear previous map data
  globalShiftTimeMap = {};

  for (let i = 0; i < configData.length; i++) {
    const maCa = String(configData[i][0] || "").trim();
    if (!maCa || maCa.toUpperCase() === "OFF") continue;

    const gioVao = String(configData[i][2] || "").trim();
    const gioRa = String(configData[i][3] || "").trim();

    if (!gioVao || !gioRa) continue;

    const vao = gioVao.substring(0, 5);
    const ra = gioRa.substring(0, 5);

    const khungGio = `${vao} - ${ra}`;

    globalShiftTimeMap[maCa] = khungGio;
  }
}

function taoChamCong() {
  const args = arguments;
  return capNhatAnToan_("taoChamCong", "", () => taoChamCongGiuCu_.apply(null, args));
}

function taoChamCongGiuCu_() {
  initializeShiftTimeMap();
  // Import latest form responses into Sheet '03_DangKyLich' before generating schedule
  try {
    taoDangKyLich();
  } catch (err) {
    Logger.log('Warning: taoDangKyLich failed: ' + err);
  }

  taoLichLam();
  return capNhatCaHomNay();
}

function taoChamCongMenu() {
  const args = arguments;
  return capNhatAnToan_("taoChamCongMenu", "", () => taoChamCongMenuGiuCu_.apply(null, args));
}

function taoChamCongMenuGiuCu_() {
  return taoChamCong();
}

// =====================
// Tính COGS theo tháng (từ 1/tháng đến hôm nay)
// =====================

function capNhatCOGSTheoThang() {
  const args = arguments;
  return capNhatAnToan_("capNhatCOGSTheoThang", "", () => capNhatCOGSTheoThangGiuCu_.apply(null, args));
}

function capNhatCOGSTheoThangGiuCu_() {
  return capNhatCOGSTongHop();
}

// =====================
// Helper: Xác định loại lương (Tháng hay Giờ)
// =====================

function getLuongType(level) {
  const monthlyLevels = ["FT", "OL"];
  const hourlyLevels = ["PT", "PT1", "PT2", "PT3", "PT4", "TC"];
  
  level = String(level || "").trim().toUpperCase();
  
  if (monthlyLevels.includes(level)) {
    return "Tháng";
  }
  
  if (hourlyLevels.includes(level)) {
    return "Giờ";
  }
  
  // Mặc định: tháng
  return "Tháng";
}

// =====================
// Cập nhật Chi Phí Nhân Sự 1 Tháng
// =====================

// Tương thích nút/trigger cũ: không còn cập nhật bảng chi phí riêng.
function capNhatChiPhiNhanSu() { Logger.log("Đã bỏ bảng chi phí riêng; dùng 12_COGS_TongHop."); return true; }
function capNhatMauChiPhiNhanSu() { return true; }

function capNhatTongHopLichLam() {
  const args = arguments;
  return capNhatAnToan_("capNhatTongHopLichLam", "monthly", () => capNhatTongHopLichLamGiuCu_.apply(null, args));
}

function capNhatTongHopLichLamGiuCu_() {
  const ss = SpreadsheetApp.getActive();
  const KEEP_MANUAL_MONTHLY_ENTRIES = true;

  function toNumberHours(value) {
    if (typeof value === "number") return value;
    const text = String(value || "").trim();
    if (!text) return 0;
    const normalized = text.replace(/\./g, "").replace(",", ".").replace(/[^\d.-]/g, "");
    const parsed = Number(normalized);
    return isNaN(parsed) ? 0 : parsed;
  }

  function getShiftHoursFromCell(cellValue) {
    const normalized = normalizeShiftValue(cellValue);
    const match = String(normalized || "").match(/^(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})$/);
    if (!match) return 0;
    return tinhSoGio(match[1], match[2]);
  }
  
  // ========================
  // Tạo tên sheet theo tháng/năm
  // ========================
  const today = new Date();
  const monthStr = Utilities.formatDate(today, "Asia/Ho_Chi_Minh", "MM");
  const yearStr = Utilities.formatDate(today, "Asia/Ho_Chi_Minh", "yyyy");
  const sheetName = "Tổng Hợp Lịch Làm - " + monthStr + "/" + yearStr;
  
  let sheet = ss.getSheetByName(sheetName);
  
  if (!sheet) {
    sheet = ss.insertSheet(sheetName); // Bảng tổng hợp tháng mới; giữ các tháng cũ.
  }
  
  if(sheet.getMaxColumns()<39)sheet.insertColumnsAfter(sheet.getMaxColumns(),39-sheet.getMaxColumns());
  const hsSheet = ss.getSheetByName("02_HoSoNhanVien");
  const lichSheet = ss.getSheetByName("04_LichLam");
  const cfgSheet = ss.getSheetByName("09_CauHinhLuong");
  
  if (!hsSheet || !lichSheet) {
    thongBaoAnToan_("Thiếu sheet 02_HoSoNhanVien hoặc 04_LichLam");
    return;
  }
  
  const hs = hsSheet.getDataRange().getValues();
  const lich = lichSheet.getDataRange().getDisplayValues();
  const cfg = cfgSheet ? cfgSheet.getDataRange().getDisplayValues() : [];
  const hsCol = buildHoSoColumnIndexMap(hs);

  // Lưu snapshot lịch đang có trên sheet tổng hợp để giữ dữ liệu nhập tay sau khi cập nhật
  const existingMonthlyMap = {};
  if (sheet.getLastRow() > 1 && sheet.getLastColumn() >= 9) {
    const existingValues = sheet
      .getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn())
      .getDisplayValues();

    const existingHeader = (existingValues[1] && existingValues[1].length) ? existingValues[1] : (existingValues[0] || []);
    const dayColByDay = {};

    for (let c = 8; c < existingHeader.length; c++) {
      const dayMatch = String(existingHeader[c] || "").trim().match(/^Ngày\s+(\d{1,2})$/i);
      if (dayMatch) {
        dayColByDay[Number(dayMatch[1])] = c;
      }
    }

    for (let r = 2; r < existingValues.length; r++) {
      const maNV = String(existingValues[r][0] || "").trim();
      if (!maNV) continue;

      existingMonthlyMap[maNV] = existingMonthlyMap[maNV] || {};

      for (let day = 1; day <= 31; day++) {
        const dayCol = dayColByDay[day];
        if (dayCol === undefined) continue;

        const oldValue = String(existingValues[r][dayCol] || "").trim();
        if (oldValue) {
          existingMonthlyMap[maNV][day] = oldValue;
        }
      }
    }
  }
  
  // ========================
  // Xóa dữ liệu cũ
  // ========================
  if (sheet.getLastRow() > 0) {
    const clearRange = sheet.getRange(1, 1, sheet.getLastRow(), Math.max(sheet.getLastColumn(), 1));
    clearRange.clearContent().clearFormat();
    for(let c=1;c<=clearRange.getNumColumns();c++)clearRange.offset(0,c-1,clearRange.getNumRows(),1).clearDataValidations();
  }
  
  // ========================
  // Xác định ngày 1 đến cuối tháng hiện tại
  // ========================
  const currentMonth = today.getMonth();
  const currentYear = today.getFullYear();
  const lastDayOfMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
  
  const daysInMonth = [];
  for (let d = 1; d <= lastDayOfMonth; d++) {
    daysInMonth.push(d);
  }

  // Xóa toàn bộ rule validation cũ ở vùng cột ngày để tránh rule rác chặn setValue (ví dụ AB25)
  if (daysInMonth.length > 0) {
    const dayValidationRange = sheet.getRange(3, 9, Math.max(sheet.getMaxRows() - 2, 1), daysInMonth.length);
    for(let c=0;c<daysInMonth.length;c++)dayValidationRange.offset(0,c,dayValidationRange.getNumRows(),1).clearDataValidations();
  }
  
  Logger.log("Tháng " + (currentMonth + 1) + " có " + lastDayOfMonth + " ngày");
  
  // ========================
  // Map lịch từ sheet 04: maNV -> day -> ca
  // ========================
  const lichMap = {};
  
  for (let r = 2; r < lich.length; r++) {
    const maNV = String(lich[r][0] || "").trim();
    if (!maNV) continue;
    
    lichMap[maNV] = {};
    
    // Loop tất cả cột từ cột 3 trở đi
    for (let c = 3; c < lich[1].length; c++) {
      const header = String(lich[1][c] || "").trim();
      const dateMatch = header.match(/(\d{1,2})\/(\d{1,2})/);
      
      if (dateMatch) {
        const day = Number(dateMatch[1]);
        const month = Number(dateMatch[2]);
        
        // Chỉ lấy ngày của tháng hiện tại
        if (month === (currentMonth + 1)) {
          const ca = String(lich[r][c] || "").trim();
          lichMap[maNV][day] = ca;
        }
      }
    }
  }
  
  // ========================
  // Tạo header (Mã NV, Họ tên, Chức vụ, Lương..., Ngày 1-31)
  // ========================
  const weekdayRow = [
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    ""
  ];

  const headerRow = [
    "Mã NV",
    "Họ tên",
    "Chức vụ",
    "Lương cơ bản",
    "Phụ cấp",
    "Tổng lương",
    "Ngày làm",
    "Lương/ngày"
  ];
  
  const shortThuMap = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];

  for (let day of daysInMonth) {
    const date = new Date(currentYear, currentMonth, day);
    weekdayRow.push(shortThuMap[date.getDay()]);
    headerRow.push("Ngày " + day);
  }

  sheet.getRange(1, 1, 1, weekdayRow.length).setValues([weekdayRow]);
  sheet.getRange(2, 1, 1, headerRow.length).setValues([headerRow]);
  sheet.getRange(1, 1, 2, headerRow.length)
    .setBackground("#2F855A")
    .setFontColor("#FFFFFF")
    .setFontWeight("bold")
    .setHorizontalAlignment("center");

  sheet.getRange(1, 1, 2, 8).breakApart();
  for (let col = 1; col <= 8; col++) {
    sheet.getRange(1, col, 2, 1).mergeVertically();
  }
  sheet.getRange(1, 1, 2, 8)
    .setVerticalAlignment("middle")
    .setHorizontalAlignment("center");
  
  // ========================
  // Lấy dữ liệu nhân viên + lịch
  // Gộp từ cả Sheet 02 và Sheet 04 để không bỏ sót nhân sự
  // ========================
  const data = [];
  const hsByMa = {};
  const allMaNVSet = new Set();
  const inactiveMaNVSet = new Set();

  for (let i = hsCol.dataStartRow; i < hs.length; i++) {
    const maNV = String(hs[i][hsCol.maNV] || "").trim();
    if (!maNV) continue;
    if (!isNhanVienDangHoatDong_(hs[i], hsCol)) {
      inactiveMaNVSet.add(maNV);
      continue;
    }

    hsByMa[maNV] = {
      maNV,
      hoTen: String(hs[i][hsCol.hoTen] || "").trim(),
      chucVu: String(hs[i][hsCol.chucVu] || "").trim(),
      level: String(hs[i][hsCol.level] || "").trim(),
      luongCoBan: toNumberVND(hs[i][hsCol.luongCoBan]),
      phuCapNhaO: toNumberVND(hs[i][hsCol.phuCap]),
      chuyenCan: toNumberVND(hs[i][hsCol.chuyenCan]),
      bhxh: toNumberVND(hs[i][hsCol.bhxh]),
      luongGiu: toNumberVND(hs[i][hsCol.luongGiu]),
      gioCongChuan: toNumberHours(hs[i][hsCol.gioCongChuan])
    };

    allMaNVSet.add(maNV);
  }

  // Bổ sung mã NV xuất hiện trong lịch làm nhưng chưa có/không đọc được từ Sheet 02
  for (let r = 2; r < lich.length; r++) {
    const maNV = String(lich[r][0] || "").trim();
    if (!maNV || inactiveMaNVSet.has(maNV)) continue;
    allMaNVSet.add(maNV);
  }

  const allMaNV = Array.from(allMaNVSet).sort();
  Logger.log("Tổng NV từ Sheet 02: " + Object.keys(hsByMa).length);
  Logger.log("Tổng NV sau khi gộp Sheet 02 + Sheet 04: " + allMaNV.length);

  const shiftCodeToTime = {};
  const shiftCodeCombined = {};
  const timeToShiftCode = {};
  for (let i = 1; i < cfg.length; i++) {
    const maCa = String(cfg[i][0] || "").trim().toUpperCase();
    const gioVao = String(cfg[i][2] || "").trim();
    const gioRa = String(cfg[i][3] || "").trim();
    const validStart = gioVao.match(/^(\d{2}:\d{2})/);
    const validEnd = gioRa.match(/^(\d{2}:\d{2})/);
    if (/^C\d+$/i.test(maCa) && validStart && validEnd) {
      const timeRange = validStart[1] + " - " + validEnd[1];
      shiftCodeToTime[maCa] = timeRange;
      shiftCodeCombined[maCa] = maCa + " " + timeRange;
      timeToShiftCode[timeRange] = maCa;
    }
  }

  function canonicalizeMonthlyShift(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    if (raw.toUpperCase() === "OFF") return "OFF";

    const codeTimeMatch = raw.match(/^(C\d+)\s*(?:\+\s*)?(\d{2}:\d{2})\s*[-–]\s*(\d{2}:\d{2})$/i);
    if (codeTimeMatch) {
      const code = codeTimeMatch[1].toUpperCase();
      return code + " " + codeTimeMatch[2] + " - " + codeTimeMatch[3];
    }

    const onlyCode = raw.toUpperCase();
    if (shiftCodeCombined[onlyCode]) {
      return shiftCodeCombined[onlyCode];
    }

    const normalizedTime = normalizeShiftValue(raw);
    if (timeToShiftCode[normalizedTime]) {
      return timeToShiftCode[normalizedTime] + " " + normalizedTime;
    }

    return raw;
  }

  const bepAllowedSet = new Set(["OFF", "C2", "C5"]);
  if (shiftCodeCombined.C2) bepAllowedSet.add(shiftCodeCombined.C2);
  if (shiftCodeCombined.C5) bepAllowedSet.add(shiftCodeCombined.C5);

  for (let idx = 0; idx < allMaNV.length; idx++) {
    const maNV = allMaNV[idx];
    const hsInfo = hsByMa[maNV] || {};

    // Fallback tên/chức vụ từ lịch nếu thiếu trong Sheet 02
    let hoTen = hsInfo.hoTen || "";
    let chucVu = hsInfo.chucVu || "";
    if (!hoTen || !chucVu) {
      for (let r = 2; r < lich.length; r++) {
        if (String(lich[r][0] || "").trim() === maNV) {
          if (!hoTen) hoTen = String(lich[r][1] || "").trim();
          if (!chucVu) chucVu = String(lich[r][2] || "").trim();
          break;
        }
      }
    }

    const level = hsInfo.level || "";
    const luongCoBan = Number(hsInfo.luongCoBan || 0);
    const phuCapNhaO = Number(hsInfo.phuCapNhaO || 0);
    const chuyenCan = Number(hsInfo.chuyenCan || 0);
    const bhxh = Number(hsInfo.bhxh || 0);
    const luongGiu = Number(hsInfo.luongGiu || 0);

    const tongLuongGoc = luongCoBan + phuCapNhaO + chuyenCan - bhxh - luongGiu;
    const loaiLuong = getLuongType(level);
    const laLuongGio = loaiLuong === "Giờ" || (tongLuongGoc > 0 && tongLuongGoc < 200000);
    const soNgayTinhLuong = Math.max(lastDayOfMonth, 1);
    const luongNgayChuanThang = Math.round(tongLuongGoc / soNgayTinhLuong);
    const gioCongChuan = Number(hsInfo.gioCongChuan || 0);
    const isBep = String(chucVu || "").toLowerCase().includes("bếp");

    // Đếm ngày làm từ lichMap
    let ngayLam = 0;
    let tongGioLam = 0;
    let tongGioVuot = 0;
    const lichChiTiet = [];

    for (let day of daysInMonth) {
      let ca = canonicalizeMonthlyShift((lichMap[maNV] && lichMap[maNV][day]) || "");

      if (isBep && ca) {
        const caRaw = String(ca).trim();
        const caCode = caRaw.split(" ")[0].toUpperCase();
        const caNormalized = normalizeShiftValue(caRaw);
        const allowedByCode = bepAllowedSet.has(caCode);
        const allowedByTime = bepAllowedSet.has(caNormalized);

        if (!allowedByCode && !allowedByTime && caRaw.toUpperCase() !== "OFF") {
          ca = "";
        }
      }

      // Chỉ dùng dữ liệu nhập tay khi lịch gốc không có ca cho ngày đó.
      // Tránh việc snapshot cũ đè lên lịch mới và gây lệch ngày.
      const manualValue = KEEP_MANUAL_MONTHLY_ENTRIES && existingMonthlyMap[maNV] && existingMonthlyMap[maNV][day];
      if (manualValue) {
        ca = canonicalizeMonthlyShift(manualValue);
      }

      // Nếu không có data từ sheet 04, để trống (cho nhập tay)
      lichChiTiet.push(ca);

      const soGioCa = getShiftHoursFromCell(ca);
      if (soGioCa > 0) {
        tongGioLam += soGioCa;
      }
      if (gioCongChuan > 0 && soGioCa > gioCongChuan) {
        tongGioVuot += (soGioCa - gioCongChuan);
      }

      // Đếm ngày làm (không OFF)
      if (ca && ca.toUpperCase() !== "OFF") {
        ngayLam++;
      }
    }

    let luongNgay = 0;
    let tongLuong = 0;

    if (laLuongGio) {
      // Lương giờ: tongLuongGoc là đơn giá/giờ
      tongLuong = Math.round(tongLuongGoc * tongGioLam);
      luongNgay = ngayLam > 0 ? Math.round(tongLuong / ngayLam) : 0;
    } else {
      // Lương tháng: chia ngày chuẩn và cộng phần vượt giờ
      const donGiaGio = gioCongChuan > 0 ? (luongNgayChuanThang / gioCongChuan) : 0;
      const tienVuotGio = Math.round(donGiaGio * tongGioVuot);
      tongLuong = tongLuongGoc + tienVuotGio;
      luongNgay = luongNgayChuanThang;
    }

    data.push({
      maNV,
      hoTen,
      chucVu,
      level,
      luongCoBan,
      phuCapNhaO,
      tongLuong,
      ngayLam,
      luongNgay,
      lichChiTiet
    });
  }
  
  // ========================
  // Ghi dữ liệu ra sheet
  // ========================
  for (let i = 0; i < data.length; i++) {
    const row = data[i];
    const rowNum = i + 3;
    
    sheet.getRange(rowNum, 1).setValue(row.maNV);
    sheet.getRange(rowNum, 2).setValue(row.hoTen);
    sheet.getRange(rowNum, 3).setValue(row.chucVu);
    sheet.getRange(rowNum, 4).setValue(row.luongCoBan);
    sheet.getRange(rowNum, 5).setValue(row.phuCapNhaO);
    
    // Cột Ngày làm vẫn auto-update theo dữ liệu cột ngày
    const dayStartCol = 9;
    const dayEndCol = headerRow.length;
    sheet.getRange(rowNum, 7).setFormulaR1C1("=COUNTIF(RC" + dayStartCol + ":RC" + dayEndCol + ";\"<>\")-COUNTIF(RC" + dayStartCol + ":RC" + dayEndCol + ";\"OFF\")");
    sheet.getRange(rowNum, 8).setValue(row.luongNgay);
    // Tổng lương = Ngày làm * Lương/ngày
    sheet.getRange(rowNum, 6).setFormulaR1C1("=ROUND(RC[1]*RC[2];0)");
    
    // Ghi lịch chi tiết các ngày
    for (let j = 0; j < row.lichChiTiet.length; j++) {
      sheet.getRange(rowNum, 9 + j).setValue(row.lichChiTiet[j]);
    }
  }
  
  // ========================
  // Format
  // ========================
  const lastRow = data.length + 2;
  
  // Alignment
  if (lastRow > 2) sheet.getRange(3, 1, lastRow - 2, headerRow.length)
    .setHorizontalAlignment("center")
    .setVerticalAlignment("middle");
  
  // Tiền tệ




  // Tô màu lịch (mỗi ca khác nhau)
  for (let i = 0; i < data.length; i++) {
    for (let j = 0; j < data[i].lichChiTiet.length; j++) {
      const ca = data[i].lichChiTiet[j];
      const rowNum = i + 3;
      const colNum = 9 + j;
      
      toMauO(sheet, rowNum, colNum, ca);
    }
  }

  // Chuẩn hóa nhập tay bằng dropdown: chỉ OFF + 1 format duy nhất "C1 08:00 - 17:00"
  const shiftOptions = ["OFF"];
  for (let i = 1; i < cfg.length; i++) {
    const maCa = String(cfg[i][0] || "").trim().toUpperCase();
    const gioVao = String(cfg[i][2] || "").trim();
    const gioRa = String(cfg[i][3] || "").trim();

    const isValidCode = /^C\d+$/i.test(maCa);
    const validStart = gioVao.match(/^(\d{2}:\d{2})/);
    const validEnd = gioRa.match(/^(\d{2}:\d{2})/);

    if (isValidCode && validStart && validEnd) {
      shiftOptions.push(maCa + " " + validStart[1] + " - " + validEnd[1]);
    }
  }

  // Bổ sung các giá trị ca đang có thật trong lịch để tránh lỗi khi script ghi dữ liệu
  for (let i = 0; i < data.length; i++) {
    for (let j = 0; j < data[i].lichChiTiet.length; j++) {
      const caRaw = String(data[i].lichChiTiet[j] || "").trim();
      if (!caRaw) continue;

      if (caRaw.toUpperCase() === "OFF") {
        shiftOptions.push("OFF");
        continue;
      }

      const codeMatch = caRaw.match(/^(C\d+)\s*(?:\+\s*)?(\d{2}:\d{2})\s*[-–]\s*(\d{2}:\d{2})$/i);
      if (codeMatch) {
        shiftOptions.push(codeMatch[1].toUpperCase() + " " + codeMatch[2] + " - " + codeMatch[3]);
      } else {
        const normalizedExisting = canonicalizeMonthlyShift(caRaw);
        if (normalizedExisting) {
          shiftOptions.push(normalizedExisting);
        }
      }
    }
  }

  const uniqueShiftOptions = Array.from(new Set(shiftOptions));
  const defaultValidation = SpreadsheetApp.newDataValidation()
    .requireValueInList(uniqueShiftOptions, true)
    // Cho phép giá trị ngoài danh sách để không chặn script khi đồng bộ dữ liệu
    .setAllowInvalid(true)
    .build();

  const bepOptions = Array.from(new Set(Array.from(bepAllowedSet)));
  const bepValidation = SpreadsheetApp.newDataValidation()
    .requireValueInList(bepOptions, true)
    .setAllowInvalid(true)
    .build();

  if (lastRow > 1 && daysInMonth.length > 0) {
    for (let i = 0; i < data.length; i++) {
      const rowNum = i + 3;
      const isBepRow = String(data[i].chucVu || "").toLowerCase().includes("bếp");
      const rowRange = sheet.getRange(rowNum, 9, 1, daysInMonth.length);
      for(let c=0;c<daysInMonth.length;c++){
        const cell=rowRange.offset(0,c,1,1);
        cell.clearDataValidations();
        cell.setDataValidation(isBepRow ? bepValidation : defaultValidation);
      }
    }
  }

  sheet.setFrozenRows(2);
  
  // ========================
  // Tự căn độ rộng cột
  // ========================
  sheet.autoResizeColumns(1, headerRow.length);

  // Giữ cột ngày không quá hẹp sau khi auto-fit
  for (let j = 0; j < daysInMonth.length; j++) {
    const col = 9 + j;
    if (sheet.getColumnWidth(col) < 90) {
      sheet.setColumnWidth(col, 90);
    }
  }
  
  Logger.log("Cập nhật tổng hợp lịch làm thành công! " + data.length + " nhân viên, " + lastDayOfMonth + " ngày");
}
// ================================================================
// BẢO TOÀN DỮ LIỆU: dùng chung cho menu, onEdit và trigger tự động.
// Giá trị đã có không được tự đổi thành rỗng/0. Nếu không thể giữ dữ
// liệu nhất quán, hủy cả lượt cập nhật và phục hồi các bảng đã chạm.
// Sheet __GIU_CU_* là bản sao trước cập nhật, có thể hiện lại để xem.
// Không xóa các sheet này. Bản sao lịch tuần/COGS/công được tách kỳ.
// ================================================================
let giaoDichGiuCu_ = null;

function thongBaoAnToan_(message) {
  // alert() tạm dừng script và làm mất khóa; toast giữ nguyên khóa.
  SpreadsheetApp.getActive().toast(String(message), "Quản lý nhân sự", 10);
  Logger.log(String(message));
}

function laRongHoacKhong_(value) {
  if (value === null || value === undefined || value === "") return true;
  if (typeof value === "number") return !Number.isFinite(value) || value === 0;
  if (typeof value !== "string") return false;
  const text = value.trim();
  if (!text) return true;
  // Chỉ nhận diện chuỗi số, không nhầm mã NV/ca/ngày với số 0.
  return /^[+-]?[0.,\s]+\s*(?:%|₫|đ|VND)?$/i.test(text);
}

function giuGiaTriCu_(next, old) {
  return laRongHoacKhong_(next) && !laRongHoacKhong_(old) ? old : next;
}

function cacSheetCanGiu_(type) {
  const ss = SpreadsheetApp.getActive();
  if (type === "interface") return ss.getSheets().filter(sheet => duocThietKeGiaoDien_(sheet.getName()))
    .map(sheet => ({name: sheet.getName(), sheet}));
  const names = {
    dashboard: ["01_Dashboard"],
    cogs: [COGS_TONG_HOP_SHEET],
    attendance: ["10_TongHopCongThang"],
    punchImport: ["Chấm Công"],
    registration: ["03_DangKyLich"],
    schedule: ["04_LichLam"],
    legacy: [],
    cost: [],
    monthly: ["Tổng Hợp Lịch Làm - " + Utilities.formatDate(new Date(), AUTO_LICH_TZ, "MM/yyyy")]
  };
  return (names[type] || []).map(name => ({name, sheet: ss.getSheetByName(name)}));
}

function giaTriKhoaGiuCu_(value) {
  if (value instanceof Date) return getCOGSDateKey_(value);
  return String(value == null ? "" : value).trim().replace(/^[→➜➡►\s]+/, "");
}

function kyDuLieuGiuCu_(name, values) {
  if (name === COGS_TONG_HOP_SHEET) {
    const row = values.slice(3).find(r => r[0] instanceof Date);
    return row ? Utilities.formatDate(row[0], AUTO_LICH_TZ, "yyyy-MM") : "";
  }
  if (name === "04_LichLam") {
    const date = normalizeScheduleDate((values[1] || [])[3]);
    return date ? buildWeekKey(date).replace(/[^\w-]/g, "_") : "";
  }
  if (name === "10_TongHopCongThang") {
    const match = String((values[0] || [])[0] || "").match(/(\d{2})\/(\d{4})/);
    return match ? match[2] + "-" + match[1] : "";
  }
  return "";
}

function docBanGhiGiuCu_(name, values) {
  const records = new Map();
  const put = (key, row) => {
    // Giữ cả các khóa trùng bằng số thứ tự; không âm thầm bỏ dòng.
    let unique = key, n = 1;
    while (records.has(unique)) unique = key + "#" + (++n);
    records.set(unique, row);
  };
  if (name === "03_DangKyLich") {
    values.slice(1).forEach(r => {
      if (r[1]) put([r[1], giaTriKhoaGiuCu_(normalizeScheduleDate(r[4]) || r[4]), r[7]].join("|"), r.slice(1, 8));
    });
  } else if (name === "04_LichLam") {
    values.slice(2).forEach(r => {
      if (!r[0]) return;
      const id = String(r[0]).trim();
      put("NV|" + id, [id].concat(r.slice(1, 3)));
      (values[1] || []).slice(3).forEach((header, i) => {
        const date = normalizeScheduleDate(header);
        put(id + "|" + giaTriKhoaGiuCu_(date || header), [r[i + 3]]);
      });
    });
  } else if (name.indexOf("Tổng Hợp Lịch Làm - ") === 0) {
    values.slice(2).forEach(r => { if (r[0]) put(String(r[0]), r); });
  } else if (name === "07_COGS_NhanSu") {
    let header = values.findIndex(r => r.some(v => normalizeHeaderKey(v) === normalizeHeaderKey("Mã NV")));
    if (header < 0) header = 0;
    const idCol = Math.max(0, values[header].findIndex(v => normalizeHeaderKey(v) === normalizeHeaderKey("Mã NV")));
    values.slice(header + 1).forEach(r => { if (r[idCol]) put(String(r[idCol]), r.slice(0, 9).concat([r[18]])); });
    put("__TUAN__", (values[1] || []).slice(10, 18));
  } else if (name === COGS_TONG_HOP_SHEET) {
    values.slice(3).forEach(r => { if (r[0] instanceof Date) put(getCOGSDateKey_(r[0]), r.slice(0, 11)); });
    // Bảng tổng hợp là kết quả tính lại từ các bản ghi ngày đã bảo vệ.
  } else if (name === "10_TongHopCongThang") {
    values.slice(2).forEach(r => {
      if (r[0] && /^\d{4}-\d{2}-\d{2}$/.test(String(r[3]))) put(r[0] + "|" + r[3], r.slice(0, 9));
    });
  } else if (name === "chi phí nhân sự 1 tháng") {
    put("__DOANHTHU__", [(values[0] || [])[1]]);
    values.slice(3).forEach(r => { if (r[0]) put(String(r[0]), r.slice(0, 8)); });
  } else if (name === "01_Dashboard") {
    [3,7,11].forEach(r => [0,3,6,9,12,15].forEach(c => {
      const parts = String((values[r] || [])[c] || "").split("\n");
      if (parts.length > 1) put("KPI|" + parts[0], [parts.slice(1).join("\n")]);
    }));
    [[17,0,3],[17,6,3],[17,12,4],[27,0,5],[27,9,7]].forEach(([start, col, width]) => {
      for (let r = start; r < start + 7; r++) {
        const row = (values[r] || []).slice(col, col + width);
        if (row[0]) put(start + "|" + col + "|" + giaTriKhoaGiuCu_(row[0]), row);
      }
    });
  }
  return records;
}

function loiCongThucMCC_(value) {
  return typeof value === "string" && /^#(REF!|VALUE!|DIV\/0!|N\/A|ERROR!|NAME\?|NUM!)/.test(value);
}

// Chỉ đổi khóa kiểm tra khi mã lỗi đã được sửa và họ tên khớp duy nhất.
function ghepMaLoiCOGSGiuCu_(before, after) {
  const header=rows=>rows.findIndex(r=>r.some(v=>normalizeHeaderKey(v)==="manv"));
  const bh=header(before), ah=header(after);
  if(bh<0||ah<0)return before;
  const bi=before[bh].findIndex(v=>normalizeHeaderKey(v)==="manv");
  const ai=after[ah].findIndex(v=>normalizeHeaderKey(v)==="manv");
  const bn=before[bh].findIndex(v=>normalizeHeaderKey(v)==="hoten");
  const an=after[ah].findIndex(v=>normalizeHeaderKey(v)==="hoten");
  if(bn<0||an<0)return before;
  const name=v=>String(v||"").trim().replace(/\s+/g," ").toLowerCase();
  return before.map((r,index)=>{
    if(index<=bh||!loiCongThucMCC_(r[bi])||!name(r[bn]))return r;
    const matches=after.slice(ah+1).filter(n=>!loiCongThucMCC_(n[ai]) && /^NV\d+$/i.test(String(n[ai]).trim()) && name(n[an])===name(r[bn]));
    if(matches.length!==1 || before.slice(bh+1).filter(n=>name(n[bn])===name(r[bn])).length!==1)return r;
    const fixed=r.slice();fixed[bi]=matches[0][ai];return fixed;
  });
}

// Chỉ bỏ bản ghi mã lỗi rỗng khi sau cập nhật đã có đúng một NV hợp lệ cùng tên/chức vụ.
function boDongLoiRongLichThang_(before, after) {
  const norm=v=>String(v==null?"":v).trim().replace(/\s+/g," ").toLowerCase();
  return before.filter((row,index)=>{
    if(index<2 || !loiCongThucMCC_(row[0]))return true;
    if(!norm(row[1]) || !norm(row[2]))return true;
    // D:H chỉ cho phép số 0 hoặc trống; I trở đi phải hoàn toàn trống.
    if(row.slice(3,8).some(v=>!(v===""||v==null||v===0)))return true;
    if(row.slice(8).some(v=>v!==""&&v!=null))return true;
    const matches=after.slice(2).filter(r=>/^NV\d+$/i.test(String(r[0]||"").trim()) && norm(r[1])===norm(row[1]) && norm(r[2])===norm(row[2]));
    return matches.length!==1;
  });
}

function kiemTraGiuCu_(name, before, after) {
  if(name.indexOf("Tổng Hợp Lịch Làm - ")===0) before=boDongLoiRongLichThang_(before,after);
  if(name === "07_COGS_NhanSu") before=ghepMaLoiCOGSGiuCu_(before,after);
  const oldPeriod = kyDuLieuGiuCu_(name, before);
  const newPeriod = kyDuLieuGiuCu_(name, after);
  // Sang kỳ mới: kỳ cũ đã có bản sao riêng, không ghép số của hai kỳ.
  if (oldPeriod && newPeriod && oldPeriod !== newPeriod) return;
  const oldRecords = docBanGhiGiuCu_(name, before);
  const newRecords = docBanGhiGiuCu_(name, after);
  const isStaffFilteredSheet = name === "04_LichLam" || name.indexOf("Tổng Hợp Lịch Làm - ") === 0;
  const activeIds = isStaffFilteredSheet ? danhSachMaNVHoatDong_() : null;
  oldRecords.forEach((oldRow, key) => {
    const newRow = newRecords.get(key);
    if (!newRow && name === "10_TongHopCongThang" && daGhepLaiCaMCC_(oldRow, Array.from(newRecords.values()))) return;
    // Dashboard chỉ là cửa sổ xem: ngày/top NV rời cửa sổ vẫn ở bảng nguồn.
    if (!newRow && name === "01_Dashboard" && !key.startsWith("KPI|")) return;
    // Nhân viên đã nghỉ, xóa tên hoặc bị xóa khỏi 02_HoSoNhanVien được phép gỡ/cập nhật khỏi 04_LichLam & Tổng Hợp Lịch Làm (chỉ khi 02 còn NV hoạt động).
    if (isStaffFilteredSheet && activeIds && activeIds.size > 0) {
      const empId = key.startsWith("NV|") ? key.slice(3).split("#")[0] : key.split("|")[0].split("#")[0];
      if (!empId || !activeIds.has(empId)) return;
    }
    oldRow.forEach((oldValue, col) => {
      if (oldValue === "" || oldValue === null || oldValue === undefined) return;
      const next = newRow ? newRow[col] : undefined;
      const erased = next === "" || next === null || next === undefined;
      const reset = !laRongHoacKhong_(oldValue) && laRongHoacKhong_(next);
      const error = typeof next === "string" && /^#(REF!|VALUE!|DIV\/0!|N\/A|ERROR!|NAME\?|NUM!)/.test(next);
      // Công thức lỗi không phải số liệu hợp lệ cần giữ; chỉ cho sửa sang số hữu hạn.
      if (name === "chi phí nhân sự 1 tháng" && loiCongThucMCC_(oldValue) && typeof next === "number" && Number.isFinite(next)) return;
      if (erased || reset || error) {
        throw new Error(name + " / " + key + " / cột " + (col + 1) + ": " + (!newRow ? "không tìm thấy dòng sau cập nhật" : error ? "công thức trả lỗi " + next : erased ? "ô mới bị trống" : "giá trị mới về 0") + ". Đã chặn cập nhật để giữ dữ liệu cũ.");
      }
    });
  });
}

// Giữ ảnh chụp dữ liệu trong bộ nhớ của lượt chạy, không tạo tab bản sao.
function saoLuuTruocCapNhat_(type) {
 const tx=giaoDichGiuCu_;
 cacSheetCanGiu_(type).forEach(({name,sheet})=>{
  if(tx.snapshots.has(name))return;
  if(!sheet){tx.snapshots.set(name,{name,sheet:null});return;}
  const range=sheet.getDataRange();
  tx.snapshots.set(name,{name,sheet,values:range.getValues(),formulas:range.getFormulas(),formats:range.getNumberFormats(),backgrounds:range.getBackgrounds(),validations:range.getDataValidations(),merges:range.getMergedRanges().map(r=>r.getA1Notation())});
 });
}

function phucHoiGiaoDich_(tx) {
 const failures=[];
 Array.from(tx.snapshots.values()).reverse().forEach(snap=>{
  if(!snap.sheet)return;
  try {
   const sh=snap.sheet, rows=snap.values.length, cols=snap.values[0].length;
   sh.getDataRange().breakApart();sh.getDataRange().clearContent();
   if(sh.getMaxRows()<rows)sh.insertRowsAfter(sh.getMaxRows(),rows-sh.getMaxRows());
   if(sh.getMaxColumns()<cols)sh.insertColumnsAfter(sh.getMaxColumns(),cols-sh.getMaxColumns());
   const range=sh.getRange(1,1,rows,cols);
   // Ghi giá trị đã chụp trước, sau đó khôi phục riêng ô chứa công thức.
   range.setValues(snap.values.map(row=>row.map(v=>typeof v==="string"&&v.startsWith("=")?"'"+v:v)));
   snap.formulas.forEach((row,r)=>row.forEach((f,c)=>{if(f)sh.getRange(r+1,c+1).setFormula(f);}));
   range.setBackgrounds(snap.backgrounds);
   for(let c=0;c<cols;c++){
    const column=sh.getRange(1,c+1,rows,1);
    column.setDataValidations(snap.validations.map(r=>[r[c]]));
    try{column.setNumberFormats(snap.formats.map(r=>[r[c]]));}catch(e){Logger.log("Không phục hồi định dạng số cột "+(c+1)+": "+e.message);}
   }
   snap.merges.forEach(a1=>sh.getRange(a1).merge());
  }catch(e){failures.push(snap.name+": "+e.message);}
 });
 SpreadsheetApp.flush();
 if(failures.length)throw new Error("Phục hồi chưa hoàn tất: "+failures.join("; "));
}

function capNhatAnToan_(label, type, action) {
  if (giaoDichGiuCu_) {
    try {
      saoLuuTruocCapNhat_(type);
      return action();
    } catch (error) {
      giaoDichGiuCu_.failure = error;
      throw error;
    }
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error("Đang có cập nhật khác. Dữ liệu chưa bị thay đổi; hãy thử lại sau.");
  const tx = {snapshots: new Map()};
  giaoDichGiuCu_ = tx;
  // Khôi phục mốc trigger nếu thao tác bị hủy, để lần sau có thể chạy lại.
  const props = PropertiesService.getScriptProperties();
  const oldCutoff = props.getProperty(AUTO_LICH_LAST_CUTOFF_PROP);
  try {
    saoLuuTruocCapNhat_(type);
    const result = action();
    if (tx.failure) throw tx.failure;
    if (result === false || (result && result.ok === false)) throw new Error((result && result.message) || "Dữ liệu đầu vào chưa đầy đủ.");
    // Sau khi cập nhật dữ liệu, giữ thống nhất giao diện các bảng được phép.
    if (type !== "interface") tx.snapshots.forEach(({name}) => {
      const target = SpreadsheetApp.getActive().getSheetByName(name);
      if (target && duocThietKeGiaoDien_(name)) thietKeGiaoDienSheet_(target);
    });
    SpreadsheetApp.flush();
    // Kiểm tra bảng nguồn trước; Dashboard chỉ là màn hình tổng hợp.
    tx.snapshots.forEach(({name, sheet, values}) => {
      if (sheet && name !== "01_Dashboard") kiemTraGiuCu_(name, values, sheet.getDataRange().getValues());
    });
    const dashboardSnapshot=tx.snapshots.get("01_Dashboard");
    if(dashboardSnapshot && dashboardSnapshot.sheet) kiemTraDashboardRieng_(dashboardSnapshot);
    return result;
  } catch (error) {
    phucHoiGiaoDich_(tx);
    if (oldCutoff === null) props.deleteProperty(AUTO_LICH_LAST_CUTOFF_PROP);
    else props.setProperty(AUTO_LICH_LAST_CUTOFF_PROP, oldCutoff);
    thongBaoAnToan_("Đã hủy cập nhật " + label + " và giữ lại dữ liệu cũ. " + error.message);
    throw error;
  } finally {
    giaoDichGiuCu_ = null;
    lock.releaseLock();
  }
}


// ==================== GIAO DIỆN CÁC BẢNG VẬN HÀNH ====================
// Chỉ định dạng; không chèn/xóa hàng, đổi dữ liệu, công thức hay dropdown.
function duocThietKeGiaoDien_(name) {
  const key = removeVietnameseMarks(String(name)).toLowerCase().replace(/[^a-z0-9]/g, "");
  return !/^(LS_FORM_|__GIU_CU_)/.test(String(name)) &&
    !key.includes("dashboard") && !key.includes("cogstonghop") &&
    !key.includes("tonghoplichlam") && !key.includes("lichlamthang");
}

function taoDangKyVaLichLam() {
  const result = capNhatAnToan_("Tạo đăng ký & lịch làm", "", () => {
    const imported = taoDangKyLichTheoChuKy_(cuaSoCapNhatLichMoi_(new Date()), true);
    if (!imported || !imported.ok) {
      throw new Error((imported && imported.message) || "Chưa tạo được đăng ký lịch; chưa chạy tạo lịch làm.");
    }
    // Đăng ký phải ghi thành công trước khi đọc lại để tạo lịch làm.
    SpreadsheetApp.flush();
    const schedule = taoLichLam(true);
    if (!schedule || !schedule.ok) throw new Error("Chưa tạo được lịch làm; đã hủy cả lượt tạo đăng ký và lịch.");
    return {ok: true, weekKey: imported.weekKey, registrationRows: imported.outputRows, employees: schedule.outputRows};
  });
  thongBaoAnToan_("Đã tạo đăng ký → lịch làm: " + result.registrationRows + " dòng đăng ký, " +
    result.employees + " nhân viên. Tuần: " + (result.weekKey || "-") + ".");
  return result;
}

function lamMoiGiaoDienCacSheet() {
  const result = capNhatAnToan_("Làm mới giao diện", "interface", () => {
    const sheets = SpreadsheetApp.getActive().getSheets().filter(sheet => duocThietKeGiaoDien_(sheet.getName()));
    sheets.forEach(sheet => thietKeGiaoDienSheet_(sheet));
    return {ok: true, count: sheets.length};
  });
  thongBaoAnToan_("Đã làm mới giao diện " + result.count + " sheet. Giữ nguyên Dashboard, COGS tổng hợp và lịch làm tháng.");
  return result;
}

function thietKeGiaoDienSheet_(sheet) {
  const name = sheet.getName();
  if (!duocThietKeGiaoDien_(name)) return;
  const rows = sheet.getLastRow(), cols = sheet.getLastColumn();
  if (!rows || !cols) return;
  const values = sheet.getRange(1, 1, rows, cols).getDisplayValues();
  const key = removeVietnameseMarks(name).toLowerCase();
  const weekly = name === "04_LichLam";
  const registration = name === "03_DangKyLich";
  const employee = name === "02_HoSoNhanVien";
  const costs = name === "chi phí nhân sự 1 tháng";
  const attendanceSummary = name === "10_TongHopCongThang";
  const config = name === "08_DanhMuc" || name === "09_CauHinhLuong" || name === "11_MapTenChamCong";
  const legacy = name === "07_COGS_NhanSu";
  const attendance = /cham\s*cong/.test(key) && !attendanceSummary;
  const theme = {
    ink: "#203348", muted: "#526579", line: "#E3EAF1", header: "#17324D",
    stripe: "#F3F7FB", input: "#FFF8E7", accent: "#167D8D", white: "#FFFFFF"
  };
  const accent = weekly ? "#167D8D" : registration ? "#3567A5" : employee ? "#4963A6" :
    costs || legacy ? "#217466" : config ? "#7856A3" : attendance || attendanceSummary ? "#B47730" : theme.accent;
  let headerRow = weekly || attendanceSummary ? 2 : costs ? 3 : 1;
  // Một số bảng hồ sơ/COGS có hàng tiêu đề riêng: tìm hàng tên cột.
  if (employee || legacy || config) {
    let bestScore = 0;
    for (let r = 0; r < Math.min(values.length, 5); r++) {
      const keys = values[r].map(v => normalizeHeaderKey(v));
      const score = ["Mã NV", "Họ tên", "Chức vụ", "Level", "Mã ca", "Giờ vào", "Giờ ra"]
        .filter(v => keys.includes(normalizeHeaderKey(v))).length;
      if (score > bestScore) { bestScore = score; headerRow = r + 1; }
    }
  }
  headerRow = Math.min(rows, headerRow);
  const fullRange = sheet.getRange(1, 1, rows, cols);
  fullRange.setFontFamily("Arial").setFontSize(10).setVerticalAlignment("middle");
  sheet.setHiddenGridlines(true);
  sheet.setTabColor(accent);
  sheet.setRowHeights(1, rows, 30);

  if (rows > headerRow) {
    const bodyRows = rows - headerRow;
    // Giữ màu ca, màu cảnh báo chi phí và định dạng có ý nghĩa nghiệp vụ.
    const neutralCols = weekly ? Math.min(3, cols) : costs ? Math.min(4, cols) : cols;
    const backgrounds = Array.from({length: bodyRows}, (_, r) => Array(neutralCols).fill(r % 2 ? theme.stripe : theme.white));
    sheet.getRange(headerRow + 1, 1, bodyRows, neutralCols)
      .setBackgrounds(backgrounds).setFontColor(theme.ink).setFontWeight("normal")
      .setHorizontalAlignment("left");
    if (weekly && cols > 3) {
      sheet.getRange(headerRow + 1, 4, bodyRows, cols - 3)
        .setHorizontalAlignment("center").setWrap(true);
    }
  }

  // Hàng tên cột tương phản rõ, luôn giữ nguyên chữ và vị trí hiện tại.
  sheet.getRange(headerRow, 1, 1, cols)
    .setBackground(theme.header).setFontColor(theme.white).setFontWeight("bold")
    .setFontSize(10).setHorizontalAlignment("center").setWrap(true)
    .setBorder(null, null, true, null, null, null, accent, SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
  sheet.setRowHeight(headerRow, weekly ? 54 : 44);
  if (headerRow > 1) {
    sheet.getRange(1, 1, headerRow - 1, cols)
      .setBackground("#EAF1F7").setFontColor(theme.header).setFontWeight("bold");
    sheet.setRowHeight(1, 38);
  }

  const headers = values[headerRow - 1] || [];
  headers.forEach((header, index) => {
    const col = index + 1;
    const text = removeVietnameseMarks(String(header)).toLowerCase();
    let width = 135;
    if (/ma\s*(nv|nhan vien|ca)|^stt$|^tt$|level/.test(text)) width = 95;
    else if (/ho.*ten|ten.*nhan|ten.*may/.test(text)) width = 200;
    else if (/dia chi|ghi chu|email|ly do/.test(text)) width = 240;
    else if (/luong|chi phi|doanh thu|phu cap|bao hiem|bhxh/.test(text)) width = 150;
    else if (/timestamp|dau thoi gian|quet dau|quet cuoi/.test(text)) width = 175;
    else if (/chuc vu|trang thai/.test(text)) width = 155;
    else if (/ngay|gio|ca/.test(text)) width = 140;
    if (weekly && col >= 4) width = 165;
    sheet.setColumnWidth(col, width);
    if (rows <= headerRow) return;
    const body = sheet.getRange(headerRow + 1, col, rows - headerRow, 1);
    if (/ma\s*(nv|ca)|^stt$|level|trang thai/.test(text)) body.setHorizontalAlignment("center");
    if (/luong|chi phi|doanh thu|phu cap|bhxh|tong gio|gio cong/.test(text)) body.setHorizontalAlignment("right");
    if (/ghi chu|dia chi|email|ly do/.test(text)) body.setWrap(true);
    // Vùng thường nhập tay có nền vàng nhạt; giữ nguyên validation.
    if (config || (registration && (col === 6 || col === 7))) body.setBackground(theme.input);
  });

  if (costs && cols >= 2) {
    sheet.getRange("A1:B1").setBackground(accent).setFontColor(theme.white).setFontSize(12).setFontWeight("bold");
    sheet.setRowHeight(1, 42);
  }
  if (legacy && cols >= 18 && rows >= 2) {
    sheet.getRange("K1:R1").setBackground(accent).setFontColor(theme.white).setFontWeight("bold");
    sheet.getRange("K2:R2").setBackground("#E5F3EE").setFontColor(theme.ink).setFontWeight("bold");
    sheet.getRange("R1:R2").setBackground("#D9EDE5").setFontColor(theme.header).setFontWeight("bold");
  }
  // Tô lại các hàng tổng và header bảng phụ, không ghi đè công thức.
  values.forEach((row, r) => {
    if (r < headerRow) return;
    const first = removeVietnameseMarks(String(row[0] || "")).toLowerCase().trim();
    if (first === "tong" || first === "tong cong" || first === "tong theo nhan vien") {
      sheet.getRange(r + 1, 1, 1, cols).setBackground("#DDECE8").setFontColor(theme.header).setFontWeight("bold");
      sheet.setRowHeight(r + 1, 36);
    } else if (attendanceSummary && normalizeHeaderKey(row[0]) === normalizeHeaderKey("Mã NV")) {
      sheet.getRange(r + 1, 1, 1, Math.min(5, cols)).setBackground(theme.header).setFontColor(theme.white).setFontWeight("bold");
      sheet.setRowHeight(r + 1, 40);
    }
  });

  // Không để đường cố định cắt ngang ô hợp nhất đang có.
  const merges = fullRange.getMergedRanges();
  let frozenRows = headerRow;
  merges.forEach(range => {
    if (range.getRow() <= frozenRows && range.getLastRow() > frozenRows) frozenRows = range.getLastRow();
  });
  let frozenCols = weekly ? Math.min(3, cols) : employee || registration ? Math.min(2, cols) : 0;
  if (merges.some(range => range.getColumn() <= frozenCols && range.getLastColumn() > frozenCols)) frozenCols = 0;
  sheet.setFrozenRows(frozenRows);
  sheet.setFrozenColumns(frozenCols);
}

// Bấm tạo thủ công: lấy đăng ký TUẦN HIỆN TẠI, không đợi cutoff T7 tuần trước.
function getCurrentRegistrationWindow_(now) {
  const ymd = Utilities.formatDate(now, AUTO_LICH_TZ, "yyyy-MM-dd");
  const local = new Date(ymd + "T00:00:00Z");
  const monday = new Date(local.getTime() - ((local.getUTCDay() + 6) % 7) * 86400000);
  const start = new Date(monday.toISOString().slice(0, 10) + "T00:00:00+07:00");
  const cutoff = new Date(start.getTime() + (5 * 24 + 22) * 3600000);
  return {start: new Date(start.getTime() + 86400000 - 1), end: new Date(Math.min(now.getTime(), cutoff.getTime()))};
}

// Không dùng tiêu đề tuần mới để diễn giải lại phản hồi có Timestamp tuần cũ.
function ngayDangKyDungTuan_(header,timestamp,allowNextWeek) {
 const text=String(header||'');if(!/Ca Làm Việc/i.test(text))return null;
 const stamp=new Date(timestamp.getTime()+7*3600000),day=stamp.getUTCDay();
 if(day<2||day>6||(day===6&&stamp.getUTCHours()>=22))return null;
 const weekday=text.match(/Thứ\s*([2-7])/i);
 const offset=weekday?Number(weekday[1])-2:/Chủ\s*Nhật|\bCN\b/i.test(text)?6:null;
 if(offset===null)return null;
 const monday=new Date(Date.UTC(stamp.getUTCFullYear(),stamp.getUTCMonth(),stamp.getUTCDate()-((day+6)%7)+7+offset));
 return new Date(monday.toISOString().slice(0,10)+'T12:00:00+07:00');
}

function thuThapPhanHoiTheoChuKy_(ss, source, window) {
  const prefix = "LS_FORM_" + source.getSheetId() + "_";
  const archives = ss.getSheets().filter(s => s.getName().startsWith(prefix));
  const result = [];
  // Giữ header gốc của từng bản lưu; không ghép nhầm cột khi Form đổi hàng ngày.
  archives.concat([source]).forEach(sheet => {
    const data = sheet.getDataRange().getValues();
    const headers = data[0] || [];
    const keys = headers.map(normalizeHeaderKey);
    const find = (names, fallback) => {
      const index = keys.findIndex(k => names.map(normalizeHeaderKey).includes(k));
      return index >= 0 ? index : fallback;
    };
    const nameCol = find(["Họ Và Tên", "Họ tên", "Tên nhân viên"], 1);
    const roleCol = find(["Chức vụ", "Vị trí"], 2);
    for (let i = 1; i < data.length; i++) {
      const timestamp = parseFormTimestamp_(data[i][0]);
      if (!timestamp || timestamp.getTime() <= window.start.getTime() || timestamp.getTime() > window.end.getTime()) continue;
      if (!headers.some((h,c)=>{
        const date=ngayDangKyDungTuan_(h,timestamp,window.allowNextWeek);
        return data[i][c] && date && (!window.minimumWeek || buildWeekKey(date)>=window.minimumWeek);
      })) continue;
      result.push({row: data[i], timestamp, headers, nameCol, roleCol});
    }
  });
  // Bản lưu và sheet đang dùng có thể chứa cùng một phản hồi.
  const seen = new Set();
  return result.filter(item => {
    const identity = JSON.stringify([item.timestamp.getTime(), item.row, item.headers]);
    if (seen.has(identity)) return false;
    seen.add(identity); return true;
  });
}

// ID máy được đối chiếu với cột ID trong hồ sơ, không đoán theo tên viết tắt.
function chuanIDChamCong_(value) {
  return String(value == null ? "" : value).trim().replace(/^['’]+/, "").replace(/^0+(?=\d)/, "");
}

function timCotChamCong_(data, required) {
  for (let r = 0; r < Math.min(data.length, 10); r++) {
    const keys = data[r].map(normalizeHeaderKey);
    const cols = required.map(names => keys.findIndex(k => names.map(normalizeHeaderKey).includes(k)));
    if (cols.every(c => c >= 0)) return {row: r, cols};
  }
  throw new Error("Không tìm thấy cột " + required.map(a => a[0]).join(", ") + ". Giữ nguyên dữ liệu cũ.");
}

// Mốc kết thúc ngày công là 02:00:00 sáng hôm sau (bao gồm đúng 02:00).
function ngayCongMCC_(timestamp) {
  const clock = Utilities.formatDate(timestamp, AUTO_LICH_TZ, "HH:mm:ss");
  return Utilities.formatDate(new Date(timestamp.getTime() - (clock <= "02:00:00" ? 86400000 : 0)), AUTO_LICH_TZ, "yyyy-MM-dd");
}

function daGhepLaiCaMCC_(oldRow, newRows) {
  const first = parsePunchDateTime(oldRow[5]), last = parsePunchDateTime(oldRow[6]);
  if (!first || !last) return false;
  const key = ngayCongMCC_(first);
  if (key === String(oldRow[3])) return false;
  return newRows.some(r => r[0] === oldRow[0] && r[3] === key &&
    parsePunchDateTime(r[5]) <= first && parsePunchDateTime(r[6]) >= last && typeof r[7] === "number");
}

function lichThangMCC_(data, month) {
  const map = new Map(), days = [];
  (data[1] || []).forEach((v,c) => {const m=String(v).match(/^Ngày\s+(\d{1,2})$/i);if(m)days.push([c,month+"-"+String(Number(m[1])).padStart(2,"0")]);});
  if(!days.length) throw new Error("Không tìm thấy hàng Ngày trong lịch làm tháng. Giữ bảng công cũ.");
  data.slice(2).forEach(row=>{const id=String(row[0]||"").trim();if(!id)return;days.forEach(([c,d])=>{const key=id+"|"+d;if(map.has(key))throw new Error("Trùng mã nhân viên trong lịch tháng: "+id);map.set(key,String(row[c]||"").trim());});});
  return map;
}

function gioCaMCC_(shift, first, last, count, day) {
  const match=String(shift).match(/(\d{1,2}):([0-5]\d)\s*[-–]\s*(\d{1,2}):([0-5]\d)/);
  if(!match || /OFF/i.test(shift))return {hours:"",reason:"Thiếu ca hợp lệ hoặc OFF trong lịch tháng"};
  const start=Number(match[1])*60+Number(match[2]), end=Number(match[3])*60+Number(match[4]);
  if(start===480 || (start===660 && end===1380))return {hours:12,reason:count<2?"Thiếu quẹt ra; ca cố định 12 giờ":""};
  if(count<2)return {hours:"",reason:"Thiếu quẹt vào/ra"};
  const endTime=new Date(day+"T23:00:00+07:00").getTime();
  if([840,1020,1080].includes(start) && end===1380){
    const normal=Math.max(0,(Math.min(last.getTime(),endTime)-first.getTime())/3600000);
    const ot=Math.max(0,(last.getTime()-endTime-(start===840?1800000:0))/3600000);
    return {hours:Math.round((normal+ot)*100)/100,reason:""};
  }
  return {hours:"",reason:"Ca chưa có quy định tính công/OT: "+shift};
}

function tinhCongTheoID_(raw, profiles, now, schedule) {
  const source = timCotChamCong_(raw, [["ID Người", "ID", "ID chấm công"], ["Tên", "Họ tên"], ["Thời gian", "Ngày giờ", "Timestamp"]]);
  const profile = timCotChamCong_(profiles, [["Mã NV"], ["ID", "ID chấm công", "ID Người"], ["Họ tên", "Họ và tên"]]);
  const profileCols = buildHoSoColumnIndexMap(profiles);
  const [codeCol,idCol,nameCol] = profile.cols;
  const [rawID,rawName,rawTime] = source.cols;
  const people = new Map(), grouped = new Map(), problems = new Map();
  function problem(id, name, reason) {
    const key = [id,name,reason].join("|");
    const p = problems.get(key) || [id,name,reason,0]; p[3]++;problems.set(key,p);
  }
  for (let r = profile.row + 1; r < profiles.length; r++) {
    const row = profiles[r], id = chuanIDChamCong_(row[idCol]), code = String(row[codeCol] || "").trim();
    if (!id || !code) continue;
    const candidates = people.get(id) || [];
    candidates.push({code, name: String(row[nameCol] || "").trim(), active: isNhanVienDangHoatDong_(row,profileCols)});
    people.set(id,candidates);
  }
  const month = Utilities.formatDate(now,AUTO_LICH_TZ,"yyyy-MM");
  let relevant = 0;
  for (let r = source.row + 1; r < raw.length; r++) {
    const row = raw[r];
    if (!row.some(v => v !== "" && v != null)) continue;
    const id = chuanIDChamCong_(row[rawID]), name = String(row[rawName] || "").trim();
    const timestamp = parsePunchDateTime(row[rawTime]);
    if (!timestamp || isNaN(timestamp.getTime())) {problem(id,name,"Không đọc được ngày giờ, dòng " + (r+1));continue;}
    const date = ngayCongMCC_(timestamp);
    if (date.slice(0,7) !== month) continue;
    relevant++;
    const matches = people.get(id) || [];
    if (matches.length !== 1) {problem(id,name,matches.length ? "ID trùng hồ sơ: " + matches.map(p=>p.code).join(", ") : "Chưa có ID trong sheet 02");continue;}
    const person = matches[0];
    if (!person.active) {problem(id,name,"Nhân viên không ở trạng thái hoạt động: " + person.code);continue;}
    const key = person.code + "|" + date;
    const item = grouped.get(key) || {person,id,name,date,times: new Set()};
    item.times.add(timestamp.getTime()); grouped.set(key,item);
  }
  const detailRows = Array.from(grouped.values()).sort((a,b)=>(a.person.code+'|'+a.date).localeCompare(b.person.code+'|'+b.date)).map(item=>{
    const times = Array.from(item.times).sort((a,b)=>a-b), first = new Date(times[0]), last = new Date(times[times.length-1]);
    const firstClock = Utilities.formatDate(first,AUTO_LICH_TZ,"HH:mm:ss");
    const fixed12 = firstClock > "02:00:00" && firstClock <= "08:00:00";
    if(times.length<2) problem(item.id,item.name,"Chỉ có một thời điểm quẹt ngày " + item.date + (fixed12 ? "; tính 12 giờ theo quy định ca sáng, cần kiểm tra quẹt ra" : "; chưa tính giờ"));
    const pay = schedule ? gioCaMCC_(schedule.get(item.person.code+"|"+item.date),first,last,times.length,item.date) : null;
    if(pay && pay.reason)problem(item.id,item.name,item.date+": "+pay.reason);
    return [item.person.code,item.person.name,item.name,item.date,Utilities.formatDate(new Date(item.date+"T12:00:00+07:00"),AUTO_LICH_TZ,"EEE"),first,last,
      pay ? pay.hours : fixed12 ? 12 : times.length<2 ? "" : Math.round((last-first)/36000)/100,times.length];
  });
  return {detailRows,problems:Array.from(problems.values()),relevant};
}

function tongHopCongTheoID_() {
  const ss = SpreadsheetApp.getActive();
  const raw = ss.getSheetByName("Chấm Công") || ss.getSheetByName("Cham Cong") || ss.getSheetByName("ChamCong");
  const profiles = ss.getSheetByName("02_HoSoNhanVien");
  if (!raw || !profiles) throw new Error("Cần sheet Chấm Công và 02_HoSoNhanVien. Nhập file máy chấm công trước.");
  const now = new Date();
  const monthly=ss.getSheetByName("Tổng Hợp Lịch Làm - "+Utilities.formatDate(now,AUTO_LICH_TZ,"MM/yyyy"));
  if(!monthly)throw new Error("Thiếu sheet lịch làm tháng hiện tại. Giữ bảng công cũ.");
  const schedule=lichThangMCC_(monthly.getDataRange().getValues(),Utilities.formatDate(now,AUTO_LICH_TZ,"yyyy-MM"));
  const result = tinhCongTheoID_(raw.getDataRange().getValues(),profiles.getDataRange().getValues(),now,schedule);
  let sheet = ss.getSheetByName("10_TongHopCongThang");
  if (!sheet) sheet = batBuocSheetGoc_(ss,"10_TongHopCongThang");
  // Báo ID chưa ghép tại K:N, không xóa bảng công đang có khi nguồn rỗng.
  const diagnostics = [["ID máy", "Tên trên máy", "Cần kiểm tra", "Số dòng"]].concat(result.problems);
  if(sheet.getMaxColumns()<14)sheet.insertColumnsAfter(sheet.getMaxColumns(),14-sheet.getMaxColumns());
  if(sheet.getMaxRows()<diagnostics.length+3)sheet.insertRowsAfter(sheet.getMaxRows(),diagnostics.length+3-sheet.getMaxRows());
  if (!result.relevant) { Logger.log("CHƯA CÓ CÔNG THÁNG " + Utilities.formatDate(now,AUTO_LICH_TZ,"MM/yyyy") + ": giữ nguyên bảng công cũ, tiếp tục cập nhật lịch và doanh thu."); return {unchanged:true,reason:"missing-current-month-attendance"}; }
  const previous = sheet.getDataRange().getValues();
  const monthLabel = Utilities.formatDate(now,AUTO_LICH_TZ,"MM/yyyy");
  const merged = new Map(result.detailRows.map(r=>[r[0]+"|"+r[3],r]));
  if (String((previous[0]||[])[0]).includes(monthLabel)) previous.slice(2).forEach(row=>{
    if (!row[0] || !/^\d{4}-\d{2}-\d{2}$/.test(String(row[3]))) return;
    const key = row[0]+"|"+row[3], next = merged.get(key);
    // Giữ dòng thiếu nguồn; kết quả đủ nguồn được tính lại theo quy định mới, kể cả giảm OT.
    if (!next && daGhepLaiCaMCC_(row,result.detailRows)) return;
    if (!next || next[7] === "") merged.set(key,row.slice(0,9));
  });
  const details = Array.from(merged.values()).sort((a,b)=>(a[0]+'|'+a[3]).localeCompare(b[0]+'|'+b[3]));
  if (!details.length) {
    sheet.getRange(1,11,Math.max(sheet.getLastRow(),diagnostics.length),4).clearContent();
    sheet.getRange(1,11,diagnostics.length,4).setValues(diagnostics);
    thongBaoAnToan_("Chưa ghép được nhân viên. Xem cột K:N sheet 10 để sửa ID; dữ liệu công cũ được giữ.");
    return;
  }
  const totals = new Map();
  details.forEach(row=>{
    const item=totals.get(row[0])||{code:row[0],name:row[1],days:0,hours:0,complete:0};
    item.days++;
    if(typeof row[7]==="number") {item.hours+=row[7];item.complete++;}
    totals.set(row[0],item);
  });
  const summary=Array.from(totals.values()).map(t=>[t.code,t.name,t.days,t.complete ? Math.round(t.hours*100)/100 : "",t.complete ? Math.round(t.hours/t.complete*100)/100 : ""]);
  const summaryStart=details.length+5, needRows=Math.max(summaryStart+summary.length+1,diagnostics.length);
  if(sheet.getMaxRows()<needRows)sheet.insertRowsAfter(sheet.getMaxRows(),needRows-sheet.getMaxRows());
  if(sheet.getMaxColumns()<14)sheet.insertColumnsAfter(sheet.getMaxColumns(),14-sheet.getMaxColumns());
  sheet.getDataRange().breakApart();sheet.clear();
  sheet.getRange(1,1).setValue("TỔNG HỢP CHẤM CÔNG THÁNG " + monthLabel);
  sheet.getRange(1,1,1,9).merge();
  sheet.getRange(2,1,1,9).setValues([["Mã NV","Họ tên","Tên trên máy chấm công","Ngày","Thứ","Quẹt đầu","Quẹt cuối","Giờ công","Số lượt quẹt"]]);
  sheet.getRange(3,1,details.length,9).setValues(details);
  setNumberFormatSafe_(sheet.getRange(3,6,details.length,2),"dd/MM/yyyy HH:mm:ss");
  setNumberFormatSafe_(sheet.getRange(3,8,details.length,1),"0.00");
  sheet.getRange(summaryStart,1).setValue("Tổng theo nhân viên");
  sheet.getRange(summaryStart,1,1,5).merge();
  sheet.getRange(summaryStart+1,1,1,5).setValues([["Mã NV","Họ tên","Số ngày có quẹt","Tổng giờ","Giờ TB/ngày đủ quẹt"]]);
  sheet.getRange(summaryStart+2,1,summary.length,5).setValues(summary);
  setNumberFormatSafe_(sheet.getRange(summaryStart+2,4,summary.length,2),"0.00");
  sheet.getRange(1,11,diagnostics.length,4).setValues(diagnostics);
  sheet.getRange(diagnostics.length+2,11).setValue("Ca lấy từ lịch tháng theo mã NV và ngày. Ca bắt đầu 08h và ca 11–23: 12 giờ, không OT. Ca 14–23: OT từ 23:30; ca 17/18–23: OT từ 23:00. Quẹt đến 02:00 thuộc ngày trước. H = giờ thường + OT, chưa nhân hệ số.");
  sheet.getRange(diagnostics.length+2,11,1,4).merge().setWrap(true);
  thongBaoAnToan_("Đã tính " + details.length + " ngày công cho " + summary.length + " nhân viên. Có " + result.problems.length + " mục cần kiểm tra tại K:N sheet 10.");
}

// Chẩn đoán chỉ đọc: không tạo bản sao, không cập nhật dữ liệu.
function kiemTraHoSoNV001() {
  const sheet=SpreadsheetApp.getActive().getSheetByName("02_HoSoNhanVien");
  if(!sheet)throw new Error("Không tìm thấy sheet 02_HoSoNhanVien");
  SpreadsheetApp.flush();
  const range=sheet.getDataRange(), values=range.getValues(), formulas=range.getFormulas();
  const cols=buildHoSoColumnIndexMap(values);
  Logger.log("Dòng tiêu đề="+(cols.headerRow+1)+"; dòng nhân viên đầu="+(cols.dataStartRow+1)+"; cột mã="+(cols.maNV+1)+"; cột trạng thái="+(cols.trangThai+1)+"; cột lương="+(cols.luongCoBan+1));
  for(let r=cols.dataStartRow;r<Math.min(values.length,cols.dataStartRow+3);r++) {
    const row=values[r];
    Logger.log(JSON.stringify({dong:r+1,maNV:row[cols.maNV],congThucMa:formulas[r][cols.maNV],hoTen:row[cols.hoTen],trangThai:row[cols.trangThai],duocTinh:isNhanVienDangHoatDong_(row,cols),luongCoBan:row[cols.luongCoBan]}));
  }
  const found=values.slice(cols.dataStartRow).filter(r=>String(r[cols.maNV]||"").trim()==="NV001");
  Logger.log("Số hồ sơ có mã NV001="+found.length);
}

// Cùng quy tắc với COGS tổng hợp: lịch tháng, hồ sơ, cấu hình ca; tính đến hôm nay.
function duLieuCOGSNhanVienTuLichThang_() {
 const ss=SpreadsheetApp.getActive(), now=new Date();
 const month=Utilities.formatDate(now,AUTO_LICH_TZ,"MM/yyyy");
 const hs=ss.getSheetByName("02_HoSoNhanVien"),cfg=ss.getSheetByName("09_CauHinhLuong"),schedule=ss.getSheetByName("Tổng Hợp Lịch Làm - "+month);
 if(!hs||!cfg||!schedule)throw new Error("Thiếu hồ sơ, cấu hình ca hoặc lịch tháng để tính COGS nhân viên.");
 const profiles=hs.getDataRange().getValues();
 const year=Number(Utilities.formatDate(now,AUTO_LICH_TZ,"yyyy")),m=Number(Utilities.formatDate(now,AUTO_LICH_TZ,"MM"));
 const employees=buildCOGSEmployeeMap_(profiles,buildHoSoColumnIndexMap(profiles),new Date(year,m,0).getDate());
 const shifts=buildCOGSShiftMaps_(cfg.getDataRange().getDisplayValues()),data=schedule.getDataRange().getDisplayValues();
 const day=Number(Utilities.formatDate(now,AUTO_LICH_TZ,"dd")), cols=[];
 (data[1]||[]).forEach((v,c)=>{const match=String(v).trim().match(/^Ngày\s+(\d{1,2})$/i);if(match&&Number(match[1])<=day)cols.push(c);});
 if(!cols.length)throw new Error("Lịch tháng thiếu cột ngày. Giữ dữ liệu cũ.");
 const costs={},seen=new Set();Object.keys(employees).forEach(id=>costs[id]=0);
 data.slice(2).forEach(row=>{const id=String(row[0]||"").trim(),emp=employees[id];if(!emp)return;if(seen.has(id))throw new Error("Trùng mã trong lịch tháng: "+id);seen.add(id);
 cols.forEach(c=>{const shift=String(row[c]||"").trim();if(!shift||shift.toUpperCase()==="OFF")return;costs[id]+=Math.round(emp.loaiLuong==="Tháng"?emp.chiPhiNgayLuongThang:getCOGSShiftHours_(shift,shifts)*emp.donGia);});});
 return [Array(19).fill("")].concat(Object.keys(costs).map(id=>{const row=Array(19).fill("");row[0]=id;row[18]=costs[id];return row;}));
}

// Chạy một lần sau khi thay Mã.gs. Chỉ xóa các tab 07 cũ và bản sao có tên xác định.
function xoaSheet07Cu() {
 const ss=SpreadsheetApp.getActive();
 const names=["07_COGS_NhanSu","07_COTS_NhanSu","Bản sao của 07_COGS_NhanSu","Bản sao của 07_COTS_NhanSu"];
 const targets=ss.getSheets().filter(sh=>names.includes(sh.getName()));
 if(!ss.getSheetByName("12_COGS_TongHop"))throw new Error("Chưa có 12_COGS_TongHop; chưa xóa.");
 const refs=[];
 ss.getSheets().filter(sh=>!names.includes(sh.getName())&&!sh.getName().startsWith("__GIU_CU_")).forEach(sh=>{
 sh.getDataRange().getFormulas().forEach((row,r)=>row.forEach((f,c)=>{if(f&&names.some(n=>f.includes(n)))refs.push(sh.getName()+" dòng "+(r+1)+" cột "+(c+1));}));});
 if(refs.length)throw new Error("Chưa xóa vì còn công thức tham chiếu sheet 07: "+refs.slice(0,12).join("; "));
 targets.forEach(sh=>ss.deleteSheet(sh));
 Logger.log("Đã xóa "+targets.length+" tab 07 cũ. Dùng 12_COGS_TongHop và lịch tháng.");
}

// Chạy một lần: dọn đúng dòng mã lỗi rỗng trên lịch tháng gốc, không tạo tab.
function suaRefLichThangTaiCho() {
 const lock=LockService.getScriptLock();lock.waitLock(30000);
 try {
 const ss=SpreadsheetApp.getActive();
 const name="Tổng Hợp Lịch Làm - "+Utilities.formatDate(new Date(),AUTO_LICH_TZ,"MM/yyyy");
 const sh=ss.getSheetByName(name);
 if(!sh)throw new Error("Không tìm thấy sheet gốc "+name);
 const data=sh.getDataRange().getValues();
 const cleaned=boDongLoiRongLichThang_(data,data);
 const kept=new Set(cleaned), remove=[];
 data.forEach((row,r)=>{if(!kept.has(row))remove.push(r+1);});
 // Không xóa hàng vật lý để không làm dịch chuyển công thức tham chiếu.
 remove.forEach(r=>sh.getRange(r,1,1,data[r-1].length).clearContent());
 SpreadsheetApp.flush();
 Logger.log("Đã dọn "+remove.length+" dòng mã lỗi rỗng trên sheet gốc. Giữ nguyên dòng NV001 và toàn bộ ca/lương.");
 }finally{lock.releaseLock();}
}

function batBuocSheetGoc_(ss,name) {
 const sheet=ss.getSheetByName(name);
 if(!sheet)throw new Error("Thiếu sheet gốc: "+name+". Đã dừng; không tạo sheet mới hoặc dùng bản sao.");
 return sheet;
}

function chiSoChiPhiGoc_(cost,revenue,target) {
 const c=Number(cost),r=Number(revenue),t=Number(target);
 if(!Number.isFinite(c)||!Number.isFinite(r)||!Number.isFinite(t))throw new Error("Chi phí/doanh thu/target không phải số hợp lệ.");
 return {ratio:r===0?0:c/r,difference:c-r*t};
}

function kiemTraDashboardRieng_(snapshot) {
 try {
  kiemTraGiuCu_(snapshot.name,snapshot.values,snapshot.sheet.getDataRange().getValues());
  return true;
 } catch(error) {
  // Không bỏ bảo vệ dữ liệu: phục hồi riêng Dashboard, giữ kết quả các bảng đã kiểm tra.
  phucHoiGiaoDich_({snapshots:new Map([[snapshot.name,snapshot]])});
  const message="DASHBOARD ĐANG GIỮ SỐ CŨ — lượt cập nhật này chưa được áp dụng lên Dashboard. Kiểm tra doanh thu theo ngày ở 12_COGS_TongHop cột C. Lý do: "+error.message;
  snapshot.sheet.getRange("A2").setValue(message).setWrap(true);
  snapshot.sheet.setRowHeight(2,60);
  Logger.log(message);
  SpreadsheetApp.getActive().toast("Lịch, COGS và chấm công đã qua kiểm tra. Dashboard giữ số cũ; xem thông báo tại A2.","Cần kiểm tra nguồn Dashboard",15);
  return false;
 }
}

function cuaSoCapNhatLichMoi_(now) {
 const current=getCurrentRegistrationWindow_(now);
 return {start:new Date(current.start.getTime()-7*86400000),end:now,allowNextWeek:true,minimumWeek:buildWeekKey(now)};
}
function napDangKyMoiVaTaoLich_() {
 const ss=SpreadsheetApp.getActive();
 const imported=taoDangKyLichTheoChuKy_(cuaSoCapNhatLichMoi_(new Date()),true);
 if(!imported || !imported.ok){
  if (giaoDichGiuCu_) saoLuuTruocCapNhat_("schedule");
  donDongNgoaiHoSoLichLam_(ss.getSheetByName("04_LichLam"), ss.getSheetByName("02_HoSoNhanVien"));
  Logger.log("Giữ nguyên lịch đang có: "+(imported&&imported.message||"Chưa có đăng ký phù hợp"));
  return {ok:true,unchanged:true};
 }
 SpreadsheetApp.flush();
 return taoLichLam(true);
}

// Chạy một lần. Chỉ xóa bảng chi phí riêng đã bỏ khỏi luồng cập nhật.
function xoaSheetChiPhiNhanSuCu() {
 const lock=LockService.getScriptLock();lock.waitLock(30000);
 try {
 const ss=SpreadsheetApp.getActive(),name="chi phí nhân sự 1 tháng";
 const target=ss.getSheetByName(name);
 if(!target){Logger.log("Sheet chi phí cũ đã được xóa.");return;}
 if(!ss.getSheetByName("12_COGS_TongHop"))throw new Error("Thiếu sheet COGS chính; chưa xóa.");
 const refs=[];
 ss.getSheets().filter(sh=>sh.getSheetId()!==target.getSheetId()).forEach(sh=>{
 sh.getDataRange().getFormulas().forEach((row,r)=>row.forEach((f,c)=>{if(f&&f.toLowerCase().includes(name))refs.push(sh.getName()+" dòng "+(r+1)+" cột "+(c+1));}));});
 if(refs.length)throw new Error("Còn công thức phụ thuộc bảng chi phí tại: "+refs.slice(0,10).join("; ")+". Chưa xóa để tránh #REF!.");
 ss.deleteSheet(target);
 Logger.log("Đã xóa sheet chi phí nhân sự 1 tháng. Giữ nguyên 12_COGS_TongHop.");
 }finally{lock.releaseLock();}
}

// Chạy một lần: thay hai hàm cập nhật trùng bằng một lịch mỗi giờ.
function DQ_TOI_UU_TRIGGER_QUAN(){
 const aliases=['capNhatTatCa','capNhatHeThong'];
 const old=ScriptApp.getProjectTriggers().filter(t=>aliases.includes(t.getHandlerFunction()));
 const fresh=ScriptApp.newTrigger('capNhatHeThong').timeBased().everyHours(1).create();
 old.forEach(t=>ScriptApp.deleteTrigger(t));
 if(!ScriptApp.getProjectTriggers().some(t=>t.getHandlerFunction()===AUTO_LICH_WEEKLY_HANDLER))ScriptApp.newTrigger(AUTO_LICH_WEEKLY_HANDLER).timeBased().inTimezone(AUTO_LICH_TZ).onWeekDay(ScriptApp.WeekDay.SATURDAY).atHour(22).nearMinute(1).create();
 console.log('Đã cài một lịch cập nhật mỗi giờ; bỏ cập nhật toàn bộ khi mở file. Giữ trigger chấm công, nhân sự và chốt lịch.');
}
