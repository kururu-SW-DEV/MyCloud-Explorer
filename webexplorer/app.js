// Lightweight ES2017 String.prototype.padStart Polyfill for legacy browsers & embedded webviews
if (!String.prototype.padStart) {
    String.prototype.padStart = function(targetLength, padString) {
        targetLength = targetLength >> 0;
        padString = String(padString !== undefined ? padString : ' ');
        if (this.length > targetLength) return String(this);
        targetLength = targetLength - this.length;
        if (targetLength > padString.length) {
            padString += padString.repeat(targetLength / padString.length);
        }
        return padString.slice(0, targetLength) + String(this);
    };
}

/**
 * MyCloud Explorer - Ultra-lightweight Web File Manager
 * Matched design and seamless integration with MyCloud Media Player
 * Features:
 * - Natural sorting & Multi-column sort (Name, Date, Size asc/desc)
 * - Category Quick Filters (All, Video, Image, Audio, Text/Subtitle, Other) with live counts
 * - Recursive Deep Search across subdirectories (action=search) with Parent Folder Jump
 * - Quick Folder Favorites / Bookmarks bar, Breadcrumb Path Copy & Direct Address Bar Input
 * - Lazy-loaded Real Image Thumbnails in Grid View (with ETag 304 caching & S/M/L Grid Size Toggle)
 * - Zero-disk Atomic File/Folder Move (Ctrl+X) & File/Folder Copy/Duplicate (Ctrl+C, Ctrl+V)
 * - Batch Rename Modal (Find/Replace, Prefix/Suffix, Sequential Numbering with live preview)
 * - Archive Viewer & Safe Extractor (.zip, .tar, .tgz) + Create ZIP Archive (action=compress)
 * - Folder Drag & Drop Upload (webkitGetAsEntry recursive structure) with Speed (MB/s), ETA & Cancel
 * - Internal Drag & Drop onto Folders and Breadcrumbs to move items
 * - Shift+Click Range Selection, Ctrl+Click Toggle & Selected Total Size in Statusbar
 * - Image Gallery Preview with Zoom/Rotate, Mouse Wheel Zoom, Slideshow & Fullscreen
 * - Built-in Audio Player Modal with playlist auto-advance
 * - Text & Subtitle Editor with Find/Replace (Ctrl+F), Word Wrap, Font Size, Line/Char count & Ctrl+S
 */

// State
let currentPath = '';
let currentDirs = [];
let currentFiles = [];
let isDeepSearchMode = false;
let renderedVisibleItems = [];
let selectedPaths = new Set();
let lastSelectedPath = null;

// Clipboard State ('move' or 'copy')
let moveClipboard = [];
let clipboardMode = 'move';
let internalDraggedPaths = [];

// Upload Abort State
let activeUploadXhr = null;
let uploadCancelled = false;
let lastKnownDiskFree = 0;

// Safe localStorage wrappers (prevents crashes in Safari Private Browsing or restricted webviews)
function safeGetItem(key, fallback = null) {
    try {
        const val = localStorage.getItem(key);
        return val !== null ? val : fallback;
    } catch (e) {
        return fallback;
    }
}
function safeSetItem(key, val) {
    try {
        localStorage.setItem(key, String(val));
    } catch (e) {}
}

// Preferences
let viewMode = safeGetItem('mycloud_explorer_view', 'grid') || 'grid';
let gridSize = safeGetItem('mycloud_explorer_grid_size', 'M') || 'M'; // 'S' | 'M' | 'L'
let sortField = safeGetItem('mycloud_explorer_sort_field', 'name') || 'name';
let sortOrder = safeGetItem('mycloud_explorer_sort_order', 'asc') || 'asc';
let activeCategory = 'all';
let favoriteFolders = [];
try {
    favoriteFolders = JSON.parse(safeGetItem('mycloud_explorer_favorites', '[]') || '[]');
    if (!Array.isArray(favoriteFolders)) favoriteFolders = [];
} catch (e) {
    favoriteFolders = [];
}

let activePromptCallback = null;
let currentEditingPath = '';
let isTextModified = false;
let editorWordWrap = true;
let editorFontSize = 13;
let isNavigatingFromHash = false;

// Gallery & Audio Playlist State
let currentImageList = [];
let currentImageIndex = -1;
let imgZoom = 1;
let imgRotate = 0;
let slideshowTimer = null;

let currentAudioList = [];
let currentAudioIndex = -1;
let currentArchivePath = '';

// DOM Elements
const fileContainer = document.getElementById('file-container');
const breadcrumbs = document.getElementById('breadcrumbs');
const pathDirectInput = document.getElementById('path-direct-input');
const btnEditPath = document.getElementById('btn-edit-path');
const btnCopyPath = document.getElementById('btn-copy-path');
const btnPinFavorite = document.getElementById('btn-pin-favorite');
const favoritesBar = document.getElementById('favorites-bar');
const favoritesList = document.getElementById('favorites-list');
const categoryFilters = document.getElementById('category-filters');

const btnBack = document.getElementById('btn-back');
const btnUp = document.getElementById('btn-up');
const btnRefresh = document.getElementById('btn-refresh');
const btnViewGrid = document.getElementById('btn-view-grid');
const btnViewList = document.getElementById('btn-view-list');
const btnGridSize = document.getElementById('btn-grid-size');
const btnToggleSelectAll = document.getElementById('btn-toggle-select-all');
const btnInvertSelection = document.getElementById('btn-invert-selection');
const btnNewFolder = document.getElementById('btn-new-folder');
const btnNewFile = document.getElementById('btn-new-file');
const btnDownloadSelected = document.getElementById('btn-download-selected');
const selectedDlCountSpan = document.getElementById('selected-dl-count');
const btnBatchRename = document.getElementById('btn-batch-rename');
const btnCompressSelected = document.getElementById('btn-compress-selected');
const btnCopySelected = document.getElementById('btn-copy-selected');
const selectedCopyCountSpan = document.getElementById('selected-copy-count');
const btnMoveSelected = document.getElementById('btn-move-selected');
const selectedMoveCountSpan = document.getElementById('selected-move-count');
const btnDeleteSelected = document.getElementById('btn-delete-selected');
const selectedCountSpan = document.getElementById('selected-count');

const searchInput = document.getElementById('search-input');
const searchClear = document.getElementById('search-clear');
const btnRecentFiles = document.getElementById('btn-recent-files');
const deepSearchBanner = document.getElementById('deep-search-banner');
const deepSearchBannerText = document.getElementById('deep-search-banner-text');
const btnExitDeepSearch = document.getElementById('btn-exit-deep-search');

const fileUploadInput = document.getElementById('file-upload-input');
const folderUploadInput = document.getElementById('folder-upload-input');
const dropZone = document.getElementById('drop-zone');
const dragOverlay = document.getElementById('drag-overlay');
const diskWidget = document.getElementById('disk-widget');
const diskText = document.getElementById('disk-text');
const diskFill = document.getElementById('disk-fill');
const statusItemCount = document.getElementById('status-item-count');
const statusSelectionInfo = document.getElementById('status-selection-info');
const btnClearSelection = document.getElementById('btn-clear-selection');
const btnOpenHelp = document.getElementById('btn-open-help');

// Sort Buttons
const btnSortName = document.getElementById('btn-sort-name');
const btnSortDate = document.getElementById('btn-sort-date');
const btnSortSize = document.getElementById('btn-sort-size');

// Banners
const moveBanner = document.getElementById('move-banner');
const clipboardBadge = document.getElementById('clipboard-badge');
const moveBannerText = document.getElementById('move-banner-text');
const btnPasteMove = document.getElementById('btn-paste-move');
const btnPickDestFolder = document.getElementById('btn-pick-dest-folder');
const btnCancelMove = document.getElementById('btn-cancel-move');
const uploadBanner = document.getElementById('upload-banner');
const uploadBannerTitle = document.getElementById('upload-banner-title');
const uploadBannerSpeed = document.getElementById('upload-banner-speed');
const uploadBannerPercent = document.getElementById('upload-banner-percent');
const uploadProgressFill = document.getElementById('upload-progress-fill');
const btnCancelUpload = document.getElementById('btn-cancel-upload');

// Modals & Context Menu
const contextMenu = document.getElementById('context-menu');
const textModal = document.getElementById('text-modal');
const textModalTitle = document.getElementById('text-modal-title');
const editorModifiedBadge = document.getElementById('editor-modified-badge');
const editorStats = document.getElementById('editor-stats');
const editorEncodingBadge = document.getElementById('editor-encoding-badge');
const btnEditorFindToggle = document.getElementById('btn-editor-find-toggle');
const editorFindBar = document.getElementById('editor-find-bar');
const editorFindInput = document.getElementById('editor-find-input');
const editorReplaceInput = document.getElementById('editor-replace-input');
const btnEditorFindNext = document.getElementById('btn-editor-find-next');
const btnEditorReplaceOne = document.getElementById('btn-editor-replace-one');
const btnEditorReplaceAll = document.getElementById('btn-editor-replace-all');
const btnEditorWrap = document.getElementById('btn-editor-wrap');
const btnEditorFontDown = document.getElementById('btn-editor-font-down');
const btnEditorFontUp = document.getElementById('btn-editor-font-up');
const btnSubSyncMinus = document.getElementById('btn-sub-sync-minus');
const btnSubSyncPlus = document.getElementById('btn-sub-sync-plus');
const btnEditorJsonFormat = document.getElementById('btn-editor-json-format');
const btnEditorMdPreview = document.getElementById('btn-editor-md-preview');
const textEditor = document.getElementById('text-editor');
const markdownPreview = document.getElementById('markdown-preview');
const btnSaveText = document.getElementById('btn-save-text');
const btnDownloadText = document.getElementById('btn-download-text');

const imageModal = document.getElementById('image-modal');
const imageModalDialog = document.getElementById('image-modal-dialog');
const imageModalBody = document.getElementById('image-modal-body');
const imageModalTitle = document.getElementById('image-modal-title');
const imageResBadge = document.getElementById('image-res-badge');
const imageGalleryCounter = document.getElementById('image-gallery-counter');
const imagePreview = document.getElementById('image-preview');
const btnImagePrev = document.getElementById('btn-image-prev');
const btnImageNext = document.getElementById('btn-image-next');
const btnImgSlideshow = document.getElementById('btn-img-slideshow');
const btnImgZoomOut = document.getElementById('btn-img-zoom-out');
const btnImgZoomReset = document.getElementById('btn-img-zoom-reset');
const btnImgZoomIn = document.getElementById('btn-img-zoom-in');
const btnImgRotate = document.getElementById('btn-img-rotate');
const btnImgFullscreen = document.getElementById('btn-img-fullscreen');
const btnDownloadImage = document.getElementById('btn-download-image');

const audioModal = document.getElementById('audio-modal');
const audioModalTitle = document.getElementById('audio-modal-title');
const audioFormatBadge = document.getElementById('audio-format-badge');
const audioEqBars = document.getElementById('audio-eq-bars');
const audioTrackName = document.getElementById('audio-track-name');
const audioTrackSub = document.getElementById('audio-track-sub');
const audioPlayer = document.getElementById('audio-player');
const audioSeekSlider = document.getElementById('audio-seek-slider');
const audioTimeCurrent = document.getElementById('audio-time-current');
const audioTimeTotal = document.getElementById('audio-time-total');
const btnAudioLoop = document.getElementById('btn-audio-loop');
const btnAudioPrev = document.getElementById('btn-audio-prev');
const btnAudioPlay = document.getElementById('btn-audio-play');
const iconAudioPlay = document.getElementById('icon-audio-play');
const iconAudioPause = document.getElementById('icon-audio-pause');
const btnAudioNext = document.getElementById('btn-audio-next');
const btnAudioSpeed = document.getElementById('btn-audio-speed');
const btnAudioMute = document.getElementById('btn-audio-mute');
const audioVolSlider = document.getElementById('audio-vol-slider');
const audioPlaylistBox = document.getElementById('audio-playlist-box');
const btnDownloadAudio = document.getElementById('btn-download-audio');

const archiveModal = document.getElementById('archive-modal');
const archiveModalTitle = document.getElementById('archive-modal-title');
const archiveMetaBadge = document.getElementById('archive-meta-badge');
const archiveModalBody = document.getElementById('archive-modal-body');
const btnDownloadArchive = document.getElementById('btn-download-archive');
const btnExtractHere = document.getElementById('btn-extract-here');
const btnExtractSubfolder = document.getElementById('btn-extract-subfolder');

const batchRenameModal = document.getElementById('batch-rename-modal');
const batchFindInput = document.getElementById('batch-find');
const batchReplaceInput = document.getElementById('batch-replace');
const batchPrefixInput = document.getElementById('batch-prefix');
const batchSuffixInput = document.getElementById('batch-suffix');
const batchNumberingChk = document.getElementById('batch-numbering');
const batchPreviewList = document.getElementById('batch-preview-list');
const btnBatchRenameConfirm = document.getElementById('btn-batch-rename-confirm');

const infoModal = document.getElementById('info-modal');
const infoModalTitle = document.getElementById('info-modal-title');
const infoModalBody = document.getElementById('info-modal-body');
const helpModal = document.getElementById('help-modal');
const btnOpenSystem = document.getElementById('btn-open-system');
const systemModal = document.getElementById('system-modal');
const systemModalBody = document.getElementById('system-modal-body');
const btnRefreshSystem = document.getElementById('btn-refresh-system');
const folderTreeModal = document.getElementById('folder-tree-modal');
const folderTreeModalTitle = document.getElementById('folder-tree-modal-title');
const folderTreeModalBody = document.getElementById('folder-tree-modal-body');
const selectionMarquee = document.getElementById('selection-marquee');

const promptModal = document.getElementById('prompt-modal');
const promptTitle = document.getElementById('prompt-title');
const promptInput = document.getElementById('prompt-input');
const promptConfirm = document.getElementById('prompt-confirm');
const promptCancel = document.getElementById('prompt-cancel');
const toastEl = document.getElementById('toast');

// Extension Categorization
const VIDEO_EXTS = ['mkv', 'mp4', 'avi', 'mov', 'webm', 'wmv', 'flv', 'm4v', 'ts'];
const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg'];
const THUMB_IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'];
const AUDIO_EXTS = ['mp3', 'flac', 'wav', 'aac', 'ogg', 'm4a'];
const TEXT_EXTS = ['txt', 'log', 'md', 'smi', 'srt', 'ass', 'ssa', 'vtt', 'json', 'xml', 'conf', 'ini', 'cfg', 'yaml', 'yml', 'csv', 'tsv', 'py', 'js', 'css', 'html', 'htm'];
const ARCHIVE_PREVIEW_EXTS = ['zip', 'tar', 'gz', 'tgz'];

// Clean Monochrome Vector SVG Icons (Zero Emoji / Zero AI-Slop)
const SVG_FILE_ICONS = {
    folder: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="svg-ico ico-folder"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>`,
    video: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="svg-ico ico-video"><rect x="2" y="4" width="20" height="16" rx="2.5"></rect><polygon points="10 9 15 12 10 15 10 9" fill="currentColor"></polygon></svg>`,
    audio: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="svg-ico ico-audio"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg>`,
    image: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="svg-ico ico-image"><rect x="3" y="3" width="18" height="18" rx="2.5"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>`,
    archive: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="svg-ico ico-archive"><path d="M21 8v13H3V8"></path><rect x="1" y="3" width="22" height="5" rx="1"></rect><line x1="10" y1="12" x2="14" y2="12"></line></svg>`,
    code: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="svg-ico ico-code"><polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline></svg>`,
    subtitle: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="svg-ico ico-sub"><rect x="2" y="4" width="20" height="16" rx="2.5"></rect><line x1="6" y1="12" x2="18" y2="12"></line><line x1="6" y1="16" x2="14" y2="16"></line></svg>`,
    doc: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="svg-ico ico-doc"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="8" y1="13" x2="16" y2="13"></line><line x1="8" y1="17" x2="13" y2="17"></line></svg>`
};

const SVG_ACTION_ICONS = {
    info: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>`,
    download: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>`,
    rename: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>`,
    delete: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>`,
    move: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>`,
    play: `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>`,
    folderSm: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>`,
    fileSm: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>`
};

function getFileIcon(isDir, ext) {
    if (isDir) return SVG_FILE_ICONS.folder;
    const e = (ext || '').toLowerCase();
    if (VIDEO_EXTS.includes(e)) return SVG_FILE_ICONS.video;
    if (AUDIO_EXTS.includes(e)) return SVG_FILE_ICONS.audio;
    if (IMAGE_EXTS.includes(e)) return SVG_FILE_ICONS.image;
    if (['smi', 'srt', 'ass', 'ssa', 'vtt'].includes(e)) return SVG_FILE_ICONS.subtitle;
    if (['json', 'xml', 'conf', 'ini', 'cfg', 'yaml', 'yml', 'py', 'js', 'css', 'html', 'htm'].includes(e)) return SVG_FILE_ICONS.code;
    if (['zip', 'tar', 'gz', 'tgz', '7z', 'rar', 'nsp', 'xci', 'xapk', 'apk', 'iso'].includes(e)) return SVG_FILE_ICONS.archive;
    return SVG_FILE_ICONS.doc;
}

function getFileCategory(ext) {
    const e = (ext || '').toLowerCase();
    if (VIDEO_EXTS.includes(e)) return 'video';
    if (IMAGE_EXTS.includes(e)) return 'image';
    if (AUDIO_EXTS.includes(e)) return 'audio';
    if (TEXT_EXTS.includes(e) || e === 'pdf') return 'text';
    return 'other';
}

function formatBytesJS(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return (bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1) + ' ' + units[i];
}

const _HTML_ESC_RE = /[&<>"']/;
function escapeHtml(str) {
    if (!str) return '';
    const s = String(str);
    if (!_HTML_ESC_RE.test(s)) return s;
    return s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

async function copyTextToClipboard(text, successMsg = '클립보드에 복사되었습니다.') {
    try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
            showToast(successMsg);
            return;
        }
    } catch (e) {}
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
        document.execCommand('copy');
        showToast(successMsg);
    } catch (e) {
        showToast('클립보드 복사에 실패했습니다.');
    }
    document.body.removeChild(ta);
}

let toastTimer = null;
function showToast(msg, duration = 2800, undoLabel = null, undoCallback = null) {
    if (!toastEl) return;
    toastEl.innerHTML = '';
    const txt = document.createElement('span');
    txt.textContent = msg;
    toastEl.appendChild(txt);
    if (undoLabel && typeof undoCallback === 'function') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'toast-undo-btn';
        btn.textContent = undoLabel;
        btn.onclick = (e) => {
            e.stopPropagation();
            toastEl.classList.remove('show');
            if (toastTimer) clearTimeout(toastTimer);
            undoCallback();
        };
        toastEl.appendChild(btn);
        duration = Math.max(duration, 5200);
    }
    toastEl.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        toastEl.classList.remove('show');
    }, duration);
}

function getCsrfToken() {
    const match = document.cookie.match(/(?:^|;\s*)EXPLORER_CSRF=([^;]+)/);
    if (!match) return '';
    try {
        return decodeURIComponent(match[1]);
    } catch (e) {
        return match[1];
    }
}

// Unified API fetch wrapper: checks resp.ok, parses JSON safely, retries once on 403 CSRF expiry
async function apiFetch(url, options = {}) {
    const opts = Object.assign({}, options);
    const resp = await fetch(url, opts);
    if (resp.status === 403 && opts.method === 'POST' && !opts._csrfRetried) {
        await fetch('api.php?action=list&path=').catch(() => {});
        const freshToken = getCsrfToken();
        const retryHeaders = Object.assign({}, opts.headers || {}, { 'X-CSRF-Token': freshToken });
        if (opts.body instanceof FormData) {
            opts.body.set('_csrf', freshToken);
        }
        return apiFetch(url, Object.assign({}, opts, { headers: retryHeaders, _csrfRetried: true }));
    }
    let data = null;
    try {
        data = await resp.json();
    } catch (e) {
        data = { success: false, error: `서버 응답 오류 (HTTP ${resp.status})` };
    }
    if (!resp.ok && data && data.success !== false) {
        data.success = false;
        if (!data.error) data.error = `HTTP ${resp.status}`;
    }
    return data;
}

// -------------------------------------------------------------
// 1. SORTING, CATEGORY FILTER & GRID SIZE ENGINE
// -------------------------------------------------------------
const _naturalCollator = (typeof Intl !== 'undefined' && Intl.Collator)
    ? new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
    : null;
const naturalCompare = (a, b) => _naturalCollator
    ? _naturalCollator.compare(a.name, b.name)
    : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

function sortItems(items, isDirList = false) {
    const mult = (sortOrder === 'asc') ? 1 : -1;
    return items.sort((a, b) => {
        if (sortField === 'mtime') {
            const diff = (a.mtime || 0) - (b.mtime || 0);
            if (diff !== 0) return diff * mult;
        } else if (sortField === 'size' && !isDirList) {
            const diff = (a.size || 0) - (b.size || 0);
            if (diff !== 0) return diff * mult;
        }
        return naturalCompare(a, b) * mult;
    });
}

function setSort(field) {
    if (sortField === field) {
        sortOrder = (sortOrder === 'asc') ? 'desc' : 'asc';
    } else {
        sortField = field;
        sortOrder = (field === 'name') ? 'asc' : 'desc';
    }
    safeSetItem('mycloud_explorer_sort_field', sortField);
    safeSetItem('mycloud_explorer_sort_order', sortOrder);
    updateSortUI();
    renderItems();
}

function updateSortUI() {
    const arrow = (sortOrder === 'asc') ? '▲' : '▼';
    [
        { btn: btnSortName, field: 'name' },
        { btn: btnSortDate, field: 'mtime' },
        { btn: btnSortSize, field: 'size' }
    ].forEach(({ btn, field }) => {
        if (!btn) return;
        const arrowSpan = btn.querySelector('.sort-arrow');
        if (sortField === field) {
            btn.classList.add('active');
            if (arrowSpan) arrowSpan.textContent = arrow;
        } else {
            btn.classList.remove('active');
            if (arrowSpan) arrowSpan.textContent = '';
        }
    });
}

if (btnSortName) btnSortName.onclick = () => setSort('name');
if (btnSortDate) btnSortDate.onclick = () => setSort('mtime');
if (btnSortSize) btnSortSize.onclick = () => setSort('size');

if (categoryFilters) {
    categoryFilters.querySelectorAll('.filter-chip').forEach(btn => {
        btn.onclick = () => {
            activeCategory = btn.getAttribute('data-category') || 'all';
            categoryFilters.querySelectorAll('.filter-chip').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            renderItems();
        };
    });
}

if (btnGridSize) {
    btnGridSize.textContent = gridSize;
    btnGridSize.onclick = () => {
        const order = ['S', 'M', 'L'];
        gridSize = order[(order.indexOf(gridSize) + 1) % order.length];
        safeSetItem('mycloud_explorer_grid_size', gridSize);
        btnGridSize.textContent = gridSize;
        renderItems();
    };
}

// -------------------------------------------------------------
// 2. FAVORITES, BREADCRUMB COPY & DIRECT PATH INPUT
// -------------------------------------------------------------
function saveFavorites() {
    safeSetItem('mycloud_explorer_favorites', JSON.stringify(favoriteFolders));
    renderFavoritesUI();
}

function toggleCurrentFolderFavorite() {
    if (!currentPath) {
        showToast('최상위 루트(shares)는 기본 홈 버튼으로 언제든 이동할 수 있습니다.');
        return;
    }
    const idx = favoriteFolders.indexOf(currentPath);
    if (idx >= 0) {
        favoriteFolders.splice(idx, 1);
        showToast('즐겨찾기에서 해제되었습니다.');
    } else {
        favoriteFolders.push(currentPath);
        showToast('현재 폴더가 즐겨찾기에 추가되었습니다.');
    }
    saveFavorites();
}

function renderFavoritesUI() {
    if (btnPinFavorite) {
        const isPinned = currentPath && favoriteFolders.includes(currentPath);
        btnPinFavorite.classList.toggle('pinned', Boolean(isPinned));
        btnPinFavorite.title = isPinned ? '즐겨찾기에서 해제' : '현재 폴더를 즐겨찾기에 고정';
    }
    if (!favoritesBar || !favoritesList) return;
    if (favoriteFolders.length === 0) {
        favoritesBar.style.display = 'none';
        return;
    }
    favoritesBar.style.display = 'flex';
    favoritesList.innerHTML = '';
    favoriteFolders.forEach(favPath => {
        const chip = document.createElement('div');
        chip.className = 'fav-chip';
        const folderLabel = favPath.split('/').pop() || favPath;
        chip.title = `/shares/${favPath}`;

        const labelSpan = document.createElement('span');
        labelSpan.style.display = 'inline-flex';
        labelSpan.style.alignItems = 'center';
        labelSpan.style.gap = '5px';
        labelSpan.innerHTML = `${SVG_ACTION_ICONS.folderSm}<span>${escapeHtml(folderLabel)}</span>`;
        chip.onclick = () => loadFolder(favPath);

        const removeSpan = document.createElement('span');
        removeSpan.className = 'fav-remove';
        removeSpan.textContent = '×';
        removeSpan.title = '즐겨찾기 삭제';
        removeSpan.onclick = (e) => {
            e.stopPropagation();
            favoriteFolders = favoriteFolders.filter(p => p !== favPath);
            saveFavorites();
        };

        chip.appendChild(labelSpan);
        chip.appendChild(removeSpan);
        favoritesList.appendChild(chip);
    });
}

if (btnPinFavorite) btnPinFavorite.onclick = toggleCurrentFolderFavorite;
if (btnCopyPath) {
    btnCopyPath.onclick = () => {
        const fullNasPath = '/shares' + (currentPath ? '/' + currentPath : '');
        copyTextToClipboard(fullNasPath, `경로 복사됨: ${fullNasPath}`);
    };
}

function toggleDirectPathInput(show) {
    if (!pathDirectInput || !breadcrumbs) return;
    if (show) {
        breadcrumbs.style.display = 'none';
        pathDirectInput.style.display = 'inline-block';
        pathDirectInput.value = currentPath;
        pathDirectInput.focus();
        pathDirectInput.select();
    } else {
        pathDirectInput.style.display = 'none';
        breadcrumbs.style.display = 'flex';
    }
}

if (btnEditPath) {
    btnEditPath.onclick = () => {
        const isShowing = pathDirectInput && pathDirectInput.style.display !== 'none';
        toggleDirectPathInput(!isShowing);
    };
}
if (pathDirectInput) {
    pathDirectInput.onkeydown = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            let target = pathDirectInput.value.trim().replace(/\\/g, '/');
            target = target.replace(/^smb:\/\/[^\/]+\//i, '');
            target = target.replace(/^\/\/[^\/]+\//, '');
            target = target.replace(/^\/?shares\/?/i, '');
            toggleDirectPathInput(false);
            loadFolder(target);
        } else if (e.key === 'Escape') {
            toggleDirectPathInput(false);
        }
    };
    pathDirectInput.onblur = () => toggleDirectPathInput(false);
}

// -------------------------------------------------------------
// 3. DATA LOADING, DEEP SEARCH & RENDERING
// -------------------------------------------------------------
function getPathFromHash() {
    const hash = window.location.hash || '';
    if (hash.startsWith('#/')) {
        try {
            return decodeURIComponent(hash.slice(2));
        } catch (e) {
            console.warn('Malformed hash URI:', e);
            return hash.slice(2);
        }
    }
    return '';
}

function syncHash(path) {
    const encodedPath = path ? path.split('/').map(encodeURIComponent).join('/') : '';
    const targetHash = encodedPath ? '#/' + encodedPath : '#/';
    if (window.location.hash !== targetHash) {
        isNavigatingFromHash = true;
        window.location.hash = targetHash;
    }
}

// Stale-While-Revalidate (SWR) Folder Cache & Scroll Position Memory for 0ms Back/Up Navigation
const folderCache = new Map();
const folderScrollMemory = new Map();
let currentViewRequestSeq = 0;
let currentViewAbortController = null;

function beginViewRequest() {
    if (currentViewAbortController) {
        try { currentViewAbortController.abort(); } catch (e) {}
    }
    currentViewAbortController = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    return {
        seq: ++currentViewRequestSeq,
        signal: currentViewAbortController ? currentViewAbortController.signal : undefined
    };
}

const folderEtags = new Map();
function invalidateFolderCache() {
    folderCache.clear();
    folderEtags.clear();
}

async function loadFolder(path = '', updateHash = true, forceRefresh = false) {
    const normalizedPath = (path || '').replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
    const { seq: reqSeq, signal } = beginViewRequest();

    // Save current scroll position before leaving current folder
    if (currentPath !== normalizedPath) {
        folderScrollMemory.set(currentPath, window.scrollY || document.documentElement.scrollTop || 0);
        searchInput.value = '';
        if (typeof syncExplorerSearchClear === 'function') syncExplorerSearchClear();
    } else if (isDeepSearchMode) {
        searchInput.value = '';
        if (typeof syncExplorerSearchClear === 'function') syncExplorerSearchClear();
    }

    if (forceRefresh) {
        folderCache.delete(normalizedPath);
        folderEtags.delete(normalizedPath);
    }

    isDeepSearchMode = false;
    if (deepSearchBanner) deepSearchBanner.style.display = 'none';

    if (updateHash) {
        syncHash(normalizedPath);
    }

    currentPath = normalizedPath;
    if (typeof recordRecentFolder === 'function') {
        recordRecentFolder(normalizedPath);
    }
    if (typeof highlightSidebarActive === 'function') {
        highlightSidebarActive(normalizedPath);
    }
    selectedPaths.clear();
    lastSelectedPath = null;
    updateSelectionUI();
    hideContextMenu();
    renderFavoritesUI();

    const cached = (!forceRefresh) ? folderCache.get(normalizedPath) : null;
    if (cached) {
        currentDirs = cached.dirs;
        currentFiles = cached.files;
        renderBreadcrumbs(cached.current_path);
        renderDiskUsage(cached.disk);
        renderItems();
        btnUp.disabled = (cached.current_path === '' || !cached.current_path);
        btnBack.disabled = (window.history.length <= 1);
        const savedScroll = folderScrollMemory.get(normalizedPath);
        if (savedScroll !== undefined) {
            window.scrollTo(0, savedScroll);
        }
    } else {
        fileContainer.innerHTML = `
            <div class="loading-state">
                <div class="spinner"></div>
                <p>폴더 읽는 중...</p>
            </div>
        `;
    }

    try {
        const reqHeaders = {};
        const prevEtag = (!forceRefresh && cached) ? folderEtags.get(normalizedPath) : '';
        if (prevEtag) reqHeaders['If-None-Match'] = prevEtag;
        const listUrl = `api.php?action=list&path=${encodeURIComponent(normalizedPath)}${forceRefresh ? '&nocache=1' : ''}`;
        const resp = await fetch(listUrl, { signal, headers: reqHeaders });
        if (reqSeq !== currentViewRequestSeq) return;
        if (resp.status === 304 && cached) {
            return;
        }
        if (!resp.ok) {
            if (!cached) {
                fileContainer.innerHTML = `<div class="loading-state"><p>서버 응답 오류 (HTTP ${resp.status})</p></div>`;
            }
            showToast(`서버 응답 오류 (HTTP ${resp.status})`);
            return;
        }
        const newEtag = resp.headers.get('ETag');
        const data = await resp.json();
        if (reqSeq !== currentViewRequestSeq) return;

        if (!data.success) {
            showToast(`${data.error || '폴더를 불러올 수 없습니다.'}`);
            if (!cached) {
                fileContainer.innerHTML = `<div class="loading-state"><p>오류: ${escapeHtml(data.error)}</p></div>`;
            }
            return;
        }

        if (currentPath !== normalizedPath || isDeepSearchMode) return;

        const prevSig = cached ? JSON.stringify([cached.dirs, cached.files]) : '';
        const newSig = JSON.stringify([data.dirs || [], data.files || []]);

        if (folderCache.size > 25) {
            const oldestKey = folderCache.keys().next().value;
            folderCache.delete(oldestKey);
            folderEtags.delete(oldestKey);
        }
        folderCache.set(normalizedPath, data);
        if (newEtag) folderEtags.set(normalizedPath, newEtag);

        currentDirs = data.dirs || [];
        currentFiles = data.files || [];

        renderBreadcrumbs(data.current_path);
        renderDiskUsage(data.disk);
        if (typeof data.trash_count === 'number') {
            updateTrashBadge(data.trash_count);
        }
        if (!cached || prevSig !== newSig) {
            renderItems();
        }

        btnUp.disabled = (data.current_path === '' || !data.current_path);
        btnBack.disabled = (window.history.length <= 1);
    } catch (e) {
        if (e && e.name === 'AbortError') return;
        if (reqSeq !== currentViewRequestSeq) return;
        if (!cached) {
            showToast('서버 연결 실패');
            fileContainer.innerHTML = `<div class="loading-state"><p>서버 연결에 실패했습니다.</p></div>`;
        }
    }
}

async function executeDeepSearch(silentLoading = false) {
    const q = searchInput.value.trim();
    if (!q) {
        if (isDeepSearchMode) {
            loadFolder(currentPath, false);
        }
        return;
    }

    const { seq: reqSeq, signal } = beginViewRequest();

    if (!silentLoading) {
        fileContainer.innerHTML = `
            <div class="loading-state">
                <div class="spinner"></div>
                <p>'${escapeHtml(q)}' 하위 폴더 통합 검색 중...</p>
            </div>
        `;
    }

    try {
        const resp = await fetch(`api.php?action=search&path=${encodeURIComponent(currentPath)}&q=${encodeURIComponent(q)}`, { signal });
        if (reqSeq !== currentViewRequestSeq) return;
        if (!resp.ok) {
            showToast(`검색 서버 오류 (HTTP ${resp.status})`);
            loadFolder(currentPath, false);
            return;
        }
        const data = await resp.json();
        if (reqSeq !== currentViewRequestSeq) return;
        if (!data.success) {
            showToast(`${data.error || '검색 실패'}`);
            loadFolder(currentPath, false);
            return;
        }

        isDeepSearchMode = true;
        currentDirs = data.dirs || [];
        currentFiles = data.files || [];
        selectedPaths.clear();
        updateSelectionUI();

        if (deepSearchBanner && deepSearchBannerText) {
            deepSearchBanner.style.display = 'flex';
            const totalFound = currentDirs.length + currentFiles.length;
            const truncNotice = data.truncated ? ' (최대 200개 표시)' : '';
            deepSearchBannerText.textContent = `'${q}' 하위 폴더 통합 검색 결과: 총 ${totalFound}개 항목 발견${truncNotice}`;
        }

        renderItems();
    } catch (e) {
        if (e && e.name === 'AbortError') return;
        if (reqSeq !== currentViewRequestSeq) return;
        showToast('검색 요청 중 오류가 발생했습니다.');
    }
}

// Recent Modified / Uploaded Files View (action=recent)
async function loadRecentFiles() {
    const { seq: reqSeq, signal } = beginViewRequest();
    selectedPaths.clear();
    lastSelectedPath = null;
    updateSelectionUI();

    fileContainer.innerHTML = `
        <div class="loading-state">
            <div class="spinner"></div>
            <p>최근 수정/업로드된 파일 100개를 찾는 중...</p>
        </div>
    `;

    try {
        const resp = await fetch(`api.php?action=recent&path=${encodeURIComponent(currentPath)}`, { signal });
        if (reqSeq !== currentViewRequestSeq) return;
        if (!resp.ok) {
            showToast(`최근 파일 조회 오류 (HTTP ${resp.status})`);
            loadFolder(currentPath, false);
            return;
        }
        const data = await resp.json();
        if (reqSeq !== currentViewRequestSeq) return;
        if (!data.success) {
            showToast(`${data.error || '최근 파일 조회 실패'}`);
            loadFolder(currentPath, false);
            return;
        }

        isDeepSearchMode = true;
        currentDirs = [];
        currentFiles = data.files || [];

        if (deepSearchBanner && deepSearchBannerText) {
            deepSearchBanner.style.display = 'flex';
            const scopeName = currentPath ? `'${currentPath}' 하위` : '전체 공유폴더(shares)';
            deepSearchBannerText.textContent = `${scopeName} 최근 수정/추가된 파일 상위 ${currentFiles.length}개 (최신순 모아보기)`;
        }

        // Force temporary date descending sort view for recent files
        const prevSortField = sortField;
        const prevSortOrder = sortOrder;
        sortField = 'mtime';
        sortOrder = 'desc';
        renderItems();
        sortField = prevSortField;
        sortOrder = prevSortOrder;
    } catch (e) {
        if (e && e.name === 'AbortError') return;
        if (reqSeq !== currentViewRequestSeq) return;
        showToast('최근 파일 조회 중 오류가 발생했습니다.');
    }
}

if (btnRecentFiles) btnRecentFiles.onclick = loadRecentFiles;
if (btnExitDeepSearch) {
    btnExitDeepSearch.onclick = () => {
        searchInput.value = '';
        searchClear.style.display = 'none';
        loadFolder(currentPath, false);
    };
}

window.addEventListener('hashchange', () => {
    const activeModal = document.querySelector('.modal.active');
    if (activeModal && activeModal.id !== 'prompt-modal') {
        closeModal(activeModal);
    }
    if (isNavigatingFromHash) {
        isNavigatingFromHash = false;
        return;
    }
    const hashPath = getPathFromHash();
    if (hashPath !== currentPath) {
        loadFolder(hashPath, false);
    }
});

function bindDropTarget(el, targetFolderPath) {
    el.addEventListener('dragover', (e) => {
        if (internalDraggedPaths.length === 0) return;
        if (internalDraggedPaths.includes(targetFolderPath)) return;
        if (internalDraggedPaths.some(p => p === targetFolderPath || targetFolderPath.startsWith(p + '/'))) return;
        e.preventDefault();
        e.stopPropagation();
        el.classList.add('drop-target-active');
    });
    el.addEventListener('dragleave', () => {
        el.classList.remove('drop-target-active');
    });
    el.addEventListener('drop', async (e) => {
        el.classList.remove('drop-target-active');
        if (internalDraggedPaths.length === 0) return;
        if (internalDraggedPaths.some(p => p === targetFolderPath || targetFolderPath.startsWith(p + '/'))) return;
        e.preventDefault();
        e.stopPropagation();
        const itemsToMove = [...internalDraggedPaths];
        internalDraggedPaths = [];
        await executeDirectMove(itemsToMove, targetFolderPath);
    });
}

function renderBreadcrumbs(path) {
    breadcrumbs.innerHTML = '';
    const rootCrumb = document.createElement('span');
    rootCrumb.className = 'crumb' + (!path ? ' active' : '');
    rootCrumb.textContent = 'shares';
    rootCrumb.onclick = () => loadFolder('');
    breadcrumbs.appendChild(rootCrumb);

    if (!path) return;

    const cleanPath = path.replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
    const parts = cleanPath.split('/');
    let accum = '';
    parts.forEach((p, idx) => {
        accum += (accum ? '/' : '') + p;
        const target = accum;
        const isLast = (idx === parts.length - 1);

        const sep = document.createElement('span');
        sep.className = 'crumb-sep';
        sep.textContent = '›';
        breadcrumbs.appendChild(sep);

        const crumb = document.createElement('span');
        crumb.className = 'crumb' + (isLast ? ' active' : '');
        crumb.textContent = p;
        crumb.title = `${p} (항목을 여기로 드래그하여 이동 가능)`;
        if (!isLast) {
            crumb.onclick = () => loadFolder(target);
            bindDropTarget(crumb, target);
        }
        breadcrumbs.appendChild(crumb);
    });

    setTimeout(() => {
        breadcrumbs.scrollLeft = breadcrumbs.scrollWidth;
    }, 50);
}

function renderDiskUsage(disk) {
    if (!disk) return;
    if (typeof disk.free === 'number' && disk.free > 0) {
        lastKnownDiskFree = disk.free;
    }
    const isMobile = window.innerWidth <= 640;
    diskText.textContent = isMobile ? `${disk.free_formatted}` : `${disk.free_formatted} 여유 / ${disk.total_formatted}`;
    diskFill.style.width = `${disk.percent}%`;
    diskFill.style.background = (disk.percent > 90) ? 'var(--danger)' : 'var(--accent)';
}

function updateCategoryCounts(searchFilteredDirs, searchFilteredFiles) {
    const counts = {
        all: searchFilteredDirs.length + searchFilteredFiles.length,
        video: 0,
        image: 0,
        audio: 0,
        text: 0,
        other: 0
    };
    searchFilteredFiles.forEach(f => {
        const cat = getFileCategory(f.ext);
        counts[cat] = (counts[cat] || 0) + 1;
    });

    ['all', 'video', 'image', 'audio', 'text', 'other'].forEach(cat => {
        const badge = document.getElementById(`count-${cat}`);
        if (badge) badge.textContent = counts[cat];
    });
}

function renderItems() {
    const query = searchInput.value.toLowerCase().trim();
    let dirs = [...currentDirs];
    let files = [...currentFiles];

    if (query) {
        dirs = dirs.filter(d => d.name.toLowerCase().includes(query));
        files = files.filter(f => f.name.toLowerCase().includes(query));
    }

    updateCategoryCounts(dirs, files);

    if (activeCategory !== 'all') {
        dirs = [];
        files = files.filter(f => getFileCategory(f.ext) === activeCategory);
    }

    sortItems(dirs, true);
    sortItems(files, false);

    renderedVisibleItems = dirs.concat(files);

    currentImageList = files.filter(f => IMAGE_EXTS.includes((f.ext || '').toLowerCase()));
    currentAudioList = files.filter(f => AUDIO_EXTS.includes((f.ext || '').toLowerCase()));

    const totalCount = dirs.length + files.length;
    statusItemCount.textContent = (query || activeCategory !== 'all' || isDeepSearchMode)
        ? `${totalCount}개 항목 (필터/검색됨)`
        : `${totalCount}개 항목 (폴더 ${dirs.length}, 파일 ${files.length})`;

    fileContainer.innerHTML = '';
    const sizeClass = (viewMode === 'grid')
        ? (gridSize === 'S' ? ' grid-size-sm' : (gridSize === 'L' ? ' grid-size-lg' : ''))
        : '';
    fileContainer.className = `content-view ${viewMode}-view${sizeClass}`;

    if (totalCount === 0) {
        fileContainer.innerHTML = `
            <div class="loading-state">
                <p>${(query || activeCategory !== 'all' || isDeepSearchMode) ? '조건에 맞는 항목이 없습니다.' : '폴더가 비어 있습니다.'}</p>
            </div>
        `;
        return;
    }

    if (viewMode === 'list') {
        const arrow = (sortOrder === 'asc') ? '▲' : '▼';
        const nameArrow = (sortField === 'name') ? ` ${arrow}` : '';
        const sizeArrow = (sortField === 'size') ? ` ${arrow}` : '';
        const dateArrow = (sortField === 'mtime') ? ` ${arrow}` : '';

        const header = document.createElement('div');
        header.className = 'list-header';
        header.innerHTML = `
            <div><input type="checkbox" id="select-all-checkbox" title="전체 선택/해제"></div>
            <div></div>
            <div class="col-name"><span class="sortable-col" data-sort-col="name">이름${nameArrow}</span></div>
            <div class="col-size"><span class="sortable-col" data-sort-col="size">크기${sizeArrow}</span></div>
            <div class="col-date"><span class="sortable-col" data-sort-col="mtime">수정일자${dateArrow}</span></div>
            <div class="col-actions" style="text-align: right;">작업</div>
        `;
        fileContainer.appendChild(header);

        header.querySelectorAll('[data-sort-col]').forEach(col => {
            col.onclick = () => setSort(col.getAttribute('data-sort-col'));
        });

        header.querySelector('#select-all-checkbox').onchange = (e) => {
            const checked = e.target.checked;
            renderedVisibleItems.forEach(item => {
                if (item.is_protected) return;
                if (checked) selectedPaths.add(item.rel_path);
                else selectedPaths.delete(item.rel_path);
            });
            syncDOMSelectionState();
            updateSelectionUI();
        };
    }

    const cutSet = (clipboardMode === 'move') ? new Set(moveClipboard) : new Set();
    const frag = document.createDocumentFragment();

    dirs.forEach(d => {
        const el = (viewMode === 'grid') ? createGridItem(d, cutSet) : createListItem(d, cutSet);
        frag.appendChild(el);
    });

    files.forEach(f => {
        const el = (viewMode === 'grid') ? createGridItem(f, cutSet) : createListItem(f, cutSet);
        frag.appendChild(el);
    });

    fileContainer.appendChild(frag);
}

// -------------------------------------------------------------
// 4. ITEM ELEMENT CREATORS (GRID & LIST WITH THUMBNAILS & DRAG-DROP)
// -------------------------------------------------------------
function setupItemInteractions(el, item) {
    if (!item.is_protected) {
        el.setAttribute('draggable', 'true');
        el.addEventListener('dragstart', (e) => {
            if (selectedPaths.has(item.rel_path)) {
                internalDraggedPaths = Array.from(selectedPaths);
            } else {
                internalDraggedPaths = [item.rel_path];
            }
            e.dataTransfer.effectAllowed = 'move';
            try {
                e.dataTransfer.setData('text/plain', internalDraggedPaths.join('\n'));
            } catch (err) {}
        });
        el.addEventListener('dragend', () => {
            internalDraggedPaths = [];
            document.querySelectorAll('.drop-target-active').forEach(n => n.classList.remove('drop-target-active'));
        });
    }

    if (item.is_dir) {
        bindDropTarget(el, item.rel_path);
    }

    el.onclick = (e) => {
        if (e.shiftKey && !item.is_protected) {
            e.preventDefault();
            handleRangeSelect(item.rel_path);
            return;
        }
        if ((e.ctrlKey || e.metaKey) && !item.is_protected) {
            e.preventDefault();
            const chk = el.querySelector('.item-checkbox');
            toggleSelect(item.rel_path, el, chk);
            return;
        }
        handleItemClick(item);
    };

    el.oncontextmenu = (e) => openItemContextMenu(e, item);
}

function createGridItem(item, cutSet) {
    const card = document.createElement('div');
    const isSelected = selectedPaths.has(item.rel_path);
    const isCut = cutSet && cutSet.has(item.rel_path);
    card.className = 'item-card'
        + (item.is_dir ? ' folder-card' : ' file-card')
        + (isSelected ? ' selected' : '')
        + (isCut ? ' cut-pending' : '');
    card.setAttribute('data-path', item.rel_path);
    if (item.is_protected) {
        card.setAttribute('data-protected', 'true');
    }

    const thumb = document.createElement('div');
    thumb.className = 'card-thumbnail';

    if (!item.is_dir && item.ext) {
        const badge = document.createElement('span');
        badge.className = 'card-format-badge';
        badge.textContent = item.ext.toUpperCase();
        thumb.appendChild(badge);
    }

    if (!item.is_protected) {
        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.className = 'item-checkbox';
        chk.checked = isSelected;
        chk.onclick = (e) => {
            e.stopPropagation();
            if (e.shiftKey) {
                handleRangeSelect(item.rel_path);
            } else {
                toggleSelect(item.rel_path, card, chk);
            }
        };
        thumb.appendChild(chk);
    }

    const icon = document.createElement('div');
    icon.className = 'item-icon';
    icon.innerHTML = getFileIcon(item.is_dir, item.ext);
    thumb.appendChild(icon);

    const extLower = item.ext ? item.ext.toLowerCase() : '';

    if (!item.is_dir && THUMB_IMAGE_EXTS.includes(extLower) && (item.size || 0) <= 31457280) {
        const thumbImg = document.createElement('img');
        thumbImg.className = 'card-thumb-img';
        thumbImg.loading = 'lazy';
        thumbImg.decoding = 'async';
        thumbImg.alt = item.name;
        thumbImg.src = `api.php?action=thumb&path=${encodeURIComponent(item.rel_path)}`;
        thumbImg.onload = () => thumbImg.classList.add('loaded');
        thumbImg.onerror = () => thumbImg.remove();
        thumb.appendChild(thumbImg);
    }

    // Touch-friendly single "..." context menu trigger & 450ms long-press multi-select
    const touchMoreBtn = document.createElement('button');
    touchMoreBtn.type = 'button';
    touchMoreBtn.className = 'item-touch-more-btn';
    touchMoreBtn.textContent = '⋮';
    touchMoreBtn.title = '작업 메뉴';
    touchMoreBtn.setAttribute('aria-label', '작업 메뉴');
    touchMoreBtn.onclick = (e) => {
        e.stopPropagation();
        const rect = touchMoreBtn.getBoundingClientRect();
        openItemContextMenu({ preventDefault() {}, stopPropagation() {}, clientX: rect.left, clientY: rect.bottom + 4 }, item);
    };
    thumb.appendChild(touchMoreBtn);

    if (!item.is_protected) {
        let lpTimer = null;
        card.addEventListener('touchstart', () => {
            lpTimer = setTimeout(() => {
                lpTimer = null;
                const chkEl = card.querySelector('.item-checkbox');
                toggleSelect(item.rel_path, card, chkEl);
                if (navigator.vibrate) navigator.vibrate(18);
            }, 450);
        }, { passive: true });
        const clearLp = () => { if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } };
        card.addEventListener('touchend', clearLp, { passive: true });
        card.addEventListener('touchmove', clearLp, { passive: true });
        card.addEventListener('touchcancel', clearLp, { passive: true });
    }

    if (!item.is_dir && VIDEO_EXTS.includes(extLower)) {
        const playOverlay = document.createElement('div');
        playOverlay.className = 'play-icon-overlay';
        playOverlay.innerHTML = SVG_ACTION_ICONS.play;
        playOverlay.title = 'MyCloud Media Player로 재생';
        thumb.appendChild(playOverlay);

        if (Array.isArray(item.sub_exts) && item.sub_exts.length > 0) {
            const subWrap = document.createElement('div');
            subWrap.className = 'card-sub-badges';
            item.sub_exts.forEach(se => {
                const sb = document.createElement('span');
                sb.className = `sub-badge sub-badge-${se.toLowerCase()}`;
                sb.textContent = se.toUpperCase();
                sb.title = `외부 ${se.toUpperCase()} 자막 있음`;
                subWrap.appendChild(sb);
            });
            thumb.appendChild(subWrap);
        }
    }

    const content = document.createElement('div');
    content.className = 'card-content';

    const title = document.createElement('div');
    title.className = 'card-title';
    title.textContent = item.name;
    title.title = `${item.name}\n수정일: ${item.mtime_formatted || '-'}`;
    content.appendChild(title);

    if (isDeepSearchMode && item.parent_rel !== undefined) {
        const locBadge = document.createElement('span');
        locBadge.className = 'parent-path-badge';
        locBadge.textContent = item.parent_rel || 'shares';
        locBadge.title = '클릭하여 이 파일이 있는 폴더로 이동';
        locBadge.onclick = (e) => {
            e.stopPropagation();
            loadFolder(item.parent_rel || '');
        };
        content.appendChild(locBadge);
    }

    const footerRow = document.createElement('div');
    footerRow.className = 'card-footer-row';

    const meta = document.createElement('div');
    meta.className = 'card-meta';
    meta.textContent = item.is_dir ? (item.is_protected ? '기본 공유 폴더' : '폴더') : item.size_formatted;

    const quickActions = document.createElement('div');
    quickActions.className = 'card-quick-actions';

    const infoBtn = document.createElement('button');
    infoBtn.className = 'btn-card-action';
    infoBtn.innerHTML = SVG_ACTION_ICONS.info;
    infoBtn.title = '상세 속성 및 용량 확인';
    infoBtn.onclick = (e) => {
        e.stopPropagation();
        openItemInfoModal(item);
    };
    quickActions.appendChild(infoBtn);

    if (!item.is_dir) {
        const dlBtn = document.createElement('button');
        dlBtn.className = 'btn-card-action';
        dlBtn.innerHTML = SVG_ACTION_ICONS.download;
        dlBtn.title = '다운로드';
        dlBtn.onclick = (e) => {
            e.stopPropagation();
            downloadItem(item.rel_path);
        };
        quickActions.appendChild(dlBtn);
    }

    if (!item.is_protected) {
        const renameBtn = document.createElement('button');
        renameBtn.className = 'btn-card-action';
        renameBtn.innerHTML = SVG_ACTION_ICONS.rename;
        renameBtn.title = '이름 변경';
        renameBtn.onclick = (e) => {
            e.stopPropagation();
            promptRename(item);
        };
        quickActions.appendChild(renameBtn);

        const delBtn = document.createElement('button');
        delBtn.className = 'btn-card-action btn-card-danger';
        delBtn.innerHTML = SVG_ACTION_ICONS.delete;
        delBtn.title = '삭제';
        delBtn.onclick = (e) => {
            e.stopPropagation();
            confirmDeleteSingle(item);
        };
        quickActions.appendChild(delBtn);
    }

    footerRow.appendChild(meta);
    footerRow.appendChild(quickActions);
    content.appendChild(footerRow);

    card.appendChild(thumb);
    card.appendChild(content);

    setupItemInteractions(card, item);
    return card;
}

function createListItem(item, cutSet) {
    const row = document.createElement('div');
    const isSelected = selectedPaths.has(item.rel_path);
    const isCut = cutSet && cutSet.has(item.rel_path);
    row.className = 'list-row' + (isSelected ? ' selected' : '') + (isCut ? ' cut-pending' : '');
    row.setAttribute('data-path', item.rel_path);
    if (item.is_protected) {
        row.setAttribute('data-protected', 'true');
    }

    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.className = 'item-checkbox';
    chk.checked = isSelected;
    if (item.is_protected) {
        chk.style.visibility = 'hidden';
        chk.disabled = true;
    } else {
        chk.onclick = (e) => {
            e.stopPropagation();
            if (e.shiftKey) {
                handleRangeSelect(item.rel_path);
            } else {
                toggleSelect(item.rel_path, row, chk);
            }
        };
    }

    const icon = document.createElement('div');
    icon.className = 'list-icon';
    icon.innerHTML = getFileIcon(item.is_dir, item.ext);

    const name = document.createElement('div');
    name.className = 'item-name col-name';
    name.textContent = item.name;
    name.title = item.name;

    if (Array.isArray(item.sub_exts) && item.sub_exts.length > 0) {
        const subWrap = document.createElement('span');
        subWrap.className = 'sub-badge-wrap';
        item.sub_exts.forEach(se => {
            const sb = document.createElement('span');
            sb.className = `sub-badge sub-badge-${se.toLowerCase()}`;
            sb.textContent = se.toUpperCase();
            sb.title = `외부 ${se.toUpperCase()} 자막 있음`;
            subWrap.appendChild(sb);
        });
        name.appendChild(subWrap);
    }

    if (isDeepSearchMode && item.parent_rel !== undefined) {
        const locBadge = document.createElement('span');
        locBadge.className = 'parent-path-badge';
        locBadge.style.marginLeft = '8px';
        locBadge.textContent = item.parent_rel || 'shares';
        locBadge.onclick = (e) => {
            e.stopPropagation();
            loadFolder(item.parent_rel || '');
        };
        name.appendChild(locBadge);
    }

    const size = document.createElement('div');
    size.className = 'item-meta col-size';
    size.textContent = item.is_dir ? (item.is_protected ? '공유 폴더' : '폴더') : item.size_formatted;

    const date = document.createElement('div');
    date.className = 'item-meta col-date';
    date.textContent = item.mtime_formatted;

    const actions = document.createElement('div');
    actions.className = 'list-actions col-actions';

    const extLower = item.ext ? item.ext.toLowerCase() : '';
    if (!item.is_dir && VIDEO_EXTS.includes(extLower)) {
        const playBtn = document.createElement('button');
        playBtn.className = 'btn-icon-action';
        playBtn.innerHTML = SVG_ACTION_ICONS.play;
        playBtn.title = '플레이어로 재생';
        playBtn.onclick = (e) => {
            e.stopPropagation();
            handleItemClick(item);
        };
        actions.appendChild(playBtn);
    }

    const infoBtn = document.createElement('button');
    infoBtn.className = 'btn-icon-action';
    infoBtn.innerHTML = SVG_ACTION_ICONS.info;
    infoBtn.title = '상세 속성 및 용량 확인';
    infoBtn.onclick = (e) => {
        e.stopPropagation();
        openItemInfoModal(item);
    };
    actions.appendChild(infoBtn);

    if (!item.is_dir) {
        const dlBtn = document.createElement('button');
        dlBtn.className = 'btn-icon-action';
        dlBtn.innerHTML = SVG_ACTION_ICONS.download;
        dlBtn.title = '다운로드';
        dlBtn.onclick = (e) => {
            e.stopPropagation();
            downloadItem(item.rel_path);
        };
        actions.appendChild(dlBtn);
    }

    if (!item.is_protected) {
        const moveBtn = document.createElement('button');
        moveBtn.className = 'btn-icon-action';
        moveBtn.innerHTML = SVG_ACTION_ICONS.move;
        moveBtn.title = '이동(잘라내기)';
        moveBtn.onclick = (e) => {
            e.stopPropagation();
            stageClipboardItems([item.rel_path], 'move');
        };
        actions.appendChild(moveBtn);

        const renameBtn = document.createElement('button');
        renameBtn.className = 'btn-icon-action';
        renameBtn.innerHTML = SVG_ACTION_ICONS.rename;
        renameBtn.title = '이름 변경';
        renameBtn.onclick = (e) => {
            e.stopPropagation();
            promptRename(item);
        };
        actions.appendChild(renameBtn);

        const delBtn = document.createElement('button');
        delBtn.className = 'btn-icon-action btn-card-danger';
        delBtn.innerHTML = SVG_ACTION_ICONS.delete;
        delBtn.title = '삭제';
        delBtn.onclick = (e) => {
            e.stopPropagation();
            confirmDeleteSingle(item);
        };
        actions.appendChild(delBtn);
    }

    row.appendChild(chk);
    row.appendChild(icon);
    row.appendChild(name);
    row.appendChild(size);
    row.appendChild(date);
    row.appendChild(actions);

    setupItemInteractions(row, item);
    return row;
}

// -------------------------------------------------------------
// 5. ITEM CLICK, GALLERY (SLIDESHOW/FULLSCREEN), AUDIO, TEXT, ARCHIVE & INFO
// -------------------------------------------------------------
function handleItemClick(item) {
    if (item.is_dir) {
        loadFolder(item.rel_path);
        return;
    }

    const ext = item.ext ? item.ext.toLowerCase() : '';

    if (VIDEO_EXTS.includes(ext)) {
        if (item.rel_path.startsWith('Public/')) {
            const publicRel = item.rel_path.substring(7);
            const playerUrl = `/player/?open=${encodeURIComponent(publicRel)}`;
            window.location.href = playerUrl;
        } else if (['mp4', 'webm', 'mov', 'm4v'].includes(ext)) {
            openInlineVideoPreview(item);
        } else {
            showToast('Public 폴더 외부의 비표준 영상은 다운로드 또는 스트리밍 링크로 재생하세요.');
            downloadItem(item.rel_path);
        }
        return;
    }

    if (IMAGE_EXTS.includes(ext)) {
        openImagePreview(item);
        return;
    }

    if (AUDIO_EXTS.includes(ext)) {
        openAudioPreview(item);
        return;
    }

    if (TEXT_EXTS.includes(ext)) {
        openTextEditor(item);
        return;
    }

    if (ARCHIVE_PREVIEW_EXTS.includes(ext)) {
        openArchivePreview(item);
        return;
    }

    if (ext === 'pdf') {
        openPdfPreview(item);
        return;
    }

    downloadItem(item.rel_path);
}

// Image Gallery Preview with Zoom, Rotate, Slideshow & Fullscreen
function stopSlideshow() {
    if (slideshowTimer) {
        clearInterval(slideshowTimer);
        slideshowTimer = null;
    }
    if (btnImgSlideshow) {
        btnImgSlideshow.textContent = '슬라이드쇼';
        btnImgSlideshow.classList.remove('btn-accent');
    }
}

if (btnImgSlideshow) {
    btnImgSlideshow.onclick = () => {
        if (slideshowTimer) {
            stopSlideshow();
        } else {
            if (currentImageList.length <= 1) {
                showToast('폴더 내에 사진이 2장 이상일 때 슬라이드쇼를 사용할 수 있습니다.');
                return;
            }
            btnImgSlideshow.textContent = '정지';
            btnImgSlideshow.classList.add('btn-accent');
            slideshowTimer = setInterval(() => {
                stepGalleryImage(1);
            }, 3000);
        }
    };
}

if (btnImgFullscreen && imageModalDialog) {
    btnImgFullscreen.onclick = () => {
        if (!document.fullscreenElement) {
            imageModalDialog.requestFullscreen().catch(() => {});
        } else {
            document.exitFullscreen().catch(() => {});
        }
    };
}

function resetImageTransform() {
    imgZoom = 1;
    imgRotate = 0;
    applyImageTransform();
}

function applyImageTransform() {
    if (!imagePreview) return;
    imagePreview.style.transform = `scale(${imgZoom}) rotate(${imgRotate}deg)`;
    if (btnImgZoomReset) {
        btnImgZoomReset.textContent = `${Math.round(imgZoom * 100)}%`;
    }
}

if (btnImgZoomIn) {
    btnImgZoomIn.onclick = () => {
        imgZoom = Math.min(4, +(imgZoom + 0.25).toFixed(2));
        applyImageTransform();
    };
}
if (btnImgZoomOut) {
    btnImgZoomOut.onclick = () => {
        imgZoom = Math.max(0.25, +(imgZoom - 0.25).toFixed(2));
        applyImageTransform();
    };
}
if (btnImgZoomReset) btnImgZoomReset.onclick = resetImageTransform;
if (btnImgRotate) {
    btnImgRotate.onclick = () => {
        imgRotate = (imgRotate + 90) % 360;
        applyImageTransform();
    };
}
if (imageModalBody) {
    imageModalBody.addEventListener('wheel', (e) => {
        if (!imageModal.classList.contains('active')) return;
        e.preventDefault();
        if (e.deltaY < 0) {
            imgZoom = Math.min(4, +(imgZoom + 0.15).toFixed(2));
        } else {
            imgZoom = Math.max(0.25, +(imgZoom - 0.15).toFixed(2));
        }
        applyImageTransform();
    }, { passive: false });

    // Mobile / Tablet Touch Swipe Gallery Navigation
    let imgTouchStartX = 0;
    let imgTouchStartY = 0;
    let imgTouchStartTime = 0;
    imageModalBody.addEventListener('touchstart', (e) => {
        if (!imageModal.classList.contains('active')) return;
        if (e.touches && e.touches.length === 1) {
            imgTouchStartX = e.touches[0].clientX;
            imgTouchStartY = e.touches[0].clientY;
            imgTouchStartTime = Date.now();
        }
    }, { passive: true });

    imageModalBody.addEventListener('touchend', (e) => {
        if (!imageModal.classList.contains('active')) return;
        if (imgZoom > 1) return; // Allow natural panning when zoomed in
        if (e.changedTouches && e.changedTouches.length === 1) {
            const deltaX = e.changedTouches[0].clientX - imgTouchStartX;
            const deltaY = e.changedTouches[0].clientY - imgTouchStartY;
            const elapsed = Date.now() - imgTouchStartTime;

            // Horizontal swipe gesture: >= 45px, mostly horizontal, within 400ms
            if (Math.abs(deltaX) > 45 && Math.abs(deltaX) > Math.abs(deltaY) * 1.5 && elapsed < 400) {
                if (deltaX < 0) {
                    stepGalleryImage(1); // Swipe left = next image
                } else {
                    stepGalleryImage(-1); // Swipe right = previous image
                }
            }
        }
    }, { passive: true });
}

function openImagePreview(item) {
    stopSlideshow();
    currentImageIndex = currentImageList.findIndex(f => f.rel_path === item.rel_path);
    renderCurrentGalleryImage(item);
    imageModal.classList.add('active');
}

let currentGalleryToken = 0;
function renderCurrentGalleryImage(fallbackItem) {
    const item = (currentImageIndex >= 0 && currentImageIndex < currentImageList.length)
        ? currentImageList[currentImageIndex]
        : fallbackItem;
    if (!item) return;

    resetImageTransform();
    imageModalTitle.textContent = item.name;
    if (imageResBadge) {
        imageResBadge.style.display = 'none';
        imageResBadge.textContent = '';
    }
    const myToken = ++currentGalleryToken;
    imagePreview.onload = () => {
        if (myToken !== currentGalleryToken) return;
        if (imageResBadge && imagePreview.naturalWidth > 0 && imagePreview.naturalHeight > 0) {
            imageResBadge.textContent = `${imagePreview.naturalWidth} × ${imagePreview.naturalHeight} px`;
            imageResBadge.style.display = 'inline-block';
        }
    };
    imagePreview.onerror = () => {
        if (myToken !== currentGalleryToken) return;
        showToast('이미지를 불러올 수 없습니다.');
    };
    imagePreview.src = `api.php?action=download&inline=1&path=${encodeURIComponent(item.rel_path)}`;

    if (currentImageList.length > 1 && currentImageIndex >= 0) {
        imageGalleryCounter.textContent = `${currentImageIndex + 1} / ${currentImageList.length}`;
        imageGalleryCounter.style.display = 'inline-block';
        btnImagePrev.style.display = 'flex';
        btnImageNext.style.display = 'flex';
    } else {
        imageGalleryCounter.style.display = 'none';
        btnImagePrev.style.display = 'none';
        btnImageNext.style.display = 'none';
    }

    if (btnDownloadImage) {
        btnDownloadImage.onclick = () => downloadItem(item.rel_path);
    }

    // Preload next gallery image in background for zero-lag transition
    if (currentImageList.length > 1 && currentImageIndex >= 0) {
        const nextIdx = (currentImageIndex + 1) % currentImageList.length;
        const nextItem = currentImageList[nextIdx];
        if (nextItem && (nextItem.size || 0) <= 20971520) {
            const preloadImg = new Image();
            preloadImg.src = `api.php?action=download&inline=1&path=${encodeURIComponent(nextItem.rel_path)}`;
        }
    }
}

function stepGalleryImage(delta) {
    if (currentImageList.length <= 1) return;
    currentImageIndex = (currentImageIndex + delta + currentImageList.length) % currentImageList.length;
    renderCurrentGalleryImage();
}

if (btnImagePrev) btnImagePrev.onclick = (e) => { e.stopPropagation(); stepGalleryImage(-1); };
if (btnImageNext) btnImageNext.onclick = (e) => { e.stopPropagation(); stepGalleryImage(1); };

// Handled inside renderCurrentGalleryImage with race condition token guard

// Sleek Custom Audio Player Modal (with Playback Rate & MediaSession Lock-Screen Integration)
let isAudioSingleLoop = false;
const AUDIO_SPEEDS = [1.0, 1.25, 1.5, 2.0, 0.75];
let currentAudioSpeedIdx = 0;

function formatAudioDuration(sec) {
    if (!sec || !isFinite(sec) || sec < 0) return '00:00';
    const total = Math.floor(sec);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    if (hrs > 0) {
        return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function syncAudioPlayVisuals(isPlaying) {
    if (iconAudioPlay) iconAudioPlay.style.display = isPlaying ? 'none' : 'block';
    if (iconAudioPause) iconAudioPause.style.display = isPlaying ? 'block' : 'none';
    if (audioEqBars) audioEqBars.classList.toggle('playing', isPlaying);
    const miniPlay = document.getElementById('btn-mini-play');
    const miniDot = document.getElementById('audio-mini-dot');
    const miniTitle = document.getElementById('audio-mini-title');
    if (miniPlay) miniPlay.textContent = isPlaying ? '일시정지' : '재생';
    if (miniDot) miniDot.classList.toggle('playing', isPlaying);
    if (miniTitle && audioTrackName) miniTitle.textContent = audioTrackName.textContent || '-';
    if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    }
}

function updateMediaSessionMetadata(item) {
    if (!('mediaSession' in navigator) || !item) return;
    try {
        const cleanTitle = item.name.replace(/\.[^.]+$/, '');
        const folderLabel = currentPath ? currentPath : 'MyCloud shares';
        navigator.mediaSession.metadata = new MediaMetadata({
            title: cleanTitle,
            artist: 'MyCloud Explorer',
            album: folderLabel
        });
        navigator.mediaSession.setActionHandler('play', () => {
            if (audioPlayer) audioPlayer.play().catch(() => {});
        });
        navigator.mediaSession.setActionHandler('pause', () => {
            if (audioPlayer) audioPlayer.pause();
        });
        navigator.mediaSession.setActionHandler('previoustrack', () => stepAudioTrack(-1));
        navigator.mediaSession.setActionHandler('nexttrack', () => stepAudioTrack(1));
        navigator.mediaSession.setActionHandler('seekbackward', (details) => {
            if (audioPlayer) audioPlayer.currentTime = Math.max(0, audioPlayer.currentTime - (details.seekOffset || 10));
        });
        navigator.mediaSession.setActionHandler('seekforward', (details) => {
            if (audioPlayer && audioPlayer.duration) {
                audioPlayer.currentTime = Math.min(audioPlayer.duration, audioPlayer.currentTime + (details.seekOffset || 10));
            }
        });
    } catch (e) {}
}

function renderAudioPlaylistUI(activeRelPath) {
    if (!audioPlaylistBox) return;
    if (!currentAudioList || currentAudioList.length <= 1) {
        audioPlaylistBox.style.display = 'none';
        audioPlaylistBox.innerHTML = '';
        return;
    }
    audioPlaylistBox.style.display = 'flex';
    audioPlaylistBox.innerHTML = '';
    currentAudioList.forEach((track, idx) => {
        const row = document.createElement('div');
        const isCurrent = (track.rel_path === activeRelPath);
        row.className = 'audio-playlist-item' + (isCurrent ? ' active' : '');
        row.innerHTML = `
            <span class="audio-playlist-name">${idx + 1}. ${escapeHtml(track.name)}</span>
            <span style="font-size:0.72rem; opacity:0.75;">${escapeHtml(track.size_formatted || '')}</span>
        `;
        row.onclick = () => {
            currentAudioIndex = idx;
            playCurrentAudioTrack(track);
        };
        audioPlaylistBox.appendChild(row);
        if (isCurrent) {
            setTimeout(() => row.scrollIntoView({ block: 'nearest' }), 30);
        }
    });
}

function openAudioPreview(item) {
    currentAudioIndex = currentAudioList.findIndex(f => f.rel_path === item.rel_path);
    playCurrentAudioTrack(item);
    audioModal.classList.add('active');
}

function playCurrentAudioTrack(fallbackItem) {
    const item = (currentAudioIndex >= 0 && currentAudioIndex < currentAudioList.length)
        ? currentAudioList[currentAudioIndex]
        : fallbackItem;
    if (!item) return;

    const counterStr = (currentAudioList.length > 1 && currentAudioIndex >= 0)
        ? ` (${currentAudioIndex + 1} / ${currentAudioList.length})`
        : '';
    audioModalTitle.textContent = `오디오 플레이어${counterStr}`;
    if (audioFormatBadge) {
        audioFormatBadge.textContent = (item.ext || 'AUDIO').toUpperCase();
    }
    audioTrackName.textContent = item.name.replace(/\.[^.]+$/, '');
    if (audioTrackSub) {
        const folderLabel = currentPath ? currentPath : 'shares';
        audioTrackSub.textContent = `${folderLabel} · ${item.size_formatted || ''}`;
    }

    if (audioSeekSlider) audioSeekSlider.value = 0;
    if (audioTimeCurrent) audioTimeCurrent.textContent = '00:00';
    if (audioTimeTotal) audioTimeTotal.textContent = '00:00';

    audioPlayer.src = `api.php?action=download&inline=1&path=${encodeURIComponent(item.rel_path)}`;
    audioPlayer.playbackRate = AUDIO_SPEEDS[currentAudioSpeedIdx] || 1.0;
    updateMediaSessionMetadata(item);
    audioPlayer.play().then(() => {
        syncAudioPlayVisuals(true);
    }).catch(() => {
        syncAudioPlayVisuals(false);
    });

    renderAudioPlaylistUI(item.rel_path);

    if (btnDownloadAudio) {
        btnDownloadAudio.onclick = () => downloadItem(item.rel_path);
    }
}

function stepAudioTrack(delta) {
    if (currentAudioList.length <= 1) return;
    currentAudioIndex = (currentAudioIndex + delta + currentAudioList.length) % currentAudioList.length;
    playCurrentAudioTrack();
}

if (btnAudioPrev) btnAudioPrev.onclick = () => stepAudioTrack(-1);
if (btnAudioNext) btnAudioNext.onclick = () => stepAudioTrack(1);
if (btnAudioPlay && audioPlayer) {
    btnAudioPlay.onclick = () => {
        if (audioPlayer.paused) {
            audioPlayer.play().catch(() => {});
        } else {
            audioPlayer.pause();
        }
    };
}
if (btnAudioLoop) {
    btnAudioLoop.onclick = () => {
        isAudioSingleLoop = !isAudioSingleLoop;
        btnAudioLoop.classList.toggle('active', isAudioSingleLoop);
        showToast(isAudioSingleLoop ? '한 곡 반복 재생이 켜졌습니다.' : '폴더 내 전곡 순환 재생으로 전환되었습니다.');
    };
}
if (btnAudioMute && audioPlayer) {
    btnAudioMute.onclick = () => {
        audioPlayer.muted = !audioPlayer.muted;
        btnAudioMute.classList.toggle('active', audioPlayer.muted);
    };
}
if (btnAudioSpeed && audioPlayer) {
    btnAudioSpeed.onclick = () => {
        currentAudioSpeedIdx = (currentAudioSpeedIdx + 1) % AUDIO_SPEEDS.length;
        const rate = AUDIO_SPEEDS[currentAudioSpeedIdx];
        audioPlayer.playbackRate = rate;
        btnAudioSpeed.textContent = `${rate}x`;
        btnAudioSpeed.classList.toggle('active', rate !== 1.0);
    };
}
if (audioVolSlider && audioPlayer) {
    audioVolSlider.oninput = () => {
        audioPlayer.volume = parseFloat(audioVolSlider.value);
        if (audioPlayer.volume > 0 && audioPlayer.muted) {
            audioPlayer.muted = false;
            if (btnAudioMute) btnAudioMute.classList.remove('active');
        }
    };
}
let isAudioSeeking = false;
if (audioSeekSlider && audioPlayer) {
    const startSeek = () => { isAudioSeeking = true; };
    const endSeek = () => {
        if (audioPlayer.duration && isFinite(audioPlayer.duration)) {
            audioPlayer.currentTime = (parseFloat(audioSeekSlider.value) / 100) * audioPlayer.duration;
        }
        isAudioSeeking = false;
    };
    audioSeekSlider.addEventListener('mousedown', startSeek);
    audioSeekSlider.addEventListener('touchstart', startSeek, { passive: true });
    audioSeekSlider.addEventListener('pointerdown', startSeek);
    audioSeekSlider.oninput = () => {
        if (audioPlayer.duration && isFinite(audioPlayer.duration) && audioTimeCurrent) {
            const previewSec = (parseFloat(audioSeekSlider.value) / 100) * audioPlayer.duration;
            audioTimeCurrent.textContent = formatAudioDuration(previewSec);
        }
    };
    audioSeekSlider.onchange = endSeek;
    audioSeekSlider.addEventListener('mouseup', endSeek);
    audioSeekSlider.addEventListener('touchend', endSeek);
}
if (audioPlayer) {
    audioPlayer.onplay = () => syncAudioPlayVisuals(true);
    audioPlayer.onpause = () => syncAudioPlayVisuals(false);
    audioPlayer.onerror = () => {
        if (!audioPlayer.getAttribute('src')) return;
        syncAudioPlayVisuals(false);
        showToast('오디오 재생 실패: 지원되지 않는 코덱이거나 손상된 파일입니다.');
    };
    audioPlayer.onloadedmetadata = () => {
        if (audioTimeTotal) audioTimeTotal.textContent = formatAudioDuration(audioPlayer.duration);
    };
    audioPlayer.ontimeupdate = () => {
        if (!isAudioSeeking) {
            if (audioTimeCurrent) audioTimeCurrent.textContent = formatAudioDuration(audioPlayer.currentTime);
            if (audioSeekSlider && audioPlayer.duration && isFinite(audioPlayer.duration)) {
                audioSeekSlider.value = ((audioPlayer.currentTime / audioPlayer.duration) * 100).toFixed(2);
            }
        }
    };
    audioPlayer.onended = () => {
        if (isAudioSingleLoop) {
            audioPlayer.currentTime = 0;
            audioPlayer.play().catch(() => {});
        } else if (currentAudioList.length > 1) {
            stepAudioTrack(1);
        } else {
            syncAudioPlayVisuals(false);
        }
    };
}

// Text & Subtitle Editor with Find/Replace, Stats, Word Wrap & Font Size
function updateEditorStatsUI() {
    if (!textEditor || !editorStats) return;
    const val = textEditor.value || '';
    const lines = val.split('\n').length;
    const chars = val.length;
    editorStats.textContent = `줄: ${lines.toLocaleString()} | 글자: ${chars.toLocaleString()}`;
    if (editorModifiedBadge) {
        editorModifiedBadge.style.display = isTextModified ? 'inline-block' : 'none';
    }
}

if (btnEditorFindToggle && editorFindBar) {
    btnEditorFindToggle.onclick = () => {
        const show = editorFindBar.style.display === 'none';
        editorFindBar.style.display = show ? 'flex' : 'none';
        if (show && editorFindInput) editorFindInput.focus();
    };
}

if (btnEditorFindNext) {
    btnEditorFindNext.onclick = () => {
        const needle = editorFindInput ? editorFindInput.value : '';
        if (!needle) return;
        const content = textEditor.value;
        const startPos = textEditor.selectionEnd || 0;
        let idx = content.indexOf(needle, startPos);
        if (idx === -1 && startPos > 0) {
            idx = content.indexOf(needle, 0);
        }
        if (idx !== -1) {
            textEditor.focus();
            textEditor.setSelectionRange(idx, idx + needle.length);
        } else {
            showToast('일치하는 내용을 찾을 수 없습니다.');
        }
    };
}

if (btnEditorReplaceOne) {
    btnEditorReplaceOne.onclick = () => {
        const needle = editorFindInput ? editorFindInput.value : '';
        const replacement = editorReplaceInput ? editorReplaceInput.value : '';
        if (!needle) return;
        const selStart = textEditor.selectionStart;
        const selEnd = textEditor.selectionEnd;
        if (textEditor.value.substring(selStart, selEnd) === needle) {
            textEditor.value = textEditor.value.substring(0, selStart) + replacement + textEditor.value.substring(selEnd);
            isTextModified = true;
            updateEditorStatsUI();
            textEditor.setSelectionRange(selStart, selStart + replacement.length);
        }
        btnEditorFindNext.click();
    };
}

if (btnEditorReplaceAll) {
    btnEditorReplaceAll.onclick = () => {
        const needle = editorFindInput ? editorFindInput.value : '';
        const replacement = editorReplaceInput ? editorReplaceInput.value : '';
        if (!needle) return;
        const parts = textEditor.value.split(needle);
        const count = parts.length - 1;
        if (count <= 0) {
            showToast('바꿀 대상이 없습니다.');
            return;
        }
        textEditor.value = parts.join(replacement);
        isTextModified = true;
        updateEditorStatsUI();
        showToast(`총 ${count}건이 변경되었습니다.`);
    };
}

if (btnEditorWrap) {
    btnEditorWrap.onclick = () => {
        editorWordWrap = !editorWordWrap;
        textEditor.style.whiteSpace = editorWordWrap ? 'pre-wrap' : 'pre';
        btnEditorWrap.classList.toggle('btn-highlight', !editorWordWrap);
    };
}
if (btnEditorFontDown) {
    btnEditorFontDown.onclick = () => {
        editorFontSize = Math.max(10, editorFontSize - 1);
        textEditor.style.fontSize = `${editorFontSize}px`;
    };
}
if (btnEditorFontUp) {
    btnEditorFontUp.onclick = () => {
        editorFontSize = Math.min(24, editorFontSize + 1);
        textEditor.style.fontSize = `${editorFontSize}px`;
    };
}

function renderSimpleMarkdown(mdText) {
    let html = escapeHtml(mdText || '');
    html = html.replace(/```([\s\S]*?)```/g, '<pre><code>$1</code></pre>');
    html = html.replace(/^### (.*)$/gm, '<h3>$1</h3>');
    html = html.replace(/^## (.*)$/gm, '<h2>$1</h2>');
    html = html.replace(/^# (.*)$/gm, '<h1>$1</h1>');
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
    html = html.replace(/^\s*[-*] (.*)$/gm, '<li>$1</li>');
    html = html.replace(/(<li>.*<\/li>\n?)+/g, '<ul>$&</ul>');
    html = html.replace(/\n\n+/g, '<br><br>');
    return html;
}

if (btnEditorMdPreview && markdownPreview) {
    btnEditorMdPreview.onclick = () => {
        const isShowingMd = markdownPreview.style.display !== 'none';
        if (isShowingMd) {
            markdownPreview.style.display = 'none';
            textEditor.style.display = 'block';
            btnEditorMdPreview.classList.remove('btn-accent');
            btnEditorMdPreview.textContent = '미리보기';
        } else {
            markdownPreview.innerHTML = renderSimpleMarkdown(textEditor.value);
            textEditor.style.display = 'none';
            markdownPreview.style.display = 'block';
            btnEditorMdPreview.classList.add('btn-accent');
            btnEditorMdPreview.textContent = '편집으로';
        }
    };
}

// Subtitle Sync Time Shifter (.srt and .smi support)
function formatSrtTime(totalMs) {
    const clamped = Math.max(0, Math.round(totalMs));
    const hrs = Math.floor(clamped / 3600000);
    const mins = Math.floor((clamped % 3600000) / 60000);
    const secs = Math.floor((clamped % 60000) / 1000);
    const ms = clamped % 1000;
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function shiftSubtitleSync(deltaMs) {
    if (!textEditor || !textEditor.value) return;
    let content = textEditor.value;
    let shiftedCount = 0;

    // 1. SRT timestamp pattern: 00:01:23,450 --> 00:01:25,800
    content = content.replace(/(\d{2}):(\d{2}):(\d{2})[,.](\d{3})/g, (match, hh, mm, ss, ms) => {
        const total = (parseInt(hh, 10) * 3600000) + (parseInt(mm, 10) * 60000) + (parseInt(ss, 10) * 1000) + parseInt(ms, 10);
        shiftedCount++;
        return formatSrtTime(total + deltaMs);
    });

    // 2. SMI timestamp pattern: <SYNC Start=83450>
    content = content.replace(/(<SYNC\s+Start\s*=\s*)(\d+)/gi, (match, prefix, startMs) => {
        const nextMs = Math.max(0, parseInt(startMs, 10) + deltaMs);
        shiftedCount++;
        return `${prefix}${nextMs}`;
    });

    if (shiftedCount === 0) {
        showToast('자막 시간코드(SRT 또는 SMI 형식)를 찾을 수 없습니다.');
        return;
    }

    textEditor.value = content;
    isTextModified = true;
    updateEditorStatsUI();
    const dirStr = deltaMs > 0 ? `+${(deltaMs / 1000).toFixed(1)}초 늦춤` : `${(deltaMs / 1000).toFixed(1)}초 당김`;
    showToast(`자막 싱크 전체 조절 완료 (${dirStr}, ${shiftedCount}개 타임스탬프 변경됨 — Ctrl+S로 저장하세요)`);
}

if (btnSubSyncMinus) btnSubSyncMinus.onclick = () => shiftSubtitleSync(-500);
if (btnSubSyncPlus) btnSubSyncPlus.onclick = () => shiftSubtitleSync(500);

if (btnEditorJsonFormat) {
    btnEditorJsonFormat.onclick = () => {
        if (!textEditor || !textEditor.value.trim()) return;
        try {
            const parsed = JSON.parse(textEditor.value);
            textEditor.value = JSON.stringify(parsed, null, 4) + '\n';
            isTextModified = true;
            updateEditorStatsUI();
            showToast('JSON 구문 검증 통과 및 들여쓰기 정렬 완료!');
        } catch (err) {
            showToast(`JSON 문법 오류: ${err.message}`, 4500);
        }
    };
}

let currentTextLoadToken = 0;
async function openTextEditor(item) {
    const myToken = ++currentTextLoadToken;
    currentEditingPath = item.rel_path;
    isTextModified = false;
    textModalTitle.textContent = `편집: ${item.name}`;
    textEditor.value = '불러오는 중...';
    textEditor.style.display = 'block';
    if (markdownPreview) markdownPreview.style.display = 'none';
    const extLower = (item.ext || '').toLowerCase();
    const isSub = (extLower === 'srt' || extLower === 'smi' || item.name.toLowerCase().endsWith('.srt') || item.name.toLowerCase().endsWith('.smi'));
    const isSmi = (extLower === 'smi' || extLower === 'sami' || item.name.toLowerCase().endsWith('.smi'));
    const isJson = (extLower === 'json' || item.name.toLowerCase().endsWith('.json'));
    if (btnSubSyncMinus) btnSubSyncMinus.style.display = isSub ? 'inline-flex' : 'none';
    if (btnSubSyncPlus) btnSubSyncPlus.style.display = isSub ? 'inline-flex' : 'none';
    const btnSmiToSrt = document.getElementById('btn-sub-smi-to-srt');
    if (btnSmiToSrt) btnSmiToSrt.style.display = isSmi ? 'inline-flex' : 'none';
    if (btnEditorJsonFormat) btnEditorJsonFormat.style.display = isJson ? 'inline-flex' : 'none';
    if (btnEditorMdPreview) {
        const isMd = extLower === 'md' || item.name.toLowerCase().endsWith('.md');
        btnEditorMdPreview.style.display = isMd ? 'inline-flex' : 'none';
        btnEditorMdPreview.classList.remove('btn-accent');
        btnEditorMdPreview.textContent = '미리보기';
    }
    if (editorEncodingBadge) {
        editorEncodingBadge.textContent = 'UTF-8';
    }
    updateEditorStatsUI();
    textModal.classList.add('active');

    if (btnDownloadText) {
        btnDownloadText.onclick = () => downloadItem(item.rel_path);
    }

    try {
        const resp = await fetch(`api.php?action=read_text&path=${encodeURIComponent(item.rel_path)}`);
        if (myToken !== currentTextLoadToken || currentEditingPath !== item.rel_path) return;
        if (!resp.ok) {
            showToast(`파일 읽기 오류 (HTTP ${resp.status})`);
            textModal.classList.remove('active');
            return;
        }
        const data = await resp.json();
        if (myToken !== currentTextLoadToken || currentEditingPath !== item.rel_path) return;
        if (data.success) {
            textEditor.value = data.content;
            if (editorEncodingBadge && data.encoding) {
                editorEncodingBadge.textContent = data.encoding;
            }
            isTextModified = false;
            updateEditorStatsUI();
            setTimeout(() => textEditor.focus(), 50);
        } else {
            showToast(`${data.error}`);
            textModal.classList.remove('active');
        }
    } catch (e) {
        if (myToken !== currentTextLoadToken) return;
        showToast('파일 읽기 실패');
        textModal.classList.remove('active');
    }
}

textEditor.oninput = () => {
    isTextModified = true;
    updateEditorStatsUI();
};

textEditor.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
        e.preventDefault();
        const start = textEditor.selectionStart;
        const end = textEditor.selectionEnd;
        textEditor.value = textEditor.value.substring(0, start) + '    ' + textEditor.value.substring(end);
        textEditor.selectionStart = textEditor.selectionEnd = start + 4;
        isTextModified = true;
        updateEditorStatsUI();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        btnSaveText.click();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        if (editorFindBar) {
            editorFindBar.style.display = 'flex';
            if (editorFindInput) editorFindInput.focus();
        }
    }
});

btnSaveText.onclick = async () => {
    if (!currentEditingPath) return;
    try {
        btnSaveText.disabled = true;
        btnSaveText.textContent = '저장 중...';

        const formData = new FormData();
        formData.append('path', currentEditingPath);
        formData.append('content', textEditor.value);
        formData.append('_csrf', getCsrfToken());

        const resp = await fetch('api.php?action=save_text', {
            method: 'POST',
            headers: { 'X-CSRF-Token': getCsrfToken() },
            body: formData
        });
        const data = await resp.json();
        if (data.success) {
            showToast('저장 완료');
            isTextModified = false;
            updateEditorStatsUI();
            invalidateFolderCache();
            loadFolder(currentPath, false, true);
        } else {
            showToast(`오류: ${data.error}`);
        }
    } catch (e) {
        showToast('저장 실패');
    } finally {
        btnSaveText.disabled = false;
        btnSaveText.textContent = '저장';
    }
};

// Archive Preview & Extractor Modal (.zip, .tar, .tar.gz, .tgz)
async function openArchivePreview(item) {
    if (!archiveModal || !archiveModalBody) return;
    currentArchivePath = item.rel_path;
    archiveModalTitle.textContent = item.name;
    archiveMetaBadge.textContent = '읽는 중...';
    archiveModalBody.innerHTML = `
        <div class="loading-state" style="padding: 25px 0;">
            <div class="spinner"></div>
            <p>압축 파일 내부 목록을 불러오는 중...</p>
        </div>
    `;
    if (btnDownloadArchive) {
        btnDownloadArchive.onclick = () => downloadItem(item.rel_path);
    }
    archiveModal.classList.add('active');

    try {
        const resp = await fetch(`api.php?action=archive_list&path=${encodeURIComponent(item.rel_path)}`);
        const data = await resp.json();
        if (!data.success) {
            archiveMetaBadge.textContent = '미지원';
            archiveModalBody.innerHTML = `<p style="color:var(--text-muted); padding: 12px;">${escapeHtml(data.error)}</p>`;
            return;
        }

        archiveMetaBadge.textContent = `총 ${data.total_count}개 항목 (${data.total_size_formatted})`;
        if (!data.entries || data.entries.length === 0) {
            archiveModalBody.innerHTML = `<p style="color:var(--text-muted); padding: 12px;">압축 파일이 비어 있습니다.</p>`;
            return;
        }

        archiveModalBody.innerHTML = data.entries.map(e => `
            <div class="archive-entry-row">
                <span style="word-break:break-all; display:flex; align-items:center; gap:6px;">${e.is_dir ? SVG_ACTION_ICONS.folderSm : SVG_ACTION_ICONS.fileSm} <span>${escapeHtml(e.name)}</span></span>
                <span style="color:var(--text-muted); white-space:nowrap;">${escapeHtml(e.size_formatted)}</span>
            </div>
        `).join('');
    } catch (e) {
        archiveModalBody.innerHTML = `<p style="color:var(--danger);">압축 파일 조회 실패</p>`;
    }
}

let isExtractingArchive = false;
async function executeArchiveExtract(toSubfolder) {
    if (!currentArchivePath || isExtractingArchive) return;
    isExtractingArchive = true;
    if (btnExtractHere) btnExtractHere.disabled = true;
    if (btnExtractSubfolder) btnExtractSubfolder.disabled = true;
    try {
        showToast('압축 해제 중...');
        const formData = new FormData();
        formData.append('path', currentArchivePath);
        formData.append('to_subfolder', toSubfolder ? '1' : '0');
        formData.append('_csrf', getCsrfToken());

        const resp = await fetch('api.php?action=extract', {
            method: 'POST',
            headers: { 'X-CSRF-Token': getCsrfToken() },
            body: formData
        });
        const data = await resp.json();
        if (data.success) {
            showToast(`${data.message}`);
            archiveModal.classList.remove('active');
            invalidateFolderCache();
            loadFolder(currentPath, false, true);
        } else {
            showToast(`${data.error || '압축 해제 실패'}`, 4000);
        }
    } catch (e) {
        showToast('압축 해제 요청 중 오류 발생');
    } finally {
        isExtractingArchive = false;
        if (btnExtractHere) btnExtractHere.disabled = false;
        if (btnExtractSubfolder) btnExtractSubfolder.disabled = false;
    }
}

if (btnExtractHere) btnExtractHere.onclick = () => executeArchiveExtract(false);
if (btnExtractSubfolder) btnExtractSubfolder.onclick = () => executeArchiveExtract(true);

// Compress Selected Items to ZIP
function promptCompressSelected(pathsToCompress) {
    if (!pathsToCompress || pathsToCompress.length === 0) return;
    const defaultZip = pathsToCompress.length === 1
        ? (pathsToCompress[0].split('/').pop().replace(/\.[^.]+$/, '') + '.zip')
        : '압축파일.zip';

    showPrompt('ZIP 압축 파일 생성', defaultZip, async (zipName) => {
        try {
            showToast('ZIP 압축 파일 생성 중...');
            const formData = new FormData();
            formData.append('path', currentPath);
            formData.append('name', zipName);
            pathsToCompress.forEach(p => formData.append('items[]', p));
            formData.append('_csrf', getCsrfToken());

            const resp = await fetch('api.php?action=compress', {
                method: 'POST',
                headers: { 'X-CSRF-Token': getCsrfToken() },
                body: formData
            });
            const data = await resp.json();
            if (data.success) {
                showToast(`${data.message}`);
                invalidateFolderCache();
                loadFolder(currentPath, false, true);
            } else {
                showToast(`${data.error || '압축 생성 실패'}`, 4000);
            }
        } catch (e) {
            showToast('압축 요청 중 오류 발생');
        }
    });
}

if (btnCompressSelected) {
    btnCompressSelected.onclick = () => {
        if (selectedPaths.size === 0) return;
        promptCompressSelected(Array.from(selectedPaths));
    };
}

// Batch Rename Modal
let batchTargetItems = [];

function openBatchRenameModal() {
    const allItems = currentDirs.concat(currentFiles);
    batchTargetItems = allItems.filter(it => selectedPaths.has(it.rel_path) && !it.is_protected);
    if (batchTargetItems.length === 0) {
        showToast('일괄 변경할 항목을 먼저 선택하세요.');
        return;
    }
    if (batchFindInput) batchFindInput.value = '';
    if (batchReplaceInput) batchReplaceInput.value = '';
    if (batchPrefixInput) batchPrefixInput.value = '';
    if (batchSuffixInput) batchSuffixInput.value = '';
    if (batchNumberingChk) batchNumberingChk.checked = false;
    updateBatchRenamePreview();
    batchRenameModal.classList.add('active');
}

function computeBatchNewNames() {
    const findStr = batchFindInput ? batchFindInput.value : '';
    const replaceStr = batchReplaceInput ? batchReplaceInput.value : '';
    const prefix = batchPrefixInput ? batchPrefixInput.value : '';
    const suffix = batchSuffixInput ? batchSuffixInput.value : '';
    const useNum = batchNumberingChk ? batchNumberingChk.checked : false;

    return batchTargetItems.map((item, idx) => {
        const orig = item.name;
        const dotPos = (!item.is_dir) ? orig.lastIndexOf('.') : -1;
        let base = (dotPos > 0) ? orig.substring(0, dotPos) : orig;
        const ext = (dotPos > 0) ? orig.substring(dotPos) : '';

        if (findStr) {
            base = base.split(findStr).join(replaceStr);
        }
        const numSuffix = useNum ? `_${String(idx + 1).padStart(2, '0')}` : '';
        const newName = `${prefix}${base}${suffix}${numSuffix}${ext}`.trim();
        return {
            rel_path: item.rel_path,
            old_name: orig,
            new_name: newName || orig
        };
    });
}

function updateBatchRenamePreview() {
    if (!batchPreviewList) return;
    const plan = computeBatchNewNames();
    batchPreviewList.innerHTML = plan.map(p => `
        <div class="batch-row">
            <span class="batch-old">${escapeHtml(p.old_name)}</span>
            <span style="color:var(--text-muted);">→</span>
            <span class="batch-new">${escapeHtml(p.new_name)}</span>
        </div>
    `).join('');
}

[batchFindInput, batchReplaceInput, batchPrefixInput, batchSuffixInput, batchNumberingChk].forEach(el => {
    if (!el) return;
    el.addEventListener('input', updateBatchRenamePreview);
    el.addEventListener('change', updateBatchRenamePreview);
});

if (btnBatchRename) btnBatchRename.onclick = openBatchRenameModal;
if (btnBatchRenameConfirm) {
    let isBatchRenaming = false;
    btnBatchRenameConfirm.onclick = async () => {
        if (isBatchRenaming) return;
        const plan = computeBatchNewNames().filter(p => p.old_name !== p.new_name);
        if (plan.length === 0) {
            showToast('변경할 내용이 없습니다.');
            return;
        }
        isBatchRenaming = true;
        btnBatchRenameConfirm.disabled = true;
        try {
            const formData = new FormData();
            formData.append('renames', JSON.stringify(plan));
            formData.append('_csrf', getCsrfToken());

            const resp = await fetch('api.php?action=batch_rename', {
                method: 'POST',
                headers: { 'X-CSRF-Token': getCsrfToken() },
                body: formData
            });
            const data = await resp.json();
            if (data.success) {
                showToast(`${data.renamed}개 항목의 이름이 일괄 변경되었습니다.`);
                batchRenameModal.classList.remove('active');
                invalidateFolderCache();
                loadFolder(currentPath, false, true);
            } else {
                showToast(`일괄 변경 실패: ${data.errors ? data.errors[0] : data.error}`, 4000);
            }
        } catch (e) {
            showToast('일괄 이름 변경 요청 실패');
        } finally {
            isBatchRenaming = false;
            btnBatchRenameConfirm.disabled = false;
        }
    };
}

// Detailed Item Properties & Folder Size Modal (action=item_info)
async function openItemInfoModal(item) {
    if (!infoModal || !infoModalBody) return;
    if (infoModalTitle) infoModalTitle.textContent = item.name;
    infoModalBody.innerHTML = `
        <div class="loading-state" style="padding: 25px 0;">
            <div class="spinner"></div>
            <p>용량 및 상세 속성을 계산하는 중...</p>
        </div>
    `;
    infoModal.classList.add('active');

    try {
        const resp = await fetch(`api.php?action=item_info&path=${encodeURIComponent(item.rel_path)}`);
        const data = await resp.json();
        if (!data.success) {
            infoModalBody.innerHTML = `<p style="color:var(--danger);">${escapeHtml(data.error || '정보를 불러올 수 없습니다.')}</p>`;
            return;
        }

        const typeStr = data.is_dir
            ? `폴더 (하위 폴더 ${data.dir_count}개, 파일 ${data.file_count}개)`
            : `${(data.ext || '일반').toUpperCase()} 파일`;

        infoModalBody.innerHTML = `
            <div class="info-list">
                <div class="info-row">
                    <span class="info-label">이름</span>
                    <div class="info-val"><span>${escapeHtml(data.name)}</span></div>
                </div>
                <div class="info-row">
                    <span class="info-label">종류 및 구성</span>
                    <div class="info-val"><span>${escapeHtml(typeStr)}</span></div>
                </div>
                <div class="info-row">
                    <span class="info-label">${data.is_dir ? '폴더 전체 용량 (실시간 계산)' : '파일 크기'}</span>
                    <div class="info-val"><span style="color:var(--accent); font-weight:700;">${escapeHtml(data.size_formatted)}</span></div>
                </div>
                <div class="info-row">
                    <span class="info-label">최종 수정일시 / 권한</span>
                    <div class="info-val"><span>${escapeHtml(data.mtime_formatted)} (권한: ${escapeHtml(data.permissions)})</span></div>
                </div>
                <div class="info-row">
                    <span class="info-label">NAS 내부 경로</span>
                    <div class="info-val">
                        <span>${escapeHtml(data.nas_path)}</span>
                        <button class="btn-copy-inline" id="btn-copy-nas-path">복사</button>
                    </div>
                </div>
                <div class="info-row">
                    <span class="info-label">Windows 탐색기(SMB) 네트워크 경로</span>
                    <div class="info-val">
                        <span>${escapeHtml(data.smb_path)}</span>
                        <button class="btn-copy-inline" id="btn-copy-smb-path">복사</button>
                    </div>
                </div>
                ${!data.is_dir ? `
                <div class="info-row">
                    <span class="info-label">다이렉트 HTTP 스트리밍/다운로드 URL</span>
                    <div class="info-val">
                        <span style="font-size:0.78rem; opacity:0.85;">외부 플레이어(팟플레이어/VLC) 네트워크 열기 지원</span>
                        <button class="btn-copy-inline" id="btn-copy-stream-url">URL 복사</button>
                    </div>
                </div>
                <div class="info-row" id="checksum-box">
                    <span class="info-label">파일 무결성 해시 체크섬 (MD5 / SHA-1 / SHA-256)</span>
                    <div class="info-val" id="checksum-trigger-row">
                        <span style="font-size:0.78rem; opacity:0.85;">파일 손상 및 위변조 여부 검증 (최대 2GB 지원)</span>
                        <button class="btn-copy-inline" id="btn-calc-checksum">해시 계산</button>
                    </div>
                    <div id="checksum-result-area" style="display:none; margin-top:6px; font-size:0.78rem;"></div>
                </div>
                ` : ''}
            </div>
        `;

        const btnNas = document.getElementById('btn-copy-nas-path');
        if (btnNas) btnNas.onclick = () => copyTextToClipboard(data.nas_path, 'NAS 경로가 복사되었습니다.');
        const btnSmb = document.getElementById('btn-copy-smb-path');
        if (btnSmb) btnSmb.onclick = () => copyTextToClipboard(data.smb_path, 'Windows 네트워크(SMB) 경로가 복사되었습니다.');
        const btnStream = document.getElementById('btn-copy-stream-url');
        if (btnStream) {
            btnStream.onclick = () => {
                const streamUrl = `${window.location.origin}${window.location.pathname.replace(/\/[^/]*$/, '/')}api.php?action=download&inline=1&path=${encodeURIComponent(data.rel_path)}`;
                copyTextToClipboard(streamUrl, '스트리밍 직링크 URL이 클립보드에 복사되었습니다.');
            };
        }
        const btnChecksum = document.getElementById('btn-calc-checksum');
        if (btnChecksum) {
            btnChecksum.onclick = async () => {
                const resArea = document.getElementById('checksum-result-area');
                if (!resArea) return;
                btnChecksum.disabled = true;
                btnChecksum.textContent = '계산 중...';
                resArea.style.display = 'block';
                resArea.innerHTML = `<span style="color:var(--text-muted);">서버에서 파일 해시값을 계산하고 있습니다...</span>`;
                try {
                    const cResp = await fetch(`api.php?action=checksum&path=${encodeURIComponent(data.rel_path)}`);
                    const cData = await cResp.json();
                    if (!cData.success) {
                        resArea.innerHTML = `<span style="color:var(--danger);">${escapeHtml(cData.error || '계산 실패')}</span>`;
                        btnChecksum.textContent = '재시도';
                        btnChecksum.disabled = false;
                        return;
                    }
                    btnChecksum.style.display = 'none';
                    resArea.innerHTML = `
                        <div style="display:flex; flex-direction:column; gap:5px;">
                            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                                <code style="word-break:break-all; color:#7dd3fc;">MD5: ${escapeHtml(cData.md5)}</code>
                                <button class="btn-copy-inline" data-copy-hash="${escapeHtml(cData.md5)}">복사</button>
                            </div>
                            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                                <code style="word-break:break-all; color:#cbd5e1;">SHA1: ${escapeHtml(cData.sha1)}</code>
                                <button class="btn-copy-inline" data-copy-hash="${escapeHtml(cData.sha1)}">복사</button>
                            </div>
                            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                                <code style="word-break:break-all; color:#fde047;">SHA256: ${escapeHtml(cData.sha256)}</code>
                                <button class="btn-copy-inline" data-copy-hash="${escapeHtml(cData.sha256)}">복사</button>
                            </div>
                            <div style="margin-top:4px;">
                                <input type="text" id="hash-verify-input" class="form-input" style="padding:5px 8px; font-size:0.78rem;" placeholder="비교할 해시값(MD5/SHA1/SHA256) 붙여넣기...">
                                <div id="hash-verify-status" style="margin-top:4px; font-weight:700;"></div>
                            </div>
                        </div>
                    `;
                    resArea.querySelectorAll('[data-copy-hash]').forEach(b => {
                        b.onclick = () => copyTextToClipboard(b.getAttribute('data-copy-hash'), '해시값이 복사되었습니다.');
                    });
                    const verifyInput = document.getElementById('hash-verify-input');
                    const verifyStatus = document.getElementById('hash-verify-status');
                    if (verifyInput && verifyStatus) {
                        verifyInput.oninput = () => {
                            const val = verifyInput.value.trim().toLowerCase();
                            if (!val) {
                                verifyStatus.textContent = '';
                                return;
                            }
                            if (val === cData.md5.toLowerCase()) {
                                verifyStatus.style.color = '#4ade80';
                                verifyStatus.textContent = 'MD5 해시가 정확히 일치합니다! (무결성 검증 통과)';
                            } else if (val === cData.sha1.toLowerCase()) {
                                verifyStatus.style.color = '#4ade80';
                                verifyStatus.textContent = 'SHA-1 해시가 정확히 일치합니다! (무결성 검증 통과)';
                            } else if (val === cData.sha256.toLowerCase()) {
                                verifyStatus.style.color = '#4ade80';
                                verifyStatus.textContent = 'SHA-256 해시가 정확히 일치합니다! (무결성 검증 통과)';
                            } else {
                                verifyStatus.style.color = 'var(--danger)';
                                verifyStatus.textContent = '입력한 해시값과 일치하지 않습니다.';
                            }
                        };
                    }
                } catch (err) {
                    resArea.innerHTML = `<span style="color:var(--danger);">해시 요청 중 오류 발생</span>`;
                    btnChecksum.disabled = false;
                }
            };
        }
    } catch (e) {
        infoModalBody.innerHTML = `<p style="color:var(--danger);">상세 정보 요청에 실패했습니다.</p>`;
    }
}

function downloadItem(relPath) {
    window.location.href = `api.php?action=download&path=${encodeURIComponent(relPath)}`;
}

// Multi-Item Zero-Residue Streaming STORE ZIP Download (POST + CSRF)
function downloadSelectedItems(paths) {
    const valid = (paths || []).filter(p => p && p.includes('/'));
    if (valid.length === 0) return;
    if (valid.length === 1) {
        const singleFile = currentFiles.find(f => f.rel_path === valid[0]);
        if (singleFile) {
            downloadItem(valid[0]);
            return;
        }
    }
    showToast(`${valid.length}개 항목을 무압축(STORE) ZIP으로 즉시 스트리밍합니다...`);
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = 'api.php?action=download_zip';
    form.style.display = 'none';
    const csrfInput = document.createElement('input');
    csrfInput.type = 'hidden';
    csrfInput.name = '_csrf';
    csrfInput.value = getCsrfToken();
    form.appendChild(csrfInput);
    valid.forEach(p => {
        const inp = document.createElement('input');
        inp.type = 'hidden';
        inp.name = 'items[]';
        inp.value = p;
        form.appendChild(inp);
    });
    document.body.appendChild(form);
    form.submit();
    setTimeout(() => form.remove(), 2000);
}

if (btnDownloadSelected) {
    btnDownloadSelected.onclick = () => {
        if (selectedPaths.size === 0) return;
        downloadSelectedItems(Array.from(selectedPaths));
    };
}

// M3U8 Direct Streaming Playlist Generator for External Media Players (PotPlayer / VLC / nPlayer)
function generateAndDownloadM3uPlaylist(mediaItems, playlistTitle = 'MyCloud_Playlist') {
    if (!mediaItems || mediaItems.length === 0) {
        showToast('재생목록을 생성할 영상/음악 파일이 없습니다.');
        return;
    }
    const sorted = [...mediaItems].sort(naturalCompare);
    const baseUrl = `${window.location.origin}${window.location.pathname.replace(/\/[^/]*$/, '/')}api.php?action=download&inline=1&path=`;
    const lines = ['#EXTM3U'];
    sorted.forEach(item => {
        lines.push(`#EXTINF:-1,${item.name}`);
        lines.push(`${baseUrl}${encodeURIComponent(item.rel_path)}`);
    });
    const blob = new Blob([lines.join('\r\n') + '\r\n'], { type: 'audio/x-mpegurl;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const cleanTitle = (playlistTitle || 'MyCloud_Playlist').replace(/[\\/:\*\?"<>\|]/g, '_');
    a.download = `${cleanTitle}.m3u8`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    showToast(`${sorted.length}개 미디어가 포함된 M3U8 재생목록이 다운로드되었습니다. (팟플레이어/VLC로 열기)`);
}

// -------------------------------------------------------------
// 6. SELECTION (RANGE SELECT + TOTAL SIZE), MOVE/COPY CLIPBOARD & DELETE
// -------------------------------------------------------------
function toggleSelect(path, el, chk) {
    if (selectedPaths.has(path)) {
        selectedPaths.delete(path);
        if (el) el.classList.remove('selected');
        if (chk) chk.checked = false;
    } else {
        selectedPaths.add(path);
        if (el) el.classList.add('selected');
        if (chk) chk.checked = true;
    }
    lastSelectedPath = path;
    selectionAnchorPath = path;
    updateSelectionUI();
}

let selectionAnchorPath = null;
function handleRangeSelect(targetPath) {
    const selectable = renderedVisibleItems.filter(it => !it.is_protected);
    const targetIdx = selectable.findIndex(it => it.rel_path === targetPath);
    if (targetIdx === -1) return;

    const anchor = selectionAnchorPath || lastSelectedPath;
    const anchorIdx = anchor
        ? selectable.findIndex(it => it.rel_path === anchor)
        : -1;

    if (anchorIdx === -1) {
        selectedPaths.add(targetPath);
        selectionAnchorPath = targetPath;
    } else {
        selectedPaths.clear();
        const start = Math.min(anchorIdx, targetIdx);
        const end = Math.max(anchorIdx, targetIdx);
        for (let i = start; i <= end; i++) {
            selectedPaths.add(selectable[i].rel_path);
        }
    }
    lastSelectedPath = targetPath;
    syncDOMSelectionState();
    updateSelectionUI();
}

function syncDOMSelectionState() {
    document.querySelectorAll('.item-card, .list-row').forEach(el => {
        const p = el.getAttribute('data-path');
        const chk = el.querySelector('.item-checkbox');
        if (!p || el.getAttribute('data-protected') === 'true') return;
        const isSel = selectedPaths.has(p);
        el.classList.toggle('selected', isSel);
        if (chk) chk.checked = isSel;
    });
}

function updateSelectionUI() {
    const count = selectedPaths.size;
    selectedCountSpan.textContent = count;
    if (selectedMoveCountSpan) selectedMoveCountSpan.textContent = count;
    if (selectedCopyCountSpan) selectedCopyCountSpan.textContent = count;
    if (selectedDlCountSpan) selectedDlCountSpan.textContent = count;

    btnDeleteSelected.style.display = count > 0 ? 'inline-flex' : 'none';
    if (btnMoveSelected) btnMoveSelected.style.display = count > 0 ? 'inline-flex' : 'none';
    if (btnCopySelected) btnCopySelected.style.display = count > 0 ? 'inline-flex' : 'none';
    if (btnDownloadSelected) btnDownloadSelected.style.display = count > 0 ? 'inline-flex' : 'none';
    if (btnCompressSelected) btnCompressSelected.style.display = count > 0 ? 'inline-flex' : 'none';
    if (btnBatchRename) btnBatchRename.style.display = count >= 2 ? 'inline-flex' : 'none';
    if (btnClearSelection) btnClearSelection.style.display = count > 0 ? 'inline-block' : 'none';

    const mobBar = document.getElementById('mobile-selection-bar');
    const mobCount = document.getElementById('mob-sel-count');
    if (mobBar) {
        mobBar.style.display = count > 0 ? '' : 'none';
        if (mobCount) mobCount.textContent = `${count}개`;
    }
    document.body.classList.toggle('has-mobile-selection-bar', count > 0);

    if (count === 0) {
        statusSelectionInfo.textContent = '선택된 항목 없음';
        return;
    }

    let totalBytes = 0;
    const allMap = new Map();
    currentFiles.forEach(f => allMap.set(f.rel_path, f.size || 0));
    selectedPaths.forEach(p => {
        if (allMap.has(p)) {
            totalBytes += allMap.get(p);
        }
    });

    statusSelectionInfo.textContent = totalBytes > 0
        ? `${count}개 항목 선택됨 (파일 합계: ${formatBytesJS(totalBytes)})`
        : `${count}개 항목 선택됨`;
}

if (btnClearSelection) {
    btnClearSelection.onclick = () => {
        selectedPaths.clear();
        syncDOMSelectionState();
        updateSelectionUI();
    };
}

function toggleSelectAll() {
    const selectable = renderedVisibleItems.filter(item => !item.is_protected);
    if (selectable.length === 0) return;

    const allSelected = selectable.every(item => selectedPaths.has(item.rel_path));
    if (allSelected) {
        selectable.forEach(item => selectedPaths.delete(item.rel_path));
    } else {
        selectable.forEach(item => selectedPaths.add(item.rel_path));
    }

    syncDOMSelectionState();
    const selectAllChk = document.getElementById('select-all-checkbox');
    if (selectAllChk) selectAllChk.checked = !allSelected;

    updateSelectionUI();
}

if (btnToggleSelectAll) {
    btnToggleSelectAll.onclick = toggleSelectAll;
}

function invertSelection() {
    const selectable = renderedVisibleItems.filter(item => !item.is_protected);
    if (selectable.length === 0) return;

    selectable.forEach(item => {
        if (selectedPaths.has(item.rel_path)) {
            selectedPaths.delete(item.rel_path);
        } else {
            selectedPaths.add(item.rel_path);
        }
    });

    syncDOMSelectionState();
    const selectAllChk = document.getElementById('select-all-checkbox');
    if (selectAllChk) {
        selectAllChk.checked = selectable.length > 0 && selectable.every(item => selectedPaths.has(item.rel_path));
    }
    updateSelectionUI();
}

if (btnInvertSelection) {
    btnInvertSelection.onclick = invertSelection;
}

function syncCutPendingDOMState() {
    const cutSet = (clipboardMode === 'move' && moveClipboard.length > 0) ? new Set(moveClipboard) : null;
    document.querySelectorAll('.item-card, .list-row').forEach(el => {
        const p = el.getAttribute('data-path');
        el.classList.toggle('cut-pending', !!(cutSet && p && cutSet.has(p)));
    });
}

// Unified Move (Cut) & Copy Clipboard Workflow
function stageClipboardItems(paths, mode = 'move') {
    const valid = (paths || []).filter(p => p && p.includes('/'));
    if (valid.length === 0) {
        showToast('작업할 수 있는 항목이 없습니다.');
        return;
    }
    moveClipboard = valid;
    clipboardMode = mode;
    updateMoveBannerUI();
    syncCutPendingDOMState();
    const actionWord = (mode === 'copy') ? '복사' : '이동';
    showToast(`${actionWord} 준비됨 (${valid.length}개). 대상 폴더에서 '여기에 붙여넣기(Ctrl+V)'를 누르세요.`);
}

function clearMoveClipboard() {
    moveClipboard = [];
    updateMoveBannerUI();
    syncCutPendingDOMState();
}

function updateMoveBannerUI() {
    if (!moveBanner) return;
    if (moveClipboard.length > 0) {
        moveBanner.style.display = 'flex';
        const isCopy = (clipboardMode === 'copy');
        if (clipboardBadge) {
            clipboardBadge.textContent = isCopy ? '복사 대기' : '이동 대기';
        }
        if (btnPasteMove) {
            btnPasteMove.textContent = isCopy ? '여기에 복사 (Ctrl+V)' : '여기에 이동 (Ctrl+V)';
        }
        const firstItemName = moveClipboard[0].split('/').pop();
        const label = (moveClipboard.length === 1)
            ? `'${firstItemName}' 항목을 원하는 폴더에서 붙여넣으세요.`
            : `'${firstItemName}' 외 ${moveClipboard.length - 1}개 항목 (${moveClipboard.length}개) 대기 중`;
        moveBannerText.textContent = label;
    } else {
        moveBanner.style.display = 'none';
    }
}

async function executeDirectMove(pathsToMove, targetFolderPath) {
    try {
        const formData = new FormData();
        formData.append('path', targetFolderPath);
        pathsToMove.forEach(p => formData.append('items[]', p));
        formData.append('_csrf', getCsrfToken());

        const resp = await fetch('api.php?action=move', {
            method: 'POST',
            headers: { 'X-CSRF-Token': getCsrfToken() },
            body: formData
        });
        const data = await resp.json();
        if (data.success) {
            showToast(`${data.moved}개 항목을 '${targetFolderPath.split('/').pop() || 'shares'}' 폴더로 이동했습니다.`);
            invalidateFolderCache();
            loadFolder(currentPath, false, true);
        } else {
            showToast(`이동 실패: ${data.errors ? data.errors.join(', ') : (data.error || '권한 확인 필요')}`, 4000);
        }
    } catch (e) {
        showToast('이동 요청 중 오류 발생');
    }
}

async function executeDirectCopy(pathsToCopy, targetFolderPath) {
    try {
        showToast('복사 중...');
        const formData = new FormData();
        formData.append('path', targetFolderPath);
        pathsToCopy.forEach(p => formData.append('items[]', p));
        formData.append('_csrf', getCsrfToken());

        const resp = await fetch('api.php?action=copy', {
            method: 'POST',
            headers: { 'X-CSRF-Token': getCsrfToken() },
            body: formData
        });
        const data = await resp.json();
        if (data.success) {
            const msg = data.errors && data.errors.length > 0
                ? `${data.copied}개 복사 완료 (${data.errors[0]})`
                : `${data.copied}개 항목 복사 완료`;
            showToast(msg, 3500);
            invalidateFolderCache();
            loadFolder(currentPath, false, true);
        } else {
            showToast(`복사 실패: ${data.errors ? data.errors.join(', ') : (data.error || '권한 확인 필요')}`, 4000);
        }
    } catch (e) {
        showToast('복사 요청 중 오류 발생');
    }
}

let isPastingItems = false;
async function executePasteMove() {
    if (moveClipboard.length === 0 || isPastingItems) return;
    isPastingItems = true;
    if (btnPasteMove) btnPasteMove.disabled = true;
    try {
        const items = [...moveClipboard];
        const mode = clipboardMode;
        if (mode === 'move') {
            moveClipboard = [];
            updateMoveBannerUI();
        }

        if (mode === 'copy') {
            await executeDirectCopy(items, currentPath);
        } else {
            await executeDirectMove(items, currentPath);
        }
    } finally {
        isPastingItems = false;
        if (btnPasteMove) btnPasteMove.disabled = false;
    }
}

if (btnMoveSelected) {
    btnMoveSelected.onclick = () => {
        if (selectedPaths.size === 0) return;
        stageClipboardItems(Array.from(selectedPaths), 'move');
    };
}
if (btnCopySelected) {
    btnCopySelected.onclick = () => {
        if (selectedPaths.size === 0) return;
        stageClipboardItems(Array.from(selectedPaths), 'copy');
    };
}
if (btnPasteMove) btnPasteMove.onclick = executePasteMove;
if (btnCancelMove) btnCancelMove.onclick = clearMoveClipboard;

// Direct Destination Folder Tree Picker Modal (action=dir_tree)
async function openFolderTreeModal(pathsToAct, mode = 'move') {
    const valid = (pathsToAct || []).filter(p => p && p.includes('/'));
    if (valid.length === 0 || !folderTreeModal || !folderTreeModalBody) return;

    const actionWord = (mode === 'copy') ? '복사할' : '이동할';
    if (folderTreeModalTitle) {
        folderTreeModalTitle.textContent = `${valid.length}개 항목을 ${actionWord} 대상 폴더 선택`;
    }
    folderTreeModalBody.innerHTML = `
        <div class="loading-state" style="padding: 25px 0;">
            <div class="spinner"></div>
            <p>전체 폴더 트리를 불러오는 중...</p>
        </div>
    `;
    folderTreeModal.classList.add('active');

    try {
        const resp = await fetch('api.php?action=dir_tree');
        const data = await resp.json();
        const treeList = data.folders || data.tree;
        if (!data.success || !treeList) {
            folderTreeModalBody.innerHTML = `<p style="color:var(--danger);">폴더 목록을 불러오지 못했습니다.</p>`;
            return;
        }

        const listEl = document.createElement('div');
        listEl.className = 'folder-tree-list';

        treeList.forEach(node => {
            const row = document.createElement('div');
            row.className = 'folder-tree-item';
            const indentPx = Math.max(0, (node.depth || 1) - 1) * 18;
            const isCurrent = (node.rel_path === currentPath);
            const cleanNodeName = String(node.name || '');
            row.innerHTML = `
                <span style="padding-left:${indentPx}px; display:flex; align-items:center; gap:7px;">
                    <span style="color:var(--accent); display:inline-flex;">${SVG_ACTION_ICONS.folderSm}</span>
                    <strong style="${isCurrent ? 'color:var(--accent);' : ''}">${escapeHtml(cleanNodeName)}</strong>
                    <span style="font-size:0.75rem; color:var(--text-muted);">${node.rel_path ? `(${escapeHtml(node.rel_path)})` : ''}</span>
                </span>
                <span class="btn btn-secondary btn-small">${mode === 'copy' ? '여기로 복사' : '여기로 이동'}</span>
            `;
            row.onclick = async () => {
                folderTreeModal.classList.remove('active');
                if (moveClipboard.length > 0) {
                    moveClipboard = [];
                    updateMoveBannerUI();
                }
                if (mode === 'copy') {
                    await executeDirectCopy(valid, node.rel_path);
                } else {
                    await executeDirectMove(valid, node.rel_path);
                }
            };
            listEl.appendChild(row);
        });

        folderTreeModalBody.innerHTML = '';
        folderTreeModalBody.appendChild(listEl);
    } catch (e) {
        folderTreeModalBody.innerHTML = `<p style="color:var(--danger);">폴더 트리 조회 중 오류가 발생했습니다.</p>`;
    }
}

if (btnPickDestFolder) {
    btnPickDestFolder.onclick = () => {
        if (moveClipboard.length === 0) return;
        openFolderTreeModal([...moveClipboard], clipboardMode);
    };
}

btnDeleteSelected.onclick = () => {
    if (selectedPaths.size === 0) return;
    if (!confirm(`선택한 ${selectedPaths.size}개 항목을 휴지통으로 이동하시겠습니까?\n(하단 '휴지통'에서 언제든 복원할 수 있습니다.)`)) return;
    executeDelete(Array.from(selectedPaths));
};

function confirmDeleteSingle(item) {
    if (item.is_protected) {
        showToast('최상위 공유 폴더는 삭제할 수 없습니다.');
        return;
    }
    if (!confirm(`'${item.name}' 항목을 휴지통으로 이동하시겠습니까?\n(하단 '휴지통'에서 복원 가능)`)) return;
    executeDelete([item.rel_path]);
}

let isDeletingItems = false;
async function executeDelete(paths) {
    if (isDeletingItems || !paths || paths.length === 0) return;
    isDeletingItems = true;
    try {
        const formData = new FormData();
        paths.forEach(p => formData.append('items[]', p));
        formData.append('_csrf', getCsrfToken());

        const data = await apiFetch('api.php?action=delete', {
            method: 'POST',
            headers: { 'X-CSRF-Token': getCsrfToken() },
            body: formData
        });

        if (data.success) {
            if (data.trashed && Array.isArray(data.trash_items) && data.trash_items.length > 0 && typeof pushUndoAction === 'function') {
                pushUndoAction({ type: 'trash', items: data.trash_items });
                showToast(`${data.deleted}개 항목을 휴지통으로 이동했습니다.`, 5200, '실행 취소', () => performLastUndo());
            } else {
                showToast(data.trashed
                    ? `${data.deleted}개 항목을 휴지통으로 이동했습니다. (복원 가능)`
                    : `${data.deleted}개 항목 삭제 완료`);
            }
            moveClipboard = moveClipboard.filter(p => !paths.includes(p));
            updateMoveBannerUI();
            invalidateFolderCache();
            loadFolder(currentPath, false, true);
        } else {
            showToast(`삭제 실패: ${data.errors ? data.errors.join(', ') : (data.error || '권한 확인 필요')}`);
        }
    } catch (e) {
        showToast('삭제 요청 중 오류 발생');
    } finally {
        isDeletingItems = false;
    }
}

// -------------------------------------------------------------
// 7. CUSTOM RIGHT-CLICK CONTEXT MENU
// -------------------------------------------------------------
function hideContextMenu() {
    if (contextMenu) {
        contextMenu.classList.remove('active');
        contextMenu.innerHTML = '';
    }
}

function positionContextMenu(x, y) {
    contextMenu.classList.add('active');
    const rect = contextMenu.getBoundingClientRect();
    let left = x;
    let top = y;
    if (left + rect.width > window.innerWidth - 10) {
        left = window.innerWidth - rect.width - 10;
    }
    if (top + rect.height > window.innerHeight - 10) {
        top = window.innerHeight - rect.height - 10;
    }
    contextMenu.style.left = `${Math.max(8, left)}px`;
    contextMenu.style.top = `${Math.max(8, top)}px`;
}

const SVG_CTX_ICONS = {
    folder: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>`,
    star: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>`,
    starFilled: `<svg width="15" height="15" viewBox="0 0 24 24" fill="#f59e0b" stroke="#f59e0b" stroke-width="1"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>`,
    play: `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>`,
    image: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>`,
    audio: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg>`,
    edit: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>`,
    archive: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8v13H3V8"></path><rect x="1" y="3" width="22" height="5" rx="1"></rect><line x1="10" y1="12" x2="14" y2="12"></line></svg>`,
    pdf: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>`,
    location: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>`,
    download: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>`,
    link: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>`,
    playlist: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line></svg>`,
    info: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>`,
    copy: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>`,
    duplicate: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>`,
    cut: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"></circle><circle cx="6" cy="18" r="3"></circle><line x1="20" y1="4" x2="8.12" y2="15.88"></line><line x1="14.47" y1="14.48" x2="20" y2="20"></line><line x1="8.12" y1="8.12" x2="12" y2="12"></line></svg>`,
    folderTree: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path><path d="M12 11v6"></path><path d="M9 14h6"></path></svg>`,
    compress: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8v13H3V8"></path><rect x="1" y="3" width="22" height="5" rx="1"></rect><line x1="10" y1="12" x2="14" y2="12"></line></svg>`,
    rename: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>`,
    delete: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>`,
    paste: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"></path><rect x="8" y="2" width="8" height="4" rx="1" ry="1"></rect></svg>`,
    cancel: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`,
    newFolder: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path><line x1="12" y1="11" x2="12" y2="17"></line><line x1="9" y1="14" x2="15" y2="14"></line></svg>`,
    newFile: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="12" y1="11" x2="12" y2="17"></line><line x1="9" y1="14" x2="15" y2="14"></line></svg>`,
    refresh: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>`,
    select: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 11 12 14 22 4"></polyline><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path></svg>`
};
function addContextMenuItem(iconSvg, label, shortcut, onClick, isDanger = false) {
    const el = document.createElement('div');
    el.className = 'ctx-item' + (isDanger ? ' ctx-danger' : '');
    el.innerHTML = `
        <span class="ctx-item-left">
            ${iconSvg ? `<span class="ctx-icon">${iconSvg}</span>` : ''}
            <span>${escapeHtml(label)}</span>
        </span>
        ${shortcut ? `<span class="ctx-shortcut">${escapeHtml(shortcut)}</span>` : ''}
    `;
    el.onclick = (e) => {
        e.stopPropagation();
        hideContextMenu();
        onClick();
    };
    contextMenu.appendChild(el);
}

function addContextDivider() {
    const div = document.createElement('div');
    div.className = 'ctx-divider';
    contextMenu.appendChild(div);
}

function openItemContextMenu(e, item) {
    e.preventDefault();
    e.stopPropagation();
    contextMenu.innerHTML = '';

    const ext = item.ext ? item.ext.toLowerCase() : '';
    if (item.is_dir) {
        addContextMenuItem(SVG_CTX_ICONS.folder, '폴더 열기', 'Enter', () => loadFolder(item.rel_path));
        const isFav = favoriteFolders.includes(item.rel_path);
        addContextMenuItem(isFav ? SVG_CTX_ICONS.starFilled : SVG_CTX_ICONS.star, isFav ? '즐겨찾기 해제' : '즐겨찾기에 고정', '', () => {
            if (isFav) {
                favoriteFolders = favoriteFolders.filter(p => p !== item.rel_path);
                showToast('즐겨찾기에서 해제되었습니다.');
            } else {
                favoriteFolders.push(item.rel_path);
                showToast('즐겨찾기에 추가되었습니다.');
            }
            saveFavorites();
        });
    } else if (VIDEO_EXTS.includes(ext)) {
        addContextMenuItem(SVG_CTX_ICONS.play, 'MyCloud Player로 재생', '', () => handleItemClick(item));
    } else if (IMAGE_EXTS.includes(ext)) {
        addContextMenuItem(SVG_CTX_ICONS.image, '이미지 미리보기', '', () => openImagePreview(item));
    } else if (AUDIO_EXTS.includes(ext)) {
        addContextMenuItem(SVG_CTX_ICONS.audio, '오디오 미리듣기', '', () => openAudioPreview(item));
    } else if (TEXT_EXTS.includes(ext)) {
        addContextMenuItem(SVG_CTX_ICONS.edit, '텍스트 편집', '', () => openTextEditor(item));
    } else if (ARCHIVE_PREVIEW_EXTS.includes(ext)) {
        addContextMenuItem(SVG_CTX_ICONS.archive, '압축 내부 목록 및 압축 풀기', '', () => openArchivePreview(item));
    } else if (ext === 'pdf') {
        addContextMenuItem(SVG_CTX_ICONS.pdf, 'PDF 새 탭에서 열기', '', () => handleItemClick(item));
    }

    if (isDeepSearchMode && item.parent_rel !== undefined) {
        addContextMenuItem(SVG_CTX_ICONS.location, '파일이 있는 소속 폴더 열기', '', () => loadFolder(item.parent_rel || ''));
    }

    if (!item.is_dir) {
        addContextMenuItem(SVG_CTX_ICONS.download, '다운로드', '', () => downloadItem(item.rel_path));
        if (VIDEO_EXTS.includes(ext) || AUDIO_EXTS.includes(ext)) {
            addContextMenuItem(SVG_CTX_ICONS.link, '스트리밍 직링크 복사 (외부 플레이어용)', '', () => {
                const streamUrl = `${window.location.origin}${window.location.pathname.replace(/\/[^/]*$/, '/')}api.php?action=download&inline=1&path=${encodeURIComponent(item.rel_path)}`;
                copyTextToClipboard(streamUrl, '스트리밍 URL이 복사되었습니다. (팟플레이어/VLC에서 Ctrl+U로 열기)');
            });
            addContextMenuItem(SVG_CTX_ICONS.playlist, '폴더 내 미디어 M3U8 연속재생목록 받기', '', () => {
                const mediaList = currentFiles.filter(f => {
                    const e2 = (f.ext || '').toLowerCase();
                    return VIDEO_EXTS.includes(e2) || AUDIO_EXTS.includes(e2);
                });
                const folderName = currentPath ? currentPath.split('/').pop() : 'shares';
                generateAndDownloadM3uPlaylist(mediaList, folderName);
            });
        }
    } else if (!item.is_protected) {
        addContextMenuItem(SVG_CTX_ICONS.download, '폴더 통째로 ZIP 스트리밍 다운로드', '', () => downloadSelectedItems([item.rel_path]));
    }

    if (selectedPaths.size >= 2) {
        addContextMenuItem(SVG_CTX_ICONS.download, `선택된 ${selectedPaths.size}개 항목 일괄 ZIP 다운로드`, '', () => downloadSelectedItems(Array.from(selectedPaths)));
    }

    addContextMenuItem(SVG_CTX_ICONS.info, '상세 속성 및 용량 확인', 'Alt+Enter', () => openItemInfoModal(item));

    if (!item.is_protected) {
        addContextDivider();
        const actionTargets = (selectedPaths.size > 1 && selectedPaths.has(item.rel_path))
            ? Array.from(selectedPaths)
            : [item.rel_path];
        addContextMenuItem(SVG_CTX_ICONS.copy, '복사', 'Ctrl+C', () => stageClipboardItems(actionTargets, 'copy'));
        addContextMenuItem(SVG_CTX_ICONS.duplicate, '여기에 복제 (복사본 생성)', '', () => executeDirectCopy([item.rel_path], currentPath));
        addContextMenuItem(SVG_CTX_ICONS.cut, '이동 (잘라내기)', 'Ctrl+X', () => stageClipboardItems(actionTargets, 'move'));
        addContextMenuItem(SVG_CTX_ICONS.folderTree, '폴더 지정 바로 이동...', '', () => openFolderTreeModal(actionTargets, 'move'));
        addContextMenuItem(SVG_CTX_ICONS.folderTree, '폴더 지정 바로 복사...', '', () => openFolderTreeModal(actionTargets, 'copy'));
        addContextMenuItem(SVG_CTX_ICONS.compress, 'ZIP으로 압축 생성', '', () => {
            promptCompressSelected(actionTargets);
        });
        addContextMenuItem(SVG_CTX_ICONS.rename, '이름 변경', 'F2', () => promptRename(item));
        if (!item.is_dir && VIDEO_EXTS.includes((item.ext || '').toLowerCase()) && (!item.sub_exts || item.sub_exts.length === 0)) {
            const subCandidates = currentFiles.filter(f => ['smi', 'sami', 'srt', 'ass', 'ssa', 'vtt'].includes((f.ext || '').toLowerCase()));
            if (subCandidates.length > 0) {
                addContextMenuItem(SVG_CTX_ICONS.rename, '자막 파일명 자동 일치...', '', () => promptAutoMatchSubtitle(item, subCandidates));
            }
        }
        if (selectedPaths.size >= 2) {
            addContextMenuItem(SVG_CTX_ICONS.rename, `선택된 ${selectedPaths.size}개 항목 일괄 이름변경`, '', openBatchRenameModal);
        }
        addContextDivider();
        addContextMenuItem(SVG_CTX_ICONS.delete, '휴지통으로 이동', 'Del', () => confirmDeleteSingle(item), true);
    }

    positionContextMenu(e.clientX, e.clientY);
}

dropZone.addEventListener('contextmenu', (e) => {
    if (e.target.closest('.item-card, .list-row')) return;
    e.preventDefault();
    contextMenu.innerHTML = '';

    if (moveClipboard.length > 0) {
        const actionName = (clipboardMode === 'copy') ? '여기에 복사 붙여넣기' : '여기에 이동';
        addContextMenuItem(SVG_CTX_ICONS.paste, `${actionName} (${moveClipboard.length}개)`, 'Ctrl+V', executePasteMove);
        addContextMenuItem(SVG_CTX_ICONS.cancel, '대기 취소', '', clearMoveClipboard);
        addContextDivider();
    }

    addContextMenuItem(SVG_CTX_ICONS.newFolder, '새 폴더 만들기', '', () => btnNewFolder.click());
    addContextMenuItem(SVG_CTX_ICONS.newFile, '새 텍스트 문서', '', () => btnNewFile && btnNewFile.click());
    const folderMedia = currentFiles.filter(f => {
        const e2 = (f.ext || '').toLowerCase();
        return VIDEO_EXTS.includes(e2) || AUDIO_EXTS.includes(e2);
    });
    if (folderMedia.length > 0) {
        addContextMenuItem(SVG_CTX_ICONS.playlist, `현재 폴더 미디어 M3U8 재생목록 받기 (${folderMedia.length}개)`, '', () => {
            const folderName = currentPath ? currentPath.split('/').pop() : 'shares';
            generateAndDownloadM3uPlaylist(folderMedia, folderName);
        });
    }
    addContextDivider();
    addContextMenuItem(SVG_CTX_ICONS.select, '전체 선택 / 해제', 'Ctrl+A', toggleSelectAll);
    addContextMenuItem(SVG_CTX_ICONS.select, '선택 영역 반전', 'Ctrl+I', invertSelection);
    addContextMenuItem(SVG_CTX_ICONS.refresh, '새로고침', '', () => loadFolder(currentPath, false, true));

    positionContextMenu(e.clientX, e.clientY);
});

window.addEventListener('click', () => hideContextMenu());
window.addEventListener('scroll', () => hideContextMenu(), true);

// -------------------------------------------------------------
// 8. PROMPT MODAL (NEW FOLDER / NEW FILE / RENAME)
// -------------------------------------------------------------
function showPrompt(title, defaultValue, callback) {
    promptTitle.textContent = title;
    promptInput.value = defaultValue;
    activePromptCallback = callback;
    promptModal.classList.add('active');
    setTimeout(() => {
        promptInput.focus();
        const dotIdx = defaultValue.lastIndexOf('.');
        if (dotIdx > 0) {
            promptInput.setSelectionRange(0, dotIdx);
        } else {
            promptInput.select();
        }
    }, 80);
}

promptConfirm.onclick = () => {
    let val = promptInput.value.trim();
    if (!val) return;
    val = val.normalize('NFC');
    if (/[\\/:\*\?"<>\|]/.test(val)) {
        showToast('파일/폴더 이름에 금지 문자(\\ / : * ? " < > |)를 사용할 수 없습니다.');
        return;
    }
    if (val.startsWith('.')) {
        showToast('이름은 점(.)으로 시작할 수 없습니다.');
        return;
    }
    if (val.endsWith('.') || val.endsWith(' ')) {
        showToast('이름의 마지막에는 점(.)이나 공백을 둘 수 없습니다.');
        return;
    }
    promptModal.classList.remove('active');
    const cb = activePromptCallback;
    activePromptCallback = null;
    if (cb) cb(val);
};

promptCancel.onclick = () => {
    promptModal.classList.remove('active');
};

promptInput.onkeydown = (e) => {
    if (e.key === 'Enter') promptConfirm.click();
    if (e.key === 'Escape') promptCancel.click();
};

btnNewFolder.onclick = () => {
    showPrompt('새 폴더 생성', '새 폴더', async (name) => {
        try {
            const formData = new FormData();
            formData.append('path', currentPath);
            formData.append('name', name);
            formData.append('_csrf', getCsrfToken());

            const resp = await fetch('api.php?action=create_folder', {
                method: 'POST',
                headers: { 'X-CSRF-Token': getCsrfToken() },
                body: formData
            });
            const data = await resp.json();
            if (data.success) {
                showToast('새 폴더가 생성되었습니다.');
                invalidateFolderCache();
                loadFolder(currentPath, false, true);
            } else {
                showToast(`${data.error}`);
            }
        } catch (e) {
            showToast('폴더 생성 실패');
        }
    });
};

if (btnNewFile) {
    btnNewFile.onclick = () => {
        showPrompt('새 텍스트 문서 생성', '새 문서.txt', async (name) => {
            try {
                const formData = new FormData();
                formData.append('path', currentPath);
                formData.append('name', name);
                formData.append('_csrf', getCsrfToken());

                const resp = await fetch('api.php?action=create_file', {
                    method: 'POST',
                    headers: { 'X-CSRF-Token': getCsrfToken() },
                    body: formData
                });
                const data = await resp.json();
                if (data.success) {
                    showToast('새 문서가 생성되었습니다.');
                    invalidateFolderCache();
                    await loadFolder(currentPath, false, true);
                    openTextEditor({ name: data.name, rel_path: data.rel_path, ext: data.ext });
                } else {
                    showToast(`${data.error}`);
                }
            } catch (e) {
                showToast('파일 생성 실패');
            }
        });
    };
}

function promptRename(item) {
    if (item.is_protected) {
        showToast('기본 공유 폴더는 이름을 변경할 수 없습니다.');
        return;
    }
    showPrompt('이름 변경', item.name, async (newName) => {
        if (newName === item.name) return;
        try {
            const formData = new FormData();
            formData.append('path', item.rel_path);
            formData.append('new_name', newName);
            formData.append('_csrf', getCsrfToken());

            const resp = await fetch('api.php?action=rename', {
                method: 'POST',
                headers: { 'X-CSRF-Token': getCsrfToken() },
                body: formData
            });
            const data = await resp.json();
            if (data.success) {
                showToast('이름이 변경되었습니다.');
                invalidateFolderCache();
                loadFolder(currentPath, false, true);
            } else {
                showToast(`${data.error}`);
            }
        } catch (e) {
            showToast('이름 변경 실패');
        }
    });
}

// -------------------------------------------------------------
// 9. FILE & DIRECTORY DRAG-AND-DROP UPLOAD WITH SPEED, ETA & CANCEL
// -------------------------------------------------------------
fileUploadInput.onchange = (e) => {
    if (e.target.files.length > 0) {
        const items = Array.from(e.target.files).map(f => ({ file: f, relDir: '' }));
        uploadFileEntries(items);
    }
};

if (folderUploadInput) {
    folderUploadInput.onchange = (e) => {
        if (e.target.files.length > 0) {
            const items = Array.from(e.target.files).map(f => {
                const rel = (f.webkitRelativePath || '').replace(/\\/g, '/');
                const parts = rel.split('/');
                parts.pop();
                return { file: f, relDir: parts.join('/') };
            });
            uploadFileEntries(items);
        }
    };
}

function isExternalFileDrag(e) {
    if (internalDraggedPaths.length > 0) return false;
    if (!e.dataTransfer || !e.dataTransfer.types) return false;
    return Array.from(e.dataTransfer.types).includes('Files');
}

let dragCounter = 0;
window.addEventListener('dragenter', (e) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    dragCounter++;
    dragOverlay.classList.add('active');
});

window.addEventListener('dragover', (e) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
});

window.addEventListener('dragleave', (e) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    dragCounter--;
    if (dragCounter <= 0) {
        dragCounter = 0;
        dragOverlay.classList.remove('active');
    }
});

async function scanEntryRecursive(entry, parentRelDir = '') {
    if (!entry) return [];
    if (entry.isFile) {
        return new Promise((resolve) => {
            entry.file((f) => resolve([{ file: f, relDir: parentRelDir }]), () => resolve([]));
        });
    }
    if (entry.isDirectory) {
        const nextRelDir = parentRelDir ? `${parentRelDir}/${entry.name}` : entry.name;
        const reader = entry.createReader();
        const allEntries = [];
        const readBatch = () => new Promise((resolve) => {
            reader.readEntries((entries) => {
                if (!entries || entries.length === 0) {
                    resolve();
                } else {
                    allEntries.push(...entries);
                    readBatch().then(resolve);
                }
            }, () => resolve());
        });
        await readBatch();
        const results = [];
        for (const child of allEntries) {
            const sub = await scanEntryRecursive(child, nextRelDir);
            results.push(...sub);
        }
        return results;
    }
    return [];
}

window.addEventListener('drop', async (e) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    dragCounter = 0;
    dragOverlay.classList.remove('active');

    if (e.dataTransfer.items && e.dataTransfer.items.length > 0 && e.dataTransfer.items[0].webkitGetAsEntry) {
        const rawEntries = [];
        for (let i = 0; i < e.dataTransfer.items.length; i++) {
            const entry = e.dataTransfer.items[i].webkitGetAsEntry();
            if (entry) rawEntries.push(entry);
        }
        const collected = [];
        for (const entry of rawEntries) {
            const sub = await scanEntryRecursive(entry, '');
            collected.push(...sub);
        }
        if (collected.length > 0) {
            uploadFileEntries(collected);
            return;
        }
    }

    if (e.dataTransfer && e.dataTransfer.files.length > 0) {
        const items = Array.from(e.dataTransfer.files).map(f => ({ file: f, relDir: '' }));
        uploadFileEntries(items);
    }
});

if (btnCancelUpload) {
    btnCancelUpload.onclick = () => {
        uploadCancelled = true;
        if (activeUploadXhr) {
            activeUploadXhr.abort();
        }
    };
}

const CHUNK_UPLOAD_THRESHOLD = 8 * 1024 * 1024; // 8MB

function generateUploadId() {
    const arr = new Uint8Array(12);
    if (window.crypto && window.crypto.getRandomValues) {
        window.crypto.getRandomValues(arr);
    } else {
        for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
    }
    return Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
}

async function abortChunkedUploadSession(uploadId, targetPath, relDir) {
    try {
        const fd = new FormData();
        fd.append('path', targetPath);
        if (relDir) fd.append('rel_dir', relDir.normalize('NFC'));
        fd.append('upload_id', uploadId);
        fd.append('_csrf', getCsrfToken());
        await fetch('api.php?action=upload_chunk_abort', {
            method: 'POST',
            headers: { 'X-CSRF-Token': getCsrfToken() },
            body: fd
        });
    } catch (e) {}
}

let activeChunkUploadSession = null;
window.addEventListener('beforeunload', () => {
    if (activeChunkUploadSession && navigator.sendBeacon) {
        try {
            const fd = new FormData();
            fd.append('path', activeChunkUploadSession.targetPath);
            if (activeChunkUploadSession.relDir) fd.append('rel_dir', activeChunkUploadSession.relDir);
            fd.append('upload_id', activeChunkUploadSession.uploadId);
            fd.append('_csrf', getCsrfToken());
            navigator.sendBeacon('api.php?action=upload_chunk_abort', fd);
        } catch (e) {}
    }
});

function getUploadConflictPolicy() {
    const sel = document.getElementById('upload-conflict-policy');
    return sel ? sel.value : 'rename';
}

function getChunkResumeKey(file, targetPath, relDir) {
    return `mycloud_chunk_${targetPath}/${relDir || ''}/${file.name}_${file.size}_${file.lastModified}`;
}

async function uploadSingleFileChunked(file, targetPath, relDir, index, total) {
    const cleanName = file.name.normalize('NFC');
    const chunkSize = CHUNK_UPLOAD_THRESHOLD;
    const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));
    const resumeKey = getChunkResumeKey(file, targetPath, relDir);
    let uploadId = safeGetItem(resumeKey, '') || generateUploadId();
    let startChunk = 0;

    // Check server for existing resumable upload session
    if (safeGetItem(resumeKey, '')) {
        try {
            const st = await apiFetch(`api.php?action=upload_chunk_status&upload_id=${encodeURIComponent(uploadId)}`);
            if (st && st.success && st.exists && st.next_chunk > 0 && st.next_chunk < totalChunks) {
                startChunk = st.next_chunk;
                showToast(`'${cleanName}' 이전 업로드 이어받기 (${startChunk}/${totalChunks} 청크부터)`);
            } else {
                uploadId = generateUploadId();
            }
        } catch (e) {
            uploadId = generateUploadId();
        }
    }
    safeSetItem(resumeKey, uploadId);
    activeChunkUploadSession = { uploadId, targetPath, relDir };

    const startTime = Date.now();
    const prefixDir = relDir ? `${relDir}/` : '';
    const conflictPolicy = getUploadConflictPolicy();

    for (let ci = startChunk; ci < totalChunks; ci++) {
        if (uploadCancelled) {
            activeChunkUploadSession = null;
            try { localStorage.removeItem(resumeKey); } catch (e) {}
            await abortChunkedUploadSession(uploadId, targetPath, relDir);
            return { success: false, aborted: true, name: cleanName, error: '사용자 취소' };
        }
        const startByte = ci * chunkSize;
        const endByte = Math.min(file.size, startByte + chunkSize);
        const blob = file.slice(startByte, endByte);

        let lastErr = '업로드 실패';
        let chunkOk = false;
        for (let attempt = 1; attempt <= 3; attempt++) {
            if (uploadCancelled) break;
            const res = await new Promise((resolve) => {
                const xhr = new XMLHttpRequest();
                activeUploadXhr = xhr;
                xhr.timeout = 60000;
                const fd = new FormData();
                fd.append('path', targetPath);
                if (relDir) fd.append('rel_dir', relDir.normalize('NFC'));
                fd.append('upload_id', uploadId);
                fd.append('filename', cleanName);
                fd.append('chunk_index', String(ci));
                fd.append('total_chunks', String(totalChunks));
                fd.append('total_size', String(file.size));
                fd.append('conflict', conflictPolicy);
                fd.append('chunk', blob, 'chunk.bin');
                fd.append('_csrf', getCsrfToken());

                xhr.open('POST', 'api.php?action=upload_chunk', true);
                xhr.setRequestHeader('X-CSRF-Token', getCsrfToken());

                xhr.upload.onprogress = (e) => {
                    if (e.lengthComputable && uploadBanner) {
                        const loadedTotal = startByte + e.loaded;
                        const percent = file.size > 0 ? Math.min(99, Math.round((loadedTotal / file.size) * 100)) : 100;
                        const elapsedSec = Math.max(0.2, (Date.now() - startTime) / 1000);
                        const bps = Math.max(0, (loadedTotal - startChunk * chunkSize)) / elapsedSec;
                        const remainSec = bps > 0 ? Math.ceil((file.size - loadedTotal) / bps) : 0;
                        uploadBanner.style.display = 'block';
                        uploadBannerTitle.textContent = `[${index}/${total}] '${prefixDir}${cleanName}' (청크 ${ci + 1}/${totalChunks})`;
                        if (uploadBannerSpeed) {
                            uploadBannerSpeed.textContent = `${formatBytesJS(bps)}/s · 약 ${remainSec}초 남음`;
                        }
                        uploadBannerPercent.textContent = `${percent}%`;
                        uploadProgressFill.style.width = `${percent}%`;
                    }
                };
                xhr.onload = () => {
                    activeUploadXhr = null;
                    let data = null;
                    try { data = JSON.parse(xhr.responseText); } catch (err) {}
                    if (xhr.status >= 200 && xhr.status < 300 && data && data.success) {
                        resolve({ ok: true });
                    } else {
                        resolve({ ok: false, error: (data && data.error) || `HTTP ${xhr.status}` });
                    }
                };
                xhr.onabort = () => { activeUploadXhr = null; resolve({ ok: false, aborted: true, error: '사용자 취소' }); };
                xhr.onerror = () => { activeUploadXhr = null; resolve({ ok: false, error: '네트워크 오류' }); };
                xhr.ontimeout = () => { activeUploadXhr = null; resolve({ ok: false, error: '응답 시간 초과 (재시도)' }); };
                xhr.send(fd);
            });

            if (res.aborted || uploadCancelled) {
                activeChunkUploadSession = null;
                try { localStorage.removeItem(resumeKey); } catch (e) {}
                await abortChunkedUploadSession(uploadId, targetPath, relDir);
                return { success: false, aborted: true, name: cleanName, error: '사용자 취소' };
            }
            if (res.ok) {
                chunkOk = true;
                break;
            }
            lastErr = res.error;
            if (attempt < 3) {
                await new Promise(r => setTimeout(r, 800 * attempt));
            }
        }
        if (!chunkOk) {
            activeChunkUploadSession = null;
            return { success: false, name: cleanName, error: `${lastErr} (청크 ${ci + 1}/${totalChunks}, 재선택 시 이어받기 가능)` };
        }
    }
    activeChunkUploadSession = null;
    try { localStorage.removeItem(resumeKey); } catch (e) {}
    if (uploadBanner) {
        uploadBannerPercent.textContent = '100%';
        uploadProgressFill.style.width = '100%';
    }
    return { success: true, name: cleanName };
}

function uploadSingleFileWithProgress(file, targetPath, relDir, index, total) {
    if (file && file.size > CHUNK_UPLOAD_THRESHOLD) {
        return uploadSingleFileChunked(file, targetPath, relDir, index, total);
    }
    return new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        activeUploadXhr = xhr;
        xhr.timeout = 60000;
        const formData = new FormData();
        const cleanName = file.name.normalize('NFC');
        formData.append('path', targetPath);
        if (relDir) formData.append('rel_dir', relDir.normalize('NFC'));
        formData.append('conflict', getUploadConflictPolicy());
        formData.append('file', file, cleanName);
        formData.append('_csrf', getCsrfToken());

        const startTime = Date.now();
        xhr.open('POST', 'api.php?action=upload', true);
        xhr.setRequestHeader('X-CSRF-Token', getCsrfToken());

        xhr.upload.onprogress = (e) => {
            if (e.lengthComputable) {
                const percent = e.total > 0 ? Math.round((e.loaded / e.total) * 100) : 100;
                const elapsedSec = Math.max(0.2, (Date.now() - startTime) / 1000);
                const bps = e.loaded / elapsedSec;
                const remainSec = bps > 0 ? Math.ceil((e.total - e.loaded) / bps) : 0;

                if (uploadBanner) {
                    uploadBanner.style.display = 'block';
                    const prefixDir = relDir ? `${relDir}/` : '';
                    uploadBannerTitle.textContent = `[${index}/${total}] '${prefixDir}${cleanName}'`;
                    if (uploadBannerSpeed) {
                        uploadBannerSpeed.textContent = `${formatBytesJS(bps)}/s · 약 ${remainSec}초 남음`;
                    }
                    uploadBannerPercent.textContent = `${percent}%`;
                    uploadProgressFill.style.width = `${percent}%`;
                }
            }
        };

        xhr.onload = () => {
            activeUploadXhr = null;
            let data = null;
            try {
                data = JSON.parse(xhr.responseText);
            } catch (err) {
                data = { success: false, error: `서버 응답 오류 (HTTP ${xhr.status})` };
            }
            if (xhr.status >= 200 && xhr.status < 300 && data.success) {
                resolve({ success: true, name: cleanName });
            } else {
                resolve({ success: false, name: cleanName, error: data.error || `HTTP ${xhr.status}` });
            }
        };

        xhr.onabort = () => {
            activeUploadXhr = null;
            resolve({ success: false, aborted: true, name: cleanName, error: '사용자 취소' });
        };

        xhr.onerror = () => {
            activeUploadXhr = null;
            resolve({ success: false, name: cleanName, error: '네트워크 연결 실패' });
        };

        xhr.ontimeout = () => {
            activeUploadXhr = null;
            resolve({ success: false, name: cleanName, error: '업로드 응답 시간 초과 (60초)' });
        };

        xhr.send(formData);
    });
}

async function uploadFileEntries(entries) {
    if (!entries || entries.length === 0) return;

    // Pre-upload client-side disk free space check
    if (lastKnownDiskFree > 0) {
        const totalUploadBytes = entries.reduce((acc, e) => acc + ((e.file && e.file.size) || 0), 0);
        if (totalUploadBytes > lastKnownDiskFree) {
            showToast(`디스크 여유 공간 부족: 업로드 합계(${formatBytesJS(totalUploadBytes)})가 여유 공간(${formatBytesJS(lastKnownDiskFree)})을 초과합니다.`, 5000);
            fileUploadInput.value = '';
            if (folderUploadInput) folderUploadInput.value = '';
            return;
        }
    }

    uploadCancelled = false;
    const targetUploadPath = currentPath;
    let successCount = 0;
    let failCount = 0;
    const errors = [];

    if (uploadBanner) {
        uploadBanner.style.display = 'block';
        uploadBannerTitle.textContent = `[1/${entries.length}] 업로드 준비 중...`;
        if (uploadBannerSpeed) uploadBannerSpeed.textContent = '';
        uploadBannerPercent.textContent = '0%';
        uploadProgressFill.style.width = '0%';
    }

    for (let i = 0; i < entries.length; i++) {
        if (uploadCancelled) break;
        const { file, relDir } = entries[i];
        const res = await uploadSingleFileWithProgress(file, targetUploadPath, relDir, i + 1, entries.length);
        if (res.aborted || uploadCancelled) {
            break;
        }
        if (res.success) {
            successCount++;
        } else {
            failCount++;
            errors.push(`${res.name}: ${res.error}`);
        }
    }

    if (uploadBanner) {
        uploadBanner.style.display = 'none';
    }

    if (uploadCancelled) {
        showToast(`업로드가 중단되었습니다. (${successCount}개 완료)`, 3500);
    } else if (failCount === 0) {
        showToast(`${successCount}개 파일 업로드 완료!`, 3000);
    } else if (successCount === 0) {
        showToast(`업로드 실패 (${failCount}개): ${errors[0]}`, 4000);
        alert(`업로드 실패 목록:\n\n${errors.join('\n')}`);
    } else {
        showToast(`완료 ${successCount}개 / 실패 ${failCount}개`, 3500);
        alert(`일부 파일 업로드 실패 (${failCount}개):\n\n${errors.join('\n')}`);
    }

    fileUploadInput.value = '';
    if (folderUploadInput) folderUploadInput.value = '';
    invalidateFolderCache();
    loadFolder(currentPath, false, true);
}

// -------------------------------------------------------------
// 10. NAVIGATION, MODALS & KEYBOARD SHORTCUTS
// -------------------------------------------------------------
btnBack.onclick = () => {
    window.history.back();
};

btnUp.onclick = () => {
    if (!currentPath) return;
    const cleanPath = currentPath.replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
    const parts = cleanPath.split('/');
    parts.pop();
    loadFolder(parts.join('/'));
};

btnRefresh.onclick = () => loadFolder(currentPath, false, true);

btnViewGrid.onclick = () => {
    viewMode = 'grid';
    safeSetItem('mycloud_explorer_view', 'grid');
    btnViewGrid.classList.add('active');
    btnViewList.classList.remove('active');
    if (btnGridSize) btnGridSize.style.display = 'inline-flex';
    renderItems();
};

btnViewList.onclick = () => {
    viewMode = 'list';
    safeSetItem('mycloud_explorer_view', 'list');
    btnViewList.classList.add('active');
    btnViewGrid.classList.remove('active');
    if (btnGridSize) btnGridSize.style.display = 'none';
    renderItems();
};

let searchDebounceTimer = null;
let deepSearchAutoTimer = null;
function syncExplorerSearchClear() {
    if (!searchClear || !searchInput) return;
    searchClear.classList.toggle('visible', searchInput.value.trim().length > 0);
}
searchInput.oninput = () => {
    syncExplorerSearchClear();
    const q = searchInput.value.trim();
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    if (deepSearchAutoTimer) clearTimeout(deepSearchAutoTimer);

    if (!q) {
        if (isDeepSearchMode) {
            loadFolder(currentPath, false);
        } else {
            renderItems();
        }
        return;
    }
    if (!isDeepSearchMode) {
        searchDebounceTimer = setTimeout(() => {
            renderItems();
        }, 100);
    }
    // Automatically run subfolder deep search as you type (identical to Media Player)
    deepSearchAutoTimer = setTimeout(() => {
        executeDeepSearch(true);
    }, 340);
};

searchInput.onkeydown = (e) => {
    if (e.key === 'Enter') {
        e.preventDefault();
        if (deepSearchAutoTimer) clearTimeout(deepSearchAutoTimer);
        executeDeepSearch(false);
    } else if (e.key === 'Escape') {
        searchInput.blur();
    }
};

searchClear.onclick = () => {
    searchInput.value = '';
    syncExplorerSearchClear();
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    if (deepSearchAutoTimer) clearTimeout(deepSearchAutoTimer);
    if (isDeepSearchMode) {
        loadFolder(currentPath, false);
    } else {
        renderItems();
    }
    searchInput.focus();
};

if (btnOpenHelp && helpModal) {
    btnOpenHelp.onclick = () => helpModal.classList.add('active');
}

let activeStorageMeterCleanup = null;

function destroyStorageMeter() {
    if (typeof activeStorageMeterCleanup === 'function') {
        activeStorageMeterCleanup();
        activeStorageMeterCleanup = null;
    }
}

// Animated Spring Storage Meter (exact spring physics from designbookmark.com/motion-src/storage-meter)
function mountStorageMeter(hostEl, smData) {
    destroyStorageMeter();
    if (!hostEl || !smData || !Array.isArray(smData.categories) || smData.categories.length === 0) return;

    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const readSpring = (name, fb) => {
        const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb;
        const parts = raw.split(/\s+/).map(Number);
        return (parts.length >= 2 && isFinite(parts[0]) && isFinite(parts[1])) ? [parts[0], parts[1]] : fb.split(/\s+/).map(Number);
    };
    const S = (x, k = 400, c = 30) => ({ x, v: 0, t: x, k, c });
    const tune = (s, k, c) => { s.k = k; s.c = reduceMotion ? 2 * Math.sqrt(k) : c; };
    const step = (s, dt) => { const a = -s.k * (s.x - s.t) - s.c * s.v; s.v += a * dt; s.x += s.v * dt; };
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

    const T = {
        pop: readSpring('--spring-pop', '520 16'),
        fade: readSpring('--spring-fade', '420 32'),
        soft: readSpring('--spring-soft', '260 24')
    };
    const CAP = Math.max(1, Number(smData.capacity_gb) || 100);
    const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4 8-9"/></svg>';

    const card = document.createElement('div');
    card.className = 'sm-card';
    card.innerHTML = `
        <div class="sm-head">
            <span>스토리지 (/shares)</span>
            <span>여유 ${Math.max(0, CAP - (Number(smData.used_gb) || 0)).toFixed(1)} GB</span>
        </div>
        <div class="sm-total">
            <span class="sm-num" aria-hidden="true"></span>
            <span class="sm-gb">GB</span>
            <span class="sm-unit">/ ${CAP.toFixed(1)} GB</span>
        </div>
        <span class="sm-sr" aria-live="polite"></span>
        <div class="sm-bar" aria-hidden="true">
            <i class="sm-seg sm-c0"></i>
            <i class="sm-seg sm-c1"></i>
            <i class="sm-seg sm-c2"></i>
        </div>
        <div class="sm-cats">
            <span class="sm-hl" aria-hidden="true"></span>
        </div>
    `;
    hostEl.appendChild(card);

    const numEl = card.querySelector('.sm-num');
    const totalSr = card.querySelector('.sm-sr');
    const bar = card.querySelector('.sm-bar');
    const segs = Array.from(bar.children);
    const catsEl = card.querySelector('.sm-cats');
    const hl = card.querySelector('.sm-hl');

    const timers = [];
    const after = (sec, fn) => { const t = { t: sec, fn }; timers.push(t); return t; };

    function rollLine(el, h = 20) {
        let items = [], cur = null;
        return {
            set(key, html) {
                if (key === cur) return;
                items.forEach(o => { o.y.t = -h; o.o.t = 0; o.dead = true; });
                const sp = document.createElement('span');
                sp.innerHTML = html;
                el.appendChild(sp);
                const o = { el: sp, y: S(cur == null ? 0 : h), o: S(cur == null ? 1 : 0) };
                tune(o.y, T.fade[0], T.fade[1]);
                tune(o.o, T.fade[0], T.fade[1]);
                o.y.t = 0;
                o.o.t = 1;
                items.push(o);
                cur = key;
            },
            step(dt) {
                items.forEach(o => { step(o.y, dt); step(o.o, dt); });
                items = items.filter(o => {
                    if (o.dead && o.o.x < 0.02) { o.el.remove(); return false; }
                    return true;
                });
            },
            render() {
                items.forEach(o => {
                    o.el.style.transform = `translateY(${o.y.x.toFixed(2)}px)`;
                    o.el.style.opacity = clamp(o.o.x, 0, 1).toFixed(3);
                    o.el.style.filter = o.o.x < 0.98 ? `blur(${((1 - clamp(o.o.x, 0, 1)) * 2).toFixed(2)}px)` : '';
                });
            }
        };
    }

    // Odometer drums for "ddd.d" (handles 0.0 ~ 999.9 GB seamlessly)
    function roller(el, px) {
        const cols = [];
        [0, 1, 2, 'dot', 3].forEach(k => {
            if (k === 'dot') {
                const d = document.createElement('span');
                d.className = 'sm-dot-sep';
                d.textContent = '.';
                el.appendChild(d);
                return;
            }
            const c = document.createElement('span');
            const s = document.createElement('span');
            c.className = 'sm-rc';
            s.className = 'sm-rs';
            s.innerHTML = [...'0123456789'].map(d => `<i>${d}</i>`).join('');
            c.appendChild(s);
            el.appendChild(c);
            const y = S(0);
            tune(y, 260, 22 + cols.length * 2);
            cols.push({ c, s, y });
        });
        let first = true;
        return {
            set(v) {
                const safeV = Math.max(0, Math.min(999.9, v));
                const str = safeV.toFixed(1).padStart(5, '0').replace('.', '');
                // Hide leading zeros on hundreds/tens place
                cols[0].c.classList.toggle('is-leading-zero', safeV < 100);
                cols[1].c.classList.toggle('is-leading-zero', safeV < 10);
                cols.forEach((col, i) => {
                    const go = () => { col.y.t = Number(str[i]); };
                    if (first) { go(); col.y.x = col.y.t; }
                    else after((cols.length - 1 - i) * 0.05, go);
                });
                first = false;
            },
            step(dt) { cols.forEach(c => step(c.y, dt)); },
            render() { cols.forEach(c => { c.s.style.transform = `translateY(${(-c.y.x * px).toFixed(2)}px)`; }); }
        };
    }

    function press(el) {
        if (el && el.animate) {
            el.animate([{ scale: 1 }, { scale: 0.97 }, { scale: 1 }], { duration: 260, easing: 'cubic-bezier(.3,1.6,.5,1)' });
        }
    }

    const HT = S(0), HH = S(44);
    tune(HT, T.soft[0], T.soft[1]);
    tune(HH, T.soft[0], T.soft[1]);

    const total = roller(numEl, 38);
    const C = smData.categories.slice(0, 3).map((d, i) => {
        const wrap = document.createElement('div');
        wrap.innerHTML = `
            <button type="button" class="sm-row" aria-expanded="false" aria-controls="sm-pan-${i}">
                <span class="sm-dot sm-c${i}"></span>
                <span class="sm-nm">${escapeHtml(d.name)} <span class="sm-cnt">${d.file_count || 0}개</span></span>
                <span class="sm-sz sm-roll-line"></span>
            </button>
            <div class="sm-pan" id="sm-pan-${i}">
                <div class="sm-pan-in">
                    <div class="sm-file sm-roll-line"></div>
                    <button type="button" class="sm-free" tabindex="-1"><span class="sm-free-in"></span></button>
                </div>
            </div>
        `;
        catsEl.appendChild(wrap);
        const row = wrap.querySelector('.sm-row');
        const pan = wrap.querySelector('.sm-pan');
        const panIn = wrap.querySelector('.sm-pan-in');
        const free = wrap.querySelector('.sm-free');
        const c = {
            i, d, row, pan, panIn, free,
            dot: wrap.querySelector('.sm-dot'),
            sz: rollLine(wrap.querySelector('.sm-sz')),
            file: rollLine(wrap.querySelector('.sm-file'), 36),
            btn: rollLine(wrap.querySelector('.sm-free-in'), 34),
            queue: Array.isArray(d.files) ? d.files.slice() : [],
            size: Number(d.size_gb) || 0,
            state: 'idle',
            W: S(0), H: S(1), O: S(1), P: S(0), D: S(1)
        };
        tune(c.W, T.soft[0], T.soft[1]);
        tune(c.H, T.pop[0], T.pop[1]);
        tune(c.O, T.fade[0], T.fade[1]);
        tune(c.P, T.soft[0], T.soft[1]);
        tune(c.D, T.pop[0], T.pop[1]);
        return c;
    });

    const fmtGb = v => `${v.toFixed(1)} GB`;
    const otherSystemGb = Math.max(0, (Number(smData.used_gb) || 0) - C.reduce((a, c) => a + c.size, 0));

    function showFile(c) {
        const f = c.queue[0];
        if (f) {
            c.file.set(f.rel_path, `<b>${escapeHtml(f.name)}</b><em>${escapeHtml(f.folder)} · ${escapeHtml(f.size_formatted)}</em>`);
        } else {
            c.file.set('tidy', '<b>정리할 대용량 항목 없음</b><em>상위 파일이 모두 정리되었습니다</em>');
        }
        c.free.style.visibility = f ? '' : 'hidden';
    }

    function setBtn(c, s, freedGb) {
        c.state = s;
        c.free.classList.toggle('is-done', s === 'done');
        if (s === 'idle') {
            const f = c.queue[0];
            const lbl = f ? `${f.size_gb >= 0.1 ? f.size_gb.toFixed(1) + ' GB' : f.size_formatted} 비우기` : '비우기';
            c.btn.set('idle_' + (f ? f.rel_path : ''), lbl);
            c.free.setAttribute('aria-label', lbl);
        } else if (s === 'busy') {
            c.btn.set('busy', '<span class="sm-spin" aria-hidden="true"></span>');
            c.free.setAttribute('aria-label', '휴지통으로 이동 중');
        } else if (s === 'done') {
            const txt = `${freedGb >= 0.1 ? freedGb.toFixed(1) + ' GB' : '완료'} 확보`;
            c.btn.set('done_' + freedGb, `${CHECK}${txt}`);
            c.free.setAttribute('aria-label', txt);
        }
    }

    function refresh(first) {
        C.forEach(c => {
            c.W.t = c.size;
            if (first) c.W.x = 0;
            c.sz.set(c.size.toFixed(1), fmtGb(c.size));
        });
        const totalUsed = Math.max(0, otherSystemGb + C.reduce((a, c) => a + c.size, 0));
        total.set(totalUsed);
        totalSr.textContent = `${fmtGb(totalUsed)} / ${fmtGb(CAP)} 사용 중`;
    }

    let sel = -1;
    function pick(i) {
        if (i === sel) return;
        sel = i;
        HT.t = i * 44;
        HH.t = C[i].queue.length ? 94 : 44;
        C.forEach(c => {
            const on = c.i === i;
            c.row.setAttribute('aria-expanded', String(on));
            c.free.tabIndex = on && c.queue.length ? 0 : -1;
            c.P.t = on && c.queue.length ? 1 : 0;
            c.H.t = 1;
            c.O.t = on ? 1 : 0.32;
            if (on) {
                c.D.x = 0.4;
                c.H.x = Math.min(c.H.x, 0.5);
            }
        });
    }

    async function freeUp(c) {
        if (c.state !== 'idle' || !c.queue.length) return;
        const f = c.queue[0];
        if (!confirm(`'${f.name}' (${f.size_formatted})을(를) 휴지통으로 이동하여 용량을 확보할까요?\n(하단 '휴지통'에서 언제든 복원할 수 있습니다.)`)) return;
        press(c.free);
        setBtn(c, 'busy');
        try {
            const fd = new FormData();
            fd.append('items[]', f.rel_path);
            fd.append('_csrf', getCsrfToken());
            const resp = await fetch('api.php?action=delete', {
                method: 'POST',
                headers: { 'X-CSRF-Token': getCsrfToken() },
                body: fd
            });
            const data = await resp.json();
            if (!data.success) {
                setBtn(c, 'idle');
                showToast(`이동 실패: ${data.errors ? data.errors.join(', ') : '권한 확인 필요'}`);
                return;
            }
            c.queue.shift();
            c.size = Math.max(0, Math.round((c.size - f.size_gb) * 100) / 100);
            refresh(false);
            setBtn(c, 'done', f.size_gb);
            c.H.x = 0.7; // squeeze spring on shrink
            invalidateFolderCache();
            loadFolder(currentPath, false, true);
            after(1.1, () => {
                c.P.t = 0;
                c.free.tabIndex = -1;
                if (sel === c.i) HH.t = 44;
            });
            after(1.6, () => {
                showFile(c);
                setBtn(c, 'idle');
                if (sel === c.i && c.queue.length) {
                    c.P.t = 1;
                    c.free.tabIndex = 0;
                    HH.t = 94;
                }
            });
        } catch (e) {
            setBtn(c, 'idle');
            showToast('요청 중 오류가 발생했습니다.');
        }
    }

    const isSpringSettled = (s) => Math.abs(s.x - s.t) < 0.001 && Math.abs(s.v) < 0.001;
    let rafId = 0;
    let spin = 0;
    let last = performance.now();
    function wakeLoop() {
        if (!rafId) {
            last = performance.now();
            rafId = requestAnimationFrame(loop);
        }
    }

    C.forEach(c => {
        c.row.addEventListener('click', () => { press(c.row); pick(c.i); wakeLoop(); });
        c.free.addEventListener('click', () => { wakeLoop(); freeUp(c); });
    });
    catsEl.addEventListener('keydown', e => {
        if (!['ArrowUp', 'ArrowDown'].includes(e.key) || !e.target.classList.contains('sm-row')) return;
        e.preventDefault();
        const n = (sel + (e.key === 'ArrowDown' ? 1 : C.length - 1)) % C.length;
        pick(n);
        wakeLoop();
        C[n].row.focus();
    });

    C.forEach(c => { showFile(c); setBtn(c, 'idle'); });
    refresh(true);
    pick(0);
    C.forEach(c => { c.P.x = c.P.t; c.O.x = c.O.t; c.H.x = c.H.t; c.D.x = 1; });
    HT.x = HT.t;
    HH.x = HH.t;

    function loop(now) {
        rafId = 0;
        const dt = Math.min((now - last) / 1000, 1 / 30);
        last = now;
        for (let i = timers.length - 1; i >= 0; i--) {
            if ((timers[i].t -= dt) <= 0) timers.splice(i, 1)[0].fn();
        }
        const sub = 4;
        for (let k = 0; k < sub; k++) {
            const sdt = dt / sub;
            spin += sdt;
            total.step(sdt);
            step(HT, sdt);
            step(HH, sdt);
            C.forEach(c => {
                [c.W, c.H, c.O, c.P, c.D].forEach(s => step(s, sdt));
                c.sz.step(sdt);
                c.file.step(sdt);
                c.btn.step(sdt);
            });
        }
        total.render();
        hl.style.transform = `translateY(${HT.x.toFixed(2)}px)`;
        hl.style.height = HH.x.toFixed(2) + 'px';
        const bw = bar.clientWidth || 380;
        const sumCats = C.reduce((a, c) => a + c.size, 0);
        const visualCap = Math.max(CAP, sumCats * 1.05);
        const kScale = bw / visualCap;
        let x = 0;
        let busyCount = 0;
        C.forEach((c, j) => {
            if (c.state === 'busy') busyCount++;
            const rawW = Math.max(0, c.W.x * kScale);
            const w = c.size > 0.01 ? Math.max(8, rawW) : rawW;
            const seg = segs[j];
            if (seg) {
                seg.style.width = Math.max(0, w - 3).toFixed(2) + 'px';
                seg.style.transform = `translateX(${x.toFixed(2)}px) scaleY(${clamp(0.86 + 0.14 * c.H.x, 0.5, 1.1).toFixed(4)})`;
                seg.style.opacity = clamp(c.O.x, 0, 1).toFixed(3);
            }
            x += w;
            const p = clamp(c.P.x, 0, 1.06);
            c.pan.style.height = (50 * p).toFixed(2) + 'px';
            c.panIn.style.opacity = clamp(c.P.x * 1.8 - 0.8, 0, 1).toFixed(3);
            c.panIn.style.transform = `translateY(${((1 - clamp(c.P.x, 0, 1)) * -8).toFixed(2)}px)`;
            c.dot.style.transform = `scale(${Math.max(0, c.D.x).toFixed(4)})`;
            c.sz.render();
            c.file.render();
            c.btn.render();
            const sp = c.free.querySelector('.sm-spin');
            if (sp) sp.style.transform = `rotate(${(spin * 470 % 360).toFixed(1)}deg)`;
        });

        // Auto-sleep rAF when all springs settle, no timers pending, and no busy spinner
        let active = timers.length > 0 || busyCount > 0 || !isSpringSettled(HT) || !isSpringSettled(HH);
        if (!active) {
            for (const c of C) {
                if (!isSpringSettled(c.W) || !isSpringSettled(c.H) || !isSpringSettled(c.O) || !isSpringSettled(c.P) || !isSpringSettled(c.D)) {
                    active = true;
                    break;
                }
            }
        }
        if (active) {
            rafId = requestAnimationFrame(loop);
        }
    }
    wakeLoop();

    activeStorageMeterCleanup = () => {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = 0;
        timers.length = 0;
    };
}

// NAS System Resource Monitor Modal (Zero-Fork /proc reader + Cached Animated Storage Meter)
async function openSystemStatusModal(forceStorage = false) {
    if (!systemModal || !systemModalBody) return;
    destroyStorageMeter();
    systemModal.classList.add('active');
    systemModalBody.innerHTML = `
        <div class="loading-state" style="padding: 25px 0;">
            <div class="spinner"></div>
            <p>${forceStorage ? '스토리지 전체를 다시 스캔하는 중...' : '스토리지 및 시스템 리소스 상태를 불러오는 중...'}</p>
        </div>
    `;
    try {
        const url = forceStorage ? 'api.php?action=system_status&force_storage=1' : 'api.php?action=system_status';
        const data = await apiFetch(url);
        if (!data.success) {
            systemModalBody.innerHTML = `<p style="color:var(--danger);">상태 조회 실패</p>`;
            return;
        }
        const memColor = data.memory.used_pct > 85 ? 'var(--danger)' : 'var(--accent)';
        const cacheNote = data.storage_meter && data.storage_meter.from_cache
            ? `캐시 기준 ${escapeHtml(data.storage_meter.cached_formatted || '')} (상단 '스토리지 재분석'으로 갱신)`
            : '실시간 스캔 완료';
        systemModalBody.innerHTML = `
            <div id="storage-meter-host"></div>
            <div style="font-size:0.74rem; color:var(--text-muted); text-align:right; margin:-4px 2px 10px;">${cacheNote}</div>
            <div class="info-list">
                <div class="info-row">
                    <span class="info-label">호스트명 / 가동시간 (Uptime)</span>
                    <div class="info-val"><span><strong>${escapeHtml(data.hostname)}</strong> · ${escapeHtml(data.uptime)}</span></div>
                </div>
                <div class="info-row">
                    <span class="info-label">CPU Load Average (1분 / 5분 / 15분)</span>
                    <div class="info-val"><span><strong>${escapeHtml(data.load['1m'])}</strong> / ${escapeHtml(data.load['5m'])} / ${escapeHtml(data.load['15m'])}</span></div>
                </div>
                <div class="info-row">
                    <span class="info-label">물리 메모리 (RAM) — 실사용 ${data.memory.used_pct}% (캐시 제외)</span>
                    <div class="info-val"><span>${escapeHtml(data.memory.used_formatted)} 사용 / ${escapeHtml(data.memory.total_formatted)} (가용: ${escapeHtml(data.memory.available_formatted)})</span></div>
                    <div class="sys-meter-bg"><div class="sys-meter-fill" style="width:${data.memory.used_pct}%; background:${memColor};"></div></div>
                </div>
                <div class="info-row">
                    <span class="info-label">스왑 메모리 (Swap) — ${data.swap.used_pct}%</span>
                    <div class="info-val"><span>${escapeHtml(data.swap.used_formatted)} / ${escapeHtml(data.swap.total_formatted)}</span></div>
                    <div class="sys-meter-bg"><div class="sys-meter-fill" style="width:${data.swap.used_pct}%;"></div></div>
                </div>
            </div>
        `;
        if (data.storage_meter) {
            mountStorageMeter(document.getElementById('storage-meter-host'), data.storage_meter);
        }
    } catch (e) {
        systemModalBody.innerHTML = `<p style="color:var(--danger);">서버 상태 정보를 불러올 수 없습니다.</p>`;
    }
}

if (diskWidget) diskWidget.onclick = openSystemStatusModal;
if (btnOpenSystem) btnOpenSystem.onclick = openSystemStatusModal;
if (btnRefreshSystem) btnRefreshSystem.onclick = openSystemStatusModal;

// Lasso / Marquee Mouse Drag Box Selection in Main Dropzone
let isLassoActive = false;
let didLassoMove = false;
let lassoStartX = 0;
let lassoStartY = 0;
let lassoBaseSelected = new Set();

dropZone.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('.item-card, .list-row, button, input, a')) return;
    if (!selectionMarquee) return;

    isLassoActive = true;
    didLassoMove = false;
    lassoStartX = e.clientX;
    lassoStartY = e.clientY;
    lassoBaseSelected = (e.ctrlKey || e.metaKey || e.shiftKey) ? new Set(selectedPaths) : new Set();

    selectionMarquee.style.left = `${lassoStartX}px`;
    selectionMarquee.style.top = `${lassoStartY}px`;
    selectionMarquee.style.width = '0px';
    selectionMarquee.style.height = '0px';
    selectionMarquee.style.display = 'none';
});

let lassoRafId = null;
window.addEventListener('mousemove', (e) => {
    if (!isLassoActive || !selectionMarquee) return;
    const dx = Math.abs(e.clientX - lassoStartX);
    const dy = Math.abs(e.clientY - lassoStartY);
    if (dx < 6 && dy < 6) return;
    didLassoMove = true;

    const curX = e.clientX;
    const curY = e.clientY;

    if (lassoRafId) return;
    lassoRafId = requestAnimationFrame(() => {
        lassoRafId = null;
        if (!isLassoActive) return;

        const left = Math.min(lassoStartX, curX);
        const top = Math.min(lassoStartY, curY);
        const right = Math.max(lassoStartX, curX);
        const bottom = Math.max(lassoStartY, curY);

        selectionMarquee.style.display = 'block';
        selectionMarquee.style.left = `${left}px`;
        selectionMarquee.style.top = `${top}px`;
        selectionMarquee.style.width = `${right - left}px`;
        selectionMarquee.style.height = `${bottom - top}px`;

        selectedPaths = new Set(lassoBaseSelected);
        document.querySelectorAll('.item-card, .list-row').forEach(el => {
            if (el.getAttribute('data-protected') === 'true') return;
            const p = el.getAttribute('data-path');
            if (!p) return;
            const r = el.getBoundingClientRect();
            const intersects = !(r.right < left || r.left > right || r.bottom < top || r.top > bottom);
            if (intersects) {
                selectedPaths.add(p);
            }
        });
        syncDOMSelectionState();
        updateSelectionUI();
    });
});

window.addEventListener('mouseup', (e) => {
    if (lassoRafId) {
        cancelAnimationFrame(lassoRafId);
        lassoRafId = null;
    }
    if (!isLassoActive) return;
    isLassoActive = false;
    if (selectionMarquee) {
        selectionMarquee.style.display = 'none';
    }
    // If user clicked empty space without dragging, clear selection (unless Ctrl/Shift held)
    if (!didLassoMove && !(e.ctrlKey || e.metaKey || e.shiftKey)) {
        if (selectedPaths.size > 0) {
            selectedPaths.clear();
            selectionAnchorPath = null;
            lastSelectedPath = null;
            syncDOMSelectionState();
            updateSelectionUI();
        }
    }
});

function closeModal(modal) {
    if (!modal) return;
    if (modal.id === 'text-modal' && isTextModified) {
        if (!confirm('저장하지 않은 변경사항이 있습니다. 정말 닫으시겠습니까?')) {
            return;
        }
    }
    modal.classList.remove('active');
    if (modal.id === 'image-modal') {
        stopSlideshow();
        currentGalleryToken++;
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
        }
        imagePreview.removeAttribute('src');
        currentImageIndex = -1;
        resetImageTransform();
    }
    if (modal.id === 'system-modal') {
        destroyStorageMeter();
    }
    if (modal.id === 'pdf-modal') {
        const pf = document.getElementById('pdf-preview-frame');
        if (pf) pf.src = 'about:blank';
    }
    if (modal.id === 'video-preview-modal') {
        const vp = document.getElementById('video-preview-player');
        if (vp) {
            vp.pause();
            vp.removeAttribute('src');
            vp.load();
        }
    }
    if (modal.id === 'audio-modal') {
        const miniBar = document.getElementById('audio-mini-bar');
        if (miniBar) miniBar.style.display = 'none';
        audioPlayer.pause();
        audioPlayer.removeAttribute('src');
        audioPlayer.load();
        currentAudioIndex = -1;
        syncAudioPlayVisuals(false);
        if ('mediaSession' in navigator) {
            navigator.mediaSession.playbackState = 'none';
        }
    }
    if (modal.id === 'text-modal') {
        currentTextLoadToken++;
        isTextModified = false;
        currentEditingPath = '';
    }
    if (typeof restoreModalFocus === 'function') {
        restoreModalFocus();
    }
}

document.querySelectorAll('[data-close]').forEach(btn => {
    btn.onclick = () => {
        const id = btn.getAttribute('data-close');
        const modal = document.getElementById(id);
        closeModal(modal);
    };
});

document.querySelectorAll('.modal').forEach(modal => {
    modal.onclick = (e) => {
        if (e.target === modal) {
            closeModal(modal);
        }
    };
});

// Global Keyboard Shortcuts
window.addEventListener('keydown', (e) => {
    // 1. Escape closes active modals or context menu
    if (e.key === 'Escape') {
        hideContextMenu();
        document.querySelectorAll('.modal.active').forEach(m => closeModal(m));
        return;
    }

    // 2. Image Modal Gallery Left/Right Arrow & Zoom navigation
    if (imageModal.classList.contains('active')) {
        if (e.key === 'ArrowLeft') {
            e.preventDefault();
            stepGalleryImage(-1);
        } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            stepGalleryImage(1);
        } else if (e.key === '+' || e.key === '=') {
            e.preventDefault();
            if (btnImgZoomIn) btnImgZoomIn.click();
        } else if (e.key === '-') {
            e.preventDefault();
            if (btnImgZoomOut) btnImgZoomOut.click();
        } else if (e.key === '0') {
            e.preventDefault();
            resetImageTransform();
        }
        return;
    }

    // 2.5 Audio Modal Play/Pause & Prev/Next navigation
    if (audioModal.classList.contains('active')) {
        if (e.key === ' ') {
            e.preventDefault();
            if (btnAudioPlay) btnAudioPlay.click();
        } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            if (e.shiftKey) {
                stepAudioTrack(-1);
            } else if (audioPlayer && audioPlayer.duration) {
                audioPlayer.currentTime = Math.max(0, audioPlayer.currentTime - 5);
            }
        } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            if (e.shiftKey) {
                stepAudioTrack(1);
            } else if (audioPlayer && audioPlayer.duration) {
                audioPlayer.currentTime = Math.min(audioPlayer.duration, audioPlayer.currentTime + 5);
            }
        }
        return;
    }

    // Ignore shortcuts when typing in input/textarea or when a modal is open
    const tag = (e.target.tagName || '').toLowerCase();
    const isInputActive = (tag === 'input' || tag === 'textarea' || e.target.isContentEditable);
    const isAnyModalOpen = document.querySelector('.modal.active') !== null;
    if (isInputActive || isAnyModalOpen) return;

    // '/' focuses search input
    if (e.key === '/') {
        e.preventDefault();
        searchInput.focus();
        searchInput.select();
        return;
    }

    // '?' opens help modal
    if (e.key === '?' && helpModal) {
        e.preventDefault();
        helpModal.classList.add('active');
        return;
    }

    // Backspace goes to parent folder
    if (e.key === 'Backspace' && currentPath) {
        e.preventDefault();
        btnUp.click();
        return;
    }

    // Ctrl+A: Toggle Select All
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        toggleSelectAll();
        return;
    }

    // Ctrl+I: Invert Selection
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        invertSelection();
        return;
    }

    // Ctrl+C: Copy selected items
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        if (selectedPaths.size > 0) {
            e.preventDefault();
            stageClipboardItems(Array.from(selectedPaths), 'copy');
        }
        return;
    }

    // Ctrl+X: Cut selected items for Move
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x') {
        if (selectedPaths.size > 0) {
            e.preventDefault();
            stageClipboardItems(Array.from(selectedPaths), 'move');
        }
        return;
    }

    // Ctrl+V: Paste / Move or Copy items to current directory
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        if (moveClipboard.length > 0) {
            e.preventDefault();
            executePasteMove();
        }
        return;
    }

    // Delete key: Delete selected items
    if (e.key === 'Delete' && selectedPaths.size > 0) {
        e.preventDefault();
        btnDeleteSelected.click();
        return;
    }

    // F2 key: Rename single selected item (or open Batch Rename if 2+ items selected)
    if (e.key === 'F2' && selectedPaths.size >= 1) {
        e.preventDefault();
        if (selectedPaths.size >= 2) {
            openBatchRenameModal();
            return;
        }
        const selPath = Array.from(selectedPaths)[0];
        const allItems = currentDirs.concat(currentFiles);
        const targetItem = allItems.find(it => it.rel_path === selPath);
        if (targetItem && !targetItem.is_protected) {
            promptRename(targetItem);
        }
        return;
    }

    // Alt+Enter: Item detailed info / properties
    if (e.altKey && e.key === 'Enter' && selectedPaths.size === 1) {
        e.preventDefault();
        const selPath = Array.from(selectedPaths)[0];
        const allItems = currentDirs.concat(currentFiles);
        const targetItem = allItems.find(it => it.rel_path === selPath);
        if (targetItem) {
            openItemInfoModal(targetItem);
        }
        return;
    }

    // Enter or Space: Open / Preview focused or single selected item
    if ((e.key === 'Enter' || e.key === ' ') && !e.altKey && !e.ctrlKey && !e.metaKey) {
        const targetPath = lastSelectedPath || (selectedPaths.size === 1 ? Array.from(selectedPaths)[0] : null);
        if (targetPath) {
            const targetItem = renderedVisibleItems.find(it => it.rel_path === targetPath);
            if (targetItem) {
                e.preventDefault();
                handleItemClick(targetItem);
                return;
            }
        }
    }

    // Arrow keys (↑ ↓ ← →): Navigate item selection in Grid / List view
    if (['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key) && renderedVisibleItems.length > 0) {
        e.preventDefault();
        let curIdx = lastSelectedPath
            ? renderedVisibleItems.findIndex(it => it.rel_path === lastSelectedPath)
            : -1;

        let cols = 1;
        if (viewMode === 'grid') {
            const cards = fileContainer.querySelectorAll('.item-card');
            if (cards.length >= 2) {
                const firstTop = cards[0].getBoundingClientRect().top;
                let countSameRow = 0;
                for (let i = 0; i < cards.length; i++) {
                    if (Math.abs(cards[i].getBoundingClientRect().top - firstTop) < 10) {
                        countSameRow++;
                    } else {
                        break;
                    }
                }
                cols = Math.max(1, countSameRow);
            }
        }

        let nextIdx = 0;
        if (curIdx === -1) {
            nextIdx = 0;
        } else if (e.key === 'ArrowRight') {
            nextIdx = Math.min(renderedVisibleItems.length - 1, curIdx + 1);
        } else if (e.key === 'ArrowLeft') {
            nextIdx = Math.max(0, curIdx - 1);
        } else if (e.key === 'ArrowDown') {
            nextIdx = Math.min(renderedVisibleItems.length - 1, curIdx + cols);
        } else if (e.key === 'ArrowUp') {
            nextIdx = Math.max(0, curIdx - cols);
        }

        const nextItem = renderedVisibleItems[nextIdx];
        if (nextItem) {
            if (!e.shiftKey) {
                selectedPaths.clear();
            }
            if (!nextItem.is_protected) {
                selectedPaths.add(nextItem.rel_path);
            }
            lastSelectedPath = nextItem.rel_path;
            syncDOMSelectionState();
            updateSelectionUI();

            const domNodes = fileContainer.querySelectorAll('.item-card, .list-row');
            for (let i = 0; i < domNodes.length; i++) {
                if (domNodes[i].getAttribute('data-path') === nextItem.rel_path) {
                    domNodes[i].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                    break;
                }
            }
        }
    }
});

// -------------------------------------------------------------
// 11. LARGE FILES TOP 50, SAFE TRASH BIN, INLINE PDF VIEWER & MOBILE BAR
// -------------------------------------------------------------
const btnLargeFiles = document.getElementById('btn-large-files');
const btnOpenTrash = document.getElementById('btn-open-trash');
const trashCountBadge = document.getElementById('trash-count-badge');
const trashModal = document.getElementById('trash-modal');
const trashModalBody = document.getElementById('trash-modal-body');
const trashMetaBadge = document.getElementById('trash-meta-badge');
const btnRefreshTrash = document.getElementById('btn-refresh-trash');
const btnEmptyTrash = document.getElementById('btn-empty-trash');

function updateTrashBadge(count) {
    if (!trashCountBadge) return;
    if (count > 0) {
        trashCountBadge.textContent = String(count);
        trashCountBadge.style.display = 'inline-flex';
    } else {
        trashCountBadge.style.display = 'none';
    }
}

async function loadLargeFiles() {
    const { seq: reqSeq, signal } = beginViewRequest();
    selectedPaths.clear();
    lastSelectedPath = null;
    updateSelectionUI();

    fileContainer.innerHTML = `
        <div class="loading-state">
            <div class="spinner"></div>
            <p>용량이 큰 파일 Top 50을 분석하는 중...</p>
        </div>
    `;

    try {
        const resp = await fetch(`api.php?action=large_files&path=${encodeURIComponent(currentPath)}`, { signal });
        if (reqSeq !== currentViewRequestSeq) return;
        if (!resp.ok) {
            showToast(`대용량 파일 분석 오류 (HTTP ${resp.status})`);
            loadFolder(currentPath, false);
            return;
        }
        const data = await resp.json();
        if (reqSeq !== currentViewRequestSeq) return;
        if (!data.success) {
            showToast(data.error || '대용량 파일 조회 실패');
            loadFolder(currentPath, false);
            return;
        }

        isDeepSearchMode = true;
        currentDirs = [];
        currentFiles = data.files || [];

        if (deepSearchBanner && deepSearchBannerText) {
            deepSearchBanner.style.display = 'flex';
            const scopeName = currentPath ? `'${currentPath}' 하위` : '전체 공유폴더(shares)';
            let summaryStr = '';
            if (Array.isArray(data.folder_summary) && data.folder_summary.length > 0) {
                summaryStr = ' · 상위 폴더: ' + data.folder_summary.slice(0, 3).map(s => `${s.name}(${s.size_formatted})`).join(', ');
            }
            deepSearchBannerText.textContent = `${scopeName} 대용량 파일 Top ${currentFiles.length} (총 ${data.scanned_count || 0}개 스캔${summaryStr})`;
        }

        const prevSortField = sortField;
        const prevSortOrder = sortOrder;
        sortField = 'size';
        sortOrder = 'desc';
        renderItems();
        sortField = prevSortField;
        sortOrder = prevSortOrder;
    } catch (e) {
        if (e && e.name === 'AbortError') return;
        if (reqSeq !== currentViewRequestSeq) return;
        showToast('대용량 파일 조회 중 오류가 발생했습니다.');
    }
}
if (btnLargeFiles) btnLargeFiles.onclick = loadLargeFiles;

async function openTrashModal() {
    if (!trashModal || !trashModalBody) return;
    trashModal.classList.add('active');
    trashModalBody.innerHTML = `
        <div class="loading-state" style="padding: 30px 0;">
            <div class="spinner"></div>
            <p>휴지통 목록을 불러오는 중...</p>
        </div>
    `;
    try {
        const resp = await fetch('api.php?action=trash_list');
        const data = await resp.json();
        if (!data.success) {
            trashModalBody.innerHTML = `<p style="color:var(--danger);">${escapeHtml(data.error || '조회 실패')}</p>`;
            return;
        }
        updateTrashBadge(data.count || 0);
        if (trashMetaBadge) {
            trashMetaBadge.textContent = `${data.count || 0}개 · ${data.total_size_formatted || '0 B'}`;
        }
        if (!data.items || data.items.length === 0) {
            trashModalBody.innerHTML = `<div class="loading-state" style="padding: 36px 0;"><p>휴지통이 비어 있습니다.</p></div>`;
            return;
        }
        const wrap = document.createElement('div');
        data.items.forEach(item => {
            const row = document.createElement('div');
            row.className = 'trash-item-row';
            row.innerHTML = `
                <div class="trash-item-info">
                    <div class="trash-item-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</div>
                    <div class="trash-item-meta" title="${escapeHtml(item.orig_rel)}">${escapeHtml(item.orig_rel)} · ${escapeHtml(item.size_formatted)} · ${escapeHtml(item.deleted_formatted)}</div>
                </div>
                <div class="trash-item-actions">
                    <button class="btn btn-secondary btn-small btn-trash-restore">복원</button>
                    <button class="btn btn-danger btn-small btn-trash-del">영구삭제</button>
                </div>
            `;
            row.querySelector('.btn-trash-restore').onclick = () => restoreTrashItem(item.id, item.name);
            row.querySelector('.btn-trash-del').onclick = () => deleteTrashItem(item.id, item.name);
            wrap.appendChild(row);
        });
        trashModalBody.innerHTML = '';
        trashModalBody.appendChild(wrap);
    } catch (e) {
        trashModalBody.innerHTML = `<p style="color:var(--danger);">휴지통 조회 중 오류가 발생했습니다.</p>`;
    }
}

async function restoreTrashItem(id, name) {
    try {
        const fd = new FormData();
        fd.append('id', id);
        fd.append('_csrf', getCsrfToken());
        const resp = await fetch('api.php?action=trash_restore', {
            method: 'POST',
            headers: { 'X-CSRF-Token': getCsrfToken() },
            body: fd
        });
        const data = await resp.json();
        if (data.success) {
            showToast(data.message || `'${name}' 복원 완료`);
            invalidateFolderCache();
            openTrashModal();
            loadFolder(currentPath, false, true);
        } else {
            showToast(`복원 실패: ${data.error || '오류'}`);
        }
    } catch (e) {
        showToast('복원 요청 중 오류 발생');
    }
}

async function deleteTrashItem(id, name) {
    if (!confirm(`'${name}' 항목을 영구 삭제하시겠습니까?\n이 작업은 되돌릴 수 없습니다.`)) return;
    try {
        const fd = new FormData();
        fd.append('id', id);
        fd.append('_csrf', getCsrfToken());
        const resp = await fetch('api.php?action=trash_delete', {
            method: 'POST',
            headers: { 'X-CSRF-Token': getCsrfToken() },
            body: fd
        });
        const data = await resp.json();
        if (data.success) {
            showToast('영구 삭제되었습니다.');
            openTrashModal();
        } else {
            showToast(`삭제 실패: ${data.error || '오류'}`);
        }
    } catch (e) {
        showToast('영구 삭제 요청 중 오류 발생');
    }
}

async function emptyTrashBin(skipConfirm = false) {
    if (!skipConfirm && !confirm('휴지통의 모든 항목을 영구 삭제하시겠습니까?\n이 작업은 되돌릴 수 없습니다.')) return false;
    try {
        const fd = new FormData();
        fd.append('_csrf', getCsrfToken());
        const data = await apiFetch('api.php?action=trash_empty', {
            method: 'POST',
            headers: { 'X-CSRF-Token': getCsrfToken() },
            body: fd
        });
        if (data.success) {
            showToast('휴지통을 비웠습니다.');
            updateTrashBadge(0);
            openTrashModal();
            loadFolder(currentPath, false, true);
            return true;
        } else {
            showToast(`비우기 실패: ${data.error || '오류'}`);
            return false;
        }
    } catch (e) {
        showToast('휴지통 비우기 중 오류 발생');
        return false;
    }
}

if (btnOpenTrash) btnOpenTrash.onclick = openTrashModal;
if (btnRefreshTrash) btnRefreshTrash.onclick = openTrashModal;

function openPdfPreview(item) {
    const pdfModal = document.getElementById('pdf-modal');
    const pdfTitle = document.getElementById('pdf-modal-title');
    const pdfFrame = document.getElementById('pdf-preview-frame');
    const btnNewTab = document.getElementById('btn-pdf-newtab');
    const btnDl = document.getElementById('btn-download-pdf');
    const inlineUrl = `api.php?action=download&inline=1&path=${encodeURIComponent(item.rel_path)}`;
    if (!pdfModal || !pdfFrame) {
        window.open(inlineUrl, '_blank', 'noopener,noreferrer');
        return;
    }
    if (pdfTitle) pdfTitle.textContent = item.name;
    if (btnNewTab) btnNewTab.href = inlineUrl;
    if (btnDl) btnDl.onclick = () => downloadItem(item.rel_path);
    pdfFrame.src = inlineUrl;
    pdfModal.classList.add('active');
}

// Mobile Floating Selection Action Bar Bindings
const mobBtnClear = document.getElementById('mob-btn-clear');
const mobBtnDownload = document.getElementById('mob-btn-download');
const mobBtnCopy = document.getElementById('mob-btn-copy');
const mobBtnMove = document.getElementById('mob-btn-move');
const mobBtnCompress = document.getElementById('mob-btn-compress');
const mobBtnDelete = document.getElementById('mob-btn-delete');
if (mobBtnClear && btnClearSelection) mobBtnClear.onclick = () => btnClearSelection.click();
if (mobBtnDownload && btnDownloadSelected) mobBtnDownload.onclick = () => btnDownloadSelected.click();
if (mobBtnCopy && btnCopySelected) mobBtnCopy.onclick = () => btnCopySelected.click();
if (mobBtnMove && btnMoveSelected) mobBtnMove.onclick = () => btnMoveSelected.click();
if (mobBtnCompress && btnCompressSelected) mobBtnCompress.onclick = () => btnCompressSelected.click();
if (mobBtnDelete && btnDeleteSelected) mobBtnDelete.onclick = () => btnDeleteSelected.click();

// =========================================================================
// P1 & P2 FEATURES: Recent Folders, Undo Stack (Ctrl+Z), Command Palette (Ctrl+K),
// Subtitle Toolkit (Auto-match + SMI->SRT), Duplicate Finder, Inline Video Preview,
// Audio Mini-Player Bar, Lazy Folder Tree Sidebar & Modal A11y Focus Trap
// =========================================================================

// 1. Recent Folders History (localStorage, last 10)
const RECENT_FOLDERS_KEY = 'mycloud_explorer_recent_folders';
function getRecentFolders() {
    try {
        const raw = safeGetItem(RECENT_FOLDERS_KEY, '[]');
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr : [];
    } catch (e) {
        return [];
    }
}
function recordRecentFolder(relPath) {
    if (typeof relPath !== 'string') return;
    const list = getRecentFolders().filter(p => p !== relPath);
    list.unshift(relPath);
    safeSetItem(RECENT_FOLDERS_KEY, JSON.stringify(list.slice(0, 10)));
}

// 2. Undo Stack (Ctrl+Z & Toast Undo Button)
const undoStack = [];
function pushUndoAction(actionObj) {
    if (!actionObj) return;
    undoStack.push(actionObj);
    if (undoStack.length > 10) undoStack.shift();
}
async function performLastUndo() {
    if (undoStack.length === 0) {
        showToast('실행 취소할 최근 작업이 없습니다.');
        return;
    }
    const act = undoStack.pop();
    if (act.type === 'trash' && Array.isArray(act.items) && act.items.length > 0) {
        let restored = 0;
        for (const it of act.items) {
            try {
                const fd = new FormData();
                fd.append('id', it.id);
                fd.append('_csrf', getCsrfToken());
                const res = await apiFetch('api.php?action=trash_restore', {
                    method: 'POST',
                    headers: { 'X-CSRF-Token': getCsrfToken() },
                    body: fd
                });
                if (res && res.success) restored++;
            } catch (e) {}
        }
        if (restored > 0) {
            showToast(`${restored}개 항목을 휴지통에서 원래 위치로 복원했습니다.`);
            invalidateFolderCache();
            loadFolder(currentPath, false, true);
        } else {
            showToast('복원할 수 없습니다. 휴지통에서 직접 확인해 주세요.');
        }
    } else if (act.type === 'rename' && act.newPath && act.oldName) {
        try {
            const fd = new FormData();
            fd.append('path', act.newPath);
            fd.append('new_name', act.oldName);
            fd.append('_csrf', getCsrfToken());
            const res = await apiFetch('api.php?action=rename', {
                method: 'POST',
                headers: { 'X-CSRF-Token': getCsrfToken() },
                body: fd
            });
            if (res && res.success) {
                showToast(`이름 변경 취소: '${act.oldName}'`);
                invalidateFolderCache();
                loadFolder(currentPath, false, true);
            } else {
                showToast(`실행 취소 실패: ${(res && res.error) || '오류'}`);
            }
        } catch (e) {
            showToast('실행 취소 중 오류가 발생했습니다.');
        }
    }
}

// 3. Command Palette Modal (Ctrl+K)
const cmdPaletteModal = document.getElementById('cmd-palette-modal');
const cmdPaletteInput = document.getElementById('cmd-palette-input');
const cmdPaletteList = document.getElementById('cmd-palette-list');
const btnCmdPalette = document.getElementById('btn-cmd-palette');
let cmdPaletteItems = [];
let cmdPaletteIdx = 0;

function buildCommandPaletteCatalog() {
    const entries = [];
    // Recent folders
    getRecentFolders().slice(0, 6).forEach(p => {
        entries.push({
            group: '최근 방문 폴더',
            title: p ? p.split('/').pop() : 'shares (홈)',
            sub: p || 'shares',
            run: () => loadFolder(p)
        });
    });
    // Favorites
    (typeof favoriteFolders !== 'undefined' && Array.isArray(favoriteFolders) ? favoriteFolders : []).forEach(p => {
        entries.push({
            group: '즐겨찾기',
            title: p ? p.split('/').pop() : 'shares',
            sub: p || 'shares',
            run: () => loadFolder(p)
        });
    });
    // Quick actions
    const quickActions = [
        { title: '새 폴더 만들기', sub: '현재 폴더에 새 폴더 생성', run: () => btnNewFolder && btnNewFolder.click() },
        { title: '새 텍스트 문서 만들기', sub: '현재 폴더에 빈 문서 생성', run: () => btnNewFile && btnNewFile.click() },
        { title: '최근 수정 파일 Top 100', sub: '현재 위치 하위 최신 파일 모아보기', run: () => btnRecentFiles && btnRecentFiles.click() },
        { title: '대용량 파일 Top 50', sub: '용량이 큰 파일 빠르게 찾기', run: () => btnLargeFiles && btnLargeFiles.click() },
        { title: '중복 파일 찾기 · 정리', sub: '크기·해시 기반 중복 파일 스캔', run: () => openDuplicatesModal() },
        { title: '휴지통 열기', sub: '삭제된 항목 복원 및 비우기', run: () => openTrashModal() },
        { title: 'NAS 스토리지 · 시스템 상태', sub: '스토리지 미터 및 CPU/RAM 모니터', run: () => openSystemStatusModal(false) },
        { title: '좌측 폴더 트리 사이드바 전환', sub: '데스크톱 폴더 트리 열기/닫기', run: () => toggleFolderSidebar() },
        { title: '타일 / 목록 보기 전환', sub: '현재 보기 형태 전환', run: () => (viewMode === 'grid' ? btnViewList : btnViewGrid).click() },
        { title: 'MyCloud Player로 이동', sub: '미디어 플레이어 열기 (/player/)', run: () => { window.location.href = '/player/'; } },
        { title: '단축키 안내 보기', sub: '키보드 단축키 도움말', run: () => btnOpenHelp && btnOpenHelp.click() }
    ];
    quickActions.forEach(a => entries.push(Object.assign({ group: '빠른 실행' }, a)));
    return entries;
}

function renderCommandPalette(query = '') {
    if (!cmdPaletteList) return;
    const q = (query || '').trim().toLowerCase();
    const all = buildCommandPaletteCatalog();
    cmdPaletteItems = q
        ? all.filter(it => it.title.toLowerCase().includes(q) || it.sub.toLowerCase().includes(q) || it.group.toLowerCase().includes(q))
        : all;
    cmdPaletteIdx = 0;
    cmdPaletteList.innerHTML = '';

    if (cmdPaletteItems.length === 0) {
        cmdPaletteList.innerHTML = '<div style="padding:20px; text-align:center; color:var(--text-muted); font-size:0.86rem;">일치하는 항목이 없습니다.</div>';
        return;
    }

    let lastGroup = '';
    cmdPaletteItems.forEach((it, idx) => {
        if (it.group !== lastGroup) {
            lastGroup = it.group;
            const gh = document.createElement('div');
            gh.className = 'cmd-palette-group-title';
            gh.textContent = lastGroup;
            cmdPaletteList.appendChild(gh);
        }
        const row = document.createElement('div');
        row.className = 'cmd-palette-item' + (idx === 0 ? ' selected' : '');
        row.dataset.idx = String(idx);
        row.innerHTML = `<span>${escapeHtml(it.title)}</span><span class="cmd-palette-sub">${escapeHtml(it.sub)}</span>`;
        row.onclick = () => {
            closeModal(cmdPaletteModal);
            it.run();
        };
        cmdPaletteList.appendChild(row);
    });
}

function openCommandPalette() {
    if (!cmdPaletteModal || !cmdPaletteInput) return;
    rememberModalFocus();
    cmdPaletteInput.value = '';
    renderCommandPalette('');
    cmdPaletteModal.classList.add('active');
    setTimeout(() => cmdPaletteInput.focus(), 30);
}

if (btnCmdPalette) btnCmdPalette.onclick = openCommandPalette;
if (cmdPaletteInput) {
    cmdPaletteInput.oninput = () => renderCommandPalette(cmdPaletteInput.value);
    cmdPaletteInput.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (cmdPaletteItems.length === 0) return;
            cmdPaletteIdx = (cmdPaletteIdx + (e.key === 'ArrowDown' ? 1 : cmdPaletteItems.length - 1)) % cmdPaletteItems.length;
            const rows = cmdPaletteList.querySelectorAll('.cmd-palette-item');
            rows.forEach((r, idx) => r.classList.toggle('selected', idx === cmdPaletteIdx));
            if (rows[cmdPaletteIdx]) rows[cmdPaletteIdx].scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'Enter') {
            e.preventDefault();
            const picked = cmdPaletteItems[cmdPaletteIdx];
            if (picked) {
                closeModal(cmdPaletteModal);
                picked.run();
            }
        }
    });
}

// 4. Subtitle Toolkit: Auto-Match Subtitle Filename & SMI -> SRT Client Converter
async function promptAutoMatchSubtitle(videoItem, subCandidates) {
    if (!videoItem || !subCandidates || subCandidates.length === 0) return;
    const vStem = videoItem.name.replace(/\.[^.]+$/, '');
    let chosen = subCandidates[0];
    if (subCandidates.length > 1) {
        const listStr = subCandidates.map((s, idx) => `${idx + 1}. ${s.name}`).join('\n');
        const ans = prompt(`'${videoItem.name}'에 연결할 자막 번호를 입력하세요:\n\n${listStr}`, '1');
        if (!ans) return;
        const pickIdx = parseInt(ans, 10) - 1;
        if (isNaN(pickIdx) || pickIdx < 0 || pickIdx >= subCandidates.length) {
            showToast('올바른 번호를 입력해 주세요.');
            return;
        }
        chosen = subCandidates[pickIdx];
    } else {
        if (!confirm(`자막 '${chosen.name}'의 이름을 '${vStem}.${chosen.ext}'(으)로 변경하여 영상과 자동 일치시킬까요?`)) {
            return;
        }
    }
    const newSubName = `${vStem}.${chosen.ext}`;
    if (newSubName === chosen.name) {
        showToast('이미 파일명이 일치합니다.');
        return;
    }
    try {
        const fd = new FormData();
        fd.append('path', chosen.rel_path);
        fd.append('new_name', newSubName);
        fd.append('_csrf', getCsrfToken());
        const res = await apiFetch('api.php?action=rename', {
            method: 'POST',
            headers: { 'X-CSRF-Token': getCsrfToken() },
            body: fd
        });
        if (res && res.success) {
            const parentDir = chosen.rel_path.includes('/') ? chosen.rel_path.substring(0, chosen.rel_path.lastIndexOf('/')) : '';
            const newPath = parentDir ? `${parentDir}/${newSubName}` : newSubName;
            pushUndoAction({ type: 'rename', newPath, oldName: chosen.name });
            showToast(`자막 일치 완료: ${newSubName}`, 5200, '실행 취소', () => performLastUndo());
            invalidateFolderCache();
            loadFolder(currentPath, false, true);
        } else {
            showToast(`자막 이름 변경 실패: ${(res && res.error) || '오류'}`);
        }
    } catch (e) {
        showToast('자막 이름 변경 중 오류가 발생했습니다.');
    }
}

function convertSmiTextToSrt(smiText) {
    const syncRe = /<sync\s+start\s*=\s*(\d+)[^>]*>/gi;
    const markers = [];
    let m;
    while ((m = syncRe.exec(smiText)) !== null) {
        markers.push({ ms: parseInt(m[1], 10), idx: m.index, endTag: syncRe.lastIndex });
    }
    const fmtSrtTime = (ms) => {
        const safe = Math.max(0, ms);
        const h = Math.floor(safe / 3600000);
        const mi = Math.floor((safe % 3600000) / 60000);
        const s = Math.floor((safe % 60000) / 1000);
        const r = safe % 1000;
        return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(r).padStart(3, '0')}`;
    };
    const cues = [];
    for (let i = 0; i < markers.length; i++) {
        const startMs = markers[i].ms;
        const nextIdx = (i + 1 < markers.length) ? markers[i + 1].idx : smiText.length;
        const endMs = (i + 1 < markers.length) ? markers[i + 1].ms : (startMs + 3000);
        let body = smiText.slice(markers[i].endTag, nextIdx);
        body = body.replace(/<\/body>[\s\S]*$/i, '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
        body = body.replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&').replace(/&quot;/gi, '"');
        const cleaned = body.split('\n').map(l => l.trim()).filter(Boolean).join('\n').trim();
        if (cleaned) {
            cues.push({ startMs, endMs: Math.max(startMs + 500, endMs), text: cleaned });
        }
    }
    return cues.map((c, idx) => `${idx + 1}\r\n${fmtSrtTime(c.startMs)} --> ${fmtSrtTime(c.endMs)}\r\n${c.text}\r\n`).join('\r\n');
}

const btnSubSmiToSrt = document.getElementById('btn-sub-smi-to-srt');
if (btnSubSmiToSrt) {
    btnSubSmiToSrt.onclick = async () => {
        if (!currentEditingPath || !textEditor) return;
        const srtContent = convertSmiTextToSrt(textEditor.value || '');
        if (!srtContent.trim()) {
            showToast('변환할 SMI 자막 싱크(<SYNC>) 항목을 찾지 못했습니다.');
            return;
        }
        const srtPath = currentEditingPath.replace(/\.(smi|sami)$/i, '.srt');
        const srtName = srtPath.split('/').pop();
        if (!confirm(`UTF-8 SRT 자막 파일 '${srtName}'(으)로 변환하여 같은 폴더에 저장할까요?`)) return;
        try {
            const fd = new FormData();
            fd.append('path', srtPath);
            fd.append('content', srtContent);
            fd.append('_csrf', getCsrfToken());
            const res = await apiFetch('api.php?action=save_text', {
                method: 'POST',
                headers: { 'X-CSRF-Token': getCsrfToken() },
                body: fd
            });
            if (res && res.success) {
                showToast(`SRT 변환 저장 완료: ${srtName}`);
                invalidateFolderCache();
                loadFolder(currentPath, false, true);
            } else {
                showToast(`SRT 저장 실패: ${(res && res.error) || '오류'}`);
            }
        } catch (e) {
            showToast('SRT 변환 저장 중 오류가 발생했습니다.');
        }
    };
}

// 5. 3-Stage Progressive Duplicate File Finder Modal
const duplicatesModal = document.getElementById('duplicates-modal');
const duplicatesModalBody = document.getElementById('duplicates-modal-body');
const duplicatesMetaBadge = document.getElementById('duplicates-meta-badge');
const btnDuplicates = document.getElementById('btn-duplicates');
const btnRefreshDuplicates = document.getElementById('btn-refresh-duplicates');

async function openDuplicatesModal() {
    if (!duplicatesModal || !duplicatesModalBody) return;
    rememberModalFocus();
    duplicatesModal.classList.add('active');
    if (duplicatesMetaBadge) duplicatesMetaBadge.textContent = '스캔 중...';
    duplicatesModalBody.innerHTML = `
        <div class="loading-state" style="padding: 32px 0;">
            <div class="spinner"></div>
            <p>'${escapeHtml(currentPath || 'shares')}' 하위에서 중복 파일을 분석하는 중...</p>
        </div>
    `;
    try {
        const data = await apiFetch(`api.php?action=duplicates&path=${encodeURIComponent(currentPath)}`);
        if (!data.success) {
            duplicatesModalBody.innerHTML = `<p style="color:var(--danger); padding:16px;">${escapeHtml(data.error || '스캔 실패')}</p>`;
            return;
        }
        if (duplicatesMetaBadge) {
            duplicatesMetaBadge.textContent = `${data.group_count || 0}그룹 · 절약 가능 ${data.total_wasted_formatted || '0 B'}`;
        }
        if (!data.groups || data.groups.length === 0) {
            duplicatesModalBody.innerHTML = `<div class="empty-state" style="padding: 36px 0;"><p>중복 파일이 발견되지 않았습니다. (${data.scanned_count || 0}개 검사 완료)</p></div>`;
            return;
        }
        duplicatesModalBody.innerHTML = '';
        data.groups.forEach(grp => {
            const card = document.createElement('div');
            card.className = 'dup-group-card';
            const head = document.createElement('div');
            head.className = 'dup-group-head';
            head.innerHTML = `<span><strong>${grp.count}개 동일</strong> · 파일당 ${escapeHtml(grp.size_formatted)} (낭비 ${escapeHtml(grp.wasted_formatted)})</span>`;
            const btnClean = document.createElement('button');
            btnClean.className = 'btn btn-danger btn-small';
            btnClean.textContent = `원본 남기고 ${grp.count - 1}개 휴지통 이동`;
            btnClean.onclick = async () => {
                const toTrash = grp.files.slice(1).map(f => f.rel_path);
                if (!confirm(`가장 오래된 원본 1개('${grp.files[0].name}')를 남기고 중복 파일 ${toTrash.length}개를 휴지통으로 이동할까요?`)) return;
                btnClean.disabled = true;
                await executeDelete(toTrash);
                openDuplicatesModal();
            };
            head.appendChild(btnClean);
            card.appendChild(head);

            grp.files.forEach((f, idx) => {
                const row = document.createElement('div');
                row.className = 'dup-file-row';
                const badge = idx === 0 ? '<span class="dup-orig-badge">원본 유지</span>' : '';
                row.innerHTML = `
                    <div class="dup-file-path" title="${escapeHtml(f.rel_path)}">${badge}${escapeHtml(f.rel_path)}</div>
                    <span style="font-size:0.74rem; color:var(--text-muted); flex-shrink:0;">${escapeHtml(f.mtime_formatted)}</span>
                `;
                card.appendChild(row);
            });
            duplicatesModalBody.appendChild(card);
        });
    } catch (e) {
        duplicatesModalBody.innerHTML = `<p style="color:var(--danger); padding:16px;">중복 파일 스캔 중 오류가 발생했습니다.</p>`;
    }
}
if (btnDuplicates) btnDuplicates.onclick = openDuplicatesModal;
if (btnRefreshDuplicates) btnRefreshDuplicates.onclick = openDuplicatesModal;

// 6. Inline Video Preview Modal (non-Public browser-playable videos)
function openInlineVideoPreview(item) {
    const vModal = document.getElementById('video-preview-modal');
    const vTitle = document.getElementById('video-preview-title');
    const vPlayer = document.getElementById('video-preview-player');
    const vDl = document.getElementById('btn-download-video-preview');
    if (!vModal || !vPlayer) {
        downloadItem(item.rel_path);
        return;
    }
    rememberModalFocus();
    if (vTitle) vTitle.textContent = item.name;
    if (vDl) vDl.onclick = () => downloadItem(item.rel_path);
    vPlayer.src = `api.php?action=download&inline=1&path=${encodeURIComponent(item.rel_path)}`;
    vModal.classList.add('active');
    vPlayer.play().catch(() => {});
}

// 7. Floating Audio Mini-Player Bar
const btnAudioMinimize = document.getElementById('btn-audio-minimize');
const audioMiniBar = document.getElementById('audio-mini-bar');
const audioMiniRestore = document.getElementById('audio-mini-restore');
const btnMiniPrev = document.getElementById('btn-mini-prev');
const btnMiniPlay = document.getElementById('btn-mini-play');
const btnMiniNext = document.getElementById('btn-mini-next');
const btnMiniExpand = document.getElementById('btn-mini-expand');
const btnMiniClose = document.getElementById('btn-mini-close');

function minimizeAudioModal() {
    if (!audioModal || !audioMiniBar) return;
    audioModal.classList.remove('active');
    audioMiniBar.style.display = 'flex';
    const miniTitle = document.getElementById('audio-mini-title');
    if (miniTitle && audioTrackName) miniTitle.textContent = audioTrackName.textContent || '-';
    syncAudioPlayVisuals(audioPlayer && !audioPlayer.paused);
}
function restoreAudioModal() {
    if (!audioModal || !audioMiniBar) return;
    audioMiniBar.style.display = 'none';
    audioModal.classList.add('active');
}
if (btnAudioMinimize) btnAudioMinimize.onclick = minimizeAudioModal;
if (audioMiniRestore) audioMiniRestore.onclick = restoreAudioModal;
if (btnMiniExpand) btnMiniExpand.onclick = restoreAudioModal;
if (btnMiniPrev) btnMiniPrev.onclick = () => stepAudioTrack(-1);
if (btnMiniNext) btnMiniNext.onclick = () => stepAudioTrack(1);
if (btnMiniPlay) {
    btnMiniPlay.onclick = () => {
        if (!audioPlayer) return;
        if (audioPlayer.paused) audioPlayer.play().catch(() => {});
        else audioPlayer.pause();
    };
}
if (btnMiniClose) {
    btnMiniClose.onclick = () => closeModal(audioModal);
}

// 8. Re-analyze Storage Button in System Modal
const btnReanalyzeStorage = document.getElementById('btn-reanalyze-storage');
if (btnReanalyzeStorage) {
    btnReanalyzeStorage.onclick = () => openSystemStatusModal(true);
}

// 9. Collapsible Desktop Lazy Folder Tree Sidebar
const folderSidebar = document.getElementById('folder-sidebar');
const folderSidebarTree = document.getElementById('folder-sidebar-tree');
const btnToggleSidebar = document.getElementById('btn-toggle-sidebar');
const btnCloseSidebar = document.getElementById('btn-close-sidebar');
const SIDEBAR_PREF_KEY = 'mycloud_explorer_sidebar_open';
let sidebarLoadedRoot = false;

async function loadSidebarLevel(parentRel, containerEl) {
    containerEl.innerHTML = '<div style="padding:4px 8px; font-size:0.74rem; color:var(--text-muted);">불러오는 중...</div>';
    try {
        const data = await apiFetch(`api.php?action=dir_tree&lazy=1&parent=${encodeURIComponent(parentRel)}`);
        containerEl.innerHTML = '';
        if (!data.success || !Array.isArray(data.folders) || data.folders.length === 0) {
            containerEl.innerHTML = '<div style="padding:4px 8px; font-size:0.74rem; color:var(--text-muted);">하위 폴더 없음</div>';
            return;
        }
        data.folders.forEach(f => {
            const node = document.createElement('div');
            node.className = 'sidebar-tree-node';
            const row = document.createElement('div');
            row.className = 'sidebar-tree-row' + (f.rel_path === currentPath ? ' active' : '');
            row.dataset.rel = f.rel_path;

            const expBtn = document.createElement('button');
            expBtn.type = 'button';
            expBtn.className = 'sidebar-tree-exp';
            expBtn.textContent = f.has_children ? '▸' : '·';
            expBtn.disabled = !f.has_children;

            const lbl = document.createElement('span');
            lbl.className = 'sidebar-tree-label';
            lbl.textContent = f.name;
            lbl.title = f.rel_path;

            row.appendChild(expBtn);
            row.appendChild(lbl);
            node.appendChild(row);

            const childBox = document.createElement('div');
            childBox.className = 'sidebar-tree-children';
            childBox.style.display = 'none';
            node.appendChild(childBox);

            let childrenLoaded = false;
            expBtn.onclick = async (e) => {
                e.stopPropagation();
                if (!f.has_children) return;
                const isOpen = childBox.style.display !== 'none';
                if (isOpen) {
                    childBox.style.display = 'none';
                    expBtn.classList.remove('expanded');
                } else {
                    childBox.style.display = 'flex';
                    expBtn.classList.add('expanded');
                    if (!childrenLoaded) {
                        childrenLoaded = true;
                        await loadSidebarLevel(f.rel_path, childBox);
                    }
                }
            };
            row.onclick = () => loadFolder(f.rel_path);
            containerEl.appendChild(node);
        });
    } catch (e) {
        containerEl.innerHTML = '<div style="padding:4px 8px; font-size:0.74rem; color:var(--danger);">로드 실패</div>';
    }
}

function highlightSidebarActive(relPath) {
    if (!folderSidebarTree) return;
    folderSidebarTree.querySelectorAll('.sidebar-tree-row').forEach(r => {
        r.classList.toggle('active', r.dataset.rel === relPath);
    });
}

function setFolderSidebarOpen(open) {
    if (!folderSidebar) return;
    folderSidebar.style.display = open ? 'block' : 'none';
    safeSetItem(SIDEBAR_PREF_KEY, open ? '1' : '0');
    if (open && !sidebarLoadedRoot && folderSidebarTree) {
        sidebarLoadedRoot = true;
        loadSidebarLevel('', folderSidebarTree);
    }
}
function toggleFolderSidebar() {
    if (!folderSidebar) return;
    setFolderSidebarOpen(folderSidebar.style.display === 'none');
}
if (btnToggleSidebar) btnToggleSidebar.onclick = toggleFolderSidebar;
if (btnCloseSidebar) btnCloseSidebar.onclick = () => setFolderSidebarOpen(false);
if (window.innerWidth > 900 && safeGetItem(SIDEBAR_PREF_KEY, '0') === '1') {
    setFolderSidebarOpen(true);
}

// 10. Modal A11y (role=dialog, aria-modal, Tab focus trap & focus restore) + Ctrl+K / Ctrl+Z
let lastFocusedBeforeModal = null;
function rememberModalFocus() {
    if (document.activeElement && document.activeElement !== document.body) {
        lastFocusedBeforeModal = document.activeElement;
    }
}
function restoreModalFocus() {
    if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === 'function' && document.contains(lastFocusedBeforeModal)) {
        try { lastFocusedBeforeModal.focus(); } catch (e) {}
        lastFocusedBeforeModal = null;
    }
}
document.querySelectorAll('.modal').forEach(m => {
    if (!m.getAttribute('role')) m.setAttribute('role', 'dialog');
    if (!m.getAttribute('aria-modal')) m.setAttribute('aria-modal', 'true');
});

window.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
    const isTyping = (tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target && e.target.isContentEditable));

    // Ctrl+K: Command Palette
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (cmdPaletteModal && cmdPaletteModal.classList.contains('active')) {
            closeModal(cmdPaletteModal);
        } else {
            openCommandPalette();
        }
        return;
    }

    // Ctrl+Z: Undo last rename / trash action (when not typing in an input)
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !isTyping) {
        const anyModal = document.querySelector('.modal.active');
        if (!anyModal && undoStack.length > 0) {
            e.preventDefault();
            performLastUndo();
            return;
        }
    }

    // Tab focus trap inside active modal
    if (e.key === 'Tab') {
        const activeModals = document.querySelectorAll('.modal.active');
        if (activeModals.length > 0) {
            const topModal = activeModals[activeModals.length - 1];
            const focusables = Array.from(topModal.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
                .filter(el => el.offsetParent !== null);
            if (focusables.length > 0) {
                const first = focusables[0];
                const last = focusables[focusables.length - 1];
                if (e.shiftKey && document.activeElement === first) {
                    e.preventDefault();
                    last.focus();
                } else if (!e.shiftKey && document.activeElement === last) {
                    e.preventDefault();
                    first.focus();
                }
            }
        }
    }
});

// =========================================================================
// DESIGNBOOKMARK MOTION STUDIES (Exact Spring Physics, Idle-Sleeping rAF)
// 1) Segmented Control Sliding Pill  2) Morphing Copy Button
// 3) Hold-to-Empty Trash Button      4) Command Palette Glide Highlight
// 5) File-Drop Spring Core
// =========================================================================
(function initDesignBookmarkMotion() {
    const reduceMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const makeSpring = (x, k, c) => ({ x, v: 0, t: x, k, c: reduceMotion() ? 2 * Math.sqrt(k) : c });
    const stepSpring = (s, dt) => {
        const a = -s.k * (s.x - s.t) - s.c * s.v;
        s.v += a * dt;
        s.x += s.v * dt;
    };
    const isSettled = (s) => Math.abs(s.x - s.t) < 0.003 && Math.abs(s.v) < 0.003;
    const clampVal = (v, a, b) => Math.max(a, Math.min(b, v));

    // 1. Segmented Control Sliding Spring Pill (seg.js: k=300, c=20 + velocity squash/stretch)
    function attachSpringPill(container, btnSelector) {
        if (!container) return;
        const hl = document.createElement('span');
        hl.className = 'db-seg-hl';
        hl.setAttribute('aria-hidden', 'true');
        container.classList.add('has-spring-hl');
        container.insertBefore(hl, container.firstChild);

        const X = makeSpring(0, 300, 20);
        const Y = makeSpring(0, 300, 22);
        const W = makeSpring(0, 300, 24);
        const H = makeSpring(0, 300, 24);
        let initialized = false;
        let rafId = 0;
        let last = 0;

        const activeSel = btnSelector.split(',').map(s => s.trim() + '.active').join(', ');
        function syncTarget(snap = false) {
            const active = container.querySelector(activeSel);
            if (!active || active.offsetWidth === 0) {
                hl.style.opacity = '0';
                return;
            }
            hl.style.opacity = '1';
            X.t = active.offsetLeft;
            Y.t = active.offsetTop;
            W.t = active.offsetWidth;
            H.t = active.offsetHeight;
            if (!initialized || snap || reduceMotion()) {
                X.x = X.t; X.v = 0;
                Y.x = Y.t; Y.v = 0;
                W.x = W.t; W.v = 0;
                H.x = H.t; H.v = 0;
                initialized = true;
                render();
                return;
            }
            wake();
        }

        function render() {
            const sp = clampVal(Math.abs(X.v) / 1400, 0, 0.22);
            hl.style.width = Math.max(0, W.x).toFixed(2) + 'px';
            hl.style.height = Math.max(0, H.x).toFixed(2) + 'px';
            hl.style.transform = `translate(${X.x.toFixed(2)}px, ${Y.x.toFixed(2)}px) scale(${(1 + sp).toFixed(4)}, ${(1 - sp * 0.5).toFixed(4)})`;
        }

        function tick(now) {
            rafId = 0;
            const dt = Math.min((now - last) / 1000, 1 / 30);
            last = now;
            for (let k = 0; k < 4; k++) {
                const sdt = dt / 4;
                stepSpring(X, sdt); stepSpring(Y, sdt); stepSpring(W, sdt); stepSpring(H, sdt);
            }
            render();
            if (!isSettled(X) || !isSettled(Y) || !isSettled(W) || !isSettled(H)) {
                rafId = requestAnimationFrame(tick);
            }
        }

        function wake() {
            if (!rafId) {
                last = performance.now();
                rafId = requestAnimationFrame(tick);
            }
        }

        const mo = new MutationObserver(() => syncTarget(false));
        mo.observe(container, { attributes: true, subtree: true, attributeFilter: ['class'] });
        window.addEventListener('resize', () => syncTarget(true));
        requestAnimationFrame(() => syncTarget(true));
    }

    attachSpringPill(document.querySelector('.sort-toggle'), '.btn-sort');
    attachSpringPill(document.querySelector('.layout-toggle'), '#btn-view-grid, #btn-view-list');
    attachSpringPill(document.getElementById('category-filters'), '.filter-chip');

    // 2. Morphing Copy Button (copy.js: R=260/20, I=420/18, RW=300/24)
    const copyBtn = document.getElementById('btn-copy-path');
    if (copyBtn) {
        const iCopy = copyBtn.querySelector('.db-i-copy');
        const iOk = copyBtn.querySelector('.db-i-ok');
        const roll = copyBtn.querySelector('.db-cp-roll');
        const wEl = copyBtn.querySelector('.db-cp-w');
        if (iCopy && iOk && roll && wEl && wEl.children.length >= 2) {
            const [lblA, lblB] = wEl.children;
            const R = makeSpring(0, 260, 20);
            const I = makeSpring(0, 420, 18);
            const RW = makeSpring(0, 300, 24);
            let resetTimer = null;
            let rafId = 0;
            let last = 0;

            const measureW = (el, fb) => Math.max(fb, el.getBoundingClientRect().width || el.offsetWidth || fb);
            function renderCopy() {
                if (RW.x > 0) roll.style.width = RW.x.toFixed(2) + 'px';
                wEl.style.transform = `translateY(${(-18 * R.x).toFixed(2)}px)`;
                const iv = clampVal(I.x, -0.2, 1.2);
                iCopy.style.opacity = clampVal(1 - iv * 1.6, 0, 1).toFixed(3);
                iCopy.style.transform = `scale(${(1 - 0.5 * clampVal(iv, 0, 1)).toFixed(3)}) rotate(${(-40 * clampVal(iv, 0, 1)).toFixed(1)}deg)`;
                iOk.style.opacity = clampVal(iv * 1.6 - 0.4, 0, 1).toFixed(3);
                iOk.style.transform = `scale(${(0.4 + 0.6 * iv).toFixed(3)})`;
            }
            function tickCopy(now) {
                rafId = 0;
                const dt = Math.min((now - last) / 1000, 1 / 30);
                last = now;
                for (let k = 0; k < 4; k++) {
                    const sdt = dt / 4;
                    stepSpring(R, sdt); stepSpring(I, sdt); stepSpring(RW, sdt);
                }
                renderCopy();
                if (!isSettled(R) || !isSettled(I) || !isSettled(RW)) {
                    rafId = requestAnimationFrame(tickCopy);
                }
            }
            function wakeCopy() {
                if (!rafId) {
                    last = performance.now();
                    rafId = requestAnimationFrame(tickCopy);
                }
            }
            requestAnimationFrame(() => {
                const w0 = measureW(lblA, 24);
                RW.x = RW.t = w0;
                renderCopy();
            });
            copyBtn.addEventListener('click', () => {
                const w0 = measureW(lblA, 24);
                const w1 = measureW(lblB, 36);
                if (!RW.x) RW.x = w0;
                R.t = 1; I.t = 1; RW.t = w1;
                wakeCopy();
                if (resetTimer) clearTimeout(resetTimer);
                resetTimer = setTimeout(() => {
                    R.t = 0; I.t = 0; RW.t = w0;
                    wakeCopy();
                }, 1800);
            });
        }
    }

    // 3. Hold-to-Empty Trash Button (hold.js: 1.1s hold, release=260/14, shake=620/18)
    const holdBtn = document.getElementById('btn-empty-trash');
    if (holdBtn) {
        const fillEl = holdBtn.querySelector('.db-hold-fill');
        const topLabel = holdBtn.querySelector('.db-hold-label.top');
        const baseLabel = holdBtn.querySelector('.db-hold-label.base');
        const chkEl = holdBtn.querySelector('.db-hold-check');
        if (fillEl && topLabel && baseLabel && chkEl) {
            const HOLD_SEC = 1.1;
            const P = makeSpring(0, 260, 14);
            const SX = makeSpring(0, 620, 18);
            const CK = makeSpring(0, 520, 16);
            let mode = 'idle'; // 'idle' | 'holding' | 'done'
            let rafId = 0;
            let last = 0;
            let holdStartAt = 0;

            function renderHold() {
                const pv = clampVal(P.x, 0, 1);
                fillEl.style.transform = `scaleX(${pv.toFixed(4)})`;
                topLabel.style.clipPath = `inset(0 ${((1 - pv) * 100).toFixed(2)}% 0 0)`;
                holdBtn.style.transform = `translateX(${SX.x.toFixed(2)}px) scale(${mode === 'holding' ? 0.97 : 1})`;
                const cv = clampVal(CK.x, 0, 1.2);
                chkEl.style.opacity = clampVal(cv, 0, 1).toFixed(3);
                chkEl.style.transform = `scale(${(0.4 + 0.6 * cv).toFixed(3)})`;
                const hideLbl = mode === 'done' ? '0' : '1';
                baseLabel.style.opacity = hideLbl;
                topLabel.style.opacity = hideLbl;
            }

            async function finishHold() {
                mode = 'done';
                P.x = P.t = 1; P.v = 0;
                CK.t = 1;
                holdBtn.classList.add('is-done');
                wakeHold();
                await emptyTrashBin(true);
                setTimeout(() => {
                    mode = 'idle';
                    holdBtn.classList.remove('is-done');
                    P.x = P.t = 0; P.v = 0;
                    CK.x = CK.t = 0; CK.v = 0;
                    renderHold();
                }, 1300);
            }

            function tickHold(now) {
                rafId = 0;
                const dt = Math.min((now - last) / 1000, 1 / 30);
                last = now;
                if (mode === 'holding') {
                    P.x = clampVal(P.x + dt / HOLD_SEC, 0, 1);
                    P.t = P.x;
                    P.v = 0;
                    if (P.x >= 1) {
                        finishHold();
                        return;
                    }
                } else {
                    for (let k = 0; k < 4; k++) {
                        const sdt = dt / 4;
                        stepSpring(P, sdt);
                        stepSpring(SX, sdt);
                        stepSpring(CK, sdt);
                    }
                }
                renderHold();
                if (mode === 'holding' || !isSettled(P) || !isSettled(SX) || !isSettled(CK)) {
                    rafId = requestAnimationFrame(tickHold);
                }
            }

            function wakeHold() {
                if (!rafId) {
                    last = performance.now();
                    rafId = requestAnimationFrame(tickHold);
                }
            }

            function startHold(e) {
                if (mode === 'done') return;
                if (e && e.button !== undefined && e.button !== 0) return;
                mode = 'holding';
                holdStartAt = performance.now();
                wakeHold();
            }

            function cancelHold() {
                if (mode !== 'holding') return;
                const elapsed = performance.now() - holdStartAt;
                mode = 'idle';
                P.t = 0;
                SX.v = 110; // gentle "no" shake
                if (elapsed < 450) {
                    showToast('1초간 길게 누르고 있으면 휴지통이 완전히 비워집니다.');
                }
                wakeHold();
            }

            holdBtn.addEventListener('pointerdown', (e) => {
                startHold(e);
                try { holdBtn.setPointerCapture(e.pointerId); } catch (err) {}
            });
            holdBtn.addEventListener('pointerup', cancelHold);
            holdBtn.addEventListener('pointercancel', cancelHold);
            holdBtn.addEventListener('keydown', (e) => {
                if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
                    e.preventDefault();
                    startHold();
                }
            });
            holdBtn.addEventListener('keyup', (e) => {
                if (e.key === 'Enter' || e.key === ' ') cancelHold();
            });
            renderHold();
        }
    }

    // 4. Command Palette Spring Glide Highlight (cmdk.js: HY=420/30)
    const cmdList = document.getElementById('cmd-palette-list');
    if (cmdList) {
        cmdList.classList.add('has-cmdk-hl');
        const hl = document.createElement('span');
        hl.className = 'db-cmdk-hl';
        hl.setAttribute('aria-hidden', 'true');
        const HY = makeSpring(0, 420, 30);
        const HH = makeSpring(36, 420, 30);
        let rafId = 0;
        let last = 0;
        let hasHl = false;

        function ensureHl() {
            if (!hl.parentNode) cmdList.insertBefore(hl, cmdList.firstChild);
        }
        function renderCmdHl() {
            hl.style.transform = `translateY(${HY.x.toFixed(2)}px)`;
            hl.style.height = Math.max(0, HH.x).toFixed(2) + 'px';
        }
        function tickCmd(now) {
            rafId = 0;
            const dt = Math.min((now - last) / 1000, 1 / 30);
            last = now;
            for (let k = 0; k < 4; k++) {
                const sdt = dt / 4;
                stepSpring(HY, sdt); stepSpring(HH, sdt);
            }
            renderCmdHl();
            if (!isSettled(HY) || !isSettled(HH)) {
                rafId = requestAnimationFrame(tickCmd);
            }
        }
        function moveCmdHl(row, snap = false) {
            ensureHl();
            if (!row) {
                hl.style.opacity = '0';
                hasHl = false;
                return;
            }
            hl.style.opacity = '1';
            HY.t = row.offsetTop;
            HH.t = row.offsetHeight || 36;
            if (!hasHl || snap || reduceMotion()) {
                HY.x = HY.t; HY.v = 0;
                HH.x = HH.t; HH.v = 0;
                hasHl = true;
                renderCmdHl();
                return;
            }
            if (!rafId) {
                last = performance.now();
                rafId = requestAnimationFrame(tickCmd);
            }
        }

        const mo = new MutationObserver(() => {
            ensureHl();
            const selRow = cmdList.querySelector('.cmd-palette-item.selected');
            moveCmdHl(selRow, !hasHl);
        });
        mo.observe(cmdList, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
        cmdList.addEventListener('mouseover', (e) => {
            const row = e.target.closest('.cmd-palette-item');
            if (row) moveCmdHl(row, false);
        });
    }

    // 5. File-Drop Spring Core Pop-In (drop.js: ZS=380/16, CS=420/14)
    const dragOv = document.getElementById('drag-overlay');
    const dropZoneCard = document.getElementById('db-drop-zone');
    const dropCore = document.getElementById('db-drop-core');
    if (dragOv && dropZoneCard && dropCore) {
        const ZS = makeSpring(1, 380, 16);
        const CS = makeSpring(1, 420, 14);
        let rafId = 0;
        let last = 0;

        function tickDrop(now) {
            rafId = 0;
            const dt = Math.min((now - last) / 1000, 1 / 30);
            last = now;
            for (let k = 0; k < 4; k++) {
                const sdt = dt / 4;
                stepSpring(ZS, sdt); stepSpring(CS, sdt);
            }
            dropZoneCard.style.transform = `scale(${ZS.x.toFixed(4)})`;
            dropCore.style.transform = `scale(${CS.x.toFixed(4)})`;
            if (!isSettled(ZS) || !isSettled(CS)) {
                rafId = requestAnimationFrame(tickDrop);
            }
        }
        const mo = new MutationObserver(() => {
            if (dragOv.classList.contains('active') && !reduceMotion()) {
                ZS.x = 0.9; ZS.v = 0; ZS.t = 1;
                CS.x = 0.72; CS.v = 0; CS.t = 1;
                if (!rafId) {
                    last = performance.now();
                    rafId = requestAnimationFrame(tickDrop);
                }
            }
        });
        mo.observe(dragOv, { attributes: true, attributeFilter: ['class'] });
    }
    // 6. Compact "More Tools" Dropdown Popover
    const btnMoreTools = document.getElementById('btn-more-tools');
    const moreToolsMenu = document.getElementById('more-tools-menu');
    const moreToolsWrap = document.getElementById('more-tools-wrap');
    if (btnMoreTools && moreToolsMenu) {
        const closeMoreMenu = () => {
            moreToolsMenu.classList.remove('open');
            btnMoreTools.setAttribute('aria-expanded', 'false');
        };
        btnMoreTools.addEventListener('click', (e) => {
            e.stopPropagation();
            const willOpen = !moreToolsMenu.classList.contains('open');
            moreToolsMenu.classList.toggle('open', willOpen);
            btnMoreTools.setAttribute('aria-expanded', String(willOpen));
        });
        moreToolsMenu.addEventListener('click', (e) => {
            if (e.target.closest('select, option, .more-menu-policy-row')) {
                e.stopPropagation();
                return;
            }
            if (e.target.closest('button.more-menu-item, label.more-menu-item')) {
                closeMoreMenu();
            }
        });
        document.addEventListener('click', (e) => {
            if (moreToolsWrap && !moreToolsWrap.contains(e.target)) {
                closeMoreMenu();
            }
        });
        window.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') closeMoreMenu();
        });
    }

    // 7. Mobile Minimalist Controls & 2-Way Sync
    const btnMobUp = document.getElementById('btn-mob-up');
    if (btnMobUp && btnUp) {
        const syncUp = () => { btnMobUp.disabled = btnUp.disabled; };
        btnMobUp.addEventListener('click', () => { if (!btnUp.disabled) btnUp.click(); });
        new MutationObserver(syncUp).observe(btnUp, { attributes: true, attributeFilter: ['disabled'] });
        syncUp();
    }

    const btnMobSelAll = document.getElementById('btn-mob-select-all');
    const btnMobCopyPath = document.getElementById('btn-mob-copy-path');
    const btnMobEditPath = document.getElementById('btn-mob-edit-path');
    if (btnMobSelAll) btnMobSelAll.addEventListener('click', () => toggleSelectAll());
    if (btnMobCopyPath && btnCopyPath) btnMobCopyPath.addEventListener('click', () => btnCopyPath.click());
    if (btnMobEditPath && btnEditPath) btnMobEditPath.addEventListener('click', () => btnEditPath.click());

    const mobCatSel = document.getElementById('mobile-category-select');
    const catFiltersEl = document.getElementById('category-filters');
    if (mobCatSel && catFiltersEl) {
        const catLabels = { all: '전체', video: '영상', image: '사진', audio: '오디오', text: '문서·자막', other: '압축·기타' };
        const syncMobCat = () => {
            Array.from(mobCatSel.options).forEach(opt => {
                const cntEl = document.getElementById(`count-${opt.value}`);
                const cnt = cntEl ? cntEl.textContent : '0';
                opt.textContent = `${catLabels[opt.value] || opt.value} (${cnt})`;
            });
            const activeChip = catFiltersEl.querySelector('.filter-chip.active');
            if (activeChip && activeChip.dataset.category) {
                mobCatSel.value = activeChip.dataset.category;
            }
        };
        mobCatSel.addEventListener('change', () => {
            const chip = catFiltersEl.querySelector(`.filter-chip[data-category="${mobCatSel.value}"]`);
            if (chip) chip.click();
        });
        new MutationObserver(syncMobCat).observe(catFiltersEl, { childList: true, subtree: true, characterData: true, attributes: true });
        syncMobCat();
    }

    const mobSortBtn = document.getElementById('mobile-sort-cycle');
    const sortToggleEl = document.querySelector('.sort-toggle');
    if (mobSortBtn && sortToggleEl) {
        const sortSeq = ['name', 'mtime', 'size'];
        const sortNames = { name: '이름', mtime: '날짜', size: '크기' };
        const syncMobSort = () => {
            const arrow = (sortOrder === 'asc') ? '▲' : '▼';
            mobSortBtn.textContent = `${sortNames[sortField] || '이름'} ${arrow}`;
        };
        mobSortBtn.addEventListener('click', () => {
            if (sortField === 'name' && sortOrder === 'asc') {
                setSort('name');
            } else {
                const nextIdx = (sortSeq.indexOf(sortField) + 1) % sortSeq.length;
                setSort(sortSeq[nextIdx]);
            }
            syncMobSort();
        });
        new MutationObserver(syncMobSort).observe(sortToggleEl, { subtree: true, attributes: true, characterData: true });
        syncMobSort();
    }

    const mobViewBtn = document.getElementById('mobile-view-toggle');
    const mobIconGrid = document.getElementById('mob-icon-grid');
    const mobIconList = document.getElementById('mob-icon-list');
    if (mobViewBtn && btnViewGrid && btnViewList) {
        const syncMobView = () => {
            const isList = (viewMode === 'list');
            if (mobIconGrid) mobIconGrid.style.display = isList ? 'block' : 'none';
            if (mobIconList) mobIconList.style.display = isList ? 'none' : 'block';
        };
        mobViewBtn.addEventListener('click', () => {
            if (viewMode === 'list') btnViewGrid.click();
            else btnViewList.click();
            syncMobView();
        });
        const layoutToggleEl = document.querySelector('.layout-toggle');
        if (layoutToggleEl) {
            new MutationObserver(syncMobView).observe(layoutToggleEl, { subtree: true, attributes: true });
        }
        syncMobView();
    }

    const mobDiskPill = document.getElementById('mobile-disk-pill');
    const mobDiskText = document.getElementById('mobile-disk-text');
    const diskTextEl = document.getElementById('disk-text');
    if (mobDiskPill && mobDiskText && diskTextEl) {
        const syncMobDisk = () => {
            const raw = (diskTextEl.textContent || '').trim();
            mobDiskText.textContent = raw.replace(/\s*여유.*$/, '').replace(/\s*\(.*\)$/, '') || '-- GB';
        };
        mobDiskPill.addEventListener('click', () => openSystemStatusModal(false));
        new MutationObserver(syncMobDisk).observe(diskTextEl, { childList: true, characterData: true, subtree: true });
        syncMobDisk();
    }
})();

// Mobile Swipe-Back / History API Modal Guard & PWA Registration
(function initExplorerHistoryAndPwa() {
    let modalHistoryDepth = 0;
    let isClosingModalFromPopstate = false;

    const modalOverlays = Array.from(document.querySelectorAll('.modal-overlay'));
    modalOverlays.forEach((modal) => {
        let wasActive = modal.classList.contains('active');
        const obs = new MutationObserver(() => {
            const isActive = modal.classList.contains('active');
            if (isActive && !wasActive) {
                modalHistoryDepth++;
                try {
                    window.history.pushState({ explorerModal: modal.id || 'modal' }, '', window.location.href);
                } catch (e) {}
            } else if (!isActive && wasActive) {
                if (!isClosingModalFromPopstate && modalHistoryDepth > 0) {
                    modalHistoryDepth--;
                    if (window.history.state && window.history.state.explorerModal) {
                        try { window.history.back(); } catch (e) {}
                    }
                }
            }
            wasActive = isActive;
        });
        obs.observe(modal, { attributes: true, attributeFilter: ['class'] });
    });

    window.addEventListener('popstate', () => {
        const activeModals = Array.from(document.querySelectorAll('.modal-overlay.active'));
        if (activeModals.length > 0) {
            isClosingModalFromPopstate = true;
            if (modalHistoryDepth > 0) modalHistoryDepth--;
            const topModal = activeModals[activeModals.length - 1];
            try {
                closeModal(topModal);
            } finally {
                setTimeout(() => { isClosingModalFromPopstate = false; }, 0);
            }
        }
    });

    if ('serviceWorker' in navigator) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('sw.js').catch(() => {});
        });
    }
})();

// Initial boot
if (viewMode === 'list') {
    btnViewList.classList.add('active');
    btnViewGrid.classList.remove('active');
    if (btnGridSize) btnGridSize.style.display = 'none';
}
updateSortUI();
renderFavoritesUI();
const initPath = getPathFromHash();
loadFolder(initPath);
