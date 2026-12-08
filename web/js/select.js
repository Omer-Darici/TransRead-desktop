/**
 * Fare ile metin secimi.
 *
 * Sayfa bir tuval (canvas) uzerine cizildigi icin tarayicinin kendi metin
 * secimi calismaz. Secimi blok/satir geometrisinden kendimiz hesapliyoruz.
 *
 * Iki kural, secimin "duz metin secimi" gibi gorunmesini saglar:
 *
 *  1. DIKEY BANT: vurgu, murekkep kutusuna (bas cizgisi - 0.82em) degil
 *     SATIR ARALIGINA gore kurulur. Ardisik bantlar birbirine degdigi icin
 *     cok satirli secim tek bir blok gibi gorunur. Murekkep kutusu
 *     kullanildiginda satirlar arasinda bosluk kaliyor ve secim "kare kare"
 *     seritler halinde gorunuyordu.
 *
 *  2. AKIS: secim dikdortgenin kestigi satirlarla sinirli degil; baslangic
 *     satirindan bitis satirina kadar tum satirlar secilir. Ilk satir
 *     imlecten satir sonuna, son satir satir basindan imlece kadar alinir;
 *     aradaki satirlar tamamen secilir. Boylece metin akisi takip edilir,
 *     dikdortgen (sutun) secimi yapilmaz.
 *
 * Metin yine kelime sinirlarina oturtulur: yarim kelime ceviriye gitmez.
 *
 * Bu modul saf: DOM'a dokunmaz, Node'da test edilebilir.
 */

const KELIME = /[\p{L}\p{N}]/u;

const kirp = (n, alt, ust) => Math.min(ust, Math.max(alt, n));

/**
 * Satirlari okuma sirasina dizer ve her biri icin dikey bant hesaplar.
 *
 * Bant yuksekligi satir araligidir (bir sonraki satirin ustune olan
 * uzaklik). Tek satirlik bloklarda aralik bilinmedigi icin murekkep
 * yuksekliginin 1.2 kati kullanilir; paragraf araligi gibi buyuk
 * bosluklarda bant sismesin diye ust sinir murekkepin 2.2 katidir.
 */
function bantliSatirlar(blocks) {
  const out = [];

  blocks.forEach((block, blockIndex) => {
    const satirlar = Array.isArray(block.lines) && block.lines.length
      ? block.lines
      : [{ ...block, text: block.text }];

    satirlar.forEach((line, lineIndex) => {
      const yukseklik = Math.max(line.y1 - line.y0, 0.001);
      const sonraki = satirlar[lineIndex + 1];
      const onceki = satirlar[lineIndex - 1];

      let adim = yukseklik * 1.2;
      if (sonraki && sonraki.y0 > line.y0) adim = sonraki.y0 - line.y0;
      else if (onceki && line.y0 > onceki.y0) adim = line.y0 - onceki.y0;
      adim = Math.min(Math.max(adim, yukseklik), yukseklik * 2.2);

      const pay = Math.max(0, adim - yukseklik) / 2;
      const bantUst = line.y0 - pay;

      out.push({
        blockIndex,
        lineIndex,
        line,
        bantUst,
        bantAlt: bantUst + adim,
      });
    });
  });

  return out;
}

/**
 * `y` hangi satirin bandinda?
 *
 * Bosa denk gelirse yone gore en yakin satir doner: baslangic noktasi
 * paragrafin ustundeki bosluga, bitis noktasi altindaki bosluga denk
 * gelebilir; ikisi de en yakin satiri secmeli.
 *
 * `x0`/`x1` verilirse ayni dikey bantta olan satirlar arasindan yatay
 * olarak kesisen tercih edilir. Iki sutunlu sayfalarda sol ve sag sutunun
 * bantlari ayni `y` araligina denk geldigi icin, yalnizca `y`'ye bakmak
 * suruklemeyi surekli sol sutuna bagliyordu.
 */
function satirIndex(satirlar, y, yon, x0 = null, x1 = null) {
  const yatayKesisir = (satir) => (
    x0 === null || x1 === null
      ? true
      : Math.min(satir.line.x1, x1) - Math.max(satir.line.x0, x0) > 0
  );

  let yedek = -1;
  for (let i = 0; i < satirlar.length; i += 1) {
    if (y >= satirlar[i].bantUst && y < satirlar[i].bantAlt) {
      if (yatayKesisir(satirlar[i])) return i;
      if (yedek < 0) yedek = i;
    }
  }
  if (yedek >= 0) return yedek;

  if (yon > 0) {
    for (let i = 0; i < satirlar.length; i += 1) {
      if (satirlar[i].bantAlt > y && yatayKesisir(satirlar[i])) return i;
    }
    return satirlar.length - 1;
  }

  for (let i = satirlar.length - 1; i >= 0; i -= 1) {
    if (satirlar[i].bantUst < y && yatayKesisir(satirlar[i])) return i;
  }
  return 0;
}

/**
 * Yarim kesilmis kelime birakmaz: secim kelime ortasindan basladiysa basa
 * cekilir, bosluga denk geldiyse sonraki kelimeye atlanir.
 */
function kelimeyeOturt(metin, bas, son) {
  const n = metin.length;

  if (bas > 0 && bas < n && KELIME.test(metin[bas]) && KELIME.test(metin[bas - 1])) {
    while (bas > 0 && KELIME.test(metin[bas - 1])) bas -= 1;
  } else {
    while (bas < n && !KELIME.test(metin[bas])) bas += 1;
  }

  if (son > bas && son <= n && KELIME.test(metin[son - 1])) {
    while (son < n && KELIME.test(metin[son])) son += 1;
  } else {
    while (son > bas && !KELIME.test(metin[son - 1])) son -= 1;
  }

  return { bas, son };
}

/**
 * Karakter indeksinin gercek x konumu.
 *
 * Metin, PDF.js'in ayri ayri verdigi parcaciklardan birlestiriliyor; her
 * parcacigin kendi x0/x1'i var. Konum, karakterin AIT OLDUGU parcacik
 * icinde oranlanir. Tum satiri tek genislik varsayip esit bolmek
 * ("birim = genislik / n") orantili yazi tiplerinde kelimeleri kaydiriyor,
 * vurgu kutusunun disinda kelime birakiyordu.
 */
function charX(line, index) {
  const metin = line.text || "";
  const n = metin.length;
  if (!n) return line.x0;

  const items = line.items;
  if (Array.isArray(items) && items.length) {
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      const son = it.start + it.text.length;
      if (index >= it.start && index <= son) {
        const uzunluk = it.text.length || 1;
        const oran = kirp((index - it.start) / uzunluk, 0, 1);
        return it.x0 + oran * (it.x1 - it.x0);
      }
    }
    return line.x1;
  }

  return line.x0 + (index / n) * (line.x1 - line.x0);
}

/** x konumunun denk geldigi karakter indeksi (parcacik hassasiyetinde). */
function xChar(line, x) {
  const metin = line.text || "";
  const n = metin.length;
  if (!n) return 0;

  const items = line.items;
  if (Array.isArray(items) && items.length) {
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      if (x <= it.x1 || i === items.length - 1) {
        const genislik = it.x1 - it.x0;
        const oran = genislik > 0 ? (x - it.x0) / genislik : 0;
        return Math.round(it.start + kirp(oran, 0, 1) * it.text.length);
      }
    }
    return n;
  }

  const genislik = Math.max(line.x1 - line.x0, 0.001);
  return Math.round(((x - line.x0) / genislik) * n);
}

/** Satirda secilen x araliginin karakter araligi. */
function karakterAraligi(line, x0, x1) {
  const metin = line.text || "";
  const n = metin.length;
  if (!n) return null;

  const bas = kirp(xChar(line, x0), 0, n);
  const son = kirp(xChar(line, x1), 0, n);
  if (son <= bas) return null;
  return { bas, son };
}

const bosSonuc = () => ({ text: "", blocks: [], segments: [] });

/**
 * @param {Array} blocks  blok listesi (her blokta `lines` varsa satir hassasiyeti)
 * @param {{x0:number,y0:number,x1:number,y1:number}} rect  sayfa koordinatinda secim
 * @returns {{text:string, blocks:number[], segments:Array}}
 */
export function selectionFromRect(blocks, rect) {
  if (!Array.isArray(blocks) || !rect) return bosSonuc();

  const satirlar = bantliSatirlar(blocks);
  if (!satirlar.length) return bosSonuc();

  // Secim dikdortgeni metnin hicbir yerine degmiyorsa bos don.
  const ust = satirlar[0].bantUst;
  const alt = satirlar[satirlar.length - 1].bantAlt;
  if (rect.y1 < ust || rect.y0 > alt) return bosSonuc();

  const basIndex = satirIndex(satirlar, rect.y0, 1, rect.x0, rect.x1);
  const sonIndex = Math.max(basIndex, satirIndex(satirlar, rect.y1, -1, rect.x0, rect.x1));

  const parcalar = [];
  const segmentler = [];
  let sonBlok = -1;
  let blokParcalari = [];

  const blokBitir = () => {
    if (blokParcalari.length) {
      parcalar.push({ blockIndex: sonBlok, text: blokParcalari.join(" ") });
      blokParcalari = [];
    }
  };

  for (let i = basIndex; i <= sonIndex; i += 1) {
    const kayit = satirlar[i];
    const line = kayit.line;

    // Ilk satir imlecten satir sonuna, son satir satir basindan imlece,
    // aradakiler tamamen secilir.
    let x0 = line.x0;
    let x1 = line.x1;
    if (i === basIndex) x0 = rect.x0;
    if (i === sonIndex) x1 = rect.x1;
    x0 = Math.max(x0, line.x0);
    x1 = Math.min(x1, line.x1);

    // Iki ucta da dikdortgen satiri kesmiyorsa satir atlanir.
    if (x1 - x0 <= 0.5) continue;

    const aralik = karakterAraligi(line, x0, x1);
    if (!aralik) continue;

    const { bas, son } = kelimeyeOturt(line.text, aralik.bas, aralik.son);
    if (son <= bas) continue;

    const parca = line.text.slice(bas, son).trim();
    if (!parca) continue;

    if (kayit.blockIndex !== sonBlok) {
      blokBitir();
      sonBlok = kayit.blockIndex;
    }
    blokParcalari.push(parca);

    // Vurgu icin gercek karakter sinirlari (kelimeye oturtulmus hali).
    // Dikey sinirlar satirin bandidir: ardisik bantlar birbirine deger.
    segmentler.push({
      x0: charX(line, bas),
      y0: kayit.bantUst,
      x1: charX(line, son),
      y1: kayit.bantAlt,
    });
  }

  blokBitir();

  return {
    text: parcalar.map((p) => p.text).join(" ").replace(/\s+/g, " ").trim(),
    blocks: parcalar.map((p) => p.blockIndex),
    segments: segmentler,
  };
}

/** Secim dikdortgenini normalize eder (ters yonde surukleme dahil). */
export function normalizeRect(a, b) {
  return {
    x0: Math.min(a.x, b.x),
    y0: Math.min(a.y, b.y),
    x1: Math.max(a.x, b.x),
    y1: Math.max(a.y, b.y),
  };
}
