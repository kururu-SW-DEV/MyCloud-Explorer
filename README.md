<div align="center">

# MyCloud Explorer

**초저사양 NAS를 위한 초경량 보안 강화형 웹 파일 탐색기**

WD My Cloud Gen 1 (ARMv7 650MHz · 226MB RAM · 5400RPM HDD)에서 별도의 패키지 설치 없이<br/>
PC · iPhone · Android 브라우저만으로 파일 관리, 미디어 미리보기, 문서 편집, 시스템 모니터링을 네이티브 수준으로 수행합니다.

<br/>

![Target](https://img.shields.io/badge/Target-WD%20My%20Cloud%20Gen%201-0f172a?style=flat-square&logo=linux&logoColor=38bdf8)
![Backend](https://img.shields.io/badge/Backend-PHP%205.6%2B%20%2F%20Apache%202.4-0f172a?style=flat-square&logo=php&logoColor=7dd3fc)
![Frontend](https://img.shields.io/badge/Frontend-100%25%20Vanilla%20JS-0f172a?style=flat-square&logo=javascript&logoColor=38bdf8)
![PWA](https://img.shields.io/badge/PWA-Installable%20App-0f172a?style=flat-square)
![Security](https://img.shields.io/badge/Security-CSRF%20%2B%20Sandbox%20Hardened-0f172a?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-0f172a?style=flat-square)

[설치 방법](#설치-방법) · [아키텍처](#아키텍처) · [주요 기능](#주요-기능) · [단축키](#단축키) · [프로젝트 구조](#프로젝트-구조-및-보안) · [개발 문서](#개발-문서)

<br/>

**한국어** · [English](README.en.md)

</div>

---

## 왜 만들었는가

FileBrowser, Nextcloud, OwnCloud 같은 범용 웹 파일 관리자는 650MHz ARMv7 CPU와 226MB RAM 환경의 구형 NAS에서 메모리 부족(OOM)이나 느린 디스크 I/O로 안정적으로 동작하기 어렵습니다. **MyCloud Explorer**는 NAS 기본 내장 Apache + PHP만으로 구동되며, **Zero-Disk 이동 · 온디맨드 리소스 조회 · 엔터프라이즈급 경로 격리**를 통해 구형 NAS에서도 즉각적인 탐색과 관리를 제공합니다.

| 항목 | 사양 및 설계 특징 |
| :--- | :--- |
| **대상 하드웨어** | WD My Cloud Gen 1 (ARMv7 650MHz, 226MB RAM, 5400RPM HDD, Debian 7) |
| **NAS 추가 의존성** | 없음 (기본 내장 Apache 2.4, PHP 5.6+, 표준 POSIX 유틸리티만 사용) |
| **대용량 파일 이동** | **Zero-Disk `@rename`** 포인터 변경으로 10GB+ 파일도 즉시 이동 |
| **다중 파일 묶음 다운로드** | **Zero-Residue 스트리밍 ZIP** (`action=download_zip`, 디스크 잔여물 없음) |
| **디렉터리 재진입 속도** | `ETag` + `304 Not Modified` 캐시 및 SWR(Stale-While-Revalidate) 0ms 복원 |
| **시스템 리소스 조회** | **Zero-Fork `/proc` 직접 읽기**로 CPU·RAM·Swap·디스크·가동시간 1ms 내 응답 |
| **미디어 플레이어 연동** | [MyCloud Media Player](https://github.com/kururu-SW-DEV/MyCloud-Media-Player)와 디자인 통일 및 원클릭 영상 재생 연동 |

---

## 아키텍처

```mermaid
flowchart LR
    subgraph Client ["브라우저 (PC / iPhone / Android / PWA)"]
        UI["다크 글래스 UI<br/>Grid · List · 폴더 사이드바"]
        Tools["명령 팔레트 (Ctrl+K)<br/>이미지 · 오디오 · 코드 편집기"]
        SW["Service Worker (sw.js)<br/>업로드 · Range · API 완전 우회"]
    end

    subgraph NAS ["WD My Cloud Gen 1 (Apache 2.4 + PHP 5.6)"]
        APACHE["Apache 보안 계층<br/>Basic Auth · Gzip · 스크립트 실행 차단"]
        API["api.php<br/>CSRF 검증 · realpath 격리 · ETag 304"]
        FS["/shares 파일시스템<br/>Zero-Disk 이동 · 스트리밍 ZIP · /proc"]
    end

    UI -->|"목록 조회 / 검색 / 이동 / 업로드"| APACHE
    Tools -->|"미리보기 / 해시 검증 / 문서 저장"| APACHE
    APACHE --> API
    API --> FS
    UI -.->|"동영상 원클릭 재생"| PLAYER["MyCloud Media Player (/player/)"]
```

---

## 주요 기능

### 탐색 · 검색 · 다중 선택
- **타일(Grid) & 목록(List) 실시간 전환**: 이미지 지연 로딩 썸네일, 확장자 배지, 데스크톱 호버 퀵 액션과 모바일 전용 터치 메뉴를 제공합니다.
- **접이식 폴더 트리 사이드바 & 명령 팔레트 (`Ctrl+K`)**: 현재 폴더를 벗어나지 않고 계층 구조를 탐색하거나 단축 명령·최근 폴더로 즉시 이동합니다.
- **통합 검색 · 최근 파일 100개 · 카테고리 필터**: 하위 폴더 포함 검색, 전체 공유폴더 최신 수정 파일 100개 모아보기(`action=recent`), 카테고리별(`영상 / 사진 / 오디오 / 문서·자막 / 압축·기타`) 실시간 카운트 필터링을 지원합니다.
- **다양한 다중 선택 방식**: `Shift + 클릭` 범위 선택, `Ctrl + 클릭` 토글, 마우스 드래그 올가미 선택(Lasso Selection), 모바일 하단 플로팅 다중 액션 바를 제공합니다.

### 파일 관리 · Zero-Disk 전송
- **Zero-Disk 초고속 이동 및 폴더 트리 지정 이동/복사**: 리눅스 `@rename`으로 대용량 파일을 즉시 이동하며, 팝업 폴더 트리(`action=dir_tree`)나 드래그 앤 드롭으로 원하는 경로에 바로 배치할 수 있습니다.
- **멀티 파일/폴더 업로드 + 디스크 공간 사전 검증**: 드래그 앤 드롭 업로드 시 실시간 전송 속도(`MB/s`)와 남은 시간(ETA)을 표시하고, 226MB RAM 보호를 위해 HDD 임시 경로(`/shares/.explorer_tmp_uploads`)를 사용합니다.
- **중복 파일 탐지 & 실행 취소 토스트**: 해시/크기 기반 중복 파일 찾기 모달과 작업 직후 되돌리기(Undo) 토스트를 제공합니다.
- **Zero-Residue 일괄 ZIP 다운로드**: 선택한 여러 파일·폴더를 서버에 임시 잔여물을 남기지 않고 ZIP 스트림으로 내려받습니다.

### 내장 뷰어 · 편집기 · 유틸리티
- **이미지 갤러리 뷰어**: 원본 해상도 표시, 좌우 연속 넘기기(다음 사진 백그라운드 프리로드), 확대/축소(`+`/`-`/휠), 90° 회전, 자동 슬라이드쇼, 전체화면을 지원합니다.
- **플로팅 오디오 미니 플레이어 & 인라인 영상 미리보기**: `.mp3`, `.flac`, `.wav`, `.m4a`, `.aac` 연속 재생 미니 바, 인라인 영상 미리보기, 외부 플레이어용 직링크 복사 및 `.m3u8` 재생목록 생성을 지원합니다.
- **텍스트 · 자막 · 마크다운 · JSON 편집기**: 찾기/바꾸기(`Ctrl+F`), `.srt`/`.smi` 자막 전체 싱크 `±0.5초` 조절, JSON 자동 정렬 및 문법 검사, 마크다운 실시간 미리보기, `Ctrl+S` 저장을 지원합니다.
- **압축 아카이브 · 무결성 해시 검증 · 시스템 모니터**: `.zip`/`.tar`/`.tgz` 내부 미리보기 및 안전 해제, `MD5`/`SHA-1`/`SHA-256` 해시 계산 및 대조, SMB 네트워크 경로 복사, `/proc` 기반 실시간 CPU·RAM·디스크 모니터를 제공합니다.

### 모바일 UX · PWA
- **모바일 스와이프 뒤로가기 연동**: `History API`(`popstate`) 모달 가드를 통해 모바일에서 뒤로가기 제스처 시 앱을 벗어나지 않고 열린 미리보기·모달을 먼저 닫은 뒤 이전 폴더로 이동합니다.
- **홈 화면 앱 설치 (PWA)**: `manifest.webmanifest`, 홈 화면 아이콘(`192px`, `512px`), 그리고 업로드·다운로드·`Range`·`api.php` 요청을 완전 우회하는 패스스루 `sw.js`를 포함합니다.

---

## 설치 방법

### 1. 파일 배포
`webexplorer/` 폴더 전체를 NAS의 `/shares/webexplorer` 경로로 복사합니다.

```bash
# 로컬에서 NAS로 복사 예시 (SCP)
scp -r webexplorer/* root@<NAS-IP>:/shares/webexplorer/
```

### 2. Apache 설정 적용
저장소의 [apache/webexplorer.conf](apache/webexplorer.conf)를 NAS의 Apache 설정 디렉터리(`/etc/apache2/conf.d/` 또는 `/etc/apache2/conf-available/`)에 복사하고 임시 업로드 폴더를 생성한 뒤 Apache를 재시작합니다.

```bash
# NAS SSH 내부에서 실행
mkdir -p /shares/.explorer_tmp_uploads
chmod 777 /shares/.explorer_tmp_uploads

# 문법 검사 후 Apache 재시작
. /etc/apache2/envvars && apache2 -t && /etc/init.d/apache2 restart
```

### 3. 브라우저 접속
- **웹 파일 탐색기**: `http://<NAS-IP>/explorer/`
- **연동 미디어 플레이어**: `http://<NAS-IP>/player/` ([MyCloud Media Player](https://github.com/kururu-SW-DEV/MyCloud-Media-Player))

---

## 단축키

| 단축키 | 동작 | 단축키 | 동작 |
| :--- | :--- | :--- | :--- |
| <kbd>Ctrl</kbd> + <kbd>K</kbd> | 명령 팔레트 / 빠른 이동 | <kbd>Backspace</kbd> | 상위 폴더로 이동 |
| <kbd>↑</kbd> <kbd>↓</kbd> <kbd>←</kbd> <kbd>→</kbd> | 항목 포커스 이동 | <kbd>Enter</kbd> / <kbd>Space</kbd> | 폴더 열기 / 파일 미리보기 |
| <kbd>Ctrl</kbd> + <kbd>C</kbd> / <kbd>X</kbd> / <kbd>V</kbd> | 복사 / 잘라내기 / 붙여넣기 | <kbd>Ctrl</kbd> + <kbd>A</kbd> | 현재 목록 전체 선택 |
| <kbd>Shift</kbd> + <kbd>Click</kbd> | 연속 범위 다중 선택 | <kbd>Alt</kbd> + <kbd>Enter</kbd> | 상세 속성 및 용량 계산 |
| <kbd>F2</kbd> | 선택한 항목 이름 변경 | <kbd>Delete</kbd> | 선택한 항목 삭제 |
| <kbd>Ctrl</kbd> + <kbd>S</kbd> | 텍스트 편집기 저장 | <kbd>Esc</kbd> | 모달 닫기 / 선택 해제 |

---

## 프로젝트 구조 및 보안

<details>
<summary><strong>전체 디렉터리 구조 펼치기</strong></summary>

```text
├── webexplorer/                     # NAS의 /shares/webexplorer 경로로 배포
│   ├── index.html                   # 메인 웹 탐색기 UI 및 모달 마크업
│   ├── style.css                    # 다크 네이비 글래스 디자인 시스템 & 반응형 스타일
│   ├── app.js                       # 프론트엔드 탐색 · 미리보기 · 편집 · 업로드 · PWA 로직
│   ├── api.php                      # 보안 파일 관리 · 검색 · ZIP 스트리밍 · /proc 모니터 API
│   ├── manifest.webmanifest         # PWA 앱 설치 매니페스트
│   ├── sw.js                        # 업로드 · Range · API 우회 패스스루 Service Worker
│   └── icons/                       # PWA 앱 아이콘 (192px, 512px)
├── apache/
│   └── webexplorer.conf             # Apache2 /explorer 별칭 · 보안 헤더 · 업로드 · 실행 차단 규칙
├── README.md                        # 한국어 프로젝트 소개 및 가이드
├── README.en.md                     # 영문 프로젝트 소개 및 가이드
└── DEVELOPMENT_LOG.md               # 단계별 상세 개발 및 보안 감사 일지
```

</details>

<details>
<summary><strong>심층 보안 아키텍처 펼치기</strong></summary>

- **상태 변경 CSRF 방어**: 모든 생성·수정·삭제·이동 API는 `POST` 메서드만 허용(`405 Method Not Allowed`)하며, `Origin`/`Referer` 검증과 상수 시간(`timingSafeEquals`) CSRF 토큰 대조를 거칩니다.
- **파일시스템 격리 및 보호**: `realpath()` 기반 `/shares` 기준 디렉터리 격리, 심볼릭 링크 우회 차단, 기본 공유 폴더(`Public`) 및 시스템 앱 폴더(`webexplorer`, `webplayer`) 삭제·이동 원천 보호를 적용했습니다.
- **Apache 실행 엔진 차단**: [apache/webexplorer.conf](apache/webexplorer.conf)에서 `api.php`를 제외한 모든 스크립트 확장자 실행을 거부하고, `/shares` 하위 사용자 공유 폴더 전체에 `php_admin_flag engine off`를 강제해 웹쉘 업로드를 원천 무력화합니다.
- **내부망 편의성 + 외부 접속 보호**: 내부 LAN 대역은 무인증 통과, 외부 접속 시 HTTP Basic 인증(`.htpasswd-webplayer`)을 요구하며 보안 헤더(`X-Content-Type-Options`, `X-Frame-Options`, `X-Robots-Tag`)를 기본 적용합니다.

</details>

---

## 개발 문서 및 연동 프로젝트

- **[DEVELOPMENT_LOG.md](DEVELOPMENT_LOG.md)** — 전체 개발 단계, 성능 최적화 및 보안 감사 기록
- **[MyCloud Media Player](https://github.com/kururu-SW-DEV/MyCloud-Media-Player)** — 동일한 디자인 시스템과 원클릭 스트리밍 연동을 지원하는 Zero-Disk 웹 미디어 플레이어

---

<div align="center">
<sub>MIT License · Built for WD My Cloud Gen 1</sub>
</div>
