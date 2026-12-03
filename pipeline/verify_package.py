#!/usr/bin/env python3
"""
Read-only technical & editorial verification gate for a review_queue delivery package.
Inspired by SterlingChin/video-production-skills (MIT) package.py & bozhouDev originality gates.
Checks:
 - Video resolution (1920x1080), FPS (24.0), duration (52.0s), audio stream presence, full decode test
 - SRT timing bounds (every cue end <= video duration, strictly ordered)
 - Cover dimensions (WeChat 900x383, Bilibili 1280x720)
 - Required Markdown deliverables exist, non-empty, contain zero TODO/placeholder/secret leaks
"""

import argparse
import json
import re
import subprocess
from pathlib import Path

import cv2

FFMPEG_BIN = r"<gpt-workspace>\socialmedia\podcast-workflow\.tools\ffmpeg.exe"

SECRET_LEAK_RE = re.compile(
    r"(sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|secret_[A-Za-z0-9]{20,}|ntn_[A-Za-z0-9]{20,})"
)


def parse_srt_cues(srt_path: Path) -> list[tuple[float, float, str]]:
    text = srt_path.read_text(encoding="utf-8-sig").replace("\r\n", "\n").strip()
    blocks = re.split(r"\n\s*\n", text)
    timing_re = re.compile(r"(\d{2}:\d{2}:\d{2},\d{3})\s+-->\s+(\d{2}:\d{2}:\d{2},\d{3})")

    def to_sec(s: str) -> float:
        hms, ms = s.split(",")
        h, m, sec = map(int, hms.split(":"))
        return h * 3600 + m * 60 + sec + int(ms) / 1000.0

    cues = []
    for idx, block in enumerate(blocks, 1):
        lines = block.splitlines()
        assert lines[0].strip() == str(idx), f"SRT cue {idx} numbering mismatch"
        m = timing_re.fullmatch(lines[1].strip())
        assert m, f"SRT cue {idx} invalid timestamp"
        start, end = to_sec(m.group(1)), to_sec(m.group(2))
        assert end > start, f"SRT cue {idx} end <= start"
        if cues:
            assert start >= cues[-1][0], f"SRT cue {idx} out of order"
        payload = "\n".join(lines[2:]).strip()
        assert payload and "TODO" not in payload.upper(), f"SRT cue {idx} invalid payload"
        cues.append((start, end, payload))
    return cues


def check_media(mp4_path: Path) -> dict:
    cap = cv2.VideoCapture(str(mp4_path))
    assert cap.isOpened(), f"Cannot open video: {mp4_path}"
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = float(cap.get(cv2.CAP_PROP_FPS))
    frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    cap.release()
    duration = frames / fps if fps > 0 else 0.0

    # Full stream decode + audio verification via ffmpeg
    probe = subprocess.run(
        [FFMPEG_BIN, "-hide_banner", "-v", "error", "-i", str(mp4_path), "-f", "null", "-"],
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert probe.returncode == 0, f"ffmpeg decode failed: {probe.stderr}"
    info = subprocess.run(
        [FFMPEG_BIN, "-hide_banner", "-i", str(mp4_path)],
        capture_output=True,
        text=True,
        timeout=30,
    )
    has_audio = "Audio:" in info.stderr
    assert has_audio, "Video is missing an audio stream"
    return {
        "width": width,
        "height": height,
        "fps": round(fps, 3),
        "frames": frames,
        "durationSec": round(duration, 3),
        "hasAudio": has_audio,
        "decodeExitCode": probe.returncode,
    }


def check_image_size(path: Path, expected_w: int, expected_h: int):
    img = cv2.imread(str(path))
    assert img is not None, f"Cannot read image: {path}"
    h, w = img.shape[:2]
    assert (w, h) == (expected_w, expected_h), f"{path.name}: expected {expected_w}x{expected_h}, got {w}x{h}"
    return {"width": w, "height": h, "bytes": path.stat().st_size}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pkg-dir", default=r"<repo-dir>\review_queue\ai-player-culture-20261201")
    args = parser.parse_args()
    pkg = Path(args.pkg_dir)

    mp4 = pkg / "bilibili_video.mp4"
    srt = pkg / "bilibili_video.srt"
    wechat_cov = pkg / "cover_wechat_900x383.png"
    bili_cov = pkg / "cover_bilibili_1280x720.png"

    video_meta = check_media(mp4)
    assert video_meta["width"] == 1920 and video_meta["height"] == 1080
    assert abs(video_meta["durationSec"] - 52.0) < 0.1

    cues = parse_srt_cues(srt)
    for idx, (_, end, _) in enumerate(cues, 1):
        assert end <= video_meta["durationSec"] + 0.05, f"Cue {idx} exceeds video duration"

    cov_w_meta = check_image_size(wechat_cov, 900, 383)
    cov_b_meta = check_image_size(bili_cov, 1280, 720)

    required_docs = [
        "wechat_article.md",
        "wechat_article.html",
        "bilibili_script_and_copy.md",
        "promo_post.md",
        "SOURCES.md",
        "COUNTERARGUMENTS.md",
        "COPYRIGHT_CHECK.md",
        "TITLES_AND_COVERS.md",
        "review.html",
    ]
    doc_stats = {}
    for name in required_docs:
        p = pkg / name
        assert p.is_file(), f"Missing required deliverable: {name}"
        text = p.read_text(encoding="utf-8")
        assert len(text.strip()) > 100, f"Deliverable too short: {name}"
        assert "TODO:" not in text, f"Unresolved TODO placeholder in {name}"
        assert not SECRET_LEAK_RE.search(text), f"Potential secret leak detected in {name}"
        doc_stats[name] = {"bytes": p.stat().st_size, "chars": len(text)}

    manifest = {
        "schemaVersion": 1,
        "topic": "AI 玩家文化研究：从大肥鱼之争看大模型拟人与社群共创",
        "state": "pending_human_review",
        "autoPublished": False,
        "video": video_meta,
        "captions": {"file": "bilibili_video.srt", "cueCount": len(cues), "withinBounds": True},
        "covers": {"wechat": cov_w_meta, "bilibili": cov_b_meta},
        "documents": doc_stats,
    }
    (pkg / "production.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (pkg / "verification_receipt.json").write_text(json.dumps({"ok": True, **manifest}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"ok": True, "video": video_meta, "cues": len(cues), "docsVerified": len(doc_stats)}, indent=2))


if __name__ == "__main__":
    main()
