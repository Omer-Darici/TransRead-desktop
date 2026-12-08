/**
 * TransRead — web uygulamasi.
 *
 * Akis: dosya -> PDF.js -> paragraf bloklari -> ceviri -> sayfa uzerine
 * yerlestirme. Tum islem tarayicida kalir; yalnizca cevrilecek metin
 * secilen ceviri servisine gonderilir.
 */

import { LANGUAGES, langLabel, langName, isRtl } from "./lang.js";
import { loadPdfFromArrayBuffer, isPdfFile, preloadEngine } from "./pdfdoc.js";
import { Viewer } from "./viewer.js";
import { renderOverlay, setSelectedBlock, renderHits, clearHits } from "./overlay.js";
import { Searcher, foldKeepLength } from "./search.js";
import { selectionFromRect, normalizeRect } from "./select.js";
import { translateTexts, lookupDictionary } from "./translate.js";
import { TranslationCache, RecentStore, PageMemory } from "./cache.js";
import {
  THEMES, applyTheme, applyReducedMotion, toast, openModal, closeModal,
  anyModalOpen, isModalOpen, copyText, downloadFile, formatBytes, debounce,
} from "./ui.js";
import { CommandPalette, SHORTCUT_GROUPS } from "./palette.js";
import { dilBaslat } from "./i18n.js";

/* --- Sabitler ---------------------------------------------------------- */

const SETTINGS_KEY = "transread.settings.v1";
// Uygulamanin eski adiyla yazilmis anahtar. Ad degistigi icin mevcut
// kullanicilarin temasi/dili kaybolmasin: yeni anahtar bossa eskisi okunur
// ve yenisine tasinir.
//
// DIKKAT: bu sabit `loadSettings()` CAGRILMADAN once tanimlanmali. Asagida
// (fonksiyonun yaninda) tanimlandiginda `const` gecici olarak kilitli (TDZ)
// oluyor, erisim ReferenceError atiyor ve `loadSettings`in try/catch'i bunu
// yutup sessizce VARSAYILAN ayarlara donuyordu.
const ESKI_SETTINGS_KEY = "pdftranslator.settings.v1";
const FONTS = ["Segoe UI", "Arial", "Calibri", "Tahoma", "Verdana", "Georgia", "Times New Roman"];
const MIN_QUERY = 2;

// Dokunmatik cihazlarda secim "uzun bas + surukle" ile baslar; ipucu
// metni buna gore degismeli, yoksa kullanici fare hareketi arar.
const darEkran = () => window.innerWidth <= 620;
const kabaIsaret = () => Boolean(window.matchMedia?.("(pointer: coarse)").matches);

// Bu esigin altinda iki panel de `position: fixed` cekmeceye donusur
// (bkz. app.css `@media (max-width: 980px)`). Esik iki yerde ayri ayri
// yazilinca CSS ile JS birbirinden kopabiliyordu; tek kaynaktan okuyoruz.
const CEKMECE_ESIGI = 980;
const masaustu = () => window.innerWidth > CEKMECE_ESIGI;
const secimIpucu = () => (kabaIsaret()
  ? "Uzun basıp sürükleyerek seç"
  : "Metni fareyle sürükleyerek seç");

const DEFAULT_SETTINGS = Object.freeze({
  theme: "dark",
  sourceLang: "auto",
  targetLang: "tr",
  autoTranslate: false,
  viewMode: "overlay",
  zoom: 1,
  // true iken yakınlaştırma pencere genişliğine göre ayarlanır; kullanıcı
  // belirli bir oran seçince kapanır.
  fitMode: true,
  overlayFont: "Segoe UI",
  provider: "auto",
  endpoint: "",
  apiKey: "",
  reducedMotion: false,
  autoOpenSidePanel: true,
  panelVisible: true,
});

const $ = (id) => document.getElementById(id);

// Belge kapatilinca sekme basligi bu degere doner.
const VARSAYILAN_BASLIK = document.title;

/* --- Durum ------------------------------------------------------------- */

const settings = loadSettings();

const state = {
  pdf: null,
  searcher: null,
  fileName: "",
  docKey: "",               // belge kimligi (son sayfa hatirasi icin)
  blocks: new Map(),        // sayfa -> bloklar
  translations: new Map(),  // sayfa -> {texts, failed}
  selectedBlock: -1,
  selectedPage: -1,
  busy: false,
  abort: null,
  search: {
    hits: [],
    index: -1,
    query: "",
    generation: 0,
    abort: null,
    lastPage: -1,
  },
};

const cache = new TranslationCache();
const recent = new RecentStore({ maxItems: 5, maxBytes: 30 * 1024 * 1024 });
const sayfaHafizasi = new PageMemory();

/**
 * Belge kimligi: ayni dosya yeniden acildiginda son sayfayi bulmak icin.
 * Ad + boyut yeterli (ayni ad ve boyutta farkli belge pratikte olmaz) ve
 * dosya baytlarini yeniden okumayi gerektirmez.
 */
const belgeAnahtari = (name, size) => `${name || "belge"}|${Number(size) || 0}`;

// Sayfa her kaydirildiginda yazmak yerine 500 ms beklenir: hizli
// kaydirmada localStorage'a onlarca kez yazmak gereksiz.
const sayfayiHatirla = debounce((anahtar, page, total) => {
  sayfaHafizasi.set(anahtar, page, total);
}, 500);

let viewer = null;
let palette = null;
let searchDebounce = null;
let zoomDebounce = null;

/* --- Ayar kaliciligi --------------------------------------------------- */

function loadSettings() {
  try {
    let raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      const eski = localStorage.getItem(ESKI_SETTINGS_KEY);
      if (eski) {
        raw = eski;
        try {
          localStorage.setItem(SETTINGS_KEY, eski);
          localStorage.removeItem(ESKI_SETTINGS_KEY);
        } catch {
          /* tasima basarisizsa okumaya devam */
        }
      }
    }
    const parsed = raw ? JSON.parse(raw) : {};
    return { ...DEFAULT_SETTINGS, ...(parsed && typeof parsed === "object" ? parsed : {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* depolama dolu olabilir; uygulama calismaya devam etmeli */
  }
}

/* --- Baslatma ---------------------------------------------------------- */

document.addEventListener("DOMContentLoaded", () => {
  applyTheme(settings.theme);
  applyReducedMotion(settings.reducedMotion);
  buildLanguageSelects();
  buildFontSelect();
  buildThemeSelect();
  buildShortcutsDialog();
  bindChrome();
  bindDrawers();
  bindSidebar();
  bindSearch();
  bindSelection();
  bindSettingsDialog();
  bindDragAndDrop();
  bindKeyboard();
  initViewer();
  buildPalette();
  syncSettingsToUI();
  setPanelVisible(settings.panelVisible);
  renderRecentMenu();
  updateStatus();
  updatePanelEmpty();
  cache.open().then(() => refreshCacheInfo());

  // Test kancası: tarayıcı otomasyonu iç durumu okuyabilsin. Üretimde de
  // zararsız — sadece referans verir, davranış değiştirmez.
  window.__pdftr = {
    get state() { return state; },
    get viewer() { return viewer; },
    get settings() { return settings; },
    translatePage,
    renderPageLayers,
    updateFullText,
  };

  // PDF motorunu bos zamanda isit: ilk boyama hafif kalsin, dosya
  // acildiginda motor hazir olsun.
  const warm = () => preloadEngine().catch(() => {});
  if ("requestIdleCallback" in window) window.requestIdleCallback(warm, { timeout: 4000 });
  else setTimeout(warm, 2500);
});

/* --- Seciciler --------------------------------------------------------- */

function buildLanguageSelects() {
  const source = $("selSource");
  const target = $("selTarget");
  source.replaceChildren();
  target.replaceChildren();

  for (const lang of LANGUAGES) {
    const option = document.createElement("option");
    option.value = lang.code;
    option.textContent = langLabel(lang.code);
    source.appendChild(option);
  }
  for (const lang of LANGUAGES) {
    if (lang.code === "auto") continue;
    const option = document.createElement("option");
    option.value = lang.code;
    option.textContent = langLabel(lang.code);
    target.appendChild(option);
  }
}

function buildFontSelect() {
  const select = $("selFont");
  select.replaceChildren();
  for (const font of FONTS) {
    const option = document.createElement("option");
    option.value = font;
    option.textContent = font;
    select.appendChild(option);
  }
}

function buildThemeSelect() {
  const select = $("selTheme");
  select.replaceChildren();
  for (const theme of THEMES) {
    const option = document.createElement("option");
    option.value = theme.id;
    option.textContent = theme.label;
    select.appendChild(option);
  }
}

function buildShortcutsDialog() {
  const body = $("shortcutsBody");
  body.replaceChildren();
  for (const group of SHORTCUT_GROUPS) {
    const wrap = document.createElement("div");
    wrap.className = "kb-group";
    const title = document.createElement("div");
    title.className = "kb-group__title";
    title.textContent = group.title;
    wrap.appendChild(title);

    for (const [keys, label] of group.items) {
      const row = document.createElement("div");
      row.className = "kb-row";
      const kbd = document.createElement("kbd");
      kbd.textContent = keys;
      const span = document.createElement("span");
      span.textContent = label;
      row.append(kbd, span);
      wrap.appendChild(row);
    }
    body.appendChild(wrap);
  }
}

/* --- Gorunum ----------------------------------------------------------- */

function initViewer() {
  viewer = new Viewer({
    stage: $("stage"),
    container: $("pages"),
    onPageChange: handlePageChange,
    onPageRendered: (index, el) => renderPageLayers(index, el),
    onPageClick: () => {
      // Surukleme de bir "click" uretir; o tiklama secimi temizlememeli.
      if (secim.tiklamayiYut) { secim.tiklamayiYut = false; return; }
      selectBlock(-1, null);
    },
  });
  viewer.setScale(settings.zoom, { fit: true }).catch(() => {});

  // "Sığdır" kipindeyken pencere boyutu degisince belge yeniden otursun.
  let sigdirZaman = null;
  window.addEventListener("resize", () => {
    if ((!settings.fitMode && !darEkran()) || !state.pdf) return;
    clearTimeout(sigdirZaman);
    sigdirZaman = setTimeout(() => fitWidth().catch(() => {}), 180);
  });
}

function renderPageLayers(index, pageEl) {
  const el = pageEl || viewer.entries[index]?.el;
  if (!el || !state.pdf) return;

  const blocks = state.blocks.get(index) || [];
  const translated = state.translations.get(index);
  const pageHits = state.search.hits.filter((hit) => hit.page === index);
  const activeLocal = activeHitIndexOnPage(index);

  renderOverlay(el, {
    blocks,
    translations: translated ? translated.texts : null,
    scale: viewer.scale,
    fontFamily: settings.overlayFont,
    mode: settings.viewMode,
    selected: index === state.selectedPage ? state.selectedBlock : -1,
    failed: translated ? translated.failed : null,
    targetLang: settings.targetLang,
    onSelect: (blockIndex) => {
      selectBlock(blockIndex, blocks[blockIndex]);
    },
  });

  renderHits(el, pageHits, activeLocal, viewer.scale);
}

async function ensureBlocks(index) {
  if (state.blocks.has(index)) return state.blocks.get(index);
  if (!state.pdf) return [];
  const blocks = await state.pdf.blocks(index);
  state.blocks.set(index, blocks);
  return blocks;
}

function activeHitIndexOnPage(pageIndex) {
  const { hits, index } = state.search;
  if (index < 0 || index >= hits.length) return -1;
  const active = hits[index];
  if (active.page !== pageIndex) return -1;
  let local = -1;
  for (let i = 0; i <= index; i += 1) {
    if (hits[i].page === pageIndex) local += 1;
  }
  return local;
}

function rerenderVisibleLayers() {
  for (const entry of viewer.entries) {
    if (entry.el.querySelector("canvas")) renderPageLayers(entry.index, entry.el);
  }
}

function handlePageChange(index) {
  updatePageUI(index);
  if (state.docKey && state.pdf) {
    sayfayiHatirla(state.docKey, index, state.pdf.numPages);
  }
  if (settings.autoTranslate && state.pdf && !state.busy) {
    if (!state.translations.has(index)) translatePage(index, { silent: true });
  }
  updateFullText(index);
}

function updatePageUI(index) {
  const total = state.pdf ? state.pdf.numPages : 0;
  const label = total ? `${index + 1} / ${total}` : "— / —";
  $("pageLabel").textContent = label;
  $("statusPage").textContent = label;
  $("btnPrev").disabled = !total || index <= 0;
  $("btnNext").disabled = !total || index >= total - 1;
}

function updateStatus(text, kind = "") {
  if (typeof text === "string") $("statusText").textContent = text;
  $("statusDot").dataset.state = kind;
}

function updateZoomUI() {
  const percent = Math.round(viewer.scale * 100);
  $("zoomValue").textContent = `%${percent}`;
  $("btnStatusZoom").textContent = `%${percent}`;
  $("zoomRange").value = String(Math.round(viewer.scale * 100));
  for (const chip of document.querySelectorAll(".chip[data-zoom]")) {
    const value = chip.dataset.zoom;
    const match = value === "fit"
      ? Boolean(settings.fitMode)
      : Math.abs(Number(value) - viewer.scale) < 0.01;
    chip.setAttribute("aria-pressed", match ? "true" : "false");
  }
}

function updateLangStatus() {
  $("statusLang").textContent = `${langName(settings.sourceLang)} → ${langName(settings.targetLang)}`;
}

function setViewMode(mode) {
  const valid = ["overlay", "side", "original"].includes(mode) ? mode : "overlay";
  settings.viewMode = valid;
  saveSettings();
  for (const item of document.querySelectorAll(".segmented__item")) {
    item.setAttribute("aria-checked", item.dataset.mode === valid ? "true" : "false");
  }
  if (valid === "side") {
    setPanelVisible(true);
    updateFullText(viewer.current);
  }
  rerenderVisibleLayers();
}

async function setZoom(scale, { fit = false } = {}) {
  if (!viewer) return;
  await viewer.setScale(scale, { fit });
  settings.zoom = viewer.scale;
  // Kullanici belirli bir oran sectiyse artik pencereye gore otomatik
  // sigdirma yapilmaz.
  settings.fitMode = false;
  saveSettings();
  updateZoomUI();
}

async function fitWidth() {
  if (!state.pdf) return;
  await viewer.fitWidth();
  settings.zoom = viewer.scale;
  settings.fitMode = true;
  saveSettings();
  updateZoomUI();
}

function panelGorunur() {
  return !$("panel").hidden && !$("body").classList.contains("body--no-panel");
}

function sidebarGorunur() {
  return !$("sidebar").hidden && !$("body").classList.contains("body--no-sidebar");
}

function setPanelVisible(visible) {
  // Odak modunda panel gizli ve grid tek sütuna inmiş durumda; paneli
  // görünür kılmak için önce odaktan çıkmak gerekir.
  if (visible && $("body").classList.contains("body--focus")) setFocus(false);
  $("panel").hidden = !visible;
  $("body").classList.toggle("body--no-panel", !visible);
  settings.panelVisible = visible;
  saveSettings();
  syncDrawerButtons();
}

function setSidebarVisible(visible) {
  if (visible && $("body").classList.contains("body--focus")) setFocus(false);
  $("sidebar").hidden = !visible;
  $("body").classList.toggle("body--no-sidebar", !visible);
  syncDrawerButtons();
}

/* Panelin kendiliğinden (blok seçimi, otomatik açma) gösterilmesi. Odak
 * modunda paneller bilerek gizli; bu tür istekler kullanıcıyı odaktan
 * çıkarmamalı. Düğmeye basmak gibi açık istekler `setPanelVisible` çağırır
 * ve odaktan çıkar. */
function panelIstekliGoster() {
  if ($("body").classList.contains("body--focus")) return;
  setPanelVisible(true);
}

/* --- Mobil çekmeceler ---------------------------------------------------
 * 980 px altında iki panel de grid'den çıkar ve ekran dışına kayar. Burada
 * onları açan/kapatan durum yönetimi var; masaüstünde düğmeler gizli.
 */

function drawerOpen(ad) {
  return $("body").classList.contains(`body--drawer-${ad}`);
}

function syncDrawerButtons() {
  const body = $("body");
  const acik = body.classList.contains("body--drawer-sidebar") || body.classList.contains("body--drawer-panel");
  $("drawerBackdrop").hidden = !acik;
  // Masaüstünde çekmece yok; `aria-expanded` gerçek görünürlüğü anlatmalı.
  $("btnSidebar").setAttribute("aria-expanded", String(masaustu() ? sidebarGorunur() : body.classList.contains("body--drawer-sidebar")));
  $("btnPanel").setAttribute("aria-expanded", String(masaustu() ? panelGorunur() : body.classList.contains("body--drawer-panel")));
}

function drawerToggle(ad) {
  const body = $("body");

  // Masaüstünde iki panel de grid sütunu; çekmece diye bir şey yok. Burada
  // görünürlük `hidden` ile `body--no-*` sınıfı üzerinden BİRLİKTE
  // yönetilmeli. Yalnızca `hidden` kaldırılırsa sütun 0 px kalıyor: panel
  // "açılıyor" ama ekranda hiçbir şey görünmüyordu.
  if (masaustu()) {
    drawerClose();
    if (ad === "panel") setPanelVisible(!panelGorunur());
    else setSidebarVisible(!sidebarGorunur());
    return;
  }

  const digeri = ad === "sidebar" ? "panel" : "sidebar";
  const acilacak = !body.classList.contains(`body--drawer-${ad}`);
  body.classList.remove(`body--drawer-${digeri}`);
  body.classList.toggle(`body--drawer-${ad}`, acilacak);

  // Panel/kenar çubuğu `hidden` ile de kapatılabiliyor; çekmece açılırken
  // görünür olmaları gerekir.
  if (acilacak) {
    if (ad === "sidebar") $("sidebar").hidden = false;
    else $("panel").hidden = false;
  }
  syncDrawerButtons();
}

function drawerClose() {
  const body = $("body");
  body.classList.remove("body--drawer-sidebar", "body--drawer-panel");
  syncDrawerButtons();
}

let sonGenislik = window.innerWidth;

function bindDrawers() {
  $("btnSidebar").addEventListener("click", () => drawerToggle("sidebar"));
  $("btnPanel").addEventListener("click", () => drawerToggle("panel"));
  $("drawerBackdrop").addEventListener("click", drawerClose);
  // Dar ekranda bir blok seçilince panel çekmecesi kendiliğinden açılır.
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && (drawerOpen("sidebar") || drawerOpen("panel"))) {
      drawerClose();
    }
  });
  window.addEventListener("resize", () => {
    const esikGecildi = (sonGenislik <= CEKMECE_ESIGI) !== (window.innerWidth <= CEKMECE_ESIGI);
    sonGenislik = window.innerWidth;
    if (!masaustu()) return;
    drawerClose();
    // Dar ekrandan masaüstüne geçildi: çekmece açarken `hidden` kaldırılmış
    // olabilir. Panellerin görünürlüğünü yine ayarlar (ya da odak modu)
    // belirlesin.
    if (!esikGecildi) return;
    if ($("body").classList.contains("body--focus")) return;
    setPanelVisible(settings.panelVisible);
  });
}

function setFocus(on) {
  const body = $("body");
  if (body.classList.contains("body--focus") === on) return;
  body.classList.toggle("body--focus", on);
  $("app").classList.toggle("app--no-status", on);
  drawerClose();

  // Odak modunda iki panel de aynı yolla gizlenir; aksi halde biri anında
  // kaybolurken diğeri 0 genişliğe daralıyor ve farklı görünüyordu.
  if (on) {
    setSidebarVisible(false);
    $("panel").hidden = true;
    body.classList.add("body--no-panel");
    toast("Odak modu açık — F9 ile çık", "info", 2200);
  } else {
    setSidebarVisible(true);
    setPanelVisible(settings.panelVisible);
  }
}

function toggleFocus() {
  setFocus(!$("body").classList.contains("body--focus"));
}

/* --- Dosya ------------------------------------------------------------- */

function bindDragAndDrop() {
  const stage = $("stage");
  let depth = 0;

  const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes("Files");

  window.addEventListener("dragenter", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth += 1;
    stage.classList.add("stage--drop");
  });
  window.addEventListener("dragover", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  });
  window.addEventListener("dragleave", (event) => {
    if (!hasFiles(event)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) stage.classList.remove("stage--drop");
  });
  window.addEventListener("drop", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth = 0;
    stage.classList.remove("stage--drop");
    const file = event.dataTransfer.files?.[0];
    if (file) handleFile(file);
  });
}

async function handleFile(file) {
  if (!isPdfFile(file)) {
    toast("Yalnızca PDF dosyaları destekleniyor", "warning");
    return;
  }
  updateStatus("Dosya okunuyor…", "busy");
  try {
    const buffer = await file.arrayBuffer();
    await openBuffer(buffer, file.name, { remember: true });
  } catch (error) {
    console.error(error);
    toast("Dosya okunamadı", "error");
    updateStatus("Hazır", "");
  }
}

/**
 * Sitede gomulu ornek belgeyi acar ve ilk sayfayi cevirir.
 *
 * Yayina acik bir sitede ilk ziyaretci elinde PDF olmadan gelir; bos bir
 * "dosya secin" ekrani urunun ne yaptigini gostermez. Belge siteyle
 * birlikte geliyor (web/assets/ornek.pdf), yani ag kapaliyken bile acilir.
 */
async function openSample() {
  const btn = $("btnSample");
  const label = $("btnSampleLabel");
  if (!btn || btn.disabled) return;
  const eskiMetin = label?.textContent || "Örnek belgeyle dene";
  btn.disabled = true;
  if (label) label.textContent = "Örnek açılıyor…";
  try {
    const yanit = await fetch("assets/ornek.pdf", { cache: "force-cache" });
    if (!yanit.ok) throw new Error(`HTTP ${yanit.status}`);
    const buffer = await yanit.arrayBuffer();
    await openBuffer(buffer, "Örnek belge · Coastal Wetlands.pdf", { remember: false });
    if (label) label.textContent = eskiMetin;
    btn.disabled = false;
    toast("Örnek belge açıldı, ilk sayfa çevriliyor…", "info");
    await translatePage(0, { silent: true });
  } catch (error) {
    console.error(error);
    toast("Örnek belge yüklenemedi", "error");
    updateStatus("Hazır", "");
  } finally {
    btn.disabled = false;
    if (label) label.textContent = eskiMetin;
  }
}

/**
 * Sağ panelin "belge yok" hâlini ayarlar.
 *
 * Belge açılmadan önce üç boş kutu göstermek arayüzü yarım bırakılmış
 * gösteriyordu; bunun yerine panelin ne işe yaradığını anlatan tek bir
 * blok görünür. Belge açılınca sınıf kalkar, bloklar geri gelir.
 */
function updatePanelEmpty() {
  const panel = $("panel");
  if (!panel) return;
  panel.classList.toggle("panel--empty", !state.pdf);
}

async function openBuffer(buffer, name, { remember = false } = {}) {
  updateStatus("Belge açılıyor…", "busy");
  try {
    const pdf = await loadPdfFromArrayBuffer(buffer.slice(0));

    state.pdf?.destroy();
    state.pdf = pdf;
    state.searcher = new Searcher(pdf);
    state.fileName = name;
    state.docKey = belgeAnahtari(name, buffer.byteLength);
    state.blocks.clear();
    state.translations.clear();
    state.selectedBlock = -1;
    state.selectedPage = -1;
    state.search.hits = [];
    state.search.index = -1;
    state.search.generation += 1;
    $("searchbar").hidden = true;
    $("searchCount").textContent = "";

    $("welcome").hidden = true;
    $("btnCloseDoc").hidden = false;
    updatePanelEmpty();
    $("statusFile").textContent = name;
    $("blockOrig").textContent = "";
    $("blockTrans").textContent = "";
    $("fullText").textContent = "";
    $("blockHint").textContent = secimIpucu();
    document.title = `${name} — TransRead`;

    await viewer.setDocument(pdf);
    // Kucuk ekranda %100 varsayilani sayfayi kesiyor. Masaustunde secilen
    // yakinlastirma telefona tasinirsa sayfa ekranin iki katina cikiyor ve
    // yatay kaydirma tarayicinin "geri" jestini tetikliyordu. Bu yuzden dar
    // ekranda her zaman genislige sigdirilir; masaustu tercihi korunur.
    if (settings.fitMode || darEkran()) {
      await viewer.fitWidth();
      if (settings.fitMode) {
        settings.zoom = viewer.scale;
        saveSettings();
      }
    }
    updateZoomUI();
    updatePageUI(0);
    updateLangStatus();
    updateStatus(`${pdf.numPages} sayfa`, "ok");

    // Kaldigi sayfadan devam: yalnizca ayni belge daha once acildiysa ve
    // kayitli sayfa hala gecerliyse. Kaydirma "smooth" DEGIL: belge
    // acilirken yumusak kaydirma bos bir alani gosterip bekletir.
    const hatirla = sayfaHafizasi.get(state.docKey);
    if (hatirla !== null && hatirla > 0 && hatirla < pdf.numPages) {
      viewer.scrollToPage(hatirla, false);
      updatePageUI(hatirla);
      // Acilis sirasinda 0. sayfa icin planlanmis bir yazma varsa uzerine
      // yazilmasin: geri yuklenen sayfa kaydin son hali olmali.
      sayfayiHatirla(state.docKey, hatirla, pdf.numPages);
      toast(`${hatirla + 1}. sayfadan devam ediliyor`, "info", 2600);
    }

    if (remember) {
      recent.put({ name, size: buffer.byteLength, bytes: buffer })
        .then(() => renderRecentMenu())
        .catch(() => {});
    }
    renderRecentMenu();
  } catch (error) {
    console.error(error);
    toast(`PDF açılamadı: ${error?.message || "bilinmeyen hata"}`, "error");
    updateStatus("Açılamadı", "err");
  }
}

/**
 * Acik belgeyi kapatir ve baslangic ekranina doner.
 *
 * Tarayicida "dosyayi degistir" icin tek yol yeni dosya acmaktu; belgeyi
 * kapatip bos ekrana donmenin yolu yoktu. Burada belge, sayfalar, secim,
 * arama ve panel durumu birlikte sifirlanir; "Son dosyalar" listesi
 * korunur (kullanici yeniden acmak isteyebilir).
 */
function closeDocument() {
  if (!state.pdf) return;

  if (state.busy) cancelTranslation();
  secimKartiKapat();
  secimVurgusuTemizle();

  const pdf = state.pdf;
  state.pdf = null;
  state.searcher = null;
  state.fileName = "";
  state.docKey = "";
  state.blocks.clear();
  state.translations.clear();
  state.selectedBlock = -1;
  state.selectedPage = -1;
  state.busy = false;
  state.search.hits = [];
  state.search.index = -1;
  state.search.query = "";
  state.search.lastPage = -1;
  state.search.generation += 1;
  if (state.search.abort) {
    state.search.abort.abort();
    state.search.abort = null;
  }

  // Sayfalar ve katmanlar once kaldirilir; PDF.js kaynagi sonra birakilir.
  viewer.clear();
  pdf.destroy();

  $("welcome").hidden = false;
  $("btnCloseDoc").hidden = true;
  $("searchbar").hidden = true;
  $("searchCount").textContent = "";
  $("statusFile").textContent = "";
  $("blockOrig").textContent = "";
  $("blockTrans").textContent = "";
  $("fullText").textContent = "";
  $("blockHint").textContent = secimIpucu();
  $("inpGoto").value = "";
  $("zoomValue").textContent = `%${Math.round(viewer.scale * 100)}`;
  document.title = VARSAYILAN_BASLIK;

  updatePanelEmpty();
  updatePageUI(0);
  updateStatus("Hazır", "");
}

/* --- Ceviri ------------------------------------------------------------ */

function setBusy(busy) {
  state.busy = busy;
  $("btnTranslate").disabled = busy;
  $("btnTranslateAll").disabled = busy;
  $("btnTranslateLabel").textContent = busy ? "Çevriliyor…" : "Çevir";
  $("btnCancel").hidden = !busy;
  $("progress").hidden = !busy;
  if (!busy) {
    $("progressBar").style.width = "0%";
    $("progressLabel").textContent = "";
  }
}

function setProgress(done, total, extra = "") {
  const ratio = total > 0 ? Math.min(1, done / total) : 0;
  $("progressBar").style.width = `${Math.round(ratio * 100)}%`;
  $("progressLabel").textContent = total ? `${done} / ${total}${extra ? ` · ${extra}` : ""}` : "";
}

async function translatePage(index, { silent = false } = {}) {
  if (!state.pdf || state.busy) return;
  const blocks = await ensureBlocks(index);
  if (!blocks.length) {
    if (!silent) toast("Bu sayfada çevrilecek metin yok (taranmış olabilir)", "warning");
    return;
  }

  const controller = new AbortController();
  state.abort = controller;
  setBusy(true);
  updateStatus("Çevriliyor…", "busy");

  try {
    const { texts, failed } = await translateTexts(blocks.map((block) => block.text), {
      provider: settings.provider,
      source: settings.sourceLang,
      target: settings.targetLang,
      endpoint: settings.endpoint,
      apiKey: settings.apiKey,
      cache,
      signal: controller.signal,
      onProgress: (done, total) => setProgress(done, total, `sayfa ${index + 1}`),
    });

    state.translations.set(index, { texts, failed });
    renderPageLayers(index);
    updateFullText(index);
    if (settings.autoOpenSidePanel) panelIstekliGoster();

    if (failed.size > 0) {
      toast(`${failed.size} blok çevrilemedi`, "warning");
      updateStatus("Kısmen çevrildi", "warn");
    } else {
      toast(`Sayfa ${index + 1} çevrildi`, "success", 1800);
      updateStatus("Çeviri hazır", "ok");
    }
  } catch (error) {
    if (error?.name === "AbortError") {
      toast("Çeviri iptal edildi", "info");
      updateStatus("İptal edildi", "");
    } else {
      console.error(error);
      toast(`Çeviri hatası: ${error?.message || "bilinmeyen"}`, "error");
      updateStatus("Çeviri hatası", "err");
    }
  } finally {
    state.abort = null;
    setBusy(false);
  }
}

async function translateAll() {
  if (!state.pdf || state.busy) return;
  const total = state.pdf.numPages;
  const controller = new AbortController();
  state.abort = controller;
  setBusy(true);

  let done = 0;
  let failures = 0;
  let pages = 0;

  try {
    // Sayfa sirasi korunur: 1'den sona. Her sayfa bitmeden sonrakine
    // gecilmez; boylece ilerleme cubugu ve durum metni gercegi yansitir.
    for (let index = 0; index < total; index += 1) {
      if (controller.signal.aborted) break;
      updateStatus(`Tümü çevriliyor: sayfa ${index + 1} / ${total}`, "busy");
      setProgress(done, total, `sayfa ${index + 1}/${total}`);

      const blocks = await ensureBlocks(index);
      if (!blocks.length) {
        done += 1;
        setProgress(done, total, `sayfa ${index + 1}/${total}`);
        continue;
      }

      const { texts, failed } = await translateTexts(blocks.map((block) => block.text), {
        provider: settings.provider,
        source: settings.sourceLang,
        target: settings.targetLang,
        endpoint: settings.endpoint,
        apiKey: settings.apiKey,
        cache,
        signal: controller.signal,
        onProgress: (pageDone, pageTotal) => {
          const overall = done + (pageTotal ? pageDone / pageTotal : 0);
          setProgress(overall, total, `sayfa ${index + 1}/${total}`);
        },
      });

      state.translations.set(index, { texts, failed });
      failures += failed.size;
      pages += 1;
      done += 1;
      setProgress(done, total, `sayfa ${index + 1}/${total}`);
      // Ekranda olmayan sayfaya katman cizmek bosuna; sayfa gorunur olunca
      // `onPageRendered` zaten ciziyor.
      if (viewer.entries[index]?.el.querySelector("canvas")) renderPageLayers(index);
    }

    updateFullText(viewer.current);
    if (controller.signal.aborted) {
      toast(`Çeviri iptal edildi · ${pages}/${total} sayfa`, "info");
      updateStatus("İptal edildi", "");
    } else {
      const ozet = `${pages} sayfa çevrildi${failures ? ` · ${failures} blok başarısız` : ""}`;
      toast(failures ? ozet : `Belge çevrildi · ${ozet}`, failures ? "warning" : "success", 2600);
      updateStatus("Çeviri hazır", "ok");
    }
  } catch (error) {
    if (error?.name === "AbortError") {
      toast(`Çeviri iptal edildi · ${pages}/${total} sayfa`, "info");
    } else {
      console.error(error);
      toast(`Çeviri hatası: ${error?.message || "bilinmeyen"}`, "error");
      updateStatus("Çeviri hatası", "err");
    }
  } finally {
    state.abort = null;
    setBusy(false);
  }
}

function cancelTranslation() {
  if (state.abort) {
    state.abort.abort();
    state.abort = null;
  }
}

/* --- Blok secimi ve panel --------------------------------------------- */

function selectBlock(index, block) {
  if (!block || index < 0) {
    state.selectedBlock = -1;
    state.selectedPage = -1;
    $("blockHint").textContent = secimIpucu();
    $("blockOrig").textContent = "";
    $("blockTrans").textContent = "";
    rerenderVisibleLayers();
    return;
  }

  state.selectedBlock = index;
  state.selectedPage = viewer.current;
  const translated = state.translations.get(state.selectedPage);
  $("blockHint").textContent = `Blok ${index + 1}`;
  $("blockOrig").textContent = block.text;
  $("blockTrans").textContent = translated?.texts?.[index] || "—";
  // Odak modunda panel bilerek gizli; blok seçimi odaktan çıkarmamalı.
  panelIstekliGoster();
  // Telefonda panel çekmece olarak açılır: blok seçimi onu öne getirmeli.
  if (!masaustu()) {
    $("body").classList.add("body--drawer-panel");
    syncDrawerButtons();
  }
  setSelectedBlock(viewer.entries[state.selectedPage]?.el, index);
}

function updateFullText(index) {
  const translated = state.translations.get(index);
  const box = $("fullText");
  if (!translated || !translated.texts?.length) {
    box.textContent = "";
    return;
  }

  // Orijinal ve ceviri birlikte: yalnizca ceviri gosterildiginde
  // kullanici hangi paragrafin karsiligi oldugunu kaybediyordu.
  const blocks = state.blocks.get(index) || [];
  const parca = document.createDocumentFragment();
  translated.texts.forEach((ceviri, i) => {
    if (!ceviri || !ceviri.trim()) return;
    const kaynak = blocks[i]?.text;
    if (kaynak && kaynak.trim()) {
      const p = document.createElement("p");
      p.className = "fulltext__src";
      p.textContent = kaynak;
      parca.appendChild(p);
    }
    const p = document.createElement("p");
    p.className = "fulltext__dst";
    p.textContent = ceviri;
    parca.appendChild(p);
  });
  box.replaceChildren(parca);
}

/* --- Arama ------------------------------------------------------------- */

function bindSearch() {
  const input = $("searchInput");
  searchDebounce = debounce(() => runSearch(input.value), 220);
  input.addEventListener("input", () => searchDebounce());
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      stepSearch(event.shiftKey ? -1 : 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeSearchBar();
    }
  });
  $("btnSearchPrev").addEventListener("click", () => stepSearch(-1));
  $("btnSearchNext").addEventListener("click", () => stepSearch(1));
  $("btnSearchClose").addEventListener("click", closeSearchBar);
}

function openSearchBar() {
  if (!state.pdf) {
    toast("Aramak için önce bir PDF açın", "warning");
    return;
  }
  $("searchbar").hidden = false;
  const input = $("searchInput");
  input.focus();
  input.select();
}

function closeSearchBar() {
  $("searchbar").hidden = true;
  clearSearchResults();
}

function clearSearchResults() {
  state.search.generation += 1;
  state.search.abort?.abort();
  state.search.abort = null;
  state.search.hits = [];
  state.search.index = -1;
  state.search.lastPage = -1;
  $("searchCount").textContent = "";
  $("searchCount").removeAttribute("data-state");
  for (const entry of viewer.entries) clearHits(entry.el);
}

function setSearchCount(text, empty = false) {
  const el = $("searchCount");
  el.textContent = text;
  if (empty) el.dataset.state = "empty";
  else el.removeAttribute("data-state");
}

/**
 * Cevrilmis metin icinde arama.
 *
 * Ctrl+F once yalnizca PDF'in ozgun metninde ariyordu. Kullanici ekranda
 * Turkce gordugu icin Turkce bir kelimeyi aradiginda "0/0" aliyor ve
 * aramanin bozuk oldugunu saniyordu. Ceviri katmani blok bazinda
 * tutuldugu icin eslesme BLOK kutusu olarak isaretlenir; kelime bazinda
 * kutu icin her sayfayi cizmis olmak gerekirdi.
 *
 * @returns {Array<{page:number,x0:number,y0:number,x1:number,y1:number,ceviri:boolean}>}
 */
function ceviriEslesmeleri(query) {
  const needle = foldKeepLength(query);
  if (needle.length < MIN_QUERY) return [];

  const out = [];
  for (const [index, kayit] of state.translations) {
    const bloklar = state.blocks.get(index) || [];
    const texts = kayit?.texts || [];
    for (let i = 0; i < texts.length; i += 1) {
      const metin = texts[i];
      const blok = bloklar[i];
      if (!metin || !blok) continue;
      if (!foldKeepLength(metin).includes(needle)) continue;
      out.push({
        page: index,
        x0: blok.x0,
        y0: blok.y0,
        x1: blok.x1,
        y1: blok.y1,
        ceviri: true,
      });
    }
  }
  return out;
}

async function runSearch(query) {
  const value = String(query || "").trim();
  state.search.query = value;
  state.search.generation += 1;
  const generation = state.search.generation;
  state.search.abort?.abort();

  if (value.length < MIN_QUERY) {
    state.search.hits = [];
    state.search.index = -1;
    $("searchCount").textContent = "";
    $("searchCount").removeAttribute("data-state");
    for (const entry of viewer.entries) clearHits(entry.el);
    return;
  }

  const controller = new AbortController();
  state.search.abort = controller;
  setSearchCount("…");

  try {
    const { hits } = await state.searcher.search(value, {
      signal: controller.signal,
      onProgress: (page, total) => {
        if (generation === state.search.generation) setSearchCount(`${page}/${total}`);
      },
    });
    if (generation !== state.search.generation) return;

    // Ceviri katmanindaki eslesmeler de sonuca girer: kullanici ekranda
    // gordugu metni arar, "0/0" cevabi aramayi bozuk gosteriyordu.
    const hepsi = [...hits, ...ceviriEslesmeleri(value)]
      .sort((a, b) => (a.page - b.page) || (a.y0 - b.y0));

    state.search.hits = hepsi;
    state.search.index = hepsi.length ? 0 : -1;

    if (hepsi.length === 0) {
      setSearchCount("0/0", true);
      for (const entry of viewer.entries) clearHits(entry.el);
      return;
    }
    gotoHit(0);
  } catch (error) {
    if (error?.name !== "AbortError") console.error(error);
  } finally {
    if (state.search.abort === controller) state.search.abort = null;
  }
}

function stepSearch(direction) {
  const { hits } = state.search;
  if (!hits.length) return;
  const next = (state.search.index + direction + hits.length) % hits.length;
  gotoHit(next);
}

function gotoHit(index) {
  const hit = state.search.hits[index];
  if (!hit) return;
  state.search.index = index;
  setSearchCount(`${index + 1}/${state.search.hits.length}`);

  if (viewer.current !== hit.page) viewer.scrollToPage(hit.page, true);
  rerenderVisibleLayers();

  // Eşleşme sayfanın görünür alanına gelsin.
  const entry = viewer.entries[hit.page];
  if (entry) {
    const target = entry.el.offsetTop + hit.y0 * viewer.scale - $("stage").clientHeight * 0.3;
    $("stage").scrollTo({ top: Math.max(0, target), behavior: "smooth" });
  }
}

/* --- Disa aktarma ------------------------------------------------------ */

function collectTranslation() {
  const pages = [];
  for (let index = 0; index < (state.pdf?.numPages || 0); index += 1) {
    const translated = state.translations.get(index);
    if (!translated?.texts?.length) continue;
    pages.push({ index, texts: translated.texts });
  }
  return pages;
}

function exportTxt() {
  const pages = collectTranslation();
  if (!pages.length) {
    toast("Önce bir sayfayı çevirin", "warning");
    return;
  }
  const body = pages
    .map((page) => `— Sayfa ${page.index + 1} —\n\n${page.texts.filter(Boolean).join("\n\n")}`)
    .join("\n\n\n");
  const name = (state.fileName || "belge").replace(/\.pdf$/i, "");
  downloadFile(`${name} - ceviri.txt`, `${name}\n\n${body}\n`);
  toast("Metin indirildi", "success");
}

function exportHtml() {
  const pages = collectTranslation();
  if (!pages.length) {
    toast("Önce bir sayfayı çevirin", "warning");
    return;
  }
  const name = (state.fileName || "belge").replace(/\.pdf$/i, "");
  downloadFile(`${name} - iki dilli.html`, buildBilingualHtml(pages, name), "text/html;charset=utf-8");
  toast("HTML indirildi", "success");
}

/**
 * İki dilli çeviri belgesini HTML olarak üretir.
 *
 * Hem `.html` indirmesi hem PDF çıktısı bu belgeden üretilir: biçim tek
 * yerde kalsın, iki çıktı birbirinden kopmasın.
 *
 * @param {Array} pages  `collectTranslation()` çıktısı
 * @param {string} name  dosya adı (uzantısız)
 * @param {{yazdirma?: boolean}} [secenek]  yazdırma/PDF için sayfa düzeni
 */
function buildBilingualHtml(pages, name, { yazdirma = false } = {}) {
  const sections = pages.map((page) => {
    const blocks = state.blocks.get(page.index) || [];
    const rows = page.texts.map((text, index) => {
      const original = blocks[index]?.text || "";
      return `<div class="row"><p class="orig">${escapeHtml(original)}</p><p class="trans">${escapeHtml(text)}</p></div>`;
    }).join("\n");
    return `<section><h2>Sayfa ${page.index + 1}</h2>\n${rows}</section>`;
  }).join("\n");

  // Yazdırma kipi: A4 kenar boşluğu, beyaz zemin ve satır ortasında
  // sayfa kırılması yok. `print-color-adjust` olmadan tarayıcı mavi
  // başlıkları griye çeviriyor.
  const yazdirmaCss = `
  @page { size: A4; margin: 16mm 14mm; }
  html, body { background: #fff; }
  body { max-width: none; padding: 0; font-size: 11pt; }
  h1 { font-size: 18pt; }
  h2 { font-size: 10pt; margin: 18pt 0 8pt; break-after: avoid; }
  .meta { margin-bottom: 18pt; }
  .row { padding: 7pt 0; break-inside: avoid; }
  .orig { font-size: 9pt; }
  section { break-inside: auto; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }`;

  return `<!DOCTYPE html>
<html lang="${escapeHtml(settings.targetLang)}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(name)} — çeviri</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0 auto; max-width: 760px; padding: 40px 22px 80px;
         font: 15px/1.65 "Segoe UI", system-ui, sans-serif; color: #16191c; background: #f7f7f6; }
  h1 { font-size: 24px; margin: 0 0 6px; }
  .meta { color: #5b6167; font-size: 13px; margin-bottom: 32px; }
  h2 { font-size: 15px; text-transform: uppercase; letter-spacing: .08em;
       color: #2f62a8; margin: 40px 0 14px; }
  .row { padding: 12px 0; border-bottom: 1px solid #e2e2e0; }
  .orig { margin: 0 0 6px; color: #6b7178; font-size: 13px; }
  .trans { margin: 0; }
  @media print { body { max-width: none; background: #fff; }${yazdirma ? yazdirmaCss : ""} }
</style>
</head>
<body>
<h1>${escapeHtml(name)}</h1>
<p class="meta">${langName(settings.sourceLang)} → ${langName(settings.targetLang)} · TransRead</p>
${sections}
</body>
</html>`;
}

/**
 * Çeviriyi PDF olarak dışa aktarır.
 *
 * Tarayıcıda Türkçe karakterleri bozmadan PDF üretmenin bağımlılıksız
 * yolu tarayıcının kendi yazdırma hattı: belge gizli bir çerçeveye
 * yazılır ve `print()` çağrılır, açılan pencerede "PDF olarak kaydet"
 * seçilir. Gömülü font (WinAnsi) kullanan bir JS kütüphanesi ş/ğ/ı
 * harflerini kaybederdi; burada fontu tarayıcı gömüyor.
 *
 * Çerçeve `afterprint` ile kaldırılır; olay gelmezse 60 sn sonra düşer.
 */
function exportPdf() {
  const pages = collectTranslation();
  if (!pages.length) {
    toast("Önce bir sayfayı çevirin", "warning");
    return;
  }
  const name = (state.fileName || "belge").replace(/\.pdf$/i, "");
  const html = buildBilingualHtml(pages, name, { yazdirma: true });

  const cerceve = document.createElement("iframe");
  cerceve.setAttribute("aria-hidden", "true");
  cerceve.setAttribute("tabindex", "-1");
  // Ekranin disinda ama GERCEK olculu: 0x0 cerceve bazi Chrome
  // surumlerinde bos sayfa yazdiriyor, `display:none` ise hic yazdirmiyor.
  cerceve.style.cssText =
    "position:fixed;left:-10000px;top:0;width:1024px;height:768px;border:0;visibility:visible";
  document.body.appendChild(cerceve);

  const kaldir = () => {
    if (cerceve.isConnected) cerceve.remove();
  };

  try {
    const belge = cerceve.contentDocument;
    belge.open();
    belge.write(html);
    belge.close();
    cerceve.contentWindow.addEventListener("afterprint", kaldir, { once: true });
    setTimeout(kaldir, 60000);
    cerceve.contentWindow.focus();
    cerceve.contentWindow.print();
    toast("Yazdırma penceresinde “PDF olarak kaydet”i seçin", "info", 4500);
  } catch (error) {
    kaldir();
    console.error(error);
    toast("PDF penceresi açılamadı", "error");
  }
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/* --- Son dosyalar ------------------------------------------------------ */

function renderRecentMenu() {
  const panel = $("recentPanel");
  const list = recent.list();
  panel.replaceChildren();

  if (list.length === 0) {
    const empty = document.createElement("div");
    empty.className = "menu__empty";
    empty.textContent = "Henüz dosya açılmadı";
    panel.appendChild(empty);
    return;
  }

  for (const item of list) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "menu__item";
    button.setAttribute("role", "option");

    const title = document.createElement("span");
    title.textContent = item.name;
    const meta = document.createElement("small");
    meta.textContent = `${formatBytes(item.size)} · ${new Date(item.added).toLocaleDateString("tr-TR")}`;
    button.append(title, meta);

    button.addEventListener("click", async () => {
      closeRecentMenu();
      const bytes = await recent.get(item.id);
      if (!bytes) {
        toast("Dosya artık depoda değil", "warning");
        await recent.remove(item.id);
        renderRecentMenu();
        return;
      }
      await openBuffer(bytes, item.name);
    });
    panel.appendChild(button);
  }
}

function toggleRecentMenu() {
  const panel = $("recentPanel");
  const open = panel.hidden;
  panel.hidden = !open;
  $("btnRecent").setAttribute("aria-expanded", open ? "true" : "false");
  if (open) renderRecentMenu();
}

function closeRecentMenu() {
  $("recentPanel").hidden = true;
  $("btnRecent").setAttribute("aria-expanded", "false");
}

/* --- Ayarlar ----------------------------------------------------------- */

function syncSettingsToUI() {
  $("selSource").value = settings.sourceLang;
  $("selTarget").value = settings.targetLang;
  $("selFont").value = settings.overlayFont;
  $("selTheme").value = settings.theme;
  $("selProvider").value = settings.provider;
  $("inpEndpoint").value = settings.endpoint;
  $("inpApiKey").value = settings.apiKey;
  $("chkAuto").checked = settings.autoTranslate;
  $("chkReducedMotion").checked = settings.reducedMotion;
  $("chkAutoSide").checked = settings.autoOpenSidePanel;
  $("zoomRange").value = String(Math.round((settings.zoom || 1) * 100));
  updateProviderFields();
  setViewMode(settings.viewMode);
  updateLangStatus();
  updateZoomUI();
}

function updateProviderFields() {
  const needsEndpoint = ["libre", "custom"].includes(settings.provider);
  $("fieldEndpoint").hidden = !needsEndpoint;
  $("fieldApiKey").hidden = !needsEndpoint;
}

async function refreshCacheInfo() {
  const count = await cache.count();
  $("cacheInfo").textContent = cache.persistent
    ? `${count} çeviri parçası bu tarayıcıda saklanıyor`
    : "Bu oturumda bellek içi önbellek kullanılıyor (kalıcı değil)";
}

function bindSettingsDialog() {
  $("selProvider").addEventListener("change", (event) => {
    settings.provider = event.target.value;
    saveSettings();
    updateProviderFields();
  });
  $("inpEndpoint").addEventListener("input", debounce((event) => {
    settings.endpoint = event.target.value.trim();
    saveSettings();
  }, 300));
  $("inpApiKey").addEventListener("input", debounce((event) => {
    settings.apiKey = event.target.value.trim();
    saveSettings();
  }, 300));
  $("selTheme").addEventListener("change", (event) => {
    settings.theme = applyTheme(event.target.value);
    saveSettings();
  });
  $("chkReducedMotion").addEventListener("change", (event) => {
    settings.reducedMotion = event.target.checked;
    applyReducedMotion(settings.reducedMotion);
    saveSettings();
  });
  $("chkAutoSide").addEventListener("change", (event) => {
    settings.autoOpenSidePanel = event.target.checked;
    saveSettings();
  });
  $("btnClearCache").addEventListener("click", async () => {
    await cache.clear();
    await refreshCacheInfo();
    toast("Önbellek temizlendi", "success");
  });
  $("btnReset").addEventListener("click", () => {
    Object.assign(settings, DEFAULT_SETTINGS);
    saveSettings();
    applyTheme(settings.theme);
    applyReducedMotion(settings.reducedMotion);
    syncSettingsToUI();
    refreshCacheInfo();
    toast("Ayarlar varsayılana döndü", "success");
  });
}

/* --- Ust cubuk / yan panel -------------------------------------------- */

function bindChrome() {
  $("btnOpen").addEventListener("click", () => $("fileInput").click());
  $("btnCloseDoc").addEventListener("click", closeDocument);
  $("btnPick")?.addEventListener("click", () => $("fileInput").click());
  $("btnSample")?.addEventListener("click", openSample);
  $("btnPanelSample")?.addEventListener("click", openSample);
  $("fileInput").addEventListener("change", (event) => {
    const file = event.target.files?.[0];
    if (file) handleFile(file);
    event.target.value = "";
  });

  $("btnRecent").addEventListener("click", (event) => {
    event.stopPropagation();
    toggleRecentMenu();
  });
  document.addEventListener("click", (event) => {
    if (!$("recentMenu").contains(event.target)) closeRecentMenu();
  });

  $("btnSearch").addEventListener("click", openSearchBar);
  $("btnPalette").addEventListener("click", () => palette?.toggle());
  $("btnFocus").addEventListener("click", toggleFocus);
  $("btnSettings").addEventListener("click", () => {
    syncSettingsToUI();
    refreshCacheInfo();
    openModal("settingsModal");
  });
  $("btnTheme").addEventListener("click", cycleTheme);

  $("btnClosePanel").addEventListener("click", () => setPanelVisible(false));
  $("btnStatusZoom").addEventListener("click", () => setZoom(1));

  for (const node of document.querySelectorAll("[data-close]")) {
    node.addEventListener("click", () => closeModal(node.dataset.close));
  }
  for (const node of document.querySelectorAll("[data-copy]")) {
    node.addEventListener("click", () => {
      const target = document.getElementById(node.dataset.copy);
      copyText(target?.textContent || "");
    });
  }
}

function cycleTheme() {
  const index = THEMES.findIndex((theme) => theme.id === settings.theme);
  const next = THEMES[(index + 1) % THEMES.length];
  settings.theme = applyTheme(next.id);
  saveSettings();
  $("selTheme").value = settings.theme;
  toast(`Tema: ${next.label}`, "info", 1600);
}

function bindSidebar() {
  $("selSource").addEventListener("change", (event) => {
    settings.sourceLang = event.target.value;
    saveSettings();
    updateLangStatus();
  });
  $("selTarget").addEventListener("change", (event) => {
    settings.targetLang = event.target.value;
    saveSettings();
    updateLangStatus();
    rerenderVisibleLayers();
  });
  $("btnSwap").addEventListener("click", () => {
    const source = settings.sourceLang;
    const target = settings.targetLang;
    if (source === "auto") {
      toast("Kaynak dil 'Otomatik' iken takas yapılamaz", "warning");
      return;
    }
    settings.sourceLang = target;
    settings.targetLang = source;
    saveSettings();
    syncSettingsToUI();
    rerenderVisibleLayers();
  });

  $("chkAuto").addEventListener("change", (event) => {
    settings.autoTranslate = event.target.checked;
    saveSettings();
  });

  $("btnTranslate").addEventListener("click", () => {
    if (!state.pdf) {
      toast("Önce bir PDF açın", "warning");
      return;
    }
    translatePage(viewer.current);
  });
  $("btnTranslateAll").addEventListener("click", () => {
    if (!state.pdf) {
      toast("Önce bir PDF açın", "warning");
      return;
    }
    translateAll();
  });
  $("btnCancel").addEventListener("click", cancelTranslation);

  $("btnPrev").addEventListener("click", () => viewer.scrollToPage(Math.max(0, viewer.current - 1)));
  $("btnNext").addEventListener("click", () => viewer.scrollToPage(Math.min(state.pdf ? state.pdf.numPages - 1 : 0, viewer.current + 1)));
  $("btnGoto").addEventListener("click", () => gotoPageInput());
  $("inpGoto").addEventListener("keydown", (event) => {
    if (event.key === "Enter") gotoPageInput();
  });

  for (const item of document.querySelectorAll(".segmented__item")) {
    item.addEventListener("click", () => setViewMode(item.dataset.mode));
  }

  $("zoomRange").addEventListener("input", (event) => {
    const value = Number(event.target.value) / 100;
    $("zoomValue").textContent = `%${Math.round(value * 100)}`;
    if (zoomDebounce) clearTimeout(zoomDebounce);
    zoomDebounce = setTimeout(() => setZoom(value), 120);
  });

  for (const chip of document.querySelectorAll(".chip[data-zoom]")) {
    chip.addEventListener("click", () => {
      if (chip.dataset.zoom === "fit") fitWidth();
      else setZoom(Number(chip.dataset.zoom));
    });
  }

  $("selFont").addEventListener("change", (event) => {
    settings.overlayFont = event.target.value;
    saveSettings();
    rerenderVisibleLayers();
  });

  $("btnExportTxt").addEventListener("click", exportTxt);
  $("btnExportHtml").addEventListener("click", exportHtml);
  $("btnExportPdf").addEventListener("click", exportPdf);
}

function gotoPageInput() {
  if (!state.pdf) return;
  const value = Number.parseInt($("inpGoto").value, 10);
  if (!Number.isFinite(value)) return;
  const index = Math.min(Math.max(1, value), state.pdf.numPages) - 1;
  viewer.scrollToPage(index);
  $("inpGoto").value = "";
}

/* --- Komut paleti ------------------------------------------------------ */

function buildPalette() {
  const commands = [
    { id: "open", title: "Dosya aç", group: "Dosya", keys: "Ctrl O", keywords: "pdf yükle", run: () => $("fileInput").click() },
    { id: "close", title: "Belgeyi kapat", group: "Dosya", keywords: "kapat pdf değiştir başka dosya", run: closeDocument },
    { id: "export-txt", title: "Çeviriyi indir (.txt)", group: "Dosya", keys: "Ctrl S", keywords: "kaydet dışa aktar", run: exportTxt },
    { id: "export-html", title: "İki dilli indir (.html)", group: "Dosya", keywords: "kaydet html", run: exportHtml },
    { id: "export-pdf", title: "PDF olarak kaydet", group: "Dosya", keywords: "pdf yazdır dışa aktar kaydet", run: exportPdf },
    { id: "translate-page", title: "Bu sayfayı çevir", group: "Çeviri", keys: "Ctrl T", keywords: "çevir sayfa", run: () => translatePage(viewer.current) },
    { id: "translate-all", title: "Tüm belgeyi çevir", group: "Çeviri", keys: "Ctrl Shift T", keywords: "çevir belge", run: translateAll },
    { id: "cancel", title: "Çeviriyi iptal et", group: "Çeviri", keys: "Esc", keywords: "durdur", run: cancelTranslation },
    { id: "search", title: "Belgede ara", group: "Gezinme", keys: "Ctrl F", keywords: "bul arama", run: openSearchBar },
    { id: "prev", title: "Önceki sayfa", group: "Gezinme", keys: "←", keywords: "geri", run: () => viewer.scrollToPage(Math.max(0, viewer.current - 1)) },
    { id: "next", title: "Sonraki sayfa", group: "Gezinme", keys: "→", keywords: "ileri", run: () => viewer.scrollToPage(Math.min(state.pdf ? state.pdf.numPages - 1 : 0, viewer.current + 1)) },
    { id: "overlay", title: "Görünüm: Üzerine yaz", group: "Görünüm", keywords: "mod overlay", run: () => setViewMode("overlay") },
    { id: "side", title: "Görünüm: Yan panel", group: "Görünüm", keywords: "mod iki dilli", run: () => setViewMode("side") },
    { id: "original", title: "Görünüm: Orijinal", group: "Görünüm", keywords: "mod kaynak", run: () => setViewMode("original") },
    { id: "fit", title: "Genişliğe sığdır", group: "Görünüm", keywords: "zoom", run: fitWidth },
    { id: "focus", title: "Odak modu", group: "Görünüm", keys: "F9", keywords: "panelsiz", run: toggleFocus },
    { id: "theme", title: "Temayı değiştir", group: "Görünüm", keys: "Ctrl Shift L", keywords: "koyu açık", run: cycleTheme },
    { id: "shortcuts", title: "Klavye kısayolları", group: "Uygulama", keys: "Ctrl /", keywords: "yardım", run: () => openModal("shortcutsModal") },
    { id: "settings", title: "Ayarlar", group: "Uygulama", keywords: "tercihler", run: () => { syncSettingsToUI(); refreshCacheInfo(); openModal("settingsModal"); } },
  ];

  palette = new CommandPalette({
    modal: $("paletteModal"),
    input: $("paletteInput"),
    list: $("paletteList"),
    commands,
    onRun: () => {},
  });
}

/* --- Klavye ------------------------------------------------------------ */

function bindKeyboard() {
  document.addEventListener("keydown", (event) => {
    const target = event.target;
    const typing = target instanceof HTMLElement
      && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT");

    if (event.key === "Escape") {
      if (isModalOpen("paletteModal")) { palette?.hide(); return; }
      if (anyModalOpen()) {
        for (const modal of document.querySelectorAll(".modal")) modal.hidden = true;
        return;
      }
      if (!$("searchbar").hidden) { closeSearchBar(); return; }
      if (!$("selCard").hidden) { secimKartiKapat(); return; }
      if (state.busy) { cancelTranslation(); return; }
      // Odak bir alanda kilitli kalmasin: Esc once alandan cikarir.
      if (typing) { target.blur(); return; }
      closeRecentMenu();
      return;
    }

    // Fonksiyon tuslari her zaman calisir. Asagidaki `typing` korumasi
    // yalnizca yazilan karakterler icin: bir acilir menu ya da metin alani
    // odaktayken F9'un yutulmasi, kullanici dil sectikten sonra odak
    // modunun tamamen olmesi demekti.
    if (event.key === "F9") { event.preventDefault(); toggleFocus(); return; }
    if (event.key === "F11") return; // tarayici tam ekrani kendi yonetsin

    if (typing) return;

    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();

    if (mod && key === "k") { event.preventDefault(); palette?.toggle(); return; }
    if (mod && key === "o") { event.preventDefault(); $("fileInput").click(); return; }
    if (mod && key === "f") { event.preventDefault(); openSearchBar(); return; }
    if (mod && key === "s") { event.preventDefault(); exportTxt(); return; }
    if (mod && event.shiftKey && key === "l") { event.preventDefault(); cycleTheme(); return; }
    if (mod && event.shiftKey && key === "t") { event.preventDefault(); translateAll(); return; }
    if (mod && key === "t") { event.preventDefault(); translatePage(viewer.current); return; }
    if (mod && key === "/") { event.preventDefault(); openModal("shortcutsModal"); return; }

    if (event.key === "ArrowLeft") { event.preventDefault(); viewer.scrollToPage(Math.max(0, viewer.current - 1)); return; }
    if (event.key === "ArrowRight") { event.preventDefault(); viewer.scrollToPage(Math.min(state.pdf ? state.pdf.numPages - 1 : 0, viewer.current + 1)); return; }
    if (event.key === "+" || event.key === "=") { event.preventDefault(); setZoom(viewer.scale + 0.1); return; }
    if (event.key === "-" || event.key === "_") { event.preventDefault(); setZoom(viewer.scale - 0.1); return; }
  });
}

/* --- Secim: fare ile kelime/cumle -------------------------------------- */

const secim = {
  aktif: false,
  pageIndex: -1,
  pageEl: null,
  bas: null,          // sayfa koordinatinda baslangic
  son: null,          // sayfa koordinatinda bitis
  basClient: null,    // ekran koordinatinda baslangic (vurgu kutusu icin)
  sonClient: null,    // ekran koordinatinda guncel bitis (DOM secimi icin)
  surukledi: false,
  // Uzun basma ile baslayan secim: fare olaylarini ayri tutar.
  dokunmatik: false,
  // Surukleme sonrasi tarayicinin urettigi "click" secimi silmesin.
  tiklamayiYut: false,
  blokPromise: null,
  bloklar: null,      // cozulen blok listesi (canli vurgu icin)
  blockIndex: -1,
  text: "",
  controller: null,
  // Kart konumu: sozluk satiri eklenince kart buyur, yeniden yerlestirilir.
  sonCerceve: null,
  sonNokta: null,
};

function sayfaNoktasi(event, pageEl) {
  const kutu = pageEl.getBoundingClientRect();
  return {
    x: (event.clientX - kutu.left) / viewer.scale,
    y: (event.clientY - kutu.top) / viewer.scale,
  };
}

function govdeNoktasi(x, y) {
  const kutu = $("body").getBoundingClientRect();
  return { x: x - kutu.left, y: y - kutu.top };
}

function surukmeKutusuCiz(bitisClient) {
  const el = $("dragRect");
  const a = govdeNoktasi(secim.basClient.x, secim.basClient.y);
  const b = govdeNoktasi(bitisClient.x, bitisClient.y);
  el.style.left = `${Math.round(Math.min(a.x, b.x))}px`;
  el.style.top = `${Math.round(Math.min(a.y, b.y))}px`;
  el.style.width = `${Math.round(Math.abs(b.x - a.x))}px`;
  el.style.height = `${Math.round(Math.abs(b.y - a.y))}px`;
  el.hidden = false;
}

function secimVurgusuTemizle() {
  for (const el of document.querySelectorAll(".selhit")) el.remove();
}

/* --- Ceviri katmani uzerinde secim --------------------------------------
 *
 * `overlay` kipinde sayfada GORUNEN metin ceviridir; orijinal Ingilizce
 * kutunun altinda gizli kalir. Tuval tabanli secim orijinal koordinatlarla
 * calistigi icin vurgu Ingilizce kelimelere oturuyor, gorunen Turkce
 * metnin bir iki kelimesi kutunun disinda kaliyordu.
 *
 * Burada secim, ceviri kutularinin (.tb) KENDI metni uzerinde DOM Range
 * ile kurulur: vurgu gliflerle birebir hizalanir ve secilen metin Turkce
 * olur. Orijinal Ingilizce ikincil satirda gosterilir.
 */

function domCaret(x, y) {
  if (document.caretPositionFromPoint) {
    const konum = document.caretPositionFromPoint(x, y);
    if (konum && konum.offsetNode) {
      return { node: konum.offsetNode, offset: konum.offset };
    }
  }
  if (document.caretRangeFromPoint) {
    const aralik = document.caretRangeFromPoint(x, y);
    if (aralik) return { node: aralik.startContainer, offset: aralik.startOffset };
  }
  return null;
}

function ceviriKutusu(node) {
  const el = node instanceof Element ? node : node?.parentElement;
  return el ? el.closest(".tb") : null;
}

const KELIME_KARAKTERI = /[\p{L}\p{N}]/u;

/**
 * Araligi kelime sinirlarina genisletir.
 *
 * Imlec bir glifin ortasina dustugunde aralik yarim kelimede basliyor ya da
 * bitiyordu ("kıyı" yerine "kıy"): vurgu kutunun disinda kalan harf
 * kaliyor, ceviriye yarim kelime gidiyordu. Tuval yolundaki
 * `kelimeyeOturt` ile ayni kural: iki ucta da kelime butun alinir.
 */
function kelimeyeGenislet(aralik) {
  const metinDugumu = (node) => node && node.nodeType === Node.TEXT_NODE;

  const bas = aralik.startContainer;
  if (metinDugumu(bas)) {
    const t = bas.textContent || "";
    let i = aralik.startOffset;
    if (i > 0 && i < t.length && KELIME_KARAKTERI.test(t[i]) && KELIME_KARAKTERI.test(t[i - 1])) {
      while (i > 0 && KELIME_KARAKTERI.test(t[i - 1])) i -= 1;
      aralik.setStart(bas, i);
    }
  }

  const son = aralik.endContainer;
  if (metinDugumu(son)) {
    const t = son.textContent || "";
    let j = aralik.endOffset;
    if (j > 0 && j < t.length && KELIME_KARAKTERI.test(t[j - 1]) && KELIME_KARAKTERI.test(t[j])) {
      while (j < t.length && KELIME_KARAKTERI.test(t[j])) j += 1;
      aralik.setEnd(son, j);
    }
  }

  return aralik;
}

/**
 * Imlecin bulundugu kelimeyi secer (aralik cok kisa suruklemede cokuyor).
 *
 * Kisa bir surukleme tek glifin icinde kalabiliyor: baslangic ve bitis ayni
 * karaktere dustugu icin Range "collapsed" oluyor ve hicbir sey secilmiyordu
 * — kart eski secimi gostermeye devam ediyor ya da kapaniyordu. Kullanici
 * kelimenin uzerinde suruklediginde kelime secilmeli.
 */
function kelimeAraligi(node, offset) {
  if (!node || node.nodeType !== Node.TEXT_NODE) return null;
  const t = node.textContent || "";
  if (!t) return null;
  const i = Math.max(0, Math.min(offset, t.length));
  const oncekiVar = i > 0 && KELIME_KARAKTERI.test(t[i - 1]);
  const sonrakiVar = i < t.length && KELIME_KARAKTERI.test(t[i]);
  if (!oncekiVar && !sonrakiVar) return null;

  let bas = i;
  let son = i;
  while (bas > 0 && KELIME_KARAKTERI.test(t[bas - 1])) bas -= 1;
  while (son < t.length && KELIME_KARAKTERI.test(t[son])) son += 1;
  if (son <= bas) return null;

  const aralik = document.createRange();
  aralik.setStart(node, bas);
  aralik.setEnd(node, son);
  return aralik;
}

/** Iki imlec noktasindan belge sirasina gore bir Range kurar. */
function ceviriAraligi(a, b) {
  const bas = domCaret(a.x, a.y);
  const son = domCaret(b.x, b.y);
  if (!bas || !son) return null;
  if (!ceviriKutusu(bas.node) || !ceviriKutusu(son.node)) return null;

  const ileri = document.createRange();
  try {
    ileri.setStart(bas.node, bas.offset);
    ileri.setEnd(son.node, son.offset);
  } catch {
    return null;
  }
  if (!ileri.collapsed) return kelimeyeGenislet(ileri);

  // Ters yonde surukleme: noktalari yer degistir.
  const geri = document.createRange();
  try {
    geri.setStart(son.node, son.offset);
    geri.setEnd(bas.node, bas.offset);
  } catch {
    return null;
  }
  if (!geri.collapsed) return kelimeyeGenislet(geri);

  // Iki nokta da ayni karaktere dustu (tek glifin icinde kalan kisa
  // surukleme): imlecin altindaki kelimeyi sec.
  return kelimeAraligi(bas.node, bas.offset);
}

/**
 * Imlecin bulundugu CUMLENIN araligi (uc tik).
 *
 * Cumle sonu: `.`, `!`, `?`, `…` ve ardindan gelen bosluk. Kisaltmalar
 * ("Dr.", "e.g.") yanlis bolunebilir; kabul edilen odun, cumleyi fazladan
 * bolmektense tam cumleyi secmek.
 */
function cumleAraligi(node, offset) {
  if (!node || node.nodeType !== Node.TEXT_NODE) return null;
  const t = node.textContent || "";
  if (!t.trim()) return null;
  const i = Math.max(0, Math.min(offset, t.length));
  const SON = /[.!?…]/;

  let bas = i;
  while (bas > 0 && !SON.test(t[bas - 1])) bas -= 1;
  let son = i;
  while (son < t.length && !SON.test(t[son])) son += 1;
  if (son < t.length) son += 1;

  while (bas < son && /\s/.test(t[bas])) bas += 1;
  while (son > bas && /\s/.test(t[son - 1])) son -= 1;
  if (son <= bas) return null;

  const aralik = document.createRange();
  aralik.setStart(node, bas);
  aralik.setEnd(node, son);
  return aralik;
}

/**
 * Tiklama ile secim: cift tik kelimeyi, uc tik cumleyi secer.
 *
 * Surukleme beklemeden secim yapmak icin `secim` durumu kullanilmaz; bloklar
 * cozulur ve kart dogrudan doldurulur.
 */
async function tiklamaSecimi(pageEl, clientX, clientY, tiklama) {
  const caret = domCaret(clientX, clientY);
  if (!caret) return false;
  const kutu = ceviriKutusu(caret.node);
  if (!kutu) return false;

  const aralik = tiklama >= 3
    ? cumleAraligi(caret.node, caret.offset)
    : kelimeAraligi(caret.node, caret.offset);
  if (!aralik) return false;

  const index = Number(pageEl.dataset.index);
  const blocks = await ensureBlocks(index);
  secim.bloklar = blocks;
  secim.pageEl = pageEl;

  const ceviri = ceviriSecimi(pageEl, aralik, blocks);
  if (!ceviri?.text) return false;

  kartDoldur(pageEl, ceviri, { x: clientX, y: clientY }, Number(kutu.dataset.index));
  return true;
}

/** Araligin bir kutu icinde kalan metni (kismi kesisenler dahil). */
function kutuParcasi(aralik, el) {
  const ic = document.createRange();
  ic.selectNodeContents(el);
  if (!aralik.intersectsNode(el)) return "";

  const parca = document.createRange();
  parca.selectNodeContents(el);
  if (aralik.compareBoundaryPoints(Range.START_TO_START, ic) > 0) {
    parca.setStart(aralik.startContainer, aralik.startOffset);
  }
  if (aralik.compareBoundaryPoints(Range.END_TO_END, ic) < 0) {
    parca.setEnd(aralik.endContainer, aralik.endOffset);
  }
  return parca.toString().replace(/\s+/g, " ").trim();
}

/**
 * Ceviri katmanindaki secimi metne ve orijinaline cevirir.
 *
 * @returns {{text:string, orig:string, segments:Array}|null}
 */
function ceviriSecimi(pageEl, aralik, blocks) {
  if (!pageEl || !aralik || !Array.isArray(blocks)) return null;

  const parcalar = [];
  const orijinaller = [];
  let tam = true;

  for (const el of pageEl.querySelectorAll(".tb")) {
    const metin = kutuParcasi(aralik, el);
    if (!metin) continue;
    parcalar.push(metin);

    // Secim kutunun TAMAMINI mi kapliyor? Kaplamiyorsa orijinal metnin
    // hangi kelimelerine denk geldigi bilinemez: bir kelime secildiginde
    // butun cumleyi gostermek yanilticiydi.
    const kutuMetni = (el.textContent || "").replace(/\s+/g, " ").trim();
    if (metin.replace(/\s+/g, " ").trim() !== kutuMetni) tam = false;

    const index = Number(el.dataset.index);
    const blok = blocks[index];
    if (blok && blok.text) orijinaller.push(blok.text);
  }
  if (!parcalar.length) return null;

  // Vurgu: tarayicinin olctugu gercek glif kutulari.
  const kutu = pageEl.getBoundingClientRect();
  const segmentler = [];
  for (const r of aralik.getClientRects()) {
    if (r.width < 1 || r.height < 1) continue;
    segmentler.push({
      x0: r.left - kutu.left,
      y0: r.top - kutu.top,
      x1: r.right - kutu.left,
      y1: r.bottom - kutu.top,
    });
  }

  return {
    text: parcalar.join(" "),
    // `tam` ise orijinal metin dogrudan bloktan alinir (birebir).
    orig: tam ? orijinaller.join(" ") : "",
    tam,
    // Parca secimde geri ceviri basarisiz olursa gosterilecek yedek.
    tamMetin: orijinaller.join(" "),
    segments: segmentler,
    // Bu segmentler ekran (CSS px) koordinatinda; tuval yolu sayfa
    // koordinatinda calisiyor. Karistirmamak icin isaretlenir.
    ekran: true,
  };
}

function aralikVurgusuCiz(pageEl, segments) {
  secimVurgusuTemizle();
  if (!pageEl || !segments?.length) return;
  const parca = document.createDocumentFragment();
  for (const s of segments) {
    const d = document.createElement("div");
    d.className = "selhit";
    d.style.left = `${s.x0}px`;
    d.style.top = `${s.y0}px`;
    d.style.width = `${Math.max(1, s.x1 - s.x0)}px`;
    d.style.height = `${Math.max(1, s.y1 - s.y0)}px`;
    parca.appendChild(d);
  }
  pageEl.appendChild(parca);
}

function secimVurgusuCiz(pageEl, segments) {
  secimVurgusuTemizle();
  if (!pageEl || !segments.length) return;
  const fragment = document.createDocumentFragment();
  for (const s of segments) {
    const d = document.createElement("div");
    d.className = "selhit";
    d.style.left = `${s.x0 * viewer.scale}px`;
    d.style.top = `${s.y0 * viewer.scale}px`;
    d.style.width = `${Math.max(1, (s.x1 - s.x0) * viewer.scale)}px`;
    d.style.height = `${Math.max(1, (s.y1 - s.y0) * viewer.scale)}px`;
    fragment.appendChild(d);
  }
  pageEl.appendChild(fragment);
}

/** Secilen satir parcalarinin ekran kutusu (kart bunun altina konur). */
function secimCercevesi(pageEl, segments) {
  if (!pageEl || !segments || !segments.length) return null;
  const kutu = pageEl.getBoundingClientRect();
  const o = viewer.scale;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of segments) {
    x0 = Math.min(x0, s.x0); y0 = Math.min(y0, s.y0);
    x1 = Math.max(x1, s.x1); y1 = Math.max(y1, s.y1);
  }
  if (!Number.isFinite(x0)) return null;
  return {
    left: kutu.left + x0 * o,
    top: kutu.top + y0 * o,
    right: kutu.left + x1 * o,
    bottom: kutu.top + y1 * o,
  };
}

/** Ceviri katmani seciminin ekran kutusu (segmentler zaten CSS px). */
function secimCercevesiEkran(pageEl, segments) {
  if (!pageEl || !segments || !segments.length) return null;
  const kutu = pageEl.getBoundingClientRect();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of segments) {
    x0 = Math.min(x0, s.x0); y0 = Math.min(y0, s.y0);
    x1 = Math.max(x1, s.x1); y1 = Math.max(y1, s.y1);
  }
  if (!Number.isFinite(x0)) return null;
  return {
    left: kutu.left + x0,
    top: kutu.top + y0,
    right: kutu.left + x1,
    bottom: kutu.top + y1,
  };
}

function kartYerlestir(cerceve, yedekNokta) {
  const kart = $("selCard");
  kart.hidden = false;

  // Dar ekranda kart alt sayfa olarak sabitlenir; JS konumlandirmaz.
  if (window.innerWidth <= 620) {
    kart.style.left = "";
    kart.style.top = "";
    return;
  }

  const govde = $("body").getBoundingClientRect();
  // Kart BELGE alaninda kalir: sag paneli kapatirsa hem paneli hem kendi
  // kopyasini gizlemis olur.
  const sahne = $("stage").getBoundingClientRect();
  const gen = kart.offsetWidth;
  const yuk = kart.offsetHeight;
  const solSinir = sahne.left - govde.left + 10;
  const sagSinir = sahne.right - govde.left - 10;
  const ustSinir = sahne.top - govde.top + 10;
  const altSinir = sahne.bottom - govde.top - 10;

  // Secimin ALTINA koy: uzerine binerse tam da okumak istedigi metni kapatir.
  const capa = cerceve || {
    left: yedekNokta.x, right: yedekNokta.x, top: yedekNokta.y, bottom: yedekNokta.y,
  };

  let x = capa.left - govde.left;
  x = Math.max(solSinir, Math.min(x, sagSinir - gen));

  let y = capa.bottom - govde.top + 10;
  if (y + yuk > altSinir) y = capa.top - govde.top - yuk - 10;
  y = Math.max(ustSinir, Math.min(y, altSinir - yuk));

  kart.style.left = `${Math.round(x)}px`;
  kart.style.top = `${Math.round(y)}px`;
}

function secimKartiKapat() {
  $("selCard").hidden = true;
  // Sozluk/baglam satirlari bir sonraki secime tasinmasin.
  if ($("selCardAltRow")) $("selCardAltRow").hidden = true;
  if ($("selCardCtxRow")) $("selCardCtxRow").hidden = true;
  secimVurgusuTemizle();
  secim.controller?.abort();
  secim.controller = null;
  secim.blockIndex = -1;
  secim.text = "";
  secim.sonCerceve = null;
  secim.sonNokta = null;
}

/**
 * Secilen ceviri parcasinin kaynak dildeki karsiligini getirir.
 *
 * Ceviri BLOK bazinda yapiliyor; Turkce bir kelimenin Ingilizce karsiligi
 * blok metninde ayni sirada degil (kelime sirasi degisir, ekler tasinir).
 * Bu yuzden parca secildiginde blok cumlesi degil, secilen parcanin kendisi
 * geri cevrilir: kartta tek kelime secildiyse tek kelimenin karsiligi
 * gorunur, butun cumle degil.
 *
 * Kaynak dil "auto" ise hedef Ingilizce kabul edilir: uygulamanin ana
 * kullanim yonu Ingilizce -> hedef dil.
 */
async function secimTersCevir(text, yedek = "") {
  const hedef = $("selCardDst");
  const dil = settings.sourceLang && settings.sourceLang !== "auto"
    ? settings.sourceLang
    : "en";

  hedef.dataset.state = "pending";
  hedef.textContent = "Çevriliyor…";

  secim.controller?.abort();
  const controller = new AbortController();
  secim.controller = controller;

  try {
    const { texts, failed } = await translateTexts([text], {
      provider: settings.provider,
      source: settings.targetLang,
      target: dil,
      endpoint: settings.endpoint,
      apiKey: settings.apiKey,
      cache,
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    const sonuc = texts[0];
    delete hedef.dataset.state;
    if (sonuc && !failed.has(0)) {
      hedef.textContent = sonuc;
      $("blockTrans").textContent = sonuc;
      // Baglam satirinda karsiligi olan kelimeyi isaretle: "bu kelime
      // burada ne demek" sorusunun cevabi.
      const blok = secim.bloklar?.[secim.blockIndex];
      if (blok?.text && $("selCardSrc").textContent.trim() === text) {
        baglamYaz(blok.text, sonuc);
        kartYenidenYerlestir();
      }
    } else {
      hedef.textContent = yedek || "—";
      $("blockTrans").textContent = yedek || "—";
    }
  } catch (error) {
    if (controller.signal.aborted) return;
    delete hedef.dataset.state;
    hedef.textContent = yedek || "—";
    $("blockTrans").textContent = yedek || "—";
  }
}

async function secimCevir(text) {
  const hedef = $("selCardDst");
  hedef.dataset.state = "pending";
  hedef.textContent = "Çevriliyor…";

  secim.controller?.abort();
  const controller = new AbortController();
  secim.controller = controller;

  try {
    const { texts, failed } = await translateTexts([text], {
      provider: settings.provider,
      source: settings.sourceLang,
      target: settings.targetLang,
      endpoint: settings.endpoint,
      apiKey: settings.apiKey,
      cache,
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    const sonuc = texts[0];
    if (sonuc && !failed.has(0)) {
      delete hedef.dataset.state;
      hedef.textContent = sonuc;
      // Panel hala bu secimi gosteriyorsa ceviriyi oraya da yaz.
      if ($("blockOrig").textContent === text) $("blockTrans").textContent = sonuc;
    } else {
      hedef.dataset.state = "error";
      hedef.textContent = "Çeviri alınamadı — ayarlardan sağlayıcıyı değiştirmeyi deneyin";
    }
  } catch (error) {
    if (controller.signal.aborted) return;
    hedef.dataset.state = "error";
    hedef.textContent = error?.message || "Çeviri alınamadı";
  }
}

/** Secimi baslatir. `dokunmatik` ise uzun basma sonrasi cagrilir. */
function secimBasla(pageEl, clientX, clientY, dokunmatik) {
  const index = Number(pageEl.dataset.index);
  if (!Number.isFinite(index)) return;

  secim.aktif = true;
  secim.dokunmatik = Boolean(dokunmatik);
  secim.pageIndex = index;
  secim.pageEl = pageEl;
  secim.bas = sayfaNoktasi({ clientX, clientY }, pageEl);
  secim.son = secim.bas;
  secim.basClient = { x: clientX, y: clientY };
  secim.sonClient = { x: clientX, y: clientY };
  secim.surukledi = false;
  secim.bloklar = null;
  secimVurgusuTemizle();

  secim.blokPromise = ensureBlocks(index).then((blocks) => {
    secim.bloklar = blocks;
    // Bloklar ilk suruklemede gec cozulur; cozulunce canli vurguya gecilir.
    if (secim.aktif && secim.surukledi) secimVurgusuCanli();
    return blocks;
  });
}

/**
 * Surukleme surerken secimi canli gosterir.
 *
 * Duz metin seciminde vurgu surukleme boyunca buyur; once yalnizca bir
 * lastik dikdortgen cizildigi icin isaretleme "ekran goruntusu alma"
 * gibi duruyordu. Bloklar hazir olmadan vurgu cizilemez; o kisa anda
 * eski davranisa (dikdortgen) dusulur.
 *
 * @returns {boolean} canli vurgu cizildiyse true
 */
function secimVurgusuCanli() {
  if (!secim.aktif || !secim.pageEl) return false;

  // Ceviri katmani: gorunen metin secilir, vurgu gliflerle hizalanir.
  // Bloklarin cozulmesini beklemez; kutu metni zaten DOM'da.
  if (secim.sonClient) {
    const aralik = ceviriAraligi(secim.basClient, secim.sonClient);
    if (aralik) {
      const sonuc = ceviriSecimi(secim.pageEl, aralik, secim.bloklar || []);
      if (sonuc?.segments?.length) {
        aralikVurgusuCiz(secim.pageEl, sonuc.segments);
        $("dragRect").hidden = true;
        return true;
      }
    }
  }

  if (!secim.bloklar) return false;
  const rect = normalizeRect(secim.bas, secim.son);
  const sonuc = selectionFromRect(secim.bloklar, rect);
  secimVurgusuCiz(secim.pageEl, sonuc.segments);
  $("dragRect").hidden = true;
  return true;
}

/**
 * Karti doldurur: secim metni, ceviri, sozluk ve baglam satirlari.
 *
 * Ayri bir islev cunku secim dort yoldan gelebiliyor: surukleme, cift tik
 * (kelime), uc tik (cumle) ve dokunmatik. Hepsi ayni karti doldurmali.
 *
 * @param {Element} pageEl  secim yapilan sayfa
 * @param {{text:string, orig:string, tam:boolean, tamMetin:string, segments:Array}} ceviri
 * @param {{x:number, y:number}} nokta  kart yerlestirme capasi (ekran px)
 * @param {number} index  blok indeksi (baglam satiri icin)
 */
function kartDoldur(pageEl, ceviri, nokta, index) {
  secim.text = ceviri.text;
  secim.blockIndex = Number.isFinite(index) ? index : -1;

  const kelime = ceviri.text.split(/\s+/).filter(Boolean).length;
  const kaynakDil = settings.sourceLang && settings.sourceLang !== "auto"
    ? settings.sourceLang
    : "en";
  $("selCardTitle").textContent = `${kelime} kelime`;
  $("selCardSrc").textContent = ceviri.text;
  $("selCardSrc").dir = isRtl(settings.targetLang) ? "rtl" : "auto";
  // Butun blok secildiyse orijinal metin birebir yazilir. Parca secimde
  // blok cumlesi yaniltici olur: parcanin karsiligi geri cevrilir.
  $("selCardDst").textContent = ceviri.tam ? (ceviri.orig || "—") : "Çevriliyor…";
  $("selCardDst").dir = isRtl(kaynakDil) ? "rtl" : "auto";
  $("selCardSrcTag").textContent = settings.targetLang.toUpperCase();
  $("selCardDstTag").textContent = ceviri.tam && settings.sourceLang === "auto"
    ? "AUTO"
    : kaynakDil.toUpperCase();
  $("btnSelBlock").disabled = secim.blockIndex < 0;

  const ipucu = $("selCardHint");
  if (ipucu) ipucu.textContent = kabaIsaret() ? "Kapatmak için dokun" : "Esc kapat · sürükleyerek yeni seçim";

  aralikVurgusuCiz(pageEl, ceviri.segments);
  // Cerceve saklanir: sozluk satiri eklenince kart buyuyor, konum yeniden
  // hesaplanmali (yoksa kart sayfadan tasiyor).
  const cerceve = secimCercevesiEkran(pageEl, ceviri.segments);
  secim.sonCerceve = cerceve;
  secim.sonNokta = nokta;
  kartYerlestir(cerceve, nokta);

  secim.tiklamayiYut = true;
  $("blockHint").textContent = `Seçim · ${kelime} kelime`;
  $("blockOrig").textContent = ceviri.text;
  $("blockTrans").textContent = ceviri.tam ? (ceviri.orig || "—") : "Çevriliyor…";

  // Sozluk ve baglam yalnizca PARCA secimde anlamli: butun paragraf
  // secildiginde karsiligi zaten blok cevirisi veriyor.
  kartSozluk(ceviri);
  if (!ceviri.tam) secimTersCevir(ceviri.text, ceviri.tamMetin);
}

/** Karttaki sozluk ("diğer karşılıklar") satirini doldurur. */
async function kartSozluk(ceviri) {
  const altSatir = $("selCardAltRow");
  const ctxSatir = $("selCardCtxRow");
  if (altSatir) altSatir.hidden = true;
  if (ctxSatir) ctxSatir.hidden = true;

  const metin = String(ceviri.text || "").trim();
  if (ceviri.tam || !metin) return;

  // Baglam: kelimenin gectigi ozgun cumle (blok metni).
  const blok = secim.bloklar?.[secim.blockIndex];
  if (blok?.text && ctxSatir) {
    ctxSatir.hidden = false;
    baglamYaz(blok.text, "");
  }

  // Sozluk: yalnizca kisa secimlerde ve Google saglayicisinda.
  if (metin.split(/\s+/).length > 3) return;
  try {
    const { terms } = await lookupDictionary(metin, {
      provider: settings.provider,
      source: settings.targetLang,
      target: settings.sourceLang && settings.sourceLang !== "auto" ? settings.sourceLang : "en",
      cache,
      signal: secim.controller?.signal,
      limit: 5,
    });
    if (!terms.length) return;
    if ($("selCardSrc").textContent.trim() !== metin) return;  // secim degisti
    $("selCardAlt").textContent = terms.join(" · ");
    if (altSatir) altSatir.hidden = false;
    kartYenidenYerlestir();
  } catch { /* sozluk yoksa satir gizli kalir */ }
}

/**
 * "Cümlede" satirini yazar; `vurgu` verilirse o kelime isaretlenir.
 *
 * Isaretleme, geri cevrilen Ingilizce kelimenin ozgun cumlede aranmasiyla
 * yapilir. Bulunamazsa cumle vurgusuz gosterilir: yanlis kelimeyi
 * isaretlemektense hic isaretlememek dogru.
 */
function baglamYaz(cumle, vurgu) {
  const hedef = $("selCardCtx");
  if (!hedef) return;
  const metin = String(cumle || "").trim();
  if (!metin) {
    $("selCardCtxRow").hidden = true;
    return;
  }
  $("selCardCtxRow").hidden = false;

  const kelime = String(vurgu || "").trim().split(/\s+/)[0].replace(/[^\p{L}\p{N}-]/gu, "");
  if (kelime.length >= 3) {
    const kucuk = metin.toLocaleLowerCase("tr");
    const aranan = kelime.toLocaleLowerCase("tr");
    let yer = kucuk.indexOf(aranan);
    // Tam kelime siniri tercih edilir ("art" -> "start" icinde eslesmesin).
    while (yer >= 0) {
      const once = yer === 0 ? " " : metin[yer - 1];
      const sonra = yer + aranan.length >= metin.length ? " " : metin[yer + aranan.length];
      if (!/[\p{L}\p{N}]/u.test(once) && !/[\p{L}\p{N}]/u.test(sonra)) break;
      yer = kucuk.indexOf(aranan, yer + 1);
    }
    if (yer >= 0) {
      // Blok bir paragraf olabilir: kart sisip sayfayi kapatmasin diye
      // yalnizca eslesmenin bulundugu CUML.E gosterilir.
      let bas = yer;
      let son = yer + aranan.length;
      while (bas > 0 && !/[.!?…]/.test(metin[bas - 1])) bas -= 1;
      while (son < metin.length && !/[.!?…]/.test(metin[son])) son += 1;
      if (son < metin.length) son += 1;
      while (bas < son && /\s/.test(metin[bas])) bas += 1;
      while (son > bas && /\s/.test(metin[son - 1])) son -= 1;

      const oncesi = document.createTextNode(metin.slice(bas, yer));
      const isaret = document.createElement("mark");
      isaret.textContent = metin.slice(yer, yer + aranan.length);
      const sonrasi = document.createTextNode(metin.slice(yer + aranan.length, son));
      hedef.replaceChildren(oncesi, isaret, sonrasi);
      return;
    }
  }
  // Eslesme bulunamadi (sozluk karsiligi cumlede gecmiyor): blok metninin
  // basi kisaca gosterilir. Paragrafin tamami karti sisirip sayfayi
  // kapatmasin.
  const kisa = metin.length > 160 ? `${metin.slice(0, 157).trimEnd()}…` : metin;
  hedef.textContent = kisa;
}

/** Kart icerigi degisince konumu yeniden hesaplanir (satirlar eklenince). */
function kartYenidenYerlestir() {
  const kart = $("selCard");
  if (!kart || kart.hidden) return;
  const cerceve = secim.sonCerceve;
  if (cerceve) kartYerlestir(cerceve, secim.sonNokta || { x: cerceve.left, y: cerceve.bottom });
}

/** Secimi bitirir: metni cikarir, karti ve paneli doldurur. */
async function secimBitir(clientX, clientY) {
  if (!secim.aktif) return;
  const dokunmatikti = secim.dokunmatik;
  secim.aktif = false;
  secim.dokunmatik = false;
  $("dragRect").hidden = true;

  // Surukleme yoksa bu bir tiklama: kart kapanir, sayfa tiklama akisi calisir.
  if (!secim.surukledi) {
    if (secim.pageEl) secimKartiKapat();
    secimVurgusuTemizle();
    return;
  }

  const blocks = await secim.blokPromise;

  // Ceviri katmani gorunurken secim, gorunen metin uzerinde kurulur:
  // kullanici Turkce metni secer, kartta Ingilizcesi gosterilir.
  const aralik = ceviriAraligi(secim.basClient, { x: clientX, y: clientY });
  const ceviri = aralik ? ceviriSecimi(secim.pageEl, aralik, blocks) : null;
  if (ceviri && ceviri.text) {
    const ilkKutu = ceviriKutusu(aralik.startContainer);
    const index = ilkKutu ? Number(ilkKutu.dataset.index) : -1;
    kartDoldur(secim.pageEl, ceviri, { x: clientX, y: clientY }, index);
    if (dokunmatikti) navigator.vibrate?.(12);
    return;
  }

  if (!Array.isArray(blocks) || !blocks.length) {
    toast("Bu sayfada seçilecek metin yok (taranmış olabilir)", "warning");
    return;
  }

  const rect = normalizeRect(secim.bas, secim.son);
  const sonuc = selectionFromRect(blocks, rect);
  if (!sonuc.text) {
    secimKartiKapat();
    return;
  }

  secim.text = sonuc.text;
  secim.blockIndex = sonuc.blocks[0] ?? -1;

  $("selCardTitle").textContent = `${sonuc.text.split(/\s+/).length} kelime`;
  $("selCardSrc").textContent = sonuc.text;
  $("selCardSrc").dir = isRtl(settings.sourceLang) ? "rtl" : "auto";
  $("selCardDst").dir = isRtl(settings.targetLang) ? "rtl" : "auto";
  $("selCardSrcTag").textContent = settings.sourceLang === "auto" ? "AUTO" : settings.sourceLang.toUpperCase();
  $("selCardDstTag").textContent = settings.targetLang.toUpperCase();
  $("btnSelBlock").disabled = secim.blockIndex < 0;

  const ipucu = $("selCardHint");
  if (ipucu) ipucu.textContent = kabaIsaret() ? "Kapatmak için dokun" : "Esc kapat · sürükleyerek yeni seçim";

  secimVurgusuCiz(secim.pageEl, sonuc.segments);
  kartYerlestir(secimCercevesi(secim.pageEl, sonuc.segments), { x: clientX, y: clientY });

  // Panel de ayni secimi gostersin: kart kucuk, uzun ceviri panelde
  // okunur. Blok secimi (selectedBlock) degismez.
  secim.tiklamayiYut = true;
  const kelime = sonuc.text.split(/\s+/).length;
  $("blockHint").textContent = `Seçim · ${kelime} kelime`;
  $("blockOrig").textContent = sonuc.text;
  $("blockTrans").textContent = "Çevriliyor…";

  secimCevir(sonuc.text);
  if (dokunmatikti) navigator.vibrate?.(12);
}

const DOKUNMA_BEKLEME = 420;  // ms: uzun basma esigi
const DOKUNMA_TOLERANS = 10;  // px: bu kadar kayarsa kaydirma sayilir

function bindSelection() {
  const pages = $("pages");
  let zamanlayici = null;
  let bekleyen = null;   // { x, y, pageEl }

  const sayfaBul = (target) => (target instanceof Element ? target.closest(".page") : null);

  const zamanlayiciIptal = () => {
    if (zamanlayici !== null) clearTimeout(zamanlayici);
    zamanlayici = null;
  };

  // --- fare -----------------------------------------------------------
  pages.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    // Dokunmatikten uretilen fare olaylari: cift isleme olmasin.
    if (event.sourceCapabilities?.firesTouchEvents) return;
    const pageEl = sayfaBul(event.target);
    if (!pageEl) return;
    event.preventDefault();

    // Cift tik kelimeyi, uc tik cumleyi secer: metin secmenin en bilinen
    // yolu; surukleme gerektirmez.
    if (event.detail >= 2) {
      secim.aktif = false;
      secim.surukledi = false;
      tiklamaSecimi(pageEl, event.clientX, event.clientY, event.detail);
      return;
    }

    secimBasla(pageEl, event.clientX, event.clientY, false);
  });

  document.addEventListener("mousemove", (event) => {
    if (!secim.aktif || secim.dokunmatik) return;
    const dx = Math.abs(event.clientX - secim.basClient.x);
    const dy = Math.abs(event.clientY - secim.basClient.y);
    if (!secim.surukledi && dx + dy < 4) return;

    secim.surukledi = true;
    secim.son = sayfaNoktasi(event, secim.pageEl);
    secim.sonClient = { x: event.clientX, y: event.clientY };
    if (!secimVurgusuCanli()) surukmeKutusuCiz({ x: event.clientX, y: event.clientY });
  });

  document.addEventListener("mouseup", async (event) => {
    if (!secim.aktif || secim.dokunmatik) return;
    await secimBitir(event.clientX, event.clientY);
  });

  // --- dokunmatik -----------------------------------------------------
  // Parmakla kaydirma normal kaydirma olarak kalmali; secim icin uzun
  // basma sart. Aksi halde belgeyi kaydirmak imkansiz olurdu.
  pages.addEventListener("touchstart", (event) => {
    if (event.touches.length !== 1) return;
    const pageEl = sayfaBul(event.target);
    if (!pageEl) return;
    const t = event.touches[0];
    bekleyen = { x: t.clientX, y: t.clientY, pageEl };
    zamanlayiciIptal();
    zamanlayici = setTimeout(() => {
      zamanlayici = null;
      if (!bekleyen) return;
      secimBasla(bekleyen.pageEl, bekleyen.x, bekleyen.y, true);
      surukmeKutusuCiz({ x: bekleyen.x, y: bekleyen.y });
      navigator.vibrate?.(10);
    }, DOKUNMA_BEKLEME);
  }, { passive: true });

  pages.addEventListener("touchmove", (event) => {
    const t = event.touches[0];
    if (!t) return;

    if (secim.aktif && secim.dokunmatik) {
      // Secim kipinde kaydirma yok: hareket secime gider.
      event.preventDefault();
      secim.surukledi = true;
      secim.son = sayfaNoktasi(t, secim.pageEl);
      secim.sonClient = { x: t.clientX, y: t.clientY };
      if (!secimVurgusuCanli()) surukmeKutusuCiz({ x: t.clientX, y: t.clientY });
      return;
    }

    if (bekleyen) {
      const uzaklik = Math.abs(t.clientX - bekleyen.x) + Math.abs(t.clientY - bekleyen.y);
      if (uzaklik > DOKUNMA_TOLERANS) {
        zamanlayiciIptal();
        bekleyen = null;
      }
    }
  }, { passive: false });

  pages.addEventListener("touchend", async (event) => {
    zamanlayiciIptal();
    bekleyen = null;
    if (!(secim.aktif && secim.dokunmatik)) return;
    const t = event.changedTouches[0];
    await secimBitir(t ? t.clientX : 0, t ? t.clientY : 0);
  });

  pages.addEventListener("touchcancel", () => {
    zamanlayiciIptal();
    bekleyen = null;
    if (secim.aktif && secim.dokunmatik) {
      secim.aktif = false;
      secim.dokunmatik = false;
      $("dragRect").hidden = true;
    }
  });

  $("btnSelClose").addEventListener("click", secimKartiKapat);

  $("btnSelCopy").addEventListener("click", async () => {
    const metin = $("selCardDst").textContent || "";
    if (!metin) return;
    const ok = await copyText(metin);
    toast(ok ? "Çeviri kopyalandı" : "Kopyalanamadı", ok ? "success" : "error", 1600);
  });

  $("btnSelBlock").addEventListener("click", () => {
    if (secim.blockIndex < 0) return;
    const blocks = state.blocks.get(secim.pageIndex) || [];
    const block = blocks[secim.blockIndex];
    if (!block) return;
    selectBlock(secim.blockIndex, block);
  });

  // Kart sayfa icerigiyle birlikte kaymaz; kaydirinca kapatmak en az
  // yaniltici olan davranis.
  $("stage").addEventListener("scroll", () => {
    if (!$("selCard").hidden) secimKartiKapat();
  }, { passive: true });
}

/* --- Baslangic durumu -------------------------------------------------- */
// Baslangic degerleri DOMContentLoaded icinde kurulur (viewer ve palet
// hazir olduktan sonra). Modul govdesinde calistirmak, `viewer` henuz
// yokken updateZoomUI() cagirip hata veriyordu.

/* --- Arayuz dili ------------------------------------------------------- */
// Ilk DOMContentLoaded dinleyicisi tum dinamik parcalari kurar; bu ikincisi
// ondan sonra calisir, boylece tek seferde her sey cevrilir.
document.addEventListener("DOMContentLoaded", () => {
  dilBaslat();
});
