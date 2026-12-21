import { getSession, loadCache, logoutUser, postAction, saveCache } from "./api.js";
import { escHtml, fmtTime } from "./format.js";
import { renderLogin } from "./views/login.js";
import { renderManagerApp } from "./views/manager.js";
import { renderEmployeePortal } from "./views/employee.js";

const root = document.getElementById("app");
let currentUser = null;
let sharedData = {};
let syncing = false;
let lastSyncTime = "";

function getTheme() {
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

function toggleTheme() {
  const next = getTheme() === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  try {
    localStorage.setItem("dq_mobile_theme", next);
  } catch (e) {}
  return next;
}

function themeIcon() {
  if (getTheme() === "dark") {
    return `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`;
  }
  return `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
}

function toast(msg) {
  document.querySelector(".toast")?.remove();
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = String(msg || "");
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

function closeSheet() {
  document.querySelector(".sheet-backdrop")?.remove();
}

function closeModal() {
  document.querySelector(".modal-backdrop")?.remove();
}

function openModal(title, bodyHtml, onReady) {
  closeModal();
  const wrap = document.createElement("div");
  wrap.className = "modal-backdrop";
  wrap.innerHTML = `
    <div class="modal-dialog" role="dialog" aria-modal="true">
      <div class="sheet-header">
        <h3 class="sheet-title">${escHtml(title)}</h3>
        <button type="button" class="icon-btn" id="modalCloseBtn" aria-label="Đóng">✕</button>
      </div>
      <div class="sheet-body">${bodyHtml}</div>
    </div>
  `;
  wrap.addEventListener("click", (e) => {
    if (e.target === wrap) closeModal();
  });
  wrap.querySelector("#modalCloseBtn")?.addEventListener("click", closeModal);
  document.body.appendChild(wrap);
  if (typeof onReady === "function") onReady(wrap.querySelector(".modal-dialog"));
}

function openSheet(title, bodyHtml, onReady) {
  closeSheet();
  const wrap = document.createElement("div");
  wrap.className = "sheet-backdrop";
  wrap.innerHTML = `
    <div class="sheet-panel" role="dialog" aria-modal="true">
      <div class="sheet-header">
        <h3 class="sheet-title">${escHtml(title)}</h3>
        <button type="button" class="icon-btn" id="sheetCloseBtn" aria-label="Đóng">✕</button>
      </div>
      <div class="sheet-body">${bodyHtml}</div>
    </div>
  `;
  wrap.addEventListener("click", (e) => {
    if (e.target === wrap) closeSheet();
  });
  wrap.querySelector("#sheetCloseBtn")?.addEventListener("click", closeSheet);
  document.body.appendChild(wrap);
  if (typeof onReady === "function") onReady(wrap.querySelector(".sheet-panel"));
}

async function fetchSharedData() {
  if (!currentUser) return;
  syncing = true;
  render();
  try {
    if (currentUser.isPortalUser) {
      const [state, revenue, alerts, deductions, hrProfiles, audit] = await Promise.all([
        postAction("/api/admin/state", {}),
        postAction("/api/admin/revenue", {}).catch(() => ({})),
        postAction("/api/admin/alerts", {}).catch(() => ({ alerts: [] })),
        postAction("/api/admin/deductions", {}).catch(() => ({ items: [] })),
        postAction("/api/admin/hr/profiles", {}).catch(() => ({ profiles: [] })),
        postAction("/api/admin/audit", {}).catch(() => ({ entries: [] })),
      ]);
      sharedData = { state, revenue, alerts, deductions, hrProfiles, audit };
    } else {
      sharedData = await postAction("/api/me", {});
    }
    lastSyncTime = fmtTime(new Date().toISOString()) || "vừa xong";
    saveCache(currentUser.id, { sharedData, lastSyncTime });
  } catch (err) {
    toast(err.message || "Không thể đồng bộ dữ liệu.");
  } finally {
    syncing = false;
    render();
  }
}

function render() {
  const ctx = {
    user: currentUser,
    data: sharedData,
    syncing,
    lastSyncTime,
    toggleTheme,
    themeIcon,
    toast,
    openSheet,
    closeSheet,
    openModal,
    closeModal,
    refresh: fetchSharedData,
    onLoginSuccess: async (user) => {
      currentUser = user;
      const cached = loadCache(user.id);
      if (cached && cached.sharedData) {
        sharedData = cached.sharedData;
        lastSyncTime = cached.lastSyncTime || "";
      } else {
        sharedData = {};
      }
      render();
      await fetchSharedData();
    },
    logout: async () => {
      await logoutUser();
      currentUser = null;
      sharedData = {};
      render();
    },
  };

  if (!currentUser) {
    renderLogin(root, ctx);
    return;
  }
  if (currentUser.isPortalUser) {
    renderManagerApp(root, ctx);
  } else {
    renderEmployeePortal(root, ctx);
  }
}

(function boot() {
  const ses = getSession();
  if (ses && ses.user) {
    currentUser = ses.user;
    const cached = loadCache(ses.user.id);
    if (cached && cached.sharedData) {
      sharedData = cached.sharedData;
      lastSyncTime = cached.lastSyncTime || "";
    }
    render();
    fetchSharedData();
  } else {
    render();
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
})();
