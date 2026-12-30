#!/usr/bin/env python3
"""조판이 — 1280×800 스토어 스크린샷 타일 4장 생성 (Pillow).

입력: tests/results/shots/*.png (또는 JOPANI_SHOTS 폴더), jopan-i-report-pro.pdf
출력: 같은 폴더의 store-01..04.png
"""
import os
import pathlib
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = pathlib.Path(os.environ.get("JOPANI_SHOTS", ROOT / "tests" / "results" / "shots"))
FONT_R = "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.ttf"
FONT_B = "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.ttf"
if not pathlib.Path(FONT_R).exists():
    import glob
    cand = glob.glob("/usr/share/fonts/**/*CJK*kr*", recursive=True) + glob.glob("/usr/share/fonts/**/*CJK*KR*", recursive=True)
    FONT_R = FONT_B = cand[0] if cand else FONT_R

W, H = 1280, 800
CREAM = (250, 245, 236)
INK = (43, 34, 27)
INK2 = (92, 80, 70)
MUTED = (142, 129, 118)
ACCENT = (226, 112, 58)
ACCENT_DEEP = (196, 86, 35)


def font(size):
    return ImageFont.truetype(FONT_R, size)


def rounded(img, radius):
    mask = Image.new("L", img.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, img.size[0] - 1, img.size[1] - 1], radius=radius, fill=255)
    out = img.convert("RGBA")
    out.putalpha(mask)
    return out


def shadow_paste(canvas, img, xy, radius=26, blur=24, offset=(0, 16), alpha=70):
    w, h = img.size
    sh = Image.new("RGBA", (w + blur * 4, h + blur * 4), (0, 0, 0, 0))
    d = ImageDraw.Draw(sh)
    d.rounded_rectangle([blur * 2, blur * 2, blur * 2 + w, blur * 2 + h], radius=radius, fill=(110, 70, 35, alpha))
    sh = sh.filter(ImageFilter.GaussianBlur(blur))
    canvas.alpha_composite(sh, (xy[0] - blur * 2 + offset[0], xy[1] - blur * 2 + offset[1]))
    canvas.alpha_composite(rounded(img, radius), xy)


def base_canvas():
    c = Image.new("RGBA", (W, H), CREAM + (255,))
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    d.ellipse([880, -220, 1420, 320], fill=(253, 231, 214, 210))
    d.ellipse([-180, 560, 360, 1100], fill=(241, 232, 217, 190))
    d.ellipse([1040, 560, 1360, 880], fill=(252, 231, 216, 130))
    c.alpha_composite(ov)
    return c


def text_block(c, eyebrow, heading, bullets, footer="한글 조판 검사기 — 조판이 · Jopan-i"):
    d = ImageDraw.Draw(c)
    x = 76
    d.rounded_rectangle([x, 96, x + 12, 122], radius=6, fill=ACCENT)
    d.text((x + 24, 94), eyebrow, font=font(24), fill=ACCENT_DEEP)
    y = 156
    for line in heading.split("\n"):
        d.text((x, y), line, font=font(58), fill=INK)
        y += 78
    y += 22
    for b in bullets:
        d.ellipse([x + 2, y + 13, x + 14, y + 25], fill=ACCENT)
        d.text((x + 30, y), b, font=font(25), fill=INK2)
        y += 46
    d.text((x, H - 62), footer, font=font(20), fill=MUTED)


def tile1():
    c = base_canvas()
    panel = Image.open(SHOTS / "02-panel-bad-report.png").convert("RGB").crop((0, 0, 400, 902))
    panel = panel.resize((366, 825), Image.LANCZOS).crop((0, 0, 366, 700))
    text_block(c, "1클릭 검사 · 가입 없음", "이 페이지,\n조판이 몇 점일까요?",
               ["0~100점 점수 카드와 심각·보통·참고 건수", "실제 렌더 그대로 7가지 한글 조판 룰", "페이지 내용은 기기 밖으로 나가지 않아요"])
    shadow_paste(c, panel, (844, 52), radius=30)
    c.convert("RGB").save(SHOTS / "store-01.png", optimize=True)


def tile2():
    c = base_canvas()
    text_block(c, "이슈 클릭 → 스크롤 + 하이라이트", "이슈를 누르면\n그 자리로 쏙",
               ["어느 요소가 문제인지 바로 보여요", "3초쯤 반짝이고 사라져요"])
    shot = Image.open(SHOTS / "03-bad-page-highlight.png").convert("RGB")
    shot = shot.resize((700, 492), Image.LANCZOS)
    shadow_paste(c, shot, (540, 170), radius=22)
    c.convert("RGB").save(SHOTS / "store-02.png", optimize=True)


def tile3():
    c = base_canvas()
    panel = Image.open(SHOTS / "06-panel-pro-report.png").convert("RGB").crop((0, 232, 400, 812))
    panel = panel.resize((365, 529), Image.LANCZOS)
    text_block(c, "CSS 한 줄 수정안 · 원클릭 복사", "복사해서\n바로 붙여 넣는 수정안",
               ["word-break: keep-all; overflow-wrap: break-word;", "font-display: swap; · text-wrap: pretty;", "명도 대비는 통과하는 색까지 제안해요"])
    shadow_paste(c, panel, (850, 136), radius=28)
    c.convert("RGB").save(SHOTS / "store-03.png", optimize=True)


def tile4():
    c = base_canvas()
    text_block(c, "납품용 A4 리포트", "검수 리포트를\n한 장으로 내보내요",
               ["브라우저 인쇄로 A4 PDF 저장 · 페이지마다 여백", "발견한 이슈와 CSS 수정안을 룰별로 정리", "무료 리포트 하단 ‘조판이로 검사함’ 마크"])
    try:
        import fitz
        doc = fitz.open(SHOTS / "jopan-i-report-pro.pdf")
        pix = doc[0].get_pixmap(dpi=72)
        img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
    except Exception:
        img = Image.open(SHOTS / "07-report-pro-a4.png").convert("RGB").crop((0, 0, 1000, 1414))
    ratio = 690 / img.size[1]
    img = img.resize((int(img.size[0] * ratio), 690), Image.LANCZOS)
    shadow_paste(c, img, (712, 55), radius=10, blur=18, alpha=80)
    c.convert("RGB").save(SHOTS / "store-04.png", optimize=True)


if __name__ == "__main__":
    tile1(); tile2(); tile3(); tile4()
    print("store tiles written:", [str(SHOTS / f"store-0{i}.png") for i in range(1, 5)])
