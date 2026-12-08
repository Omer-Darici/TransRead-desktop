/**
 * Arayüz dili.
 *
 * Anahtar = Türkçe metnin kendisi, değer = İngilizcesi. Böylece HTML'e
 * `data-i18n` niteliği serpmek gerekmiyor: modül DOM'u gezip tanıdığı metni
 * değiştiriyor, tanımadığını olduğu gibi bırakıyor. Dinamik üretilen metin
 * (bildirimler, panel) için `t()` var.
 *
 * Ana dil Türkçe: dil seçilmezse hiçbir şey değişmez.
 */

const EN = {
  /* --- belge ------------------------------------------------------- */
  "TransRead — PDF çevirici: PDF'i tarayıcıda Türkçeye çevir":
    "TransRead — PDF translator: translate a PDF in your browser",
  "İçeriğe geç": "Skip to content",
  "PDF çevirici — belgeleri tarayıcıda çevirin": "PDF translator — translate documents in your browser",
  "TransRead bir PDF'i açar, metni paragraf paragraf çevirir ve çeviriyi orijinal metnin tam üzerine yerleştirir. Sayfa düzeni, resimler ve tablolar yerinde kalır; siz belgeyi kendi dilinizde okursunuz.":
    "TransRead opens a PDF, translates it paragraph by paragraph and places the translation right on top of the original text. Layout, images and tables stay in place; you read the document in your own language.",
  "Kurulum yok · Dosya cihazınızdan çıkmaz · Ücretsiz":
    "No install · Your file never leaves your device · Free",

  /* --- üst çubuk --------------------------------------------------- */
  "Dosya aç": "Open file",
  "Belgeyi kapat": "Close document",
  "Son dosyalar": "Recent files",
  "Dil ve çeviri": "Language and translation",
  "Kaynak": "Source",
  "Hedef": "Target",
  "Sayfa değişince çevir": "Translate on page change",
  "Çevir": "Translate",
  "Tümünü çevir": "Translate all",
  "İptal": "Cancel",
  "Sayfa": "Page",
  "Git": "Go",

  /* --- görünüm ----------------------------------------------------- */
  "Görünüm": "View",
  "Üzerine": "Overlay",
  "Yan panel": "Side panel",
  "Orijinal": "Original",
  "Yakınlaştırma": "Zoom",
  "Sığdır": "Fit",
  "Ekran metni fontu": "Overlay font",
  "Dışa aktar": "Export",
  "Metni indir (.txt)": "Download text (.txt)",
  "İki dilli indir (.html)": "Download bilingual (.html)",
  "PDF olarak kaydet": "Save as PDF",

  /* --- karşılama --------------------------------------------------- */
  "PDF seç": "Choose a PDF",
  "Örnek belgeyle dene": "Try the sample document",
  "veya dosyayı buraya bırakın ·": "or drop the file here ·",
  "Sayfanın üzerine yerleşir": "It sits on the page",
  "Çeviri, orijinal metnin kutusuna oturur; punto kutuya göre küçülür. Okuma sırası ve sayfa düzeni bozulmaz.":
    "The translation fits the original text box and the type size shrinks to match. Reading order and layout stay intact.",
  "İki dilli okuma": "Bilingual reading",
  "Yan panel görünümünde özgün metin ile çeviri yan yana gelir; tek tıkla karşılaştırın.":
    "In side-panel view the original and the translation sit side by side; compare with one click.",
  "Belgede arama": "Search the document",
  "Ctrl+F ile tüm belgede arayın; eşleşmeler sayfada işaretlenir, Enter ile gezinirsiniz.":
    "Press Ctrl+F to search the whole document; matches are marked on the page and Enter walks through them.",

  /* --- SSS --------------------------------------------------------- */
  "Sık sorulan sorular": "Frequently asked questions",
  "PDF dosyam sunucuya yükleniyor mu?": "Is my PDF uploaded to a server?",
  "Hayır. PDF tarayıcıda açılır ve sayfalar cihazınızda işlenir. Yalnızca çevrilecek metin parçaları, seçtiğiniz çeviri servisine gönderilir.":
    "No. The PDF opens in the browser and pages are processed on your device. Only the text to be translated is sent to the service you choose.",
  "Hangi diller destekleniyor?": "Which languages are supported?",
  "Türkçe, İngilizce, Almanca, Fransızca, İspanyolca, İtalyanca, Portekizce, Rusça, Ukraynaca, Arapça, Farsça, İbranice, Yunanca, Hintçe, Japonca, Korece, Basitleştirilmiş ve Geleneksel Çince, Felemenkçe, Lehçe, İsveççe, Çekçe, Romence, Macarca, Endonezce, Vietnamca ve Tayca — toplam 28 dil.":
    "Turkish, English, German, French, Spanish, Italian, Portuguese, Russian, Ukrainian, Arabic, Persian, Hebrew, Greek, Hindi, Japanese, Korean, Simplified and Traditional Chinese, Dutch, Polish, Swedish, Czech, Romanian, Hungarian, Indonesian, Vietnamese and Thai — 28 languages in total.",
  "Taranmış (görüntü) PDF'ler çevrilir mi?": "Are scanned (image) PDFs translated?",
  "Hayır. Uygulama belgedeki metin katmanını okur. Taranmış belgelerde metin katmanı yoksa çevrilecek içerik bulunamaz; önce OCR uygulanmış bir PDF gerekir.":
    "No. The app reads the document's text layer. Scanned documents have none, so there is nothing to translate; a PDF with OCR applied is required.",
  "Çeviri için API anahtarı gerekiyor mu?": "Do I need an API key to translate?",
  "Varsayılan modda hayır. Otomatik mod ücretsiz Google uç noktasını dener, yanıt vermezse MyMemory'ye geçer. Kendi LibreTranslate veya özel API sunucunuzu da bağlayabilirsiniz.":
    "Not in the default mode. Automatic mode tries the free Google endpoint and falls back to MyMemory. You can also connect your own LibreTranslate or custom API server.",
  "Çeviriler nerede saklanıyor?": "Where are translations stored?",
  "Yalnızca tarayıcınızın IndexedDB deposunda önbelleklenir; hesap açmanız gerekmez. Ayarlardan tek tuşla temizleyebilirsiniz.":
    "Only in your browser's IndexedDB cache; no account required. You can clear it with one button in settings.",

  /* --- seçim / panel ----------------------------------------------- */
  "Seçim": "Selection",
  "Paragrafı aç": "Expand paragraph",
  "Esc kapat · sürükleyerek yeni seçim": "Esc to close · drag to select again",
  "Çeviri paneli": "Translation panel",
  "Metni fareyle sürükleyerek seç": "Drag over the text to select",
  "Burada ne göreceksiniz?": "What will you see here?",
  "Belgeyi açtığınızda seçtiğiniz metin ve çevirisi bu panelde yan yana gelir; alttaki kutuda sayfanın tamamının çevirisi birikir.":
    "When you open a document, your selection and its translation appear side by side here; the box below collects the translation of the whole page.",
  "Özgün metin": "Original text",
  "Kopyala": "Copy",
  "Çeviri": "Translation",
  "Tüm sayfanın çevirisi": "Translation of the whole page",
  "Hazır": "Ready",
  "Otomatik → Türkçe": "Auto → Turkish",

  /* --- ayarlar ----------------------------------------------------- */
  "Ayarlar": "Settings",
  "Çeviri servisi": "Translation service",
  "Sağlayıcı": "Provider",
  "Otomatik (Google → MyMemory)": "Automatic (Google → MyMemory)",
  "Google Translate (ücretsiz uç nokta)": "Google Translate (free endpoint)",
  "LibreTranslate (kendi sunucunuz)": "LibreTranslate (your own server)",
  "Özel API (kendi arka ucunuz)": "Custom API (your own backend)",
  "Otomatik mod önce Google'ı dener, olmazsa MyMemory'ye düşer. Anahtar gerekmez.":
    "Automatic mode tries Google first, then falls back to MyMemory. No key needed.",
  "Uç nokta (URL)": "Endpoint (URL)",
  "API anahtarı (isteğe bağlı)": "API key (optional)",
  "Tema": "Theme",
  "Hareketi azalt": "Reduce motion",
  "Çeviride yan paneli aç": "Open the side panel while translating",
  "Önbellek": "Cache",
  "Çeviri önbelleğini temizle": "Clear translation cache",
  "Sıfırla": "Reset",
  "Varsayılanlara dön": "Restore defaults",
  "Değişiklikler otomatik kaydedilir": "Changes are saved automatically",
  "Kapat": "Close",
  "Klavye kısayolları": "Keyboard shortcuts",

  /* --- nitelikler -------------------------------------------------- */
  "Ayarları göster": "Show settings",
  "Çeviri ayarlarını göster": "Show translation settings",
  "TransRead logosu": "TransRead logo",
  "Araçlar": "Tools",
  "Belgede ara (Ctrl+F)": "Search in document (Ctrl+F)",
  "Belgede ara": "Search in document",
  "Komut paleti (Ctrl+K)": "Command palette (Ctrl+K)",
  "Komut paleti": "Command palette",
  "Çeviri panelini göster": "Show the translation panel",
  "Odak modu (F9)": "Focus mode (F9)",
  "Odak modu": "Focus mode",
  "Tema (Ctrl+Shift+L)": "Theme (Ctrl+Shift+L)",
  "Tema değiştir": "Change theme",
  "Çeviri ayarları": "Translation settings",
  "Dilleri değiştir": "Swap languages",
  "Belgedeki tüm sayfaları baştan sona, sayfa sırasına göre çevir (Ctrl+Shift+T)":
    "Translate every page of the document in order (Ctrl+Shift+T)",
  "Önceki sayfa": "Previous page",
  "Sonraki sayfa": "Next page",
  "Sayfa no…": "Page number…",
  "Sayfa numarası": "Page number",
  "Görünüm modu": "View mode",
  "Örnek bir belgeyi açıp hemen çevir": "Open a sample document and translate it",
  "Belgede ara…": "Search in document…",
  "Önceki eşleşme": "Previous match",
  "Sonraki eşleşme": "Next match",
  "Kapat (Esc)": "Close (Esc)",
  "Çeviriyi kopyala": "Copy the translation",
  "Paneli kapat": "Close the panel",
  "Yakınlaştırmayı sıfırla": "Reset zoom",
  "Komut ara…": "Search commands…",
  "Siyah": "Black",
  "Gece": "Midnight",
  "Grafit": "Graphite",
  "Açık": "Light",
  "Yüksek kontrast": "High contrast",
  "Dil": "Language",
  "Arayüz dili": "Interface language",
};

const DIL_ANAHTARI = "pdftr.lang";
const NITELIKLER = ["title", "aria-label", "placeholder", "alt"];
const ATLANAN = new Set(["SCRIPT", "STYLE", "CODE", "PRE", "TEXTAREA", "TITLE"]);

let dil = "tr";
const metinYedek = new WeakMap();
const nitelikYedek = new WeakMap();

/** Sözlükte varsa İngilizcesini, yoksa metni olduğu gibi döndürür. */
export function t(metin) {
  if (dil !== "en" || typeof metin !== "string") return metin;
  return EN[metin.trim()] ?? metin;
}

export function aktifDil() {
  return dil;
}

export function dilAyarla(yeni) {
  dil = yeni === "en" ? "en" : "tr";
  try {
    localStorage.setItem(DIL_ANAHTARI, dil);
  } catch {
    /* gizli mod: dil yalnızca bu oturumda geçerli */
  }
  document.documentElement.lang = dil;
  uygula();
  document.dispatchEvent(new CustomEvent("dildegisti", { detail: { dil } }));
}

/** Ağaçtaki tanıdık metinleri ve nitelikleri seçili dile çevirir. */
export function uygula(kok = document.body) {
  if (!kok) return;

  const gezici = document.createTreeWalker(kok, NodeFilter.SHOW_TEXT);
  let dugum = gezici.nextNode();
  while (dugum) {
    const ebeveyn = dugum.parentElement;
    const atla =
      !ebeveyn || ATLANAN.has(ebeveyn.tagName) || ebeveyn.closest("[data-dil-skip]");
    if (!atla) {
      if (!metinYedek.has(dugum)) metinYedek.set(dugum, dugum.nodeValue);
      const ozgun = metinYedek.get(dugum);
      const kirpilmis = ozgun.trim();
      if (kirpilmis) {
        // HTML'deki satir sonlari tek bosluga indirilir; sozluk anahtarlari
        // tek satir yazildigi icin aksi halde eslesmiyor.
        const ceviri = dil === "en" ? EN[kirpilmis.replace(/\s+/g, " ")] : null;
        const yeni = ceviri ? ozgun.replace(kirpilmis, ceviri) : ozgun;
        if (dugum.nodeValue !== yeni) dugum.nodeValue = yeni;
      }
    }
    dugum = gezici.nextNode();
  }

  for (const el of kok.querySelectorAll("[title],[aria-label],[placeholder],[alt]")) {
    let kayit = nitelikYedek.get(el);
    if (!kayit) {
      kayit = {};
      for (const ad of NITELIKLER) {
        const deger = el.getAttribute(ad);
        if (deger) kayit[ad] = deger;
      }
      nitelikYedek.set(el, kayit);
    }
    for (const [ad, ozgun] of Object.entries(kayit)) {
      const ceviri = dil === "en" ? EN[ozgun.trim()] : null;
      const yeni = ceviri ?? ozgun;
      if (el.getAttribute(ad) !== yeni) el.setAttribute(ad, yeni);
    }
  }
}

/** Kayıtlı dili uygular ve üst çubuktaki düğmeyi bağlar. */
export function dilBaslat() {
  try {
    const kayitli = localStorage.getItem(DIL_ANAHTARI);
    if (kayitli === "en") dil = "en";
  } catch {
    /* localStorage yok */
  }

  if (dil === "en") {
    document.documentElement.lang = "en";
    uygula();
  }

  const dugme = document.getElementById("btnLang");
  if (dugme) {
    const etiket = document.getElementById("langLabel");
    const tazele = () => {
      if (etiket) etiket.textContent = dil === "en" ? "TR" : "EN";
      dugme.setAttribute("title", dil === "en" ? "Türkçeye geç" : "Switch to English");
      dugme.setAttribute("aria-label", dil === "en" ? "Türkçeye geç" : "Switch to English");
    };
    tazele();
    dugme.addEventListener("click", () => {
      dilAyarla(dil === "en" ? "tr" : "en");
      tazele();
    });
  }

  return dil;
}
