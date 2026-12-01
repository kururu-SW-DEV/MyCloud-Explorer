<div align="center">

# MyCloud Explorer

**Ultra-Lightweight, Security-Hardened Web File Explorer for Low-Power NAS Devices**

Built for WD My Cloud Gen 1 (ARMv7 650MHz · 226MB RAM · 5400RPM HDD) with zero extra packages—<br/>
manage files, preview media, edit documents, and monitor NAS health natively from PC, iPhone, and Android browsers.

<br/>

![Target](https://img.shields.io/badge/Target-WD%20My%20Cloud%20Gen%201-0f172a?style=flat-square&logo=linux&logoColor=38bdf8)
![Backend](https://img.shields.io/badge/Backend-PHP%205.6%2B%20%2F%20Apache%202.4-0f172a?style=flat-square&logo=php&logoColor=7dd3fc)
![Frontend](https://img.shields.io/badge/Frontend-100%25%20Vanilla%20JS-0f172a?style=flat-square&logo=javascript&logoColor=38bdf8)
![PWA](https://img.shields.io/badge/PWA-Installable%20App-0f172a?style=flat-square)
![Security](https://img.shields.io/badge/Security-CSRF%20%2B%20Sandbox%20Hardened-0f172a?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-0f172a?style=flat-square)

[Installation](#installation) · [Architecture](#architecture) · [Key Features](#key-features) · [Shortcuts](#keyboard-shortcuts) · [Structure & Security](#project-structure-and-security) · [Docs](#documentation)

<br/>

[한국어](README.md) · **English**

</div>

---

## Why This Exists

Heavyweight web file managers such as Nextcloud, OwnCloud, or Go-based indexers often trigger OOM kills or sluggish disk I/O on a 650MHz ARMv7 NAS with 226MB RAM. **MyCloud Explorer** runs directly on the stock Apache + PHP stack with **Zero-Disk moves**, **on-demand resource inspection**, and **enterprise-grade filesystem isolation**.

| Metric | Specification / Engineering Design |
| :--- | :--- |
| **Target Hardware** | WD My Cloud Gen 1 (ARMv7 650MHz, 226MB RAM, 5400RPM HDD, Debian 7) |
| **External Dependencies** | None on NAS (stock Apache 2.4, PHP 5.6+, standard POSIX utilities) |
| **Large File Moves** | **Zero-Disk `@rename`** pointer swaps—10GB+ files move instantaneously |
| **Batch Downloads** | **Zero-Residue streaming ZIP** (`action=download_zip`, zero leftover temp files) |
| **Directory Re-entry** | `ETag` + `304 Not Modified` + SWR (Stale-While-Revalidate) 0ms cache restore |
| **System Health Monitor** | **Zero-Fork `/proc` reader** reporting CPU, RAM, Swap, Disk, and Uptime in <1ms |
| **Media Player Handoff** | Unified dark glass UI and one-click playback with [MyCloud Media Player](https://github.com/kururu-SW-DEV/MyCloud-Media-Player) |

---

## Architecture

```mermaid
flowchart LR
    subgraph Client ["Browser (PC / iPhone / Android / PWA)"]
        UI["Dark Glass UI<br/>Grid · List · Folder Sidebar"]
        Tools["Command Palette (Ctrl+K)<br/>Gallery · Audio · Code Editor"]
        SW["Service Worker (sw.js)<br/>Bypasses Uploads · Range · API"]
    end

    subgraph NAS ["WD My Cloud Gen 1 (Apache 2.4 + PHP 5.6)"]
        APACHE["Apache Hardening Layer<br/>Basic Auth · Gzip · Script Lockout"]
        API["api.php<br/>CSRF Guard · realpath Sandbox · ETag 304"]
        FS["/shares Filesystem<br/>Zero-Disk Move · Streaming ZIP · /proc"]
    end

    UI -->|"List / Search / Move / Upload"| APACHE
    Tools -->|"Preview / Hash Verify / Save"| APACHE
    APACHE --> API
    API --> FS
    UI -.->|"One-Click Video Playback"| PLAYER["MyCloud Media Player (/player/)"]
```

---

## Key Features

### Navigation, Search & Multi-Selection
- **Instant Grid & List Views**: Lazy-loaded image thumbnails, extension badges, desktop hover quick-actions, and dedicated mobile touch menus.
- **Collapsible Folder Sidebar & Command Palette (`Ctrl+K`)**: Browse the directory hierarchy without leaving the current folder or jump straight to commands and recent folders.
- **Unified Search, Recent 100 & Category Filters**: Recursive subfolder search, global latest 100 modified files (`action=recent`), and live category counts (`Video / Image / Audio / Docs & Subs / Archives`).
- **Flexible Multi-Selection**: `Shift + Click` range select, `Ctrl + Click` toggle, drag-to-select lasso marquee, and a floating mobile bottom action bar.

### File Operations & Zero-Disk Transfers
- **Zero-Disk Moves & Tree Picker**: Instant `@rename` moves, popup directory tree move/copy (`action=dir_tree`), and drag-and-drop onto folder cards or breadcrumbs.
- **Multi-File/Folder Upload with Pre-Flight Space Check**: Displays live transfer speed (`MB/s`) and ETA while staging uploads on HDD (`/shares/.explorer_tmp_uploads`) to protect 226MB RAM.
- **Duplicate File Finder & Undo Toast**: Scan for duplicate files by size/hash and undo recent operations directly from the toast notification.
- **Zero-Residue Batch ZIP Download**: Streams multiple selected files and folders as a single ZIP archive without leaving residual temp archives on disk.

### Built-in Viewers, Editor & Utilities
- **Image Gallery Viewer**: Displays original pixel dimensions, keyboard arrow navigation with background preloading, zoom (`+`/`-`/wheel), 90° rotation, slideshow, and fullscreen.
- **Floating Audio Mini-Player & Inline Video Preview**: Continuous playback mini-bar for `.mp3`, `.flac`, `.wav`, `.m4a`, `.aac`, inline video preview, direct stream URL copy, and `.m3u8` playlist export.
- **Text, Subtitle, Markdown & JSON Editor**: Find & Replace (`Ctrl+F`), one-click `±0.5s` `.srt`/`.smi` subtitle sync shifting, JSON formatting/validation, live Markdown preview, and `Ctrl+S` save.
- **Archive Inspector, Hash Verifier & System Monitor**: Inspect and safely extract `.zip`/`.tar`/`.tgz`, compute and verify `MD5`/`SHA-1`/`SHA-256` checksums, copy SMB network paths, and monitor live CPU/RAM/Disk via `/proc`.

### Mobile UX & PWA
- **Native-Like Swipe-Back Navigation**: `History API` (`popstate`) modal guard closes active previews and modals first on mobile swipe-back before stepping back through folders.
- **Installable Progressive Web App**: Includes `manifest.webmanifest`, home-screen icons (`192px`, `512px`), and a pass-through `sw.js` that completely bypasses uploads, downloads, `Range` headers, and `api.php`.

---

## Installation

### 1. Deploy Web Assets
Copy the contents of `webexplorer/` to `/shares/webexplorer` on your NAS:

```bash
scp -r webexplorer/* root@<NAS-IP>:/shares/webexplorer/
```

### 2. Apply Apache Configuration
Copy [apache/webexplorer.conf](apache/webexplorer.conf) to your NAS Apache config directory (`/etc/apache2/conf.d/` or `/etc/apache2/conf-available/`), create the HDD upload staging folder, and restart Apache:

```bash
# Run over SSH on the NAS
mkdir -p /shares/.explorer_tmp_uploads
chmod 777 /shares/.explorer_tmp_uploads

# Validate config and restart Apache
. /etc/apache2/envvars && apache2 -t && /etc/init.d/apache2 restart
```

### 3. Open in Browser
- **Web File Explorer**: `http://<NAS-IP>/explorer/`
- **Companion Media Player**: `http://<NAS-IP>/player/` ([MyCloud Media Player](https://github.com/kururu-SW-DEV/MyCloud-Media-Player))

---

## Keyboard Shortcuts

| Shortcut | Action | Shortcut | Action |
| :--- | :--- | :--- | :--- |
| <kbd>Ctrl</kbd> + <kbd>K</kbd> | Command Palette / Quick Jump | <kbd>Backspace</kbd> | Go to Parent Folder |
| <kbd>↑</kbd> <kbd>↓</kbd> <kbd>←</kbd> <kbd>→</kbd> | Move Item Focus | <kbd>Enter</kbd> / <kbd>Space</kbd> | Open Folder / Preview File |
| <kbd>Ctrl</kbd> + <kbd>C</kbd> / <kbd>X</kbd> / <kbd>V</kbd> | Copy / Cut / Paste | <kbd>Ctrl</kbd> + <kbd>A</kbd> | Select All Items |
| <kbd>Shift</kbd> + <kbd>Click</kbd> | Range Multi-Selection | <kbd>Alt</kbd> + <kbd>Enter</kbd> | Properties & Folder Size |
| <kbd>F2</kbd> | Rename Selected Item | <kbd>Delete</kbd> | Delete Selected Items |
| <kbd>Ctrl</kbd> + <kbd>S</kbd> | Save in Text Editor | <kbd>Esc</kbd> | Close Modal / Clear Selection |

---

## Project Structure and Security

<details>
<summary><strong>Click to expand full repository tree</strong></summary>

```text
├── webexplorer/                     # Deployed to /shares/webexplorer on NAS
│   ├── index.html                   # Main explorer UI and modal markup
│   ├── style.css                    # Dark navy glass design system & responsive layouts
│   ├── app.js                       # Frontend browsing, previews, editor, upload & PWA logic
│   ├── api.php                      # Hardened file API, search, ZIP streaming & /proc monitor
│   ├── manifest.webmanifest         # PWA installation manifest
│   ├── sw.js                        # Upload/Range/API-bypass pass-through Service Worker
│   └── icons/                       # PWA app icons (192px, 512px)
├── apache/
│   └── webexplorer.conf             # Apache2 /explorer alias, security headers & script lockout
├── README.md                        # Korean documentation
├── README.en.md                     # English documentation
└── DEVELOPMENT_LOG.md               # Detailed phase-by-phase engineering & audit log
```

</details>

<details>
<summary><strong>Defense-in-Depth Security Model</strong></summary>

- **CSRF & Method Enforcement**: All state-mutating endpoints enforce `POST` (`405 Method Not Allowed` on GET), validate `Origin`/`Referer`, and verify a constant-time (`timingSafeEquals`) CSRF token.
- **Filesystem Sandbox**: Strict `realpath()` containment under `/shares`, symlink traversal rejection, and built-in protection against deleting or moving core shares (`Public`, `webexplorer`, `webplayer`).
- **Apache Script Execution Lockout**: [apache/webexplorer.conf](apache/webexplorer.conf) blocks direct execution of all script extensions except `api.php` and disables the PHP engine (`php_admin_flag engine off`) across all user share directories to neutralize uploaded webshells.
- **LAN Convenience + External Auth**: Allows passwordless access on the local LAN subnet while requiring HTTP Basic Auth (`.htpasswd-webplayer`) externally, paired with strict security headers (`nosniff`, `SAMEORIGIN`, `noindex`).

</details>

---

## Documentation

- **[DEVELOPMENT_LOG.md](DEVELOPMENT_LOG.md)** — Complete engineering notes, performance tuning, and security audit history.
- **[MyCloud Media Player](https://github.com/kururu-SW-DEV/MyCloud-Media-Player)** — Companion Zero-Disk web media player sharing the same design system and one-click streaming handoff.

---

<div align="center">
<sub>MIT License · Built for WD My Cloud Gen 1</sub>
</div>
