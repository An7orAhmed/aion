import ApplicationServices
import Foundation

struct MouseSettings: Codable, Equatable {
  var reverse = false
  var reverseSideways = false
  var smooth = false
  var lines = 0
  var sideButtons = false
  var clickGap = 0

  var isActive: Bool { self != MouseSettings() }
}

private let backKey: CGKeyCode = 33
private let forwardKey: CGKeyCode = 30
private let pixelsPerLine = 18.0
private let framesPerSecond = 120.0
private let share = 0.16

func isWheel(_ event: CGEvent) -> Bool {
  event.getIntegerValueField(.scrollWheelEventIsContinuous) == 0
}

func changeWheel(_ event: CGEvent, _ settings: MouseSettings) {
  change(event, .scrollWheelEventDeltaAxis1, .scrollWheelEventFixedPtDeltaAxis1, .scrollWheelEventPointDeltaAxis1, settings.reverse, settings.lines)
  change(event, .scrollWheelEventDeltaAxis2, .scrollWheelEventFixedPtDeltaAxis2, .scrollWheelEventPointDeltaAxis2, settings.reverseSideways, settings.lines)
}

private func change(_ event: CGEvent, _ line: CGEventField, _ fixed: CGEventField, _ point: CGEventField, _ isReversed: Bool, _ lines: Int) {
  var (whole, exact, pixels) = (event.getIntegerValueField(line), event.getDoubleValueField(fixed), event.getIntegerValueField(point))
  if whole == 0 && exact == 0 && pixels == 0 { return }
  if lines > 0 {
    let sign: Int64 = whole != 0 ? whole.signum() : exact != 0 ? (exact > 0 ? 1 : -1) : pixels.signum()
    whole = sign * Int64(lines)
    exact = Double(whole)
    pixels = Int64(Double(whole) * 10)
  }
  let turn: Int64 = isReversed ? -1 : 1
  event.setIntegerValueField(line, value: whole * turn)
  event.setDoubleValueField(fixed, value: exact * Double(turn))
  event.setIntegerValueField(point, value: pixels * turn)
}

final class Mouse {
  private var settings: MouseSettings
  private var tap: CFMachPort?
  private var source: CFRunLoopSource?
  private var glide: Timer?
  private var left = (y: 0.0, x: 0.0)
  private var flags = CGEventFlags()
  private var lastUp: [Int64: UInt64] = [:]
  private var ignoredDown: Set<Int64> = []

  init(_ settings: MouseSettings = MouseSettings()) {
    self.settings = settings
  }

  func use(_ next: MouseSettings) -> Bool {
    settings = next
    if !next.isActive {
      stop()
      return true
    }
    return tap != nil || start()
  }

  private func start() -> Bool {
    let kinds: [CGEventType] = [.scrollWheel, .otherMouseDown, .otherMouseUp, .leftMouseDown, .leftMouseUp]
    let mask = kinds.reduce(CGEventMask(0)) { $0 | 1 << CGEventMask($1.rawValue) }
    let own = Unmanaged.passUnretained(self).toOpaque()
    let handler: CGEventTapCallBack = { _, type, event, info in
      Unmanaged<Mouse>.fromOpaque(info!).takeUnretainedValue().handle(type, event).map { Unmanaged.passUnretained($0) }
    }
    guard let made = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap, eventsOfInterest: mask, callback: handler, userInfo: own) else { return false }
    tap = made
    source = CFMachPortCreateRunLoopSource(nil, made, 0)
    CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
    return true
  }

  private func stop() {
    glide?.invalidate()
    glide = nil
    left = (0, 0)
    ignoredDown = []
    if let tap { CFMachPortInvalidate(tap) }
    if let source { CFRunLoopRemoveSource(CFRunLoopGetMain(), source, .commonModes) }
    (tap, source) = (nil, nil)
  }

  func handle(_ type: CGEventType, _ event: CGEvent) -> CGEvent? {
    switch type {
    case .tapDisabledByTimeout, .tapDisabledByUserInput:
      if let tap { CGEvent.tapEnable(tap: tap, enable: true) }
      return event
    case .scrollWheel:
      return scroll(event)
    case .otherMouseDown, .otherMouseUp:
      return sideButton(type, event)
    case .leftMouseDown, .leftMouseUp:
      return click(type, event)
    default:
      return event
    }
  }

  private func scroll(_ event: CGEvent) -> CGEvent? {
    guard isWheel(event) else { return event }
    changeWheel(event, settings)
    guard settings.smooth else { return event }
    left.y += event.getDoubleValueField(.scrollWheelEventFixedPtDeltaAxis1) * pixelsPerLine
    left.x += event.getDoubleValueField(.scrollWheelEventFixedPtDeltaAxis2) * pixelsPerLine
    flags = event.flags
    if glide == nil {
      let timer = Timer(timeInterval: 1 / framesPerSecond, repeats: true) { [weak self] _ in self?.step() }
      RunLoop.main.add(timer, forMode: .common)
      glide = timer
    }
    return nil
  }

  private func step() {
    let part = { (rest: Double) -> Double in abs(rest) < 1 ? 0 : (rest * share).rounded(.awayFromZero) }
    let (y, x) = (part(left.y), part(left.x))
    if y == 0 && x == 0 {
      glide?.invalidate()
      glide = nil
      left = (0, 0)
      return
    }
    left.y -= y
    left.x -= x
    let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: Int32(y), wheel2: Int32(x), wheel3: 0)
    event?.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
    event?.flags = flags
    event?.post(tap: .cgSessionEventTap)
  }

  private func sideButton(_ type: CGEventType, _ event: CGEvent) -> CGEvent? {
    let button = event.getIntegerValueField(.mouseEventButtonNumber)
    guard settings.sideButtons, button == 3 || button == 4 else { return event }
    if type == .otherMouseDown {
      for isDown in [true, false] {
        let key = CGEvent(keyboardEventSource: nil, virtualKey: button == 3 ? backKey : forwardKey, keyDown: isDown)
        key?.flags = .maskCommand
        key?.post(tap: .cgSessionEventTap)
      }
    }
    return nil
  }

  private func click(_ type: CGEventType, _ event: CGEvent) -> CGEvent? {
    let button = event.getIntegerValueField(.mouseEventButtonNumber)
    guard settings.clickGap > 0 else { return event }
    if type == .leftMouseUp {
      if ignoredDown.remove(button) != nil { return nil }
      lastUp[button] = event.timestamp
      return event
    }
    let gap = UInt64(settings.clickGap) * 1_000_000
    if let before = lastUp[button], event.timestamp >= before, event.timestamp - before < gap {
      ignoredDown.insert(button)
      return nil
    }
    return event
  }
}
