import ApplicationServices
import Foundation

struct Settings: Codable {
  var mouse = MouseSettings()
  var dim: [String: Double] = [:]
}

func say(_ value: Any) {
  let data = try! JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
  FileHandle.standardOutput.write(data + Data("\n".utf8))
}

func fail(_ text: String) -> Never {
  FileHandle.standardError.write(Data("\(text)\n".utf8))
  exit(1)
}

func isTrusted(asking: Bool) -> Bool {
  AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: asking] as CFDictionary)
}

func stayAndServe() -> Never {
  let mouse = Mouse()
  var settings = Settings()
  var waiting: Timer?
  let apply = {
    let works = mouse.use(settings.mouse)
    say(["mouse": works])
    waiting?.invalidate()
    waiting = works ? nil : Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { timer in
      guard isTrusted(asking: false), mouse.use(settings.mouse) else { return }
      timer.invalidate()
      say(["mouse": true])
    }
  }
  CGDisplayRegisterReconfigurationCallback({ _, flags, _ in
    if !flags.contains(.beginConfigurationFlag) { NotificationCenter.default.post(name: .init("displays"), object: nil) }
  }, nil)
  NotificationCenter.default.addObserver(forName: .init("displays"), object: nil, queue: .main) { _ in
    if !settings.dim.isEmpty { dim(settings.dim) }
  }
  Thread.detachNewThread {
    while let line = readLine() {
      guard let next = try? JSONDecoder().decode(Settings.self, from: Data(line.utf8)) else { continue }
      DispatchQueue.main.async {
        if next.dim != settings.dim { dim(next.dim) }
        settings = next
        apply()
      }
    }
    exit(0)
  }
  RunLoop.main.run()
  exit(0)
}

func tryEvents(_ text: String, _ list: String) {
  guard let settings = try? JSONDecoder().decode(MouseSettings.self, from: Data(text.utf8)), let events = try? JSONSerialization.jsonObject(with: Data(list.utf8)) as? [[String: Int]] else { fail("Bad input") }
  let changer = Mouse(settings)
  say(events.map { item -> Any in
    if let wheel = item["wheel"] {
      let event = CGEvent(scrollWheelEvent2Source: nil, units: item["trackpad"] == 1 ? .pixel : .line, wheelCount: 2, wheel1: Int32(wheel), wheel2: Int32(item["side"] ?? 0), wheel3: 0)!
      guard let out = changer.handle(.scrollWheel, event) else { return "kept" }
      return ["wheel": out.getIntegerValueField(.scrollWheelEventDeltaAxis1), "side": out.getIntegerValueField(.scrollWheelEventDeltaAxis2)]
    }
    let isDown = item["down"] == 1
    let event = CGEvent(mouseEventSource: nil, mouseType: isDown ? .leftMouseDown : .leftMouseUp, mouseCursorPosition: .zero, mouseButton: .left)!
    event.timestamp = UInt64(item["ms"] ?? 0) * 1_000_000
    return changer.handle(event.type, event) == nil ? "kept" : "passed"
  })
}

let arguments = Array(CommandLine.arguments.dropFirst())
switch (arguments.first, arguments.count) {
case ("displays", 1):
  say(describeDisplays())
case ("set", 4):
  guard let id = UInt32(arguments[1]), let percent = Double(arguments[3]) else { fail("Bad input") }
  if !setDisplay(id, arguments[2], percent) { fail("This display does not take \(arguments[2]) from the Mac") }
  say(["ok": true])
case ("mode", 3):
  guard let id = UInt32(arguments[1]), let mode = Int(arguments[2]), setMode(id, mode) else { fail("The display did not take this size") }
  say(["ok": true])
case ("trusted", _):
  say(["trusted": isTrusted(asking: arguments.last == "ask")])
case ("serve", 1):
  stayAndServe()
case ("try", 3):
  tryEvents(arguments[1], arguments[2])
case ("ddc", 1):
  say(["ask": ddcPacket([0x10], start: 0x6E).map(Int.init), "set": ddcPacket([0x10, 0, 50], start: 0x6E ^ 0x51).map(Int.init), "read": ddcReading(0x10, [0x6E, 0x88, 0x02, 0, 0x10, 0, 0, 100, 0, 75, 0x6E ^ 0x88 ^ 0x02 ^ 0x10 ^ 100 ^ 75 ^ 0x50]).map { [$0.now, $0.most] } ?? [], "bad": ddcReading(0x10, [UInt8](repeating: 0, count: 11)) == nil])
default:
  fail("displays | set <display> <what> <percent> | mode <display> <mode> | trusted [ask] | serve")
}
