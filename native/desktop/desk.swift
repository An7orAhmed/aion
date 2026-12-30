import AppKit

struct Window {
  let app: NSRunningApplication
  let element: Element
  var name: String { app.localizedName ?? app.bundleIdentifier ?? "App" }
}

final class Desk {
  private static let maxRefs = 20000
  private static let webWakeSeconds = 8.0
  private var refs: [String: (item: Item, window: Element)] = [:]
  private var ids: [Element: String] = [:]
  private var windows: [String: Element] = [:]
  private var windowIds: [Element: String] = [:]
  private var lastRef = 0
  private var lastWindow = 0
  private var awake: [(app: Element, name: String)] = []
  private var checked: Set<pid_t> = []

  func apps() -> [NSRunningApplication] {
    NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && !$0.isTerminated }
  }

  func windowsOf(_ app: NSRunningApplication) -> [Element] {
    Element.app(app.processIdentifier).elements("AXWindows").filter { $0.text("AXRole") == "AXWindow" }
  }

  func mainWindow(of app: NSRunningApplication) -> Element? {
    let root = Element.app(app.processIdentifier)
    let named = ["AXFocusedWindow", "AXMainWindow"].compactMap(root.element)
    return (named + windowsOf(app)).first { $0.text("AXRole") == "AXWindow" }
  }

  func id(of window: Element) -> String {
    if let known = windowIds[window] { return known }
    lastWindow += 1
    let id = "w\(lastWindow)"
    windows[id] = window
    windowIds[window] = id
    return id
  }

  func window(_ wanted: String) throws -> Window {
    let word = wanted.trimmingCharacters(in: .whitespaces)
    if let element = windows[word] {
      guard element.isAlive, let app = NSRunningApplication(processIdentifier: element.pid) else { throw Refusal("Window \(word) is closed. Use desktop.windows") }
      return Window(app: app, element: element)
    }
    let lower = word.lowercased()
    let named = apps().filter { [$0.localizedName, $0.bundleIdentifier].contains { $0?.lowercased() == lower } }
    let near = named.isEmpty ? apps().filter { ($0.localizedName ?? "").lowercased().contains(lower) } : named
    guard !lower.isEmpty, near.count == 1, let app = near.first else {
      throw Refusal(near.count > 1 ? "\(word) fits \(near.compactMap(\.localizedName).joined(separator: ", ")). Use the full name" : "\(word) is not open. Use desktop.windows or desktop.open")
    }
    guard let element = mainWindow(of: app) else { throw Refusal("\(app.localizedName ?? word) has no open window") }
    return Window(app: app, element: element)
  }

  func ref(_ item: Item, in window: Element) -> String {
    if let id = ids[item.element] {
      refs[id] = (item, window)
      return id
    }
    if ids.count > Desk.maxRefs {
      ids = [:]
      refs = [:]
    }
    lastRef += 1
    let id = "e\(lastRef)"
    ids[item.element] = id
    refs[id] = (item, window)
    return id
  }

  func item(_ id: String) throws -> (item: Item, window: Window) {
    guard let known = refs[id] else { throw Refusal("\(id) is not known. Use desktop.look first") }
    guard known.item.element.isAlive, known.window.isAlive, let app = NSRunningApplication(processIdentifier: known.window.pid) else { throw Refusal("\(id) is gone. Use desktop.look again") }
    guard let now = Tree.read(known.item.element) else { throw Refusal("\(id) does not answer. Use desktop.look again") }
    let isSame = now.kind == known.item.kind && (now.name.isEmpty || now.name == known.item.name || known.item.kind == "row")
    guard isSame else { throw Refusal("\(id) is now \(now.kind) \"\(now.name)\". Use desktop.look again") }
    return (known.item, Window(app: app, element: known.window))
  }

  func isChromium(_ app: NSRunningApplication) -> Bool {
    guard let folder = app.bundleURL?.appendingPathComponent("Contents/Frameworks") else { return false }
    let files = FileManager.default
    let frameworks = (try? files.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
    return frameworks.contains { framework in
      framework.lastPathComponent.hasSuffix("Framework.framework")
        && files.fileExists(atPath: framework.appendingPathComponent("Versions/Current/Helpers/chrome_crashpad_handler").path)
    }
  }

  func wake(_ window: Window) {
    let pid = window.app.processIdentifier
    guard !checked.contains(pid) else { return }
    checked.insert(pid)
    guard isChromium(window.app) else { return }
    let app = Element.app(pid)
    for name in ["AXManualAccessibility", "AXEnhancedUserInterface"] {
      if app.value(name) as? Bool != true { awake.append((app, name)) }
      let error = app.set(name, kCFBooleanTrue)
      if error == .attributeUnsupported { continue }
      let end = Date().addingTimeInterval(Desk.webWakeSeconds)
      var size = -1
      while Date() < end {
        Thread.sleep(forTimeInterval: 0.3)
        let tree = Tree(window.element)
        if !tree.page.address.isEmpty && tree.items.count == size { return }
        size = tree.items.count
      }
    }
  }

  func sleepAll() {
    for (app, name) in awake { app.set(name, kCFBooleanFalse) }
    awake = []
  }

  func page(_ window: Window) -> Page {
    var queue = [(window.element, 0)]
    var at = 0
    let end = Date().addingTimeInterval(1.5)
    while at < queue.count && Date() < end {
      let (element, depth) = queue[at]
      at += 1
      let role = element.text("AXRole")
      if role == "AXWebArea" { return Page(address: (element.value("AXURL") as? URL)?.absoluteString ?? "", title: Tree.clean(element.text("AXTitle"))) }
      if depth < 40 && !["AXToolbar", "AXMenuBar", "AXButton", "AXStaticText", "AXTable", "AXOutline"].contains(role) {
        queue += element.elements("AXChildren").map { ($0, depth + 1) }
      }
    }
    return Page()
  }
}
