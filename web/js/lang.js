/**
 * Dil tablosu — masaüstü uygulamasindaki `config/constants.py` ile ayni
 * liste ve ayni sira. Sira onemli: secicide kullanicinin en sik
 * kullandigi diller ustte durur.
 */

export const LANGUAGES = Object.freeze([
  { code: "auto", name: "Otomatik" },
  { code: "tr", name: "Türkçe" },
  { code: "en", name: "İngilizce" },
  { code: "de", name: "Almanca" },
  { code: "fr", name: "Fransızca" },
  { code: "es", name: "İspanyolca" },
  { code: "it", name: "İtalyanca" },
  { code: "pt", name: "Portekizce" },
  { code: "ru", name: "Rusça" },
  { code: "uk", name: "Ukraynaca" },
  { code: "ar", name: "Arapça" },
  { code: "fa", name: "Farsça" },
  { code: "he", name: "İbranice" },
  { code: "el", name: "Yunanca" },
  { code: "hi", name: "Hintçe" },
  { code: "ja", name: "Japonca" },
  { code: "ko", name: "Korece" },
  { code: "zh-CN", name: "Çince (Basit)" },
  { code: "zh-TW", name: "Çince (Geleneksel)" },
  { code: "nl", name: "Felemenkçe" },
  { code: "pl", name: "Lehçe" },
  { code: "sv", name: "İsveççe" },
  { code: "cs", name: "Çekçe" },
  { code: "ro", name: "Romence" },
  { code: "hu", name: "Macarca" },
  { code: "id", name: "Endonezce" },
  { code: "vi", name: "Vietnamca" },
  { code: "th", name: "Tayca" },
]);

/** Sagdan sola yazilan diller; ceviri kutusuna `dir` vermek icin. */
export const RTL_LANGUAGES = Object.freeze(new Set(["ar", "fa", "he", "ur"]));

export function langName(code) {
  const found = LANGUAGES.find((item) => item.code === code);
  return found ? found.name : String(code || "").toUpperCase();
}

export function isRtl(code) {
  return RTL_LANGUAGES.has(String(code || "").split("-")[0]);
}

/** Kaynak secicide gorunen etiket: "en - İngilizce" */
export function langLabel(code) {
  return `${code} - ${langName(code)}`;
}

/** Ceviri servislerinin bekledigi kodu dondurur; "auto" aynen kalir. */
export function normalizeLangCode(code) {
  const value = String(code || "").trim();
  return value || "auto";
}
