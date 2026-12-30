import AVFoundation
import AppKit

private let chimeSeconds = 0.35

private func play(_ file: String, into ear: Ear) throws {
  let audio = try AVAudioFile(forReading: URL(fileURLWithPath: file), commonFormat: .pcmFormatInt16, interleaved: true)
  guard audio.processingFormat.sampleRate == Ear.rate, audio.processingFormat.channelCount == 1,
    let buffer = AVAudioPCMBuffer(pcmFormat: audio.processingFormat, frameCapacity: AVAudioFrameCount(audio.length)) else { throw Refusal("Needs 16 kHz mono") }
  try audio.read(into: buffer)
  let samples = Array(UnsafeBufferPointer(start: buffer.int16ChannelData![0], count: Int(buffer.frameLength)))
  Thread.detachNewThread {
    for at in stride(from: 0, to: samples.count, by: 1600) {
      ear.hear(Array(samples[at..<min(samples.count, at + 1600)]))
      Thread.sleep(forTimeInterval: 0.1)
    }
  }
}

func listen(_ path: String, microphone wanted: String, file: String?) throws -> Never {
  let link = try Link(path: path)
  let app = NSApplication.shared
  app.setActivationPolicy(.accessory)
  let ear = Ear(send: link.send)
  let badge = Badge(symbol: "ear", title: "Waiting for Hey AION", stop: "Stop listening") {
    link.send(["event": "stop"])
    exit(0)
  }
  let microphone = Microphone(wanted: wanted, ear: ear) { exit(0) }
  func start() {
    do {
      link.send(["event": "ready", "microphone": try microphone.start()])
    } catch {
      link.send(["event": "problem", "text": (error as? Refusal)?.text ?? error.localizedDescription])
      exit(1)
    }
  }
  if let file {
    try play(file, into: ear)
  } else {
    AVCaptureDevice.requestAccess(for: .audio) { isAllowed in
      DispatchQueue.main.async {
        if isAllowed { return start() }
        link.send(["event": "problem", "text": "Allow the microphone for AION Bot in System Settings, Privacy & Security"])
        exit(1)
      }
    }
  }
  Thread.detachNewThread {
    link.listen { message in
      let id = message["id"] as? Int ?? 0
      switch message["op"] as? String {
      case "woke": ear.woke(id)
      case "skip": ear.skip(id)
      case "next":
        if file == nil { DispatchQueue.main.async { NSSound(named: "Tink")?.play() } }
        ear.next(afterSeconds: file == nil ? chimeSeconds : 0)
      case "sorry": DispatchQueue.main.async { NSSound(named: "Basso")?.play() }
      default: break
      }
    }
    exit(0)
  }
  withExtendedLifetime(badge) { app.run() }
  exit(0)
}
