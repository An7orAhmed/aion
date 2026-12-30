import Foundation

struct Refusal: Error {
  let text: String
  init(_ text: String) { self.text = text }
}

final class Link {
  private let handle: Int32
  private let writing = NSLock()
  private static let maxLine = 4_000_000

  init(path: String) throws {
    handle = socket(AF_UNIX, SOCK_STREAM, 0)
    var address = sockaddr_un()
    address.sun_family = sa_family_t(AF_UNIX)
    let bytes = Array(path.utf8CString)
    guard handle >= 0, bytes.count <= MemoryLayout.size(ofValue: address.sun_path) else { throw Refusal("Bad socket path") }
    withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: bytes.map { UInt8(bitPattern: $0) }) }
    let size = socklen_t(MemoryLayout<sockaddr_un>.size)
    let result = withUnsafePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(handle, $0, size) } }
    guard result == 0 else { throw Refusal("AION does not answer") }
    var isOn: Int32 = 1
    setsockopt(handle, SOL_SOCKET, SO_NOSIGPIPE, &isOn, socklen_t(MemoryLayout<Int32>.size))
  }

  func send(_ message: [String: Any]) {
    guard var data = try? JSONSerialization.data(withJSONObject: message) else { return }
    data.append(10)
    writing.lock()
    defer { writing.unlock() }
    data.withUnsafeBytes { bytes in
      var sent = 0
      while sent < bytes.count {
        let count = write(handle, bytes.baseAddress! + sent, bytes.count - sent)
        if count <= 0 { return }
        sent += count
      }
    }
  }

  func listen(_ answer: ([String: Any]) -> Void) {
    var pending = Data()
    var buffer = [UInt8](repeating: 0, count: 65536)
    while true {
      let count = read(handle, &buffer, buffer.count)
      if count <= 0 || pending.count > Link.maxLine { return }
      pending.append(contentsOf: buffer[0..<count])
      while let end = pending.firstIndex(of: 10) {
        let line = pending[pending.startIndex..<end]
        pending = Data(pending[(end + 1)...])
        if let message = try? JSONSerialization.jsonObject(with: line) as? [String: Any] { answer(message) }
      }
    }
  }
}
