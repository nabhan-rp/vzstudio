# Dokumentasi Internal Hybrid Containers Azure + GHCR — VZ Media Studio

> Catatan: Dokumentasi teknis internal repositori GitHub dan **tidak ditampilkan** di antarmuka publik `studio.vz.gay` maupun `photo.vz.gay`.

## Arsitektur 2 Pool Container Modular (Cloudflare Containers + Azure Container Apps)

Untuk menjaga biaya tetap **$0 saat idle** (`minReplicas: 0`) dan menghindari penggunaan Azure Container Registry (ACR) berbayar, seluruh image kontainer dibangun otomatis via GitHub Actions dan disimpan gratis di **GitHub Container Registry (`ghcr.io`)**, lalu ditarik oleh **Azure Container Apps (Consumption)** sebagai *hybrid partner / failover* bagi Cloudflare Containers:

| Pool | Nama Azure App | Dockerfile | Port | Resource Azure (`minReplicas: 0`) | Worker Cloudflare Terkait | Fungsi Utama |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`media`** | `vzstudio-media` | `containers/motion-ffmpeg/Dockerfile` | `8081` | `2.0 vCPU` / `4 GiB RAM` (max 2) | `vzstudio-multimedia`, `vzstudio-mixer` | Render video timeline berat (FFmpeg 1080p/4K), split/merge klip, audio mastering (SoX/FluidSynth), persiapan HLS ke `video.vz.gay` |
| **`asset`** | `vzstudio-asset` | `containers/media-raw-archive/Dockerfile` | `8082` | `0.25 vCPU` / `0.5 GiB RAM` (max 4) | `vzstudio-design`, `vzphotos` | Dekode Camera RAW/HEIC/JXL (LibRaw/ImageMagick), rasterisasi SVG resolusi tinggi (`librsvg2`), hapus metadata GPS (`exiftool`), bundel `.vzstudio` |

> **R2 Custom CDN**: Kedua container menerima `R2_CDN_URL = "https://studio.vz.cdn.jajanserver.biz.id"` untuk aliran aset sementara (`vz-studio-temp`, retensi maks. 3 jam).

---

## 1. Build & Push Image Gratis ke GHCR (GitHub Actions)

Workflow **`.github/workflows/deploy-hybrid-containers.yml`** otomatis berjalan saat ada perubahan pada `containers/motion-ffmpeg/**`, `containers/media-raw-archive/**`, atau `infra/azure/**` (atau manual lewat tab **Actions → Run workflow**):

1. Membangun image `linux/amd64` untuk kedua pool dan mengirimkannya ke:
   - `ghcr.io/<owner>/<repo>-media:latest` (+ `:<git-sha>`)
   - `ghcr.io/<owner>/<repo>-asset:latest` (+ `:<git-sha>`)
2. Jika **Azure OIDC Federated Identity** dikonfigurasi di GitHub Repository **Settings → Secrets and variables → Actions → Variables**, workflow langsung memperbarui revisi `vzstudio-media` dan `vzstudio-asset` dengan `--min-replicas 0`:
   - `AZURE_CLIENT_ID`
   - `AZURE_TENANT_ID`
   - `AZURE_SUBSCRIPTION_ID`
   - `AZURE_RESOURCE_GROUP` *(default: `rg-vzstudio-hybrid-id`)*
   - `AZURE_APP_PREFIX` *(default: `vzstudio`)*
3. Opsional: saat menjalankan **Run workflow** manual, centang `deploy_cloudflare = true` (dengan GitHub Secrets `CLOUDFLARE_API_TOKEN` & `CLOUDFLARE_ACCOUNT_ID`) untuk sekaligus mendeploy seluruh **6 Cloudflare Workers** secara berurutan.

> **Tips GHCR Gratis**: Pastikan visibilitas package `*-media` dan `*-asset` di GitHub Packages disetel **Public** agar Azure Container Apps bisa menarik image tanpa perlu PAT (`GHCR_TOKEN`).

---

## 2. Provisioning Awal Azure for Students ($100) — Tanpa Instalasi Lokal

Jalankan langsung melalui **Azure Cloud Shell** (`https://shell.azure.com`, pilih Bash) sehingga tidak memakai ruang disk laptop Anda:

```bash
git clone https://github.com/nabhan-rp/<nama-repo-vzstudio>.git
cd <nama-repo-vzstudio>

# Sesuaikan GITHUB_REPO dengan nama repo GitHub Anda (lowercase)
GITHUB_OWNER=nabhan-rp \
GITHUB_REPO=<nama-repo-vzstudio> \
AZURE_LOCATION=indonesiacentral \
RESOURCE_GROUP=rg-vzstudio-hybrid-id \
ALERT_EMAIL=you@vz.gay \
bash infra/azure/setup-azure-edu.sh
```

Skrip di atas akan:
1. Membuat Resource Group `rg-vzstudio-hybrid-id` di region `indonesiacentral` (Jakarta — region resmi Azure for Students).
2. Men-deploy template **`infra/azure/container-apps.bicep`** berisi Log Analytics (dibatasi `0.1 GB/hari`) + 2 Consumption Container Apps (`vzstudio-media` & `vzstudio-asset`) dengan `minReplicas: 0`.
3. Memasang Budget Guardrail `$1/bulan` dan mencetak URL HTTPS keduanya untuk ditempel di **Cloudflare Dashboard → Workers & Pages → Settings → Variables and Secrets (Secret)**.

---

## 3. Rollout Cepat Revisi Terbaru (`infra/azure/script3.sh`)

Jika Anda ingin menarik ulang image GHCR `:latest` secara manual dari Azure Cloud Shell tanpa menunggu OIDC GitHub Actions:

```bash
GITHUB_OWNER=nabhan-rp \
GITHUB_REPO=<nama-repo-vzstudio> \
RESOURCE_GROUP=rg-vzstudio-hybrid-id \
bash infra/azure/script3.sh
```

Skrip secara otomatis membuat `--revision-suffix` unik (`r<YYMMDDHHMMSS>-<sha7>`) agar Azure pasti menarik layer image terbaru, menjaga `minReplicas: 0`, lalu mengecek endpoint `/health` kedua container.

---

## 4. Menghubungkan Endpoint Azure ke Cloudflare Workers (Via WebUI)

Buka **Cloudflare Dashboard → Workers & Pages → pilih Worker → Settings → Variables and Secrets → Add (Secret)**:

- Pada worker **`vzstudio-multimedia`**:
  - `MEDIA_WORKER_URL` = `https://vzstudio-media.<env>.indonesiacentral.azurecontainerapps.io`
  - `MEDIA_WORKER_SECRET` = *(nilai secret yang sama dengan Azure)*
  - `CALLBACK_HMAC_SECRET` = *(nilai secret yang sama dengan Azure)*
- Pada worker **`vzstudio-design`**:
  - `AZURE_ASSET_WORKER_URL` = `https://vzstudio-asset.<env>.indonesiacentral.azurecontainerapps.io`
  - `MEDIA_WORKER_SECRET` = *(sama dengan di atas)*
  - `CALLBACK_HMAC_SECRET` = *(sama dengan di atas)*
- Mode rotasi di `workers/vzstudio-multimedia/wrangler.toml`: `FFMPEG_ROUTING_MODE = "auto_rotate_hybrid"` (pembagian seimbang Cloudflare Containers + Azure failover otomatis).
