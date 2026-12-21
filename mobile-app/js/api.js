import { DEFAULT_GAS_EXEC_URL } from "./config.js";

const STORAGE_URL_KEY = "dq_mobile_api_url";
const STORAGE_SES_KEY = "dq_mobile_session_v1";
const CACHE_PREFIX = "dq_mobile_cache_";

export function isNativeApp() {
  return Boolean(
    globalThis.Capacitor &&
      typeof globalThis.Capacitor.isNativePlatform === "function" &&
      globalThis.Capacitor.isNativePlatform(),
  );
}

export function isLocalHost() {
  if (isNativeApp()) return false;
  if (typeof location === "undefined") return false;
  const h = location.hostname || "";
  const p = location.pathname || "";
  return h === "127.0.0.1" || h === "localhost" || p.startsWith("/mobile");
}

export function getApiUrl() {
  try {
    const saved = localStorage.getItem(STORAGE_URL_KEY);
    if (saved && saved.trim()) return saved.trim();
  } catch (e) {}
  if (isNativeApp()) return DEFAULT_GAS_EXEC_URL;
  return isLocalHost() ? "/api/exec" : DEFAULT_GAS_EXEC_URL;
}

export function setApiUrl(url) {
  const clean = String(url || "").trim();
  try {
    if (clean) localStorage.setItem(STORAGE_URL_KEY, clean);
    else localStorage.removeItem(STORAGE_URL_KEY);
  } catch (e) {}
  return clean || getApiUrl();
}

export function getSession() {
  for (const store of [localStorage, sessionStorage]) {
    try {
      const raw = store.getItem(STORAGE_SES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.token && parsed.user) return parsed;
      }
    } catch (e) {}
  }
  return null;
}

export function saveSession(session, remember = true) {
  clearSession();
  const raw = JSON.stringify(session);
  try {
    (remember ? localStorage : sessionStorage).setItem(STORAGE_SES_KEY, raw);
  } catch (e) {}
}

export function clearSession() {
  try {
    localStorage.removeItem(STORAGE_SES_KEY);
    sessionStorage.removeItem(STORAGE_SES_KEY);
  } catch (e) {}
}

export function loadCache(userId) {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + String(userId || "anon"));
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

export function saveCache(userId, data) {
  try {
    localStorage.setItem(CACHE_PREFIX + String(userId || "anon"), JSON.stringify(data));
  } catch (e) {}
}

function toHex(bytes) {
  return [...bytes].map((b) => ("0" + b.toString(16)).slice(-2)).join("");
}

export async function derivePassword(password, salt, iterations = 600000) {
  if (typeof password !== "string" || password.length < 4 || password.length > 128) {
    throw new Error("Mật khẩu cần từ 4 đến 128 ký tự.");
  }
  if (!(globalThis.crypto && globalThis.crypto.subtle)) {
    if (getApiUrl() === "/api/exec") {
      return "0".repeat(64);
    }
    throw new Error("Trình duyệt iOS yêu cầu kết nối HTTPS để mã hóa mật khẩu PBKDF2 khi đăng nhập máy chủ GAS thật.");
  }
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: new TextEncoder().encode(salt),
      iterations: Number(iterations || 600000),
    },
    key,
    256,
  );
  return toHex(new Uint8Array(bits));
}

export async function postAction(action, payload = {}, opts = {}) {
  const url = opts.apiUrl || getApiUrl();
  if (!url) {
    throw new Error("Chưa cấu hình URL Web App GAS (/exec). Mở mục 'Kết nối máy chủ GAS' để nhập URL.");
  }
  const ses = getSession();
  const token = opts.token !== undefined ? opts.token : (ses && ses.token) || "";
  const res = await fetch(url, {
    method: "POST",
    redirect: "follow",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ action, payload, token }),
  });
  if (!res.ok) {
    throw new Error("Lỗi kết nối máy chủ (HTTP " + res.status + ").");
  }
  const json = await res.json();
  if (!json || json.ok === false) {
    throw new Error((json && json.error) || "Yêu cầu thất bại.");
  }
  return json.data;
}

export async function loginUser(id, password, remember = true) {
  const cleanId = String(id || "").trim();
  if (!cleanId) throw new Error("Vui lòng nhập mã nhân viên hoặc tên đăng nhập.");
  const challenge = await postAction("/api/challenge", { id: cleanId }, { token: "" });
  const proof = await derivePassword(password, challenge.salt, challenge.iterations);
  const res = await postAction("/api/login", { id: cleanId, proof }, { token: "" });
  saveSession({ token: res.token, user: res.user }, remember);
  return res;
}

export async function logoutUser() {
  try {
    await postAction("/api/logout", {});
  } catch (e) {}
  clearSession();
}
