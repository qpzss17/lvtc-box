import Foundation
import UserNotifications
import UIKit

/// 本地通知：不依赖 Apple 开发者证书和 APNs，自签安装也能用。
/// 专注计时、待办提醒都靠它。
enum NotificationManager {
    static func request(completion: @escaping (Bool) -> Void) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            DispatchQueue.main.async { completion(granted) }
        }
    }

    static func schedule(id: String, title: String, body: String, seconds: TimeInterval, sound: Bool) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = sound ? .default : nil
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, seconds), repeats: false)
        let request = UNNotificationRequest(identifier: id, content: content, trigger: trigger)
        UNUserNotificationCenter.current().add(request, withCompletionHandler: nil)
    }

    static func cancel(id: String) {
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [id])
    }

    static func cancelAll() {
        UNUserNotificationCenter.current().removeAllPendingNotificationRequests()
    }

    static func list(completion: @escaping ([[String: Any]]) -> Void) {
        UNUserNotificationCenter.current().getPendingNotificationRequests { requests in
            let items: [[String: Any]] = requests.map { request in
                var item: [String: Any] = [
                    "id": request.identifier,
                    "title": request.content.title,
                    "body": request.content.body
                ]
                if let trigger = request.trigger as? UNTimeIntervalNotificationTrigger {
                    item["seconds"] = trigger.timeInterval
                    item["next"] = trigger.nextTriggerDate()?.timeIntervalSince1970 ?? 0
                }
                return item
            }
            DispatchQueue.main.async { completion(items) }
        }
    }
}
