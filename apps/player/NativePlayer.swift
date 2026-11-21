import AppKit
import OpenGL.GL3
import QuartzCore

// Reproductor nativo de UmbraStream Player basado en libmpv.
// libmpv se carga en tiempo de ejecución desde Contents/Frameworks: si falta, la app sigue funcionando y la web usa su reproductor.

// MARK: - API de libmpv

private struct MpvEvent { var eventId: Int32; var error: Int32; var replyUserdata: UInt64; var data: UnsafeMutableRawPointer? }
private struct MpvEventProperty { var name: UnsafePointer<CChar>?; var format: Int32; var data: UnsafeMutableRawPointer? }
private struct MpvEventEndFile { var reason: Int32; var error: Int32 }
private struct MpvEventClientMessage { var count: Int32; var args: UnsafeMutablePointer<UnsafePointer<CChar>?>? }
private struct MpvRenderParam { var type: Int32; var data: UnsafeMutableRawPointer? }
private struct MpvOpenGLInitParams {
    var getProcAddress: (@convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>?) -> UnsafeMutableRawPointer?)?
    var context: UnsafeMutableRawPointer?
}
private struct MpvOpenGLFBO { var fbo: Int32; var width: Int32; var height: Int32; var internalFormat: Int32 }

private enum MpvFormat { static let string: Int32 = 1, flag: Int32 = 3, double: Int32 = 5 }
private enum MpvEventId { static let shutdown: Int32 = 1, endFile: Int32 = 7, fileLoaded: Int32 = 8, clientMessage: Int32 = 16, propertyChange: Int32 = 22 }
private enum MpvRender { static let apiType: Int32 = 1, initParams: Int32 = 2, fbo: Int32 = 3, flipY: Int32 = 4 }

private typealias Handle = OpaquePointer
private typealias Callback = @convention(c) (UnsafeMutableRawPointer?) -> Void

private final class Mpv: @unchecked Sendable {
    let create: @convention(c) () -> Handle?
    let initialize: @convention(c) (Handle?) -> Int32
    let setOption: @convention(c) (Handle?, UnsafePointer<CChar>, UnsafePointer<CChar>) -> Int32
    let setProperty: @convention(c) (Handle?, UnsafePointer<CChar>, UnsafePointer<CChar>) -> Int32
    let getProperty: @convention(c) (Handle?, UnsafePointer<CChar>, Int32, UnsafeMutableRawPointer) -> Int32
    let getString: @convention(c) (Handle?, UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>?
    let free: @convention(c) (UnsafeMutableRawPointer?) -> Void
    let command: @convention(c) (Handle?, UnsafeMutablePointer<UnsafePointer<CChar>?>) -> Int32
    let observe: @convention(c) (Handle?, UInt64, UnsafePointer<CChar>, Int32) -> Int32
    let waitEvent: @convention(c) (Handle?, Double) -> UnsafeMutableRawPointer?
    let setWakeup: @convention(c) (Handle?, Callback?, UnsafeMutableRawPointer?) -> Void
    let errorString: @convention(c) (Int32) -> UnsafePointer<CChar>?
    let renderCreate: @convention(c) (UnsafeMutablePointer<OpaquePointer?>, Handle?, UnsafeMutableRawPointer) -> Int32
    let renderSetUpdate: @convention(c) (OpaquePointer?, Callback?, UnsafeMutableRawPointer?) -> Void
    let renderUpdate: @convention(c) (OpaquePointer?) -> UInt64
    let render: @convention(c) (OpaquePointer?, UnsafeMutableRawPointer) -> Int32

    static let shared: Mpv? = {
        guard let folder = Bundle.main.privateFrameworksURL?.appendingPathComponent("libmpv.dylib"),
              let library = dlopen(folder.path, RTLD_NOW | RTLD_LOCAL) else { return nil }
        return Mpv(library)
    }()

    private init?(_ library: UnsafeMutableRawPointer) {
        func load<T>(_ name: String) -> T? { dlsym(library, name).map { unsafeBitCast($0, to: T.self) } }
        guard let create: @convention(c) () -> Handle? = load("mpv_create"), let initialize: @convention(c) (Handle?) -> Int32 = load("mpv_initialize"),
              let setOption: @convention(c) (Handle?, UnsafePointer<CChar>, UnsafePointer<CChar>) -> Int32 = load("mpv_set_option_string"),
              let setProperty: @convention(c) (Handle?, UnsafePointer<CChar>, UnsafePointer<CChar>) -> Int32 = load("mpv_set_property_string"),
              let getProperty: @convention(c) (Handle?, UnsafePointer<CChar>, Int32, UnsafeMutableRawPointer) -> Int32 = load("mpv_get_property"),
              let getString: @convention(c) (Handle?, UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>? = load("mpv_get_property_string"),
              let free: @convention(c) (UnsafeMutableRawPointer?) -> Void = load("mpv_free"),
              let command: @convention(c) (Handle?, UnsafeMutablePointer<UnsafePointer<CChar>?>) -> Int32 = load("mpv_command"),
              let observe: @convention(c) (Handle?, UInt64, UnsafePointer<CChar>, Int32) -> Int32 = load("mpv_observe_property"),
              let waitEvent: @convention(c) (Handle?, Double) -> UnsafeMutableRawPointer? = load("mpv_wait_event"),
              let setWakeup: @convention(c) (Handle?, Callback?, UnsafeMutableRawPointer?) -> Void = load("mpv_set_wakeup_callback"),
              let errorString: @convention(c) (Int32) -> UnsafePointer<CChar>? = load("mpv_error_string"),
              let renderCreate: @convention(c) (UnsafeMutablePointer<OpaquePointer?>, Handle?, UnsafeMutableRawPointer) -> Int32 = load("mpv_render_context_create"),
              let renderSetUpdate: @convention(c) (OpaquePointer?, Callback?, UnsafeMutableRawPointer?) -> Void = load("mpv_render_context_set_update_callback"),
              let renderUpdate: @convention(c) (OpaquePointer?) -> UInt64 = load("mpv_render_context_update"),
              let render: @convention(c) (OpaquePointer?, UnsafeMutableRawPointer) -> Int32 = load("mpv_render_context_render")
        else { return nil }
        (self.create, self.initialize, self.setOption, self.setProperty, self.getProperty, self.getString, self.free, self.command) =
            (create, initialize, setOption, setProperty, getProperty, getString, free, command)
        (self.observe, self.waitEvent, self.setWakeup, self.errorString) = (observe, waitEvent, setWakeup, errorString)
        (self.renderCreate, self.renderSetUpdate, self.renderUpdate, self.render) = (renderCreate, renderSetUpdate, renderUpdate, render)
    }
}

private let openGL = dlopen("/System/Library/Frameworks/OpenGL.framework/OpenGL", RTLD_LAZY)
private let glProcAddress: @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>?) -> UnsafeMutableRawPointer? = { _, name in
    guard let name else { return nil }
    return dlsym(openGL, name)
}

// MARK: - Motor

/// Un único núcleo de mpv para toda la app. Se crea al primer uso y vive hasta que se cierra UmbraStream Player.
@MainActor
final class MpvEngine {
    static var available: Bool { Mpv.shared != nil }
    nonisolated fileprivate let api: Mpv
    nonisolated(unsafe) fileprivate let handle: Handle
    nonisolated(unsafe) fileprivate var render: OpaquePointer?
    var onProperty: ((String, Any?) -> Void)?
    var onEndFile: ((Int32, String) -> Void)?
    var onFileLoaded: (() -> Void)?
    var onMessage: (([String]) -> Void)?
    var onFrame: (() -> Void)?

    init?() {
        guard let api = Mpv.shared, let handle = api.create() else { return nil }
        self.api = api
        self.handle = handle
        let options: [(String, String)] = [
            ("vo", "libmpv"), ("hwdec", "videotoolbox"), ("keep-open", "yes"), ("idle", "yes"), ("config", "no"), ("terminal", "no"),
            ("input-default-bindings", "no"), ("input-vo-keyboard", "no"), ("osc", "no"), ("ytdl", "no"), ("load-scripts", "no"),
            ("sub-auto", "no"), ("audio-file-auto", "no"), ("cache", "yes"), ("demuxer-max-bytes", "150MiB"), ("demuxer-max-back-bytes", "50MiB"),
            ("network-timeout", "30"), ("user-agent", "NovaStreamPlayer/" + PlayerUpdater.currentVersion + " (libmpv)"),
            ("screenshot-directory", NSTemporaryDirectory()), ("sub-font-size", "46"), ("sub-border-size", "2.6")
        ]
        for (name, value) in options { _ = api.setOption(handle, name, value) }
        // Diagnóstico: NOVA_MPV_LOG=/ruta/mpv.log guarda el registro detallado de mpv.
        if let log = ProcessInfo.processInfo.environment["NOVA_MPV_LOG"], !log.isEmpty {
            _ = api.setOption(handle, "log-file", log)
            _ = api.setOption(handle, "msg-level", "all=v")
        }
        guard api.initialize(handle) >= 0 else { return nil }
        for (name, format) in [("time-pos", MpvFormat.double), ("duration", MpvFormat.double), ("pause", MpvFormat.flag),
                               ("paused-for-cache", MpvFormat.flag), ("seeking", MpvFormat.flag), ("eof-reached", MpvFormat.flag),
                               ("volume", MpvFormat.double), ("mute", MpvFormat.flag), ("hwdec-current", MpvFormat.string),
                               ("video-codec", MpvFormat.string), ("aid", MpvFormat.string), ("sid", MpvFormat.string),
                               ("demuxer-cache-time", MpvFormat.double)] {
            _ = api.observe(handle, 0, name, format)
        }
        api.setWakeup(handle, { context in
            guard let context else { return }
            let engine = Unmanaged<MpvEngine>.fromOpaque(context).takeUnretainedValue()
            DispatchQueue.main.async { MainActor.assumeIsolated { engine.drain() } }
        }, Unmanaged.passUnretained(self).toOpaque())
    }

    func command(_ arguments: [String]) {
        var pointers = arguments.map { UnsafePointer(strdup($0)) }
        pointers.append(nil)
        defer { pointers.forEach { free(UnsafeMutablePointer(mutating: $0)) } }
        _ = pointers.withUnsafeMutableBufferPointer { api.command(handle, $0.baseAddress!) }
    }

    func set(_ name: String, _ value: String) { _ = api.setProperty(handle, name, value) }

    func string(_ name: String) -> String? {
        guard let value = api.getString(handle, name) else { return nil }
        defer { api.free(value) }
        return String(cString: value)
    }

    func double(_ name: String) -> Double? {
        var value = 0.0
        return api.getProperty(handle, name, MpvFormat.double, &value) >= 0 ? value : nil
    }

    /// Lista de pistas que mpv devuelve como JSON cuando se pide como texto.
    func tracks() -> [[String: Any]] {
        guard let text = string("track-list"), let data = text.data(using: .utf8),
              let list = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return [] }
        return list
    }

    nonisolated fileprivate func createRender() {
        guard render == nil else { return }
        var initParams = MpvOpenGLInitParams(getProcAddress: glProcAddress, context: nil)
        let apiName = strdup("opengl")
        defer { free(apiName) }
        withUnsafeMutablePointer(to: &initParams) { initPointer in
            var params = [MpvRenderParam(type: MpvRender.apiType, data: UnsafeMutableRawPointer(apiName)),
                          MpvRenderParam(type: MpvRender.initParams, data: UnsafeMutableRawPointer(initPointer)),
                          MpvRenderParam(type: 0, data: nil)]
            var context: OpaquePointer?
            if params.withUnsafeMutableBufferPointer({ api.renderCreate(&context, handle, UnsafeMutableRawPointer($0.baseAddress!)) }) >= 0 { render = context }
        }
        api.renderSetUpdate(render, { context in
            guard let context else { return }
            let engine = Unmanaged<MpvEngine>.fromOpaque(context).takeUnretainedValue()
            DispatchQueue.main.async { MainActor.assumeIsolated { engine.onFrame?() } }
        }, Unmanaged.passUnretained(self).toOpaque())
    }

    nonisolated fileprivate func draw(fbo: Int32, width: Int32, height: Int32) {
        guard let render else { return }
        _ = api.renderUpdate(render)
        var target = MpvOpenGLFBO(fbo: fbo, width: width, height: height, internalFormat: 0)
        var flip: Int32 = 1
        withUnsafeMutablePointer(to: &target) { targetPointer in
            withUnsafeMutablePointer(to: &flip) { flipPointer in
                var params = [MpvRenderParam(type: MpvRender.fbo, data: UnsafeMutableRawPointer(targetPointer)),
                              MpvRenderParam(type: MpvRender.flipY, data: UnsafeMutableRawPointer(flipPointer)),
                              MpvRenderParam(type: 0, data: nil)]
                _ = params.withUnsafeMutableBufferPointer { api.render(render, UnsafeMutableRawPointer($0.baseAddress!)) }
            }
        }
    }

    private func drain() {
        while let event = api.waitEvent(handle, 0)?.assumingMemoryBound(to: MpvEvent.self).pointee, event.eventId != 0 {
            switch event.eventId {
            case MpvEventId.propertyChange:
                guard let property = event.data?.assumingMemoryBound(to: MpvEventProperty.self).pointee, let name = property.name else { continue }
                var value: Any?
                if let data = property.data {
                    switch property.format {
                    case MpvFormat.double: value = data.assumingMemoryBound(to: Double.self).pointee
                    case MpvFormat.flag: value = data.assumingMemoryBound(to: Int32.self).pointee != 0
                    case MpvFormat.string: value = data.assumingMemoryBound(to: UnsafePointer<CChar>?.self).pointee.map { String(cString: $0) }
                    default: value = nil
                    }
                }
                onProperty?(String(cString: name), value)
            case MpvEventId.endFile:
                guard let end = event.data?.assumingMemoryBound(to: MpvEventEndFile.self).pointee else { continue }
                onEndFile?(end.reason, api.errorString(end.error).map { String(cString: $0) } ?? "")
            case MpvEventId.fileLoaded: onFileLoaded?()
            case MpvEventId.clientMessage:
                guard let message = event.data?.assumingMemoryBound(to: MpvEventClientMessage.self).pointee, let args = message.args else { continue }
                onMessage?((0..<Int(message.count)).compactMap { args[$0].map { String(cString: $0) } })
            case MpvEventId.shutdown: return
            default: continue
            }
        }
    }
}

// MARK: - Capa de vídeo

/// mpv dibuja cada fotograma en esta capa OpenGL. Con VideoToolbox los fotogramas llegan como IOSurface sin pasar por la CPU.
final class MpvVideoLayer: CAOpenGLLayer {
    nonisolated(unsafe) private weak var engine: MpvEngine?

    init(engine: MpvEngine) {
        self.engine = engine
        super.init()
        isAsynchronous = false
        needsDisplayOnBoundsChange = true
        backgroundColor = NSColor.black.cgColor
    }

    override init(layer: Any) { super.init(layer: layer) }
    required init?(coder: NSCoder) { fatalError() }

    override func copyCGLPixelFormat(forDisplayMask mask: UInt32) -> CGLPixelFormatObj {
        let attributes: [CGLPixelFormatAttribute] = [
            kCGLPFAOpenGLProfile, CGLPixelFormatAttribute(UInt32(kCGLOGLPVersion_3_2_Core.rawValue)),
            kCGLPFADoubleBuffer, kCGLPFAAccelerated, kCGLPFAAllowOfflineRenderers, kCGLPFAColorSize, CGLPixelFormatAttribute(32),
            CGLPixelFormatAttribute(0)
        ]
        var format: CGLPixelFormatObj?
        var count: GLint = 0
        CGLChoosePixelFormat(attributes, &format, &count)
        return format ?? super.copyCGLPixelFormat(forDisplayMask: mask)
    }

    override func copyCGLContext(forPixelFormat format: CGLPixelFormatObj) -> CGLContextObj {
        let context = super.copyCGLContext(forPixelFormat: format)
        var swap: GLint = 1
        CGLSetParameter(context, kCGLCPSwapInterval, &swap)
        CGLSetCurrentContext(context)
        engine?.createRender()
        return context
    }

    override func canDraw(inCGLContext context: CGLContextObj, pixelFormat: CGLPixelFormatObj, forLayerTime time: CFTimeInterval,
                          displayTime: UnsafePointer<CVTimeStamp>?) -> Bool { true }

    override func draw(inCGLContext context: CGLContextObj, pixelFormat: CGLPixelFormatObj, forLayerTime time: CFTimeInterval,
                       displayTime: UnsafePointer<CVTimeStamp>?) {
        CGLSetCurrentContext(context)
        var fbo: GLint = 0
        glGetIntegerv(GLenum(GL_DRAW_FRAMEBUFFER_BINDING), &fbo)
        var viewport = [GLint](repeating: 0, count: 4)
        glGetIntegerv(GLenum(GL_VIEWPORT), &viewport)
        glClearColor(0, 0, 0, 1)
        glClear(GLbitfield(GL_COLOR_BUFFER_BIT))
        engine?.draw(fbo: fbo, width: viewport[2], height: viewport[3])
        glFlush()
    }
}

// MARK: - Petición desde la web

struct NativeTrack {
    let label: String
    let index: Int?
    let embedded: Int?
    let url: URL?
}

struct NativeRequest {
    let id: String
    let url: URL
    let title: String
    let subtitle: String?
    let start: Double
    let duration: Double?
    let audio: [NativeTrack]
    let selectedAudio: Int?
    let subtitles: [NativeTrack]
    let selectedSubtitle: Int
    let nextTitle: String?

    /// Solo acepta archivos y subtítulos del mismo servidor que muestra la app.
    init?(json: String, allowed: (URL) -> Bool) {
        guard let data = json.data(using: .utf8), let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let id = body["id"] as? String, id.range(of: "^[0-9a-f-]{36}$", options: .regularExpression) != nil,
              let text = body["url"] as? String, let url = URL(string: text), allowed(url), url.path.hasPrefix("/api/playback/"),
              let title = body["title"] as? String else { return nil }
        func tracks(_ key: String) -> [NativeTrack] {
            (body[key] as? [[String: Any]] ?? []).prefix(200).map { track in
                let link = (track["url"] as? String).flatMap(URL.init(string:)).flatMap { allowed($0) && $0.path.hasPrefix("/api/playback/") ? $0 : nil }
                return NativeTrack(label: String((track["label"] as? String ?? "Pista").prefix(120)), index: track["index"] as? Int,
                                   embedded: track["embedded"] as? Int, url: link)
            }
        }
        self.id = id
        self.url = url
        self.title = String(title.prefix(200))
        self.subtitle = (body["subtitle"] as? String).map { String($0.prefix(200)) }
        self.start = max(0, body["start"] as? Double ?? 0)
        self.duration = body["duration"] as? Double
        self.audio = tracks("audio")
        self.selectedAudio = body["selectedAudio"] as? Int
        self.subtitles = tracks("subtitles")
        self.selectedSubtitle = body["selectedSubtitle"] as? Int ?? -1
        self.nextTitle = (body["next"] as? [String: Any])?["title"] as? String
    }
}

// MARK: - Vista del reproductor

@MainActor
final class NativePlayerView: NSView {
    private let engine: MpvEngine
    private let video = NSView()
    private let top = NSVisualEffectView()
    private let bottom = NSVisualEffectView()
    private let titleLabel = NSTextField(labelWithString: "")
    private let subtitleLabel = NSTextField(labelWithString: "")
    private let badge = NSTextField(labelWithString: "")
    private let elapsed = NSTextField(labelWithString: "0:00")
    private let total = NSTextField(labelWithString: "0:00")
    private let timeline = NSSlider(value: 0, minValue: 0, maxValue: 1, target: nil, action: nil)
    private let volumeSlider = NSSlider(value: 100, minValue: 0, maxValue: 100, target: nil, action: nil)
    private let spinner = NSProgressIndicator()
    private let notice = NSTextField(labelWithString: "")
    private var playButton: NSButton!
    private var muteButton: NSButton!
    private var audioButton: NSButton!
    private var subtitleButton: NSButton!
    private var nextButton: NSButton!
    private var fullButton: NSButton!
    private var hideTimer: Timer?
    private var reportTimer: Timer?
    private var waitTimer: Timer?
    private var request: NativeRequest?
    private var position = 0.0
    private var length = 0.0
    private var paused = false
    private var ended = false
    private var loading = false
    private var scrubbing = false
    private var subtitleSelection = -1
    private var externalSubtitles: [Int: Int] = [:]
    private var lastInfo = ""

    /// Eventos para la web: progreso, fin, siguiente episodio, cierre y errores.
    var send: (([String: Any]) -> Void)?
    var toggleFullScreen: (() -> Void)?

    init?(player frame: NSRect) {
        guard let engine = MpvEngine() else { return nil }
        self.engine = engine
        super.init(frame: frame)
        wantsLayer = true
        layer?.backgroundColor = NSColor.black.cgColor
        build()
        engine.onProperty = { [weak self] name, value in self?.property(name, value) }
        engine.onEndFile = { [weak self] reason, error in self?.endFile(reason, error) }
        engine.onFileLoaded = { [weak self] in self?.fileLoaded() }
        engine.onFrame = { [weak self] in self?.video.layer?.setNeedsDisplay() }
        let saved = UserDefaults.standard.object(forKey: "NovaVolume") as? Double ?? 100
        engine.set("volume", String(saved))
    }

    required init?(coder: NSCoder) { fatalError() }

    override var acceptsFirstResponder: Bool { true }
    override var isFlipped: Bool { true }

    // MARK: Interfaz

    private func symbol(_ name: String, _ label: String, _ action: Selector) -> NSButton {
        let image = NSImage(systemSymbolName: name, accessibilityDescription: label) ?? NSImage()
        let button = NSButton(image: image, target: self, action: action)
        button.isBordered = false
        button.bezelStyle = .regularSquare
        button.contentTintColor = .white
        button.toolTip = label
        button.setAccessibilityLabel(label)
        button.symbolConfiguration = .init(pointSize: 17, weight: .semibold)
        button.translatesAutoresizingMaskIntoConstraints = false
        button.widthAnchor.constraint(equalToConstant: 34).isActive = true
        button.heightAnchor.constraint(equalToConstant: 30).isActive = true
        return button
    }

    private func build() {
        video.wantsLayer = true
        video.layer = MpvVideoLayer(engine: engine)
        video.layer?.contentsScale = NSScreen.main?.backingScaleFactor ?? 2
        video.frame = bounds
        video.autoresizingMask = [.width, .height]
        addSubview(video)

        for bar in [top, bottom] {
            bar.material = .hudWindow
            bar.blendingMode = .withinWindow
            bar.state = .active
            bar.appearance = NSAppearance(named: .darkAqua)
            bar.translatesAutoresizingMaskIntoConstraints = false
            addSubview(bar)
        }

        let back = symbol("chevron.left", "Volver a la ficha", #selector(close))
        titleLabel.font = .systemFont(ofSize: 15, weight: .semibold)
        subtitleLabel.font = .systemFont(ofSize: 12)
        badge.font = .monospacedSystemFont(ofSize: 11, weight: .medium)
        for label in [titleLabel, subtitleLabel, badge, elapsed, total, notice] {
            label.textColor = .white
            label.lineBreakMode = .byTruncatingTail
        }
        subtitleLabel.textColor = NSColor.white.withAlphaComponent(0.72)
        badge.textColor = NSColor.white.withAlphaComponent(0.6)
        let titles = NSStackView(views: [titleLabel, subtitleLabel])
        titles.orientation = .vertical
        titles.alignment = .leading
        titles.spacing = 1
        let header = NSStackView(views: [back, titles, NSView(), badge])
        header.spacing = 10
        header.translatesAutoresizingMaskIntoConstraints = false
        top.addSubview(header)

        elapsed.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        total.font = elapsed.font
        timeline.target = self
        timeline.action = #selector(scrub)
        timeline.isContinuous = true
        timeline.setAccessibilityLabel("Progreso")
        volumeSlider.target = self
        volumeSlider.action = #selector(volumeChanged)
        volumeSlider.controlSize = .small
        volumeSlider.setAccessibilityLabel("Volumen")
        volumeSlider.widthAnchor.constraint(equalToConstant: 90).isActive = true
        let line = NSStackView(views: [elapsed, timeline, total])
        line.spacing = 10

        playButton = symbol("pause.fill", "Pausar", #selector(togglePause))
        muteButton = symbol("speaker.wave.2.fill", "Silenciar", #selector(toggleMute))
        audioButton = symbol("waveform", "Pista de audio", #selector(audioMenu))
        subtitleButton = symbol("captions.bubble", "Subtítulos", #selector(subtitleMenu))
        nextButton = symbol("forward.end.fill", "Siguiente episodio", #selector(nextEpisode))
        fullButton = symbol("arrow.up.left.and.arrow.down.right", "Pantalla completa", #selector(fullScreen))
        let controls = NSStackView(views: [playButton, symbol("gobackward.10", "Retroceder 10 segundos", #selector(rewind)),
                                           symbol("goforward.10", "Avanzar 10 segundos", #selector(forward)), muteButton, volumeSlider, NSView(),
                                           audioButton, subtitleButton, nextButton, fullButton])
        controls.spacing = 8
        let stack = NSStackView(views: [line, controls])
        stack.orientation = .vertical
        stack.spacing = 6
        stack.translatesAutoresizingMaskIntoConstraints = false
        line.translatesAutoresizingMaskIntoConstraints = false
        controls.translatesAutoresizingMaskIntoConstraints = false
        bottom.addSubview(stack)

        spinner.style = .spinning
        spinner.controlSize = .large
        spinner.appearance = NSAppearance(named: .darkAqua)
        spinner.translatesAutoresizingMaskIntoConstraints = false
        notice.font = .systemFont(ofSize: 15, weight: .medium)
        notice.alignment = .center
        notice.translatesAutoresizingMaskIntoConstraints = false
        addSubview(spinner)
        addSubview(notice)

        NSLayoutConstraint.activate([
            top.leadingAnchor.constraint(equalTo: leadingAnchor), top.trailingAnchor.constraint(equalTo: trailingAnchor),
            top.topAnchor.constraint(equalTo: topAnchor), top.heightAnchor.constraint(equalToConstant: 64),
            header.leadingAnchor.constraint(equalTo: top.leadingAnchor, constant: 78), header.trailingAnchor.constraint(equalTo: top.trailingAnchor, constant: -18),
            header.bottomAnchor.constraint(equalTo: top.bottomAnchor, constant: -10),
            bottom.leadingAnchor.constraint(equalTo: leadingAnchor), bottom.trailingAnchor.constraint(equalTo: trailingAnchor),
            bottom.bottomAnchor.constraint(equalTo: bottomAnchor), bottom.heightAnchor.constraint(equalToConstant: 88),
            stack.leadingAnchor.constraint(equalTo: bottom.leadingAnchor, constant: 18), stack.trailingAnchor.constraint(equalTo: bottom.trailingAnchor, constant: -18),
            stack.centerYAnchor.constraint(equalTo: bottom.centerYAnchor),
            line.widthAnchor.constraint(equalTo: stack.widthAnchor), controls.widthAnchor.constraint(equalTo: stack.widthAnchor),
            spinner.centerXAnchor.constraint(equalTo: centerXAnchor), spinner.centerYAnchor.constraint(equalTo: centerYAnchor),
            notice.centerXAnchor.constraint(equalTo: centerXAnchor), notice.topAnchor.constraint(equalTo: spinner.bottomAnchor, constant: 14),
            notice.widthAnchor.constraint(lessThanOrEqualTo: widthAnchor, constant: -40)
        ])
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .activeInKeyWindow, .inVisibleRect], owner: self))
    }

    override func viewDidChangeBackingProperties() {
        super.viewDidChangeBackingProperties()
        video.layer?.contentsScale = window?.backingScaleFactor ?? 2
    }

    // MARK: Reproducción

    func play(_ request: NativeRequest, cookies: String) {
        self.request = request
        waitTimer?.invalidate()
        position = request.start
        length = request.duration ?? 0
        ended = false
        externalSubtitles = [:]
        lastInfo = ""
        subtitleSelection = request.selectedSubtitle
        titleLabel.stringValue = request.title
        subtitleLabel.stringValue = request.subtitle ?? ""
        subtitleLabel.isHidden = request.subtitle == nil
        nextButton.isHidden = request.nextTitle == nil
        nextButton.toolTip = request.nextTitle.map { "Siguiente episodio: " + $0 } ?? nil
        audioButton.isHidden = request.audio.count < 2
        subtitleButton.isHidden = request.subtitles.isEmpty
        badge.stringValue = ""
        setLoading(true, "")
        engine.set("http-header-fields", cookies.isEmpty ? "" : "Cookie: " + cookies)
        engine.set("start", String(format: "%.3f", request.start))
        engine.set("aid", "auto")
        engine.set("sid", "no")
        engine.set("pause", "no")
        // Los subtítulos externos los descarga mpv al abrir el archivo, sin bloquear la interfaz.
        engine.command(["change-list", "sub-files", "clr", ""])
        for track in request.subtitles { if let url = track.url { engine.command(["change-list", "sub-files", "append", url.absoluteString]) } }
        engine.command(["loadfile", request.url.absoluteString, "replace"])
        updateTime()
        showControls()
        reportTimer?.invalidate()
        reportTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.report("progress") }
        }
        window?.makeFirstResponder(self)
    }

    /// La web cambia de episodio: se mantiene la ventana esperando la siguiente petición.
    func wait() {
        engine.command(["stop"])
        reportTimer?.invalidate()
        setLoading(true, "Cargando el siguiente episodio…")
        waitTimer?.invalidate()
        waitTimer = Timer.scheduledTimer(withTimeInterval: 15, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.finish(sendClosed: true) }
        }
    }

    func stop() { finish(sendClosed: false) }

    private func finish(sendClosed: Bool) {
        if sendClosed { report("closed") }
        reportTimer?.invalidate()
        waitTimer?.invalidate()
        hideTimer?.invalidate()
        engine.command(["stop"])
        request = nil
        NSCursor.setHiddenUntilMouseMoves(false)
        if window?.styleMask.contains(.fullScreen) == true { toggleFullScreen?() }
        isHidden = true
    }

    private func report(_ type: String) {
        guard let request else { return }
        send?(["type": type, "id": request.id, "position": position, "duration": length, "paused": paused || ended])
    }

    private func setLoading(_ value: Bool, _ text: String) {
        loading = value
        notice.stringValue = text
        notice.isHidden = text.isEmpty
        spinner.isHidden = !value
        if value { spinner.startAnimation(nil) } else { spinner.stopAnimation(nil) }
    }

    private func fileLoaded() {
        guard let request else { return }
        let tracks = engine.tracks()
        if let wanted = request.selectedAudio,
           let track = tracks.first(where: { $0["type"] as? String == "audio" && $0["ff-index"] as? Int == wanted }), let id = track["id"] as? Int {
            engine.set("aid", String(id))
        }
        for (index, track) in request.subtitles.enumerated() {
            guard let url = track.url?.absoluteString,
                  let added = tracks.first(where: { $0["type"] as? String == "sub" && $0["external-filename"] as? String == url })?["id"] as? Int else { continue }
            externalSubtitles[index] = added
        }
        selectSubtitle(request.selectedSubtitle, notify: false)
        if let length = engine.double("duration"), length > 0 { self.length = length }
        setLoading(false, "")
    }

    private func endFile(_ reason: Int32, _ error: String) {
        // 4 = MPV_END_FILE_REASON_ERROR. La web vuelve a su reproductor desde el mismo punto.
        guard reason == 4, let request else { return }
        send?(["type": "error", "id": request.id, "position": position, "message": error.isEmpty ? "error desconocido" : error])
        finish(sendClosed: false)
    }

    private func property(_ name: String, _ value: Any?) {
        switch name {
        case "time-pos":
            guard let value = value as? Double else { return }
            position = value
            updateTime()
        case "duration":
            if let value = value as? Double, value > 0 { length = value; updateTime() }
        case "pause":
            paused = value as? Bool ?? false
            playButton.image = NSImage(systemSymbolName: paused ? "play.fill" : "pause.fill", accessibilityDescription: paused ? "Reproducir" : "Pausar")
            playButton.toolTip = paused ? "Reproducir" : "Pausar"
            if paused { showControls() }
            report("progress")
        case "paused-for-cache", "seeking":
            if request != nil, !loading || notice.isHidden { spinner.isHidden = !(value as? Bool ?? false); if !spinner.isHidden { spinner.startAnimation(nil) } }
        case "eof-reached":
            guard value as? Bool == true, request != nil, !ended else { return }
            ended = true
            showControls()
            report("ended")
        case "volume":
            guard let value = value as? Double else { return }
            volumeSlider.doubleValue = value
            UserDefaults.standard.set(value, forKey: "NovaVolume")
        case "mute":
            let muted = value as? Bool ?? false
            muteButton.image = NSImage(systemSymbolName: muted ? "speaker.slash.fill" : "speaker.wave.2.fill", accessibilityDescription: muted ? "Activar sonido" : "Silenciar")
        case "hwdec-current", "video-codec":
            let hwdec = engine.string("hwdec-current") ?? ""
            let codec = engine.string("video-codec") ?? ""
            badge.stringValue = hwdec.isEmpty || hwdec == "no" ? "mpv · CPU" : "mpv · " + (hwdec.hasPrefix("videotoolbox") ? "VideoToolbox" : hwdec)
            if let request, !hwdec.isEmpty, hwdec + codec != lastInfo {
                lastInfo = hwdec + codec
                send?(["type": "info", "id": request.id, "hwdec": hwdec, "codec": codec])
            }
        default: break
        }
    }

    private static func clock(_ value: Double) -> String {
        let seconds = Int(max(0, value.isFinite ? value : 0))
        return seconds >= 3600 ? String(format: "%d:%02d:%02d", seconds / 3600, seconds / 60 % 60, seconds % 60)
            : String(format: "%d:%02d", seconds / 60, seconds % 60)
    }

    private func updateTime() {
        elapsed.stringValue = Self.clock(position)
        total.stringValue = Self.clock(length)
        if !scrubbing {
            timeline.maxValue = max(length, 1)
            timeline.doubleValue = position
        }
    }

    // MARK: Acciones

    @objc private func togglePause() {
        if ended { ended = false; engine.command(["seek", "0", "absolute"]); engine.set("pause", "no"); return }
        engine.command(["cycle", "pause"])
    }
    @objc private func rewind() { seek(by: -10) }
    @objc private func forward() { seek(by: 10) }
    private func seek(by amount: Double) {
        ended = false
        engine.command(["seek", String(amount), "relative+exact"])
        showControls()
    }
    @objc private func scrub() {
        let releasing = NSEvent.pressedMouseButtons == 0
        scrubbing = !releasing
        ended = false
        position = timeline.doubleValue
        elapsed.stringValue = Self.clock(position)
        engine.command(["seek", String(timeline.doubleValue), releasing ? "absolute+exact" : "absolute+keyframes"])
        if releasing { report("progress") }
    }
    @objc private func toggleMute() { engine.command(["cycle", "mute"]) }
    @objc private func volumeChanged() {
        engine.set("volume", String(volumeSlider.doubleValue))
        engine.set("mute", "no")
    }
    @objc private func fullScreen() { toggleFullScreen?() }
    @objc private func close() { finish(sendClosed: true) }
    @objc private func nextEpisode() {
        report("next")
        wait()
    }

    @objc private func audioMenu() {
        guard let request else { return }
        let menu = NSMenu()
        let current = Int(engine.string("aid") ?? "")
        let tracks = engine.tracks().filter { $0["type"] as? String == "audio" }
        for track in request.audio {
            let item = NSMenuItem(title: track.label, action: #selector(pickAudio(_:)), keyEquivalent: "")
            item.target = self
            item.tag = track.index ?? -1
            let id = tracks.first(where: { $0["ff-index"] as? Int == track.index })?["id"] as? Int
            item.state = id != nil && id == current ? .on : .off
            menu.addItem(item)
        }
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: audioButton.bounds.height + 4), in: audioButton)
    }

    @objc private func pickAudio(_ item: NSMenuItem) {
        guard let id = engine.tracks().first(where: { $0["type"] as? String == "audio" && $0["ff-index"] as? Int == item.tag })?["id"] as? Int,
              let request else { return }
        engine.set("aid", String(id))
        send?(["type": "tracks", "id": request.id, "audio": item.tag, "subtitle": subtitleSelection])
    }

    @objc private func subtitleMenu() {
        guard let request else { return }
        let menu = NSMenu()
        let none = NSMenuItem(title: "Sin subtítulos", action: #selector(pickSubtitle(_:)), keyEquivalent: "")
        none.tag = -1
        menu.addItem(none)
        for (index, track) in request.subtitles.enumerated() {
            let item = NSMenuItem(title: track.label, action: #selector(pickSubtitle(_:)), keyEquivalent: "")
            item.tag = index
            menu.addItem(item)
        }
        for item in menu.items {
            item.target = self
            item.state = item.tag == subtitleSelection ? .on : .off
        }
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: subtitleButton.bounds.height + 4), in: subtitleButton)
    }

    @objc private func pickSubtitle(_ item: NSMenuItem) { selectSubtitle(item.tag, notify: true) }

    private func selectSubtitle(_ index: Int, notify: Bool) {
        guard let request else { return }
        subtitleSelection = index
        var id: Int?
        if index >= 0, index < request.subtitles.count {
            let track = request.subtitles[index]
            if let embedded = track.embedded {
                id = engine.tracks().first(where: { $0["type"] as? String == "sub" && $0["ff-index"] as? Int == embedded })?["id"] as? Int
            } else { id = externalSubtitles[index] }
        }
        engine.set("sid", id.map(String.init) ?? "no")
        if notify {
            let audio = Int(engine.string("aid") ?? "").flatMap { aid in engine.tracks().first(where: { $0["type"] as? String == "audio" && $0["id"] as? Int == aid })?["ff-index"] as? Int }
            send?(["type": "tracks", "id": request.id, "audio": audio ?? NSNull(), "subtitle": index])
        }
    }

    // MARK: Ratón y teclado

    private func showControls() {
        NSAnimationContext.runAnimationGroup { context in
            context.duration = 0.15
            top.animator().alphaValue = 1
            bottom.animator().alphaValue = 1
        }
        hideTimer?.invalidate()
        hideTimer = Timer.scheduledTimer(withTimeInterval: 3.2, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.hideControls() }
        }
    }

    private func hideControls() {
        guard !paused, !ended, !scrubbing, let window else { return }
        let point = convert(window.mouseLocationOutsideOfEventStream, from: nil)
        if top.frame.contains(point) || bottom.frame.contains(point) { showControls(); return }
        NSAnimationContext.runAnimationGroup { context in
            context.duration = 0.35
            top.animator().alphaValue = 0
            bottom.animator().alphaValue = 0
        }
        NSCursor.setHiddenUntilMouseMoves(true)
    }

    override func mouseMoved(with event: NSEvent) { showControls() }
    override func mouseDown(with event: NSEvent) {
        // La barra superior del reproductor también sirve para mover la ventana.
        if event.clickCount == 1, top.alphaValue > 0, top.frame.contains(convert(event.locationInWindow, from: nil)) {
            window?.performDrag(with: event)
            return
        }
        if event.clickCount == 2 { toggleFullScreen?() }
        window?.makeFirstResponder(self)
        showControls()
    }

    override func keyDown(with event: NSEvent) {
        guard request != nil else { return super.keyDown(with: event) }
        switch event.keyCode {
        case 49: togglePause()                       // espacio
        case 123: seek(by: -10)                      // ←
        case 124: seek(by: 10)                       // →
        case 126: engine.command(["add", "volume", "5"]); showControls()   // ↑
        case 125: engine.command(["add", "volume", "-5"]); showControls()  // ↓
        case 53:                                     // Esc
            if window?.styleMask.contains(.fullScreen) == true { toggleFullScreen?() } else { close() }
        default:
            switch event.charactersIgnoringModifiers?.lowercased() {
            case "f": toggleFullScreen?()
            case "m": toggleMute()
            case "k": togglePause()
            default: super.keyDown(with: event)
            }
        }
    }
}
