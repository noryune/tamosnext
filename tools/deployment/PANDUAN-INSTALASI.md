# Panduan Instalasi TAM OS NEXT v3.0.0 (Release Candidate)

Panduan ini untuk Owner yang memasang TAM OS NEXT sendiri di server perusahaan dengan WinSCP, dibantu programmer senior bila perlu.

**Status paket: RELEASE CANDIDATE.** Paket ini belum boleh dipasang di server operasional sebelum ada tinjauan teknis independen dan GO deployment terpisah dari Owner. E12 tetap OPEN. Phase E tetap NO-GO.

Tanda di setiap langkah:

- **[Owner]** — bisa Owner kerjakan sendiri.
- **[Admin server]** — butuh akses administrator server (root/sudo atau panel hosting).
- **[Programmer]** — sebaiknya dibantu programmer senior.

Dalam panduan ini:

- `<APP_DIR>` = folder aplikasi di server. Contoh di server Linux: `/srv/tamos/app`. Di hosting dengan panel: folder **induk** dari `public_html`.
- `<HOST>` = alamat HTTPS aplikasi, misalnya `tamos.perusahaan.local`.

Path, hostname, dan kredensial asli **belum diverifikasi** dan tidak ditulis di sini. Mintalah dari programmer senior (lihat Langkah 1).

---

## Isi paket

| Folder / file | Isi | Diunggah ke server? |
|---|---|---|
| `app/public_html/` | Tampilan aplikasi (HTML, CSS, JS) dan gerbang API `api/index.php` | **Ya** → `<APP_DIR>/public_html/` (**satu-satunya** folder yang dilayani web server) |
| `app/src/`, `app/bin/` | Kode PHP backend dan perintah operator | **Ya** → `<APP_DIR>/src/`, `<APP_DIR>/bin/` (privat) |
| `app/migrations/` | Migrasi database 0001–0042 (skema 42) | **Ya** → `<APP_DIR>/migrations/` (privat) |
| `app/config/` | Folder konfigurasi privat (kosong, hanya aturan tolak akses) | **Ya, hanya instalasi pertama** → `<APP_DIR>/config/` |
| `templates/` | Contoh konfigurasi dan SQL berisi `CHANGE_ME` | **Tidak langsung.** Salin, isi, lalu simpan hasilnya secara privat |
| `PANDUAN-INSTALASI.md`, `BACKUP.md`, `INVENTORY.md`, `MANIFEST.json`, `SHA256SUMS.txt`, `LICENSE` | Dokumen dan daftar integritas | **Tidak.** Simpan bersama catatan instalasi |

Paket ini **tidak berisi** database, data karyawan atau keuangan, password, token, atau kunci privat.

---

## Langkah 1 — Persiapan server

**[Owner]** Kirim daftar ini ke programmer senior dan minta jawabannya tertulis. Selama jawabannya belum ada, setiap poin dianggap **belum terverifikasi**.

| Kebutuhan | Nilai yang diperlukan aplikasi | Jawaban dari server |
|---|---|---|
| Sistem operasi | Linux (diuji di Ubuntu/Debian) | ☐ |
| Web server | Apache atau LiteSpeed dengan `.htaccess` (mod_headers, mod_rewrite, `AllowOverride All`) — **atau** Nginx dengan template `templates/config/nginx.conf.example` | ☐ |
| Document root | Harus bisa diarahkan **tepat** ke `<APP_DIR>/public_html` | ☐ |
| PHP | **8.3**, untuk web (PHP-FPM/LSAPI) **dan** baris perintah (CLI) | ☐ |
| Ekstensi PHP wajib | `pdo_mysql`, `sodium`, `ctype`, `json`, dan dukungan Argon2id. `curl` hanya untuk email (email tidak diaktifkan) | ☐ |
| Database | **MariaDB 11.8** (target, diuji 11.8.9) atau **10.11** (diuji 10.11.19). Charset utf8mb4 | ☐ |
| Koneksi database | Hanya dari server itu sendiri (`127.0.0.1`), tidak terbuka ke jaringan | ☐ |
| Hak database | Satu akun admin database untuk membuat database, akun, dan grant | ☐ |
| SFTP | Login SFTP untuk WinSCP: host/IP, port, username, password atau kunci SSH, **fingerprint host key** | ☐ |
| SSH / terminal | **Wajib** untuk migrasi database, aktivasi CEO, dan backup (perintah `php …`) | ☐ |
| Folder yang bisa ditulis | Folder log dan folder backup **di luar** `public_html` | ☐ |
| Lokasi konfigurasi privat | `<APP_DIR>/config/` (di luar `public_html`) | ☐ |
| HTTPS | Sertifikat yang dipercaya browser kantor untuk `<HOST>` | ☐ |
| Pembatasan jaringan | Hanya jaringan internal yang disetujui. Tidak terbuka ke internet | ☐ |
| Backup | Tempat simpan off-host, dan penjadwal (cron) | ☐ |

Cara cek cepat **[Admin server]** lewat SSH:

~~~sh
php8.3 -v
php8.3 -m | grep -E '^(pdo_mysql|sodium|ctype|json)$'
php8.3 -r 'var_dump(defined("PASSWORD_ARGON2ID"));'   # harus bool(true)
mariadb --version
~~~

Kalau perintah `php8.3` tidak ada, coba `php`. Pastikan versinya 8.3.

---

## Langkah 2 — Koneksi WinSCP

**[Owner]**

1. Buka WinSCP → **New Site**.
2. **File protocol: SFTP**. Jangan pilih FTP.
3. **Host name**: `<IP_ATAU_HOST_SERVER>`. **Port**: `<PORT_SFTP>` (biasanya 22).
4. **User name**: `<USERNAME_SFTP>`. Password, atau **Advanced → SSH → Authentication → Private key file** jika memakai kunci SSH.
5. Klik **Login**. Saat pertama kali, WinSCP menampilkan **fingerprint host key**. Cocokkan **karakter demi karakter** dengan fingerprint yang diberikan programmer senior. Hanya klik **Accept** kalau sama persis. Kalau berbeda, **berhenti** dan hubungi programmer senior.
6. Jangan pernah mematikan pemeriksaan host key. Jangan menyimpan password di komputer bersama.

---

## Langkah 3 — Upload file

### 3a. Periksa paket dulu **[Owner]**

Di Windows, buka PowerShell di folder paket ini lalu jalankan:

~~~powershell
Get-Content SHA256SUMS.txt | ForEach-Object { $h, $p = $_ -split '  ', 2; if ((Get-FileHash -Algorithm SHA256 -LiteralPath $p).Hash.ToLower() -ne $h) { "GAGAL: $p" } }
~~~

Tidak ada output berarti semua file utuh. Jika muncul `GAGAL`, jangan upload.

### 3b. Peta upload **[Owner]**, folder tujuan dari **[Admin server]**

| Dari paket (kiri di WinSCP) | Ke server (kanan di WinSCP) | Publik? |
|---|---|---|
| `app/public_html/` (termasuk file tersembunyi `.htaccess`) | `<APP_DIR>/public_html/` | **Publik** |
| `app/src/` | `<APP_DIR>/src/` | Privat |
| `app/bin/` | `<APP_DIR>/bin/` | Privat |
| `app/migrations/` | `<APP_DIR>/migrations/` | Privat |
| `app/config/` | `<APP_DIR>/config/` | Privat. **Hanya instalasi pertama** |

- Aktifkan **Options → Preferences → Panels → Show hidden files** agar `.htaccess` ikut terlihat dan terunggah.
- Pakai mode transfer **Binary**.
- **Jangan** unggah `templates/`, dokumen, atau `SHA256SUMS.txt` ke server.
- **Jangan pernah menimpa** (overwrite): `<APP_DIR>/config/*.local.php`, folder log, folder backup.
- `src`, `bin`, `migrations`, `config` **tidak boleh** berada di dalam `public_html`.

### 3c. Tiga identitas di server, lalu pemilik dan izin file **[Admin server]**

Di server ada **tiga** akun yang berbeda tugasnya. Tentukan dulu namanya, tulis di catatan instalasi, dan pakai nama yang **sama** di semua langkah berikutnya. Kalau satu langkah memakai nama lain, aplikasi gagal membaca konfigurasi atau menulis log.

| Identitas | Contoh (Nginx + PHP-FPM) | Tugas | Boleh |
|---|---|---|---|
| `DEPLOY` — operator | `deploy` | Mengunggah file (WinSCP), menjalankan `migrate.php`, `account.php`, `backup.php` | Memiliki kode, konfigurasi CLI, folder backup |
| `PHP_USER` — PHP web | `tamos-web` | Menjalankan PHP untuk `/api/` (baris `user =` di pool PHP-FPM, `templates/config/php-fpm.conf.example`) | **Membaca** kode dan `config.local.php`, **menulis** log web. Tidak bisa mengubah kode |
| `WEB_USER` — web server | `www-data` | Nginx/Apache yang menyajikan `public_html` | Hanya membaca `public_html` dan memakai socket PHP-FPM |

Cek nama yang benar-benar dipakai server:

~~~sh
grep -E '^(user|group|listen\.owner|listen\.group)' /etc/php/8.3/fpm/pool.d/tamos.conf   # user = PHP_USER, listen.owner = WEB_USER
ps -o user= -C nginx | sort -u                                                     # WEB_USER (worker)
~~~

Di hosting dengan panel (Apache/LiteSpeed, LSAPI/suEXEC), PHP biasanya berjalan sebagai akun hosting itu sendiri. Di sana `DEPLOY` = `PHP_USER` = akun hosting. Lewati `useradd` dan `chown` di bawah, pakai hanya `chmod`, dan minta konfirmasi tertulis dari penyedia hosting tentang akun PHP.

Contoh untuk server Linux (ganti nama dan path sesuai server):

~~~sh
APP_ROOT=/srv/tamos; APP=$APP_ROOT/app      # ganti dengan <APP_DIR> yang benar
DEPLOY=deploy; PHP_USER=tamos-web; WEB_USER=www-data
id "$PHP_USER" >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin "$PHP_USER"
chmod 711 "$APP_ROOT" "$APP"                                      # boleh dilewati, tidak bisa didaftar
# public_html: isinya memang publik; web server dan PHP sama-sama membacanya
chown -R "$DEPLOY:$DEPLOY" "$APP/public_html"
find "$APP/public_html" -type d -exec chmod 755 {} \;; find "$APP/public_html" -type f -exec chmod 644 {} \;
# kode privat: hanya DEPLOY (pemilik) dan PHP_USER (baca) — web server tidak bisa membacanya
for d in src bin migrations config; do
  chown -R "$DEPLOY:$PHP_USER" "$APP/$d"
  find "$APP/$d" -type d -exec chmod 750 {} \;; find "$APP/$d" -type f -exec chmod 640 {} \;
done
~~~

PHP bisa membaca kode (termasuk `migrations/`, dipakai `/api/ready`), tapi tidak bisa mengubahnya. Web server tidak bisa membaca `src`, `bin`, `migrations`, `config`. File konfigurasi diatur di Langkah 4.

---

## Langkah 4 — Konfigurasi

**[Programmer]** Konfigurasi berisi password database, jadi dikerjakan langsung di server lewat SSH (bukan di laptop).

1. Buat folder privat untuk log dan backup **di luar** `public_html`. Log web dan log operator **dipisah**, supaya perintah operator (misalnya backup malam hari) tidak pernah membuat file log yang tidak bisa ditulis PHP web:

   ~~~sh
   mkdir -p $APP_ROOT/logs/web $APP_ROOT/logs/ops $APP_ROOT/backups
   chown "$PHP_USER:$PHP_USER" $APP_ROOT/logs/web && chmod 700 $APP_ROOT/logs/web
   chown "$DEPLOY:$DEPLOY" $APP_ROOT/logs/ops $APP_ROOT/backups && chmod 700 $APP_ROOT/logs/ops $APP_ROOT/backups
   chmod 711 $APP_ROOT/logs
   ~~~

   Folder backup dimiliki `DEPLOY`, akun yang menjalankan backup (Langkah 8).

2. Buat empat file konfigurasi di `<APP_DIR>/config/` dari template `templates/config/`:

   | File di server | Dari template | Akun database | Dipakai oleh | Dibaca oleh akun OS | `log_path` |
   |---|---|---|---|---|---|
   | `config.local.php` | `web.php.example` | `tamos_web` | Web (otomatis dibaca dari lokasi ini) | `PHP_USER` | `/srv/tamos/logs/web/application.log` |
   | `migrate.local.php` | `migrate.php.example` | `tamos_migrate` | Migrasi (Langkah 5) | `DEPLOY` | `/srv/tamos/logs/ops/operator.log` |
   | `bootstrap.local.php` | `bootstrap.php.example` | `tamos_bootstrap` | Aktivasi dan pemulihan CEO (Langkah 6) | `DEPLOY` | `/srv/tamos/logs/ops/operator.log` |
   | `backup.local.php` | `backup.php.example` | `tamos_backup` | Backup (Langkah 8) | `DEPLOY` | `/srv/tamos/logs/ops/operator.log` |

3. Di setiap file, ganti semua `CHANGE_ME`:
   - `origin` = `https://<HOST>` persis, tanpa `/` di akhir.
   - `log_path` = sesuai kolom tabel di atas (selalu di luar `public_html`). Web dan operator **tidak** memakai file log yang sama.
   - `db.name` = `tamos`, `db.host` = `127.0.0.1`, `db.port` = `3306` (sesuaikan).
   - `db.pass` = password akun tersebut (dibuat di Langkah 5).
   - `env` tetap `production`.
   - Aplikasi **menolak berjalan** kalau masih ada `CHANGE_ME`, kalau ada kunci yang tidak dikenal, atau kalau konfigurasi/log berada di dalam document root.

4. Izin file:

   ~~~sh
   cd $APP/config
   chown "$DEPLOY:$PHP_USER" config.local.php && chmod 640 config.local.php
   chown "$DEPLOY:$DEPLOY" migrate.local.php bootstrap.local.php backup.local.php
   chmod 600 migrate.local.php bootstrap.local.php backup.local.php
   ~~~

   Hanya `PHP_USER` (selain pemiliknya) yang bisa membaca `config.local.php`. Password akun migrasi, bootstrap, dan backup hanya bisa dibaca `DEPLOY`.

5. Web server:
   - **Apache/LiteSpeed**: arahkan document root ke `<APP_DIR>/public_html`. File `.htaccess` yang ikut diunggah sudah mengatur header keamanan (CSP, HSTS, nosniff) dan rute `/api/`. `mod_headers` **wajib** aktif. Tanpa itu server menjawab 500, dan itu disengaja.
   - **Nginx**: gunakan `templates/config/nginx.conf.example` dan `php-fpm.conf.example`. Ganti `SERVER_*`/`ALLOWED_CLIENT_CIDR`, lalu jalankan `nginx -t` dan `php-fpm8.3 -t`. Di pool PHP-FPM, `user`/`group` = `PHP_USER` (contoh `tamos-web`) dan `listen.owner`/`listen.group` = `WEB_USER` (contoh `www-data`). Jangan mengganti `user =` menjadi `www-data`: web server dan PHP sengaja dipisah.

6. **[Admin server]** Periksa bahwa ketiga identitas cocok dengan izin file (setiap baris harus mencetak `OK`):

   ~~~sh
   sudo -u "$PHP_USER" test -r $APP/config/config.local.php  && echo "OK  PHP membaca config.local.php"
   sudo -u "$PHP_USER" test -r $APP/migrations                && echo "OK  PHP membaca migrations/"
   sudo -u "$PHP_USER" test -w $APP_ROOT/logs/web             && echo "OK  PHP menulis log web"
   sudo -u "$PHP_USER" test -w $APP/src                       || echo "OK  PHP tidak bisa mengubah kode"
   sudo -u "$PHP_USER" test -r $APP/config/backup.local.php   || echo "OK  PHP tidak membaca konfigurasi operator"
   sudo -u "$WEB_USER" test -r $APP/public_html/index.html    && echo "OK  web server membaca public_html"
   sudo -u "$WEB_USER" test -r $APP/config/config.local.php   || echo "OK  web server tidak membaca konfigurasi"
   sudo -u "$DEPLOY"   test -w $APP_ROOT/backups              && echo "OK  operator menulis backup"
   ~~~

   Kalau ada baris yang tidak mencetak `OK`, perbaiki pemilik/izin (Langkah 3c dan 4) sebelum lanjut.
   - HTTPS wajib. Aplikasi tidak dirancang untuk HTTP biasa.

---

## Langkah 5 — Inisialisasi database

**[Admin server]** + **[Programmer]**

1. Salin `templates/sql/01-create-database-and-accounts.sql` ke server, ganti keempat `CHANGE_ME_…` dengan password acak yang **berbeda-beda** (minimal 24 karakter), lalu jalankan sebagai admin database:

   ~~~sh
   mariadb -u root -p < 01-create-database-and-accounts.sql
   ~~~

   File ini membuat database `tamos` (utf8mb4) dan empat akun, semuanya hanya dari `127.0.0.1`:
   - `tamos_web`, untuk aplikasi. **Bukan** root.
   - `tamos_migrate`, hanya untuk migrasi.
   - `tamos_bootstrap`, hanya untuk aktivasi CEO pertama.
   - `tamos_backup`, hanya baca.

   Hapus file SQL yang berisi password setelah selesai. Masukkan setiap password ke file konfigurasi yang sesuai (Langkah 4).

2. Jalankan migrasi. Semua perintah `php8.3 $APP/bin/…` di panduan ini dijalankan sebagai `DEPLOY` (bukan root, bukan `PHP_USER`), supaya file yang dibuatnya (log operator, backup) dimiliki akun yang benar. Kalau masuk sebagai root, awali dengan `sudo -u deploy`:

   ~~~sh
   APP=/srv/tamos/app
   sudo -u deploy env TAMOS_CONFIG=$APP/config/migrate.local.php php8.3 $APP/bin/migrate.php apply
   sudo -u deploy env TAMOS_CONFIG=$APP/config/migrate.local.php php8.3 $APP/bin/migrate.php status
   ~~~

   Hasil yang benar: `exit 0` dan status menunjukkan **42 migrasi**, head **0042**, tidak ada yang tertunda.

3. **Setelah** migrasi berhasil, terapkan grant per tabel `templates/sql/02-table-grants.sql`:

   ~~~sh
   mariadb -u root -p < 02-table-grants.sql
   ~~~

   Grant akun backup memakai kolom skema 42 `sessions.absolute_expires_at`. Jangan menggantinya dengan `sessions.expires_at`.

   Lalu terapkan grant pemulihan darurat CEO `templates/sql/05-bootstrap-recovery-grants.sql`:

   ~~~sh
   mariadb -u root -p < 05-bootstrap-recovery-grants.sql
   ~~~

   Tanpa file ini, `account.php reset-credentials` (Langkah 6, pemulihan darurat) **gagal** dengan galat database, karena akun bootstrap hanya punya hak membuat CEO, bukan mengubahnya. Grant ini per kolom: hanya menghapus hash password, mengakhiri sesi, dan mencabut token lama milik akun itu. Tidak ada hak hapus, tabel lain, atau DDL.

4. Kunci akun migrasi sampai update berikutnya:

   ~~~sql
   ALTER USER 'tamos_migrate'@'127.0.0.1' ACCOUNT LOCK;
   ~~~

   Saat update, buka kunci dulu dengan `ACCOUNT UNLOCK`.

**Jangan** mengimpor database lab, contoh, atau sintetis. Instalasi baru dimulai **kosong**.

---

## Langkah 6 — Aktivasi CEO pertama

**[Programmer]** menjalankan perintahnya. **[Owner]** menyelesaikan aktivasi di browser.

1. Lewat SSH, di terminal pribadi (bukan rekaman layar, bukan chat):

   ~~~sh
   sudo -u deploy env TAMOS_CONFIG=$APP/config/bootstrap.local.php php8.3 $APP/bin/account.php create-ceo --email='GANTI_DENGAN_EMAIL_CEO'
   ~~~

   Perintah ini mencetak `activation_token` **satu kali** (berlaku 72 jam). Database hanya menyimpan hash-nya.
   - Jangan simpan token ke file log, email, chat, atau tiket.
   - Hanya satu akun CEO yang didukung. Perintah ini menolak kalau CEO sudah ada.

2. Owner membuka di browser: `https://<HOST>/#activation=<TOKEN>`. Lalu pilih password sendiri dan klik **Activate account**. Setelah itu, masuk (sign in) dengan email dan password tersebut.

3. Kunci akun bootstrap:

   ~~~sql
   ALTER USER 'tamos_bootstrap'@'127.0.0.1' ACCOUNT LOCK;
   ~~~

### 6b. Pemulihan darurat CEO (break-glass) **[Programmer]** atas permintaan tertulis **[Owner]**

Dipakai kalau token aktivasi kedaluwarsa/hilang, atau CEO lupa password dan tidak bisa masuk. Ini bukan "lupa password" mandiri: hanya operator di server yang bisa menjalankannya.

Yang terjadi dalam satu transaksi: password CEO dihapus, **semua** sesi CEO berakhir, token lama dicabut, dan token aktivasi baru (72 jam) dicetak satu kali. Data perusahaan, payroll, keuangan, dan riwayat audit **tidak** berubah. Kejadian `credential_reset` tercatat di log autentikasi.

Syarat: grant `05-bootstrap-recovery-grants.sql` sudah diterapkan (Langkah 5.3).

~~~sql
ALTER USER 'tamos_bootstrap'@'127.0.0.1' ACCOUNT UNLOCK;
~~~

~~~sh
sudo -u deploy env TAMOS_CONFIG=$APP/config/bootstrap.local.php php8.3 $APP/bin/account.php reset-credentials --email='GANTI_DENGAN_EMAIL_CEO'
~~~

~~~sql
ALTER USER 'tamos_bootstrap'@'127.0.0.1' ACCOUNT LOCK;
~~~

Lalu Owner membuka `https://<HOST>/#activation=<TOKEN_BARU>` dan memilih password baru seperti di langkah 2. Kunci lagi akun bootstrap **segera**, juga kalau perintahnya gagal.

| Hasil `reset-credentials` | Artinya |
|---|---|
| exit 0, mencetak `activation_token` | Berhasil. Token lama dan semua sesi tidak berlaku lagi |
| `account: not_found` | Email tidak sama persis dengan akun CEO |
| `account: busy` | Perintah akun lain sedang berjalan. Ulangi sebentar lagi |
| `account: not_ceo` | Email itu bukan akun CEO. Pemulihan darurat hanya untuk CEO |
| `account: account_disabled` | Akun CEO dinonaktifkan. Hubungi programmer senior |
| `database: … during …` | Grant `05-…` belum diterapkan, atau akun bootstrap masih terkunci. Tidak ada yang berubah (transaksi dibatalkan) |

---

## Langkah 7 — Pemeriksaan setelah instalasi

**[Owner]** dengan browser, **[Programmer]** untuk perintah.

~~~sh
curl -sS -o /dev/null -w '%{http_code}\n' https://<HOST>/                       # 200
curl -sS https://<HOST>/api/health                                               # {"ok":true,...}
curl -sS https://<HOST>/api/ready                                                # 200, ok true (database siap)
curl -sS -o /dev/null -w '%{http_code}\n' https://<HOST>/api/auth/me             # 401 (belum masuk)
for p in /.htaccess /src/bootstrap.php /config/config.local.php /migrations/0001_create_companies.sql /bin/migrate.php; do
  curl -sS -o /dev/null -w "$p %{http_code}\n" https://<HOST>$p; done               # semua 403/404, TIDAK BOLEH 200
~~~

Daftar periksa:

- ☐ Aplikasi terbuka lewat `https://`, gembok browser normal.
- ☐ Bisa masuk sebagai CEO. Menu profil di kiri bawah menampilkan akun yang benar. Sign out berhasil.
- ☐ `migrate.php status` = 42 migrasi, head 0042.
- ☐ Home, Employees, Payroll, Overtime, Finance Requests, Transactions, dan Activity Log terbuka tanpa pesan galat.
- ☐ Tema Light/Dark di menu profil berganti dan tetap sama setelah reload.
- ☐ File privat (daftar `curl` di atas) **tidak** bisa dibuka dari browser.
- ☐ Pemeriksaan identitas Langkah 4.6 mencetak `OK` di setiap baris.
- ☐ Backup pertama berhasil (Langkah 8).

**Jangan** membuat karyawan, payroll, atau transaksi fiktif di database operasional. Uji coba yang mengubah data dilakukan di **lingkungan uji terpisah**.

---

## Langkah 8 — Backup

### Backup terenkripsi **[Programmer]**

Detail lengkap ada di `BACKUP.md`.

1. **Di komputer lain (off-host)**, jangan di server, buat pasangan kunci. Kunci rahasia **tidak pernah** berada di server.

   ~~~sh
   php8.3 <salinan app>/bin/backup.php keygen --secret-key-file=/folder/pribadi/tamos-backup.key
   ~~~

   Salin **public key** yang dicetak ke `backup.public_key` di `backup.local.php`. `backup.dir` = folder backup privat, misalnya `/srv/tamos/backups`.

2. Di server:

   ~~~sh
   sudo -u deploy env TAMOS_CONFIG=$APP/config/backup.local.php php8.3 $APP/bin/backup.php create
   sudo -u deploy env TAMOS_CONFIG=$APP/config/backup.local.php php8.3 $APP/bin/backup.php status    # exit 0 = backup terbaru utuh
   ~~~

3. Jadwalkan `create` setiap malam lewat cron **milik `DEPLOY`** (`crontab -u deploy -e`), bukan root, supaya file backup dan log operator tetap milik `DEPLOY`. Aplikasi menyimpan 7 backup terbaru.

   ~~~sh
   15 1 * * * TAMOS_CONFIG=/srv/tamos/app/config/backup.local.php /usr/bin/php8.3 /srv/tamos/app/bin/backup.php create
   ~~~

4. Salin file backup (`.tamosbk` + `.sha256`) ke penyimpanan **off-host**. Di sana, uji dengan `backup.php verify --file=… --secret-key-file=…`.

### Simpan konfigurasi **[Programmer]**

Simpan salinan terenkripsi `<APP_DIR>/config/*.local.php` dan public key backup di tempat aman, terpisah dari server.

### Rollback file aplikasi

Lihat bagian **Update aplikasi → Rollback dan pemulihan** di akhir panduan ini: kapan rollback, cara memulihkan update yang terhenti di tengah, dan kenapa rollback file hanya aman tanpa migrasi baru.

---

## Langkah 9 — Pemecahan masalah

| Gejala | Kemungkinan penyebab | Siapa |
|---|---|---|
| **403** di semua halaman | Document root salah, izin folder terlalu ketat, atau `AllowOverride` mati | Admin server |
| **404** di `/api/...` | `api/.htaccess` tidak terunggah (file tersembunyi), mod_rewrite mati, atau rute Nginx belum dipasang | Owner (cek file tersembunyi), Admin server |
| **404** di halaman utama | Document root tidak menunjuk `<APP_DIR>/public_html` | Admin server |
| **500** di semua halaman | `mod_headers` tidak aktif (disengaja: tanpa header keamanan aplikasi tidak boleh tampil) | Admin server |
| **500/503** di `/api/...` | Konfigurasi ditolak (`CHANGE_ME` tersisa, kunci salah ketik, file/log di dalam `public_html`), log tidak bisa ditulis, atau database mati | Programmer (lihat log aplikasi) |
| **500/503** di `/api/...` setelah ganti izin, atau log web kosong | Identitas tidak cocok: pool PHP-FPM berjalan sebagai akun lain dari pemilik grup `config.local.php` / `logs/web`. Jalankan pemeriksaan Langkah 4.6 | Admin server |
| **502** di `/api/...` (Nginx) | Socket PHP-FPM tidak bisa dipakai Nginx: `listen.owner`/`listen.group` bukan `WEB_USER`, atau PHP-FPM mati | Admin server |
| Log web milik root / tidak bisa ditulis | Perintah operator pernah dijalankan dengan `log_path` web, atau sebagai root. Pakai `logs/ops/` untuk operator, kembalikan pemilik `logs/web` ke `PHP_USER` | Admin server |
| `php8.3: command not found` / versi salah | PHP 8.3 CLI belum terpasang | Admin server |
| Ekstensi hilang (`pdo_mysql`, `sodium`) | Ekstensi belum diaktifkan untuk CLI **dan** web | Admin server |
| `database: connect …` | Host/port/nama database/password di konfigurasi salah, atau MariaDB tidak jalan | Programmer |
| `database: … denied` / izin ditolak | Grant belum diterapkan (Langkah 5.3), atau akun dikunci (`ACCOUNT LOCK`) | Programmer |
| `migrations: …` gagal | Akun migrasi kurang hak, database bukan utf8mb4, migrasi diubah, atau ada file lain (mis. `.htaccess`) di folder `migrations/` — folder itu hanya boleh berisi file `NNNN_nama.sql`. **Jangan** mengedit file migrasi | Programmer |
| `account: schema_not_current` | Migrasi belum selesai | Programmer |
| Aktivasi gagal / tautan kedaluwarsa | Token > 72 jam, salah salin, atau sudah dipakai. Terbitkan ulang dengan `reset-credentials` (Langkah 6b) | Programmer |
| `reset-credentials` → `database: …` | Grant `05-bootstrap-recovery-grants.sql` belum diterapkan, atau akun bootstrap masih `ACCOUNT LOCK` | Programmer |
| Login berulang ke halaman masuk | Akses lewat `http://`, `origin` di konfigurasi tidak sama persis dengan alamat browser, atau jam server salah | Programmer |
| Peringatan sertifikat di browser | Sertifikat HTTPS tidak dipercaya perangkat kantor | Admin server |
| File privat bisa dibuka dari browser | Folder privat terunggah ke dalam `public_html`. **Hentikan layanan**, pindahkan, lalu ganti semua password | Admin server + Programmer |

---

## Update aplikasi (berbeda dari instalasi pertama)

**[Owner]** dengan bantuan **[Programmer]** dan **[Admin server]**. Update dilakukan di luar jam kerja, dengan satu orang yang memegang keputusan lanjut atau rollback.

Kode aplikasi adalah **empat folder**: `public_html`, `src`, `bin`, `migrations`. Keempatnya selalu diganti sebagai **satu pohon kode lengkap**, tidak pernah ditimpa sebagian. Menimpa file di atas folder yang sedang berjalan (overlay) meninggalkan file lama yang sudah dihapus dari rilis baru, dan saat rollback meninggalkan file baru yang tidak dikenal rilis lama.

- **Tidak pernah dipindahkan atau ditimpa:** `config/` (konfigurasi), folder log, folder backup, database (data, akun, riwayat audit), dan kunci backup (kunci rahasia tetap off-host).
- **WinSCP hanya untuk transfer file** ke folder staging yang baru dan kosong. Upload WinSCP tidak atomik: bisa terputus atau berhenti di tengah. Karena itu WinSCP **tidak pernah** mengunggah langsung ke `<APP_DIR>`.
- **Aktivasi dilakukan di server** lewat SSH: dalam mode pemeliharaan, folder lama dipindah keluar dan folder baru dipindah masuk dengan `mv`. Di filesystem yang sama, `mv` hanya mengganti nama; tidak ada file yang disalin atau dicampur.
- **Penggantian empat folder ini bukan satu transaksi atomik.** Satu `mv` memindahkan satu folder utuh, tetapi delapan `mv` berturut-turut bisa terhenti di tengah (SSH putus, listrik mati, satu `mv` gagal). Saat itu sebagian folder sudah baru, sebagian masih lama, dan satu folder bisa sedang berada di arsip. Karena itu server **tetap dalam mode pemeliharaan** sampai pohon kode yang aktif terverifikasi lengkap, dan setiap gangguan ditangani dengan bagian **Rollback dan pemulihan** di bawah, yang memeriksa letak dan isi setiap folder sebelum memindahkan apa pun.

Variabel yang dipakai semua perintah di bagian ini. Tulis nilainya di catatan update. Setiap membuka SSH baru (juga saat rollback), set ulang dengan nilai yang **sama**:

~~~sh
APP_ROOT=/srv/tamos; APP=$APP_ROOT/app; DEPLOY=deploy; PHP_USER=tamos-web; WEB_USER=www-data
BARU=v3.0.0-rc8                 # nama folder rilis baru (bebas, tanpa spasi)
TGL=20261203-2200               # tanggal-jam update, ditulis sekali dan dipakai ulang
REL=$APP_ROOT/releases; S=$REL/$BARU; LAMA=$REL/sebelum-$TGL
~~~

Semua perintah `sh` di bagian ini dijalankan dengan **bash** sebagai root (`sudo -i`), kecuali disebut lain.

### Mode pemeliharaan (gerbang sebelum memindah folder kode)

Folder kode **hanya** boleh dipindah kalau mode pemeliharaan **terbukti**, dan layanan **hanya** boleh dinyalakan lagi kalau seluruh pohon kode aktif sudah terverifikasi. Mode pemeliharaan di sini berarti:

- `nginx` dan `php8.3-fpm` di-**mask** (`systemctl mask`). Unit yang di-mask tidak bisa dinyalakan oleh siapa pun: tidak dengan `systemctl start`, tidak oleh unit lain, dan **tidak setelah reboot**. Mask tetap berlaku walaupun SSH putus.
- Kedua layanan dihentikan, dan perintah `stop` keduanya **berhasil**.
- Diperiksa ulang secara terpisah: status keduanya `inactive` (atau `failed`, yang juga berarti tidak berjalan), keduanya `masked`, dan **tidak ada** proses `nginx` maupun `php-fpm8.3` yang masih berjalan.

Kalau satu saja perintah gagal, atau status tidak terbaca, tidak jelas (`activating`, `deactivating`, `unknown`, kosong), atau masih `active`, gerbang **menolak** (`TOLAK`), dan tidak ada folder yang dipindah. Mask dilepas (`unmask`) hanya oleh fungsi yang menyalakan layanan, sesudah pohon kode terverifikasi. Kalau penyalaan gagal, fungsi itu langsung memasang mask lagi dan menghentikan kedua layanan.

**Prasyarat server (tanggung jawab [Admin server], bukan jaminan paket).** Gerbang ini hanya benar kalau semua prasyarat ini terpenuhi. Kalau satu saja tidak terpenuhi atau tidak pasti, **jangan update**:

- Server memakai systemd, dan layanannya bernama persis `nginx` dan `php8.3-fpm`.
- Nginx dan PHP-FPM 8.3 di server ini **hanya** melayani TAM OS. Pemeriksaan proses melihat semua proses `nginx` dan `php-fpm8.3` di server.
- File unit keduanya ada di lokasi bawaan paket (`/lib/systemd/system` atau `/usr/lib/systemd/system`). Kalau ada file unit dengan nama yang sama di `/etc/systemd/system`, `systemctl mask` gagal dan gerbang menolak.
- Tidak ada pengelola lain yang bisa menyalakan web server atau PHP untuk TAM OS di luar kedua unit itu (supervisor, docker, cron, panel hosting, atau unit dengan nama lain).
- Untuk hosting dengan panel (Apache/LiteSpeed) gerbang ini **tidak berlaku**.

**Yang dijamin panduan ini**, kalau prasyarat terpenuhi: tidak ada folder kode yang dipindah sebelum gerbang `OK`; tidak ada layanan yang dinyalakan sebelum pohon kode aktif terverifikasi persis; dan mode pemeliharaan tetap berlaku setelah SSH putus atau reboot. **Yang tidak dijamin:** kerusakan disk atau filesystem, dan proses di luar kedua unit itu.

Setiap membuka SSH baru, sesudah blok variabel, jalankan juga blok fungsi ini. Blok ini hanya mendefinisikan fungsi dan belum mengubah apa pun:

~~~sh
LAYANAN="nginx php8.3-fpm"
cek_pemeliharaan(){ local s st en p rc r=0
  for s in $LAYANAN; do st=$(systemctl is-active "$s" 2>/dev/null); en=$(systemctl is-enabled "$s" 2>/dev/null)
    case "$st" in inactive|failed) ;; *) echo "TOLAK: status $s = '${st:-tidak terbaca}' (harus inactive)"; r=1;; esac
    [ "$en" = masked ] || { echo "TOLAK: $s = '${en:-tidak terbaca}' (harus masked)"; r=1; }
  done
  for p in nginx php-fpm8.3; do pgrep -x "$p" >/dev/null; rc=$?
    case $rc in 1) ;; 0) echo "TOLAK: proses $p masih berjalan"; r=1;; *) echo "TOLAK: pemeriksaan proses $p gagal (kode $rc)"; r=1;; esac
  done
  [ $r = 0 ] && echo "OK  mode pemeliharaan: nginx dan PHP-FPM mati, di-mask, tanpa proses tersisa"; return $r; }
masuk_pemeliharaan(){ local r=0
  systemctl mask $LAYANAN || r=1
  systemctl stop nginx || r=1
  systemctl stop php8.3-fpm || r=1
  if [ $r = 0 ]; then cek_pemeliharaan; return $?; fi
  echo "TOLAK: perintah mask atau stop gagal"; cek_pemeliharaan | grep '^TOLAK'; return 1; }
nyalakan_layanan(){
  if systemctl unmask $LAYANAN && systemctl start php8.3-fpm && systemctl start nginx \
     && [ "$(systemctl is-active php8.3-fpm)" = active ] && [ "$(systemctl is-active nginx)" = active ]; then echo "OK  layanan dinyalakan"; return 0; fi
  echo "GAGAL menyalakan layanan: kembali ke mode pemeliharaan (pohon kode tidak disentuh)"; masuk_pemeliharaan; return 1; }
~~~

**Kalau layanan gagal dinyalakan** (`GAGAL menyalakan layanan`): fungsi itu sudah mengembalikan mode pemeliharaan. Periksa keluarannya: harus ada `OK  mode pemeliharaan`. Kalau tidak ada, jalankan `masuk_pemeliharaan` sampai `OK`. **Jangan** memindah folder kode dan **jangan** menyalakan layanan dengan tangan. **[Admin server]** membaca `journalctl -u nginx -u php8.3-fpm -n 50`. Kalau sebabnya di luar kode (misalnya port dipakai proses lain, atau disk penuh), perbaiki lalu ulangi blok penyalaan. Kalau terjadi sesudah update, lakukan **Rollback dan pemulihan**. Kalau terjadi sesudah rollback, hubungi programmer senior.

**Setelah reboot atau SSH putus di tengah update/rollback:** layanan tetap mati karena di-mask. Buka SSH baru, jalankan blok variabel dan blok fungsi, lalu lanjutkan **hanya** lewat **Rollback dan pemulihan**. R2 memeriksa ulang status layanan yang sebenarnya sebelum memindah apa pun.

### Sebelum update

1. **[Owner]** Periksa paket baru dengan `SHA256SUMS.txt` (Langkah 3a). Baca `INVENTORY.md`: apakah ada **migrasi baru** (head skema) dan **grant baru** (`templates/sql/`).
2. **[Programmer]** Catat keadaan sekarang: `migrate.php status` (jumlah migrasi, head), dan `/api/ready` = 200.
3. **[Programmer]** Buat backup database (Langkah 8, `create` lalu `status` exit 0) dan salin file backup itu off-host.
4. **[Owner]** Simpan paket rilis yang **sedang berjalan** (folder `app/` dan `SHA256SUMS.txt`-nya) di laptop, terpisah dari paket baru. Jangan mengunduh `config/` ke laptop bersama.
5. **[Admin server]** Siapkan folder `releases` (sekali saja), lalu catat daftar file dan checksum pohon kode yang sedang berjalan:

   ~~~sh
   mkdir -p $REL && chown "$DEPLOY:$DEPLOY" $REL && chmod 700 $REL
   [ "$(stat -c %d $APP)" = "$(stat -c %d $REL)" ] && echo "OK  releases di filesystem yang sama"
   if [ -e $REL/aktif-sebelum-$TGL.sha256 ]; then echo "BERHENTI: catatan aktif-sebelum-$TGL sudah ada; jangan ditimpa, pakai TGL baru"
   else cd $APP && find public_html src bin migrations -type f -print0 | sort -z | xargs -0 sha256sum > $REL/aktif-sebelum-$TGL.sha256 && chmod 400 $REL/aktif-sebelum-$TGL.sha256; fi
   wc -l < $REL/aktif-sebelum-$TGL.sha256      # jumlah file pohon kode sekarang; tulis di catatan
   sha256sum < $REL/aktif-sebelum-$TGL.sha256 | cut -c1-64      # SIDIK_LAMA: salin lengkap (64 karakter) ke catatan update
   ~~~

   Kalau baris `OK` tidak muncul, atau muncul `BERHENTI`, **berhenti**: `releases` harus berada di filesystem yang sama dengan `<APP_DIR>` dan di luar `public_html`, dan setiap update memakai `TGL` baru.

   Catatan update sekarang berisi `BARU`, `TGL`, jumlah file, dan **`SIDIK_LAMA`**. `SIDIK_LAMA` adalah satu-satunya bukti di luar server tentang isi pohon kode lama; tanpa nilai itu pemulihan menolak berjalan.

### Update

6. **[Admin server]** Buat folder staging baru yang kosong untuk rilis baru:

   ~~~sh
   mkdir $S && chown "$DEPLOY:$DEPLOY" $S
   ~~~

7. **[Owner]** Dengan WinSCP (login sebagai `DEPLOY`), unggah dari paket baru ke `<APP_ROOT>/releases/<BARU>/`:
   - folder `app/public_html/`, `app/src/`, `app/bin/`, `app/migrations/` → menjadi `<BARU>/public_html/`, `<BARU>/src/`, `<BARU>/bin/`, `<BARU>/migrations/`;
   - file `SHA256SUMS.txt` → `<BARU>/SHA256SUMS.txt`.

   **Jangan** mengunggah `app/config/`. Aktifkan **Show hidden files** dan mode **Binary**. Kalau upload terputus atau ada galat, hapus seluruh folder `<BARU>` di server dan ulangi langkah 6–7 dari awal. Jangan melanjutkan upload yang setengah jadi.

8. **[Programmer]** Periksa pohon staging: setiap checksum cocok **dan** daftar file persis sama dengan paket, tidak lebih dan tidak kurang:

   ~~~sh
   cd $S
   grep -E '  app/(public_html|src|bin|migrations)/' SHA256SUMS.txt | sed 's#  app/#  #' > daftar.sha256
   sha256sum -c --quiet daftar.sha256 && echo "OK  checksum staging cocok"
   diff <(sed 's/^[0-9a-f]*  //' daftar.sha256 | sort) <(find public_html src bin migrations -type f | sort) && echo "OK  daftar file staging persis sama dengan paket"
   ~~~

   Kedua baris `OK` wajib muncul. File tambahan (misalnya sisa `.filepart` dari upload yang terputus) membuat `diff` gagal: ulangi langkah 6–7.

9. **[Admin server]** Atur pemilik dan izin pohon staging (sama seperti Langkah 3c, tetapi di folder staging):

   ~~~sh
   chown -R "$DEPLOY:$DEPLOY" "$S/public_html"
   find "$S/public_html" -type d -exec chmod 755 {} \;; find "$S/public_html" -type f -exec chmod 644 {} \;
   for d in src bin migrations; do
     chown -R "$DEPLOY:$PHP_USER" "$S/$d"
     find "$S/$d" -type d -exec chmod 750 {} \;; find "$S/$d" -type f -exec chmod 640 {} \;
   done
   ~~~

10. **[Admin server]** Masuk **mode pemeliharaan** (lihat **Mode pemeliharaan** di atas; blok variabel dan blok fungsi sudah dijalankan di sesi ini), supaya tidak ada permintaan yang dilayani selama pohon kode diganti. Jangan lakukan saat jadwal backup cron (Langkah 8, 01:15) atau saat perintah operator lain berjalan.

    ~~~sh
    masuk_pemeliharaan
    ~~~

    Baris terakhir wajib `OK  mode pemeliharaan: …`. Kalau muncul `TOLAK`, **berhenti** dan jangan lanjut ke langkah 11; belum ada folder yang dipindah. Perbaiki sebabnya (lihat baris `TOLAK`), lalu ulangi langkah 10.

    **Membatalkan update sebelum langkah 11** (misalnya karena `TOLAK` belum bisa diperbaiki dan situs harus melayani lagi): blok ini memeriksa bahwa pohon kode aktif masih persis sama dengan catatan langkah 5, lalu baru melepas mask dan menyalakan layanan. Jangan dipakai sesudah langkah 11 dimulai; untuk itu ada **Rollback dan pemulihan**.

    ~~~sh
    cd $APP && [ ! -e $LAMA ] && [ "$(ls -A $APP | tr '\n' ' ')" = "bin config migrations public_html src " ] && sha256sum -c --quiet --strict $REL/aktif-sebelum-$TGL.sha256 && diff <(sed 's/^[0-9a-f]*  //' $REL/aktif-sebelum-$TGL.sha256 | sort) <(find public_html src bin migrations -type f | sort) && [ -z "$(find public_html src bin migrations ! -type f ! -type d)" ] && echo "OK  pohon aktif tidak berubah sejak langkah 5" && nyalakan_layanan || echo "BERHENTI: layanan TIDAK dinyalakan; tetap dalam mode pemeliharaan"
    ~~~

    Langkah ini hanya untuk server yang memenuhi **prasyarat server** di atas. Di hosting dengan panel (Apache/LiteSpeed), **jangan** update dengan prosedur ini.

11. **[Admin server]** Ganti pohon kode: untuk setiap folder, pindahkan yang berjalan ke `sebelum-<TGL>`, lalu pindahkan yang dari staging ke `<APP_DIR>`. Tidak ada file yang disalin, ditimpa, atau dihapus. Langkah ini hanya dijalankan **satu kali** per `TGL`:

    ~~~sh
    if ! cek_pemeliharaan; then echo "BERHENTI: mode pemeliharaan tidak terbukti. Tidak ada folder yang dipindah; kembali ke langkah 10"
    elif mkdir $LAMA; then
      for d in public_html src bin migrations; do
        mv -T "$APP/$d" "$LAMA/$d" && mv -T "$S/$d" "$APP/$d" || { echo "GAGAL di $d: BERHENTI. Tetap dalam mode pemeliharaan; lakukan Rollback dan pemulihan"; break; }
      done
    else echo "BERHENTI: $LAMA sudah ada (langkah ini pernah dijalankan). Jangan ulangi; lakukan Rollback dan pemulihan"; fi
    ls -A $APP      # harus tepat: bin config migrations public_html src
    cd $APP && sha256sum -c --quiet $S/daftar.sha256 && diff <(sed 's/^[0-9a-f]*  //' $S/daftar.sha256 | sort) <(find public_html src bin migrations -type f | sort) && echo "OK  pohon aktif = rilis baru, persis"
    ~~~

    `config/`, log, backup, dan database tidak tersentuh. Lalu jalankan pemeriksaan identitas Langkah 4.6 (setiap baris `OK`).

    Langkah ini memeriksa ulang mode pemeliharaan sebelum memindah apa pun. Kalau muncul `BERHENTI: mode pemeliharaan tidak terbukti`, tidak ada yang dipindah: kembali ke langkah 10.

    Kalau muncul `GAGAL` atau `BERHENTI` yang lain, baris `OK` tidak muncul, atau SSH terputus atau server reboot selama langkah ini: **jangan** menyalakan layanan, **jangan** mengulang langkah 11, dan **jangan** memindah atau menghapus folder dengan tangan. Langsung ke **Rollback dan pemulihan**.

12. **[Programmer]** Hanya kalau paket membawa migrasi baru: buka kunci `tamos_migrate`, jalankan `migrate.php apply` lalu `status`, terapkan grant baru jika ada, lalu kunci lagi. Kalau paket membawa grant baru tanpa migrasi (misalnya `05-bootstrap-recovery-grants.sql`), terapkan grant itu; grant bersifat menambah dan aman diterapkan dua kali.

13. **[Admin server]** Keluar dari mode pemeliharaan, **hanya** kalau langkah 11 mencetak `OK  pohon aktif = rilis baru, persis`, Langkah 4.6 mencetak `OK` di setiap baris, dan langkah 12 (bila dijalankan) berhasil. Blok ini memeriksa ulang seluruh pohon kode aktif, lalu melepas mask dan menyalakan layanan **hanya** kalau hasilnya persis sama dengan rilis baru:

    ~~~sh
    cd $APP && [ "$(ls -A $APP | tr '\n' ' ')" = "bin config migrations public_html src " ] && sha256sum -c --quiet --strict $S/daftar.sha256 && diff <(sed 's/^[0-9a-f]*  //' $S/daftar.sha256 | sort) <(find public_html src bin migrations -type f | sort) && [ -z "$(find public_html src bin migrations ! -type f ! -type d)" ] && echo "OK  pohon aktif = rilis baru, persis" && nyalakan_layanan || echo "BERHENTI: layanan TIDAK dinyalakan; tetap dalam mode pemeliharaan (lihat Kalau layanan gagal dinyalakan)"
    ~~~

    Ulangi pemeriksaan Langkah 7, lalu masuk sebagai CEO dan buka setiap halaman.

**Update ke v3.0.0 RC ini dari RC sebelumnya:** tidak ada migrasi baru (tetap skema 42, head 0042). Yang perlu: langkah 5–11 dan 13 (pohon kode), langkah 12 untuk `05-bootstrap-recovery-grants.sql` kalau belum pernah diterapkan, dan perbaikan identitas Langkah 3c/4 bila server masih memakai `www-data` untuk `config.local.php` dan log. Kalau log web dan operator masih satu file, ubah `log_path` sesuai tabel Langkah 4.2 dan buat `logs/web` dan `logs/ops`.

Simpan folder `sebelum-<TGL>` sampai update berikutnya berhasil. Folder staging `<BARU>` sekarang hanya berisi `SHA256SUMS.txt` dan `daftar.sha256`.

### Kapan rollback dan pemulihan

Lakukan **Rollback dan pemulihan** kalau:

- setelah update selesai: `/api/ready` tidak 200, CEO tidak bisa masuk, ada halaman yang galat, atau angka yang tampil berbeda dari sebelum update;
- langkah 11 mencetak `GAGAL` atau `BERHENTI` (kecuali `BERHENTI: mode pemeliharaan tidak terbukti`, yang belum memindah apa pun), tidak mencetak baris `OK`, atau terhenti di tengah (SSH putus, listrik mati, reboot);
- langkah 13 gagal menyalakan layanan rilis baru;
- rollback atau pemulihan sebelumnya sendiri terhenti di tengah;
- tidak ada yang yakin folder mana yang sedang aktif.

Jangan memperbaiki data secara manual di database, dan jangan memindah, menyalin, atau menghapus folder kode dengan tangan.

### Rollback dan pemulihan (tanpa migrasi baru)

Mengembalikan **persis** pohon kode yang berjalan sebelum update, dari keadaan apa pun: update belum mulai, terhenti di folder mana pun, sudah selesai, atau rollback sebelumnya terhenti. Prosedur ini hanya untuk update **tanpa** migrasi baru; kalau langkah 12 sudah menjalankan `migrate.php apply`, lihat bagian berikutnya.

Cara kerjanya, dalam dua tahap:

- **Periksa dulu, belum memindah apa pun.** Untuk setiap folder (`public_html`, `src`, `bin`, `migrations`) prosedur mencari versi lama yang **utuh**: isi dan jumlah filenya harus persis sama dengan `aktif-sebelum-<TGL>.sha256`, dan sidik file daftar itu harus sama dengan `SIDIK_LAMA` di catatan. Versi lama boleh masih di `<APP_DIR>` (belum ditukar) atau sudah di arsip `sebelum-<TGL>`. Kalau untuk satu folder saja versi lama yang utuh tidak ditemukan, prosedur **menolak** dan tidak memindahkan apa pun.
- **Baru kemudian memindah.** Folder yang sudah versi lama dibiarkan. Folder aktif yang bukan versi lama (rilis baru, atau isi yang tidak dikenal) **disisihkan** ke `gagal-<TGL>`, tidak dihapus. Versi lama dari arsip dikembalikan ke `<APP_DIR>`. Folder di staging `<BARU>` tidak disentuh.

Setelah itu seluruh pohon aktif diperiksa sekali lagi (daftar file lengkap dan semua checksum). Layanan hanya boleh dinyalakan kalau pemeriksaan itu `OK`. Prosedur ini **aman diulang**: kalau terhenti, jalankan lagi dari R1; folder yang sudah kembali tidak dipindah lagi.

R1. **[Admin server]** Buka SSH baru (`sudo -i`). Set ulang variabel di awal bagian **Update aplikasi** dengan nilai `BARU` dan `TGL` **dari catatan update**, lalu jalankan blok fungsi **Mode pemeliharaan**.

R2. **[Admin server]** bersama **[Programmer]**: isi `SIDIK_LAMA` dari catatan update (langkah 5), lalu jalankan seluruh blok ini sekaligus. Sebelum memindah apa pun, blok ini membuat dan **memeriksa ulang** mode pemeliharaan (`masuk_pemeliharaan`). Kalau mode pemeliharaan tidak terbukti, blok berhenti tanpa memindah apa pun:

   ~~~sh
   SIDIK_LAMA=isi-dari-catatan      # 64 karakter dari catatan update (langkah 5)
   GAGAL=$REL/gagal-$TGL; DAFTAR_LAMA=$REL/aktif-sebelum-$TGL.sha256; DAFTAR_BARU=$S/daftar.sha256; KODE="public_html src bin migrations"
   cocok(){ [ -d "$1/$2" ] && [ ! -L "$1/$2" ] && [ -f "$3" ] || return 1
     ( cd "$1" && sha256sum -c --quiet --strict <(grep "  $2/" "$3") >/dev/null 2>&1 \
       && [ "$(grep "  $2/" "$3" | sed 's/^[0-9a-f]*  //' | sort)" = "$(find "$2" -type f | sort)" ] && [ -z "$(find "$2" ! -type f ! -type d)" ] ); }
   sidik_ok(){ [ -f "$DAFTAR_LAMA" ] && [ "$(sha256sum < "$DAFTAR_LAMA" | cut -c1-64)" = "$SIDIK_LAMA" ]; }
   laporan(){ local d p; for d in $KODE; do for p in "$APP" "$LAMA" "$S" "$GAGAL"; do [ -e "$p/$d" ] || [ -L "$p/$d" ] || continue
       if cocok "$p" $d "$DAFTAR_LAMA"; then echo "  $p/$d: versi LAMA, utuh"; elif cocok "$p" $d "$DAFTAR_BARU"; then echo "  $p/$d: rilis BARU, utuh"; else echo "  $p/$d: TIDAK DIKENAL"; fi
     done; done; }
   periksa_lama(){ sidik_ok && [ "$(ls -A "$APP" | tr '\n' ' ')" = "bin config migrations public_html src " ] || return 1
     for d in $KODE; do cocok "$APP" $d "$DAFTAR_LAMA" || return 1; done
     echo "OK  pohon aktif = rilis sebelumnya, persis ($(wc -l < "$DAFTAR_LAMA") file, semua checksum cocok)"; }
   pulihkan(){ local d t n rencana=""
     sidik_ok || { echo "TOLAK: $DAFTAR_LAMA tidak ada, atau sidiknya tidak sama dengan SIDIK_LAMA di catatan. Tidak ada yang dipindah."; return 1; }
     echo "Letak pohon kode sekarang:"; laporan
     for d in $KODE; do
       if cocok "$APP" $d "$DAFTAR_LAMA"; then echo "TETAP       $d: yang aktif sudah versi lama"
       elif cocok "$LAMA" $d "$DAFTAR_LAMA"; then rencana="$rencana $d"; echo "RENCANA     $d: versi lama yang utuh ada di arsip $LAMA/$d"
       else echo "TOLAK: versi lama $d yang utuh tidak ada di $APP maupun di $LAMA. Tidak ada yang dipindah."; return 1; fi
     done
     for d in $rencana; do
       if [ -e "$APP/$d" ] || [ -L "$APP/$d" ]; then
         mkdir -p "$GAGAL" && t=$GAGAL/$d && n=1 && while [ -e "$t" ] || [ -L "$t" ]; do t=$GAGAL/$d.$n; n=$((n+1)); done \
           && mv -T "$APP/$d" "$t" && echo "DISISIHKAN  $APP/$d -> $t" || { echo "GAGAL menyisihkan $APP/$d. Berhenti; ulangi dari R1."; return 1; }
       fi
       [ ! -e "$APP/$d" ] && mv -T "$LAMA/$d" "$APP/$d" && echo "DIKEMBALIKAN $LAMA/$d -> $APP/$d" || { echo "GAGAL mengembalikan $d. Berhenti; ulangi dari R1."; return 1; }
     done
     periksa_lama || { echo "TOLAK: pohon aktif belum persis sama dengan rilis sebelumnya. Layanan tetap mati."; laporan; ls -A "$APP"; return 1; }; }
   if masuk_pemeliharaan; then pulihkan; else echo "TOLAK: mode pemeliharaan tidak terbukti. Tidak ada yang dipindah."; fi
   ~~~

   Arti keluarannya:

   | Keluaran | Artinya | Lanjut |
   |---|---|---|
   | `OK  pohon aktif = rilis sebelumnya, persis …` | Pohon kode lama lengkap dan terverifikasi | R3 |
   | `TOLAK: mode pemeliharaan tidak terbukti` (dengan baris `TOLAK` tentang status, mask, atau proses) | Layanan tidak bisa dihentikan, di-mask, atau diperiksa. Tidak ada yang dipindah | Perbaiki sebabnya (lihat **Mode pemeliharaan**), lalu ulangi R2. **Jangan** menyalakan layanan |
   | `TOLAK: … tidak ada, atau sidiknya tidak sama …` | Daftar file lama hilang/berubah, atau `SIDIK_LAMA` salah ketik | Periksa `SIDIK_LAMA` di catatan dan ulangi R2. Kalau tetap `TOLAK`: berhenti, hubungi programmer senior |
   | `TOLAK: versi lama <folder> yang utuh tidak ada …` | Versi lama folder itu hilang atau isinya berubah. Tidak ada yang dipindah | Berhenti, tetap dalam mode pemeliharaan, hubungi programmer senior. Pemulihan memakai paket rilis lama yang disimpan di laptop (langkah 4) |
   | `TOLAK: pohon aktif belum persis sama …` | Ada file atau folder tak terduga di `<APP_DIR>` | Berhenti, hubungi programmer senior. Jangan menghapus apa pun |
   | `GAGAL …` atau SSH putus | Satu `mv` gagal atau terhenti | Ulangi dari R1. Kalau `GAGAL` muncul lagi di tempat yang sama: berhenti, hubungi programmer senior |

R3. **[Admin server]** Di sesi SSH yang sama, jalankan pemeriksaan identitas Langkah 4.6 (setiap baris `OK`).

R4. **[Admin server]** Keluar dari mode pemeliharaan. Blok ini memeriksa ulang seluruh pohon kode, lalu melepas mask dan menyalakan layanan **hanya** kalau hasilnya `OK`. Kalau penyalaan gagal, mode pemeliharaan dipasang lagi (lihat **Kalau layanan gagal dinyalakan**). Kalau SSH sempat putus atau server sempat reboot sejak R2, ulangi R1 dan R2 dulu:

   ~~~sh
   periksa_lama && nyalakan_layanan || echo "BERHENTI: layanan TIDAK dinyalakan; tetap dalam mode pemeliharaan (lihat Kalau layanan gagal dinyalakan)"
   ~~~

R5. **[Owner]** Ulangi pemeriksaan Langkah 7 dan masuk sebagai CEO.

Setelah pemulihan: rilis baru yang sempat aktif ada di `gagal-<TGL>`, sisa staging di `<BARU>`, dan arsip `sebelum-<TGL>` kosong atau berisi folder yang tidak perlu dikembalikan. **Jangan hapus** folder-folder itu; programmer yang menganalisis dan memutuskan. Update berikutnya selalu memakai `BARU` dan `TGL` baru, mulai dari langkah 5.

Pemilik dan izin file ikut terbawa saat `mv`. Grant baru boleh tetap ada; versi lama tidak memakainya. Konfigurasi, database, kunci, backup, log, dan riwayat audit tidak disentuh oleh prosedur ini.

### Rollback dengan migrasi baru (skema berubah)

Rollback pohon kode saja **tidak aman**, karena versi lama mungkin tidak cocok dengan skema baru. Migrasi tidak punya fungsi "undo". Tetap dalam mode pemeliharaan, hentikan, dan hubungi programmer senior. Pemulihan database berarti restore backup ke database **baru yang kosong** (lihat `BACKUP.md`), hanya dengan **izin tertulis Owner**. Jangan pernah menimpa database operasional.

Saat update maupun rollback, jangan pernah menyentuh `config/`, log, backup, atau kunci. Data, akun, kunci enkripsi, riwayat backup, dan audit tetap di database dan folder privat; mengganti pohon kode tidak menghapusnya.
