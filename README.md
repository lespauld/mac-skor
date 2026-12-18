# Maç Skoru Analizi

Açık/herkese açık verilerden maç sonuçlarını, takım istatistiklerini, hakem ve oyuncu
durumunu toplayıp **Dixon-Coles Poisson modeli** ile skor tahmini yapan, bağımlılıksız
bir Node.js projesi (Node 20+).

## Hızlı başlangıç

```powershell
cd mac-skor-analizi
node cli.js veri-cek --lig tur.1          # ilk sefer ~1-2 dk (önbelleğe alınır)
node cli.js tahmin --lig tur.1            # önümüzdeki 7 günün tahminleri
node cli.js tahmin --lig tur.1 --ev Fenerbahce --dep Trabzonspor --hakem "KADİR SAĞLAM" --eksik-dep "Onuachu"
node cli.js takimlar --lig tur.1          # puan tablosu + model hücum/savunma güçleri
node cli.js takim --lig tur.1 --ad Galatasaray   # takım profili + oyuncu/kart/ceza durumu
node cli.js hakemler --lig tur.1          # hakem istatistikleri + atanmış yaklaşan maçlar
node cli.js test --lig tur.1              # geriye dönük (walk-forward) model doğrulaması
```

Ligler: `tur.1, tur.2, eng.1, eng.2, esp.1, ger.1, ita.1, fra.1, ned.1, por.1`

## Web paneli

```powershell
node build.js --fetch   # tüm ligleri indir + siteyi dist/ klasörüne derle
node server.js          # → http://localhost:3210
```

Site **statik**tir: `dist/` klasörü herhangi bir statik barındırmada çalışır, model
tarayıcıda (`web/engine.js` + `src/` saf modülleri) kurulur. İnternette ücretsiz yayın
ve otomatik veri güncellemesi için: **[YAYINLAMA.md](YAYINLAMA.md)**.

Mobil uyumludur (telefonda kart görünümü), arama düğmesi (takım / oyuncu / hakem / lig;
klavyede `/` veya `Ctrl+K`) ve **Kupon** sekmesi vardır: lig(ler), bahis türleri (maç sonucu,
çifte şans, alt/üst 1.5-2.5-3.5, KG, doğru skor), maç sayısı, zaman aralığı ve en düşük oran
seçilerek modelin en olası bulduğu seçimlerden örnek kupon oluşturulur.

Sekmeler: **Tahminler** (yaklaşan maçlar, 1/X/2 çubukları, olası cezalılar) ·
**Maç Analizi** (iki takım + hakem seç, eksik oyuncu ekle; skor ısı haritası, piyasalar,
takım karşılaştırması, aralarındaki maçlar) · **Puan Durumu** (model hücum/savunma gücü) ·
**Takım** (oyuncu dakika/gol/kart/ceza durumu) · **Hakemler** (gol çarpanı, atanmış maçlar) ·
**Model Testi** (sezon seçerek geriye dönük test). Lig seçici ve "Veriyi güncelle" düğmesi
üst çubukta; açık/koyu tema destekli. Sunucu yalnızca 127.0.0.1'e bağlanır.

## Veri kaynakları

| Kaynak | Ne veriyor | Kapsam |
|---|---|---|
| **ESPN** herkese açık JSON (`site.api.espn.com`) | Skor, fikstür, şut, isabetli şut, korner, faul, topa sahip olma, kartlar | Tüm ligler, son N sezon |
| **ESPN** maç olayları | **Gol dakikaları** (ilk/ikinci yarı, penaltı, KK), kart dakikaları | Tüm ligler, son N sezon |
| **ESPN** maç kadroları (`summary`) | İlk 11, yedekler, mevki, diziliş, değişiklik dakikaları, **asistler** | Süper Lig dışı ligler, güncel sezon |
| **TFF** resmi maç sayfaları (`tff.org`) | Hakem + yardımcılar/VAR, ilk 11, yedekler, goller (ayak/kafa/penaltı/KK), kartlar, değişiklikler, teknik sorumlu, **yaklaşan maçların hakem atamaları** | Süper Lig, güncel sezon |
| **Nesine** iddaa bülteni (`bulten.nesine.com`) | Maç öncesi oranlar: MS 1/X/2, çifte şans, İY 1/X/2, Alt/Üst 1.5–2.5–3.5, İY Alt/Üst 1.5, KG Var/Yok | Bültendeki yaklaşan maçlar (9 lig) |

Kaynaklar tarih ± 1,5 gün ve takım adı benzerliğiyle otomatik eşleştirilir
(örn. `ÇAYKUR RİZESPOR A.Ş.` ↔ `Caykur Rizespor`). İndirilen her şey `data/cache/`
altında önbelleklenir; geçmiş veriler bir kez indirilir. Nesine oranları maç bülteninden düştükten sonra
da kaybolmasın diye `data/<lig>/odds.json` dosyasında arşivlenir (ileride piyasa ağırlığını test etmek için).

Kullanılmayan kaynaklar:
- **Mackolik**: `robots.txt` dosyası `/api/` yollarını tüm botlara, siteyi tamamen yapay zekâ ajanlarına kapatıyor.
- **Ofsayt**: otomatik isteklere bot korumasıyla (HTTP 403) yanıt veriyor; koruma aşılmadı.
- **Bilyoner**: aynı iddaa programını yayınlıyor; Nesine'deki oranlarla aynı bilgiyi verdiği için eklenmedi.
- football-data.co.uk Türkiye'den erişime kapalı.

> Ücretsiz ve güvenilir bir **sakatlık** kaynağı yok. Model bunun yerine "düzenli ilk 11 oyuncusu son maçın
> kadrosunda yok" durumunu otomatik yakalar; bilinen sakatları `--eksik-ev/--eksik-dep` ile elle de girebilirsiniz.

## Model

1. **Dixon-Coles (1997)**: Her takım için hücum ve savunma parametresi + ev sahibi avantajı.
   `λ_ev = exp(μ + ev + hücum_ev + savunma_dep)`. Düşük skorlar (0-0, 1-0, 0-1, 1-1) için ρ düzeltmesi.
   Maçlar zamanla azalan ağırlık alır (ξ = 0.0019/gün, yarı ömür ≈ 1 yıl). Parametreler
   ağırlıklı Poisson olabilirliğinin koordinat-Newton ile maksimize edilmesiyle bulunur.
2. **Şut temelli xG vekili**: Lig genelinde `gol ≈ a·isabetli_şut + b·isabetsiz_şut` regresyonu.
   Model hedefi `0.7·gol + 0.3·xG_vekili` (`--xg` ile değiştirilebilir). Şansa bağlı gollerin gürültüsünü azaltır.
3. **Hakem düzeltmesi**: Hakemin maç başına gol ortalaması, lig ortalamasına doğru 8 maçlık
   Bayesçi küçültmeyle düzeltilir; çarpan [0.85, 1.15] aralığında sınırlıdır. Ayrıca beklenen kart puanı verir.
4. **Oyuncu durumu (tüm ligler)**: Son maçta kırmızı kart ya da ligin sarı kart sınırına ulaşan oyuncular
   "olası cezalı", son maçın kadrosunda olmayan düzenli ilk 11 oyuncuları "kadroda yok" sayılır.
   Eksik oyuncunun (gol + ½ asist) katkı payının yarısı kadar takımın hücumu düşer (en çok %25);
   eksik kaleci/defans oyuncusu rakibin gol beklentisini artırır (kaleci +%5, defans +%3, en çok %12).
5. **Gol zamanlaması**: Her takımın attığı ve yediği gollerin 15 dakikalık dilimlere dağılımı (lig ortalamasıyla
   harmanlanmış) birleştirilerek maçın beklenen golü dilimlere bölünür. Buradan **İY 1/X/2, İY 0.5/1.5 Alt-Üst,
   İY/MS (9 sonuç), 2. yarı gol, ilk golü atan takım ve dakika aralığında gol olma** olasılıkları çıkar.
6. **İddaa piyasası**: Nesine oranlarından bahis payı orantılı olarak arındırılır; arayüz model ile piyasayı
   yan yana gösterir ve kupon için %50 model + %50 piyasa birleşik olasılığı kullanır (kapatılabilir).

7. **Lig gol seviyesi**: Bu sezonun gerçek gol ortalaması modelin beklediğinden farklıysa (ör. Serie A 2.43 → 3.09),
   oran 40 maçlık ön bilgiyle küçültülerek genel gol seviyesine eklenir.
9. **Toplam gol daraltması**: Maçın toplam gol beklentisi lig ortalamasına doğru yarı yarıya çekilir
   (ev/deplasman oranı korunur). 9 lig ve 2 sezonluk geriye dönük testte model düşük gollü maçları fazla kesin
   söylüyordu ("%30 Üst" denen maçların %51'i Üst bitti); daraltma 2.5 Alt/Üst, KG ve skor log-loss'unu iki
   sezonda da iyileştirdi, 1X2'yi değiştirmedi. Beraberliği ana tahmin yapan kurallar da test edildi; hiçbiri
   1X2 isabetini artırmadı (beraberlik olasılıkları zaten kalibre: tahmin %24.9, gerçek %25.5).
8. **Tahmini skor**: Tek tek en olası skor Poisson'da neredeyse hep 1-1 / 1-0'dır (gollü maç olasılığı çok sayıda
   skora bölünür). Ana tahmin bu yüzden en olası sonuç (1/X/2) ve beklenen gole en yakın toplamla uyumlu en olası
   skordur. **Sürpriz skor** ise bundan daha gollü, olasılığı ≥%2 olan en olası skordur.
10. **Pi-rating** (Constantinou & Fenton 2013, `src/stats/ratings.js`): 12 lig ve kupanın tüm maçları tarih
   sırasıyla işlenir; Avrupa kupası maçları farklı liglerin takımlarını aynı ölçeğe bağlar. Maç öncesi pi beklenen
   gol farkına doğru, Dixon-Coles'un gol farkı Avrupa kupalarında %30, iç liglerde %10 kaydırılır (toplam gol
   değişmez). Ayar 2025'te, doğrulama 2026'da: Avrupa kupaları RPS 0.2199 → 0.2120, log-loss 1.007 → 0.978,
   1X2 isabeti %54.5 → %56.0; iç ligler RPS 0.2081 → 0.2076 (çok küçük).

   Denenip **eklenmeyenler** (iki sezonda da anlamlı kazanç yok):
   - *Dinlenme günü*: az dinlenmiş takımlar beklenenden *fazla* gol attı (yorgunluk etkisi bulunmadı); bunların
     %72'si Avrupa kupası oynayan güçlü takımlar, yani etki dinlenmeden değil takım gücünden. Düzeltme 1X2'yi
     değiştirmedi. Not: verimizde yerel kupa maçları yok.
   - *Shin yöntemi ve piyasa ağırlığı*: oranı arşivlenmiş yalnızca 59 oynanmış maç var; bu kadar veriyle ağırlık
     ayarlanamaz (Shin burada orantılı yöntemden iyi çıkmadı). Ağırlık 0.5'te kaldı; arşiv büyüdükçe yeniden test edilmeli.

Çıktılar: beklenen goller, 1/X/2 olasılıkları ve adil oranlar, en olası skorlar,
1.5/2.5/3.5 üst, karşılıklı gol (KG), ilk yarı ve İY/MS, dakika aralıkları, beklenen kart, iddaa karşılaştırması.

## Doğrulama sonuçları (walk-forward, sadece geçmiş veriyle tahmin)

| Test | Taban (frekans) RPS | Dixon-Coles RPS | + Şut/xG | 1X2 isabet |
|---|---|---|---|---|
| Süper Lig 2025-26 (261 maç) | 0.2232 | 0.1931 | **0.1926** | %50.6 |
| Süper Lig 2026-27 (82 maç) | 0.2414 | **0.1841** | 0.1870 | %64.6 |
| Premier League 2025-26 (330 maç) | 0.2290 | 0.2108 | **0.2092** | %48.5 |

İlk yarı sonucu (İY 1/X/2) tahmini, geçmiş İY frekanslarına göre:

| Test | Taban RPS | Zamanlama modeli RPS |
|---|---|---|
| Süper Lig 2025-26 | 0.2051 | **0.1950** |
| Süper Lig 2026-27 | 0.2212 | **0.1943** |
| Premier League 2025-26 | 0.2096 | **0.2006** |
| Premier League 2026-27 (90 maç) | **0.2105** | 0.2131 |

Hakem ve oyuncu durumu düzeltmelerinin etkisi şu an ölçülebilir değil (kadro verisi yalnızca güncel
sezonda var, test örneklemi ~80-90 maç ve farklar gürültü düzeyinde); veri biriktikçe `node cli.js test` ile yeniden kontrol edin.
Piyasa ağırlığı (%50) da henüz test edilmedi: geçmiş oranlar yalnızca bu sürümden itibaren arşivleniyor.

## Varsayımlar ve sınırlar

- Sarı kart ceza sınırları lig başına yaklaşık değerlerdir (`src/stats/player.js` → `YELLOW_LIMITS`; Süper Lig 4, çoğu lig 5). Kesin kararları federasyonlar verir.
- Hakem verisi yalnızca Süper Lig için (TFF); oyuncu verisi tüm liglerde **güncel sezon** için var.
- "Kadroda yok" bir tahmindir: rotasyon da aynı izi bırakır.
- ESPN resmi olmayan bir uç noktadır; biçimi değişirse `src/sources/espn.js` güncellenmelidir.
- Bu araç istatistiksel bir modeldir, sonuç garantisi vermez.

## Dosya yapısı

```
cli.js                    komut satırı arayüzü
src/sources/espn.js       ESPN veri çekici
src/sources/tff.js        TFF maç sayfası ayrıştırıcı
src/dataset.js            kaynakları birleştirip data/<lig>/matches.json yazar
src/stats/team.js         puan tablosu, takım profili, şut→xG vekili
src/stats/referee.js      hakem profilleri
src/stats/player.js       oyuncu tablosu, ceza riski, eksik oyuncu etkisi
src/models/dixonColes.js  model + skor matrisi
src/predict.js            düzeltmelerle tahmin
src/backtest.js           geriye dönük test
```

## Dönem raporu (Rapor sekmesi)

Seçilen dönemde (son hafta sonu Cuma–Pazartesi, son Avrupa kupası haftası Salı–Perşembe, son 7/30 gün veya
istenen tarih aralığı) oynanan maçlar, her maç günü yalnızca o güne kadarki maçlarla yeniden kurulan modelle
tarayıcıda tahmin edilir ve gerçekleşen skorlarla karşılaştırılır: 1/X/2, tahmini ve sürpriz skor, 2.5 Alt/Üst,
KG, gol beklentisi ve oranı arşivlenmiş maçlarda iddaa piyasasıyla kıyas. Rapor Word (.doc) olarak indirilebilir
veya yazdırılabilir. UEFA Şampiyonlar Ligi, Avrupa Ligi ve Konferans Ligi de ayrı "lig" olarak modellenir
(yalnızca o turnuvanın maçlarıyla; takımların lig formu bu modele girmez).
