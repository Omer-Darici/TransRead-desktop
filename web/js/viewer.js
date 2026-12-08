/**
 * Sürekli kaydırmalı sayfa görüntüleyici.
 *
 * Neden tek sayfa değil: web'de beklenen davranış dikey akış. Sayfalar
 * önce yer tutucu olarak kurulur (yükseklikleri bilinir), görünür alana
 * giren sayfa çizilir. Böylece 300 sayfalık bir belge bile anında açılır.
 */

const PAGE_GAP = 22;
const TOP_PAD = 24;
const RENDER_MARGIN = "900px 0px";

export class Viewer {
  constructor({ stage, container, onPageChange, onPageRendered, onPageClick }) {
    this.stage = stage;
    this.container = container;
    this.onPageChange = onPageChange || (() => {});
    this.onPageRendered = onPageRendered || (() => {});
    this.onPageClick = onPageClick || (() => {});

    this.pdf = null;
    this.scale = 1;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.entries = [];
    this.current = 0;

    this._rendered = new Map();   // index -> çizildiği ölçek
    this._queue = [];
    this._pumping = false;
    this._observer = null;
    this._scrollTick = null;

    this._onScroll = this._onScroll.bind(this);
    this.stage.addEventListener("scroll", this._onScroll, { passive: true });
    window.addEventListener("resize", () => this._debouncedResize());
    this._resizeTimer = null;
  }

  // ------------------------------------------------------------------
  clear() {
    this._observer?.disconnect();
    this._observer = null;
    this.entries = [];
    this._rendered.clear();
    this._queue = [];
    this.container.replaceChildren();
    this.pdf = null;
    this.current = 0;
  }

  async setDocument(pdf) {
    this.clear();
    this.pdf = pdf;
    this.current = 0;

    const fragment = document.createDocumentFragment();
    for (let i = 0; i < pdf.numPages; i += 1) {
      // Ölçü bilgisi asenkron; ilk turda A4 varsayımıyla yer tutulur.
      const el = document.createElement("div");
      el.className = "page";
      el.dataset.index = String(i);
      el.style.width = `${Math.round(595 * this.scale)}px`;
      el.style.height = `${Math.round(842 * this.scale)}px`;

      const placeholder = document.createElement("div");
      placeholder.className = "page__placeholder";
      placeholder.textContent = `Sayfa ${i + 1}`;
      el.appendChild(placeholder);

      el.addEventListener("click", (event) => {
        const target = event.target;
        if (target instanceof HTMLElement && target.classList.contains("tb")) return;
        this.onPageClick(i, event);
      });

      const entry = { index: i, el, width: 595, height: 842, rendering: false };
      this.entries.push(entry);
      fragment.appendChild(el);
    }
    this.container.appendChild(fragment);

    // Gerçek ölçüleri al ve yer tutucuları düzelt.
    await Promise.all(
      this.entries.map(async (entry) => {
        const size = await pdf.size(entry.index);
        entry.width = size.width;
        entry.height = size.height;
        this._applySize(entry);
      }),
    );

    this._observe();
    this.scrollToPage(0, false);
    this._emitPage(0);
  }

  _applySize(entry) {
    entry.el.style.width = `${Math.round(entry.width * this.scale)}px`;
    entry.el.style.height = `${Math.round(entry.height * this.scale)}px`;
    const canvas = entry.el.querySelector("canvas");
    if (canvas) {
      canvas.style.width = `${Math.round(entry.width * this.scale)}px`;
      canvas.style.height = `${Math.round(entry.height * this.scale)}px`;
    }
  }

  _observe() {
    this._observer?.disconnect();
    this._observer = new IntersectionObserver(
      (records) => {
        for (const record of records) {
          if (!record.isIntersecting) continue;
          const index = Number(record.target.dataset.index);
          if (Number.isFinite(index)) this._enqueue(index);
        }
      },
      { root: this.stage, rootMargin: RENDER_MARGIN, threshold: 0 },
    );
    for (const entry of this.entries) this._observer.observe(entry.el);
  }

  _enqueue(index) {
    if (this._rendered.get(index) === this.scale) return;
    if (this._queue.includes(index)) return;
    this._queue.push(index);
    this._pump();
  }

  async _pump() {
    if (this._pumping) return;
    this._pumping = true;
    try {
      while (this._queue.length > 0) {
        const index = this._queue.shift();
        await this._render(index);
      }
    } finally {
      this._pumping = false;
    }
  }

  async _render(index) {
    const entry = this.entries[index];
    if (!entry || !this.pdf) return;
    if (this._rendered.get(index) === this.scale) return;
    if (entry.rendering) return;

    entry.rendering = true;
    try {
      const canvas = document.createElement("canvas");
      await this.pdf.render(index, canvas, this.scale, this.dpr);
      if (!this.entries[index]) return;
      entry.el.replaceChildren(canvas);
      this._rendered.set(index, this.scale);
      this.onPageRendered(index, entry.el);
    } catch (error) {
      if (error && error.name === "RenderingCancelledException") return;
      console.warn("sayfa cizilemedi", index, error);
    } finally {
      entry.rendering = false;
    }
  }

  // ------------------------------------------------------------------
  async setScale(scale, { fit = false } = {}) {
    const next = Math.min(3, Math.max(0.5, Number(scale) || 1));
    if (Math.abs(next - this.scale) < 0.001 && !fit) return;
    this.scale = next;

    for (const entry of this.entries) {
      this._applySize(entry);
      this._rendered.delete(entry.index);
    }
    // Görünür sayfalar hemen yeniden çizilsin.
    this._queue = [];
    for (const entry of this.entries) {
      if (this._isNearViewport(entry.el)) this._queue.push(entry.index);
    }
    this._pump();
  }

  async fitWidth() {
    if (!this.pdf) return;
    const genislik = Math.max(...this.entries.map((e) => e.width), 595);
    const kullanilabilir = this.stage.clientWidth - 48;
    const scale = Math.max(0.5, Math.min(3, kullanilabilir / genislik));
    await this.setScale(scale, { fit: true });
  }

  _isNearViewport(el) {
    const stageRect = this.stage.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    return rect.bottom > stageRect.top - 900 && rect.top < stageRect.bottom + 900;
  }

  // ------------------------------------------------------------------
  scrollToPage(index, smooth = true) {
    const entry = this.entries[index];
    if (!entry) return;
    const top = Math.max(0, entry.el.offsetTop - TOP_PAD);
    this.stage.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
    this._emitPage(index);
  }

  _onScroll() {
    if (this._scrollTick) return;
    this._scrollTick = requestAnimationFrame(() => {
      this._scrollTick = null;
      const index = this._pageAtViewport();
      if (index !== this.current) {
        this.current = index;
        this._emitPage(index);
      }
    });
  }

  _pageAtViewport() {
    const anchor = this.stage.scrollTop + this.stage.clientHeight * 0.32;
    let son = 0;
    for (const entry of this.entries) {
      if (entry.el.offsetTop <= anchor) son = entry.index;
      else break;
    }
    return son;
  }

  _emitPage(index) {
    this.current = index;
    this.onPageChange(index);
  }

  _debouncedResize() {
    if (this._resizeTimer) clearTimeout(this._resizeTimer);
    this._resizeTimer = setTimeout(() => {
      // Genişlik değişince "sığdır" kullanıcının seçimi değilse ölçek korunur;
      // yalnızca tuval yeniden çizilir.
      this._queue = [];
      for (const entry of this.entries) {
        if (this._isNearViewport(entry.el)) this._queue.push(entry.index);
      }
      this._pump();
    }, 180);
  }

  /** Sayfa çizildikten sonra katmanların yeniden uygulanması için. */
  invalidate(index) {
    if (index == null) {
      this._rendered.clear();
      return;
    }
    this._rendered.delete(index);
    this._enqueue(index);
  }

  get pageGap() {
    return PAGE_GAP;
  }
}
