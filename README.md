# 조판이 (Jopan-i) v0.1.0

지금 보고 있는 **한국어 웹페이지를 실제 렌더링 그대로** 검사해, 한글 조판·접근성 문제를 점수 카드·CSS 한 줄 수정안·A4 리포트로 보여 주는 **Chrome Manifest V3 확장(사이드 패널)**.

- 소개 · 설치 페이지: <https://zciop.github.io/jopan-i/>
- 릴리스 패키지: [Releases — `jopan-i-v0.1.0.zip`](https://github.com/zciop/jopan-i/releases/latest)
- 확장 이름: `한글 조판 검사기 — 조판이`
- 의존성: **0** (바닐라 JS · CSS, 빌드 도구 없음)
- 네트워크 호출: **0** (페이지 내용은 브라우저 밖으로 나가지 않음. 라이선스 키도 v0.1.0에서는 로컬 목업)
- 라이선스: MIT. 대비 계산·색 제안 수학은 기존 `hangul-ui-lint`(MIT)에서 이식.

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
│   └── panel.js               검사 실행 · 점수 카드 · 이슈 목록 · 복사 · 내보내기 · 무료/Pro 게이팅(목업)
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
    ├── verify.py              전체 검증 (Phase A 엔진 단독 + Phase B 확장 E2E, Playwright)
    ├── quick_engine.py        엔진만 빠르게 확인하는 보조 스크립트
    └── make_store_tiles.py    스토어용 1280×800 스크린샷 타일 4장 생성 (Pillow)
```

- `jopan-i-v0.1.0.zip` — Chrome Web Store 업로드용 패키지(manifest.json 이 루트). [Releases](https://github.com/zciop/jopan-i/releases)에서 내려받을 수 있습니다.
- `tests/results/` — 검증 실행 시 만들어지는 산출물(저장소에는 포함하지 않음).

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
2. **종합 점수 카드** — 점수 링(0~100), 등급 문구, 심각·보통·참고 칩, 검사 시각·요소 수·소요 시간.
3. **이슈 클릭 → 스크롤 + 임시 하이라이트** — 페이지만 스크롤하지 않음. `scrollIntoView` + 테라코타 테두리 오버레이 + "조판이 · {제목}" 라벨이 3.2초 뒤 사라짐.
4. **CSS 한 줄 수정안 원클릭 복사** — 초록 코드 블록 옆 `복사` 버튼. `navigator.clipboard` 실패 시 `execCommand` 폴백.
5. **A4 리포트 내보내기** — `chrome.storage.session` 에 리포트 데이터를 넣고 `report/report.html` 을 새 탭으로 엶. 상단 `인쇄 / PDF로 저장` 버튼 → 인쇄 대화상자에서 PDF 저장 (`@page A4`, 페이지마다 여백, 이슈 블록 안 잘림, 하단 "조판이로 검사함" 마크).
6. **무료 / Pro 안내 (목업)** — 무료: 하루 3회(`chrome.storage.local`), 상위 5개 이슈, CSS 수정안 잠금, 리포트 워터마크·"무료 리포트" 안내. 라이선스 키 입력 슬롯은 `JOPA-XXXX-XXXX-XXXX` 형식만 로컬에서 확인하는 **목업**(`체험 키 넣어 보기` → `JOPA-DEMO-2026-JOPN`). 실제 결제·서버 호출은 0.

---

## 설치(개발자 모드) · 실행

1. Chrome(116+) 주소창에 `chrome://extensions` → 오른쪽 위 **개발자 모드** 켜기
2. **압축해제된 확장 프로그램을 로드** → 이 저장소 폴더(또는 Release의 `jopan-i-v0.1.0.zip` 압축을 푼 폴더) 선택
3. 아무 웹페이지에서 툴바의 조판이 아이콘 클릭 → 오른쪽 사이드 패널이 열림
4. **현재 페이지 검사** 클릭

> 참고: `activeTab` 권한만 쓰므로 **툴바 아이콘으로 패널을 연 탭**에서만 페이지 주입이 허용됩니다(임의의 다른 탭은 검사하지 못하는 게 설계 의도).

---

## 검증

```bash
python3 tests/verify.py            # Phase A(엔진) + Phase B(확장 E2E)
python3 tests/verify.py e2e        # 확장 E2E만
python3 tests/verify.py engine     # 엔진만
```

> 필요: `pip install playwright pillow && python -m playwright install chromium` (확장 E2E는 풀 Chromium 바이너리가 필요합니다)

- **Phase A** — 실제 Chromium(1280×900)에서 픽스처 두 장을 열고 `content/jopani.js` 를 주입해 `window.__jopani.scan()` 실행.
- **Phase B** — 확장을 실제로 로드한 Playwright persistent Chromium(풀 바이너리)에서 사이드 패널을 열어 검사 → 점수 → 이슈 클릭 하이라이트 → 무료 3회 소진 → 4번째 한도 → 목업 키로 Pro → CSS 복사(클립보드 값 일치) → A4 리포트(Pro/무료 워터마크·PDF 생성) → good 페이지 100점 → 새로고침 후 Pro 유지까지 확인.
- 테스트용으로만 `manifest.json` 사본에 `host_permissions: ["http://127.0.0.1:<port>/*"]` 를 붙여 로드한다(activeTab 을 흉내 내기 위함). **배포용 manifest 에는 host_permissions 가 없다.**

### 확장을 로드하는 E2E 검증 참고

Playwright 헤드리스 셸은 `--disable-extensions` 로만 떠서 확장을 못 올린다. 일반 PC의 풀 Chromium에서는 그대로 동작하고, 리눅스 컨테이너처럼 시스템 라이브러리(libcups/libcairo/libpango 등)가 빠져 있으면 확장 폴더의 `.browser-libs-extra/`(저장소에는 미포함)에 풀어 둔 라이브러리를 `verify.py` 가 `LD_LIBRARY_PATH` 에 자동으로 넣는다.

---

## v0.1.0 범위 밖 (출시 전 다음 단계)

- **Chrome 개발자 등록($5)** 및 스토어 제출/공개 — 별도 진행 (v0.1.0은 개발자 모드 설치·Release zip으로 배포)
- 실제 결제 연동(Polar 또는 Gumroad 라이선스 키 검증 Workers) — v0.1.0 키 검증은 로컬 목업
- 프로젝트명·클라이언트 로고를 넣는 Agency 리포트, 검사 이력 30일 저장, 영문 UI/CJK 확장
- 랜딩(jopani.app) + 대기 명단 폼 (현재 소개 페이지는 GitHub Pages)
