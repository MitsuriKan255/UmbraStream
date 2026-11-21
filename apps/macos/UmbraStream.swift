import AppKit
import UserNotifications

@main
struct UmbraStreamLauncher {
    @MainActor
    static func main() {
        if BundleRename.relaunchIfNeeded(from: "NovaStream Server.app", to: "UmbraStream Server.app") { return }
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let delegate = LauncherDelegate()
        app.delegate = delegate
        app.run()
        withExtendedLifetime(delegate) {}
    }
}

@MainActor
final class LauncherDelegate: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
    private let server: Server = {
        let bundle = Bundle.main
        let portable = bundle.object(forInfoDictionaryKey: "NovaPortable") as? Bool == true
        let runtime = bundle.bundleURL.appendingPathComponent("Contents/Resources/runtime", isDirectory: true)
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("NovaStream", isDirectory: true)
        // Sin runtime propio (npm run build:mac) la app arranca el proyecto de su carpeta con el Node.js del sistema.
        return Server(root: portable ? runtime : bundle.bundleURL.deletingLastPathComponent(),
            processLauncher: bundle.bundleURL.appendingPathComponent("Contents/MacOS/NovaProcess"),
            stateDirectory: portable ? support : nil)
    }()
    private var statusItem: NSStatusItem?
    private var logs: LogsWindow?
    private var preferences: PreferencesWindow?
    private var externalMonitor: Timer?
    private var updateTimer: Timer?
    private var availableVersion: String?
    private var shuttingDown = false
    private var updating = false
    private var pendingUpdate: UpdateReply?
    private var updateStartup = UpdateStartup()
    private let status = NSMenuItem(title: "", action: nil, keyEquivalent: "")
    private var actions: [String: NSMenuItem] = [:]

    func applicationDidFinishLaunching(_ notification: Notification) {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.button?.image = menuLogo()
        item.button?.setAccessibilityLabel("UmbraStream")
        let menu = NSMenu(title: "UmbraStream")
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
        add(to: menu, key: "quit", title: "Salir de UmbraStream", action: #selector(quit), shortcut: "q")
        item.menu = menu
        statusItem = item
        updateStartup?.report("starting")
        server.changed = { [weak self] in
            self?.updateMenu()
            self?.reportUpdateStartup()
        }
        externalMonitor = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.server.checkExternal() }
        }
        updateMenu()
        Task { await server.start() }
        scheduleUpdateChecks()
        if CommandLine.arguments.contains("--nova-update-rollback") {
            showError(Problem.message("La nueva versión no arrancó. Se recuperó la versión anterior."))
        }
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
        statusItem?.button?.toolTip = "UmbraStream · " + state.label
        actions["browser"]?.isEnabled = state.ready && !shuttingDown
        actions["web"]?.isEnabled = state.ready && !shuttingDown
        actions["settings"]?.isEnabled = !shuttingDown
        actions["updates"]?.isEnabled = !shuttingDown && !updating
        actions["updates"]?.title = availableVersion.map { "Instalar UmbraStream " + $0 + "…" } ?? "Buscar actualizaciones"
        actions["quit"]?.isEnabled = !shuttingDown && !updating
        actions["restart"]?.title = state.ready || server.ownsServer ? "Reiniciar servidor" : "Iniciar servidor"
        let external: Bool
        if case .external = state { external = true } else { external = false }
        actions["restart"]?.isEnabled = !state.busy && !shuttingDown && !external && !updating
        preferences?.update()
    }

    @objc private func openBrowser() {
        guard let address = server.url else { return }
        do { try server.openBrowser(at: address) } catch { showError(error) }
    }

    @objc private func openWeb() {
        guard let address = server.url else { return }
        // Con UmbraStream Player instalado, «Abrir como app» lo abre ya conectado a este servidor.
        if NSWorkspace.shared.urlForApplication(withBundleIdentifier: "local.novastream.player") != nil,
           var link = URLComponents(string: "novastream-player://connect") {
            link.queryItems = [URLQueryItem(name: "server", value: address.absoluteString)]
            if let url = link.url, NSWorkspace.shared.open(url) { return }
        }
        do { try server.webApp(at: address) } catch { showError(error) }
    }

    @objc private func checkForUpdates() {
        guard !updating, !shuttingDown else { return }
        updating = true
        updateMenu()
        Task {
            let progress = UpdateProgress()
            defer {
                progress.close()
                updating = false
                updateMenu()
            }
            do {
                let bundle = Bundle.main
                guard let (command, current, type) = updateContext() else {
                    throw Problem.message("Las actualizaciones automáticas son para UmbraStream Server instalado con el instalador. Esta copia se actualiza recompilando el proyecto.")
                }
                progress.show("Buscando actualizaciones…")
                let release = try await command.request(["check", current, type])
                progress.close()
                availableVersion = release.state == "available" ? release.version : nil
                let alert = NSAlert()
                switch release.state {
                case "current":
                    alert.messageText = "Ya tienes la última versión"
                    alert.informativeText = "UmbraStream " + current
                    alert.runModal()
                case "available":
                    guard let version = release.version else { throw Problem.message("La publicación no indica su versión.") }
                    alert.messageText = "UmbraStream " + version + " disponible"
                    alert.informativeText = "Versión instalada " + current
                    if let notes = release.notes, !notes.isEmpty {
                        let scroll = NSScrollView(frame: NSRect(x: 0, y: 0, width: 390, height: 150))
                        let text = NSTextView(frame: scroll.contentView.bounds)
                        text.string = notes
                        text.isEditable = false
                        text.autoresizingMask = [.width]
                        scroll.documentView = text
                        scroll.hasVerticalScroller = true
                        alert.accessoryView = scroll
                    }
                    alert.addButton(withTitle: "Actualizar y reiniciar")
                    alert.addButton(withTitle: "Ahora no")
                    guard alert.runModal() == .alertFirstButtonReturn else { return }
                    if case .external = server.state {
                        throw Problem.message("Cierra la otra instancia de UmbraStream antes de actualizar.")
                    }
                    progress.show("Descargando y verificando UmbraStream " + version + "…")
                    pendingUpdate = try await command.request(["prepare", bundle.bundlePath, type, current, version,
                        String(ProcessInfo.processInfo.processIdentifier)])
                    progress.close()
                    Self.requestQuit()
                case "feed-unavailable":
                    alert.messageText = "No se pudieron consultar las publicaciones"
                    alert.informativeText = "Puedes consultar las descargas de UmbraStream en GitHub."
                    alert.addButton(withTitle: "Abrir publicaciones")
                    alert.addButton(withTitle: "Cerrar")
                    if alert.runModal() == .alertFirstButtonReturn,
                       let address = URL(string: "https://github.com/MitsuriKan255/UmbraStream-Downloads/releases") {
                        NSWorkspace.shared.open(address)
                    }
                default:
                    alert.messageText = "No hay un paquete de actualización compatible"
                    alert.informativeText = "Las versiones instalables aparecerán aquí cuando se publique su paquete."
                    alert.runModal()
                }
            } catch {
                progress.close()
                showError(error)
            }
        }
    }

    /// Solo la app instalada con el instalador se actualiza sola; la de desarrollo se recompila desde el proyecto.
    private func updateContext() -> (UpdateCommand, String, String)? {
        let bundle = Bundle.main
        let type = "mac"
        guard bundle.bundleIdentifier == "local.novastream.portable", let node = server.nodePath,
              let current = bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String else { return nil }
        return (UpdateCommand(node: node, script: server.root.appendingPathComponent("scripts/update.mjs").path), current, type)
    }

    // Comprueba en silencio un minuto después de arrancar y luego cada día. Solo avisa una vez por versión.
    private func scheduleUpdateChecks() {
        UNUserNotificationCenter.current().delegate = self
        updateTimer = Timer.scheduledTimer(withTimeInterval: 60, repeats: false) { [weak self] _ in
            Task { @MainActor in
                await self?.checkInBackground()
                self?.updateTimer = Timer.scheduledTimer(withTimeInterval: 24 * 60 * 60, repeats: true) { [weak self] _ in
                    Task { @MainActor in await self?.checkInBackground() }
                }
            }
        }
    }

    private func checkInBackground() async {
        guard !updating, !shuttingDown, updateStartup == nil, let (command, current, type) = updateContext(),
              let release = try? await command.request(["check", current, type]) else { return }
        availableVersion = release.state == "available" ? release.version : nil
        updateMenu()
        guard let version = availableVersion else { return }
        let defaults = UserDefaults.standard
        guard defaults.string(forKey: "NovaNotifiedVersion") != version else { return }
        defaults.set(version, forKey: "NovaNotifiedVersion")
        let center = UNUserNotificationCenter.current()
        guard (try? await center.requestAuthorization(options: [.alert, .sound])) == true else { return }
        let content = UNMutableNotificationContent()
        content.title = "UmbraStream " + version + " disponible"
        content.body = "Pulsa para ver las novedades e instalarla."
        try? await center.add(UNNotificationRequest(identifier: "update-" + version, content: content, trigger: nil))
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                            withCompletionHandler completionHandler: @escaping () -> Void) {
        Task { @MainActor in self.checkForUpdates() }
        completionHandler()
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                            withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }

    private func reportUpdateStartup() {
        guard let startup = updateStartup else { return }
        switch server.state {
        case .managed:
            startup.report("ready")
            updateStartup = nil
        case .failed, .external:
            startup.report("failed")
            updateStartup = nil
            Self.requestQuit()
        default: break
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

    /// Cierra la app en el siguiente ciclo. Llamar a terminate desde una tarea bloquea la app: AppKit espera
    /// dentro de la llamada a que se apague el servidor, y esa tarea necesita el mismo hilo para empezar.
    private static func requestQuit() {
        NSApp.perform(#selector(NSApplication.terminate(_:)), with: nil, afterDelay: 0)
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard !shuttingDown else { return .terminateLater }
        if updating && pendingUpdate == nil { return .terminateCancel }
        shuttingDown = true
        externalMonitor?.invalidate()
        updateTimer?.invalidate()
        updateMenu()
        Task {
            var stopped = await server.shutdown()
            if stopped, let update = pendingUpdate {
                do { try UpdateCommand.apply(update) }
                catch {
                    stopped = false
                    showError(error)
                    await server.resumeAfterShutdown()
                }
            } else if !stopped {
                showError(Problem.message("UmbraStream todavía está cerrando su servidor. Inténtalo nuevamente."))
            }
            pendingUpdate = nil
            if !stopped {
                shuttingDown = false
                updateMenu()
            }
            sender.reply(toApplicationShouldTerminate: stopped)
        }
        return .terminateLater
    }

    private func showError(_ error: Error) {
        NSApp.activate(ignoringOtherApps: true)
        let alert = NSAlert()
        alert.messageText = "UmbraStream"
        alert.informativeText = error.localizedDescription
        alert.alertStyle = .warning
        alert.runModal()
    }

    private func menuLogo() -> NSImage {
        let icon = NSImage(size: NSSize(width: 19, height: 19), flipped: false) { _ in
            // El eclipse de UmbraStream (apps/web/public/umbra.svg): media luna, triángulo de reproducir y una estrella.
            // Coordenadas del SVG (48 × 48, eje Y hacia abajo) llevadas a 19 × 19 puntos.
            let scale: CGFloat = 19 / 32, origin: CGFloat = 7.5
            func point(_ x: CGFloat, _ y: CGFloat) -> NSPoint { NSPoint(x: (x - origin) * scale, y: 19 - (y - origin) * scale) }
            func circle(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> NSBezierPath {
                let center = point(x, y), radius = r * scale
                return NSBezierPath(ovalIn: NSRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2))
            }
            NSColor.labelColor.setFill()
            circle(22.5, 25.5, 12.5).fill()
            NSGraphicsContext.current?.compositingOperation = .clear
            circle(26, 22, 11.6).fill()
            NSGraphicsContext.current?.compositingOperation = .sourceOver
            let play = NSBezierPath()
            play.move(to: point(23.2, 16.8))
            play.line(to: point(32.4, 22.2))
            play.line(to: point(23.2, 27.6))
            play.close()
            play.fill()
            circle(36.5, 11.5, 1.5).fill()
            return true
        }
        icon.isTemplate = true
        icon.accessibilityDescription = "Logo de UmbraStream"
        return icon
    }
}

/// Las copias actualizadas desde NovaStream conservan el nombre antiguo del paquete. La primera vez que se abren
/// fuera de una actualización se renombran y se vuelven a abrir con el nombre nuevo.
enum BundleRename {
    static func relaunchIfNeeded(from old: String, to new: String) -> Bool {
        let current = Bundle.main.bundleURL
        let arguments = CommandLine.arguments.dropFirst()
        guard current.lastPathComponent == old, !arguments.contains(where: { $0.hasPrefix("--nova-update") }) else { return false }
        let target = current.deletingLastPathComponent().appendingPathComponent(new)
        let fm = FileManager.default
        guard !fm.fileExists(atPath: target.path), fm.isWritableFile(atPath: current.deletingLastPathComponent().path) else { return false }
        do { try fm.moveItem(at: current, to: target) } catch { return false }
        let open = Process()
        open.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        open.arguments = ["-n", target.path] + (arguments.isEmpty ? [] : ["--args"] + arguments)
        do { try open.run() } catch {
            try? fm.moveItem(at: target, to: current)
            return false
        }
        return true
    }
}
