/**
 * Ceviri katmani ve arama vurgulari.
 *
 * Ceviri kutusu, orijinal metnin kapladigi alana tam oturur; arka plan
 * rengi sayfadan ORNEKLENIR (madalya, renkli kutu, tablo dolgusu olan
 * belgelerde beyazla kaplamak tasarimi bozar). Punto kutuya gore kuculur.
 */

import { isRtl } from "./lang.js";

const MIN_FONT = 5;
const PAD = 1;

/** Arka plan parlakligina gore okunabilir metin rengi. */
export function pickTextColor(r, g, b) {
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.55 ? "#14161a" : "#f2f2f4";
}

/** Canvas'tan tek piksel ornekler; hata olursa beyaz kabul edilir. */
function sampleBackground(canvas, x, y, w, h, dpr) {
  if (!canvas) return { r: 255, g: 255, b: 255 };
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return { r: 255, g: 255, b: 255 };

  const px = Math.max(0, Math.min(canvas.width - 1, Math.floor((x - 4) * dpr)));
  const py = Math.max(0, Math.min(canvas.height - 1, Math.floor((y + h / 2) * dpr)));
  try {
    const data = context.getImageData(px, py, 1, 1).data;
    return { r: data[0], g: data[1], b: data[2] };
  } catch {
    return { r: 255, g: 255, b: 255 };
  }
}

/** Metni kutuya sigdiran en buyuk puntoyu ikili aramayla bulur.
 *
 * `boxW`/`boxH` KENARLIK kutusu olculeridir (padding dahil): `scrollWidth`
 * ve `scrollHeight` hicbir zaman `clientWidth`/`clientHeight`'in altina
 * inmez, bu yuzden padding'i duserek karsilastirmak olcuyu tutarsiz kilar.
 */
export function fitFontSize(el, boxW, boxH, startSize) {
  const hiLimit = Math.max(MIN_FONT, Math.min(startSize, boxH));
  let lo = MIN_FONT;
  let hi = hiLimit;
  let best = MIN_FONT;

  el.style.fontSize = `${hi}px`;
  if (el.scrollHeight <= boxH + 0.5 && el.scrollWidth <= boxW + 0.5) return hi;

  for (let step = 0; step < 8 && hi - lo > 0.4; step += 1) {
    const mid = (lo + hi) / 2;
    el.style.fontSize = `${mid}px`;
    if (el.scrollHeight <= boxH + 0.5 && el.scrollWidth <= boxW + 0.5) {
      best = mid;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  el.style.fontSize = `${best}px`;
  return best;
}

export function clearOverlay(pageEl) {
  pageEl.querySelectorAll(".tb").forEach((node) => node.remove());
}

export function clearHits(pageEl) {
  pageEl.querySelectorAll(".hit").forEach((node) => node.remove());
}

/**
 * @param {HTMLElement} pageEl
 * @param {object} opts
 * @param {Array} opts.blocks
 * @param {string[]|null} opts.translations  blok sirasina gore ceviriler
 * @param {number} opts.scale
 * @param {string} opts.fontFamily
 * @param {string} opts.mode  "overlay" | "side" | "original"
 * @param {number} opts.selected  secili blok indeksi (-1 yok)
 * @param {Set<number>} [opts.failed]
 * @param {string} [opts.targetLang]
 * @param {(index:number)=>void} [opts.onSelect]
 */
export function renderOverlay(pageEl, opts) {
  clearOverlay(pageEl);
  const {
    blocks = [],
    translations = null,
    scale = 1,
    fontFamily = "Segoe UI",
    mode = "overlay",
    selected = -1,
    failed = null,
    targetLang = "tr",
    onSelect = null,
  } = opts;

  if (mode === "original" || !translations || blocks.length === 0) return;

  const canvas = pageEl.querySelector("canvas");
  const dpr = canvas ? canvas.width / Math.max(1, pageEl.clientWidth) : 1;
  const rtl = isRtl(targetLang);

  /* Bir blok kutusu `taban cizgisi + 0.18em`'de bitiyor; oysa g/y/p
   * kuyruklari ~0.22em'e iniyor. Cok satirli paragraflarda bu fark,
   * kutunun hemen altinda orijinal Ingilizce metnin kuyruk uclarinin
   * gorunmesine yol aciyordu (ekran goruntusunde "tire" gibi duruyor).
   * Kutuya kucuk bir tasma payi verilir; pay, alttaki blokla araya
   * girmeyecek sekilde kisilir. */
  const clearanceBelow = (index) => {
    const b = blocks[index];
    let best = Infinity;
    for (let j = 0; j < blocks.length; j += 1) {
      if (j === index) continue;
      const other = blocks[j];
      if (other.x1 <= b.x0 + 1 || other.x0 >= b.x1 - 1) continue;
      const gap = other.y0 - b.y1;
      if (gap < -0.5) continue;
      if (gap < best) best = gap;
    }
    return best;
  };

  /* `item.width` murekkep genisligini birkac piksel eksik verebiliyor:
   * satir sonundaki nokta kutunun disinda kaliyordu. Kutuya 1.5 px'lik
   * yatay pay verilir — ama yalnizca o tarafta baska bir blok yoksa,
   * yoksa tablo cizgisi veya ikinci sutun yanlislikla ortulur. */
  const EDGE_BLEED = 1.5;
  const horizontalRoom = (index, side) => {
    const b = blocks[index];
    let best = Infinity;
    for (let j = 0; j < blocks.length; j += 1) {
      if (j === index) continue;
      const other = blocks[j];
      if (other.y1 <= b.y0 + 0.5 || other.y0 >= b.y1 - 0.5) continue;
      const gap = side === "right" ? other.x0 - b.x1 : b.x0 - other.x1;
      if (gap < -0.5) continue;
      if (gap < best) best = gap;
    }
    return best;
  };

  blocks.forEach((block, index) => {
    const text = translations[index];
    if (!text || !text.trim()) return;
    if (block.x1 - block.x0 < 2 || block.y1 - block.y0 < 2) return;

    // Sol kenara pay verilmez: satir basi zaten kalemin konumunda basliyor ve
    // secim suruklemesi kutunun 2 px solundan basliyor.
    const rightBleed = Math.min(EDGE_BLEED, Math.max(0, horizontalRoom(index, "right") - 0.5));
    const left = block.x0 * scale;
    const top = block.y0 * scale;
    const width = (block.x1 - block.x0 + rightBleed) * scale;
    const rawHeight = (block.y1 - block.y0) * scale;
    const fontPx = block.fontSize * scale;
    // Tek satirlik bloklarin (basliklar, kisa etiketler) kutusu punto kadar
    // bile yuksek degil. Kutuya satir yuksekligi kadar pay vermezsek yazi
    // okunamayacak kadar kucultuluyordu.
    const singleLine = rawHeight < fontPx * 1.5;
    const pad = singleLine ? fontPx * 0.12 : 0;
    const bleed = Math.min(fontPx * 0.2, Math.max(0, clearanceBelow(index) - 0.5));
    const height = rawHeight + Math.max(pad, bleed);

    const el = document.createElement("div");
    el.className = "tb";
    el.dataset.index = String(index);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.width = `${width}px`;
    el.style.height = `${height}px`;
    el.style.padding = `${PAD}px`;
    if (singleLine) el.style.lineHeight = "1.1";
    el.style.fontFamily = fontFamily;
    el.style.boxSizing = "border-box";
    el.dir = rtl ? "rtl" : "ltr";
    el.textContent = text;

    // Ornekleme, tuvalin KENDI koordinat uzayinda yapilmali: blok
    // koordinatlari olcek 1'de tanimli, tuval ise `scale` ile cizilmis.
    // Olceklemeden orneklemek %100 disindaki her yaklastirmada (ve mobilde
    // %57'de) yanlis pikseli okuyordu — renkli belgelerde kutuya sayfada
    // olmayan bir renk geliyordu.
    const bg = sampleBackground(
      canvas,
      left,
      top,
      width,
      (block.y1 - block.y0) * scale,
      dpr
    );
    el.style.background = `rgb(${bg.r}, ${bg.g}, ${bg.b})`;
    el.style.color = pickTextColor(bg.r, bg.g, bg.b);

    if (failed && failed.has(index)) el.classList.add("tb--failed");
    if (index === selected) el.classList.add("tb--sel");

    if (onSelect) {
      el.addEventListener("click", (event) => {
        event.stopPropagation();
        onSelect(index);
      });
    }

    pageEl.appendChild(el);
    // Punto ancak eleman belgeye girdikten sonra olculebilir; bu yuzden
    // kutu once eklenir, sonra sigdirilir.
    fitFontSize(el, width, height, block.fontSize * scale * 1.06);
  });
}

/** Secili blogu yeniden cizmeden isaretler. */
export function setSelectedBlock(pageEl, index) {
  pageEl.querySelectorAll(".tb").forEach((node) => {
    node.classList.toggle("tb--sel", Number(node.dataset.index) === index);
  });
}

/**
 * Arama eslesmelerini isaretler. Web'de gercek alfa var: `mix-blend-mode`
 * ile metin vurgunun altindan okunmaya devam eder.
 */
export function renderHits(pageEl, hits, activeIndex, scale) {
  clearHits(pageEl);
  if (!hits || hits.length === 0) return;

  const fragment = document.createDocumentFragment();
  hits.forEach((hit, index) => {
    const el = document.createElement("div");
    const tur = hit.ceviri ? " hit--tr" : "";
    el.className = index === activeIndex ? `hit hit--active${tur}` : `hit${tur}`;
    el.style.left = `${hit.x0 * scale}px`;
    el.style.top = `${hit.y0 * scale}px`;
    el.style.width = `${Math.max(2, (hit.x1 - hit.x0) * scale)}px`;
    el.style.height = `${Math.max(2, (hit.y1 - hit.y0) * scale)}px`;
    fragment.appendChild(el);
  });
  pageEl.appendChild(fragment);
}
