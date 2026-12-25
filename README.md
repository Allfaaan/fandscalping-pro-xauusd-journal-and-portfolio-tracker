# Fandscalping Pro Edition — MT5 Auto Sync Bridge

Backend single-owner untuk menghubungkan Fandscalping ke akun MetaTrader 5 melalui MetaApi Cloud. Mendukung server broker MT5 yang dikenali MetaApi, akun Demo/Real, penyimpanan SQLite, sinkronisasi riwayat deal tertutup, dan deduplikasi berdasarkan ticket deal.

> **Status:** paket integrasi awal / single-owner. Masih single-owner dan perlu diuji di akun Demo sebelum dipakai untuk jurnal utama. API key aplikasi melindungi endpoint; jangan membagikannya. Token MetaApi tetap hanya di environment server.

## Arsitektur

`MT5 broker -> MetaApi Cloud -> Node.js backend -> SQLite -> Fandscalping HTML/APK`

MetaApi menyediakan API lintas broker MT4/MT5 dan streaming state/history. Beberapa server broker mungkin memerlukan provisioning profile jika deteksi otomatis tidak menemukan server.

## Prasyarat

- Node.js 20+
- Akun MetaApi: https://app.metaapi.cloud/
- Token API MetaApi: https://app.metaapi.cloud/token
- Akun MT5 dengan **Investor Password / akses read-only** disarankan
- Hosting backend yang menyimpan persistent disk untuk SQLite

## Menjalankan lokal

1. Ekstrak folder ini.
2. Jalankan `npm install`.
3. Salin `.env.example` menjadi `.env`.
4. Isi `METAAPI_TOKEN` dan `FANDSCALPING_API_KEY` (secret acak minimal 32 karakter).
5. Jalankan `npm start`.
6. Tes `http://localhost:3000/health`.

Untuk hosting, set environment variables yang sama. Atur `ALLOWED_ORIGIN` ke URL tempat HTML/APK webview di-host. Jangan gunakan `*`.

## Menghubungkan dari Fandscalping

1. Buka Fandscalping dan pilih profil jurnal.
2. Klik **Connect MT5 Auto**.
3. Isi URL backend, API key aplikasi, nama akun, dan server MT5 persis seperti di terminal broker (contoh format: `BrokerName-Demo`).
4. Pilih Demo atau Real lalu klik Buat Tautan Koneksi.
5. Buka tautan MetaApi dan masukkan login serta **Investor Password** di halaman MetaApi. Jangan masukkan password ke chat.
6. Tunggu status akun siap, lalu klik Sinkronkan Sekarang atau aktifkan Auto Sync.

## API routes

- `GET /health`
- `GET /api/mt5/accounts?appAccountId=...`
- `POST /api/mt5/accounts` — body: `{ appAccountId, name, server, environment }`; mengembalikan configurationLink.
- `POST /api/mt5/accounts/:id/sync` — body: `{ appAccountId }`; mengambil history deals dan mengembalikan jurnal yang telah dinormalisasi.
- `DELETE /api/mt5/accounts/:id` — body: `{ appAccountId }`.

Semua `/api/*` memerlukan `Authorization: Bearer <FANDSCALPING_API_KEY>`.

## Catatan penting

- API key aplikasi yang dimasukkan ke UI browser bisa dilihat oleh pemilik perangkat. Gunakan hanya untuk instance pribadi / uji coba. Untuk aplikasi publik, ganti dengan autentikasi pengguna (misalnya OAuth/session HttpOnly) dan token backend per pengguna.
- Token MetaApi hanya berada di backend `.env`, tidak pernah dimasukkan ke HTML.
- Database SQLite harus berada di persistent disk. Container ephemeral akan menghapus database saat redeploy.
- Backend menjalankan background sync otomatis setiap 60 detik (dapat diubah dengan SYNC_INTERVAL_MS) sehingga deal tertutup tetap dikumpulkan saat APK ditutup. APK perlu melakukan Sync saat dibuka untuk menyalin data yang sudah terkumpul dari backend ke penyimpanan jurnal lokalnya. Gunakan hosting always-on berbayar; instance gratis Render tidur saat idle dan tidak cocok untuk 24/7. SQLite harus memakai persistent disk dengan DATABASE_PATH=/var/data/fandscalping.sqlite dan mount disk /var/data.
- Normalisasi deal ke trade jurnal memakai exit deal sebagai satu baris; partial close bisa menjadi beberapa baris. Uji dengan akun Demo dan cocokkan commission/swap/fee dengan laporan broker sebelum mengandalkan angka sebagai rekonsiliasi resmi.
- Fitur ini read-only. Tidak ada endpoint untuk mengirim order BUY/SELL.


## Deploy ke Render (sekali setup)

1. Buat repo **Private** di GitHub dan unggah isi folder `Fandscalping_Backend` ke root repo (jangan unggah file `.env`).
2. Di Render pilih **New > Web Service**, hubungkan repo tersebut.
3. Isi **Root Directory** kosong jika isi folder backend berada di root repo. Jika folder `Fandscalping_Backend` ikut terunggah sebagai subfolder, isi Root Directory `Fandscalping_Backend`.
4. Runtime Node. Build Command `npm install`; Start Command `npm start`. Pilih instance berbayar always-on.
5. Tambahkan environment variables: `METAAPI_TOKEN` (token MetaApi baru), `FANDSCALPING_API_KEY` (secret acak panjang minimal 32 karakter), `NODE_ENV=production`, `DATABASE_PATH=/var/data/fandscalping.sqlite`, `SYNC_INTERVAL_MS=60000`. `ALLOWED_ORIGIN` harus disesuaikan dengan origin aplikasi; jangan gunakan wildcard.
6. Tambahkan Persistent Disk dengan mount path `/var/data`, lalu deploy.
7. Setelah status Live, buka `https://NAMA-SERVICE.onrender.com/health`; respons harus berisi `ok: true`. URL itu adalah URL Backend.
8. Di modal MT5 Fandscalping isi URL Backend dan API Key Aplikasi. Buat tautan koneksi, lengkapi kredensial MT5 di halaman MetaApi, lalu tunggu status akun Connected. Tes dahulu dengan akun Demo.

**Catatan:** sinkronisasi backend berjalan 24/7 pada instance always-on. Transaksi yang terkumpul di backend disalin ke jurnal lokal Fandscalping ketika aplikasi melakukan Sync / dibuka dan disinkronkan. Periksa biaya hosting dan MetaApi sebelum mengaktifkan akun Real.
