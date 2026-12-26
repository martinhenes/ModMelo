import AVFoundation
import Capacitor
import MediaPlayer
import UIKit
import UniformTypeIdentifiers

/// Native helpers for the iOS build of ModMelo, the twin of SamplPlugin.java (same "Sampl"
/// methods, called by src/mobile/android-api.js): file and folder pickers, reading the start of
/// a file for tags, the archive cache, the stream proxy, app info and the lock screen /
/// Control Center (Now Playing and the remote commands).
@objc(SamplPlugin)
public class SamplPlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate {
    public let identifier = "SamplPlugin"
    public let jsName = "Sampl"
    public let pluginMethods: [CAPPluginMethod] = [
        "updateDownload", "updateInstall", "pickFiles", "canRead", "releaseUnusedGrants", "pickFolder",
        "syncPick", "syncList", "syncRead", "syncWrite", "syncRemove", "saveText", "readHead",
        "archiveRemove", "archiveCached", "archiveWrite", "archiveDownload", "proxy", "info",
        "library", "browseResult", "session", "requestPermissions"
    ].map { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }

    nonisolated static var userAgent: String {
        let v = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        return "ModMelo/\(v) (iOS)"
    }

    private static let maxFiles = 20000
    private static let archiveMaxBytes: Int64 = 150 * 1024 * 1024
    private let work = DispatchQueue(label: "cz.sampl.modmelo.files", qos: .userInitiated, attributes: .concurrent)

    override public func load() {
        restoreBookmarks()
        setUpAudio()
    }

    // ------------------------------------------------------------------ app folders

    private var fm: FileManager { FileManager.default }

    /// Library/Caches/archive-cache: downloaded and unpacked songs, which the system may clear
    /// (ensureFile in android-api.js fetches them again); left out of backups.
    private var cacheRoot: URL { fm.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("archive-cache", isDirectory: true) }
    /// Library/ModMelo: the songs of offline playlists (offline/) and the copies of picked small files (picked/)
    private var ownRoot: URL { fm.urls(for: .libraryDirectory, in: .userDomainMask)[0].appendingPathComponent("ModMelo", isDirectory: true) }

    private static func safeName(_ s: String) -> String {
        var out = String(s.map { "\\/:*?\"<>|".contains($0) || $0.asciiValue.map { $0 < 0x20 } == true ? "_" : $0 })
        while out.hasPrefix(".") { out.removeFirst() }
        return out.isEmpty ? "file" : String(out.prefix(120))
    }

    private static func fnv(_ s: String) -> String {
        var h: UInt32 = 0x811c9dc5
        for b in s.utf8 { h = (h ^ UInt32(b)) &* 0x01000193 }
        return String(format: "%08x", h)
    }

    private func fileURL(_ s: String) -> URL? {
        if s.hasPrefix("file:") { return URL(string: s) }
        if s.hasPrefix("/") { return URL(fileURLWithPath: s) }
        return nil
    }

    private func entry(_ u: URL) -> [String: Any] {
        let size = (try? u.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        return ["uri": u.absoluteString, "name": u.lastPathComponent, "size": size]
    }

    // ------------------------------------------------------------------ lasting access
    /*
      A file or folder picked "in place" (Files, iCloud Drive, a USB drive) can only be read
      while its security scope is open, and only by its bookmark after a restart. Each picked
      folder, sync folder and big file (MP3, FLAC…) keeps a bookmark, opened again at start;
      small songs (modules, chip music, packages) are copied into Library/ModMelo/picked instead,
      like on Android.
    */
    private static let bookmarksKey = "sampl.bookmarks"
    private var bookmarks: [String: [String: Any]] = [:] // url string -> { data, kind }
    private var open: [String: URL] = [:] // url string -> the URL its scope was opened on
    private let lock = NSLock()

    private func restoreBookmarks() {
        let saved = UserDefaults.standard.dictionary(forKey: Self.bookmarksKey) as? [String: [String: Any]] ?? [:]
        var fresh: [String: [String: Any]] = [:]
        for (key, b) in saved {
            guard let data = b["data"] as? Data else { continue }
            var stale = false
            guard let u = try? URL(resolvingBookmarkData: data, options: [], relativeTo: nil, bookmarkDataIsStale: &stale) else { continue }
            _ = u.startAccessingSecurityScopedResource()
            var entry = b
            if stale, let d = try? u.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil) { entry["data"] = d }
            open[key] = u
            fresh[key] = entry
        }
        bookmarks = fresh
        UserDefaults.standard.set(fresh, forKey: Self.bookmarksKey)
    }

    private func remember(_ u: URL, kind: String) {
        guard let data = try? u.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil) else { return }
        lock.lock()
        bookmarks[u.absoluteString] = ["data": data, "kind": kind]
        open[u.absoluteString] = u
        UserDefaults.standard.set(bookmarks, forKey: Self.bookmarksKey)
        lock.unlock()
    }

    /// The opened URL of a bookmarked folder (sync folder ids are their URL strings).
    private func scoped(_ id: String) -> URL? {
        lock.lock()
        defer { lock.unlock() }
        return open[id] ?? fileURL(id)
    }

    private func inContainer(_ u: URL) -> Bool {
        u.standardizedFileURL.path.hasPrefix(URL(fileURLWithPath: NSHomeDirectory()).standardizedFileURL.path + "/")
    }

    // ------------------------------------------------------------------ pickers

    private enum PickKind { case files, folder, sync, save }
    private var pickKind: PickKind = .files
    private var pickCall: CAPPluginCall?
    private var pickCopyExts = Set<String>()
    private var pickCopyMax: Int = 16 * 1024 * 1024
    private var saveTemp: URL?

    private func present(_ picker: UIDocumentPickerViewController, _ call: CAPPluginCall, _ kind: PickKind) {
        if let old = pickCall { old.resolve(kind == .files || kind == .folder ? ["files": []] : [:]) }
        pickCall = call
        pickKind = kind
        DispatchQueue.main.async {
            picker.delegate = self
            picker.modalPresentationStyle = .formSheet
            self.bridge?.viewController?.present(picker, animated: true)
        }
    }

    @objc func pickFiles(_ call: CAPPluginCall) {
        pickCopyExts = Set((call.getArray("copyExts") as? [String] ?? []).map { $0.lowercased() })
        pickCopyMax = call.getInt("copyMax") ?? 16 * 1024 * 1024
        DispatchQueue.main.async {
            // chip formats have no type of their own: any item
            let p = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: false)
            p.allowsMultipleSelection = true
            self.present(p, call, .files)
        }
    }

    @objc func pickFolder(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.present(UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false), call, .folder)
        }
    }

    @objc func syncPick(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.present(UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false), call, .sync)
        }
    }

    /// A text file the user saves (a playlist to share): the system's "save to Files" sheet;
    /// resolves { uri } or {} when cancelled.
    @objc func saveText(_ call: CAPPluginCall) {
        let dir = fm.temporaryDirectory.appendingPathComponent("save-\(UUID().uuidString)", isDirectory: true)
        let f = dir.appendingPathComponent(Self.safeName(call.getString("name", "file")))
        do {
            try fm.createDirectory(at: dir, withIntermediateDirectories: true)
            try Data(call.getString("text", "").utf8).write(to: f)
        } catch {
            return call.reject("The file cannot be written: \(error.localizedDescription)")
        }
        saveTemp = dir
        DispatchQueue.main.async {
            self.present(UIDocumentPickerViewController(forExporting: [f], asCopy: true), call, .save)
        }
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        guard let call = pickCall else { return }
        pickCall = nil
        cleanSave()
        call.resolve(pickKind == .files || pickKind == .folder ? ["files": []] : [:])
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = pickCall else { return }
        pickCall = nil
        let kind = pickKind
        work.async {
            switch kind {
            case .files: call.resolve(["files": urls.compactMap { self.addPicked($0) }])
            case .folder: self.onFolder(call, urls.first)
            case .sync: self.onSync(call, urls.first)
            case .save:
                self.cleanSave()
                call.resolve(urls.first.map { ["uri": $0.absoluteString] } ?? [:])
            }
        }
    }

    private func cleanSave() {
        if let d = saveTemp { try? fm.removeItem(at: d) }
        saveTemp = nil
    }

    private func addPicked(_ u: URL) -> [String: Any]? {
        let opened = u.startAccessingSecurityScopedResource()
        let name = u.lastPathComponent
        let ext = u.pathExtension.lowercased()
        let size = (try? u.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        // a small song of a format to copy: a copy of its own, no bookmark needed
        if pickCopyExts.contains(ext), size > 0, size <= pickCopyMax, let copy = copyPicked(u, name) {
            if opened { u.stopAccessingSecurityScopedResource() }
            return ["uri": copy.absoluteString, "name": name, "size": size, "source": u.absoluteString]
        }
        if !inContainer(u) { remember(u, kind: "file") }
        if (try? u.resourceValues(forKeys: [.ubiquitousItemDownloadingStatusKey]).ubiquitousItemDownloadingStatus) == .notDownloaded {
            try? fm.startDownloadingUbiquitousItem(at: u)
        }
        return ["uri": u.absoluteString, "name": name, "size": size]
    }

    /// Library/ModMelo/picked/<key of the URL>/<name>: the same file picked again is the same copy.
    private func copyPicked(_ u: URL, _ name: String) -> URL? {
        let dir = ownRoot.appendingPathComponent("picked", isDirectory: true).appendingPathComponent(Self.fnv(u.absoluteString), isDirectory: true)
        let out = dir.appendingPathComponent(Self.safeName(name))
        var result: URL?
        var err: NSError?
        // coordinated: a file of iCloud Drive is downloaded first
        NSFileCoordinator().coordinate(readingItemAt: u, options: [.withoutChanges], error: &err) { src in
            do {
                try fm.createDirectory(at: dir, withIntermediateDirectories: true)
                let part = dir.appendingPathComponent(out.lastPathComponent + ".part")
                try? fm.removeItem(at: part)
                try fm.copyItem(at: src, to: part)
                try? fm.removeItem(at: out)
                try fm.moveItem(at: part, to: out)
                result = out
            } catch {
                result = nil
            }
        }
        return result
    }

    private func onFolder(_ call: CAPPluginCall, _ folder: URL?) {
        guard let folder = folder else { return call.resolve(["files": []]) }
        _ = folder.startAccessingSecurityScopedResource()
        if !inContainer(folder) { remember(folder, kind: "folder") }
        let exts = Set((call.getArray("exts") as? [String] ?? []).map { $0.lowercased() })
        var files: [[String: Any]] = []
        let keys: [URLResourceKey] = [.isDirectoryKey, .fileSizeKey]
        let walk = fm.enumerator(at: folder, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles, .skipsPackageDescendants])
        while let u = walk?.nextObject() as? URL, files.count < Self.maxFiles {
            let rv = try? u.resourceValues(forKeys: Set(keys))
            if rv?.isDirectory == true { continue }
            let name = u.lastPathComponent
            let ext = u.pathExtension.lowercased()
            // "xm." in exts stands for Amiga-style names that start with the format ("XM.song")
            let prefix = name.firstIndex(of: ".").map { name[...$0].lowercased() } ?? ""
            if !exts.isEmpty, !exts.contains(ext), !exts.contains(prefix) { continue }
            files.append(["uri": u.absoluteString, "name": name, "size": rv?.fileSize ?? 0])
        }
        call.resolve(["files": files])
    }

    /// Can the file still be read? (a bookmark whose file has gone, a copy the system cleared)
    @objc func canRead(_ call: CAPPluginCall) {
        let u = fileURL(call.getString("uri", ""))
        call.resolve(["ok": u.map { fm.isReadableFile(atPath: $0.path) } ?? false])
    }

    /// Gives back the bookmarks of single files no list needs (keep: the URIs that are used);
    /// folders (the library's, the sync folder) always stay.
    @objc func releaseUnusedGrants(_ call: CAPPluginCall) {
        let keep = Set(call.getArray("keep") as? [String] ?? [])
        lock.lock()
        var released = 0
        let total = bookmarks.count
        for (key, b) in bookmarks where (b["kind"] as? String) == "file" && !keep.contains(key) {
            open.removeValue(forKey: key)?.stopAccessingSecurityScopedResource()
            bookmarks.removeValue(forKey: key)
            released += 1
        }
        UserDefaults.standard.set(bookmarks, forKey: Self.bookmarksKey)
        lock.unlock()
        call.resolve(["released": released, "total": total])
    }

    // ------------------------------------------------------------------ sync folder
    // A folder of the user's own to sync with (iCloud Drive, a NAS share…): picked once, with a
    // bookmark to read and write it. Each device keeps one file there (modmelo-sync-<device>.json).

    private func onSync(_ call: CAPPluginCall, _ folder: URL?) {
        guard let folder = folder else { return call.resolve([:]) }
        _ = folder.startAccessingSecurityScopedResource()
        remember(folder, kind: "sync")
        call.resolve(["id": folder.absoluteString, "name": folder.lastPathComponent])
    }

    private func syncDir(_ call: CAPPluginCall) throws -> URL {
        guard let d = scoped(call.getString("id", "")) else { throw NSError(domain: "Sampl", code: 1, userInfo: [NSLocalizedDescriptionKey: "no folder"]) }
        return d
    }

    private func syncFile(_ call: CAPPluginCall) throws -> URL {
        let name = call.getString("name", "")
        if name.isEmpty || name.contains("/") || name.hasPrefix(".") { throw NSError(domain: "Sampl", code: 2, userInfo: [NSLocalizedDescriptionKey: "bad name"]) }
        return try syncDir(call).appendingPathComponent(name)
    }

    @objc func syncList(_ call: CAPPluginCall) {
        work.async {
            do {
                let dir = try self.syncDir(call)
                var names: [String] = []
                var err: NSError?
                NSFileCoordinator().coordinate(readingItemAt: dir, options: [], error: &err) { d in
                    names = ((try? self.fm.contentsOfDirectory(at: d, includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles])) ?? [])
                        .filter { (try? $0.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) != true }
                        .map { $0.lastPathComponent }
                }
                if let e = err { throw e }
                call.resolve(["names": names])
            } catch {
                call.reject("The sync folder cannot be read: \(error.localizedDescription)")
            }
        }
    }

    @objc func syncRead(_ call: CAPPluginCall) {
        work.async {
            do {
                let f = try self.syncFile(call)
                var text: String?
                var err: NSError?
                NSFileCoordinator().coordinate(readingItemAt: f, options: [], error: &err) { u in
                    text = (try? Data(contentsOf: u)).flatMap { String(data: $0, encoding: .utf8) }
                }
                if let e = err { throw e }
                guard let t = text else { throw NSError(domain: "Sampl", code: 3, userInfo: [NSLocalizedDescriptionKey: "not found"]) }
                call.resolve(["text": t])
            } catch {
                call.reject("The sync file cannot be read: \(error.localizedDescription)")
            }
        }
    }

    @objc func syncWrite(_ call: CAPPluginCall) {
        work.async {
            do {
                let f = try self.syncFile(call)
                var werr: Error?
                var err: NSError?
                NSFileCoordinator().coordinate(writingItemAt: f, options: [.forReplacing], error: &err) { u in
                    do { try Data(call.getString("text", "").utf8).write(to: u, options: .atomic) } catch { werr = error }
                }
                if let e = err ?? werr { throw e }
                call.resolve()
            } catch {
                call.reject("The sync file cannot be written: \(error.localizedDescription)")
            }
        }
    }

    @objc func syncRemove(_ call: CAPPluginCall) {
        work.async {
            do {
                let f = try self.syncFile(call)
                var err: NSError?
                NSFileCoordinator().coordinate(writingItemAt: f, options: [.forDeleting], error: &err) { u in
                    try? self.fm.removeItem(at: u)
                }
                call.resolve()
            } catch {
                call.reject("The sync file cannot be deleted: \(error.localizedDescription)")
            }
        }
    }

    // ------------------------------------------------------------------ files

    /// Returns the first `length` bytes of a file (base64) and its total size.
    @objc func readHead(_ call: CAPPluginCall) {
        guard let u = fileURL(call.getString("uri", "")) else { return call.reject("uri missing") }
        let length = max(1, min(call.getInt("length") ?? 65536, 8 * 1024 * 1024))
        work.async {
            do {
                let size = (try? u.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
                let h = try FileHandle(forReadingFrom: u)
                defer { try? h.close() }
                let data = try h.read(upToCount: length) ?? Data()
                call.resolve(["data": data.base64EncodedString(), "size": size > 0 ? size : data.count])
            } catch {
                call.reject("File cannot be read: \(error.localizedDescription)")
            }
        }
    }

    // ------------------------------------------------------------------ archive cache

    /// A file below Library/Caches/archive-cache, or for "keep/…" below Library/ModMelo/offline
    /// (the songs of offline playlists, which the system does not clear); relative paths only.
    private func archiveFile(_ rel: String?) throws -> URL {
        guard let rel = rel, !rel.isEmpty, !rel.hasPrefix("/"), !rel.contains("..") else { throw NSError(domain: "Sampl", code: 4, userInfo: [NSLocalizedDescriptionKey: "bad path"]) }
        let keep = rel.hasPrefix("keep/")
        let root = keep ? ownRoot.appendingPathComponent("offline", isDirectory: true) : cacheRoot
        let f = root.appendingPathComponent(keep ? String(rel.dropFirst(5)) : rel)
        guard f.standardizedFileURL.path.hasPrefix(root.standardizedFileURL.path + "/") else { throw NSError(domain: "Sampl", code: 4, userInfo: [NSLocalizedDescriptionKey: "bad path"]) }
        return f
    }

    private func fileEntry(_ f: URL) -> [String: Any] { ["uri": f.absoluteString, "name": f.lastPathComponent] }

    /// An offline copy no kept playlist needs any more: its folder (keep/…) goes.
    @objc func archiveRemove(_ call: CAPPluginCall) {
        do {
            let dir = call.getString("dir", "")
            guard dir.hasPrefix("keep/"), dir.count > 5 else { throw NSError(domain: "Sampl", code: 4, userInfo: [NSLocalizedDescriptionKey: "bad path"]) }
            try? fm.removeItem(at: try archiveFile(dir))
            call.resolve()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    /// Files already cached in an archive-cache folder (empty if none).
    @objc func archiveCached(_ call: CAPPluginCall) {
        do {
            let dir = try archiveFile(call.getString("dir"))
            let list = (try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.isRegularFileKey])) ?? []
            let files = list.filter { !$0.lastPathComponent.hasSuffix(".part") && (try? $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true }
            call.resolve(["files": files.map(fileEntry)])
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    /// Writes base64 data (a file unpacked from an archive) into the cache.
    @objc func archiveWrite(_ call: CAPPluginCall) {
        let data = call.getString("data", "")
        work.async {
            do {
                let f = try self.archiveFile(call.getString("path"))
                try self.fm.createDirectory(at: f.deletingLastPathComponent(), withIntermediateDirectories: true)
                try (Data(base64Encoded: data, options: .ignoreUnknownCharacters) ?? Data()).write(to: f, options: .atomic)
                call.resolve(self.fileEntry(f))
            } catch {
                call.reject("Cannot save: \(error.localizedDescription)")
            }
        }
    }

    /// Downloads a URL straight into the cache (no base64 round trip for big MP3s).
    @objc func archiveDownload(_ call: CAPPluginCall) {
        let s = call.getString("url", "")
        guard s.hasPrefix("https://"), let url = URL(string: s) else { return call.reject("bad url") }
        let f: URL
        do { f = try archiveFile(call.getString("path")) } catch { return call.reject(error.localizedDescription) }
        var req = URLRequest(url: url, timeoutInterval: 60)
        req.setValue(Self.userAgent, forHTTPHeaderField: "User-Agent")
        URLSession.shared.downloadTask(with: req) { tmp, response, error in
            do {
                if let e = error { throw e }
                let code = (response as? HTTPURLResponse)?.statusCode ?? 200
                guard (200..<300).contains(code), let tmp = tmp else { throw NSError(domain: "Sampl", code: code, userInfo: [NSLocalizedDescriptionKey: "HTTP \(code)"]) }
                let size = (try? tmp.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
                if Int64(size) > Self.archiveMaxBytes { throw NSError(domain: "Sampl", code: 5, userInfo: [NSLocalizedDescriptionKey: "too-large"]) }
                try self.fm.createDirectory(at: f.deletingLastPathComponent(), withIntermediateDirectories: true)
                try? self.fm.removeItem(at: f)
                try self.fm.moveItem(at: tmp, to: f)
                call.resolve(self.fileEntry(f))
            } catch {
                call.reject(error.localizedDescription)
            }
        }.resume()
    }

    // ------------------------------------------------------------------ app

    /// Port and token of the loopback stream proxy (see StreamProxy).
    @objc func proxy(_ call: CAPPluginCall) {
        StreamProxy.shared.port { r in
            switch r {
            case .success(let port): call.resolve(["port": Int(port), "token": StreamProxy.shared.token])
            case .failure(let e): call.reject("Proxy unavailable: \(e.localizedDescription)")
            }
        }
    }

    @objc func info(_ call: CAPPluginCall) {
        #if targetEnvironment(simulator)
        let abi = "arm64 (Simulator)"
        #else
        let abi = "arm64"
        #endif
        call.resolve([
            "version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
            "store": true, // updates come from the App Store
            "ios": UIDevice.current.systemVersion,
            "device": UIDevice.current.userInterfaceIdiom == .pad ? "iPadOS" : "iOS",
            "abi": abi,
            // the app's folder moves with each install and update: saved file:// paths are moved along
            "home": URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true).absoluteString
        ])
    }

    @objc func updateDownload(_ call: CAPPluginCall) { call.reject("Updates come from the App Store") }
    @objc func updateInstall(_ call: CAPPluginCall) { call.reject("Updates come from the App Store") }

    /// Android Auto only (CarPlay would need Apple's entitlement)
    @objc func library(_ call: CAPPluginCall) { call.resolve() }
    @objc func browseResult(_ call: CAPPluginCall) { call.resolve() }

    @objc override public func requestPermissions(_ call: CAPPluginCall) { call.resolve([:]) }

    // ------------------------------------------------------------------ playback, lock screen

    private func setUpAudio() {
        // playback: plays with the silent switch on and in the background (UIBackgroundModes audio)
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(interrupted(_:)), name: AVAudioSession.interruptionNotification, object: nil)
        nc.addObserver(self, selector: #selector(routeChanged(_:)), name: AVAudioSession.routeChangeNotification, object: nil)
        DispatchQueue.main.async {
            let cc = MPRemoteCommandCenter.shared()
            cc.playCommand.addTarget { [weak self] _ in self?.emitMedia("play"); return .success }
            cc.pauseCommand.addTarget { [weak self] _ in self?.emitMedia("pause"); return .success }
            cc.togglePlayPauseCommand.addTarget { [weak self] _ in self?.emitMedia("toggle"); return .success }
            cc.nextTrackCommand.addTarget { [weak self] _ in self?.emitMedia("next"); return .success }
            cc.previousTrackCommand.addTarget { [weak self] _ in self?.emitMedia("prev"); return .success }
            cc.stopCommand.addTarget { [weak self] _ in self?.emitMedia("stop"); return .success }
            cc.changePlaybackPositionCommand.isEnabled = false
            cc.skipForwardCommand.isEnabled = false
            cc.skipBackwardCommand.isEnabled = false
        }
    }

    private func emitMedia(_ action: String) {
        notifyListeners("media", data: ["action": action], retainUntilConsumed: true)
    }

    /// A phone call, Siri, an alarm: paused for it and played on afterwards (callPause in renderer.js).
    /// The app does not activate the audio session itself: WebKit does when the page plays, and an
    /// activation of our own interrupted WebKit's sound (it stopped after half a second on an iPhone).
    @objc private func interrupted(_ n: Notification) {
        guard let raw = n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt, let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
        let reason = n.userInfo?[AVAudioSessionInterruptionReasonKey] as? UInt ?? 0
        CAPLog.print("⚡️  Sampl audio interruption \(type == .began ? "began" : "ended"), reason \(reason)")
        // the system suspended the app (nothing played): no call to pause for
        if reason == AVAudioSession.InterruptionReason.appWasSuspended.rawValue { return }
        emitMedia(type == .began ? "call" : "callend")
    }

    /// Headphones pulled out: the music stops instead of going on from the speaker
    @objc private func routeChanged(_ n: Notification) {
        guard let raw = n.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt else { return }
        CAPLog.print("⚡️  Sampl audio route change, reason \(raw)")
        guard AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable else { return }
        emitMedia("pause")
    }

    private var artURL = ""
    private var artwork: MPMediaItemArtwork?
    private var artTask: URLSessionDataTask?

    @objc func session(_ call: CAPPluginCall) {
        let active = call.getBool("active", false)
        let playing = call.getBool("playing", false)
        let art = call.getString("art")
        let info: [String: Any] = [
            MPMediaItemPropertyTitle: call.getString("title", ""),
            MPMediaItemPropertyArtist: call.getString("artist", ""),
            MPMediaItemPropertyAlbumTitle: call.getString("album", ""),
            MPMediaItemPropertyPlaybackDuration: call.getDouble("duration") ?? 0,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: call.getDouble("position") ?? 0,
            MPNowPlayingInfoPropertyPlaybackRate: playing ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyIsLiveStream: (call.getDouble("duration") ?? 0) <= 0
        ]
        DispatchQueue.main.async {
            let center = MPNowPlayingInfoCenter.default()
            guard active else {
                center.nowPlayingInfo = nil
                center.playbackState = .stopped
                return call.resolve()
            }
            if let art = art, art != self.artURL { self.loadArt(art) }
            var i = info
            if let a = self.artwork { i[MPMediaItemPropertyArtwork] = a }
            center.nowPlayingInfo = i
            center.playbackState = playing ? .playing : .paused
            call.resolve()
        }
    }

    /// The cover: an https: picture or a data: URL (the page sends it only when it changes)
    private func loadArt(_ url: String) {
        artURL = url
        artwork = nil
        artTask?.cancel()
        artTask = nil
        let set: (Data?) -> Void = { data in
            guard let d = data, let img = UIImage(data: d) else { return }
            DispatchQueue.main.async {
                guard self.artURL == url else { return }
                self.artwork = MPMediaItemArtwork(boundsSize: img.size) { _ in img }
                let center = MPNowPlayingInfoCenter.default()
                if var i = center.nowPlayingInfo {
                    i[MPMediaItemPropertyArtwork] = self.artwork
                    center.nowPlayingInfo = i
                }
            }
        }
        if url.hasPrefix("data:image/"), let comma = url.firstIndex(of: ",") {
            set(Data(base64Encoded: String(url[url.index(after: comma)...]), options: .ignoreUnknownCharacters))
        } else if url.hasPrefix("https://") || url.hasPrefix("http://"), let u = URL(string: url) {
            var req = URLRequest(url: u, timeoutInterval: 15)
            req.setValue(Self.userAgent, forHTTPHeaderField: "User-Agent")
            artTask = URLSession.shared.dataTask(with: req) { data, _, _ in set(data) }
            artTask?.resume()
        }
        // "tile:…" (the file type tile Android draws): no picture here
    }
}
