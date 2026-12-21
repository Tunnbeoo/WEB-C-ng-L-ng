export function escHtml(val) {
  return String(val == null ? "" : val)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function fmtVnd(amount) {
  const n = Math.round(Number(amount || 0));
  return n.toLocaleString("vi-VN") + " ₫";
}

export function fmtShortVnd(amount) {
  const n = Number(amount || 0);
  const abs = Math.abs(n);
  if (abs >= 1e9) return (n / 1e9).toFixed(2).replace(".", ",") + " tỷ";
  if (abs >= 1e6) return (n / 1e6).toFixed(1).replace(".", ",") + " tr";
  if (abs >= 1e3) return Math.round(n / 1e3).toLocaleString("vi-VN") + "k";
  return Math.round(n).toLocaleString("vi-VN") + " ₫";
}

export function fmtHours(h) {
  const n = Number(h || 0);
  return Number.isInteger(n) ? String(n) + "h" : n.toFixed(1).replace(".", ",") + "h";
}

export function fmtDate(iso) {
  const s = String(iso || "").trim();
  if (!s) return "—";
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getFullYear()}`;
}

export function fmtTime(iso) {
  const d = new Date(String(iso || ""));
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function fmtPeriod(period) {
  const m = String(period || "").match(/^(\d{4})-(\d{2})$/);
  return m ? `${m[2]}/${m[1]}` : String(period || "—");
}

export const BRANCH_LABELS = {
  ALL: "Tất cả",
  NVK: "NVK",
  LVT: "LVT",
  CLT: "CLT",
  CTDM: "CTDM",
};

export const BRANCH_FULL_LABELS = {
  NVK: "NVK · Cây Trâm",
  LVT: "LVT · Lê Văn Thọ",
  CLT: "Củi Lái Thiêu",
  CTDM: "Củi Thủ Dầu Một",
};

export function branchLabel(code) {
  const c = String(code || "").toUpperCase();
  return BRANCH_LABELS[c] || c || "—";
}

export function teamLabel(team) {
  if (team === "inside") return "Team trong";
  if (team === "outside") return "Team ngoài";
  if (team === "maintenance") return "Sửa chữa";
  return "Chưa phân";
}

export function initials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "ĐQ";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
