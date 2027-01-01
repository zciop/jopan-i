#!/usr/bin/env python3
"""조판이 (Jopan-i) v0.2.0 — 신규 Pro 기능 검증 (30일 이력·점수 추이 · 화이트라벨 A4 리포트).

실행:
    python3 tests/verify_v02.py
    # Chromium 경로를 직접 지정하려면 PLAYWRIGHT_BROWSERS_PATH, 리눅스에 시스템 라이브러리가
    # 빠져 있으면 LD_LIBRARY_PATH 를 함께 넘깁니다.

단계:
  A. 이력 빈 상태 → bad 검사 → good 검사(▲ 변화량) → CSV 복사
  B. 라이선스(목업 모드) 등록 → 화이트라벨 카드 열림 → 저장 → storage 반영
  C. 화이트랩스 A4 리포트: 에이전시명·로고 텍스트·연락처·메모, 워터마크 0, '조판이로 검사함' 없음
  D. 엔진 표기 옵션 켜기 → 리포트 하단에 '조판이 엔진 v0.2.0' 한 줄
  E. 키 빼기(무료) → 화이트라벨 잠금 + 무료 리포트 워터마크·조판이 브랜드 복귀
  F. 이력 상한(120건 주입 + 40일 전 1건) → 최근 30일 · 100건, '모두 보기' 동작

산출물: tests/results-v02/{summary.md,v02.json,shots/*.png,*.pdf}
"""
from __future__ import annotations

import functools
import http.server
import json
import os
import pathlib
import shutil
import sys
import tempfile
import threading
import traceback
from datetime import datetime

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
RESULTS = HERE / "results-v02"
SHOTS = RESULTS / "shots"

_LIBS = [
    ROOT / ".browser-libs-extra" / "usr/lib/x86_64-linux-gnu",
    ROOT / ".browser-libs-extra" / "lib/x86_64-linux-gnu",
    ROOT / ".browser-libs" / "usr/lib/x86_64-linux-gnu",
    ROOT / ".browser-libs" / "lib/x86_64-linux-gnu",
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
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def prepare_test_ext(port: int) -> pathlib.Path:
    ext = HERE / ".tmp-ext-v02"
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
    m["host_permissions"] = [f"http://127.0.0.1:{port}/*"]
    (ext / "manifest.json").write_text(json.dumps(m, ensure_ascii=False, indent=2), encoding="utf-8")
    # 테스트 빌드만 mock 라이선스 (배포 파일은 polar 그대로, Polar 서버 호출 없음)
    (ext / "sidepanel" / "license-config.js").write_text(
        "window.JOPANI_LICENSE_CONFIG={mode:'mock',apiBase:'https://api.polar.sh',organizationId:'',benefitId:'',"
        "keyPrefix:'JOPA',activationLabel:'조판이 Chrome 확장',conditions:{app:'jopan-i',major_version:'1'},"
        "offlineGraceDays:7,revalidateAfterHours:24,requestTimeoutMs:6000,maxDevicesHint:2};\n",
        encoding="utf-8")
    return ext


def main() -> int:
    print("=== 조판이 v0.2.0 신규 기능 검증 (실제 확장 로드) ===")
    httpd, port = start_server(HERE)
    ext = prepare_test_ext(port)
    udir = tempfile.mkdtemp(prefix="jopani-v02-")
    console_errors: list[str] = []

    def on_console(msg, where):
        if msg.type != "error":
            return
        t = msg.text
        if "does-not-exist.woff2" in t or "favicon" in t or "404" in t:
            return
        console_errors.append(f"[{where}] {t}")

    try:
        with sync_playwright() as p:
            ctx = p.chromium.launch_persistent_context(
                udir, channel="chromium", headless=True,
                viewport={"width": 1280, "height": 900}, locale="ko-KR",
                args=[f"--disable-extensions-except={ext}", f"--load-extension={ext}",
                      "--no-sandbox", "--font-render-hinting=none"],
            )
            try:
                ctx.grant_permissions(["clipboard-read", "clipboard-write"])
            except Exception:
                pass
            sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=15000)
            ext_id = sw.url.split("/")[2]
            step("확장 로드 (v0.2.0)", bool(ext_id), f"chrome-extension://{ext_id}/")

            # ---------- pages ----------
            bad = ctx.new_page()
            bad.on("console", lambda m: on_console(m, "bad-page"))
            bad.goto(f"http://127.0.0.1:{port}/bad-korean-page.html", wait_until="load")
            bad.wait_for_timeout(400)
            good = ctx.new_page()
            good.on("console", lambda m: on_console(m, "good-page"))
            good.goto(f"http://127.0.0.1:{port}/good-korean-page.html", wait_until="load")
            good.wait_for_timeout(400)

            panel = ctx.new_page()
            panel.on("console", lambda m: on_console(m, "panel"))
            panel.set_viewport_size({"width": 400, "height": 900})
            panel.goto(f"chrome-extension://{ext_id}/sidepanel/panel.html")
            panel.wait_for_selector("#scanBtn")
            panel.wait_for_timeout(500)

            # ---------- A. 이력 ----------
            step("A1. 이력 빈 상태 카드", "검사할 때마다 점수가 이 기기에만 쌓여요" in panel.inner_text("#historyCard"),
                 panel.inner_text("#historyCard")[:120].replace("\n", " | "))

            bad.bring_to_front(); panel.bring_to_front(); panel.wait_for_timeout(200)
            panel.click("#scanBtn")
            panel.wait_for_selector(".score-card", timeout=25000)
            panel.wait_for_timeout(400)
            hist1 = panel.inner_text("#historyCard")
            step("A2. 첫 검사 → 이력 1건 · '처음' 배지", "1건" in hist1 and panel.locator(".h-row").count() == 1
                 and panel.locator(".h-delta.first").count() == 1, hist1[:140].replace("\n", " | "))
            step("A3. 첫 검사 추이 문구", "첫 검사" in panel.inner_text("#trendLine"),
                 panel.inner_text("#trendLine")[:120])

            good.bring_to_front(); panel.bring_to_front(); panel.wait_for_timeout(200)
            panel.click("#scanBtn")
            panel.wait_for_selector(".score-card", timeout=25000)
            panel.wait_for_timeout(400)
            trend = panel.inner_text("#trendLine")
            hist2 = panel.inner_text("#historyCard")
            step("A4. 두 번째 검사 → ▲70 변화량 표시", "▲70" in trend and "30점" in trend and "100점" in trend, trend[:140])
            step("A5. 이력 2건 · 최신순 목록", "2건" in hist2 and panel.locator(".h-row").count() == 2,
                 hist2[:160].replace("\n", " | "))
            spark_dots = panel.locator(".spark .spark-dot").count()
            step("A6. 30일 스파크라인 렌더", panel.locator("svg.spark").count() == 1 and spark_dots >= 1, f"dots={spark_dots}")
            f = SHOTS / "v02-01-panel-history.png"
            panel.screenshot(path=str(f), full_page=True)
            screenshots["01-panel-history"] = str(f)

            panel.click('[data-act="history-csv"]')
            panel.wait_for_timeout(400)
            clip = ""
            try:
                clip = panel.evaluate("() => navigator.clipboard.readText()")
            except Exception as e:
                clip = f"(read-error: {e})"
            lines = clip.strip().split("\n") if clip and "read-error" not in clip else []
            step("A7. 이력 CSV 복사 (헤더 + 2행)", len(lines) == 3 and lines[0].startswith("검사시각,점수"), clip[:120].replace("\n", " / "))
            stored = panel.evaluate("async () => (await chrome.storage.local.get('jpHistory')).jpHistory")
            step("A8. storage 저장 형식 (version 2 · 2건 · URL 쿼리 제거)", stored.get("version") == 2 and len(stored["entries"]) == 2
                 and all("?" not in e["url"] for e in stored["entries"]),
                 json.dumps({"v": stored.get("version"), "n": len(stored["entries"]), "urls": [e["url"] for e in stored["entries"]]}, ensure_ascii=False))

            # ---------- B. 화이트라벨 잠금 → Pro ----------
            step("B1. 무료: 화이트라벨 잠금 카드", panel.locator("#whitelabelCard .wl-locked-note").count() == 1
                 and panel.locator("#brandAgency").count() == 0, "locked")
            panel.click('[data-act="demo-key"]')
            panel.click('[data-act="register-key"]')
            panel.wait_for_function("() => document.getElementById('planChip').innerText.trim() === 'Pro'", timeout=8000)
            panel.wait_for_timeout(300)
            step("B2. Pro 전환 → 화이트라벨 입력 폼", panel.locator("#brandAgency").count() == 1, "brandAgency input")

            panel.fill("#brandAgency", "모노폼 스튜디오")
            panel.fill("#brandLogo", "MF")
            panel.fill("#brandContact", "김담당 · hello@monoform.kr")
            panel.fill("#brandNote", "계약 전 무료 검수본입니다")
            if panel.is_checked("#brandEngine"):
                panel.uncheck("#brandEngine")
            panel.click('[data-act="brand-save"]')
            panel.wait_for_timeout(500)
            brand_stored = panel.evaluate("async () => (await chrome.storage.local.get('jpBrand')).jpBrand")
            step("B3. 화이트라벨 저장 → 적용 중 · storage 반영", "적용 중" in panel.inner_text("#whitelabelCard")
                 and brand_stored.get("agency") == "모노폼 스튜디오" and brand_stored.get("logoText") == "MF",
                 json.dumps(brand_stored, ensure_ascii=False))
            step("B4. 미리보기 종이에 에이전시명·연락처", "모노폼 스튜디오 검수 리포트" in panel.inner_text(".wl-preview")
                 and "hello@monoform.kr" in panel.inner_text(".wl-preview"), panel.inner_text(".wl-preview").replace("\n", " | ")[:120])
            f = SHOTS / "v02-02-panel-whitelabel.png"
            panel.locator("#whitelabelCard").screenshot(path=str(f))
            screenshots["02-panel-whitelabel"] = str(f)

            # ---------- C. 화이트랩스 A4 리포트 ----------
            def export_and_open():
                with ctx.expect_page(timeout=20000) as ep:
                    panel.click('[data-act="export"]')
                rp = ep.value
                rp.wait_for_load_state("load")
                rp.wait_for_selector(".sheet", timeout=15000)
                rp.set_viewport_size({"width": 1000, "height": 1300})
                rp.wait_for_timeout(400)
                return rp

            rp = export_and_open()
            rp.on("console", lambda m: on_console(m, "report"))
            rtext = rp.inner_text("body")
            step("C1. 리포트 헤더가 에이전시명", rp.inner_text(".r-brand-name").strip() == "모노폼 스튜디오 검수 리포트",
                 rp.inner_text(".r-brand-name"))
            step("C2. 로고 텍스트(MF) 머리글자", rp.locator(".r-mono").count() >= 1 and rp.inner_text(".r-mono") == "MF",
                 rp.inner_text(".r-mono") if rp.locator(".r-mono").count() else "-")
            step("C3. 담당자 연락처·메모가 꼬리말에", "모노폼 스튜디오 · 김담당 · hello@monoform.kr · 계약 전 무료 검수본입니다" in rtext,
                 rp.inner_text(".r-footer-brand"))
            step("C4. '조판이로 검사함' 없음 · 워터마크 0", "조판이로 검사함" not in rtext and rp.locator(".r-watermark").count() == 0,
                 f"watermark={rp.locator('.r-watermark').count()}")
            step("C5. 점수 추이 문구(이전 검사 대비 ▲70)", rp.locator(".r-delta").count() == 1 and "▲70" in rp.inner_text(".r-delta"),
                 rp.inner_text(".r-delta") if rp.locator(".r-delta").count() else "-")
            step("C6. 30일 이력 요약 한 줄", rp.locator(".r-history").count() == 1 and "최근 30일 2회 검사" in rp.inner_text(".r-history"),
                 rp.inner_text(".r-history") if rp.locator(".r-history").count() else "-")
            step("C7. 엔진 표기 끔 → 하단 크레딧 없음", rp.locator(".r-engine").count() == 0,
                 f"engine={rp.locator('.r-engine').count()}")
            f = SHOTS / "v02-03-report-whitelabel.png"
            rp.screenshot(path=str(f), full_page=True)
            screenshots["03-report-whitelabel"] = str(f)
            pdf = SHOTS / "jopan-i-v02-whitelabel.pdf"
            rp.pdf(path=str(pdf), format="A4", print_background=True)
            screenshots["pdf-whitelabel"] = str(pdf)
            step("C8. A4 PDF 생성", pdf.exists() and pdf.stat().st_size > 20000, f"{pdf.stat().st_size}B")
            rp.close()

            # ---------- D. 엔진 표기 옵션 ----------
            panel.bring_to_front()
            panel.check("#brandEngine")
            panel.click('[data-act="brand-save"]')
            panel.wait_for_timeout(400)
            rp2 = export_and_open()
            step("D1. 엔진 표기 켬 → '조판이 엔진 v0.2.0' 한 줄", rp2.locator(".r-engine").count() == 1
                 and "조판이 엔진 v0.2.0" in rp2.inner_text(".r-engine"),
                 rp2.inner_text(".r-engine") if rp2.locator(".r-engine").count() else "-")
            f = SHOTS / "v02-04-report-engine-credit.png"
            rp2.locator(".r-footer").screenshot(path=str(f))
            screenshots["04-report-engine-credit"] = str(f)
            rp2.close()

            # ---------- E. 무료 복귀 ----------
            panel.bring_to_front()
            panel.click('[data-act="remove-key"]')
            panel.wait_for_timeout(500)
            step("E1. 키 빼기 → 화이트라벨 다시 잠금", panel.inner_text("#planChip").strip() == "무료"
                 and panel.locator("#whitelabelCard .wl-locked-note").count() == 1 and panel.locator("#brandAgency").count() == 0,
                 panel.inner_text("#planChip"))
            rp3 = export_and_open()
            t3 = rp3.inner_text("body")
            step("E2. 무료 리포트: 조판이 브랜드 + 워터마크 복귀", rp3.inner_text(".r-brand-name").strip() == "조판이 검수 리포트"
                 and rp3.locator(".r-watermark").count() == 1 and "모노폼 스튜디오" not in t3,
                 f"brand={rp3.inner_text('.r-brand-name')} · watermark={rp3.locator('.r-watermark').count()}")
            rp3.close()

            # ---------- F. 이력 상한·30일 창 ----------
            panel.bring_to_front()
            panel.evaluate("""async () => {
              const now = Date.now();
              const entries = [];
              for (let i = 0; i < 120; i++) {
                entries.push({ id: 'x' + i, at: now - i * 3600000, score: 40 + (i % 60), grade: '테스트',
                  url: 'https://example.com/p' + i, title: '테스트 페이지 ' + i,
                  counts: { error: 1, warn: 2, info: 3 }, total: 6,
                  rules: [{ id: 'word-break', no: 1, label: '단어 중간 줄바꿈', count: 1 }] });
              }
              entries.push({ id: 'old', at: now - 40 * 86400000, score: 10, grade: '옛날',
                url: 'https://example.com/old', title: '옛날 검사', counts: { error: 0, warn: 0, info: 0 }, total: 0, rules: [] });
              await chrome.storage.local.set({ jpHistory: { entries, updatedAt: now, version: 2 } });
            }""")
            panel.reload()
            panel.wait_for_selector("#scanBtn")
            panel.wait_for_timeout(700)
            hist_text = panel.inner_text("#historyCard")
            step("F1. 상한 100건 · 40일 전 항목 컷", "최근 30일 · 100건" in hist_text, hist_text[:120].replace("\n", " | "))
            step("F2. 목록은 5건 + '모두 보기'", panel.locator(".h-row").count() == 5
                 and "이력 100건 모두 보기" in hist_text, f"rows={panel.locator('.h-row').count()}")
            panel.click('[data-act="history-toggle"]')
            panel.wait_for_timeout(400)
            step("F3. '모두 보기' → 최대 20행", panel.locator(".h-row").count() == 20, f"rows={panel.locator('.h-row').count()}")
            f = SHOTS / "v02-05-panel-history-full.png"
            panel.screenshot(path=str(f), full_page=True)
            screenshots["05-panel-history-full"] = str(f)
            stats = panel.inner_text(".h-stats")
            step("F4. 요약 통계(평균·최고·최저·검사일)", all(k in stats for k in ("평균", "최고", "최저", "일 검사")),
                 stats.replace("\n", " | "))

            # 이력 지우기(두 번 눌러 확인)
            panel.click('[data-act="history-clear"]')
            panel.wait_for_timeout(300)
            guard = panel.inner_text('[data-act="history-clear"]')
            panel.click('[data-act="history-clear"]')
            panel.wait_for_timeout(600)
            left = panel.evaluate("async () => (await chrome.storage.local.get('jpHistory')).jpHistory.entries.length")
            step("F5. 이력 지우기 2단계 확인", "한 번 더" in guard and left == 0, f"guard={guard!r} · left={left}")

            step("G. 콘솔 에러 0", len(console_errors) == 0, "; ".join(console_errors[:5]))
            ctx.close()
    except Exception:
        traceback.print_exc()
        step("검증 스크립트 예외 없음", False, traceback.format_exc()[-600:])
    finally:
        httpd.shutdown()
        shutil.rmtree(udir, ignore_errors=True)
        shutil.rmtree(ext, ignore_errors=True)

    passed = sum(1 for s in steps if s["ok"])
    ok = passed == len(steps) and bool(steps)
    lines = [f"# 조판이 v0.2.0 신규 기능 검증 — {passed}/{len(steps)} {'PASS' if ok else 'FAIL'}", "",
             f"- 일시: {datetime.now().isoformat(timespec='seconds')}", ""]
    for s in steps:
        lines.append(f"- {'✅' if s['ok'] else '❌'} {s['name']}" + (f" — {s['detail']}" if s["detail"] else ""))
    lines += ["", "## 스크린샷·PDF", ""]
    for k, v in screenshots.items():
        lines.append(f"- {k}: `{v}`")
    (RESULTS / "summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    (RESULTS / "v02.json").write_text(json.dumps({"steps": steps, "screenshots": screenshots, "ok": ok}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"\n=== {'ALL PASS' if ok else 'SOME FAILED'} — {passed}/{len(steps)} ===")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
