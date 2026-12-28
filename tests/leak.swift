// A web view set up like Baton's window (shell/main.swift), off the screen, for tests/native-leak.ts. It reads one line of JavaScript at a time and
// prints what that returns. First line: the process number of this app, which is where WebKit's lost layers lie.
import AppKit
import WebKit

final class Page: NSObject, WKNavigationDelegate, NSApplicationDelegate {
    var win: NSWindow!, web: WKWebView!
    func applicationDidFinishLaunching(_ n: Notification) {
        let box = NSRect(x: 0, y: 0, width: 1470, height: 890)
        win = NSWindow(contentRect: box, styleMask: [.titled, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        let fx = NSVisualEffectView(frame: box), c = WKWebViewConfiguration()
        c.websiteDataStore = .nonPersistent()
        web = WKWebView(frame: box, configuration: c)
        web.setValue(false, forKey: "drawsBackground")
        web.autoresizingMask = [.width, .height]
        web.navigationDelegate = self
        // Otherwise WebKit sees that nobody can see the window, and draws nothing: then nothing can leak either.
        let s = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
        guard web.responds(to: s) else {
            say("this WebKit cannot draw out of sight")
            exit(1)
        }
        typealias Set = @convention(c) (AnyObject, Selector, Bool) -> Void
        unsafeBitCast(web.method(for: s), to: Set.self)(web, s, false)
        win.contentView = fx
        fx.addSubview(web)
        win.setFrameOrigin(NSPoint(x: -9000, y: -9000))
        win.orderFrontRegardless()
        web.load(URLRequest(url: URL(string: CommandLine.arguments[1])!))
    }
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
        say("\(ProcessInfo.processInfo.processIdentifier)")
        next()
    }
    func say(_ s: String) { FileHandle.standardOutput.write(Data((s + "\n").utf8)) }
    func next() {
        DispatchQueue.global().async {
            guard let js = readLine() else { exit(0) }
            DispatchQueue.main.async {
                self.web.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { r in
                    switch r {
                    case .success(let v): self.say("\(v)")
                    case .failure(let e): self.say("js: \((e as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? e.localizedDescription)")
                    }
                    self.next()
                }
            }
        }
    }
}
let app = NSApplication.shared, page = Page()
app.setActivationPolicy(.accessory)
app.delegate = page
app.run()
