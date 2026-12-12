# Dokumentasi Internal Deployment VZ Media Studio (Cloudflare Workers Monorepo)

> Catatan: Berkas di folder `/docs` adalah dokumentasi internal repositori GitHub dan **tidak ditampilkan** di antarmuka web publik `studio.vz.gay` maupun `photo.vz.gay`.

## Arsitektur 1 Repositori, 6 Cloudflare Workers

Repositori ini menggunakan pola **monorepo multi-worker Cloudflare Workers Builds** (serupa pola `nabhan-rp/nurdb`) dengan satu bundel SPA React murni multi-slug (`dist/`) yang dibagikan lintas worker UI, plus 1 worker *headless* tanpa UI (`vzmedia`) untuk pratinjau sementara & handoff API:

| Pengaturan Build | Worker 1: `vzstudio` (`studio.vz.gay/*`) | Worker 2: `vzstudio-multimedia` (`studio.vz.gay/multimedia/*`) | Worker 3: `vzstudio-design` (`studio.vz.gay/design/*`) | Worker 4: `vzstudio-mixer` (`studio.vz.gay/mixer/*`) | Worker 5: `vzmedia` (`media.vz.gay/*`) | Worker 6: `vzphotos` (`photo.vz.gay/*`, `photos.vz.gay/*`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Permukaan UI** | **UI 1** — Hub / Landing Studio | **UI 1** — Editor Video & Audio | **UI 1** — Editor Foto & Kanvas | **UI 1** — Virtual DJ & Audio Mixer | **Tanpa UI** (Headless Preview & API) | **UI 2** — Papan Foto Mandiri (tanpa tautan Studio di navbar) |
| **Root Directory** | `/` | `/` | `/` | `/` | `/` | `/` |
| **Build Command** | `npm run build` | `npm run build` | `npm run build` | `npm run build` | *(kosong / tidak perlu)* | `npm run build` |
| **Deploy Command** | `npx wrangler deploy -c wrangler.toml` | `npx wrangler deploy -c workers/vzstudio-multimedia/wrangler.toml` | `npx wrangler deploy -c workers/vzstudio-design/wrangler.toml` | `npx wrangler deploy -c workers/vzstudio-mixer/wrangler.toml` | `npx wrangler deploy -c workers/vzmedia/wrangler.toml` | `npx wrangler deploy -c workers/vzphotos/wrangler.toml` |
| **Build Watch Paths (Include)** | `src/**`, `index.html`, `package.json`, `vite.config.ts`, `wrangler.toml`, `workers/vzstudio/**`, `workers/shared/**` | `src/**`, `index.html`, `package.json`, `vite.config.ts`, `workers/vzstudio-multimedia/**`, `workers/shared/**`, `containers/motion-ffmpeg/**` | `src/**`, `index.html`, `package.json`, `vite.config.ts`, `workers/vzstudio-design/**`, `workers/shared/**`, `containers/media-raw-archive/**` | `src/**`, `index.html`, `package.json`, `vite.config.ts`, `workers/vzstudio-mixer/**`, `workers/shared/**` | `workers/vzmedia/**`, `workers/shared/**`, `cloudflare/schema-studio.sql` | `src/**`, `index.html`, `package.json`, `vite.config.ts`, `workers/vzphotos/**`, `workers/shared/**` |
| **Build Watch Paths (Exclude)** | `docs/**`, `workers/vzmedia/**`, `workers/vzphotos/**` | `docs/**`, `workers/vzmedia/**`, `workers/vzphotos/**` | `docs/**`, `workers/vzmedia/**`, `workers/vzphotos/**` | `docs/**`, `workers/vzmedia/**`, `workers/vzphotos/**` | `docs/**`, `src/components/**` | `docs/**`, `workers/vzstudio/**`, `workers/vzmedia/**` |
| **Konfigurasi Wrangler** | `wrangler.toml` *(mirror: `workers/vzstudio/wrangler.toml`)* | `workers/vzstudio-multimedia/wrangler.toml` | `workers/vzstudio-design/wrangler.toml` | `workers/vzstudio-mixer/wrangler.toml` | `workers/vzmedia/wrangler.toml` | `workers/vzphotos/wrangler.toml` |
| **Zone Route (`vz.gay`)** | `studio.vz.gay/*` | `studio.vz.gay/multimedia/*` | `studio.vz.gay/design/*` | `studio.vz.gay/mixer/*` | `media.vz.gay/*` | `photo.vz.gay/*`, `photos.vz.gay/*` |

> **Catatan `vzmedia` ≠ `vzcdn`**: Worker `vzmedia` (`media.vz.gay/*`) khusus melayani pratinjau media sementara (auto-hapus maks. 3 jam), unggahan sementara dari editor, dan endpoint handoff ke `video.vz.gay` — **bukan** CDN publik statis (`vzcdn` / `cdn.vz.gay`).

---

## 1. Membuat Resource Cloudflare (D1, KV, R2 Sementara)

Jalankan sekali pada akun Cloudflare produksi Anda:

```bash
# 1. Buat D1 Database untuk ruang kolaborasi, indeks media sementara, papan VZ Photo & antrean handoff video
npx wrangler d1 create vz-studio-db
npx wrangler d1 execute vz-studio-db --remote --file=./cloudflare/schema-studio.sql

# 2. Buat KV Namespace untuk cache sesi, rate limit pencarian foto, dan token pratinjau jangka pendek
npx wrangler kv namespace create STUDIO_KV

# 3. Buat R2 Bucket khusus media sementara (strict 1–3 jam; penyimpanan permanen memakai BYOS cloud user)
npx wrangler r2 bucket create vz-studio-temp
```

Salin `database_id` D1 dan `id` KV hasil perintah di atas ke seluruh 7 berkas konfigurasi Wrangler:
- `wrangler.toml`
- `workers/vzstudio/wrangler.toml`
- `workers/vzstudio-multimedia/wrangler.toml`
- `workers/vzstudio-design/wrangler.toml`
- `workers/vzstudio-mixer/wrangler.toml`
- `workers/vzmedia/wrangler.toml`
- `workers/vzphotos/wrangler.toml`

> **Kebijakan Hemat R2 (Fase Awal BYOS)**: `vz-studio-temp` hanya menyimpan aset sementara dan dibersihkan otomatis setiap 15 menit via Cron Trigger (`*/15 * * * *`) dengan retensi maksimal 3 jam (`TEMP_RETENTION_SECONDS = "10800"`). Proyek dan media permanen pengguna disimpan di penyimpanan pribadi pilihan mereka (*Bring Your Own Storage*: Google Drive, OneDrive, Dropbox, Box, Yandex Disk, pCloud, MEGA, Sync.com, Nextcloud / Self-Hosted, S3 / S3-Compatible API, IPFS, Torrent/Magnet, atau folder lokal).

---

## 2. Konfigurasi DNS & Zone Routes (`vz.gay` — `AAAA 100::` Proxied)

Karena zona DNS `vz.gay` memakai pola `AAAA 100::` Proxied:

1. Pastikan seluruh subdomain berikut memiliki record DNS `AAAA` mengarah ke `100::` dengan status **Proxied** (awan oranye):
   - `studio.vz.gay`
   - `media.vz.gay`
   - `photo.vz.gay`
   - `photos.vz.gay`
2. Seluruh worker menggunakan `routes = [{ pattern = "...", zone_name = "vz.gay" }]` (*route type*, bukan `custom_domain = true`).
3. Cloudflare secara otomatis memprioritaskan route subpath yang lebih spesifik (`studio.vz.gay/multimedia/*`, `studio.vz.gay/design/*`, `studio.vz.gay/mixer/*`) dibandingkan catch-all `studio.vz.gay/*`.
4. Setiap worker UI menyuntikkan `<meta name="vz-ui-preset" content="...">` di sisi edge agar React SPA langsung merender preset yang sesuai (dan `photo.vz.gay` tampil terpisah tanpa tautan Studio di navbar atas).

---

## 3. Urutan Deploy Pertama (Durable Objects & Service Bindings)

Karena `vzstudio` menjadi tuan rumah Durable Object kolaborasi (`StudioCollabRoomDO`) yang direferensikan lewat `script_name = "vzstudio"` dan `vzmedia` direferensikan lewat Service Binding `[[services]] VZMEDIA`, lakukan deploy awal sesuai urutan berikut:

```bash
# 1. Build bundel SPA React murni sekali di root
npm run build

# 2. Deploy fondasi terlebih dahulu (vzmedia + vzstudio sebagai host Durable Object)
npm run deploy:vzmedia
npm run deploy:vzstudio

# 3. Deploy 3 worker editor studio & worker standalone VZ Photo
npm run deploy:vzstudio-multimedia
npm run deploy:vzstudio-design
npm run deploy:vzstudio-mixer
npm run deploy:vzphotos

# Atau sekaligus untuk deploy berikutnya:
npm run deploy:all
```

---

## 4. Secrets Produksi (Wajib Konsisten Antar Worker)

Jangan pernah menyertakan nilai secret ke Git. Atur via `wrangler secret put`:

```bash
# ── Worker vzstudio (root) ────────────────────────────────────────────────────
npx wrangler secret put SESSION_SECRET -c wrangler.toml
npx wrangler secret put INTERNAL_RPC_SECRET -c wrangler.toml
npx wrangler secret put CALLBACK_HMAC_SECRET -c wrangler.toml

# ── Worker vzmedia (media.vz.gay) ─────────────────────────────────────────────
npx wrangler secret put INTERNAL_RPC_SECRET -c workers/vzmedia/wrangler.toml
npx wrangler secret put CALLBACK_HMAC_SECRET -c workers/vzmedia/wrangler.toml

# ── Worker vzphotos (photo.vz.gay / photos.vz.gay) ───────────────────────────
npx wrangler secret put SESSION_SECRET -c workers/vzphotos/wrangler.toml
npx wrangler secret put INTERNAL_RPC_SECRET -c workers/vzphotos/wrangler.toml

# ── Worker vzstudio-multimedia (opsional hybrid Azure Container Apps overflow) ─
npx wrangler secret put SESSION_SECRET -c workers/vzstudio-multimedia/wrangler.toml
npx wrangler secret put MEDIA_WORKER_URL -c workers/vzstudio-multimedia/wrangler.toml
npx wrangler secret put MEDIA_WORKER_SECRET -c workers/vzstudio-multimedia/wrangler.toml

# ── Worker vzstudio-design & vzstudio-mixer ───────────────────────────────────
npx wrangler secret put SESSION_SECRET -c workers/vzstudio-design/wrangler.toml
npx wrangler secret put SESSION_SECRET -c workers/vzstudio-mixer/wrangler.toml
```

---

## 5. Integrasi OIDC Akun VZ (`accounts.vz.gay`)

Daftarkan client OIDC publik (`PKCE S256`) di basis data `vzaccounts`:

- `client_id`: `vzstudio`
- `client_type`: `public` (PKCE S256)
- `allowed_scopes`: `["openid", "profile", "email"]`
- `redirect_uris`:
  - `https://studio.vz.gay/auth/callback`
  - `https://photo.vz.gay/auth/callback`
  - `https://photos.vz.gay/auth/callback`
- Service Binding `[[services]] binding = "VZACCOUNTS" service = "vzaccounts"` sudah terpasang di seluruh worker untuk validasi JWKS/userinfo bebas latensi dan menghindari Error 1042 antar-worker dalam satu zona.

---

## 6. Hybrid Containers (Cloudflare Containers + Azure)

Untuk render berat yang melampaui kapasitas browser/WebCodecs:
- **`vzstudio-multimedia`** mengikat `MediaFfmpegContainer` (`containers/motion-ffmpeg/Dockerfile`, `standard-2`, `max_instances = 2`) dengan mode `FFMPEG_ROUTING_MODE = "auto_rotate_hybrid"` dan failover otomatis ke `MEDIA_WORKER_URL` (Azure Container Apps scale-to-zero) bila dikonfigurasi.
- **`vzstudio-design`** mengikat `AssetRawArchiveContainer` (`containers/media-raw-archive/Dockerfile`, `lite`, `max_instances = 4`) untuk pemrosesan Camera RAW / ImageMagick / vektor skala besar.
- Kedua kontainer langsung berhenti (*scale-to-zero*) setelah proses render dan unggahan sementara ke `vz-studio-temp` selesai.

---

## 7. Layanan Eksternal Mendatang: VZ Video (`video.vz.gay`)

Layanan **`vzvideo`** (`video.vz.gay/*`, PeerTube serverless hasil modifikasi ekosistem Cloudflare di repositori terpisah) berstatus *Coming Soon*, namun kontrak API integrasinya sudah disiapkan di `vzmedia` dan `vzstudio-multimedia`:
- `GET /api/v1/video/capabilities` — status layanan, backend penyimpanan didukung (`r2-byos`, `nostr-blossom`, `ipfs`, `odysee-lbry`, `hls-custom`), dan protokol (`ActivityPub`, `Nostr NIP-71`, `Blossom NIP-96`, `HLS`).
- `POST /api/v1/video/handoff` — membuat tiket handoff (`vzv-*`), template manifest HLS sementara di `media.vz.gay/p/<id>/master.m3u8`, dan draf event Nostr NIP-71 siap kirim saat `video.vz.gay` aktif.
