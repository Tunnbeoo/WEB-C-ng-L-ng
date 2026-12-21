import { escHtml } from "../format.js";
import { getApiUrl, isLocalHost, loginUser, postAction, setApiUrl } from "../api.js";

export function renderLogin(root, ctx) {
  const savedUrl = getApiUrl();
  const local = isLocalHost();
  let showPass = false;
  let showConfig = !savedUrl;
  let busy = false;
  let errorMsg = "";
  let statusMsg = "";

  function draw() {
    root.innerHTML = `
      <div class="login-shell">
        <div class="login-card">
          <div class="brand-wrap">
            <div class="brand-badge">ĐQ</div>
            <div class="brand-text">
              <div class="brand-title">Đồng Quê · Công &amp; Lương</div>
              <div class="brand-sub">Ứng dụng Quản lý &amp; Cổng Nhân viên</div>
            </div>
            <button type="button" class="icon-btn" id="loginThemeBtn" title="Đổi giao diện Sáng / Tối">
              ${ctx.themeIcon()}
            </button>
          </div>

          ${errorMsg ? `<div class="alert-box alert-error">${escHtml(errorMsg)}</div>` : ""}
          ${statusMsg ? `<div class="alert-box alert-success">${escHtml(statusMsg)}</div>` : ""}

          <form id="loginForm" class="list-stack" autocomplete="on">
            <div class="field">
              <label for="loginId">Mã nhân viên / Tên đăng nhập</label>
              <input id="loginId" name="username" class="input" type="text" placeholder="VD: NVK-01 hoặc admin" autocomplete="username" required />
            </div>

            <div class="field">
              <label for="loginPass">Mật khẩu</label>
              <div class="input-wrap">
                <input id="loginPass" name="password" class="input" type="${showPass ? "text" : "password"}" placeholder="Nhập mật khẩu" autocomplete="current-password" required />
                <button type="button" class="input-eye" id="togglePassBtn" aria-label="Hiện/ẩn mật khẩu">
                  ${showPass ? "Ẩn" : "Hiện"}
                </button>
              </div>
            </div>

            <label style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--text-secondary);cursor:pointer;">
              <input type="checkbox" id="rememberChk" checked />
              <span>Ghi nhớ đăng nhập trên thiết bị này</span>
            </label>

            <button type="submit" class="btn btn-primary btn-full" ${busy ? "disabled" : ""}>
              ${busy ? "Đang xác thực..." : "Đăng nhập"}
            </button>
          </form>

          ${
            local
              ? `<div style="border-top:1px solid var(--border);padding-top:12px;display:flex;flex-direction:column;gap:8px;">
                  <div class="section-sub">Chế độ kiểm thử cục bộ (Mock Data):</div>
                  <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                    <button type="button" class="btn btn-outline btn-sm" id="demoMgrBtn">Vào Quản lý</button>
                    <button type="button" class="btn btn-outline btn-sm" id="demoEmpBtn">Vào Nhân viên</button>
                  </div>
                </div>`
              : ""
          }

          <div style="border-top:1px solid var(--border);padding-top:10px;">
            <button type="button" id="toggleCfgBtn" style="font-size:12px;font-weight:600;color:var(--primary);">
              ${showConfig ? "▾ Ẩn kết nối máy chủ GAS" : "▸ Kết nối máy chủ GAS (/exec)"}
            </button>
            ${
              showConfig
                ? `<div class="list-stack" style="margin-top:10px;">
                    <div class="field">
                      <label for="gasUrlInput">URL Web App Google Apps Script (/exec)</label>
                      <input id="gasUrlInput" class="input" type="url" value="${escHtml(savedUrl)}" placeholder="https://script.google.com/macros/s/.../exec" />
                    </div>
                    <div style="display:flex;gap:8px;">
                      <button type="button" class="btn btn-outline btn-sm" id="saveGasUrlBtn" style="flex:1;">Lưu URL</button>
                      <button type="button" class="btn btn-outline btn-sm" id="testGasUrlBtn" style="flex:1;">Kiểm tra kết nối</button>
                    </div>
                  </div>`
                : ""
            }
          </div>
        </div>
      </div>
    `;

    root.querySelector("#loginThemeBtn")?.addEventListener("click", () => {
      ctx.toggleTheme();
      draw();
    });

    root.querySelector("#togglePassBtn")?.addEventListener("click", () => {
      showPass = !showPass;
      const curId = root.querySelector("#loginId")?.value || "";
      const curPass = root.querySelector("#loginPass")?.value || "";
      draw();
      if (root.querySelector("#loginId")) root.querySelector("#loginId").value = curId;
      if (root.querySelector("#loginPass")) root.querySelector("#loginPass").value = curPass;
    });

    root.querySelector("#toggleCfgBtn")?.addEventListener("click", () => {
      showConfig = !showConfig;
      draw();
    });

    root.querySelector("#saveGasUrlBtn")?.addEventListener("click", () => {
      const val = root.querySelector("#gasUrlInput")?.value || "";
      setApiUrl(val);
      statusMsg = "Đã lưu URL máy chủ kết nối.";
      errorMsg = "";
      draw();
    });

    root.querySelector("#testGasUrlBtn")?.addEventListener("click", async () => {
      const val = root.querySelector("#gasUrlInput")?.value || "";
      setApiUrl(val);
      errorMsg = "";
      statusMsg = "Đang kiểm tra...";
      draw();
      try {
        const res = await postAction("/api/mobile/schema", {}, { token: "", apiUrl: val || getApiUrl() });
        statusMsg = `Kết nối thành công! Schema v${res.schemaVersion || 1} (${(res.branches || []).join(", ")}).`;
      } catch (err) {
        statusMsg = "";
        errorMsg = err.message || "Không thể kết nối máy chủ.";
      }
      draw();
    });

    root.querySelector("#loginForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (busy) return;
      const id = root.querySelector("#loginId")?.value || "";
      const pass = root.querySelector("#loginPass")?.value || "";
      const remember = !!root.querySelector("#rememberChk")?.checked;
      busy = true;
      errorMsg = "";
      statusMsg = "";
      draw();
      try {
        const res = await loginUser(id, pass, remember);
        ctx.onLoginSuccess(res.user);
      } catch (err) {
        busy = false;
        errorMsg = err.message || "Đăng nhập thất bại.";
        draw();
      }
    });

    root.querySelector("#demoMgrBtn")?.addEventListener("click", async () => {
      busy = true;
      errorMsg = "";
      draw();
      try {
        const res = await loginUser("admin", "1234", true);
        ctx.onLoginSuccess(res.user);
      } catch (err) {
        busy = false;
        errorMsg = err.message;
        draw();
      }
    });

    root.querySelector("#demoEmpBtn")?.addEventListener("click", async () => {
      busy = true;
      errorMsg = "";
      draw();
      try {
        const res = await loginUser("NVK-01", "1234", true);
        ctx.onLoginSuccess(res.user);
      } catch (err) {
        busy = false;
        errorMsg = err.message;
        draw();
      }
    });
  }

  draw();
}
