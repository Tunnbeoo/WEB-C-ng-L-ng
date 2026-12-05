# WORKFLOW.md — Quy trình vận hành 4 chi nhánh & 6 nhóm vai trò

## 1. Phạm vi 4 chi nhánh (`DQ_BRANCHES`)
- Nhóm thương hiệu **Đồng Quê**: `NVK` (Cây Trâm), `LVT` (Lê Văn Thọ).
- Nhóm thương hiệu **Củi**: `CLT` (Lái Thiêu), `CTDM` (Thủ Dầu Một).

## 2. Phân quyền theo vai trò (`DQ_ROLES` trong `Mã.js`)
Hệ thống quản lý phân quyền chi tiết qua `dqResolveUserAccess_(u)` theo **6 nhóm vai trò chính**:
1. **Chủ đầu tư / Tổng quản lý (`owner`: `chu_dau_tu`, `tong_quan_ly`)**: Toàn quyền trên cả 4 chi nhánh, xem toàn bộ tab (Doanh thu, Tổng quan, Cảnh báo, Bảng lương, Đối chiếu, Tạm ứng/Khấu trừ, Hồ sơ HR, Thanh toán, Yêu cầu, Chấm công, Tài khoản, Thông báo, Auto Zalo, Dữ liệu các quán, Nhật ký), sao lưu/khôi phục và chốt/mở khóa kỳ.
2. **Kế toán (`accountant`: `ke_toan`, `ke_toan_dong_que`, `ke_toan_cui`)**: Xem doanh thu/lương/đối chiếu/thanh toán/tạm ứng/hồ sơ HR/nhật ký đúng các chi nhánh được phân, duyệt tạm ứng & ghi nhận thanh toán, không tự cấp tài khoản quản trị cấp cao.
3. **Quản lý chi nhánh (`manager`, `teamScope: "all"`: `quan_ly_chi_nhanh`, `quan_ly_dong_que`, `quan_ly_cui`)**: Quản lý nhân sự, chấm công, bảng lương, đối chiếu, tài khoản và tạo đề xuất tạm ứng/khấu trừ trong phạm vi chi nhánh được giao.
4. **Quản lý bộ phận / Quản lý bếp (`manager`, `teamScope: "inside"`: `quan_ly_bo_phan`, `quan_ly_bep_dong_que`, `quan_ly_bep_cui`)**: Giới hạn chỉ thao tác nhân sự thuộc `Team trong` (Bếp) trong chi nhánh được phân (`dqCheckDeptScope_`), không truy cập nhân sự `Team ngoài`, không truy cập đối chiếu/doanh thu toàn hệ thống.
5. **Giám sát (`supervisor`: `giam_sat_dong_que`, `giam_sat_cui`)**: Theo dõi vận hành, cảnh báo và chấm công trong phạm vi được phân quyền.
6. **Nhân viên (`employee`, `teamScope: "self"`: `nhan_vien_dong_que`, `nhan_vien_cui`)**: Chỉ xem phiếu lương đã công bố (`batch.published === true`), ngày công và lịch sử lương/tạm ứng của chính mình qua cổng `/api/me`, và gửi yêu cầu kiểm tra công/lương.

## 3. Chu trình chốt công & trả lương hàng tháng
1. **Nạp dữ liệu**: Nạp bảng chấm công (`Attendance.html`) & bảng lương tháng (`+ Nạp bảng lương tháng`); hệ thống tự gộp alias, nhận diện `FT / PT / OL` (giữ nguyên `OL`/`Team` đã gán thủ công).
2. **Rà soát & Đối chiếu**: Kiểm tra **Trung tâm cảnh báo (`alerts`)**, sửa ngày công thiếu/lệch (có lưu lịch sử + lý do), hoặc dùng **Đối chiếu 2 nguồn (`reconcile`)**.
3. **Tạm ứng & Khấu trừ**: Tạo & duyệt hợp lệ các khoản tạm ứng/đồng phục/tài sản/tiền phạt trong `deductions`.
4. **Công bố → Nhân viên đối chiếu → Chốt kỳ**: Bấm `Công bố toàn quán/tháng` để nhân viên xem phiếu lương, xử lý các `Yêu cầu kiểm tra`, sau đó bấm `Chốt kỳ lương` để khóa chỉnh sửa.
5. **Thanh toán**: Ghi nhận từng người hoặc tích chọn **Thanh toán hàng loạt** tại tab `Thanh toán`, xuất báo cáo Excel/CSV lưu trữ.
