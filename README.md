# 柳职盒子 · 自签 iOS 校园 App（配你自己的 QQ 机器人）

照着抖音上「广外校园盒子」（[1206550948/guangwaixiaoyuanhezi](https://github.com/1206550948/guangwaixiaoyuanhezi)）的思路做的，
但那套是把整个 uni-app 打进 iPhone 壳里，属于"把 H5 装成 App"；这一版按你的实际情况重写了三件事：

1. **原生化程度更高**：课表、通知、HTTP、剪贴板、震动都走 Swift 原生桥，不受浏览器 CORS 限制；
2. **接上你电脑上的 QQ 机器人**（AstrBot + SnowLuma + `C:\apps\QQBot` 那套），App 里点一下就能把提醒推到自己 QQ；
3. **不需要 Mac**：GitHub Actions 用 macOS 机器编译出「未签名 IPA」，你在 Windows 用 Sideloadly 自签装到 iPhone 14 Pro 上。

---

## 一、它是怎么搭起来的

```
┌────────────────────────── iPhone（自签安装） ──────────────────────────┐
│  SwiftUI 壳（LVTCBox）                                                 │
│   ├─ WKWebView 加载 App 包内的 web/（file://），断网也能开              │
│   ├─ NativeBridge：kv 存储 / http / 本地通知 / 打开网页 / 震动 / 剪贴板  │
│   └─ WebSheetView：App 内打开课表 PWA、教务、学习通                     │
│         ▲ JS 通道 window.webkit.messageHandlers.lvtc                    │
│         ▼                                                              │
│  H5 界面（web/index.html + app.js + style.css，无构建步骤）              │
└────────────────────────────────┬──────────────────────────────────────┘
                                 │ 局域网 HTTP（带 X-Bridge-Token）
                    ┌────────────▼─────────────┐
                    │ 电脑：bot_bridge.py :8787 │
                    │  ├─ /today  解析 seed.js  │
                    │  └─ /notify 转发一条消息  │
                    └────────────┬─────────────┘
                                 │ cmd 或 http
                    ┌────────────▼─────────────┐
                    │ 你的 QQ 机器人（AstrBot）  │
                    └──────────────────────────┘
```

关键取舍：

- **H5 不直接发网络请求**。`file://` 页面发 https 会被 CORS 拦，所以统一走 `LVTC.http()` → Swift `URLSession`，还顺便共享 Cookie（以后接教务登录能直接用）。
- **数据存 UserDefaults 而不是 localStorage**。`file://` 下 localStorage 在 WKWebView 里不保证持久，`LVTC.kv` 更稳，重签也不会丢。
- **提醒用本地通知**。自签没有 APNs，远程推送做不了；`UNUserNotificationCenter` 不需要任何证书，App 被划掉也照样响。

---

## 二、目录结构

```
柳职校园盒子/
├── project.yml                     # XcodeGen 工程描述（不提交 .xcodeproj，避免冲突）
├── .github/workflows/
│   └── build-unsigned-ipa.yml      # macOS 上编译未签名 IPA 并上传 artifact
├── LVTCBox/
│   ├── LVTCBoxApp.swift            # App 入口 + 全局路由
│   ├── WebView.swift               # WKWebView 外壳、JS 桥、导航拦截
│   ├── NativeBridge.swift          # 所有原生动作 + KV 存储 + HTTP 客户端
│   ├── NotificationManager.swift   # 本地通知
│   ├── WebSheetView.swift          # App 内网页容器（课表 PWA / 教务）
│   ├── Info.plist                  # 显示名「柳职盒子」、ATS、局域网权限说明
│   ├── Assets.xcassets/            # 图标（1024 单尺寸，Xcode 自动生成其余）
│   └── web/                        # 内嵌 H5（整个目录以 folder 形式打进包）
│       ├── index.html
│       ├── style.css
│       ├── native.js               # 桥的 JS 封装（浏览器里自动降级，方便调样式）
│       └── app.js
├── server/                         # 电脑端
│   ├── bot_bridge.py               # 桥接服务（只用标准库）
│   ├── push_text.py                # 单条推送脚本，cmd 模式直接调它
│   ├── config.example.json
│   └── 启动桥接.bat
└── tools/build_local.sh            # 有 Mac 时本地出 IPA
```

---

## 三、出 IPA（不用 Mac，走 GitHub Actions）

1. 在 GitHub 新建一个仓库（私有公有都行，私有仓库的 macOS 分钟数按 10 倍计费，一次约 3–5 分钟）。
2. 把本目录整个推上去：

```bash
git init
git add .
git commit -m "柳职盒子 v1.0.0"
git branch -M main
git remote add origin https://github.com/<你的账号>/<仓库名>.git
git push -u origin main
```

3. 打开仓库的 **Actions → build-unsigned-ipa → Run workflow**（推送时也会自动跑一次）。
4. 跑完在这次的 Artifact 里下载 `lvtc-box-unsigned-ipa.zip`，解压得到 `LVTCBox-unsigned.ipa`。

> 第一次跑可能要等 `brew install xcodegen` 装完，约 4–6 分钟。
> 打 tag 推送（`git tag v1.0.0 && git push --tags`）会自动发到 Releases，以后下新版更方便。

有 Mac 的话也可以：`brew install xcodegen && bash tools/build_local.sh`。

---

## 四、Windows 上自签装进 iPhone

### 1. 准备

- iPhone 14 Pro（iOS 26.6.1 也可以）、数据线
- 电脑装 **iTunes**（微软商店版）或 **Apple Devices**，保证能识别手机
- 装 **Sideloadly**（sideloadly.io），或者用 **AltStore / SideStore** 做自动续签

### 2. 用 Sideloadly 签

1. 手机连电脑，Sideloadly 左上角选中你的设备；
2. 把 `LVTCBox-unsigned.ipa` 拖进去；
3. Apple ID 填你自己的（免费账号就行），密码栏建议填 **App 专用密码**（Apple ID 官网 → 登录与安全 → App 专用密码），比直接填主密码稳；
4. 点 **Start**，输入密码等它签名安装；
5. 手机上出现「柳职盒子」图标。

### 3. 首次运行必做

1. **开发者模式**：设置 → 隐私与安全性 → 开发者模式 → 打开 → 重启。
2. **信任描述文件**：设置 → 通用 → VPN 与设备管理 → 开发者 App → 信任你的 Apple ID。
3. 允许通知、允许本地网络（第一次打开桥接时会弹）。

### 4. 自签的硬限制（先知道再折腾）

| 项目 | 免费 Apple ID | 付费开发者账号（￥688/年） |
|---|---|---|
| 有效期 | **7 天**，到期打不开，要重签 | 1 年 |
| 同时装的 App | 3 个 | 100 台设备 |
| 远程推送 | ❌ 不支持 | ✅ 需要 APNs |
| 续签 | 每 7 天重跑一次 Sideloadly | 一年一次 |

- **想免手动续签**：在电脑上装 AltServer（AltStore 配套），手机装 AltStore，同一个 Wi-Fi 下会自动后台续签；或 SideStore（需要 WireGuard 的本地 VPN 模式）。
- **重签不会丢数据**，只要 Bundle ID 保持一致、不要先删 App。
- 如果你之前自签过别的 App，注意别撞 Bundle ID：本工程用的是 `com.lvtc.box.selfsign`，Sideloadly 可以手动改。
- 免费账号自签的 App **没有后台刷新和远程推送**，所以"到点提醒"全靠本地通知，这也是本工程用 `UNTimeIntervalNotificationTrigger` 的原因。

---

## 五、把 QQ 机器人接进来（电脑端）

### 1. 启动桥接

```bat
cd 柳职校园盒子\server
copy config.example.json config.json
notepad config.json
```

`config.json` 里至少改两处：

```json
{
  "port": 8787,
  "token": "自己编一个长一点的随机串",
  "send": {
    "mode": "cmd",
    "cmd": { "args": ["python", "C:\\apps\\QQBot\\push_text.py", "{text}"] }
  },
  "timetable": { "seed_url": "https://qpzss17.github.io/kebiao/seed.js" }
}
```

然后双击 `启动桥接.bat`（或者 `python bot_bridge.py`）。它会打印两个地址：

```
[22:30:01] 桥接服务已启动：http://127.0.0.1:8787/health
[22:30:01] 手机端填这个地址：http://192.168.1.23:8787
```

第一次运行 Windows 会弹防火墙提示，**要允许专用网络**，否则手机连不上。

### 2. 两种推送模式，选一种

**A. cmd 模式（最稳，推荐）**

`push_text.py` 默认按 AstrBot 的 HTTP 接口发消息。但它最省事的用法是——把你 `class_reminder.py` 里**已经在用的那段推送代码**复制进 `push_text.py` 的 `send_via_bot()`，因为那套在你机器上本来就是通的：

```python
def send_via_bot(text: str) -> str:
    from class_reminder import push_qq   # ← 换成你脚本里真实的函数名/文件
    push_qq(text)
    return "ok"
```

先验一下能不能发出去：

```bat
python push_text.py --dry-run "只打印不发送"
python push_text.py "测试：柳职盒子接上了"
```

**B. http 模式（不改 Python 代码）**

```json
"send": {
  "mode": "http",
  "default_session": "你的群号或 QQ",
  "http": {
    "url": "http://127.0.0.1:6199/api/v1/im/message",
    "headers": { "Authorization": "Bearer <AstrBot token>" },
    "body_template": { "session": "{session}", "message": "{text}" }
  }
}
```

AstrBot 的接口路径和字段名可能随版本变，按你那边 `class_reminder.py` 里实际请求的 URL 和 JSON 字段改这两行就行，桥接本身不用动。

### 3. App 里填地址

我的 → QQ 机器人桥接：

- 桥接地址：`http://192.168.1.23:8787`（不用写 `http://` 也行，会自动补）
- 访问令牌：和 `config.json` 里的 `token` 一样
- 点「测试连接」，首页那张卡片右上角变绿「在线」就通了

---

## 六、App 里现在能干什么

| 页面 | 功能 |
|---|---|
| 首页 | 日期问候、**今日课程**（桥接 `/today` 解析 `seed.js`，按周次自动过滤）、快捷入口（课表 PWA / 学习通 / 教务 / 学校，可自定义增删）、机器人状态与测试推送 |
| 专注 | 25 / 45 / 60 / 120 分钟静默计时，到点本地通知 + 震动，可选同步推一条到 QQ；今日专注统计 |
| 待办 | 加一条带提醒的待办（10 分钟 / 30 分钟 / 1 小时 / 3 小时 / 10 小时 / 明天 8:00），走本地通知，角标显示未完成数 |
| 我的 | 昵称、课表地址、桥接地址与令牌、通知权限、待触发提醒数、自定义入口、清空数据 |

已验证：`seed.js` 解析出 60 门课、12 节次、本学期第 17 周；本周只有周日两节《军事理论》，周一到周五确实没课，首页会显示"今天没课（第 17 周）"。

---

## 七、二次开发改哪里

| 想做的事 | 改哪 |
|---|---|
| 换配色 / 布局 | `LVTCBox/web/style.css`（`:root` 里改颜色变量） |
| 加首页卡片 / 新页面 | `web/index.html` 加 `<section class="page" id="page-xxx">`，`app.js` 里注册 tab |
| 新增原生能力（蓝牙、相册、扫码…） | `NativeBridge.swift` 的 `switch action` 加一个 case，`web/native.js` 里加对应封装 |
| 改 App 名 / 图标 / 版本号 | `Info.plist` 的 `CFBundleDisplayName`、`Assets.xcassets`、`project.yml` 的 `MARKETING_VERSION` |
| 换学校 / 换课表源 | `server/config.json` 的 `timetable.seed_url`，或者 App「我的」里的课表地址 |
| 加教务登录抓成绩 | 在 `NativeBridge` 里用 `HTTPClient` 保持 Cookie，H5 里跑 RSA 加密（参考广外盒子那套纯 TS 的 RSA 实现） |

改完 H5 不用重新编译？——要。H5 是以 `folder` 形式打进 App 包的，所以每次都得出新 IPA 重签（这也让界面被"固化"，逻辑更可控）。

---

## 八、排错

| 现象 | 原因 / 处理 |
|---|---|
| 打开是白屏 | `web/` 没打进包。看 Actions 日志里"校验产物"那步，确认 `LVTCBox.app/web/index.html` 存在 |
| 点「测试连接」连不上 | 手机电脑不在同一 Wi-Fi；Windows 防火墙拦了 8787；`config.json` 里 `port` 改过但 App 没改 |
| 一直提示"令牌不对" | `token` 前后有空格，或者 `config.json` 没保存（记事本另存为 UTF-8） |
| 通知不弹 | 设置 → 通知 → 柳职盒子 → 允许；App 里「我的 → 申请权限」再点一次 |
| 7 天后打不开 | 自签到期，重跑 Sideloadly 重签，**不要先删 App** |
| 装不上，报 Bundle ID 冲突 | 之前自签过同 ID 的 App，Sideloadly 里改一下 Bundle ID（App 数据会分开） |
| 首页「今日课程」一直空 | 先确认桥接配好；本周第 17 周确实只有周日有课，切到有课的周次再看 |

---

## 九、安全与合规

- `token` 是唯一的门禁，别用 `change-me`，也别把 `config.json` 提交到仓库（`.gitignore` 已经排除）。
- 桥接服务只监听局域网，**不要做公网端口映射**；出门在外要用就上 WireGuard/Tailscale。
- App 只读取你自己的课表数据、只用来给自己推消息，不采集、不上传任何第三方数据。
- 「柳职盒子」是个人自用版本，与学校官方无关，图标和名称别拿去做分发或上架。

---

**参考与致谢**：广外校园盒子 [1206550948/guangwaixiaoyuanhezi](https://github.com/1206550948/guangwaixiaoyuanhezi)（同样用 GitHub Actions 出未签名 IPA 的思路）。
