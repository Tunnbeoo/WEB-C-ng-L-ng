# Đồng Quê · Công & Lương Mobile App (iOS `.ipa` & Android `.apk`)

Ứng dụng Mobile nội bộ trong `mobile-app/` đóng gói bằng **Capacitor** thành App cài trực tiếp trên iPhone (`.ipa`) và Android (`.apk`) — toàn bộ giao diện nằm sẵn trong App (không truy cập qua trình duyệt/đường link web), chỉ gọi API JSON tới máy chủ Google Apps Script (`/exec`) để lấy dữ liệu chung với `WEB Công Lương`.

---

## 1. Gắn sẵn URL máy chủ Google Apps Script (`/exec`)
Trước khi build file cài đặt cho nhân viên, điền URL Web App GAS của bạn vào `mobile-app/js/config.js`:
```js
export const DEFAULT_GAS_EXEC_URL = "https://script.google.com/macros/s/.../exec";
```
*(Hoặc truyền trực tiếp vào ô `gas_exec_url` khi bấm chạy GitHub Actions ở bước 2 — nhân viên mở App lên là đăng nhập luôn, không cần nhập URL).*

---

## 2. Đóng gói file `.ipa` (iOS) & `.apk` (Android) trên GitHub Actions (không cần máy Mac)
1. Đẩy mã nguồn lên GitHub repository của bạn (Private repo).
2. Vào tab **Actions** → chọn workflow **`Build Đồng Quê Mobile App (iOS & Android)`** → bấm **Run workflow** (có thể dán `gas_exec_url` tại đây).
3. Chờ hoàn tất rồi tải 2 file trong mục **Artifacts**:
   - `DongQue-iOS-unsigned.ipa` (cho iPhone/iPad)
   - `DongQue-Android.apk` (cho Android)

---

## 3. Cách cài đặt nội bộ cho nhân viên quán
- **Android**: Gửi trực tiếp file `DongQue-Android.apk` qua Zalo/Drive để nhân viên mở và cài đặt (*Cho phép cài từ nguồn này*).
- **iPhone — Test trực tiếp miễn phí (7 ngày/lần)**:
  - Trên Windows, cài **Sideloadly** (hoặc **AltStore**), cắm dây cáp iPhone vào máy tính, kéo file `DongQue-iOS-unsigned.ipa` vào và nhập Apple ID để ký cài trực tiếp lên iPhone.
  - *Lưu ý*: Chứng chỉ Apple ID miễn phí hết hạn sau 7 ngày (cần ký lại).
- **iPhone — Cài nội bộ lâu dài cho toàn bộ nhân viên quán**:
  - Đăng ký tài khoản **Apple Developer (\$99/năm)** và phát hành qua **TestFlight** (tối đa 10.000 nhân viên nội bộ, không cần đưa lên App Store công khai, tự động cập nhật bản mới qua app TestFlight).

---

## 4. Chạy kiểm thử cục bộ trên máy tính
```bash
node tests/server.js
```
Mở `http://127.0.0.1:4173/mobile/` (hoặc `http://<IP_LAN>:4173/mobile/` trên điện thoại cùng Wi-Fi).
