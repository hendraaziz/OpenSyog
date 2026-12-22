<div align="center">

# 🐬 OpenSyog

### Database client desktop yang ringan, cepat & cantik untuk **MySQL · MariaDB · PostgreSQL · SQLite**

<p>
<img src="https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white" alt="Tauri 2">
<img src="https://img.shields.io/badge/Rust-stable-CE422B?logo=rust&logoColor=white" alt="Rust">
<img src="https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=white" alt="React 18">
<img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-555" alt="Platforms">
<img src="https://img.shields.io/badge/installer-%3C%206%20MB-brightgreen" alt="Size">
<img src="https://img.shields.io/github/v/release/hendraaziz/OpenSyog?label=release" alt="Release">
<img src="https://img.shields.io/github/downloads/hendraaziz/OpenSyog/total?label=downloads" alt="Downloads">
<img src="https://img.shields.io/badge/license-MIT-green" alt="License">
</p>

**[⬇️ Download](../../releases/latest) · [🇮🇩 Bahasa Indonesia](#-bahasa-indonesia) · [🇬🇧 English](#-english)**

<br>

<img src="docs/screenshots/main-light.png" alt="OpenSyog main window" width="860">

</div>

---

<div align="center">

### 🖼️ Preview

| Light mode | Dark mode |
|:--:|:--:|
| <img src="docs/screenshots/main-light.png" width="430"> | <img src="docs/screenshots/main-dark.png" width="430"> |
| **🤖 Asisten AI SQL** | **🔎 Cari objek lintas database** |
| <img src="docs/screenshots/ai-assistant.png" width="430"> | <img src="docs/screenshots/object-search.png" width="430"> |
| **🖱️ Menu klik-kanan di grid** | **⬆️ Auto-update** |
| <img src="docs/screenshots/context-menu.png" width="430"> | <img src="docs/screenshots/auto-update.png" width="430"> |

</div>

---

## ✨ Sorotan / Highlights

- 🐬 **4 database dalam 1 aplikasi** — MySQL, MariaDB, PostgreSQL, SQLite
- 🪶 **Ringan & cepat** — backend Rust (Tauri 2), installer < 6 MB, tanpa Electron
- 🤖 **Asisten AI SQL** — natural language → SQL, Explain, Fix-error (OpenAI / Claude / Gemini / Ollama)
- 🔗 **Multi-koneksi paralel** + **SSH tunnel** (password/key, keepalive, auto-reconnect)
- ✏️ **Edit data langsung** gaya Navicat — termasuk hasil query & join (MySQL/MariaDB)
- 🔎 **Database-wide search** — cari nama tabel/kolom/view lintas database (Ctrl+Shift+F)
- 📦 **Copy table/database antar host**, export CSV/JSON/SQL/**Markdown/XLSX**
- 🌙 **Dark mode** + 🎨 koneksi berwarna (penanda prod/dev)
- 🔄 **Auto-update** terpasang (cek & pasang versi terbaru langsung dari aplikasi)
- 🔐 **Password aman di OS keyring** (Windows Credential Manager / macOS Keychain / Linux Secret Service)

<br>

<div align="center">
<b>🇮🇩 <a href="#-bahasa-indonesia">Bahasa Indonesia</a> &nbsp;·&nbsp; 🇬🇧 <a href="#-english">English</a></b>
</div>

---

<a id="-bahasa-indonesia"></a>

## 🇮🇩 Bahasa Indonesia

Database client desktop lintas platform (Windows / macOS / Linux) untuk **MySQL, MariaDB, PostgreSQL, dan SQLite** — dibangun dengan **Tauri 2 + React + Rust**. Ringan (installer < 6 MB), cepat, dan berfitur lengkap untuk administrasi database sehari-hari.

### 📦 Instalasi Cepat (Tanpa Build)

Download installer dari halaman **[GitHub Releases](../../releases/latest)** — dibangun otomatis oleh GitHub Actions untuk **semua platform** (Windows, macOS Intel & Apple Silicon, Linux) pada setiap rilis tag. Ambil file sesuai OS:

| OS | File | Catatan |
|---|---|---|
| **Windows** | `OpenSyog_x.y.z_x64-setup.exe` | Installer wizard (rekomendasi) |
| **Windows** | `OpenSyog_x.y.z_x64_en-US.msi` | Alternatif MSI untuk deployment enterprise |
| **macOS** | `OpenSyog_x.y.z_aarch64.dmg` | Apple Silicon (M1/M2/M3) |
| **macOS** | `OpenSyog_x.y.z_x64.dmg` | Intel |
| **Linux** | `OpenSyog_x.y.z_amd64.AppImage` / `.deb` | AppImage portable, .deb untuk Debian/Ubuntu |

> **Catatan:** sejak v0.1.3 semua installer dibuat otomatis oleh CI dan terpasang di halaman GitHub Releases. Folder [`releases/`](releases/) di repo hanya arsip installer lama. Anda juga bisa build sendiri kapan saja dengan `npm run tauri build` — hanya butuh 5–10 menit.

**Cara install (user awam):**

1. Buka halaman **[Releases](../../releases/latest)** dan download file installer sesuai OS Anda
2. **Windows**: double-click file `.exe` → jika muncul *"Windows protected your PC"* (SmartScreen, karena belum ada code signing), klik **More info → Run anyway** → ikuti wizard → selesai, OpenSyog muncul di Start Menu
3. **macOS**: double-click `.dmg` → drag **OpenSyog.app** ke folder **Applications** → buka dari Launchpad. Jika muncul peringatan *"unidentified developer"*: **System Settings → Privacy & Security → Open Anyway**
4. **Linux**: `.AppImage` — beri permission execute (`chmod +x OpenSyog_*.AppImage`) lalu double-click; `.deb` — install via `sudo dpkg -i OpenSyog_*.deb` atau double-click di file manager

### 🧩 Fitur

#### 🔗 Koneksi
- **Multi koneksi paralel** — banyak koneksi MySQL/MariaDB/PostgreSQL aktif bersamaan, tampil sebagai tree per koneksi di sidebar
- **Simpan koneksi** — profil tersimpan di disk (`%APPDATA%/OpenSyog/connections.json`), password aman di **OS keyring** (Windows Credential Manager / macOS Keychain / Linux Secret Service)
- **Edit & hapus koneksi tersimpan** — password otomatis terisi kembali (prefill) saat edit
- **Test Koneksi** — membuka SSH tunnel (bila diaktifkan) lalu connect DB; pesan sukses menampilkan status SSH & versi server
- **Modal Connect** — saat sudah terkoneksi, tombol New Connection menampilkan daftar saved connections + opsi buat baru
- **SSH tunnel** — password maupun private key; mendukung server SSH lama (algoritma legacy SHA1/RSA/CBC tetap didukung); **keepalive** agar tahan idle lama
- **Auto-reconnect** — koneksi DB yang idle/terputus (mis. *Broken pipe* / *Connection closed*) otomatis dipulihkan saat akses berikutnya, termasuk re-`USE` database aktif
- **SSL/TLS** untuk koneksi langsung
- **SQLite** — koneksi berbasis file: pilih/buat file `.db`/`.sqlite` (tanpa host/port/user/SSH)
- **Import koneksi dari SQLyog (.sycs)** — checklist per koneksi
- **Export koneksi ke .sycs** — kompatibel dua arah dengan SQLyog
- **🎨 Koneksi berwarna** — beri warna per koneksi sebagai penanda prod/dev

#### ⌨️ SQL Editor
- Multi tab query per koneksi (`+` / Ctrl+T), eksekusi **F9** atau **Ctrl/Cmd+Enter**
- **Autocomplete kontekstual**: `db.` → tabel; `tabel.` / `db.tabel.` → kolom; **alias** dikenali otomatis (`FROM users u` → `u.` → kolom users)
- **Run / Run All** — jalankan statement di posisi kursor, atau semua statement sekaligus; hasil tiap statement tampil di tab result terpisah, dengan indikator loading + waktu eksekusi di footer
- **EXPLAIN** satu klik, **Format SQL** (pretty-print), **snippet SQL** tersimpan
- **Find & Replace** (menu **Edit**) — cari & ganti teks di editor
- **Menu klik-kanan di editor** — Run, Run All, Explain, Format, cut/copy/paste, comment, Find
- **Rename tab** query (double-click label); konfirmasi saat menutup tab yang berisi query
- Double-click nama **db / tabel / kolom** di sidebar → langsung tersisip ke editor
- **Panel Messages** gaya SQLyog — ringkasan *N query dijalankan, X sukses, Y error* lengkap dengan Error Code, pesan, dan total waktu
- Query history (200 terakhir) dengan tombol Copy
- **Warna sintaks SQL**, **autocomplete lintas-database** (tipe data + 🔑 PK, Tab/Enter untuk konfirmasi), bracket-match + highlight baris aktif, **riwayat persisten** + pencarian

#### 📊 Data Grid
- **Edit inline** double-click cell, autosave saat pindah baris
- **Edit hasil query** gaya Navicat — pilih tabel di dropdown, edit instan, simpan per baris, **rollback** otomatis saat error akses (MySQL/MariaDB)
- Set NULL, duplikat baris, hapus baris, bulk delete via checkbox
- Paging + limit selector (100–5000 / Semua), deteksi primary key otomatis
- Kolom ber-relasi (FK) ditandai 🔗 — klik untuk lihat isi tabel sumber ter-filter
- **Form input baris baru** dengan kolom wajib terisi (menghindari error *Field doesn't have a default value*)
- **Paste dari Excel/spreadsheet** untuk banyak baris sekaligus, dimulai dari sel aktif; navigasi antar sel dengan panah keyboard + seleksi Shift
- **Menu klik-kanan di grid** — urutkan, filter nilai sel, salin sel/baris/kolom, detail sel, edit/duplikat/hapus baris, export
- Tombol **First / Last page**

#### 🤖 AI, Pencarian & Produktivitas
- **Asisten AI SQL** — generate SQL dari bahasa natural, **Explain**, dan **Fix-error**. Provider: OpenAI, Claude, Gemini, atau endpoint OpenAI-compatible/Ollama. Hanya skema (nama tabel/kolom) yang dikirim, **tanpa data**; API key di OS keyring. Tersedia tombol **Tes model & API key**.
- **Database-wide search** (Ctrl+Shift+F) — cari nama tabel/kolom/view lintas database
- **Import koneksi dari DBeaver** (`data-sources.json`) — isi ulang password lalu simpan
- **Export Markdown & XLSX** (selain CSV/TSV/JSON/SQL/HTML)
- **Dark mode** (toggle tema) + token warna semantik yang konsisten

#### 🖱️ Menu Context (klik kanan)
- **Database**: Refresh, Create Table, Drop, Copy Name, Set as Active
- **Tabel**: Open, Structure, Create/Alter Table, Manage Relations, Rename, Duplicate, Truncate, Drop, Copy as SELECT/INSERT, **Backup/Dump SQL**, **Import CSV**, **Copy Table/Database ke host lain**, **Lihat 100 teratas**, **Hitung baris**, **Salin SELECT berkolom**
- **View / Stored Procedure / Function / Trigger / Event**: Alter, Drop

#### 📦 Copy Database / Tabel (antar host)
- Salin **struktur dan/atau data** tabel ke database lain — di host/koneksi yang **sama maupun berbeda** (mirip fitur SQLyog)
- Akses via **klik kanan** database/tabel atau menu **Table**
- Pilih tabel (checklist), database tujuan, opsi *Structure only* dan *Drop if exists*
- **Progress bar**: tabel ke-x dari total + jumlah baris terproses
- Relasi foreign key **diabaikan saat copy** (`FOREIGN_KEY_CHECKS=0`) sehingga tabel ber-relasi tetap tersalin walau tabel acuan belum ada — definisi relasi tetap tersimpan di struktur tabel

#### 💾 Export & Import
- Export query/tabel ke **CSV, TSV, JSON, SQL INSERT, HTML, Markdown, XLSX**
- Dump tabel ke file SQL (DDL + data), import CSV ke tabel

#### 🔄 Auto-update
- Cek versi terbaru otomatis saat aplikasi dibuka (bisa dimatikan jadi manual via **Help → Cek update otomatis**)
- **Download & install** langsung dari aplikasi, atau skip untuk menutup dialog
- **Help → Cek update…** untuk cek manual kapan saja

### 🚀 Cara Pakai

1. **Buat koneksi**: klik **New Connection** → isi host/port/user/password → **Test Koneksi** → **Simpan & Connect**
2. **SSH tunnel**: centang *Gunakan SSH tunnel* → host/port database = tujuan **setelah tunnel** (biasanya `127.0.0.1:3306`)
3. **Pilih database** di sidebar kiri → expand **Tables** → klik tabel untuk lihat data
4. **Query SQL**: ketik di editor, tekan **F9** atau **Ctrl/Cmd+Enter**
5. **Import koneksi dari SQLyog**: **Tools → Import Koneksi (SQLyog .sycs)…** → pilih file → checklist → **Import**
6. **Export koneksi**: **Tools → Export Koneksi (.sycs)…**

| Shortcut | Aksi |
|---|---|
| F9 / Ctrl+Enter | Eksekusi query |
| Ctrl+T / Ctrl+W | Tab baru / tutup tab |
| Ctrl+Shift+F | Cari objek lintas database |
| F5 | Refresh object browser |

### 🛠️ Build dari Source

**Prasyarat:** [Node.js](https://nodejs.org) ≥ 20, [Rust](https://rustup.rs) stable, dan dependensi platform (Windows: VS C++ Build Tools + WebView2; Linux: `libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev`; macOS: Xcode CLT).

```bash
npm install
npm run tauri dev       # development (hot reload)
npm run tauri build     # release + installer
npm run update-releases # build lalu copy installer ke folder releases/
```

Hasil build: `src-tauri/target/release/bundle/` (installer per platform).

> **Penting:** hanya jalankan binary dari `target/release` atau hasil installer. Binary `target/debug` / `cargo build` tidak bisa jalan sendiri (butuh dev server Vite) — jika muncul `ERR_CONNECTION_REFUSED`, artinya Anda menjalankan binary yang salah.

### 🗄️ Penyimpanan Data

| Data | Lokasi |
|---|---|
| Profil koneksi | `%APPDATA%/OpenSyog/connections.json` (Windows) / `~/Library/Application Support/OpenSyog/` (macOS) / `~/.config/OpenSyog/` (Linux) |
| Password DB & SSH | OS keyring (service `OpenSyog`) — terenkripsi oleh OS |
| Preferensi (tema, snippet, AI) | localStorage aplikasi |
| Query history | memori (hilang saat close) |

### 🩺 Troubleshooting

| Masalah | Solusi |
|---|---|
| `ERR_CONNECTION_REFUSED` | Anda menjalankan binary debug/salah — pakai installer dari `releases/` atau `npm run tauri build` |
| SmartScreen memblokir install | **More info → Run anyway** (belum ada code signing) |
| macOS "unidentified developer" | **System Settings → Privacy & Security → Open Anyway** |
| SSH tunnel gagal | Cek host/port; key harus format OpenSSH; server sangat lama mungkin pakai KEX yang tidak didukung |
| Tabel tidak muncul | Klik kanan database → Refresh |

---

<a id="-english"></a>

## 🇬🇧 English

A cross-platform desktop database client (Windows / macOS / Linux) for **MySQL, MariaDB, PostgreSQL, and SQLite** — built with **Tauri 2 + React + Rust**. Lightweight (installer < 6 MB), fast, and full-featured for daily database administration.

### 📦 Quick Install (No Build Required)

Download installers from the **[GitHub Releases](../../releases/latest)** page — built automatically by GitHub Actions for **all platforms** (Windows, macOS Intel & Apple Silicon, Linux) on every tag release. Grab the file for your OS:

| OS | File | Notes |
|---|---|---|
| **Windows** | `OpenSyog_x.y.z_x64-setup.exe` | Wizard installer (recommended) |
| **Windows** | `OpenSyog_x.y.z_x64_en-US.msi` | MSI alternative for enterprise deployment |
| **macOS** | `OpenSyog_x.y.z_aarch64.dmg` | Apple Silicon (M1/M2/M3) |
| **macOS** | `OpenSyog_x.y.z_x64.dmg` | Intel |
| **Linux** | `OpenSyog_x.y.z_amd64.AppImage` / `.deb` | AppImage portable, .deb for Debian/Ubuntu |

> **Note:** since v0.1.3 all installers are produced automatically by CI and attached to the GitHub Releases page. The in-repo [`releases/`](releases/) folder only holds older installers. You can also build your own anytime with `npm run tauri build` — takes only 5–10 minutes.

**How to install (beginners):**

1. Open the **[Releases](../../releases/latest)** page and download the installer for your OS
2. **Windows**: double-click the `.exe` → if *"Windows protected your PC"* appears (SmartScreen, no code signing yet), click **More info → Run anyway** → follow the wizard → done, OpenSyog appears in the Start Menu
3. **macOS**: double-click `.dmg` → drag **OpenSyog.app** into **Applications** → open from Launchpad. If an *"unidentified developer"* warning appears: **System Settings → Privacy & Security → Open Anyway**
4. **Linux**: `.AppImage` — make it executable (`chmod +x OpenSyog_*.AppImage`) then double-click; `.deb` — install via `sudo dpkg -i OpenSyog_*.deb` or double-click in your file manager

### 🧩 Features

#### 🔗 Connections
- **Multiple parallel connections** — many MySQL/MariaDB/PostgreSQL connections active simultaneously, shown as a tree per connection in the sidebar
- **Saved connections** — profiles stored on disk, passwords securely stored in the **OS keyring** (Windows Credential Manager / macOS Keychain / Linux Secret Service)
- **Edit & delete saved connections** — passwords are automatically prefilled when editing
- **Test Connection** — opens the SSH tunnel (when enabled) then connects to the DB; success message shows SSH status & server version
- **Connect modal** — when already connected, the New Connection button shows the saved connections list plus a create-new option
- **SSH tunnel** — password or private key; supports legacy SSH servers (SHA1/RSA/CBC algorithms); **keepalive** to survive long idle periods
- **Auto-reconnect** — idle/dropped DB connections (e.g. *Broken pipe* / *Connection closed*) are automatically restored on next access, including re-`USE` of the active database
- **SSL/TLS** for direct connections
- **SQLite** — file-based connection: pick/create a `.db`/`.sqlite` file (no host/port/user/SSH)
- **Import connections from SQLyog (.sycs)** — per-connection checklist
- **Export connections to .sycs** — two-way compatible with SQLyog
- **🎨 Color-coded connections** — tag each connection as prod/dev

#### ⌨️ SQL Editor
- Multi query tabs per connection (`+` / Ctrl+T), execute with **F9** or **Ctrl/Cmd+Enter**
- **Contextual autocomplete**: `db.` → tables; `table.` / `db.table.` → columns; **aliases** recognized automatically (`FROM users u` → `u.` → users columns)
- **Run / Run All** — execute the statement at the cursor, or all statements at once; each statement's result appears in a separate result tab, with a loading indicator + execution time in the footer
- **EXPLAIN** in one click, **Format SQL** (pretty-print), saved **SQL snippets**
- **Find & Replace** (**Edit** menu) — find & replace text in the editor
- **Right-click menu in the editor** — Run, Run All, Explain, Format, cut/copy/paste, comment, Find
- **Rename tab** (double-click the label); confirmation when closing a tab containing a query
- Double-click a **db / table / column** name in the sidebar → inserted straight into the editor
- **Messages panel** SQLyog-style — summary *N queries executed, X success, Y errors* with Error Code, message, and total time
- Query history (last 200) with Copy button
- **SQL syntax highlighting**, **cross-database autocomplete** (data type + 🔑 PK, Tab/Enter to accept), bracket matching + active-line highlight, **persistent history** + search

#### 📊 Data Grid
- **Inline editing** via double-click, autosave on row change
- **Editable query results** Navicat-style — pick a table from the dropdown, edit inline, save per row, automatic **rollback** on access error (MySQL/MariaDB)
- Set NULL, duplicate row, delete row, bulk delete via checkboxes
- Paging + limit selector (100–5000 / All), automatic primary key detection
- Foreign key columns marked with 🔗 — click to view the filtered source table
- **New-row input form** with required columns (avoids the *Field doesn't have a default value* error)
- **Paste from Excel/spreadsheet** for many rows at once, starting at the active cell; cell navigation with arrow keys + Shift selection
- **Right-click menu in the grid** — sort, filter by cell value, copy cell/row/column, cell detail, edit/duplicate/delete row, export
- **First / Last page** buttons

#### 🤖 AI, Search & Productivity
- **AI SQL assistant** — generate SQL from natural language, **Explain**, and **Fix-error**. Providers: OpenAI, Claude, Gemini, or any OpenAI-compatible/Ollama endpoint. Only the schema (table/column names) is sent, **never row data**; API key in the OS keyring. Includes a **Test model & API key** button.
- **Database-wide search** (Ctrl+Shift+F) — find table/column/view names across databases
- **Import connections from DBeaver** (`data-sources.json`) — re-enter the password then save
- **Markdown & XLSX export** (in addition to CSV/TSV/JSON/SQL/HTML)
- **Dark mode** (theme toggle) with a consistent semantic color-token system

#### 🖱️ Context Menus (right-click)
- **Database**: Refresh, Create Table, Drop, Copy Name, Set as Active
- **Table**: Open, Structure, Create/Alter Table, Manage Relations, Rename, Duplicate, Truncate, Drop, Copy as SELECT/INSERT, **Backup/Dump SQL**, **Import CSV**, **Copy Table/Database to another host**, **View top 100**, **Count rows**, **Copy SELECT with columns**
- **View / Stored Procedure / Function / Trigger / Event**: Alter, Drop

#### 📦 Copy Database / Table (across hosts)
- Copy **structure and/or data** of tables to another database — on the **same or a different** host/connection (like SQLyog)
- Access via **right-click** on a database/table or the **Table** menu
- Pick tables (checklist), target database, *Structure only* and *Drop if exists* options
- **Progress bar**: table x of total + number of rows processed
- Foreign keys are **ignored during copy** (`FOREIGN_KEY_CHECKS=0`) so related tables copy even when the referenced table isn't present yet — the relation definition is still kept in the table structure

#### 💾 Export & Import
- Export query/table results to **CSV, TSV, JSON, SQL INSERT, HTML, Markdown, XLSX**
- Dump tables to SQL files (DDL + data), import CSV into tables

#### 🔄 Auto-update
- Automatically checks for a newer version on startup (can be switched to manual via **Help → Check updates automatically**)
- **Download & install** directly from the app, or skip to dismiss the dialog
- **Help → Check updates…** for a manual check anytime

### 🚀 Usage

1. **Create a connection**: click **New Connection** → fill in host/port/user/password → **Test Connection** → **Save & Connect**
2. **SSH tunnel**: check *Use SSH tunnel* → the DB host/port above is the target **after the tunnel** (usually `127.0.0.1:3306`)
3. **Select a database** in the left sidebar → expand **Tables** → click a table to view data
4. **SQL queries**: type in the editor, press **F9** or **Ctrl/Cmd+Enter**
5. **Import connections from SQLyog**: **Tools → Import Connections (SQLyog .sycs)…** → pick a file → checklist → **Import**
6. **Export connections**: **Tools → Export Connections (.sycs)…**

| Shortcut | Action |
|---|---|
| F9 / Ctrl+Enter | Execute query |
| Ctrl+T / Ctrl+W | New tab / close tab |
| Ctrl+Shift+F | Database-wide object search |
| F5 | Refresh object browser |

### 🛠️ Build from Source

**Prerequisites:** [Node.js](https://nodejs.org) ≥ 20, [Rust](https://rustup.rs) stable, plus platform-specific deps (Windows: VS C++ Build Tools + WebView2; Linux: `libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev`; macOS: Xcode CLT).

```bash
npm install
npm run tauri dev       # development (hot reload)
npm run tauri build     # release + installers
npm run update-releases # build then copy installers to releases/
```

Build output: `src-tauri/target/release/bundle/` (per-platform installers).

> **Important:** only run binaries from `target/release` or the installers. The `target/debug` / `cargo build` binary cannot run standalone (it needs the Vite dev server) — if you see `ERR_CONNECTION_REFUSED`, you're running the wrong binary.

### 🗄️ Data Storage

| Data | Location |
|---|---|
| Connection profiles | `%APPDATA%/OpenSyog/connections.json` (Windows) / `~/Library/Application Support/OpenSyog/` (macOS) / `~/.config/OpenSyog/` (Linux) |
| DB & SSH passwords | OS keyring (service `OpenSyog`) — encrypted by the OS |
| Preferences (theme, snippets, AI) | app localStorage |
| Query history | memory (lost on close) |

### 🩺 Troubleshooting

| Problem | Solution |
|---|---|
| `ERR_CONNECTION_REFUSED` | You're running a debug/wrong binary — use the installer from `releases/` or `npm run tauri build` |
| SmartScreen blocks install | **More info → Run anyway** (no code signing yet) |
| macOS "unidentified developer" | **System Settings → Privacy & Security → Open Anyway** |
| SSH tunnel fails | Check host/port; key must be OpenSSH format; very old servers may use unsupported KEX |
| Tables don't appear | Right-click database → Refresh |

---

<div align="center">

## 📄 License

**MIT**

Made with 🐬 using [Tauri](https://tauri.app) · [React](https://react.dev) · [Rust](https://www.rust-lang.org)

</div>
