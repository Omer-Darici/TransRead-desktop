/**
 * Belge ici arama.
 *
 * PDF.js metni parca parca verir; her parcacigin konumu bilinir. Eslesme
 * parcacik icinde bulunur ve yatay konumu karakter oraniyla kestirilir.
 * Tam font olcumu yapmak her eslesme icin ayri bir metin olcumu demek
 * olurdu; kutu icin bu kestirim yeterli.
 */

import { fromPdfItems } from "./blocks.js";

/** Turkce farkindalikli, uzunlugu KORUYAN katlama (indeks eslesmesi icin). */
export function foldChar(ch) {
  if (ch === "İ" || ch === "I" || ch === "ı") return "i";
  const lower = ch.toLowerCase();
  const stripped = lower.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return stripped.length === 1 ? stripped : lower;
}

export function foldKeepLength(text) {
  let out = "";
  for (const ch of String(text || "")) out += foldChar(ch);
  return out;
}

export class Searcher {
  constructor(pdf) {
    this.pdf = pdf;
    this._items = new Map();
  }

  clear() {
    this._items.clear();
  }

  async _itemsFor(index) {
    if (this._items.has(index)) return this._items.get(index);
    const page = await this.pdf.page(index);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items = fromPdfItems(content.items, viewport.transform);
    this._items.set(index, items);
    return items;
  }

  /**
   * @returns {Promise<{hits: Array, truncated: boolean, pages: number}>}
   */
  async search(query, { signal = null, onProgress = () => {}, limit = 500 } = {}) {
    const needle = foldKeepLength(String(query || "").trim());
    if (needle.length < 2) return { hits: [], truncated: false, pages: 0 };

    const hits = [];
    let truncated = false;
    const total = this.pdf.numPages;

    for (let index = 0; index < total; index += 1) {
      if (signal && signal.aborted) break;
      const items = await this._itemsFor(index);

      for (const item of items) {
        const haystack = foldKeepLength(item.text);
        let from = 0;
        for (;;) {
          const at = haystack.indexOf(needle, from);
          if (at < 0) break;
          const ratio0 = at / item.text.length;
          const ratio1 = (at + needle.length) / item.text.length;
          const x0 = item.x + item.w * ratio0;
          const x1 = item.x + item.w * ratio1;
          hits.push({
            page: index,
            x0,
            y0: item.y,
            x1: Math.max(x0 + 2, x1),
            y1: item.y + item.h,
          });
          from = at + needle.length;
          if (hits.length >= limit) {
            truncated = true;
            break;
          }
        }
        if (truncated) break;
      }

      onProgress(index + 1, total, hits.length);
      if (truncated) break;
      // Uzun belgelerde arayuzu kilitlememek icin nefes al.
      if (index % 4 === 3) await new Promise((resolve) => setTimeout(resolve, 0));
    }

    return { hits, truncated, pages: total };
  }
}
