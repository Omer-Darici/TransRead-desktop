# TransRead — desktop

**PDF'i çevir — çeviri sayfanın üzerine otursun.**<br>
*Translate a PDF — the translation sits right on the page.*

[**⬇ TransRead.exe**](https://github.com/Omer-Darici/TransRead-desktop/releases/latest/download/TransRead.exe)
· Windows 10/11 · 5 MB · kurulum gerekmez

---

Bu depo **masaüstü sürümünü** içerir: aynı arayüz, aynı özellikler, Python
yok. Uygulama, sistemde hazır bulunan **WebView2** çalışma zamanı üzerinde
çalışır ve arayüzü gömülü olarak taşır.

| | |
|---|---|
| Kurulum boyutu | **5,1 MB** (Python/PyInstaller sürümü 82,8 MB) |
| Açılış | **~0,3 s** |
| Gereksinim | WebView2 (Windows 11 ve Windows 10 21H2+ ile birlikte gelir) |
| Arayüz | `web/` — tarayıcı sürümüyle birebir aynı dosyalar |

## Neden bu yığın

PDF görüntüleyicilerin motoru neredeyse her zaman C/C++ (PDFium, Poppler);
arayüz kabuğu ise Electron (VS Code, Slack), Qt/C++ (Okular) veya .NET/WPF.
Bu projede arayüz zaten tamamlanmış bir web uygulaması olduğu için Qt veya
WPF'e geçmek her ekranı yeniden yazmak demekti. Tauri, mevcut arayüzü
sistemin kendi WebView2'sinde çalıştırır: en küçük ikili, en hızlı açılış,
tek bir arayüz kaynağı.

**Ödün:** uygulama WebView2 çalışma zamanına bağlıdır. Windows 11'de ve
Windows 10 21H2 ve sonrasında hazır gelir; daha eski makinelerde ücretsiz
Evergreen çalışma zamanı kurulmalıdır.

## Derleme

Rust (stable) ve WebView2 gerekir.

```bash
cd src-tauri
cargo build --release        # src-tauri/target/release/transread.exe
```

Kurulum paketi (NSIS) için Tauri CLI:

```bash
cargo install tauri-cli --version "^2"
cargo tauri build
```

## Yapı

```
web/                 arayüz (tarayıcı sürümüyle aynı dosyalar)
src-tauri/
  Cargo.toml         bağımlılıklar + boyut odaklı release profili
  build.rs           tauri-build girişi
  tauri.conf.json    pencere, kimlik, gömülü arayüz, paketleme
  src/main.rs        kabuk: belge okuma/yazma, yerel kaydetme, başlık
  icons/icon.ico     uygulama simgesi
```

## Kabuğun ekledikleri

* Yerel pencere ve platform başlık çubuğu.
* `read_document(path)` — ham bayt döner; 50 MB'lık bir PDF JavaScript
  metninden geçmez.
* `pick_save_path()` / `write_file()` — PDF dışa aktarma için yerel
  "Farklı kaydet" penceresi (tek `comdlg32` çağrısı, ek bağımlılık yok).
* `set_window_title()` — pencere açık belgenin adını gösterir.

Dosya açma ve sürükle-bırak, tarayıcı API'leriyle zaten çalıştığı için
köprü gerekmedi.

## Tarayıcı sürümü

Web sürümü ayrı depoda: [Omer-Darici/TransRead-web](https://github.com/Omer-Darici/TransRead-web)
· [transread-pdf.vercel.app](https://transread-pdf.vercel.app)
