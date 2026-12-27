import AppKit
import CoreGraphics
import IOKit

private typealias GetLight = @convention(c) (UInt32, UnsafeMutablePointer<Float>) -> Int32
private typealias SetLight = @convention(c) (UInt32, Float) -> Int32
private typealias MakeService = @convention(c) (CFAllocator?, io_service_t) -> Unmanaged<CFTypeRef>?
private typealias MoveBytes = @convention(c) (CFTypeRef, UInt32, UInt32, UnsafeMutableRawPointer, UInt32) -> IOReturn

private func symbol<T>(_ name: String, _ library: String, as type: T.Type) -> T? {
  guard let handle = dlopen(library, RTLD_LAZY), let found = dlsym(handle, name) else { return nil }
  return unsafeBitCast(found, to: type)
}

private let displayServices = "/System/Library/PrivateFrameworks/DisplayServices.framework/DisplayServices"
private let ioKit = "/System/Library/Frameworks/IOKit.framework/IOKit"
private let getLight = symbol("DisplayServicesGetBrightness", displayServices, as: GetLight.self)
private let setLight = symbol("DisplayServicesSetBrightness", displayServices, as: SetLight.self)
private let makeService = symbol("IOAVServiceCreateWithService", ioKit, as: MakeService.self)
private let readBytes = symbol("IOAVServiceReadI2C", ioKit, as: MoveBytes.self)
private let writeBytes = symbol("IOAVServiceWriteI2C", ioKit, as: MoveBytes.self)

private let monitorAddress: UInt32 = 0x37
private let hostAddress: UInt8 = 0x51
private let tries = 4
let monitorCodes: [String: UInt8] = ["brightness": 0x10, "contrast": 0x12, "volume": 0x62]

func ddcReading(_ code: UInt8, _ answer: [UInt8]) -> (now: Int, most: Int)? {
  guard answer.count == 11, answer.prefix(10).reduce(UInt8(0x50), ^) == answer[10], answer[2] == 2, answer[3] == 0, answer[4] == code else { return nil }
  let most = Int(answer[6]) << 8 | Int(answer[7])
  return most > 0 ? (Int(answer[8]) << 8 | Int(answer[9]), most) : nil
}

func ddcPacket(_ body: [UInt8], start: UInt8) -> [UInt8] {
  let packet = [0x80 | UInt8(body.count + 1), UInt8(body.count)] + body
  return packet + [packet.reduce(start, ^)]
}

struct Monitor {
  let service: CFTypeRef

  private func send(_ packet: [UInt8]) -> Bool {
    var bytes = packet
    usleep(10_000)
    return writeBytes?(service, monitorAddress, UInt32(hostAddress), &bytes, UInt32(bytes.count)) == KERN_SUCCESS
  }

  func read(_ code: UInt8) -> (now: Int, most: Int)? {
    for turn in 0..<tries {
      guard send(ddcPacket([code], start: turn % 2 == 0 ? 0x6E : 0x6E ^ hostAddress)) else { continue }
      usleep(50_000)
      var answer = [UInt8](repeating: 0, count: 11)
      if readBytes?(service, monitorAddress, 0, &answer, 11) == KERN_SUCCESS, let reading = ddcReading(code, answer) { return reading }
    }
    return nil
  }

  func write(_ code: UInt8, share: Double) -> Bool {
    guard let most = read(code)?.most else { return false }
    let value = Int((Double(most) * share).rounded())
    let packet = ddcPacket([code, UInt8(value >> 8), UInt8(value & 0xFF)], start: 0x6E ^ hostAddress)
    for _ in 0..<tries where send(packet) {
      usleep(50_000)
      if let now = read(code)?.now, abs(now - value) <= 1 { return true }
    }
    return false
  }
}

private func number(_ dictionary: NSDictionary?, _ key: String) -> UInt32? {
  (dictionary?[key] as? NSNumber)?.uint32Value
}

private func nameOf(_ entry: io_registry_entry_t) -> String {
  var name = [CChar](repeating: 0, count: 128)
  IORegistryEntryGetName(entry, &name)
  return String(cString: name)
}

func findMonitors(_ displays: [CGDirectDisplayID]) -> [CGDirectDisplayID: Monitor] {
  let outside = displays.filter { CGDisplayIsBuiltin($0) == 0 }
  guard !outside.isEmpty, let makeService else { return [:] }
  var list = io_iterator_t()
  guard IORegistryEntryCreateIterator(IORegistryGetRootEntry(kIOMainPortDefault), kIOServicePlane, IOOptionBits(kIORegistryIterateRecursively), &list) == KERN_SUCCESS else { return [:] }
  defer { IOObjectRelease(list) }
  var found: [(product: NSDictionary?, monitor: Monitor)] = []
  var product: NSDictionary?
  while case let entry = IOIteratorNext(list), entry != 0 {
    defer { IOObjectRelease(entry) }
    let property = { (key: String) in IORegistryEntryCreateCFProperty(entry, key as CFString, nil, 0)?.takeRetainedValue() }
    switch nameOf(entry) {
    case "AppleCLCD2", "IOMobileFramebufferShim":
      product = (property("DisplayAttributes") as? NSDictionary)?["ProductAttributes"] as? NSDictionary
    case "DCPAVServiceProxy" where property("Location") as? String == "External":
      if let service = makeService(nil, entry)?.takeRetainedValue() { found.append((product, Monitor(service: service))) }
    default:
      break
    }
  }
  if outside.count == 1, found.count == 1 { return [outside[0]: found[0].monitor] }
  var matched: [CGDirectDisplayID: Monitor] = [:]
  for id in outside {
    let same = found.filter { number($0.product, "ProductID") == CGDisplayModelNumber(id) && number($0.product, "LegacyManufacturerID") == CGDisplayVendorNumber(id) }
    let exact = same.filter { number($0.product, "SerialNumber") == CGDisplaySerialNumber(id) }
    if same.count == 1 { matched[id] = same[0].monitor } else if exact.count == 1 { matched[id] = exact[0].monitor }
  }
  return matched
}

func activeDisplays() -> [CGDirectDisplayID] {
  var count: UInt32 = 0
  CGGetActiveDisplayList(0, nil, &count)
  var list = [CGDirectDisplayID](repeating: 0, count: Int(count))
  CGGetActiveDisplayList(count, &list, &count)
  return Array(list.prefix(Int(count)))
}

private func builtInLight(_ id: CGDirectDisplayID) -> Int? {
  var value: Float = 0
  guard let getLight, getLight(id, &value) == 0 else { return nil }
  return Int((value * 100).rounded())
}

private func modesOf(_ id: CGDirectDisplayID) -> [CGDisplayMode] {
  let options = [kCGDisplayShowDuplicateLowResolutionModes: true] as CFDictionary
  return ((CGDisplayCopyAllDisplayModes(id, options) as? [CGDisplayMode]) ?? []).filter { $0.isUsableForDesktopGUI() }
}

private func describe(_ mode: CGDisplayMode) -> [String: Any] {
  ["id": Int(mode.ioDisplayModeID), "width": mode.width, "height": mode.height, "hz": Int(mode.refreshRate.rounded()), "sharp": mode.pixelWidth > mode.width]
}

func describeDisplays() -> [[String: Any]] {
  let ids = activeDisplays()
  let monitors = findMonitors(ids)
  let names = Dictionary(NSScreen.screens.compactMap { screen in (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber).map { ($0.uint32Value, screen.localizedName) } }, uniquingKeysWith: { first, _ in first })
  return ids.map { id in
    let isBuiltIn = CGDisplayIsBuiltin(id) != 0
    var facts: [String: Any] = ["id": Int(id), "name": names[id] ?? "Display", "builtIn": isBuiltIn, "main": CGDisplayIsMain(id) != 0]
    if let light = builtInLight(id) { facts["brightness"] = light }
    if let monitor = monitors[id] {
      for (name, code) in monitorCodes where facts[name] == nil {
        if let reading = monitor.read(code) { facts[name] = Int((Double(reading.now) / Double(reading.most) * 100).rounded()) }
      }
    }
    if let now = CGDisplayCopyDisplayMode(id) { facts["mode"] = describe(now) }
    var seen = Set<String>()
    let ordered = modesOf(id).sorted { ($0.width, $0.height, $0.refreshRate, $0.pixelWidth) > ($1.width, $1.height, $1.refreshRate, $1.pixelWidth) }
    facts["modes"] = ordered.filter { seen.insert("\($0.width)x\($0.height)@\($0.refreshRate.rounded())").inserted }.map(describe)
    return facts
  }
}

func setDisplay(_ id: CGDirectDisplayID, _ what: String, _ percent: Double) -> Bool {
  let share = min(max(percent, 0), 100) / 100
  if what == "brightness", builtInLight(id) != nil { return setLight?(id, Float(share)) == 0 }
  guard let code = monitorCodes[what], let monitor = findMonitors(activeDisplays())[id] else { return false }
  return monitor.write(code, share: share)
}

func setMode(_ id: CGDirectDisplayID, _ mode: Int) -> Bool {
  guard let wanted = modesOf(id).first(where: { Int($0.ioDisplayModeID) == mode }) else { return false }
  var change: CGDisplayConfigRef?
  guard CGBeginDisplayConfiguration(&change) == .success else { return false }
  guard CGConfigureDisplayWithDisplayMode(change, id, wanted, nil) == .success else {
    CGCancelDisplayConfiguration(change)
    return false
  }
  return CGCompleteDisplayConfiguration(change, .permanently) == .success
}

func dim(_ levels: [String: Double]) {
  CGDisplayRestoreColorSyncSettings()
  for id in activeDisplays() {
    guard let level = levels[String(id)], level > 0 else { continue }
    let most = CGGammaValue(1 - min(level, 80) / 100)
    CGSetDisplayTransferByFormula(id, 0, most, 1, 0, most, 1, 0, most, 1)
  }
}
