import AppKit
import Carbon.HIToolbox

enum Keys {
  private static let named: [String: Int] = [
    "enter": kVK_Return, "return": kVK_Return, "tab": kVK_Tab, "space": kVK_Space, "escape": kVK_Escape, "esc": kVK_Escape,
    "delete": kVK_Delete, "backspace": kVK_Delete, "up": kVK_UpArrow, "down": kVK_DownArrow, "left": kVK_LeftArrow, "right": kVK_RightArrow,
    "home": kVK_Home, "end": kVK_End, "pageup": kVK_PageUp, "pagedown": kVK_PageDown,
    "a": kVK_ANSI_A, "b": kVK_ANSI_B, "c": kVK_ANSI_C, "d": kVK_ANSI_D, "e": kVK_ANSI_E, "f": kVK_ANSI_F, "g": kVK_ANSI_G,
    "h": kVK_ANSI_H, "i": kVK_ANSI_I, "j": kVK_ANSI_J, "k": kVK_ANSI_K, "l": kVK_ANSI_L, "m": kVK_ANSI_M, "n": kVK_ANSI_N,
    "o": kVK_ANSI_O, "p": kVK_ANSI_P, "q": kVK_ANSI_Q, "r": kVK_ANSI_R, "s": kVK_ANSI_S, "t": kVK_ANSI_T, "u": kVK_ANSI_U,
    "v": kVK_ANSI_V, "w": kVK_ANSI_W, "x": kVK_ANSI_X, "y": kVK_ANSI_Y, "z": kVK_ANSI_Z,
    "0": kVK_ANSI_0, "1": kVK_ANSI_1, "2": kVK_ANSI_2, "3": kVK_ANSI_3, "4": kVK_ANSI_4, "5": kVK_ANSI_5, "6": kVK_ANSI_6,
    "7": kVK_ANSI_7, "8": kVK_ANSI_8, "9": kVK_ANSI_9, ",": kVK_ANSI_Comma, ".": kVK_ANSI_Period, "/": kVK_ANSI_Slash,
    "-": kVK_ANSI_Minus, "=": kVK_ANSI_Equal, "[": kVK_ANSI_LeftBracket, "]": kVK_ANSI_RightBracket,
  ]
  private static let modifiers: [String: CGEventFlags] = [
    "cmd": .maskCommand, "command": .maskCommand, "shift": .maskShift, "alt": .maskAlternate, "option": .maskAlternate, "ctrl": .maskControl, "control": .maskControl,
  ]

  static func press(_ keys: String, in pid: pid_t?) throws {
    var flags: CGEventFlags = []
    let parts = keys.lowercased().split(separator: "+").map { $0.trimmingCharacters(in: .whitespaces) }
    for part in parts.dropLast() {
      guard let flag = modifiers[part] else { throw Refusal("\(part) is not cmd, shift, alt or ctrl") }
      flags.insert(flag)
    }
    guard let last = parts.last, let code = named[last] else { throw Refusal("No key \(parts.last ?? keys). Use desktop.write for text") }
    post(CGKeyCode(code), flags, nil, pid)
  }

  static func type(_ text: String, in pid: pid_t) {
    for character in text { post(0, [], Array(String(character).utf16), pid) }
  }

  private static func post(_ code: CGKeyCode, _ flags: CGEventFlags, _ text: [UniChar]?, _ pid: pid_t?) {
    for isDown in [true, false] {
      guard let event = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: isDown) else { continue }
      event.flags = flags
      if let text { event.keyboardSetUnicodeString(stringLength: text.count, unicodeString: text) }
      if let pid { event.postToPid(pid) } else { event.post(tap: .cghidEventTap) }
      usleep(4000)
    }
  }
}
