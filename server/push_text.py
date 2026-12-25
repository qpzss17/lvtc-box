#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
推一条纯文本到 QQ（给 bot_bridge.py 的 cmd 模式调用，也可以单独手动测）

用法：
  python push_text.py "测试消息"
  python push_text.py --dry-run "只打印不发送"

⚠️ 第一次用之前先改下面的 SEND 配置：
  最省事的做法是把 C:\\apps\\QQBot\\class_reminder.py 里已经在用的推送函数复制过来，
  粘到 send_via_bot() 里面，把 text 传给它就行 —— 那段代码在你机器上本来就是通的。
"""

import json
import sys
import urllib.request

# ------------------------------------------------------------------ 改这里
SEND = {
    # AstrBot 的 HTTP 接口地址：以你 class_reminder.py 里实际用的为准
    "url": "http://127.0.0.1:6199/api/v1/im/message",
    "token": "",            # 如果 AstrBot 开了鉴权，填在这里
    "session": "",          # 推给哪个群 / 哪个 QQ，按 AstrBot 的 session 写法填
}
# ------------------------------------------------------------------


def send_via_bot(text: str) -> str:
    """返回服务端响应文本；失败时抛出异常"""

    # ==== 想用现成代码的话，把下面整段换成你 class_reminder.py 里的推送函数 ====
    # 例如：
    #   from class_reminder import push_qq
    #   push_qq(text)
    #   return "ok"

    body = json.dumps({"session": SEND["session"], "message": text}, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(SEND["url"], data=body, method="POST")
    request.add_header("Content-Type", "application/json")
    if SEND["token"]:
        request.add_header("Authorization", "Bearer " + SEND["token"])
    with urllib.request.urlopen(request, timeout=20) as resp:
        return resp.read().decode("utf-8", errors="ignore")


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
