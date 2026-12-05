# DATA_INTEGRITY.md — Quy tắc bảo vệ dữ liệu & Toàn vẹn hệ thống

## 1. Bảo toàn kỳ lương đã chốt
- Mọi thao tác làm thay đổi công, mức lương, tạm ứng/khấu trừ, thanh toán hoặc gộp nhân sự vào kỳ đã khóa (`batch.locked === true`) phải bị chặn bởi `assertPeriodEditable` (trừ quy trình mở khóa có lý do bắt buộc của cấp đủ quyền).
- Thanh toán chỉ được ghi nhận cho kỳ lương đã công bố (`batch.published === true`) và dùng `operationId` duy nhất để chống ghi trùng khi bấm đúp hoặc retry mạng.

## 2. Xác nhận thao tác nhạy cảm
- Cả frontend (`dqConfirm`) và backend (`dqRequireConfirm_`) đều bắt buộc xác nhận tường minh trước các thao tác rủi ro cao:
  - Xóa nhân sự / tài khoản / khoản khấu trừ
  - Chốt hoặc mở lại kỳ lương
  - Công bố / thu hồi bảng lương
  - Thanh toán hàng loạt & duyệt/từ chối khấu trừ

## 3. Gộp nhân sự & Ánh xạ Alias tự động
- Khi gộp `sourceKey -> targetKey` (`dqMergeEmployee_` / `/api/admin/merge-employees-bulk`):
  - Lưu vào `employeeAliases` và thực hiện **path compression** (`A -> B -> C` rút gọn về `C`).
  - Các lần nạp bảng lương hoặc bảng giờ công về sau tự động phân giải theo `employeeAliases` và tên đã chuẩn hóa (`sourceNameFold`) để không tạo nhân sự trùng lặp.
  - Khi khôi phục/tạo lại mã đã gộp (`create-user`), xóa alias cũ tương ứng để tránh định tuyến nhầm.

## 4. Nhật ký hoạt động (`dqRecordAudit_`)
- Mọi thay đổi dữ liệu quan trọng ghi đầy đủ: `actor`, `actorRole`, `at`, `action`, `branch`, `targetKey`, `beforeData`, `afterData`, `confirmed`.
- Áp dụng giới hạn dung lượng an toàn (`<= 3000` bản ghi hoặc `<= 350 KB` JSON) để không vượt giới hạn cell/Storage của Google Sheets.

## 5. Google Sheets Safe Mode
- Mặc định hệ thống chạy `DQ_SHEETS_SAFE_MODE` (chỉ đọc và kiểm tra sức khỏe kết nối `/api/admin/sheets/health`).
- Cấm tuyệt đối hành vi tự động ghi đè ngược lên các Google Sheets nguồn vận hành thực tế của quán khi chưa có chỉ định và cấu hình riêng được phê duyệt.
