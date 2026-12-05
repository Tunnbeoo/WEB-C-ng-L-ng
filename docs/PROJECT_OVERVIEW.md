# PROJECT_OVERVIEW.md — Tổng quan dự án

## 1. Mục tiêu hệ thống
**Đồng Quê – Web Công & Lương** là nền tảng quản trị tập trung (F&B Operations & Payroll) cho chuỗi nhà hàng **Đồng Quê** & **Củi**, giúp chủ đầu tư và các cấp quản lý kiểm soát đồng bộ nhân sự, chấm công, bảng lương, tạm ứng/khấu trừ, thanh toán, đối chiếu 2 nguồn Excel và doanh thu/chi phí nhân sự tại một nơi mà không cần mở thủ công từng file Google Sheets.

## 2. Phạm vi chi nhánh
Hệ thống quản lý **4 chi nhánh** (`DQ_BRANCHES` trong `Mã.js`):
- `NVK` — Cây Trâm (Đồng Quê)
- `LVT` — Lê Văn Thọ (Đồng Quê)
- `CLT` — Củi Lái Thiêu
- `CTDM` — Củi Thủ Dầu Một

## 3. Phân hệ chức năng chính
- **Tổng quan & Doanh thu (`hub`, `overview`)**: KPI doanh thu ngày/tuần/tháng, cơ cấu thanh toán, so sánh chi nhánh, tỷ lệ chi phí nhân sự/doanh thu, bảng nguồn Google Sheets.
- **Chấm công & Đối chiếu (`Attendance.html`, `reconcile`)**: Nạp file chấm công `.xlsx/.xls/.csv` (kể cả file 2 sheet `FT` và `PT`), đối chiếu bijective 2 nguồn Công + Lương (`DQReconcile`), tính Lễ x2, xuất báo cáo `.xlsx`.
- **Bảng lương & Thanh toán (`payroll`, `payments`)**: Bảng lương dự kiến theo ngày công, breakdown cơ bản/OT/phụ cấp/khấu trừ, công bố, chốt khóa kỳ, ghi nhận thanh toán đơn lẻ & hàng loạt (`/api/admin/payments-bulk`).
- **Tạm ứng & Khấu trừ (`deductions`)**: Quản lý tạm ứng, đồng phục, tài sản/công cụ, tiền phạt, khấu trừ khác với quy trình duyệt bắt buộc trước khi cộng vào lương.
- **Nhân sự & Tài khoản (`hr`, `accounts`)**: Hồ sơ nhân sự, lịch sử thay đổi lương/chức vụ/chi nhánh, phân team `Team trong`/`Team ngoài` & hình thức `FT/PT/OL` hàng loạt, gộp tài khoản/nhân sự hàng loạt & tự động ánh xạ alias về sau.
- **Kiểm soát & Vận hành (`audit`, `alerts`, `requests`, `notifications`, `sheets`, `zalo`, `my_payroll`)**: Nhật ký hoạt động trước–sau, Trung tâm cảnh báo 5 nhóm, Cổng phiếu lương nhân viên Mobile-first, Giám sát kết nối Google Sheets Safe Mode và công cụ Auto Zalo.
