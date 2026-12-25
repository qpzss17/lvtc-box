import SwiftUI

@main
struct LVTCBoxApp: App {
    @StateObject private var router = AppRouter()

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(router)
                .preferredColorScheme(.light)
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
        WebView()
            .ignoresSafeArea(.container, edges: .bottom)
            .sheet(item: $router.webPage) { page in
                WebSheetView(page: page)
            }
    }
}
