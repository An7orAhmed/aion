import AppKit

final class Work {
  private static let settleSeconds = 2.0
  private static let maxChanges = 20
  private static let maxOpen = 15.0
  private static let perSearch = 5
  private static let betweenPresses = 0.06
  private static let wakeTries = 20
  let desk = Desk()
  private lazy var chooser = Chooser(desk)

  func run(_ op: String, _ input: [String: Any]) throws -> Any {
    let window = input["window"] as? String ?? ""
    let id = input["id"] as? String ?? ""
    switch op {
    case "windows": return windows()
    case "where": return try place(window: window, id: id)
    case "look": return try look(window, input)
    case "read": return try read(window, input)
    case "press": return try press(id, how: input["how"] as? String ?? "press")
    case "write": return try write(id, input["text"] as? String ?? "", enter: input["enter"] as? Bool ?? false)
    case "key": return try key(window, input["keys"] as? String ?? "", times: input["times"] as? Int ?? 1)
    case "scroll": return try scroll(window, to: input["to"] as? String ?? "down")
    case "menu": return try menu(window, input["path"] as? String ?? "")
    case "file": return try chooser.choose(input["file"] as? String ?? "", in: desk.window(window))
    case "open": return try open(input["app"] as? String ?? "", input["url"] as? String ?? "")
    default: throw Refusal("No work called \(op)")
    }
  }

  private func windows() -> Any {
    let front = NSWorkspace.shared.frontmostApplication?.processIdentifier
    return desk.apps().flatMap { app in
      desk.windowsOf(app).map { window -> [String: Any] in
        let frame = window.frame ?? .zero
        var out: [String: Any] = ["id": desk.id(of: window), "app": app.localizedName ?? "", "bundle": app.bundleIdentifier ?? "", "title": Tree.clean(window.text("AXTitle")), "at": "\(Int(frame.minX)),\(Int(frame.minY)) \(Int(frame.width))x\(Int(frame.height))"]
        if window.value("AXMinimized") as? Bool == true { out["minimized"] = true }
        if app.processIdentifier == front { out["front"] = true }
        return out
      }
    }
  }

  private func place(window name: String, id: String) throws -> Any {
    let found = id.isEmpty ? nil : try desk.item(id)
    let window = try found?.window ?? desk.window(name)
    desk.wake(window)
    var out: [String: Any] = ["app": window.name, "bundle": window.app.bundleIdentifier ?? "", "site": desk.page(window).site]
    if let item = found?.item {
      out["kind"] = item.kind
      out["name"] = item.name
    } else if let element = Element.app(window.app.processIdentifier).element("AXFocusedUIElement"), let focus = Tree.read(element) {
      out["focus"] = ["kind": focus.kind, "name": focus.name]
    }
    return out
  }

  private func header(_ window: Window, _ page: Page) -> [String: Any] {
    var out: [String: Any] = ["window": desk.id(of: window.element), "app": window.name, "title": Tree.clean(window.element.text("AXTitle"))]
    if !page.site.isEmpty { out["page"] = page.address }
    return out
  }

  private func look(_ name: String, _ input: [String: Any]) throws -> Any {
    let window = try desk.window(name)
    desk.wake(window)
    let searches = (input["find"] as? String ?? "").lowercased().split(separator: ",").map { $0.split(separator: " ") }.filter { !$0.isEmpty }
    let isAll = input["all"] as? Bool ?? false
    let from = max(0, input["from"] as? Int ?? 0)
    let limit = min(300, max(1, input["limit"] as? Int ?? 60))
    let tree = Tree(window.element, area: isAll || !searches.isEmpty ? nil : window.element.frame)
    let found = searches.isEmpty ? tree.items.filter(\.isControl) : search(tree.items, searches)
    let shown = found.dropFirst(from).prefix(limit)
    var out = header(window, tree.page)
    out["items"] = shown.map { "\(desk.ref($0, in: window.element)) \($0.line)\($0.place)" }
    if found.count > from + shown.count { out["more"] = "\(found.count - from - shown.count) more, use find or from=\(from + shown.count)" }
    if tree.isCut { out["cut"] = "The window is very big, use find" }
    return out
  }

  private func search(_ items: [Item], _ searches: [[Substring]]) -> [Item] {
    let results = searches.map { words in
      rank(items.filter { item in
        let text = "\(item.kind) \(item.name) \(item.state)".lowercased()
        return words.allSatisfy { text.contains($0) }
      }, words)
    }
    if results.count == 1 { return results[0] }
    var known: Set<Element> = []
    return results.flatMap { $0.prefix(Work.perSearch) }.filter { known.insert($0.element).inserted }
  }

  private func rank(_ items: [Item], _ words: [Substring]) -> [Item] {
    let points = items.map { item -> Int in
      let name = item.name.lowercased()
      let rest = words.filter { $0 != Substring(item.kind) }.joined(separator: " ")
      return (name == rest ? 8 : name.hasPrefix(rest) ? 4 : 0) + (item.isControl ? 2 : 0) + (item.isOnPage ? 1 : 0)
    }
    return zip(items, points).enumerated().sorted { ($1.element.1, $0.offset) < ($0.element.1, $1.offset) }.map(\.element.0)
  }

  private func read(_ name: String, _ input: [String: Any]) throws -> Any {
    let window = try desk.window(name)
    desk.wake(window)
    let tree = Tree(window.element, seconds: 6)
    var lines: [String] = []
    for item in tree.items where ["text", "link", "field"].contains(item.kind) {
      let text = item.kind == "text" ? longText(item) : item.kind == "field" ? item.element.text("AXValue") : item.name
      if !text.isEmpty && lines.last != text { lines.append(text) }
    }
    let text = Array(lines.joined(separator: "\n"))
    let from = max(0, input["from"] as? Int ?? 0)
    let part = text.dropFirst(from).prefix(min(20000, max(100, input["limit"] as? Int ?? 4000)))
    var out = header(window, tree.page)
    out["text"] = String(part)
    if text.count > from + part.count { out["next"] = "from=\(from + part.count)" }
    return out
  }

  private func longText(_ item: Item) -> String {
    guard item.name.hasSuffix("…") || !item.state.isEmpty else { return item.name }
    let full = item.element.text("AXValue")
    return full.isEmpty ? item.name : full
  }

  private func state(_ window: Window) -> [Element: Item] {
    guard window.element.isAlive else { return [:] }
    let items = Tree(window.element, area: window.element.frame, seconds: 2).items
    return Dictionary(items.map { ($0.element, $0) }) { first, _ in first }
  }

  private func change(_ window: Window, _ work: () throws -> Void) throws -> [String: Any] {
    let before = state(window)
    let open = Set(desk.windowsOf(window.app))
    let title = window.element.text("AXTitle")
    try work()
    let end = Date().addingTimeInterval(Work.settleSeconds)
    var after = before
    var last: [String]?
    while Date() < end {
      Thread.sleep(forTimeInterval: 0.08)
      after = state(window)
      let lines = after.values.map(\.line).sorted()
      if lines == last { break }
      last = lines
    }
    var out: [String: Any] = ["done": true]
    let added = after.values.filter { before[$0.element]?.line != $0.line }.sorted { ($0.frame?.minY ?? 0, $0.frame?.minX ?? 0) < ($1.frame?.minY ?? 0, $1.frame?.minX ?? 0) }
    let order = added.filter(\.isControl) + added.filter { !$0.isControl }
    if !order.isEmpty { out["now"] = order.prefix(Work.maxChanges).map { "\(desk.ref($0, in: window.element)) \($0.line)" } }
    if order.count > Work.maxChanges { out["more"] = order.count - Work.maxChanges }
    let gone = before.keys.filter { after[$0] == nil }.count
    if gone > 0 { out["gone"] = gone }
    let opened = desk.windowsOf(window.app).filter { !open.contains($0) }
    if !opened.isEmpty { out["opened"] = opened.map { "\(desk.id(of: $0)) \(Tree.clean($0.text("AXTitle")))" } }
    if !window.element.isAlive { out["closed"] = true } else if window.element.text("AXTitle") != title { out["title"] = Tree.clean(window.element.text("AXTitle")) }
    if out.count == 1 { out["note"] = "Nothing visible changed. Look before you try again" }
    return out
  }

  private func check(_ error: AXError) throws {
    if error != .success && error != .cannotComplete { throw Refusal("The app refused it (\(error.rawValue)). Look again or try another element") }
  }

  private func press(_ ids: String, how: String) throws -> Any {
    let list = ids.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }
    guard let first = list.first else { throw Refusal("Give an id from desktop.look") }
    let (_, window) = try desk.item(first)
    return try change(window) {
      for (at, id) in list.enumerated() {
        if at > 0 { Thread.sleep(forTimeInterval: Work.betweenPresses) }
        do { try pressOne(id, how: how) } catch let refusal as Refusal {
          throw at == 0 ? refusal : Refusal("Pressed \(list[..<at].joined(separator: ",")), then stopped. \(refusal.text)")
        }
      }
    }
  }

  private func pressOne(_ id: String, how: String) throws {
    let (item, window) = try desk.item(id)
    guard item.isEnabled else { throw Refusal("\(id) \"\(item.name)\" is disabled") }
    let wanted = ["menu": ["AXShowMenu"], "open": ["AXOpen", "AXConfirm"]][how] ?? ["AXPress", "AXPick"]
    if item.isControl && item.kind != "row" && desk.isChromium(window.app) {
      for _ in 0..<Work.wakeTries where !item.element.actions.contains(where: wanted.contains) { Thread.sleep(forTimeInterval: 0.1) }
    }
    var target = item.element
    for _ in 0..<5 {
      let actions = target.actions
      if let action = wanted.first(where: actions.contains) { return try check(target.act(action)) }
      if how == "press" && target.canSet("AXSelected") { return try check(target.set("AXSelected", kCFBooleanTrue)) }
      guard !item.isControl || item.kind == "row", let parent = target.element("AXParent"), parent != window.element else { break }
      target = parent
    }
    throw Refusal("\(id) \"\(item.name)\" has no \(how) action. Try another element, desktop.menu or desktop.key")
  }

  private func holds(_ element: Element, _ text: String) -> Bool {
    let plain = { (value: String) in value.filter { !$0.isWhitespace && !$0.isNewline } }
    return plain(element.text("AXValue")) == plain(text)
  }

  private func isWritten(_ element: Element, _ text: String) -> Bool {
    for _ in 0..<6 {
      if holds(element, text) { return true }
      Thread.sleep(forTimeInterval: 0.1)
    }
    return false
  }

  private func keepsLines(_ element: Element, _ text: String) -> Bool {
    let lines = { (value: String) in value.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty } }
    return lines(element.text("AXValue")) == lines(text)
  }

  private func paste(_ text: String, in pid: pid_t, until isDone: () -> Bool) throws {
    let board = NSPasteboard.general
    let before = (board.pasteboardItems ?? []).map { item in
      let copy = NSPasteboardItem()
      for type in item.types { item.data(forType: type).map { _ = copy.setData($0, forType: type) } }
      return copy
    }
    board.clearContents()
    board.setString(text, forType: .string)
    board.setString("", forType: NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType"))
    let count = board.changeCount
    defer {
      if board.changeCount == count {
        board.clearContents()
        board.writeObjects(before)
      }
    }
    try Keys.press("cmd+v", in: pid)
    _ = isDone()
  }

  private func write(_ id: String, _ text: String, enter: Bool) throws -> Any {
    let (item, window) = try desk.item(id)
    guard item.kind != "password" else { throw Refusal("Passwords are typed by the user") }
    guard item.isEnabled else { throw Refusal("\(id) \"\(item.name)\" is disabled") }
    if item.kind == "choice" { return try choose(item, window, text) }
    let pid = window.app.processIdentifier
    return try change(window) {
      if item.kind == "slider" {
        guard let number = Double(text) else { throw Refusal("A slider needs a number") }
        return try check(item.element.set("AXValue", NSNumber(value: number)))
      }
      guard item.kind == "field" else { throw Refusal("\(id) is a \(item.kind), not a field") }
      item.element.set("AXFocused", kCFBooleanTrue)
      item.element.set("AXValue", text as CFString)
      let isLong = text.contains(where: \.isNewline)
      if !isWritten(item.element, text) || (isLong && !keepsLines(item.element, text)) {
        guard item.element.value("AXFocused") as? Bool == true else { throw Refusal("\(id) did not take the text") }
        try Keys.press("cmd+a", in: pid)
        if text.isEmpty { try Keys.press("delete", in: pid) } else if isLong { try paste(text, in: pid) { isWritten(item.element, text) } } else { Keys.type(text, in: pid) }
        guard isWritten(item.element, text) else { throw Refusal("\(id) did not keep the text, it now has \"\(Tree.clean(item.element.text("AXValue")))\"") }
      }
      if enter { try Keys.press("enter", in: pid) }
    }
  }

  private func typeAhead(_ item: Item, _ window: Window, _ text: String) -> Bool {
    guard !desk.page(window).address.isEmpty, item.element.set("AXFocused", kCFBooleanTrue) == .success else { return false }
    Thread.sleep(forTimeInterval: 0.05)
    guard item.element.value("AXFocused") as? Bool == true else { return false }
    Keys.type(text, in: window.app.processIdentifier)
    return isWritten(item.element, text)
  }

  private func choose(_ item: Item, _ window: Window, _ text: String) throws -> Any {
    try change(window) {
      if typeAhead(item, window, text) { return }
      try check(item.element.act("AXPress"))
      let wanted = text.lowercased()
      for _ in 0..<15 {
        Thread.sleep(forTimeInterval: 0.1)
        let roots = [item.element, Element.app(window.app.processIdentifier)]
        let options = roots.flatMap { $0.elements("AXChildren") }.filter { $0.text("AXRole") == "AXMenu" }.flatMap { $0.elements("AXChildren") }
        if let option = options.first(where: { $0.text("AXTitle").lowercased() == wanted }) {
          return try check(option.act("AXPress"))
        }
        if !options.isEmpty {
          options.first?.element("AXParent").map { _ = $0.act("AXCancel") }
          throw Refusal("No choice \(text). There are: \(options.map { $0.text("AXTitle") }.filter { !$0.isEmpty }.prefix(30).joined(separator: ", "))")
        }
      }
      throw Refusal("The choices did not open. Use desktop.press, then desktop.look")
    }
  }

  private func key(_ name: String, _ keys: String, times: Int) throws -> Any {
    let window = try desk.window(name)
    return try change(window) {
      window.element.set("AXMain", kCFBooleanTrue)
      for _ in 0..<min(50, max(1, times)) { try Keys.press(keys, in: window.app.processIdentifier) }
    }
  }

  private func scroll(_ name: String, to: String) throws -> Any {
    if name.hasPrefix("e"), let (item, window) = try? desk.item(name) {
      return try change(window) { try check(item.element.act("AXScrollToVisible")) }
    }
    let window = try desk.window(name)
    return try change(window) {
      if let (area, bar) = scroller(window) {
        let content = area.elements("AXChildren").compactMap { $0.frame?.height }.max() ?? 0
        let height = area.frame?.height ?? 0
        let step = content > height ? height * 0.9 / (content - height) : 1
        let now = (bar.value("AXValue") as? NSNumber)?.doubleValue ?? 0
        let next = ["top": 0, "bottom": 1, "up": now - step, "down": now + step][to] ?? now
        if bar.set("AXValue", NSNumber(value: min(1, max(0, next)))) == .success { return }
      }
      let key = ["top": "home", "bottom": "end", "up": "pageup", "down": "pagedown"][to] ?? "pagedown"
      try Keys.press(key, in: window.app.processIdentifier)
    }
  }

  private func scroller(_ window: Window) -> (Element, Element)? {
    var queue = [(window.element, 0)]
    var at = 0
    var best: (Element, Element, CGFloat)?
    let end = Date().addingTimeInterval(1)
    while at < queue.count && Date() < end {
      let (element, depth) = queue[at]
      at += 1
      let role = element.text("AXRole")
      if role == "AXScrollArea", let bar = element.element("AXVerticalScrollBar"), let frame = element.frame, frame.width * frame.height > best?.2 ?? 0 {
        best = (element, bar, frame.width * frame.height)
      }
      if role != "AXWebArea" && depth < 25 { queue += element.elements("AXChildren").map { ($0, depth + 1) } }
    }
    return best.map { ($0.0, $0.1) }
  }

  private func menu(_ name: String, _ path: String) throws -> Any {
    let window = try desk.window(name)
    guard let bar = Element.app(window.app.processIdentifier).element("AXMenuBar") else { throw Refusal("\(window.name) has no menu") }
    var level = bar.elements("AXChildren")
    var target: Element?
    for part in path.split(separator: ">").map({ $0.trimmingCharacters(in: .whitespaces).lowercased() }) where !part.isEmpty {
      let plain = { (text: String) in text.lowercased().replacingOccurrences(of: "…", with: "").replacingOccurrences(of: "...", with: "") }
      guard let found = level.first(where: { plain($0.text("AXTitle")) == plain(part) }) else {
        throw Refusal("No \(part) here. There are: \(titles(level).joined(separator: ", "))")
      }
      target = found
      level = found.elements("AXChildren").first { $0.text("AXRole") == "AXMenu" }?.elements("AXChildren") ?? []
    }
    guard let target, level.isEmpty else { return ["items": titles(level)] }
    guard target.value("AXEnabled") as? Bool != false else { throw Refusal("\(path) is disabled now") }
    return try change(window) { try check(target.act("AXPress")) }
  }

  private func titles(_ items: [Element]) -> [String] {
    items.compactMap { item in
      let title = item.text("AXTitle")
      return title.isEmpty ? nil : item.value("AXEnabled") as? Bool == false ? "\(title) (disabled)" : title
    }
  }

  func locate(_ name: String) -> URL? {
    if let running = desk.apps().first(where: { $0.localizedName?.lowercased() == name.lowercased() || $0.bundleIdentifier == name }) { return running.bundleURL }
    if name.contains("."), let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: name) { return url }
    let folders = ["/Applications", "/System/Applications", "/System/Applications/Utilities", "/System/Library/CoreServices", NSHomeDirectory() + "/Applications", "/System/Volumes/Preboot/Cryptexes/App/System/Applications"]
    return folders.map { URL(fileURLWithPath: "\($0)/\(name).app") }.first { FileManager.default.fileExists(atPath: $0.path) }
  }

  private func open(_ name: String, _ address: String) throws -> Any {
    let page = address.isEmpty ? nil : URL(string: address)
    if !address.isEmpty && Page(address: address).site.isEmpty { throw Refusal("The address must start with http:// or https://") }
    guard let app = name.isEmpty ? page.flatMap({ NSWorkspace.shared.urlForApplication(toOpen: $0) }) : locate(name) else { throw Refusal("No app called \(name) on this computer") }
    let options = NSWorkspace.OpenConfiguration()
    options.activates = false
    let waiting = DispatchSemaphore(value: 0)
    var running: NSRunningApplication?
    var problem: Error?
    let finish = { (opened: NSRunningApplication?, error: Error?) in
      running = opened
      problem = error
      waiting.signal()
    }
    if let page { NSWorkspace.shared.open([page], withApplicationAt: app, configuration: options, completionHandler: finish) } else { NSWorkspace.shared.openApplication(at: app, configuration: options, completionHandler: finish) }
    guard waiting.wait(timeout: .now() + Work.maxOpen) == .success, let running else { throw Refusal(problem?.localizedDescription ?? "\(name) did not open in time") }
    let end = Date().addingTimeInterval(Work.maxOpen)
    let wanted = Page(address: address).site.replacingOccurrences(of: "www.", with: "")
    while Date() < end {
      Thread.sleep(forTimeInterval: 0.4)
      guard let element = desk.mainWindow(of: running) else { continue }
      let window = Window(app: running, element: element)
      if page == nil { return header(window, Page()) }
      desk.wake(window)
      let now = desk.page(window)
      if now.site.replacingOccurrences(of: "www.", with: "") == wanted { return header(window, now) }
    }
    return ["app": running.localizedName ?? name, "note": page == nil ? "It is open but shows no window" : "The page did not show in time. Use desktop.windows"]
  }

  func bundle(of name: String, _ address: String) -> [String: Any] {
    let url = name.isEmpty ? URL(string: address).flatMap { NSWorkspace.shared.urlForApplication(toOpen: $0) } : locate(name)
    guard let url, let bundle = Bundle(url: url) else { return ["app": name, "bundle": ""] }
    return ["app": FileManager.default.displayName(atPath: url.path).replacingOccurrences(of: ".app", with: ""), "bundle": bundle.bundleIdentifier ?? ""]
  }
}
