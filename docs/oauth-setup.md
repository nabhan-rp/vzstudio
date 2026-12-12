# Panduan Setup OAuth API, Cloud Storage (BYOS) & Integrasi Ekosistem — VZ Media Studio

> Catatan: Dokumen internal repositori GitHub dan **tidak ditampilkan** di antarmuka web publik `studio.vz.gay` maupun `photo.vz.gay`.

Dokumen ini berisi panduan langkah demi langkah (*plug-and-play*) untuk mendaftarkan dan mengonfigurasi:
1. **Autentikasi SSO Akun VZ (`accounts.vz.gay`)** + integrasi profil & sesi ke **`myaccount.vz.gay` (`vzdashboard`)**.
2. **OAuth & API Penyimpanan Pribadi Pengguna (*Bring Your Own Storage / BYOS*)** agar berkas permanen proyek `.vzstudio`, video, foto, dan audio tersimpan di cloud pribadi pengguna (Google Drive, OneDrive, Dropbox, Box, Yandex Disk, pCloud, MEGA, Sync.com, Nextcloud / Self-Hosted, S3 / S3-Compatible, IPFS, Torrent/Magnet) sementara R2 `vz-studio-temp` (`studio.vz.cdn.jajanserver.biz.id`) hanya dipakai untuk temp 1–3 jam.
3. **API Pencarian Foto Lintas Web** (`photo.vz.gay/search` — Pinterest, Wikimedia Commons, Openverse CC, dan Komunitas VZ Photo).

---

## Ringkasan Callback URL & Variabel Produksi (Plug & Play)

| Penyedia | Jenis Integrasi | Callback / Redirect URI Produksi | Variabel / Secret Cloudflare |
| :--- | :--- | :--- | :--- |
| **Akun VZ (OIDC)** | OIDC 1.0 + PKCE (`S256`) + Service Binding | `https://studio.vz.gay/auth/callback`<br>`https://photo.vz.gay/auth/callback`<br>`https://photos.vz.gay/auth/callback` | `[vars]`: `VZ_ACCOUNTS_ISSUER`, `VZ_OIDC_CLIENT_ID=vzstudio`<br>`Secret`: `SESSION_SECRET`, `INTERNAL_RPC_SECRET` |
| **Google Drive** | OAuth 2.0 + PKCE (Client-Side SPA) | `https://studio.vz.gay/storage`<br>`https://studio.vz.gay/auth/byos/google/callback` | `VITE_GOOGLE_DRIVE_CLIENT_ID` *(publik — tanpa client secret di browser)* |
| **Microsoft OneDrive** | Entra ID v2.0 SPA + PKCE | `https://studio.vz.gay/storage`<br>`https://studio.vz.gay/auth/byos/onedrive/callback` | `VITE_ONEDRIVE_CLIENT_ID` |
| **Dropbox** | OAuth 2.0 + PKCE (Scoped App Folder) | `https://studio.vz.gay/storage`<br>`https://studio.vz.gay/auth/byos/dropbox/callback` | `VITE_DROPBOX_APP_KEY` |
| **Box** | OAuth 2.0 + PKCE | `https://studio.vz.gay/storage`<br>`https://studio.vz.gay/auth/byos/box/callback` | `VITE_BOX_CLIENT_ID` |
| **Yandex Disk** | Yandex ID OAuth 2.0 | `https://studio.vz.gay/storage`<br>`https://studio.vz.gay/auth/byos/yandex/callback` | `VITE_YANDEX_DISK_CLIENT_ID` |
| **pCloud** | pCloud OAuth 2.0 (`my.pcloud.com` / EU) | `https://studio.vz.gay/storage`<br>`https://studio.vz.gay/auth/byos/pcloud/callback` | `VITE_PCLOUD_CLIENT_ID` |
| **MEGA** | Client-Side E2EE / Paket `.vzstudio` | *(tanpa redirect server — koneksi langsung browser)* | *(tidak perlu secret server)* |
| **Sync.com** | Zero-Knowledge Sync / Folder `.vzstudio` | *(tanpa redirect server)* | *(tidak perlu secret server)* |
| **Nextcloud (+ Self-Hosted)** | WebDAV / App Password / OAuth2 | Endpoint HTTPS publik user + CORS `https://studio.vz.gay` | Dikelola masing-masing user di `/storage` (validasi anti-SSRF aktif) |
| **S3 / S3-Compatible** | Presigned URL / S3 API (R2, MinIO, B2, Wasabi) | Endpoint HTTPS publik bucket + CORS `https://studio.vz.gay` | Dikelola masing-masing user di `/storage` (validasi anti-SSRF aktif) |
| **IPFS** | Pinata / Web3.Storage / Kubo Gateway | Gateway HTTPS publik / `ipfs://` CID | Dikelola masing-masing user di `/storage` |
| **BitTorrent / Magnet** | WebTorrent / Magnet URI | `magnet:?xt=urn:btih:...` | *(client-side / P2P)* |
| **Openverse Photo API** *(opsional)* | OAuth2 Client Credentials (Server-Side) | *(tanpa redirect — token otomatis di `vzphotos`)* | *(opsional Secret di `vzphotos`)* `OPENVERSE_CLIENT_ID`, `OPENVERSE_CLIENT_SECRET` |

> **URL Legal Standar untuk Semua Portal Developer:**
> - **Homepage / Website URL:** `https://studio.vz.gay` *(atau `https://photo.vz.gay` khusus aplikasi foto)*
> - **Privacy Policy URL:** `https://vz.gay/legal/privacy`
> - **Terms of Service URL:** `https://vz.gay/legal/terms`
> - **Support / Data Deletion URL:** `https://support.vz.gay`

> **Catatan Keamanan Client-Side OAuth (BYOS):**
> - Seluruh variabel berawalan `VITE_*` hanya boleh berisi **Public OAuth Client ID / App Key** (alur PKCE `S256` untuk SPA). **Jangan pernah** menaruh `CLIENT_SECRET`, private key, atau secret Cloudflare di variabel `VITE_*`.
> - Untuk mengaktifkan variabel `VITE_*` di **Cloudflare Dashboard WebUI (Workers Builds)**: buka **Workers & Pages → pilih Worker (`vzstudio`, `vzstudio-multimedia`, `vzstudio-design`, `vzstudio-mixer`) → Settings → Build → Variables and Secrets (Build variables)** → tambahkan `VITE_*` lalu picu *Retry deployment* agar nilai ikut masuk ke hasil `npm run build`.

---

## 0. Setup SSO Akun VZ (`accounts.vz.gay`) & Integrasi `vzdashboard` (`myaccount.vz.gay`)

### A. Daftarkan Client OIDC `vzstudio` di Database `vzaccounts`
Buka Cloudflare Dashboard → **D1 SQL Database → `vzaccounts-db` → Console** (tanpa CLI lokal!), pastikan client `vzstudio` terdaftar pada tabel client OIDC `vzaccounts`:

- **`client_id`**: `vzstudio`
- **`client_name`**: `VZ Media Studio & VZ Photo`
- **`client_type`**: `public` *(PKCE `S256`, tanpa client secret di browser)*
- **`allowed_scopes`**: `["openid", "profile", "email"]`
- **`redirect_uris`**:
  - `https://studio.vz.gay/auth/callback`
  - `https://photo.vz.gay/auth/callback`
  - `https://photos.vz.gay/auth/callback`
  - `http://localhost:3000/auth/callback` *(khusus pengujian lokal)*

### B. Verifikasi Service Binding & Secrets (Zero Error 1042)
1. Seluruh 6 `wrangler.toml` sudah memasang Service Binding:
   ```toml
   [[services]]
   binding = "VZACCOUNTS"
   service = "vzaccounts"
   ```
   sehingga verifikasi JWKS (ES256) dan `/oauth/userinfo` berjalan langsung di jaringan internal Cloudflare tanpa latensi HTTP publik.
2. Di **Cloudflare Dashboard GUI → Settings → Variables and Secrets (Secret)** pada worker `vzstudio`, `vzmedia`, dan `vzphotos`, pastikan **`INTERNAL_RPC_SECRET`** bernilai **sama persis** dengan `INTERNAL_RPC_SECRET` pada worker `vzaccounts` dan `vzdashboard`.
3. Untuk mengintegrasikan ringkasan proyek VZ Media Studio & galeri VZ Photo ke **`myaccount.vz.gay` (`vzdashboard`)** secara *strictly read-only*, tambahkan Service Binding opsional di `vzdashboard/wrangler.toml` setelah `vzstudio` aktif:
   ```toml
   [[services]]
   binding = "VZSTUDIO"
   service = "vzstudio"
   ```

---

## 1. Google Drive API (Google Cloud Console — Client-Side PKCE)

Digunakan untuk membuka dan menyimpan proyek `.vzstudio`, media video/audio, serta hasil ekspor langsung ke folder Google Drive pribadi pengguna (hemat R2).

1. Buka **[Google Cloud Console — APIs & Services](https://console.cloud.google.com/apis/library)**:
   - Buat/pilih project khusus OAuth publik (bukan Firebase/GCP hosting — aplikasi tetap berjalan 100% di Cloudflare).
   - Klik **Enable APIs and Services** → aktifkan **Google Drive API** (dan opsional **Google Picker API**).
2. Konfigurasikan **OAuth consent screen**:
   - User Type: **External**.
   - App name: `VZ Media Studio`.
   - Authorized domains: `vz.gay`.
   - Scopes (pilih yang paling minim & aman agar tidak butuh audit ketat):
     - `https://www.googleapis.com/auth/drive.file` *(hanya akses berkas yang dibuat/dibuka pengguna di VZ Media Studio — tidak membaca seluruh isi Drive user!)*
   - Publikasikan status ke **In Production**.
3. Buka **Credentials → Create Credentials → OAuth client ID** → tipe **Web application**:
   - **Authorized JavaScript origins:**
     - `https://studio.vz.gay`
     - `http://localhost:3000` *(opsional dev lokal)*
   - **Authorized redirect URIs:**
     - `https://studio.vz.gay/storage`
     - `https://studio.vz.gay/auth/byos/google/callback`
4. Salin **Client ID** (`*.apps.googleusercontent.com`) dan pasang sebagai Build Variable di Cloudflare Dashboard GUI:
   - `VITE_GOOGLE_DRIVE_CLIENT_ID=<client-id-anda>`

---

## 2. Microsoft OneDrive (Microsoft Entra ID / Graph API)

1. Buka **[Microsoft Entra Admin Center — App registrations](https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade)** → **New registration**.
2. Nama: `VZ Media Studio`.
3. Supported account types: **Accounts in any organizational directory and personal Microsoft accounts** (agar akun Outlook/Hotmail/Live pribadi & akun kampus Microsoft 365 bisa masuk).
4. **Redirect URI**: pilih platform **Single-page application (SPA)** → masukkan:
   - `https://studio.vz.gay/storage`
   - `https://studio.vz.gay/auth/byos/onedrive/callback`
5. Buka **API permissions → Add a permission → Microsoft Graph → Delegated permissions**:
   - `Files.ReadWrite.AppFolder` *(disarankan — terisolasi ke folder aplikasi)* atau `Files.ReadWrite`
   - `User.Read`, `offline_access`
6. Salin **Application (client) ID** lalu pasang sebagai Build Variable di Cloudflare Dashboard GUI:
   - `VITE_ONEDRIVE_CLIENT_ID=<application-client-id>`

---

## 3. Dropbox API (App Console — PKCE SPA)

1. Buka **[Dropbox App Console](https://www.dropbox.com/developers/apps)** → **Create app**.
2. Choose an API: **Scoped access**.
3. Choose the type of access: **App folder** *(disarankan agar terisolasi ke `/Apps/VZ Media Studio` dan lebih ramah privasi)*.
4. Buka tab **Permissions** dan centang:
   - `files.metadata.read`, `files.metadata.write`
   - `files.content.read`, `files.content.write`
5. Buka tab **Settings → OAuth 2**:
   - **Redirect URIs:**
     - `https://studio.vz.gay/storage`
     - `https://studio.vz.gay/auth/byos/dropbox/callback`
   - **Allow public clients (Implicit Grant & PKCE):** **Allow**.
6. Salin **App key** (bukan App secret) dan pasang di Cloudflare Dashboard GUI:
   - `VITE_DROPBOX_APP_KEY=<dropbox-app-key>`

---

## 4. Box (Box Developer Console — OAuth 2.0 + PKCE)

1. Buka **[Box Developer Console](https://app.box.com/developers/console)** → **Create New App → Custom App → User Authentication (OAuth 2.0)**.
2. Pada tab **Configuration**:
   - **OAuth 2.0 Redirect URI:** `https://studio.vz.gay/storage`
   - **CORS Domains:** `https://studio.vz.gay`
   - **Application Scopes:** centang `Read all files and folders` & `Write all files and folders`.
3. Salin **Client ID** dan pasang di Cloudflare Dashboard GUI:
   - `VITE_BOX_CLIENT_ID=<box-client-id>`

---

## 5. Yandex Disk (`oauth.yandex.com`)

1. Buka **[Yandex OAuth Console](https://oauth.yandex.com/client/new)** → **Create new app**.
2. Platform: **Web services**.
3. **Redirect URI:**
   - `https://studio.vz.gay/storage`
   - `https://studio.vz.gay/auth/byos/yandex/callback`
4. **Data access (Scopes)**:
   - `cloud_api:disk.app_folder` *(akses folder khusus aplikasi di Yandex Disk)*
   - `cloud_api:disk.read` & `cloud_api:disk.write` *(jika ingin akses folder penuh)*
5. Salin **ClientID** dan pasang di Cloudflare Dashboard GUI:
   - `VITE_YANDEX_DISK_CLIENT_ID=<yandex-client-id>`

---

## 6. pCloud OAuth 2.0 (`docs.pcloud.com`)

1. Buka **[pCloud My Apps Console](https://docs.pcloud.com/my_apps/)** → **New App**.
2. **Redirect URI:**
   - `https://studio.vz.gay/storage`
   - `https://studio.vz.gay/auth/byos/pcloud/callback`
3. Access level: **App Folder** (atau *Full pCloud Access* sesuai kebutuhan).
4. Salin **Client ID** dan pasang di Cloudflare Dashboard GUI:
   - `VITE_PCLOUD_CLIENT_ID=<pcloud-client-id>`
5. *Catatan Regional*: pCloud otomatis mengembalikan parameter `locationid` (`1` = US `api.pcloud.com`, `2` = EU `eapi.pcloud.com`) pada callback OAuth.

---

## 7. Nextcloud & Nextcloud Self-Hosted (WebDAV / OAuth2)

Pengguna dapat menghubungkan server Nextcloud publik maupun *self-hosted* miliknya sendiri langsung di **`https://studio.vz.gay/storage`** tanpa konfigurasi admin pusat:

1. **Syarat Keamanan Endpoint**:
   - Wajib menggunakan `https://` dengan domain publik valid. Alamat IP privat (`127.0.0.1`, `10.x`, `172.16-31.x`, `192.168.x`), `localhost`, dan metadata cloud otomatis ditolak oleh validasi anti-SSRF.
2. **Membuat App Password di Nextcloud**:
   - Masuk ke Nextcloud → **Personal settings → Security → Devices & sessions → Create new app password** (beri nama `VZ Media Studio`).
3. **Mengizinkan CORS pada Server Nextcloud Self-Hosted** (agar browser dapat baca/tulis WebDAV langsung ke `/remote.php/dav/files/<username>/`):
   - Tambahkan header CORS pada reverse proxy (Nginx/Caddy/Cloudflare Transform Rule):
     - `Access-Control-Allow-Origin: https://studio.vz.gay`
     - `Access-Control-Allow-Methods: GET, PUT, POST, DELETE, PROPFIND, MKCOL, OPTIONS`
     - `Access-Control-Allow-Headers: Authorization, Content-Type, Depth`

---

## 8. S3 / S3-Compatible API (Cloudflare R2 Pribadi User, MinIO, Backblaze B2, Wasabi)

Pengguna dapat menghubungkan bucket S3-compatible miliknya sendiri di `/storage`:
1. Buat *Access Key* khusus 1 bucket (prinsip *least privilege*).
2. Pasang kebijakan **CORS Policy** pada bucket agar `https://studio.vz.gay` dapat mengunggah/mengunduh berkas `.vzstudio` & media langsung dari browser:
   ```json
   [
     {
       "AllowedOrigins": ["https://studio.vz.gay"],
       "AllowedMethods": ["GET", "PUT", "HEAD"],
       "AllowedHeaders": ["*"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

---

## 9. MEGA, Sync.com, IPFS, BitTorrent / Magnet & Local Folder

- **MEGA & Sync.com**: Gunakan mode sinkronisasi arsip portabel `.vzstudio` atau folder lokal yang tersinkron dengan desktop client MEGA/Sync untuk menjaga enkripsi *zero-knowledge*.
- **IPFS**: Masukkan URL gateway HTTPS publik (`https://ipfs.io/ipfs/` atau gateway Pinata/Cloudflare pribadi Anda) dan CID aset/proyek.
- **BitTorrent / Magnet URI**: Masukkan tautan `magnet:?xt=urn:btih:...` sebagai sumber aset/distribusi P2P.
- **Folder Lokal (BYOS)**: Bekerja langsung via browser *File System Access API* atau ekspor/impor bundel `.vzstudio` (ZIP) tanpa mengunggah apa pun ke server.

---

## 10. API Pencarian Foto Web (`photo.vz.gay/search` — Worker `vzphotos`)

Endpoint agregasi `GET /api/v1/photos/search?q=<kata-kunci>&source=<all|pinterest|wikimedia|openverse|community>` sudah bekerja langsung **tanpa API key wajib**:

1. **Wikimedia Commons API** (`commons.wikimedia.org/w/api.php`) — Gratis, terbuka, tanpa API key.
2. **Pinterest Discovery** — Terintegrasi langsung dengan kurasi papan & tautan pencarian lintas Pinterest tanpa mengharuskan akun developer berbayar.
3. **Openverse Creative Commons API** (`api.openverse.org/v1/images/`):
   - Berjalan langsung dalam mode anonim (rate limit standar).
   - **Opsional untuk menaikkan kuota rate limit produksi**: daftarkan aplikasi gratis di `https://api.openverse.org/v1/auth_tokens/register/`, lalu simpan di **Cloudflare Dashboard GUI → Worker `vzphotos` → Settings → Variables and Secrets (Secret)**:
     - `OPENVERSE_CLIENT_ID`
     - `OPENVERSE_CLIENT_SECRET`
4. **Komunitas VZ Photo (`STUDIO_DB`)** — Membaca foto publik yang diunggah melalui `photo.vz.gay/upload` atau dipublikasikan dari `studio.vz.gay/design/*`.

---

## Checklist Verifikasi Cepat Sebelum Go-Live

- [ ] Client OIDC `vzstudio` terdaftar di `vzaccounts` dengan 3 redirect URI (`studio.vz.gay`, `photo.vz.gay`, `photos.vz.gay`).
- [ ] `INTERNAL_RPC_SECRET` identik pada `vzaccounts`, `vzdashboard`, `vzstudio`, `vzmedia`, dan `vzphotos`.
- [ ] Minimal 1 penyedia BYOS (disarankan **Google Drive** `VITE_GOOGLE_DRIVE_CLIENT_ID` dan/atau **OneDrive** `VITE_ONEDRIVE_CLIENT_ID`) dipasang di Build Variables Cloudflare Workers Builds.
- [ ] R2 Custom Domain `studio.vz.cdn.jajanserver.biz.id` terpasang di bucket `vz-studio-temp` dengan auto-purge aktif.
- [ ] Uji login Akun VZ di `https://studio.vz.gay` dan `https://photo.vz.gay`, serta uji koneksi penyimpanan di `https://studio.vz.gay/storage`.
