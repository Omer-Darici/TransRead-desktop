/**
 * PDF.js sarmalayicisi.
 *
 * PDF.js tembel yuklenir (dinamik `import`): ilk acilis yalnizca arayuzu
 * indirir, ~1.7 MB'lik motor kullanici dosya actiginda gelir. Bu, ilk
 * boyamanin (LCP) ve sayfa agirliginin dogrudan iyilesmesi demektir.
 */

import { buildBlocks } from "./blocks.js";

const CMAP_URL = new URL("../vendor/cmaps/", import.meta.url).href;
const FONT_URL = new URL("../vendor/standard_fonts/", import.meta.url).href;

let libPromise = null;

export function preloadEngine() {
  if (!libPromise) {
    libPromise = import("../vendor/pdf.min.mjs").then((mod) => {
      const lib = mod.default && mod.default.getDocument ? mod.default : mod;
      const worker = new URL("../vendor/pdf.worker.min.mjs", import.meta.url);
      lib.GlobalWorkerOptions.workerSrc = worker.href;
      return lib;
    });
  }
  return libPromise;
}

export function isPdfFile(file) {
  if (!file) return false;
  const name = (file.name || "").toLowerCase();
  return file.type === "application/pdf" || name.endsWith(".pdf");
}

export async function loadPdfFromArrayBuffer(buffer) {
  const lib = await preloadEngine();
  const task = lib.getDocument({
    data: new Uint8Array(buffer),
    cMapUrl: CMAP_URL,
    cMapPacked: true,
    standardFontDataUrl: FONT_URL,
    isEvalSupported: false,
  });
  const doc = await task.promise;
  return new PdfDocument(doc);
}

export class PdfDocument {
  constructor(doc) {
    this.doc = doc;
    this.numPages = doc.numPages;
    this._pages = new Map();
    this._blocks = new Map();
    this._text = new Map();
    this._sizes = new Map();
  }

  async page(index) {
    if (this._pages.has(index)) return this._pages.get(index);
    const promise = this.doc.getPage(index + 1);
    this._pages.set(index, promise);
    return promise;
  }

  /** Olcek 1'de sayfa olcusu (CSS pikseli). */
  async size(index) {
    if (this._sizes.has(index)) return this._sizes.get(index);
    const page = await this.page(index);
    const viewport = page.getViewport({ scale: 1 });
    const size = { width: viewport.width, height: viewport.height };
    this._sizes.set(index, size);
    return size;
  }

  async blocks(index) {
    if (this._blocks.has(index)) return this._blocks.get(index);
    const page = await this.page(index);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const blocks = buildBlocks(content.items, viewport.transform);
    this._blocks.set(index, blocks);
    return blocks;
  }

  /** Arama icin duz metin (sayfa basina bir kez cikarilir). */
  async text(index) {
    if (this._text.has(index)) return this._text.get(index);
    const page = await this.page(index);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => (item && item.str ? item.str : ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    this._text.set(index, text);
    return text;
  }

  /**
   * Sayfayi tuvale cizer.
   * `dpr` ile retina ekranlarda keskin cizim yapilir; CSS olcusu mantiksal
   * pikselde kalir, boylece yerlesim hesabi bozulmaz.
   */
  async render(index, canvas, scale, dpr = 1) {
    const page = await this.page(index);
    const viewport = page.getViewport({ scale });
    const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });

    canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
    canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;

    const transform = dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null;
    await page.render({ canvasContext: context, viewport, transform }).promise;

    return { width: viewport.width, height: viewport.height };
  }

  async destroy() {
    try {
      await this.doc.destroy();
    } catch {
      /* yoksay */
    }
    this._pages.clear();
    this._blocks.clear();
    this._text.clear();
    this._sizes.clear();
  }
}
