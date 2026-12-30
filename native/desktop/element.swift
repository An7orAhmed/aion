import ApplicationServices

struct Element: Hashable {
  private static let busyTries = 8
  let raw: AXUIElement

  static func == (one: Element, other: Element) -> Bool { CFEqual(one.raw, other.raw) }
  func hash(into hasher: inout Hasher) { hasher.combine(CFHash(raw)) }

  static func app(_ pid: pid_t) -> Element {
    let element = Element(raw: AXUIElementCreateApplication(pid))
    AXUIElementSetMessagingTimeout(element.raw, 2)
    return element
  }

  func value(_ name: String) -> CFTypeRef? {
    var out: CFTypeRef?
    return AXUIElementCopyAttributeValue(raw, name as CFString, &out) == .success ? out : nil
  }
  func text(_ name: String) -> String { Element.text(value(name)) }
  func element(_ name: String) -> Element? {
    guard let found = value(name), CFGetTypeID(found) == AXUIElementGetTypeID() else { return nil }
    return Element(raw: found as! AXUIElement)
  }
  func elements(_ name: String) -> [Element] { (value(name) as? [AXUIElement] ?? []).map(Element.init) }
  func values(_ names: [String]) -> [Any]? {
    var out: CFArray?
    guard AXUIElementCopyMultipleAttributeValues(raw, names as CFArray, [], &out) == .success, let list = out as? [Any], list.count == names.count else { return nil }
    return list
  }
  var pid: pid_t {
    var out: pid_t = 0
    AXUIElementGetPid(raw, &out)
    return out
  }
  var actions: [String] {
    var out: CFArray?
    AXUIElementCopyActionNames(raw, &out)
    return out as? [String] ?? []
  }
  var isAlive: Bool {
    for _ in 0..<Element.busyTries {
      var out: CFTypeRef?
      let error = AXUIElementCopyAttributeValue(raw, "AXRole" as CFString, &out)
      if error != .cannotComplete { return error != .invalidUIElement }
      if kill(pid, 0) != 0 { return false }
      Thread.sleep(forTimeInterval: 0.25)
    }
    return false
  }

  func canSet(_ name: String) -> Bool {
    var out: DarwinBoolean = false
    return AXUIElementIsAttributeSettable(raw, name as CFString, &out) == .success && out.boolValue
  }
  @discardableResult
  func set(_ name: String, _ value: CFTypeRef) -> AXError { AXUIElementSetAttributeValue(raw, name as CFString, value) }
  func act(_ name: String) -> AXError { AXUIElementPerformAction(raw, name as CFString) }

  static func text(_ value: Any?) -> String {
    if let text = value as? String { return text }
    if let text = value as? NSAttributedString { return text.string }
    return ""
  }
  static func point(_ value: Any?) -> CGPoint? {
    guard let value, CFGetTypeID(value as CFTypeRef) == AXValueGetTypeID() else { return nil }
    var out = CGPoint.zero
    return AXValueGetValue(value as! AXValue, .cgPoint, &out) ? out : nil
  }
  static func size(_ value: Any?) -> CGSize? {
    guard let value, CFGetTypeID(value as CFTypeRef) == AXValueGetTypeID() else { return nil }
    var out = CGSize.zero
    return AXValueGetValue(value as! AXValue, .cgSize, &out) ? out : nil
  }
  var frame: CGRect? {
    guard let origin = Element.point(value("AXPosition")), let size = Element.size(value("AXSize")) else { return nil }
    return CGRect(origin: origin, size: size)
  }
}
