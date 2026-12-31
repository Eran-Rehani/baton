// Baton's native shell: one window around the local or remote interface, plus what only a Mac app can do
// (menus, Dock badge, notifications, global shortcut, folder panels, focusing a Terminal tab, remote file open & OAuth relay).
import AppKit
import Carbon.HIToolbox
import CryptoKit
import Network
import Security
import ServiceManagement
import UserNotifications
import WebKit

struct CoreInfo {
    let port: Int
    let token: String
    let pid: Int32
    let version: String
}

struct RemoteHost: Codable, Equatable {
    var url: String
    var name: String
    var deviceId: String
}

/// Which Mac holds Baton's sessions. The core reads this file too (core/standby.ts): while another Mac leads, the one here only helps out.
struct ClientConfig: Codable {
    var remote: RemoteHost?
    /// The owner wants to work on this Mac for now, although the other one can be reached.
    var preferLocal = false
    /// The other Mac has removed this one. It has to be paired again.
    var revoked: Bool?
    /// When it was paired, in milliseconds. What was planned here before that is done by the other Mac.
    var since: Double?

    static let file = Core.data.appendingPathComponent("client.json")
    static func load() -> ClientConfig {
        guard let d = try? Data(contentsOf: file), let c = try? JSONDecoder().decode(ClientConfig.self, from: d) else { return ClientConfig() }
        return c
    }
    func save() {
        try? FileManager.default.createDirectory(at: Core.data, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        if let d = try? JSONEncoder().encode(self) {
            try? d.write(to: Self.file, options: .atomic)
            chmod(Self.file.path, 0o600)
        }
    }
}

/// The secret of the pairing, in the keychain and nowhere else. Tests have their own data folder and keep it there.
enum RemoteSecret {
    private static let service = "Baton remote"
    private static var testFile: URL? {
        if let p = ProcessInfo.processInfo.environment["BATON_REMOTE_SECRET_FILE"] { return URL(fileURLWithPath: p) }
        if ProcessInfo.processInfo.environment["BATON_DATA"] != nil { return Core.data.appendingPathComponent(".test-remote-secrets.json") }
        return nil
    }
    private static func readTestMap(_ f: URL) -> [String: String] {
        guard let d = try? Data(contentsOf: f), let m = try? JSONDecoder().decode([String: String].self, from: d) else { return [:] }
        return m
    }
    static func get(_ account: String) -> String? {
        if let f = testFile { return readTestMap(f)[account] }
        let q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess, let d = item as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }
    static func set(_ account: String, _ secret: String) -> Bool {
        if let f = testFile {
            var m = readTestMap(f)
            m[account] = secret
            try? FileManager.default.createDirectory(at: f.deletingLastPathComponent(), withIntermediateDirectories: true)
            guard let d = try? JSONEncoder().encode(m), (try? d.write(to: f, options: .atomic)) != nil else { return false }
            chmod(f.path, 0o600)
            return true
        }
        delete(account)
        let q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock,
            kSecValueData as String: Data(secret.utf8),
        ]
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }
    static func delete(_ account: String) {
        if let f = testFile {
            var m = readTestMap(f)
            m.removeValue(forKey: account)
            if let d = try? JSONEncoder().encode(m) { try? d.write(to: f, options: .atomic) }
            return
        }
        let q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(q as CFDictionary)
    }
}

enum Target {
    case local(CoreInfo)
    case remote(RemoteHost, secret: String)

    var isRemote: Bool {
        if case .remote = self { return true }
        return false
    }
    var pageURL: URL {
        switch self {
        case .local(let c): return URL(string: "http://127.0.0.1:\(c.port)/?t=\(c.token)")!
        case .remote(let h, _): return URL(string: h.url + "/")!
        }
    }
    var baseURL: URL {
        switch self {
        case .local(let c): return URL(string: "http://127.0.0.1:\(c.port)")!
        case .remote(let h, _): return URL(string: h.url)!
        }
    }
    var wsURL: URL {
        switch self {
        case .local(let c): return URL(string: "ws://127.0.0.1:\(c.port)/ws")!
        case .remote(let h, _):
            let s = h.url.hasPrefix("https://") ? "wss://" + h.url.dropFirst(8) : "ws://" + h.url.dropFirst(7)
            return URL(string: s + "/ws")!
        }
    }
    func allowsOrigin(host: String, port: Int?) -> Bool {
        switch self {
        case .local(let c): return host == "127.0.0.1" && (port == nil || port == 0 || port == c.port)
        case .remote(let h, _):
            guard let u = URL(string: h.url), let expected = u.host else { return false }
            let wantPort = u.port ?? (u.scheme == "https" ? 443 : 80)
            let gotPort = (port == nil || port == 0) ? wantPort : port!
            return host.lowercased() == expected.lowercased() && gotPort == wantPort
        }
    }
    func authHeaders() -> [String: String] {
        switch self {
        case .local(let c): return ["x-baton-token": c.token]
        case .remote(let h, let secret): return ["x-baton-device": secret, "Origin": h.url]
        }
    }
}

enum RemoteProbe {
    case ok(host: String, run: String)
    case revoked
    case unreachable
}

/// Only for the native test: the certificate of its pretend Mac mini, by its SHA-256. Never anything else, and never without a self-test.
private let testCertificate: String? =
    ProcessInfo.processInfo.environment["BATON_SELFTEST"] != nil ? ProcessInfo.processInfo.environment["BATON_TEST_CERT"] : nil
func trusted(_ c: URLAuthenticationChallenge) -> URLCredential? {
    guard let want = testCertificate, let trust = c.protectionSpace.serverTrust,
        let leaf = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first
    else { return nil }
    let got = SHA256.hash(data: SecCertificateCopyData(leaf) as Data).map { String(format: "%02x", $0) }.joined()
    return got == want ? URLCredential(trust: trust) : nil
}
final class Trust: NSObject, URLSessionDelegate {
    func urlSession(
        _ s: URLSession, didReceive c: URLAuthenticationChallenge,
        completionHandler done: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
        if let t = trusted(c) { done(.useCredential, t) } else { done(.performDefaultHandling, nil) }
    }
}
private let ephemeralSession: URLSession = {
    let cfg = URLSessionConfiguration.ephemeral
    cfg.httpShouldSetCookies = false
    cfg.httpCookieAcceptPolicy = .never
    return URLSession(configuration: cfg, delegate: Trust(), delegateQueue: nil)
}()

/// Asks the other Mac whether it is there and still knows this one. Only its clear word counts as "removed": a door that is closed for a moment,
/// a network that asks for a login first, or a core that is starting are all "not reachable now".
func probeRemote(_ host: RemoteHost, secret: String, timeout: TimeInterval = 3.5) async -> RemoteProbe {
    guard let u = URL(string: host.url + "/me") else { return .unreachable }
    var r = URLRequest(url: u, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
    r.setValue(secret, forHTTPHeaderField: "x-baton-device")
    guard let (data, res) = try? await ephemeralSession.data(for: r), (res as? HTTPURLResponse)?.statusCode == 200,
        let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else { return .unreachable }
    if j["gone"] as? Bool == true { return .revoked }
    guard (j["scope"] as? String) == "mac" else { return .unreachable }
    return .ok(host: (j["host"] as? String) ?? host.name, run: (j["run"] as? String) ?? "")
}

// MARK: - One-shot localhost OAuth callback relay (for signing into connected accounts from a remote MacBook)
final class OAuthRelay: @unchecked Sendable {
    private var listener: NWListener?
    private let queue = DispatchQueue(label: "io.github.muzzybear54.baton.oauth")
    private var onCallback: ((String) async -> (title: String, text: String, open: Bool))?
    private var finished = false
    private var startCont: CheckedContinuation<UInt16?, Never>?

    func start(onCallback: @escaping (String) async -> (title: String, text: String, open: Bool)) async -> UInt16? {
        cancel()
        self.onCallback = onCallback
        self.finished = false
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = NWEndpoint.hostPort(host: .ipv4(.loopback), port: .any)
        guard let l = try? NWListener(using: params) else { return nil }
        listener = l
        l.newConnectionHandler = { [weak self] conn in self?.handle(conn) }
        return await withCheckedContinuation { k in
            self.startCont = k
            l.stateUpdateHandler = { [weak self] st in
                guard let self else { return }
                switch st {
                case .ready:
                    if let c = self.startCont {
                        self.startCont = nil
                        c.resume(returning: l.port?.rawValue)
                    }
                case .failed, .cancelled:
                    if let c = self.startCont {
                        self.startCont = nil
                        c.resume(returning: nil)
                    }
                    self.listener = nil
                default: break
                }
            }
            l.start(queue: queue)
            queue.asyncAfter(deadline: .now() + 600) { [weak self] in self?.cancel() }
        }
    }
    func cancel() {
        finished = true
        if let c = startCont {
            startCont = nil
            c.resume(returning: nil)
        }
        listener?.cancel()
        listener = nil
        onCallback = nil
    }
    private func handle(_ conn: NWConnection) {
        conn.start(queue: queue)
        conn.receive(minimumIncompleteLength: 1, maximumLength: 16384) { [weak self] data, _, _, _ in
            guard let self, let data, let req = String(data: data, encoding: .utf8) else {
                conn.cancel()
                return
            }
            let first = req.split(separator: "\r\n", maxSplits: 1).first.map(String.init) ?? ""
            let parts = first.split(separator: " ")
            guard parts.count >= 2, parts[0] == "GET", parts[1].hasPrefix("/callback") else {
                self.sendHTTP(conn, status: "404 Not Found", body: "")
                return
            }
            let target = String(parts[1])
            let query = target.split(separator: "?", maxSplits: 1).dropFirst().first.map(String.init) ?? ""
            guard !self.finished, let cb = self.onCallback else {
                self.sendPage(conn, title: "This sign-in is no longer open", text: "Start again in Baton.")
                return
            }
            // The core decides by the secret word in the answer. Until the right one came, the page of the service may still answer.
            Task {
                let r = await cb(query)
                self.sendPage(conn, title: r.title, text: r.text)
                if !r.open { self.queue.asyncAfter(deadline: .now() + 0.5) { self.cancel() } }
            }
        }
    }
    private func sendPage(_ conn: NWConnection, title: String, text: String) {
        let esc: (String) -> String = {
            $0.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
        }
        let html =
            "<!doctype html><meta charset=\"utf-8\"><title>Baton</title><meta name=\"viewport\" content=\"width=device-width\"><style>body{font:16px/1.5 -apple-system,sans-serif;display:grid;place-content:center;height:90vh;text-align:center;color:#1c1c1e;background:#fff}b{font-size:20px}p{color:#6e6e73;margin:.4em}@media(prefers-color-scheme:dark){body{color:#f2f2f7;background:#1c1c1e}p{color:#98989d}}</style><b>\(esc(title))</b><p>\(esc(text))</p>"
        sendHTTP(conn, status: "200 OK", body: html)
    }
    private func sendHTTP(_ conn: NWConnection, status: String, body: String) {
        let bodyData = Data(body.utf8)
        let hdr =
            "HTTP/1.1 \(status)\r\nContent-Type: text/html; charset=utf-8\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Length: \(bodyData.count)\r\nConnection: close\r\n\r\n"
        var out = Data(hdr.utf8)
        out.append(bodyData)
        conn.send(content: out, completion: .contentProcessed { _ in conn.cancel() })
    }
}

/// BATON_SELFTEST=drive:<folder>: a test leads the app (`drive` below). The window stays off the screen, and what would open is written down.
private let driven: URL? = ProcessInfo.processInfo.environment["BATON_SELFTEST"].flatMap {
    $0.hasPrefix("drive:") ? URL(fileURLWithPath: String($0.dropFirst(6))) : nil
}
/// Any test runs this app. UserDefaults knows nothing of its own home folder either, so nothing is written there then.
private let tested = ProcessInfo.processInfo.environment["BATON_SELFTEST"] != nil
/// macOS names the real home folder even to a test that has one of its own.
private let homeFolder =
    driven == nil
    ? FileManager.default.homeDirectoryForCurrentUser : URL(fileURLWithPath: ProcessInfo.processInfo.environment["HOME"] ?? NSTemporaryDirectory())
private func note(_ what: String) {
    guard let f = driven?.appendingPathComponent("opened.log") else { return }
    let had = (try? String(contentsOf: f, encoding: .utf8)) ?? ""
    try? (had + what + "\n").write(to: f, atomically: true, encoding: .utf8)
}
private func openHere(_ u: URL) { driven == nil ? _ = NSWorkspace.shared.open(u) : note("open \(u.absoluteString)") }
private func revealHere(_ u: URL) { driven == nil ? NSWorkspace.shared.activateFileViewerSelecting([u]) : note("reveal \(u.path)") }

// MARK: - Core process
final class Core {
    static let data =
        ProcessInfo.processInfo.environment["BATON_DATA"].map { URL(fileURLWithPath: $0) }
        ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Baton")
    static func info() -> CoreInfo? {
        guard let d = try? Data(contentsOf: data.appendingPathComponent("core.json")),
            let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
            let port = j["port"] as? Int, let token = j["token"] as? String, let pid = j["pid"] as? Int32,
            kill(pid, 0) == 0 || errno == EPERM
        else { return nil }
        return CoreInfo(port: port, token: token, pid: pid, version: j["version"] as? String ?? "")
    }
    static func answers(_ c: CoreInfo) async -> Bool {
        var r = URLRequest(url: URL(string: "http://127.0.0.1:\(c.port)/index.html")!, timeoutInterval: 1.5)
        r.setValue(c.token, forHTTPHeaderField: "x-baton-token")
        guard let (_, res) = try? await URLSession.shared.data(for: r) else { return false }
        return (res as? HTTPURLResponse)?.statusCode == 200
    }
    /// Own session (setsid): agents keep working when the app quits, and launchd does not reap them with it.
    static func spawn() {
        guard let exe = Bundle.main.url(forAuxiliaryExecutable: "baton-core")?.path else { return }
        var attr: posix_spawnattr_t?
        posix_spawnattr_init(&attr)
        posix_spawnattr_setflags(&attr, Int16(POSIX_SPAWN_SETSID | POSIX_SPAWN_SETSIGMASK | POSIX_SPAWN_SETSIGDEF))
        // Dispatch threads block signals. Without a clean mask the core, its agents and their commands would never see SIGTERM.
        var none = sigset_t()
        var all = sigset_t()
        sigemptyset(&none)
        sigfillset(&all)
        posix_spawnattr_setsigmask(&attr, &none)
        posix_spawnattr_setsigdefault(&attr, &all)
        var fa: posix_spawn_file_actions_t?
        posix_spawn_file_actions_init(&fa)
        for fd in [Int32(0), 1, 2] { posix_spawn_file_actions_addopen(&fa, fd, "/dev/null", fd == 0 ? O_RDONLY : O_WRONLY, 0) }
        var pid: pid_t = 0
        let args: [UnsafeMutablePointer<CChar>?] = [strdup(exe), nil]
        _ = chdir(NSHomeDirectory())
        posix_spawn(&pid, exe, &fa, &attr, args, environ)
        posix_spawnattr_destroy(&attr)
        posix_spawn_file_actions_destroy(&fa)
        args.forEach { free($0) }
    }
    static func ready() async -> CoreInfo? {
        let mine = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
        if let c = info(), await answers(c) {
            if mine == nil || c.version == mine { return c }
            if await idle(c) {
                kill(c.pid, SIGTERM)
                try? await Task.sleep(nanoseconds: 1_500_000_000)
            } else {
                return c
            }
        }  // an older core with working agents is kept until they are done
        spawn()
        for _ in 0..<100 {
            try? await Task.sleep(nanoseconds: 100_000_000)
            if let c = info(), await answers(c) { return c }
        }
        return nil
    }
    static func idle(_ c: CoreInfo) async -> Bool {
        let l = Link()
        l.open(.local(c)) { _ in }
        let s = await l.call("status")
        l.close()
        return ((s?["working"] as? [Any])?.isEmpty ?? true)
    }
}

// MARK: - Direct line to the core, independent of the web view
final class Link: NSObject {
    private var task: URLSessionWebSocketTask?, n = 0, waits: [Int: (Any?) -> Void] = [:], on: (([String: Any]) -> Void)?
    private(set) var up = false
    var lost: (() -> Void)?
    func open(_ target: Target, _ f: @escaping ([String: Any]) -> Void) {
        close()
        on = f
        var r = URLRequest(url: target.wsURL)
        for (k, v) in target.authHeaders() { r.setValue(v, forHTTPHeaderField: k) }
        let t = ephemeralSession.webSocketTask(with: r)
        t.maximumMessageSize = 64 << 20
        task = t
        t.resume()
        up = true
        send(["m": "hello", "p": ["kind": "shell"]])
        receive(t)
    }
    private func send(_ o: [String: Any]) {
        if let d = try? JSONSerialization.data(withJSONObject: o), let s = String(data: d, encoding: .utf8) {
            task?.send(.string(s)) { _ in }
        }
    }
    private func receive(_ t: URLSessionWebSocketTask) {
        t.receive { [weak self] r in
            DispatchQueue.main.async {
                guard let self, t === self.task else { return }
                switch r {
                case .failure:
                    self.up = false
                    self.task = nil
                    self.waits.values.forEach { $0(nil) }
                    self.waits = [:]
                    self.lost?()
                case .success(let m):
                    if case .string(let s) = m, let j = try? JSONSerialization.jsonObject(with: Data(s.utf8)) as? [String: Any] {
                        if j["t"] != nil { self.on?(j) } else if let id = j["id"] as? Int { self.waits.removeValue(forKey: id)?(j["r"]) }
                    }
                    self.receive(t)
                }
            }
        }
    }
    func call(_ m: String, _ p: [String: Any] = [:], timeout: TimeInterval = 5) async -> [String: Any]? {
        await ask(m, p, timeout: timeout) as? [String: Any]
    }
    /// The answer whatever it is. Nil: none, or an error.
    func ask(_ m: String, _ p: [String: Any] = [:], timeout: TimeInterval = 5) async -> Any? {
        await withCheckedContinuation { k in
            DispatchQueue.main.async {
                self.n += 1
                let id = self.n
                var done = false
                self.waits[id] = { v in
                    if !done {
                        done = true
                        k.resume(returning: v is NSNull ? nil : v)
                    }
                }
                self.send(["id": id, "m": m, "p": p])
                DispatchQueue.main.asyncAfter(deadline: .now() + timeout) { self.waits.removeValue(forKey: id)?(nil) }
            }
        }
    }
    /// The connection is dead although nobody has said so, as after sleep.
    func drop() {
        guard up else { return }
        close()
        lost?()
    }
    func close() {
        let t = task
        task = nil
        up = false
        waits.values.forEach { $0(nil) }
        waits = [:]
        t?.cancel(with: .goingAway, reason: nil)
    }
}

// MARK: - Window
final class Window: NSWindow {
    override var canBecomeKey: Bool { true }
    /// Places the traffic lights over the rail, 72 points wide, in the middle of the 52-point header.
    func placeButtons() {
        guard !styleMask.contains(.fullScreen), let c = standardWindowButton(.closeButton),
            let m = standardWindowButton(.miniaturizeButton), let z = standardWindowButton(.zoomButton), let box = c.superview?.superview
        else { return }
        let h = c.frame.height + 29
        var r = box.frame
        r.size.height = h
        r.origin.y = frame.height - h
        box.frame = r
        let gap = m.frame.minX - c.frame.minX
        for (i, b) in [c, m, z].enumerated() { b.setFrameOrigin(NSPoint(x: 10 + CGFloat(i) * gap, y: b.frame.minY)) }
    }
    override func layoutIfNeeded() {
        super.layoutIfNeeded()
        placeButtons()
    }
}

final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate,
    UNUserNotificationCenterDelegate, NSMenuItemValidation
{
    var window: Window!, web: WKWebView!, link = Link(), target: Target?, core: CoreInfo?, cfg = ClientConfig.load(),
        queued: [(String, Any?)] = [], loaded = false, quitting = false, hot: EventHotKeyRef?, hotStatus: OSStatus = -1,
        /// The second shortcut, for the field above every other app.
        hotQuick: EventHotKeyRef?, hotQuickStatus: OSStatus = -1,
        /// What the menu bar and the Dock show, and how many needed the owner when that was asked for last.
        glance = GlanceModel(), quick = Quick(), asked = -1, asking = false,
        /// How long the host is waited for before Baton works on this Mac. Shorter in the native test.
        patience = Double(ProcessInfo.processInfo.environment["BATON_PATIENCE"] ?? "") ?? 8,
        /// How often this Mac looks for the host while it works alone.
        probeEvery = Double(ProcessInfo.processInfo.environment["BATON_PROBE"] ?? "") ?? 15,
        dragged = 0, restarts = 0, net: NWPathMonitor?, netOnline: Bool?, pendingWakeAt: Date?,
        hostOnline = false, presenceTimer: Timer?, hostProbeTimer: Timer?, oauthRelay = OAuthRelay(),
        /// Every connect() makes the ones before it void, and every look for the host the looks before it.
        connectGen = 0, seekGen = 0,
        /// The start of the host's core that the page belongs to, and how often the page itself could not be loaded in a row.
        hostRun = "", pageFails = 0

    func applicationDidFinishLaunching(_ n: Notification) {
        buildMenu()
        buildWindow()
        UNUserNotificationCenter.current().delegate = self
        quick.start = { [weak self] t in self?.newSession(t) }
        quick.keep = { [weak self] t in
            guard let self, self.link.up else { return false }
            return await self.link.ask("ideaPour", ["text": t]) != nil
        }
        if driven == nil {
            registerHotKey()
            let d = UserDefaults.standard
            wear(bar: d.object(forKey: "lookBar") as? Bool ?? true, quick: d.object(forKey: "lookQuick") as? Bool ?? true)
        }
        watchPowerAndNetwork()
        clearRemoteCache()
        selfTest()
        Task { await connect() }
    }
    // MARK: outside the window
    /// Made when it is needed first: the panel holds on to this object.
    lazy var bar = MenuBar(
        glance, load: { [weak self] in self?.look() },
        open: { [weak self] uid in
            self?.show()
            if let uid { self?.command("open", uid) }
        },
        act: { [weak self] what in
            switch what {
            case "quick": self?.quick.open()
            case "open": self?.show()
            case "new": self?.newSession("")
            default:
                self?.show()
                self?.command(what)
            }
        })
    /// Sessions that are kept in view while another app is in front.
    lazy var inView = InView(
        unseen: driven != nil,
        load: { [weak self] in self?.look() },
        open: { [weak self] uid in
            self?.show()
            self?.command("open", uid)
        },
        letGo: { [weak self] uid in Task { @MainActor in _ = await self?.link.ask("keepInView", ["uid": uid, "v": false]) } })
    func applicationDidBecomeActive(_ n: Notification) { if driven == nil { inView.hide() } }
    func applicationDidResignActive(_ n: Notification) { if driven == nil { look() } }
    func newSession(_ text: String) {
        show()
        command("new", text.isEmpty ? nil : ["prompt": text])
    }
    /// Asks the core for what the menu bar and the Dock show.
    func look() {
        Task { @MainActor in
            guard let g = await self.link.call("glance") else {
                // One answer that comes late says nothing. Without a connection nobody knows any more how far they are.
                if driven == nil, !self.link.up { self.inView.hide() }
                return
            }
            self.glance.take(g)
            if driven == nil { self.inView.take(self.glance.float, accent: self.glance.accent, front: NSApp.isActive) }
            self.quick.m.first = self.glance.caps.first { $0.first }
            self.wear(g["look"] as? [String: Any])
        }
    }
    /// The owner's choice in Settings. It is written down, so that it holds at the next start before anything has answered.
    private func wear(_ look: [String: Any]?) {
        guard let look else { return }
        glance.accent = look["accent"] as? String ?? "lime"
        quick.m.accent = glance.accent
        let b = look["bar"] as? Bool ?? true, q = look["quick"] as? Bool ?? true
        guard driven == nil else { return }  // a test that leads the app shows nothing on the screen, and takes no shortcut
        if !tested {
            UserDefaults.standard.set(b, forKey: "lookBar")
            UserDefaults.standard.set(q, forKey: "lookQuick")
        }
        wear(bar: b, quick: q)
    }
    private func wear(bar b: Bool, quick q: Bool) {
        bar.set(b)
        if q, hotQuick == nil {
            hotQuickStatus = RegisterEventHotKey(
                UInt32(kVK_Space), UInt32(controlKey | optionKey | cmdKey), EventHotKeyID(signature: 0x4254_4E31, id: 2), GetApplicationEventTarget(), 0,
                &hotQuick)
        } else if !q, let h = hotQuick {
            UnregisterEventHotKey(h)
            hotQuick = nil
        }
    }
    /// A right click on the Dock: whoever needs the owner, and what one does most.
    func applicationDockMenu(_ s: NSApplication) -> NSMenu? {
        let m = NSMenu()
        func add(_ t: String, _ c: String, _ a: String? = nil) {
            let i = NSMenuItem(title: t, action: #selector(run(_:)), keyEquivalent: "")
            i.representedObject = a.map { [c, $0] } ?? c
            i.target = self
            m.addItem(i)
        }
        for r in glance.needs { add(r.title, "open", r.id) }
        if !glance.needs.isEmpty { m.addItem(.separator()) }
        add("New Session…", "new")
        add("New Private Session…", "newPrivate")
        if UserDefaults.standard.object(forKey: "lookQuick") as? Bool ?? true { add("Quick Entry", "quick") }
        return m
    }

    // MARK: the other Mac
    /// Somebody is at this Mac: the screen is not locked, and mouse or keyboard were used within three minutes.
    private func ownerIsHere() -> Bool {
        if let d = CGSessionCopyCurrentDictionary() as? [String: Any], (d["CGSSessionScreenIsLocked"] as? Bool) == true { return false }
        return CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: CGEventType(rawValue: ~0)!) < 180
    }
    /// Tells the host whether the owner is here, so that the phone stays quiet meanwhile. No answer means that the connection is dead.
    private func tellPresence(_ here: Bool? = nil) {
        guard target?.isRemote == true, link.up else { return }
        let gen = connectGen
        Task { @MainActor in
            let r = await self.link.call("shellPresence", ["atMac": here ?? self.ownerIsHere()], timeout: 10)
            if r == nil, gen == self.connectGen, here != false { self.link.drop() }
        }
    }
    private func startPresence() {
        presenceTimer?.invalidate()
        guard target?.isRemote == true else { return }
        tellPresence()
        presenceTimer = Timer.scheduledTimer(withTimeInterval: 20, repeats: true) { [weak self] _ in self?.tellPresence() }
    }
    /// While this Mac works alone: is the host back?
    private func startHostProbe() {
        hostProbeTimer?.invalidate()
        guard target?.isRemote != true, cfg.remote != nil, cfg.revoked != true else { return }
        hostProbeTimer = Timer.scheduledTimer(withTimeInterval: probeEvery, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.probeHost() }
        }
        Task { @MainActor in await self.probeHost() }
    }
    @MainActor private func probeHost() async {
        guard target?.isRemote != true, cfg.revoked != true, let h = cfg.remote, let secret = RemoteSecret.get(h.deviceId) else { return }
        let was = hostOnline
        if case .ok = await probeRemote(h, secret: secret) { hostOnline = true } else { hostOnline = false }
        if hostOnline != was { pushRemoteState() }
    }
    private func remoteStateDict() -> [String: Any] {
        var out: [String: Any] = [
            "configured": cfg.remote != nil, "connected": target?.isRemote == true, "preferLocal": cfg.preferLocal,
            "revoked": cfg.revoked == true, "hostOnline": hostOnline,
            "shellVersion": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
        ]
        if let h = cfg.remote { out["remote"] = ["url": h.url, "name": h.name] }
        return out
    }
    private func pushRemoteState() {
        if loaded { command("remoteState", remoteStateDict()) }
    }
    /// The network is back or the Mac is awake. The page looks for its own connection; the link is checked, because a dead one still looks open.
    /// This never leads to working locally by itself: after a wake the network needs some seconds, and the host's page is still in the window.
    private func seekHost() {
        command("wake")
        if link.up { tellPresence() } else { Task { @MainActor in await self.reopenLink() } }
    }
    /// Reports sleep, wake and the network to a core on this Mac. A host elsewhere does not sleep with this one.
    private func watchPowerAndNetwork() {
        let ws = NSWorkspace.shared.notificationCenter
        ws.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: .main) { [weak self] _ in
            guard let self else { return }
            if self.target?.isRemote == true { return self.tellPresence(false) }
            guard self.link.up else { return }
            Task { _ = await self.link.call("systemEvent", ["kind": "sleep"]) }
        }
        ws.addObserver(forName: NSWorkspace.screensDidSleepNotification, object: nil, queue: .main) { [weak self] _ in self?.tellPresence(false) }
        ws.addObserver(forName: NSWorkspace.screensDidWakeNotification, object: nil, queue: .main) { [weak self] _ in self?.tellPresence() }
        ws.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in
            guard let self else { return }
            if self.target?.isRemote == true { return self.seekHost() }
            Task { @MainActor in await self.probeHost() }
            if self.link.up {
                self.pendingWakeAt = nil
                Task { _ = await self.link.call("systemEvent", ["kind": "wake"]) }
            } else {
                self.pendingWakeAt = Date()
            }
        }
        let m = NWPathMonitor()
        m.pathUpdateHandler = { [weak self] path in
            let up = path.status == .satisfied
            DispatchQueue.main.async {
                guard let self else { return }
                let prev = self.netOnline
                self.netOnline = up
                if self.target?.isRemote == true {
                    if up { self.seekHost() }  // also from one network to another
                    return
                }
                if up { Task { @MainActor in await self.probeHost() } }
                if prev != up, self.link.up {
                    Task { _ = await self.link.call("systemEvent", ["kind": "network", "online": up]) }
                }
            }
        }
        m.start(queue: DispatchQueue(label: "io.github.muzzybear54.baton.net"))
        net = m
    }
    private func buildWindow() {
        window = Window(
            contentRect: NSRect(x: 0, y: 0, width: 1320, height: 860),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.title = "Baton"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.minSize = NSSize(width: 860, height: 560)
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.tabbingMode = .disallowed
        window.backgroundColor = .windowBackgroundColor
        let fx = NSVisualEffectView()
        fx.material = .sidebar
        fx.blendingMode = .behindWindow
        fx.state = .followsWindowActiveState
        let cfg = WKWebViewConfiguration()
        cfg.userContentController.add(WeakHandler(self), name: "baton")
        cfg.websiteDataStore = .nonPersistent()
        cfg.preferences.isElementFullscreenEnabled = false
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1320, height: 860), configuration: cfg)
        web.setValue(false, forKey: "drawsBackground")
        web.translatesAutoresizingMaskIntoConstraints = false
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsMagnification = false
        web.allowsLinkPreview = false
        if #available(macOS 13.3, *) { web.isInspectable = ProcessInfo.processInfo.environment["BATON_DEV"] != nil }
        window.contentView = fx
        fx.addSubview(web)
        // Constraints, not autoresizing: a view added to a parent that has no size yet would stay at zero and the window would look empty.
        NSLayoutConstraint.activate([
            web.leadingAnchor.constraint(equalTo: fx.leadingAnchor), web.trailingAnchor.constraint(equalTo: fx.trailingAnchor),
            web.topAnchor.constraint(equalTo: fx.topAnchor), web.bottomAnchor.constraint(equalTo: fx.bottomAnchor),
        ])
        if driven != nil {
            window.setFrameOrigin(NSPoint(x: -9000, y: -9000))
        } else if tested {
            window.center()  // its place belongs to the owner's own window
        } else {
            if !window.setFrameUsingName("Baton") { window.center() }
            window.setFrameAutosaveName("Baton")
        }
        window.placeButtons()
        // Opened by macOS at login: ready for the phone and in the Dock, without a window in the way.
        let e = NSAppleEventManager.shared().currentAppleEvent
        if e?.eventID == kAEOpenApplication, e?.paramDescriptor(forKeyword: keyAEPropData)?.enumCodeValue == keyAELaunchedAsLogInItem { return }
        show()
    }
    /// Asks for the host until it answers or the time is up. At login the network and Tailscale need a moment.
    @MainActor private func reach(_ h: RemoteHost, _ secret: String, for time: TimeInterval, gen: Int) async -> RemoteProbe {
        let end = Date().addingTimeInterval(time)
        while true {
            let r = await probeRemote(h, secret: secret)
            if case .unreachable = r, gen == connectGen, Date() < end {
                try? await Task.sleep(nanoseconds: 700_000_000)
                continue
            }
            return r
        }
    }
    /// Shows Baton: from the host if this Mac is paired to one and it answers, otherwise from the core on this Mac.
    @MainActor private func connect(say: String? = nil) async {
        connectGen += 1
        let gen = connectGen
        cfg = ClientConfig.load()
        presenceTimer?.invalidate()
        hostProbeTimer?.invalidate()
        link.lost = nil
        var notice = say

        if var h = cfg.remote, !cfg.preferLocal, cfg.revoked != true, let secret = RemoteSecret.get(h.deviceId) {
            if web.url == nil { web.loadHTMLString(Self.waiting(h.name), baseURL: nil) }
            let r = await reach(h, secret, for: patience, gen: gen)
            guard gen == connectGen else { return }
            switch r {
            case .ok(let name, let run):
                if !name.isEmpty && name != h.name {
                    h.name = name
                    cfg.remote = h
                    cfg.save()
                }
                hostOnline = true
                hostRun = run
                core = nil
                target = .remote(h, secret: secret)
                openRemoteLink(h, secret, gen)
                show(target!)
                if let n = notice { command("say", n) }
                return
            case .revoked:
                RemoteSecret.delete(h.deviceId)
                cfg.revoked = true
                cfg.save()
                hostOnline = false
                notice = "\(h.name) does not know this Mac any more. Pair it again in Settings."
            case .unreachable:
                hostOnline = false
                notice = "\(h.name) cannot be reached. You are working on this Mac until it is back."
            }
        }

        guard let c = await Core.ready() else {
            guard gen == connectGen else { return }
            let a = NSAlert()
            a.messageText = "Baton's core did not start"
            a.informativeText = "The log is in ~/Library/Application Support/Baton/logs."
            a.addButton(withTitle: "Try Again")
            a.addButton(withTitle: "Quit")
            if a.runModal() == .alertFirstButtonReturn {
                await connect()
            } else {
                quitting = true
                NSApp.terminate(nil)
            }
            return
        }
        guard gen == connectGen else { return }
        core = c
        target = .local(c)
        link.lost = { [weak self] in
            guard let self, !self.quitting, gen == self.connectGen else { return }
            self.restarts += 1
            DispatchQueue.main.asyncAfter(deadline: .now() + min(8, 0.4 * Double(self.restarts))) { Task { await self.connect() } }
        }
        link.open(target!) { [weak self] e in self?.event(e) }
        look()
        if let up = netOnline { Task { _ = await self.link.call("systemEvent", ["kind": "network", "online": up]) } }
        if let w = pendingWakeAt, Date().timeIntervalSince(w) < 60 {
            pendingWakeAt = nil
            Task { _ = await self.link.call("systemEvent", ["kind": "wake"]) }
        }
        startHostProbe()
        show(target!)
        if let n = notice { command("toast", n) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { self.restarts = 0 }
    }
    private func openRemoteLink(_ h: RemoteHost, _ secret: String, _ gen: Int) {
        link.lost = { [weak self] in
            guard let self, !self.quitting, gen == self.connectGen else { return }
            Task { @MainActor in await self.reopenLink() }
        }
        link.open(.remote(h, secret: secret)) { [weak self] e in self?.event(e) }
        look()
        startPresence()
    }
    /// Looks for the host until it is back. The page stays as it is and offers to work locally meanwhile. If the host's core was started again,
    /// perhaps as a new version, the page is loaded again, as it is with the core on this Mac.
    @MainActor private func reopenLink() async {
        guard case .remote(let h, let secret) = target else { return }
        seekGen += 1
        let gen = connectGen, seek = seekGen
        var wait = 0.5
        while gen == connectGen, seek == seekGen, !quitting {
            let r = await probeRemote(h, secret: secret, timeout: 5)
            guard gen == connectGen, seek == seekGen, !quitting else { return }
            switch r {
            case .ok(_, let run):
                openRemoteLink(h, secret, gen)
                if !hostOnline {
                    hostOnline = true
                    pushRemoteState()
                }
                if run != hostRun {
                    hostRun = run
                    show(target!)
                }
                return
            case .revoked: return await connect()
            case .unreachable:
                if hostOnline {
                    hostOnline = false
                    pushRemoteState()
                }
                try? await Task.sleep(nanoseconds: UInt64(wait * 1e9))
                wait = min(8, wait * 1.6)
            }
        }
    }
    /// The page itself. The host answers the first request with a cookie that no script can read; everything the page loads later carries it.
    private func show(_ t: Target) {
        loaded = false
        var r = URLRequest(url: t.pageURL, cachePolicy: .reloadIgnoringLocalCacheData)
        if case .remote(_, let secret) = t { r.setValue(secret, forHTTPHeaderField: "x-baton-device") }
        web.load(r)
    }
    /// The host has answered a moment ago and its page does not come: try again, and then look at the whole matter again.
    private func pageFailed() {
        guard target?.isRemote == true, !quitting else { return }
        pageFails += 1
        let gen = connectGen, again = pageFails < 4
        DispatchQueue.main.asyncAfter(deadline: .now() + Double(pageFails)) {
            guard gen == self.connectGen, let t = self.target, !self.loaded else { return }
            if again { return self.show(t) }
            self.pageFails = 0
            Task { await self.connect() }
        }
    }
    private static func waiting(_ name: String) -> String {
        let n = name.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
        return
            "<!doctype html><meta charset=\"utf-8\"><style>:root{color-scheme:light dark}body{font:13px -apple-system;display:grid;place-content:center;height:96vh;color:#8e8e93;-webkit-user-select:none;cursor:default}</style><p>Connecting to \(n)…</p>"
    }
    private func event(_ e: [String: Any]) {
        switch e["t"] as? String {
        case "badge":
            let n = e["n"] as? Int ?? 0
            NSApp.dockTile.badgeLabel = n > 0 ? String(n) : nil
            bar.show(needs: n, busy: e["busy"] as? Int ?? 0)
            if n != asked {
                asked = n
                look()
            } else if glance.floats, driven == nil, !asking, !NSApp.isActive, !inView.shown {
                // Something may have begun to work that is to be seen above other apps. It need not be there at once.
                asking = true
                DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) {
                    self.asking = false
                    self.look()
                }
            }
        case "prefs": wear((e["prefs"] as? [String: Any])?["look"] as? [String: Any])
        case "notify": notify(e)
        case "quit":
            // "Quit Baton when ready": the core ends now because the owner wants it, so it is not started again as after a crash.
            quitting = true
            NSApp.terminate(nil)
        default: break
        }
    }
    private func notify(_ e: [String: Any]) {
        let c = UNMutableNotificationContent()
        c.title = e["title"] as? String ?? "Baton"
        let need = e["kind"] as? String == "needs"
        // The core words every notice (core/wording.ts), so that the Mac and the phone say the same.
        let said = e["mac"] as? [String: Any] ?? [:]
        c.title = said["title"] as? String ?? c.title
        c.subtitle = said["line"] as? String ?? ""
        c.body = said["body"] as? String ?? ""
        let uid = e["uid"] as? String ?? (e["id"] as? String).map { "note-" + $0 } ?? "job-" + c.title
        c.userInfo = ["uid": uid, "machine": e["machine"] as? String ?? ""]
        c.threadIdentifier = uid
        if need { c.sound = .default }
        // Permission is asked for from the window (see "notifyAsk"), never here: a question nobody sees counts as a refusal.
        UNUserNotificationCenter.current().add(
            UNNotificationRequest(identifier: uid + (need ? "-need" : "-done"), content: c, trigger: nil))
    }
    /// "ask" (never asked), "on" or "off" (refused in macOS).
    private func notifyState(_ id: Any?, ask: Bool) {
        Task { @MainActor in
            let c = UNUserNotificationCenter.current()
            if ask { _ = try? await c.requestAuthorization(options: [.alert, .sound, .badge]) }
            let s = await c.notificationSettings().authorizationStatus
            reply(id, s == .notDetermined ? "ask" : s == .denied ? "off" : "on")
        }
    }
    func userNotificationCenter(
        _ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void
    ) {
        let info = r.notification.request.content.userInfo
        DispatchQueue.main.async {
            self.show()
            if let m = info["machine"] as? String, !m.isEmpty { self.command("machine", m) } else if let u = info["uid"] as? String {
                self.command("open", u)
            }
            done()
        }
    }
    func userNotificationCenter(
        _ c: UNUserNotificationCenter, willPresent n: UNNotification,
        withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void
    ) { done([.banner, .list, .sound]) }

    /// BATON_SELFTEST=1: prints what the window really shows and quits. Used by the native test.
    private func selfTest() {
        guard ProcessInfo.processInfo.environment["BATON_SELFTEST"] != nil else { return }
        if let driven { return drive(driven, 1) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) {
            self.web.evaluateJavaScript(
                "JSON.stringify({w:innerWidth,h:innerHeight,rows:document.querySelectorAll('.row-s').length,cls:document.documentElement.className,hidden:document.hidden,text:document.body.innerText.length,html:document.body.innerHTML.slice(0,160),url:location.pathname,sheets:document.styleSheets.length,sheet:(document.querySelector(\'.sheet .chip.big\')||{}).textContent||\'\',prompt:(document.querySelector(\'.sheet textarea\')||{}).value||\'\'})"
            ) { v, e in
                print(
                    "web", NSStringFromRect(self.web.frame), "content", NSStringFromRect(self.window.contentView!.frame), "url",
                    self.web.url?.path ?? "none", "loading", self.web.isLoading, "core", self.core?.port ?? 0)
                print(v ?? "no answer", e?.localizedDescription ?? "")
                Task { @MainActor in
                    await self.nativeChecks()
                    self.finishSelfTest()
                }
            }
        }
    }
    /// Runs 1.js, 2.js … from the folder in the page, one after the other, and writes 1.out, 2.out … One that begins with "native:" is for the
    /// shell itself. For tests that go on over several pages (tests/native-mac.ts).
    private func drive(_ dir: URL, _ n: Int) {
        let next = { (n: Int) in DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { self.drive(dir, n) } }
        guard let js = try? String(contentsOf: dir.appendingPathComponent("\(n).js"), encoding: .utf8) else { return next(n) }
        let done = { (s: String) in
            try? s.write(to: dir.appendingPathComponent("\(n).out"), atomically: true, encoding: .utf8)
            next(n + 1)
        }
        switch js {
        case "native:wake": NSWorkspace.shared.notificationCenter.post(name: NSWorkspace.didWakeNotification, object: nil)
        case "native:drop": link.drop()
        case "native:state":
            var o = remoteStateDict()
            o["link"] = link.up
            o["loaded"] = loaded
            o["page"] = web.url.map { "\($0.scheme ?? "")://\($0.host ?? "")" } ?? ""
            return done(String(data: (try? JSONSerialization.data(withJSONObject: o)) ?? Data(), encoding: .utf8) ?? "")
        case "native:picture":
            return web.takeSnapshot(with: nil) { i, _ in
                let p = i?.tiffRepresentation.flatMap { NSBitmapImageRep(data: $0) }?.representation(using: .png, properties: [:])
                try? p?.write(to: dir.appendingPathComponent("\(n).png"))
                done("\(n).png")
            }
        case "native:glance":
            // What the menu bar would show, as words and as pictures.
            Task { @MainActor in
                guard let g = await self.link.call("glance") else { return done("no answer") }
                self.glance.take(g)
                let m = self.glance, v = GlanceView(m: m, open: { _ in }, act: { _ in })
                self.quick.m.first = m.caps.first { $0.first }
                self.quick.m.text = "Compare the two runs and draw the figure"
                let all = [
                    picture(v, dark: false, to: dir.appendingPathComponent("glance-light.png")),
                    picture(v, dark: true, to: dir.appendingPathComponent("glance-dark.png")),
                    picture(QuickView(m: self.quick.m), dark: true, to: dir.appendingPathComponent("quick-dark.png")),
                ]
                self.quick.m.text = ""
                let o: [String: Any] = [
                    "head": m.head, "rest": m.rest, "needs": m.needs.map(\.title), "working": m.working.map(\.title), "caps": m.caps.map(\.badge), "lanes": m.day?.lanes.count ?? 0,
                    "pictures": !all.contains(false), "dock": self.applicationDockMenu(NSApp)?.items.map(\.title) ?? [],
                ]
                done(String(data: (try? JSONSerialization.data(withJSONObject: o)) ?? Data(), encoding: .utf8) ?? "")
            }
            return
        case "native:float":
            // What stands above other apps, as words and as pictures, and what a click on each part of it does. Nothing of it comes to the screen.
            Task { @MainActor in
                guard let g = await self.link.call("glance") else { return done("no answer") }
                self.glance.take(g)
                let m = InViewModel()
                var did: [String] = [], away: [String: String] = [:]
                m.rows = self.glance.float
                m.accent = self.glance.accent
                m.open = { did.append("open \($0)") }
                m.off = { did.append("off \($0.id)") }
                var all = [picture(InViewView(m: m), dark: false, to: dir.appendingPathComponent("float-light.png"))]
                for r in m.rows {
                    guard let b = m.places[r.id] else { continue }
                    m.press(CGPoint(x: b.minX + 60, y: b.midY))
                    m.press(CGPoint(x: b.maxX - 14, y: b.minY + 14))
                    m.press(CGPoint(x: b.maxX - 14, y: b.maxY - 3))
                }
                m.press(CGPoint(x: 1, y: 1))
                m.over = m.rows.first?.id
                all.append(picture(InViewView(m: m), dark: true, to: dir.appendingPathComponent("float-dark.png")))
                // Put away, it stays away until something else happens in it.
                if let f = m.rows.first { away[f.id] = f.state }
                let same = InView.left(m.rows, away: &away).count
                if let f = m.rows.first { away[f.id] = "another" }
                let other = InView.left(m.rows, away: &away).count
                // The panel itself, far away from every screen: it opens, has the size of what is in it, and a real click opens the first session.
                let v = self.inView
                v.take(m.rows, accent: "lime", front: true)
                let front = v.shown
                v.take(m.rows, accent: "lime", front: false)
                try? await Task.sleep(for: .milliseconds(400))
                let open = v.shown, high = Int(v.size.height)
                v.click(70, 24)
                v.take([], accent: "lime", front: false)
                try? await Task.sleep(for: .milliseconds(300))
                let o: [String: Any] = [
                    "rows": m.rows.map { [$0.row.title, $0.row.text, $0.state, $0.kept ? "kept" : ""] }, "did": did, "left": [m.rows.count, same, other],
                    "pictures": !all.contains(false), "floats": self.glance.floats, "panel": [front, open, v.shown], "high": high,
                ]
                done(String(data: (try? JSONSerialization.data(withJSONObject: o)) ?? Data(), encoding: .utf8) ?? "")
            }
            return
        case "native:start":
            // The field above other apps: what was typed goes into the window.
            quick.m.text = "Compare the two runs"
            quick.begin()
        case "native:keep":
            Task { @MainActor in done(await self.quick.keep("Try a finer grid near the wall") ? "kept" : "not kept") }
            return
        case "native:quit":
            done("ok")
            return NSApp.terminate(nil)
        default:
            return web.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { r in
                switch r {
                case .success(let v): done(v as? String ?? "")
                case .failure(let e): done("js: \((e as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? e.localizedDescription)")
                }
            }
        }
        done("ok")
    }
    /// What only the native side knows: the shortcut, dragging by the header, and the permissions macOS has given.
    @MainActor private func nativeChecks() async {
        // The shortcut's own event, sent to the handler: hides the active app or shows the hidden one.
        func press() async -> Bool {
            var e: EventRef?
            CreateEvent(nil, OSType(kEventClassKeyboard), UInt32(kEventHotKeyPressed), 0, 0, &e)
            if let e { SendEventToEventTarget(e, GetApplicationEventTarget()) }
            try? await Task.sleep(for: .milliseconds(400))
            return NSApp.isHidden || !window.isVisible
        }
        let before = NSApp.isHidden || !window.isVisible
        let active = NSApp.isActive
        let once = await press()
        if once { _ = await press() }
        _ = try? await web.evaluateJavaScript(
            "document.querySelector('.side-t').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,detail:1}));1")
        try? await Task.sleep(for: .milliseconds(150))
        // The settings show what macOS has said about the folders.
        _ = try? await web.evaluateJavaScript("baton.command('settings');1")
        try? await Task.sleep(for: .milliseconds(600))
        let folders =
            (try? await web.evaluateJavaScript(
                "[...document.querySelectorAll('.toggle')].filter((t)=>t.textContent.includes('Use all folders')).map((t)=>t.querySelector('small').textContent+' / '+t.querySelector('.btn').textContent).join()||'not shown'"
            )) as? String
        let n = await UNUserNotificationCenter.current().notificationSettings()
        let t = NSAppleEventDescriptor(bundleIdentifier: "com.apple.Terminal")
        let a = AEDeterminePermissionToAutomateTarget(t.aeDesc, typeWildCard, typeWildCard, false)
        let words: [OSStatus: String] = [0: "allowed", -1743: "denied", -1744: "asks at first use", -600: "Terminal is not running"]
        let close = window.standardWindowButton(.closeButton)?.frame.minX ?? 0
        print(
            "shortcut registered:", hotStatus == noErr, "active:", active, "toggles:", before != once || !active, "| header drag:",
            dragged > 0, "| notifications:", ["not asked", "denied", "allowed", "provisional", "ephemeral"][min(4, n.authorizationStatus.rawValue)],
            "| Terminal automation:", words[a] ?? "\(a)", "| folders:", folders ?? "no answer", "| window buttons at:", close, "| menus:", NSApp.mainMenu?.items.count ?? 0)
    }
    private func finishSelfTest() {
        quitting = true
        guard let out = ProcessInfo.processInfo.environment["BATON_SELFTEST"], out.hasSuffix(".png") else { exit(0) }
        let c = WKSnapshotConfiguration()
        c.afterScreenUpdates = true
        web.takeSnapshot(with: c) { i, _ in
            if let t = i?.tiffRepresentation, let p = NSBitmapImageRep(data: t)?.representation(using: .png, properties: [:]) {
                try? p.write(to: URL(fileURLWithPath: out))
            }
            exit(0)
        }
    }

    // MARK: web view
    func command(_ c: String, _ a: Any? = nil) {
        guard loaded else {
            queued.append((c, a))
            return
        }
        let arg = a.flatMap { try? JSONSerialization.data(withJSONObject: [$0]) }.flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
        web.evaluateJavaScript("window.baton&&baton.command(\(js(c)),...\(arg))")
    }
    private func js(_ s: String) -> String {
        String(data: try! JSONSerialization.data(withJSONObject: [s]), encoding: .utf8)!.dropFirst().dropLast().description
    }
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) {
        NSLog("Baton page: %@", e.localizedDescription)
        // A page that gives way to the next one is no failure.
        if (e as NSError).code != NSURLErrorCancelled { pageFailed() }
    }
    func webView(
        _ w: WKWebView, decidePolicyFor r: WKNavigationResponse, decisionHandler d: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        // While the host's core starts, the network's own door answers with an error page.
        let bad = r.isForMainFrame && target?.isRemote == true && ((r.response as? HTTPURLResponse)?.statusCode ?? 200) != 200
        d(bad ? .cancel : .allow)
    }
    func webView(
        _ w: WKWebView, didReceive c: URLAuthenticationChallenge,
        completionHandler done: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
        if let t = trusted(c) { done(.useCredential, t) } else { done(.performDefaultHandling, nil) }
    }
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
        guard let u = w.url, let t = target, t.allowsOrigin(host: u.host ?? "", port: u.port) else { return }  // the page that waits
        pageFails = 0
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
            self.loaded = true
            let q = self.queued
            self.queued = []
            q.forEach { self.command($0.0, $0.1) }
            self.pushRemoteState()
        }
    }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) {
        loaded = false
        if let t = target { show(t) }
    }
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler d: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let u = a.request.url else { return d(.cancel) }
        if u.absoluteString == "about:blank" { return d(.allow) }  // the page that waits
        if let host = u.host, target?.allowsOrigin(host: host, port: u.port) == true {
            d(.allow)
        } else {
            d(.cancel)
            openExternal(u)
        }
    }
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures)
        -> WKWebView?
    {
        if let u = a.request.url { openExternal(u) }
        return nil
    }
    func webView(
        _ w: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo,
        completionHandler done: @escaping ([URL]?) -> Void
    ) {
        let o = NSOpenPanel()
        o.allowsMultipleSelection = p.allowsMultipleSelection
        o.canChooseDirectories = false
        o.beginSheetModal(for: window) { done($0 == .OK ? o.urls : nil) }
    }
    private func openExternal(_ u: URL) {
        if ["http", "https", "mailto"].contains(u.scheme?.lowercased() ?? "") { openHere(u) }
    }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        let origin = m.frameInfo.securityOrigin
        guard m.frameInfo.isMainFrame, target?.allowsOrigin(host: origin.host, port: origin.port) == true,
            let b = m.body as? [String: Any], let k = b["m"] as? String
        else { return }
        switch k {
        case "drag":
            dragged += 1
            drag()
        case "zoom":
            if UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") == "Minimize" {
                window.performMiniaturize(nil)
            } else {
                window.performZoom(nil)
            }
        case "openUrl": if let s = b["url"] as? String, let u = URL(string: s) { openExternal(u) }
        case "theme":
            let t = b["theme"] as? String
            NSApp.appearance = t == "dark" ? NSAppearance(named: .darkAqua) : t == "light" ? NSAppearance(named: .aqua) : nil
        case "pickFolder":
            let o = NSOpenPanel()
            o.canChooseFiles = false
            o.canChooseDirectories = true
            o.canCreateDirectories = true
            o.prompt = "Choose"
            if let p = b["path"] as? String, !p.isEmpty { o.directoryURL = URL(fileURLWithPath: (p as NSString).expandingTildeInPath) }
            o.beginSheetModal(for: window) { r in self.reply(b["id"], r == .OK ? o.url?.path : nil) }
        case "front": NSApp.activate(ignoringOtherApps: true)
        case "haptic": NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now)
        case "focusTerminal": if let t = b["tty"] as? String { focusTerminal(t) }
        case "loginItem":
            if let on = b["set"] as? Bool { try? on ? SMAppService.mainApp.register() : SMAppService.mainApp.unregister() }
            reply(b["id"], SMAppService.mainApp.status == .enabled ? "on" : "off")
        case "diskState":
            // Reading this file needs Full Disk Access. Trying it asks nobody anything, and it puts Baton on the list in System Settings.
            let f = Darwin.open(NSHomeDirectory() + "/Library/Application Support/com.apple.TCC/TCC.db", O_RDONLY)
            if f >= 0 { close(f) }
            reply(b["id"], f >= 0 ? "on" : "off")
        case "diskSettings":
            NSWorkspace.shared.open(
                URL(string: "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles")!)
        case "notifyState": notifyState(b["id"], ask: false)
        case "notifyAsk": notifyState(b["id"], ask: true)
        case "notifySettings":
            NSWorkspace.shared.open(
                URL(
                    string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id="
                        + (Bundle.main.bundleIdentifier ?? ""))!)
        case "remoteState":
            replyJSON(b["id"], remoteStateDict())
        case "remotePair":
            pairRemote(b["id"], url: b["url"] as? String ?? "", code: b["code"] as? String ?? "", name: b["name"] as? String)
        case "remoteSwitch":
            cfg = ClientConfig.load()
            cfg.preferLocal = (b["to"] as? String) == "local"
            cfg.save()
            replyJSON(b["id"], ["ok": true])
            let say = cfg.preferLocal ? nil : cfg.remote.map { "Connected to \($0.name)" }
            Task { await connect(say: say) }
        case "remoteForget":
            cfg = ClientConfig.load()
            if let h = cfg.remote, let secret = RemoteSecret.get(h.deviceId) {
                RemoteSecret.delete(h.deviceId)
                // The host forgets this Mac as well, if it can be reached.
                var r = URLRequest(url: URL(string: h.url + "/leave")!, timeoutInterval: 6)
                r.httpMethod = "POST"
                for (k, v) in Target.remote(h, secret: secret).authHeaders() { r.setValue(v, forHTTPHeaderField: k) }
                ephemeralSession.dataTask(with: r).resume()
            }
            cfg = ClientConfig()
            try? FileManager.default.removeItem(at: ClientConfig.file)
            hostOnline = false
            replyJSON(b["id"], ["ok": true])
            Task { await connect() }
        case "openRemoteFile":
            openRemoteFile(
                b["id"], path: b["path"] as? String, urlPath: b["url"] as? String, filename: b["filename"] as? String,
                mark: b["mark"] as? String, saveOnly: (b["saveOnly"] as? Bool) == true)
        case "copyRemotePicture":
            copyRemotePicture(b["id"], urlPath: b["url"] as? String ?? "")
        case "saveTextDownload":
            saveTextDownload(b["id"], filename: b["filename"] as? String ?? "session.md", text: b["text"] as? String ?? "")
        case "openMachineScreen":
            openMachineScreen(b["id"], kind: b["kind"] as? String ?? "", host: b["host"] as? String ?? "", app: b["app"] as? String)
        case "oauthBegin":
            Task { @MainActor in
                let port = await self.oauthRelay.start { [weak self] query in
                    guard let self else { return ("This sign-in is no longer open", "Start again in Baton.", false) }
                    let r = await self.link.call("oauthCallback", ["query": query], timeout: 30)
                    if r?["open"] as? Bool != true { DispatchQueue.main.async { if driven == nil { NSApp.activate(ignoringOtherApps: true) } } }
                    return (
                        (r?["title"] as? String) ?? "That did not work", (r?["text"] as? String) ?? "Baton shows what went wrong.",
                        r?["open"] as? Bool ?? false
                    )
                }
                self.replyJSON(b["id"], port.map { ["port": Int($0)] } ?? ["error": "Could not open local sign-in listener"])
            }
        case "oauthCancel":
            oauthRelay.cancel()
            reply(b["id"], "ok")
        default: break
        }
    }
    private func replyJSON(_ id: Any?, _ o: Any) {
        if let d = try? JSONSerialization.data(withJSONObject: o), let s = String(data: d, encoding: .utf8) { reply(id, s) } else { reply(id, nil) }
    }
    private func pairRemote(_ id: Any?, url rawUrl: String, code: String, name: String?) {
        var s = rawUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        while s.hasSuffix("/") { s.removeLast() }
        if !s.contains("://") { s = "https://" + s }
        guard let u = URL(string: s), let scheme = u.scheme?.lowercased(), scheme == "https", let host = u.host, !host.isEmpty else {
            replyJSON(id, ["error": "Enter the address that Baton shows on the other Mac (https://….ts.net)"])
            return
        }
        let cleanUrl = "\(scheme)://\(host)\(u.port.map { ":\($0)" } ?? "")"
        let label = (name?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false ? name! : (Host.current().localizedName ?? "MacBook"))
        Task { @MainActor in
            var req = URLRequest(url: URL(string: cleanUrl + "/pair")!, timeoutInterval: 10)
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.setValue(cleanUrl, forHTTPHeaderField: "Origin")
            req.httpBody = try? JSONSerialization.data(withJSONObject: ["code": code, "name": label])
            guard let (data, res) = try? await ephemeralSession.data(for: req), let http = res as? HTTPURLResponse else {
                self.replyJSON(id, ["error": "Could not reach \(cleanUrl). Check Tailscale and that remote access is on."])
                return
            }
            let j = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
            guard http.statusCode == 200 else {
                self.replyJSON(id, ["error": (j["error"] as? String) ?? "Pairing was refused (\(http.statusCode))"])
                return
            }
            guard (j["scope"] as? String) == "mac" else {
                self.replyJSON(id, ["error": "That code is for a phone, not a Mac. Use “Pair a Mac” on the host."])
                return
            }
            let setCookie = http.value(forHTTPHeaderField: "Set-Cookie") ?? ""
            guard let range = setCookie.range(of: #"__Host-baton=([a-z2-7]{12}\.[\w-]+)"#, options: .regularExpression) else {
                self.replyJSON(id, ["error": "Host did not return a device credential"])
                return
            }
            let secret = String(setCookie[range]).replacingOccurrences(of: "__Host-baton=", with: "")
            let deviceId = (j["deviceId"] as? String) ?? String(secret.prefix(12))
            let hostName = (j["host"] as? String) ?? host
            guard RemoteSecret.set(deviceId, secret) else {
                self.replyJSON(id, ["error": "Could not save the device credential in Keychain"])
                return
            }
            // Paired again to the same Mac: what was planned here in between is still this Mac's own.
            let before = ClientConfig.load(), same = before.remote?.url == cleanUrl
            if let old = before.remote?.deviceId, old != deviceId { RemoteSecret.delete(old) }
            self.cfg = ClientConfig(
                remote: RemoteHost(url: cleanUrl, name: hostName, deviceId: deviceId),
                since: (same ? before.since : nil) ?? (Date().timeIntervalSince1970 * 1000).rounded())
            self.cfg.save()
            self.replyJSON(id, ["ok": true, "host": hostName])
            await self.connect(say: "Connected to \(hostName)")
        }
    }
    private static func safeFileName(_ raw: String) -> String {
        let base = (raw as NSString).lastPathComponent
        let clean = base.replacingOccurrences(of: #"[/:\x{0000}-\x{001f}]"#, with: "_", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: ". "))
        return clean.isEmpty ? "file" : String(clean.prefix(140))
    }
    private static func uniqueDownloadURL(_ filename: String) -> URL {
        let dir = homeFolder.appendingPathComponent("Downloads")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let name = safeFileName(filename)
        let ext = (name as NSString).pathExtension
        let stem = ext.isEmpty ? name : (name as NSString).deletingPathExtension
        for i in 1...500 {
            let cand = i == 1 ? name : (ext.isEmpty ? "\(stem) \(i)" : "\(stem) \(i).\(ext)")
            let url = dir.appendingPathComponent(cand)
            if !FileManager.default.fileExists(atPath: url.path) { return url }
        }
        return dir.appendingPathComponent("\(UUID().uuidString)-\(name)")
    }
    private static var remoteCacheDir: URL {
        homeFolder.appendingPathComponent("Library/Caches/Baton/remote-files")
    }
    /// Copies of the host's files that nobody has opened for two weeks. Not at the end of Baton: one may still be open in Preview.
    private func clearRemoteCache() {
        let old = Date().addingTimeInterval(-14 * 86400), m = FileManager.default
        for d in (try? m.contentsOfDirectory(at: Self.remoteCacheDir, includingPropertiesForKeys: [.contentModificationDateKey])) ?? [] {
            let at = (try? d.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
            if let at, at < old { try? m.removeItem(at: d) }
        }
    }
    /// `mark` changes with the file. A copy that was opened before and has not changed there is opened at once.
    private func openRemoteFile(_ id: Any?, path: String?, urlPath: String?, filename: String?, mark: String?, saveOnly: Bool) {
        guard let t = target else { return replyJSON(id, ["error": "Not connected"]) }
        let digest = SHA256.hash(data: Data("\(t.baseURL) \(path ?? urlPath ?? "")".utf8)).prefix(8).map { String(format: "%02x", $0) }.joined()
        let dir = Self.remoteCacheDir.appendingPathComponent(digest), marked = dir.appendingPathComponent(".mark")
        if !saveOnly, let mark, let path, (try? String(contentsOf: marked, encoding: .utf8)) == mark {
            let had = dir.appendingPathComponent(Self.safeFileName(filename ?? (path as NSString).lastPathComponent))
            if FileManager.default.fileExists(atPath: had.path) {
                openHere(had)
                return replyJSON(id, ["ok": true, "path": had.path])
            }
        }
        let fullURL: URL?
        if let u = urlPath, u.hasPrefix("/") {
            fullURL = URL(string: t.baseURL.absoluteString + u)
        } else if let p = path, let enc = p.addingPercentEncoding(withAllowedCharacters: .alphanumerics) {
            fullURL = URL(string: t.baseURL.absoluteString + "/open-file?path=" + enc)
        } else {
            fullURL = nil
        }
        guard let url = fullURL else { return replyJSON(id, ["error": "Invalid file path"]) }
        Task { @MainActor in
            var req = URLRequest(url: url, timeoutInterval: 120)
            for (k, v) in t.authHeaders() { req.setValue(v, forHTTPHeaderField: k) }
            guard let (tmp, res) = try? await ephemeralSession.download(for: req), let http = res as? HTTPURLResponse else {
                self.replyJSON(id, ["error": "Could not download file from host"])
                return
            }
            defer { try? FileManager.default.removeItem(at: tmp) }
            guard http.statusCode == 200 else {
                self.replyJSON(id, ["error": "File could not be opened (\(http.statusCode))"])
                return
            }
            let mode = http.value(forHTTPHeaderField: "x-baton-open-mode") ?? "open"
            let name = Self.safeFileName(filename ?? (path.map { ($0 as NSString).lastPathComponent } ?? (http.suggestedFilename ?? "file")))
            if saveOnly {
                let dest = Self.uniqueDownloadURL(name)
                do {
                    try FileManager.default.moveItem(at: tmp, to: dest)
                    chmod(dest.path, 0o600)
                    revealHere(dest)
                    self.replyJSON(id, ["ok": true, "path": dest.path])
                } catch {
                    self.replyJSON(id, ["error": "Could not save file to Downloads"])
                }
                return
            }
            if mode == "reveal" {
                self.replyJSON(id, ["reveal": true, "name": name])
                return
            }
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            let dest = dir.appendingPathComponent(name)
            try? FileManager.default.removeItem(at: dest)
            do {
                try FileManager.default.moveItem(at: tmp, to: dest)
                chmod(dest.path, 0o600)
                try? (mark ?? "").write(to: marked, atomically: true, encoding: .utf8)
                openHere(dest)
                self.replyJSON(id, ["ok": true, "path": dest.path])
            } catch {
                self.replyJSON(id, ["error": "Could not open file locally"])
            }
        }
    }
    private func copyRemotePicture(_ id: Any?, urlPath: String) {
        guard let t = target, urlPath.hasPrefix("/"), let url = URL(string: t.baseURL.absoluteString + urlPath) else {
            return replyJSON(id, ["error": "Not connected"])
        }
        Task { @MainActor in
            var req = URLRequest(url: url, timeoutInterval: 30)
            for (k, v) in t.authHeaders() { req.setValue(v, forHTTPHeaderField: k) }
            guard let (data, res) = try? await ephemeralSession.data(for: req), (res as? HTTPURLResponse)?.statusCode == 200 else {
                self.replyJSON(id, ["error": "The picture could not be copied"])
                return
            }
            let pb = NSPasteboard.general
            pb.clearContents()
            pb.setData(data, forType: .png)
            self.replyJSON(id, ["ok": true])
        }
    }
    private func saveTextDownload(_ id: Any?, filename: String, text: String) {
        let dest = Self.uniqueDownloadURL(filename)
        do {
            try Data(text.utf8).write(to: dest, options: .atomic)
            chmod(dest.path, 0o600)
            revealHere(dest)
            replyJSON(id, ["ok": true, "path": dest.path])
        } catch {
            replyJSON(id, ["error": "Could not save file to Downloads"])
        }
    }
    private func openMachineScreen(_ id: Any?, kind: String, host: String, app: String?) {
        guard !host.isEmpty else { return replyJSON(id, ["error": "Missing machine address"]) }
        if kind == "moonlight" {
            let exe = "/Applications/Moonlight.app/Contents/MacOS/Moonlight"
            guard FileManager.default.isExecutableFile(atPath: exe) else { return replyJSON(id, ["error": "Moonlight is not installed on this Mac"]) }
            let p = Process()
            p.executableURL = URL(fileURLWithPath: exe)
            p.arguments = ["stream", host, app ?? "Desktop"]
            try? p.run()
            return replyJSON(id, ["ok": true])
        }
        if kind == "vnc", let u = URL(string: "vnc://\(host)") {
            NSWorkspace.shared.open(u)
            return replyJSON(id, ["ok": true])
        }
        replyJSON(id, ["error": "This screen type cannot be opened directly from here"])
    }
    /// The page asks for the drag a moment after the click, so the current event may be another one, or the button may be up again.
    private func drag() {
        guard NSEvent.pressedMouseButtons & 1 == 1 else { return }
        let e =
            NSApp.currentEvent.flatMap { $0.type == .leftMouseDown || $0.type == .leftMouseDragged ? $0 : nil }
            ?? NSEvent.mouseEvent(
                with: .leftMouseDown, location: window.mouseLocationOutsideOfEventStream, modifierFlags: [],
                timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, eventNumber: 0,
                clickCount: 1, pressure: 1)
        if let e { window.performDrag(with: e) }
    }
    private func reply(_ id: Any?, _ v: String?) {
        guard let id = id as? Int else { return }
        web.evaluateJavaScript("baton.reply(\(id),\(v.map { js($0) } ?? "null"))")
    }
    private func focusTerminal(_ tty: String) {
        guard tty.range(of: #"^/dev/ttys\d+$"#, options: .regularExpression) != nil else { return }
        let s =
            "tell application \"Terminal\"\nrepeat with w in windows\nrepeat with t in tabs of w\nif tty of t is \"\(tty)\" then\nset selected of t to true\nset index of w to 1\nactivate\nreturn true\nend if\nend repeat\nend repeat\nend tell\nreturn false"
        var err: NSDictionary?
        let r = NSAppleScript(source: s)?.executeAndReturnError(&err)
        if let err {
            let denied = (err[NSAppleScript.errorNumber] as? Int) == -1743
            web.evaluateJavaScript(
                "baton.toast&&baton.toast(\(js(denied ? "Allow Baton to control Terminal in System Settings › Privacy & Security › Automation" : "Terminal could not be reached")))"
            )
        } else if r?.booleanValue == false {
            web.evaluateJavaScript("baton.toast&&baton.toast(\(js("This session runs in another app than Terminal")))")
        }
    }

    // MARK: app life
    func show() {
        if driven != nil { return window.orderFrontRegardless() }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }
    func applicationShouldHandleReopen(_ s: NSApplication, hasVisibleWindows v: Bool) -> Bool {
        show()
        return true
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ s: NSApplication) -> Bool { false }
    func applicationSupportsSecureRestorableState(_ a: NSApplication) -> Bool { true }
    func windowDidResize(_ n: Notification) { window.placeButtons() }
    func windowDidExitFullScreen(_ n: Notification) {
        window.placeButtons()
        command("full", false)
    }
    /// The traffic lights are gone then, and their place in the rail is free for the mark.
    func windowWillEnterFullScreen(_ n: Notification) { command("full", true) }
    func windowDidBecomeKey(_ n: Notification) { window.placeButtons() }
    func windowWillClose(_ n: Notification) { command("windowClosed") }
    func application(_ a: NSApplication, open urls: [URL]) {
        for u in urls {
            if u.isFileURL {
                var d: ObjCBool = false
                if FileManager.default.fileExists(atPath: u.path, isDirectory: &d) {
                    let p = d.boolValue ? u.path : u.deletingLastPathComponent().path
                    var c = URLComponents()
                    c.scheme = "baton"
                    c.host = "new"
                    c.queryItems = [URLQueryItem(name: "dir", value: p)]
                    command("link", c.string!)
                }
            } else {
                command("link", u.absoluteString)
            }
        }
        if window != nil { show() }
    }
    /// The whole Mac is going down (log out, restart, shut down), perhaps with nobody there to answer a question.
    private var macEnds: Bool {
        let e = NSAppleEventManager.shared().currentAppleEvent
        let why = e?.attributeDescriptor(forKeyword: kAEQuitReason) ?? e?.paramDescriptor(forKeyword: kAEQuitReason)
        return [kAELogOut, kAEReallyLogOut, kAEShowRestartDialog, kAEShowShutdownDialog, kAERestart, kAEShutDown].contains(why?.typeCodeValue ?? 0)
    }
    func applicationShouldTerminate(_ s: NSApplication) -> NSApplication.TerminateReply {
        // The host goes on without this window.
        if target?.isRemote == true {
            quitting = true
            link.close()
            return .terminateNow
        }
        if quitting || !link.up { return .terminateNow }
        let macEnds = self.macEnds
        Task { @MainActor in
            let st = await link.call("status")
            let busy = (st?["working"] as? [[String: Any]]) ?? []
            let armed = st?["armed"] as? Int ?? 0
            let phones = st?["phones"] as? Bool ?? false
            let timers = st?["timers"] as? Int ?? 0
            let watches = st?["watches"] as? Int ?? 0
            var mode = "stop"
            // Messages, phones and watched jobs go on after the next start; only work in progress is worth holding up the Mac.
            if !busy.isEmpty || (!macEnds && (timers > 0 || armed > 0 || watches > 0 || phones)) {
                show()
                let a = NSAlert()
                a.messageText =
                    !busy.isEmpty
                    ? "\(busy.count) \(busy.count == 1 ? "agent is" : "agents are") still working"
                    : timers > 0
                        ? "\(timers) \(timers == 1 ? "agent waits" : "agents wait") for a timer"
                        : armed > 0
                            ? "\(armed) scheduled \(armed == 1 ? "message is" : "messages are") waiting"
                            : watches > 0
                                ? "\(watches) \(watches == 1 ? "job is" : "jobs are") being watched"
                                : "Your phone will not reach Baton after this"
                a.informativeText =
                    (busy.prefix(4).compactMap { $0["title"] as? String }.map { "• " + $0 }.joined(separator: "\n")
                    + "\n\nBaton can stay in the background without its window."
                    + (phones ? "" : " It ends by itself when everything is done."))
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                a.addButton(withTitle: "Stay in Background")
                a.addButton(withTitle: "Cancel")
                a.addButton(withTitle: busy.isEmpty ? "Quit" : "Stop and Quit")
                let r = a.runModal()
                if r == .alertSecondButtonReturn {
                    NSApp.reply(toApplicationShouldTerminate: false)
                    return
                }
                mode = r == .alertFirstButtonReturn ? "background" : "stop"
            }
            quitting = true
            _ = await link.call("quit", ["mode": mode])
            NSApp.reply(toApplicationShouldTerminate: true)
        }
        return .terminateLater
    }
    private func registerHotKey() {
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(
            GetApplicationEventTarget(),
            { _, e, _ in
                var id = EventHotKeyID()
                GetEventParameter(
                    e, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &id)
                let second = id.id == 2
                DispatchQueue.main.async {
                    let a = NSApp.delegate as! App
                    if second { return a.quick.toggle() }
                    if NSApp.isActive && a.window.isVisible { NSApp.hide(nil) } else { a.show() }
                }
                return noErr
            }, 1, &spec, nil, nil)
        hotStatus = RegisterEventHotKey(
            UInt32(kVK_ANSI_B), UInt32(controlKey | optionKey | cmdKey), EventHotKeyID(signature: 0x4254_4E31, id: 1),
            GetApplicationEventTarget(), 0, &hot)
    }

    // MARK: menus
    @objc func run(_ i: NSMenuItem) {
        if let c = i.representedObject as? String {
            if c == "quick" { return quick.open() }
            show()
            command(c)
        } else if let c = i.representedObject as? [String], c.count == 2 {
            show()
            command(c[0], c[1])
        }
    }
    @objc func reload(_ s: Any?) {
        Task { await connect() }
    }
    func validateMenuItem(_ i: NSMenuItem) -> Bool { true }
    private func buildMenu() {
        let bar = NSMenu()
        func menu(_ t: String) -> NSMenu {
            let i = NSMenuItem()
            let m = NSMenu(title: t)
            i.submenu = m
            bar.addItem(i)
            return m
        }
        func add(_ m: NSMenu, _ t: String, _ c: String, _ k: String = "", _ mod: NSEvent.ModifierFlags = .command) {
            let i = NSMenuItem(title: t, action: #selector(run(_:)), keyEquivalent: k)
            i.keyEquivalentModifierMask = mod
            i.representedObject = c
            i.target = self
            m.addItem(i)
        }
        func sys(_ m: NSMenu, _ t: String, _ s: Selector, _ k: String = "", _ mod: NSEvent.ModifierFlags = .command) {
            let i = NSMenuItem(title: t, action: s, keyEquivalent: k)
            i.keyEquivalentModifierMask = mod
            m.addItem(i)
        }
        let a = menu("Baton")
        sys(a, "About Baton", #selector(NSApplication.orderFrontStandardAboutPanel(_:)))
        a.addItem(.separator())
        add(a, "Settings…", "settings", ",")
        a.addItem(.separator())
        sys(a, "Hide Baton", #selector(NSApplication.hide(_:)), "h")
        sys(a, "Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option])
        a.addItem(.separator())
        sys(a, "Quit Baton", #selector(NSApplication.terminate(_:)), "q")
        let f = menu("File")
        add(f, "New Session…", "new", "n")
        add(f, "New Private Session…", "newPrivate", "n", [.command, .shift])
        add(f, "Quick Entry", "quick")
        add(f, "Search…", "palette", "k")
        f.addItem(.separator())
        sys(f, "Close Window", #selector(NSWindow.performClose(_:)), "w")
        let e = menu("Edit")
        sys(e, "Undo", Selector(("undo:")), "z")
        sys(e, "Redo", Selector(("redo:")), "z", [.command, .shift])
        e.addItem(.separator())
        sys(e, "Cut", #selector(NSText.cut(_:)), "x")
        sys(e, "Copy", #selector(NSText.copy(_:)), "c")
        sys(e, "Paste", #selector(NSText.paste(_:)), "v")
        sys(e, "Select All", #selector(NSText.selectAll(_:)), "a")
        e.addItem(.separator())
        add(e, "Find in Conversation", "find", "f")
        add(e, "Quote Selection", "quote", "'")
        add(e, "Make a Picture", "picture", "p")
        let v = menu("View")
        for (i, x) in [("Now", "now"), ("Relay", "relay"), ("Capacity", "capacity"), ("Insights", "insights"), ("Machines", "systems"), ("Connections", "connections"), ("Ideas", "ideas"), ("To Do", "todo")]
            .enumerated()
        { add(v, x.0, x.1, String(i + 1)) }
        v.addItem(.separator())
        add(v, "Back", "back", "[")
        add(v, "Forward", "forward", "]")
        v.addItem(.separator())
        add(v, "Hide or Show the Sessions", "sidebar", "s", [.command, .control])
        add(v, "Details", "inspector", "i")
        add(v, "Side by Side", "split", "\\")
        add(v, "Terminal", "terminal", "`", .control)
        v.addItem(.separator())
        let r = NSMenuItem(title: "Reload", action: #selector(reload(_:)), keyEquivalent: "r")
        r.target = self
        v.addItem(r)
        sys(v, "Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])
        let s = menu("Session")
        add(s, "Go to the One That Needs Me", "attention", "a", [.command, .shift])
        s.addItem(.separator())
        add(s, "Next Session", "next", String(UnicodeScalar(NSDownArrowFunctionKey)!), [.command, .option])
        add(s, "Previous Session", "prev", String(UnicodeScalar(NSUpArrowFunctionKey)!), [.command, .option])
        add(s, "Next Request", "nextTurn", String(UnicodeScalar(NSDownArrowFunctionKey)!), [.command, .control])
        add(s, "Previous Request", "prevTurn", String(UnicodeScalar(NSUpArrowFunctionKey)!), [.command, .control])
        s.addItem(.separator())
        add(s, "Stop Agent", "stop", ".")
        add(s, "Keep in View", "keepInView")
        add(s, "Suggestions & History…", "suggest", "s", [.command, .shift])
        add(s, "Prepare for Sleep…", "sleep", "l", [.command, .shift])
        let w = menu("Window")
        sys(w, "Minimize", #selector(NSWindow.performMiniaturize(_:)), "m")
        sys(w, "Zoom", #selector(NSWindow.performZoom(_:)))
        let h = menu("Help")
        add(h, "Baton Guide", "help", "?")
        add(h, "Keyboard Shortcuts", "keys", "/")
        add(h, "What Is New", "welcome")
        h.addItem(.separator())
        add(h, "Set Up Agents…", "first")
        add(h, "Report a Problem…", "report")
        NSApp.helpMenu = h
        NSApp.windowsMenu = w
        NSApp.mainMenu = bar
    }
}
/// WKUserContentController keeps its handlers alive; this breaks the cycle.
final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var t: App?
    init(_ t: App) { self.t = t }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { t?.userContentController(c, didReceive: m) }
}

// MARK: - Offscreen snapshots for visual checks: Baton --snapshot <url> <png> <WxH> [light|dark] [js] [wait seconds]
final class Snap: NSObject, WKNavigationDelegate {
    let a = CommandLine.arguments
    var web: WKWebView!, win: NSWindow!
    func start() {
        let s = a[4].split(separator: "x").compactMap { Double($0) }
        guard s.count == 2, let page = URL(string: a[2]), page.host != nil else {
            print("Baton --snapshot <address> <png> <width>x<height> [light|dark] [script] [seconds]")
            exit(2)
        }
        let r = NSRect(x: -9000, y: -9000, width: s[0], height: s[1])
        NSApp.appearance = NSAppearance(named: a.count > 5 && a[5] == "dark" ? .darkAqua : .aqua)
        win = NSWindow(contentRect: r, styleMask: .borderless, backing: .buffered, defer: false)
        let c = WKWebViewConfiguration()
        c.websiteDataStore = .nonPersistent()
        web = WKWebView(frame: NSRect(origin: .zero, size: r.size), configuration: c)
        web.navigationDelegate = self
        win.contentView = web
        win.orderFrontRegardless()
        web.load(URLRequest(url: page))
        // SLOW: tests/slow.ts
        DispatchQueue.main.asyncAfter(deadline: .now() + 40 * max(1, Double(ProcessInfo.processInfo.environment["SLOW"] ?? "") ?? 1)) {
            print("snapshot timeout")
            exit(2)
        }
    }
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
        w.evaluateJavaScript(
            "var s=document.createElement('style');s.textContent='*,*:before,*:after{animation:none!important;transition:none!important}';document.head.append(s)"
        )  // offscreen windows freeze animations at their first frame
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.1) {
            let go = {
                DispatchQueue.main.asyncAfter(deadline: .now() + (self.a.count > 7 ? Double(self.a[7])! : 0.9)) {
                    let c = WKSnapshotConfiguration()
                    c.afterScreenUpdates = true
                    w.takeSnapshot(with: c) { i, e in
                        guard let i, let t = i.tiffRepresentation,
                            let p = NSBitmapImageRep(data: t)?.representation(using: .png, properties: [:])
                        else {
                            print("snapshot failed", e ?? "")
                            exit(1)
                        }
                        try! p.write(to: URL(fileURLWithPath: self.a[3]))
                        exit(0)
                    }
                }
            }
            if self.a.count > 6, !self.a[6].isEmpty {
                w.callAsyncJavaScript(self.a[6], arguments: [:], in: nil, in: .page) { r in
                    switch r {
                    case .success(let v): print(v)
                    case .failure(let e): print("js:", (e as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? e.localizedDescription)
                    }
                    go()
                }
            } else {
                go()
            }
        }
    }
}
// MARK: - Without a window, for a Mac that is always on: Baton --host [a command of the core]
/// Started by launchd (scripts/host-daemon.sh). If the window has started a core already, this one waits for its end instead of being started again
/// and again. "Full Disk Access" of Baton.app holds here too (tried with launchd on 26 Dec 2026).
enum Headless {
    nonisolated(unsafe) static var child: pid_t = 0
    static func run() -> Never {
        for s in [SIGTERM, SIGINT, SIGHUP] { signal(s) { n in if Headless.child > 0 { kill(Headless.child, n) } else { exit(0) } } }
        // A core that the window has started goes on; this one takes over when it ends.
        let more = CommandLine.arguments.dropFirst(2)
        while more.isEmpty, let c = Core.info(), kill(c.pid, 0) == 0 { sleep(3) }
        guard let exe = Bundle.main.url(forAuxiliaryExecutable: "baton-core")?.path else { exit(1) }
        setenv("BATON_KEEP", "1", 1)
        _ = chdir(NSHomeDirectory())
        let args: [UnsafeMutablePointer<CChar>?] = ([exe] + more).map { strdup($0) } + [nil]
        guard posix_spawn(&child, exe, nil, nil, args, environ) == 0 else { exit(1) }
        var status: Int32 = 0
        while waitpid(child, &status, 0) == -1 && errno == EINTR {}
        exit(status & 0x7f == 0 ? (status >> 8) & 0xff : 1)
    }
}
if CommandLine.arguments.count > 1, CommandLine.arguments[1] == "--host" { Headless.run() }

let app = NSApplication.shared
if CommandLine.arguments.count > 4, CommandLine.arguments[1] == "--snapshot" {
    app.setActivationPolicy(.accessory)
    let s = Snap()
    DispatchQueue.main.async { s.start() }
    withExtendedLifetime(s) { app.run() }
} else if CommandLine.arguments.contains("--notifications") {
    // What macOS says about Baton's notifications. An answer that was given before comes back without a new question.
    app.setActivationPolicy(.prohibited)
    Task { @MainActor in
        let c = UNUserNotificationCenter.current()
        let n = await c.notificationSettings()
        print("status:", n.authorizationStatus.rawValue, "alerts:", n.alertSetting.rawValue, "center:", n.notificationCenterSetting.rawValue)
        if n.authorizationStatus != .notDetermined {
            do { print("asked again:", try await c.requestAuthorization(options: [.alert, .sound, .badge])) } catch { print("error:", error) }
        }
        exit(0)
    }
    app.run()
} else {
    let d = App()
    app.delegate = d
    app.setActivationPolicy(driven == nil ? .regular : .accessory)
    withExtendedLifetime(d) { app.run() }
}
