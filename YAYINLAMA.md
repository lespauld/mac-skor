# Siteyi yayınlama ve erişimi kısıtlama

Site **statik**tir: sunucu gerekmez, model tarayıcıda çalışır. Veriyi her 2 saatte bir
GitHub Actions indirir ve siteyi **Cloudflare Pages**'te yeniden yayınlar.
Site **Cloudflare Access** ile kilitlidir: yalnızca izin verilen e-posta adresleri girebilir.
Maliyet: **0 TL** (Cloudflare Zero Trust ücretsiz paketi, 50 kullanıcıya kadar).

Adres: **https://mac-skor.pages.dev**

## Siteye nasıl girilir?
1. Adresi açın → Cloudflare Access giriş sayfası gelir.
2. E-posta adresinizi yazıp **Send login code**'a basın.
3. Adres izinli listedeyse e-postanıza 6 haneli kod gelir (10 dk geçerli). Kodu girin.
4. Oturum 24 saat açık kalır.

İzinli listede olmayan adrese kod gönderilmez.

## Kullanıcı eklemek / çıkarmak
Cloudflare paneli → **Zero Trust → Access controls → Policies → "Izinli e-postalar"** → Edit →
**Include → Emails** kutusuna adresi ekleyin ya da silin → Save.
(Başka bir yol: Access controls → Applications → mac-skor.pages.dev → Policies.)

## Yayın akışı nasıl çalışır?
- `.github/workflows/yayinla.yml`: 2 saatte bir, `main`'e her push'ta ve elle (Actions → Run workflow).
- Veriyi indirir, `dist/` klasörüne derler, `wrangler pages deploy` ile Cloudflare Pages'teki
  `mac-skor` projesine gönderir.
- Gerekli GitHub gizli değeri: **`CLOUDFLARE_API_TOKEN`** (Depo → Settings → Secrets and variables → Actions).
  Bu anahtarın yalnızca "Cloudflare Pages: Edit" yetkisi vardır. Yenilemek gerekirse:
  Cloudflare → My Profile → API Tokens → Create token → Account policy → Cloudflare Pages: Edit.
- Hesap kimliği iş akışı dosyasında yazılıdır (gizli değildir).

## Korunan adresler
Access uygulaması iki adresi kapsar:
- `mac-skor.pages.dev` (ana site)
- `*.mac-skor.pages.dev` (her yayının kendi önizleme adresi)

## (İsteğe bağlı) Kendi alan adınız
Cloudflare Registrar'dan (~10-11 $/yıl) bir alan adı alıp Pages projesine bağlayabilirsiniz:
Cloudflare → Workers & Pages → mac-skor → Custom domains. Bağladıktan sonra Access uygulamasına
o alan adını da ekleyin, yoksa yeni adres kilitsiz kalır.

## Notlar
- Eski GitHub Pages adresi (lespauld.github.io/mac-skor) kapatıldı.
- GitHub deposu herkese açık: kod görülebilir ama veriler ve site kilitli. Depoyu gizliye almak
  isterseniz GitHub Actions ücretsiz süresi ayda 2.000 dakikadır; 2 saatlik güncelleme bu sınıra
  yaklaşabilir.
- TFF sitesi yurt dışı sunuculara erişim vermezse hakem/oyuncu verisi o güncellemede eksik kalır.
- Yerel önizleme: `node server.js` → http://localhost:3210
