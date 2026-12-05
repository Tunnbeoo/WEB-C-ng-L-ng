# BACKUP_RECOVERY.md — Sao lưu & Khôi phục dữ liệu

## 1. Cơ chế sao lưu tự động trên Google Spreadsheet
- Mỗi lần gọi `write(db)` trong `Mã.js`:
  - Toàn bộ dữ liệu hiện tại của sheet `Storage` được sao chép sang sheet `Previous` trước khi ghi đè.
  - Dữ liệu mới được mã hóa Base64 (`UTF-8`), chia chunk `40.000` ký tự và lưu kèm checksum SHA-256 ở ô `[1,2]`.
  - Nếu `load()` phát hiện checksum không khớp, hệ thống báo lỗi toàn vẹn ngay (`"Kiểm tra dữ liệu không khớp. Cần phục hồi từ Previous."`) để tránh ghi đè hỏng dữ liệu.

## 2. Sao lưu & Khôi phục qua giao diện Web (`.json`)
- **Tải bản sao lưu**: Người dùng có quyền `canBackup` (`Chủ đầu tư` / `Tổng quản lý`) bấm **`↓ Tải bản sao lưu`** ở thanh sidebar (endpoint `/api/admin/backup`) để tải toàn bộ snapshot JSON về máy.
- **Khôi phục / Ghép dữ liệu cũ**: Bấm **`↑ Ghép dữ liệu cũ (.json)`** (`/api/admin/restore-backup`) để ghép/phục hồi các kỳ công, cấu hình lương, hồ sơ, tài khoản và giữ nguyên tính nhất quán `employeeAliases`.
- **Thư mục dự phòng cục bộ**: `_backup/` lưu các bản chụp mã nguồn trước những đợt nâng cấp lớn (đã được loại khỏi `clasp push` qua `.claspignore`).

## 3. Quy trình khôi phục an toàn khi có sự cố
1. **Không** chỉnh sửa thủ công từng ô Base64 trong sheet `Storage`.
2. Tải ngay bản sao lưu `.json` mới nhất (nếu web còn đọc được) hoặc copy nội dung từ sheet `Previous` sang `Storage` trong Spreadsheet `DQ_DATABASE`.
3. Xóa cache `DQ_DB_CACHE_REV` / chạy làm mới dữ liệu trên web để `load()` nạp lại đúng bản dữ liệu đã khôi phục.
4. Kiểm tra lại số lượng nhân sự, kỳ công đã khóa và log trong `Nhật ký hoạt động`.
