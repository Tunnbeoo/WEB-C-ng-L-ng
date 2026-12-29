# CHANGELOG.md — Lịch sử thay đổi đáng chú ý

## [2026-12-29] — Sửa triệt để logic chấm công ca gãy 4+/3/2 quẹt, khớp biệt danh hồ sơ & xuất Excel 2 dòng/ngày
- **Bộ tính giờ ca gãy (`Attendance.html`)**:
  - Thêm `fmtHM`, `clusterPunches(punches, 30)` (gộp quẹt đúp `<= 30 phút` như `14:03/14:09`, `17:55/18:02`) và `analyzeDailyPunches()` (bọc `calc12hSplitShift`), mở rộng mốc xuống ca sáng tới `16:30` (bắt buộc nghỉ `>= 30 phút`, mỗi nửa ca `>= 1h`) và áp dụng chung cho mọi nhóm (`OL`, `FT`, `PT`, `CHƯA CÓ HS`).
  - Xử lý thiếu quẹt giữa trên ca sáng–tối (`Vào < 11:00`): 3 cụm ra `>= 19:00` → trừ `3h` nghỉ + cảnh báo thiếu lượt lên/xuống giữa ca; 3 cụm ra `<= 18:30` → tính nửa sáng + cảnh báo thiếu giờ ra ca chiều; 2 cụm `08–23` `> 12h` → trừ `3h` nghỉ + cảnh báo thiếu 2 lượt giữa. Không trừ oan 3h nghỉ trên ca chiều 3 lượt.
  - Bổ sung quy tắc `FT 9h làm ca gãy 12h` (ngày thường vẫn chuẩn FT `9h`, không cắt trần PT `23:30`/`23:59`; ngày ca gãy `08–23` tự tính tối đa `12h`), áp dụng cắt trần PT chỉ lên Ca 2, xuất `shifts[]` cân bằng tổng giờ và hiển thị `Các lần quẹt` trong `openAttRowEditor` & `renderOver12Tab`.
- **Khớp biệt danh & alias hồ sơ (`Attendance.html`, `Index.html`)**:
  - Thêm `aliases: ["Tunn"]` cho `BASE_PAYROLL_PROFILES.NVK["59"]`, gộp/đồng bộ `aliases` qua `mergePayrollProfiles` & `dqBuildAttendanceSyncProfiles()` (từ `batches` & `employeeAliases`), thêm `profileCoreNameTokens()` & `profileMatchesBranchName()` (giữ guard chặn trùng khác chi nhánh & ID tái sử dụng khác tên).
- **Backend & Mock Server (`Mã.js`, `tests/server.js`)**:
  - Lưu `shifts[]` (`> 1`) và `punches` trong `parseAttendance` và `/api/admin/import` (đồng bộ thêm `batch.rows` & `employeeGroups` trên mock server); cập nhật `/api/admin/payroll/recalc-from-profile` tính theo `r.shifts` và bảo toàn trần `FT 9h làm ca gãy 12h`.
- **Xuất Excel 2 dòng/ngày & hiển thị UI (`Index.html`)**:
  - `dqBuildDongQueWorkbookSheets` (và `dqBuildHoursOnlyWorkbookSheets` dùng chung) xuất 2 dòng cùng ngày cho mọi ngày `shifts.length > 1` (`=A<prev>`, giữ 7 cột chuẩn, cập nhật động `tcTotalRow` liên kết `BL`, tương thích nạp ngược WB2).
  - Hiển thị `Quẹt:` trong `editAttendance` & modal `Chi tiết`, sửa chip thiếu giờ vào/ra thành `(—–23:49)` / `(17:02–—)`, và chỉ gắn badge `Đổi giờ` khi `r.adjusted === true`.
- **Kiểm thử**: Bổ sung `Req 22` trong `tests/payroll-v2-rules.test.js` (`19/19` PASS); xác minh file thật `1_-25_T12.xls` (`0` rớt hồ sơ, `Tunn` `216,43h`), trình duyệt `/browser` Light/Dark/Mobile `390×844` (`0` lỗi console/HTTP), và `node scripts/daily-health-check.js` (`18/18` suites PASS, `HEALTH_STATUS=OK`).

## [2026-12-28] — Hoàn thiện 18/18 test suites tự chứa trên Remote & GitHub Actions CI (`HEALTH_STATUS=OK`, `0` bỏ qua)
- **Script GAS chi nhánh trong repo (`sheet/Cay Tram/Mã.js`, `sheet/LVT/Mã.js`, `.claspignore`, `tests/registration-rollover.test.js`)**:
  - Đưa bản sạch không chứa secret/PII của `NVK` (`Cay Tram`) và `LVT` kèm đầy đủ bản vá chốt lịch/dọn cột `"Đăng kí lịch"`, lọc NV mồ côi `04_LichLam` (cả khi `03_DangKyLich` trống/lỗi và `capNhatHeThong()` end-to-end), và sửa `normalizeScheduleDate()` theo `Asia/Ho_Chi_Minh` (chống lệch 1 ngày khi chạy trên máy Linux UTC).
  - Thêm `sheet/**` vào `.claspignore` để không đẩy nhầm lên project Web App GAS; cập nhật `tests/registration-rollover.test.js` fallback tự động về `sheet/` trong repo.
- **Fixture tổng hợp cho đối chiếu (`tests/fixtures/reconcile-fixtures.js`, `tests/reconcile.test.js`)**:
  - Hỗ trợ ô công thức `<f>` + `<v>` trong `buildMinimalXlsx`, bổ sung `buildSyntheticReferenceWorkbooks()` (0 PII) tự động kích hoạt khi không có file local Windows (`DQ_TEST_WB1` / `DQ_TEST_WB2`).
- **Health check & CI (`scripts/daily-health-check.js`, `.github/workflows/deploy-gas.yml`, `tests/mobile-pwa.test.js`)**:
  - Sửa `fetchGithubActions()` follow HTTP redirect `301/302/307/308` + fallback `gh api`, thêm kiểm tra cú pháp `sheet/Cay Tram/Mã.js` & `sheet/LVT/Mã.js`.
  - Gỡ bỏ skip block trong `.github/workflows/deploy-gas.yml` để GitHub Actions chạy đủ **18/18 test suites (0 skipped)** và cập nhật assertion trong `tests/mobile-pwa.test.js`.

## [2026-12-25] — Doanh thu đủ ngày + tự động cập nhật 1h, Tự động đăng nhập Zalo & Tích hợp trọn vẹn `Auto gửi` vào Web
- **Doanh thu (`Mã.js`, `Index.html`, `tests/server.js`)**:
  - Thêm `dqParseRevenueDate_()` hỗ trợ `Date` gốc Google Sheets và mọi định dạng `d/m/yyyy`, `dd/mm/yyyy`, `yyyy-mm-dd`, `dd-mm-yyyy`, `dd.mm.yyyy`, `d/m/yy`; tính `total = rawTotal || (cash + hkd + transfer)`, gộp trùng và sắp xếp tăng dần; áp dụng chung cho `dqRevenueData_()` và `dqMonthRows_()` (`COGS ngày`).
  - Nâng cấp `DQ_CAP_NHAT_MOI_GIO()` làm mới đồng thời `COGS ngày` và `dqRevenueData_(true)` mỗi 1 giờ (`CacheService` TTL `3600s`), bổ sung `/api/admin/revenue/setup-hourly`.
  - Bỏ giới hạn `daily.slice(-60)` trên biểu đồ doanh thu `Index.html`, hiển thị số ngày đã có / tổng ngày trong tháng, thêm nút `Cập nhật ngay`, `Bật tự động mỗi 1h`, timer tự động làm mới mỗi `1 giờ` (`dqEnsureRevenueHourlyTimer_`), và sửa `hubLineChart()` căn lề trục X (`L=16, R=16`, `start`/`end` ở 2 đầu, bỏ tick kế cuối khi `< 56px` để chống cắt mép và đè nhãn cuối).
- **Tự động đăng nhập Zalo & Tích hợp `Auto gửi` (`Auto gửi/server.mjs`, `Auto gửi/cloud-bridge.mjs`, `Mã.js`, `Index.html`, `tests/server.js`)**:
  - Bổ sung tự động kết nối lại theo backoff (`15s..5m`), watchdog 5 phút tự khôi phục phiên `session.dpapi`, tự làm mới cookie mỗi 30 phút, tự kết nối lại trước khi gửi tin (`allowWhileSending: true` tránh deadlock), và cài `AutoGuiZalo_AutoStart.vbs` vào Windows Startup để chạy nền tự động.
  - Mở rộng `cloud-bridge` đồng bộ tất cả lịch (`work-schedule`, `salary-advance`, lịch tự tạo) và luồng QR riêng qua `CacheService` (`DQ_ZALO_QR`); hỗ trợ đầy đủ thao tác từ Web (`reconnect`, `loginQr`, `checkGroup`, `create`, `save`, `delete`, `sendNow`), 4 kiểu lặp (`weekly`, `daily`, `monthly`, `once`), thêm/sửa/xóa nhóm nhận và quét QR trực tiếp trong Web Công Lương.
- **Kiểm thử**: Thêm `tests/revenue-zalo-integration.test.js` (`6/6` PASS), `Auto gửi` tests (`28/28` PASS), toàn bộ `18/18` suites `tests/*.test.js` PASS (`0` failed).

## [2026-12-23] — Hệ thống tự động báo cảnh báo GAS (`Zalo → Email → Web/Mobile`) & Antigravity Automation kiểm tra sức khỏe hàng ngày
- **GAS Auto-Alert Engine (`Mã.js`)**:
  - Thêm `dqGetAlertAutoConfig_()`, `dqSaveAlertAutoConfig_()`, `dqBuildDailyAnomalyReport_()` (quét cảnh báo hệ thống, trùng ID, thiếu giờ vào/ra, lệch hồ sơ `OL/FT` trên các kỳ chưa chốt và kết nối Google Sheets) và `dqDispatchAutoAlerts_()` theo chuỗi dự phòng: **1. Zalo (`DQ_ZALO_CMD_*`) → 2. Email dự phòng (`MailApp.sendEmail` khi Zalo offline) → 3. Chuông Web/Mobile (`addWebNotice`)**, giữ im lặng khi `0` lỗi (`silentWhenZero: true`).
  - Cập nhật `DQ_KIEM_TRA_DINH_KY_HANG_NGAY()` & `DQ_KHOI_TAO_TRIGGERS()` (mặc định `8:00`), bổ sung `/api/admin/alerts/auto-config` (đọc không khóa) và `/api/admin/alerts/auto-run`.
- **Giao diện & Mock Server (`Index.html`, `tests/server.js`)**:
  - Thêm nút **`Cài đặt tự động báo`** (`#alertAutoCfgBtn`) và hộp thoại `openAutoAlertConfigModal()` trên tab `Cảnh báo` (Light/Dark/Mobile `390×844`), kèm nút **`Chạy quét & gửi thử ngay`**.
  - Bổ sung mock `/api/admin/alerts/auto-config` và `/api/admin/alerts/auto-run` trong `tests/server.js`.
- **Kiểm tra sức khỏe & Automation (`scripts/daily-health-check.js`, `.claspignore`, `dongque-daily-health-check`)**:
  - Thêm `scripts/daily-health-check.js` kiểm tra cú pháp, `vm.Script`, chạy toàn bộ `tests/*.test.js`, kiểm tra Git & GitHub Actions (`HEALTH_STATUS=OK`); thêm `scripts/**` vào `.claspignore`.
  - Tạo Antigravity Scheduled Automation **`Kiểm tra sức khỏe Web Công Lương hàng ngày`** (`08:00` sáng `Asia/Ho_Chi_Minh`, mặc định tắt chờ người dùng bật).
- **Kiểm thử**: Bổ sung `tests/auto-alerts.test.js` (`4/4` PASS); `node scripts/daily-health-check.js` đạt `17/17` suites PASS (`0` failed); kiểm thử trình duyệt `http://127.0.0.1:4173` (`0` lỗi console/HTTP).

## [2026-12-22] — Chi tiết công từng ngày trên Mobile App, Auto-Deploy GAS & Nạp file Đồng phục (`Cấp Phát` / `Tổng Hợp` · `đã thu` / `chưa thu` · ghép tên)
- **Mobile App (`mobile-app/js/views/manager.js`, `mobile-app/js/views/employee.js`, `mobile-app/sw.js`)**:
  - Sửa lỗi hiển thị *"Chưa có dòng công chi tiết từng ngày"* trên Mobile App do đọc `emp.batch?.rows` (bị strip trong `/api/admin/state`) và `entry.dailyRows` thay vì `emp.rows` / `entry.rows`.
  - Hiển thị đầy đủ giờ vào/ra, nhiều ca, `r.regular`, `r.ot`, nhãn `Lễ x2`, cảnh báo/ghi chú và số ngày làm thực tế; nâng cache SW lên `dq-mobile-v2`.
- **Tự động hóa GAS (`.github/workflows/deploy-gas.yml`, `.claspignore`)**:
  - Thêm workflow CI/CD tự động kiểm tra cú pháp, `vm.Script`, chạy các suite tự chứa trong `tests/*.test.js` (bỏ qua 2 suite phụ thuộc fixture ngoài repo trên CI), sau đó tự động `npx -y @google/clasp@3.4.1 push --force` & `deploy -i <liveDeploymentId>` (tương thích `~/.clasprc.json` v3 và giữ nguyên URL `/exec`) mỗi khi push `master` (dùng secret `CLASP_RC_JSON`); thêm `.github/**` vào `.claspignore`.
- **Nạp file Đồng phục (`Index.html`, `Mã.js`, `tests/server.js`)**:
  - Thêm `DQPayrollDaily.parseAdvanceUniformSheets` & `DQPayrollDaily.matchUniformEmployee` hỗ trợ cấu trúc `Cấp Phát` + `Tổng Hợp` + `DM Giá` song song với mẫu cũ (và fallback `Tổng Hợp` ngay cả khi có sheet `Kiểm áo đồng phục`).
  - Tự động đọc cột `Ghi chú thu/ chưa thu` (`đã thu` → **không trừ vào bảng lương**, chỉ ghi sổ đồng phục kèm phương thức `tài khoản`/`tiền mặt`; `chưa thu` → **trừ trực tiếp vào bảng lương**), khử trùng lặp dòng trên `Tổng Hợp`, bỏ qua dòng chuyển chi nhánh (`LVT | LVT`), chống trừ trùng khi nạp lại cùng file, không rớt nhân viên họ `Tống`, không nhầm `"Đôi giày"`/`"chờ đối chiếu"` thành đổi áo 0đ, và xử lý đúng dòng hỗn hợp đổi áo + phát tạp dề.
  - Tự động ghép nhân viên theo tên từ bảng chấm công khi không nhớ ID số (`MD`, `thanhtu`, `gianghi`, `thiloan`, `hanni`, bao gồm hậu tố bộ phận nhiều từ như `Đức Tiếp Thực` và chuẩn hóa chữ hoa trong `Mã.js`/`tests/server.js`), kèm bảng xem trước & dropdown chọn lại NV trên `#dedImportBtn` (hỗ trợ cả ghép khác chi nhánh và bỏ chọn sạch).
- **Kiểm thử**: Bổ sung Test 7 (`tests/mobile-pwa.test.js` `7/7` PASS), `Req 20` & `Req 21` (gồm test thực thi trực tiếp `Mã.js` trên GAS mock VM cho `/api/admin/deductions/import-batch` + `calculate()`, `tests/payroll-v2-rules.test.js` `18/18` PASS); `16/16` suites `tests/*.test.js` PASS (`0` failed), `node -c` & `vm.Script` sạch.

## [2026-12-22] — Tách triệt để `Ở lại (OL · 12h)` vs `FT`, chuẩn hóa Single Source of Truth `Team` & đối chiếu/tính lại giờ công
- **Backend & Mock Server (`Mã.js`, `tests/server.js`)**:
  - Chuẩn hóa `44` bản ghi `seed.salaryProfiles` (`ftKind: "stay"` / `12h` → `employment: "OL"`).
  - Thêm `dqCanonicalizeEmploymentFields_`, `dqSyncProfileFromGroup_`, `dqSyncOpenTermsForEmployee_` để đồng bộ 2 chiều giữa `employeeGroups` (`manual: true` ưu tiên cao nhất), `salaryProfiles`, `hrProfiles` và `terms` các kỳ chưa chốt.
  - Bảo vệ `prevIsManual` trên `salaryProfiles` và ép `positionCode = "OL"` trong `/api/admin/import-salary-sheet`; thêm `"maintenance"` vào `dqEmployeeGroups_()` và trả `team`/`employment` trong `batches.employees[]`.
  - Thêm API `/api/admin/payroll/recalc-from-profile` để tính lại các ngày công chưa chỉnh tay theo hồ sơ hiện tại (tận dụng `in`/`out`, từ chối kỳ đã chốt).
- **Chấm công (`Attendance.html`)**:
  - Chuẩn hóa `31` bản ghi `BASE_PAYROLL_PROFILES` (`workType: "OL"`), ép bất biến `OL` trong `normalizePositionCode` & `mergePayrollProfiles`, và không cho `tryMergeWorkbookProfiles()` ghi đè hồ sơ `manual: true` từ Web.
  - Thêm kiểm tra khớp tên (`profileNameScore >= 45`) trong `getPayrollProfile()` kể cả khi đã chọn chi nhánh (chống ghép nhầm ID trùng giữa `NVK|2` và `CTDM|2`), cập nhật nhãn `Ở lại (OL 12h)`, và cảnh báo khi `Bộ phận` máy chấm công lệch `Team` hồ sơ Web.
- **Giao diện Web & Mobile (`Index.html`, `mobile-app/js/views/manager.js`)**:
  - Hợp nhất đồng bộ hồ sơ sang `Attendance.html` qua `dqBuildAttendanceSyncProfiles()`; bỏ nhãn ghép `"FT 12h / ở lại"` thay bằng `"Ở lại (OL · 12h)"`.
  - Thêm `dqDetectAttendanceRowMismatch()` hiển thị banner & badge cảnh báo lệch Team/OL-FT trên `Bảng lương`, `Chi tiết`, `Chỉnh sửa giờ công` (Light/Dark) kèm nút **"Tính lại theo hồ sơ hiện tại"**; bổ sung `employment` vào `getScopedEmployees()` của Mobile App.
- **Kiểm thử**: Bổ sung `Req 19` trong `tests/payroll-v2-rules.test.js` (`16/16` PASS), `16/16` suites `tests/*.test.js` PASS (`0` failed), `node -c` & `vm.Script` sạch, kiểm thử trình duyệt thật `http://127.0.0.1:4173/` & `Attendance.html` (Light/Dark/Mobile `390×844`: `0` lỗi console/HTTP).

## [2026-12-22] — Nâng cấp Mobile App & Backend: Trạng thái nhân sự, Điều chuyển chi nhánh, Team `Sửa chữa`, 3 tùy chọn nghỉ việc & Dashboard 4 chi nhánh
- **Backend dùng chung (`Mã.js`, `tests/server.js`)**:
  - Hỗ trợ team `maintenance` (`Sửa chữa`) trong `dqSaveEmployeeGroup_`, `/api/admin/employee-groups-bulk` và `/api/admin/hr/profile`.
  - Theo dõi điều chuyển chi nhánh (`transferredFrom`, `transferredAt`, `transferNote`) và trạng thái nhân sự (`active` Đang làm / `on_leave` Tạm nghỉ / `resigned` Đã nghỉ) trong `/api/admin/hr/profile`.
  - Hỗ trợ 3 quy trình nghỉ việc: (a) **Nghỉ ngang** (`delete-employee` với `dropUnpaidSalary: true` bỏ lương chưa chốt & xóa toàn bộ dữ liệu liên quan), (b) **Nghỉ đã duyệt** (giữ lương, tự động xóa khỏi bảng lương chưa chốt ngay khi `/api/admin/payment` tất toán đủ), (c) **Tạm nghỉ** (giữ nguyên 100% dữ liệu).
- **Mobile App (`mobile-app/`)**:
  - Dashboard 4 chi nhánh theo phân quyền người dùng, biểu đồ thanh ngang từng chi nhánh, thống kê `Đang làm · Tạm nghỉ · Đã nghỉ`, hiệu ứng popup modal (`popScale`), spring bottom sheet (`sheetUp`), badge màu riêng cho `Sửa chữa` & điều chuyển chi nhánh, tìm kiếm nhanh tại chỗ (`#mgrListContainer`).
- **Kiểm thử**: `tests/mobile-pwa.test.js` (`6/6` PASS), `16/16` suites `tests/*.test.js` PASS (`0` failed), kiểm thử trình duyệt `390×844` Light/Dark `0` lỗi console/HTTP.

## [2026-12-21] — Mobile PWA độc lập (`mobile-app/`) kết nối dữ liệu chung GAS
- **Mobile PWA (`mobile-app/`)**:
  - Xây dựng ứng dụng PWA độc lập (`index.html`, `manifest.json`, `sw.js`, `assets/icon.svg`, `css/tokens.css`, `css/app.css`, `js/api.js`, `js/format.js`, `js/app.js`, `js/views/login.js`, `js/views/manager.js`, `js/views/employee.js`, `README.md`) theo Design System Stitch (`Emerald` Light/Dark, `Inter`, `tabular-nums`).
  - Hỗ trợ trọn bộ 2 vai trò dùng chung dữ liệu `Storage` qua `doPost(e)` của `Mã.js` (xác thực PBKDF2-SHA256 600.000 vòng): **Quản lý** (5 tab đáy: `Tổng quan`, `Chấm công`, `Bảng lương`, `Nhân sự`, `Thêm`) và **Cổng Nhân viên** (3 tab đáy: `Giờ công`, `Lương`, `Khấu trừ`).
  - Hỗ trợ đóng gói thành App Native nội bộ (`.ipa` cho iOS & `.apk` cho Android) bằng Capacitor (`capacitor.config.json`, `package.json`, `scripts/prepare-www.js`, `js/config.js`) và GitHub Actions (`.github/workflows/build-mobile-app.yml`).
- **Cấu hình & Mock Server (`.claspignore`, `tests/server.js`)**:
  - Thêm `mobile-app/**` vào `.claspignore` để không đẩy nhầm lên Google Apps Script.
  - Bổ sung `/api/exec`, phục vụ tĩnh `/mobile/` (chặn path traversal), và mock `/api/me`, `/api/requests`, `/api/mobile/schema`, `/api/mobile/sync`, `/api/admin/request` trong `tests/server.js`.
- **Kiểm thử**: Thêm `tests/mobile-pwa.test.js` (`5/5` PASS), `16/16` suites `tests/*.test.js` PASS (`0` failed), kiểm thử trình duyệt thật `http://127.0.0.1:4173/mobile/` ở `390×844` (Light/Dark, Quản lý & Nhân viên, `0` lỗi console/HTTP).

## [2026-12-21] — Tích hợp file chấm công Củi Lái Thiêu (`CLT` - `Báo Cáo Chi Chép Gốc` HTML-Excel)
- **Phân tích định dạng file Củi Lái Thiêu**: file xuất HTML-Excel (`application/vnd.ms-excel;charset=UTF-8`, `Báo Cáo Chi Chép Gốc`), tách 2 bảng `Detail1`/`Detail2`, các dòng từ dòng thứ 2 trong `Detail2` thiếu thẻ `<tr>` mở nhưng vẫn giữ `</tr>` đóng, cột `ID Người` có dấu `'` đầu (`'3`, `'5`, ..., `'185`), cột `Bộ phận` ghi `Tổ Chức Mới`, cột `Điểm kiểm tra chấm công.` ghi `CUI LT_Cửa1_Bộ Đọc Thẻ đầu vào.1`.
- **Chấm công (`Attendance.html`)**:
  - Cập nhật `extractPunches(text, fileName)` dò cột động từ `Detail1` (hoặc 8 dòng đầu khi không có `Detail1`), tách dòng theo `</tr>` để xử lý cả dòng thiếu `<tr>` mở và cô lập các dòng gộp `<td colspan=...>` không gây lệch cột, giữ nguyên `dept` rỗng khi trống (không gán cứng `"Củi"`), lưu `checkpoint` + `deptHint`.
  - Bổ sung nhận diện BOM `UTF-16LE` / `UTF-16BE` trong `loadFile`, tự động chuyển chi nhánh sang `CLT` khi phát hiện `CUI LT`, mở rộng `accept` thêm `.html,.htm`.
- **Frontend & Backend (`Index.html`, `Mã.js`, `tests/server.js`)**:
  - Mở rộng `dqNormalizeBranch` / `dqNormalizeBranch_` nhận diện `CUI LT` / `CUI MOI` → `CLT` và bổ sung `.html,.htm` trên `#attendanceUpload`.
- **Kiểm thử**: Bổ sung `Req 18` trong `tests/payroll-v2-rules.test.js` (`15/15` suites PASS, `0` failed), `node -c` & `vm.Script` sạch, kiểm thử trình duyệt thật `http://127.0.0.1:4173` (Light/Dark/Mobile `390×844`).

## [2026-12-19] — 04_LichLam xóa dòng nhân viên không còn trong 02_HoSoNhanVien (`NVK` / `LVT` / `WEB Công Lương`)
- **Sheet Bound Scripts (`sheet/Cay Tram/Mã.js`, `sheet/LVT/Mã.js`)**:
  - `taoLichLamGiuCu_`: bỏ khối giữ dòng mồ côi, yêu cầu có đủ `Mã NV` + `Họ tên` và trạng thái đang hoạt động; thêm `donDongNgoaiHoSoLichLam_` để vẫn dọn dòng không còn trên `02_HoSoNhanVien` khi `03_DangKyLich` trống hoặc chỉ có ngày lỗi/trống (bảo vệ nếu `02` trống hoàn toàn).
  - `danhSachMaNVNghi_()`, `danhSachMaNVHoatDong_()` & `kiemTraGiuCu_`: cho phép xóa dòng NV đã xóa khỏi `02_HoSoNhanVien` / xóa tên / `Nghỉ` mà không bị `capNhatAnToan_` rollback `04_LichLam`.
- **Backend (`WEB Công Lương/Mã.js`)**:
  - `dqSyncSchedule_`: tự động dò dòng tiêu đề & cột `Mã NV`/`Họ tên`/`Trạng thái` của `02_HoSoNhanVien`, lọc bỏ NV `Nghỉ`/trống tên, và xóa dòng mồ côi trên `04_LichLam` (không còn trong `02` đang hoạt động hoặc trống `Mã NV`) kể cả khi cột tên có công thức `VLOOKUP`, đồng thời chỉ bảo vệ công thức trong vùng ca `D:J`, không xóa nhầm NV đang hoạt động bị trống tên trên `04`, và giữ an toàn `DQ_SHEETS_SAFE_MODE`.
- **Kiểm thử**: `TC4`, `TC4f`–`TC4i` (gồm cả `capNhatHeThong()` end-to-end) trong `tests/registration-rollover.test.js` (`17/17` PASS); `node -c` sạch & `15/15` suites (`tests/*.test.js`) PASS. Chưa deploy.

## [2026-12-19] — Sửa lỗi dồn cột & tự động dọn/đặt lại sheet `"Đăng kí lịch"` khi chuyển tuần (`NVK` / `LVT` / `WEB Công Lương`)
- **Nguyên nhân**: Google Form đổi câu hỏi tuần mới (`02_Form_TuDongDoiTuan.gs`) gắn thêm 7 cột mới (`AM–AS`) trong khi vẫn giữ các cột gắn Form cũ (`D–J`, `K–AL`); `sheet/Cay Tram/Mã.js` & `sheet/LVT/Mã.js` (`dongBoCotHienThiDangKyLich_`, `anDangKyFormCu_`, `xuLyLichTuanChot_GiuCu_`) chỉ sao chép `AM–AS` về các cột `D–J` cũ và ẩn dòng (`hideRows`) thay vì xóa/dọn cột & dòng cũ hay đặt lại `"Đăng kí lịch"` sau mốc chốt Thứ 7 `22:01`; `WEB Công Lương/Mã.js` (`dqCompactRegistration_`) trước đây chỉ ẩn `K–AL`, bị bỏ qua khi `DQ_SHEETS_SAFE_MODE = true`, và thiếu `deleteColumn` / dọn tiêu đề dòng 1 / đặt lại sau chốt tuần.
- **Sheet Bound Scripts (`sheet/Cay Tram/Mã.js`, `sheet/LVT/Mã.js`)**:
  - Thêm `giaiNgayHeaderCa_` (an toàn qua mốc chuyển năm Tháng 12 → Tháng 1), `taoTieuDeCaTuan_`, `tinhTuanDangKyTuMoc_`, `donCotVaDuLieuDangKyLich_`, `datLaiDangKyLichTuanMoi`.
  - Cập nhật `dongBoCotHienThiDangKyLich_`, `anDangKyFormCu_`, `xuLyLichTuanChot_GiuCu_` (bao gồm cả tuần chuyển giao `0` phản hồi) để xóa các cột cũ/dư từ phải sang trái (`shiftCols.slice(0, -7)` rồi `getMaxColumns()..targetCols+1`) và xóa/dọn trực tiếp các dòng cũ; fallback xóa nội dung/validation + ẩn cột gắn Form không xóa được nhưng bảo toàn tiêu đề dòng 1 trên 7 cột cuối `shiftCols.slice(-7)` nếu không xóa được.
- **Backend (`WEB Công Lương/Mã.js`)**:
  - Cập nhật `dqSyncSchedule_`, `dqCurrentRegistrationWindow_`, `dqCompactPlan_`, `dqCompactRegistration_` và thêm `dqIsAlreadyNextWeekEmpty_`: đồng bộ `04_LichLam` trước khi dọn `"Đăng kí lịch"`, chặn xung đột Thứ 7 `22:01–22:29` và tránh lùi tuần ở tuần `0` phản hồi, giữ nguyên mặc định `DQ_SHEETS_SAFE_MODE = true`.
- **Kiểm thử & Biện pháp ngăn tái diễn**:
  - Thêm `tests/registration-rollover.test.js` (`12/12` PASS, `TC1a–TC4e`) và giữ mặc định `DQ_SHEETS_SAFE_MODE = true`.
  - `node -c` sạch trên `Mã.js`, `tests/server.js`, `..\sheet\Cay Tram\Mã.js`, `..\sheet\LVT\Mã.js`, `tests/registration-rollover.test.js`; `Index.html` (`7` block) & `Attendance.html` (`3` block) có `0` `<?` và biên dịch sạch dưới `vm.Script`; `15/15` suites (`tests/*.test.js`, `133` checks) **100% PASS, 0 failed**.
  - Không ghi/sửa Google Sheets production và không chạy `clasp push`.

## [2026-12-17] — FT 9h (duyệt đủ 9h nếu không về sớm quá 30'), Làm tròn giờ làm thủ công & Nút `✕ Đóng` cố định trên Modal
- **Chấm công (`Attendance.html`)**: FT thường (`isFTRegularProfile`) đạt `>= ftStd - 0.5h` (`>= 8.5h` với ca `9h`) được tự động tính đủ `9h` chuẩn; về sớm hơn `30'` giữ nguyên giờ thực tế.
- **Backend (`Mã.js`, `tests/server.js`)**: Thêm endpoint `/api/admin/payroll/round-hours` hỗ trợ làm tròn hàng loạt theo kỳ với 5 chế độ (`ft9_grace`, `half_nearest`, `half_up`, `hour_nearest`, `hour_up`) và phạm vi `ft`/`all`, lưu `rawRegular` để khôi phục.
- **Frontend (`Index.html`)**:
  - Thêm `.dq-modal-closebar` + `.dq-modal-x` (`position: sticky; top: 0`) trong `modal()` để nút `✕ Đóng` luôn nổi ở góc trên mọi hộp thoại khi cuộn.
  - Thêm nút **`Làm tròn giờ làm`** trên thẻ kỳ lương và thanh **`Làm tròn giờ làm thủ công`** trong `Sửa giờ công` từng nhân viên.
- **Kiểm thử**: Bổ sung `Req 17` (`14/14` PASS), `14/14` suites PASS, kiểm thử trình duyệt `http://127.0.0.1:4173` (`0` lỗi console/HTTP).

## [2026-12-17] — Ánh xạ chi tiết ngày công khi nạp khác tháng (`Củi T11` → `T12`) & Nút tách 1 chạm dữ liệu tổng công cũ
- **Backend (`Mã.js`, `tests/server.js`)**:
  - Cập nhật `/api/admin/import-salary-sheet`: giữ nguyên và ánh xạ từng ngày trong `dailyHours` sang đúng số ngày của kỳ đích khi nạp file tháng trước vào kỳ mới (VD `2026-11-07..21` → `2026-12-07..21`), không còn bị `dStr.startsWith(month + "-")` lọc bỏ.
  - Thêm `/api/admin/payroll/split-summary-rows`: tách tại chỗ các dòng `"Tổng công từ bảng lương"` cũ thành từng ngày theo trần giờ chuẩn (`8h` PT / `9h` hoặc `12h` FT-OL).
- **Frontend (`Index.html`)**:
  - Cho phép `importAttendance` chạy cả với file chỉ có tổng công (`!item.hasDaily`).
  - Hiển thị nút **`Tách X NV tổng công thành từng ngày`** ngay trên thẻ kỳ lương chưa chốt nếu còn dòng tổng công cũ.
- **Kiểm thử**: Bổ sung `Req 16` (`13/13` PASS), `14/14` suites PASS, kiểm thử trình duyệt `http://127.0.0.1:4173` (`0` lỗi console/HTTP).

## [2026-12-15] — 2 bảng xuất giờ công (Không lương & Có lương), Thuế Củi (`PT 10%` / `FT-OL 557k`) & Tách ngày công khi nạp
- **Backend (`Mã.js`, `tests/server.js`)**:
  - Thêm `dqIsCuiBranch_`, `dqGetCuiFtTaxDefault_`, `dqCalcIncomeTax_` vào `calculate()`/`calculateEmployee()`: `CLT` & `CTDM` tự động trừ `10%` tổng lương đối với `PT`, và `557.000đ/tháng` mặc định đối với `FT & OL` (`0đ` nếu không phát sinh công/lương); `NVK` & `LVT` giữ `0đ`.
  - Thêm endpoint `/api/admin/cui-tax-config` đổi mức thuế mặc định FT/OL Củi và `terms.incomeTaxOverride` cho phép chỉnh riêng từng người.
  - Nâng cấp `/api/admin/import-salary-sheet`: khi file không có chi tiết ngày mà chỉ có tổng giờ (`summaryHrs > 0`), tự động tách đều sang từng ngày từ `01` theo trần giờ/ngày (`8h` PT / `9h` hoặc `12h` FT-OL, nhãn `Phân bổ từ tổng công`), cập nhật `dqIsSyntheticSummaryRow_` & `dqMergeEmployee_` để không cộng trùng khi gộp.
- **Frontend (`Index.html`)**:
  - Thêm `dqBuildHoursOnlyWorkbookSheets` + `dqExportHoursOnlyXlsxModal` và tách 2 nút xuất trên tab `Bảng lương`: `Xuất giờ công — Không lương (.xlsx)` và `Xuất giờ công & Bảng lương (.xlsx)`.
  - Thêm nút `Thuế FT/OL Củi · Đổi mức thuế`, hiển thị chip `Thuế -...`, dòng `Thuế TNCN` trong `Chi tiết`/`CSV`/`Excel`, và ô `Thuế TNCN riêng` trong `Mức lương`.
- **Kiểm thử**: Bổ sung `Req 15` (`12/12` PASS), `14/14` suites PASS, kiểm thử trình duyệt `http://127.0.0.1:4173` (`0` lỗi console/HTTP).

## [2026-12-14] — Sửa lỗi nạp bảng lương WB2 sai cột khấu trừ/BHXH/giờ công (`T7.2026`, `T6.2026`, `T11.2026`)
- **Frontend (`Index.html`)**:
  - `DQPayrollDaily.parseWb2PayrollSheets` & `DQReconcile` WB2 parser: chuyển từ chỉ số cột cố định (theo mẫu T11 22 cột) sang **ánh xạ cột theo tiêu đề** (`bhf`) cho `BL KHU TRONG` (21 cột T7, 19 cột T6) và `BL KHU NGOÀI` (23 cột T7, 19 cột T6).
  - Bổ sung đọc `Ngày công chuẩn` từ dòng banner phía trên tiêu đề bảng (`sheetStdDaysFallback` = `29` cho T7, `28` cho T6) và lọc bỏ dòng tiêu đề khu `A / KHU TRONG`, `B / KHU NGOÀI`, `B1`, `B2`, bỏ giá trị `"0"` từ VLOOKUP rỗng.
  - Sửa nhận diện sheet cá nhân khi cột `F` mang tiêu đề `"Số giờ công chốt"` (`hours_f` thay vì `days`), tránh nhân nhầm `6h * 12 = 72h > 24h` làm rớt ngày công (`Bao Công` khôi phục đủ `315h`).
- **Kiểm thử**: Bổ sung `Req 14` trong `tests/payroll-v2-rules.test.js` (`11/11` PASS), xác minh khớp 100% `SUBTOTAL` trên `T7-TAY.xlsx`, `T6-TH.xlsx`, `T11.xlsx`, `14/14` suites PASS, kiểm thử trình duyệt `http://127.0.0.1:4173` (`0` lỗi console/HTTP).

## [2026-12-14] — Xóa nhân viên khỏi bảng lương & Tùy chọn `1. Gộp lại` / `2. Tách riêng hoàn toàn` khi trùng ID
- **Backend (`Mã.js`, `tests/server.js`)**:
  - Thêm `/api/admin/payroll/remove-employee`: xóa 1 nhân sự khỏi bảng lương của 1 chi nhánh/kỳ cụ thể (có xác nhận, chặn kỳ đã chốt khóa, ghi audit log).
  - Thêm `/api/admin/split-employee-id`: tách riêng hoàn toàn cặp trùng ID hoặc trùng tên (`d.splitIdPairs`, gỡ `employeeAliases`, chuyển dòng bảng lương của người cũ sang `<ID>__<TEN_SLUG>` khi cùng 1 ID số).
  - Sửa `dqScanMergeCandidates_()`: loại trừ các cặp đã gộp (`employeeAliases`) hoặc đã tách (`splitIdPairs`) để không báo lại và không gây lỗi `"Hai mã đã là cùng một nhân sự hoặc đã được gộp trước đó"`.
- **Frontend (`Index.html`)**:
  - Thêm nút **`Xóa khỏi bảng lương`** trên từng dòng trong tab `Bảng lương`.
  - Nâng cấp pop-up `dqShowNameMatchMergePopup()` hiển thị rõ người 1 ↔ người 2 cùng tùy chọn **`1. Gộp lại`** / **`2. Tách riêng hoàn toàn`** cho từng dòng.
- **Kiểm thử**: Bổ sung `Req 13` (`10/10` PASS), `14/14` suites PASS, kiểm thử trình duyệt `http://127.0.0.1:4173` (`0` lỗi console/HTTP).

## [2026-12-14] — Tự động tách riêng theo tên khi trùng ID (trong cùng lần nạp & trên Tổng hợp lương năm)
- **Backend (`Mã.js`, `tests/server.js`)**:
  - Thêm `dqNamesLikelySame_()` / `dqNamesLikelySame()` và nâng cấp `dqBuildAnnualSalaryReport_()` (`empKeysByBaseKey`): nếu 2 nhân sự khác tên dùng chung mã ID ở các tháng khác nhau, tự động tách thành 2 bản ghi riêng biệt (`<baseKey>::<TEN_SLUG>`, gắn `idSplitConflict: true`) để không trộn giờ công/lương/trạng thái nghỉ; vẫn gộp nếu cùng 1 người khác hoa/thường.
  - Nâng cấp `/api/admin/import-salary-sheet`: khi 1 file có 2 người khác tên trùng ID, tự động tách người thứ 2 sang `<ID>__<TEN_SLUG>` và trả về `idConflicts`.
- **Frontend (`Index.html`)**:
  - Hiển thị pill **`Tách trùng ID`** trên bảng `Tổng hợp lương năm` cho các bản ghi bị trùng ID đã tách.
- **Kiểm thử**: Cập nhật `Req 10` & bổ sung `Req 12` (`9/9` PASS), `14/14` suites PASS, kiểm thử trình duyệt `http://127.0.0.1:4173` (`0` lỗi console/HTTP).

## [2026-12-14] — Loại ID thiếu dữ liệu tháng kế tiếp & `nghỉ ngang` / `nghỉ không lương` khỏi Bảng tổng lương năm
- **Backend (`Mã.js`, `tests/server.js`)**:
  - Thêm `dqIsResignedOrUnpaidLeaveText_()` / `dqIsResignedOrUnpaidLeaveText()` phát hiện `"nghỉ ngang"`, `"nghĩ ngang"`, `"nghỉ không lương"`, `"nghĩ không lương"`, `"nghỉ ko/k lương"`, `"NKL"` trên tên, ghi chú tháng (`terms.note`) hoặc ghi chú hồ sơ HR.
  - Cập nhật `dqBuildAnnualSalaryReport_()`: hạ ngưỡng loại khỏi bảng tổng lương năm xuống `consecNoWork >= 1` (chỉ cần thiếu dữ liệu hoặc `0h` & `0` đã trả ở tháng kế tiếp và không làm liên chi nhánh), lưu rõ `resignedReason` (`"Không có dữ liệu tháng kế tiếp"` hoặc `"Nghỉ ngang / Nghỉ không lương"`).
- **Frontend (`Index.html`)**:
  - Cập nhật nhãn `#annHideResigned` và bổ sung cột `Lý do` trong bảng lưu trữ nhân sự không tính vào bảng lương năm.
- **Kiểm thử**: Bổ sung `Req 11` trong `tests/payroll-v2-rules.test.js` (`8/8` PASS), `14/14` suites PASS, kiểm thử trình duyệt `http://127.0.0.1:4173` (Light/Dark/Mobile `390×844`: `0` lỗi console/HTTP).

## [2026-12-14] — Sửa lỗi tên chủ ID trên Lương năm, ẩn nghỉ > 1 tháng mặc định & chuẩn hóa nạp T3–T6
- **Backend (`Mã.js`, `tests/server.js`)**:
  - `dqBuildAnnualSalaryReport_`: cập nhật tên/team/hình thức làm việc theo tháng có công gần nhất (`latestActivePeriod`) thay vì khóa theo tháng đầu; chỉ tính tháng có công khi `regular + ot > 0 || workedElsewhere || paid > 0`; đặt lại `rejoinedInMonth` nếu nhân sự tái nghỉ liên tiếp `>= 2` tháng cuối năm để đưa đúng vào mục lưu trữ.
  - `/api/admin/import-salary-sheet`: chuẩn hóa ID slug từ bảng lương T3–T5 không có cột ID về ID số tương ứng đã biết theo tên; không cho phép nạp tháng cũ ghi đè `salaryProfiles`/`employeeGroups` của tháng mới hơn (`sourcePeriod > month`).
- **Frontend (`Index.html`)**:
  - Mặc định `dqAnnualState.excludeResignedOver1Month = true` để tự động ẩn nhân sự đã nghỉ > 1 tháng vào mục lưu trữ.
- **Kiểm thử (`tests/payroll-v2-rules.test.js`)**:
  - Thêm test `Req 10` (`7/7` PASS), dry-run 4 file thật `T3–T6/2026` + `T11/2026`, xác minh `14/14` suites PASS.

## [2026-12-14] — Tối ưu Lương năm v2, Ứng lương/Đồng phục, OT & Chống sai ID
- **Backend (`Mã.js`, `tests/server.js`)**:
  - Cập nhật `calculate()` / `calculateEmployee()`: loại phụ cấp khi `0` giờ công & `0` lương cơ bản (trừ khi có giờ làm tại chi nhánh khác), bổ sung `dqIsOtEligiblePosition_()` (chỉ `Phục vụ PT` và `Thu ngân` FT/PT tính OT), `dqBuildCrossBranchActivityMap_()`, `d.resignedArchive`, `d.uniformLedger`.
  - Nâng cấp `dqBuildAnnualSalaryReport_()`: bổ sung cờ nghỉ > 1 tháng (`resignedOver1Month`, `archivedEmployees`, `excludeResignedOver1Month`), phát hiện quay lại khác ID (`rejoinedInMonth`, `restoredFromArchive`).
  - Sửa `/api/admin/import-salary-sheet`: cập nhật tên theo chủ ID mới nhất từ máy chấm công (`idConflicts`), bảo toàn `in`/`out`/`shifts` khi nạp lại bảng lương, khôi phục hồ sơ từ `resignedArchive`, trả về `nameMatchCandidates`.
  - Thêm các endpoint: `/api/admin/scan-merge-candidates`, `/api/admin/branch-revenue`, `/api/admin/uniform-ledger`, `/api/admin/deductions/import-batch`, cùng hàm trigger GAS `DQ_KIEM_TRA_DINH_KY_HANG_NGAY()` & `DQ_KHOI_TAO_TRIGGERS()`.
- **Frontend (`Index.html`, `Attendance.html`)**:
  - `Index.html`: Nâng cấp `dqBuildXlsxBlob()` (sheet ẩn `state="hidden"`, freeze `D8`, palette Drive v2), thêm `dqBuildAnnualSalaryXlsxSheets()` (6 sheet chuẩn `tong-hop-luong-nam-2026-formatted-v2.xlsx`), `dqBuildAdvanceUniformWorkbookSheets()` (ĐK ứng lương, Đồng phục `125k/60k/0đ`, ẩn `DM_NHAN_VIEN`), `dqShowNameMatchMergePopup()`, kéo doanh thu chi nhánh vào `BÁO CÁO!C1`, sửa `parseWb2PayrollSheets` giữ `Giờ vào`/`Giờ ra`/`Ghi chú` & kiểm tên `indivById`, cập nhật `DQReconcile` khóa tự gộp nếu 2 bên có 2 ID số khác nhau.
  - `Attendance.html`: Giới hạn OT theo vị trí (`Phục vụ PT` + `Thu ngân`), áp trần giờ về PT `23:30` (T2–T6) / `23:59` (T7–CN), giữ nguyên `Giờ vào` khi thiếu lượt ra, thêm `detect0015MultiRoleAlerts` và pop-up `showLateCheckout0015Modal`.
- **Kiểm thử (`tests/payroll-v2-rules.test.js`)**:
  - Thêm bộ test 6 nhóm (`6/6` PASS), `14/14` test suites PASS, `vm.Script` & browser check Light/Dark/Mobile `0` lỗi.

## [2026-12-10] — Xuất Excel bảng lương đúng mẫu Đồng Quê WB2 (bỏ `LĐ NGOÀI`) & Cho phép nạp lại tháng đã đủ 4 chi nhánh
- **Frontend (`Index.html`)**:
  - Nâng cấp `dqBuildXlsxBlob(sheets)` hỗ trợ công thức Excel (`<f>` + `<v>`), `<mergeCells>`, độ cao dòng, tắt/bật `autoFilter` từng sheet, định dạng WB2 (`8–23`: tiêu đề, header xanh, nhóm vàng, tổng cộng vàng, tiền `#,##0`, giờ `0.00`, ngày `dd/mm/yyyy`, giờ `hh:mm`, `%`), tên sheet duy nhất không phân biệt hoa thường (`<= 31` ký tự), không chứa `<?`.
  - Bổ sung `dqBuildDongQueWorkbookSheets(items, opts)` và cập nhật `dqExportPayrollXlsxModal`: mặc định tải file `BẢNG_LƯƠNG_<CN>_T<MM>.<YYYY>.xlsx` đúng cấu trúc WB2 gồm `DSNV`, `BL KHU TRONG`, `BL KHU NGOÀI`, `BÁO CÁO` và sheet chấm công từng nhân viên (tự động loại bỏ phần `LĐ NGOÀI` & nhân sự lao động ngoài, hỗ trợ công thức Lễ `x2` *2), kèm nút phụ `Tải mẫu gọn 3 sheet` cho nhu cầu đối chiếu nhanh.
  - Mở khóa thao tác trên `annualSalaryPage()`: mọi ô tháng `T1–T12` (bao gồm ô `Đủ` 4/4 chi nhánh) đều là `<button>` bấm được để nạp bổ sung/nạp lại khi bảng cũ có sai sót; trong `openEmpAnnualModal()` bổ sung nút `Nạp lại` cho các tháng chưa chốt khóa.
- **Kiểm thử (`tests/annual-salary.test.js`)**:
  - Bổ sung `A8` (kiểm tra xuất WB2 `DSNV`/`BL KHU TRONG`/`BL KHU NGOÀI`/`BÁO CÁO` + sheet cá nhân, bỏ `LĐ NGOÀI`, khớp cached netPay với `calculate()` và round-trip ngược lại qua `DQPayrollDaily.parsePayrollWorkbookBuffer`) và `A9` (kiểm tra `4/4` chi nhánh `Đủ` vẫn cho phép bấm nạp lại & cập nhật tổng năm ngay).
  - Xác minh `13/13` suites PASS (`tests/challenger-upgrade.test.js` `C1` vẫn PASS), xuất file thật `83` sheet (`1.649.941` bytes) và nạp lại `T11/2026` khi đã đủ `4/4` chi nhánh qua trình duyệt thật (`0` lỗi console/HTTP, Light/Dark/Mobile `390×844`).

## [2026-12-10] — Nạp nhiều file bảng lương & nhiều chi nhánh cùng lúc (`openSalarySheetImporter` + `annual_salary`)
- **Frontend (`Index.html`)**:
  - Nâng cấp `openSalarySheetImporter` hỗ trợ chọn nhiều file (`multiple`), hàng đợi `#impSalQueue` tự nhận diện chi nhánh & tháng theo từng file, cho phép chỉnh tay chi nhánh/tháng từng file, bấm `Xem` chuyển bảng xem trước, xóa khỏi hàng đợi, nạp tuần tự nhiều chi nhánh liên tiếp (giữ trạng thái file đã lưu nếu lỗi giữa chừng) và tự chuyển `dqAnnualState.branch = ""` (`Tất cả chi nhánh`) sau khi nạp nhiều chi nhánh từ `Tổng hợp lương năm`.
  - Thêm nút `+ Nạp bảng lương (nhiều CN)` (`#annImportMultiBtn`) ngay trên thẻ Tiến độ bảng lương 12 tháng trong `annualSalaryPage()`.
  - Trong `DQPayrollDaily`: thêm `detectBranchFromSheets(visibleSheets, fileName)` tự nhận diện chi nhánh (`NVK`, `LVT`, `CLT`, `CTDM`) từ tiêu đề sheet `BL`/`DSNV` khi tên file không chứa mã chi nhánh; sửa `parseWb2PayrollSheets` ưu tiên kỳ trên tên file khi banner các sheet `BL KHU TRONG` và `BL KHU NGOÀI` lệch tháng nhau (như file thật `LVT` `T09` vs `T08` trong file `T11.2026`, khôi phục đầy đủ `430` dòng công ngày từ các sheet chấm công T11).
- **Kiểm thử (`tests/annual-salary.test.js`, `tests/module2-audit.test.js`)**:
  - Bổ sung `A6`, `A7` kiểm thử tự nhận diện chi nhánh từ sheet header, giải xung đột banner `BL`, hợp nhất `LVT + NVK` trên `/api/admin/annual-salary` (`7/7` PASS).
  - Sửa `tests/module2-audit.test.js` dùng ngày giờ Việt Nam (`UTC+7`) đồng bộ `vnDateOf` trong `Mã.js` (`5/5` PASS). Xác minh `13/13` test suites PASS và kiểm thử trình duyệt thực tế với 2 file `BẢNG_LƯƠNG_LVT_T11.2026_.xlsx` + `BẢNG_LƯƠNG_NVK_T11.2026_.xlsx` (`110 NV`, `1432` dòng công đọc trước / `1479` dòng ghi nhận, `0` lỗi console/HTTP).

## [2026-12-09] — Tính năng Tổng hợp lương nhận trong năm (`annual_salary`) & theo dõi bổ sung tháng thiếu
- **Backend (`Mã.js`, `tests/server.js`)**: Thêm endpoint lock-free `/api/admin/annual-salary` (`dqBuildAnnualSalaryReport_`) và đăng ký tab `annual_salary` cho 5 nhóm quản trị (Chủ đầu tư, Kế toán, Quản lý chi nhánh, Quản lý bộ phận theo `teamScope`, Giám sát). Tự động tổng hợp 12 tháng theo từng nhân sự (Đã nhận, Tổng bảng lương, Còn lại, Trả dư, Công/OT, Lương giam/Giữ Tết), phát hiện chính xác các tháng chưa có dữ liệu (`T1–T8`...) và tự cập nhật ngay khi bổ sung bảng lương tháng thiếu sau này.
- **Frontend (`Index.html`)**: Thêm trang `annualSalaryPage()` với KPI strip, lưới tiến độ 12 tháng cho phép bấm trực tiếp vào tháng thiếu để mở `openSalarySheetImporter` điền sẵn kỳ/chi nhánh, ma trận 12 tháng + bộ lọc đa chiều + chuyển đổi chỉ số (`Đã nhận` / `Bảng lương` / `Còn lại`), Modal chi tiết 12 tháng từng người, Xuất CSV năm, Light/Dark theme parity, và thẻ tổng hợp lương năm trên Cổng nhân viên (`payrollHistory`).
- **Kiểm thử (`tests/annual-salary.test.js`)**: Bổ sung 5 bài test (`A1–A5`) kiểm tra tổng hợp năm, tháng thiếu T1–T8, bảo toàn khóa kỳ + bổ sung tháng thiếu, lock-free + RBAC 6 vai trò, biên năm rỗng và round-trip HTTP `tests/server.js`.

## [2026-12-09] — Sửa lỗi nạp bảng lương WB2 (lệch Lễ x2, đơn vị ngày/giờ, và lỗi nhảy 2,97 tỷ đ)
- **Chống nhảy lương tỷ đồng (`NVK-65` Trần Hoàng Hiệp)**: Giữ nguyên ID có số `0` đầu (`001`/`002`) trong `parseWb2PayrollSheets`; reset `dSecPt = false` khi chuyển sang `KHU TRONG`/`KHU NGOÀI`/`LĐ NGOÀI`; chặn `rate >= 500.000` bị phân loại `hourly` ở cả `Index.html`, `Mã.js`, `tests/server.js`; thêm cơ chế kiểm tra tên khi phân giải `employeeAliases` và không cho dòng 0h ghi đè dòng đã có công trong cùng đợt nạp.
- **Khôi phục ngày Lễ x2 (`> 24h`) & chuẩn hóa giờ công (`NVK-10`, `NVK-40`, `NVK-64`, `NVK-61`)**: Tự nhận diện công thức `*2` / `24 < hrs <= 48` / `1 < daysF <= 2` trên từng sheet cá nhân WB2 để chia đôi về giờ gốc `<= 24h` kèm `holidayDates` riêng từng nhân viên; hiển thị chip `Lễ x2 +...` trên bảng lương; sửa nhận diện `unitMode`/`totalCol` theo cột `C` trước để tránh lệch `LUÂN BN` (`-0,5h`) và `BAO CÔNG` (`+24h`); truyền `standardDays` từ cột `F` bảng lương.
- Bổ sung test hồi quy `B3` trong `tests/payroll-daily-import.test.js` và xác minh `12/12` test suites PASS cùng round-trip nạp file thật T11.2026 qua `tests/server.js`.

## [2026-12-09] — Harness & Context Engineering
- Thêm `AGENTS.md` làm tài liệu điều phối trung tâm và cập nhật `.claspignore` để loại trừ `AGENTS.md` và `docs/**` khỏi `clasp push`.
- Xây dựng bộ Knowledge Base & trí nhớ liên phiên trong `docs/` (14 tài liệu chuẩn hóa trích từ mã nguồn thật).

## [2026-12-08] — Nâng cấp Nền tảng Kiểm soát & 3 Module Ưu tiên (Teamwork M1–M5)
- Bổ sung phân quyền 6 nhóm vai trò, kiểm tra phạm vi bộ phận `dqCheckDeptScope_`, xác nhận bắt buộc thao tác nhạy cảm (`dqConfirm` / `dqRequireConfirm_`), kiểm tra Google Sheets Safe Mode (`/api/admin/sheets/health`) và trạng thái tích hợp (`/api/admin/integrations/*`).
- Triển khai **01. Nhật ký hoạt động** (`audit`), **02. Trung tâm cảnh báo** (`alerts`), **03. Quản lý tạm ứng & khấu trừ** (`deductions`), và **Hồ sơ & lịch sử nhân sự** (`hr`).
- Thêm 6 bộ test mới (`tests/module1-foundation.test.js` .. `tests/module5-hr.test.js`, `tests/challenger-upgrade.test.js`); xác minh đạt `12/12` suites và kiểm tra trực tiếp trên trình duyệt (`0` lỗi console/HTTP).

## [2026-12-06] — Modern SaaS Dashboard 2026, Lock-Free Login & Module 3
- Sửa triệt để lỗi `"Web đang bận"` khi đăng nhập; thêm cache `dq_auth_meta_` và retry/dedup trong `gasCall`.
- Nâng cấp Light/Dark Emerald Design System, Dashboard Doanh thu (lọc thời gian, tooltip nổi, so sánh chi nhánh, insights), Dashboard Bảng lương (KPI strip, lọc trạng thái, tách chip CB/OT/PC/KT), Thanh toán hàng loạt (`/api/admin/payments-bulk`), Yêu cầu kiểm tra và Phiếu lương Mobile-first.
- Thêm `.agents/rules/dongque-gas-guardrails.md` và `tests/login-lock-perf.test.js`.

## [2026-12-05] — Gộp hàng loạt, Phân team hàng loạt & Thống nhất FT/PT/OL
- Bổ sung Gộp tài khoản/nhân sự hàng loạt (`/api/admin/merge-employees-bulk`), tự động gộp bảng lương mới, xem danh sách TK chưa gộp, phân team hàng loạt (`/api/admin/employee-groups-bulk`), hỗ trợ bảng công 2 sheet FT/PT và giữ nguyên phân loại `OL` thủ công (`M15`–`M20`).
