using System.Drawing.Drawing2D;
using System.Globalization;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace NovaStreamPlayer;

// Reproductor nativo de UmbraStream Player basado en libmpv.
// libmpv-2.dll va dentro del ejecutable; si falta, la app sigue funcionando y la web usa su reproductor.

internal static partial class Mpv
{
    private const string Library = "libmpv-2.dll";

    static Mpv()
    {
        // La LGPL permite sustituir la biblioteca: una libmpv-2.dll junto al ejecutable tiene preferencia sobre la incluida.
        NativeLibrary.SetDllImportResolver(typeof(Mpv).Assembly, (name, assembly, path) =>
        {
            if (name != Library) return IntPtr.Zero;
            var local = Path.Combine(Path.GetDirectoryName(Environment.ProcessPath) ?? AppContext.BaseDirectory, Library);
            return File.Exists(local) && NativeLibrary.TryLoad(local, out var handle) ? handle : IntPtr.Zero;
        });
    }

    public static bool Available
    {
        get
        {
            try { return ClientApiVersion() >= (2UL << 16); }
            catch (Exception error) when (error is DllNotFoundException or EntryPointNotFoundException or BadImageFormatException) { return false; }
        }
    }

    [LibraryImport(Library, EntryPoint = "mpv_client_api_version")] public static partial ulong ClientApiVersion();
    [LibraryImport(Library, EntryPoint = "mpv_create")] public static partial IntPtr Create();
    [LibraryImport(Library, EntryPoint = "mpv_initialize")] public static partial int Initialize(IntPtr handle);
    [LibraryImport(Library, EntryPoint = "mpv_set_option_string", StringMarshalling = StringMarshalling.Utf8)] public static partial int SetOption(IntPtr handle, string name, string value);
    [LibraryImport(Library, EntryPoint = "mpv_set_property_string", StringMarshalling = StringMarshalling.Utf8)] public static partial int SetProperty(IntPtr handle, string name, string value);
    [LibraryImport(Library, EntryPoint = "mpv_get_property_string", StringMarshalling = StringMarshalling.Utf8)] public static partial IntPtr GetPropertyString(IntPtr handle, string name);
    [LibraryImport(Library, EntryPoint = "mpv_get_property", StringMarshalling = StringMarshalling.Utf8)] public static partial int GetProperty(IntPtr handle, string name, int format, out double value);
    [LibraryImport(Library, EntryPoint = "mpv_free")] public static partial void Free(IntPtr data);
    [LibraryImport(Library, EntryPoint = "mpv_command")] public static partial int Command(IntPtr handle, IntPtr[] args);
    [LibraryImport(Library, EntryPoint = "mpv_observe_property", StringMarshalling = StringMarshalling.Utf8)] public static partial int Observe(IntPtr handle, ulong userdata, string name, int format);
    [LibraryImport(Library, EntryPoint = "mpv_wait_event")] public static partial IntPtr WaitEvent(IntPtr handle, double timeout);
    [LibraryImport(Library, EntryPoint = "mpv_set_wakeup_callback")] public static partial void SetWakeup(IntPtr handle, IntPtr callback, IntPtr context);
    [LibraryImport(Library, EntryPoint = "mpv_error_string")] public static partial IntPtr ErrorString(int error);

    public const int FormatString = 1, FormatFlag = 3, FormatDouble = 5;
    public const int EventShutdown = 1, EventEndFile = 7, EventFileLoaded = 8, EventClientMessage = 16, EventPropertyChange = 22;

    [StructLayout(LayoutKind.Sequential)] public struct Event { public int Id; public int Error; public ulong Userdata; public IntPtr Data; }
    [StructLayout(LayoutKind.Sequential)] public struct PropertyData { public IntPtr Name; public int Format; public IntPtr Data; }
    [StructLayout(LayoutKind.Sequential)] public struct EndFileData { public int Reason; public int Error; }
    [StructLayout(LayoutKind.Sequential)] public struct MessageData { public int Count; public IntPtr Args; }
}

/// Un único núcleo de mpv por ventana. Dibuja dentro del panel de vídeo con Direct3D 11 y decodifica con d3d11va.
internal sealed class MpvEngine
{
    private readonly IntPtr handle;
    private readonly Control owner;
    private readonly WakeupCallback wakeup;
    private int pending;
    public event Action<string, object?>? PropertyChanged;
    public event Action<int, string>? EndFile;
    public event Action? FileLoaded;
    public event Action<string[]>? Message;

    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate void WakeupCallback(IntPtr context);

    public MpvEngine(Control owner, IntPtr window)
    {
        this.owner = owner;
        handle = Mpv.Create();
        if (handle == IntPtr.Zero) throw new InvalidOperationException("No se pudo iniciar mpv.");
        var options = new (string, string)[] {
            ("wid", window.ToInt64().ToString(CultureInfo.InvariantCulture)), ("vo", "gpu-next"), ("gpu-api", "d3d11"), ("hwdec", "d3d11va,auto-safe"),
            ("keep-open", "yes"), ("idle", "yes"), ("force-window", "yes"), ("config", "no"), ("terminal", "no"), ("osc", "no"), ("ytdl", "no"),
            ("load-scripts", "no"), ("input-default-bindings", "no"), ("input-vo-keyboard", "yes"), ("input-cursor", "yes"), ("cursor-autohide", "1500"),
            ("sub-auto", "no"), ("audio-file-auto", "no"), ("cache", "yes"), ("demuxer-max-bytes", "150MiB"), ("demuxer-max-back-bytes", "50MiB"),
            ("network-timeout", "30"), ("user-agent", "NovaStreamPlayer/" + PlayerUpdater.CurrentVersion + " (libmpv)"),
            ("sub-font-size", "46"), ("sub-border-size", "2.6"), ("osd-font-size", "34"), ("background-color", "#000000")
        };
        foreach (var (name, value) in options) Mpv.SetOption(handle, name, value);
        // Diagnóstico: NOVA_MPV_LOG=C:\ruta\mpv.log guarda el registro detallado de mpv.
        if (Environment.GetEnvironmentVariable("NOVA_MPV_LOG") is { Length: > 0 } log)
        {
            Mpv.SetOption(handle, "log-file", log);
            Mpv.SetOption(handle, "msg-level", "all=v,ffmpeg=debug");
        }
        if (Mpv.Initialize(handle) < 0) throw new InvalidOperationException("No se pudo iniciar mpv.");
        foreach (var (name, format) in new[] { ("time-pos", Mpv.FormatDouble), ("duration", Mpv.FormatDouble), ("pause", Mpv.FormatFlag),
                     ("paused-for-cache", Mpv.FormatFlag), ("seeking", Mpv.FormatFlag), ("eof-reached", Mpv.FormatFlag), ("volume", Mpv.FormatDouble),
                     ("mute", Mpv.FormatFlag), ("hwdec-current", Mpv.FormatString), ("video-codec", Mpv.FormatString), ("fullscreen", Mpv.FormatFlag) })
            Mpv.Observe(handle, 0, name, format);
        // Las teclas y el ratón sobre el vídeo los recibe la ventana de mpv; se reenvían a la app como mensajes.
        foreach (var (key, action) in new[] { ("SPACE", "toggle"), ("k", "toggle"), ("LEFT", "rewind"), ("RIGHT", "forward"), ("UP", "louder"),
                     ("DOWN", "quieter"), ("m", "mute"), ("f", "fullscreen"), ("ESC", "escape"), ("MBTN_LEFT_DBL", "fullscreen"), ("MOUSE_MOVE", "mouse"),
                     ("MBTN_LEFT", "mouse"), ("WHEEL_UP", "louder"), ("WHEEL_DOWN", "quieter") })
            Command("keybind", key, "script-message nova " + action);
        wakeup = _ =>
        {
            if (Interlocked.Exchange(ref pending, 1) == 1) return;
            try { owner.BeginInvoke(Drain); } catch (InvalidOperationException) { }
        };
        Mpv.SetWakeup(handle, Marshal.GetFunctionPointerForDelegate(wakeup), IntPtr.Zero);
    }

    public void Command(params string[] args)
    {
        var pointers = new IntPtr[args.Length + 1];
        try
        {
            for (int i = 0; i < args.Length; i++) pointers[i] = Marshal.StringToCoTaskMemUTF8(args[i]);
            Mpv.Command(handle, pointers);
        }
        finally { foreach (var pointer in pointers) if (pointer != IntPtr.Zero) Marshal.FreeCoTaskMem(pointer); }
    }

    public void Set(string name, string value) => Mpv.SetProperty(handle, name, value);

    public string? Get(string name)
    {
        var value = Mpv.GetPropertyString(handle, name);
        if (value == IntPtr.Zero) return null;
        try { return Marshal.PtrToStringUTF8(value); } finally { Mpv.Free(value); }
    }

    public double? Number(string name) => Mpv.GetProperty(handle, name, Mpv.FormatDouble, out var value) >= 0 ? value : null;

    /// Lista de pistas que mpv devuelve como JSON cuando se pide como texto.
    public List<JsonObject> Tracks()
    {
        try { return JsonNode.Parse(Get("track-list") ?? "[]")?.AsArray().OfType<JsonObject>().ToList() ?? []; }
        catch (JsonException) { return []; }
    }

    private void Drain()
    {
        Interlocked.Exchange(ref pending, 0);
        while (true)
        {
            var pointer = Mpv.WaitEvent(handle, 0);
            var item = Marshal.PtrToStructure<Mpv.Event>(pointer);
            if (item.Id == 0 || item.Id == Mpv.EventShutdown) return;
            switch (item.Id)
            {
                case Mpv.EventPropertyChange:
                    var property = Marshal.PtrToStructure<Mpv.PropertyData>(item.Data);
                    object? value = null;
                    if (property.Data != IntPtr.Zero)
                        value = property.Format switch
                        {
                            Mpv.FormatDouble => Marshal.PtrToStructure<double>(property.Data),
                            Mpv.FormatFlag => Marshal.ReadInt32(property.Data) != 0,
                            Mpv.FormatString => Marshal.PtrToStringUTF8(Marshal.ReadIntPtr(property.Data)),
                            _ => null
                        };
                    PropertyChanged?.Invoke(Marshal.PtrToStringUTF8(property.Name) ?? "", value);
                    break;
                case Mpv.EventEndFile:
                    var end = Marshal.PtrToStructure<Mpv.EndFileData>(item.Data);
                    EndFile?.Invoke(end.Reason, Marshal.PtrToStringUTF8(Mpv.ErrorString(end.Error)) ?? "");
                    break;
                case Mpv.EventFileLoaded: FileLoaded?.Invoke(); break;
                case Mpv.EventClientMessage:
                    var message = Marshal.PtrToStructure<Mpv.MessageData>(item.Data);
                    var args = new string[message.Count];
                    for (int i = 0; i < message.Count; i++) args[i] = Marshal.PtrToStringUTF8(Marshal.ReadIntPtr(message.Args, i * IntPtr.Size)) ?? "";
                    Message?.Invoke(args);
                    break;
            }
        }
    }
}

internal sealed record NativeTrack(string Label, int? Index, int? Embedded, Uri? Url);

internal sealed record NativeRequest(string Id, Uri Url, string Title, string? Subtitle, double Start, double? Duration,
    List<NativeTrack> Audio, int? SelectedAudio, List<NativeTrack> Subtitles, int SelectedSubtitle, string? NextTitle)
{
    /// Solo acepta archivos y subtítulos del mismo servidor que muestra la app.
    public static NativeRequest? Parse(string json, Func<Uri, bool> allowed)
    {
        try
        {
            if (JsonNode.Parse(json) is not JsonObject body) return null;
            string? Text(JsonNode? node, int limit) => node is JsonValue value && value.TryGetValue<string>(out var text) ? text.Length > limit ? text[..limit] : text : null;
            int? Integer(JsonNode? node) => node is JsonValue value && value.TryGetValue<double>(out var number) && number % 1 == 0 && Math.Abs(number) < 1e6 ? (int)number : null;
            double? Real(JsonNode? node) => node is JsonValue value && value.TryGetValue<double>(out var number) && double.IsFinite(number) ? number : null;
            Uri? Link(JsonNode? node) => Uri.TryCreate(Text(node, 4000), UriKind.Absolute, out var uri) && allowed(uri) && uri.AbsolutePath.StartsWith("/api/playback/") ? uri : null;
            List<NativeTrack> Tracks(string key) => (body[key] as JsonArray ?? []).OfType<JsonObject>().Take(200)
                .Select(track => new NativeTrack(Text(track["label"], 120) ?? "Pista", Integer(track["index"]), Integer(track["embedded"]), Link(track["url"]))).ToList();
            var id = Text(body["id"], 36);
            var url = Link(body["url"]);
            var title = Text(body["title"], 200);
            if (id is null || !System.Text.RegularExpressions.Regex.IsMatch(id, "^[0-9a-f-]{36}$") || url is null || title is null) return null;
            return new NativeRequest(id, url, title, Text(body["subtitle"], 200), Math.Max(0, Real(body["start"]) ?? 0), Real(body["duration"]),
                Tracks("audio"), Integer(body["selectedAudio"]), Tracks("subtitles"), Integer(body["selectedSubtitle"]) ?? -1, Text((body["next"] as JsonObject)?["title"], 200));
        }
        catch (JsonException) { return null; }
    }
}

/// Barra deslizante dibujada a mano para el progreso y el volumen.
internal sealed class SlimSlider : Control
{
    private double value;
    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    public double Maximum { get; set; } = 1;
    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    public double Value { get => value; set { this.value = Math.Clamp(value, 0, Maximum); Invalidate(); } }
    public bool Dragging { get; private set; }
    public event Action<double, bool>? Changed;

    public SlimSlider()
    {
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
        Cursor = Cursors.Hand;
        Height = 22;
        TabStop = false;
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        var y = Height / 2f;
        var fraction = Maximum > 0 ? (float)(value / Maximum) : 0;
        var width = Width - 12f;
        using var track = new SolidBrush(Color.FromArgb(70, 255, 255, 255));
        using var fill = new SolidBrush(Color.FromArgb(196, 164, 251));
        g.FillRectangle(track, 6, y - 2, width, 4);
        g.FillRectangle(fill, 6, y - 2, width * fraction, 4);
        g.FillEllipse(Brushes.White, 6 + width * fraction - 6, y - 6, 12, 12);
    }

    private void Slide(int x, bool done)
    {
        Value = Math.Clamp((x - 6) / Math.Max(1.0, Width - 12.0), 0, 1) * Maximum;
        Changed?.Invoke(Value, done);
    }

    protected override void OnMouseDown(MouseEventArgs e) { Dragging = true; Capture = true; Slide(e.X, false); }
    protected override void OnMouseMove(MouseEventArgs e) { base.OnMouseMove(e); if (Dragging) Slide(e.X, false); }
    protected override void OnMouseUp(MouseEventArgs e) { if (!Dragging) return; Dragging = false; Capture = false; Slide(e.X, true); }
}

/// Vista del reproductor: barra superior con el título, vídeo de mpv y controles propios.
internal sealed class NativePlayerView : Panel
{
    private static readonly Color Bar = Color.FromArgb(18, 16, 20);
    private readonly Panel top = new() { Dock = DockStyle.Top, Height = 58, BackColor = Bar };
    private readonly Panel bottom = new() { Dock = DockStyle.Bottom, Height = 92, BackColor = Bar };
    private readonly Panel video = new() { Dock = DockStyle.Fill, BackColor = Color.Black };
    private readonly Label title = new() { AutoSize = true, ForeColor = Color.White, Font = new Font("Segoe UI Semibold", 11.5f), Location = new Point(58, 9) };
    private readonly Label subtitle = new() { AutoSize = true, ForeColor = Color.FromArgb(185, 185, 185), Font = new Font("Segoe UI", 9f), Location = new Point(59, 32) };
    private readonly Label badge = new() { AutoSize = true, ForeColor = Color.FromArgb(160, 160, 160), Font = new Font("Consolas", 9f), Anchor = AnchorStyles.Top | AnchorStyles.Right };
    private readonly Label elapsed = new() { AutoSize = false, Width = 70, Height = 22, ForeColor = Color.White, TextAlign = ContentAlignment.MiddleLeft, Font = new Font("Segoe UI", 9.5f) };
    private readonly Label total = new() { AutoSize = false, Width = 70, Height = 22, ForeColor = Color.White, TextAlign = ContentAlignment.MiddleRight, Font = new Font("Segoe UI", 9.5f) };
    private readonly SlimSlider timeline = new();
    private readonly SlimSlider volumeSlider = new() { Width = 100, Maximum = 100 };
    private readonly FlowLayoutPanel leftControls = new() { Dock = DockStyle.Left, AutoSize = true, WrapContents = false, BackColor = Bar };
    private readonly FlowLayoutPanel rightControls = new() { Dock = DockStyle.Right, AutoSize = true, WrapContents = false, FlowDirection = FlowDirection.LeftToRight, BackColor = Bar };
    private readonly System.Windows.Forms.Timer reportTimer = new() { Interval = 5000 };
    private readonly System.Windows.Forms.Timer hideTimer = new() { Interval = 3200 };
    private readonly System.Windows.Forms.Timer waitTimer = new() { Interval = 15000 };
    private readonly Font icons;
    private Button playButton = null!, muteButton = null!, audioButton = null!, subtitleButton = null!, nextButton = null!, fullButton = null!;
    private MpvEngine? engine;
    private NativeRequest? request;
    private double position, length;
    private bool paused, ended, loading;
    private int subtitleSelection = -1;
    private readonly Dictionary<int, int> externalSubtitles = [];
    private string lastInfo = "";
    private Point lastMouse;

    public event Action<Dictionary<string, object?>>? Send;
    public Func<bool>? IsFullScreen;
    public Action? ToggleFullScreen;

    public NativePlayerView()
    {
        Dock = DockStyle.Fill;
        BackColor = Color.Black;
        icons = new Font(FontFamily.Families.Any(family => family.Name == "Segoe Fluent Icons") ? "Segoe Fluent Icons" : "Segoe MDL2 Assets", 13f);
        Build();
        reportTimer.Tick += (_, _) => Report("progress");
        hideTimer.Tick += (_, _) => HideControls();
        waitTimer.Tick += (_, _) => Finish(true);
    }

    private Button Icon(string glyph, string label, Action action, bool text = false)
    {
        var button = new Button
        {
            Text = glyph, Font = text ? new Font("Segoe UI Semibold", 9f) : icons, ForeColor = Color.White, BackColor = Bar, FlatStyle = FlatStyle.Flat,
            Size = new Size(text ? 52 : 40, 36), Margin = new Padding(2, 0, 2, 0), TabStop = false, AccessibleName = label, Cursor = Cursors.Hand
        };
        button.FlatAppearance.BorderSize = 0;
        button.FlatAppearance.MouseOverBackColor = Color.FromArgb(47, 44, 52);
        button.Click += (_, _) => { action(); ShowControls(); };
        new ToolTip().SetToolTip(button, label);
        return button;
    }

    private void Build()
    {
        var back = Icon("\uE72B", "Volver a la ficha", () => Finish(true));
        back.Location = new Point(10, 11);
        top.Controls.AddRange([back, title, subtitle, badge]);
        top.Resize += (_, _) => badge.Location = new Point(top.Width - badge.Width - 18, 21);
        badge.SizeChanged += (_, _) => badge.Location = new Point(top.Width - badge.Width - 18, 21);

        var line = new Panel { Dock = DockStyle.Top, Height = 30, BackColor = Bar, Padding = new Padding(14, 6, 14, 0) };
        elapsed.Dock = DockStyle.Left;
        total.Dock = DockStyle.Right;
        timeline.Dock = DockStyle.Fill;
        line.Controls.AddRange([timeline, elapsed, total]);
        timeline.Changed += (value, done) =>
        {
            ended = false;
            position = value;
            elapsed.Text = Clock(value);
            engine?.Command("seek", value.ToString(CultureInfo.InvariantCulture), done ? "absolute+exact" : "absolute+keyframes");
            if (done) Report("progress");
            ShowControls();
        };
        volumeSlider.Margin = new Padding(4, 7, 8, 0);
        volumeSlider.Changed += (value, _) => { engine?.Set("volume", value.ToString(CultureInfo.InvariantCulture)); engine?.Set("mute", "no"); };

        playButton = Icon("\uE769", "Pausar", TogglePause);
        muteButton = Icon("\uE767", "Silenciar", () => engine?.Command("cycle", "mute"));
        audioButton = Icon("\uE8D6", "Pista de audio", AudioMenu);
        subtitleButton = Icon("\uE7F0", "Subtítulos", SubtitleMenu);
        nextButton = Icon("\uE893", "Siguiente episodio", NextEpisode);
        fullButton = Icon("\uE740", "Pantalla completa", () => ToggleFullScreen?.Invoke());
        leftControls.Controls.AddRange([playButton, Icon("−10", "Retroceder 10 segundos", () => Seek(-10), true),
            Icon("+10", "Avanzar 10 segundos", () => Seek(10), true), muteButton, volumeSlider]);
        rightControls.Controls.AddRange([audioButton, subtitleButton, nextButton, fullButton]);
        var row = new Panel { Dock = DockStyle.Fill, BackColor = Bar, Padding = new Padding(10, 6, 10, 8) };
        row.Controls.AddRange([leftControls, rightControls]);
        bottom.Controls.AddRange([row, line]);

        Controls.AddRange([video, bottom, top]);
        foreach (var control in new Control[] { top, bottom, line, row, leftControls, rightControls, timeline })
            control.MouseMove += (_, _) => ShowControls();
    }

    private static string Clock(double value)
    {
        var seconds = (int)Math.Max(0, double.IsFinite(value) ? value : 0);
        return seconds >= 3600 ? $"{seconds / 3600}:{seconds / 60 % 60:00}:{seconds % 60:00}" : $"{seconds / 60}:{seconds % 60:00}";
    }

    private MpvEngine? Engine()
    {
        if (engine is not null) return engine;
        try { engine = new MpvEngine(this, video.Handle); }
        catch (Exception error) when (error is InvalidOperationException or DllNotFoundException or EntryPointNotFoundException) { return null; }
        engine.PropertyChanged += OnProperty;
        engine.EndFile += OnEndFile;
        engine.FileLoaded += OnFileLoaded;
        engine.Message += OnMessage;
        var saved = Paths.ReadVolume();
        engine.Set("volume", saved.ToString(CultureInfo.InvariantCulture));
        return engine;
    }

    public bool Play(NativeRequest next, string cookies)
    {
        // La vista se muestra antes de crear mpv para que su ventana de vídeo nazca visible y encima de la web.
        Visible = true;
        BringToFront();
        if (Engine() is not { } mpv) { Visible = false; return false; }
        request = next;
        waitTimer.Stop();
        position = next.Start;
        length = next.Duration ?? 0;
        ended = false;
        externalSubtitles.Clear();
        lastInfo = "";
        subtitleSelection = next.SelectedSubtitle;
        title.Text = next.Title;
        subtitle.Text = next.Subtitle ?? "";
        badge.Text = "";
        nextButton.Visible = next.NextTitle is not null;
        audioButton.Visible = next.Audio.Count > 1;
        subtitleButton.Visible = next.Subtitles.Count > 0;
        SetLoading(true, "Cargando…");
        mpv.Set("http-header-fields", cookies.Length == 0 ? "" : "Cookie: " + cookies);
        mpv.Set("start", next.Start.ToString("0.000", CultureInfo.InvariantCulture));
        mpv.Set("aid", "auto");
        mpv.Set("sid", "no");
        mpv.Set("pause", "no");
        // Los subtítulos externos los descarga mpv al abrir el archivo, sin bloquear la interfaz.
        mpv.Command("change-list", "sub-files", "clr", "");
        foreach (var track in next.Subtitles) if (track.Url is { } url) mpv.Command("change-list", "sub-files", "append", url.AbsoluteUri);
        mpv.Command("loadfile", next.Url.AbsoluteUri, "replace");
        UpdateTime();
        ShowControls();
        reportTimer.Start();
        Focus();
        return true;
    }

    /// La web cambia de episodio: la vista se queda esperando la siguiente petición.
    public void Wait()
    {
        engine?.Command("stop");
        reportTimer.Stop();
        SetLoading(true, "Cargando el siguiente episodio…");
        waitTimer.Stop();
        waitTimer.Start();
    }

    public void Stop() => Finish(false);

    private void Finish(bool sendClosed)
    {
        if (sendClosed) Report("closed");
        reportTimer.Stop();
        waitTimer.Stop();
        hideTimer.Stop();
        engine?.Command("stop");
        request = null;
        if (IsFullScreen?.Invoke() == true) ToggleFullScreen?.Invoke();
        top.Visible = bottom.Visible = true;
        Visible = false;
    }

    private void Report(string type)
    {
        if (request is null) return;
        Send?.Invoke(new() { ["type"] = type, ["id"] = request.Id, ["position"] = position, ["duration"] = length, ["paused"] = paused || ended });
    }

    private void SetLoading(bool value, string text)
    {
        loading = value;
        if (engine is null) return;
        if (value) engine.Command("show-text", text, "600000");
        else engine.Command("show-text", "", "1");
    }

    private void OnFileLoaded()
    {
        if (request is null || engine is null) return;
        var tracks = engine.Tracks();
        if (request.SelectedAudio is { } wanted && tracks.FirstOrDefault(track => Kind(track) == "audio" && FfIndex(track) == wanted) is { } audio)
            engine.Set("aid", audio["id"]!.ToString());
        for (int index = 0; index < request.Subtitles.Count; index++)
        {
            var url = request.Subtitles[index].Url?.AbsoluteUri;
            if (url is null) continue;
            var added = tracks.FirstOrDefault(track => Kind(track) == "sub" && track["external-filename"]?.ToString() == url);
            if (added?["id"] is { } id) externalSubtitles[index] = id.GetValue<int>();
        }
        SelectSubtitle(request.SelectedSubtitle, false);
        if (engine.Number("duration") is > 0 and var duration) length = duration;
        SetLoading(false, "");
    }

    private static string? Kind(JsonObject track) => track["type"]?.ToString();
    private static int? FfIndex(JsonObject track) => track["ff-index"] is JsonValue value && value.TryGetValue<int>(out var number) ? number : null;
    private static int? TrackId(JsonObject track) => track["id"] is JsonValue value && value.TryGetValue<int>(out var number) ? number : null;

    private void OnEndFile(int reason, string error)
    {
        // 4 = MPV_END_FILE_REASON_ERROR. La web vuelve a su reproductor desde el mismo punto.
        if (reason != 4 || request is null) return;
        Send?.Invoke(new() { ["type"] = "error", ["id"] = request.Id, ["position"] = position, ["message"] = error.Length == 0 ? "error desconocido" : error });
        Finish(false);
    }

    private void OnProperty(string name, object? value)
    {
        switch (name)
        {
            case "time-pos" when value is double time: position = time; UpdateTime(); break;
            case "duration" when value is double duration && duration > 0: length = duration; UpdateTime(); break;
            case "pause":
                paused = value as bool? ?? false;
                playButton.Text = paused ? "\uE768" : "\uE769";
                playButton.AccessibleName = paused ? "Reproducir" : "Pausar";
                if (paused) ShowControls();
                Report("progress");
                break;
            case "eof-reached" when value as bool? == true && request is not null && !ended:
                ended = true;
                ShowControls();
                Report("ended");
                break;
            case "volume" when value is double volume:
                if (!volumeSlider.Dragging) volumeSlider.Value = volume;
                Paths.SaveVolume(volume);
                break;
            case "mute": muteButton.Text = value as bool? == true ? "\uE74F" : "\uE767"; break;
            case "hwdec-current" or "video-codec":
                var hwdec = engine?.Get("hwdec-current") ?? "";
                var codec = engine?.Get("video-codec") ?? "";
                badge.Text = hwdec.Length == 0 || hwdec == "no" ? "mpv · CPU" : "mpv · " + hwdec;
                if (request is not null && hwdec.Length > 0 && hwdec + codec != lastInfo)
                {
                    lastInfo = hwdec + codec;
                    Send?.Invoke(new() { ["type"] = "info", ["id"] = request.Id, ["hwdec"] = hwdec, ["codec"] = codec });
                }
                break;
        }
    }

    private void OnMessage(string[] args)
    {
        if (args.Length < 2 || args[0] != "nova" || request is null) return;
        Action(args[1]);
    }

    private void Action(string action)
    {
        switch (action)
        {
            case "toggle": TogglePause(); break;
            case "rewind": Seek(-10); break;
            case "forward": Seek(10); break;
            case "louder": engine?.Command("add", "volume", "5"); ShowControls(); break;
            case "quieter": engine?.Command("add", "volume", "-5"); ShowControls(); break;
            case "mute": engine?.Command("cycle", "mute"); break;
            case "fullscreen": ToggleFullScreen?.Invoke(); break;
            case "escape": if (IsFullScreen?.Invoke() == true) ToggleFullScreen?.Invoke(); else Finish(true); break;
            case "mouse":
                if (Cursor.Position != lastMouse) { lastMouse = Cursor.Position; ShowControls(); }
                break;
        }
    }

    /// Teclas cuando el foco está en los controles de la app y no en el vídeo.
    protected override bool ProcessCmdKey(ref Message message, Keys keys)
    {
        if (request is null) return base.ProcessCmdKey(ref message, keys);
        var action = keys switch
        {
            Keys.Space or Keys.K => "toggle", Keys.Left => "rewind", Keys.Right => "forward", Keys.Up => "louder", Keys.Down => "quieter",
            Keys.M => "mute", Keys.F => "fullscreen", Keys.Escape => "escape", _ => null
        };
        if (action is null) return base.ProcessCmdKey(ref message, keys);
        Action(action);
        return true;
    }

    private void UpdateTime()
    {
        elapsed.Text = Clock(position);
        total.Text = Clock(length);
        if (timeline.Dragging) return;
        timeline.Maximum = Math.Max(length, 1);
        timeline.Value = position;
    }

    private void TogglePause()
    {
        if (engine is null) return;
        if (ended) { ended = false; engine.Command("seek", "0", "absolute"); engine.Set("pause", "no"); return; }
        engine.Command("cycle", "pause");
    }

    private void Seek(double amount)
    {
        ended = false;
        engine?.Command("seek", amount.ToString(CultureInfo.InvariantCulture), "relative+exact");
        ShowControls();
    }

    private void NextEpisode()
    {
        Report("next");
        Wait();
    }

    private void AudioMenu()
    {
        if (request is null || engine is null) return;
        var menu = new ContextMenuStrip { ShowCheckMargin = true, ShowImageMargin = false };
        var current = engine.Get("aid");
        var tracks = engine.Tracks().Where(track => Kind(track) == "audio").ToList();
        foreach (var track in request.Audio)
        {
            var id = tracks.FirstOrDefault(item => FfIndex(item) == track.Index) is { } found ? TrackId(found) : null;
            var item = new ToolStripMenuItem(track.Label) { Checked = id is not null && id.ToString() == current };
            item.Click += (_, _) =>
            {
                if (id is null) return;
                engine.Set("aid", id.Value.ToString(CultureInfo.InvariantCulture));
                Send?.Invoke(new() { ["type"] = "tracks", ["id"] = request.Id, ["audio"] = track.Index, ["subtitle"] = subtitleSelection });
            };
            menu.Items.Add(item);
        }
        menu.Show(audioButton, new Point(0, 0), ToolStripDropDownDirection.AboveRight);
    }

    private void SubtitleMenu()
    {
        if (request is null) return;
        var menu = new ContextMenuStrip { ShowCheckMargin = true, ShowImageMargin = false };
        for (int index = -1; index < request.Subtitles.Count; index++)
        {
            var choice = index;
            var item = new ToolStripMenuItem(index < 0 ? "Sin subtítulos" : request.Subtitles[index].Label) { Checked = index == subtitleSelection };
            item.Click += (_, _) => SelectSubtitle(choice, true);
            menu.Items.Add(item);
        }
        menu.Show(subtitleButton, new Point(0, 0), ToolStripDropDownDirection.AboveRight);
    }

    private void SelectSubtitle(int index, bool notify)
    {
        if (request is null || engine is null) return;
        subtitleSelection = index;
        int? id = null;
        if (index >= 0 && index < request.Subtitles.Count)
        {
            var track = request.Subtitles[index];
            if (track.Embedded is { } embedded) id = engine.Tracks().FirstOrDefault(item => Kind(item) == "sub" && FfIndex(item) == embedded) is { } found ? TrackId(found) : null;
            else if (externalSubtitles.TryGetValue(index, out var external)) id = external;
        }
        engine.Set("sid", id?.ToString(CultureInfo.InvariantCulture) ?? "no");
        if (!notify) return;
        var aid = engine.Get("aid");
        var audio = engine.Tracks().FirstOrDefault(item => Kind(item) == "audio" && TrackId(item)?.ToString(CultureInfo.InvariantCulture) == aid) is { } selected ? FfIndex(selected) : null;
        Send?.Invoke(new() { ["type"] = "tracks", ["id"] = request.Id, ["audio"] = audio, ["subtitle"] = index });
    }

    // En pantalla completa los controles se ocultan tras unos segundos sin mover el ratón.
    private void ShowControls()
    {
        if (!top.Visible) { top.Visible = true; bottom.Visible = true; }
        hideTimer.Stop();
        hideTimer.Start();
    }

    private void HideControls()
    {
        hideTimer.Stop();
        if (paused || ended || loading || timeline.Dragging || IsFullScreen?.Invoke() != true) return;
        var point = PointToClient(Cursor.Position);
        if (top.Bounds.Contains(point) || bottom.Bounds.Contains(point)) { hideTimer.Start(); return; }
        top.Visible = false;
        bottom.Visible = false;
    }

    public void FullScreenChanged(bool full)
    {
        fullButton.Text = full ? "\uE73F" : "\uE740";
        fullButton.AccessibleName = full ? "Salir de pantalla completa" : "Pantalla completa";
        ShowControls();
    }

    public static string Licenses()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("TERCEROS.txt");
        if (stream is null) return "";
        using var reader = new StreamReader(stream, Encoding.UTF8);
        return reader.ReadToEnd();
    }
}
