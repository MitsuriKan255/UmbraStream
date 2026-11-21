import AppKit

struct UpdateReply: Decodable {
    let state: String?
    let version: String?
    let notes: String?
    let error: String?
    let work: String?
    let node: String?
    let script: String?
}

struct UpdateCommand {
    let node: String
    let script: String

    func request(_ arguments: [String]) async throws -> UpdateReply {
        try await withCheckedThrowingContinuation { continuation in
            DispatchQueue.global(qos: .userInitiated).async {
                let process = Process()
                let output = Pipe()
                process.executableURL = URL(fileURLWithPath: node)
                process.arguments = [script] + arguments
                process.environment = Self.environment()
                process.standardOutput = output
                process.standardError = FileHandle.nullDevice
                do {
                    try process.run()
                    let data = output.fileHandleForReading.readDataToEndOfFile()
                    process.waitUntilExit()
                    let reply = try JSONDecoder().decode(UpdateReply.self, from: data)
                    if let error = reply.error { throw Problem.message(error) }
                    continuation.resume(returning: reply)
                } catch {
                    continuation.resume(throwing: error)
                }
            }
        }
    }

    static func environment() -> [String: String] {
        var environment = ProcessInfo.processInfo.environment
        environment.removeValue(forKey: "NODE_OPTIONS")
        environment.removeValue(forKey: "NODE_PATH")
        return environment
    }

    static func apply(_ reply: UpdateReply) throws {
        guard let node = reply.node, let script = reply.script, let work = reply.work else {
            throw Problem.message("No se pudo preparar la instalación.")
        }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: node)
        process.arguments = [script, "apply", work]
        process.currentDirectoryURL = URL(fileURLWithPath: work)
        process.environment = environment()
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        try process.run()
    }
}

@MainActor
final class UpdateProgress {
    private let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 375, height: 100),
        styleMask: [.titled], backing: .buffered, defer: false)
    private let label = NSTextField(labelWithString: "")

    init() {
        panel.title = "Actualizaciones de UmbraStream"
        let indicator = NSProgressIndicator()
        indicator.style = .spinning
        indicator.controlSize = .small
        indicator.startAnimation(nil)
        let stack = NSStackView(views: [indicator, label])
        stack.orientation = .horizontal
        stack.alignment = .centerY
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false
        if let content = panel.contentView {
            content.addSubview(stack)
            NSLayoutConstraint.activate([stack.centerXAnchor.constraint(equalTo: content.centerXAnchor),
                                         stack.centerYAnchor.constraint(equalTo: content.centerYAnchor)])
        }
        panel.center()
    }

    func show(_ message: String) {
        label.stringValue = message
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
    }

    func close() { panel.orderOut(nil) }
}

struct UpdateStartup {
    let status: URL

    init?() {
        let arguments = CommandLine.arguments
        guard let marker = arguments.firstIndex(of: "--nova-update-status"),
              let file = arguments.dropFirst(marker + 1).first else { return nil }
        status = URL(fileURLWithPath: file)
    }

    func report(_ state: String) {
        let payload = ["pid": ProcessInfo.processInfo.processIdentifier as Any, "state": state]
        if let data = try? JSONSerialization.data(withJSONObject: payload) {
            try? data.write(to: status, options: .atomic)
        }
    }
}
