# Siteyi internette yayınlama (ücretsiz)

Site **statik**tir: sunucu gerekmez, model tarayıcıda çalışır. Veriyi her 6 saatte bir
GitHub Actions indirir ve siteyi GitHub Pages'te yeniden yayınlar. Maliyet: **0 TL**.

Sonuçta adresiniz: `https://KULLANICI-ADINIZ.github.io/mac-skor/`
(Depoya `KULLANICI-ADINIZ.github.io` adını verirseniz adres kısalır: `https://KULLANICI-ADINIZ.github.io`)

## 1. GitHub hesabı
https://github.com/signup adresinden ücretsiz hesap açın (varsa atlayın).

## 2. Depo (repository) oluşturun
1. https://github.com/new
2. Repository name: `mac-skor` (adresinizde bu görünür)
3. **Public** seçin (ücretsiz Pages için gerekli)
4. "Create repository"

## 3. Dosyaları yükleyin
**Yol A — Git ile (önerilir, sonraki güncellemeler tek komut):**
```powershell
winget install --id Git.Git -e
cd "C:\Users\90554\Desktop\Claude Klasör\mac-skor-analizi"
git init -b main
git add .
git commit -m "Maç Skoru Analizi"
git remote add origin https://github.com/KULLANICI-ADINIZ/mac-skor.git
git push -u origin main
```
(İlk `push`ta tarayıcıda GitHub girişi istenir.)

**Yol B — Tarayıcıdan sürükle-bırak (kurulum gerekmez):**
1. Depo sayfasında "uploading an existing file" bağlantısına tıklayın.
2. `mac-skor-analizi` klasörünün **içindekileri** (`data` ve `dist` hariç) sürükleyip bırakın, "Commit changes".
3. `.github` klasörü yüklenmediyse: "Add file → Create new file", ad olarak
   `.github/workflows/yayinla.yml` yazın ve bu projedeki aynı dosyanın içeriğini yapıştırın.

## 4. GitHub Pages'i açın
Depo → **Settings → Pages → Build and deployment → Source: "GitHub Actions"**.

## 5. İlk yayını başlatın
Depo → **Actions** → "Veriyi güncelle ve yayınla" → **Run workflow**.
İlk çalışma ~5-10 dk sürer (tüm ligler indirilir). Bitince adres iş akışının
"deploy" adımında ve Settings → Pages'te görünür. Sonrasında site her 6 saatte bir kendiliğinden güncellenir.

## 6. (İsteğe bağlı) Kendi alan adınız
Ücretsiz adres yeterli değilse yıllık ücretli bir alan adı alıp bağlayabilirsiniz:

| Seçenek | Yaklaşık yıllık ücret | Not |
|---|---|---|
| `.com` — Cloudflare Registrar | ~10-11 $ | Maliyetine satar, yenileme zammı yok |
| `.com` — Porkbun / Namecheap | ~10-13 $ | İlk yıl kampanyalı, yenilemede biraz artar |
| `.com.tr` — Türk kayıt firmaları (TRABİS) | Firmaya göre değişir | Türkçe destek, TL ile ödeme |

Fiyatlar değişebilir; satın almadan önce sitede kontrol edin.

Bağlama: Depo → Settings → Pages → **Custom domain** alanına alan adını yazın (ör. `macskor.com`),
sonra alan adı firmasının DNS panelinde şu kayıtları ekleyin:
- `CNAME` kaydı: `www` → `KULLANICI-ADINIZ.github.io`
- `A` kayıtları (kök alan adı için): `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`

Birkaç saat içinde aktif olur; "Enforce HTTPS" kutusunu işaretleyin.

## Notlar
- TFF sitesi yurt dışı sunuculara erişim vermezse hakem/oyuncu verisi o güncellemede eksik kalır;
  skor ve takım istatistikleri (ESPN) yine güncellenir. Actions günlüğünde `! TFF verisi alınamadı` satırı görünür.
- Veriler ESPN ve TFF'nin herkese açık sayfalarından alınır; siteyi ticari amaçla kullanacaksanız
  bu kaynakların kullanım koşullarını kontrol edin.
- Yerel önizleme: `node server.js` → http://localhost:3210
