# VZ Media Studio (`studio.vz.gay`) — Cross-Ecosystem Sync Contract

Dokumen ini menjadi kontrak integrasi resmi antara monorepo **VZ Media Studio** (`studio.vz.gay`, `media.vz.gay`, `photo.vz.gay`) dengan layanan ekosistem **`vz.gay`** lainnya (dioperasikan oleh **PT Galeri Langkah Bahagia Yuwana / "galbay"**).

Lihat panduan lengkap deploy monorepo 6 Cloudflare Workers di [`docs/cloudflare-deployment.md`](./docs/cloudflare-deployment.md) dan spesifikasi API di [`docs/api-and-ecosystem-contract.md`](./docs/api-and-ecosystem-contract.md).

## 1. Pemetaan 6 Worker Monorepo

| Worker | Route Zona `vz.gay` | Preset | Catatan |
| :--- | :--- | :--- | :--- |
| `vzstudio` | `studio.vz.gay/*` | UI 1 (Hub) | Host Durable Object `StudioCollabRoomDO` & portal hub seperti `desk.vz.gay` |
| `vzstudio-multimedia` | `studio.vz.gay/multimedia/*` | UI 1 (Multimedia) | Editor video & audio multi-track + `MediaFfmpegContainer` (hybrid Azure) |
| `vzstudio-design` | `studio.vz.gay/design/*` | UI 1 (Design) | Editor foto & kanvas berlapis + `AssetRawArchiveContainer` |
| `vzstudio-mixer` | `studio.vz.gay/mixer/*` | UI 1 (Mixer) | Studio Virtual DJ dual-deck & perekam remix WAV |
| `vzmedia` | `media.vz.gay/*` | **Tanpa UI** | Gateway pratinjau sementara (auto-hapus maks. 3 jam, berbeda dari `cdn.vz.gay`) |
| `vzphotos` | `photo.vz.gay/*`, `photos.vz.gay/*` | UI 2 (Mandiri) | Papan foto gaya Pinterest/Imgur + API Pencarian Foto Web tanpa tautan Studio di navbar |

## 2. Integrasi Lintas Layanan Ekosistem

- **Akun VZ (`accounts.vz.gay` / `myaccount.vz.gay`)**: Autentikasi OIDC 1.0 + PKCE (`client_id: vzstudio`) dan Cloudflare Service Binding `VZACCOUNTS`.
- **VZ Desk (`desk.vz.gay`) & VZ Builder (`builder.vz.gay`)**: Pola kolaborasi real-time berbasis Cloudflare Durable Objects (`StudioCollabRoomDO`) serta pertukaran paket portabel `.vzstudio`.
- **VZ Video (`video.vz.gay` — *Coming Soon*)**: Handoff video dari `studio.vz.gay/multimedia/*` via `POST /api/v1/video/handoff` dengan dukungan multi-storage PeerTube serverless (`r2-byos`, `nostr-blossom`, `ipfs`, `odysee-lbry`, `hls-custom`) dan draf event Nostr NIP-71.
- **Penyimpanan Pribadi Pengguna (BYOS)**: R2 `vz-studio-temp` dibatasi hanya untuk media sementara (1–3 jam). Berkas permanen pengguna terhubung ke Google Drive, OneDrive, Dropbox, Box, Yandex Disk, pCloud, MEGA, Sync.com, Nextcloud (+ Self-Hosted), S3/S3-Compatible API, IPFS, Torrent/Magnet, atau folder lokal.
