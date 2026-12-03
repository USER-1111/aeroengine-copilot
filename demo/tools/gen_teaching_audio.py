#!/usr/bin/env python3
"""航发智擎 · 分步讲解离线配音生成脚本

从 demo/assets/teaching_script.js 读取 5 站讲解词，调用 edge-tts 生成离线 MP3
并输出 demo/assets/audio/manifest.js（内含每站文案的 FNV-1a 哈希）。

运行时若文案被修改但尚未重新运行本脚本，前端会检测到哈希不一致并自动回退到
浏览器实时 Web Speech TTS，确保配音与文案始终同步。

用法：
  uv run --with edge-tts python3 demo/tools/gen_teaching_audio.py
  # 或在已安装 edge-tts 的环境中：
  python3 demo/tools/gen_teaching_audio.py [--force] [--voice zh-CN-XiaoxiaoNeural] [--rate +5%]
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPT_JS = ROOT / "assets" / "teaching_script.js"
AUDIO_DIR = ROOT / "assets" / "audio"
MANIFEST_JS = AUDIO_DIR / "manifest.js"

DEFAULT_VOICE = "zh-CN-XiaoxiaoNeural"
DEFAULT_RATE = "+5%"


def plain_text(text: str) -> str:
    """与 demo/assets/voice.js 的 plain() 保持完全一致的纯文本清洗。"""
    s = "" if text is None else str(text)
    s = re.sub(r"<br\s*/?>", "。", s, flags=re.IGNORECASE)
    s = re.sub(r"<[^>]+>", "", s)
    s = (
        s.replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
    )
    s = re.sub(r"`{1,3}([^`]*)`{1,3}", r"\1", s)
    s = re.sub(r"\*\*([^*]+)\*\*", r"\1", s)
    s = re.sub(r"[_*]{1,2}([^_*]+)[_*]{1,2}", r"\1", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def fnv1a_32_hex(text: str) -> str:
    """与 demo/assets/voice.js 的 hashText() 完全一致的 UTF-8 FNV-1a 32-bit 哈希。"""
    h = 0x811C9DC5
    for b in plain_text(text).encode("utf-8"):
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return f"{h:08x}"


def load_teaching_script() -> list[dict]:
    """用 Node 安全求值 teaching_script.js，避免手写正则解析出错。"""
    code = (
        "const fs = require('fs'), vm = require('vm');"
        "const ctx = { window: {} };"
        "vm.runInNewContext(fs.readFileSync(process.argv[1], 'utf8'), ctx);"
        "process.stdout.write(JSON.stringify(ctx.window.TEACHING_SCRIPT || []));"
    )
    res = subprocess.run(
        ["node", "-e", code, str(SCRIPT_JS)],
        check=True,
        capture_output=True,
        text=True,
    )
    return json.loads(res.stdout)


def load_existing_manifest() -> dict:
    if not MANIFEST_JS.exists():
        return {}
    code = (
        "const fs = require('fs'), vm = require('vm');"
        "const ctx = { window: {} };"
        "vm.runInNewContext(fs.readFileSync(process.argv[1], 'utf8'), ctx);"
        "process.stdout.write(JSON.stringify(ctx.window.TEACHING_AUDIO_MANIFEST || {}));"
    )
    try:
        res = subprocess.run(
            ["node", "-e", code, str(MANIFEST_JS)],
            check=True,
            capture_output=True,
            text=True,
        )
        return json.loads(res.stdout)
    except Exception:
        return {}


async def generate_all(voice: str, rate: str, force: bool) -> None:
    try:
        import edge_tts  # type: ignore
    except ImportError:
        print(
            "错误：未安装 edge-tts。请使用：\n"
            "  uv run --with edge-tts python3 demo/tools/gen_teaching_audio.py",
            file=sys.stderr,
        )
        sys.exit(1)

    steps = load_teaching_script()
    if not steps:
        print("错误：未从 teaching_script.js 读取到任何步骤。", file=sys.stderr)
        sys.exit(1)

    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    prev = load_existing_manifest()
    prev_steps = prev.get("steps", {}) if isinstance(prev, dict) else {}
    same_voice_cfg = prev.get("voice") == voice and prev.get("rate") == rate

    manifest_steps: dict[str, dict[str, str]] = {}
    expected_files: set[str] = set()

    for idx, step in enumerate(steps):
        step_id = str(step.get("id") or f"step_{idx}")
        safe_id = re.sub(r"[^a-zA-Z0-9_-]", "_", step_id)
        title = step.get("title") or ""
        body = "".join(step.get("lines") or [])
        spoken = plain_text(f"{title}。{body}")
        h = fnv1a_32_hex(spoken)

        filename = f"step_{idx}_{safe_id}.mp3"
        rel_src = f"assets/audio/{filename}"
        out_path = AUDIO_DIR / filename
        expected_files.add(filename)

        prev_entry = prev_steps.get(step_id) or {}
        if (
            not force
            and same_voice_cfg
            and prev_entry.get("hash") == h
            and prev_entry.get("src") == rel_src
            and out_path.exists()
            and out_path.stat().st_size > 0
        ):
            print(f"[skip] {filename} (hash={h}, 文案未变)")
        else:
            print(f"[gen ] {filename} (hash={h}, {len(spoken)} 字)...")
            comm = edge_tts.Communicate(spoken, voice=voice, rate=rate)
            await comm.save(str(out_path))
            size_kb = out_path.stat().st_size / 1024
            print(f"       -> {size_kb:.1f} KB")

        manifest_steps[step_id] = {"src": rel_src, "hash": h}

    # 清理不再使用的旧 step_*.mp3
    for p in AUDIO_DIR.glob("step_*.mp3"):
        if p.name not in expected_files:
            p.unlink()
            print(f"[rm  ] 移除过期音频 {p.name}")

    manifest_obj = {
        "voice": voice,
        "rate": rate,
        "steps": manifest_steps,
    }
    manifest_body = (
        "/* 自动生成：请勿手改。修改 demo/assets/teaching_script.js 后运行：\n"
        " *   uv run --with edge-tts python3 demo/tools/gen_teaching_audio.py\n"
        " */\n"
        f"window.TEACHING_AUDIO_MANIFEST = {json.dumps(manifest_obj, ensure_ascii=False, indent=2)};\n"
    )
    MANIFEST_JS.write_text(manifest_body, encoding="utf-8")
    total_kb = sum((AUDIO_DIR / f).stat().st_size for f in expected_files) / 1024
    print(f"\n完成！共 {len(expected_files)} 段音频（合计 {total_kb:.1f} KB），已写入 {MANIFEST_JS.relative_to(ROOT.parent)}")


def main() -> None:
    parser = argparse.ArgumentParser(description="生成分步讲解离线配音 MP3 与哈希清单")
    parser.add_argument("--voice", default=DEFAULT_VOICE, help=f"edge-tts 音色（默认 {DEFAULT_VOICE}）")
    parser.add_argument("--rate", default=DEFAULT_RATE, help=f"语速调整（默认 {DEFAULT_RATE}）")
    parser.add_argument("--force", action="store_true", help="忽略缓存强制重新生成全部音频")
    args = parser.parse_args()
    asyncio.run(generate_all(args.voice, args.rate, args.force))


if __name__ == "__main__":
    main()
