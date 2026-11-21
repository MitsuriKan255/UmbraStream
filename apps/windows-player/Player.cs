using System.Diagnostics;
using System.IO.Compression;
using System.Net.Http.Json;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace NovaStreamPlayer;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        Rebrand.Migrate("Player");
        PlayerUpdater.CleanPrevious();
        UrlScheme.Register();
        Uri? requested = args.Select(UrlScheme.ServerFrom).FirstOrDefault(uri => uri is not null);
        try { Application.Run(new PlayerWindow(requested)); }
        catch (Exception error) { MessageBox.Show(error.Message, "UmbraStream Player", MessageBoxButtons.OK, MessageBoxIcon.Error); }
    }
}

internal static class Paths
{
    public static readonly string State = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "NovaStream Player");
    public static string Settings => Path.Combine(State, "settings.json");
    public static string Notified => Path.Combine(State, "update-notified.txt");
    private static string Volume => Path.Combine(State, "volume.txt");

    public static double ReadVolume()
    {
        try { return double.TryParse(File.ReadAllText(Volume), System.Globalization.CultureInfo.InvariantCulture, out var value) ? Math.Clamp(value, 0, 100) : 100; }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { return 100; }
    }

    public static void SaveVolume(double value)
    {
        try { File.WriteAllText(Volume, value.ToString(System.Globalization.CultureInfo.InvariantCulture)); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }
}

internal sealed record SavedServer(string Url, string Name);

/// Server es el último servidor usado; Servers, los servidores a los que se ha conectado la app, del más reciente al más antiguo.
internal sealed record PlayerSettings(string? Server = null, List<SavedServer>? Servers = null);

// novastream-player://connect?server=http://127.0.0.1:4330/ lo usa UmbraStream Server para abrir el reproductor.
internal static class UrlScheme
{
    public static void Register()
    {
        try
        {
            using var key = Registry.CurrentUser.CreateSubKey(@"Software\Classes\novastream-player");
            key.SetValue("", "URL:UmbraStream Player");
            key.SetValue("URL Protocol", "");
            using var icon = key.CreateSubKey("DefaultIcon");
            icon.SetValue("", "\"" + Environment.ProcessPath + "\",0");
            using var command = key.CreateSubKey(@"shell\open\command");
            command.SetValue("", "\"" + Environment.ProcessPath + "\" \"%1\"");
        }
        catch (Exception error) when (error is UnauthorizedAccessException or IOException) { }
    }

    public static Uri? ServerFrom(string argument)
    {
        if (!Uri.TryCreate(argument, UriKind.Absolute, out var link) || link.Scheme != "novastream-player") return null;
        var server = System.Web.HttpUtility.ParseQueryString(link.Query)["server"];
        return server is null ? null : ServerAddress.Candidates(server).FirstOrDefault();
    }
}

internal static class ServerAddress
{
    /// Acepta «192.168.1.20», «192.168.1.20:4330» o una URL completa. Sin puerto prueba los de UmbraStream.
    public static List<Uri> Candidates(string text)
    {
        var value = text.Trim();
        if (value.Length == 0) return [];
        if (!value.Contains("://")) value = "http://" + value;
        if (!Uri.TryCreate(value, UriKind.Absolute, out var parsed) || parsed.Scheme is not ("http" or "https") || parsed.Host.Length == 0) return [];
        bool explicitPort = Regex.IsMatch(value, @"^[a-z]+://(\[[^\]]+\]|[^/:]+):\d+", RegexOptions.IgnoreCase);
        if (explicitPort) return [new UriBuilder(parsed.Scheme, parsed.Host, parsed.Port, "/").Uri];
        int?[] ports = parsed.Scheme == "https" ? [null, 4330, 4328] : [4330, 4328, null];
        return ports.Select(port => new UriBuilder(parsed.Scheme, parsed.Host, port ?? -1, "/").Uri).ToList();
    }

    public static async Task<(Uri Url, string? Name)> Check(string text)
    {
        var options = Candidates(text);
        if (options.Count == 0) throw new InvalidOperationException("Escribe una dirección válida, por ejemplo 192.168.1.20:4330.");
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(4) };
        int? lastStatus = null;
        foreach (var server in options)
        {
            try
            {
                using var response = await http.GetAsync(new Uri(server, "api/health"));
                lastStatus = (int)response.StatusCode;
                if (!response.IsSuccessStatusCode) continue;
                var body = await response.Content.ReadFromJsonAsync<JsonObject>();
                if (body?["service"]?.GetValue<string>() == "novastream")
                    return (server, body["name"] is JsonValue name && name.TryGetValue<string>(out var label) ? label.Length > 80 ? label[..80] : label : null);
            }
            catch (Exception error) when (error is HttpRequestException or TaskCanceledException or JsonException or InvalidOperationException) { }
        }
        if (lastStatus == 403) throw new InvalidOperationException("El servidor rechazó la conexión. Activa «Acceso desde la red local» en Administración → General.");
        if (lastStatus is not null) throw new InvalidOperationException("En esa dirección responde algo que no es un servidor de UmbraStream.");
        throw new InvalidOperationException("No se pudo conectar. Comprueba la dirección y que el servidor esté encendido y en la misma red.");
    }
}

internal sealed class PlayerWindow : Form
{
    private readonly WebView2 web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.Black };
    private readonly WindowMenu menu = new();
    private readonly System.Windows.Forms.Timer updateTimer = new() { Interval = 30_000 };
    private readonly PlayerUpdater updater = new();
    private CoreWebView2Environment? environment;
    private Uri? server;
    private Uri? requested;
    private (string Address, string Error)? pendingConnect;
    private FormWindowState windowState;
    private FormBorderStyle borderStyle;
    private NativePlayerView? nativePlayer;
    private readonly bool mpvAvailable = Mpv.Available;

    // «Cambiar servidor» en el menú de la cuenta de la web: vuelve a la pantalla de conexión sin cerrar la sesión.
    private const string AppBridge = """
        (() => {
          if (window.novaApp || !window.chrome?.webview || location.protocol === 'data:' || location.protocol === 'about:') return;
          window.novaApp = Object.freeze({ changeServer: () => window.chrome.webview.postMessage({ novaApp: 'changeServer' }) });
        })();
        """;

    // La web del servidor usa este puente para abrir los vídeos en mpv. Sin libmpv no se anuncia y la web usa su reproductor.
    private const string PlayerBridge = """
        (() => {
          if (window.novaNative || !window.chrome?.webview || location.protocol === 'data:' || location.protocol === 'about:') return;
          const post = message => window.chrome.webview.postMessage({ novaNative: message });
          window.novaNative = Object.freeze({ version: 1, engine: 'mpv', platform: 'Windows',
            play: request => post({ type: 'play', request: JSON.stringify(request) }), stop: keep => post({ type: 'stop', keep: Boolean(keep) }) });
        })();
        """;

    public PlayerWindow(Uri? requested)
    {
        this.requested = requested;
        Text = "UmbraStream Player";
        BackColor = Color.Black;
        ClientSize = new Size(1280, 800);
        MinimumSize = new Size(720, 480);
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (ArgumentException) { }
        BuildMenu();
        Controls.Add(web);
        Load += async (_, _) => await Start();
    }

    // Sin la barra de menú gris: la barra de título se pinta oscura como la web y las opciones están en el menú
    // de la ventana (clic derecho en la barra de título, clic en el icono o Alt+Espacio), con los atajos de siempre.
    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        NativeWindowStyle.Dark(Handle);
        menu.Attach(Handle);
    }

    protected override void WndProc(ref Message message)
    {
        if (message.Msg == NativeWindowStyle.SystemCommand && menu.Run((int)(message.WParam.ToInt64() & 0xFFF0))) return;
        base.WndProc(ref message);
    }

    protected override bool ProcessCmdKey(ref Message message, Keys keys) => menu.Shortcut(keys) || base.ProcessCmdKey(ref message, keys);

    private void BuildMenu()
    {
        menu.Add("Cambiar de servidor…", Keys.Control | Keys.Shift | Keys.K, () => ShowConnect());
        menu.Separator();
        menu.Add("Recargar", Keys.F5, Reload);
        menu.Add("Atrás", Keys.Alt | Keys.Left, () => { if (web.CanGoBack) web.GoBack(); });
        menu.Add("Adelante", Keys.Alt | Keys.Right, () => { if (web.CanGoForward) web.GoForward(); });
        menu.Add("Tamaño real", Keys.Control | Keys.D0, () => web.ZoomFactor = 1);
        menu.Add("Ampliar", Keys.Control | Keys.Oemplus, () => web.ZoomFactor = Math.Min(web.ZoomFactor + 0.1, 2));
        menu.Add("Reducir", Keys.Control | Keys.OemMinus, () => web.ZoomFactor = Math.Max(web.ZoomFactor - 0.1, 0.6));
        menu.Add("Pantalla completa", Keys.F11, () => SetFullScreen(FormBorderStyle != FormBorderStyle.None));
        menu.Separator();
        updateItem = menu.Add("Buscar actualizaciones…", Keys.None, async () => await CheckForUpdates());
        menu.Add("Licencias de terceros", Keys.None, ShowLicenses);
        menu.Add("Acerca de UmbraStream Player", Keys.None, () => MessageBox.Show(this, "UmbraStream Player " + PlayerUpdater.CurrentVersion, "UmbraStream Player"));
    }

    private WindowMenu.Item updateItem = null!;

    private async Task Start()
    {
        Directory.CreateDirectory(Paths.State);
        try
        {
            environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Paths.State, "WebView2"));
            await web.EnsureCoreWebView2Async(environment);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            if (MessageBox.Show("UmbraStream Player necesita Microsoft Edge WebView2, que viene con Windows 11. ¿Quieres abrir la página de descarga?",
                    "UmbraStream Player", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) == DialogResult.Yes)
                Open(new Uri("https://developer.microsoft.com/microsoft-edge/webview2/"));
            Close();
            return;
        }
        var core = web.CoreWebView2;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.UserAgent += " NovaStreamPlayer/" + PlayerUpdater.CurrentVersion;
        await core.AddScriptToExecuteOnDocumentCreatedAsync(AppBridge);
        if (mpvAvailable) await core.AddScriptToExecuteOnDocumentCreatedAsync(PlayerBridge);
        core.WebMessageReceived += async (_, e) => await OnWebMessage(e);
        core.NavigationStarting += OnNavigationStarting;
        core.NavigationCompleted += OnNavigationCompleted;
        core.NewWindowRequested += OnNewWindowRequested;
        core.ContainsFullScreenElementChanged += (_, _) => { if (nativePlayer?.Visible != true) SetFullScreen(core.ContainsFullScreenElement); };
        core.DocumentTitleChanged += (_, _) => Text = server is null ? "UmbraStream Player" : "UmbraStream · " + server.Host;

        var saved = ReadSettings().Server;
        var target = requested ?? (saved is null ? null : ServerAddress.Candidates(saved).FirstOrDefault());
        if (target is null) ShowConnect(); else OpenServer(target);

        updateTimer.Tick += async (_, _) =>
        {
            updateTimer.Interval = 24 * 60 * 60 * 1000;
            await CheckInBackground();
        };
        updateTimer.Start();
    }

    private static PlayerSettings ReadSettings()
    {
        try { return JsonSerializer.Deserialize<PlayerSettings>(File.ReadAllText(Paths.Settings)) ?? new(); }
        catch (Exception error) when (error is IOException or JsonException or UnauthorizedAccessException) { return new(); }
    }

    private static void WriteSettings(PlayerSettings settings)
    {
        try { File.WriteAllText(Paths.Settings, JsonSerializer.Serialize(settings)); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }

    private static void Remember(Uri target, string? name)
    {
        var settings = ReadSettings();
        var list = settings.Servers ?? [];
        var previous = list.FirstOrDefault(item => item.Url == target.AbsoluteUri)?.Name;
        list = [new SavedServer(target.AbsoluteUri, name ?? previous ?? "UmbraStream"), .. list.Where(item => item.Url != target.AbsoluteUri).Take(19)];
        WriteSettings(settings with { Server = target.AbsoluteUri, Servers = list });
    }

    private static void Forget(string url)
    {
        var settings = ReadSettings();
        WriteSettings(settings with { Servers = (settings.Servers ?? []).Where(item => item.Url != url).ToList(), Server = settings.Server == url ? null : settings.Server });
    }

    private void OpenServer(Uri target, string? name = null)
    {
        server = target;
        Remember(target, name);
        if (name is null)
            // Servidores guardados antes de que existiera la lista: se pregunta el nombre en segundo plano.
            _ = Task.Run(async () =>
            {
                try { var found = await ServerAddress.Check(target.AbsoluteUri); if (found.Url == target) BeginInvoke(() => { if (server == target) Remember(target, found.Name); }); }
                catch (Exception error) when (error is InvalidOperationException or HttpRequestException) { }
            });
        Text = "UmbraStream · " + target.Host;
        web.CoreWebView2.Navigate(target.AbsoluteUri);
    }

    private void ShowConnect(string error = "")
    {
        server = null;
        nativePlayer?.Stop();
        Text = "UmbraStream Player";
        var saved = ReadSettings().Server;
        var address = saved is not null && Uri.TryCreate(saved, UriKind.Absolute, out var uri) ? uri.Authority : "";
        pendingConnect = (address, error);
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("connect.html")!;
        using var reader = new StreamReader(stream);
        web.CoreWebView2.NavigateToString(reader.ReadToEnd());
    }

    private async Task OnWebMessage(CoreWebView2WebMessageReceivedEventArgs e)
    {
        JsonObject? body = null;
        try { body = JsonNode.Parse(e.WebMessageAsJson) as JsonObject; } catch (JsonException) { }
        if (body is null) { await Connect(e.TryGetWebMessageAsString()); return; }
        if (!Uri.TryCreate(e.Source, UriKind.Absolute, out var source) || !SameServer(source)) return;
        if (body["novaApp"]?.ToString() == "changeServer") { nativePlayer?.Stop(); ShowConnect(); return; }
        if (body["novaNative"] is JsonObject message && mpvAvailable) await NativeMessage(message);
    }

    private async Task NativeMessage(JsonObject message)
    {
        var type = message["type"]?.ToString();
        if (type == "stop")
        {
            if (message["keep"] is JsonValue keep && keep.TryGetValue<bool>(out var wait) && wait) nativePlayer?.Wait(); else nativePlayer?.Stop();
            return;
        }
        if (type != "play" || message["request"]?.ToString() is not { } json || NativeRequest.Parse(json, SameServer) is not { } request) return;
        // mpv descarga el archivo directamente del servidor con la sesión de la web.
        var cookies = await web.CoreWebView2.CookieManager.GetCookiesAsync(request.Url.AbsoluteUri);
        var header = string.Join("; ", cookies.Where(cookie => !cookie.Value.Contains(',')).Select(cookie => cookie.Name + "=" + cookie.Value));
        if (NativeView() is { } player && !player.Play(request, header))
            await Dispatch(new() { ["type"] = "error", ["id"] = request.Id, ["position"] = request.Start, ["message"] = "mpv no está disponible" });
    }

    private NativePlayerView? NativeView()
    {
        if (nativePlayer is not null) return nativePlayer;
        nativePlayer = new NativePlayerView { Visible = false };
        nativePlayer.Send += async data => await Dispatch(data);
        nativePlayer.IsFullScreen = () => FormBorderStyle == FormBorderStyle.None;
        nativePlayer.ToggleFullScreen = () => SetFullScreen(FormBorderStyle != FormBorderStyle.None);
        Controls.Add(nativePlayer);
        nativePlayer.BringToFront();
        return nativePlayer;
    }

    private async Task Dispatch(Dictionary<string, object?> data)
    {
        if (web.CoreWebView2 is null) return;
        await web.CoreWebView2.ExecuteScriptAsync("window.dispatchEvent(new CustomEvent('nova-native', { detail: " + JsonSerializer.Serialize(data) + " }))");
    }

    private void ShowLicenses()
    {
        var form = new Form { Text = "Licencias de terceros", ClientSize = new Size(760, 560), StartPosition = FormStartPosition.CenterParent, Icon = Icon };
        form.Controls.Add(new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Dock = DockStyle.Fill,
            Font = new Font("Consolas", 9.5f), Text = NativePlayerView.Licenses().ReplaceLineEndings() });
        form.ShowDialog(this);
    }

    private async Task Connect(string text)
    {
        if (server is not null) return;
        if (text.StartsWith("nova-forget:")) { Forget(text["nova-forget:".Length..]); return; }
        try { var found = await ServerAddress.Check(text); OpenServer(found.Url, found.Name); }
        catch (InvalidOperationException error) { await web.CoreWebView2.ExecuteScriptAsync("novaFailed(" + JsonSerializer.Serialize(error.Message) + ")"); }
    }

    private bool SameServer(Uri uri) => server is not null && uri.Scheme == server.Scheme && uri.Host == server.Host && uri.Port == server.Port;

    private void OnNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs e)
    {
        if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var uri) || uri.Scheme is "about" or "data" or "blob" || SameServer(uri)) return;
        e.Cancel = true;
        if (uri.Scheme is "http" or "https" or "mailto") Open(uri);
    }

    private async void OnNavigationCompleted(object? sender, CoreWebView2NavigationCompletedEventArgs e)
    {
        if (server is null && pendingConnect is { } connect)
        {
            pendingConnect = null;
            var settings = ReadSettings();
            var servers = (settings.Servers ?? []).Select(item => Uri.TryCreate(item.Url, UriKind.Absolute, out var uri)
                ? new { url = item.Url, name = item.Name, address = uri.Authority, current = item.Url == settings.Server } : null).Where(item => item is not null);
            await web.CoreWebView2.ExecuteScriptAsync("novaPrepare(" + JsonSerializer.Serialize(connect.Address) + ", " + JsonSerializer.Serialize(connect.Error) + ", " + JsonSerializer.Serialize(servers) + ")");
            return;
        }
        if (server is not null && !e.IsSuccess && e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
            ShowConnect("No se pudo abrir el servidor. Comprueba que esté encendido y en la misma red.");
    }

    // «Abrir imagen» y otros enlaces del servidor se abren en una ventana propia con la misma sesión.
    private async void OnNewWindowRequested(object? sender, CoreWebView2NewWindowRequestedEventArgs e)
    {
        if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var uri)) { e.Handled = true; return; }
        if (!SameServer(uri)) { e.Handled = true; Open(uri); return; }
        using var deferral = e.GetDeferral();
        var popup = new Form { Text = "UmbraStream", ClientSize = new Size(1000, 700), BackColor = Color.Black, Icon = Icon, StartPosition = FormStartPosition.CenterParent };
        var view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.Black };
        popup.Controls.Add(view);
        popup.Show(this);
        await view.EnsureCoreWebView2Async(environment);
        e.NewWindow = view.CoreWebView2;
        e.Handled = true;
    }

    private void Reload()
    {
        if (server is null) ShowConnect(); else web.Reload();
    }

    private void SetFullScreen(bool enabled)
    {
        if (enabled == (FormBorderStyle == FormBorderStyle.None)) return;
        if (enabled)
        {
            windowState = WindowState;
            borderStyle = FormBorderStyle;
            FormBorderStyle = FormBorderStyle.None;
            WindowState = FormWindowState.Normal;
            WindowState = FormWindowState.Maximized;
        }
        else
        {
            FormBorderStyle = borderStyle;
            WindowState = windowState;
            NativeWindowStyle.Dark(Handle);
        }
        nativePlayer?.FullScreenChanged(enabled);
    }

    private static void Open(Uri uri)
    {
        try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true })?.Dispose(); }
        catch (Exception error) when (error is System.ComponentModel.Win32Exception or InvalidOperationException) { }
    }

    // Comprueba en silencio poco después de abrir y luego cada día. Solo avisa una vez por versión.
    private async Task CheckInBackground()
    {
        try
        {
            var release = await updater.Latest();
            if (release is null) return;
            updateItem.Text = "Instalar UmbraStream Player " + release.Version + "…";
            var notified = File.Exists(Paths.Notified) ? File.ReadAllText(Paths.Notified).Trim() : "";
            if (notified == release.Version) return;
            File.WriteAllText(Paths.Notified, release.Version);
            var notice = new NotifyIcon { Icon = Icon, Visible = true, Text = "UmbraStream Player" };
            notice.BalloonTipClicked += async (_, _) => await CheckForUpdates();
            notice.ShowBalloonTip(10000, "UmbraStream Player " + release.Version + " disponible", "Haz clic para ver las novedades e instalarla.", ToolTipIcon.Info);
            _ = Task.Delay(15000).ContinueWith(_ => BeginInvoke(notice.Dispose));
        }
        catch (Exception error) when (error is not OutOfMemoryException) { }
    }

    private async Task CheckForUpdates()
    {
        try
        {
            var release = await updater.Latest();
            if (release is null)
            {
                MessageBox.Show(this, "Ya tienes la última versión de UmbraStream Player (" + PlayerUpdater.CurrentVersion + ").", "Actualizaciones");
                return;
            }
            var text = "Versión instalada " + PlayerUpdater.CurrentVersion + Environment.NewLine + Environment.NewLine + release.Notes.ReplaceLineEndings();
            if (MessageBox.Show(this, text, "UmbraStream Player " + release.Version + " disponible · ¿Actualizar y reiniciar?",
                    MessageBoxButtons.YesNo, MessageBoxIcon.Information) != DialogResult.Yes) return;
            updateItem.Text = "Descargando y verificando…";
            updateItem.Enabled = false;
            await updater.Install(release);
            Application.Exit();
        }
        catch (Exception error) when (error is not OutOfMemoryException)
        {
            updateItem.Text = "Buscar actualizaciones…";
            updateItem.Enabled = true;
            MessageBox.Show(this, error.Message, "UmbraStream Player", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }
}

internal sealed record PlayerRelease(string Version, Uri Url, string Digest, long Size, string Notes);

internal sealed class PlayerUpdater
{
    private const string Repository = "MitsuriKan255/UmbraStream-Downloads";
    public static string CurrentVersion => Assembly.GetExecutingAssembly().GetName().Version?.ToString(3) ?? "0.0.0";
    private static string PreviousFile => Environment.ProcessPath + ".anterior";

    public static void CleanPrevious()
    {
        try { if (File.Exists(PreviousFile)) File.Delete(PreviousFile); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }

    private static Version? Parse(string text) => Regex.IsMatch(text, @"^\d+\.\d+\.\d+$") && Version.TryParse(text, out var value) ? value : null;

    /// La versión más reciente que publica el paquete del reproductor, si es más nueva que la instalada.
    public async Task<PlayerRelease?> Latest()
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("UmbraStream-Player-Updater");
        http.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
        var releases = await http.GetFromJsonAsync<JsonArray>("https://api.github.com/repos/" + Repository + "/releases?per_page=100")
            ?? throw new InvalidOperationException("No se pudieron consultar las publicaciones de UmbraStream.");
        var current = Parse(CurrentVersion) ?? new Version(0, 0, 0);
        PlayerRelease? best = null;
        foreach (var release in releases.OfType<JsonObject>())
        {
            if (release["draft"]?.GetValue<bool>() != false || release["tag_name"]?.GetValue<string>() is not { } tag || !tag.StartsWith('v')) continue;
            var version = tag[1..];
            if (Parse(version) is not { } parsed || parsed <= current || (best is not null && parsed <= Parse(best.Version))) continue;
            var name = "UmbraStream-" + version + "-Player-Windows-x64.zip";
            var expected = "https://github.com/" + Repository + "/releases/download/" + tag + "/" + name;
            var asset = release["assets"]?.AsArray().OfType<JsonObject>().FirstOrDefault(item =>
                item["name"]?.GetValue<string>() == name && item["state"]?.GetValue<string>() == "uploaded");
            if (asset is null || asset["browser_download_url"]?.GetValue<string>() != expected) continue;
            var digest = asset["digest"]?.GetValue<string>() ?? "";
            var size = asset["size"]?.GetValue<long>() ?? 0;
            if (!Regex.IsMatch(digest, "^sha256:[a-f0-9]{64}$") || size <= 0 || size >= 1L << 30) continue;
            var notes = release["body"]?.GetValue<string>() ?? "";
            best = new PlayerRelease(version, new Uri(expected), digest[7..], size, notes.Length > 3500 ? notes[..3500] : notes);
        }
        return best;
    }

    /// Descarga y verifica el paquete, sustituye el ejecutable y abre la versión nueva.
    public async Task Install(PlayerRelease release)
    {
        var target = Environment.ProcessPath ?? throw new InvalidOperationException("No se encontró UmbraStream Player.");
        var folder = Path.GetDirectoryName(target)!;
        var work = Directory.CreateTempSubdirectory("novastream-player-");
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };
            var archive = Path.Combine(work.FullName, "update.zip");
            await using (var file = File.Create(archive))
            await using (var stream = await http.GetStreamAsync(release.Url)) await stream.CopyToAsync(file);
            byte[] hash;
            await using (var file = File.OpenRead(archive))
            {
                if (file.Length != release.Size) throw new InvalidOperationException("La descarga no tiene el tamaño publicado.");
                hash = await SHA256.HashDataAsync(file);
            }
            if (Convert.ToHexStringLower(hash) != release.Digest) throw new InvalidOperationException("La descarga no coincide con la verificación SHA-256 de GitHub.");
            using (var zip = ZipFile.OpenRead(archive))
            {
                var entry = zip.Entries.FirstOrDefault(item => item.FullName == "NovaStream Player.exe")
                    ?? throw new InvalidOperationException("El paquete de la actualización no contiene UmbraStream Player.");
                entry.ExtractToFile(Path.Combine(work.FullName, "NovaStream Player.exe"));
            }
            var version = FileVersionInfo.GetVersionInfo(Path.Combine(work.FullName, "NovaStream Player.exe")).ProductVersion ?? "";
            if (!version.StartsWith(release.Version)) throw new InvalidOperationException("El paquete descargado corresponde a otra versión.");
            CleanPrevious();
            File.Move(target, PreviousFile);
            try { File.Copy(Path.Combine(work.FullName, "NovaStream Player.exe"), target); }
            catch { File.Move(PreviousFile, target); throw; }
            Process.Start(new ProcessStartInfo(target) { UseShellExecute = false, WorkingDirectory = folder })?.Dispose();
        }
        finally { try { work.Delete(true); } catch (IOException) { } }
    }
}

/// Barra de título oscura (Windows 11) para que la ventana combine con la web.
internal static partial class NativeWindowStyle
{
    public const int SystemCommand = 0x0112;

    [System.Runtime.InteropServices.LibraryImport("dwmapi.dll")]
    private static partial int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

    public static void Dark(IntPtr window)
    {
        foreach (var (attribute, value) in new[] { (20, 1), (35, 0x000000), (36, 0xE6E6E6), (34, 0x262626) })
        {
            var data = value;
            DwmSetWindowAttribute(window, attribute, ref data, sizeof(int));
        }
    }
}

/// Opciones de la app en el menú de la ventana, con sus atajos de teclado.
internal sealed partial class WindowMenu
{
    internal sealed class Item(WindowMenu owner, int id, string text, Keys keys, Action action)
    {
        public int Id { get; } = id;
        public Keys Keys { get; } = keys;
        public Action Action { get; } = action;
        private string text = text;
        private bool enabled = true;
        public string Text { get => text; set { text = value; owner.Refresh(this); } }
        public bool Enabled { get => enabled; set { enabled = value; owner.Refresh(this); } }
        public string Label => Keys == Keys.None ? text : text + "\t" + Describe(Keys);
    }

    private const int Separator_ = 0x800, String_ = 0x0, ByCommand = 0x0, Grayed = 0x1;
    private readonly List<Item?> items = [];
    private IntPtr menu;

    [System.Runtime.InteropServices.LibraryImport("user32.dll")]
    private static partial IntPtr GetSystemMenu(IntPtr window, [System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)] bool revert);
    [System.Runtime.InteropServices.LibraryImport("user32.dll", EntryPoint = "AppendMenuW", StringMarshalling = System.Runtime.InteropServices.StringMarshalling.Utf16)]
    private static partial int AppendMenu(IntPtr menu, int flags, nint id, string? text);
    [System.Runtime.InteropServices.LibraryImport("user32.dll", EntryPoint = "ModifyMenuW", StringMarshalling = System.Runtime.InteropServices.StringMarshalling.Utf16)]
    private static partial int ModifyMenu(IntPtr menu, int position, int flags, nint id, string text);

    public Item Add(string text, Keys keys, Action action)
    {
        var item = new Item(this, 0x100 + items.Count * 0x10, text, keys, action);
        items.Add(item);
        return item;
    }

    public void Separator() => items.Add(null);

    public void Attach(IntPtr window)
    {
        menu = GetSystemMenu(window, false);
        if (menu == IntPtr.Zero) return;
        AppendMenu(menu, Separator_, 0, null);
        foreach (var item in items)
            if (item is null) AppendMenu(menu, Separator_, 0, null);
            else AppendMenu(menu, String_ | (item.Enabled ? 0 : Grayed), item.Id, item.Label);
    }

    private void Refresh(Item item)
    {
        if (menu != IntPtr.Zero) ModifyMenu(menu, item.Id, ByCommand | String_ | (item.Enabled ? 0 : Grayed), item.Id, item.Label);
    }

    public bool Run(int id)
    {
        if (items.FirstOrDefault(item => item?.Id == id) is not { } item) return false;
        if (item.Enabled) item.Action();
        return true;
    }

    public bool Shortcut(Keys keys)
    {
        if (keys == Keys.None || items.FirstOrDefault(item => item?.Keys == keys) is not { Enabled: true } item) return false;
        item.Action();
        return true;
    }

    private static string Describe(Keys keys)
    {
        var parts = new List<string>();
        if (keys.HasFlag(Keys.Control)) parts.Add("Ctrl");
        if (keys.HasFlag(Keys.Shift)) parts.Add("Mayús");
        if (keys.HasFlag(Keys.Alt)) parts.Add("Alt");
        var key = keys & Keys.KeyCode;
        parts.Add(key switch { Keys.Left => "←", Keys.Right => "→", Keys.D0 => "0", Keys.Oemplus => "+", Keys.OemMinus => "-", _ => key.ToString() });
        return string.Join("+", parts);
    }
}

/// Las instalaciones actualizadas desde NovaStream conservan sus accesos directos con el nombre anterior: se renombran una vez.
static class Rebrand
{
    public static void Migrate(string app)
    {
        foreach (var folder in new[] { Environment.GetFolderPath(Environment.SpecialFolder.Programs), Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory) })
        {
            try
            {
                var old = Path.Combine(folder, "NovaStream " + app + ".lnk");
                var current = Path.Combine(folder, "UmbraStream " + app + ".lnk");
                if (!File.Exists(old)) continue;
                if (File.Exists(current)) File.Delete(old); else File.Move(old, current);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
        try
        {
            using var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\NovaStream", true);
            if (key?.GetValue("DisplayName") as string == "NovaStream") key.SetValue("DisplayName", "UmbraStream");
        }
        catch (Exception) { }
    }
}
