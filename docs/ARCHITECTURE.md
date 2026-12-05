# ARCHITECTURE.md — Kiến trúc hệ thống

## 1. Thành phần cốt lõi
Dự án chạy theo mô hình **Google Apps Script Web App + Single-File HTML** không cần build step:
- `Mã.js`: Toàn bộ backend Google Apps Script (V8 runtime, `appsscript.json`), xử lý RPC `dqWebCall(action, payload, token)`, REST endpoint `doPost(e)`, xác thực PBKDF2-SHA256, phân quyền `DQ_ROLES`, tính lương `calculate()`, đọc Google Sheets Safe Mode, lưu trữ chunked Base64 vào Google Spreadsheet `Storage`/`Previous`.
- `Index.html`: Giao diện quản trị & cổng nhân viên (Modern SaaS 2026 Light/Dark Emerald, Design System `#dq-ds`, engine hiển thị công ngày `#dq-payroll-daily-engine`, engine đối chiếu 2 nguồn `DQReconcile`).
- `Attendance.html`: Module đọc/phân tích file chấm công `.xlsx/.xls/.csv` phía client (gửi dữ liệu đã chuẩn hóa về `Index.html` / `Mã.js`).
- `tests/server.js`: Máy chủ Node HTTP mock cục bộ (`127.0.0.1:4173`) chèn shim `google.script.run` trong bộ nhớ để kiểm thử trình duyệt mà không sửa `Index.html` trên đĩa.

## 2. Luồng gọi API & Tránh nghẽn Lock
1. Client gọi `gasCall(action, data)` trong `Index.html`:
   - Gộp các request đọc trùng lặp đang chạy (`_gasInFlight`).
   - Tự thử lại với backoff (`600ms`, `1200ms`, `2000ms`) cho các endpoint đọc/auth an toàn nếu gặp lỗi bận tạm thời.
2. Backend `DQWEB.call(action, payload, token)` trong `Mã.js`:
   - **Nhóm không khóa `ScriptLock`** (tránh lỗi `"Web đang bận"` khi đang import/sync): `/api/status`, `/api/challenge`, `/api/login`, `/api/logout`, `/api/me`, `/api/notifications`, `/api/admin/state`, `/api/admin/revenue`, `/api/admin/audit`, `/api/admin/alerts`, `/api/admin/deductions`, `/api/admin/hr/profiles`, `/api/admin/sheets/*`, `/api/admin/integrations/*`, `/api/admin/users-state`, `/api/admin/zalo/state`, `/api/admin/mobile/state`.
   - **Nhóm ghi có khóa `ScriptLock` (`tryLock(15000)`)**: mọi thao tác thay đổi dữ liệu (`/api/admin/import*`, `/api/admin/terms`, `/api/admin/payment*`, `/api/admin/deductions/*`, `/api/admin/hr/profile`, `/api/admin/lock`, `/api/admin/publish`, `/api/admin/merge*`, v.v.).
3. **Cache xác thực nhanh**: `dqBuildAuthMeta_` lưu `salts` + `loginUsers` rút gọn (giới hạn `< 88 KB`) vào `CacheService` gắn kèm `DQ_DB_CACHE_REV` để `/api/login` và `/api/challenge` phản hồi không cần tải sheet `Storage`.
