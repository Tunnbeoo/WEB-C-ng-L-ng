# DEPLOYMENT.md — Quy trình cập nhật & triển khai hệ thống

## 1. Cấu trúc tệp đẩy lên Google Apps Script
- Cấu hình nằm tại `.clasp.json` (`scriptId`, `rootDir: ""`, `scriptExtensions: [".js", ".gs"]`, `htmlExtensions: [".html"]`).
- `.claspignore` loại trừ các thư mục không chạy trên GAS: `_backup/**`, `*.zip`, `.git/**`, `tests/**`, `.agents/**`, `docs/**`, `AGENTS.md`.
- Các tệp thực sự chạy trên Apps Script Web App chỉ gồm:
  - `appsscript.json`
  - `Mã.js`
  - `Index.html`
  - `Attendance.html`

## 2. Checklist bắt buộc trước khi triển khai
1. Chạy toàn bộ cổng kiểm thử tự động (`12/12` test suites, `node -c "Mã.js"`, kiểm tra GAS `vm.Script` & không có `<?` trong `<script>`).
2. Chạy thử trên `node tests/server.js` (`http://127.0.0.1:4173`) kiểm tra không có lỗi console/HTTP.
3. Kiểm tra `git status --short` để bảo đảm không lẫn tệp tạm hoặc thông tin bí mật.
4. **Xin xác nhận của chủ dự án** trước khi đẩy lên môi trường thật.

## 3. Các bước triển khai lên Google Apps Script (khi được duyệt)
1. Đẩy mã nguồn:
   ```powershell
   clasp push
   ```
2. Tạo bản triển khai mới (hoặc cập nhật Deployment đang chạy trong trình soạn thảo Apps Script / `clasp deploy`) để người dùng truy cập link `/exec` thấy phiên bản mới nhất.
3. Sau khi triển khai, kiểm tra lại `/api/status`, đăng nhập thử, mở `Dữ liệu các quán` (Safe Mode) để xác nhận kết nối Google Sheets ổn định.
