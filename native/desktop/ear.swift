import AVFoundation
import CoreAudio

final class Ear {
  static let rate = 16000.0
  private static let frame = 480
  private static let before = 12
  private static let startFrames = 4
  private static let endFrames = 24
  private static let headFrames = 78
  private static let mostFrames = 500
  private static let waitFrames = 270
  private static let louder: Float = 3
  private static let faintest: Float = 0.0006
  private static let floorRise: Float = 1.0006

  private enum Mode { case idle, head, asked, woken, skipped, next }
  private let send: ([String: Any]) -> Void
  private let queue = DispatchQueue(label: "ear", qos: .utility)
  private var mode = Mode.idle
  private var id = 0
  private var rest: [Int16] = []
  private var recent: [[Int16]] = []
  private var loud: [Bool] = []
  private var sound: [Int16] = []
  private var floor: Float = 0.01
  private var quiet = 0
  private var length = 0
  private var waited = 0
  private var deaf = 0
  private var isOver = false

  init(send: @escaping ([String: Any]) -> Void) { self.send = send }

  func hear(_ samples: [Int16]) {
    queue.async { [self] in
      rest += samples
      var at = 0
      while rest.count - at >= Ear.frame {
        take(Array(rest[at..<at + Ear.frame]))
        at += Ear.frame
      }
      rest.removeFirst(at)
    }
  }

  func woke(_ wanted: Int) {
    queue.async { [self] in
      guard wanted == id, mode == .asked else { return }
      mode = .woken
      if isOver { finish() }
    }
  }

  func skip(_ wanted: Int) {
    queue.async { [self] in
      guard wanted == id, mode == .asked else { return }
      sound = []
      mode = isOver ? .idle : .skipped
    }
  }

  func next(afterSeconds pause: Double) {
    queue.async { [self] in
      reset()
      mode = .next
      waited = 0
      deaf = Int(pause * Ear.rate) / Ear.frame
    }
  }

  private func reset() {
    mode = .idle
    sound = []
    recent = []
    loud = []
    quiet = 0
    length = 0
    isOver = false
  }

  private func level(_ frame: [Int16]) -> Float {
    var sum: Float = 0
    for i in 1..<frame.count {
      let step = Float(Int(frame[i]) - Int(frame[i - 1])) / 32768
      sum += step * step
    }
    return (sum / Float(frame.count)).squareRoot()
  }

  private func take(_ frame: [Int16]) {
    if deaf > 0 {
      deaf -= 1
      return
    }
    let now = level(frame)
    let isLoud = now > max(floor * Ear.louder, Ear.faintest)
    floor = now < floor ? floor * 0.8 + now * 0.2 : min(floor * Ear.floorRise, 0.05)
    if length == 0 { return wait(frame, isLoud) }
    length += 1
    quiet = isLoud ? 0 : quiet + 1
    if mode != .skipped && !isOver { sound += frame }
    let hasEnded = quiet >= Ear.endFrames || length >= Ear.mostFrames
    switch mode {
    case .head where hasEnded || length >= Ear.headFrames:
      mode = .asked
      isOver = hasEnded
      tell("head")
    case .asked where hasEnded: isOver = true
    case .asked where isOver && length > Ear.mostFrames * 2: reset()
    case .woken where hasEnded, .next where hasEnded: finish()
    case .skipped where hasEnded: reset()
    case .idle: reset()
    default: break
    }
  }

  private func wait(_ frame: [Int16], _ isLoud: Bool) {
    recent.append(frame)
    loud.append(isLoud)
    if recent.count > Ear.before { recent.removeFirst() }
    if loud.count > Ear.startFrames + 2 { loud.removeFirst() }
    if mode == .next {
      waited += 1
      if waited > Ear.waitFrames {
        reset()
        return send(["event": "none"])
      }
    }
    guard loud.filter({ $0 }).count >= Ear.startFrames else { return }
    guard !isLocked else { return reset() }
    sound = recent.flatMap { $0 }
    length = recent.count
    quiet = 0
    id += 1
    if mode != .next { mode = .head }
  }

  private func finish() {
    tell("said")
    reset()
  }

  private func tell(_ event: String) {
    let data = sound.withUnsafeBytes { Data($0) }
    send(["event": event, "id": id, "isOver": isOver, "sound": data.base64EncodedString()])
  }
}

final class Microphone: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate {
  private let session = AVCaptureSession()
  private let wanted: String
  private let ear: Ear
  private let onLost: () -> Void

  init(wanted: String, ear: Ear, onLost: @escaping () -> Void) {
    self.wanted = wanted
    self.ear = ear
    self.onLost = onLost
  }

  private func device() -> AVCaptureDevice? {
    let all = AVCaptureDevice.DiscoverySession(deviceTypes: [.microphone], mediaType: .audio, position: .unspecified).devices
    if let named = all.first(where: { !wanted.isEmpty && $0.localizedName == wanted }) { return named }
    let usual = AVCaptureDevice.default(for: .audio)
    let isBluetooth = usual.map { [kAudioDeviceTransportTypeBluetooth, kAudioDeviceTransportTypeBluetoothLE].contains(UInt32(bitPattern: $0.transportType)) } ?? false
    return isBluetooth ? all.first { UInt32(bitPattern: $0.transportType) == kAudioDeviceTransportTypeBuiltIn } ?? usual : usual
  }

  func start() throws -> String {
    guard let device = device() else { throw Refusal("No microphone found") }
    let input = try AVCaptureDeviceInput(device: device)
    let output = AVCaptureAudioDataOutput()
    output.audioSettings = [
      AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: Ear.rate, AVNumberOfChannelsKey: 1,
      AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false,
    ]
    guard session.canAddInput(input), session.canAddOutput(output) else { throw Refusal("The microphone does not open") }
    session.addInput(input)
    session.addOutput(output)
    output.setSampleBufferDelegate(self, queue: DispatchQueue(label: "microphone", qos: .utility))
    for name in [AVCaptureDevice.wasConnectedNotification, AVCaptureDevice.wasDisconnectedNotification, AVCaptureSession.runtimeErrorNotification] {
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in self?.onLost() }
    }
    session.startRunning()
    return device.localizedName
  }

  func captureOutput(_ output: AVCaptureOutput, didOutput buffer: CMSampleBuffer, from connection: AVCaptureConnection) {
    guard let block = CMSampleBufferGetDataBuffer(buffer) else { return }
    let size = CMBlockBufferGetDataLength(block) / 2
    var samples = [Int16](repeating: 0, count: size)
    guard CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: size * 2, destination: &samples) == kCMBlockBufferNoErr else { return }
    ear.hear(samples)
  }
}
