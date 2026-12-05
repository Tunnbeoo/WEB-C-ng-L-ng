# DEVELOPMENT_GUIDE.md — Hướng dẫn phát triển & kiểm thử cục bộ

## 1. Khởi chạy môi trường test cục bộ
- Yêu cầu Node.js `>= 20.19` (đã cài trên máy `v26.x`).
- Chạy mock server phục vụ `Index.html` và `Attendance.html` tại `http://127.0.0.1:4173`:
  ```powershell
  node tests/server.js
  ```
- **Lưu ý quan trọng**: `tests/server.js` chèn mock shim `google.script.run` trong bộ nhớ khi trả HTTP response; file `Index.html` trên đĩa luôn sạch 100% cho Google Apps Script.

## 2. Bộ lệnh kiểm thử chuẩn
Kiểm tra cú pháp + GAS safety + toàn bộ `12` test suites:
```powershell
node -c "Mã.js"
node -c "tests/server.js"
Get-ChildItem -Path "tests\*.test.js" | ForEach-Object { Write-Host "=== $($_.Name) ==="; node $_.FullName; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE } }
```

## 3. Quy chuẩn khi thêm/sửa tính năng
1. **Không sửa nhầm hợp đồng DOM**: xem `.agents/rules/dongque-gas-guardrails.md` trước khi chạm vào `payroll()`, `payrollFilters()`, `setupPayrollGroups()` hoặc CSS theme.
2. **Backend (`Mã.js`)**:
   - Endpoint chỉ đọc/auth phải nằm trong danh sách không khóa `ScriptLock` ở `DQWEB.call()`.
   - Endpoint ghi bắt buộc kiểm tra phân quyền (`dqResolveUserAccess_` + `ensureBranchInScope` / `dqCheckDeptScope_`), kiểm tra khóa kỳ (`assertPeriodEditable`), yêu cầu xác nhận (`dqRequireConfirm_`) với thao tác nhạy cảm và ghi `dqRecordAudit_`.
3. **Mock parity (`tests/server.js`)**: Khi thêm endpoint hoặc trường dữ liệu mới ở `Mã.js`, kiểm tra và bổ sung mock tương ứng trong `tests/server.js` (tránh tạo `case` trùng lặp).
4. **GAS HtmlService safety**: Tuyệt đối không viết chuỗi `<?` bên trong `<script>` của `Index.html` hoặc `Attendance.html`; mọi block `<script>` phải compile được qua `new vm.Script(...)`.
