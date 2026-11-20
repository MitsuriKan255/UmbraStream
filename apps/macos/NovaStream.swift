import AppKit

@main
struct NovaStreamLauncher {
    @MainActor
    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let delegate = LauncherDelegate()
        app.delegate = delegate
        app.run()
        withExtendedLifetime(delegate) {}
    }
}

@MainActor
final class LauncherDelegate: NSObject, NSApplicationDelegate {
    private let server: Server = {
        let bundle = Bundle.main
        let portable = bundle.object(forInfoDictionaryKey: "NovaPortable") as? Bool == true
        let runtime = bundle.bundleURL.appendingPathComponent("Contents/Resources/runtime", isDirectory: true)
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("NovaStream", isDirectory: true)
        return Server(root: portable ? runtime : bundle.bundleURL.deletingLastPathComponent(),
            processLauncher: bundle.bundleURL.appendingPathComponent("Contents/MacOS/NovaProcess"),
            stateDirectory: portable ? support : nil)
    }()
    private var statusItem: NSStatusItem?
    private var logs: LogsWindow?
    private var preferences: PreferencesWindow?
    private var externalMonitor: Timer?
    private var shuttingDown = false
    private let status = NSMenuItem(title: "", action: nil, keyEquivalent: "")
    private var actions: [String: NSMenuItem] = [:]

    func applicationDidFinishLaunching(_ notification: Notification) {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.button?.image = menuLogo()
        item.button?.setAccessibilityLabel("NovaStream")
        let menu = NSMenu(title: "NovaStream")
        menu.autoenablesItems = false
        status.isEnabled = false
        menu.addItem(status)
        menu.addItem(.separator())
        add(to: menu, key: "browser", title: "Abrir en navegador", action: #selector(openBrowser), shortcut: "l")
        add(to: menu, key: "web", title: "Abrir como app", action: #selector(openWeb), shortcut: "a")
        add(to: menu, key: "logs", title: "Mostrar logs", action: #selector(openLogs), shortcut: "d")
        add(to: menu, key: "restart", title: "Reiniciar servidor", action: #selector(restart), shortcut: "r")
        menu.addItem(.separator())
        add(to: menu, key: "settings", title: "Preferencias…", action: #selector(openPreferences), shortcut: ",")
        add(to: menu, key: "updates", title: "Buscar actualizaciones", action: #selector(checkForUpdates), shortcut: "")
        add(to: menu, key: "quit", title: "Salir de NovaStream", action: #selector(quit), shortcut: "q")
        item.menu = menu
        statusItem = item
        server.changed = { [weak self] in self?.updateMenu() }
        externalMonitor = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.server.checkExternal() }
        }
        updateMenu()
        Task { await server.start() }
    }

    private func add(to menu: NSMenu, key: String, title: String, action: Selector, shortcut: String) {
        let option = NSMenuItem(title: title, action: action, keyEquivalent: shortcut)
        option.target = self
        option.keyEquivalentModifierMask = [.command]
        actions[key] = option
        menu.addItem(option)
    }

    private func updateMenu() {
        let state = server.state
        status.title = state.label
        statusItem?.button?.toolTip = "NovaStream · " + state.label
        actions["browser"]?.isEnabled = state.ready && !shuttingDown
        actions["web"]?.isEnabled = state.ready && !shuttingDown
        actions["settings"]?.isEnabled = !shuttingDown
        actions["updates"]?.isEnabled = !shuttingDown
        actions["quit"]?.isEnabled = !shuttingDown
        actions["restart"]?.title = state.ready || server.ownsServer ? "Reiniciar servidor" : "Iniciar servidor"
        let external: Bool
        if case .external = state { external = true } else { external = false }
        actions["restart"]?.isEnabled = !state.busy && !shuttingDown && !external
        preferences?.update()
    }

    @objc private func openBrowser() {
        guard let address = server.url else { return }
        do { try server.openBrowser(at: address) } catch { showError(error) }
    }

    @objc private func openWeb() {
        guard let address = server.url else { return }
        do { try server.webApp(at: address) } catch { showError(error) }
    }

    @objc private func checkForUpdates() {
        guard let releases = URL(string: "https://github.com/MitsuriKan255/NovaStream/releases"),
              NSWorkspace.shared.open(releases) else {
            showError(Problem.message("No se pudo abrir la página de actualizaciones de NovaStream."))
            return
        }
    }

    @objc private func openLogs() {
        if logs == nil { logs = LogsWindow(file: server.log) }
        logs?.show()
    }

    @objc private func openPreferences() {
        if preferences == nil { preferences = PreferencesWindow(server: server, showError: showError) }
        preferences?.show()
    }

    @objc private func restart() {
        Task {
            do { try await server.restart() } catch { showError(error) }
        }
    }

    @objc private func quit() { NSApp.terminate(nil) }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard !shuttingDown else { return .terminateLater }
        shuttingDown = true
        externalMonitor?.invalidate()
        updateMenu()
        Task {
            let stopped = await server.shutdown()
            if !stopped {
                shuttingDown = false
                updateMenu()
                showError(Problem.message("NovaStream todavía está cerrando su servidor. Inténtalo nuevamente."))
            }
            sender.reply(toApplicationShouldTerminate: stopped)
        }
        return .terminateLater
    }

    private func showError(_ error: Error) {
        NSApp.activate(ignoringOtherApps: true)
        let alert = NSAlert()
        alert.messageText = "NovaStream"
        alert.informativeText = error.localizedDescription
        alert.alertStyle = .warning
        alert.runModal()
    }

    private func menuLogo() -> NSImage {
        let icon = NSImage(size: NSSize(width: 19, height: 19), flipped: false) { _ in
            // The rising stroke and the four-point star are NovaStream's mark.
            NSColor.labelColor.setFill()
            let mark = NSBezierPath()
            mark.move(to: NSPoint(x: 1.4, y: 4.6))
            for point in [(6.0, 14.5), (10.1, 7.8), (14.7, 15.0), (11.8, 2.8), (8.1, 7.1), (6.0, 3.7)] {
                mark.line(to: NSPoint(x: point.0, y: point.1))
            }
            mark.close()
            mark.fill()
            let star = NSBezierPath()
            star.move(to: NSPoint(x: 15.8, y: 18.1))
            for point in [(16.6, 16.3), (18.5, 15.6), (16.6, 14.8), (15.8, 13.0), (15.1, 14.8), (13.2, 15.6), (15.1, 16.3)] {
                star.line(to: NSPoint(x: point.0, y: point.1))
            }
            star.close()
            star.fill()
            return true
        }
        icon.isTemplate = true
        icon.accessibilityDescription = "Logo de NovaStream"
        return icon
    }
}
