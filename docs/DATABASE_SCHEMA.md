# DATABASE_SCHEMA.md — Cấu trúc lưu trữ dữ liệu

## 1. Cách lưu trữ vật lý (`Mã.js`)
- Dữ liệu web lưu trong Google Spreadsheet riêng (ID giữ tại Script Property `DQ_DATABASE`) gồm 2 sheet:
  - `Storage`: ô `[1,1]` chứa số mảnh Base64, `[1,2]` chứa `digest(raw)` kiểm tra toàn vẹn; từ hàng 2 trở đi mỗi hàng chứa tối đa `40.000` ký tự Base64 của JSON DB.
  - `Previous`: bản sao chụp lại dữ liệu `Storage` trước mỗi lần `write(db)` để dự phòng khôi phục.
- Cache phân mảnh trong `CacheService`: key `dq_db_meta_<schema>_<rev>` + các chunk `dq_db_<schema>_<rev>_<i>` (tối đa `85.000` ký tự/chunk).

## 2. Cấu trúc các khóa cấp 1 trong JSON DB (`version: 2`)
- `users`: Danh sách tài khoản đăng nhập (`id`, `key` dạng `BRANCH|EMP_ID`, `name`, `role`, `roleKey`, `branches`, `teamScope`, `isRootOwner`, `active`, `pending`, `needsReset`, `salt`, `hash`, `iterations`, `revision`).
- `batches`: Map theo `"YYYY-MM|BRANCH"` (`branch`, `period`, `importedAt`, `published`, `publishedAt`, `locked`, `lockedAt`, `updatedAt`, `rows` chấm công theo ngày của nhân viên).
- `terms`: Map theo `"YYYY-MM|BRANCH|EMP_ID"` (`type`: `"monthly"|"hourly"`, `ftKind`: `"normal"|"stay"`, `daysMode`: `"minus2"|"full"`, `rate`, `hoursPerDay`, `otRate`, `allowance`, `otherBonus`, `advance`, `adjustment`, `heldSalary`, `tetReserve`, `socialInsurance`, `aiaInsurance`, `standardDays`, `positionCode`, `holidayDates`, `note`).
- `salaryProfiles`: Hồ sơ mức lương mặc định theo nhân sự (`key`, `branch`, `name`, `team`, `employment`, `rate`, `type`, `positionCode`, ...).
- `employeeGroups`: Map phân loại theo `key` (`team`: `"inside"|"outside"|""`, `employment`: `"FT"|"PT"|"OL"|""`, `manual`: boolean, `source`, `name`).
- `employeeAliases`: Map `sourceKey -> targetKey` ghi nhận gộp nhân sự để tự ánh xạ các lần nạp sau.
- `deletedEmployees`: Danh sách nhân sự đã xóa mềm/ngăn tái tạo ngoài ý muốn.
- `payments`: Mảng giao dịch đã trả (`id`, `operationId`, `key`, `period`, `amount`, `date`, `note`, `actor`, `at`, `voided`, `voidReason`).
- `requests`: Mảng yêu cầu kiểm tra công/lương từ nhân viên (`id`, `key`, `period`, `kind`, `target`, `reason`, `status`: `"open"|"resolved"|"rejected"`, `reply`, `respondedAt`).
- `deductions`: Mảng khoản tạm ứng & khấu trừ (`id`, `key`, `branch`, `period`, `category`: `advance|uniform|asset_tool|penalty|other`, `amount`, `status`: `pending|approved|rejected`, `note`, `actor`, `confirmedBy`, `confirmedAt`).
- `hrProfiles`: Map thông tin nhân sự mở rộng theo `key` (`phone`, `email`, `cccd`, `position`, `department`, `hireDate`, `leaveDate`, `status`, `assets`, ...).
- `hrHistory`: Mảng lịch sử thay đổi lương, chức vụ, chi nhánh, trạng thái HR.
- `retentions`: Dữ liệu đầu kỳ/hoàn trả lương giam & giữ Tết.
- `notifications`: Thông báo nội bộ cho nhân viên.
- `audit`: Mảng nhật ký hoạt động có cấu trúc (`at`, `actor`, `actorRole`, `action`, `detail`, `branch`, `targetKey`, `beforeData`, `afterData`, `confirmed`) — giới hạn tự cắt giữ `<= 3000` mục và `<= 350 KB`.
