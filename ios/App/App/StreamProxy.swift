import Foundation
import Network

/// Tiny loopback HTTP proxy for internet radio streams (the iOS twin of StreamProxy.java).
/// Streams fetched through it carry CORS headers, so the page's Web Audio analyser can read
/// them. Listens on 127.0.0.1 only and wants a random per-run token in the path.
final class StreamProxy {
    static let shared = StreamProxy()

    let token: String
    private var listener: NWListener?
    private var readyPort: UInt16 = 0
    private var waiting: [(Result<UInt16, Error>) -> Void] = []
    private let queue = DispatchQueue(label: "cz.sampl.modmelo.proxy")
    private let session: URLSession

    private init() {
        var bytes = [UInt8](repeating: 0, count: 16)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        token = bytes.map { String(format: "%02x", $0) }.joined()
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 30
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
        cfg.urlCache = nil
        session = URLSession(configuration: cfg)
    }

    /// The port, once the listener is up (started on the first call).
    func port(_ done: @escaping (Result<UInt16, Error>) -> Void) {
        queue.async {
            if self.readyPort != 0 { return done(.success(self.readyPort)) }
            self.waiting.append(done)
            if self.listener == nil { self.start() }
        }
    }

    private func start() {
        do {
            let params = NWParameters.tcp
            params.requiredLocalEndpoint = NWEndpoint.hostPort(host: "127.0.0.1", port: .any)
            params.allowLocalEndpointReuse = true
            let l = try NWListener(using: params)
            l.newConnectionHandler = { [weak self] c in self?.handle(c) }
            l.stateUpdateHandler = { [weak self] state in
                guard let self = self else { return }
                switch state {
                case .ready:
                    self.readyPort = l.port?.rawValue ?? 0
                    self.finish(.success(self.readyPort))
                case .failed(let e):
                    self.listener = nil
                    self.readyPort = 0
                    self.finish(.failure(e))
                default:
                    break
                }
            }
            listener = l
            l.start(queue: queue)
        } catch {
            finish(.failure(error))
        }
    }

    private func finish(_ r: Result<UInt16, Error>) {
        let w = waiting
        waiting = []
        for cb in w { cb(r) }
    }

    // ------------------------------------------------------------------ one request

    private func handle(_ c: NWConnection) {
        c.start(queue: queue)
        readHead(c, Data()) { [weak self] head in
            guard let self = self, let head = head else { return c.cancel() }
            Task { await self.serve(c, head) }
        }
    }

    /// Reads up to the blank line that ends the request's headers.
    private func readHead(_ c: NWConnection, _ got: Data, _ done: @escaping (String?) -> Void) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 16384) { data, _, complete, error in
            var all = got
            if let d = data { all.append(d) }
            if let r = all.range(of: Data("\r\n\r\n".utf8)) {
                return done(String(data: all.subdata(in: 0..<r.lowerBound), encoding: .isoLatin1))
            }
            if error != nil || complete || all.count > 32768 { return done(nil) }
            self.readHead(c, all, done)
        }
    }

    private func send(_ c: NWConnection, _ data: Data) async -> Bool {
        await withCheckedContinuation { cont in
            c.send(content: data, completion: .contentProcessed { err in cont.resume(returning: err == nil) })
        }
    }

    private func reply(_ c: NWConnection, _ text: String) async {
        _ = await send(c, Data(text.utf8))
        c.cancel()
    }

    private func serve(_ c: NWConnection, _ head: String) async {
        let lines = head.components(separatedBy: "\r\n")
        let parts = (lines.first ?? "").split(separator: " ").map(String.init)
        guard parts.count >= 2 else { return c.cancel() }
        var headers: [String: String] = [:]
        for line in lines.dropFirst() {
            guard let i = line.firstIndex(of: ":") else { continue }
            headers[line[..<i].trimmingCharacters(in: .whitespaces).lowercased()] = line[line.index(after: i)...].trimmingCharacters(in: .whitespaces)
        }
        let method = parts[0]
        let cors = "Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: *\r\nAccess-Control-Expose-Headers: *\r\n"
        if method == "OPTIONS" {
            return await reply(c, "HTTP/1.1 204 No Content\r\n\(cors)Content-Length: 0\r\nConnection: close\r\n\r\n")
        }
        let prefix = "/p/\(token)?url="
        guard parts[1].hasPrefix(prefix) else {
            return await reply(c, "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
        }
        let raw = String(parts[1].dropFirst(prefix.count)).replacingOccurrences(of: "+", with: " ")
        guard let target = raw.removingPercentEncoding, target.hasPrefix("http://") || target.hasPrefix("https://"),
              let url = URL(string: target) else { return c.cancel() }

        var req = URLRequest(url: url)
        req.httpMethod = method == "HEAD" ? "HEAD" : "GET"
        req.setValue(SamplPlugin.userAgent, forHTTPHeaderField: "User-Agent")
        req.setValue("0", forHTTPHeaderField: "Icy-MetaData")
        if let range = headers["range"] { req.setValue(range, forHTTPHeaderField: "Range") }
        req.timeoutInterval = 30

        do {
            let (bytes, response) = try await session.bytes(for: req)
            let http = response as? HTTPURLResponse
            let code = http?.statusCode ?? 200
            var h = "HTTP/1.1 \(code) OK\r\n\(cors)"
            let type = http?.value(forHTTPHeaderField: "Content-Type") ?? ""
            h += "Content-Type: \(type.isEmpty ? "audio/mpeg" : type)\r\n"
            if response.expectedContentLength >= 0 { h += "Content-Length: \(response.expectedContentLength)\r\n" }
            for k in ["Accept-Ranges", "Content-Range"] {
                if let v = http?.value(forHTTPHeaderField: k) { h += "\(k): \(v)\r\n" }
            }
            h += "Cache-Control: no-store\r\nConnection: close\r\n\r\n"
            guard await send(c, Data(h.utf8)), method != "HEAD" else {
                bytes.task.cancel()
                return c.cancel()
            }
            // Passed on in pieces; each waits for the last to go out (the page reads at the
            // speed it plays), and a closed connection (pause, a new station) stops the download
            var buf = Data()
            buf.reserveCapacity(8192)
            for try await b in bytes {
                buf.append(b)
                if buf.count >= 4096 {
                    if !(await send(c, buf)) { break }
                    buf.removeAll(keepingCapacity: true)
                }
            }
            if !buf.isEmpty { _ = await send(c, buf) }
            bytes.task.cancel()
        } catch {
            // the station went away or the page closed the connection
        }
        c.cancel()
    }
}
