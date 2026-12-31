import Foundation
import Network

final class Link {
  typealias Answer = (Result<Any, Error>) -> Void
  private let listener: NWListener
  private let token: String
  private let work: ([String: Any], @escaping Answer) -> Void

  init(port: UInt16, token: String, work: @escaping ([String: Any], @escaping Answer) -> Void) throws {
    let options = NWParameters.tcp
    options.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!)
    listener = try NWListener(using: options)
    self.token = token
    self.work = work
  }

  func start() {
    listener.newConnectionHandler = { [weak self] connection in
      connection.start(queue: .global(qos: .userInitiated))
      self?.read(connection, Data())
    }
    listener.start(queue: .global(qos: .userInitiated))
  }

  private func read(_ connection: NWConnection, _ start: Data) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { [weak self] data, _, isDone, error in
      guard let self else { return }
      var rest = start + (data ?? Data())
      while let end = rest.firstIndex(of: 10) {
        self.handle(Data(rest[rest.startIndex..<end]), connection)
        rest = Data(rest[(end + 1)...])
      }
      if isDone || error != nil || rest.count > 1 << 22 { return connection.cancel() }
      self.read(connection, rest)
    }
  }

  private func handle(_ line: Data, _ connection: NWConnection) {
    guard let request = try? JSONSerialization.jsonObject(with: line) as? [String: Any], request["token"] as? String == token else { return connection.cancel() }
    let id = request["id"] ?? 0
    work(request) { result in
      var answer: [String: Any] = ["id": id]
      switch result {
      case .success(let value): answer["result"] = value
      case .failure(let error): answer["error"] = error.localizedDescription
      }
      let data = (try? JSONSerialization.data(withJSONObject: answer)) ?? Data("{}".utf8)
      connection.send(content: data + Data([10]), completion: .contentProcessed { _ in })
    }
  }
}
