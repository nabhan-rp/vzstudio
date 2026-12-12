# Dokumentasi Internal — VZ Media Studio (`studio.vz.gay` · `media.vz.gay` · `photo.vz.gay`)

> Catatan: Seluruh berkas di folder `/docs` adalah dokumentasi teknis internal repositori GitHub dan **tidak ditampilkan** di antarmuka publik `studio.vz.gay` maupun `photo.vz.gay`.

## Daftar Panduan

1. **[`cloudflare-deployment.md`](./cloudflare-deployment.md)** — Panduan deploy monorepo **6 Cloudflare Workers** (`vzmedia`, `vzstudio`, `vzstudio-multimedia`, `vzstudio-design`, `vzstudio-mixer`, `vzphotos`) 100% melalui **Cloudflare Dashboard WebUI (Workers Builds)**, konfigurasi D1/KV/R2 sementara (`studio.vz.cdn.jajanserver.biz.id`), DNS `AAAA 100::` Proxied, dan urutan deploy awal.
2. **[`oauth-setup.md`](./oauth-setup.md)** — Panduan setup lengkap **OAuth API & SSO**: registrasi OIDC Akun VZ (`accounts.vz.gay`), integrasi `myaccount.vz.gay` (`vzdashboard`), konfigurasi portal developer 13 penyedia Cloud Storage pribadi (*Bring Your Own Storage* — Google Drive, OneDrive, Dropbox, Box, Yandex Disk, pCloud, MEGA, Sync.com, Nextcloud/Self-Hosted, S3/S3-Compatible, IPFS, Torrent), serta API pencarian foto web (`photo.vz.gay/search`).
3. **[`azure-hybrid-deployment.md`](./azure-hybrid-deployment.md)** — Panduan provisioning dan rollout 2 pool container hybrid (`vzstudio-media` & `vzstudio-asset`, `minReplicas: 0`) di **Azure for Students Container Apps** menggunakan **GHCR gratis** dan **Azure Cloud Shell**.
4. **[`api-and-ecosystem-contract.md`](./api-and-ecosystem-contract.md)** — Pemetaan multi-slug SPA React murni, ringkasan endpoint REST/WebSocket (`StudioCollabRoomDO`, `vzmedia`, `vzphotos`), dan kesiapan kontrak handoff menuju `video.vz.gay` (`vzvideo`).
