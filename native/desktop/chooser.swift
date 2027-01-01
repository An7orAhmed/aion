import AppKit

final class Chooser {
  private static let panelSeconds = 6.0
  private static let stepSeconds = 4.0
  private let desk: Desk

  init(_ desk: Desk) { self.desk = desk }

  private func find(_ id: String, in roots: [Element]) -> Element? {
    var queue = roots
    var at = 0
    let end = Date().addingTimeInterval(1.5)
    while at < queue.count && Date() < end {
      let element = queue[at]
      at += 1
      if element.text("AXIdentifier") == id { return element }
      if !["AXWebArea", "AXMenuBar", "AXOutline", "AXTable", "AXBrowser"].contains(element.text("AXRole")) { queue += element.elements("AXChildren") }
    }
    return nil
  }

  private func wait<Value>(_ seconds: Double, _ step: () -> Value?) -> Value? {
    let end = Date().addingTimeInterval(seconds)
    while true {
      if let value = step() { return value }
      if Date() > end { return nil }
      Thread.sleep(forTimeInterval: 0.1)
    }
  }

  private func panel(of window: Window) -> Element? {
    let app = Element.app(window.app.processIdentifier)
    return find("open-panel", in: [window.element] + [app.element("AXFocusedWindow")].compactMap { $0 } + desk.windowsOf(window.app))
  }

  private func press(_ keys: String, in window: Window) throws {
    let isFront = { window.app.isActive ? true : nil }
    if isFront() == nil { window.app.activate() }
    guard wait(Chooser.stepSeconds, isFront) != nil else { throw Refusal("\(window.name) did not come to the front") }
    try Keys.press(keys, in: nil)
  }

  func choose(_ path: String, in window: Window) throws -> Any {
    var isFolder: ObjCBool = false
    guard path.hasPrefix("/"), FileManager.default.fileExists(atPath: path, isDirectory: &isFolder), !isFolder.boolValue else { throw Refusal("This file was not found") }
    guard let panel = wait(Chooser.panelSeconds, { self.panel(of: window) }) else { throw Refusal("No file window is open. Press the upload button of the page first") }
    guard let button = find("OKButton", in: [panel]) else { throw Refusal("The file window has no Open button") }
    let pid = button.pid
    try press("cmd+shift+g", in: window)
    let roots = [panel, Element.app(pid)]
    guard let field = wait(Chooser.stepSeconds, { self.find("PathTextField", in: roots) }) else { throw Refusal("The file window did not take a path") }
    field.set("AXFocused", kCFBooleanTrue)
    field.set("AXValue", path as CFString)
    guard wait(1, { field.text("AXValue") == path ? true : nil }) != nil else { throw Refusal("The file window did not keep the path") }
    try press("enter", in: window)
    guard wait(Chooser.stepSeconds, { field.isAlive && self.find("PathTextField", in: roots) != nil ? nil : true }) != nil,
      wait(Chooser.stepSeconds, { button.value("AXEnabled") as? Bool == true ? true : nil }) != nil else { throw Refusal("The page does not take this file") }
    _ = button.act("AXPress")
    guard wait(Chooser.panelSeconds, { self.panel(of: window) == nil ? true : nil }) != nil else { throw Refusal("The file window did not close") }
    return ["done": true]
  }
}
