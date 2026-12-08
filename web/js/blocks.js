/**
 * PDF metnini paragraf bloklarina cevirir.
 *
 * Neden satir satir birlestiriyoruz: PDF.js her metin parcacigini ayri
 * veriyor ("Kelime", " ", "kelime"). Dogrudan ceviriye gondermek hem
 * yuzlerce istek demek hem de cumle baglamini kaybettirir. Bu yuzden once
 * SATIR, sonra PARAGRAF kuruluyor; masaustu uygulamasindaki
 * `core/pdf_engine.py` ile ayni esikler kullaniliyor.
 *
 * Bu modul saf JavaScript: PDF.js'e bagimli degil, Node ile test edilebilir.
 */

export const VERTICAL_GAP_RATIO = 0.7;
export const MAX_OVERLAP_RATIO = 2.0;
export const MIN_BLOCK_WIDTH = 4;
export const MIN_BLOCK_HEIGHT = 3;
export const MAX_BLOCK_CHARS = 1200;

/* CJK yazida kelimeler boslukla ayrilmaz; satir sonu da bir kelime siniri
 * degildir. Noktalama da bu kumeye dahil: "洪水。" ile baslayan satirda
 * "。" U+3002'dir ve yalnizca ideograflari kapsayan bir sinif onu kacirir. */
const CJK = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;
const SPACE_END = /\s$/;
const SPACE_START = /^\s/;

/**
 * PDF.js `Util.transform` ile ayni 6'li affine matris carpimi.
 * Matris: [a, b, c, d, e, f]
 */
export function mulTransform(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

/* Bir kelimenin iki parcasi arasindaki en buyuk yatay bosluk (em cinsinden).
 *
 * Neden 0.08: PDF.js, aralik ~0.11em'i gectiginde metne SANAL bir bosluk
 * parcacigi ekliyor (olculdu: 0.094em'de eklemiyor, 0.114em'de ekliyor;
 * punto ile orantili). `fromPdfItems` yalnizca bosluk karakterinden olusan
 * parcaciklari attigi icin o bilgi kayboluyor ve bosluk karari geometriye
 * kaliyor. Esik PDF.js'in kendi esiginin ALTINDA olmali: ustunde olursa
 * PDF.js'in "bosluk" dedigi bir aralik birlestirilir ve iki kelime
 * birbirine yapisir ("Kıyısulak").
 *
 * Neden onemli: ayni kelimenin parcalari (kerning, farkli font, `Tj`/`TJ`
 * bolunmesi) arasinda bosluk ya hic yoktur ya da ihmal edilecek kadar
 * azdir. Geometri yok sayilinca "DİRENCİ" gibi tek kelime "DİRE NCİ"
 * oluyor, ceviri de "DİRE" -> "direct" gibi anlamsiz sonuclar uretiyordu. */
export const WORD_GAP_RATIO = 0.08;

/**
 * Iki metin parcacigini, arada gerekiyorsa bosluk birakarak birlestirir.
 *
 * `gap` = sagdaki parcacigin sol kenari - soldakinin sag kenari,
 * `fontSize` = punto. Ikisi verilmezse eski davranis (her zaman bosluk)
 * korunur; geometri bilen cagirilar `groupLines` icindedir.
 */
export function joinText(left, right, gap = Infinity, fontSize = 10) {
  if (!left) return right || "";
  if (!right) return left;
  if (SPACE_END.test(left) || SPACE_START.test(right)) return left + right;
  if (CJK.test(left.slice(-1)) || CJK.test(right[0])) return left + right;
  // Ayni kelimenin devami: arada gercek bir bosluk yok.
  if (Number.isFinite(gap) && gap <= Math.max(0.25, (fontSize || 10) * WORD_GAP_RATIO)) {
    return left + right;
  }
  return `${left} ${right}`;
}

/**
 * PDF.js text item'larini, olcek 1 viewport'ta CSS pikseli koordinatlarina
 * cevirir. `viewportTransform` = `page.getViewport({scale:1}).transform`.
 */
export function fromPdfItems(rawItems, viewportTransform) {
  const out = [];
  if (!Array.isArray(rawItems)) return out;

  for (const item of rawItems) {
    const text = item && item.str;
    if (!text || !text.trim()) continue;
    if (!Array.isArray(item.transform)) continue;

    const tx = mulTransform(viewportTransform, item.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]) || item.height || 10;
    // `item.width` PDF.js tarafindan ZATEN kullanici uzayinda (yani olcek 1
    // viewport'ta) verilir. Onu `item.transform`'un yatay olcegiyle carpmak
    // 19 px'lik bir basligi 7000 px yapiyordu; dogru carpan viewport'un
    // kendi yatay olcegi.
    const viewportScaleX = Math.hypot(viewportTransform[0], viewportTransform[1]) || 1;
    const width = Math.abs((item.width || 0) * viewportScaleX);

    out.push({
      text,
      x: tx[4],
      // tx[5] taban cizgisidir; kutunun ustu icin font yuksekliginin
      // ~%82'si kadar yukari cikilir (masaustundeki text_layer ile ayni).
      y: tx[5] - fontHeight * 0.82,
      w: width,
      h: fontHeight,
      fontSize: fontHeight,
    });
  }
  return out;
}

/**
 * Ayni taban cizgisindeki parcaciklari satira toplar.
 *
 * Yatay yakinlik sarti var: ayni satirda ama sayfanin obur ucundaki
 * (iki sutunlu duzen) bir parcacik yanlislikla birlestirilmesin.
 */
export function groupLines(items) {
  if (!Array.isArray(items) || items.length === 0) return [];

  const sorted = [...items].sort((a, b) => (a.y - b.y) || (a.x - b.x));
  const lines = [];
  let current = null;

  /**
   * Parcacigi satira eklerken metindeki karakter konumunu da yazar.
   *
   * `joinText` araya bosluk koyabiliyor; o bosluk metin uzunlugunu
   * degistirdigi icin karakter -> x eslemesi kayardi. Her parcacigin
   * `start` degeri, birlestirilmis metindeki gercek konumudur.
   */
  const parcacikEkle = (hedef, item) => {
    // Bosluk karari geometriye bagli: onceki parcacigin sag kenari ile
    // bunun sol kenari arasindaki bosluk punto cinsinden kucukse ayni
    // kelimenin devamidir, araya bosluk KONMAZ.
    const onceki = hedef.items[hedef.items.length - 1];
    const gap = onceki ? item.x - onceki.x1 : Infinity;
    const yeni = joinText(hedef.text, item.text, gap, item.fontSize || item.h || 10);
    const bas = yeni.length - item.text.length;
    hedef.text = yeni;
    hedef.items.push({
      start: bas,
      text: item.text,
      x0: item.x,
      x1: item.x + item.w,
    });
  };

  for (const item of sorted) {
    const tolerance = Math.max(1.5, (item.h || 8) * 0.45);
    /* Ayni satirdaki parcaciklar arasi en buyuk bosluk.
     *
     * 2.5em idi; iki sutunlu sayfalarda sutun boslugu (~1.8em) bu esigin
     * altinda kaldigi icin SOL ve SAG sutunun ayni satiri tek satir olarak
     * birlestiriliyordu. Sonuc: satir 50..526 gibi iki sutuna yayiliyor,
     * blok sinirlari ve okuma sirasi bozuluyordu. 1.2em, kelime araligi
     * icin fazlasiyla yeterli, sutun boslugu icin dar. */
    const maxGap = Math.max(6, (item.h || 8) * 1.2);

    const sameLine = current
      && Math.abs(item.y - current.y) <= tolerance
      && item.x <= current.x1 + maxGap;

    if (sameLine) {
      parcacikEkle(current, item);
      current.x0 = Math.min(current.x0, item.x);
      current.y0 = Math.min(current.y0, item.y);
      current.x1 = Math.max(current.x1, item.x + item.w);
      current.y1 = Math.max(current.y1, item.y + item.h);
      current.fontSize = Math.max(current.fontSize, item.fontSize);
      continue;
    }

    current = {
      y: item.y,
      text: "",
      items: [],
      x0: item.x,
      y0: item.y,
      x1: item.x + item.w,
      y1: item.y + item.h,
      fontSize: item.fontSize,
    };
    parcacikEkle(current, item);
    lines.push(current);
  }

  return lines;
}

/**
 * Sayfadaki sutun boslugunu bulur.
 *
 * Iki sutunlu sayfalarda satirlar yalnizca `y`'ye gore dizildiginde
 * okuma sirasi satir satir atliyor (sol 1, sag 1, sol 2...). Bu durumda
 * her satir ayri blok oluyor ve ceviri cumle baglamini kaybediyordu.
 *
 * Bosluk, hicbir satirin kapsamadigi en genis dikey araliktir. Gercek bir
 * sutun sayilmasi icin iki yaninda da en az iki satir bulunmali ve
 * satirlarin cogunlugu bosluga girmemeli.
 */
export function findGutter(lines) {
  if (!Array.isArray(lines) || lines.length < 4) return null;

  const minX = Math.min(...lines.map((l) => l.x0));
  const maxX = Math.max(...lines.map((l) => l.x1));
  const span = maxX - minX;
  if (!(span > 20)) return null;

  /* Tam genislikli satirlar (baslik, tek sutuna yayilan paragraf) boslugu
   * bastan sona kapsar; profili onlarla kurmak bosluğu gorunmez kilar.
   * Bosluk yalnizca DAR satirlardan hesaplanir, siniflama ise tum
   * satirlarla yapilir. */
  const dar = lines.filter((l) => l.x1 - l.x0 <= span * 0.85);
  if (dar.length < 4) return null;

  // Satir sinirlarindan gelen aday kesme noktalari.
  const noktalar = new Set([minX, maxX]);
  for (const l of dar) {
    noktalar.add(l.x0);
    noktalar.add(l.x1);
  }
  const xs = [...noktalar].sort((a, b) => a - b);

  // Ardisik bos araliklari birlestir: gercek bosluk birden cok dilimi kapsar.
  const bosluklar = [];
  let acik = null;
  for (let i = 0; i < xs.length - 1; i += 1) {
    const a = xs[i];
    const b = xs[i + 1];
    const orta = (a + b) / 2;
    const kapali = dar.some((l) => l.x0 < orta && l.x1 > orta);
    if (!kapali) {
      if (acik) acik.x1 = b;
      else acik = { x0: a, x1: b };
    } else if (acik) {
      bosluklar.push(acik);
      acik = null;
    }
  }
  if (acik) bosluklar.push(acik);

  const esik = Math.max(6, span * 0.03);
  let en = null;
  for (const b of bosluklar) {
    if (b.x1 - b.x0 < esik) continue;
    const sol = dar.filter((l) => l.x1 <= b.x0 + 0.5).length;
    const sag = dar.filter((l) => l.x0 >= b.x1 - 0.5).length;
    if (sol < 2 || sag < 2) continue;
    // Bosluga giren dar satir sayisi baskin olmamali.
    if (sol + sag < dar.length * 0.6) continue;
    if (!en || b.x1 - b.x0 > en.x1 - en.x0) en = b;
  }
  return en;
}

/**
 * Satirlari okuma sirasina dizer: her bolumde once sol sutun, sonra sag.
 *
 * Tam genislikli satirlar (baslik, tek sutuna yayilan paragraf) bolum
 * siniri sayilir; boylece basliktan sonra sutunlar kendi icinde akar.
 */
export function orderLines(lines) {
  if (!Array.isArray(lines) || lines.length === 0) return [];

  const sorted = [...lines].sort((a, b) => (a.y - b.y) || (a.x - b.x));
  const bosluk = findGutter(sorted);
  if (!bosluk) return sorted;

  const sol = new Set();
  const sag = new Set();
  const tam = new Set();
  for (const l of sorted) {
    if (l.x1 <= bosluk.x0 + 0.5) sol.add(l);
    else if (l.x0 >= bosluk.x1 - 0.5) sag.add(l);
    else tam.add(l);
  }

  const out = [];
  let solParca = [];
  let sagParca = [];
  const bosalt = () => {
    out.push(...solParca, ...sagParca);
    solParca = [];
    sagParca = [];
  };

  for (const l of sorted) {
    if (tam.has(l)) {
      bosalt();
      out.push(l);
    } else if (sol.has(l)) {
      solParca.push(l);
    } else {
      sagParca.push(l);
    }
  }
  bosalt();
  return out;
}

/* Satir sonunda bolunmus kelime: "Restora-" + "tion".
 *
 * Iki yana yasli metinlerde kelime satir sonunda tire ile bolunur. Satirlar
 * kosulsuz boslukla birlestirilince "Restora- tion" cikiyordu: ceviri de
 * arama da bozuluyordu.
 *
 * Tire her zaman yutulmaz: bilesik kelimeler de satir sonuna denk gelir
 * ("state-of-the-" + "art"). Son kelimenin ICINDE tire varsa bu bir
 * bilesiktir, tire korunur; yoksa tire bir bolunme isaretidir ve yutulur. */
const SON_KELIME = /([\p{L}\-\u2010]*\p{L})[\-\u2010]$/u;
const IC_TIRE = /[\-\u2010]/;
const HARF_BASI = /^\p{L}/u;
/* Yumusak tire (U+00AD) gorunmez bir bolunme isaretidir: metinde isi yok. */
const YUMUSAK_TIRE = /\u00AD/g;

/** Iki satiri birlestirir; satir sonundaki tire varsa kelimeyi tamamlar. */
export function joinLines(left, right) {
  if (!left) return right || "";
  if (!right) return left;

  const son = left.match(SON_KELIME);
  if (son && HARF_BASI.test(right)) {
    // Bilesik kelime ("state-of-the-" + "art"): tire zaten kelimenin parcasi.
    if (IC_TIRE.test(son[1])) return `${left}${right}`;
    return `${left.slice(0, -1)}${right}`;
  }
  /* CJK satir sonunda bosluk YOKTUR: satir sonu bir kelime siniri degil,
   * yalnizca dizgi siniridir. Bosluk eklenince "洪水。 测量" gibi metin
   * cikiyordu; ceviri ve arama da o boşluğu kelime siniri sayiyordu. */
  if (CJK.test(left.slice(-1)) && CJK.test(right[0])) return `${left}${right}`;
  return `${left} ${right}`;
}

/** Satirlari paragraf bloklarina birlestirir (masaustu ile ayni esikler). */
export function mergeLines(lines, maxChars = MAX_BLOCK_CHARS) {
  if (!Array.isArray(lines) || lines.length === 0) return [];

  // Satir kutulari blokta saklanir: fare ile secim yaparken kelime
  // hassasiyeti icin satir geometrisi sart (birlesmis blok kutusu cok kaba).
  const merged = [{ ...lines[0], lines: [lines[0]] }];

  for (let i = 1; i < lines.length; i += 1) {
    const current = lines[i];
    const last = merged[merged.length - 1];

    const verticalGap = current.y0 - last.y1;
    const lineHeight = Math.max(current.y1 - current.y0, 1);
    const overlap = Math.min(last.x1, current.x1) - Math.max(last.x0, current.x0);
    const wouldOverflow = last.text.length + current.text.length + 1 > maxChars;

    const closeEnough = !wouldOverflow
      && verticalGap <= lineHeight * VERTICAL_GAP_RATIO
      && verticalGap >= -(lineHeight * MAX_OVERLAP_RATIO)
      && overlap > 0;

    if (closeEnough) {
      last.x0 = Math.min(last.x0, current.x0);
      last.y0 = Math.min(last.y0, current.y0);
      last.x1 = Math.max(last.x1, current.x1);
      last.y1 = Math.max(last.y1, current.y1);
      last.text = joinLines(last.text, current.text);
      last.fontSize = Math.max(last.fontSize, current.fontSize);
      last.lines.push(current);
      continue;
    }

    merged.push({ ...current, lines: [current] });
  }

  return merged
    .map((block) => ({
      ...block,
      text: block.text.replace(YUMUSAK_TIRE, "").replace(/\s+/g, " ").trim(),
    }))
    .filter((block) => block.text
      && block.x1 - block.x0 >= MIN_BLOCK_WIDTH
      && block.y1 - block.y0 >= MIN_BLOCK_HEIGHT);
}

/** Tum boru hatti: PDF.js item'lari -> paragraf bloklari. */
export function buildBlocks(rawItems, viewportTransform, maxChars = MAX_BLOCK_CHARS) {
  // Satirlar once okuma sirasina dizilir: iki sutunlu sayfalarda yalnizca
  // `y`'ye gore siralama sutunlari satir satir karistiriyor ve her satir
  // ayri blok oluyordu (ceviri cumle baglamini kaybediyordu).
  const satirlar = orderLines(groupLines(fromPdfItems(rawItems, viewportTransform)));
  return mergeLines(satirlar, maxChars);
}

/** Arama icin: bir bloktaki metni kucuk harfe indirger (Turkce farkindalikli). */
export function foldForSearch(text) {
  return String(text || "")
    .toLocaleLowerCase("tr")
    .replace(/ı/g, "i")
    .replace(/İ/g, "i")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}
