import AppKit

struct Item {
  let element: Element
  let kind: String
  let name: String
  let state: String
  let frame: CGRect?
  let isEnabled: Bool
  var isOnPage = false

  var isControl: Bool { !Tree.passive.contains(kind) }
  var place: String { frame.map { " @\(Int($0.midX)),\(Int($0.midY))" } ?? "" }
  var line: String { "\(kind) \"\(name)\"\(state)" }
}

struct Page {
  var address = ""
  var title = ""
  var site: String {
    guard let url = URL(string: address), ["http", "https"].contains(url.scheme?.lowercased() ?? ""), let host = url.host?.lowercased() else { return "" }
    return url.port.map { "\(host):\($0)" } ?? host
  }
}

final class Tree {
  static let passive: Set<String> = ["text", "image"]
  private static let names = [
    "AXRole", "AXSubrole", "AXTitle", "AXDescription", "AXValue", "AXPosition", "AXSize",
    "AXChildren", "AXEnabled", "AXFocused", "AXSelected", "AXPlaceholderValue", "AXURL",
  ]
  private static let kinds = [
    "AXButton": "button", "AXTextField": "field", "AXTextArea": "field", "AXComboBox": "field", "AXSearchField": "field",
    "AXCheckBox": "check", "AXRadioButton": "radio", "AXPopUpButton": "choice", "AXMenuButton": "menu", "AXLink": "link",
    "AXSlider": "slider", "AXRow": "row", "AXDisclosureTriangle": "arrow", "AXIncrementor": "stepper",
    "AXMenuItem": "item", "AXStaticText": "text", "AXHeading": "text", "AXImage": "image", "AXColorWell": "button",
  ]
  private static let maxName = 80
  private static let maxDepth = 90
  private static let rowTexts = 4

  private(set) var items: [Item] = []
  private(set) var page = Page()
  private(set) var isCut = false
  private var pageDepth = 0
  private let deadline: Date
  private let area: CGRect?

  init(_ root: Element, area: CGRect? = nil, seconds: Double = 4) {
    self.area = area
    deadline = Date().addingTimeInterval(seconds)
    _ = walk(root, 0)
  }

  static func clean(_ text: String) -> String {
    let words = text.split { $0.isWhitespace || $0.isNewline }.joined(separator: " ").replacingOccurrences(of: "\"", with: "'")
    return words.count > maxName ? "\(words.prefix(maxName))…" : words
  }

  static func read(_ element: Element) -> Item? {
    element.values(names).map { item(element, $0, inner: []) }
  }

  private static func item(_ element: Element, _ values: [Any], inner: [String]) -> Item {
    let role = Element.text(values[0])
    let subrole = Element.text(values[1])
    var kind = kinds[role] ?? "group"
    if subrole == "AXSecureTextField" { kind = "password" }
    if subrole == "AXTabButton" { kind = "tab" }
    if subrole == "AXSwitch" || subrole == "AXToggle" { kind = "switch" }
    let value = Element.text(values[4])
    var name = [values[2], values[3]].map(Element.text).first { !$0.isEmpty } ?? ""
    if name.isEmpty && passive.contains(kind) { name = value }
    if name.isEmpty { name = Element.text(values[11]) }
    if name.isEmpty { name = inner.prefix(kind == "row" ? rowTexts : 1).joined(separator: ", ") }
    if name.isEmpty && ["field", "password", "choice", "check", "slider"].contains(kind), let title = element.element("AXTitleUIElement") {
      name = [title.text("AXValue"), title.text("AXTitle")].first { !$0.isEmpty } ?? ""
    }
    var state = ""
    switch kind {
    case "field", "choice", "text": if !value.isEmpty && value != name { state += " =\"\(clean(value))\"" }
    case "slider", "stepper": if let number = values[4] as? NSNumber { state += " =\(number)" }
    case "check", "switch", "radio": state += (values[4] as? NSNumber)?.intValue ?? 0 > 0 ? " on" : " off"
    case "tab": if (values[4] as? NSNumber)?.intValue ?? 0 > 0 { state += " on" }
    default: break
    }
    let isEnabled = values[8] as? Bool ?? true
    if !isEnabled { state += " disabled" }
    if values[9] as? Bool == true && kind != "group" { state += " focused" }
    if values[10] as? Bool == true && kind != "tab" { state += " selected" }
    let frame = Element.point(values[5]).flatMap { origin in Element.size(values[6]).map { CGRect(origin: origin, size: $0) } }
    return Item(element: element, kind: kind, name: clean(name), state: state, frame: frame, isEnabled: isEnabled)
  }

  private func children(_ element: Element, _ role: String, _ values: [Any]) -> [Element] {
    if area != nil && (role == "AXTable" || role == "AXOutline"), case let rows = element.elements("AXVisibleRows"), !rows.isEmpty { return rows }
    return (values[7] as? [AXUIElement] ?? []).map(Element.init)
  }

  private func walk(_ element: Element, _ depth: Int) -> [String] {
    if Date() > deadline || depth > Tree.maxDepth {
      isCut = true
      return []
    }
    guard let values = element.values(Tree.names) else { return [] }
    let role = Element.text(values[0])
    if role == "AXWebArea" && page.address.isEmpty {
      page.address = (values[12] as? URL)?.absoluteString ?? ""
      page.title = Tree.clean(Element.text(values[2]))
    }
    if role == "AXWebArea" { pageDepth += 1 }
    defer { if role == "AXWebArea" { pageDepth -= 1 } }
    let at = items.count
    var texts: [String] = []
    for child in children(element, role, values) { texts += walk(child, depth + 1).prefix(Tree.rowTexts) }
    var item = Tree.item(element, values, inner: texts)
    item.isOnPage = pageDepth > 0
    if item.kind != "group" && isShown(item) && !(item.name.isEmpty && !item.isControl) { items.insert(item, at: min(at, items.count)) }
    if !texts.isEmpty { return Array(texts.prefix(Tree.rowTexts)) }
    return item.name.isEmpty || item.kind == "password" ? [] : [item.name]
  }

  private func isShown(_ item: Item) -> Bool {
    guard let area else { return true }
    guard let frame = item.frame else { return false }
    return frame.width > 1 && frame.height > 1 && frame.intersects(area)
  }
}
