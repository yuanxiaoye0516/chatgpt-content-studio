#!/usr/bin/env python3
"""
Render complete Bilibili 16:9 video (1920x1080, 24fps, 52.0s @ 120 BPM with CC0 BGM),
WeChat cover (900x383), Bilibili cover (1280x720), and visual review contact sheet.
Streams raw RGB24 frames straight into ffmpeg to avoid intermediate PNG clutter.
"""

import argparse
import json
import math
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

FFMPEG_BIN = r"<gpt-workspace>\socialmedia\podcast-workflow\.tools\ffmpeg.exe"
BGM_PATH = Path(r"<work-root>\video\audio\bgm\AI Fight (120 BPM) - tricksntraps [CC0].wav")
WALL_TWOFACE = Path(r"<work-root>\video\work\census\wall_twoface.png")
WALL_8X4 = Path(r"<work-root>\video\work\census\wall_8x4.png")
WALL_IDENTITIES = Path(r"<work-root>\video\work\census\wall_identities.png")

FONT_BOLD_CANDIDATES = [
    r"C:\Windows\Fonts\Noto Sans SC Bold (TrueType).otf",
    r"C:\Windows\Fonts\msyhbd.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
]
FONT_REG_CANDIDATES = [
    r"C:\Windows\Fonts\Noto Sans SC Medium (TrueType).otf",
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
]

W, H = 1920, 1080
FPS = 24
DURATION = 52.0
TOTAL_FRAMES = int(W * 0 + FPS * DURATION)  # 1248


def pick_font(candidates: list[str], size: int) -> ImageFont.FreeTypeFont:
    for path in candidates:
        if Path(path).is_file():
            return ImageFont.truetype(path, size=size)
    return ImageFont.load_default()


def fit_cover_image(img_path: Path, box_w: int, box_h: int) -> Image.Image:
    im = Image.open(img_path).convert("RGB")
    scale = max(box_w / im.width, box_h / im.height)
    nw, nh = round(im.width * scale), round(im.height * scale)
    im = im.resize((nw, nh), Image.Resampling.LANCZOS)
    x0 = (nw - box_w) // 2
    y0 = (nh - box_h) // 2
    return im.crop((x0, y0, x0 + box_w, y0 + box_h))


def fit_contain_image(img_path: Path, box_w: int, box_h: int, bg=(18, 24, 38)) -> Image.Image:
    im = Image.open(img_path).convert("RGB")
    scale = min(box_w / im.width, box_h / im.height)
    nw, nh = max(1, round(im.width * scale)), max(1, round(im.height * scale))
    im = im.resize((nw, nh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (box_w, box_h), bg)
    canvas.paste(im, ((box_w - nw) // 2, (box_h - nh) // 2))
    return canvas


def draw_wrapped(draw: ImageDraw.ImageDraw, xy, text: str, font, fill, max_width: int, line_gap: int = 12):
    x, y = xy
    lines = []
    for para in text.split("\n"):
        cur = ""
        for ch in para:
            test_str = cur + ch
            bbox = draw.textbbox((0, 0), test_str, font=font)
            if bbox[2] - bbox[0] <= max_width or not cur:
                cur = test_str
            else:
                lines.append(cur)
                cur = ch
        if cur:
            lines.append(cur)
    for line in lines:
        draw.text((x, y), line, font=font, fill=fill)
        bbox = draw.textbbox((0, 0), line, font=font)
        y += (bbox[3] - bbox[1]) + line_gap
    return y


def build_base_background(w: int, h: int) -> Image.Image:
    yy, xx = np.mgrid[0:h, 0:w]
    r = (10 + 14 * (yy / h)).astype(np.uint8)
    g = (15 + 22 * (yy / h) + 6 * (xx / w)).astype(np.uint8)
    b = (30 + 38 * (yy / h) + 14 * (xx / w)).astype(np.uint8)
    arr = np.stack([r, g, b], axis=-1)
    bg = Image.fromarray(arr, mode="RGB")
    draw = ImageDraw.Draw(bg)
    for gx in range(0, w, 80):
        draw.line([(gx, 0), (gx, h)], fill=(28, 38, 60), width=1)
    for gy in range(0, h, 80):
        draw.line([(0, gy), (w, gy)], fill=(28, 38, 60), width=1)
    return bg


def render_covers(out_dir: Path, fonts: dict):
    twoface = Image.open(WALL_TWOFACE).convert("RGB")
    # Crop just the left D-teacher portrait panel and right maid-fish portrait panel from wall_twoface
    tw, th = twoface.size
    left_crop = twoface.crop((int(tw * 0.03), int(th * 0.11), int(tw * 0.48), int(th * 0.56)))
    right_crop = twoface.crop((int(tw * 0.51), int(th * 0.11), int(tw * 0.97), int(th * 0.56)))

    # 1. WeChat cover (900x383)
    wc = build_base_background(900, 383)
    l_res = left_crop.resize((210, 195), Image.Resampling.LANCZOS)
    r_res = right_crop.resize((210, 195), Image.Resampling.LANCZOS)
    wc.paste(l_res, (455, 65))
    wc.paste(r_res, (675, 65))
    d = ImageDraw.Draw(wc)
    d.rectangle([455, 65, 665, 260], outline=(249, 115, 22), width=3)
    d.rectangle([675, 65, 885, 260], outline=(56, 189, 248), width=3)
    d.rectangle([32, 42, 230, 74], fill=(37, 99, 235))
    d.text((44, 47), "AI 玩家文化 · 数据盘点", font=fonts["f18_b"], fill=(255, 255, 255))
    draw_wrapped(d, (32, 95), "1392张脸\n只有一张模板？", font=fonts["f42_b"], fill=(248, 250, 252), max_width=405, line_gap=10)
    draw_wrapped(d, (32, 228), "从「大肥鱼」之争看大模型拟人\n与社群共创的边界", font=fonts["f20_r"], fill=(148, 163, 184), max_width=405, line_gap=6)
    d.text((455, 278), "D老师(472万播·原画已下架)   vs   鲸鱼娘(女仆默认皮肤)", font=fonts["f16_r"], fill=(203, 213, 225))
    d.text((32, 344), "研究整理非商用 · 含反方观点与版权检查", font=fonts["f14_r"], fill=(100, 116, 139))
    wc.save(out_dir / "cover_wechat_900x383.png")

    # 2. Bilibili cover (1280x720)
    bc = build_base_background(1280, 720)
    l_big = left_crop.resize((540, 400), Image.Resampling.LANCZOS)
    r_big = right_crop.resize((540, 400), Image.Resampling.LANCZOS)
    bc.paste(l_big, (70, 210))
    bc.paste(r_big, (670, 210))
    bd = ImageDraw.Draw(bc)
    bd.rectangle([70, 210, 610, 610], outline=(249, 115, 22), width=5)
    bd.rectangle([670, 210, 1210, 610], outline=(56, 189, 248), width=5)
    bd.rectangle([0, 0, 1280, 185], fill=(15, 23, 42))
    bd.text((70, 28), "DeepSeek 从没说过自己长啥样，网友却画了", font=fonts["f42_b"], fill=(248, 250, 252))
    bd.text((70, 92), "1392 张脸背后的「AI 玩家文化」", font=fonts["f56_b"], fill=(56, 189, 248))
    bd.rectangle([585, 375, 695, 445], fill=(239, 68, 68))
    bd.text((610, 386), "VS", font=fonts["f36_b"], fill=(255, 255, 255))
    bd.rectangle([70, 628, 1210, 692], fill=(15, 23, 42))
    bd.text((88, 644), "实测 BV 数据 × 反方视角 × 83.7% 未知授权红线提示（非商用研究截帧）", font=fonts["f24_r"], fill=(226, 232, 240))
    bc.save(out_dir / "cover_bilibili_1280x720.png")


def build_scene_slides(fonts: dict) -> list[dict]:
    """Pre-render crisp static scene bases (1920x1080) so per-frame animation only composites fast overlays."""
    twoface_panel = fit_contain_image(WALL_TWOFACE, 1160, 720)
    wall8_panel = fit_contain_image(WALL_8X4, 860, 700)
    ident_panel = fit_contain_image(WALL_IDENTITIES, 760, 760)

    slides = []

    # Scene 1 (0 - 6.0s): Hook
    s1 = build_base_background(W, H)
    d = ImageDraw.Draw(s1)
    d.rectangle([120, 140, 430, 192], fill=(37, 99, 235))
    d.text((142, 150), "AI 玩家文化 · 实证盘点", font=fonts["f24_b"], fill=(255, 255, 255))
    draw_wrapped(d, (120, 240), "DeepSeek 从没说过自己长啥样\n网友却给它画出了 1392 张脸", font=fonts["f64_b"], fill=(248, 250, 252), max_width=1680, line_gap=20)
    draw_wrapped(d, (120, 470), "为什么大模型拟人会变成一场跨平台玩家共创与「正统之争」？", font=fonts["f32_r"], fill=(148, 163, 184), max_width=1600, line_gap=14)
    # 3 KPI cards
    cards = [
        ("1,392 件", "第三方档案站全量收录", (56, 189, 248)),
        ("472 万播", "D老师单条 B站视频实核", (249, 115, 22)),
        ("83.7%", "授权 unknown（不可商用）", (244, 63, 94)),
    ]
    for idx, (big, sub, col) in enumerate(cards):
        x0 = 120 + idx * 575
        d.rounded_rectangle([x0, 620, x0 + 530, 815], radius=18, fill=(24, 34, 54), outline=col, width=3)
        d.text((x0 + 36, 650), big, font=fonts["f56_b"], fill=col)
        d.text((x0 + 36, 740), sub, font=fonts["f24_r"], fill=(203, 213, 225))
    slides.append({"start": 0.0, "end": 6.0, "label": "01 · 导语与问题", "img": s1})

    # Scene 2 (6.0 - 13.0s): Origin & White Rice
    s2 = build_base_background(W, H)
    d = ImageDraw.Draw(s2)
    d.text((120, 90), "01 · 名字是怎么来的？镜子先开口，人再照着画", font=fonts["f42_b"], fill=(56, 189, 248))
    d.rounded_rectangle([120, 175, 1800, 245], radius=12, fill=(30, 41, 59), outline=(250, 204, 21), width=2)
    d.text((150, 194), "媒体转述口径提醒：以下识图乌龙与白饭梗起源系游侠网 / 中华网 / 火星财经转述，原帖未全部直达", font=fonts["f22_r"], fill=(253, 224, 71))
    steps = [
        ("STEP 1 · 识图乌龙", "网友将蓝鲸 Logo 发给模型识图，模型自称「一条蓝色大肥鱼」", (56, 189, 248)),
        ("STEP 2 · 白饭 = 算力", "模型曾回复「我去吃饭了」，「爱吃白饭」由此等同算力/Token 口粮", (34, 197, 94)),
        ("STEP 3 · 集体出圈", "B站科普 BV1eFs96uE3K 达 295 万播；「鱼灾」复盘 BV126nt6GE4W 292 万播", (168, 85, 247)),
    ]
    for i, (t1, t2, col) in enumerate(steps):
        y0 = 290 + i * 195
        d.rounded_rectangle([120, y0, 1800, y0 + 160], radius=16, fill=(22, 31, 48), outline=col, width=3)
        d.text((160, y0 + 26), t1, font=fonts["f32_b"], fill=col)
        d.text((160, y0 + 86), t2, font=fonts["f28_r"], fill=(226, 232, 240))
    slides.append({"start": 6.0, "end": 13.0, "label": "02 · 起源时间线", "img": s2})

    # Scene 3 (13.0 - 21.0s): Surface vs Deep Convergence
    s3 = build_base_background(W, H)
    d = ImageDraw.Draw(s3)
    d.text((90, 65), "02 · 反直觉真相：画风「千人千面」，深层「千人一面」", font=fonts["f42_b"], fill=(56, 189, 248))
    s3.paste(wall8_panel, (90, 145))
    d.rectangle([90, 145, 950, 845], outline=(71, 85, 105), width=2)
    d.text((95, 860), "图源研究档案：wall_8x4.png（同一女仆鲸鱼娘的32种画风，非商用研究整理）", font=fonts["f18_r"], fill=(148, 163, 184))
    # Right chart card
    d.rounded_rectangle([995, 145, 1830, 845], radius=18, fill=(22, 31, 48), outline=(56, 189, 248), width=2)
    d.text((1035, 185), "1,392 件档案分布与收敛证据", font=fonts["f32_b"], fill=(248, 250, 252))
    bars = [
        ("插画 564 件", 564 / 1392, (56, 189, 248)),
        ("梗图 532 件", 532 / 1392, (99, 102, 241)),
        ("女仆默认皮肤 378 件 (27%)", 378 / 1392, (236, 72, 153)),
        ("Q版 168 / 漫画 153", 168 / 1392, (34, 197, 94)),
    ]
    for i, (lbl, ratio, col) in enumerate(bars):
        by = 270 + i * 110
        d.text((1035, by), lbl, font=fonts["f24_r"], fill=(226, 232, 240))
        d.rounded_rectangle([1035, by + 40, 1785, by + 72], radius=8, fill=(30, 41, 59))
        d.rounded_rectangle([1035, by + 40, 1035 + int(750 * ratio * 2.1), by + 72], radius=8, fill=col)
    draw_wrapped(d, (1035, 720), "强反证：B站出现《不穿女仆装的大肥鱼》\n(BV12XWF6gEW5) —— 正因为不穿才是稀罕事", font=fonts["f24_b"], fill=(253, 224, 71), max_width=760, line_gap=8)
    slides.append({"start": 13.0, "end": 21.0, "label": "03 · 默认皮肤收敛", "img": s3})

    # Scene 4 (21.0 - 30.0s): Two Faces in CN vs One Body Overseas
    s4 = build_base_background(W, H)
    d = ImageDraw.Draw(s4)
    d.text((90, 65), "03 · 国内长出两个互斥 DeepSeek，海外只有一个身体", font=fonts["f42_b"], fill=(249, 115, 22))
    s4.paste(twoface_panel, (90, 145))
    d.rectangle([90, 145, 1250, 865], outline=(249, 115, 22), width=2)
    d.rounded_rectangle([1285, 145, 1830, 865], radius=18, fill=(22, 31, 48), outline=(56, 189, 248), width=2)
    draw_wrapped(d, (1320, 180), "海外普查对照\n(62 条跨平台样本)", font=fonts["f32_b"], fill=(56, 189, 248), max_width=480, line_gap=8)
    overseas = [
        "• Pixiv DeepSeek 标签：756 件\n  其中中文「鲸鱼娘」370 /「大肥鱼」272\n  日文「ディープシーク」仅 3 件",
        "• Danbooru：53 posts\n  (对比 chatgpt-tan 31 posts)",
        "• GitHub：173 个仓库\n  (含 GIF / VRM / LoRA 素材)",
        "• 男性人格：0 条\n  唯一分支是日文 VTuber 小鲸酱",
        "• 合规标注：D老师原画师 2026-09\n  删号退场，左图为转载截帧非商用",
    ]
    oy = 290
    for txt in overseas:
        oy = draw_wrapped(d, (1320, oy), txt, font=fonts["f22_r"], fill=(226, 232, 240), max_width=475, line_gap=6) + 18
    slides.append({"start": 21.0, "end": 30.0, "label": "04 · 中外分裂对照", "img": s4})

    # Scene 5 (30.0 - 38.0s): Player Culture Extensions (Live/Claude/Tokens/MC)
    s5 = build_base_background(W, H)
    d = ImageDraw.Draw(s5)
    d.text((90, 65), "04 · 当 AI 社群变成「玩家文化」：把技术痛点编成连续剧", font=fonts["f42_b"], fill=(168, 85, 247))
    s5.paste(ident_panel, (1080, 125))
    d.rectangle([1080, 125, 1840, 885], outline=(168, 85, 247), width=2)
    topics = [
        ("大肥鱼直播间烧 Token", "BV1zhWi6cEHD (10.8万播)：「别人直播赚礼物，我的还在烧 token」", (56, 189, 248)),
        ("《大肥鱼拯救 Claude 酱》连载", "档案站 15+ 集漫画：把合规审查/封号写成「玻璃门与神圣对齐」", (249, 115, 22)),
        ("Token 限额与认错道歉", "额度-90% / 跪捧空碗 / 认错三段式固定动作梗图批量涌现", (34, 197, 94)),
        ("MC 皮肤联动 vs 零命中核查", "B站命中 MC 皮肤与联动；「迷你世界」全库 0 命中（实核不硬凑）", (236, 72, 153)),
    ]
    for idx, (hd, bd, col) in enumerate(topics):
        y0 = 145 + idx * 185
        d.rounded_rectangle([90, y0, 1040, y0 + 160], radius=14, fill=(22, 31, 48), outline=col, width=2)
        d.text((125, y0 + 22), hd, font=fonts["f28_b"], fill=col)
        draw_wrapped(d, (125, y0 + 74), bd, font=fonts["f22_r"], fill=(226, 232, 240), max_width=880, line_gap=6)
    slides.append({"start": 30.0, "end": 38.0, "label": "05 · 玩家文化延伸", "img": s5})

    # Scene 6 (38.0 - 46.0s): Counterarguments & Redlines
    s6 = build_base_background(W, H)
    d = ImageDraw.Draw(s6)
    d.text((100, 75), "05 · 反方观点与我们必须直面的研究边界", font=fonts["f42_b"], fill=(244, 63, 94))
    contras = [
        ("反方 1 · 二次元模板套皮？", "批评观点（如知乎相关讨论）指出：女仆/呆毛/娇羞只是成熟萌娘套皮，加上平台茧房放大对立。"),
        ("反方 2 · 档案站 AI 采样偏差", "1392 件属单人收录索引，天然偏好 AI 女仆图（仅 10.5% 署名），会系统性低估手绘同人。"),
        ("边界 3 · 平台抓取盲区", "B站搜索受 -412 限流每词仅取首页 20 条；小红书被餐饮词污染；Reddit 403，不可当作全网总盘。"),
        ("红线 4 · 83.7% 授权 unknown", "1165 件授权不明 + 梁文锋肖像权 + 奶龙商业IP + D老师退场 —— 商用必须全部重绘替换。"),
    ]
    for i, (h_txt, b_txt) in enumerate(contras):
        cx = 100 if i % 2 == 0 else 980
        cy = 175 + (i // 2) * 340
        d.rounded_rectangle([cx, cy, cx + 840, cy + 300], radius=16, fill=(30, 24, 38), outline=(244, 63, 94), width=2)
        d.text((cx + 35, cy + 32), h_txt, font=fonts["f32_b"], fill=(251, 113, 133))
        draw_wrapped(d, (cx + 35, cy + 102), b_txt, font=fonts["f24_r"], fill=(226, 232, 240), max_width=770, line_gap=10)
    slides.append({"start": 38.0, "end": 46.0, "label": "06 · 反方与红线", "img": s6})

    # Scene 7 (46.0 - 52.0s): Conclusion & CC0 Credit
    s7 = build_base_background(W, H)
    d = ImageDraw.Draw(s7)
    draw_wrapped(d, (160, 220), "「AI 并不自带长相，\n你在它身上画出的每一笔，\n最终映出的都是你自己的样子。」", font=fonts["f56_b"], fill=(248, 250, 252), max_width=1600, line_gap=24)
    d.rounded_rectangle([160, 560, 1760, 820], radius=16, fill=(22, 31, 48), outline=(56, 189, 248), width=2)
    draw_wrapped(
        d,
        (200, 595),
        "数据复用：AB-GPT-20261201-VIDEO-GEMINI（2026-11-14 本地采样盘点）\n"
        "BGM：\"AI Fight\" by tricksntraps — OpenGameArt.org (CC0 1.0 Public Domain)\n"
        "合规声明：仅供非商用文化观察与待审核样片；未授权同人图/真人肖像/商业IP已做隔离或标注。",
        font=fonts["f24_r"],
        fill=(203, 213, 225),
        max_width=1520,
        line_gap=16,
    )
    slides.append({"start": 46.0, "end": 52.0, "label": "07 · 结语与署名", "img": s7})

    return slides


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", default=r"<repo-dir>\review_queue\ai-player-culture-20261201")
    args = parser.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    spec = json.loads((out_dir / "subtitles_spec.json").read_text(encoding="utf-8"))
    cues = spec["cues"]

    fonts = {
        "f64_b": pick_font(FONT_BOLD_CANDIDATES, 64),
        "f56_b": pick_font(FONT_BOLD_CANDIDATES, 56),
        "f42_b": pick_font(FONT_BOLD_CANDIDATES, 42),
        "f36_b": pick_font(FONT_BOLD_CANDIDATES, 36),
        "f32_b": pick_font(FONT_BOLD_CANDIDATES, 32),
        "f28_b": pick_font(FONT_BOLD_CANDIDATES, 28),
        "f24_b": pick_font(FONT_BOLD_CANDIDATES, 24),
        "f18_b": pick_font(FONT_BOLD_CANDIDATES, 18),
        "f32_r": pick_font(FONT_REG_CANDIDATES, 32),
        "f28_r": pick_font(FONT_REG_CANDIDATES, 28),
        "f24_r": pick_font(FONT_REG_CANDIDATES, 24),
        "f22_r": pick_font(FONT_REG_CANDIDATES, 22),
        "f20_r": pick_font(FONT_REG_CANDIDATES, 20),
        "f18_r": pick_font(FONT_REG_CANDIDATES, 18),
        "f16_r": pick_font(FONT_REG_CANDIDATES, 16),
        "f14_r": pick_font(FONT_REG_CANDIDATES, 14),
    }

    render_covers(out_dir, fonts)
    slides = build_scene_slides(fonts)
    slide_arrays = [np.asarray(s["img"], dtype=np.uint8) for s in slides]

    mp4_path = out_dir / "bilibili_video.mp4"
    # Extract 52.0s from CC0 AI Fight (120 BPM) starting at 169.666s with gentle fade-in/out and -14 LUFS-friendly volume
    cmd = [
        FFMPEG_BIN,
        "-hide_banner",
        "-loglevel", "error",
        "-y",
        "-f", "rawvideo",
        "-vcodec", "rawvideo",
        "-pix_fmt", "rgb24",
        "-s", f"{W}x{H}",
        "-r", str(FPS),
        "-i", "-",
        "-ss", "169.666",
        "-t", f"{DURATION:.3f}",
        "-i", str(BGM_PATH),
        "-filter:a", "volume=0.45,afade=t=in:st=0:d=0.6,afade=t=out:st=50.5:d=1.5",
        "-c:v", "libx264",
        "-pix_fmt", "yuv420p",
        "-preset", "medium",
        "-crf", "20",
        "-c:a", "aac",
        "-b:a", "192k",
        "-shortest",
        "-movflags", "+faststart",
        str(mp4_path),
    ]

    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    contact_frames = []
    capture_indices = {int(t * FPS) for t in [1.5, 8.5, 16.5, 25.0, 33.5, 42.0, 48.5]}

    total_frames = int(round(DURATION * FPS))
    for frame_idx in range(total_frames):
        t = frame_idx / FPS
        # Locate active slide (with 0.35s crossfade on transitions)
        active_idx = len(slides) - 1
        for i, sl in enumerate(slides):
            if t < sl["end"]:
                active_idx = i
                break

        arr = slide_arrays[active_idx].copy()
        sl = slides[active_idx]
        if active_idx > 0 and (t - sl["start"]) < 0.35:
            alpha = (t - sl["start"]) / 0.35
            arr = ((1.0 - alpha) * slide_arrays[active_idx - 1] + alpha * arr).astype(np.uint8)

        frame_img = Image.fromarray(arr, mode="RGB")
        fd = ImageDraw.Draw(frame_img)

        # Beat pulse indicator @ 120 BPM (0.50s / beat)
        beat_phase = (t * 2.0) % 1.0
        pulse_r = int(8 + 6 * math.exp(-beat_phase * 5.0))
        fd.ellipse([W - 60 - pulse_r, 42 - pulse_r, W - 60 + pulse_r, 42 + pulse_r], fill=(56, 189, 248))
        lbl_bbox = fd.textbbox((0, 0), sl["label"], font=fonts["f18_r"])
        lbl_w = lbl_bbox[2] - lbl_bbox[0]
        fd.text((W - 95 - lbl_w, 28), sl["label"], font=fonts["f18_r"], fill=(148, 163, 184))

        # Active subtitle bar at bottom safe area
        sub_text = ""
        for c in cues:
            if c["start"] <= t <= c["end"]:
                sub_text = c["text"]
                break
        if sub_text:
            fd.rounded_rectangle([140, H - 140, W - 140, H - 64], radius=12, fill=(10, 15, 28))
            bbox = fd.textbbox((0, 0), sub_text, font=fonts["f32_b"])
            tw = bbox[2] - bbox[0]
            fd.text(((W - tw) // 2, H - 122), sub_text, font=fonts["f32_b"], fill=(248, 250, 252))

        # Progress bar at bottom
        prog_w = int((t / DURATION) * W)
        fd.rectangle([0, H - 8, prog_w, H], fill=(56, 189, 248))

        out_bytes = np.asarray(frame_img, dtype=np.uint8).tobytes()
        proc.stdin.write(out_bytes)

        if frame_idx in capture_indices:
            contact_frames.append((t, frame_img.resize((640, 360), Image.Resampling.LANCZOS)))

    proc.stdin.close()
    ret = proc.wait()
    if ret != 0:
        raise RuntimeError(f"ffmpeg failed with exit code {ret}")

    # Build 2x4 contact sheet for visual review
    sheet = Image.new("RGB", (1280, 1440), (15, 23, 42))
    for i, (ts, thumb) in enumerate(contact_frames[:8]):
        col = i % 2
        row = i // 2
        sheet.paste(thumb, (col * 640, row * 360))
    sheet.save(out_dir / "review_contact_sheet.png")

    print(json.dumps({
        "ok": True,
        "mp4": str(mp4_path),
        "mp4Bytes": mp4_path.stat().st_size,
        "frames": total_frames,
        "durationSec": DURATION,
        "covers": ["cover_wechat_900x383.png", "cover_bilibili_1280x720.png"],
        "contactSheet": "review_contact_sheet.png",
    }, indent=2))


if __name__ == "__main__":
    main()
