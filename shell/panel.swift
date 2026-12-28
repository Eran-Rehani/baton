// What Baton shows outside its window: the panel in the menu bar, and the field that opens above every other app. Both are native, so that they
// are there at once and take no memory for a second web page. Neither of them can approve anything: that needs the whole question in sight, so
// they open the session where it stands (core/glance.ts gives them what they show).
import AppKit
import SwiftUI

// MARK: - What there is to show
struct GlanceRow: Identifiable, Equatable {
    let id: String, title: String, badge: String, color: String, text: String, at: Date, done: Int, all: Int
    init?(_ j: [String: Any]) {
        guard let uid = j["uid"] as? String else { return nil }
        let todo = j["todo"] as? [Int] ?? []
        id = uid
        title = j["title"] as? String ?? ""
        badge = j["badge"] as? String ?? ""
        color = j["color"] as? String ?? "gray"
        text = j["text"] as? String ?? ""
        at = Date(timeIntervalSince1970: (j["at"] as? Double ?? 0) / 1000)
        done = todo.first ?? 0
        all = todo.count > 1 ? todo[1] : 0
    }
}
struct GlanceCap: Identifiable, Equatable {
    let id: String, label: String, badge: String, color: String, week: Double?, five: Double?, resetsAt: Date?, stale: Bool, first: Bool,
        out: Bool
    init?(_ j: [String: Any]) {
        guard let a = j["id"] as? String else { return nil }
        id = a
        label = j["label"] as? String ?? a
        badge = j["badge"] as? String ?? ""
        color = j["color"] as? String ?? "gray"
        week = j["week"] as? Double
        five = j["five"] as? Double
        resetsAt = (j["resetsAt"] as? Double).map { Date(timeIntervalSince1970: $0 / 1000) }
        stale = j["stale"] as? Bool ?? false
        first = j["first"] as? Bool ?? false
        out = j["out"] as? Bool ?? false
    }
    /// The smaller of both windows is what stops the work.
    var least: Double? { [week, five].compactMap { $0 }.min() }
}
/// The last hours: for every account its rows, and in each row what ran one after the other, in minutes since the beginning. The third number
/// says that it stood still, because it had asked the owner something.
struct GlanceDay: Equatable {
    struct Lane: Equatable { let color: String, rows: [[[Double]]] }
    let from: Date, at: Date, lanes: [Lane]
    init?(_ j: [String: Any]?) {
        guard let j, let f = j["from"] as? Double, let a = j["at"] as? Double, a > f, let l = j["lanes"] as? [[String: Any]], !l.isEmpty
        else { return nil }
        from = Date(timeIntervalSince1970: f / 1000)
        at = Date(timeIntervalSince1970: a / 1000)
        lanes = l.map { Lane(color: $0["color"] as? String ?? "gray", rows: $0["rows"] as? [[[Double]]] ?? []) }
    }
    var minutes: Double { at.timeIntervalSince(from) / 60 }
    var rows: Int { lanes.reduce(0) { $0 + $1.rows.count } }
    /// Every third hour. A midnight has the name of its day.
    var marks: [(minute: Double, name: String, day: Bool)] {
        let c = Calendar.current
        guard var t = c.nextDate(after: from, matching: DateComponents(minute: 0), matchingPolicy: .nextTime) else { return [] }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_GB")
        f.dateFormat = "EEE"
        var out: [(Double, String, Bool)] = []
        while t < at {
            let h = c.component(.hour, from: t)
            if h % 3 == 0 { out.append((t.timeIntervalSince(from) / 60, h == 0 ? f.string(from: t) : String(format: "%02d", h), h == 0)) }
            t = t.addingTimeInterval(3600)
        }
        return out
    }
}
final class GlanceModel: ObservableObject {
    @Published var needs: [GlanceRow] = []
    @Published var working: [GlanceRow] = []
    @Published var done: [GlanceRow] = []
    @Published var counts = [0, 0, 0]
    @Published var caps: [GlanceCap] = []
    @Published var day: GlanceDay?
    /// What stands above other apps (inview.swift), and whether anything ever will.
    var float: [FloatRow] = [], floats = false
    @Published var next: String?
    @Published var nextAt: Date?
    @Published var accent = "lime"
    /// Nothing has answered yet, or the connection is lost.
    @Published var known = false
    func take(_ j: [String: Any]) {
        let rows = { (k: String) in (j[k] as? [[String: Any]] ?? []).compactMap(GlanceRow.init) }
        needs = rows("needs")
        working = rows("working")
        done = rows("done")
        let c = j["counts"] as? [String: Any] ?? [:]
        counts = ["needs", "working", "done"].map { c[$0] as? Int ?? 0 }
        caps = (j["caps"] as? [[String: Any]] ?? []).compactMap(GlanceCap.init)
        day = GlanceDay(j["day"] as? [String: Any])
        float = (j["float"] as? [[String: Any]] ?? []).compactMap(FloatRow.init)
        floats = j["floats"] as? Bool ?? false
        let n = j["next"] as? [String: Any]
        next = n?["label"] as? String
        nextAt = (n?["at"] as? Double).map { Date(timeIntervalSince1970: $0 / 1000) }
        accent = (j["look"] as? [String: Any])?["accent"] as? String ?? accent
        known = true
    }
    /// The same words as on the page "Now".
    var head: String {
        let (n, w, d) = (counts[0], counts[1], counts[2])
        return !known ? "Baton is starting" : n > 0 ? "\(n) \(n == 1 ? "needs" : "need") you" : w > 0 ? "\(w) working" : d > 0 ? "\(d) finished" : "All quiet"
    }
    var rest: String {
        let (n, w, d) = (counts[0], counts[1], counts[2])
        var l: [String] = []
        if n > 0, w > 0 { l.append("\(w) working") }
        if n > 0 || w > 0, d > 0 { l.append("\(d) finished") }
        if l.isEmpty, let next, let nextAt { l.append("\(Say.clock(nextAt)) \(next)") }
        return l.joined(separator: ", ")
    }
}
enum Say {
    static func clock(_ d: Date) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_GB")
        f.dateFormat = Calendar.current.isDateInToday(d) ? "HH:mm" : "EEE HH:mm"
        return f.string(from: d)
    }
    /// "4m", "2h 5m", "3d": as in the window.
    static func span(_ t: TimeInterval) -> String {
        let s = max(0, Int(t)), m = s / 60, h = m / 60
        return s < 60 ? "\(s)s" : m < 60 ? "\(m)m" : h < 48 ? (h < 10 && m % 60 > 0 ? "\(h)h \(m % 60)m" : "\(h)h") : "\(h / 24)d"
    }
}

// MARK: - Colours: the same as in ui/styles/base.css
enum Hue {
    private static func rgb(_ h: UInt32) -> NSColor {
        NSColor(
            srgbRed: CGFloat(h >> 16 & 255) / 255, green: CGFloat(h >> 8 & 255) / 255, blue: CGFloat(h & 255) / 255, alpha: 1)
    }
    static func both(_ light: UInt32, _ dark: UInt32) -> NSColor {
        NSColor(name: nil) { $0.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? rgb(dark) : rgb(light) }
    }
    private static let account: [String: (NSColor, NSColor)] = [
        "blue": (both(0x2f7bea, 0x4a92f7), both(0x1d5fc4, 0x93c0ff)), "orange": (both(0xf0692c, 0xea7440), both(0xb8430c, 0xffa67f)),
        "purple": (both(0x7c5cf0, 0x9887f5), both(0x5b3bd1, 0xc3baff)), "green": (both(0x12a87b, 0x22ab83), both(0x08704f, 0x74dfb9)),
        "amber": (both(0xd99a00, 0xc48d12), both(0x7e5700, 0xf2c661)), "rose": (both(0xe0669a, 0xdd6394), both(0xad3569, 0xf8a5c5)),
        "gray": (both(0x868e9b, 0x7f8896), both(0x555d6a, 0xa8b0bd)),
    ]
    static func of(_ name: String) -> Color { Color(nsColor: (account[name] ?? account["gray"]!).0) }
    static func ink(_ name: String) -> Color { Color(nsColor: (account[name] ?? account["gray"]!).1) }
    private static let marks: [String: NSColor] = [
        "lime": both(0x6aa50f, 0xa9e52f), "teal": both(0x14a897, 0x41d1be), "blue": both(0x1f6bf0, 0x5b9cff), "violet": both(0x7350f2, 0xa78fff),
        "rose": both(0xd6336c, 0xff7aa6), "amber": both(0xe39a0b, 0xffbf3a), "graphite": both(0x4a5261, 0xcdd2da),
    ]
    static func mark(_ accent: String) -> Color { Color(nsColor: marks[accent] ?? marks["lime"]!) }
    static let need = Color(nsColor: both(0xd92d3a, 0xff6b70)), low = Color(nsColor: both(0xe0930c, 0xe5a12a))
}

// MARK: - The mark: a relay baton in motion, from ui/icons.tsx
enum Mark {
    /// In a box of 24, with y downwards as in the interface.
    static let trail: Path = {
        var p = Path()
        p.move(to: CGPoint(x: 3, y: 15.8))
        p.addCurve(to: CGPoint(x: 17.4, y: 4.4), control1: CGPoint(x: 5.4, y: 8.6), control2: CGPoint(x: 10.6, y: 4.6))
        return p
    }()
    static let baton: Path = {
        var p = Path()
        p.move(to: CGPoint(x: 7.6, y: 19))
        p.addLine(to: CGPoint(x: 19, y: 7.6))
        return p
    }()
    /// For the menu bar. The trail is bright while agents work. Somebody who needs the owner is a red dot, so the picture has its own colours then.
    static func bar(needs: Bool, busy: Bool) -> NSImage {
        let i = NSImage(size: NSSize(width: 20, height: 18), flipped: true) { _ in
            guard let c = NSGraphicsContext.current?.cgContext else { return false }
            let ink = needs ? NSColor.labelColor : .black
            c.translateBy(x: 0.6, y: 0)
            c.scaleBy(x: 0.76, y: 0.76)
            c.setLineCap(.round)
            c.addPath(trail.cgPath)
            c.setLineWidth(2.7)
            c.setStrokeColor(ink.withAlphaComponent(busy ? 1 : 0.42).cgColor)
            c.strokePath()
            c.addPath(baton.cgPath)
            c.setLineWidth(5)
            c.setStrokeColor(ink.cgColor)
            c.strokePath()
            if needs {
                c.setBlendMode(.clear)
                c.fillEllipse(in: CGRect(x: 14.6, y: 12.6, width: 10.4, height: 10.4))
                c.setBlendMode(.normal)
                c.setFillColor(NSColor.systemRed.cgColor)
                c.fillEllipse(in: CGRect(x: 16.2, y: 14.2, width: 7.2, height: 7.2))
            }
            return true
        }
        i.isTemplate = !needs
        return i
    }
}
struct MarkView: View {
    var accent = "lime"
    var body: some View {
        Canvas { c, s in
            c.scaleBy(x: s.width / 24, y: s.height / 24)
            c.stroke(Mark.trail, with: .color(Hue.mark(accent)), style: StrokeStyle(lineWidth: 2.6, lineCap: .round))
            c.stroke(Mark.baton, with: .color(.primary), style: StrokeStyle(lineWidth: 4.8, lineCap: .round))
        }
        .accessibilityHidden(true)
    }
}

// MARK: - Parts
struct Tile: View {
    let badge: String, color: String
    var body: some View {
        Text(badge)
            .font(.system(size: 9.5, weight: .bold, design: .rounded))
            .foregroundStyle(Hue.ink(color))
            .frame(width: 25, height: 19)
            .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(Hue.of(color).opacity(0.19)))
            .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(Hue.of(color).opacity(0.34), lineWidth: 0.5))
    }
}
/// Outside the week, inside the five hours, as on the page "Capacity".
struct Gauge2: View {
    let cap: GlanceCap
    private func ring(_ v: Double?, _ size: CGFloat, _ alpha: Double) -> some View {
        let left = v ?? 0
        return ZStack {
            Circle().stroke(Color.primary.opacity(0.09), lineWidth: 4.5)
            Circle().trim(from: 0, to: left / 100)
                .stroke(
                    left <= 5 ? Hue.need : left <= 20 ? Hue.low : Hue.of(cap.color).opacity(alpha), style: StrokeStyle(lineWidth: 4.5, lineCap: .round)
                )
                .rotationEffect(.degrees(-90))
        }
        .frame(width: size, height: size)
    }
    var body: some View {
        VStack(spacing: 7) {
            ZStack {
                ring(cap.week ?? cap.five, 47.5, 1)
                if cap.week != nil, cap.five != nil { ring(cap.five, 36, 0.5) }
                Text(cap.least.map { "\(Int($0))" } ?? "–").font(.system(size: 13, weight: .bold, design: .rounded)).monospacedDigit()
            }
            .frame(width: 52, height: 52)
            .opacity(cap.stale ? 0.45 : 1)
            HStack(spacing: 4) {
                Text(cap.badge).font(.system(size: 9.5, weight: .bold, design: .rounded)).foregroundStyle(Hue.ink(cap.color))
                if let r = cap.resetsAt, r > Date() {
                    Text(Say.span(r.timeIntervalSinceNow).split(separator: " ").first.map(String.init) ?? "")
                        .font(.system(size: 10.5, weight: cap.first ? .semibold : .regular)).monospacedDigit()
                        .foregroundStyle(cap.first ? AnyShapeStyle(Color.primary) : AnyShapeStyle(.secondary))
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(cap.label), \(cap.least.map { "\(Int($0)) percent left" } ?? "unknown")")
        .help(
            cap.out
                ? "\(cap.label) is signed out"
                : "\(cap.label): " + [cap.week.map { "\(Int($0))% of the week left" }, cap.five.map { "\(Int($0))% of the 5 hours" }].compactMap { $0 }
                    .joined(separator: ", ") + (cap.first ? ". Use it first" : ""))
    }
}
/// Who worked when, up to this moment at the right end: the small picture of the page "Now".
struct DayStrip: View {
    let day: GlanceDay, accent: String
    private let row: CGFloat = 7, gap: CGFloat = 3, foot: CGFloat = 17, top: CGFloat = 5
    var body: some View {
        Canvas { c, s in
            let w = s.width - 5, end = s.height - foot
            func x(_ m: Double) -> CGFloat { CGFloat(max(0, min(day.minutes, m)) / day.minutes) * w }
            for m in day.marks {
                let p = x(m.minute)
                c.fill(Path(CGRect(x: p, y: top, width: 0.5, height: end - top)), with: .color(.primary.opacity(m.day ? 0.24 : 0.1)))
                guard p > 7, p < w - 9 else { continue }
                c.draw(
                    Text(m.name).font(.system(size: 9.5, weight: m.day ? .semibold : .regular).monospacedDigit()).foregroundColor(.secondary),
                    at: CGPoint(x: p, y: end + 9))
            }
            var y = top + 1
            for l in day.lanes {
                for r in l.rows {
                    for p in r where p.count > 2 {
                        let a = x(p[0]), b = max(a + 2.5, x(p[1]))
                        c.fill(
                            Path(roundedRect: CGRect(x: a, y: y, width: b - a, height: row - 2), cornerRadius: 2.5),
                            with: .color(p[2] > 0 ? Hue.need : Hue.of(l.color)))
                    }
                    y += row
                }
                y += gap
            }
            c.fill(Path(CGRect(x: w + 1, y: 3, width: 1.5, height: end - 3)), with: .color(Hue.mark(accent)))
            c.fill(Path(ellipseIn: CGRect(x: w - 1, y: 0, width: 5.5, height: 5.5)), with: .color(Hue.mark(accent)))
        }
        .frame(height: top + CGFloat(day.rows) * row + CGFloat(max(0, day.lanes.count - 1)) * gap + foot)
        .accessibilityLabel("When each account worked in the last \(Int((day.minutes / 60).rounded())) hours")
    }
}
struct StepBar: View {
    let done: Int, all: Int, accent: String
    var body: some View {
        HStack(spacing: 2.5) {
            ForEach(0..<min(all, 14), id: \.self) { i in
                Capsule().fill(i * all < done * min(all, 14) ? AnyShapeStyle(Hue.mark(accent)) : AnyShapeStyle(Color.primary.opacity(0.12))).frame(height: 3)
            }
        }
        .accessibilityLabel("\(done) of \(all) tasks done")
    }
}
struct RowButton<C: View>: View {
    let go: () -> Void
    @ViewBuilder let content: () -> C
    @State private var over = false
    var body: some View {
        Button(action: go) {
            content()
                .padding(.vertical, 6).padding(.horizontal, 9)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(Color.primary.opacity(over ? 0.075 : 0)))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain).onHover { over = $0 }
    }
}

// MARK: - The panel
struct GlanceView: View {
    enum Kind { case need, work, done }
    @ObservedObject var m: GlanceModel
    /// Without a session: just the window.
    let open: (String?) -> Void, act: (String) -> Void
    private func row(_ r: GlanceRow, _ k: Kind) -> some View {
        RowButton(go: { open(r.id) }) {
            HStack(spacing: 10) {
                Tile(badge: r.badge, color: r.color)
                VStack(alignment: .leading, spacing: 2) {
                    Text(r.title).font(.system(size: 13, weight: .medium)).lineLimit(1)
                    if !r.text.isEmpty {
                        Text(r.text).font(.system(size: 11)).lineLimit(1)
                            .foregroundStyle(k == .need ? AnyShapeStyle(Hue.need) : AnyShapeStyle(.secondary))
                    }
                    if k == .work, r.all > 0 { StepBar(done: r.done, all: r.all, accent: m.accent).padding(.top, 3) }
                }
                Spacer(minLength: 4)
                if k == .done {
                    Circle().fill(Hue.mark(m.accent)).frame(width: 7, height: 7)
                } else {
                    TimelineView(.periodic(from: .now, by: 1)) { t in
                        Text(Say.span(t.date.timeIntervalSince(r.at))).font(.system(size: 11)).monospacedDigit().foregroundStyle(.secondary)
                    }
                }
            }
        }
    }
    private func part(_ name: String, _ l: [GlanceRow], _ all: Int, _ k: Kind) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack {
                Text(name)
                Spacer()
                if all > l.count { Text("\(all - l.count) more") }
            }
            .font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary).padding(.horizontal, 9).padding(.bottom, 2)
            ForEach(l) { row($0, k) }
        }
    }
    private func tool(_ icon: String, _ name: String, _ what: String, keys: String = "") -> some View {
        RowButton(go: { act(what) }) {
            HStack(spacing: 8) {
                Image(systemName: icon).font(.system(size: 12, weight: .medium)).frame(width: 16).foregroundStyle(.secondary)
                Text(name).font(.system(size: 12.5, weight: .medium))
                Spacer(minLength: 0)
                Text(keys).font(.system(size: 11)).foregroundStyle(.tertiary)
            }
        }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 13) {
            HStack(spacing: 11) {
                MarkView(accent: m.accent).frame(width: 25, height: 25)
                VStack(alignment: .leading, spacing: 1) {
                    Text(m.head).font(.system(size: 15, weight: .bold)).foregroundStyle(m.counts[0] > 0 ? AnyShapeStyle(Hue.need) : AnyShapeStyle(.primary))
                    if !m.rest.isEmpty { Text(m.rest).font(.system(size: 11.5)).foregroundStyle(.secondary).lineLimit(1) }
                }
                Spacer()
            }
            .padding(.horizontal, 9)
            if !m.needs.isEmpty { part("Needs you", m.needs, m.counts[0], .need) }
            if !m.working.isEmpty { part("Working", m.working, m.counts[1], .work) }
            if !m.done.isEmpty { part("Finished", m.done, m.counts[2], .done) }
            if let d = m.day {
                RowButton(go: { act("relay") }) {
                    VStack(alignment: .leading, spacing: 5) {
                        Text("Last \(Int((d.minutes / 60).rounded())) hours").font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary)
                        DayStrip(day: d, accent: m.accent)
                    }
                }
            }
            if !m.caps.isEmpty {
                HStack(spacing: 0) { ForEach(m.caps.prefix(5)) { Gauge2(cap: $0).frame(maxWidth: .infinity) } }
                    .padding(.vertical, 12)
                    .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.primary.opacity(0.045)))
                    .padding(.horizontal, 5)
                    .onTapGesture { act("capacity") }
            }
            VStack(spacing: 0) {
                tool("plus", "New session", "new")
                tool("bolt", "Quick entry", "quick", keys: "⌃⌥⌘Space")
                tool("macwindow", "Open Baton", "open", keys: "⌃⌥⌘B")
            }
        }
        .padding(.horizontal, 7).padding(.top, 15).padding(.bottom, 8)
        .frame(width: 336)
        .fixedSize(horizontal: false, vertical: true)
    }
}
/// The picture in the menu bar and the panel below it.
final class MenuBar: NSObject, NSPopoverDelegate {
    private var item: NSStatusItem?, pop = NSPopover(), timer: Timer?, seen = (0, 0), closed = -1.0
    private let model: GlanceModel, load: () -> Void, open: (String?) -> Void, act: (String) -> Void
    init(_ m: GlanceModel, load: @escaping () -> Void, open: @escaping (String?) -> Void, act: @escaping (String) -> Void) {
        (model, self.load, self.open, self.act) = (m, load, open, act)
        super.init()
        pop.behavior = .transient
        pop.delegate = self
    }
    var on: Bool { item != nil }
    func set(_ on: Bool) {
        guard on != self.on else { return }
        if !on {
            pop.close()
            item.map { NSStatusBar.system.removeStatusItem($0) }
            item = nil
            return
        }
        let i = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        i.autosaveName = "Baton"
        i.button?.target = self
        i.button?.action = #selector(press)
        i.button?.sendAction(on: [.leftMouseUp, .rightMouseUp])
        i.button?.imagePosition = .imageLeading
        item = i
        draw()
    }
    func show(needs: Int, busy: Int) {
        guard seen != (needs, busy) else { return }
        seen = (needs, busy)
        draw()
        if pop.isShown { load() }
    }
    private func draw() {
        guard let b = item?.button else { return }
        let (n, w) = seen
        b.image = Mark.bar(needs: n > 0, busy: w > 0)
        b.title = n > 0 ? " \(n)" : ""
        b.font = .monospacedDigitSystemFont(ofSize: 12, weight: .semibold)
        b.setAccessibilityLabel("Baton, " + (n > 0 ? "\(n) \(n == 1 ? "needs" : "need") you" : w > 0 ? "\(w) working" : "all quiet"))
    }
    @objc private func press() {
        if NSApp.currentEvent?.type == .rightMouseUp { return act("open") }
        if pop.isShown { return pop.close() }
        // Pressing the button closes an open panel already, as every click outside it does. Letting go of it must not open it again.
        guard ProcessInfo.processInfo.systemUptime - closed > 0.35, let b = item?.button else { return }
        load()
        let v = NSHostingController(
            rootView: GlanceView(
                m: model,
                open: { [weak self] u in
                    self?.pop.close()
                    self?.open(u)
                },
                act: { [weak self] a in
                    self?.pop.close()
                    self?.act(a)
                }))
        v.sizingOptions = .preferredContentSize
        pop.contentViewController = v
        pop.show(relativeTo: b.bounds, of: b, preferredEdge: .minY)
        pop.contentViewController?.view.window?.makeKey()
        timer = Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in self?.load() }
    }
    func popoverWillClose(_ n: Notification) { closed = ProcessInfo.processInfo.systemUptime }
    /// Nothing is asked for, and nothing is kept, while nobody looks.
    func popoverDidClose(_ n: Notification) {
        timer?.invalidate()
        timer = nil
        pop.contentViewController = nil
    }
}

// MARK: - The field above every other app
final class QuickModel: ObservableObject {
    @Published var text = ""
    @Published var said = ""
    @Published var accent = "lime"
    @Published var first: GlanceCap?
    var start: () -> Void = {}, keep: () -> Void = {}, off: () -> Void = {}, grown: (CGFloat) -> Void = { _ in }
}
struct QuickView: View {
    @ObservedObject var m: QuickModel
    @FocusState private var here: Bool
    private func hint(_ k: String, _ t: String) -> some View {
        HStack(spacing: 6) {
            Text(k).font(.system(size: 11, weight: .medium)).padding(.horizontal, 6).padding(.vertical, 2.5)
                .background(RoundedRectangle(cornerRadius: 5.5, style: .continuous).fill(Color.primary.opacity(0.09)))
            Text(t).font(.system(size: 12))
        }
        .foregroundStyle(.secondary)
    }
    var body: some View {
        VStack(spacing: 0) {
            HStack(alignment: .top, spacing: 15) {
                MarkView(accent: m.accent).frame(width: 27, height: 27).padding(.top, 1)
                TextField("What should be done?", text: $m.text, axis: .vertical)
                    .textFieldStyle(.plain).font(.system(size: 22, weight: .regular)).lineLimit(1...7).focused($here).onSubmit { m.start() }
            }
            .padding(.leading, 22).padding(.trailing, 24).padding(.top, 21).padding(.bottom, 17)
            HStack(spacing: 18) {
                if m.said.isEmpty {
                    hint("⏎", "New session")
                    hint("⌘⏎", "Keep as an idea")
                    Spacer()
                    if let c = m.first {
                        HStack(spacing: 7) {
                            Tile(badge: c.badge, color: c.color)
                            Text(c.least.map { "\(Int($0))% left" } ?? "").font(.system(size: 12)).monospacedDigit().foregroundStyle(.secondary)
                        }
                        .help("The agent to use first")
                    }
                } else {
                    Text(m.said).font(.system(size: 12.5, weight: .medium)).foregroundStyle(.secondary)
                    Spacer()
                }
            }
            .frame(height: 22).padding(.horizontal, 22).padding(.bottom, 15)
        }
        .frame(width: 640)
        .fixedSize(horizontal: false, vertical: true)
        .background(GeometryReader { g in Color.clear.onAppear { m.grown(g.size.height) }.onChange(of: g.size.height) { _, h in m.grown(h) } })
        .onAppear { here = true }
    }
}
/// Takes the keyboard without making Baton the active app, so that one is back where one was as soon as it closes.
final class QuickPanel: NSPanel {
    var keep: () -> Void = {}, off: () -> Void = {}
    override var canBecomeKey: Bool { true }
    override func cancelOperation(_ s: Any?) { off() }
    override func resignKey() {
        super.resignKey()
        off()
    }
    override func performKeyEquivalent(with e: NSEvent) -> Bool {
        if e.modifierFlags.contains(.command), e.keyCode == 36 || e.keyCode == 76 {
            keep()
            return true
        }
        return super.performKeyEquivalent(with: e)
    }
}
final class Quick {
    let m = QuickModel()
    private var panel: QuickPanel?
    /// Opens the window with what was typed. Baton asks there which agent does it.
    var start: (String) -> Void = { _ in }
    /// Keeps it as an idea. Nil when nobody has answered.
    var keep: (String) async -> Bool = { _ in false }
    var shown: Bool { panel?.isVisible ?? false }

    init() {
        m.start = { [weak self] in self?.begin() }
        m.keep = { [weak self] in self?.store() }
        m.off = { [weak self] in self?.close() }
        m.grown = { [weak self] h in self?.fit(h) }
    }
    func toggle() { shown ? close() : open() }
    func open() {
        let p = panel ?? make()
        m.said = ""
        let s = NSScreen.screens.first { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) } ?? NSScreen.main
        if let f = s?.visibleFrame { p.setFrameTopLeftPoint(NSPoint(x: f.midX - p.frame.width / 2, y: f.maxY - f.height * 0.2)) }
        p.alphaValue = 0
        p.makeKeyAndOrderFront(nil)
        NSAnimationContext.runAnimationGroup {
            $0.duration = 0.13
            p.animator().alphaValue = 1
        }
    }
    /// What was typed and not sent stays for the next time.
    func close() {
        guard let p = panel, p.isVisible else { return }
        panel = nil
        NSAnimationContext.runAnimationGroup(
            {
                $0.duration = 0.1
                p.animator().alphaValue = 0
            }, completionHandler: { p.orderOut(nil) })
    }
    func begin() {
        let t = m.text.trimmingCharacters(in: .whitespacesAndNewlines)
        m.text = ""
        close()
        start(t)
    }
    func store() {
        let t = m.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        Task { @MainActor in
            guard await self.keep(t) else {
                self.m.said = "Baton does not answer. Nothing was kept yet."
                return
            }
            self.m.text = ""
            self.m.said = "Kept under Ideas"
            try? await Task.sleep(for: .milliseconds(850))
            self.close()
        }
    }
    private func fit(_ h: CGFloat) {
        guard let p = panel, abs(p.frame.height - h) > 0.5 else { return }
        var f = p.frame
        f.origin.y += f.height - h
        f.size.height = h
        p.setFrame(f, display: true)
    }
    private func make() -> QuickPanel {
        let p = QuickPanel(
            contentRect: NSRect(x: 0, y: 0, width: 640, height: 110), styleMask: [.borderless, .nonactivatingPanel, .fullSizeContentView],
            backing: .buffered, defer: false)
        p.isOpaque = false
        p.backgroundColor = .clear
        p.hasShadow = true
        p.level = .floating
        p.hidesOnDeactivate = false
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
        p.keep = { [weak self] in self?.store() }
        p.off = { [weak self] in self?.close() }
        let host = NSHostingView(rootView: QuickView(m: m))
        p.contentView = Glass.around(host, corner: 24)
        panel = p
        return p
    }
}
/// The material of the system: glass from macOS 26 on, and before that the one of its menus.
enum Glass {
    static func around(_ v: NSView, corner: CGFloat) -> NSView {
        v.translatesAutoresizingMaskIntoConstraints = false
        if #available(macOS 26.0, *) {
            let g = NSGlassEffectView()
            g.cornerRadius = corner
            g.contentView = v
            return g
        }
        let fx = NSVisualEffectView()
        fx.material = .popover
        fx.state = .active
        fx.blendingMode = .behindWindow
        fx.wantsLayer = true
        fx.layer?.cornerRadius = corner
        fx.layer?.cornerCurve = .continuous
        fx.layer?.masksToBounds = true
        fx.addSubview(v)
        NSLayoutConstraint.activate([
            v.leadingAnchor.constraint(equalTo: fx.leadingAnchor), v.trailingAnchor.constraint(equalTo: fx.trailingAnchor),
            v.topAnchor.constraint(equalTo: fx.topAnchor), v.bottomAnchor.constraint(equalTo: fx.bottomAnchor),
        ])
        return fx
    }
}
/// A picture of one of these views, for the tests: nothing of it appears on the screen.
@MainActor func picture(_ v: some View, dark: Bool, to file: URL) -> Bool {
    let look = NSAppearance(named: dark ? .darkAqua : .aqua),
        h = NSHostingView(rootView: v.background(Color(nsColor: Hue.both(0xf4f5f8, 0x22262e))).environment(\.colorScheme, dark ? .dark : .light)),
        w = NSWindow(contentRect: NSRect(origin: NSPoint(x: -9000, y: -9000), size: h.fittingSize), styleMask: .borderless, backing: .buffered, defer: false)
    w.isReleasedWhenClosed = false
    w.appearance = look
    w.contentView = h
    h.layoutSubtreeIfNeeded()
    guard let r = h.bitmapImageRepForCachingDisplay(in: h.bounds) else { return false }
    look?.performAsCurrentDrawingAppearance { h.cacheDisplay(in: h.bounds, to: r) }
    guard let d = r.representation(using: .png, properties: [:]) else { return false }
    return (try? d.write(to: file)) != nil
}
