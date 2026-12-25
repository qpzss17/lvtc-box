import Foundation
import UIKit
import UserNotifications
import WebKit

/// H5 与原生之间唯一的通道。
/// H5 调用：window.LVTC.call("http", {...}).then(...)
/// 原生回来：window.__lvtcResolve(id, ok, jsonString)
final class NativeBridge {
    static let shared = NativeBridge()

    weak var webView: WKWebView?
    weak var router: AppRouter?
    private let http = HTTPClient()

    func handle(action: String, payload: [String: Any], reply: @escaping (Bool, [String: Any]) -> Void) {
        switch action {
        case "kv.get":
            let key = payload["key"] as? String ?? ""
            let value: Any = Store.get(key) ?? NSNull()
            reply(true, ["value": value])

        case "kv.set":
            let key = payload["key"] as? String ?? ""
            Store.set(key, payload["value"])
            reply(true, [:])

        case "kv.remove":
            Store.remove(payload["key"] as? String ?? "")
            reply(true, [:])

        case "kv.all":
            reply(true, ["items": Store.all()])

        case "kv.clear":
            Store.clear()
            reply(true, [:])

        case "http":
            http.send(payload) { result in reply(true, result) }

        case "notify.request":
            NotificationManager.request { granted in reply(true, ["granted": granted]) }

        case "notify.schedule":
            let id = payload["id"] as? String ?? UUID().uuidString
            NotificationManager.schedule(
                id: id,
                title: payload["title"] as? String ?? "提醒",
                body: payload["body"] as? String ?? "",
                seconds: payload["seconds"] as? Double ?? 1,
                sound: payload["sound"] as? Bool ?? true
            )
            reply(true, ["id": id])

        case "notify.cancel":
            NotificationManager.cancel(id: payload["id"] as? String ?? "")
            reply(true, [:])

        case "notify.cancelAll":
            NotificationManager.cancelAll()
            reply(true, [:])

        case "notify.list":
            NotificationManager.list { items in reply(true, ["items": items]) }

        case "notify.setBadge":
            let n = payload["count"] as? Int ?? 0
            if #available(iOS 16.0, *) {
                UNUserNotificationCenter.current().setBadgeCount(max(0, n)) { _ in }
            } else {
                UIApplication.shared.applicationIconBadgeNumber = max(0, n)
            }
            reply(true, [:])

        case "openURL":
            guard let url = URL(string: payload["url"] as? String ?? "") else {
                reply(false, ["error": "url 无效"])
                return
            }
            DispatchQueue.main.async {
                UIApplication.shared.open(url, options: [:]) { ok in
                    reply(ok, ok ? [:] : ["error": "系统没有可打开该链接的 App"])
                }
            }

        case "openWeb":
            guard let url = URL(string: payload["url"] as? String ?? "") else {
                reply(false, ["error": "url 无效"])
                return
            }
            let title = payload["title"] as? String ?? ""
            DispatchQueue.main.async {
                self.router?.webPage = WebPage(url: url, title: title)
                reply(true, [:])
            }

        case "openSafari":
            guard let url = URL(string: payload["url"] as? String ?? "") else {
                reply(false, ["error": "url 无效"])
                return
            }
            DispatchQueue.main.async {
                UIApplication.shared.open(url)
                reply(true, [:])
            }

        case "clipboard.set":
            UIPasteboard.general.string = payload["text"] as? String ?? ""
            reply(true, [:])

        case "clipboard.get":
            reply(true, ["text": UIPasteboard.general.string ?? ""])

        case "device.info":
            let device = UIDevice.current
            reply(true, [
                "model": device.model,
                "name": device.name,
                "system": "\(device.systemName) \(device.systemVersion)",
                "idiom": device.userInterfaceIdiom == .pad ? "pad" : "phone",
                "appVersion": Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "",
                "build": Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? ""
            ])

        case "haptic":
            switch payload["style"] as? String ?? "light" {
            case "success":
                UINotificationFeedbackGenerator().notificationOccurred(.success)
            case "warning":
                UINotificationFeedbackGenerator().notificationOccurred(.warning)
            case "error":
                UINotificationFeedbackGenerator().notificationOccurred(.error)
            case "medium":
                UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            case "heavy":
                UIImpactFeedbackGenerator(style: .heavy).impactOccurred()
            default:
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
            }
            reply(true, [:])

        default:
            reply(false, ["error": "未知动作：\(action)"])
        }
    }
}

// MARK: - 轻量本地存储（H5 用 localStorage 在 file:// 下不稳，统一走 UserDefaults）
enum Store {
    private static let prefix = "lvtc.kv."

    static func get(_ key: String) -> Any? {
        guard !key.isEmpty else { return nil }
        return UserDefaults.standard.object(forKey: prefix + key)
    }

    static func set(_ key: String, _ value: Any?) {
        guard !key.isEmpty else { return }
        guard let cleaned = sanitize(value) else {
            UserDefaults.standard.removeObject(forKey: prefix + key)
            return
        }
        UserDefaults.standard.set(cleaned, forKey: prefix + key)
    }

    /// 把 JS 传过来的对象整理成 plist 能存的类型（去掉 NSNull）
    private static func sanitize(_ value: Any?) -> Any? {
        switch value {
        case .none:
            return nil
        case let value as NSNull:
            _ = value
            return nil
        case let dict as [String: Any]:
            var result: [String: Any] = [:]
            for (key, item) in dict {
                if let cleaned = sanitize(item) { result[key] = cleaned }
            }
            return result
        case let array as [Any]:
            return array.compactMap { sanitize($0) }
        default:
            return value
        }
    }

    static func remove(_ key: String) {
        UserDefaults.standard.removeObject(forKey: prefix + key)
    }

    static func all() -> [String: Any] {
        var result: [String: Any] = [:]
        for (key, value) in UserDefaults.standard.dictionaryRepresentation() where key.hasPrefix(prefix) {
            result[String(key.dropFirst(prefix.count))] = value
        }
        return result
    }

    static func clear() {
        for key in UserDefaults.standard.dictionaryRepresentation().keys where key.hasPrefix(prefix) {
            UserDefaults.standard.removeObject(forKey: key)
        }
    }
}

// MARK: - HTTP（URLSession + 共享 Cookie）
final class HTTPClient {
    private let session: URLSession = {
        let config = URLSessionConfiguration.default
        config.httpCookieStorage = HTTPCookieStorage.shared
        config.httpShouldSetCookies = true
        config.timeoutIntervalForRequest = 20
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.httpAdditionalHeaders = ["Accept-Language": "zh-CN,zh;q=0.9"]
        return URLSession(configuration: config)
    }()

    func send(_ spec: [String: Any], completion: @escaping ([String: Any]) -> Void) {
        guard let urlString = spec["url"] as? String,
              let url = URL(string: urlString) else {
            completion(["ok": false, "error": "url 无效"])
            return
        }

        var request = URLRequest(url: url)
        request.httpMethod = (spec["method"] as? String ?? "GET").uppercased()
        if let headers = spec["headers"] as? [String: String] {
            for (key, value) in headers {
                request.setValue(value, forHTTPHeaderField: key)
            }
        }
        if let body = spec["body"] as? String, request.httpMethod != "GET" {
            request.httpBody = body.data(using: .utf8)
        } else if let base64 = spec["bodyBase64"] as? String, let data = Data(base64Encoded: base64) {
            request.httpBody = data
        }
        if let timeout = spec["timeout"] as? Double, timeout > 0 {
            request.timeoutInterval = timeout
        }

        session.dataTask(with: request) { data, response, error in
            DispatchQueue.main.async {
                if let error = error {
                    completion(["ok": false, "error": error.localizedDescription])
                    return
                }
                let httpResponse = response as? HTTPURLResponse
                var headers: [String: String] = [:]
                httpResponse?.allHeaderFields.forEach { key, value in
                    if let key = key as? String { headers[key] = "\(value)" }
                }
                let text = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
                completion([
                    "ok": true,
                    "status": httpResponse?.statusCode ?? 0,
                    "headers": headers,
                    "body": text,
                    "bytes": data?.count ?? 0,
                    "url": httpResponse?.url?.absoluteString ?? urlString
                ])
            }
        }.resume()
    }
}
