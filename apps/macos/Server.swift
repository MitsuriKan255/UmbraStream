import Foundation
import AppKit
import Darwin

struct Preferences: Codable {
    var node: String?
    var browser: String?
}

struct LocalRuntime: Decodable {
    let url: URL
}

enum Problem: LocalizedError {
    case message(String)
    var errorDescription: String? {
        switch self { case .message(let text): return text }
    }
}

@MainActor
final class Server {
    enum State {
        case stopped, starting, managed, external, stopping, failed(String)

        var label: String {
            switch self {
            case .stopped: return "Servidor detenido"
            case .starting: return "Iniciando servidor…"
            case .managed: return "Servidor en marcha"
            case .external: return "Servidor en marcha · externo"
            case .stopping: return "Deteniendo servidor…"
            case .failed(let detail): return detail
            }
        }

        var ready: Bool {
            switch self { case .managed, .external: return true; default: return false }
        }

        var busy: Bool {
            switch self { case .starting, .stopping: return true; default: return false }
        }
    }

    let root: URL
    let storage: URL
    let log: URL
    private let processLauncher: URL
    private let portable: Bool
    private let projectDirectory: URL?
    private let preferencesFile: URL
    private let fm = FileManager.default
    private var process: Process?
    private var serverGroup: Int32?
    private var browsers: [Int32: Process] = [:]
    private var ending = false
    private let http: URLSession
    private(set) var url: URL?
    private(set) var preferences: Preferences
    private(set) var state: State = .stopped { didSet { changed?() } }
    var changed: (() -> Void)?

    init(root: URL, processLauncher: URL, stateDirectory: URL? = nil, projectDirectory: URL? = nil) {
        self.processLauncher = processLauncher
        self.root = root
        self.projectDirectory = projectDirectory
        portable = fm.fileExists(atPath: root.appendingPathComponent("scripts/portable.mjs").path) && fm.fileExists(atPath: root.appendingPathComponent("bin").path)
        storage = stateDirectory ?? root.appendingPathComponent("data/macos", isDirectory: true)
        log = storage.appendingPathComponent("server.log")
        preferencesFile = storage.appendingPathComponent("preferences.json")
        preferences = (try? JSONDecoder().decode(Preferences.self, from: Data(contentsOf: preferencesFile))) ?? Preferences()
        let settings = URLSessionConfiguration.ephemeral
        settings.timeoutIntervalForRequest = 0.9
        settings.timeoutIntervalForResource = 1.2
        settings.requestCachePolicy = .reloadIgnoringLocalCacheData
        settings.connectionProxyDictionary = [:]
        http = URLSession(configuration: settings)
    }

    var ownsServer: Bool { process?.isRunning == true }
    var managedProcessGroups: [Int32] { [serverGroup].compactMap { $0 } + browsers.keys.sorted() }

    private var environment: [String: String] {
        var values = ProcessInfo.processInfo.environment
        values["PATH"] = [values["PATH"], "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"]
            .compactMap { $0 }.joined(separator: ":")
        if portable {
            values["NOVASTREAM_STATE"] = storage.path
            values["NOVASTREAM_PROJECT_DIRECTORY"] = projectDirectory?.path
            values["NODE_OPTIONS"] = nil
            values["NODE_PATH"] = nil
        }
        return values
    }

    var nodePath: String? {
        if let selected = preferences.node, !selected.isEmpty {
            return fm.isExecutableFile(atPath: selected) ? selected : nil
        }
        #if arch(arm64)
        let architecture = "arm64"
        #else
        let architecture = "x64"
        #endif
        let shipped = portable ? root.appendingPathComponent("bin/node-" + architecture).path : nil
        let candidates = [
            shipped,
            Bundle.main.object(forInfoDictionaryKey: "NovaNodePath") as? String,
            "/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"
        ].compactMap { $0 }
        return candidates.first(where: { fm.isExecutableFile(atPath: $0) })
    }

    var browserURL: URL? {
        if let selected = preferences.browser, !selected.isEmpty {
            let bundle = URL(fileURLWithPath: selected, isDirectory: true)
            return browserExecutable(bundle) == nil ? nil : bundle
        }
        let workspace = NSWorkspace.shared
        let installed = workspace.urlForApplication(withBundleIdentifier: "org.chromium.Chromium")
        let ungoogled = workspace.urlForApplication(withBundleIdentifier: "io.ungoogled-software.ungoogled-chromium")
        let chrome = workspace.urlForApplication(withBundleIdentifier: "com.google.Chrome")
        return [installed, ungoogled, URL(fileURLWithPath: "/Applications/Chromium.app"), chrome,
                URL(fileURLWithPath: "/Applications/Google Chrome.app")].compactMap { $0 }.first { browserExecutable($0) != nil }
    }

    func save(_ value: Preferences) throws {
        if let node = value.node, !fm.isExecutableFile(atPath: node) {
            throw Problem.message("Selecciona un ejecutable válido de Node.js.")
        }
        if let browser = value.browser, browserExecutable(URL(fileURLWithPath: browser)) == nil {
            throw Problem.message("Selecciona la app Chromium o Google Chrome.")
        }
        try fm.createDirectory(at: storage, withIntermediateDirectories: true)
        try JSONEncoder().encode(value).write(to: preferencesFile, options: .atomic)
        preferences = value
    }

    private func runtime(node: String) async throws -> LocalRuntime {
        let helper = Process()
        helper.executableURL = URL(fileURLWithPath: node)
        helper.currentDirectoryURL = root
        helper.environment = environment
        helper.arguments = portable ? ["scripts/portable.mjs", "--info"] : ["scripts/macos-runtime.mjs"]
        let output = Pipe()
        helper.standardOutput = output
        helper.standardError = FileHandle.nullDevice
        let status = try await withCheckedThrowingContinuation { (result: CheckedContinuation<Int32, Error>) in
            helper.terminationHandler = { child in result.resume(returning: child.terminationStatus) }
            do { try helper.run() } catch { result.resume(throwing: error) }
        }
        let data = output.fileHandleForReading.readDataToEndOfFile()
        guard status == 0, let value = try? JSONDecoder().decode(LocalRuntime.self, from: data) else {
            throw Problem.message(portable ? "No se pudo leer la configuración local de NovaStream." : "Comprueba .env y ejecuta npm run build.")
        }
        return value
    }

    private func healthy(_ address: URL) async -> Bool {
        guard let (data, response) = try? await http.data(from: address.appendingPathComponent("api/health")),
              let result = response as? HTTPURLResponse, result.statusCode == 200,
              result.url?.host == address.host, result.url?.port == address.port,
              let body = try? JSONSerialization.jsonObject(with: data) as? [String: String] else { return false }
        return body["service"] == "novastream"
    }

    private func logHandle(for file: URL, heading: String) throws -> FileHandle {
        try fm.createDirectory(at: storage, withIntermediateDirectories: true)
        if let size = (try? fm.attributesOfItem(atPath: file.path)[.size]) as? NSNumber, size.intValue > 2_000_000 {
            let previous = file.deletingPathExtension().appendingPathExtension("previous.log")
            if fm.fileExists(atPath: previous.path) { try fm.removeItem(at: previous) }
            try fm.moveItem(at: file, to: previous)
        }
        if !fm.fileExists(atPath: file.path) {
            guard fm.createFile(atPath: file.path, contents: nil, attributes: [.posixPermissions: 0o600]) else {
                throw Problem.message("No se pudo crear el archivo de logs.")
            }
        }
        let handle = try FileHandle(forWritingTo: file)
        try handle.seekToEnd()
        try handle.write(contentsOf: Data(("\n--- " + ISO8601DateFormatter().string(from: Date()) + " · " + heading + " ---\n").utf8))
        return handle
    }

    func start() async {
        guard !ending, !state.busy, !ownsServer else { return }
        state = .starting
        do {
            guard let node = nodePath else { throw Problem.message("No se encuentra Node.js. Selecciónalo en Preferencias.") }
            let runtime = try await runtime(node: node)
            guard !ending, case .starting = state else { return }
            url = runtime.url
            let external = await healthy(runtime.url)
            guard !ending, case .starting = state else { return }
            if external {
                if portable { throw Problem.message("El puerto de NovaStream ya está en uso. Comprueba la otra instancia o cambia PORT en config.env.") }
                state = .external
                return
            }
            let handle = try logHandle(for: log, heading: "NovaStream")
            defer { try? handle.close() }
            let child = Process()
            child.executableURL = processLauncher
            child.currentDirectoryURL = root
            child.arguments = [node, portable ? "scripts/portable.mjs" : "apps/server/dist/main.js"]
            var variables = environment
            variables["NOVASTREAM_PARENT_PID"] = String(ProcessInfo.processInfo.processIdentifier)
            child.environment = variables
            child.standardOutput = handle
            child.standardError = handle
            child.terminationHandler = { [weak self] stopped in
                Task { @MainActor in
                    guard let self, self.process === stopped else { return }
                    self.process = nil
                    if case .stopping = self.state { return }
                    if case .failed = self.state { return }
                    self.state = .failed("El servidor se detuvo · consulta los logs")
                }
            }
            try child.run()
            process = child
            serverGroup = child.processIdentifier
            for _ in 0..<(portable ? 1440 : 40) {
                guard !ending, process === child, child.isRunning else { return }
                if await healthy(runtime.url), !ending, process === child, child.isRunning {
                    state = .managed
                    return
                }
                try await Task.sleep(nanoseconds: 250_000_000)
            }
            if child.isRunning { child.terminate() }
            state = .failed("El servidor no respondió · consulta los logs")
        } catch {
            if !ending { state = .failed(error.localizedDescription) }
        }
    }

    private func settleGroup(_ pid: Int32, graceTicks: Int) async {
        guard pid > 1 else { return }
        if Darwin.kill(-pid, 0) == 0 { Darwin.kill(-pid, SIGTERM) }
        for _ in 0..<graceTicks {
            if Darwin.kill(-pid, 0) != 0 { return }
            try? await Task.sleep(nanoseconds: 125_000_000)
        }
        if Darwin.kill(-pid, 0) == 0 { Darwin.kill(-pid, SIGKILL) }
    }

    @discardableResult
    func stop() async -> Bool {
        if case .external = state { return true }
        let child = process
        state = .stopping
        if let child, child.isRunning {
            child.terminate()
            for _ in 0..<48 {
                if !child.isRunning { break }
                try? await Task.sleep(nanoseconds: 250_000_000)
            }
        }
        if let group = serverGroup { await settleGroup(group, graceTicks: 8) }
        if let child, child.isRunning {
            Darwin.kill(child.processIdentifier, SIGKILL)
            for _ in 0..<8 {
                if !child.isRunning { break }
                try? await Task.sleep(nanoseconds: 125_000_000)
            }
        }
        guard child?.isRunning != true else {
            state = .failed("El servidor sigue cerrándose")
            return false
        }
        process = nil
        serverGroup = nil
        state = .stopped
        return true
    }

    func shutdown() async -> Bool {
        ending = true
        // Terminate only browser processes started with this app's dedicated profile.
        let activeBrowsers = browsers
        for browser in activeBrowsers.values where browser.isRunning { browser.terminate() }
        let stopped = await stop()
        for (pid, browser) in activeBrowsers {
            await settleGroup(pid, graceTicks: 20)
            if browser.isRunning { Darwin.kill(pid, SIGKILL) }
        }
        browsers.removeAll()
        if !stopped { ending = false }
        return stopped
    }

    func resumeAfterShutdown() async {
        ending = false
        await start()
    }

    func restart() async throws {
        guard !state.busy else { return }
        if case .external = state {
            throw Problem.message("NovaStream ya se ejecuta fuera de esta app. Ciérralo desde el lugar donde lo arrancaste y vuelve a pulsar Reiniciar.")
        }
        if await stop() { await start() }
    }

    func checkExternal() async {
        guard case .external = state, let url, !(await healthy(url)) else { return }
        if case .external = state { state = .stopped }
    }

    private func browserExecutable(_ url: URL) -> URL? {
        let ids = ["org.chromium.Chromium", "io.ungoogled-software.ungoogled-chromium", "com.google.Chrome", "com.google.Chrome.beta", "com.google.Chrome.canary"]
        guard let bundle = Bundle(url: url), let id = bundle.bundleIdentifier, ids.contains(id),
              let executable = bundle.executableURL, fm.isExecutableFile(atPath: executable.path) else { return nil }
        return executable
    }

    func openBrowser(at address: URL) throws {
        if browserURL != nil {
            try launchChromium(at: address, standalone: false)
        } else if !NSWorkspace.shared.open(address) {
            throw Problem.message("macOS no pudo abrir el navegador predeterminado.")
        }
    }

    func webApp(at address: URL) throws { try launchChromium(at: address, standalone: true) }

    private func launchChromium(at address: URL, standalone: Bool) throws {
        guard let app = browserURL, let executable = browserExecutable(app) else {
            throw Problem.message("Selecciona Chromium o Google Chrome en Preferencias.")
        }
        let profile = storage.appendingPathComponent("Chromium Profile", isDirectory: true)
        try fm.createDirectory(at: profile, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: profile.path)
        if !browsers.values.contains(where: { $0.isRunning }) {
            // The isolated profile uses Chromium's mock keychain, so keep password saving disabled.
            let directory = profile.appendingPathComponent("Default", isDirectory: true)
            let file = directory.appendingPathComponent("Preferences")
            var preferences: [String: Any] = [:]
            if fm.fileExists(atPath: file.path) {
                let data = try Data(contentsOf: file)
                guard let existing = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
                    throw Problem.message("Chromium no pudo leer las preferencias de su perfil de NovaStream.")
                }
                preferences = existing
            }
            if preferences["credentials_enable_service"] as? Bool != false {
                preferences["credentials_enable_service"] = false
                try fm.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
                try JSONSerialization.data(withJSONObject: preferences).write(to: file, options: .atomic)
            }
        }
        let browser = Process()
        browser.executableURL = processLauncher
        browser.currentDirectoryURL = root
        browser.arguments = [executable.path, "--user-data-dir=" + profile.path, "--profile-directory=Default", "--use-mock-keychain",
                             "--no-first-run", "--no-default-browser-check", "--disable-breakpad", "--enable-logging=stderr"]
            + (standalone ? ["--app=" + address.absoluteString] : ["--new-window", address.absoluteString])
        let handle = try logHandle(for: storage.appendingPathComponent("chromium.log"), heading: standalone ? "Ventana app" : "Ventana navegador")
        defer { try? handle.close() }
        browser.standardOutput = handle
        browser.standardError = handle
        try browser.run()
        browsers = browsers.filter { pid, child in child.isRunning || Darwin.kill(-pid, 0) == 0 }
        browsers[browser.processIdentifier] = browser
    }
}
