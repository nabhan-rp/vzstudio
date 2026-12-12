# Kontrak API & Integrasi Ekosistem VZ Media Studio

> Catatan: Dokumentasi teknis internal repositori GitHub. Tidak ditampilkan pada antarmuka publik.

## 1. Pemetaan Domain & Multi-Slug React SPA

Meskipun berbasis React SPA murni (bukan Next.js atau PHP tradisional), router internal (`src/utils/studioRouter.ts`) memetakan kombinasi *hostname* + *path slug* secara deterministik agar setiap proyek, foto, dan papan memiliki URL bersih (*clean multi-slug URL*):

| Domain Produksi | Worker | Pola Multi-Slug | Fungsi |
| :--- | :--- | :--- | :--- |
| `studio.vz.gay` | `vzstudio` | `/`, `/storage`, `/auth/callback` | Portal Hub VZ Studio & Hub Penyimpanan Cloud Pribadi (BYOS) |
| `studio.vz.gay/multimedia/*` | `vzstudio-multimedia` | `/multimedia/:projectSlug` | Editor Video & Audio Multi-Track (gaya CapCut) + Handoff `video.vz.gay` |
| `studio.vz.gay/design/*` | `vzstudio-design` | `/design/:projectSlug` | Editor Foto & Kanvas Grafis Berlapis (gaya Photoshop + Canva) |
| `studio.vz.gay/mixer/*` | `vzstudio-mixer` | `/mixer/:projectSlug` | Studio Mixer & Virtual DJ Dual-Deck + Perekam WAV |
| `media.vz.gay/*` | `vzmedia` | `/p/:token`, `/api/v1/media/*`, `/api/v1/video/*` | Gateway Pratinjau Media Sementara (**Tanpa UI**, bukan `cdn.vz.gay`) |
| `photo.vz.gay/*` & `photos.vz.gay/*` | `vzphotos` | `/`, `/p/:slug`, `/boards`, `/board/:slug`, `/search`, `/upload` | Papan Inspirasi Visual Mandiri, Hosting Gambar & Pencarian Foto Web |

---

## 2. Ringkasan Endpoint REST & WebSocket

### A. Kolaborasi Real-Time (`StudioCollabRoomDO`)
- `GET /ws/collab?room=<slug>&studio=<design|multimedia|mixer>&name=<displayName>`
  - Di produksi: diarahkan langsung ke Cloudflare Durable Object `StudioCollabRoomDO` (hosted di worker `vzstudio`).
  - Di lokal (`server.ts`): dilayani oleh `ws` WebSocketServer dengan sinkronisasi *presence*, kursor, dan *state patch* per ruangan.

### B. Gateway Media Sementara (`vzmedia` — `media.vz.gay/*`)
- `GET /api/v1/media/health` — Cek kesehatan worker `vzmedia` (`ui: false`, `r2CdnUrl: https://studio.vz.cdn.jajanserver.biz.id`, jumlah objek sementara aktif, `retentionHours: 3`).
- `POST /api/v1/media/temp-upload` — Menyimpan media sementara berbatas ukuran & tipe MIME (auto-hapus maks. 3 jam), mengembalikan `previewUrl`, `canonicalMediaUrl` (`https://media.vz.gay/p/<token>`), dan `r2CdnUrl` (`https://studio.vz.cdn.jajanserver.biz.id/temp/<token>`).
- `GET /media/p/:token` (atau `GET /p/:token` pada host `media.vz.gay`) — Menyajikan biner media sementara dengan header `X-Content-Type-Options: nosniff` dan `Cache-Control: public, max-age=1800`.

### C. Platform Foto Mandiri & Pencarian Web (`vzphotos` — `photo.vz.gay/*`)
- `GET /api/v1/photos` — Daftar galeri publik VZ Photo (mendukung filter kategori & pencarian teks).
- `POST /api/v1/photos` — Mengunggah gambar baru (langsung dari halaman Unggah VZ Photo maupun publikasi dari Studio Desain) dan mengembalikan tautan langsung, Markdown, HTML, serta BBCode.
- `GET /api/v1/photos/boards` & `POST /api/v1/photos/boards` — Membaca & membuat papan kurasi (gaya Pinterest).
- `POST /api/v1/photos/boards/:boardId/pins` — Menyimpan (*pin*) foto dari galeri maupun hasil pencarian internet ke papan pilihan.
- `GET /api/v1/photos/search?q=<query>&source=<all|pinterest|wikimedia|openverse|community>` — API Pencarian Foto Lintas Internet agregat (Pinterest, Wikimedia Commons, Openverse Creative Commons, dan Komunitas VZ Photo) lengkap dengan validasi anti-SSRF dan pembersihan URL.

### D. Kesiapan Kontrak VZ Video (`video.vz.gay` — *Coming Soon*)
- `GET /api/v1/video/capabilities` — Kemampuan layanan & dukungan multi-storage PeerTube serverless (`r2-byos`, `nostr-blossom`, `ipfs`, `odysee-lbry`, `hls-custom`).
- `POST /api/v1/video/handoff` — Mendaftarkan paket proyek dari `studio.vz.gay/multimedia/*` ke antrean publikasi `video.vz.gay`, menghasilkan `handoffId`, `publishUrl`, template HLS `media.vz.gay`, dan draf event `Nostr NIP-71` (`kind: 34235`).

---

## 3. Arsitektur Bring Your Own Storage (BYOS)

Untuk menghemat kuota R2 pada fase awal, seluruh proyek `.vzstudio` (arsip ZIP portabel) dan berkas kerja permanen disimpan di penyimpanan milik pengguna sendiri:
- **Cloud Konsumen**: Google Drive, Microsoft OneDrive, Dropbox, Box, Yandex Disk, pCloud, MEGA, Sync.com.
- **Self-Hosted & Terdesentralisasi**: Nextcloud & Nextcloud Self-Hosted (WebDAV), S3 / S3-Compatible API (Cloudflare R2 pribadi, MinIO, Wasabi, Backblaze B2), IPFS (`ipfs://` / gateway publik), BitTorrent / Magnet URI, serta folder lokal perangkat (*File System Access API* / unduh paket `.vzstudio`).
- Seluruh URL endpoint kustom (Nextcloud/S3/BYOS) divalidasi oleh penjaga anti-SSRF agar tidak menerima IP privat, localhost, maupun endpoint metadata cloud.
