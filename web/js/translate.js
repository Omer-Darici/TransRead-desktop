/**
 * Ceviri katmani.
 *
 * Tarayicidan dogrudan calisir: PDF sunucuya gitmez, yalnizca cevrilecek
 * metin parcalari secilen servise gonderilir.
 *
 * Saglayicilar:
 *   google    — translate.googleapis.com (ucretsiz uc nokta, CORS acik)
 *   mymemory  — api.mymemory.translated.net (ucretsiz, "auto" kaynagi yok)
 *   libre     — kendi LibreTranslate sunucunuz
 *   custom    — kendi arka ucunuz: POST {texts, source, target}
 *
 * Toplu istek: Google tek istekte "\n" ile ayrilmis metinleri kabul eder ve
 * satir sayisini korur (olculdu). Sayi tutmazsa o grup tek tek yeniden
 * denenir; boylece bozuk bir birlesme tum sayfayi dusurmez.
 */

export const PROVIDERS = Object.freeze({
  auto: { label: "Otomatik", chain: ["google", "mymemory"], batchChars: 1400 },
  google: { label: "Google Translate", chain: ["google"], batchChars: 1400 },
  mymemory: { label: "MyMemory", chain: ["mymemory"], batchChars: 450 },
  libre: { label: "LibreTranslate", chain: ["libre"], batchChars: 450 },
  custom: { label: "Özel API", chain: ["custom"], batchChars: 4000 },
});

const GOOGLE_URL = "https://translate.googleapis.com/translate_a/single";
const MYMEMORY_URL = "https://api.mymemory.translated.net/get";

export function providerInfo(id) {
  return PROVIDERS[id] || PROVIDERS.auto;
}

/**
 * Denenecek saglayici sirasi. MyMemory "auto" kaynak dilini kabul etmiyor
 * ("'AUTO' IS AN INVALID SOURCE LANGUAGE"), bu yuzden otomatik algilamada
 * zincirden cikarilir.
 */
export function resolveChain(providerId, source) {
  const chain = [...providerInfo(providerId).chain];
  if (!source || source === "auto") {
    return chain.filter((id) => id !== "mymemory");
  }
  return chain;
}

export function encodedLength(text) {
  return encodeURIComponent(String(text || "")).length;
}

/**
 * Metinleri, saglayicinin istek sinirina gore indeks gruplarina boler.
 * `lenFn` ile olcu birimi degistirilebilir (Google icin URL-kodlanmis boy).
 */
export function chunkIndices(texts, maxChars, lenFn = (s) => String(s || "").length) {
  const chunks = [];
  let current = [];
  let size = 0;

  for (let i = 0; i < texts.length; i += 1) {
    const len = lenFn(texts[i]) + 1;
    if (current.length > 0 && size + len > maxChars) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(i);
    size += len;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/**
 * Birlestirilmis cevabi satirlara geri boler.
 * Satir sayisi tutmuyorsa `null` doner: cagiran taraf tek tek denemeye duser.
 */
export function splitBatch(joined, count) {
  if (count <= 1) {
    const tek = String(joined || "").trim();
    return tek ? [tek] : null;
  }
  const parts = String(joined || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return parts.length === count ? parts : null;
}

export function buildGoogleUrl({ q, source = "auto", target = "tr" }) {
  const params = new URLSearchParams({
    client: "gtx",
    sl: source || "auto",
    tl: target || "tr",
    dt: "t",
    q: String(q || ""),
  });
  return `${GOOGLE_URL}?${params.toString()}`;
}

export function parseGoogle(json) {
  const segments = json && json[0];
  if (!Array.isArray(segments)) return "";
  return segments
    .map((segment) => (Array.isArray(segment) ? segment[0] || "" : ""))
    .join("")
    .trim();
}

/**
 * Google sozluk sorgusu (`dt=bd`).
 *
 * `dt=t` ceviriyi, `dt=bd` sozluk girdilerini ister. Sozluk, tek kelimenin
 * BAGLAMDAN bagimsiz karsiliklarini verir: cumle icinde "resilience" olan
 * bir kelime tek basina cevrilince "resistance" cikabiliyor; alternatifleri
 * gostermek bu tutarsizligi kullaniciya acikliyor.
 */
export function buildGoogleDictUrl({ q, source = "auto", target = "tr" }) {
  const params = new URLSearchParams({
    client: "gtx",
    sl: source || "auto",
    tl: target || "tr",
    q: String(q || ""),
  });
  params.append("dt", "t");
  params.append("dt", "bd");
  return `${GOOGLE_URL}?${params.toString()}`;
}

/**
 * Sozluk yanitini sadelestirir.
 *
 * Google bicimi: `json[1] = [[pos, [terim...], [[terim, [geri ceviriler]], ...], kaynak, n], ...]`
 * `json[1]` bir dizi degilse (tek kelime olmayan sorgularda) bos doner.
 *
 * @returns {Array<{pos: string, terms: string[]}>}
 */
export function parseGoogleDict(json) {
  const gruplar = Array.isArray(json) ? json[1] : null;
  if (!Array.isArray(gruplar)) return [];

  const out = [];
  for (const grup of gruplar) {
    if (!Array.isArray(grup)) continue;
    const pos = typeof grup[0] === "string" ? grup[0].trim() : "";
    const terimler = Array.isArray(grup[1])
      ? grup[1]
        .filter((terim) => typeof terim === "string" && terim.trim())
        .map((terim) => terim.trim())
      : [];
    if (terimler.length) out.push({ pos, terms: terimler });
  }
  return out;
}

/** Sozluk gruplarini tek satirlik alternatif listesine indirger. */
export function dictionaryTerms(groups, { exclude = "", limit = 5 } = {}) {
  const haric = String(exclude || "").trim().toLocaleLowerCase();
  const gorulen = new Set();
  const out = [];
  for (const grup of Array.isArray(groups) ? groups : []) {
    for (const terim of grup.terms || []) {
      const anahtar = terim.toLocaleLowerCase();
      if (!terim || anahtar === haric || gorulen.has(anahtar)) continue;
      gorulen.add(anahtar);
      out.push(terim);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export function buildMyMemoryUrl({ q, source, target }) {
  const pair = `${source || "en"}|${target || "tr"}`;
  const params = new URLSearchParams({ q: String(q || ""), langpair: pair });
  return `${MYMEMORY_URL}?${params.toString()}`;
}

export function parseMyMemory(json) {
  const data = json && json.responseData;
  const text = data && data.translatedText;
  return typeof text === "string" ? text.trim() : "";
}

export function hashText(text) {
  let hash = 0x811c9dc5;
  const value = String(text || "");
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

export function cacheKey(provider, source, target, text) {
  return `${provider}|${source}|${target}|${String(text || "").length}|${hashText(text)}`;
}

async function fetchJson(url, init = {}) {
  const response = await fetch(url, {
    mode: "cors",
    credentials: "omit",
    ...init,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function authHeaders(apiKey) {
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
}

/** Tek saglayicidan bir grup metin ister; sirali sonuc dizisi doner. */
async function requestFrom(providerId, texts, ctx) {
  const { source, target, endpoint, apiKey, signal } = ctx;

  if (providerId === "google") {
    const joined = texts.join("\n");
    const url = buildGoogleUrl({ q: joined, source, target });
    const json = await fetchJson(url, { signal });
    const text = parseGoogle(json);
    if (!text) return null;
    return splitBatch(text, texts.length);
  }

  if (providerId === "mymemory") {
    const out = [];
    for (const text of texts) {
      const url = buildMyMemoryUrl({ q: text, source, target });
      const json = await fetchJson(url, { signal });
      const translated = parseMyMemory(json);
      if (!translated) return null;
      out.push(translated);
    }
    return out;
  }

  if (providerId === "libre") {
    if (!endpoint) throw new Error("LibreTranslate uç noktası tanımlı değil");
    const base = endpoint.replace(/\/+$/, "");
    const out = [];
    for (const text of texts) {
      const json = await fetchJson(`${base}/translate`, {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json", ...authHeaders(apiKey) },
        body: JSON.stringify({ q: text, source: source || "auto", target, format: "text" }),
      });
      const translated = typeof json.translatedText === "string" ? json.translatedText.trim() : "";
      if (!translated) return null;
      out.push(translated);
    }
    return out;
  }

  if (providerId === "custom") {
    if (!endpoint) throw new Error("Özel API uç noktası tanımlı değil");
    const json = await fetchJson(endpoint, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", ...authHeaders(apiKey) },
      body: JSON.stringify({ texts, text: texts[0], source: source || "auto", target }),
    });
    const list = Array.isArray(json.texts) ? json.texts : (Array.isArray(json.translations) ? json.translations : null);
    if (list && list.length === texts.length) return list.map((t) => String(t || "").trim());
    if (typeof json.text === "string" && texts.length === 1) return [json.text.trim()];
    if (typeof json.translatedText === "string" && texts.length === 1) return [json.translatedText.trim()];
    return null;
  }

  return null;
}

/**
 * Metinleri cevirir.
 *
 * @returns {Promise<{texts: string[], failed: Set<number>}>}
 *   `texts` her zaman girdiyle ayni uzunluktadir; cevrilemeyen oge
 *   orijinal metni tasir ve `failed` icinde isaretlenir.
 */
export async function translateTexts(texts, options = {}) {
  const {
    provider = "auto",
    source = "auto",
    target = "tr",
    endpoint = "",
    apiKey = "",
    cache = null,
    signal = null,
    concurrency = 3,
    onProgress = () => {},
  } = options;

  const items = Array.isArray(texts) ? texts : [];
  const results = new Array(items.length).fill(null);
  const failed = new Set();
  if (items.length === 0) return { texts: results, failed };

  const chain = resolveChain(provider, source);
  if (chain.length === 0) throw new Error("Bu kaynak dil için kullanılabilir sağlayıcı yok");

  // 1) Önbellek
  const pending = [];
  for (let i = 0; i < items.length; i += 1) {
    const key = cacheKey(provider, source, target, items[i]);
    const hit = cache ? await cache.get(key) : null;
    if (typeof hit === "string" && hit.trim()) results[i] = hit;
    else pending.push(i);
  }
  let done = items.length - pending.length;
  onProgress(done, items.length);

  if (pending.length === 0) return { texts: results, failed };

  // 2) Gruplama
  const info = providerInfo(provider);
  const lenFn = provider === "google" ? encodedLength : (s) => String(s || "").length;
  const pendingTexts = pending.map((i) => items[i]);
  const groups = chunkIndices(pendingTexts, info.batchChars, lenFn).map((local) => local.map((k) => pending[k]));

  const queue = [...groups];
  const ctx = { source, target, endpoint, apiKey, signal };

  const store = async (index, text) => {
    results[index] = text;
    if (cache) {
      try {
        await cache.set(cacheKey(provider, source, target, items[index]), text);
      } catch { /* onbellek yazilamazsa akis durmasin */ }
    }
  };

  const handleGroup = async (indices) => {
    if (signal && signal.aborted) throw new DOMException("İptal edildi", "AbortError");
    const batch = indices.map((i) => items[i]);

    for (const providerId of chain) {
      try {
        const out = await requestFrom(providerId, batch, ctx);
        if (out && out.length === batch.length && out.every((t) => t && t.trim())) {
          for (let k = 0; k < indices.length; k += 1) await store(indices[k], out[k]);
          done += indices.length;
          onProgress(done, items.length);
          return;
        }
      } catch (error) {
        if (error && error.name === "AbortError") throw error;
        /* sonraki saglayiciya gec */
      }
    }

    // 3) Grup basarisiz: tek tek dene
    for (let k = 0; k < indices.length; k += 1) {
      const index = indices[k];
      let ok = false;
      for (const providerId of chain) {
        try {
          const out = await requestFrom(providerId, [items[index]], ctx);
          if (out && out[0] && out[0].trim()) {
            await store(index, out[0]);
            ok = true;
            break;
          }
        } catch (error) {
          if (error && error.name === "AbortError") throw error;
        }
      }
      if (!ok) {
        failed.add(index);
        results[index] = items[index];
      }
      done += 1;
      onProgress(done, items.length);
    }
  };

  const workers = Array.from(
    { length: Math.max(1, Math.min(concurrency, queue.length)) },
    async () => {
      while (queue.length > 0) {
        const indices = queue.shift();
        if (!indices) return;
        await handleGroup(indices);
      }
    },
  );

  await Promise.all(workers);
  return { texts: results, failed };
}

/**
 * Tek kelime icin sozluk karsiliklari (yalnizca Google saglar).
 *
 * Sonuc `cache`e yazilir: ayni kelime ikinci kez secildiginde ag istegi
 * gitmez. Diger saglayicilarda sozluk yok; bos doner ve arayuz satiri
 * gostermez.
 *
 * @returns {Promise<{terms: string[], groups: Array}>}
 */
export async function lookupDictionary(text, options = {}) {
  const {
    provider = "google",
    source = "auto",
    target = "tr",
    cache = null,
    signal = null,
    limit = 5,
  } = options;

  const kelime = String(text || "").trim();
  if (!kelime || kelime.split(/\s+/).length > 3) return { terms: [], groups: [] };
  if (provider !== "google" && provider !== "auto") return { terms: [], groups: [] };

  const anahtar = `dict|${source}|${target}|${kelime.toLocaleLowerCase()}`;
  if (cache) {
    try {
      const hit = await cache.get(anahtar);
      if (hit) {
        const veri = JSON.parse(hit);
        return { terms: veri.terms || [], groups: veri.groups || [] };
      }
    } catch { /* onbellek bozuksa agdan alinir */ }
  }

  const url = buildGoogleDictUrl({ q: kelime, source, target });
  const json = await fetchJson(url, { signal });
  const groups = parseGoogleDict(json);
  const birincil = parseGoogle(json);
  const terms = dictionaryTerms(groups, { exclude: birincil, limit });

  if (cache) {
    try {
      await cache.set(anahtar, JSON.stringify({ terms, groups }));
    } catch { /* onbellek yazilamazsa akis durmasin */ }
  }
  return { terms, groups };
}
