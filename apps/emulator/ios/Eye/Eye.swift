import XCTest

struct Problem: LocalizedError {
  let text: String
  var errorDescription: String? { text }
}

func picture(_ request: [String: Any]) throws -> Any {
  let image = XCUIScreen.main.screenshot().image
  let width = (request["width"] as? NSNumber)?.doubleValue ?? image.size.width
  let size = CGSize(width: width, height: (width * image.size.height / image.size.width).rounded())
  let format = UIGraphicsImageRendererFormat()
  format.scale = 1
  format.opaque = true
  let small = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
  guard let data = small.jpegData(compressionQuality: 0.7) else { throw Problem(text: "No picture") }
  return data.base64EncodedString()
}

func skipIdleWait() {
  guard let type = NSClassFromString("XCUIApplicationProcess") else { return }
  let withActivity: @convention(block) (AnyObject, Bool, Bool, Bool) -> Bool = { _, _, _, _ in true }
  let plain: @convention(block) (AnyObject, Bool, Bool) -> Bool = { _, _, _ in true }
  for (name, block) in [("waitForQuiescenceIncludingAnimationsIdle:usingActivity:isPreEvent:", withActivity as Any), ("waitForQuiescenceIncludingAnimationsIdle:isPreEvent:", plain as Any)] {
    if let method = class_getInstanceMethod(type, NSSelectorFromString(name)) { method_setImplementation(method, imp_implementationWithBlock(block)) }
  }
}

final class Eye: XCTestCase {
  private let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
  private var current: XCUIApplication?
  private var currentId = ""
  private var issue: String?
  private var link: Link?

  override func record(_ found: XCTIssue) {
    issue = found.compactDescription
  }

  func testServe() throws {
    continueAfterFailure = true
    let env = ProcessInfo.processInfo.environment
    guard let port = UInt16(env["AION_PORT"] ?? ""), let token = env["AION_TOKEN"], !token.isEmpty else { throw XCTSkip("Started by AION only") }
    let link = try Link(port: port, token: token) { [weak self] request, answer in
      if request["op"] as? String == "shot" { return DispatchQueue.global(qos: .userInitiated).async { answer(Result { try picture(request) }) } }
      DispatchQueue.main.async {
        guard let self else { return }
        self.issue = nil
        let result = Result { try self.act(request) }
        if case .success = result, let issue = self.issue { return answer(.failure(Problem(text: issue))) }
        answer(result)
      }
    }
    self.link = link
    skipIdleWait()
    XCUIDevice.shared.press(.home)
    link.start()
    while true { RunLoop.main.run(until: Date().addingTimeInterval(3600)) }
  }

  private func number(_ request: [String: Any], _ key: String) throws -> Double {
    guard let value = request[key] as? NSNumber else { throw Problem(text: "\(key) is missing") }
    return value.doubleValue
  }

  private func spot(_ request: [String: Any], _ x: String = "x", _ y: String = "y") throws -> XCUICoordinate {
    let offset = CGVector(dx: try number(request, x), dy: try number(request, y))
    let isApp = current?.state == .runningForeground && !home.alerts.firstMatch.exists
    return (isApp ? current! : home).coordinate(withNormalizedOffset: .zero).withOffset(offset)
  }

  private func waitForCursor(_ app: XCUIApplication, _ request: [String: Any]) throws -> XCUIElement {
    let focused = app.descendants(matching: .any).matching(NSPredicate(format: "hasKeyboardFocus == true")).firstMatch
    if !focused.waitForExistence(timeout: 4) { throw Problem(text: "No field has the cursor") }
    let isOther = { (wanted: String?, found: String?) in !(wanted ?? "").isEmpty && !(found ?? "").isEmpty && wanted != found }
    if isOther(request["label"] as? String, focused.label) || isOther(request["hint"] as? String, focused.placeholderValue) {
      throw Problem(text: "The cursor is in another field")
    }
    return focused
  }

  private func rest(_ seconds: Double) {
    RunLoop.main.run(until: Date().addingTimeInterval(seconds))
  }

  private func textIn(_ field: XCUIElement) -> String {
    guard let seen = try? field.snapshot(), let value = seen.value else { return "" }
    let text = "\(value)"
    return text == seen.placeholderValue || text == seen.label ? "" : text
  }

  private func empty(_ app: XCUIApplication, _ field: XCUIElement) throws {
    for tries in 0..<5 {
      let text = textIn(field)
      if text.isEmpty { return }
      if tries % 2 == 0 {
        app.typeKey("a", modifierFlags: .command)
        rest(0.15)
        app.typeText(XCUIKeyboardKey.delete.rawValue)
      } else {
        app.typeKey(.downArrow, modifierFlags: .command)
        rest(0.1)
        app.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: min(500, text.count)))
      }
      for _ in 0..<(8 + tries * 8) where textIn(field) == text { rest(0.05) }
    }
    if !textIn(field).isEmpty { throw Problem(text: "The field could not be cleared") }
  }

  private func front(_ request: [String: Any]) -> XCUIApplication {
    if let current, current.state == .runningForeground { return current }
    for id in request["apps"] as? [String] ?? [] where id != currentId {
      let app = XCUIApplication(bundleIdentifier: id)
      if app.state == .runningForeground {
        (current, currentId) = (app, id)
        return app
      }
    }
    (current, currentId) = (nil, "com.apple.springboard")
    return home
  }

  private func act(_ request: [String: Any]) throws -> Any {
    switch request["op"] as? String {
    case "size":
      return ["width": home.frame.width, "height": home.frame.height]
    case "look":
      let app = front(request)
      var out: [String: Any] = ["app": currentId, "tree": tree(try app.snapshot())]
      if app != home, home.alerts.firstMatch.exists { out["alert"] = tree(try home.alerts.firstMatch.snapshot()) }
      return out
    case "tap":
      let place = try spot(request)
      let seconds = (request["seconds"] as? NSNumber)?.doubleValue ?? 0
      if seconds > 0 { place.press(forDuration: seconds) } else if request["twice"] as? Bool == true { place.doubleTap() } else { place.tap() }
    case "swipe":
      let speed = (request["speed"] as? NSNumber)?.doubleValue ?? 1200
      try spot(request).press(forDuration: 0.02, thenDragTo: try spot(request, "toX", "toY"), withVelocity: XCUIGestureVelocity(speed), thenHoldForDuration: 0)
    case "type":
      let app = front(request)
      let text = request["text"] as? String ?? ""
      let field = try waitForCursor(app, request)
      if request["clear"] as? Bool == true { try empty(app, field) }
      if !text.isEmpty { app.typeText(text) }
    case "erase":
      let count = min(500, max(0, Int(try number(request, "count"))))
      front(request).typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: count))
    case "home":
      XCUIDevice.shared.press(.home)
      _ = current?.wait(for: .runningBackground, timeout: 3)
      (current, currentId) = (nil, "com.apple.springboard")
    case "turn":
      XCUIDevice.shared.orientation = request["to"] as? String == "landscape" ? .landscapeLeft : .portrait
    default:
      throw Problem(text: "Unknown op")
    }
    return NSNull()
  }

  private func hasCursor(_ item: XCUIElementSnapshot) -> Bool {
    let object = item as AnyObject
    guard object.responds(to: NSSelectorFromString("hasKeyboardFocus")) else { return false }
    return object.value(forKey: "hasKeyboardFocus") as? Bool ?? false
  }

  private func tree(_ item: XCUIElementSnapshot) -> [String: Any] {
    let frame = item.frame
    var out: [String: Any] = ["t": item.elementType.rawValue, "f": [frame.minX, frame.minY, frame.width, frame.height].map { $0.isFinite ? Int($0.rounded()) : 0 }]
    if !item.label.isEmpty { out["l"] = item.label }
    if !item.identifier.isEmpty { out["i"] = item.identifier }
    if let value = item.value { out["v"] = "\(value)" }
    if let hint = item.placeholderValue, !hint.isEmpty { out["h"] = hint }
    if !item.isEnabled { out["off"] = true }
    if item.isSelected { out["on"] = true }
    if hasCursor(item) { out["focus"] = true }
    let isKeyboard = item.elementType == .keyboard
    let children = isKeyboard ? [] : item.children.map(tree)
    if !children.isEmpty { out["c"] = children }
    return out
  }
}
