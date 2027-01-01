#!/usr/bin/env python3
"""조판이 (Jopan-i) v0.2.0 — 전체 검증 스크립트 (v0.1 42스텝 회귀 + Polar 라이선스 mock 모드).

실행:
    python3 work/jopan-i/tests/verify.py

단계:
  A. 엔진 단독 검증 — bad/good 테스트 페이지에 content/jopani.js 를 주입해
     실제 Chromium 렌더 기준으로 7개 룰과 점수를 측정한다.
  B. 확장 E2E — 확장을 실제로 로드한 Chromium(Playwright persistent context)에서
     사이드패널 열기 → 검사 → 점수 카드 → 이슈 클릭 하이라이트 → 무료 3회 제한
     → 목업 라이선스 키로 Pro 해제 → CSS 복사 → A4 리포트(Pro/무료 워터마크)
     → good 페이지 100점 → 새로고침 후 상태 유지 까지 확인한다.

산출물:
    work/jopan-i/tests/results/engine-bad.json, engine-good.json
    work/jopan-i/tests/results/e2e.json, summary.md
    downloads/jopan-i-shots/*.png, *.pdf
"""
from __future__ import annotations

import functools
import http.server
import json
import os
import pathlib
import re
import shutil
import sys
import tempfile
import threading
import time
import traceback
from datetime import datetime

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent  # 확장 루트(manifest.json 이 있는 폴더)
SHOTS = pathlib.Path(os.environ.get("JOPANI_SHOTS", HERE / "results" / "shots"))
RESULTS = HERE / "results"

# 리눅스 컨테이너에서 Chromium 런타임 라이브러리가 확장 폴더 안에 따로 풀려 있는 경우(일반 PC에는 불필요).
_LIBS = [
    ROOT / ".browser-libs-extra" / "usr/lib/x86_64-linux-gnu",
    ROOT / ".browser-libs-extra" / "lib/x86_64-linux-gnu",
    ROOT / ".browser-libs" / "usr/lib/x86_64-linux-gnu",
    ROOT / ".browser-libs" / "lib/x86_64-linux-gnu",
    # 빌드 폴더에서 돌릴 때: 워크스페이스 공용 라이브러리
    ROOT.parent.parent.parent / ".browser-libs" / "usr/lib/x86_64-linux-gnu",
    ROOT.parent.parent.parent / ".browser-libs" / "lib/x86_64-linux-gnu",
]
if any(p.exists() for p in _LIBS):
    cur = os.environ.get("LD_LIBRARY_PATH", "")
    os.environ["LD_LIBRARY_PATH"] = ":".join([str(p) for p in _LIBS if p.exists()] + ([cur] if cur else []))

from playwright.sync_api import sync_playwright  # noqa: E402

SHOTS.mkdir(parents=True, exist_ok=True)
RESULTS.mkdir(parents=True, exist_ok=True)

steps: list[dict] = []
screenshots: dict[str, str] = {}


def step(name: str, ok: bool, detail: str = "") -> bool:
    ok = bool(ok)
    steps.append({"name": name, "ok": ok, "detail": str(detail)[:600]})
    print(("  [PASS] " if ok else "  [FAIL] ") + name + ((" — " + str(detail)[:300]) if detail else ""))
    return ok


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def start_server(directory: pathlib.Path):
    handler = functools.partial(QuietHandler, directory=str(directory))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, port


# ---------------------------------------------------------------- Phase A: engine
def phase_engine(port: int):
    print("\n=== Phase A. 엔진 단독 검증 (실제 Chromium 렌더) ===")
    engine = (ROOT / "content" / "jopani.js").read_text(encoding="utf-8")
    out = {}
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        ctx = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ko-KR")
        for key, name in (("bad", "bad-korean-page.html"), ("good", "good-korean-page.html")):
            page = ctx.new_page()
            page.goto(f"http://127.0.0.1:{port}/{name}", wait_until="load")
            page.add_script_tag(content=engine)
            rep = page.evaluate("() => window.__jopani.scan()")
            out[key] = rep
            (RESULTS / f"engine-{key}.json").write_text(json.dumps(rep, ensure_ascii=False, indent=1), encoding="utf-8")
            page.close()
        browser.close()

    bad, good = out["bad"], out["good"]
    rule_ids = [r["id"] for r in bad["rules"]]
    for rid in rule_ids:
        step(f"bad: 룰 '{rid}' 검출", bad["perRule"][rid]["total"] > 0, f"{bad['perRule'][rid]['total']}건")
    step("bad: 7개 룰 모두 검출", all(bad["perRule"][r]["total"] > 0 for r in rule_ids), str({k: v["total"] for k, v in bad["perRule"].items()}))
    step("bad: 점수 < good 점수", bad["score"] < good["score"], f"bad {bad['score']} vs good {good['score']}")
    step("bad: 점수 0~60 (납품 전 손봐야 함)", 0 <= bad["score"] <= 60, f"{bad['score']}점 · {bad['grade']}")
    step("bad: 심각·보통 건수 집계", bad["counts"]["error"] >= 7 and bad["counts"]["warn"] >= 7, json.dumps(bad["counts"]))
    step("good: 이슈 0건", len(good["findings"]) == 0, f"{len(good['findings'])}건")
    step("good: 100점", good["score"] == 100, f"{good['score']}점 · {good['grade']}")
    step("good: 7개 룰 모두 통과", all(good["perRule"][r]["total"] == 0 for r in rule_ids), "all 0")
    # rule 7 색 제안 확인
    contrast = [f for f in bad["findings"] if f["rule"] == "contrast" and f["fix"].startswith("color: #")]
    step("contrast: 수정 색 제안 생성", len(contrast) >= 3, f"{len(contrast)}건 예: {contrast[0]['fix'] if contrast else '-'}")
    # rule 5 가 실 iframe 390px 프로브인지
    mobile = [f for f in bad["findings"] if f["rule"] == "mobile-390"]
    step("mobile-390: 390px 실렌더 프로브(iframe) 결과", any("390px 모바일 미리보기 기준" in f["detail"] for f in mobile), f"{len(mobile)}건")
    # rule 1 이 실제 글자 rect 기반인지 (단어명 포함)
    wb = [f for f in bad["findings"] if f["rule"] == "word-break" and f["severity"] == "error"]
    step("word-break: 실제 끊긴 단어 이름 검출", any("‘" in f["message"] for f in wb), wb[0]["message"] if wb else "-")
    return out


# ---------------------------------------------------------------- Phase B: extension E2E
def prepare_test_ext(port: int) -> pathlib.Path:
    ext = HERE / ".tmp-ext"
    if ext.exists():
        shutil.rmtree(ext)
    ext.mkdir(parents=True)
    for item in ("manifest.json", "background.js", "icons", "content", "sidepanel", "report"):
        src = ROOT / item
        dst = ext / item
        if src.is_dir():
            shutil.copytree(src, dst)
        else:
            shutil.copy2(src, dst)
    m = json.loads((ext / "manifest.json").read_text(encoding="utf-8"))
    # 테스트 전용: localhost 테스트 서버에 activeTab 없이도 주입할 수 있도록 host 권한만 추가.
    # (배포용 work/jopan-i/manifest.json 에는 host_permissions 가 없다.)
    m["host_permissions"] = [f"http://127.0.0.1:{port}/*"]
    (ext / "manifest.json").write_text(json.dumps(m, ensure_ascii=False, indent=2), encoding="utf-8")
    # 테스트 전용: 라이선스 모드를 mock 으로 (배포 파일은 polar 그대로 — Polar 서버 호출 없이 키 형식만 확인)
    (ext / "sidepanel" / "license-config.js").write_text(
        "window.JOPANI_LICENSE_CONFIG={mode:'mock',apiBase:'https://api.polar.sh',organizationId:'',benefitId:'',"
        "keyPrefix:'JOPA',activationLabel:'조판이 Chrome 확장',conditions:{app:'jopan-i',major_version:'1'},"
        "offlineGraceDays:7,revalidateAfterHours:24,requestTimeoutMs:6000,maxDevicesHint:2};\n",
        encoding="utf-8")
    return ext


def phase_e2e(port: int):
    print("\n=== Phase B. 확장 E2E (실제 확장 로드 + 사이드패널) ===")
    ext = prepare_test_ext(port)
    udir = tempfile.mkdtemp(prefix="jopani-e2e-")
    console_errors: list[str] = []

    def on_console(msg, where):
        if msg.type == "error":
            text = msg.text
            if "does-not-exist.woff2" in text or "favicon" in text or "404" in text:
                return  # 일부러 넣은 깨진 웹폰트 요청 등 픽스처 노이즈
            console_errors.append(f"[{where}] {text}")

    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            udir,
            channel="chromium",
            headless=True,
            viewport={"width": 1280, "height": 900},
            locale="ko-KR",
            args=[
                f"--disable-extensions-except={ext}",
                f"--load-extension={ext}",
                "--no-sandbox",
                "--font-render-hinting=none",
            ],
        )
        try:
            ctx.grant_permissions(["clipboard-read", "clipboard-write"])
        except Exception:
            pass

        sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=15000)
        ext_id = sw.url.split("/")[2]
        step("확장 로드 (service worker)", bool(ext_id), f"chrome-extension://{ext_id}/background.js")
        try:
            beh = sw.evaluate("() => chrome.sidePanel.getPanelBehavior()")
        except Exception as e:
            beh = {"error": str(e)}
        step("action 클릭 → 사이드 패널 열기 설정", bool(beh.get("openPanelOnActionClick")) if isinstance(beh, dict) else False, json.dumps(beh))

        # --- bad page
        page1 = ctx.new_page()
        page1.on("console", lambda m: on_console(m, "bad-page"))
        page1.goto(f"http://127.0.0.1:{port}/bad-korean-page.html", wait_until="load")
        page1.wait_for_timeout(500)
        f = SHOTS / "00-bad-page-full.png"
        page1.screenshot(path=str(f), full_page=True)
        screenshots["00-bad-page-full"] = str(f)

        # --- panel
        panel = ctx.new_page()
        panel.on("console", lambda m: on_console(m, "panel"))
        panel.set_viewport_size({"width": 400, "height": 900})
        panel.goto(f"chrome-extension://{ext_id}/sidepanel/panel.html")
        panel.wait_for_selector("#scanBtn")
        panel.wait_for_timeout(500)
        step("패널 빈 상태 렌더", "지금 보고 있는 페이지를 검사해" in panel.inner_text("#content"), "empty card")
        f = SHOTS / "01-panel-empty.png"
        panel.screenshot(path=str(f), full_page=True)
        screenshots["01-panel-empty"] = str(f)

        # --- scan #1
        panel.click("#scanBtn")
        panel.wait_for_selector(".score-card", timeout=20000)
        score = panel.inner_text(".score-num").strip()
        grade = panel.inner_text(".score-grade").strip()
        chips = panel.inner_text(".chips").replace("\n", " ")
        n_issues_free = panel.locator(".issue").count()
        n_fix_free = panel.locator(".fix-code").count()
        has_lock = panel.locator(".lock-card").count() == 1
        f = SHOTS / "02-panel-bad-report.png"
        panel.screenshot(path=str(f), full_page=True)
        screenshots["02-panel-bad-report"] = str(f)
        step("검사 #1: 점수 카드 표시", score.isdigit() and 0 <= int(score) <= 60, f"{score}점 · {grade} · {chips}")
        step("무료: 상위 5개 이슈만 노출", n_issues_free == 5, f"{n_issues_free}개 노출")
        step("무료: CSS 수정안 잠금", n_fix_free == 0 and has_lock, f"fix-code {n_fix_free} · lock-card {has_lock}")
        step("무료 사용량 1회 차감", "2회 남음" in panel.inner_text("#usageText"), panel.inner_text("#usageText"))

        # --- issue click → scroll + highlight (3번째 이슈 = 화면 아래쪽의 넓은 배너)
        panel.locator(".issue").nth(2).click()
        page1.wait_for_timeout(1100)
        hl = page1.evaluate("() => !!document.getElementById('__jopani_hl_box')")
        sy = page1.evaluate("() => window.scrollY")
        hl_box = page1.evaluate("() => { const e = document.querySelector('#__jopani_hl_box'); if (!e) return null; const r = e.getBoundingClientRect(); return {top: Math.round(r.top), bottom: Math.round(r.bottom), label: e.innerText}; }")
        in_view = bool(hl_box) and hl_box["bottom"] > 0 and hl_box["top"] < 900
        f = SHOTS / "03-bad-page-highlight.png"
        page1.screenshot(path=str(f))
        screenshots["03-bad-page-highlight"] = str(f)
        step("이슈 클릭 → 해당 요소로 스크롤", sy > 0 and in_view, f"scrollY={sy} · box={hl_box}")
        step("이슈 클릭 → 임시 하이라이트 박스", hl, f"label={(hl_box or {}).get('label')!r}")

        # --- free limit: scans #2, #3, then #4 blocked
        for i in (2, 3):
            panel.click("#scanBtn")
            panel.wait_for_selector(".scanning", timeout=5000) if panel.locator(".scanning").count() else None
            panel.wait_for_selector(".score-card", timeout=20000)
            panel.wait_for_timeout(150)
        step("무료 3회 소진 후 남은 횟수 0", "0회 남음" in panel.inner_text("#usageText"), panel.inner_text("#usageText"))
        panel.click("#scanBtn")
        panel.wait_for_selector(".limit-card", timeout=8000)
        step("4번째 검사 → 무료 한도 안내", "오늘 무료 3회를 다 썼어요" in panel.inner_text(".limit-card"), "limit card")
        f = SHOTS / "04-free-limit.png"
        panel.screenshot(path=str(f), full_page=True)
        screenshots["04-free-limit"] = str(f)

        # --- mock license key
        panel.click('[data-act="demo-key"]')
        demo_val = panel.input_value("#licenseInput")
        panel.click('[data-act="register-key"]')
        try:
            panel.wait_for_function("() => document.getElementById('planChip').innerText.trim() === 'Pro'", timeout=5000)
        except Exception:
            pass
        panel.wait_for_timeout(200)
        pro_chip = panel.inner_text("#planChip").strip()
        usage_pro = panel.inner_text("#usageText")
        step("목업 라이선스 키 등록 → Pro 전환", pro_chip == "Pro" and "무제한" in usage_pro, f"key={demo_val} · chip={pro_chip} · {usage_pro}")
        f = SHOTS / "05-panel-pro-license.png"
        panel.screenshot(path=str(f), full_page=True)
        screenshots["05-panel-pro-license"] = str(f)

        # --- scan with Pro: full issues + CSS fixes
        panel.click("#scanBtn")
        panel.wait_for_selector(".score-card", timeout=20000)
        panel.wait_for_timeout(200)
        n_issues_pro = panel.locator(".issue").count()
        n_fix_pro = panel.locator(".fix-code").count()
        n_lock_pro = panel.locator(".lock-card").count()
        f = SHOTS / "06-panel-pro-report.png"
        panel.screenshot(path=str(f), full_page=True)
        screenshots["06-panel-pro-report"] = str(f)
        step("Pro: 전체 이슈 + CSS 수정안 노출", n_issues_pro >= 20 and n_fix_pro == n_issues_pro and n_lock_pro == 0,
             f"이슈 {n_issues_pro} · CSS {n_fix_pro} · lock {n_lock_pro}")

        # --- copy one-line CSS
        first_fix = panel.inner_text(".fix-code").strip()
        panel.click(".btn-copy")
        panel.wait_for_timeout(350)
        toast = panel.inner_text("#toast")
        btn_txt = panel.inner_text(".btn-copy")
        clip = ""
        try:
            clip = panel.evaluate("() => navigator.clipboard.readText()")
        except Exception as e:
            clip = f"(read-error: {e})"
        step("CSS 한 줄 원클릭 복사", ("복사" in toast) and ("복사됨" in btn_txt) and (clip.strip() == first_fix or "read-error" in clip),
             f"copied={clip!r} · expected={first_fix!r}")

        # --- locate from Pro list still works
        panel.locator(".issue").nth(2).click()
        page1.wait_for_timeout(900)
        hl2 = page1.evaluate("() => !!document.getElementById('__jopani_hl_box')")
        step("Pro 목록에서도 위치 이동+하이라이트", hl2, "hl box")

        # --- export Pro A4 report
        with ctx.expect_page(timeout=15000) as ep:
            panel.click('[data-act="export"]')
        rp = ep.value
        rp.on("console", lambda m: on_console(m, "report-pro"))
        rp.wait_for_load_state("load")
        rp.wait_for_selector(".sheet .r-issue", timeout=10000)
        rp.set_viewport_size({"width": 1000, "height": 1300})
        rp.wait_for_timeout(400)
        rtext = rp.inner_text("body")
        r_issues = rp.locator(".r-issue").count()
        r_wm = rp.locator(".r-watermark").count()
        r_page_title = rp.title()
        f = SHOTS / "07-report-pro-a4.png"
        rp.screenshot(path=str(f), full_page=True)
        screenshots["07-report-pro-a4"] = str(f)
        pdf = SHOTS / "jopan-i-report-pro.pdf"
        rp.pdf(path=str(pdf), format="A4", print_background=True)
        screenshots["pdf-report-pro"] = str(pdf)
        step("A4 리포트(Pro): 이슈·점수·‘조판이로 검사함’ 포함", ("조판이로 검사함" in rtext) and (score in rtext) and r_issues == n_issues_pro and "확인 필요" in rtext,
             f"issues={r_issues} · title={r_page_title!r} · pdf={pdf.stat().st_size}B")
        step("A4 리포트(Pro): 워터마크 없음", r_wm == 0, f"watermark={r_wm}")
        step("A4 리포트: 인쇄용 PDF 생성", pdf.exists() and pdf.stat().st_size > 20000, f"{pdf.stat().st_size} bytes")
        rp.close()

        # --- persistence after panel reload (Pro key in storage)
        panel.reload()
        panel.wait_for_selector("#scanBtn")
        panel.wait_for_timeout(600)
        step("패널 새로고침 후 Pro 상태 유지", panel.inner_text("#planChip").strip() == "Pro", panel.inner_text("#usageText"))

        # --- good page → 100
        page2 = ctx.new_page()
        page2.on("console", lambda m: on_console(m, "good-page"))
        page2.goto(f"http://127.0.0.1:{port}/good-korean-page.html", wait_until="load")
        page2.wait_for_timeout(400)
        f = SHOTS / "08-good-page-full.png"
        page2.screenshot(path=str(f), full_page=True)
        screenshots["08-good-page-full"] = str(f)
        page2.bring_to_front()
        panel.bring_to_front()
        panel.wait_for_timeout(200)
        panel.click("#scanBtn")
        panel.wait_for_selector(".score-card", timeout=20000)
        panel.wait_for_timeout(200)
        g_score = panel.inner_text(".score-num").strip()
        g_issues = panel.locator(".issue").count()
        g_clean = panel.locator(".clean-note").count() == 1
        g_title = panel.inner_text(".score-title")
        f = SHOTS / "09-panel-good-100.png"
        panel.screenshot(path=str(f), full_page=True)
        screenshots["09-panel-good-100"] = str(f)
        step("good 페이지 검사 → 100점·이슈 0·깨끗 안내", g_score == "100" and g_issues == 0 and g_clean, f"{g_score}점 · 이슈 {g_issues} · title={g_title!r}")

        # --- free report (watermark) on good page, after removing key
        panel.click('[data-act="remove-key"]')
        panel.wait_for_timeout(400)
        step("키 빼기 → 무료 복귀", panel.inner_text("#planChip").strip() == "무료", panel.inner_text("#usageText"))
        with ctx.expect_page(timeout=15000) as ep:
            panel.click('[data-act="export"]')
        rp2 = ep.value
        rp2.wait_for_load_state("load")
        rp2.wait_for_selector(".sheet", timeout=10000)
        rp2.set_viewport_size({"width": 1000, "height": 1300})
        rp2.wait_for_timeout(300)
        wm2 = rp2.locator(".r-watermark").count()
        t2 = rp2.inner_text("body")
        f = SHOTS / "10-report-free-good.png"
        rp2.screenshot(path=str(f), full_page=True)
        screenshots["10-report-free-good"] = str(f)
        step("무료 리포트: 워터마크 + ‘조판이로 검사함’", wm2 == 1 and "조판이로 검사함" in t2 and "100" in t2, f"watermark={wm2}")
        rp2.close()

        # --- free report on bad page: only top 5 + free note
        page1.bring_to_front()
        panel.bring_to_front()
        panel.wait_for_timeout(200)
        # 무료 한도는 이미 소진 상태 → storage 사용량을 리셋해 다시 검사 가능하게 (테스트 편의)
        panel.evaluate("() => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); const today = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); return chrome.storage.local.set({ jpUsage: { date: today, count: 0 } }); }")
        panel.reload()
        panel.wait_for_selector("#scanBtn")
        panel.wait_for_timeout(500)
        panel.click("#scanBtn")
        panel.wait_for_selector(".score-card", timeout=20000)
        panel.wait_for_timeout(200)
        bad_free_issues = panel.locator(".issue").count()
        with ctx.expect_page(timeout=15000) as ep:
            panel.click('[data-act="export"]')
        rp3 = ep.value
        rp3.wait_for_load_state("load")
        rp3.wait_for_selector(".sheet", timeout=10000)
        rp3.set_viewport_size({"width": 1000, "height": 1300})
        rp3.wait_for_timeout(300)
        f3_issues = rp3.locator(".r-issue").count()
        f3_note = rp3.locator(".r-free-note").count() == 1
        f3_locked = rp3.locator(".r-fix.locked").count()
        f3_unlocked = rp3.locator(".r-fix:not(.locked)").count()
        f3_text = rp3.inner_text("body")
        f = SHOTS / "11-report-free-bad-a4.png"
        rp3.screenshot(path=str(f), full_page=True)
        screenshots["11-report-free-bad-a4"] = str(f)
        pdf3 = SHOTS / "jopan-i-report-free.pdf"
        rp3.pdf(path=str(pdf3), format="A4", print_background=True)
        screenshots["pdf-report-free"] = str(pdf3)
        step("무료 리포트(bad): 상위 5개 이슈 + 무료 안내 문구", bad_free_issues == 5 and f3_issues == 5 and f3_note and "무료 리포트" in f3_text,
             f"panel {bad_free_issues} · report {f3_issues} · note {f3_note}")
        step("무료 리포트: CSS 수정안은 잠금(Pro 안내)만 노출", f3_locked == 5 and f3_unlocked == 0 and "word-break: keep-all" not in f3_text,
             f"locked {f3_locked} · unlocked {f3_unlocked}")
        rp3.close()

        # --- console errors
        step("확장/패널/리포트 콘솔 에러 0", len(console_errors) == 0, "; ".join(console_errors[:5]))

        ctx.close()
    shutil.rmtree(udir, ignore_errors=True)
    shutil.rmtree(ext, ignore_errors=True)


def write_summary(engine_out, e2e_ok):
    bad, good = engine_out["bad"], engine_out["good"]
    passed = sum(1 for s in steps if s["ok"])
    lines = []
    lines.append("# 조판이 (Jopan-i) v0.2.0 검증 요약 (v0.1 회귀)\n")
    lines.append(f"- 일시: {datetime.now().isoformat(timespec='seconds')}")
    lines.append(f"- 결과: **{passed}/{len(steps)} 통과** ({'PASS' if passed == len(steps) else 'FAIL'})\n")
    lines.append("## 7룰 실측 — bad vs good (실제 Chromium 렌더, 1280×900)\n")
    lines.append("| 룰 | bad 건수 | good 건수 |")
    lines.append("|---|---:|---:|")
    for r in bad["rules"]:
        lines.append(f"| {r['no']}. {r['label']} | {bad['perRule'][r['id']]['total']} | {good['perRule'][r['id']]['total']} |")
    lines.append(f"| **합계** | **{len(bad['findings'])}** (심각 {bad['counts']['error']} · 보통 {bad['counts']['warn']} · 참고 {bad['counts']['info']}) | **{len(good['findings'])}** |")
    lines.append(f"| **점수** | **{bad['score']}점 · {bad['grade']}** | **{good['score']}점 · {good['grade']}** |\n")
    lines.append("## 스텝별 결과\n")
    for s in steps:
        lines.append(f"- {'✅' if s['ok'] else '❌'} {s['name']}" + (f" — {s['detail']}" if s["detail"] else ""))
    lines.append("\n## 스크린샷·PDF\n")
    for k, v in screenshots.items():
        lines.append(f"- {k}: `{v}`")
    (RESULTS / "summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    (RESULTS / "e2e.json").write_text(json.dumps({"steps": steps, "screenshots": screenshots, "ok": e2e_ok,
                                                     "generatedAt": datetime.now().isoformat(timespec='seconds')},
                                                    ensure_ascii=False, indent=1), encoding="utf-8")


def main():
    only = sys.argv[1] if len(sys.argv) > 1 else ""
    httpd, port = start_server(HERE)
    engine_out = None
    try:
        if only != "e2e":
            engine_out = phase_engine(port)
        if only != "engine":
            phase_e2e(port)
    except Exception:
        traceback.print_exc()
        step("검증 스크립트 예외 없음", False, traceback.format_exc()[-500:])
    finally:
        httpd.shutdown()
    if engine_out is None:
        try:
            engine_out = {"bad": json.loads((RESULTS / "engine-bad.json").read_text(encoding="utf-8")),
                          "good": json.loads((RESULTS / "engine-good.json").read_text(encoding="utf-8"))}
        except Exception:
            engine_out = {"bad": {"rules": [], "findings": [], "counts": {}, "perRule": {}, "score": "-", "grade": "-"},
                          "good": {"rules": [], "findings": [], "counts": {}, "perRule": {}, "score": "-", "grade": "-"}}
    ok = all(s["ok"] for s in steps) and len(steps) > 0
    write_summary(engine_out, ok)
    print(f"\n=== {'ALL PASS' if ok else 'SOME FAILED'} — {sum(1 for s in steps if s['ok'])}/{len(steps)} ===")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
