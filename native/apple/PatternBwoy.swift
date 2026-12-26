import CoreMIDI
import SwiftUI
import WebKit

@main
struct PatternBwoyApp: App {
    var body: some Scene {
        WindowGroup {
            EditorView()
        }
    }
}

struct EditorView: UIViewRepresentable {
    private static let editor = URL(string: "https://wadadawadada.github.io/patternbwoy/")!

    func makeCoordinator() -> MidiBridge { MidiBridge(editor: Self.editor) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.userContentController.addScriptMessageHandler(
            context.coordinator, contentWorld: .page, name: "patternBwoyMidi"
        )
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        view.load(URLRequest(url: Self.editor))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    static func dismantleUIView(_ view: WKWebView, coordinator: MidiBridge) {
        view.configuration.userContentController.removeScriptMessageHandler(
            forName: "patternBwoyMidi", contentWorld: .page
        )
        coordinator.close()
    }
}

private struct MidiFailure: LocalizedError {
    let errorDescription: String?

    init(_ message: String) { errorDescription = message }
}

final class MidiBridge: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private let editor: URL
    private weak var view: WKWebView?
    private var downloads: [ObjectIdentifier: URL] = [:]
    private var client: MIDIClientRef = 0
    private var input: MIDIPortRef = 0
    private var output: MIDIPortRef = 0
    private var source: MIDIEndpointRef = 0
    private var destination: MIDIEndpointRef = 0
    private var token: String?
    private let buffer = MidiBuffer()

    init(editor: URL) { self.editor = editor }

    deinit { close() }

    fileprivate func close() {
        token = nil
        if input != 0 { MIDIPortDispose(input) }
        if output != 0 { MIDIPortDispose(output) }
        if client != 0 { MIDIClientDispose(client) }
        input = 0
        output = 0
        client = 0
        source = 0
        destination = 0
        _ = buffer.drain(reset: true)
    }

    private func allowed(_ url: URL?) -> Bool {
        guard let url else { return false }
        return url.scheme == editor.scheme && url.host == editor.host && url.port == editor.port
            && (url.path == "/patternbwoy" || url.path.hasPrefix("/patternbwoy/"))
    }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        self.view = view
        if action.shouldPerformDownload && allowed(action.sourceFrame.request.url) {
            decisionHandler(.download)
            return
        }
        if allowed(action.request.url) {
            decisionHandler(.allow)
            return
        }
        if action.navigationType == .linkActivated, let url = action.request.url, url.scheme == "https" {
            UIApplication.shared.open(url)
        }
        decisionHandler(.cancel)
    }

    func webView(_ view: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
            let file = folder.appendingPathComponent(URL(fileURLWithPath: suggestedFilename).lastPathComponent)
            downloads[ObjectIdentifier(download)] = file
            completionHandler(file)
        } catch {
            completionHandler(nil)
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        guard let view, let controller = view.window?.rootViewController else {
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
            return
        }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = view
        sheet.popoverPresentationController?.sourceRect = CGRect(
            x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1
        )
        sheet.completionWithItemsHandler = { _, _, _, _ in
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        }
        controller.present(sheet, animated: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let file = downloads.removeValue(forKey: ObjectIdentifier(download)) {
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        }
    }

    func webView(_ view: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        close()
    }

    func webView(_ view: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url, url.scheme == "https" {
            UIApplication.shared.open(url)
        }
        return nil
    }

    func webView(_ view: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard let controller = view.window?.rootViewController else { completionHandler(false); return }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        controller.present(alert, animated: true)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, allowed(message.frameInfo.request.url),
              let request = message.body as? [String: Any] else {
            replyHandler(nil, "Invalid PatternBwoy MIDI request.")
            return
        }
        do {
            replyHandler(try run(request), nil)
        } catch {
            replyHandler(["error": error.localizedDescription], nil)
        }
    }

    private func run(_ request: [String: Any]) throws -> [String: Any] {
        let action = request["action"] as? String
        if action == "open" { return try open() }
        guard let token, request["token"] as? String == token else {
            throw MidiFailure("MIDI session ended. Reconnect the EP-40.")
        }

        switch action {
        case "close":
            close()
        case "poll":
            guard (0..<MIDIGetNumberOfSources()).contains(where: { MIDIGetSource($0) == source }),
                  (0..<MIDIGetNumberOfDestinations()).contains(where: { MIDIGetDestination($0) == destination }) else {
                close()
                throw MidiFailure("The EP-40 was disconnected.")
            }
            return ["messages": buffer.drain()]
        case "send":
            guard let data = request["bytes"] as? [UInt8], !data.isEmpty, data.count <= 65535 else {
                throw MidiFailure("Invalid MIDI message.")
            }
            let size = MemoryLayout<MIDIPacketList>.size + data.count
            let raw = UnsafeMutableRawPointer.allocate(byteCount: size, alignment: MemoryLayout<MIDIPacketList>.alignment)
            defer { raw.deallocate() }
            let list = raw.bindMemory(to: MIDIPacketList.self, capacity: 1)
            let first = MIDIPacketListInit(list)
            guard MIDIPacketListAdd(list, size, first, 0, data.count, data) != nil else {
                throw MidiFailure("Could not build MIDI packet.")
            }
            try check(MIDISend(output, destination, list))
        default:
            throw MidiFailure("Unknown MIDI operation.")
        }
        return [:]
    }

    private func portName(_ endpoint: MIDIEndpointRef) -> String? {
        var value: Unmanaged<CFString>?
        guard MIDIObjectGetStringProperty(endpoint, kMIDIPropertyDisplayName, &value) == noErr,
              let name = value?.takeRetainedValue() else { return nil }
        return name as String
    }

    private func find(_ endpoints: [MIDIEndpointRef]) -> (MIDIEndpointRef, String)? {
        for ref in endpoints {
            if let name = portName(ref), name.range(of: "ep-?40|riddim", options: [.regularExpression, .caseInsensitive]) != nil {
                return (ref, name)
            }
        }
        return nil
    }

    private func open() throws -> [String: Any] {
        close()
        guard let (source, inputName) = find((0..<MIDIGetNumberOfSources()).map { MIDIGetSource($0) }),
              let (destination, outputName) = find((0..<MIDIGetNumberOfDestinations()).map { MIDIGetDestination($0) }) else {
            throw MidiFailure("EP-40 not found. Plug it in with a data-capable USB cable.")
        }
        do {
            try check(MIDIClientCreate("PatternBwoy" as CFString, nil, nil, &client))
            let buffer = self.buffer
            try check(MIDIInputPortCreateWithBlock(client, "EP-40 input" as CFString, &input) { list, _ in
                buffer.receive(list)
            })
            try check(MIDIOutputPortCreate(client, "EP-40 output" as CFString, &output))
            try check(MIDIPortConnectSource(input, source, nil))
        } catch {
            close()
            throw error
        }
        self.source = source
        self.destination = destination
        let token = UUID().uuidString
        self.token = token
        return ["token": token, "input": inputName, "output": outputName]
    }

    private func check(_ status: OSStatus) throws {
        if status != noErr { throw MidiFailure("CoreMIDI error \(status). Reconnect the EP-40.") }
    }
}

private final class MidiBuffer {
    private let lock = NSLock()
    private var messages: [[UInt8]] = []
    private var sysex: [UInt8] = []
    private var message: [UInt8] = []
    private var running: UInt8 = 0

    func receive(_ list: UnsafePointer<MIDIPacketList>) {
        lock.lock()
        defer { lock.unlock() }
        guard let offset = MemoryLayout<MIDIPacketList>.offset(of: \.packet),
              let dataOffset = MemoryLayout<MIDIPacket>.offset(of: \.data) else { return }
        var packet = UnsafeRawPointer(list).advanced(by: offset).assumingMemoryBound(to: MIDIPacket.self)
        for _ in 0..<list.pointee.numPackets {
            let data = UnsafeRawPointer(packet).advanced(by: dataOffset).assumingMemoryBound(to: UInt8.self)
            for i in 0..<Int(packet.pointee.length) { consume(data[i]) }
            packet = UnsafePointer(MIDIPacketNext(UnsafeMutablePointer(mutating: packet)))
        }
    }

    private func append(_ bytes: [UInt8]) {
        if messages.count < 2048 { messages.append(bytes) }
    }

    private func consume(_ byte: UInt8) {
        if byte >= 0xF8 { return }
        if !sysex.isEmpty {
            if byte == 0xF7 { sysex.append(byte); append(sysex); sysex.removeAll(); return }
            if byte < 0x80 && sysex.count < 65535 { sysex.append(byte); return }
            sysex.removeAll()
        }
        if byte >= 0x80 {
            running = byte < 0xF0 ? byte : 0
            message.removeAll()
            if byte == 0xF0 { sysex = [byte]; return }
            if byte < 0xF0 || [0xF1, 0xF2, 0xF3].contains(byte) { message = [byte] }
            return
        }
        if message.isEmpty && running != 0 { message = [running] }
        guard let status = message.first else { return }
        message.append(byte)
        let short = (0xC0...0xDF).contains(status) || status == 0xF1 || status == 0xF3
        if message.count == (short ? 2 : 3) { append(message); message.removeAll() }
    }

    func drain(reset: Bool = false) -> [[UInt8]] {
        lock.lock()
        defer { lock.unlock() }
        let result = messages
        messages.removeAll()
        if reset { sysex.removeAll(); message.removeAll(); running = 0 }
        return result
    }
}
