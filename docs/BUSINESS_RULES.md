# BUSINESS_RULES.md — Quy tắc nghiệp vụ Đồng Quê

## 1. Quy tắc chấm công theo chi nhánh
- **Công chuẩn tháng (`daysMode`)**:
  - Mặc định (`minus2`): `số ngày trong tháng − 2` (2 ngày off/tháng).
  - Tùy chọn đủ tháng (`full`): `số ngày trong tháng` (cấu hình riêng từng nhân viên).
- **Quy đổi giờ công theo chi nhánh**:
  - `NVK` (Cây Trâm): Ca 12h dùng **4 lượt chấm công** (2 cặp lên–xuống); FT `9h` tính OT theo `(ngày − 2)`; PT tính theo giờ.
  - `LVT` (Lê Văn Thọ): Ca 12h dùng **2 lượt chấm công** (`giờ ra − giờ vào − 3h nghỉ`, tối đa 12h); FT `< 12h` có OT.
  - `CLT` & `CTDM` (Củi): Đọc báo cáo Vào/Ra; FT 12h không tính OT (trừ khi có OT điều chỉnh thủ công); PT tính theo giờ.
- **Giới hạn hợp lệ**: Tổng giờ công mỗi ngày nằm trong `[0, 24]`; giữ nguyên các dòng `0h` tường minh khi tách ngày.

## 2. Phân loại nhân sự thống nhất (`FT / PT / OL`)
- Hệ thống thống nhất 3 hình thức: `FT` (Full Time), `PT` (Part Time / `PT1..PT4`, `TC`), `OL` (Ở lại / `hoursPerDay >= 12` hoặc `ftKind === "stay"`).
- Tự động nhận diện từ bảng lương và bảng giờ công (bao gồm file 2 sheet tách riêng `FT` và `PT`).
- **Quy tắc bảo vệ thủ công**: Khi quản trị đã gắn `Team` hoặc hình thức `OL` thủ công (`manual: true`), các lần nạp bảng lương tháng mới về sau **không được ghi đè** lại thành `FT`/`PT` mặc định.

## 3. Công thức tính lương, OT, Lễ x2 & Khấu trừ
- **Lương cơ bản (`base`)**:
  - Theo giờ (`hourly`): `regular * rate`.
  - Theo tháng (`monthly`): chia đơn giá theo `rate / days / hoursPerDay * regular`.
- **Tăng ca (`overtime`)**: `ot * effectiveOtRate` (mặc định FT 12h/stay `otRate = 0` trừ khi cấu hình cho phép).
- **Ngày Lễ x2 (`holidayDates`)**: Tự động cộng phần phụ trội Lễ x2 trên giờ thường + OT hợp lệ của các ngày lễ đã khai báo (tránh nhân đôi 2 lần nếu dữ liệu nguồn đã nhân).
- **Phụ cấp & Thưởng**: `allowance + otherBonus`.
- **Khấu trừ & Khoản giữ**: `advance + adjustment + heldSalary + tetReserve + socialInsurance + aiaInsurance` cộng với tổng các khoản đã duyệt (`status === "approved"`) từ module **Tạm ứng & Khấu trừ** (`deductions`).
  - Các khoản ở trạng thái `pending` hoặc `rejected` **tuyệt đối không** tổng hợp vào bảng lương (`0 đ` ảnh hưởng).
  - Các mục `uniform` / `asset_tool` cấp phát không trừ tiền (`amount = 0`) vẫn được lưu theo dõi tài sản mà không làm sai lệch thực nhận.

## 4. Doanh thu & COGS
- Doanh thu `NVK` đọc từ bảng *"nguồn doanh thu CT"* (`dqRevenueData_`), chia 3 kênh: Tiền mặt, CK TK HKD, Chuyển khoản.
- Chi phí & Doanh thu đa chi nhánh đọc từ bảng *COGS ngày* (`parseCogsReport`) và đối chiếu với quỹ lương gộp để tính tỷ lệ **Chi phí NS / Doanh thu**. Không bao giờ tự sinh doanh thu giả cho chi nhánh chưa có nguồn dữ liệu.
