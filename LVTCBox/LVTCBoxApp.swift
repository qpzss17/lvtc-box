import SwiftUI

@main
struct LVTCBoxApp: App {
    @StateObject private var router = AppRouter()

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(router)
                .preferredColorScheme(.dark)
        }
    }
}

/// 全局路由：H5 通过原生桥调用 openWeb 时，用它在 App 内打开网页（课表 PWA、教务等）
final class AppRouter: ObservableObject {
    @Published var webPage: WebPage?
}

struct WebPage: Identifiable, Equatable {
    let id = UUID()
    let url: URL
    let title: String
}

struct ContentView: View {
    @EnvironmentObject private var router: AppRouter

    var body: some View {
        ZStack {
            // 深色底铺满整屏（含状态栏 / 底部安全区），避免顶部露出白条
            Color(red: 0.027, green: 0.078, blue: 0.129)
                .ignoresSafeArea()
            // 网页铺满整屏，安全区交给 CSS 的 env(safe-area-inset-*) 处理
            WebView()
                .ignoresSafeArea()
        }
        .sheet(item: $router.webPage) { page in
            WebSheetView(page: page)
        }
    }
}
