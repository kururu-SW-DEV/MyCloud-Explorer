<?php
/**
 * MyCloud Explorer API - Ultra-lightweight secure File Management API for WD My Cloud Gen 1
 * Hardened against Path Traversal, WebShell Uploads, Stored XSS, CSRF, Symlink recursion,
 * Data Loss (System & Root Shares protection), Character Encoding issues, and DoS / Resource Leaks.
 */

error_reporting(0);
setlocale(LC_ALL, 'en_US.UTF-8', 'C.UTF-8', 'ko_KR.UTF-8');

// Security Headers
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-cache, no-store, must-revalidate');
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: SAMEORIGIN');
header('Content-Security-Policy: frame-ancestors \'self\';');
header('X-XSS-Protection: 1; mode=block');
header('Referrer-Policy: strict-origin-when-cross-origin');
header('Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()');
header('X-Robots-Tag: noindex, nofollow, noarchive');

$baseDir = realpath('/shares');
if ($baseDir === false) {
    $baseDir = '/shares';
}

// UTF-8 / Multibyte safe shell argument wrapper (prevents Debian Wheezy LC_CTYPE=C escapeshellarg character dropping)
function safeShellArg($arg) {
    return "'" . str_replace("'", "'\''", $arg) . "'";
}

function isWithinBaseDir($resolved, $base) {
    return $resolved === $base || strpos($resolved, $base . '/') === 0;
}

// UTF-8 Sanitizer for PHP 5.4 JSON Encoding (prevents silent crash on legacy CP949 Korean filenames)
function ensureUtf8($item) {
    if (is_array($item)) {
        $clean = array();
        foreach ($item as $k => $v) {
            $cleanKey = ensureUtf8($k);
            $clean[$cleanKey] = ensureUtf8($v);
        }
        return $clean;
    }
    if (is_string($item)) {
        if (!mb_check_encoding($item, 'UTF-8')) {
            $conv = @iconv('CP949', 'UTF-8//IGNORE', $item);
            if ($conv !== false && mb_check_encoding($conv, 'UTF-8')) {
                return $conv;
            }
            return mb_convert_encoding($item, 'UTF-8', 'UTF-8');
        }
        return $item;
    }
    return $item;
}

// Pure-PHP Hangul Jamo NFD (macOS) -> NFC normalizer (fast early-exit when no Jamo UTF-8 lead bytes)
function normalizeKoreanNfc($str) {
    if (!is_string($str) || $str === '') return $str;
    if (strpos($str, "\xE1\x84") === false && strpos($str, "\xE1\x85") === false) {
        return $str;
    }
    $len = strlen($str);
    $out = '';
    $i = 0;
    while ($i < $len) {
        $b0 = ord($str[$i]);
        // Check 3-byte UTF-8 Hangul Choseong U+1100..U+1112 (E1 84 80..92)
        if ($b0 === 0xE1 && $i + 5 < $len && ord($str[$i + 1]) === 0x84) {
            $b2 = ord($str[$i + 2]);
            if ($b2 >= 0x80 && $b2 <= 0x92) {
                // Check following Jungseong U+1161..U+1175 (E1 85 A1..B5)
                if (ord($str[$i + 3]) === 0xE1 && ord($str[$i + 4]) === 0x85) {
                    $v2 = ord($str[$i + 5]);
                    if ($v2 >= 0xA1 && $v2 <= 0xB5) {
                        $L = $b2 - 0x80;
                        $V = $v2 - 0xA1;
                        $T = 0;
                        $step = 6;
                        // Optional Jongseong U+11A8..U+11C2 (E1 86 A8..BF or E1 87 80..82)
                        if ($i + 8 < $len && ord($str[$i + 6]) === 0xE1) {
                            $t1 = ord($str[$i + 7]);
                            $t2 = ord($str[$i + 8]);
                            if ($t1 === 0x86 && $t2 >= 0xA8 && $t2 <= 0xBF) {
                                $T = ($t2 - 0xA8) + 1;
                                $step = 9;
                            } elseif ($t1 === 0x87 && $t2 >= 0x80 && $t2 <= 0x82) {
                                $T = (0xBF - 0xA8 + 1) + ($t2 - 0x80) + 1;
                                $step = 9;
                            }
                        }
                        $cp = 0xAC00 + ($L * 21 + $V) * 28 + $T;
                        $out .= chr(0xE0 | ($cp >> 12)) . chr(0x80 | (($cp >> 6) & 0x3F)) . chr(0x80 | ($cp & 0x3F));
                        $i += $step;
                        continue;
                    }
                }
            }
        }
        $out .= $str[$i];
        $i++;
    }
    return $out;
}

function invalidateStorageCache($baseDir) {
    $cacheFile = $baseDir . '/.explorer_cache_storage.json';
    if (file_exists($cacheFile)) {
        @unlink($cacheFile);
    }
}

// Upload conflict resolver: 'rename' (default), 'skip', or 'backup_overwrite'
function resolveUploadConflict($targetDir, $fileName, $policy, $baseDir) {
    $dest = $targetDir . '/' . $fileName;
    if (!file_exists($dest)) {
        return array('dest' => $dest, 'name' => $fileName, 'skip' => false);
    }
    if ($policy === 'skip') {
        return array('dest' => $dest, 'name' => $fileName, 'skip' => true);
    }
    if ($policy === 'backup_overwrite') {
        $trashDir = $baseDir . '/.explorer_trash';
        if (!is_dir($trashDir)) {
            @mkdir($trashDir, 0777, true);
            @chmod($trashDir, 0777);
            @chgrp($trashDir, 'share');
        }
        if (is_dir($trashDir) && !is_dir($dest) && !is_link($dest)) {
            $itemSize = (float)getSafeFileSize($dest);
            $trashId = date('Ymd_His') . '_' . substr(md5($dest . microtime(true) . mt_rand()), 0, 8);
            $dataDest = $trashDir . '/' . $trashId . '.data';
            $metaDest = $trashDir . '/' . $trashId . '.meta.json';
            if (@rename($dest, $dataDest)) {
                $meta = array(
                    'id' => $trashId,
                    'orig_rel' => ltrim(substr($dest, strlen($baseDir)), '/'),
                    'name' => ensureUtf8($fileName),
                    'is_dir' => false,
                    'size' => $itemSize,
                    'size_formatted' => formatBytes($itemSize),
                    'deleted_at' => time(),
                    'deleted_formatted' => date('Y-m-d H:i')
                );
                @file_put_contents($metaDest, json_encode($meta, JSON_UNESCAPED_UNICODE));
                return array('dest' => $dest, 'name' => $fileName, 'skip' => false, 'backed_up' => true);
            }
        }
        return array('dest' => $dest, 'name' => $fileName, 'skip' => false);
    }
    // Default: 'rename' (auto-number)
    $dotPos = strrpos($fileName, '.');
    $stem = ($dotPos !== false && $dotPos > 0) ? substr($fileName, 0, $dotPos) : $fileName;
    $extPart = ($dotPos !== false && $dotPos > 0) ? substr($fileName, $dotPos) : '';
    $n = 2;
    while (file_exists($targetDir . '/' . $stem . ' (' . $n . ')' . $extPart) && $n < 999) {
        $n++;
    }
    $newName = $stem . ' (' . $n . ')' . $extPart;
    return array('dest' => $targetDir . '/' . $newName, 'name' => $newName, 'skip' => false, 'renamed' => true);
}

function jsonResponse($data, $statusCode = 200) {
    http_response_code($statusCode);
    $data = ensureUtf8($data);
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

// -------------------------------------------------------------
// SECURITY GUARDS
// -------------------------------------------------------------

// Protected directories: System, firmware & web applications cannot be modified or exploited via Explorer
// Optimized with static realpath cache to eliminate thousands of redundant filesystem syscalls during recursive scans
function isProtectedPath($path) {
    static $protected = null;
    if ($protected === null) {
        $rawList = array(
            realpath('/shares/webexplorer'),
            realpath('/shares/webplayer'),
            realpath('/DataVolume/shares/webexplorer'),
            realpath('/DataVolume/shares/webplayer'),
            realpath('/DataVolume/shares/.wdmc'),
            realpath('/DataVolume/shares/.wdphotos'),
            realpath('/shares/twonky'),
            realpath('/shares/lost+found'),
            '/shares/webexplorer',
            '/shares/webplayer',
            '/DataVolume/shares/webexplorer',
            '/DataVolume/shares/webplayer',
            '/DataVolume/shares/.wdmc',
            '/DataVolume/shares/.wdphotos',
            '/shares/twonky',
            '/shares/lost+found',
            '/DataVolume/shares/twonky',
            '/DataVolume/shares/lost+found',
            '/etc', '/var', '/usr', '/root', '/bin', '/sbin', '/proc', '/sys', '/dev'
        );
        $protected = array();
        foreach ($rawList as $item) {
            if ($item !== false && $item !== '' && !in_array($item, $protected, true)) {
                $protected[] = $item;
            }
        }
    }
    if (!is_string($path) || $path === '') return false;
    // Fast string prefix check before costly realpath() syscall
    foreach ($protected as $p) {
        if ($path === $p || strpos($path, $p . '/') === 0) {
            return true;
        }
    }
    // Only invoke realpath if path contains '..' or symlink ambiguity
    if (strpos($path, '..') !== false) {
        $real = @realpath($path);
        if ($real !== false && $real !== $path) {
            foreach ($protected as $p) {
                if ($real === $p || strpos($real, $p . '/') === 0) {
                    return true;
                }
            }
        }
    }
    return false;
}

// Windows/Samba/Linux safe filename validator
function isValidFileName($name) {
    if ($name === '' || $name === '.' || $name === '..') return false;
    if (strlen($name) > 255) return false;
    // Cannot start with dot (hidden/system config files)
    if ($name[0] === '.') return false;
    // Cannot end with dot or space (illegal in Windows/NTFS/Samba)
    $lastChar = substr($name, -1);
    if ($lastChar === '.' || $lastChar === ' ') return false;
    // Illegal characters
    if (preg_match('/[\x00-\x1f\x7f]/', $name)) return false;
    if (preg_match('/[\\/:\*\?"<>\|]/', $name)) return false;
    // Trojan Source & Bidi override characters defense (CVE-2021-42574)
    if (preg_match('/[\x{200E}\x{200F}\x{202A}-\x{202E}\x{2066}-\x{2069}]/u', $name)) return false;
    // Reserved Windows device names
    $baseUpper = strtoupper(pathinfo($name, PATHINFO_FILENAME));
    $reserved = array('CON', 'PRN', 'AUX', 'NUL', 'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9', 'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9');
    if (in_array($baseUpper, $reserved)) return false;
    return true;
}

// Dangerous executable web extensions (prevents WebShell uploads and multi-extension bypass)
function hasDangerousExtension($fileName) {
    $lower = strtolower($fileName);
    if ($lower === '.user.ini' || $lower === '.htaccess' || $lower === '.htpasswd' || substr($lower, -9) === '.user.ini') {
        return true;
    }
    $dangerous = array(
        'php', 'php3', 'php4', 'php5', 'php7', 'php8', 'phtml', 'pht', 'phps', 'phar',
        'inc', 'htaccess', 'htpasswd', 'cgi', 'pl', 'sh', 'bash', 'shtml', 'shtm', 'asp', 'aspx', 'jsp', 'jspx', 'war', 'phtm'
    );
    $parts = explode('.', $lower);
    if (count($parts) < 2) return false;
    // Check final extension
    $ext = end($parts);
    if (in_array($ext, $dangerous)) return true;
    // Multi-extension check (Apache mod_mime right-to-left execution vulnerability)
    foreach ($parts as $p) {
        if (in_array($p, $dangerous, true)) {
            return true;
        }
    }
    return false;
}

function isDangerousExtension($ext) {
    $dangerous = array('php', 'php3', 'php4', 'php5', 'php7', 'php8', 'phtml', 'pht', 'phps', 'phar', 'inc', 'htaccess', 'htpasswd', 'cgi', 'pl', 'sh', 'bash', 'shtml', 'shtm', 'asp', 'aspx', 'jsp', 'jspx', 'war', 'phtm');
    return in_array(strtolower($ext), $dangerous);
}

// Constant-time string comparison to prevent timing side-channel attacks on CSRF token
function timingSafeEquals($known, $user) {
    if (!is_string($known) || !is_string($user)) return false;
    $len = strlen($known);
    if ($len !== strlen($user) || $len === 0) return false;
    $res = 0;
    for ($i = 0; $i < $len; $i++) {
        $res |= (ord($known[$i]) ^ ord($user[$i]));
    }
    return $res === 0;
}

// Whitelisted text/code/subtitle file extensions
function isAllowedTextExtension($ext) {
    $allowed = array(
        'txt', 'log', 'md', 'smi', 'srt', 'ass', 'ssa', 'vtt',
        'json', 'xml', 'conf', 'ini', 'cfg', 'yaml', 'yml', 'csv', 'tsv',
        'py', 'js', 'css', 'html', 'htm'
    );
    return in_array(strtolower($ext), $allowed);
}

// 64-bit safe fast integer/loop formatBytes (avoids heavy log/pow on 650MHz ARMv7)
function formatBytes($bytes, $precision = 1) {
    $bytes = (float)$bytes;
    if ($bytes <= 0) return '0 B';
    $units = array('B', 'KB', 'MB', 'GB', 'TB');
    $i = 0;
    while ($bytes >= 1024 && $i < 4) {
        $bytes /= 1024;
        $i++;
    }
    return round($bytes, $i === 0 ? 0 : $precision) . ' ' . $units[$i];
}

// 64-bit safe file size helper (zero shell forks for files <= 4GB via st_blocks check)
function getSafeFileSize($fullPath, $ext = '') {
    $st = @stat($fullPath);
    if ($st === false) {
        $size = @filesize($fullPath);
        if ($size !== false && $size > 0) {
            return sprintf('%u', $size);
        }
        return '0';
    }
    $rawSize = $st['size'];
    // In 32-bit PHP, sprintf('%u') accurately handles up to 4,294,967,295 bytes (4GB) with 0 shell forks.
    // Only if allocated filesystem blocks exceed 4GB (st_blocks * 512 > 4GB), shell out to stat command.
    if (isset($st['blocks']) && ($st['blocks'] * 512.0 > 4294967296.0)) {
        $cmd = 'export LC_ALL=C.UTF-8 && timeout 3 stat -c "%s" -- ' . safeShellArg($fullPath) . ' 2>/dev/null';
        $out = trim(@shell_exec($cmd));
        if ($out !== '' && ctype_digit($out)) {
            return $out;
        }
    }
    return sprintf('%u', $rawSize);
}

// Pre-flight disk space check (reserves 50MB safety margin so NAS root/data volume never hits 100% full)
function hasEnoughDiskSpace($baseDir, $requiredBytes = 0) {
    $free = (float) @disk_free_space($baseDir);
    if ($free <= 0) return true;
    return $free > ((float)$requiredBytes + 52428800.0);
}

// -------------------------------------------------------------
// STRICT HTTP METHOD & CSRF PROTECTION (DOUBLE-SUBMIT + SAMESITE)
// -------------------------------------------------------------
$cookieName = 'EXPLORER_CSRF';
if (empty($_COOKIE[$cookieName])) {
    $csrfToken = function_exists('openssl_random_pseudo_bytes')
        ? bin2hex(openssl_random_pseudo_bytes(16))
        : md5(uniqid(mt_rand(), true));
    $isHttps = (isset($_SERVER['HTTPS']) && strtolower($_SERVER['HTTPS']) === 'on') || (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && strtolower($_SERVER['HTTP_X_FORWARDED_PROTO']) === 'https');
    $cookiePath = '/explorer; SameSite=Lax';
    setcookie($cookieName, $csrfToken, 0, $cookiePath, '', $isHttps, false);
    $_COOKIE[$cookieName] = $csrfToken;
} else {
    $csrfToken = $_COOKIE[$cookieName];
}

$action = isset($_REQUEST['action']) ? trim($_REQUEST['action']) : 'list';
$readOnlyActions = array('list', 'download', 'thumb', 'read_text', 'item_info', 'checksum', 'search', 'recent', 'large_files', 'duplicates', 'trash_list', 'dir_tree', 'archive_list', 'system_status', 'upload_chunk_status');

// Detect POST request truncated by post_max_size
if ($_SERVER['REQUEST_METHOD'] === 'POST' && empty($_POST) && empty($_FILES) && isset($_SERVER['CONTENT_LENGTH']) && (float)$_SERVER['CONTENT_LENGTH'] > 0) {
    $maxPost = ini_get('post_max_size');
    jsonResponse(array(
        'success' => false,
        'error' => "전송 데이터가 서버 허용 용량(post_max_size: {$maxPost})을 초과했습니다."
    ), 413);
}

// State-changing actions MUST use POST and pass Origin + CSRF verification (blocks GET CSRF bypass)
if (!in_array($action, $readOnlyActions) || $_SERVER['REQUEST_METHOD'] === 'POST') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        jsonResponse(array('success' => false, 'error' => '보안 정책상 상태 변경 작업은 POST 요청만 허용됩니다.'), 405);
    }

    // 1. Origin / Referer verification (case-insensitive & proxy host compliant)
    $origin = !empty($_SERVER['HTTP_ORIGIN']) ? $_SERVER['HTTP_ORIGIN'] : (!empty($_SERVER['HTTP_REFERER']) ? $_SERVER['HTTP_REFERER'] : '');
    if (!empty($origin)) {
        $parsedOrigin = strtolower((string)parse_url($origin, PHP_URL_HOST));
        $serverHost = !empty($_SERVER['HTTP_HOST']) ? strtolower(explode(':', $_SERVER['HTTP_HOST'])[0]) : '';
        $forwardedHost = !empty($_SERVER['HTTP_X_FORWARDED_HOST']) ? strtolower(explode(':', $_SERVER['HTTP_X_FORWARDED_HOST'])[0]) : '';
        $allowedHosts = array('127.0.0.1', 'localhost', $serverHost);
        if (!empty($_SERVER['SERVER_NAME'])) {
            $allowedHosts[] = strtolower($_SERVER['SERVER_NAME']);
        }
        if (!empty($_SERVER['SERVER_ADDR'])) {
            $allowedHosts[] = strtolower($_SERVER['SERVER_ADDR']);
        }
        if ($forwardedHost !== '') {
            $allowedHosts[] = $forwardedHost;
        }
        if ($parsedOrigin !== '' && !in_array($parsedOrigin, $allowedHosts, true)) {
            jsonResponse(array('success' => false, 'error' => '교차 출처 위조 요청(CSRF)이 감지되어 차단되었습니다.'), 403);
        }
    }

    // 2. Timing-safe CSRF Token verification
    $submittedToken = '';
    if (!empty($_SERVER['HTTP_X_CSRF_TOKEN'])) {
        $submittedToken = $_SERVER['HTTP_X_CSRF_TOKEN'];
    } elseif (!empty($_POST['_csrf'])) {
        $submittedToken = $_POST['_csrf'];
    }

    if (empty($submittedToken) || empty($csrfToken) || !timingSafeEquals($csrfToken, $submittedToken)) {
        jsonResponse(array(
            'success' => false,
            'error' => '보안 토큰(CSRF)이 유효하지 않습니다. 페이지를 새로고침(F5) 후 다시 시도해 주세요.'
        ), 403);
    }
}

$relPath = isset($_REQUEST['path']) ? trim($_REQUEST['path']) : '';
$relPath = preg_replace('#/+#', '/', ltrim(str_replace('\\', '/', $relPath), '/'));
$relPath = trim($relPath);

// Strict Path Traversal & Stream Wrapper defense: Reject any path with '..', null bytes, or URI schemes (phar://, php://, etc.)
if (strpos($relPath, '..') !== false || strpos($relPath, "\0") !== false || preg_match('#^[a-zA-Z0-9+.-]+://#', $relPath)) {
    jsonResponse(array('success' => false, 'error' => '상위 경로 참조(..) 또는 스트림 프로토콜은 보안상 엄격히 금지되어 있습니다.'), 400);
}
$decodedRel = rawurldecode($relPath);
if (strpos($decodedRel, '..') !== false || strpos($decodedRel, "\0") !== false) {
    jsonResponse(array('success' => false, 'error' => '이중 인코딩 상위 경로 참조는 보안상 금지되어 있습니다.'), 400);
}

// Resolve target path safely (check symlink BEFORE realpath() dereferences it)
$rawTargetPath = $baseDir . ($relPath !== '' ? '/' . $relPath : '');
if ($relPath !== '' && is_link($rawTargetPath) && $action !== 'delete') {
    jsonResponse(array('success' => false, 'error' => '심볼릭 링크는 보안 정책상 직접 열람하거나 수정할 수 없습니다.'), 403);
}
$fullPath = realpath($rawTargetPath);
if ($fullPath === false || !isWithinBaseDir($fullPath, $baseDir)) {
    if ($action === 'delete' && $relPath !== '' && is_link($rawTargetPath)) {
        $fullPath = $rawTargetPath;
    } elseif (in_array($action, array('create_folder', 'create_file', 'upload', 'upload_chunk', 'upload_chunk_abort', 'upload_chunk_status', 'save_text', 'trash_list', 'trash_restore', 'trash_delete', 'trash_empty'))) {
        if (in_array($action, array('trash_list', 'trash_restore', 'trash_delete', 'trash_empty', 'upload_chunk_status'))) {
            $fullPath = $baseDir;
        } else {
            $parentRel = dirname($relPath);
            if ($parentRel === '.' || $parentRel === '') {
                $parentFull = $baseDir;
            } else {
                $parentFull = realpath($baseDir . '/' . $parentRel);
            }
            if ($parentFull === false || !isWithinBaseDir($parentFull, $baseDir)) {
                jsonResponse(array('success' => false, 'error' => '접근 권한이 없거나 유효하지 않은 상위 경로입니다.'), 403);
            }
            $fullPath = $baseDir . '/' . $relPath;
        }
    } else {
        jsonResponse(array('success' => false, 'error' => '존재하지 않거나 접근할 수 없는 경로입니다.'), 404);
    }
}

// -------------------------------------------------------------
// 1. LIST DIRECTORY (SMART ON-DEMAND BATCH STAT OPTIMIZED)
// -------------------------------------------------------------
if ($action === 'list') {
    if (isProtectedPath($fullPath)) {
        jsonResponse(array('success' => false, 'error' => '시스템 보호 폴더에는 접근할 수 없습니다.'), 403);
    }
    if (!is_dir($fullPath)) {
        jsonResponse(array('success' => false, 'error' => '폴더가 아닙니다.'), 400);
    }

    $trashDir = $baseDir . '/.explorer_trash';
    $dirMtime = (int)@filemtime($fullPath);
    $trashMtime = is_dir($trashDir) ? (int)@filemtime($trashDir) : 0;
    $listEtag = sprintf('W/"%x-%x-%s"', $dirMtime, $trashMtime, substr(md5($relPath), 0, 8));
    header('ETag: ' . $listEtag);
    header('Cache-Control: private, no-cache');
    $clientEtag = isset($_SERVER['HTTP_IF_NONE_MATCH']) ? trim($_SERVER['HTTP_IF_NONE_MATCH']) : '';
    if ($clientEtag !== '' && $clientEtag === $listEtag && empty($_REQUEST['nocache'])) {
        http_response_code(304);
        exit;
    }

    $items = @scandir($fullPath);
    if ($items === false) {
        jsonResponse(array('success' => false, 'error' => '폴더를 읽을 수 없습니다.'), 500);
    }

    $dirs = array();
    $files = array();
    $ignoreList = array('.', '..', '.DS_Store', 'Thumbs.db', 'desktop.ini', '.AppleDouble', 'webexplorer', 'webplayer', 'lost+found', 'twonky');
    $statTargets = array();
    $rawFileMeta = array();

    foreach ($items as $item) {
        if (in_array($item, $ignoreList) || $item[0] === '.') continue;

        $itemFull = $fullPath . '/' . $item;
        if (is_link($itemFull)) continue;
        $itemRel = ($relPath ? $relPath . '/' : '') . $item;
        $isDir = is_dir($itemFull);

        if ($isDir) {
            $mtime = @filemtime($itemFull) ?: 0;
            $dirs[] = array(
                'name' => $item,
                'rel_path' => $itemRel,
                'is_dir' => true,
                'is_protected' => ($fullPath === $baseDir),
                'mtime' => $mtime,
                'mtime_formatted' => date('Y-m-d H:i', $mtime)
            );
        } else {
            $dotPos = strrpos($item, '.');
            $ext = ($dotPos !== false) ? strtolower(substr($item, $dotPos + 1)) : '';
            $st = @stat($itemFull);
            $fSize = $st ? $st['size'] : 0;
            $fMtime = ($st && isset($st['mtime'])) ? $st['mtime'] : 0;
            if ($st && isset($st['blocks']) && ($st['blocks'] * 512.0 > 4294967296.0)) {
                $statTargets[] = safeShellArg($itemFull);
            }
            $rawFileMeta[] = array(
                'name' => $item,
                'rel_path' => $itemRel,
                'full' => $itemFull,
                'ext' => $ext,
                'fsize' => $fSize,
                'mtime' => $fMtime
            );
        }
    }

    // Targeted on-demand stat: Only stat the exact >4GB overflow candidate files in safe chunks
    $batchSizes = array();
    if (!empty($statTargets)) {
        $chunks = array_chunk($statTargets, 40);
        foreach ($chunks as $chunk) {
            $statCmd = 'export LC_ALL=C.UTF-8 && timeout 5 stat -c "%s\t%n" -- ' . implode(' ', $chunk) . ' 2>/dev/null';
            $statOut = @shell_exec($statCmd);
            if ($statOut) {
                $lines = explode("\n", trim($statOut));
                foreach ($lines as $line) {
                    $parts = explode("\t", $line, 2);
                    if (count($parts) === 2 && ctype_digit(trim($parts[0]))) {
                        $batchSizes[basename($parts[1])] = trim($parts[0]);
                    }
                }
            }
        }
    }

    $videoExtList = array('mp4', 'mkv', 'webm', 'mov', 'avi', 'm4v', 'flv', 'wmv', 'ts');
    $subExtList = array('smi', 'sami', 'srt', 'ass', 'ssa', 'vtt');
    $folderSubs = array();
    foreach ($rawFileMeta as $fm) {
        if (in_array($fm['ext'], $subExtList, true)) {
            $dp = strrpos($fm['name'], '.');
            $sb = ($dp !== false) ? substr($fm['name'], 0, $dp) : $fm['name'];
            $sbNfc = normalizeKoreanNfc($sb);
            $folderSubs[] = array('base' => $sbNfc, 'len' => strlen($sbNfc), 'ext' => $fm['ext']);
        }
    }
    $hasFolderSubs = !empty($folderSubs);

    foreach ($rawFileMeta as $fm) {
        $item = $fm['name'];
        if (isset($batchSizes[$item])) {
            $sizeStr = $batchSizes[$item];
        } else {
            $sizeStr = sprintf('%u', $fm['fsize']);
        }

        $matchedSubExts = array();
        if ($hasFolderSubs && in_array($fm['ext'], $videoExtList, true)) {
            $dp = strrpos($item, '.');
            $vBase = ($dp !== false) ? substr($item, 0, $dp) : $item;
            $vBaseNfc = normalizeKoreanNfc($vBase);
            $vLen = strlen($vBaseNfc);
            foreach ($folderSubs as $fs) {
                $sLen = $fs['len'];
                $matched = false;
                if ($sLen === $vLen) {
                    $matched = (strcasecmp($fs['base'], $vBaseNfc) === 0);
                } elseif ($sLen > $vLen && strncasecmp($fs['base'], $vBaseNfc, $vLen) === 0) {
                    $nc = $fs['base'][$vLen];
                    $matched = ($nc === '.' || $nc === '_' || $nc === '-' || $nc === ' ' || $nc === '[' || $nc === '(');
                }
                if ($matched && !in_array($fs['ext'], $matchedSubExts, true)) {
                    $matchedSubExts[] = $fs['ext'];
                }
            }
        }

        $fileEntry = array(
            'name' => $item,
            'rel_path' => $fm['rel_path'],
            'is_dir' => false,
            'size' => (float)$sizeStr,
            'size_str' => $sizeStr,
            'size_formatted' => formatBytes($sizeStr),
            'ext' => $fm['ext'],
            'mtime' => $fm['mtime'],
            'mtime_formatted' => date('Y-m-d H:i', $fm['mtime'])
        );
        if (!empty($matchedSubExts)) {
            $fileEntry['sub_exts'] = $matchedSubExts;
        }
        $files[] = $fileEntry;
    }

    $trashCount = 0;
    if (is_dir($trashDir)) {
        $tEntries = @scandir($trashDir);
        if ($tEntries) {
            foreach ($tEntries as $te) {
                if (substr($te, -10) === '.meta.json') $trashCount++;
            }
        }
    }

    $totalSpace = @disk_total_space($baseDir) ?: 0;
    $freeSpace = @disk_free_space($baseDir) ?: 0;
    $usedSpace = $totalSpace - $freeSpace;

    $parentPath = null;
    if ($relPath !== '') {
        $p = dirname($relPath);
        $parentPath = ($p === '.' || $p === '') ? '' : $p;
    }

    jsonResponse(array(
        'success' => true,
        'current_path' => $relPath,
        'parent_path' => $parentPath,
        'dirs' => $dirs,
        'files' => $files,
        'trash_count' => $trashCount,
        'disk' => array(
            'total' => $totalSpace,
            'free' => $freeSpace,
            'used' => $usedSpace,
            'total_formatted' => formatBytes($totalSpace),
            'free_formatted' => formatBytes($freeSpace),
            'used_formatted' => formatBytes($usedSpace),
            'percent' => $totalSpace > 0 ? round(($usedSpace / $totalSpace) * 100, 1) : 0
        )
    ));
}

// -------------------------------------------------------------
// 2. CREATE FOLDER (WITH SAMBA SHARE GROUP PERMISSIONS)
// -------------------------------------------------------------
if ($action === 'create_folder') {
    if ($fullPath === $baseDir) {
        jsonResponse(array('success' => false, 'error' => '최상위 공유 폴더 루트(shares)에는 직접 폴더를 생성할 수 없습니다. 공유 폴더(Public 등) 내부에서 생성해 주세요.'), 403);
    }
    if (!is_dir($fullPath)) {
        jsonResponse(array('success' => false, 'error' => '폴더를 생성할 대상 위치가 유효한 폴더가 아닙니다.'), 400);
    }
    if (!hasEnoughDiskSpace($baseDir, 0)) {
        jsonResponse(array('success' => false, 'error' => '디스크 여유 공간이 부족합니다. (최소 50MB 여유 공간 필요)'), 507);
    }
    $folderName = isset($_POST['name']) ? trim($_POST['name']) : '';
    if (!isValidFileName($folderName)) {
        jsonResponse(array('success' => false, 'error' => '올바르지 않은 폴더 이름입니다. (금지 문자: \\ / : * ? " < > | 및 선두 점, 후두 점/공백 불가)'), 400);
    }

    $newDir = $fullPath . '/' . $folderName;
    if (!isWithinBaseDir($newDir, $baseDir)) {
        jsonResponse(array('success' => false, 'error' => '폴더 생성 경로가 허용 범위를 벗어납니다.'), 403);
    }
    if (isProtectedPath($newDir)) {
        jsonResponse(array('success' => false, 'error' => '시스템 보호 구역 내에는 폴더를 생성할 수 없습니다.'), 403);
    }

    if (file_exists($newDir)) {
        jsonResponse(array('success' => false, 'error' => '이미 동일한 이름의 폴더나 파일이 존재합니다.'), 400);
    }

    if (@mkdir($newDir, 0777)) {
        @chmod($newDir, 0777);
        @chgrp($newDir, 'share');
        jsonResponse(array('success' => true, 'message' => '폴더가 생성되었습니다.'));
    } else {
        jsonResponse(array('success' => false, 'error' => '폴더 생성 실패. 쓰기 권한을 확인하세요.'), 500);
    }
}

// -------------------------------------------------------------
// 3. RENAME ITEM (CRITICAL PROTECTION FOR ROOT & PUBLIC SHARE)
// -------------------------------------------------------------
if ($action === 'rename') {
    if (is_link($fullPath)) {
        jsonResponse(array('success' => false, 'error' => '심볼릭 링크는 이름을 변경할 수 없습니다.'), 403);
    }
    if ($fullPath === $baseDir || (dirname($fullPath) === $baseDir && is_dir($fullPath))) {
        jsonResponse(array('success' => false, 'error' => '최상위 공유 폴더(shares)는 이름을 변경할 수 없습니다.'), 403);
    }

    $newName = isset($_POST['new_name']) ? trim($_POST['new_name']) : '';
    if ($newName === basename($fullPath)) {
        jsonResponse(array('success' => true, 'message' => '변경 사항이 없습니다.'));
    }

    if (!isValidFileName($newName)) {
        jsonResponse(array('success' => false, 'error' => '올바르지 않은 새 이름입니다. (금지 문자: \\ / : * ? " < > | 및 선두 점, 후두 점/공백 불가)'), 400);
    }

    $parentDir = dirname($fullPath);
    $targetPath = $parentDir . '/' . $newName;

    if (!isWithinBaseDir($targetPath, $baseDir)) {
        jsonResponse(array('success' => false, 'error' => '변경할 경로가 허용 범위를 벗어납니다.'), 403);
    }
    if (isProtectedPath($fullPath) || isProtectedPath($targetPath)) {
        jsonResponse(array('success' => false, 'error' => '시스템 보호 구역 내의 항목은 이름을 변경할 수 없습니다.'), 403);
    }

    // Disallow renaming to executable web extensions
    if (hasDangerousExtension($newName)) {
        jsonResponse(array('success' => false, 'error' => '보안 정책상 웹 스크립트 확장자로는 변경할 수 없습니다.'), 403);
    }

    if (file_exists($targetPath)) {
        jsonResponse(array('success' => false, 'error' => '동일한 이름의 파일 또는 폴더가 이미 존재합니다.'), 400);
    }

    if (@rename($fullPath, $targetPath)) {
        jsonResponse(array('success' => true, 'message' => '이름이 변경되었습니다.'));
    } else {
        jsonResponse(array('success' => false, 'error' => '이름 변경에 실패했습니다.'), 500);
    }
}

// -------------------------------------------------------------
// 4. DELETE ITEM (SYMLINK SAFE & BATCH SIZE GUARD)
// -------------------------------------------------------------
if ($action === 'delete') {
    @set_time_limit(300);
    $items = isset($_POST['items']) ? $_POST['items'] : array();
    if (!is_array($items) || empty($items)) {
        if ($relPath) {
            $items = array($relPath);
        } else {
            jsonResponse(array('success' => false, 'error' => '삭제할 항목이 지정되지 않았습니다.'), 400);
        }
    }

    // Bound maximum delete batch size to prevent DoS
    $items = array_slice(array_unique($items), 0, 500);

    $deletedCount = 0;
    $errors = array();

    if (!function_exists('rrmdir')) {
        function rrmdir($dir, $depth = 1) {
            if ($depth > 25) return false;
            if (is_link($dir)) {
                return @unlink($dir);
            }
            if (is_dir($dir)) {
                $objects = @scandir($dir);
                if ($objects === false) return false;
                foreach ($objects as $object) {
                    if (connection_aborted()) return false;
                    if ($object !== "." && $object !== "..") {
                        $target = $dir . "/" . $object;
                        if (isProtectedPath($target)) continue;
                        if (is_link($target)) {
                            @unlink($target);
                        } elseif (is_dir($target)) {
                            rrmdir($target, $depth + 1);
                        } else {
                            @unlink($target);
                        }
                    }
                }
                return @rmdir($dir);
            }
            return false;
        }
    }

    $permanent = (isset($_POST['permanent']) && $_POST['permanent'] == '1');
    $trashDir = $baseDir . '/.explorer_trash';
    $trashedItems = array();
    if (!$permanent && !is_dir($trashDir)) {
        @mkdir($trashDir, 0777, true);
        @chmod($trashDir, 0777);
        @chgrp($trashDir, 'share');
    }

    foreach ($items as $itemRel) {
        $itemRel = ltrim(str_replace('\\', '/', $itemRel), '/');
        if ($itemRel === '' || strpos($itemRel, '..') !== false || strpos($itemRel, "\0") !== false) {
            $errors[] = $itemRel . ': 상위 경로 참조 불가';
            continue;
        }

        // Check symlink BEFORE realpath() so deleting a symlink only unlinks the link itself, never its target
        $rawItemPath = $baseDir . '/' . $itemRel;
        if (is_link($rawItemPath)) {
            $parentReal = realpath(dirname($rawItemPath));
            if ($parentReal === false || !isWithinBaseDir($parentReal, $baseDir) || isProtectedPath($parentReal) || $parentReal === $baseDir) {
                $errors[] = $itemRel . ': 보호된 경로의 링크는 삭제할 수 없습니다.';
                continue;
            }
            if (@unlink($rawItemPath)) $deletedCount++;
            else $errors[] = $itemRel . ': 링크 삭제 실패';
            continue;
        }

        $itemFull = realpath($rawItemPath);
        if ($itemFull === false || $itemFull === $baseDir || !isWithinBaseDir($itemFull, $baseDir)) {
            $errors[] = $itemRel . ': 접근할 수 없는 경로';
            continue;
        }

        // Protect primary root share and top-level shares from catastrophic accidental deletion
        if ($itemFull === $baseDir || (dirname($itemFull) === $baseDir && is_dir($itemFull))) {
            $errors[] = $itemRel . ': 최상위 공유 폴더는 삭제할 수 없습니다.';
            continue;
        }

        if (isProtectedPath($itemFull)) {
            $errors[] = $itemRel . ': 보호된 시스템 경로 (삭제 불가)';
            continue;
        }

        if (!$permanent && is_dir($trashDir)) {
            $isDirItem = is_dir($itemFull);
            $itemSize = 0.0;
            if ($isDirItem) {
                $duOut = trim(@shell_exec('export LC_ALL=C.UTF-8 && timeout 2 du -sb -P -- ' . safeShellArg($itemFull) . ' 2>/dev/null'));
                if ($duOut !== '') $itemSize = (float)strtok($duOut, "\t ");
            } else {
                $itemSize = (float)getSafeFileSize($itemFull);
            }
            $trashId = date('Ymd_His') . '_' . substr(md5($itemFull . microtime(true) . mt_rand()), 0, 8);
            $dataDest = $trashDir . '/' . $trashId . '.data';
            $metaDest = $trashDir . '/' . $trashId . '.meta.json';
            if (@rename($itemFull, $dataDest)) {
                $origRel = ltrim(substr($itemFull, strlen($baseDir)), '/');
                $meta = array(
                    'id' => $trashId,
                    'orig_rel' => $origRel,
                    'name' => ensureUtf8(basename($itemFull)),
                    'is_dir' => $isDirItem,
                    'size' => $itemSize,
                    'size_formatted' => ($isDirItem && $itemSize <= 0) ? '폴더' : formatBytes($itemSize),
                    'deleted_at' => time(),
                    'deleted_formatted' => date('Y-m-d H:i')
                );
                @file_put_contents($metaDest, json_encode($meta, JSON_UNESCAPED_UNICODE));
                $trashedItems[] = array('id' => $trashId, 'orig_rel' => $origRel, 'name' => $meta['name']);
                $deletedCount++;
            } else {
                $errors[] = $itemRel . ': 휴지통 이동 실패';
            }
            continue;
        }

        if (is_dir($itemFull)) {
            if (rrmdir($itemFull)) $deletedCount++;
            else $errors[] = $itemRel . ': 폴더 삭제 실패';
        } else {
            if (@unlink($itemFull)) $deletedCount++;
            else $errors[] = $itemRel . ': 파일 삭제 실패';
        }
    }

    if ($deletedCount > 0) {
        invalidateStorageCache($baseDir);
    }

    jsonResponse(array(
        'success' => $deletedCount > 0,
        'deleted' => $deletedCount,
        'trashed' => !$permanent,
        'trash_items' => $trashedItems,
        'errors' => $errors
    ));
}

// -------------------------------------------------------------
// 5. UPLOAD FILE (WINDOWS BACKSLASH NORM & WEBSHELL DEFENSE)
// -------------------------------------------------------------
if ($action === 'upload') {
    @set_time_limit(600);
    if (!isset($_FILES['file'])) {
        jsonResponse(array('success' => false, 'error' => '업로드된 파일 데이터가 전송되지 않았습니다.'), 400);
    }

    $uploadErr = $_FILES['file']['error'];
    if ($uploadErr !== UPLOAD_ERR_OK) {
        $maxUpload = ini_get('upload_max_filesize');
        switch ($uploadErr) {
            case UPLOAD_ERR_INI_SIZE:
            case UPLOAD_ERR_FORM_SIZE:
                $msg = "파일 크기가 서버 허용 한도(upload_max_filesize: {$maxUpload})를 초과했습니다.";
                break;
            case UPLOAD_ERR_PARTIAL:
                $msg = "파일 업로드가 도중에 중단되었습니다. 다시 시도해 주세요.";
                break;
            case UPLOAD_ERR_NO_FILE:
                $msg = "업로드할 파일이 선택되지 않았습니다.";
                break;
            case UPLOAD_ERR_NO_TMP_DIR:
                $msg = "서버 임시 폴더(tmp)를 찾을 수 없습니다.";
                break;
            case UPLOAD_ERR_CANT_WRITE:
                $msg = "서버 디스크에 파일을 쓸 수 없습니다. (디스크 용량 부족 또는 쓰기 권한 확인)";
                break;
            case UPLOAD_ERR_EXTENSION:
                $msg = "서버 보안 확장에 의해 파일 업로드가 차단되었습니다.";
                break;
            default:
                $msg = "알 수 없는 업로드 오류 발생 (코드: {$uploadErr})";
                break;
        }
        jsonResponse(array('success' => false, 'error' => $msg), 400);
    }

    $targetDir = is_dir($fullPath) ? $fullPath : dirname($fullPath);
    if ($targetDir === $baseDir) {
        jsonResponse(array('success' => false, 'error' => '최상위 공유 루트(shares)에는 파일을 직접 업로드할 수 없습니다. 하위 공유 폴더(Public 등) 내부를 이용해 주세요.'), 403);
    }
    if (isProtectedPath($targetDir)) {
        jsonResponse(array('success' => false, 'error' => '보안 보호 구역 내에는 파일을 업로드할 수 없습니다.'), 403);
    }

    $uploadedSize = isset($_FILES['file']['size']) ? (float)$_FILES['file']['size'] : 0.0;
    if (!hasEnoughDiskSpace($baseDir, $uploadedSize)) {
        @unlink($_FILES['file']['tmp_name']);
        jsonResponse(array('success' => false, 'error' => 'NAS 디스크 여유 공간이 부족합니다. (시스템 안정성을 위해 최소 50MB 여유 공간 필요)'), 507);
    }

    // Optional relative subdirectory support for Folder Drag & Drop / Folder Upload
    $relSubDir = isset($_POST['rel_dir']) ? trim($_POST['rel_dir']) : '';
    if ($relSubDir !== '') {
        $relSubDir = preg_replace('#/+#', '/', trim(str_replace('\\', '/', $relSubDir), '/'));
        if (strpos($relSubDir, '..') !== false || strpos($relSubDir, "\0") !== false) {
            jsonResponse(array('success' => false, 'error' => '폴더 업로드 경로에 상위 참조(..)는 허용되지 않습니다.'), 400);
        }
        $subParts = explode('/', $relSubDir);
        if (count($subParts) > 12) {
            jsonResponse(array('success' => false, 'error' => '폴더 업로드 중첩 깊이가 허용 한도(12단계)를 초과했습니다.'), 400);
        }
        $curSub = $targetDir;
        foreach ($subParts as $seg) {
            if ($seg === '') continue;
            if (!isValidFileName($seg)) {
                jsonResponse(array('success' => false, 'error' => '유효하지 않은 하위 폴더 이름입니다: ' . $seg), 400);
            }
            $curSub .= '/' . $seg;
            if (is_link($curSub) || isProtectedPath($curSub)) {
                jsonResponse(array('success' => false, 'error' => '보안 보호 경로 또는 심볼릭 링크에는 폴더를 생성할 수 없습니다.'), 403);
            }
            if (!is_dir($curSub)) {
                if (@mkdir($curSub, 0777)) {
                    @chmod($curSub, 0777);
                    @chgrp($curSub, 'share');
                } else {
                    jsonResponse(array('success' => false, 'error' => '하위 폴더 생성에 실패했습니다: ' . $seg), 500);
                }
            }
        }
        $targetDir = $curSub;
    }

    // Normalize Windows path separators (e.g. C:\path\file.jpg sent by legacy clients)
    $rawName = str_replace('\\', '/', $_FILES['file']['name']);
    $fileName = basename($rawName);

    if (!isValidFileName($fileName)) {
        jsonResponse(array('success' => false, 'error' => '허용되지 않는 특수문자 또는 제어문자가 포함된 파일명입니다.'), 400);
    }

    // WebShell Defense: Block executable scripts & multi-extension bypass
    if (hasDangerousExtension($fileName)) {
        jsonResponse(array('success' => false, 'error' => '보안 정책에 따라 PHP 및 웹 실행 스크립트 파일은 업로드할 수 없습니다.'), 403);
    }

    // Malicious SVG Stored XSS Defense: Inspect uploaded .svg content for active scripts/handlers
    if (strtolower(substr($fileName, -4)) === '.svg') {
        $svgSample = @file_get_contents($_FILES['file']['tmp_name'], false, null, 0, 524288);
        if ($svgSample !== false && preg_match('/(<script|javascript:|onload\s*=|onerror\s*=|onclick\s*=|onmouseover\s*=|onfocus\s*=|onunload\s*=|data:\s*text\/html|<iframe|<object|<embed|<foreignObject|<animate|<!ENTITY|SYSTEM|PUBLIC)/i', $svgSample)) {
            @unlink($_FILES['file']['tmp_name']);
            jsonResponse(array('success' => false, 'error' => '보안 위협(SVG 내부 악성 스크립트 또는 외부 리소스 태그)이 감지되어 업로드가 차단되었습니다.'), 403);
        }
    }

    $conflictPolicy = isset($_POST['conflict']) ? trim($_POST['conflict']) : 'rename';
    if (!in_array($conflictPolicy, array('rename', 'skip', 'backup_overwrite'), true)) {
        $conflictPolicy = 'rename';
    }
    $resolved = resolveUploadConflict($targetDir, $fileName, $conflictPolicy, $baseDir);
    if (!empty($resolved['skip'])) {
        @unlink($_FILES['file']['tmp_name']);
        jsonResponse(array('success' => true, 'skipped' => true, 'message' => '동일 파일 존재로 건너뜀: ' . $fileName));
    }
    $dest = $resolved['dest'];
    $finalName = $resolved['name'];

    if (!isWithinBaseDir($dest, $baseDir) || is_link($dest) || isProtectedPath($dest)) {
        jsonResponse(array('success' => false, 'error' => '시스템 보호 파일 또는 심볼릭 링크는 덮어쓸 수 없습니다.'), 403);
    }
    if (is_dir($dest)) {
        jsonResponse(array('success' => false, 'error' => '동일한 이름의 폴더가 이미 존재합니다.'), 400);
    }

    if (@move_uploaded_file($_FILES['file']['tmp_name'], $dest)) {
        @chmod($dest, 0666);
        @chgrp($dest, 'share');
        invalidateStorageCache($baseDir);
        jsonResponse(array('success' => true, 'name' => $finalName, 'message' => '업로드 완료: ' . $finalName));
    } else {
        jsonResponse(array('success' => false, 'error' => '파일 저장 실패: 쓰기 권한이나 디스크 용량을 확인하세요.'), 500);
    }
}

// -------------------------------------------------------------
// 6. DOWNLOAD / PREVIEW FILE (ZERO BUFFER LEAK & DISCONNECT SAFE)
// -------------------------------------------------------------
if ($action === 'download') {
    if (!is_file($fullPath) || is_link($fullPath)) {
        header('HTTP/1.1 404 Not Found');
        echo "File not found.";
        exit;
    }

    $fileName = basename($fullPath);
    $dotPos = strrpos($fileName, '.');
    $ext = ($dotPos !== false) ? strtolower(substr($fileName, $dotPos + 1)) : '';

    // Block downloading hidden configuration files, backend scripts or any file in protected paths
    if ($fileName[0] === '.' || hasDangerousExtension($fileName) || isProtectedPath($fullPath)) {
        header('HTTP/1.1 403 Forbidden');
        echo "Access denied: Protected or restricted system file.";
        exit;
    }

    $fileSizeStr = getSafeFileSize($fullPath, $ext);
    $fileSize = (float)$fileSizeStr;

    $safeName = str_replace(array('"', "\r", "\n"), '', $fileName);
    $encodedName = rawurlencode($fileName);

    $isInline = (isset($_REQUEST['inline']) && $_REQUEST['inline'] == '1');
    $allowedInlineExts = array(
        'jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'pdf',
        'mp3', 'flac', 'wav', 'ogg', 'm4a', 'aac', 'opus',
        'mp4', 'webm', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'm4v', 'ts',
        'txt', 'log', 'srt', 'vtt', 'smi', 'ass', 'ssa', 'json', 'xml',
        'md', 'csv', 'tsv', 'ini', 'conf', 'cfg', 'yaml', 'yml'
    );
    if ($isInline && !in_array($ext, $allowedInlineExts, true)) {
        $isInline = false;
    }
    $disposition = $isInline ? 'inline' : 'attachment';

    $mimeTypes = array(
        'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png',
        'gif' => 'image/gif', 'webp' => 'image/webp', 'bmp' => 'image/bmp',
        'svg' => 'image/svg+xml', 'pdf' => 'application/pdf',
        'mp3' => 'audio/mpeg', 'flac' => 'audio/flac', 'wav' => 'audio/wav', 'ogg' => 'audio/ogg',
        'm4a' => 'audio/mp4', 'aac' => 'audio/aac', 'opus' => 'audio/ogg',
        'mp4' => 'video/mp4', 'webm' => 'video/webm', 'mkv' => 'video/x-matroska',
        'avi' => 'video/x-msvideo', 'mov' => 'video/quicktime', 'wmv' => 'video/x-ms-wmv',
        'flv' => 'video/x-flv', 'm4v' => 'video/mp4', 'ts' => 'video/mp2t',
        'txt' => 'text/plain; charset=utf-8', 'log' => 'text/plain; charset=utf-8',
        'json' => 'application/json; charset=utf-8',
        'srt' => 'text/plain; charset=utf-8', 'vtt' => 'text/vtt; charset=utf-8',
        'smi' => 'text/plain; charset=utf-8', 'ass' => 'text/plain; charset=utf-8',
        'ssa' => 'text/plain; charset=utf-8', 'xml' => 'application/xml; charset=utf-8',
        'md' => 'text/plain; charset=utf-8', 'csv' => 'text/csv; charset=utf-8',
        'tsv' => 'text/tab-separated-values; charset=utf-8',
        'ini' => 'text/plain; charset=utf-8', 'conf' => 'text/plain; charset=utf-8',
        'cfg' => 'text/plain; charset=utf-8', 'yaml' => 'text/plain; charset=utf-8',
        'yml' => 'text/plain; charset=utf-8'
    );
    $contentType = isset($mimeTypes[$ext]) ? $mimeTypes[$ext] : 'application/octet-stream';

    // Stored XSS Mitigation for SVG previews
    if ($ext === 'svg') {
        header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox");
    }

    $mtime = @filemtime($fullPath);
    $etag = sprintf('"%x-%s"', (int)$mtime, $fileSizeStr);

    if ($isInline && !isset($_SERVER['HTTP_RANGE'])) {
        header('ETag: ' . $etag);
        header('Cache-Control: private, max-age=3600');
        $clientEtag = isset($_SERVER['HTTP_IF_NONE_MATCH']) ? trim($_SERVER['HTTP_IF_NONE_MATCH']) : '';
        if (strpos($clientEtag, 'W/') === 0) {
            $clientEtag = substr($clientEtag, 2);
        }
        if ($clientEtag === $etag) {
            header('HTTP/1.1 304 Not Modified');
            exit;
        }
    } else {
        header('Expires: 0');
        header('Cache-Control: must-revalidate, post-check=0, pre-check=0');
        header('Pragma: public');
    }

    header('Content-Description: File Transfer');
    header('Content-Type: ' . $contentType);
    header('Content-Disposition: ' . $disposition . '; filename="' . $safeName . '"; filename*=UTF-8\'\'' . $encodedName);
    header('Content-Transfer-Encoding: binary');
    header('Accept-Ranges: bytes');

    $fp = @fopen($fullPath, 'rb');
    if (!$fp) {
        header('HTTP/1.1 500 Internal Server Error');
        echo "Failed to open file.";
        exit;
    }

    $start = 0;
    $end = $fileSize - 1;

    if (isset($_SERVER['HTTP_RANGE'])) {
        $rangeValid = false;
        if (preg_match('/^bytes=\s*(\d*)-(\d*)$/i', trim($_SERVER['HTTP_RANGE']), $matches)) {
            if ($matches[1] !== '' && $matches[2] !== '') {
                $start = (float)$matches[1];
                $end = (float)$matches[2];
                $rangeValid = true;
            } elseif ($matches[1] !== '') {
                $start = (float)$matches[1];
                $rangeValid = true;
            } elseif ($matches[2] !== '') {
                $suffixLen = (float)$matches[2];
                if ($suffixLen > 0) {
                    $start = max(0, $fileSize - $suffixLen);
                    $rangeValid = true;
                }
            }
        }
        if (!$rangeValid || $fileSize <= 0) {
            header('HTTP/1.1 416 Requested Range Not Satisfiable');
            header('Content-Range: bytes */' . $fileSizeStr);
            fclose($fp);
            exit;
        }
        // RFC 7233 Range clamp
        if ($end >= $fileSize) {
            $end = $fileSize - 1;
        }
        if ($start > $end || $start >= $fileSize) {
            header('HTTP/1.1 416 Requested Range Not Satisfiable');
            header('Content-Range: bytes */' . $fileSizeStr);
            fclose($fp);
            exit;
        }
        header('HTTP/1.1 206 Partial Content');
        $length = $end - $start + 1;
        header(sprintf('Content-Range: bytes %.0f-%.0f/%s', $start, $end, $fileSizeStr));
        header(sprintf('Content-Length: %.0f', $length));

        // 64-bit LFS streaming fallback for >2.14GB offsets on 32-bit PHP
        if ($start >= 2147483647.0 || $end >= 2147483647.0) {
            fclose($fp);
            while (ob_get_level()) @ob_end_clean();
            $tailStart = sprintf('%.0f', $start + 1.0);
            $headLen = sprintf('%.0f', $length);
            $pipeCmd = 'tail -c +' . $tailStart . ' -- ' . safeShellArg($fullPath) . ' 2>/dev/null | head -c ' . $headLen . ' 2>/dev/null';
            $pp = @popen($pipeCmd, 'rb');
            if ($pp) {
                while (!feof($pp)) {
                    if (connection_aborted()) break;
                    $buf = fread($pp, 262144);
                    if ($buf === false || strlen($buf) === 0) break;
                    echo $buf;
                    flush();
                }
                pclose($pp);
            }
            exit;
        }

        if ($start > 0) {
            $cur = 0;
            while ($cur < $start) {
                $step = (int)min($start - $cur, 1073741824);
                fseek($fp, $step, SEEK_CUR);
                $cur += $step;
            }
        }
    } else {
        header('Content-Length: ' . $fileSizeStr);
        if ($fileSize >= 2147483647.0) {
            fclose($fp);
            while (ob_get_level()) @ob_end_clean();
            $pp = @popen('cat -- ' . safeShellArg($fullPath) . ' 2>/dev/null', 'rb');
            if ($pp) {
                while (!feof($pp)) {
                    if (connection_aborted()) break;
                    $buf = fread($pp, 262144);
                    if ($buf === false || strlen($buf) === 0) break;
                    echo $buf;
                    flush();
                }
                pclose($pp);
            }
            exit;
        }
    }

    // Clean output buffer before streaming to conserve RAM on 226MB NAS
    while (ob_get_level()) @ob_end_clean();

    $remaining = $end - $start + 1;
    while (!feof($fp) && $remaining > 0) {
        // Disconnect guard: Stop immediately if client closed connection
        if (connection_aborted()) break;

        $chunkSize = (int)min($remaining, 262144);
        $buffer = fread($fp, $chunkSize);
        if ($buffer === false || strlen($buffer) === 0) break;
        echo $buffer;
        flush();
        $remaining -= strlen($buffer);
    }
    fclose($fp);
    exit;
}

// -------------------------------------------------------------
// 6B. LIGHTWEIGHT IMAGE THUMBNAIL ENGINE (action=thumb — EXIF / GD / Cache)
// -------------------------------------------------------------
if ($action === 'thumb') {
    if (!is_file($fullPath) || is_link($fullPath) || isProtectedPath($fullPath)) {
        http_response_code(404);
        exit;
    }
    $fileName = basename($fullPath);
    if ($fileName[0] === '.' || hasDangerousExtension($fileName)) {
        http_response_code(403);
        exit;
    }
    $dotPos = strrpos($fileName, '.');
    $ext = ($dotPos !== false) ? strtolower(substr($fileName, $dotPos + 1)) : '';
    $imgExts = array('jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp');
    if (!in_array($ext, $imgExts, true)) {
        http_response_code(204);
        exit;
    }

    $st = @stat($fullPath);
    $mtime = $st ? (int)$st['mtime'] : 0;
    $fSize = $st ? (float)sprintf('%u', $st['size']) : 0.0;
    $thumbKey = sha1($fullPath . '|' . $mtime . '|' . sprintf('%.0f', $fSize));
    $etag = '"' . $thumbKey . '"';

    header('ETag: ' . $etag);
    header('Cache-Control: public, max-age=604800');
    $clientEtag = isset($_SERVER['HTTP_IF_NONE_MATCH']) ? trim($_SERVER['HTTP_IF_NONE_MATCH']) : '';
    if (strpos($clientEtag, 'W/') === 0) $clientEtag = substr($clientEtag, 2);
    if ($clientEtag === $etag) {
        http_response_code(304);
        exit;
    }

    $thumbDir = $baseDir . '/.explorer_thumbs';
    if (!is_dir($thumbDir)) {
        @mkdir($thumbDir, 0777, true);
        @chmod($thumbDir, 0777);
        @chgrp($thumbDir, 'share');
    }
    $cacheFile = $thumbDir . '/' . $thumbKey . '.jpg';

    if (is_file($cacheFile) && @filesize($cacheFile) > 0) {
        header('Content-Type: image/jpeg');
        header('Content-Length: ' . filesize($cacheFile));
        while (ob_get_level()) @ob_end_clean();
        @readfile($cacheFile);
        exit;
    }

    // 1st priority: Native C EXIF embedded thumbnail (~1ms, ~20KB RAM)
    if (in_array($ext, array('jpg', 'jpeg'), true) && function_exists('exif_thumbnail')) {
        $tw = 0; $th = 0; $tType = 0;
        $exifBytes = @exif_thumbnail($fullPath, $tw, $th, $tType);
        if ($exifBytes !== false && strlen($exifBytes) > 256) {
            if (is_dir($thumbDir)) {
                @file_put_contents($cacheFile, $exifBytes, LOCK_EX);
                @chmod($cacheFile, 0666);
            }
            $mime = ($tType === IMAGETYPE_PNG) ? 'image/png' : 'image/jpeg';
            header('Content-Type: ' . $mime);
            header('Content-Length: ' . strlen($exifBytes));
            while (ob_get_level()) @ob_end_clean();
            echo $exifBytes;
            exit;
        }
    }

    // 2nd priority: GD resize (320px JPEG q=75) with 40MB decoded RAM OOM guard + flock concurrency cap
    if (function_exists('imagecreatefromstring') && function_exists('imagejpeg')) {
        $info = @getimagesize($fullPath);
        if ($info && isset($info[0], $info[1]) && $info[0] > 0 && $info[1] > 0) {
            $estMem = (float)$info[0] * (float)$info[1] * 4.5;
            if ($estMem <= 41943040.0 && $fSize <= 15728640.0) {
                $lockFp = @fopen($thumbDir . '/.thumb.lock', 'c');
                if ($lockFp && @flock($lockFp, LOCK_EX)) {
                    $raw = @file_get_contents($fullPath);
                    $srcImg = ($raw !== false) ? @imagecreatefromstring($raw) : false;
                    unset($raw);
                    if ($srcImg) {
                        $sw = imagesx($srcImg);
                        $sh = imagesy($srcImg);
                        $maxDim = 320;
                        $scale = min(1.0, $maxDim / max($sw, $sh));
                        $nw = max(1, (int)round($sw * $scale));
                        $nh = max(1, (int)round($sh * $scale));
                        $dstImg = imagecreatetruecolor($nw, $nh);
                        imagecopyresampled($dstImg, $srcImg, 0, 0, 0, 0, $nw, $nh, $sw, $sh);
                        imagedestroy($srcImg);
                        @imagejpeg($dstImg, $cacheFile, 75);
                        imagedestroy($dstImg);
                        @chmod($cacheFile, 0666);
                    }
                    @flock($lockFp, LOCK_UN);
                }
                if ($lockFp) @fclose($lockFp);
                if (is_file($cacheFile) && @filesize($cacheFile) > 0) {
                    header('Content-Type: image/jpeg');
                    header('Content-Length: ' . filesize($cacheFile));
                    while (ob_get_level()) @ob_end_clean();
                    @readfile($cacheFile);
                    exit;
                }
            }
        }
    }

    // 3rd priority: Serve small originals (<= 2MB) directly with 7-day cache; skip oversized images without EXIF/GD
    if ($fSize > 0 && $fSize <= 2097152.0) {
        $mimeMap = array('jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png', 'gif' => 'image/gif', 'webp' => 'image/webp', 'bmp' => 'image/bmp');
        header('Content-Type: ' . (isset($mimeMap[$ext]) ? $mimeMap[$ext] : 'application/octet-stream'));
        header('Content-Length: ' . sprintf('%.0f', $fSize));
        while (ob_get_level()) @ob_end_clean();
        @readfile($fullPath);
        exit;
    }

    http_response_code(204);
    exit;
}

// -------------------------------------------------------------
// 7. READ TEXT FILE (PREVIEW - PROTECTED FROM SOURCE DISCLOSURE)
// -------------------------------------------------------------
if ($action === 'read_text') {
    if (!is_file($fullPath) || is_link($fullPath)) {
        jsonResponse(array('success' => false, 'error' => '유효한 일반 파일이 아닙니다.'), 400);
    }

    $dotPos = strrpos($fullPath, '.');
    $ext = ($dotPos !== false) ? strtolower(substr($fullPath, $dotPos + 1)) : '';
    $fileName = basename($fullPath);

    // Block reading hidden files, backend executable scripts or protected files
    if ($fileName[0] === '.' || isProtectedPath($fullPath) || hasDangerousExtension($fileName)) {
        jsonResponse(array('success' => false, 'error' => '보안 정책상 서버 스크립트 또는 숨김 설정 파일은 열람할 수 없습니다.'), 403);
    }

    if (!isAllowedTextExtension($ext)) {
        jsonResponse(array('success' => false, 'error' => '텍스트 편집이 지원되지 않는 파일 형식입니다.'), 400);
    }

    $fileSizeStr = getSafeFileSize($fullPath);
    // Lowered limit to 1MB to prevent RAM exhaustion (OOM DoS)
    if ((float)$fileSizeStr > 1 * 1024 * 1024) {
        jsonResponse(array('success' => false, 'error' => '파일이 너무 큽니다 (최대 1MB 지원).'), 400);
    }

    $content = @file_get_contents($fullPath, false, null, 0, 1048577);
    if ($content !== false && strlen($content) > 1048576) {
        jsonResponse(array('success' => false, 'error' => '파일 크기가 허용 한도(1MB)를 초과했습니다.'), 400);
    }
    if ($content === false) {
        jsonResponse(array('success' => false, 'error' => '파일을 읽을 수 없습니다.'), 500);
    }

    $detectedEncoding = 'UTF-8';
    if (substr($content, 0, 3) === "\xEF\xBB\xBF") {
        $detectedEncoding = 'UTF-8 (BOM)';
        $content = substr($content, 3);
    } elseif (substr($content, 0, 2) === "\xFF\xFE") {
        $detectedEncoding = 'UTF-16LE';
        $content = iconv('UTF-16LE', 'UTF-8//IGNORE', substr($content, 2));
    } elseif (substr($content, 0, 2) === "\xFE\xFF") {
        $detectedEncoding = 'UTF-16BE';
        $content = iconv('UTF-16BE', 'UTF-8//IGNORE', substr($content, 2));
    } elseif (!mb_check_encoding($content, 'UTF-8')) {
        $detectedEncoding = 'CP949 / EUC-KR';
        $conv = @iconv('CP949', 'UTF-8//IGNORE', $content);
        $content = ($conv !== false) ? $conv : $content;
    }

    $content = ensureUtf8($content);

    jsonResponse(array(
        'success' => true,
        'name' => basename($fullPath),
        'size' => (float)$fileSizeStr,
        'encoding' => $detectedEncoding,
        'content' => $content
    ));
}

// -------------------------------------------------------------
// 8. SAVE TEXT FILE (PROTECTED REGION & SAMBA SHARE GROUP GUARD)
// -------------------------------------------------------------
if ($action === 'save_text') {
    if (dirname($fullPath) === $baseDir) {
        jsonResponse(array('success' => false, 'error' => '최상위 공유 루트(shares)에는 파일을 직접 저장할 수 없습니다. 하위 공유 폴더(Public 등) 내부를 이용해 주세요.'), 403);
    }
    if (is_link($fullPath) || isProtectedPath($fullPath)) {
        jsonResponse(array('success' => false, 'error' => '시스템 보호 구역 또는 심볼릭 링크 파일은 저장할 수 없습니다.'), 403);
    }
    if (is_dir($fullPath) || $fullPath === $baseDir) {
        jsonResponse(array('success' => false, 'error' => '폴더에는 텍스트를 저장할 수 없습니다.'), 400);
    }

    $fileName = basename($fullPath);
    if (!isValidFileName($fileName) || hasDangerousExtension($fileName)) {
        jsonResponse(array('success' => false, 'error' => '보안 정책상 유효하지 않은 파일명이거나 웹 스크립트는 저장할 수 없습니다.'), 403);
    }

    $dotPos = strrpos($fullPath, '.');
    $ext = ($dotPos !== false) ? strtolower(substr($fullPath, $dotPos + 1)) : '';

    if (!isAllowedTextExtension($ext)) {
        jsonResponse(array('success' => false, 'error' => '텍스트 파일 형식만 저장할 수 있습니다.'), 400);
    }

    $content = isset($_POST['content']) ? $_POST['content'] : null;
    if ($content === null) {
        jsonResponse(array('success' => false, 'error' => '내용이 없습니다.'), 400);
    }
    if (strlen($content) > 2 * 1024 * 1024) {
        jsonResponse(array('success' => false, 'error' => '저장할 텍스트 크기가 허용 한도(2MB)를 초과했습니다.'), 400);
    }
    if (!hasEnoughDiskSpace($baseDir, strlen($content))) {
        jsonResponse(array('success' => false, 'error' => '디스크 여유 공간이 부족하여 파일을 저장할 수 없습니다. (최소 50MB 여유 공간 필요)'), 507);
    }

    $tmpSave = dirname($fullPath) . '/.explorer_save_' . uniqid(mt_rand(), true) . '.tmp';
    if (@file_put_contents($tmpSave, $content, LOCK_EX) !== false) {
        @chmod($tmpSave, 0666);
        @chgrp($tmpSave, 'share');
        if (@rename($tmpSave, $fullPath)) {
            @chmod($fullPath, 0666);
            @chgrp($fullPath, 'share');
            invalidateStorageCache($baseDir);
            jsonResponse(array('success' => true, 'message' => '저장되었습니다.'));
        }
        @unlink($tmpSave);
    }
    jsonResponse(array('success' => false, 'error' => '파일 저장에 실패했습니다.'), 500);
}

// -------------------------------------------------------------
// 9. CREATE EMPTY TEXT FILE (WITH EXTENSION & SAMBA GUARD)
// -------------------------------------------------------------
if ($action === 'create_file') {
    if ($fullPath === $baseDir) {
        jsonResponse(array('success' => false, 'error' => '최상위 공유 루트(shares)에는 파일을 직접 생성할 수 없습니다. 하위 공유 폴더(Public 등) 내부를 이용해 주세요.'), 403);
    }
    if (!hasEnoughDiskSpace($baseDir, 0)) {
        jsonResponse(array('success' => false, 'error' => '디스크 여유 공간이 부족합니다. (최소 50MB 여유 공간 필요)'), 507);
    }
    if (!is_dir($fullPath)) {
        jsonResponse(array('success' => false, 'error' => '파일을 생성할 대상 경로가 폴더가 아닙니다.'), 400);
    }
    if (isProtectedPath($fullPath)) {
        jsonResponse(array('success' => false, 'error' => '시스템 보호 구역 내에는 파일을 생성할 수 없습니다.'), 403);
    }

    $fileName = isset($_POST['name']) ? trim($_POST['name']) : '';
    if ($fileName !== '' && strpos($fileName, '.') === false) {
        $fileName .= '.txt';
    }
    if (!isValidFileName($fileName)) {
        jsonResponse(array('success' => false, 'error' => '올바르지 않은 파일 이름입니다. (금지 문자: \\ / : * ? " < > | 및 선두 점, 후두 점/공백 불가)'), 400);
    }
    if (hasDangerousExtension($fileName)) {
        jsonResponse(array('success' => false, 'error' => '보안 정책상 웹 스크립트 파일은 생성할 수 없습니다.'), 403);
    }

    $dotPos = strrpos($fileName, '.');
    $ext = ($dotPos !== false) ? strtolower(substr($fileName, $dotPos + 1)) : '';
    if (!isAllowedTextExtension($ext)) {
        jsonResponse(array('success' => false, 'error' => '지원되는 텍스트/자막 확장자(.txt, .md, .smi, .srt, .json 등)만 생성할 수 있습니다.'), 400);
    }

    $newFile = $fullPath . '/' . $fileName;
    if (!isWithinBaseDir($newFile, $baseDir)) {
        jsonResponse(array('success' => false, 'error' => '허용 경로를 벗어난 위치에는 파일을 생성할 수 없습니다.'), 403);
    }
    if (isProtectedPath($newFile)) {
        jsonResponse(array('success' => false, 'error' => '시스템 보호 경로에는 파일을 생성할 수 없습니다.'), 403);
    }
    if (file_exists($newFile)) {
        jsonResponse(array('success' => false, 'error' => '동일한 이름의 파일이나 폴더가 이미 존재합니다.'), 400);
    }

    if (@file_put_contents($newFile, '', LOCK_EX) !== false) {
        @chmod($newFile, 0666);
        @chgrp($newFile, 'share');
        $newRel = ($relPath ? $relPath . '/' : '') . $fileName;
        jsonResponse(array(
            'success' => true,
            'message' => '새 파일이 생성되었습니다.',
            'name' => $fileName,
            'rel_path' => $newRel,
            'ext' => $ext
        ));
    } else {
        jsonResponse(array('success' => false, 'error' => '파일 생성에 실패했습니다. 쓰기 권한을 확인하세요.'), 500);
    }
}

// -------------------------------------------------------------
// 10. MOVE ITEMS (ZERO-DISK ATOMIC RENAME ACROSS DIRECTORIES)
// -------------------------------------------------------------
if ($action === 'move') {
    if ($fullPath === $baseDir) {
        jsonResponse(array('success' => false, 'error' => '최상위 공유 루트(shares)로는 직접 항목을 이동할 수 없습니다. 공유 폴더(Public 등) 내부로 이동해 주세요.'), 403);
    }
    if (!is_dir($fullPath)) {
        jsonResponse(array('success' => false, 'error' => '이동할 대상 경로가 폴더가 아닙니다.'), 400);
    }
    if (isProtectedPath($fullPath)) {
        jsonResponse(array('success' => false, 'error' => '시스템 보호 구역으로는 항목을 이동할 수 없습니다.'), 403);
    }

    $items = isset($_POST['items']) ? $_POST['items'] : array();
    if (!is_array($items) || empty($items)) {
        jsonResponse(array('success' => false, 'error' => '이동할 항목이 지정되지 않았습니다.'), 400);
    }

    $items = array_slice(array_unique($items), 0, 500);
    $movedCount = 0;
    $errors = array();

    foreach ($items as $itemRel) {
        $itemRel = preg_replace('#/+#', '/', ltrim(str_replace('\\', '/', trim($itemRel)), '/'));
        if ($itemRel === '' || strpos($itemRel, '..') !== false || strpos($itemRel, "\0") !== false) {
            $errors[] = $itemRel . ': 유효하지 않은 경로';
            continue;
        }

        $rawSrcPath = $baseDir . '/' . $itemRel;
        if (is_link($rawSrcPath)) {
            $errors[] = $itemRel . ': 심볼릭 링크는 이동할 수 없습니다.';
            continue;
        }
        $srcFull = realpath($rawSrcPath);
        if ($srcFull === false || $srcFull === $baseDir || !isWithinBaseDir($srcFull, $baseDir)) {
            $errors[] = $itemRel . ': 원본 항목을 찾을 수 없음';
            continue;
        }

        $itemName = basename($srcFull);

        if ($srcFull === $baseDir || (dirname($srcFull) === $baseDir && is_dir($srcFull))) {
            $errors[] = $itemName . ': 최상위 공유 폴더는 이동할 수 없습니다.';
            continue;
        }

        if (isProtectedPath($srcFull)) {
            $errors[] = $itemRel . ': 보호된 시스템 경로 (이동 불가)';
            continue;
        }
        if (!is_dir($srcFull) && $fullPath === $baseDir) {
            $errors[] = $itemName . ': 파일은 최상위 공유 루트(shares)로 직접 이동할 수 없습니다.';
            continue;
        }
        $destFull = $fullPath . '/' . $itemName;
        if (!isWithinBaseDir($destFull, $baseDir)) {
            $errors[] = $itemName . ': 허용 경로 이탈';
            continue;
        }

        // Same location check
        if ($srcFull === $destFull) {
            $errors[] = $itemName . ': 이미 현재 폴더에 있습니다.';
            continue;
        }

        // Prevent moving a folder into itself or its own descendant
        if (is_dir($srcFull) && ($fullPath === $srcFull || strpos($fullPath . '/', $srcFull . '/') === 0)) {
            $errors[] = $itemName . ': 상위 폴더를 자신의 하위 폴더로 이동할 수 없습니다.';
            continue;
        }

        if (isProtectedPath($destFull)) {
            $errors[] = $itemName . ': 대상 위치가 보호 구역입니다.';
            continue;
        }

        if (file_exists($destFull)) {
            $errors[] = $itemName . ': 대상 폴더에 동일한 이름의 항목이 이미 존재합니다.';
            continue;
        }

        if (@rename($srcFull, $destFull)) {
            $movedCount++;
        } else {
            $errors[] = $itemName . ': 이동 실패 (권한 확인 필요)';
        }
    }

    jsonResponse(array(
        'success' => $movedCount > 0,
        'moved' => $movedCount,
        'errors' => $errors
    ));
}

// -------------------------------------------------------------
// 11. COPY / DUPLICATE ITEMS (WITH AUTO-RENAME & 500MB CAP)
// -------------------------------------------------------------
if ($action === 'copy') {
    @set_time_limit(300);
    if ($fullPath === $baseDir) {
        jsonResponse(array('success' => false, 'error' => '최상위 공유 루트(shares)로는 직접 항목을 복사할 수 없습니다. 공유 폴더(Public 등) 내부로 복사해 주세요.'), 403);
    }
    if (!is_dir($fullPath)) {
        jsonResponse(array('success' => false, 'error' => '복사할 대상 경로가 폴더가 아닙니다.'), 400);
    }
    if (isProtectedPath($fullPath)) {
        jsonResponse(array('success' => false, 'error' => '시스템 보호 구역으로는 항목을 복사할 수 없습니다.'), 403);
    }

    $items = isset($_POST['items']) ? $_POST['items'] : array();
    if (!is_array($items) || empty($items)) {
        jsonResponse(array('success' => false, 'error' => '복사할 항목이 지정되지 않았습니다.'), 400);
    }

    $items = array_slice(array_unique($items), 0, 100);
    $copiedCount = 0;
    $errors = array();
    $maxCopyBytes = 524288000; // 500 MB safety guard for 650MHz NAS
    $totalCopyBytes = 0.0;

    if (!function_exists('copyRecursive')) {
        function copyRecursive($src, $dst, &$fileBudget, $depth = 1, $maxDepth = 12) {
            if (connection_aborted() || $depth > $maxDepth || $fileBudget <= 0 || is_link($src) || isProtectedPath($src) || isProtectedPath($dst)) {
                return false;
            }
            if (is_dir($src)) {
                if (!is_dir($dst) && !@mkdir($dst, 0777)) return false;
            @chmod($dst, 0777);
            @chgrp($dst, 'share');
            $objects = @scandir($src);
            if ($objects === false) return false;
            foreach ($objects as $obj) {
                if ($obj === '.' || $obj === '..') continue;
                if ($fileBudget <= 0) break;
                $s = $src . '/' . $obj;
                $d = $dst . '/' . $obj;
                if (is_link($s) || isProtectedPath($s)) continue;
                if (is_dir($s)) {
                    copyRecursive($s, $d, $fileBudget, $depth + 1, $maxDepth);
                } else {
                    if (@copy($s, $d)) {
                        @chmod($d, 0666);
                        @chgrp($d, 'share');
                        $fileBudget--;
                    }
                }
            }
            return true;
        } else {
            if (@copy($src, $dst)) {
                @chmod($dst, 0666);
                @chgrp($dst, 'share');
                $fileBudget--;
                return true;
            }
            return false;
        }
    }

    }
    if (!function_exists('generateCopyDest')) {
        function generateCopyDest($targetDir, $itemName, $isDir) {
        $candidate = $targetDir . '/' . $itemName;
        if (!file_exists($candidate)) {
            return $candidate;
        }
        $dotPos = (!$isDir) ? strrpos($itemName, '.') : false;
        if ($dotPos !== false && $dotPos > 0) {
            $base = substr($itemName, 0, $dotPos);
            $ext = substr($itemName, $dotPos);
        } else {
            $base = $itemName;
            $ext = '';
        }
        for ($i = 1; $i <= 50; $i++) {
            $suffix = ($i === 1) ? ' - 복사본' : ' - 복사본 (' . $i . ')';
            $tryPath = $targetDir . '/' . $base . $suffix . $ext;
            if (!file_exists($tryPath)) {
                return $tryPath;
            }
        }
        return false;
        }
    }

    foreach ($items as $itemRel) {
        $itemRel = preg_replace('#/+#', '/', ltrim(str_replace('\\', '/', trim($itemRel)), '/'));
        if ($itemRel === '' || strpos($itemRel, '..') !== false || strpos($itemRel, "\0") !== false) {
            $errors[] = $itemRel . ': 유효하지 않은 경로';
            continue;
        }

        $rawSrcPath = $baseDir . '/' . $itemRel;
        if (is_link($rawSrcPath)) {
            $errors[] = $itemRel . ': 심볼릭 링크는 복사할 수 없습니다.';
            continue;
        }
        $srcFull = realpath($rawSrcPath);
        if ($srcFull === false || $srcFull === $baseDir || !isWithinBaseDir($srcFull, $baseDir)) {
            $errors[] = $itemRel . ': 원본 항목을 찾을 수 없음';
            continue;
        }

        $isDir = is_dir($srcFull);
        $itemName = basename($srcFull);

        if ($srcFull === $baseDir || (dirname($srcFull) === $baseDir && is_dir($srcFull))) {
            $errors[] = $itemName . ': 최상위 공유 폴더는 통째로 복사할 수 없습니다.';
            continue;
        }

        if (isProtectedPath($srcFull)) {
            $errors[] = $itemRel . ': 보호된 시스템 경로 (복사 불가)';
            continue;
        }
        if (!$isDir && $fullPath === $baseDir) {
            $errors[] = $itemName . ': 파일은 최상위 공유 루트(shares)로 직접 복사할 수 없습니다.';
            continue;
        }

        // Prevent copying a folder into its own descendant
        if ($isDir && ($fullPath === $srcFull || strpos($fullPath . '/', $srcFull . '/') === 0)) {
            if ($fullPath !== dirname($srcFull)) {
                $errors[] = $itemName . ': 상위 폴더를 자신의 하위 폴더로 복사할 수 없습니다.';
                continue;
            }
        }

        // Check size cap (500MB) & disk free space
        $itemBytes = 0.0;
        if ($isDir) {
            $duOut = trim(@shell_exec('export LC_ALL=C.UTF-8 && timeout 5 du -sb -P -- ' . safeShellArg($srcFull) . ' 2>/dev/null'));
            $itemBytes = (float) strtok($duOut, "\t ");
            if ($itemBytes > $maxCopyBytes) {
                $errors[] = $itemName . ': 500MB 초과 폴더는 복사 대신 [이동]을 이용해 주세요.';
                continue;
            }
        } else {
            $itemBytes = (float) getSafeFileSize($srcFull);
            if ($itemBytes > $maxCopyBytes) {
                $errors[] = $itemName . ': 500MB 초과 대용량 파일은 복사 대신 [이동]을 이용해 주세요.';
                continue;
            }
        }

        if (($totalCopyBytes + $itemBytes) > $maxCopyBytes) {
            $errors[] = $itemName . ': 일괄 복사 합계가 500MB를 초과하여 중단되었습니다.';
            continue;
        }

        if (!hasEnoughDiskSpace($baseDir, $itemBytes)) {
            $errors[] = $itemName . ': 디스크 여유 공간이 부족하여 복사할 수 없습니다.';
            continue;
        }

        $destFull = generateCopyDest($fullPath, $itemName, $isDir);
        if ($destFull === false || isProtectedPath($destFull)) {
            $errors[] = $itemName . ': 대상 복사 파일명을 생성할 수 없습니다.';
            continue;
        }

        $fileBudget = 500;
        if (copyRecursive($srcFull, $destFull, $fileBudget, 1, 12)) {
            $copiedCount++;
            $totalCopyBytes += $itemBytes;
        } else {
            $errors[] = $itemName . ': 복사 실패 (권한 또는 디스크 용량 확인)';
        }
    }

    jsonResponse(array(
        'success' => $copiedCount > 0,
        'copied' => $copiedCount,
        'errors' => $errors
    ));
}

// -------------------------------------------------------------
// 12. ITEM DETAILED INFO & ON-DEMAND FOLDER SIZE (action=item_info)
// -------------------------------------------------------------
if ($action === 'item_info') {
    if (isProtectedPath($fullPath)) {
        jsonResponse(array('success' => false, 'error' => '시스템 보호 경로입니다.'), 403);
    }

    $isDir = is_dir($fullPath);
    $name = ($fullPath === $baseDir) ? 'shares' : basename($fullPath);
    $mtime = @filemtime($fullPath);
    $perms = @fileperms($fullPath);
    $octalPerms = $perms ? substr(sprintf('%o', $perms), -4) : '----';

    $dotPos = (!$isDir) ? strrpos($name, '.') : false;
    $ext = ($dotPos !== false) ? strtolower(substr($name, $dotPos + 1)) : '';

    $fileCount = 0;
    $dirCount = 0;
    $sizeBytes = 0.0;

    if ($isDir) {
        if ($fullPath === $baseDir) {
            // Instant calculation for root share volume (0ms vs 5000ms disk thrash)
            $sizeBytes = max(0.0, (float)@disk_total_space($baseDir) - (float)@disk_free_space($baseDir));
        } else {
            // Fast single-pass native PHP item counter (avoids spawning 4 find/wc subprocesses)
            if (!function_exists('countDirItemsFast')) {
                function countDirItemsFast($dir, $depth, $maxDepth, &$fCount, &$dCount) {
                if (connection_aborted() || $depth > $maxDepth || ($fCount + $dCount) >= 5000) return;
                $entries = @scandir($dir);
                if ($entries === false) return;
                foreach ($entries as $e) {
                    if ($e === '.' || $e === '..' || $e[0] === '.') continue;
                    if ($e === 'lost+found' || $e === 'twonky' || $e === 'webexplorer' || $e === 'webplayer') continue;
                    $p = $dir . '/' . $e;
                    if (is_link($p)) continue;
                    if (is_dir($p)) {
                        $dCount++;
                        if ($depth < $maxDepth && ($fCount + $dCount) < 5000) {
                            countDirItemsFast($p, $depth + 1, $maxDepth, $fCount, $dCount);
                        }
                    } else {
                        $fCount++;
                    }
                }
            }
            }
            countDirItemsFast($fullPath, 1, 3, $fileCount, $dirCount);
            $duOut = trim(@shell_exec('export LC_ALL=C.UTF-8 && timeout 5 du -sb -P -- ' . safeShellArg($fullPath) . ' 2>/dev/null'));
            if ($duOut) {
                $sizeBytes = (float) strtok($duOut, "\t ");
            }
        }
    } else {
        $sizeBytes = (float) getSafeFileSize($fullPath, $ext);
    }

    $lanFallbackHost = !empty($_SERVER['SERVER_ADDR']) ? $_SERVER['SERVER_ADDR'] : 'wdmycloud';
    $serverHost = !empty($_SERVER['HTTP_HOST']) ? explode(':', $_SERVER['HTTP_HOST'])[0] : $lanFallbackHost;
    $isPublicWanHost = (filter_var($serverHost, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) || !preg_match('/^(\\d+\\.\\d+\\.\\d+\\.\\d+|localhost|wdmycloud)$/i', $serverHost));
    $smbHost = $isPublicWanHost ? $lanFallbackHost : $serverHost;
    $smbRel = str_replace('/', '\\', $relPath);
    $smbPath = '\\\\' . $smbHost . ($smbRel ? '\\' . $smbRel : '');

    jsonResponse(array(
        'success' => true,
        'name' => $name,
        'rel_path' => $relPath,
        'nas_path' => '/shares' . ($relPath ? '/' . $relPath : ''),
        'smb_path' => $smbPath,
        'is_dir' => $isDir,
        'ext' => strtoupper($ext),
        'size_bytes' => $sizeBytes,
        'size_formatted' => formatBytes($sizeBytes) . ' (' . number_format($sizeBytes) . ' Bytes)',
        'file_count' => $fileCount,
        'dir_count' => $dirCount,
        'mtime_formatted' => $mtime ? date('Y-m-d H:i:s', $mtime) : '-',
        'permissions' => $octalPerms
    ));
}

// -------------------------------------------------------------
// 13. RECURSIVE DEEP SEARCH (action=search, maxdepth 5, max 200 items)
// -------------------------------------------------------------
if ($action === 'search') {
    if (!is_dir($fullPath)) {
        jsonResponse(array('success' => false, 'error' => '검색 대상 경로가 폴더가 아닙니다.'), 400);
    }
    $query = isset($_REQUEST['q']) ? trim($_REQUEST['q']) : '';
    $query = ensureUtf8($query);
    if ($query === '') {
        jsonResponse(array('success' => false, 'error' => '검색어를 입력해 주세요.'), 400);
    }
    $query = mb_substr($query, 0, 100, 'UTF-8');

    $dirs = array();
    $files = array();
    $maxResults = 200;
    $count = 0;

    if (!function_exists('searchDirectoryRecursive')) {
        function searchDirectoryRecursive($dirPath, $baseDir, $queryLower, $depth, $maxDepth, &$dirs, &$files, &$count, $maxResults) {
            if (connection_aborted() || $depth > $maxDepth || $count >= $maxResults) return;
        if (isProtectedPath($dirPath)) return;

        $entries = @scandir($dirPath);
        if ($entries === false) return;

        $subDirsToScan = array();
        foreach ($entries as $entry) {
            if ($entry === '.' || $entry === '..' || $entry[0] === '.' || hasDangerousExtension($entry)) continue;
            if ($entry === 'lost+found' || $entry === 'twonky' || $entry === 'webexplorer' || $entry === 'webplayer') continue;

            $itemFull = $dirPath . '/' . $entry;
            if (is_link($itemFull) || isProtectedPath($itemFull)) continue;

            $isDir = is_dir($itemFull);
            $entryUtf8 = ensureUtf8($entry);
            $entryNfc = normalizeKoreanNfc($entryUtf8);
            $matched = (mb_stripos($entryNfc, $queryLower, 0, 'UTF-8') !== false);

            if ($matched && $count < $maxResults) {
                $relItem = ltrim(substr($itemFull, strlen($baseDir)), '/');
                $parentRel = dirname($relItem);
                if ($parentRel === '.') $parentRel = '';

                $mtime = @filemtime($itemFull);
                $mtimeStr = $mtime ? date('Y-m-d H:i', $mtime) : '-';

                if ($isDir) {
                    $dirs[] = array(
                        'name' => $entryUtf8,
                        'rel_path' => $relItem,
                        'parent_rel' => $parentRel,
                        'is_dir' => true,
                        'is_protected' => (dirname($itemFull) === $baseDir),
                        'size' => 0,
                        'size_formatted' => '-',
                        'mtime' => $mtime ? $mtime : 0,
                        'mtime_formatted' => $mtimeStr
                    );
                } else {
                    $dotPos = strrpos($entryUtf8, '.');
                    $ext = ($dotPos !== false) ? strtolower(substr($entryUtf8, $dotPos + 1)) : '';
                    $sizeStr = getSafeFileSize($itemFull, $ext);
                    $sizeFloat = (float) $sizeStr;
                    $files[] = array(
                        'name' => $entryUtf8,
                        'rel_path' => $relItem,
                        'parent_rel' => $parentRel,
                        'is_dir' => false,
                        'ext' => $ext,
                        'size' => $sizeFloat,
                        'size_formatted' => formatBytes($sizeFloat),
                        'mtime' => $mtime ? $mtime : 0,
                        'mtime_formatted' => $mtimeStr
                    );
                }
                $count++;
            }

            if ($isDir && $depth < $maxDepth) {
                $subDirsToScan[] = $itemFull;
            }
        }

        foreach ($subDirsToScan as $sub) {
            if ($count >= $maxResults) break;
            searchDirectoryRecursive($sub, $baseDir, $queryLower, $depth + 1, $maxDepth, $dirs, $files, $count, $maxResults);
        }
    }

    }
    searchDirectoryRecursive($fullPath, $baseDir, normalizeKoreanNfc($query), 1, 5, $dirs, $files, $count, $maxResults);

    jsonResponse(array(
        'success' => true,
        'query' => $query,
        'base_path' => $relPath,
        'truncated' => ($count >= $maxResults),
        'dirs' => $dirs,
        'files' => $files
    ));
}

// -------------------------------------------------------------
// 14. BATCH RENAME ITEMS (action=batch_rename)
// -------------------------------------------------------------
if ($action === 'batch_rename') {
    $rawRenames = isset($_POST['renames']) ? $_POST['renames'] : '';
    $renames = @json_decode($rawRenames, true);
    if (!is_array($renames) || empty($renames)) {
        jsonResponse(array('success' => false, 'error' => '변경할 항목 목록이 올바르지 않습니다.'), 400);
    }

    $renames = array_slice($renames, 0, 200);
    $renamedCount = 0;
    $errors = array();

    foreach ($renames as $pair) {
        if (connection_aborted()) break;
        $itemRel = isset($pair['rel_path']) ? ltrim(str_replace('\\', '/', trim($pair['rel_path'])), '/') : '';
        $newName = isset($pair['new_name']) ? trim($pair['new_name']) : '';

        if ($itemRel === '' || strpos($itemRel, '..') !== false || strpos($itemRel, "\0") !== false) {
            $errors[] = $itemRel . ': 유효하지 않은 경로';
            continue;
        }
        $rawItemPath = $baseDir . '/' . $itemRel;
        if (is_link($rawItemPath)) {
            $errors[] = $itemRel . ': 심볼릭 링크 변경 불가';
            continue;
        }
        $srcFull = realpath($rawItemPath);
        if ($srcFull === false || $srcFull === $baseDir || !isWithinBaseDir($srcFull, $baseDir)) {
            $errors[] = $itemRel . ': 원본 항목 없음';
            continue;
        }
        if ($srcFull === $baseDir || (dirname($srcFull) === $baseDir && is_dir($srcFull)) || isProtectedPath($srcFull)) {
            $errors[] = basename($srcFull) . ': 최상위 공유 폴더는 이름을 변경할 수 없습니다.';
            continue;
        }
        if ($newName === basename($srcFull)) {
            continue;
        }
        if (!isValidFileName($newName)) {
            $errors[] = $newName . ': 허용되지 않는 파일명 형식';
            continue;
        }
        if (hasDangerousExtension($newName)) {
            $errors[] = $newName . ': 보안 정책상 웹 스크립트 확장자로 변경 불가';
            continue;
        }

        $targetFull = dirname($srcFull) . '/' . $newName;
        if (!isWithinBaseDir($targetFull, $baseDir)) {
            $errors[] = $newName . ': 허용 경로 이탈';
            continue;
        }
        if (isProtectedPath($targetFull)) {
            $errors[] = $newName . ': 보호 구역 경로';
            continue;
        }
        if (file_exists($targetFull)) {
            $errors[] = $newName . ': 이미 존재하는 이름';
            continue;
        }

        if (@rename($srcFull, $targetFull)) {
            $renamedCount++;
        } else {
            $errors[] = basename($srcFull) . ': 이름 변경 실패';
        }
    }

    jsonResponse(array(
        'success' => $renamedCount > 0,
        'renamed' => $renamedCount,
        'errors' => $errors
    ));
}

// -------------------------------------------------------------
// 15. ARCHIVE PREVIEW / LIST (action=archive_list for .zip, .tar, .tar.gz, .tgz)
// -------------------------------------------------------------
if ($action === 'archive_list') {
    $archName = basename($fullPath);
    if (!is_file($fullPath) || is_link($fullPath) || isProtectedPath($fullPath) || $archName[0] === '.' || hasDangerousExtension($archName)) {
        jsonResponse(array('success' => false, 'error' => '유효한 일반 압축 파일이 아닙니다.'), 400);
    }

    $fileName = basename($fullPath);
    $lowerName = strtolower($fileName);
    $entries = array();
    $totalUncompressed = 0.0;
    $totalCount = 0;

    if (substr($lowerName, -4) === '.zip' && class_exists('ZipArchive')) {
        $za = new ZipArchive();
        if ($za->open($fullPath) !== true) {
            jsonResponse(array('success' => false, 'error' => 'ZIP 압축 파일을 열 수 없습니다.'), 400);
        }
        $totalCount = min($za->numFiles, 2000);
        $limit = min($totalCount, 400);
        for ($i = 0; $i < $totalCount; $i++) {
            if (connection_aborted()) break;
            $st = $za->statIndex($i);
            if (!$st) continue;
            $uSize = (float) $st['size'];
            $totalUncompressed += $uSize;
            if ($i < $limit) {
                $eName = ensureUtf8($st['name']);
                $isDir = (substr($eName, -1) === '/');
                $entries[] = array(
                    'name' => rtrim($eName, '/'),
                    'is_dir' => $isDir,
                    'size' => $uSize,
                    'size_formatted' => $isDir ? '폴더' : formatBytes($uSize)
                );
            }
        }
        $za->close();
    } elseif (preg_match('/\.(tar|tar\.gz|tgz)$/i', $lowerName)) {
        $tarSize = (float) getSafeFileSize($fullPath);
        if ($tarSize > 524288000) {
            jsonResponse(array('success' => false, 'error' => '서버 CPU 보호를 위해 500MB를 초과하는 TAR 아카이브는 목록 미리보기가 제한됩니다.'), 400);
        }
        $out = @shell_exec('export LC_ALL=C.UTF-8 && timeout 5 tar -tv --quoting-style=literal --file=' . safeShellArg($fullPath) . ' 2>/dev/null | head -n 400');
        if ($out === null) {
            jsonResponse(array('success' => false, 'error' => 'TAR 압축 목록을 읽을 수 없습니다.'), 400);
        }
        $lines = explode("\n", trim($out));
        foreach ($lines as $line) {
            $line = trim($line);
            if ($line === '') continue;
            $parts = preg_split('/\s+/', $line, 6);
            if (count($parts) < 6) continue;
            $perms = $parts[0];
            $uSize = (float) $parts[2];
            $rawTarName = $parts[5];
            if (strpos($rawTarName, '\\') !== false) {
                $rawTarName = preg_replace_callback('/\\\\([0-7]{3})/', function($m) {
                    return chr(octdec($m[1]));
                }, $rawTarName);
            }
            $eName = ensureUtf8($rawTarName);
            $isDir = ($perms[0] === 'd' || substr($eName, -1) === '/');
            $totalUncompressed += $uSize;
            $totalCount++;
            $entries[] = array(
                'name' => rtrim($eName, '/'),
                'is_dir' => $isDir,
                'size' => $uSize,
                'size_formatted' => $isDir ? '폴더' : formatBytes($uSize)
            );
        }
    } else {
        jsonResponse(array('success' => false, 'error' => '미리보기가 지원되지 않는 압축 형식입니다. (.zip, .tar, .tar.gz, .tgz 지원)'), 400);
    }

    jsonResponse(array(
        'success' => true,
        'archive_name' => $fileName,
        'rel_path' => $relPath,
        'total_count' => $totalCount,
        'total_size_formatted' => formatBytes($totalUncompressed),
        'entries' => $entries
    ));
}

// -------------------------------------------------------------
// 16. SAFE ARCHIVE EXTRACTION (action=extract, Zip-Slip / Zip-Bomb / WebShell Guard)
// -------------------------------------------------------------
if ($action === 'extract') {
    @set_time_limit(300);
    if (!is_file($fullPath) || isProtectedPath($fullPath)) {
        jsonResponse(array('success' => false, 'error' => '유효한 압축 파일이 아닙니다.'), 400);
    }

    $parentDir = dirname($fullPath);
    if (isProtectedPath($parentDir) || $parentDir === $baseDir) {
        jsonResponse(array('success' => false, 'error' => '최상위 공유 루트나 보호 구역에는 직접 압축을 풀 수 없습니다.'), 403);
    }

    $toSubfolder = isset($_POST['to_subfolder']) && $_POST['to_subfolder'] == '1';
    $fileName = basename($fullPath);
    $lowerName = strtolower($fileName);
    $maxExtractBytes = 524288000; // 500MB Zip-Bomb cap

    $targetExtractDir = $parentDir;
    if ($toSubfolder) {
        $folderBase = preg_replace('/\.(zip|tar\.gz|tgz|tar)$/i', '', $fileName);
        if (!isValidFileName($folderBase)) {
            $folderBase = 'extracted_archive';
        }
        $targetExtractDir = $parentDir . '/' . $folderBase;
        if (!is_dir($targetExtractDir)) {
            if (!@mkdir($targetExtractDir, 0777)) {
                jsonResponse(array('success' => false, 'error' => '압축 해제 폴더를 생성할 수 없습니다.'), 500);
            }
            @chmod($targetExtractDir, 0777);
            @chgrp($targetExtractDir, 'share');
        }
    }

    if (substr($lowerName, -4) === '.zip' && class_exists('ZipArchive')) {
        $za = new ZipArchive();
        if ($za->open($fullPath) !== true) {
            jsonResponse(array('success' => false, 'error' => 'ZIP 파일을 열 수 없습니다.'), 400);
        }

        if ($za->numFiles > 1000) {
            $za->close();
            jsonResponse(array('success' => false, 'error' => '단일 ZIP 파일 내 항목 수가 1,000개를 초과하여 서버 Inode 및 CPU 보호를 위해 차단되었습니다.'), 400);
        }

        $totalUncompressed = 0.0;
        for ($i = 0; $i < $za->numFiles; $i++) {
            $st = $za->statIndex($i);
            if (!$st) continue;

            // Reject Unix symlinks in ZIP archives (mode 0120000)
            if (method_exists($za, 'getExternalAttributesIndex')) {
                $opsys = 0;
                $attr = 0;
                if ($za->getExternalAttributesIndex($i, $opsys, $attr)) {
                    if ((($attr >> 16) & 0170000) === 0120000) {
                        $za->close();
                        jsonResponse(array('success' => false, 'error' => '심볼릭 링크가 포함된 압축 파일은 보안상 해제할 수 없습니다.'), 403);
                    }
                }
            }

            $totalUncompressed += (float) $st['size'];
            if ($totalUncompressed > $maxExtractBytes) {
                $za->close();
                jsonResponse(array('success' => false, 'error' => '압축 해제 후 총 용량이 500MB를 초과하여 서버 보호를 위해 차단되었습니다.'), 400);
            }
            $entryName = ensureUtf8(str_replace('\\', '/', $st['name']));
            if (strpos($entryName, '..') !== false || strpos($entryName, "\0") !== false || substr($entryName, 0, 1) === '/') {
                $za->close();
                jsonResponse(array('success' => false, 'error' => '보안 위협(상위 경로 침투 Zip-Slip)이 감지되어 압축 해제가 차단되었습니다.'), 403);
            }
            $trimmedEntry = trim($entryName, '/');
            if ($trimmedEntry === '') continue;
            $segments = explode('/', $trimmedEntry);
            if (count($segments) > 12) {
                $za->close();
                jsonResponse(array('success' => false, 'error' => '압축 파일 내부 폴더 중첩 깊이가 허용 한도(12단계)를 초과하여 차단되었습니다.'), 400);
            }
            foreach ($segments as $seg) {
                if (!isValidFileName($seg)) {
                    $za->close();
                    jsonResponse(array('success' => false, 'error' => '압축 파일 내부에 허용되지 않는 이름(숨김 파일 .htaccess 또는 시스템 예약어)이 포함되어 차단되었습니다: ' . $seg), 403);
                }
                if (hasDangerousExtension($seg)) {
                    $za->close();
                    jsonResponse(array('success' => false, 'error' => '압축 파일 내부에 실행 가능한 웹 스크립트(' . $seg . ')가 포함되어 있어 차단되었습니다.'), 403);
                }
            }
        }

        if (!hasEnoughDiskSpace($baseDir, $totalUncompressed)) {
            $za->close();
            jsonResponse(array('success' => false, 'error' => '압축을 해제할 디스크 여유 공간이 부족합니다.'), 507);
        }

        $extractedCount = 0;
        for ($i = 0; $i < $za->numFiles; $i++) {
            $rawEntry = $za->getNameIndex($i);
            $utf8Entry = ensureUtf8(str_replace('\\', '/', $rawEntry));
            $utf8Entry = ltrim($utf8Entry, '/');
            if ($utf8Entry === '') continue;

            $destPath = $targetExtractDir . '/' . $utf8Entry;
            if (!isWithinBaseDir($destPath, $baseDir) || is_link($destPath) || isProtectedPath($destPath)) {
                continue;
            }
            if (substr($utf8Entry, -1) === '/') {
                if (!is_dir($destPath) && !is_link($destPath)) {
                    @mkdir($destPath, 0777, true);
                    @chmod($destPath, 0777);
                    @chgrp($destPath, 'share');
                }
                continue;
            }

            $destDir = dirname($destPath);
            if (!isWithinBaseDir($destDir, $baseDir) || is_link($destDir) || isProtectedPath($destDir)) {
                continue;
            }
            if (!is_dir($destDir)) {
                @mkdir($destDir, 0777, true);
                @chmod($destDir, 0777);
                @chgrp($destDir, 'share');
            }
            $realDestDir = realpath($destDir);
            if ($realDestDir === false || !isWithinBaseDir($realDestDir, $baseDir)) {
                continue;
            }

            if (connection_aborted()) {
                break;
            }
            $stream = $za->getStream($rawEntry);
            if ($stream) {
                $outFp = @fopen($destPath, 'wb');
                if ($outFp) {
                    $aborted = false;
                    while (!feof($stream)) {
                        if (connection_aborted()) {
                            $aborted = true;
                            break;
                        }
                        $chunk = fread($stream, 16384);
                        if ($chunk === false || $chunk === '') break;
                        fwrite($outFp, $chunk);
                    }
                    fclose($outFp);
                    fclose($stream);
                    if ($aborted) {
                        @unlink($destPath);
                        break;
                    }
                    @chmod($destPath, 0666);
                    @chgrp($destPath, 'share');
                    $extractedCount++;
                } else {
                    fclose($stream);
                }
            }
        }
        $za->close();
        invalidateStorageCache($baseDir);
        jsonResponse(array('success' => true, 'extracted' => $extractedCount, 'message' => "압축 해제 완료 ({$extractedCount}개 파일)"));
    } elseif (preg_match('/\.(tar|tar\.gz|tgz)$/i', $lowerName)) {
        $isTarGz = (bool)preg_match('/\.(tar\.gz|tgz)$/i', $lowerName);
        $tarSize = (float) getSafeFileSize($fullPath);
        if ($tarSize > $maxExtractBytes) {
            jsonResponse(array('success' => false, 'error' => '압축 파일 크기가 500MB를 초과하여 서버 보호를 위해 해제가 차단되었습니다.'), 400);
        }

        $listCmd = 'export LC_ALL=C.UTF-8 && timeout 5 tar -tv' . ($isTarGz ? 'z' : '') . ' --quoting-style=literal -f ' . safeShellArg($fullPath) . ' 2>/dev/null';
        $lines = array();
        $listRet = 0;
        @exec($listCmd, $lines, $listRet);
        if ($listRet !== 0 || empty($lines)) {
            $errMsg = ($listRet === 124) ? 'TAR 압축 목록 검사 시간(5초)을 초과하여 안전을 위해 차단되었습니다.' : 'TAR 압축 파일 목록을 읽을 수 없거나 손상된 아카이브입니다.';
            jsonResponse(array('success' => false, 'error' => $errMsg), 400);
        }
        if (count($lines) > 1000) {
            jsonResponse(array('success' => false, 'error' => '압축 파일 내 항목 수가 1,000개를 초과하여 서버 Inode 및 CPU 보호를 위해 차단되었습니다.'), 400);
        }

        $totalUncompressed = 0.0;
        foreach ($lines as $line) {
            $line = trim($line);
            if ($line === '') continue;
            $parts = preg_split('/\s+/', $line, 6);
            if (count($parts) < 6) continue;
            $perms = $parts[0];
            $uSize = (float)$parts[2];
            $rawTarName = $parts[5];
            if (strpos($rawTarName, '\\') !== false) {
                $rawTarName = preg_replace_callback('/\\\\([0-7]{3})/', function($m) {
                    return chr(octdec($m[1]));
                }, $rawTarName);
            }
            $eName = ensureUtf8($rawTarName);

            if (in_array($perms[0], array('l', 'h', 'b', 'c', 'p'), true)) {
                jsonResponse(array('success' => false, 'error' => '심볼릭 링크, 하드 링크 또는 특수 장치가 포함된 압축 파일은 보안상 해제할 수 없습니다.'), 403);
            }
            if (strpos($eName, '..') !== false || strpos($eName, "\0") !== false || substr($eName, 0, 1) === '/') {
                jsonResponse(array('success' => false, 'error' => '보안 위협(상위 경로 침투 Tar-Slip)이 감지되어 압축 해제가 차단되었습니다.'), 403);
            }
            $trimmed = trim($eName, '/');
            if ($trimmed === '') continue;
            $segments = explode('/', $trimmed);
            if (count($segments) > 12) {
                jsonResponse(array('success' => false, 'error' => '압축 파일 내부 폴더 중첩 깊이가 허용 한도(12단계)를 초과하여 차단되었습니다.'), 400);
            }
            foreach ($segments as $seg) {
                if (!isValidFileName($seg)) {
                    jsonResponse(array('success' => false, 'error' => '압축 파일 내부에 허용되지 않는 이름이 포함되어 차단되었습니다: ' . $seg), 403);
                }
                if (hasDangerousExtension($seg)) {
                    jsonResponse(array('success' => false, 'error' => '압축 파일 내부에 실행 가능한 웹 스크립트(' . $seg . ')가 포함되어 있어 차단되었습니다.'), 403);
                }
            }
            $totalUncompressed += $uSize;
            if ($totalUncompressed > $maxExtractBytes) {
                jsonResponse(array('success' => false, 'error' => '압축 해제 후 총 용량이 500MB를 초과하여 서버 보호를 위해 차단되었습니다.'), 400);
            }
        }

        if (!hasEnoughDiskSpace($baseDir, $totalUncompressed)) {
            jsonResponse(array('success' => false, 'error' => '압축을 해제할 디스크 여유 공간이 부족합니다.'), 507);
        }

        $tarExtractCmd = 'export LC_ALL=C.UTF-8 && timeout 30 tar -x' . ($isTarGz ? 'z' : '') . ' -f ' . safeShellArg($fullPath) . ' -C ' . safeShellArg($targetExtractDir) . ' --no-same-owner --no-same-permissions --touch 2>&1';
        $tarOut = array();
        $tarRet = 0;
        @exec($tarExtractCmd, $tarOut, $tarRet);
        if ($tarRet !== 0) {
            $errMsg = ($tarRet === 124) ? '압축 해제 제한 시간(30초)을 초과했습니다.' : 'TAR 압축 해제 중 오류가 발생했습니다.';
            jsonResponse(array('success' => false, 'error' => $errMsg), 500);
        }

        @chmod($targetExtractDir, 0777);
        @chgrp($targetExtractDir, 'share');
        @shell_exec('export LC_ALL=C.UTF-8 && find ' . safeShellArg($targetExtractDir) . ' -type f -exec chmod 0666 {} + 2>/dev/null');
        @shell_exec('export LC_ALL=C.UTF-8 && find ' . safeShellArg($targetExtractDir) . ' -type d -exec chmod 0777 {} + 2>/dev/null');
        @shell_exec('export LC_ALL=C.UTF-8 && chgrp -R share ' . safeShellArg($targetExtractDir) . ' 2>/dev/null');

        $extractedCount = count($lines);
        jsonResponse(array('success' => true, 'extracted' => $extractedCount, 'message' => "압축 해제 완료 ({$extractedCount}개 항목)"));
    } else {
        jsonResponse(array('success' => false, 'error' => '안전 압축 해제는 현재 .zip 및 .tar/.tar.gz 형식을 지원합니다.'), 400);
    }
}

// -------------------------------------------------------------
// 17. CREATE ZIP ARCHIVE FROM SELECTED ITEMS (action=compress)
// -------------------------------------------------------------
if ($action === 'compress') {
    @set_time_limit(300);
    if (!is_dir($fullPath) || isProtectedPath($fullPath) || $fullPath === $baseDir) {
        jsonResponse(array('success' => false, 'error' => '현재 위치에서는 압축 파일을 생성할 수 없습니다.'), 403);
    }
    if (!class_exists('ZipArchive')) {
        jsonResponse(array('success' => false, 'error' => '서버에 ZipArchive 모듈이 없습니다.'), 500);
    }

    $items = isset($_POST['items']) ? $_POST['items'] : array();
    $zipName = isset($_POST['name']) ? trim($_POST['name']) : 'archive.zip';
    if ($zipName !== '' && strtolower(substr($zipName, -4)) !== '.zip') {
        $zipName .= '.zip';
    }
    if (!isValidFileName($zipName) || hasDangerousExtension($zipName)) {
        jsonResponse(array('success' => false, 'error' => '유효하지 않은 ZIP 파일 이름입니다.'), 400);
    }

    $destZip = $fullPath . '/' . $zipName;
    if (file_exists($destZip)) {
        jsonResponse(array('success' => false, 'error' => '동일한 이름의 파일이 이미 존재합니다.'), 400);
    }

    // Total size guard (max 300MB for compression on 650MHz CPU)
    $maxCompressBytes = 314572800;
    $totalBytes = 0.0;
    $validSources = array();

    foreach ($items as $itemRel) {
        $itemRel = ltrim(str_replace('\\', '/', trim($itemRel)), '/');
        if ($itemRel === '' || strpos($itemRel, '..') !== false) continue;
        $rawSrcPath = $baseDir . '/' . $itemRel;
        if (is_link($rawSrcPath)) continue;
        $srcFull = realpath($rawSrcPath);
        if ($srcFull === false || $srcFull === $baseDir || (dirname($srcFull) === $baseDir && is_dir($srcFull)) || isProtectedPath($srcFull)) continue;
        if (!isWithinBaseDir($srcFull, $baseDir) || is_link($srcFull) || hasDangerousExtension(basename($srcFull))) continue;

        if (is_dir($srcFull)) {
            $duOut = trim(@shell_exec('export LC_ALL=C.UTF-8 && timeout 5 du -sb -P -- ' . safeShellArg($srcFull) . ' 2>/dev/null'));
            $totalBytes += (float) strtok($duOut, "\t ");
        } else {
            $totalBytes += (float) getSafeFileSize($srcFull);
        }
        if ($totalBytes > $maxCompressBytes) {
            jsonResponse(array('success' => false, 'error' => '서버 CPU 보호를 위해 300MB 이하의 항목만 ZIP 압축 생성이 가능합니다.'), 400);
        }
        $validSources[] = $srcFull;
    }

    if (empty($validSources)) {
        jsonResponse(array('success' => false, 'error' => '압축할 유효한 항목이 없습니다.'), 400);
    }

    if (!hasEnoughDiskSpace($baseDir, $totalBytes)) {
        jsonResponse(array('success' => false, 'error' => 'ZIP 파일을 생성할 디스크 여유 공간이 부족합니다.'), 507);
    }

    $za = new ZipArchive();
    if ($za->open($destZip, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
        jsonResponse(array('success' => false, 'error' => 'ZIP 파일을 생성할 수 없습니다.'), 500);
    }

    $zipAddedCount = 0;
    if (!function_exists('addPathToZip')) {
        function addPathToZip($za, $srcPath, $zipPrefix, &$addedCount, $maxFiles = 500) {
            if (connection_aborted() || $addedCount >= $maxFiles || is_link($srcPath) || isProtectedPath($srcPath) || (isset($GLOBALS['destZip']) && $srcPath === $GLOBALS['destZip'])) return;
            if (is_dir($srcPath)) {
                $za->addEmptyDir($zipPrefix);
                $entries = @scandir($srcPath);
                if ($entries === false) return;
                foreach ($entries as $e) {
                    if ($e === '.' || $e === '..' || $e[0] === '.' || hasDangerousExtension($e)) continue;
                    if ($addedCount >= $maxFiles) break;
                    addPathToZip($za, $srcPath . '/' . $e, $zipPrefix . '/' . $e, $addedCount, $maxFiles);
                }
            } else {
                $za->addFile($srcPath, $zipPrefix);
                $addedCount++;
            }
        }
    }

    $usedZipNames = array();
    foreach ($validSources as $src) {
        if (connection_aborted()) {
            $za->close();
            @unlink($destZip);
            exit;
        }
        $base = basename($src);
        $entryName = $base;
        if (isset($usedZipNames[strtolower($entryName)])) {
            $dotPos = (!is_dir($src)) ? strrpos($base, '.') : false;
            $stem = ($dotPos !== false && $dotPos > 0) ? substr($base, 0, $dotPos) : $base;
            $extPart = ($dotPos !== false && $dotPos > 0) ? substr($base, $dotPos) : '';
            $n = 2;
            while (isset($usedZipNames[strtolower($stem . ' (' . $n . ')' . $extPart)])) {
                $n++;
            }
            $entryName = $stem . ' (' . $n . ')' . $extPart;
        }
        $usedZipNames[strtolower($entryName)] = true;
        addPathToZip($za, $src, $entryName, $zipAddedCount, 500);
    }

    $za->close();
    @chmod($destZip, 0666);
    @chgrp($destZip, 'share');

    jsonResponse(array(
        'success' => true,
        'name' => $zipName,
        'message' => "ZIP 압축 완료: {$zipName}"
    ));
}

// -------------------------------------------------------------
// 18. ZERO-FORK NAS SYSTEM RESOURCE MONITOR (action=system_status)
// -------------------------------------------------------------
if ($action === 'system_status') {
    // 1. Load Average from /proc/loadavg (No shell fork)
    $loadRaw = @file_get_contents('/proc/loadavg');
    $loadParts = $loadRaw ? preg_split('/\s+/', trim($loadRaw)) : array('0.00', '0.00', '0.00');
    $load1 = isset($loadParts[0]) ? $loadParts[0] : '0.00';
    $load5 = isset($loadParts[1]) ? $loadParts[1] : '0.00';
    $load15 = isset($loadParts[2]) ? $loadParts[2] : '0.00';

    // 2. Memory & Swap from /proc/meminfo
    $memRaw = @file_get_contents('/proc/meminfo');
    $memInfo = array();
    if ($memRaw) {
        foreach (explode("\n", $memRaw) as $line) {
            if (preg_match('/^([A-Za-z_]+):\s+(\d+)/', trim($line), $m)) {
                $memInfo[$m[1]] = (float) $m[2] * 1024.0; // kB to Bytes
            }
        }
    }
    $memTotal = isset($memInfo['MemTotal']) ? $memInfo['MemTotal'] : 0.0;
    $memFree = isset($memInfo['MemFree']) ? $memInfo['MemFree'] : 0.0;
    $buffers = isset($memInfo['Buffers']) ? $memInfo['Buffers'] : 0.0;
    $cached = isset($memInfo['Cached']) ? $memInfo['Cached'] : 0.0;
    $memAvailable = $memFree + $buffers + $cached;
    $memUsed = max(0.0, $memTotal - $memAvailable);
    $memPct = ($memTotal > 0) ? round(($memUsed / $memTotal) * 100, 1) : 0;

    $swapTotal = isset($memInfo['SwapTotal']) ? $memInfo['SwapTotal'] : 0.0;
    $swapFree = isset($memInfo['SwapFree']) ? $memInfo['SwapFree'] : 0.0;
    $swapUsed = max(0.0, $swapTotal - $swapFree);
    $swapPct = ($swapTotal > 0) ? round(($swapUsed / $swapTotal) * 100, 1) : 0;

    // 3. Uptime from /proc/uptime
    $upRaw = @file_get_contents('/proc/uptime');
    $upSecs = $upRaw ? (int) floatval(strtok(trim($upRaw), ' ')) : 0;
    $days = floor($upSecs / 86400);
    $hours = floor(($upSecs % 86400) / 3600);
    $mins = floor(($upSecs % 3600) / 60);
    $uptimeStr = ($days > 0 ? "{$days}일 " : '') . "{$hours}시간 {$mins}분";

    // 4. Storage capacity & 3-category breakdown for Storage Meter (/shares) with 15-min TTL cache
    $diskTotal = (float) @disk_total_space($baseDir);
    $diskFree = (float) @disk_free_space($baseDir);
    $diskUsed = max(0.0, $diskTotal - $diskFree);
    $diskPct = ($diskTotal > 0) ? round(($diskUsed / $diskTotal) * 100, 1) : 0;

    $gbDiv = 1073741824.0;
    $forceStorage = (isset($_REQUEST['force_storage']) && $_REQUEST['force_storage'] == '1');
    $storageCacheFile = $baseDir . '/.explorer_cache_storage.json';
    $storageCacheTtl = 900; // 15 minutes
    $storageCats = null;
    $storageCachedAt = 0;
    $storageFromCache = false;

    if (!$forceStorage && is_file($storageCacheFile)) {
        $cMtime = (int)@filemtime($storageCacheFile);
        if ($cMtime > 0 && (time() - $cMtime) < $storageCacheTtl) {
            $cachedJson = @json_decode(@file_get_contents($storageCacheFile), true);
            if (is_array($cachedJson) && isset($cachedJson['categories']) && is_array($cachedJson['categories'])) {
                $storageCats = $cachedJson['categories'];
                $storageCachedAt = $cMtime;
                $storageFromCache = true;
            }
        }
    }

    if ($storageCats === null) {
        $catMap = array(
            'video' => array('name' => '영상', 'bytes' => 0.0, 'count' => 0, 'top' => array()),
            'archive' => array('name' => '압축·기타', 'bytes' => 0.0, 'count' => 0, 'top' => array()),
            'media' => array('name' => '사진·오디오·문서', 'bytes' => 0.0, 'count' => 0, 'top' => array())
        );
        $vExts = array('mp4', 'mkv', 'webm', 'mov', 'avi', 'm4v', 'flv', 'wmv', 'ts');
        $mExts = array('jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'heic', 'mp3', 'flac', 'wav', 'ogg', 'm4a', 'aac', 'opus', 'pdf', 'txt', 'log', 'md', 'smi', 'sami', 'srt', 'ass', 'ssa', 'vtt', 'json', 'xml', 'csv', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx');

        $smScanned = 0;
        if (!function_exists('scanStorageBreakdown')) {
            function scanStorageBreakdown($dirPath, $baseDir, $depth, $maxDepth, &$catMap, $vExts, $mExts, &$scanned) {
                if (connection_aborted() || $depth > $maxDepth || $scanned >= 4000) return;
                if (isProtectedPath($dirPath)) return;
                $entries = @scandir($dirPath);
                if ($entries === false) return;
                $subs = array();
                foreach ($entries as $entry) {
                    if ($entry === '.' || $entry === '..' || $entry[0] === '.') continue;
                    if ($entry === 'lost+found' || $entry === 'twonky' || $entry === 'webexplorer' || $entry === 'webplayer') continue;
                    $itemFull = $dirPath . '/' . $entry;
                    if (is_link($itemFull) || isProtectedPath($itemFull)) continue;
                    $scanned++;
                    if (is_dir($itemFull)) {
                        if ($depth < $maxDepth) $subs[] = $itemFull;
                    } else {
                        $st = @stat($itemFull);
                        if (!$st) continue;
                        $szStr = sprintf('%u', $st['size']);
                        if (isset($st['blocks']) && ($st['blocks'] * 512.0 > 4294967296.0)) {
                            $out = trim(@shell_exec('export LC_ALL=C.UTF-8 && timeout 2 stat -c "%s" -- ' . safeShellArg($itemFull) . ' 2>/dev/null'));
                            if ($out !== '' && ctype_digit($out)) $szStr = $out;
                        }
                        $sz = (float)$szStr;
                        if ($sz <= 0) continue;
                        $dp = strrpos($entry, '.');
                        $ext = ($dp !== false) ? strtolower(substr($entry, $dp + 1)) : '';
                        if (in_array($ext, $vExts, true)) $ck = 'video';
                        elseif (in_array($ext, $mExts, true)) $ck = 'media';
                        else $ck = 'archive';

                        $catMap[$ck]['bytes'] += $sz;
                        $catMap[$ck]['count']++;

                        $topRef = &$catMap[$ck]['top'];
                        $tCount = count($topRef);
                        if ($tCount < 5 || $sz > $topRef[$tCount - 1]['bytes']) {
                            $relItem = ltrim(substr($itemFull, strlen($baseDir)), '/');
                            $parentRel = dirname($relItem);
                            if ($parentRel === '.') $parentRel = 'shares';
                            $newItem = array(
                                'name' => ensureUtf8($entry),
                                'rel_path' => ensureUtf8($relItem),
                                'folder' => ensureUtf8($parentRel),
                                'bytes' => $sz,
                                'size_gb' => round($sz / 1073741824.0, 2),
                                'size_formatted' => formatBytes($sz)
                            );
                            // O(5) insertion instead of repeated usort
                            $inserted = false;
                            for ($idx = 0; $idx < $tCount; $idx++) {
                                if ($sz > $topRef[$idx]['bytes']) {
                                    array_splice($topRef, $idx, 0, array($newItem));
                                    $inserted = true;
                                    break;
                                }
                            }
                            if (!$inserted) $topRef[] = $newItem;
                            if (count($topRef) > 5) array_pop($topRef);
                        }
                        unset($topRef);
                    }
                }
                foreach ($subs as $sub) {
                    if ($scanned >= 4000) break;
                    scanStorageBreakdown($sub, $baseDir, $depth + 1, $maxDepth, $catMap, $vExts, $mExts, $scanned);
                }
            }
        }
        scanStorageBreakdown($baseDir, $baseDir, 1, 5, $catMap, $vExts, $mExts, $smScanned);

        $storageCats = array();
        foreach (array('video', 'archive', 'media') as $ck) {
            $storageCats[] = array(
                'key' => $ck,
                'name' => $catMap[$ck]['name'],
                'size_gb' => round($catMap[$ck]['bytes'] / $gbDiv, 2),
                'size_formatted' => formatBytes($catMap[$ck]['bytes']),
                'file_count' => $catMap[$ck]['count'],
                'files' => $catMap[$ck]['top']
            );
        }
        $storageCachedAt = time();
        @file_put_contents($storageCacheFile, json_encode(array('cached_at' => $storageCachedAt, 'categories' => $storageCats), JSON_UNESCAPED_UNICODE), LOCK_EX);
        @chmod($storageCacheFile, 0666);
    }

    jsonResponse(array(
        'success' => true,
        'hostname' => @gethostname() ? @gethostname() : 'WDMyCloud',
        'php_version' => PHP_VERSION,
        'uptime' => $uptimeStr,
        'load' => array(
            '1m' => $load1,
            '5m' => $load5,
            '15m' => $load15
        ),
        'memory' => array(
            'total_formatted' => formatBytes($memTotal),
            'used_formatted' => formatBytes($memUsed),
            'available_formatted' => formatBytes($memAvailable),
            'cached_formatted' => formatBytes($buffers + $cached),
            'used_pct' => $memPct
        ),
        'swap' => array(
            'total_formatted' => formatBytes($swapTotal),
            'used_formatted' => formatBytes($swapUsed),
            'used_pct' => $swapPct
        ),
        'disk' => array(
            'total_gb' => round($diskTotal / $gbDiv, 1),
            'used_gb' => round($diskUsed / $gbDiv, 1),
            'free_gb' => round($diskFree / $gbDiv, 1),
            'total_formatted' => formatBytes($diskTotal),
            'used_formatted' => formatBytes($diskUsed),
            'free_formatted' => formatBytes($diskFree),
            'used_pct' => $diskPct
        ),
        'storage_meter' => array(
            'capacity_gb' => round($diskTotal / $gbDiv, 1),
            'used_gb' => round($diskUsed / $gbDiv, 1),
            'from_cache' => $storageFromCache,
            'cached_at' => $storageCachedAt,
            'cached_formatted' => $storageCachedAt ? date('H:i', $storageCachedAt) : '-',
            'categories' => $storageCats
        )
    ));
}

// -------------------------------------------------------------
// 19. FILE INTEGRITY HASH CHECKSUM VERIFIER (action=checksum — MD5 / SHA-1 / SHA-256)
// -------------------------------------------------------------
if ($action === 'checksum') {
    @set_time_limit(180);
    if (!is_file($fullPath) || is_link($fullPath) || isProtectedPath($fullPath)) {
        jsonResponse(array('success' => false, 'error' => '유효한 일반 파일이 아닙니다.'), 400);
    }

    $fileName = basename($fullPath);
    if ($fileName[0] === '.' || hasDangerousExtension($fileName)) {
        jsonResponse(array('success' => false, 'error' => '시스템 보호 파일의 체크섬은 조회할 수 없습니다.'), 403);
    }

    $sizeBytes = (float) getSafeFileSize($fullPath);
    if ($sizeBytes > 2147483648.0) { // 2GB cap to protect 650MHz ARMv7 CPU
        jsonResponse(array('success' => false, 'error' => '서버 CPU 부하 방지를 위해 2GB 이하 파일만 웹 해시 계산을 지원합니다.'), 400);
    }

    // High performance single-pass streaming hash (Zero subprocess fork, single disk read pass for MD5+SHA1+SHA256)
    $hMd5 = function_exists('hash_init') ? @hash_init('md5') : null;
    $hSha1 = function_exists('hash_init') ? @hash_init('sha1') : null;
    $hSha256 = function_exists('hash_init') ? @hash_init('sha256') : null;

    $md5 = '';
    $sha1 = '';
    $sha256 = '';

    if ($hMd5 && $hSha1 && $hSha256) {
        $fp = @fopen($fullPath, 'rb');
        if ($fp) {
            while (!feof($fp)) {
                if (connection_aborted()) {
                    fclose($fp);
                    exit;
                }
                $chunk = fread($fp, 65536);
                if ($chunk === '' || $chunk === false) break;
                hash_update($hMd5, $chunk);
                hash_update($hSha1, $chunk);
                hash_update($hSha256, $chunk);
            }
            fclose($fp);
            $md5 = hash_final($hMd5);
            $sha1 = hash_final($hSha1);
            $sha256 = hash_final($hSha256);
        }
    } else {
        $md5 = @md5_file($fullPath);
        $sha1 = @sha1_file($fullPath);
        $sha256 = function_exists('hash_file') ? @hash_file('sha256', $fullPath) : '';
    }

    if (!$md5 && !$sha256) {
        jsonResponse(array('success' => false, 'error' => '해시 체크섬을 계산할 수 없습니다.'), 500);
    }

    jsonResponse(array(
        'success' => true,
        'name' => basename($fullPath),
        'size_formatted' => formatBytes($sizeBytes),
        'md5' => $md5 ?: '-',
        'sha1' => $sha1 ?: '-',
        'sha256' => $sha256 ?: '-'
    ));
}

// -------------------------------------------------------------
// 20. ZERO-RESIDUE STREAMING STORE ZIP DOWNLOAD (action=download_zip, POST + CSRF)
// -------------------------------------------------------------
if ($action === 'download_zip') {
    @set_time_limit(600);
    $items = isset($_POST['items']) ? $_POST['items'] : array();
    if (!is_array($items) || empty($items)) {
        jsonResponse(array('success' => false, 'error' => '다운로드할 항목이 선택되지 않았습니다.'), 400);
    }

    $items = array_slice(array_unique($items), 0, 200);
    $maxZipStreamBytes = 524288000.0; // 500MB cap (STORE streaming uses 0 temp disk & ~0% CPU)
    $totalBytes = 0.0;
    $validSources = array();

    foreach ($items as $itemRel) {
        $itemRel = ltrim(str_replace('\\', '/', trim($itemRel)), '/');
        if ($itemRel === '' || strpos($itemRel, '..') !== false || strpos($itemRel, "\0") !== false) continue;
        $rawSrcPath = $baseDir . '/' . $itemRel;
        if (is_link($rawSrcPath)) continue;
        $srcFull = realpath($rawSrcPath);
        if ($srcFull === false || $srcFull === $baseDir || (dirname($srcFull) === $baseDir && is_dir($srcFull)) || is_link($srcFull) || isProtectedPath($srcFull)) continue;
        if (!isWithinBaseDir($srcFull, $baseDir)) continue;
        if (hasDangerousExtension(basename($srcFull))) continue;

        if (is_dir($srcFull)) {
            $duOut = trim(@shell_exec('export LC_ALL=C.UTF-8 && timeout 5 du -sb -P -- ' . safeShellArg($srcFull) . ' 2>/dev/null'));
            $totalBytes += (float) strtok($duOut, "\t ");
        } else {
            $totalBytes += (float) getSafeFileSize($srcFull);
        }
        if ($totalBytes > $maxZipStreamBytes) {
            header('Content-Type: text/plain; charset=utf-8');
            header('HTTP/1.1 400 Bad Request');
            echo "서버 보호를 위해 일괄 묶음 다운로드는 총 500MB 이하만 지원합니다.";
            exit;
        }
        $validSources[] = $srcFull;
    }

    if (empty($validSources)) {
        header('HTTP/1.1 400 Bad Request');
        echo "유효한 다운로드 대상 항목이 없습니다.";
        exit;
    }

    // Collect flat file/dir entry list before streaming (max 500 files, ZIP32 < 2GB per file)
    $zipEntries = array();
    $fileCount = 0;
    if (!function_exists('collectStreamZipEntries')) {
        function collectStreamZipEntries($srcPath, $zipPrefix, &$entries, &$fileCount, $maxFiles = 500) {
            if (connection_aborted() || $fileCount >= $maxFiles || is_link($srcPath) || isProtectedPath($srcPath)) return;
            if (is_dir($srcPath)) {
                $dirEntry = rtrim($zipPrefix, '/') . '/';
                $entries[] = array('path' => $srcPath, 'name' => $dirEntry, 'is_dir' => true, 'size' => 0, 'mtime' => (int)@filemtime($srcPath));
                $list = @scandir($srcPath);
                if ($list === false) return;
                foreach ($list as $e) {
                    if ($e === '.' || $e === '..' || $e[0] === '.' || hasDangerousExtension($e)) continue;
                    if ($fileCount >= $maxFiles) break;
                    collectStreamZipEntries($srcPath . '/' . $e, $zipPrefix . '/' . $e, $entries, $fileCount, $maxFiles);
                }
            } else {
                $sz = (float)getSafeFileSize($srcPath);
                if ($sz >= 2147483647.0) return; // ZIP32 single-file limit
                $entries[] = array('path' => $srcPath, 'name' => $zipPrefix, 'is_dir' => false, 'size' => (int)$sz, 'mtime' => (int)@filemtime($srcPath));
                $fileCount++;
            }
        }
    }

    $usedStreamZipNames = array();
    foreach ($validSources as $src) {
        $base = basename($src);
        $entryName = $base;
        if (isset($usedStreamZipNames[strtolower($entryName)])) {
            $dotPos = (!is_dir($src)) ? strrpos($base, '.') : false;
            $stem = ($dotPos !== false && $dotPos > 0) ? substr($base, 0, $dotPos) : $base;
            $extPart = ($dotPos !== false && $dotPos > 0) ? substr($base, $dotPos) : '';
            $n = 2;
            while (isset($usedStreamZipNames[strtolower($stem . ' (' . $n . ')' . $extPart)])) $n++;
            $entryName = $stem . ' (' . $n . ')' . $extPart;
        }
        $usedStreamZipNames[strtolower($entryName)] = true;
        collectStreamZipEntries($src, $entryName, $zipEntries, $fileCount, 500);
    }

    if (empty($zipEntries)) {
        header('HTTP/1.1 400 Bad Request');
        echo "압축할 수 있는 파일이 없습니다.";
        exit;
    }

    $dlName = count($validSources) === 1
        ? (basename($validSources[0]) . '.zip')
        : ('MyCloud_Selected_' . date('Ymd_His') . '.zip');
    $safeDlName = str_replace(array('"', "\r", "\n"), '', $dlName);
    $encodedDlName = rawurlencode($dlName);

    header('Content-Description: File Transfer');
    header('Content-Type: application/zip');
    header('Content-Disposition: attachment; filename="' . $safeDlName . '"; filename*=UTF-8\'\'' . $encodedDlName);
    header('Content-Transfer-Encoding: binary');
    header('X-Accel-Buffering: no');
    while (ob_get_level()) @ob_end_clean();

    // Pure-PHP streaming STORE (method 0) ZIP writer: 0 temp disk files, ~0% CPU
    $centralDir = '';
    $offset = 0;
    $writtenEntries = 0;

    foreach ($zipEntries as $ent) {
        if (connection_aborted()) exit;
        $nameUtf8 = ensureUtf8($ent['name']);
        $nameLen = strlen($nameUtf8);
        $ts = $ent['mtime'] > 0 ? $ent['mtime'] : time();
        $dt = getdate($ts);
        $dosTime = (($dt['hours'] << 11) | ($dt['minutes'] << 5) | ($dt['seconds'] >> 1)) & 0xFFFF;
        $dosDate = ((max(0, $dt['year'] - 1980) << 9) | ($dt['mon'] << 5) | $dt['mday']) & 0xFFFF;
        $gpFlag = 0x0800; // UTF-8 filename flag (bit 11)

        if ($ent['is_dir']) {
            $crc = 0;
            $size = 0;
            $extAttr = 0x10;
            $localHeader = pack('VvvvvvVVVvv', 0x04034b50, 20, $gpFlag, 0, $dosTime, $dosDate, $crc, $size, $size, $nameLen, 0) . $nameUtf8;
            echo $localHeader;
            flush();
        } else {
            $size = $ent['size'];
            $crcHex = @hash_file('crc32b', $ent['path']);
            if ($crcHex === false) continue;
            $crcArr = unpack('N', pack('H8', $crcHex));
            $crc = $crcArr[1];
            $extAttr = 0x20;
            $fp = @fopen($ent['path'], 'rb');
            if (!$fp) continue;

            $localHeader = pack('VvvvvvVVVvv', 0x04034b50, 20, $gpFlag, 0, $dosTime, $dosDate, $crc, $size, $size, $nameLen, 0) . $nameUtf8;
            echo $localHeader;
            $bytesLeft = $size;
            while (!feof($fp) && $bytesLeft > 0) {
                if (connection_aborted()) {
                    fclose($fp);
                    exit;
                }
                $buf = fread($fp, min(262144, $bytesLeft));
                if ($buf === false || $buf === '') break;
                echo $buf;
                flush();
                $bytesLeft -= strlen($buf);
            }
            fclose($fp);
        }

        $centralDir .= pack('VvvvvvvVVVvvvvvVV',
            0x02014b50, // Central file header signature
            20,         // Version made by
            20,         // Version needed
            $gpFlag,    // General purpose bit flag (UTF-8)
            0,          // Compression method: 0 (STORE)
            $dosTime,
            $dosDate,
            $crc,
            $size,
            $size,
            $nameLen,
            0, 0, 0, 0,
            $extAttr,
            $offset
        ) . $nameUtf8;

        $offset += strlen($localHeader) + $size;
        $writtenEntries++;
    }

    $cdSize = strlen($centralDir);
    $eocd = pack('VvvvvVVv', 0x06054b50, 0, 0, $writtenEntries, $writtenEntries, $cdSize, $offset, 0);
    echo $centralDir . $eocd;
    flush();
    exit;
}

// -------------------------------------------------------------
// 21. RECENTLY MODIFIED FILES DISCOVERY (action=recent, top 100 newest files)
// -------------------------------------------------------------
if ($action === 'recent') {
    $scanRoot = is_dir($fullPath) ? $fullPath : $baseDir;
    $collected = array();
    $scannedCount = 0;

    if (!function_exists('scanRecentFiles')) {
        function scanRecentFiles($dirPath, $baseDir, $depth, $maxDepth, &$collected, &$scannedCount) {
            if (connection_aborted() || $depth > $maxDepth || $scannedCount >= 4000) return;
        if (isProtectedPath($dirPath)) return;

        $entries = @scandir($dirPath);
        if ($entries === false) return;

        $subDirs = array();
        foreach ($entries as $entry) {
            if ($entry === '.' || $entry === '..' || $entry[0] === '.' || hasDangerousExtension($entry)) continue;
            if ($entry === 'lost+found' || $entry === 'twonky' || $entry === 'webexplorer' || $entry === 'webplayer') continue;

            $itemFull = $dirPath . '/' . $entry;
            if (is_link($itemFull) || isProtectedPath($itemFull)) continue;
            $scannedCount++;

            if (is_dir($itemFull)) {
                if ($depth < $maxDepth) {
                    $subDirs[] = $itemFull;
                }
            } else {
                $mtime = @filemtime($itemFull) ?: 0;
                $collected[] = array(
                    'full' => $itemFull,
                    'name' => ensureUtf8($entry),
                    'mtime' => $mtime
                );
            }
        }

        foreach ($subDirs as $sub) {
            if ($scannedCount >= 4000) break;
            scanRecentFiles($sub, $baseDir, $depth + 1, $maxDepth, $collected, $scannedCount);
        }
    }

    }
    scanRecentFiles($scanRoot, $baseDir, 1, 4, $collected, $scannedCount);

    usort($collected, function($a, $b) {
        return $b['mtime'] - $a['mtime'];
    });

    $topRecent = array_slice($collected, 0, 100);
    $files = array();
    foreach ($topRecent as $rf) {
        $itemFull = $rf['full'];
        $name = $rf['name'];
        $relItem = ltrim(substr($itemFull, strlen($baseDir)), '/');
        $parentRel = dirname($relItem);
        if ($parentRel === '.') $parentRel = '';

        $dotPos = strrpos($name, '.');
        $ext = ($dotPos !== false) ? strtolower(substr($name, $dotPos + 1)) : '';
        $sizeStr = getSafeFileSize($itemFull, $ext);
        $sizeFloat = (float) $sizeStr;

        $files[] = array(
            'name' => $name,
            'rel_path' => $relItem,
            'parent_rel' => $parentRel,
            'is_dir' => false,
            'ext' => $ext,
            'size' => $sizeFloat,
            'size_formatted' => formatBytes($sizeFloat),
            'mtime' => $rf['mtime'],
            'mtime_formatted' => $rf['mtime'] ? date('Y-m-d H:i', $rf['mtime']) : '-'
        );
    }

    jsonResponse(array(
        'success' => true,
        'base_path' => $relPath,
        'files' => $files
    ));
}

// -------------------------------------------------------------
// 22. QUICK FOLDER TREE PICKER & LAZY SIDEBAR TREE (action=dir_tree)
// -------------------------------------------------------------
if ($action === 'dir_tree') {
    $folders = array();
    $maxFolders = 200;

    // Lazy 1-level mode for Desktop Folder Tree Sidebar (?action=dir_tree&lazy=1&parent=Public)
    if (!empty($_REQUEST['lazy'])) {
        $parentRel = isset($_REQUEST['parent']) ? trim($_REQUEST['parent']) : '';
        $parentRel = preg_replace('#/+#', '/', ltrim(str_replace('\\', '/', $parentRel), '/'));
        if (strpos($parentRel, '..') !== false || strpos($parentRel, "\0") !== false) {
            jsonResponse(array('success' => false, 'error' => '잘못된 경로입니다.'), 400);
        }
        $targetDir = $parentRel !== '' ? realpath($baseDir . '/' . $parentRel) : $baseDir;
        if ($targetDir === false || !is_dir($targetDir) || !isWithinBaseDir($targetDir, $baseDir) || isProtectedPath($targetDir)) {
            jsonResponse(array('success' => false, 'error' => '접근할 수 없는 폴더입니다.'), 403);
        }
        $entries = @scandir($targetDir);
        if ($entries !== false) {
            foreach ($entries as $entry) {
                if (count($folders) >= $maxFolders) break;
                if ($entry === '.' || $entry === '..' || $entry[0] === '.') continue;
                if ($entry === 'lost+found' || $entry === 'twonky' || $entry === 'webexplorer' || $entry === 'webplayer') continue;
                $itemFull = $targetDir . '/' . $entry;
                if (!is_dir($itemFull) || is_link($itemFull) || isProtectedPath($itemFull)) continue;
                $hasChildren = false;
                $subEntries = @scandir($itemFull);
                if ($subEntries !== false) {
                    foreach ($subEntries as $se) {
                        if ($se === '.' || $se === '..' || $se[0] === '.') continue;
                        if (is_dir($itemFull . '/' . $se) && !is_link($itemFull . '/' . $se)) {
                            $hasChildren = true;
                            break;
                        }
                    }
                }
                $relItem = ltrim(substr($itemFull, strlen($baseDir)), '/');
                $folders[] = array(
                    'rel_path' => ensureUtf8($relItem),
                    'name' => ensureUtf8($entry),
                    'has_children' => $hasChildren
                );
            }
        }
        jsonResponse(array('success' => true, 'parent' => $parentRel, 'folders' => $folders));
    }

    if (!function_exists('buildFolderTree')) {
        function buildFolderTree($dirPath, $baseDir, $depth, $maxDepth, &$folders, $maxFolders) {
        if (connection_aborted() || $depth > $maxDepth || count($folders) >= $maxFolders) return;
        $entries = @scandir($dirPath);
        if ($entries === false) return;

        foreach ($entries as $entry) {
            if (count($folders) >= $maxFolders) break;
            if ($entry === '.' || $entry === '..' || $entry[0] === '.') continue;
            if ($entry === 'lost+found' || $entry === 'twonky' || $entry === 'webexplorer' || $entry === 'webplayer') continue;

            $itemFull = $dirPath . '/' . $entry;
            if (!is_dir($itemFull) || is_link($itemFull) || isProtectedPath($itemFull)) continue;

            $relItem = ltrim(substr($itemFull, strlen($baseDir)), '/');
            $folders[] = array(
                'rel_path' => $relItem,
                'name' => ensureUtf8($entry),
                'depth' => $depth
            );

            if ($depth < $maxDepth) {
                buildFolderTree($itemFull, $baseDir, $depth + 1, $maxDepth, $folders, $maxFolders);
            }
        }
    }

    }
    buildFolderTree($baseDir, $baseDir, 1, 3, $folders, $maxFolders);

    jsonResponse(array(
        'success' => true,
        'folders' => $folders
    ));
}

// -------------------------------------------------------------
// 23. CHUNKED RESUMABLE LARGE FILE UPLOAD (IDEMPOTENT + CENTRAL STAGING + 4GB+ SAFE)
// -------------------------------------------------------------
if ($action === 'upload_chunk_status') {
    $uploadId = isset($_REQUEST['upload_id']) ? trim($_REQUEST['upload_id']) : '';
    if (!preg_match('/^[a-f0-9]{16,40}$/', $uploadId)) {
        jsonResponse(array('success' => false, 'error' => '유효하지 않은 업로드 세션 ID입니다.'), 400);
    }
    $stagingDir = $baseDir . '/.explorer_tmp_uploads';
    $partFile = $stagingDir . '/part_' . $uploadId . '.part';
    $metaFile = $stagingDir . '/part_' . $uploadId . '.meta.json';
    if (!is_file($partFile) || !is_file($metaFile)) {
        jsonResponse(array('success' => true, 'exists' => false, 'next_chunk' => 0, 'written_bytes' => 0));
    }
    $meta = @json_decode(@file_get_contents($metaFile), true);
    if (!is_array($meta) || !isset($meta['next_chunk'])) {
        jsonResponse(array('success' => true, 'exists' => false, 'next_chunk' => 0, 'written_bytes' => 0));
    }
    jsonResponse(array(
        'success' => true,
        'exists' => true,
        'next_chunk' => (int)$meta['next_chunk'],
        'written_bytes' => isset($meta['written_bytes']) ? (float)$meta['written_bytes'] : 0.0,
        'total_chunks' => isset($meta['total_chunks']) ? (int)$meta['total_chunks'] : 0
    ));
}

if ($action === 'upload_chunk' || $action === 'upload_chunk_abort') {
    @set_time_limit(300);
    $stagingDir = $baseDir . '/.explorer_tmp_uploads';
    if (!is_dir($stagingDir)) {
        @mkdir($stagingDir, 0777, true);
        @chmod($stagingDir, 0777);
        @chgrp($stagingDir, 'share');
    }

    $uploadId = isset($_POST['upload_id']) ? trim($_POST['upload_id']) : '';
    if (!preg_match('/^[a-f0-9]{16,40}$/', $uploadId)) {
        jsonResponse(array('success' => false, 'error' => '유효하지 않은 업로드 세션 ID입니다.'), 400);
    }

    $partFile = $stagingDir . '/part_' . $uploadId . '.part';
    $metaFile = $stagingDir . '/part_' . $uploadId . '.meta.json';
    $lockFile = $stagingDir . '/part_' . $uploadId . '.lock';

    if ($action === 'upload_chunk_abort') {
        if (file_exists($partFile) && !is_link($partFile)) @unlink($partFile);
        if (file_exists($metaFile) && !is_link($metaFile)) @unlink($metaFile);
        if (file_exists($lockFile) && !is_link($lockFile)) @unlink($lockFile);
        jsonResponse(array('success' => true, 'message' => '부분 업로드 파일이 정리되었습니다.'));
    }

    $targetDir = is_dir($fullPath) ? $fullPath : dirname($fullPath);
    if ($targetDir === $baseDir || isProtectedPath($targetDir)) {
        jsonResponse(array('success' => false, 'error' => '이 위치에는 파일을 업로드할 수 없습니다.'), 403);
    }

    // Optional relative subdirectory support
    $relSubDir = isset($_POST['rel_dir']) ? trim($_POST['rel_dir']) : '';
    if ($relSubDir !== '') {
        $relSubDir = preg_replace('#/+#', '/', trim(str_replace('\\', '/', $relSubDir), '/'));
        if (strpos($relSubDir, '..') !== false || strpos($relSubDir, "\0") !== false) {
            jsonResponse(array('success' => false, 'error' => '상위 참조(..)는 허용되지 않습니다.'), 400);
        }
        $subParts = explode('/', $relSubDir);
        if (count($subParts) > 12) {
            jsonResponse(array('success' => false, 'error' => '폴더 중첩 깊이 한도(12단계) 초과'), 400);
        }
        $curSub = $targetDir;
        foreach ($subParts as $seg) {
            if ($seg === '') continue;
            if (!isValidFileName($seg)) {
                jsonResponse(array('success' => false, 'error' => '유효하지 않은 하위 폴더 이름: ' . $seg), 400);
            }
            $curSub .= '/' . $seg;
            if (is_link($curSub) || isProtectedPath($curSub)) {
                jsonResponse(array('success' => false, 'error' => '보호 경로 또는 심볼릭 링크입니다.'), 403);
            }
            if (!is_dir($curSub)) {
                if (@mkdir($curSub, 0777)) {
                    @chmod($curSub, 0777);
                    @chgrp($curSub, 'share');
                } else {
                    jsonResponse(array('success' => false, 'error' => '하위 폴더 생성 실패: ' . $seg), 500);
                }
            }
        }
        $targetDir = $curSub;
    }

    $fileName = isset($_POST['filename']) ? basename(str_replace('\\', '/', trim($_POST['filename']))) : '';
    $chunkIndex = isset($_POST['chunk_index']) ? intval($_POST['chunk_index']) : -1;
    $totalChunks = isset($_POST['total_chunks']) ? intval($_POST['total_chunks']) : 0;
    $totalSize = isset($_POST['total_size']) ? (float)$_POST['total_size'] : 0.0;
    $conflictPolicy = isset($_POST['conflict']) ? trim($_POST['conflict']) : 'rename';
    if (!in_array($conflictPolicy, array('rename', 'skip', 'backup_overwrite'), true)) {
        $conflictPolicy = 'rename';
    }

    if (!isValidFileName($fileName) || $chunkIndex < 0 || $totalChunks <= 0 || $chunkIndex >= $totalChunks) {
        jsonResponse(array('success' => false, 'error' => '잘못된 청크 업로드 파라미터입니다.'), 400);
    }
    if (hasDangerousExtension($fileName)) {
        jsonResponse(array('success' => false, 'error' => '보안 정책에 따라 실행 스크립트 파일은 업로드할 수 없습니다.'), 403);
    }
    if (!isset($_FILES['chunk']) || $_FILES['chunk']['error'] !== UPLOAD_ERR_OK) {
        jsonResponse(array('success' => false, 'error' => '청크 데이터 수신에 실패했습니다.'), 400);
    }

    $chunkTmp = $_FILES['chunk']['tmp_name'];
    $chunkBytes = isset($_FILES['chunk']['size']) ? (float)$_FILES['chunk']['size'] : 0.0;

    $lockFp = @fopen($lockFile, 'c');
    if ($lockFp) @flock($lockFp, LOCK_EX);

    $meta = is_file($metaFile) ? @json_decode(@file_get_contents($metaFile), true) : null;
    $expectedChunk = (is_array($meta) && isset($meta['next_chunk'])) ? (int)$meta['next_chunk'] : 0;
    $writtenBytes = (is_array($meta) && isset($meta['written_bytes'])) ? (float)$meta['written_bytes'] : 0.0;

    // Strict idempotency: If this chunk was already committed (e.g. client retried after response timeout), do NOT double-append!
    if ($expectedChunk > 0 && $chunkIndex < $expectedChunk) {
        @unlink($chunkTmp);
        if ($lockFp) { @flock($lockFp, LOCK_UN); @fclose($lockFp); }
        jsonResponse(array('success' => true, 'completed' => false, 'deduplicated' => true, 'chunk_index' => $chunkIndex, 'next_chunk' => $expectedChunk));
    }

    if ($chunkIndex === 0) {
        if (!hasEnoughDiskSpace($baseDir, max($totalSize, $chunkBytes))) {
            @unlink($chunkTmp);
            if ($lockFp) { @flock($lockFp, LOCK_UN); @fclose($lockFp); }
            jsonResponse(array('success' => false, 'error' => 'NAS 디스크 여유 공간이 부족합니다. (최소 50MB 여유 필요)'), 507);
        }
        // Clean stale .part / .meta.json / .lock files older than 24h in staging dir
        $staleEntries = @scandir($stagingDir);
        if ($staleEntries) {
            $cutoff = time() - 86400;
            foreach ($staleEntries as $se) {
                if (strpos($se, 'part_') === 0) {
                    $sp = $stagingDir . '/' . $se;
                    if (@filemtime($sp) < $cutoff) @unlink($sp);
                }
            }
        }
        if (file_exists($partFile)) @unlink($partFile);
        $expectedChunk = 0;
        $writtenBytes = 0.0;
    } else {
        if (!file_exists($partFile) || $chunkIndex !== $expectedChunk) {
            @unlink($chunkTmp);
            if ($lockFp) { @flock($lockFp, LOCK_UN); @fclose($lockFp); }
            jsonResponse(array(
                'success' => false,
                'error' => '청크 순서가 일치하지 않거나 임시 파일이 유실되었습니다.',
                'expected_chunk' => $expectedChunk
            ), 409);
        }
        if (!hasEnoughDiskSpace($baseDir, $chunkBytes)) {
            @unlink($chunkTmp);
            if ($lockFp) { @flock($lockFp, LOCK_UN); @fclose($lockFp); }
            jsonResponse(array('success' => false, 'error' => '디스크 여유 공간이 부족합니다.'), 507);
        }
    }

    // Use 64-bit LFS coreutils `cat >>` so files > 2.14GB append cleanly on 32-bit ARM PHP
    $retCode = 0;
    $outArr = array();
    $cmd = 'cat ' . safeShellArg($chunkTmp) . ' >> ' . safeShellArg($partFile) . ' 2>/dev/null';
    @exec($cmd, $outArr, $retCode);
    @unlink($chunkTmp);

    if ($retCode !== 0 || !file_exists($partFile)) {
        if ($lockFp) { @flock($lockFp, LOCK_UN); @fclose($lockFp); }
        jsonResponse(array('success' => false, 'error' => '청크 병합 쓰기에 실패했습니다. (디스크/권한 확인)'), 500);
    }

    $nextChunk = $chunkIndex + 1;
    $writtenBytes += $chunkBytes;
    @file_put_contents($metaFile, json_encode(array(
        'upload_id' => $uploadId,
        'filename' => $fileName,
        'next_chunk' => $nextChunk,
        'total_chunks' => $totalChunks,
        'written_bytes' => $writtenBytes,
        'updated_at' => time()
    ), JSON_UNESCAPED_UNICODE), LOCK_EX);

    if ($chunkIndex === $totalChunks - 1) {
        // SVG Stored XSS defense on final assembled file
        if (strtolower(substr($fileName, -4)) === '.svg') {
            $svgSample = @file_get_contents($partFile, false, null, 0, 524288);
            if ($svgSample !== false && preg_match('/(<script|javascript:|onload\s*=|onerror\s*=|onclick\s*=|onmouseover\s*=|onfocus\s*=|onunload\s*=|data:\s*text\/html|<iframe|<object|<embed|<foreignObject|<animate|<!ENTITY|SYSTEM|PUBLIC)/i', $svgSample)) {
                @unlink($partFile);
                @unlink($metaFile);
                if ($lockFp) { @flock($lockFp, LOCK_UN); @fclose($lockFp); @unlink($lockFile); }
                jsonResponse(array('success' => false, 'error' => '보안 위협(SVG 악성 태그)이 감지되어 차단되었습니다.'), 403);
            }
        }
        $resolved = resolveUploadConflict($targetDir, $fileName, $conflictPolicy, $baseDir);
        if (!empty($resolved['skip'])) {
            @unlink($partFile);
            @unlink($metaFile);
            if ($lockFp) { @flock($lockFp, LOCK_UN); @fclose($lockFp); @unlink($lockFile); }
            jsonResponse(array('success' => true, 'completed' => true, 'skipped' => true, 'message' => '동일 파일 존재로 건너뜀: ' . $fileName));
        }
        $dest = $resolved['dest'];
        $finalName = $resolved['name'];
        if (!isWithinBaseDir($dest, $baseDir) || is_link($dest) || isProtectedPath($dest) || is_dir($dest)) {
            @unlink($partFile);
            @unlink($metaFile);
            if ($lockFp) { @flock($lockFp, LOCK_UN); @fclose($lockFp); @unlink($lockFile); }
            jsonResponse(array('success' => false, 'error' => '대상 경로에 파일을 저장할 수 없습니다.'), 403);
        }
        if (@rename($partFile, $dest)) {
            @chmod($dest, 0666);
            @chgrp($dest, 'share');
            @unlink($metaFile);
            if ($lockFp) { @flock($lockFp, LOCK_UN); @fclose($lockFp); @unlink($lockFile); }
            invalidateStorageCache($baseDir);
            jsonResponse(array('success' => true, 'completed' => true, 'name' => $finalName, 'message' => '대용량 업로드 완료: ' . $finalName));
        } else {
            @unlink($partFile);
            @unlink($metaFile);
            if ($lockFp) { @flock($lockFp, LOCK_UN); @fclose($lockFp); @unlink($lockFile); }
            jsonResponse(array('success' => false, 'error' => '최종 파일 이동에 실패했습니다.'), 500);
        }
    }

    if ($lockFp) { @flock($lockFp, LOCK_UN); @fclose($lockFp); }
    jsonResponse(array('success' => true, 'completed' => false, 'chunk_index' => $chunkIndex, 'next_chunk' => $nextChunk));
}

// -------------------------------------------------------------
// 24. LARGE FILES TOP 50 & STORAGE CLEANUP VIEW (action=large_files)
// -------------------------------------------------------------
if ($action === 'large_files') {
    $scanRoot = is_dir($fullPath) ? $fullPath : $baseDir;
    $collected = array();
    $folderTotals = array();
    $scannedCount = 0;

    if (!function_exists('scanLargeFiles')) {
        function scanLargeFiles($dirPath, $scanRoot, $baseDir, $depth, $maxDepth, &$collected, &$folderTotals, &$scannedCount) {
            if (connection_aborted() || $depth > $maxDepth || $scannedCount >= 5000) return;
            if (isProtectedPath($dirPath)) return;
            $entries = @scandir($dirPath);
            if ($entries === false) return;

            $subDirs = array();
            foreach ($entries as $entry) {
                if ($entry === '.' || $entry === '..' || $entry[0] === '.' || hasDangerousExtension($entry)) continue;
                if ($entry === 'lost+found' || $entry === 'twonky' || $entry === 'webexplorer' || $entry === 'webplayer') continue;

                $itemFull = $dirPath . '/' . $entry;
                if (is_link($itemFull) || isProtectedPath($itemFull)) continue;
                $scannedCount++;

                if (is_dir($itemFull)) {
                    if ($depth < $maxDepth) $subDirs[] = $itemFull;
                } else {
                    $st = @stat($itemFull);
                    if (!$st) continue;
                    $sizeStr = sprintf('%u', $st['size']);
                    if (isset($st['blocks']) && ($st['blocks'] * 512.0 > 4294967296.0)) {
                        $out = trim(@shell_exec('export LC_ALL=C.UTF-8 && timeout 3 stat -c "%s" -- ' . safeShellArg($itemFull) . ' 2>/dev/null'));
                        if ($out !== '' && ctype_digit($out)) $sizeStr = $out;
                    }
                    $sizeFloat = (float)$sizeStr;
                    $mtime = isset($st['mtime']) ? $st['mtime'] : 0;

                    // Track top-level subfolder totals relative to scanRoot
                    $relFromRoot = ltrim(substr($itemFull, strlen($scanRoot)), '/');
                    $slashPos = strpos($relFromRoot, '/');
                    $topBucket = ($slashPos !== false) ? substr($relFromRoot, 0, $slashPos) : '(현재 폴더 직접 파일)';
                    if (!isset($folderTotals[$topBucket])) $folderTotals[$topBucket] = 0.0;
                    $folderTotals[$topBucket] += $sizeFloat;

                    $collected[] = array(
                        'full' => $itemFull,
                        'name' => ensureUtf8($entry),
                        'size' => $sizeFloat,
                        'mtime' => $mtime
                    );
                }
            }
            foreach ($subDirs as $sub) {
                if ($scannedCount >= 5000) break;
                scanLargeFiles($sub, $scanRoot, $baseDir, $depth + 1, $maxDepth, $collected, $folderTotals, $scannedCount);
            }
        }
    }

    scanLargeFiles($scanRoot, $scanRoot, $baseDir, 1, 5, $collected, $folderTotals, $scannedCount);

    usort($collected, function($a, $b) {
        if ($a['size'] == $b['size']) return 0;
        return ($a['size'] < $b['size']) ? 1 : -1;
    });

    $topLarge = array_slice($collected, 0, 50);
    $files = array();
    foreach ($topLarge as $lf) {
        $itemFull = $lf['full'];
        $name = $lf['name'];
        $relItem = ltrim(substr($itemFull, strlen($baseDir)), '/');
        $parentRel = dirname($relItem);
        if ($parentRel === '.') $parentRel = '';
        $dotPos = strrpos($name, '.');
        $ext = ($dotPos !== false) ? strtolower(substr($name, $dotPos + 1)) : '';
        $files[] = array(
            'name' => $name,
            'rel_path' => $relItem,
            'parent_rel' => $parentRel,
            'is_dir' => false,
            'ext' => $ext,
            'size' => $lf['size'],
            'size_formatted' => formatBytes($lf['size']),
            'mtime' => $lf['mtime'],
            'mtime_formatted' => $lf['mtime'] ? date('Y-m-d H:i', $lf['mtime']) : '-'
        );
    }

    arsort($folderTotals);
    $summary = array();
    $sc = 0;
    foreach ($folderTotals as $fname => $fbytes) {
        if ($sc >= 6) break;
        $summary[] = array('name' => ensureUtf8($fname), 'size' => $fbytes, 'size_formatted' => formatBytes($fbytes));
        $sc++;
    }

    jsonResponse(array(
        'success' => true,
        'base_path' => $relPath,
        'scanned_count' => $scannedCount,
        'folder_summary' => $summary,
        'files' => $files
    ));
}

// -------------------------------------------------------------
// 25. SAFE TRASH BIN (LIST / RESTORE / DELETE / EMPTY)
// -------------------------------------------------------------
if (in_array($action, array('trash_list', 'trash_restore', 'trash_delete', 'trash_empty'))) {
    $trashDir = $baseDir . '/.explorer_trash';
    if (!function_exists('rrmdirTrash')) {
        function rrmdirTrash($dir, $depth = 1) {
            if ($depth > 25) return false;
            if (is_link($dir)) return @unlink($dir);
            if (is_dir($dir)) {
                $objs = @scandir($dir);
                if ($objs === false) return false;
                foreach ($objs as $o) {
                    if ($o === '.' || $o === '..') continue;
                    $t = $dir . '/' . $o;
                    if (is_link($t)) @unlink($t);
                    elseif (is_dir($t)) rrmdirTrash($t, $depth + 1);
                    else @unlink($t);
                }
                return @rmdir($dir);
            }
            return @unlink($dir);
        }
    }

    if ($action === 'trash_list') {
        $items = array();
        $totalBytes = 0.0;
        if (is_dir($trashDir)) {
            $validIds = array();
            $metas = @glob($trashDir . '/*.meta.json');
            $now = time();
            $expireSec = 30 * 86400; // Auto-expire after 30 days
            if ($metas) {
                foreach ($metas as $mf) {
                    $m = @json_decode(@file_get_contents($mf), true);
                    if (!is_array($m) || empty($m['id'])) {
                        @unlink($mf);
                        continue;
                    }
                    $df = $trashDir . '/' . $m['id'] . '.data';
                    if (!file_exists($df) && !is_link($df)) {
                        @unlink($mf);
                        continue;
                    }
                    if (!empty($m['deleted_at']) && ($now - (int)$m['deleted_at']) > $expireSec) {
                        rrmdirTrash($df);
                        @unlink($mf);
                        continue;
                    }
                    $validIds[$m['id']] = true;
                    $totalBytes += isset($m['size']) ? (float)$m['size'] : 0.0;
                    $items[] = $m;
                }
            }
            // Clean up orphan .data files/folders whose .meta.json was lost
            $allTrashEntries = @scandir($trashDir);
            if ($allTrashEntries) {
                foreach ($allTrashEntries as $te) {
                    if (substr($te, -5) === '.data') {
                        $tid = substr($te, 0, -5);
                        if (!isset($validIds[$tid])) {
                            rrmdirTrash($trashDir . '/' . $te);
                        }
                    }
                }
            }
        }
        usort($items, function($a, $b) {
            $da = isset($a['deleted_at']) ? (int)$a['deleted_at'] : 0;
            $db = isset($b['deleted_at']) ? (int)$b['deleted_at'] : 0;
            return $db - $da;
        });
        jsonResponse(array(
            'success' => true,
            'count' => count($items),
            'total_size_formatted' => formatBytes($totalBytes),
            'items' => $items
        ));
    }

    if ($action === 'trash_empty') {
        @set_time_limit(300);
        $removed = 0;
        if (is_dir($trashDir)) {
            $entries = @scandir($trashDir);
            if ($entries) {
                foreach ($entries as $e) {
                    if (connection_aborted()) break;
                    if ($e === '.' || $e === '..') continue;
                    $t = $trashDir . '/' . $e;
                    if (rrmdirTrash($t)) $removed++;
                }
            }
        }
        invalidateStorageCache($baseDir);
        jsonResponse(array('success' => true, 'removed' => $removed, 'message' => '휴지통을 비웠습니다.'));
    }

    $trashId = isset($_POST['id']) ? trim($_POST['id']) : '';
    if (!preg_match('/^[0-9]{8}_[0-9]{6}_[a-f0-9]{8}$/', $trashId)) {
        jsonResponse(array('success' => false, 'error' => '유효하지 않은 휴지통 항목 ID입니다.'), 400);
    }
    $metaFile = $trashDir . '/' . $trashId . '.meta.json';
    $dataFile = $trashDir . '/' . $trashId . '.data';
    if (!file_exists($metaFile) || (!file_exists($dataFile) && !is_link($dataFile))) {
        jsonResponse(array('success' => false, 'error' => '휴지통 항목을 찾을 수 없습니다.'), 404);
    }

    if ($action === 'trash_delete') {
        @set_time_limit(300);
        $ok = rrmdirTrash($dataFile);
        @unlink($metaFile);
        invalidateStorageCache($baseDir);
        jsonResponse(array('success' => $ok, 'message' => $ok ? '영구 삭제되었습니다.' : '영구 삭제 실패'));
    }

    if ($action === 'trash_restore') {
        $meta = @json_decode(@file_get_contents($metaFile), true);
        if (!is_array($meta) || empty($meta['orig_rel'])) {
            jsonResponse(array('success' => false, 'error' => '복원 메타데이터가 손상되었습니다.'), 500);
        }
        $origRel = ltrim(str_replace('\\', '/', $meta['orig_rel']), '/');
        if (strpos($origRel, '..') !== false || strpos($origRel, "\0") !== false) {
            jsonResponse(array('success' => false, 'error' => '잘못된 복원 경로입니다.'), 400);
        }
        $destFull = $baseDir . '/' . $origRel;
        $destParent = dirname($destFull);
        if (!isWithinBaseDir($destFull, $baseDir) || isProtectedPath($destFull)) {
            jsonResponse(array('success' => false, 'error' => '보호 경로로 복원할 수 없습니다.'), 403);
        }
        if (!is_dir($destParent)) {
            $relParent = ltrim(substr($destParent, strlen($baseDir)), '/');
            $curDir = $baseDir;
            foreach (explode('/', $relParent) as $seg) {
                if ($seg === '') continue;
                $curDir .= '/' . $seg;
                if (!is_dir($curDir)) {
                    @mkdir($curDir, 0777);
                    @chmod($curDir, 0777);
                    @chgrp($curDir, 'share');
                }
            }
        }
        // Auto-disambiguate if a file with the same name already exists
        if (file_exists($destFull)) {
            $base = basename($destFull);
            $dotPos = (!is_dir($dataFile)) ? strrpos($base, '.') : false;
            $stem = ($dotPos !== false && $dotPos > 0) ? substr($base, 0, $dotPos) : $base;
            $extPart = ($dotPos !== false && $dotPos > 0) ? substr($base, $dotPos) : '';
            $n = 1;
            while (file_exists($destParent . '/' . $stem . '_복원' . ($n > 1 ? $n : '') . $extPart)) {
                $n++;
            }
            $destFull = $destParent . '/' . $stem . '_복원' . ($n > 1 ? $n : '') . $extPart;
        }
        if (@rename($dataFile, $destFull)) {
            @unlink($metaFile);
            invalidateStorageCache($baseDir);
            jsonResponse(array('success' => true, 'restored_path' => ltrim(substr($destFull, strlen($baseDir)), '/'), 'message' => '복원 완료: ' . basename($destFull)));
        } else {
            jsonResponse(array('success' => false, 'error' => '복원에 실패했습니다. 권한을 확인하세요.'), 500);
        }
    }
}

// -------------------------------------------------------------
// 26. 3-STAGE PROGRESSIVE DUPLICATE FILE FINDER (action=duplicates)
// -------------------------------------------------------------
if ($action === 'duplicates') {
    @set_time_limit(180);
    $scanRoot = is_dir($fullPath) ? $fullPath : $baseDir;
    if (isProtectedPath($scanRoot)) {
        jsonResponse(array('success' => false, 'error' => '보호 폴더는 스캔할 수 없습니다.'), 403);
    }

    $minSize = 102400.0; // >= 100KB
    $sizeGroups = array();
    $scannedCount = 0;

    if (!function_exists('scanDupStage1')) {
        function scanDupStage1($dirPath, $depth, $maxDepth, &$sizeGroups, &$scannedCount, $minSize) {
            if (connection_aborted() || $depth > $maxDepth || $scannedCount >= 5000) return;
            if (isProtectedPath($dirPath)) return;
            $entries = @scandir($dirPath);
            if ($entries === false) return;
            $subs = array();
            foreach ($entries as $entry) {
                if ($entry === '.' || $entry === '..' || $entry[0] === '.') continue;
                if ($entry === 'lost+found' || $entry === 'twonky' || $entry === 'webexplorer' || $entry === 'webplayer') continue;
                $itemFull = $dirPath . '/' . $entry;
                if (is_link($itemFull) || isProtectedPath($itemFull)) continue;
                $scannedCount++;
                if (is_dir($itemFull)) {
                    if ($depth < $maxDepth) $subs[] = $itemFull;
                } else {
                    $st = @stat($itemFull);
                    if (!$st) continue;
                    $szStr = sprintf('%u', $st['size']);
                    if (isset($st['blocks']) && ($st['blocks'] * 512.0 > 4294967296.0)) {
                        $out = trim(@shell_exec('export LC_ALL=C.UTF-8 && timeout 2 stat -c "%s" -- ' . safeShellArg($itemFull) . ' 2>/dev/null'));
                        if ($out !== '' && ctype_digit($out)) $szStr = $out;
                    }
                    $sz = (float)$szStr;
                    if ($sz < $minSize) continue;
                    if (!isset($sizeGroups[$szStr])) $sizeGroups[$szStr] = array();
                    $sizeGroups[$szStr][] = array(
                        'full' => $itemFull,
                        'name' => ensureUtf8($entry),
                        'size' => $sz,
                        'mtime' => isset($st['mtime']) ? (int)$st['mtime'] : 0
                    );
                }
            }
            foreach ($subs as $sub) {
                if ($scannedCount >= 5000) break;
                scanDupStage1($sub, $depth + 1, $maxDepth, $sizeGroups, $scannedCount, $minSize);
            }
        }
    }

    if (!function_exists('computePartialHash')) {
        function computePartialHash($filePath, $sizeFloat) {
            $ctx = hash_init('sha1');
            hash_update($ctx, sprintf('%.0f|', $sizeFloat));
            if ($sizeFloat < 2147483647.0) {
                $fp = @fopen($filePath, 'rb');
                if (!$fp) return false;
                $head = fread($fp, 65536);
                if ($head !== false) hash_update($ctx, $head);
                if ($sizeFloat > 196608.0) {
                    $mid = (int)floor($sizeFloat / 2.0) - 32768;
                    fseek($fp, max(0, $mid), SEEK_SET);
                    $midBuf = fread($fp, 65536);
                    if ($midBuf !== false) hash_update($ctx, $midBuf);
                    fseek($fp, max(0, (int)$sizeFloat - 65536), SEEK_SET);
                    $tailBuf = fread($fp, 65536);
                    if ($tailBuf !== false) hash_update($ctx, $tailBuf);
                }
                fclose($fp);
            } else {
                // 64-bit LFS safe partial hash for >2.14GB files
                $h = @shell_exec('head -c 65536 -- ' . safeShellArg($filePath) . ' 2>/dev/null');
                $t = @shell_exec('tail -c 65536 -- ' . safeShellArg($filePath) . ' 2>/dev/null');
                if ($h !== null) hash_update($ctx, $h);
                if ($t !== null) hash_update($ctx, $t);
            }
            return hash_final($ctx);
        }
    }

    scanDupStage1($scanRoot, 1, 5, $sizeGroups, $scannedCount, $minSize);

    // Stage 2: Partial 192KB hash only on same-size groups
    $dupGroups = array();
    $totalWasted = 0.0;
    foreach ($sizeGroups as $szStr => $candidates) {
        if (count($candidates) < 2) continue;
        if (connection_aborted()) break;
        $hashBuckets = array();
        foreach ($candidates as $cand) {
            $ph = computePartialHash($cand['full'], $cand['size']);
            if ($ph === false) continue;
            if (!isset($hashBuckets[$ph])) $hashBuckets[$ph] = array();
            $hashBuckets[$ph][] = $cand;
        }
        foreach ($hashBuckets as $hKey => $matchedFiles) {
            if (count($matchedFiles) < 2) continue;
            // Sort oldest first so index 0 is the "original" to keep
            usort($matchedFiles, function($a, $b) {
                return $a['mtime'] - $b['mtime'];
            });
            $itemSize = $matchedFiles[0]['size'];
            $wasted = $itemSize * (count($matchedFiles) - 1);
            $totalWasted += $wasted;
            $fileList = array();
            foreach ($matchedFiles as $mf) {
                $relItem = ltrim(substr($mf['full'], strlen($baseDir)), '/');
                $parentRel = dirname($relItem);
                if ($parentRel === '.') $parentRel = '';
                $fileList[] = array(
                    'name' => $mf['name'],
                    'rel_path' => ensureUtf8($relItem),
                    'parent_rel' => ensureUtf8($parentRel),
                    'mtime' => $mf['mtime'],
                    'mtime_formatted' => $mf['mtime'] ? date('Y-m-d H:i', $mf['mtime']) : '-'
                );
            }
            $dupGroups[] = array(
                'hash' => substr($hKey, 0, 12),
                'size' => $itemSize,
                'size_formatted' => formatBytes($itemSize),
                'wasted' => $wasted,
                'wasted_formatted' => formatBytes($wasted),
                'count' => count($fileList),
                'files' => $fileList
            );
        }
    }

    usort($dupGroups, function($a, $b) {
        if ($a['wasted'] == $b['wasted']) return 0;
        return ($a['wasted'] < $b['wasted']) ? 1 : -1;
    });
    $dupGroups = array_slice($dupGroups, 0, 80);

    jsonResponse(array(
        'success' => true,
        'base_path' => $relPath,
        'scanned_count' => $scannedCount,
        'group_count' => count($dupGroups),
        'total_wasted' => $totalWasted,
        'total_wasted_formatted' => formatBytes($totalWasted),
        'groups' => $dupGroups
    ));
}

jsonResponse(array('success' => false, 'error' => '지원하지 않는 동작입니다.'), 400);
