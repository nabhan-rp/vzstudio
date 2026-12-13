# Dokumentasi Internal Deployment VZ Media Studio (Cloudflare Workers Monorepo)

> Catatan: Berkas di folder `/docs` adalah dokumentasi internal repositori GitHub dan **tidak ditampilkan** di antarmuka web publik `studio.vz.gay` maupun `photo.vz.gay`.

## Arsitektur 1 Repositori, 6 Cloudflare Workers

Repositori ini dirancang untuk **deploy 100% melalui WebUI / GUI Cloudflare Dashboard (*Workers Builds* + GitHub Integration)** tanpa perlu memasang `wrangler` di komputer lokal Anda (menghindari error `ENOSPC` saat instalasi lokal). Satu bundel SPA React murni multi-slug (`dist/`) dibagikan ke 5 worker UI, ditambah 1 worker *headless* tanpa UI (`vzmedia`):

| Pengaturan Workers Builds (GUI) | Worker 1: `vzmedia` (`media.vz.gay/*`) | Worker 2: `vzstudio` (`studio.vz.gay/*`) | Worker 3: `vzstudio-multimedia` (`studio.vz.gay/multimedia/*`) | Worker 4: `vzstudio-design` (`studio.vz.gay/design/*`) | Worker 5: `vzstudio-mixer` (`studio.vz.gay/mixer/*`) | Worker 6: `vzphotos` (`photo.vz.gay/*`, `photos.vz.gay/*`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Urutan Buat di GUI** | **1 (Pertama)** — Service Binding `VZMEDIA` | **2 (Kedua)** — Host DO `StudioCollabRoomDO` | **3** | **4** | **5** | **6** |
| **Permukaan UI** | **Tanpa UI** (Headless Preview & API) | **UI 1** — Hub / Landing Studio | **UI 1** — Editor Video & Audio | **UI 1** — Editor Foto & Kanvas | **UI 1** — Virtual DJ & Audio Mixer | **UI 2** — Papan Foto Mandiri (tanpa tautan Studio di navbar) |
| **Root Directory** | `/` | `/` | `/` | `/` | `/` | `/` |
| **Build Command** | *(kosongkan)* | `npm run build` | `npm run build` | `npm run build` | `npm run build` | `npm run build` |
| **Deploy Command** | `npx wrangler deploy -c workers/vzmedia/wrangler.toml` | `npx wrangler deploy -c wrangler.toml` | `npx wrangler deploy -c workers/vzstudio-multimedia/wrangler.toml` | `npx wrangler deploy -c workers/vzstudio-design/wrangler.toml` | `npx wrangler deploy -c workers/vzstudio-mixer/wrangler.toml` | `npx wrangler deploy -c workers/vzphotos/wrangler.toml` |
| **Build Watch Paths (Include)** | `workers/vzmedia/**`, `workers/shared/**`, `cloudflare/schema-studio.sql` | `src/**`, `index.html`, `package.json`, `vite.config.ts`, `wrangler.toml`, `workers/vzstudio/**`, `workers/shared/**` | `src/**`, `index.html`, `package.json`, `vite.config.ts`, `workers/vzstudio-multimedia/**`, `workers/shared/**`, `containers/motion-ffmpeg/**` | `src/**`, `index.html`, `package.json`, `vite.config.ts`, `workers/vzstudio-design/**`, `workers/shared/**`, `containers/media-raw-archive/**` | `src/**`, `index.html`, `package.json`, `vite.config.ts`, `workers/vzstudio-mixer/**`, `workers/shared/**` | `src/**`, `index.html`, `package.json`, `vite.config.ts`, `workers/vzphotos/**`, `workers/shared/**` |
| **Build Watch Paths (Exclude)** | `docs/**`, `src/components/**` | `docs/**`, `workers/vzmedia/**`, `workers/vzphotos/**` | `docs/**`, `workers/vzmedia/**`, `workers/vzphotos/**` | `docs/**`, `workers/vzmedia/**`, `workers/vzphotos/**` | `docs/**`, `workers/vzmedia/**`, `workers/vzphotos/**` | `docs/**`, `workers/vzstudio/**`, `workers/vzmedia/**` |
| **Zone Route (`vz.gay`)** | `media.vz.gay/*` | `studio.vz.gay/*` | `studio.vz.gay/multimedia/*` | `studio.vz.gay/design/*` | `studio.vz.gay/mixer/*` | `photo.vz.gay/*`, `photos.vz.gay/*` |

> **Catatan `vzmedia` ≠ `vzcdn`**: `media.vz.gay/*` khusus untuk pratinjau media sementara (auto-hapus maks. 3 jam) dan handoff API `video.vz.gay`, bukan CDN publik `vzcdn`.  
> **Deploy Command Resmi Workers Builds**: Gunakan `npx wrangler deploy -c ...` agar Workers Builds selalu mengeksekusi Wrangler versi kompatibel tanpa perlu menambahkan `wrangler` ke mesin lokal Anda.

---

## Panduan Deploy 100% Lewat WebUI / GUI Cloudflare Dashboard (`dash.cloudflare.com`)

Seluruh langkah di bawah ini dilakukan langsung lewat browser tanpa CLI lokal sama sekali:

### Langkah 1 — Buat Resource D1, KV, dan R2 via GUI

1. **Buat D1 Database & Jalankan Schema SQL via GUI**:
   - Buka **Storage & Databases → D1 SQL Database → Create**.
   - Isi nama database: **`vz-studio-db`** → klik **Create**.
   - Salin **Database ID** yang muncul di halaman detail database.
   - Klik tab **Console** pada `vz-studio-db`, salin seluruh isi berkas `cloudflare/schema-studio.sql` dari GitHub, tempel ke kolom SQL, lalu klik **Execute**.
2. **Buat KV Namespace via GUI**:
   - Buka **Storage & Databases → Workers KV → Create a namespace**.
   - Isi nama: **`STUDIO_KV`** → klik **Add** → salin **Namespace ID**.
3. **Buat R2 Bucket Sementara + Custom Domain + Auto-Delete via GUI**:
   - Buka **R2 Object Storage → Create bucket**.
   - Isi nama: **`vz-studio-temp`** → klik **Create bucket**.
   - Masuk ke tab **Settings**:
     - Bagian **Custom Domains → Connect Domain**: masukkan **`studio.vz.cdn.jajanserver.biz.id`** → klik **Continue / Connect**.
     - Bagian **Object Lifecycle Rules → Add rule**: beri nama `auto-purge-temp`, prefix `temp/`, aksi **Delete uploaded objects after 1 day** *(sebagai jaring pengaman tambahan selain Cron Trigger 15 menit yang menghapus tepat 3 jam)*.

> **Kebijakan Hemat R2 (Fase Awal BYOS)**: `vz-studio-temp` (`studio.vz.cdn.jajanserver.biz.id`) hanya untuk aset sementara 1–3 jam. Proyek dan berkas permanen pengguna disimpan di penyimpanan pribadi pilihan pengguna (*Bring Your Own Storage*: Google Drive, OneDrive, Dropbox, Box, Yandex Disk, pCloud, MEGA, Sync.com, Nextcloud / Self-Hosted, S3 / S3-Compatible API, IPFS, Torrent/Magnet, atau folder lokal).

---

### Langkah 2 — Tempel `database_id` D1 & `id` KV ke Repo GitHub

Edit langsung via **GitHub Web Editor** (atau commit lokal) untuk mengganti placeholder `replace-with-d1-id` dan `replace-with-kv-id` pada 7 berkas berikut:
- `wrangler.toml`
- `workers/vzstudio/wrangler.toml`
- `workers/vzstudio-multimedia/wrangler.toml`
- `workers/vzstudio-design/wrangler.toml`
- `workers/vzstudio-mixer/wrangler.toml`
- `workers/vzmedia/wrangler.toml`
- `workers/vzphotos/wrangler.toml`

*(Semua berkas di atas sudah berisi `R2_CDN_URL = "https://studio.vz.cdn.jajanserver.biz.id"` dan `bucket_name = "vz-studio-temp"`.)*

---

### Langkah 3 — Pastikan Record DNS `vz.gay` (`AAAA 100::` Proxied)

Buka **Websites → `vz.gay` → DNS → Records** dan pastikan 4 record berikut aktif dengan status **Proxied** (awan oranye):
- `AAAA` | `studio` | `100::` | Proxied
- `AAAA` | `media` | `100::` | Proxied
- `AAAA` | `photo` | `100::` | Proxied
- `AAAA` | `photos` | `100::` | Proxied

Seluruh worker sudah menggunakan `routes = [{ pattern = "...", zone_name = "vz.gay" }]` sehingga rute subpath (`studio.vz.gay/multimedia/*`, `/design/*`, `/mixer/*`) otomatis diprioritaskan oleh Cloudflare di atas `studio.vz.gay/*`.

---

### Langkah 4 — Impor 6 Worker Lewat Workers Builds GUI (Ikuti Urutannya!)

Buka **Compute (Workers) → Workers & Pages → Create → Continue with GitHub**, lalu impor repositori ini **6 kali** sesuai urutan berikut agar Durable Object dan Service Binding langsung ditemukan saat deploy pertama:

1. **Worker 1 — `vzmedia` (Deploy Pertama!)**
   - Project name: `vzmedia`
   - Build command: *(kosongkan)*
   - Deploy command: `npx wrangler deploy -c workers/vzmedia/wrangler.toml`
   - Klik **Save and Deploy** → tunggu sampai status **Success**.
2. **Worker 2 — `vzstudio` (Deploy Kedua — Host Durable Object `StudioCollabRoomDO`)**
   - Project name: `vzstudio`
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy -c wrangler.toml`
   - Klik **Save and Deploy** → tunggu sampai status **Success**.
3. **Worker 3 — `vzstudio-multimedia`**
   - Project name: `vzstudio-multimedia`
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy -c workers/vzstudio-multimedia/wrangler.toml`
4. **Worker 4 — `vzstudio-design`**
   - Project name: `vzstudio-design`
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy -c workers/vzstudio-design/wrangler.toml`
5. **Worker 5 — `vzstudio-mixer`**
   - Project name: `vzstudio-mixer`
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy -c workers/vzstudio-mixer/wrangler.toml`
6. **Worker 6 — `vzphotos`**
   - Project name: `vzphotos`
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy -c workers/vzphotos/wrangler.toml`

> Setelah keenam worker dibuat, buka **Settings → Builds → Build Watch Paths** pada masing-masing worker dan isikan nilai **Include / Exclude** sesuai tabel di bagian atas agar perubahan pada 1 worker tidak memicu build ulang worker lain yang tidak terkait.

---

### Langkah 5 — Tambahkan Secrets Produksi via GUI (Tanpa CLI)

Pada setiap worker di **Workers & Pages → *(pilih Worker)* → Settings → Variables and Secrets → Add**, pilih tipe **Secret** (terenkripsi) lalu masukkan nilai acak 32+ karakter yang sama antar worker:

| Secret | Worker yang Membutuhkan | Fungsi |
| :--- | :--- | :--- |
| `SESSION_SECRET` | `vzstudio`, `vzstudio-multimedia`, `vzstudio-design`, `vzstudio-mixer`, `vzphotos` | Enkripsi AES-256-GCM cookie sesi HttpOnly terpisah (`vz_studio_session` untuk `studio.vz.gay`, `vz_photo_session` untuk `photo.vz.gay` — tanpa `Domain=.vz.gay`, anti auto-login) |
| `INTERNAL_RPC_SECRET` | `vzstudio`, `vzstudio-multimedia`, `vzstudio-design`, `vzstudio-mixer`, `vzmedia`, `vzphotos` | Autentikasi RPC internal Service Binding `VZACCOUNTS` (`accounts.vz.gay`) & `VZDASHBOARD` (`myaccount.vz.gay`) — wajib sama dengan `vzaccounts`/`vzdashboard` |
| `CALLBACK_HMAC_SECRET` | `vzstudio`, `vzmedia` | Verifikasi tanda tangan HMAC callback unggahan R2 sementara |
| `MEDIA_WORKER_URL` *(opsional)* | `vzstudio-multimedia` | Endpoint Azure Container Apps FFmpeg overflow *(lihat [`docs/azure-hybrid-deployment.md`](./azure-hybrid-deployment.md))* |
| `AZURE_ASSET_WORKER_URL` *(opsional)* | `vzstudio-design` | Endpoint Azure Container Apps ImageMagick/RAW overflow |
| `MEDIA_WORKER_SECRET` *(opsional)* | `vzstudio-multimedia`, `vzstudio-design` | Secret autentikasi ke container Azure overflow |

> **Anti Error 1042 (`*.vz.gay`)**: Pastikan worker **`vzaccounts`** dan **`vzdashboard`** sudah aktif di akun Cloudflare yang sama sebelum men-deploy 6 worker ini, karena seluruh 7 berkas `wrangler.toml` langsung mengikat Service Binding `VZACCOUNTS` → `vzaccounts` dan `VZDASHBOARD` → `vzdashboard` bersama flag `global_fetch_strictly_public`.

---

### Langkah 6 — Integrasi OIDC Akun VZ (`accounts.vz.gay`)

Daftarkan client OIDC publik (`PKCE S256`) di basis data `vzaccounts`:
- `client_id`: `vzstudio`
- `client_type`: `public` (`PKCE S256`)
- `allowed_scopes`: `["openid", "profile", "email"]`
- `redirect_uris`:
  - `https://studio.vz.gay/auth/callback`
  - `https://photo.vz.gay/auth/callback`
  - `https://photos.vz.gay/auth/callback`

---

### Troubleshooting: Error `ENOSPC` Saat Menjalankan `npx wrangler` di Laptop Linux (`/home` Terpisah)

Jika muncul **`ENOSPC: no space left on device`** di laptop lokal (misalnya Linux Mint dengan partisi `/home` terpisah yang hampir penuh padahal partisi `/` masih lega):
- Secara default `npx` menyimpan cache dan mengekstrak paket `wrangler`/`workerd` ke `~/.npm/_npx` di dalam partisi `/home`.
- **Solusi 1 (Disarankan — Zero Disk Lokal)**: Deploy langsung via **Cloudflare Dashboard WebUI (Workers Builds)** seperti langkah 1–5 di atas; seluruh proses `npm run build` dan `npx wrangler deploy` berjalan di container build Cloudflare (bukan di laptop Anda).
- **Solusi 2 (Jika suatu saat butuh CLI lokal di laptop)**: Arahkan cache `npm`/`npx` dan folder kerja sementara ke partisi `/` yang masih lega (misal `/var/tmp`):
  ```bash
  mkdir -p /var/tmp/npm-cache /var/tmp/tmp-work
  export npm_config_cache=/var/tmp/npm-cache
  export TMPDIR=/var/tmp/tmp-work
  npx wrangler --version
  ```

---

## Layanan Eksternal Mendatang: VZ Video (`video.vz.gay`)

Layanan **`vzvideo`** (`video.vz.gay/*`, PeerTube serverless hasil modifikasi ekosistem Cloudflare di repositori terpisah) berstatus *Coming Soon*, namun kontrak API integrasinya sudah disiapkan di `vzmedia` dan `vzstudio-multimedia`:
- `GET /api/v1/video/capabilities` — status layanan, backend penyimpanan didukung (`r2-byos`, `nostr-blossom`, `ipfs`, `odysee-lbry`, `hls-custom`), dan protokol (`ActivityPub`, `Nostr NIP-71`, `Blossom NIP-96`, `HLS`).
- `POST /api/v1/video/handoff` — membuat tiket handoff (`vzv-*`), template manifest HLS sementara di `media.vz.gay/p/<id>/master.m3u8`, dan draf event Nostr NIP-71 siap kirim saat `video.vz.gay` aktif.
