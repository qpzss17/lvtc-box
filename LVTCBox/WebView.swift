import SwiftUI
import UIKit
import WebKit

/// 承载内嵌 H5 的 WKWebView 外壳。
/// H5 放在 App 包内的 web/ 目录，用 file:// 加载，因此不依赖任何服务器；
/// 需要联网时统一走原生桥的 http 动作（URLSession + 共享 Cookie），不受 CORS 限制。
struct WebView: UIViewRepresentable {
    @EnvironmentObject private var router: AppRouter

    func makeCoordinator() -> Coordinator {
        Coordinator(router: router)
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .default()

        let controller = WKUserContentController()
        controller.add(context.coordinator, name: "lvtc")
        config.userContentController = controller

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 0.039, green: 0.098, blue: 0.157, alpha: 1)
        webView.scrollView.backgroundColor = webView.backgroundColor
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.allowsBackForwardNavigationGestures = false
        if #available(iOS 16.4, *) {
            webView.isInspectable = true
        }

        context.coordinator.webView = webView
        NativeBridge.shared.webView = webView
        NativeBridge.shared.router = router

        guard let index = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "web") else {
            let html = """
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <body style="background:#0a1928;color:#fff;font-family:-apple-system;padding:40px 24px">
            <h2>web/index.html 没有被打进 App</h2>
            <p style="opacity:.7">请确认 project.yml 里 LVTCBox/web 是以 folder 形式加入的。</p>
            </body>
            """
            webView.loadHTMLString(html, baseURL: nil)
            return webView
        }
        webView.loadFileURL(index, allowingReadAccessTo: index.deletingLastPathComponent())
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
        weak var webView: WKWebView?
        private let router: AppRouter

        init(router: AppRouter) {
            self.router = router
        }

        // MARK: - JS -> Native
        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any],
                  let id = body["id"] as? String,
                  let action = body["action"] as? String else { return }
            let payload = body["payload"] as? [String: Any] ?? [:]
            NativeBridge.shared.handle(action: action, payload: payload) { [weak self] ok, data in
                self?.resolve(id: id, ok: ok, data: data)
            }
        }

        // MARK: - Native -> JS
        private func resolve(id: String, ok: Bool, data: [String: Any]) {
            guard let webView = webView ?? NativeBridge.shared.webView else { return }
            let json: String
            if let jsonData = try? JSONSerialization.data(withJSONObject: data),
               let text = String(data: jsonData, encoding: .utf8) {
                json = text
            } else {
                json = "{}"
            }
            let js = "window.__lvtcResolve(\(JSONSafe.string(id)), \(ok ? "true" : "false"), \(JSONSafe.string(json)));"
            DispatchQueue.main.async {
                webView.evaluateJavaScript(js, completionHandler: nil)
            }
        }

        // MARK: - Navigation
        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = navigationAction.request.url else {
                decisionHandler(.allow)
                return
            }
            if url.isFileURL || url.scheme == "about" {
                decisionHandler(.allow)
                return
            }
            // H5 里的普通外链交给系统浏览器，避免把外壳页面导航走
            if navigationAction.navigationType == .linkActivated || navigationAction.targetFrame == nil {
                UIApplication.shared.open(url)
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
        }

        func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "好", style: .default) { _ in completionHandler() })
            topViewController()?.present(alert, animated: true)
        }

        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(false) })
            alert.addAction(UIAlertAction(title: "确定", style: .default) { _ in completionHandler(true) })
            topViewController()?.present(alert, animated: true)
        }

        private func topViewController() -> UIViewController? {
            let scene = UIApplication.shared.connectedScenes
                .compactMap { $0 as? UIWindowScene }
                .first { $0.activationState == .foregroundActive }
            var top = scene?.windows.first { $0.isKeyWindow }?.rootViewController
            while let presented = top?.presentedViewController { top = presented }
            return top
        }
    }
}

enum JSONSafe {
    /// 把任意字符串变成可安全嵌入 JS 的字面量
    static func string(_ value: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [value]),
              let text = String(data: data, encoding: .utf8),
              text.count >= 2 else {
            return "\"\""
        }
        return String(text.dropFirst().dropLast())
    }
}
