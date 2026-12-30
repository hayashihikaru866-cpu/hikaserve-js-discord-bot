# HikaServe

Bot utilitas dan tracking aktivitas Discord untuk server **NOCTURNE**, dibangun menggunakan Node.js (ES Modules) dan `discord.js` v14.

## Fitur

- **Activity Tracking** — Mencatat total chat, invite, durasi voice harian, dan durasi voice khusus event secara lokal dalam format JSON.
- **Info Member & Server** — Menampilkan statistik aktivitas member, tanggal pembuatan akun, waktu bergabung, role tertinggi, serta ringkasan informasi server.
- **Leaderboard Berhalaman** — Menampilkan peringkat Top Chat, Top Invite, Top Voice, dan Voice Event dengan navigasi tombol _Sebelumnya_ / _Berikutnya_.
- **Voice Event Timer** — Mengaktifkan, menonaktifkan, dan mereset perekaman durasi voice event (khusus member dalam kondisi unmute dan undeafen).
- **Lady Verification (Voice Check)** — Membuat private text channel otomatis saat member menekan tombol verifikasi, lengkap dengan pembatasan umur akun minimal 7 hari, penyimpanan state pada _channel topic_ tanpa file tambahan, penghapusan otomatis 5 detik setelah selesai, serta audit log metadata ke channel log privat tanpa menyimpan isi chat.

## Daftar Command

| Command        | Opsi                                                  | Deskripsi                                                                                   |
| -------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `/ping`        | —                                                     | Menampilkan latency bot dan API Discord.                                                    |
| `/userinfo`    | `target` _(opsional)_                                 | Menampilkan profil member beserta total chat, invite, dan durasi voice.                     |
| `/serverinfo`  | —                                                     | Menampilkan informasi ringkas server, jumlah member, channel, role, dan boost level.        |
| `/leaderboard` | `kategori` (`chat`, `invite`, `voice`, `event_voice`) | Menampilkan peringkat member berdasarkan kategori yang dipilih.                             |
| `/eventvoice`  | `aksi` (`on`, `off`, `reset`)                         | Mengatur timer pencatatan durasi voice event.                                               |
| `/setup-lady`  | — _(khusus Administrator)_                            | Mengirim panel tombol Lady Verification (Voice Check) di channel tempat command dijalankan. |

## Teknologi

- Node.js (ES Modules)
- `discord.js` v14
- Penyimpanan data lokal berbasis JSON
- Hosting: Wispbyte VPS

## Prasyarat Izin Bot

- Aktifkan izin: **View Channel**, **Send Messages**, **Embed Links**, **Read Message History**, **Manage Channels**, dan **Manage Roles**.
- Posisikan role **HikaServe** di atas role **@Lady** pada _Server Settings → Roles_.
- Pastikan staff di luar tim verifier tidak memegang izin **Administrator** agar private channel verifikasi tetap terisolasi.

## Konfigurasi Lingkungan (`.env`)

Buat file `.env` di direktori utama project dan sesuaikan nilainya:

```env
# Sesuaikan nama variabel token dengan yang dipakai pada client.login(...) di index.js
DISCORD_TOKEN=isi_token_bot_di_sini

# Modul Lady Verification
LADY_CATEGORY_ID=id_kategori_lady_verification
LADY_ROLE_ID=id_role_lady
LADY_VERIFIER_ROLE_ID=id_role_lady_verifier
LADY_LOG_CHANNEL_ID=id_channel_audit_log
```

## Instalasi & Menjalankan

1. Pasang dependensi:

```bash
npm install
```

2. Lengkapi file `.env` sesuai bagian konfigurasi di atas.
3. Jalankan bot:

```bash
node index.js
```

4. Daftarkan slash command (termasuk `/setup-lady`), lalu jalankan `/setup-lady` di channel panel Lady Verification sebagai Administrator.

## Privasi & Keamanan

- Proses **Lady Verification** hanya menggunakan metode _Voice Check_ tanpa pengumpulan foto dan tanpa penyimpanan transcript atau isi pesan.
- Audit log hanya mencatat identitas member terverifikasi, verifier, dan waktu verifikasi.
- Pastikan `.env`, `node_modules/`, dan file JSON data tracker tercantum di dalam `.gitignore` agar tidak ikut terunggah ke repository.
