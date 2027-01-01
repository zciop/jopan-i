# 조판이 (Jopan-i) v0.2.0

지금 보고 있는 **한국어 웹페이지를 실제 렌더링 그대로** 검사해, 한글 조판·접근성 문제를 점수 카드·CSS 한 줄 수정안·A4 리포트로 보여 주는 **Chrome Manifest V3 확장(사이드 패널)**.

- 소개 · 설치 페이지: <https://zciop.github.io/jopan-i/>
- 릴리스 패키지: [Releases — `jopan-i-v0.2.0.zip`](https://github.com/zciop/jopan-i/releases/latest)
- 확장 이름: `한글 조판 검사기 — 조판이`
- 의존성: **0** (바닐라 JS · CSS, 빌드 도구 없음)
- 네트워크 호출: **검사 데이터 0** (페이지 텍스트·스크린샷은 브라우저 밖으로 나가지 않음). Pro 라이선스 키를 등록·재검증할 때만 Polar 라이선스 API(`api.polar.sh`)를 호출하며, 판매 설정(아래 `license-config.js`) 전에는 그 호출도 일어나지 않습니다.
- 라이선스: MIT. 대비 계산·색 제안 수학은 기존 `hangul-ui-lint`(MIT)에서 이식.

---

## v0.2.0에서 새로 생긴 것

| 기능 | 파일 | 내용 |
|---|---|---|
| **30일 검사 이력 + 점수 추이** (무료) | `sidepanel/history.js` · `panel.js` · `panel.css` | 검사할 때마다 `chrome.storage.local`에 이력 저장(최근 30일 · 최대 100건 자동 정리). 같은 페이지 직전 검사 우선, 없으면 직전 검사 대비 **▲/▼ 변화량**, 30일 스파크라인, 평균·최고·최저·검사일 요약, 룰별 감점, CSV 복사, 이력 지우기(2단계 확인). URL은 origin+path만 저장(쿼리·해시 제거). |
| **화이트라벨 A4 리포트** (Pro) | `sidepanel/brand.js` · `panel.js` · `report.js` · `report.css` · `report.html` | 에이전시명·로고 텍스트·담당자 연락처·한 줄 메모·엔진 표기(켜기/끄기). Pro가 아니면 강제로 조판이 브랜드로 돌아가고 워터마크가 붙습니다. 미리보기 종이에서 바로 확인 가능. |
| **Polar 라이선스** | `sidepanel/license-config.js` · `license-core.js` | `mode: 'polar'` 기본. `organizationId`·`benefitId` 두 값만 채우면 실서버 검증(activate → 24시간마다 재검증 → 오프라인 7일 유예 → 환불/구독 취소 시 404로 즉시 무료 복귀). 기기 해제(키 빼기) 지원. |
| 버전 표기 | `manifest.json` · `content/jopani.js` (`VERSION`) · `panel.html` 푸터 | 0.1.0 → 0.2.0 |

---

## 파일 구조

```
jopan-i/
├── manifest.json              MV3 · permissions [activeTab, scripting, sidePanel, storage] · host_permissions []
├── background.js              서비스 워커: 아이콘 클릭 → 사이드 패널 열기
├── icons/                     icon16/32/48/128.png (조판이 마스코트, Pillow로 직접 생성)
├── content/
│   └── jopani.js              실렌더 검사 엔진 (7룰) + 하이라이트 + 메시지 리스너. 단일 파일로 자급자족
├── sidepanel/
│   ├── panel.html             사이드 패널 골격
│   ├── panel.css              따뜻한 B2C 에디토리얼 톤 (크림 배경·테라코타·둥근 카드, 좌/상단 강조선 없음)
│   ├── panel.js               검사 실행 · 점수 카드 · 이슈 목록 · 복사 · 내보내기 · 이력/화이트라벨/라이선스 UI
│   ├── history.js             30일 이력 · 점수 추이 · CSV (chrome API 의존 없음, 순수 함수)
│   ├── brand.js               화이트라벨 브랜드 설정·해석 (Pro 아니면 조판이로 강제)
│   ├── license-config.js      Polar organizationId·benefitId 설정 (공개 식별자 2개)
│   └── license-core.js        Polar 라이선스 상태기계 (activate·validate·deactivate·isPro·오프라인 유예)
├── report/
│   ├── report.html            A4 인쇄용 리포트 (새 탭에서 열림)
│   ├── report.css             @page A4 · 인쇄 CSS · 워터마크(무료)
│   └── report.js              chrome.storage.session 의 리포트 데이터를 렌더 + 인쇄/PDF 저장
├── docs/
│   └── index.html             GitHub Pages 소개·설치 페이지
├── LICENSE                    MIT
└── tests/
    ├── bad-korean-page.html   일부러 7룰 문제를 넣은 픽스처
    ├── good-korean-page.html  깨끗한 랜딩 페이지 픽스처 (100점)
    ├── verify.py              v0.1 회귀 전체 검증 (Phase A 엔진 단독 + Phase B 확장 E2E, 42스텝)
    ├── verify_v02.py          v0.2 신규 기능 검증 (이력·추이·화이트라벨, 30스텝)
    ├── test_history.mjs       이력·추이 단위 테스트 (node --test, 41개)
    ├── test_license_core.mjs  Polar 라이선스 상태기계 테스트 (41개)
    ├── quick_engine.py        엔진만 빠르게 확인하는 보조 스크립트
    └── make_store_tiles.py    스토어용 1280×800 스크린샷 타일 4장 생성 (Pillow)
```

- `jopan-i-v0.2.0.zip` — Chrome Web Store 업로드용 패키지(manifest.json 이 루트, 14 → 18개 파일). [Releases](https://github.com/zciop/jopan-i/releases)에서 내려받을 수 있습니다. (v0.1.0 zip도 Releases에 남아 있음)
- `tests/results/` · `tests/results-v02/` — 검증 실행 시 만들어지는 산출물(저장소에는 포함하지 않음).

---

## 7가지 룰 (content/jopani.js)

| # | 룰 id | 무엇을 어떻게 보는가 | 수정안 예시 |
|---|---|---|---|
| 1 | `word-break` | **실제 줄바꿈**을 글자별 `Range.getClientRects()`로 재어, 한글 음절(가~힣) 사이에서 줄이 바뀐 단어를 이름까지 잡아냄. 끊김이 없는데 `word-break: break-all` 이면 경고 | `word-break: keep-all; overflow-wrap: break-word;` |
| 2 | `forced-br` | `<br>` 남발 — 연속 `<br><br>`(심각), 한 블록에 여러 개·긴 문단 속 단일 `<br>`(보통) | `p + p { margin-top: 16px; }` |
| 3 | `orphan` | 마지막 줄에 1~2글자만 남은 **외톨이 글자**, 마지막 줄이 짧은 단어 하나뿐인 **외톨이 어절** | `text-wrap: pretty;` |
| 4 | `webfont` | `document.fonts` 의 `error`(로딩 실패)·`loading`, `@font-face` 의 `font-display`(swap 없음 → FOIT), Google Fonts 링크의 `display=swap` 누락, `font-family` 끝 제네릭 폴백 없음, 쓰이지 않는 `@font-face` | `font-display: swap;` · `font-family: …, sans-serif;` |
| 5 | `mobile-390` | **진짜 390×844 뷰포트**로 같은 페이지를 숨은 same-origin iframe에 띄워(미디어쿼리까지 반영) 오른쪽/왼쪽 넘침·가로 잘림(`overflow:hidden` + `scrollWidth>clientWidth`)·문서 가로 스크롤을 찾음. iframe이 막히면(교차 출처 등) 현재 창 기준 추정으로 폴백 | `max-width: 100%; box-sizing: border-box;` · `img { max-width: 100%; height: auto; }` |
| 6 | `typography` | 한 줄 글자 수(40자 초과 보통 / 55자 초과 심각), 자간(−0.02~0.03em 밖), 최소 글자 크기(12px 미만 심각 / 14px 미만 본문 보통, 캡션 예외) | `max-width: 38em;` · `letter-spacing: -0.01em;` · `font-size: 16px;` |
| 7 | `contrast` | KWCAG 2.2 5.4.3 — 계산된 글자색·배경색(반투명 합성, 배경 이미지는 판단 보류)으로 명도 대비 계산. 큰 글씨(24px↑ 또는 18.66px↑ 굵게)는 3:1, 그 외 4.5:1. 같은 색 조합은 묶어서 집계하고, **명도만 조정한 접근 가능한 색을 제안** | `color: #807568; /* 대비 4.50:1 */` |

**점수(0~100)**: 이슈마다 감점(심각 8 · 보통 3 · 참고 1, 룰별 상한 25)을 더해 `round(100 × 60 / (60 + 감점))` 곡선으로 환산. 이슈 0 → 100점, 심각 1개 → 88점, 심각 3+보통 5 → 61점, 문제 많은 페이지 → 30점대.

---

## 사이드 패널 UI

1. **현재 페이지 검사** — 가입 0, 1클릭. `chrome.scripting.executeScript` 로 `content/jopani.js` 를 주입하고 `JOPANI_SCAN` 메시지로 결과 수신.
2. **종합 점수 카드** — 점수 링(0~100), 등급 문구, 심각·보통·참고 칩, 검사 시각·요소 수·소요 시간, 직전 검사 대비 **▲/▼ 변화량**.
3. **이슈 클릭 → 스크롤 + 임시 하이라이트** — 페이지만 스크롤하지 않음. `scrollIntoView` + 테라코타 테두리 오버레이 + "조판이 · {제목}" 라벨이 3.2초 뒤 사라짐.
4. **CSS 한 줄 수정안 원클릭 복사** — 초록 코드 블록 옆 `복사` 버튼. `navigator.clipboard` 실패 시 `execCommand` 폴백.
5. **A4 리포트 내보내기** — `chrome.storage.session` 에 리포트 데이터를 넣고 `report/report.html` 을 새 탭으로 엶. 상단 `인쇄 / PDF로 저장` 버튼 → 인쇄 대화상자에서 PDF 저장 (`@page A4`, 페이지마다 여백, 이슈 블록 안 잘림, 하단 "조판이로 검사함" 마크).
6. **점수 추이 · 이력 카드 (무료)** — 최근 30일 · 최대 100건. 빈 상태 안내, 30일 스파크라인, 평균·최고·최저·검사일 요약, 최근 5건 목록(모두 보기 → 20행), 룰별 감점 요약, CSV 복사, 이력 지우기(두 번 눌러 확인). 저장 형태는 `chrome.storage.local['jpHistory']` `{v:2, n, items:[…]}`.
7. **화이트라벨 A4 리포트 카드 (Pro)** — 에이전시명·로고 텍스트(머리글자)·담당자 연락처·한 줄 메모·엔진 표기 토글. Pro가 아니면 잠금 카드가 보이고, 키를 빼면 즉시 조판이 브랜드 + 워터마크로 돌아감.
8. **무료 / Pro** — 무료: 하루 3회(`chrome.storage.local`), 상위 5개 이슈, CSS 수정안 잠금, 리포트 워터마크·"무료 리포트" 안내. Pro(₩4,900/월 · 출시 예정): 무제한 검사·전체 이슈·CSS 수정안·워터마크 없는 A4 리포트·화이트라벨 리포트. 라이선스 키는 Polar에서 발급한 `JOPA-…` 키를 `license-config.js`의 `organizationId`·`benefitId`로 검증합니다.

### Pro 라이선스 (Polar) 설정

`sidepanel/license-config.js`의 두 값만 채우면 됩니다(둘 다 공개 식별자이며 비밀 토큰이 아닙니다. Polar access token은 확장에 넣지 않습니다).

- `organizationId` — Polar 대시보드 Settings → General의 Organization ID
- `benefitId` — Catalog → Benefits → License Keys benefit ID

동작: 최초 키 등록 시 `POST /v1/customer-portal/license-keys/activate`(기기 1대 등록) → 24시간이 지나면 패널을 열 때 조용히 `validate` 재검증 → 서버가 유효하다고 답한 뒤 **7일 오프라인 유예** → 환불·구독 취소·만료로 404가 오면 즉시 무료로 복귀. 두 값이 비어 있으면 키 등록은 "지금은 라이선스 서버를 점검 중" 안내로 멈추고, 검사·이력 같은 무료 기능은 그대로 동작합니다.

---

## 설치(개발자 모드) · 실행

1. Chrome(116+) 주소창에 `chrome://extensions` → 오른쪽 위 **개발자 모드** 켜기
2. **압축해제된 확장 프로그램을 로드** → 이 저장소 폴더(또는 Release의 `jopan-i-v0.2.0.zip` 압축을 푼 폴더) 선택
3. 아무 웹페이지에서 툴바의 조판이 아이콘 클릭 → 오른쪽 사이드 패널이 열림
4. **현재 페이지 검사** 클릭

> 참고: `activeTab` 권한만 쓰므로 **툴바 아이콘으로 패널을 연 탭**에서만 페이지 주입이 허용됩니다(임의의 다른 탭은 검사하지 못하는 게 설계 의도).

---

## 검증

```bash
# 단위 테스트 (의존성 0 · Node 18+)
node --test tests/test_history.mjs        # 41/41
node tests/test_license_core.mjs          # 41/41 (Polar 상태기계)

# Playwright E2E (실제 확장 로드)
python3 tests/verify.py                   # 42/42 — v0.1 회귀 전체
python3 tests/verify_v02.py               # 30/30 — 이력·추이·화이트라벨 신규 기능
```

> E2E 필요: `pip install playwright pillow && python -m playwright install chromium` (확장 E2E는 풀 Chromium 바이너리가 필요합니다)

- **Phase A(v0.1 회귀)** — 실제 Chromium(1280×900)에서 픽스처 두 장을 열고 `content/jopani.js` 를 주입해 `window.__jopani.scan()` 실행.
- **Phase B(v0.1 회귀)** — 확장을 실제로 로드한 Playwright persistent Chromium(풀 바이너리)에서 사이드 패널을 열어 검사 → 점수 → 이슈 클릭 하이라이트 → 무료 3회 소진 → 4번째 한도 → Pro → CSS 복사 → A4 리포트(Pro/무료 워터마크·PDF 생성) → good 페이지 100점 → 새로고침 후 Pro 유지까지 확인.
- **v0.2 신규 30스텝** — 이력 빈 상태 → 첫 검사 → 같은 페이지 재검사 ▲변화량 → 스파크라인 → CSV 복사 → storage 형식(v2·URL 쿼리 제거) → 무료에서 화이트라벨 잠금 → Pro 전환 → 화이트라벨 저장 → 리포트 헤더·로고·연락처·메모·워터마크 0 → 엔진 표기 끄기/켜기 → 키 빼기 → 무료 리포트 복귀 → 이력 상한(120건 주입 → 최근 30일·100건) → 모두 보기 → 이력 지우기 확인.
- 테스트는 `license-config.js`를 **mock 모드로 바꾼 사본**으로 확장을 로드해 Polar 서버 없이 돌립니다(`verify.py`·`verify_v02.py`가 테스트용 사본에서만 교체). **저장소의 `license-config.js`는 `mode: 'polar'` 그대로**입니다.
- 테스트용으로만 `manifest.json` 사본에 `host_permissions: ["http://127.0.0.1:<port>/*"]` 를 붙여 로드한다(activeTab 을 흉내 내기 위함). **배포용 manifest 에는 host_permissions 가 없다.**

### 확장을 로드하는 E2E 검증 참고

Playwright 헤드리스 셸은 `--disable-extensions` 로만 떠서 확장을 못 올린다. 일반 PC의 풀 Chromium에서는 그대로 동작하고, 리눅스 컨테이너처럼 시스템 라이브러리(libcups/libcairo/libpango 등)가 빠져 있으면 확장 폴더의 `.browser-libs-extra/`(저장소에는 미포함)에 풀어 둔 라이브러리를 `verify.py` 가 `LD_LIBRARY_PATH` 에 자동으로 넣는다.

---

## 남은 일 (출시 전)

- **Chrome 개발자 등록($5)** 및 스토어 제출/공개 — 별도 진행 (지금은 개발자 모드 설치·Release zip으로 배포)
- **Polar 상품·라이선스 키 판매 연결** — 대시보드에서 월 구독 상품(₩4,900/월 예정)과 License Keys benefit을 만든 뒤 `license-config.js`의 `organizationId`·`benefitId` 입력
- **스토어 문구 갱신** — "이력 30일"은 무료 기능이므로 Pro 혜택 목록에서 빼고 "화이트라벨 A4 리포트(에이전시명·연락처)"를 Pro 헤드라인으로
- 영문 UI/CJK 확장 · 랜딩(jopani.app) + 대기 명단 폼 (현재 소개 페이지는 GitHub Pages)
