/**
 * Kucuk arayuz yardimcilari: tema, bildirim, modal, panoya kopyalama.
 * Hepsi ayni tasarim dilini kullanir; bilesenler kendi rengini yazmaz.
 */

import { t as ceviri } from "./i18n.js";

export const THEMES = Object.freeze([
  { id: "dark", label: "Siyah" },
  { id: "midnight", label: "Gece" },
  { id: "graphite", label: "Grafit" },
  { id: "light", label: "Açık" },
  { id: "contrast", label: "Yüksek kontrast" },
]);

export function applyTheme(id) {
  const gecerli = THEMES.some((theme) => theme.id === id) ? id : "dark";
  document.documentElement.dataset.theme = gecerli;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
    if (bg) meta.setAttribute("content", bg);
  }
  return gecerli;
}

export function applyReducedMotion(on) {
  document.documentElement.dataset.reducedMotion = on ? "true" : "false";
}

/* --- Bildirimler ------------------------------------------------------- */

const TOAST_LIMIT = 4;

export function toast(message, type = "info", timeout = 3200) {
  const host = document.getElementById("toasts");
  if (!host) return;

  while (host.children.length >= TOAST_LIMIT) host.firstElementChild?.remove();

  const el = document.createElement("div");
  el.className = "toast";
  el.dataset.type = type;
  el.setAttribute("role", type === "error" ? "alert" : "status");
  el.textContent = ceviri(message);
  host.appendChild(el);

  const remove = () => {
    if (!el.isConnected) return;
    el.classList.add("toast--out");
    setTimeout(() => el.remove(), 180);
  };
  const timer = setTimeout(remove, timeout);
  el.addEventListener("mouseenter", () => clearTimeout(timer), { once: true });
  el.addEventListener("click", remove);
}

/* --- Modallar ---------------------------------------------------------- */

let _lastFocus = null;

export function openModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  _lastFocus = document.activeElement;
  modal.hidden = false;
  const focusable = modal.querySelector("input, select, button");
  requestAnimationFrame(() => focusable?.focus());
}

export function closeModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.hidden = true;
  if (_lastFocus instanceof HTMLElement && _lastFocus.isConnected) _lastFocus.focus();
}

export function isModalOpen(id) {
  const modal = document.getElementById(id);
  return Boolean(modal && !modal.hidden);
}

export function anyModalOpen() {
  return [...document.querySelectorAll(".modal")].some((modal) => !modal.hidden);
}

/* --- Panoya kopyalama --------------------------------------------------- */

export async function copyText(text, label = "Kopyalandı") {
  const value = String(text || "");
  if (!value.trim()) return false;
  try {
    await navigator.clipboard.writeText(value);
    toast(label, "success", 1800);
    return true;
  } catch {
    // Pano izni yoksa sessiz kalmak yerine soyle.
    toast("Panoya kopyalanamadı", "error");
    return false;
  }
}

/* --- Dosya indirme ------------------------------------------------------ */

export function downloadFile(name, content, mime = "text/plain;charset=utf-8") {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* --- Bicimlendirme ------------------------------------------------------ */

export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(0)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export function debounce(fn, wait = 200) {
  let timer = null;
  return (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}
