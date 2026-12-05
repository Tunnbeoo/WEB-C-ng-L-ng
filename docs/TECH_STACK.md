# TECH_STACK.md — Công nghệ sử dụng

- **Nền tảng Backend**: Google Apps Script (`runtimeVersion: "V8"`, `timeZone: "Asia/Ho_Chi_Minh"`, `executeAs: "USER_DEPLOYING"`, `access: "ANYONE_ANONYMOUS"` theo `appsscript.json`).
- **Dịch vụ Google Apps Script dùng tới**:
  - `SpreadsheetApp` (lưu DB `Storage`/`Previous` và đọc Google Sheets nguồn ở Safe Mode)
  - `PropertiesService` (lưu cấu hình `DQ_DATABASE`, `DQ_DB_CACHE_REV`, rate limit `fail_*`, cấu hình Zalo/Mobile key hash)
  - `CacheService` (session `session_*`, cache DB phân mảnh `dq_db_*`, auth meta `dq_auth_meta_*`, cache doanh thu/catalog)
  - `LockService` (`ScriptLock` cho ghi dữ liệu an toàn)
  - `Utilities` (SHA-256 `digest`, Base64, UUID)
  - `HtmlService` & `ContentService`
- **Frontend**: Vanilla HTML5 + CSS3 (CSS Variables Light/Dark, SVG Charts, responsive grid/table) + Vanilla JavaScript ES2020+ không framework build, dùng Web Crypto API (`PBKDF2` SHA-256 600.000 vòng) để băm mật khẩu phía trình duyệt.
- **Triển khai**: `clasp` (`.clasp.json`, `.claspignore`).
- **Kiểm thử tự động**: Node.js (`node tests/*.test.js` dùng `assert`, `vm`, `crypto`, `http`, `fs` — không phụ thuộc thư viện ngoài nặng nề).
