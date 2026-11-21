import AppKit

@MainActor
private func bringForward(_ window: NSWindow) {
    if !window.isVisible { window.center() }
    NSApp.activate(ignoringOtherApps: true)
    window.makeKeyAndOrderFront(nil)
}

@MainActor
final class LogsWindow {
    private let window: NSWindow
    private let scroll = NSScrollView()
    private let text = NSTextView()
    private let file: URL
    private var timer: Timer?

    init(file: URL) {
        self.file = file
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 760, height: 470),
                          styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
        window.title = "UmbraStream · Logs del servidor"
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 480, height: 280)
        window.contentView = scroll
        scroll.hasVerticalScroller = true
        scroll.documentView = text
        text.isEditable = false
        text.isSelectable = true
        text.isVerticallyResizable = true
        text.autoresizingMask = [.width]
        text.textContainer?.widthTracksTextView = true
        text.textContainerInset = NSSize(width: 14, height: 14)
        text.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
    }

    func show() {
        refresh()
        bringForward(window)
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { [weak self] tick in
            Task { @MainActor in
                guard let self, self.window.isVisible else { tick.invalidate(); return }
                self.refresh()
            }
        }
    }

    private func refresh() {
        let content: String
        if let handle = try? FileHandle(forReadingFrom: file) {
            defer { try? handle.close() }
            let end = (try? handle.seekToEnd()) ?? 0
            let start = end > 160_000 ? end - 160_000 : 0
            try? handle.seek(toOffset: start)
            let data = (try? handle.read(upToCount: 160_000)) ?? Data()
            content = (start > 0 ? "… final del registro …\n" : "") + String(decoding: data, as: UTF8.self)
        } else {
            content = "Los logs aparecerán aquí cuando esta app inicie el servidor."
        }
        if content != text.string {
            let visible = scroll.documentVisibleRect
            let follow = text.string.isEmpty || abs(text.frame.height - visible.maxY) < 28
            text.string = content
            text.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
            if follow { text.scrollToEndOfDocument(nil) }
        }
    }
}

@MainActor
final class PreferencesWindow: NSObject {
    private let server: Server
    private let showError: (Error) -> Void
    private let window: NSWindow
    private let status = NSTextField(labelWithString: "")
    private let node = NSTextField()
    private let browser = NSTextField()

    init(server: Server, showError: @escaping (Error) -> Void) {
        self.server = server
        self.showError = showError
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 565, height: 340),
                          styleMask: [.titled, .closable], backing: .buffered, defer: false)
        super.init()
        window.title = "UmbraStream · Preferencias"
        window.isReleasedWhenClosed = false

        let heading = NSTextField(labelWithString: "Servidor UmbraStream")
        heading.font = .systemFont(ofSize: 23, weight: .semibold)
        let note = NSTextField(wrappingLabelWithString: "Deja Node.js y Chromium vacíos para detectarlos automáticamente. Los cambios de Node.js se aplican al reiniciar el servidor.")
        note.textColor = .secondaryLabelColor
        node.isEditable = true
        browser.isEditable = true
        let nodeRow = pathRow("Ejecutable de Node.js", field: node, action: #selector(chooseNode))
        let browserRow = pathRow("Chromium o Google Chrome", field: browser, action: #selector(chooseBrowser))
        let settings = NSButton(title: "Ajustes del servidor…", target: self, action: #selector(openSettings))
        let save = NSButton(title: "Guardar", target: self, action: #selector(saveSettings))
        save.keyEquivalent = "\r"
        let buttons = NSStackView(views: [settings, NSView(), save])
        buttons.orientation = .horizontal
        let form = NSStackView(views: [heading, status, nodeRow, browserRow, note, buttons])
        form.orientation = .vertical
        form.alignment = .leading
        form.spacing = 14
        form.translatesAutoresizingMaskIntoConstraints = false
        let content = NSView()
        window.contentView = content
        content.addSubview(form)
        NSLayoutConstraint.activate([
            form.topAnchor.constraint(equalTo: content.topAnchor, constant: 23),
            form.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 24),
            form.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -24),
            buttons.widthAnchor.constraint(equalTo: form.widthAnchor),
            nodeRow.widthAnchor.constraint(equalTo: form.widthAnchor),
            browserRow.widthAnchor.constraint(equalTo: form.widthAnchor),
            note.widthAnchor.constraint(equalTo: form.widthAnchor),
        ])
    }

    private func pathRow(_ label: String, field: NSTextField, action: Selector) -> NSStackView {
        let button = NSButton(title: "Elegir…", target: self, action: action)
        let input = NSStackView(views: [field, button])
        input.orientation = .horizontal
        input.spacing = 8
        button.setContentHuggingPriority(.required, for: .horizontal)
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        field.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
        field.lineBreakMode = .byTruncatingMiddle
        field.setAccessibilityLabel(label)
        let caption = NSTextField(labelWithString: label)
        caption.font = .systemFont(ofSize: 12, weight: .semibold)
        let row = NSStackView(views: [caption, input])
        row.orientation = .vertical
        row.alignment = .leading
        row.spacing = 5
        input.widthAnchor.constraint(equalTo: row.widthAnchor).isActive = true
        return row
    }

    func update() {
        status.stringValue = server.url.map { server.state.label + "  ·  " + $0.absoluteString } ?? server.state.label
        node.placeholderString = server.nodePath ?? "Detección automática"
        browser.placeholderString = server.browserURL?.path ?? "Detección automática"
    }

    func show() {
        node.stringValue = server.preferences.node ?? ""
        browser.stringValue = server.preferences.browser ?? ""
        update()
        bringForward(window)
    }

    @objc private func chooseNode() { choose(for: node, applications: false) }
    @objc private func chooseBrowser() { choose(for: browser, applications: true) }

    private func choose(for field: NSTextField, applications: Bool) {
        let picker = NSOpenPanel()
        picker.canChooseDirectories = false
        picker.canChooseFiles = true
        picker.treatsFilePackagesAsDirectories = false
        picker.directoryURL = URL(fileURLWithPath: applications ? "/Applications" : "/opt/homebrew/bin", isDirectory: true)
        picker.prompt = "Elegir"
        picker.beginSheetModal(for: window) { response in
            if response == .OK, let selected = picker.url { field.stringValue = selected.path }
        }
    }

    @objc private func saveSettings() {
        do {
            let nodePath = node.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            let browserPath = browser.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            try server.save(Preferences(node: nodePath.isEmpty ? nil : nodePath, browser: browserPath.isEmpty ? nil : browserPath))
            window.close()
        } catch { showError(error) }
    }

    @objc private func openSettings() {
        guard server.state.ready, let url = server.url else {
            showError(Problem.message("Inicia el servidor antes de abrir sus ajustes."))
            return
        }
        do { try server.openBrowser(at: url.appendingPathComponent("admin/configuracion")) }
        catch { showError(error) }
    }
}
