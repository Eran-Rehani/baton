// An agent that is kept in view: a small panel above other apps, as long as Baton itself is not in front. It says what the agent does, how far it
// has come, that it has finished, or that it needs the owner. Like the menu bar it only tells (core/glance.ts): a click opens the session, where
// the whole question stands.
import AppKit
import SwiftUI

struct FloatRow: Identifiable, Equatable {
    /// need, work or done
    let row: GlanceRow, state: String
    /// Chosen by the owner. Otherwise it stands there because everything does that works.
    let kept: Bool
    var id: String { row.id }
    init?(_ j: [String: Any]) {
        guard let r = GlanceRow(j) else { return nil }
        row = r
        state = j["state"] as? String ?? "work"
        kept = j["kept"] as? Bool ?? false
    }
}
final class InViewModel: ObservableObject {
    @Published var rows: [FloatRow] = []
    @Published var accent = "lime"
    /// The row below the pointer.
    @Published var over: String?
    /// Where each row stands, seen from the upper left corner of the panel.
    var places: [String: CGRect] = [:]
    var grown: (CGFloat) -> Void = { _ in }, open: (String) -> Void = { _ in }, off: (FloatRow) -> Void = { _ in }

    func at(_ p: CGPoint) -> FloatRow? { rows.first { places[$0.id]?.contains(p) ?? false } }
    /// The cross in the corner of a row lets it go. Everything else of it opens the session.
    func press(_ p: CGPoint) {
        guard let r = at(p), let b = places[r.id] else { return }
        p.x > b.maxX - 32 && p.y < b.minY + 30 ? off(r) : open(r.id)
    }
}
private struct Places: PreferenceKey {
    static let defaultValue: [String: CGRect] = [:]
    static func reduce(value: inout [String: CGRect], nextValue: () -> [String: CGRect]) { value.merge(nextValue()) { $1 } }
}
struct InViewView: View {
    @ObservedObject var m: InViewModel
    /// How long it has been at it, or a point for what is new. With the pointer on the row, the cross that lets it go.
    @ViewBuilder private func end(_ f: FloatRow) -> some View {
        if m.over == f.id {
            Image(systemName: "xmark").font(.system(size: 9.5, weight: .bold)).foregroundStyle(.secondary).frame(width: 14)
        } else if f.state == "work" {
            TimelineView(.periodic(from: .now, by: 1)) { t in
                Text(Say.span(t.date.timeIntervalSince(f.row.at))).font(.system(size: 11)).monospacedDigit().foregroundStyle(.secondary)
            }
        } else {
            Circle().fill(f.state == "need" ? Hue.need : Hue.mark(m.accent)).frame(width: 7, height: 7).frame(width: 14)
        }
    }
    private func row(_ f: FloatRow) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Tile(badge: f.row.badge, color: f.row.color).padding(.top, 1)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 8) {
                    Text(f.row.title).font(.system(size: 12.5, weight: .semibold)).lineLimit(1)
                    Spacer(minLength: 0)
                    end(f).frame(height: 15)
                }
                Text(f.row.text).font(.system(size: 11)).lineLimit(1)
                    .foregroundStyle(f.state == "need" ? AnyShapeStyle(Hue.need) : AnyShapeStyle(.secondary))
                if f.state != "done", f.row.all > 0 { StepBar(done: f.row.done, all: f.row.all, accent: m.accent).padding(.top, 5).padding(.bottom, 1) }
            }
        }
        .padding(.vertical, 8).padding(.horizontal, 10)
        .background(RoundedRectangle(cornerRadius: 13, style: .continuous).fill(Color.primary.opacity(m.over == f.id ? 0.075 : 0)))
        .background(GeometryReader { g in Color.clear.preference(key: Places.self, value: [f.id: g.frame(in: .named("panel"))]) })
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(f.row.title), \(f.row.text)")
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { m.open(f.id) }
        .accessibilityAction(named: "No longer in view") { m.off(f) }
    }
    var body: some View {
        VStack(spacing: 1) { ForEach(m.rows) { row($0) } }
            .padding(6)
            .frame(width: 308)
            .fixedSize(horizontal: false, vertical: true)
            .coordinateSpace(name: "panel")
            .onPreferenceChange(Places.self) { m.places = $0 }
            .background(GeometryReader { g in Color.clear.onAppear { m.grown(g.size.height) }.onChange(of: g.size.height) { _, h in m.grown(h) } })
    }
}
/// Takes the mouse itself. A press that stays is a click, and one that goes somewhere carries the panel along. And it looks for the pointer also while
/// another app is active, which the views inside it do not.
final class InViewHost: NSHostingView<InViewView> {
    private let m: InViewModel
    private var area: NSTrackingArea?
    init(_ m: InViewModel) {
        self.m = m
        super.init(rootView: InViewView(m: m))
    }
    required init(rootView: InViewView) { fatalError("not used") }
    required init?(coder: NSCoder) { fatalError("not used") }
    override func acceptsFirstMouse(for e: NSEvent?) -> Bool { true }
    override var mouseDownCanMoveWindow: Bool { false }
    private func spot(_ e: NSEvent) -> CGPoint {
        let p = convert(e.locationInWindow, from: nil)
        return isFlipped ? p : CGPoint(x: p.x, y: bounds.height - p.y)
    }
    override func mouseDown(with e: NSEvent) {
        while let n = window?.nextEvent(matching: [.leftMouseDragged, .leftMouseUp]) {
            if n.type == .leftMouseUp { return m.press(spot(n)) }
            let (a, b) = (n.locationInWindow, e.locationInWindow)
            if hypot(a.x - b.x, a.y - b.y) > 4 {
                window?.performDrag(with: e)
                return
            }
        }
    }
    override func rightMouseDown(with e: NSEvent) {
        guard let r = m.at(spot(e)) else { return }
        let menu = NSMenu()
        for (title, what) in [("Open in Baton", #selector(openIt(_:))), ("No Longer in View", #selector(letGo(_:)))] {
            let i = NSMenuItem(title: title, action: what, keyEquivalent: "")
            i.target = self
            i.representedObject = r.id
            menu.addItem(i)
        }
        NSMenu.popUpContextMenu(menu, with: e, for: self)
    }
    @objc private func openIt(_ i: NSMenuItem) { if let id = i.representedObject as? String { m.open(id) } }
    @objc private func letGo(_ i: NSMenuItem) { if let r = m.rows.first(where: { $0.id == i.representedObject as? String }) { m.off(r) } }
    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        area.map(removeTrackingArea)
        let a = NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .mouseMoved, .activeAlways, .inVisibleRect], owner: self)
        addTrackingArea(a)
        area = a
    }
    private func look(_ e: NSEvent) {
        let id = m.at(spot(e))?.id
        if m.over != id { m.over = id }
    }
    override func mouseEntered(with e: NSEvent) { look(e) }
    override func mouseMoved(with e: NSEvent) { look(e) }
    override func mouseExited(with e: NSEvent) { m.over = nil }
}
/// Never takes the keyboard: whoever writes in another app goes on writing there.
final class InViewPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}
final class InView {
    let m = InViewModel()
    private var panel: InViewPanel?, timer: Timer?
    /// What was put away by hand, and how it was then. It comes back as soon as something else happens in it.
    private var away: [String: String] = [:]
    private let load: () -> Void
    /// A test opens it far away from every screen, and nothing about its place is written down.
    private let unseen: Bool
    private(set) var shown = false
    var size: NSSize { panel?.frame.size ?? .zero }

    /// "letGo": the owner no longer wants to keep this session in view.
    init(unseen: Bool = false, load: @escaping () -> Void, open: @escaping (String) -> Void, letGo: @escaping (String) -> Void) {
        self.load = load
        self.unseen = unseen
        m.open = open
        m.off = { [weak self] f in
            guard let self else { return }
            self.away[f.id] = f.state
            if f.kept { letGo(f.id) }
            self.take(self.m.rows, accent: self.m.accent, front: false)
        }
        m.grown = { [weak self] h in self?.fit(h) }
    }
    /// What there is to show now. "front": Baton itself is the active app and shows all of it.
    func take(_ all: [FloatRow], accent: String, front: Bool) {
        let l = InView.left(all, away: &away)
        m.accent = accent
        // While it fades it keeps what it had.
        if !l.isEmpty, m.rows != l { withAnimation(.easeOut(duration: 0.2)) { m.rows = l } }
        l.isEmpty || front ? hide() : show()
    }
    /// Without what was put away and has not changed since.
    static func left(_ all: [FloatRow], away: inout [String: String]) -> [FloatRow] {
        away = away.filter { a in all.contains { $0.id == a.key && $0.state == a.value } }
        return all.filter { [away] f in away[f.id] == nil }
    }
    private func show() {
        guard !shown else { return }
        shown = true
        let p = panel ?? make()
        place(p)
        p.alphaValue = 0
        p.orderFrontRegardless()
        NSAnimationContext.runAnimationGroup {
            $0.duration = 0.22
            p.animator().alphaValue = 1
        }
        timer = Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in self?.load() }
    }
    func hide() {
        guard shown, let p = panel else { return }
        shown = false
        timer?.invalidate()
        timer = nil
        m.over = nil
        NSAnimationContext.runAnimationGroup(
            {
                $0.duration = 0.16
                p.animator().alphaValue = 0
            }, completionHandler: { [weak self] in if self?.shown == false { p.orderOut(nil) } })
    }
    private let name = "BatonInView"
    /// Where the owner has put it. The first time, and when that screen is gone, below the right end of the menu bar.
    private func place(_ p: NSPanel) {
        if unseen { return p.setFrameOrigin(NSPoint(x: -9000, y: -9000)) }
        let h = p.frame.height
        if p.setFrameUsingName(name), NSScreen.screens.contains(where: { $0.visibleFrame.contains(NSPoint(x: p.frame.midX, y: p.frame.maxY - 12)) }) {
            var f = p.frame
            f.origin.y += f.height - h
            f.size = NSSize(width: 308, height: h)
            p.setFrame(f, display: false)
        } else if let f = NSScreen.main?.visibleFrame {
            p.setFrameTopLeftPoint(NSPoint(x: f.maxX - p.frame.width - 14, y: f.maxY - 12))
        }
        p.setFrameAutosaveName(name)
    }
    /// It grows downwards in the upper half of the screen and upwards in the lower one, so that it stays where it was put.
    private func fit(_ h: CGFloat) {
        guard let p = panel, h > 0, abs(p.frame.height - h) > 0.5 else { return }
        var f = p.frame
        let low = p.screen.map { f.midY < $0.visibleFrame.midY } ?? false
        if !low { f.origin.y += f.height - h }
        f.size.height = h
        p.setFrame(f, display: true)
    }
    private func make() -> InViewPanel {
        let p = InViewPanel(
            contentRect: NSRect(x: 0, y: 0, width: 308, height: 60), styleMask: [.borderless, .nonactivatingPanel, .fullSizeContentView],
            backing: .buffered, defer: false)
        p.isOpaque = false
        p.backgroundColor = .clear
        p.hasShadow = true
        p.level = .floating
        p.hidesOnDeactivate = false
        p.isReleasedWhenClosed = false
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        p.setAccessibilityTitle("Agents in view")
        let host = InViewHost(m)
        p.contentView = Glass.around(host, corner: 19)
        panel = p
        fit(host.fittingSize.height)
        return p
    }
    /// For the tests: a click on this place, seen from the upper left corner, as it comes from the system.
    func click(_ x: CGFloat, _ y: CGFloat) {
        guard let p = panel, let host = InView.host(in: p.contentView) else { return }
        let at = NSPoint(x: x, y: p.frame.height - y)
        func event(_ t: NSEvent.EventType) -> NSEvent? {
            NSEvent.mouseEvent(
                with: t, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: p.windowNumber, context: nil,
                eventNumber: 0, clickCount: 1, pressure: 1)
        }
        guard let down = event(.leftMouseDown), let up = event(.leftMouseUp) else { return }
        NSApp.postEvent(up, atStart: true)
        host.mouseDown(with: down)
    }
    private static func host(in v: NSView?) -> InViewHost? {
        v as? InViewHost ?? v?.subviews.lazy.compactMap { host(in: $0) }.first
    }
}
