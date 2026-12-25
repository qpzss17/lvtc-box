#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
柳职盒子 · QQ 机器人桥接服务（只用 Python 标准库，装好 Python 就能跑）

作用：
  1. 把 App 里的提醒 / 专注结束 / 任意文本，转发给你电脑上已经在跑的 QQ 机器人；
  2. 把课表 PWA 的 seed.js 解析成「今天上什么课」，给 App 首页用。

启动：
  python bot_bridge.py
  然后手机和电脑连同一个 Wi-Fi，在 App「我的」里填 http://<电脑局域网IP>:8787

接口：
  GET  /health        健康检查（不需要令牌）
  POST /notify        {"text": "...", "session": "可选"}   推送一条消息
  GET  /today         今天的课程
  GET  /timetable     整学期课表（解析后的 JSON）

安全：
  除了 /health，其它接口都要带请求头 X-Bridge-Token，值等于 config.json 里的 token。
  这个服务只应该在内网跑，不要做端口映射到公网。
"""

import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CONFIG_PATH = os.path.join(BASE_DIR, "config.json")

DEFAULT_CONFIG = {
    "port": 8787,
    "token": "change-me",
    "allow_origins": "*",
    "send": {"mode": "none"},
    "timetable": {
        "seed_url": "https://qpzss17.github.io/kebiao/seed.js",
        "cache_seconds": 600,
    },
}

_seed_cache = {"at": 0, "data": None}


# ---------------------------------------------------------------- 配置
def load_config():
    config = json.loads(json.dumps(DEFAULT_CONFIG))
    if os.path.exists(CONFIG_PATH):
        with open(CONFIG_PATH, "r", encoding="utf-8") as fp:
            user = json.load(fp)
        for key, value in user.items():
            if isinstance(value, dict) and isinstance(config.get(key), dict):
                config[key].update(value)
            else:
                config[key] = value
    return config


CONFIG = load_config()


def log(*args):
    print(datetime.now().strftime("[%H:%M:%S]"), *args, flush=True)


# ---------------------------------------------------------------- 推送
def _fill(template, values):
    """把 {text} / {session} 之类的占位符递归替换掉"""
    if isinstance(template, dict):
        return {k: _fill(v, values) for k, v in template.items()}
    if isinstance(template, list):
        return [_fill(v, values) for v in template]
    if isinstance(template, str):
        out = template
        for key, value in values.items():
            out = out.replace("{" + key + "}", str(value))
        return out
    return template


def send_text(text, session=None):
    """按 config.json 的 send.mode 发一条消息，返回说明字符串"""
    send = CONFIG.get("send", {})
    mode = (send.get("mode") or "none").lower()
    session = session or send.get("default_session", "")

    if mode == "cmd":
        args = _fill(send.get("cmd", {}).get("args", []), {"text": text, "session": session})
        if not args:
            raise RuntimeError("send.cmd.args 没有配置")
        proc = subprocess.run(args, capture_output=True, text=True, timeout=60)
        if proc.returncode != 0:
            raise RuntimeError((proc.stderr or proc.stdout or "命令执行失败").strip()[:300])
        return "cmd"

    if mode == "http":
        spec = send.get("http", {})
        url = spec.get("url")
        if not url:
            raise RuntimeError("send.http.url 没有配置")
        body = _fill(spec.get("body_template", {"message": "{text}", "session": "{session}"}),
                     {"text": text, "session": session})
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        request = urllib.request.Request(url, data=data, method=spec.get("method", "POST"))
        request.add_header("Content-Type", "application/json")
        for key, value in (spec.get("headers") or {}).items():
            request.add_header(key, str(value))
        with urllib.request.urlopen(request, timeout=20) as resp:
            resp.read()
        return "http"

    raise RuntimeError("还没有配置推送通道：把 config.json 里 send.mode 改成 cmd 或 http")


# ---------------------------------------------------------------- 课表
def fetch_seed(force=False):
    seed_url = CONFIG.get("timetable", {}).get("seed_url")
    cache_seconds = int(CONFIG.get("timetable", {}).get("cache_seconds", 600))
    if not seed_url:
        return ""
    if not force and _seed_cache["data"] and time.time() - _seed_cache["at"] < cache_seconds:
        return _seed_cache["data"]
    request = urllib.request.Request(seed_url, headers={"User-Agent": "Mozilla/5.0 LVTCBox"})
    with urllib.request.urlopen(request, timeout=20) as resp:
        text = resp.read().decode("utf-8", errors="ignore")
    _seed_cache["data"] = text
    _seed_cache["at"] = time.time()
    return text


COURSE_RE = re.compile(r"\{[^{}]*?name\s*:[^{}]*?\}", re.S)


def _field(block, name, quoted=True):
    if quoted:
        match = re.search(name + r"\s*:\s*'([^']*)'", block) or re.search(name + r'\s*:\s*"([^"]*)"', block)
        return match.group(1) if match else ""
    match = re.search(name + r"\s*:\s*(-?\d+)", block)
    return int(match.group(1)) if match else 0


def parse_seed(text):
    semester = {"name": "", "start": "", "weeks": 20, "days": 7, "periods": []}

    match = re.search(r"semester\s*:\s*\{(.*?)\n\s*\}", text, re.S)
    semester_block = match.group(1) if match else text

    for key in ("name", "start"):
        value = _field(semester_block, key)
        if value:
            semester[key] = value
    weeks = _field(semester_block, "weeks", quoted=False)
    if weeks:
        semester["weeks"] = weeks
    days = _field(semester_block, "days", quoted=False)
    if days:
        semester["days"] = days

    periods_match = re.search(r"periods\s*:\s*\[(.*?)\]", text, re.S)
    if periods_match:
        semester["periods"] = re.findall(r"['\"]([^'\"]+)['\"]", periods_match.group(1))

    courses = []
    for block in COURSE_RE.findall(text):
        course = {
            "name": _field(block, "name"),
            "teacher": _field(block, "teacher"),
            "loc": _field(block, "loc"),
            "day": _field(block, "day", quoted=False),
            "start": _field(block, "start", quoted=False),
            "end": _field(block, "end", quoted=False),
            "wl": _field(block, "wl"),
            "color": _field(block, "color"),
        }
        if course["name"] and course["day"]:
            courses.append(course)
    return {"semester": semester, "courses": courses}


def week_list(wl):
    """'4,15' 或 '7-14' → 周次集合"""
    weeks = set()
    for part in re.split(r"[,，]", wl or ""):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            try:
                start, end = part.split("-", 1)
                weeks.update(range(int(start), int(end) + 1))
            except ValueError:
                continue
        else:
            try:
                weeks.add(int(part))
            except ValueError:
                continue
    return weeks


def current_week(semester, today=None):
    start = semester.get("start")
    if not start:
        return 0
    try:
        start_date = datetime.strptime(start, "%Y-%m-%d").date()
    except ValueError:
        return 0
    today = today or date.today()
    days = (today - start_date).days
    if days < 0:
        return 0
    return days // 7 + 1


def today_courses():
    text = fetch_seed()
    if not text:
        return {"ok": True, "date": date.today().isoformat(), "week": 0, "items": [],
                "note": "没有配置 seed_url"}
    parsed = parse_seed(text)
    semester = parsed["semester"]
    week = current_week(semester)
    weekday = date.today().isoweekday()
    periods = semester.get("periods") or []

    items = []
    for course in parsed["courses"]:
        if course["day"] != weekday:
            continue
        weeks = week_list(course["wl"])
        if weeks and week and week not in weeks:
            continue
        start_index = max(1, course["start"]) - 1
        end_index = max(1, course["end"]) - 1
        start_time = periods[start_index].split("-")[0] if start_index < len(periods) else ""
        end_time = periods[end_index].split("-")[-1] if end_index < len(periods) else ""
        items.append({
            "name": course["name"],
            "teacher": course["teacher"],
            "room": course["loc"],
            "start": start_time,
            "end": end_time,
            "periods": f"{course['start']}-{course['end']}",
            "color": course["color"],
        })
    items.sort(key=lambda item: item["start"] or "99:99")
    return {
        "ok": True,
        "date": date.today().isoformat(),
        "week": week,
        "semester": semester.get("name", ""),
        "items": items,
    }


# ---------------------------------------------------------------- HTTP
class Handler(BaseHTTPRequestHandler):
    server_version = "LVTCBridge/1.0"

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", CONFIG.get("allow_origins", "*"))
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Bridge-Token")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

    def _json(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def _authorized(self):
        token = str(CONFIG.get("token") or "")
        if not token or token == "change-me":
            return True
        return self.headers.get("X-Bridge-Token", "") == token

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        path = self.path.split("?")[0]

        try:
            if path == "/health":
                mode = (CONFIG.get("send", {}).get("mode") or "none").lower()
                self._json(200, {
                    "ok": True,
                    "service": "lvtc-box-bridge",
                    "send_mode": mode,
                    "time": datetime.now().isoformat(timespec="seconds"),
                })
                return

            if not self._authorized():
                self._json(401, {"ok": False, "error": "令牌不对"})
                return

            if path == "/today":
                self._json(200, today_courses())
                return

            if path == "/timetable":
                text = fetch_seed(force=True)
                self._json(200, {"ok": True, "seed_url": CONFIG.get("timetable", {}).get("seed_url", ""),
                                 "parsed": parse_seed(text)})
                return

            self._json(404, {"ok": False, "error": "没有这个接口"})
        except Exception as error:  # noqa: BLE001
            self._json(500, {"ok": False, "error": str(error)})

    def do_POST(self):
        path = self.path.split("?")[0]
        if not self._authorized():
            self._json(401, {"ok": False, "error": "令牌不对"})
            return
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b"{}"
        try:
            payload = json.loads(raw.decode("utf-8") or "{}")
        except json.JSONDecodeError:
            self._json(400, {"ok": False, "error": "请求体不是合法 JSON"})
            return

        if path == "/notify":
            text = (payload.get("text") or "").strip()
            if not text:
                self._json(400, {"ok": False, "error": "text 不能为空"})
                return
            try:
                mode = send_text(text, payload.get("session"))
                log("已推送：", text[:60])
                self._json(200, {"ok": True, "mode": mode})
            except Exception as error:  # noqa: BLE001
                log("推送失败：", error)
                self._json(502, {"ok": False, "error": str(error)})
            return

        self._json(404, {"ok": False, "error": "没有这个接口"})

    def log_message(self, fmt, *args):  # 安静一点，只留自己的日志
        return


def lan_ips():
    ips = []
    try:
        import socket
        host = socket.gethostname()
        for info in socket.getaddrinfo(host, None):
            ip = info[4][0]
            if ip.count(".") == 3 and not ip.startswith("127.") and ip not in ips:
                ips.append(ip)
    except Exception:  # noqa: BLE001
        pass
    return ips


def main():
    global CONFIG
    CONFIG = load_config()
    port = int(CONFIG.get("port", 8787))
    if not os.path.exists(CONFIG_PATH):
        log("没有找到 config.json，用的是默认配置（推送通道未启用）。")
        log("把 config.example.json 复制成 config.json 再改就行。")

    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    log(f"桥接服务已启动：http://127.0.0.1:{port}/health")
    for ip in lan_ips():
        log(f"手机端填这个地址：http://{ip}:{port}")
    log("按 Ctrl+C 停止。")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log("已停止")


if __name__ == "__main__":
    sys.exit(main())
