import AppKit

final class Badge: NSObject {
  private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
  private let place: NSMenuItem
  private let onStop: () -> Void

  init(symbol: String, title: String, stop: String, onStop: @escaping () -> Void) {
    self.onStop = onStop
    place = NSMenuItem(title: title, action: nil, keyEquivalent: "")
    super.init()
    item.button?.image = NSImage(systemSymbolName: symbol, accessibilityDescription: title)
    let menu = NSMenu()
    let stop = NSMenuItem(title: stop, action: #selector(stopped), keyEquivalent: "")
    stop.target = self
    menu.items = [place, .separator(), stop]
    item.menu = menu
  }

  func show(_ text: String) { place.title = text }
  @objc private func stopped() { onStop() }
}

func canControl(ask: Bool) -> Bool {
  AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: ask] as CFDictionary)
}

var isLocked: Bool {
  (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool ?? false
}

func serve(_ path: String) throws -> Never {
  let link = try Link(path: path)
  let work = Work()
  let quit = {
    work.desk.sleepAll()
    exit(0)
  }
  let app = NSApplication.shared
  app.setActivationPolicy(.accessory)
  let badge = Badge(symbol: "wand.and.rays", title: "AION Bot is ready", stop: "Stop AION Bot") {
    link.send(["event": "stop"])
    quit()
  }
  signal(SIGTERM, SIG_IGN)
  let ending = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
  ending.setEventHandler(handler: quit)
  ending.resume()
  Thread.detachNewThread {
    link.listen { message in
      autoreleasepool {
        let op = message["op"] as? String ?? ""
        let input = message["input"] as? [String: Any] ?? [:]
        var out: [String: Any] = ["call": message["call"] ?? 0]
        do {
          switch op {
          case "status": out["value"] = ["canControl": canControl(ask: input["ask"] as? Bool ?? false)]
          case "bundle": out["value"] = work.bundle(of: input["app"] as? String ?? "", input["url"] as? String ?? "")
          default:
            guard canControl(ask: false) else { throw Refusal("AION Bot has no permission") }
            guard !isLocked else { throw Refusal("The Mac is locked. The user has to unlock it first") }
            if let shown = message["shown"] as? String { DispatchQueue.main.async { badge.show(shown) } }
            out["value"] = try work.run(op, input)
          }
        } catch {
          out["error"] = (error as? Refusal)?.text ?? error.localizedDescription
        }
        link.send(out)
      }
    }
    DispatchQueue.main.async(execute: quit)
  }
  app.run()
  exit(0)
}

let arguments = CommandLine.arguments
do {
  switch arguments.count > 2 ? arguments[1] : "" {
  case "serve": try serve(arguments[2])
  case "listen": try listen(arguments[2], microphone: arguments.count > 3 ? arguments[3] : "", file: nil)
  case "play" where arguments.count == 4: try listen(arguments[2], microphone: "", file: arguments[3])
  default: _ = canControl(ask: true)
  }
} catch {
  FileHandle.standardError.write(Data("\((error as? Refusal)?.text ?? "\(error)")\n".utf8))
  exit(1)
}
