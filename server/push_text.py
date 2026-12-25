#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
推一条纯文本到 QQ（给 bot_bridge.py 的 cmd 模式调用，也可以单独手动测）

用法：
  python push_text.py "测试消息"
  python push_text.py --dry-run "只打印不发送"

默认直接复用本机 QQ 机器人现成的 C:\\apps\\QQBot\\qq_push.py
（它读 push_config.json，POST 到 AstrBot 的 /api/v1/im/messages）。
想换别的通道，改下面的 QQ_PUSH 路径，或把 send_via_bot() 换成自己的实现。
"""

import os
import subprocess
import sys

# ------------------------------------------------------------------ 改这里
QQ_PUSH = r"C:\apps\QQBot\qq_push.py"   # 本机 QQ 机器人推送脚本（python qq_push.py "消息" → OK / FAIL）
# ------------------------------------------------------------------


def send_via_bot(text: str) -> str:
    """返回服务端响应文本；失败时抛出异常"""
    if not os.path.exists(QQ_PUSH):
        raise FileNotFoundError(
            "找不到 %s —— 把 QQ_PUSH 改成你本机 QQ 机器人的推送脚本路径" % QQ_PUSH
        )
    proc = subprocess.run(
        [sys.executable, QQ_PUSH, text],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=60,
    )
    out = (proc.stdout or "").strip()
    err = (proc.stderr or "").strip()
    if not out.startswith("OK"):
        raise RuntimeError("qq_push 返回：" + (out or err or "（空）"))
    return out


def main(argv):
    if len(argv) < 2:
        print("用法：python push_text.py [--dry-run] \"消息内容\"")
        return 2
    dry_run = "--dry-run" in argv
    text = " ".join(a for a in argv[1:] if a != "--dry-run").strip()
    if not text:
        print("消息不能为空")
        return 2
    if dry_run:
        print("[dry-run] 本应发送：", text)
        return 0
    try:
        result = send_via_bot(text)
        print("已发送：", result[:200])
        return 0
    except Exception as error:  # noqa: BLE001
        print("发送失败：", error, file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))