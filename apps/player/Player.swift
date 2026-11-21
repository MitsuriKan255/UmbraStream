import AppKit
import CryptoKit
import UserNotifications
import WebKit

@main
struct NovaStreamPlayer {
    @MainActor
    static func main() {
        if BundleRename.relaunchIfNeeded(from: "NovaStream Player.app", to: "UmbraStream Player.app") { return }
        let app = NSApplication.shared
        let delegate = PlayerDelegate()
        app.delegate = delegate
        app.setActivationPolicy(.regular)
        app.run()
        withExtendedLifetime(delegate) {}
    }
}

enum Problem: LocalizedError {
    case message(String)
    var errorDescription: String? { if case .message(let text) = self { return text }; return nil }
}

// MARK: - Servidor

enum ServerAddress {
    static let key = "NovaServer"
    static var saved: URL? {
        get { UserDefaults.standard.string(forKey: key).flatMap(URL.init(string:)) }
        set { UserDefaults.standard.set(newValue?.absoluteString, forKey: key) }
    }

    /// Acepta «192.168.1.20», «192.168.1.20:4330» o una URL completa. Sin puerto prueba los de UmbraStream.
    static func candidates(for text: String) -> [URL] {
        var value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if value.isEmpty { return [] }
        if !value.contains("://") { value = "http://" + value }
        guard var parts = URLComponents(string: value), let host = parts.host, !host.isEmpty,
              ["http", "https"].contains(parts.scheme?.lowercased() ?? "") else { return [] }
        parts.path = "/"
        parts.query = nil
        parts.fragment = nil
        if parts.port != nil { return parts.url.map { [$0] } ?? [] }
        let ports: [Int?] = parts.scheme?.lowercased() == "https" ? [nil, 4330, 4328] : [4330, 4328, nil]
        return ports.compactMap { port in
            var copy = parts
            copy.port = port
            return copy.url
        }
    }

    /// Servidores a los que se ha conectado la app, del más reciente al más antiguo, con el nombre que indica cada uno.
    static var known: [(url: URL, name: String)] {
        (UserDefaults.standard.array(forKey: "NovaServers") as? [[String: String]] ?? []).compactMap { entry in
            guard let text = entry["url"], let url = URL(string: text) else { return nil }
            return (url, entry["name"] ?? "UmbraStream")
        }
    }

    static func remember(_ url: URL, name: String?) {
        var list = known.filter { $0.url != url }
        let previous = known.first { $0.url == url }?.name
        list.insert((url, name ?? previous ?? "UmbraStream"), at: 0)
        UserDefaults.standard.set(list.prefix(20).map { ["url": $0.url.absoluteString, "name": $0.name] }, forKey: "NovaServers")
    }

    static func forget(_ url: URL) {
        UserDefaults.standard.set(known.filter { $0.url != url }.map { ["url": $0.url.absoluteString, "name": $0.name] }, forKey: "NovaServers")
        if saved == url { saved = nil }
    }

    static func check(_ text: String) async throws -> (url: URL, name: String?) {
        let options = candidates(for: text)
        if options.isEmpty { throw Problem.message("Escribe una dirección válida, por ejemplo 192.168.1.20:4330.") }
        var lastStatus: Int?
        for base in options {
            var request = URLRequest(url: base.appendingPathComponent("api/health"), timeoutInterval: 4)
            request.setValue("application/json", forHTTPHeaderField: "Accept")
            do {
                let (data, response) = try await URLSession.shared.data(for: request)
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                if status == 200, let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   body["service"] as? String == "novastream" {
                    return (base, (body["name"] as? String).map { String($0.prefix(80)) })
                }
                lastStatus = status
            } catch { continue }
        }
        if lastStatus == 403 {
            throw Problem.message("El servidor rechazó la conexión. Activa «Acceso desde la red local» en Administración → General.")
        }
        if lastStatus != nil { throw Problem.message("En esa dirección responde algo que no es un servidor de UmbraStream.") }
        throw Problem.message("No se pudo conectar. Comprueba la dirección y que el servidor esté encendido y en la misma red.")
    }
}

// MARK: - Aplicación

@MainActor
final class PlayerDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate,
                            WKScriptMessageHandler, WKDownloadDelegate, UNUserNotificationCenterDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var popups: [NSWindow] = []
    private var server: URL?
    private var pendingServer: URL?
    private let updater = PlayerUpdater()
    private var updateItem: NSMenuItem?
    private var updateTimer: Timer?
    private var nativePlayer: NativePlayerView?
    private let dragArea = WindowDragArea()

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = makeMenu()
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.preferences.isElementFullscreenEnabled = true
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
        configuration.userContentController.add(self, name: "connect")
        // «Cambiar servidor» en el menú de la cuenta de la web: vuelve a la pantalla de conexión sin cerrar la sesión.
        configuration.userContentController.add(self, name: "novaApp")
        configuration.userContentController.addUserScript(WKUserScript(source: Self.appBridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        configuration.userContentController.addUserScript(WKUserScript(source: Self.dragBridge, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        if MpvEngine.available {
            // La web del servidor usa este puente para abrir los vídeos en mpv. Sin libmpv no se anuncia y la web usa su reproductor.
            configuration.userContentController.add(self, name: "novaPlayer")
            configuration.userContentController.addUserScript(WKUserScript(source: Self.bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        configuration.applicationNameForUserAgent = "NovaStreamPlayer/" + PlayerUpdater.currentVersion

        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsMagnification = true
        webView.setValue(false, forKey: "drawsBackground")

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 800),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
        window.title = "UmbraStream"
        window.titlebarAppearsTransparent = true
        // La cabecera de la web ocupa la franja del título: el texto se oculta para no taparla.
        window.titleVisibility = .hidden
        window.backgroundColor = .black
        window.appearance = NSAppearance(named: .darkAqua)
        window.collectionBehavior = [.fullScreenPrimary]
        window.minSize = NSSize(width: 720, height: 480)
        let container = NSView()
        container.wantsLayer = true
        webView.frame = container.bounds
        webView.autoresizingMask = [.width, .height]
        container.addSubview(webView)
        dragArea.frame = container.bounds
        dragArea.autoresizingMask = [.width, .height]
        container.addSubview(dragArea)
        window.contentView = container
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("NovaStreamPlayer")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        if let requested = pendingServer ?? Self.serverArgument() { open(requested) }
        else if let saved = ServerAddress.saved { open(saved) }
        else { showConnect() }
        scheduleUpdateChecks()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    /// novastream-player://connect?server=http://127.0.0.1:4330/ lo usa la app del servidor para abrir el reproductor.
    func application(_ application: NSApplication, open urls: [URL]) {
        for url in urls where url.scheme == "novastream-player" {
            guard let value = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "server" })?.value,
                  let target = ServerAddress.candidates(for: value).first else { continue }
            if webView == nil { pendingServer = target } else { open(target) }
        }
    }

    private static func serverArgument() -> URL? {
        let arguments = CommandLine.arguments
        guard let index = arguments.firstIndex(of: "--server"), index + 1 < arguments.count else { return nil }
        return ServerAddress.candidates(for: arguments[index + 1]).first
    }

    private func open(_ base: URL, name: String? = nil) {
        server = base
        ServerAddress.saved = base
        ServerAddress.remember(base, name: name)
        if name == nil {
            // Servidores guardados antes de que existiera la lista: se pregunta el nombre en segundo plano.
            Task { if let found = try? await ServerAddress.check(base.absoluteString), found.url == base, server == base { ServerAddress.remember(base, name: found.name) } }
        }
        window.title = "UmbraStream · " + (base.host ?? "")
        webView.load(URLRequest(url: base))
    }

    private func showConnect(error: String? = nil) {
        server = nil
        window.title = "UmbraStream Player"
        guard let page = Bundle.main.url(forResource: "connect", withExtension: "html") else { return }
        let address = ServerAddress.saved.map { [$0.host, $0.port.map(String.init)].compactMap { $0 }.joined(separator: ":") } ?? ""
        pendingConnectMessage = (address, error)
        nativePlayer?.stop()
        webView.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
    }

    private var pendingConnectMessage: (String, String?)?

    private static let appBridge = """
    (() => {
      if (window.novaApp || location.protocol === 'file:') return;
      window.novaApp = Object.freeze({ changeServer: () => window.webkit.messageHandlers.novaApp.postMessage('changeServer') });
    })();
    """

    // Indica a la app qué parte de la cabecera de la web está libre para arrastrar la ventana y dónde están sus controles.
    private static let dragBridge = """
    (() => {
      const handler = window.webkit?.messageHandlers?.novaApp;
      if (!handler || window.__novaDrag) return;
      window.__novaDrag = true;
      const controls = 'a, button, input, select, textarea, summary, label, [role="button"], [role="tab"], [tabindex]:not([tabindex="-1"])';
      let pending = 0, last = '';
      const report = () => {
        pending = 0;
        const header = document.querySelector('dialog[open]') ? null : document.querySelector('.topbar, .player-header');
        const box = header?.getBoundingClientRect();
        const height = box && box.top <= 1 && box.height > 0 ? box.bottom : 30;
        const rects = header ? [...header.querySelectorAll(controls)].map(item => item.getBoundingClientRect())
          .filter(rect => rect.width && rect.height && rect.top < height).map(rect => [rect.left, rect.top, rect.width, rect.height].map(Math.round)) : [];
        const message = JSON.stringify({ height: Math.round(height), rects });
        if (message !== last) { last = message; handler.postMessage({ type: 'drag', ...JSON.parse(message) }); }
      };
      const schedule = () => { if (!pending) pending = setTimeout(report, 60); };
      new MutationObserver(schedule).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'open', 'style'] });
      addEventListener('resize', schedule);
      addEventListener('scroll', schedule, { passive: true });
      schedule();
    })();
    """

    private static let bridge = """
    (() => {
      if (window.novaNative || location.protocol === 'file:') return;
      const post = message => window.webkit.messageHandlers.novaPlayer.postMessage(message);
      window.novaNative = Object.freeze({ version: 1, engine: 'mpv', platform: 'Mac',
        play: request => post({ type: 'play', request: JSON.stringify(request) }), stop: keep => post({ type: 'stop', keep: Boolean(keep) }) });
    })();
    """

    // Recibe la dirección escrita en la pantalla de conexión y las peticiones del reproductor nativo.
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "novaPlayer" { return nativeMessage(message) }
        if message.name == "novaApp", message.webView === webView, message.frameInfo.isMainFrame,
           let body = message.body as? [String: Any], body["type"] as? String == "drag" {
            let scale = webView.magnification
            dragArea.height = CGFloat(body["height"] as? Double ?? 30) * scale
            dragArea.controls = (body["rects"] as? [[Double]] ?? []).prefix(300).compactMap { item in
                item.count == 4 ? NSRect(x: item[0] * scale, y: item[1] * scale, width: item[2] * scale, height: item[3] * scale) : nil
            }
            return
        }
        if message.name == "novaApp" {
            guard message.webView === webView, message.frameInfo.isMainFrame, let page = webView.url, sameServer(page),
                  message.body as? String == "changeServer" else { return }
            nativePlayer?.stop()
            return showConnect()
        }
        guard message.name == "connect", let text = message.body as? String, webView.url?.isFileURL == true else { return }
        if text.hasPrefix("nova-forget:") {
            if let url = URL(string: String(text.dropFirst(12))) { ServerAddress.forget(url) }
            return
        }
        Task {
            do { let found = try await ServerAddress.check(text); open(found.url, name: found.name) }
            catch { _ = try? await webView.evaluateJavaScript("novaFailed(" + Self.jsString(error.localizedDescription) + ")") }
        }
    }

    // MARK: Reproductor nativo

    private func nativeMessage(_ message: WKScriptMessage) {
        guard message.webView === webView, message.frameInfo.isMainFrame, let page = webView.url, sameServer(page),
              let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        if type == "stop" {
            if body["keep"] as? Bool == true { nativePlayer?.wait() } else { nativePlayer?.stop() }
            return
        }
        guard type == "play", let text = body["request"] as? String,
              let request = NativeRequest(json: text, allowed: { [weak self] in self?.sameServer($0) ?? false }) else { return }
        Task {
            // mpv descarga el archivo directamente del servidor con la sesión de la web.
            let cookies = await webView.configuration.websiteDataStore.httpCookieStore.allCookies()
            let header = HTTPCookie.requestHeaderFields(with: cookies.filter { cookie in
                guard let host = request.url.host?.lowercased() else { return false }
                let domain = cookie.domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
                return (host == domain || host.hasSuffix("." + domain)) && !cookie.value.contains(",")
            })["Cookie"] ?? ""
            guard let player = nativePlayerView() else { return }
            player.isHidden = false
            player.play(request, cookies: header)
        }
    }

    private func nativePlayerView() -> NativePlayerView? {
        if let nativePlayer { return nativePlayer }
        guard let container = window.contentView, let player = NativePlayerView(player: container.bounds) else { return nil }
        player.autoresizingMask = [.width, .height]
        player.isHidden = true
        player.send = { [weak self] event in
            guard let data = try? JSONSerialization.data(withJSONObject: event), let json = String(data: data, encoding: .utf8) else { return }
            self?.webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('nova-native', { detail: " + json + " }))")
        }
        player.toggleFullScreen = { [weak self] in self?.window.toggleFullScreen(nil) }
        container.addSubview(player, positioned: .above, relativeTo: dragArea)
        nativePlayer = player
        return player
    }

    private static func jsString(_ value: String) -> String {
        let data = try? JSONSerialization.data(withJSONObject: [value])
        return String(data: data ?? Data("[\"\"]".utf8), encoding: .utf8).map { String($0.dropFirst().dropLast()) } ?? "\"\""
    }

    // MARK: Navegación

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView.url?.isFileURL == true, let (address, error) = pendingConnectMessage else { return }
        pendingConnectMessage = nil
        let current = ServerAddress.saved
        let servers = ServerAddress.known.map { entry -> [String: Any] in
            ["url": entry.url.absoluteString, "name": entry.name, "current": entry.url == current,
             "address": [entry.url.host, entry.url.port.map(String.init)].compactMap { $0 }.joined(separator: ":")]
        }
        let list = (try? JSONSerialization.data(withJSONObject: servers)).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
        webView.evaluateJavaScript("novaPrepare(" + Self.jsString(address) + ", " + Self.jsString(error ?? "") + ", " + list + ")")
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        // Solo cuenta la ventana principal. Una descarga interrumpe la carga con el error 102 de WebKit y no es un fallo.
        let failure = error as NSError
        guard webView === self.webView, server != nil, failure.code != NSURLErrorCancelled,
              !(failure.domain == "WebKitErrorDomain" && failure.code == 102) else { return }
        showConnect(error: "No se pudo abrir el servidor. Comprueba que esté encendido y en la misma red.")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if action.shouldPerformDownload { return .download }
        if url.isFileURL || url.scheme == "about" || url.scheme == "blob" || sameServer(url) { return .allow }
        if ["http", "https", "mailto"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
        return .cancel
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        response.canShowMIMEType ? .allow : .download
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

    private func sameServer(_ url: URL) -> Bool {
        guard let server else { return false }
        func port(_ value: URL) -> Int { value.port ?? (value.scheme == "https" ? 443 : 80) }
        return url.scheme == server.scheme && url.host == server.host && port(url) == port(server)
    }

    // Enlaces que piden ventana nueva («Abrir imagen»): si son del servidor se abren aquí con la misma sesión.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let url = action.request.url else { return nil }
        guard sameServer(url) else { NSWorkspace.shared.open(url); return nil }
        let popup = WKWebView(frame: .zero, configuration: configuration)
        popup.navigationDelegate = self
        popup.uiDelegate = self
        let panel = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1000, height: 700),
                             styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        panel.isReleasedWhenClosed = false
        panel.title = "UmbraStream"
        panel.appearance = NSAppearance(named: .darkAqua)
        panel.contentView = popup
        panel.center()
        panel.makeKeyAndOrderFront(nil)
        popups.append(panel)
        NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: panel, queue: .main) { [weak self] note in
            MainActor.assumeIsolated { self?.popups.removeAll { $0 === note.object as? NSWindow } }
        }
        return popup
    }

    func webViewDidClose(_ webView: WKWebView) { webView.window?.close() }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {
        let alert = NSAlert()
        alert.messageText = message
        alert.runModal()
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "Aceptar")
        alert.addButton(withTitle: "Cancelar")
        return alert.runModal() == .alertFirstButtonReturn
    }

    // MARK: Descargas (copias de seguridad)

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String) async -> URL? {
        let folder = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
        var target = folder.appendingPathComponent(suggestedFilename)
        let base = target.deletingPathExtension().lastPathComponent
        var index = 2
        while FileManager.default.fileExists(atPath: target.path) {
            target = folder.appendingPathComponent(base + " " + String(index)).appendingPathExtension(target.pathExtension)
            index += 1
        }
        return target
    }

    func downloadDidFinish(_ download: WKDownload) {
        if let folder = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first {
            NSWorkspace.shared.activateFileViewerSelecting([folder])
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        show(Problem.message("No se pudo descargar el archivo: " + error.localizedDescription))
    }

    // MARK: Menú

    private func makeMenu() -> NSMenu {
        let main = NSMenu()
        func submenu(_ title: String, _ items: [NSMenuItem]) {
            let holder = NSMenuItem()
            let menu = NSMenu(title: title)
            items.forEach(menu.addItem)
            holder.submenu = menu
            main.addItem(holder)
        }
        func item(_ title: String, _ action: Selector?, _ key: String = "", _ modifiers: NSEvent.ModifierFlags = [.command], target: AnyObject? = nil) -> NSMenuItem {
            let entry = NSMenuItem(title: title, action: action, keyEquivalent: key)
            entry.keyEquivalentModifierMask = modifiers
            entry.target = target
            return entry
        }
        let update = item("Buscar actualizaciones…", #selector(checkForUpdates), target: self)
        updateItem = update
        submenu("UmbraStream Player", [
            item("Acerca de UmbraStream Player", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
            update, .separator(),
            item("Ocultar UmbraStream Player", #selector(NSApplication.hide(_:)), "h"),
            item("Ocultar otros", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            .separator(),
            item("Salir de UmbraStream Player", #selector(NSApplication.terminate(_:)), "q")
        ])
        submenu("Edición", [
            item("Deshacer", Selector(("undo:")), "z"), item("Rehacer", Selector(("redo:")), "z", [.command, .shift]), .separator(),
            item("Cortar", #selector(NSText.cut(_:)), "x"), item("Copiar", #selector(NSText.copy(_:)), "c"),
            item("Pegar", #selector(NSText.paste(_:)), "v"), item("Seleccionar todo", #selector(NSText.selectAll(_:)), "a")
        ])
        submenu("Visualización", [
            item("Recargar", #selector(reload), "r", target: self),
            item("Atrás", #selector(goBack), "[", target: self), item("Adelante", #selector(goForward), "]", target: self),
            .separator(),
            item("Tamaño real", #selector(zoomReset), "0", target: self),
            item("Ampliar", #selector(zoomIn), "+", target: self), item("Reducir", #selector(zoomOut), "-", target: self),
            .separator(),
            item("Pantalla completa", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])
        ])
        submenu("Servidor", [item("Cambiar de servidor…", #selector(changeServer), "k", [.command, .shift], target: self)])
        submenu("Ventana", [
            item("Minimizar", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Zoom", #selector(NSWindow.performZoom(_:)))
        ])
        return main
    }

    @objc private func reload() {
        if webView.url?.isFileURL == true { showConnect() } else { webView.reload() }
    }
    @objc private func goBack() { webView.goBack() }
    @objc private func goForward() { webView.goForward() }
    @objc private func zoomReset() { webView.magnification = 1 }
    @objc private func zoomIn() { webView.magnification = min(webView.magnification + 0.1, 2) }
    @objc private func zoomOut() { webView.magnification = max(webView.magnification - 0.1, 0.6) }
    @objc private func changeServer() { showConnect() }

    private func show(_ error: Error) {
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "UmbraStream Player"
        alert.informativeText = error.localizedDescription
        alert.runModal()
    }

    // MARK: Actualizaciones

    // Comprueba en silencio poco después de abrir y luego cada día. Solo avisa una vez por versión.
    private func scheduleUpdateChecks() {
        UNUserNotificationCenter.current().delegate = self
        updateTimer = Timer.scheduledTimer(withTimeInterval: 30, repeats: false) { [weak self] _ in
            Task { @MainActor in
                await self?.checkInBackground()
                self?.updateTimer = Timer.scheduledTimer(withTimeInterval: 24 * 60 * 60, repeats: true) { [weak self] _ in
                    Task { @MainActor in await self?.checkInBackground() }
                }
            }
        }
    }

    private func checkInBackground() async {
        guard let release = try? await updater.latest() else { return }
        updateItem?.title = "Instalar UmbraStream Player " + release.version + "…"
        let defaults = UserDefaults.standard
        guard defaults.string(forKey: "NovaNotifiedVersion") != release.version else { return }
        defaults.set(release.version, forKey: "NovaNotifiedVersion")
        let center = UNUserNotificationCenter.current()
        guard (try? await center.requestAuthorization(options: [.alert, .sound])) == true else { return }
        let content = UNMutableNotificationContent()
        content.title = "UmbraStream Player " + release.version + " disponible"
        content.body = "Pulsa para ver las novedades e instalarla."
        try? await center.add(UNNotificationRequest(identifier: "update-" + release.version, content: content, trigger: nil))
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

    @objc private func checkForUpdates() {
        Task {
            do {
                guard let release = try await updater.latest() else {
                    let alert = NSAlert()
                    alert.messageText = "Ya tienes la última versión"
                    alert.informativeText = "UmbraStream Player " + PlayerUpdater.currentVersion
                    alert.runModal()
                    return
                }
                let alert = NSAlert()
                alert.messageText = "UmbraStream Player " + release.version + " disponible"
                alert.informativeText = "Versión instalada " + PlayerUpdater.currentVersion
                if !release.notes.isEmpty {
                    let scroll = NSScrollView(frame: NSRect(x: 0, y: 0, width: 390, height: 150))
                    let text = NSTextView(frame: scroll.contentView.bounds)
                    text.string = release.notes
                    text.isEditable = false
                    text.autoresizingMask = [.width]
                    scroll.documentView = text
                    scroll.hasVerticalScroller = true
                    alert.accessoryView = scroll
                }
                alert.addButton(withTitle: "Actualizar y reiniciar")
                alert.addButton(withTitle: "Ahora no")
                guard alert.runModal() == .alertFirstButtonReturn else { return }
                updateItem?.title = "Descargando y verificando…"
                updateItem?.isEnabled = false
                try await updater.install(release)
                NSApp.terminate(nil)
            } catch {
                updateItem?.title = "Buscar actualizaciones…"
                updateItem?.isEnabled = true
                show(error)
            }
        }
    }
}

// MARK: - Actualizador

struct PlayerRelease {
    let version: String
    let url: URL
    let digest: String
    let size: Int
    let notes: String
}

final class PlayerUpdater: Sendable {
    static let repository = "MitsuriKan255/UmbraStream-Downloads"
    static var currentVersion: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.0" }

    private static func parts(_ version: String) -> [Int]? {
        let numbers = version.split(separator: ".").compactMap { Int($0) }
        return numbers.count == 3 ? numbers : nil
    }

    private static func newer(_ left: String, than right: String) -> Bool {
        guard let a = parts(left), let b = parts(right) else { return false }
        return a.lexicographicallyPrecedes(b) == false && a != b
    }

    /// La versión más reciente que publica el paquete del reproductor, si es más nueva que la instalada.
    func latest() async throws -> PlayerRelease? {
        var request = URLRequest(url: URL(string: "https://api.github.com/repos/" + Self.repository + "/releases?per_page=100")!, timeoutInterval: 15)
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        request.setValue("UmbraStream-Player-Updater", forHTTPHeaderField: "User-Agent")
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200,
              let releases = try JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
            throw Problem.message("No se pudieron consultar las publicaciones de UmbraStream.")
        }
        var best: PlayerRelease?
        for release in releases where release["draft"] as? Bool == false {
            guard let tag = release["tag_name"] as? String, tag.hasPrefix("v") else { continue }
            let version = String(tag.dropFirst())
            guard Self.parts(version) != nil, Self.newer(version, than: Self.currentVersion),
                  best.map({ Self.newer(version, than: $0.version) }) ?? true else { continue }
            let name = "UmbraStream-" + version + "-Player-macOS.zip"
            let expected = "https://github.com/" + Self.repository + "/releases/download/" + tag + "/" + name
            guard let asset = (release["assets"] as? [[String: Any]])?.first(where: { $0["name"] as? String == name && $0["state"] as? String == "uploaded" }),
                  asset["browser_download_url"] as? String == expected, let url = URL(string: expected),
                  let digest = asset["digest"] as? String, digest.range(of: "^sha256:[a-f0-9]{64}$", options: .regularExpression) != nil,
                  let size = asset["size"] as? Int, size > 0, size < 1_073_741_824 else { continue }
            best = PlayerRelease(version: version, url: url, digest: String(digest.dropFirst(7)), size: size,
                                 notes: String((release["body"] as? String ?? "").prefix(3500)))
        }
        return best
    }

    /// Descarga, verifica la suma SHA-256 y la firma, sustituye la app y la vuelve a abrir.
    func install(_ release: PlayerRelease) async throws {
        let target = Bundle.main.bundleURL
        let fm = FileManager.default
        guard fm.isWritableFile(atPath: target.deletingLastPathComponent().path) else {
            throw Problem.message("No se puede actualizar en esta carpeta. Mueve UmbraStream Player a Aplicaciones.")
        }
        let work = try fm.url(for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: target, create: true)
        defer { try? fm.removeItem(at: work) }
        let (download, response) = try await URLSession.shared.download(from: release.url)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Problem.message("No se pudo descargar la actualización.") }
        let archive = work.appendingPathComponent("update.zip")
        try fm.moveItem(at: download, to: archive)
        let data = try Data(contentsOf: archive, options: .mappedIfSafe)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        guard data.count == release.size, hash == release.digest else {
            throw Problem.message("La descarga no coincide con la verificación SHA-256 de GitHub.")
        }
        let extracted = work.appendingPathComponent("extracted")
        try run("/usr/bin/ditto", ["-x", "-k", archive.path, extracted.path])
        guard let app = try fm.contentsOfDirectory(at: extracted, includingPropertiesForKeys: nil).first(where: { $0.pathExtension == "app" }) else {
            throw Problem.message("El paquete de la actualización no contiene la app.")
        }
        try run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app.path])
        guard let info = Bundle(url: app)?.infoDictionary, info["CFBundleIdentifier"] as? String == Bundle.main.bundleIdentifier,
              info["CFBundleShortVersionString"] as? String == release.version else {
            throw Problem.message("El paquete descargado corresponde a otra aplicación o versión.")
        }
        _ = try fm.replaceItemAt(target, withItemAt: app)
        let relaunch = Process()
        relaunch.executableURL = URL(fileURLWithPath: "/bin/sh")
        relaunch.arguments = ["-c", "sleep 1; /usr/bin/open \"$0\"", target.path]
        try relaunch.run()
    }

    private func run(_ tool: String, _ arguments: [String]) throws {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: tool)
        process.arguments = arguments
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        try process.run()
        process.waitUntilExit()
        guard process.terminationStatus == 0 else { throw Problem.message("El paquete de la actualización no es válido.") }
    }
}

// MARK: - Arrastre de la ventana

/// Franja transparente sobre la cabecera de la web. Mueve la ventana desde las zonas vacías y deja pasar los clics
/// a los botones y enlaces que la web le indica. Con doble clic amplía la ventana, como la barra de título de macOS.
final class WindowDragArea: NSView {
    var height: CGFloat = 30
    var controls: [NSRect] = []

    override var isFlipped: Bool { true }

    override func hitTest(_ point: NSPoint) -> NSView? {
        guard let superview, !isHidden else { return nil }
        let local = convert(point, from: superview)
        guard local.y >= 0, local.y < height, !controls.contains(where: { $0.insetBy(dx: -2, dy: -2).contains(local) }) else { return nil }
        return self
    }

    override func mouseDown(with event: NSEvent) {
        guard let window else { return }
        if event.clickCount == 2 {
            let action = UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") ?? "Maximize"
            if action == "Minimize" { window.performMiniaturize(nil) } else if action != "None" { window.performZoom(nil) }
            return
        }
        window.performDrag(with: event)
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
