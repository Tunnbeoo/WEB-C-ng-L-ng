# AGENTS.md — Đồng Quê Web Công & Lương (Harness Guide)

> Trung tâm điều phối cho Antigravity trên dự án **Đồng Quê – Web Công & Lương** (4 chi nhánh: `NVK`, `LVT`, `CLT`, `CTDM`).
> Luôn ưu tiên **chính xác dữ liệu, phân quyền 6 nhóm vai trò và bảo toàn nghiệp vụ đang chạy**.

---

## 1. Quy trình làm việc bắt buộc (7 bước)
`PHÂN TÍCH → KIỂM TRA CONTEXT (docs/) → LẬP KẾ HOẠCH → THỰC HIỆN → KIỂM THỬ → ĐÁNH GIÁ → CẬP NHẬT TÀI LIỆU`

**Trước khi sửa code:**
1. Đọc `docs/TASK_PROGRESS.md` và `docs/KNOWN_ISSUES.md` để nắm trạng thái và lỗi đang mở.
2. Chỉ đọc đúng file trong `docs/` liên quan trực tiếp tới nhiệm vụ (tránh nạp thừa toàn bộ `docs/`).
3. Đọc `.agents/rules/dongque-gas-guardrails.md` để nắm các bất biến kỹ thuật cấp code (`LockService`, Payroll DOM, `vm.Script`, Dark Mode, `tests/server.js`).
4. Đối chiếu mã nguồn thật (`Mã.js`, `Index.html`, `Attendance.html`) trước khi đề xuất thay đổi; không tự suy diễn nghiệp vụ chưa xác nhận.

**Sau khi hoàn thành:**
1. Chạy đầy đủ cổng kiểm thử bắt buộc (Mục 4) và xác nhận bằng kết quả thật.
2. Cập nhật `docs/TASK_PROGRESS.md`, `docs/CHANGELOG.md` (và `docs/KNOWN_ISSUES.md` / `docs/DECISIONS.md` nếu phát sinh vấn đề hoặc quyết định mới).
3. Sau khi toàn bộ cổng kiểm thử (Mục 4) đạt 100%, tự động:
   - Chạy `clasp push` cho các thư mục dự án GAS đã sửa có `.clasp.json` (như `WEB Công Lương`, `../sheet/Cay Tram`, `../sheet/LVT`), đồng thời chạy `clasp deployments` + `clasp deploy -i <liveDeploymentId> -d "..."` cho `WEB Công Lương` (giữ nguyên link `/exec` hiện tại).
   - Chạy `git add`, `git commit` và `git push` lên `origin` (sau khi kiểm tra `git status --short` không lẫn tệp tạm/bí mật) và báo cáo kết quả.

---

## 2. Phân loại công cụ & Quyền hạn
| Nhóm công cụ | Phạm vi được phép | Giới hạn & Ràng buộc |
| :--- | :--- | :--- |
| **Đọc & Phân tích** | `read_file`, tìm kiếm read-only, đọc `docs/` | Chỉ đọc file/dải dòng cần thiết. |
| **Chỉnh sửa mã nguồn** | `edit_file`, `write_file` | Chỉ sửa trong phạm vi nhiệm vụ; giữ nguyên công thức lương & schema trừ khi được duyệt. |
| **Google Sheets / Dữ liệu** | Chế độ **Safe Mode** (`DQ_SHEETS_SAFE_MODE`, `/api/admin/sheets/health`) | Chỉ đọc và kiểm tra kết nối/định dạng; **cấm** tự ý ghi đè dữ liệu thật hoặc đổi tên Sheet/công thức. |
| **Database (`Storage`)** | Đọc/ghi qua hàm chuẩn trong `Mã.js` và test sandbox | **Cấm** xóa dữ liệu thật hoặc sửa trực tiếp sheet `Storage`/`Previous`. |
| **Testing & Browser** | `node tests/*.test.js`, `node tests/server.js` (`http://127.0.0.1:4173`), browser check | Tắt background server sau khi kiểm thử xong; không dùng dữ liệu giả thay thế dữ liệu thật trong production. |
| **Git & Deployment** | `git status`, `git diff`, `git commit`, `git push`, `clasp push` & `clasp deploy -i <liveDeploymentId>` (tự động sau khi pass toàn bộ test) | **Cấm** tự ý tạo deployment mới đổi URL (thiếu `-i`), `git push --force`, hoặc tiết lộ API Key/Secret/Token nếu chưa có xác nhận rõ của chủ dự án. |

**Thao tác rủi ro cao bắt buộc xác nhận người dùng:** xóa dữ liệu, mở/chốt kỳ lương thật, ghi thanh toán hàng loạt trên production, thay đổi cấu trúc DB, tạo deployment GAS mới đổi URL `/exec`, hoặc `git push --force`.

---

## 3. Skills ưu tiên sử dụng (`.agents/skills/`)
- `context-engineering` / `using-superpowers`: định hướng đọc context trước khi code.
- `systematic-debugging`: điều tra tận gốc nguyên nhân trước khi vá lỗi.
- `frontend-ui-engineering` & `browser-testing-with-devtools`: sửa và kiểm tra giao diện Light/Dark/Mobile.
- `verification-before-completion`: chỉ kết luận xong sau khi chạy test & xem kết quả thực tế.
- `ponytail` (`.agents/rules/ponytail.md`): giữ thay đổi gọn, tái sử dụng component hiện có, tránh tạo code thừa.

---

## 4. Cổng kiểm thử bắt buộc trước khi kết luận hoàn thành
1. **Cú pháp & GAS HtmlService**:
   - `node -c "Mã.js"` và `node -c "tests/server.js"` không lỗi.
   - Mọi `<script>` trong `Index.html` và `Attendance.html` không chứa `<?` và biên dịch sạch dưới `vm.Script`.
2. **Toàn bộ Test Suites (`tests/*.test.js`)**:
   - Chạy lần lượt toàn bộ file `tests/*.test.js` (hiện có `12` suites) — **100% PASS, 0 failed**.
3. **Kiểm thử giao diện (khi có sửa HTML/CSS/JS UI)**:
   - Kiểm tra trực tiếp trên `http://127.0.0.1:4173` (Light Mode, Dark Mode, Mobile `390×844`, `0` console error, `0` HTTP `>= 400`).

**Mỗi lần sửa lỗi phải ghi nhận đủ 4 ý:** Nguyên nhân · Phương án sửa · Kết quả kiểm thử · Biện pháp ngăn tái diễn (vào `docs/KNOWN_ISSUES.md` hoặc `.agents/rules/`).

---

## 5. Bản đồ Knowledge Base (`docs/`) — Đọc theo nhu cầu
- **Tổng quan & Kiến trúc**: `docs/PROJECT_OVERVIEW.md`, `docs/ARCHITECTURE.md`, `docs/TECH_STACK.md`, `docs/DATABASE_SCHEMA.md`, `docs/DEVELOPMENT_GUIDE.md`
- **Nghiệp vụ & Vận hành Đồng Quê**: `docs/BUSINESS_RULES.md`, `docs/DATA_INTEGRITY.md`, `docs/WORKFLOW.md`, `docs/DEPLOYMENT.md`, `docs/BACKUP_RECOVERY.md`
- **Trí nhớ liên phiên**: `docs/TASK_PROGRESS.md`, `docs/KNOWN_ISSUES.md`, `docs/DECISIONS.md`, `docs/CHANGELOG.md`
