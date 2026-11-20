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
        PlayerUpdater.CleanPrevious();
        UrlScheme.Register();
        Uri? requested = args.Select(UrlScheme.ServerFrom).FirstOrDefault(uri => uri is not null);
        try { Application.Run(new PlayerWindow(requested)); }
        catch (Exception error) { MessageBox.Show(error.Message, "NovaStream Player", MessageBoxButtons.OK, MessageBoxIcon.Error); }
    }
}

internal static class Paths
{
    public static readonly string State = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "NovaStream Player");
    public static string Settings => Path.Combine(State, "settings.json");
    public static string Notified => Path.Combine(State, "update-notified.txt");
}

internal sealed record PlayerSettings(string? Server = null);

// novastream-player://connect?server=http://127.0.0.1:4330/ lo usa NovaStream Server para abrir el reproductor.
internal static class UrlScheme
{
    public static void Register()
    {
        try
        {
            using var key = Registry.CurrentUser.CreateSubKey(@"Software\Classes\novastream-player");
            key.SetValue("", "URL:NovaStream Player");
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
    /// Acepta «192.168.1.20», «192.168.1.20:4330» o una URL completa. Sin puerto prueba los de NovaStream.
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

    public static async Task<Uri> Check(string text)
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
                if (body?["service"]?.GetValue<string>() == "novastream") return server;
            }
            catch (Exception error) when (error is HttpRequestException or TaskCanceledException or JsonException or InvalidOperationException) { }
        }
        if (lastStatus == 403) throw new InvalidOperationException("El servidor rechazó la conexión. Activa «Acceso desde la red local» en Administración → General.");
        if (lastStatus is not null) throw new InvalidOperationException("En esa dirección responde algo que no es un servidor de NovaStream.");
        throw new InvalidOperationException("No se pudo conectar. Comprueba la dirección y que el servidor esté encendido y en la misma red.");
    }
}

internal sealed class PlayerWindow : Form
{
    private readonly WebView2 web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.Black };
    private readonly MenuStrip menu = new();
    private readonly ToolStripMenuItem updateItem = new("Buscar actualizaciones…");
    private readonly System.Windows.Forms.Timer updateTimer = new() { Interval = 30_000 };
    private readonly PlayerUpdater updater = new();
    private CoreWebView2Environment? environment;
    private Uri? server;
    private Uri? requested;
    private (string Address, string Error)? pendingConnect;
    private FormWindowState windowState;
    private FormBorderStyle borderStyle;

    public PlayerWindow(Uri? requested)
    {
        this.requested = requested;
        Text = "NovaStream Player";
        BackColor = Color.Black;
        ClientSize = new Size(1280, 800);
        MinimumSize = new Size(720, 480);
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (ArgumentException) { }
        BuildMenu();
        Controls.Add(web);
        Controls.Add(menu);
        MainMenuStrip = menu;
        Load += async (_, _) => await Start();
    }

    private void BuildMenu()
    {
        menu.BackColor = Color.FromArgb(16, 18, 13);
        menu.ForeColor = Color.Gainsboro;
        menu.RenderMode = ToolStripRenderMode.System;
        ToolStripMenuItem Item(string text, Keys keys, Action action)
        {
            var item = new ToolStripMenuItem(text) { ShortcutKeys = keys };
            item.Click += (_, _) => action();
            return item;
        }
        var serverMenu = new ToolStripMenuItem("Servidor");
        serverMenu.DropDownItems.AddRange([
            Item("Cambiar de servidor…", Keys.Control | Keys.Shift | Keys.K, () => ShowConnect()),
            new ToolStripSeparator(),
            Item("Salir", Keys.Alt | Keys.F4, Close)
        ]);
        var view = new ToolStripMenuItem("Ver");
        view.DropDownItems.AddRange([
            Item("Recargar", Keys.F5, Reload),
            Item("Atrás", Keys.Alt | Keys.Left, () => { if (web.CanGoBack) web.GoBack(); }),
            Item("Adelante", Keys.Alt | Keys.Right, () => { if (web.CanGoForward) web.GoForward(); }),
            new ToolStripSeparator(),
            Item("Tamaño real", Keys.Control | Keys.D0, () => web.ZoomFactor = 1),
            Item("Ampliar", Keys.Control | Keys.Oemplus, () => web.ZoomFactor = Math.Min(web.ZoomFactor + 0.1, 2)),
            Item("Reducir", Keys.Control | Keys.OemMinus, () => web.ZoomFactor = Math.Max(web.ZoomFactor - 0.1, 0.6)),
            new ToolStripSeparator(),
            Item("Pantalla completa", Keys.F11, () => SetFullScreen(FormBorderStyle != FormBorderStyle.None))
        ]);
        var help = new ToolStripMenuItem("Ayuda");
        updateItem.Click += async (_, _) => await CheckForUpdates();
        help.DropDownItems.AddRange([updateItem,
            Item("Acerca de NovaStream Player", Keys.None, () => MessageBox.Show("NovaStream Player " + PlayerUpdater.CurrentVersion, "NovaStream Player"))]);
        menu.Items.AddRange([serverMenu, view, help]);
    }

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
            if (MessageBox.Show("NovaStream Player necesita Microsoft Edge WebView2, que viene con Windows 11. ¿Quieres abrir la página de descarga?",
                    "NovaStream Player", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) == DialogResult.Yes)
                Open(new Uri("https://developer.microsoft.com/microsoft-edge/webview2/"));
            Close();
            return;
        }
        var core = web.CoreWebView2;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.UserAgent += " NovaStreamPlayer/" + PlayerUpdater.CurrentVersion;
        core.WebMessageReceived += async (_, e) => await Connect(e.TryGetWebMessageAsString());
        core.NavigationStarting += OnNavigationStarting;
        core.NavigationCompleted += OnNavigationCompleted;
        core.NewWindowRequested += OnNewWindowRequested;
        core.ContainsFullScreenElementChanged += (_, _) => SetFullScreen(core.ContainsFullScreenElement);
        core.DocumentTitleChanged += (_, _) => Text = server is null ? "NovaStream Player" : "NovaStream · " + server.Host;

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

    private void OpenServer(Uri target)
    {
        server = target;
        try { File.WriteAllText(Paths.Settings, JsonSerializer.Serialize(new PlayerSettings(target.AbsoluteUri))); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
        Text = "NovaStream · " + target.Host;
        web.CoreWebView2.Navigate(target.AbsoluteUri);
    }

    private void ShowConnect(string error = "")
    {
        server = null;
        Text = "NovaStream Player";
        var saved = ReadSettings().Server;
        var address = saved is not null && Uri.TryCreate(saved, UriKind.Absolute, out var uri) ? uri.Authority : "";
        pendingConnect = (address, error);
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("connect.html")!;
        using var reader = new StreamReader(stream);
        web.CoreWebView2.NavigateToString(reader.ReadToEnd());
    }

    private async Task Connect(string text)
    {
        if (server is not null) return;
        try { OpenServer(await ServerAddress.Check(text)); }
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
            await web.CoreWebView2.ExecuteScriptAsync("novaPrepare(" + JsonSerializer.Serialize(connect.Address) + ", " + JsonSerializer.Serialize(connect.Error) + ")");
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
        var popup = new Form { Text = "NovaStream", ClientSize = new Size(1000, 700), BackColor = Color.Black, Icon = Icon, StartPosition = FormStartPosition.CenterParent };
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
            menu.Visible = false;
            FormBorderStyle = FormBorderStyle.None;
            WindowState = FormWindowState.Normal;
            WindowState = FormWindowState.Maximized;
        }
        else
        {
            FormBorderStyle = borderStyle;
            WindowState = windowState;
            menu.Visible = true;
        }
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
            updateItem.Text = "Instalar NovaStream Player " + release.Version + "…";
            updateItem.Font = new Font(updateItem.Font, FontStyle.Bold);
            var notified = File.Exists(Paths.Notified) ? File.ReadAllText(Paths.Notified).Trim() : "";
            if (notified == release.Version) return;
            File.WriteAllText(Paths.Notified, release.Version);
            var notice = new NotifyIcon { Icon = Icon, Visible = true, Text = "NovaStream Player" };
            notice.BalloonTipClicked += async (_, _) => await CheckForUpdates();
            notice.ShowBalloonTip(10000, "NovaStream Player " + release.Version + " disponible", "Haz clic para ver las novedades e instalarla.", ToolTipIcon.Info);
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
                MessageBox.Show(this, "Ya tienes la última versión de NovaStream Player (" + PlayerUpdater.CurrentVersion + ").", "Actualizaciones");
                return;
            }
            var text = "Versión instalada " + PlayerUpdater.CurrentVersion + Environment.NewLine + Environment.NewLine + release.Notes.ReplaceLineEndings();
            if (MessageBox.Show(this, text, "NovaStream Player " + release.Version + " disponible · ¿Actualizar y reiniciar?",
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
            MessageBox.Show(this, error.Message, "NovaStream Player", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }
}

internal sealed record PlayerRelease(string Version, Uri Url, string Digest, long Size, string Notes);

internal sealed class PlayerUpdater
{
    private const string Repository = "MitsuriKan255/NovaStream-Downloads";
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
        http.DefaultRequestHeaders.UserAgent.ParseAdd("NovaStream-Player-Updater");
        http.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
        var releases = await http.GetFromJsonAsync<JsonArray>("https://api.github.com/repos/" + Repository + "/releases?per_page=100")
            ?? throw new InvalidOperationException("No se pudieron consultar las publicaciones de NovaStream.");
        var current = Parse(CurrentVersion) ?? new Version(0, 0, 0);
        PlayerRelease? best = null;
        foreach (var release in releases.OfType<JsonObject>())
        {
            if (release["draft"]?.GetValue<bool>() != false || release["tag_name"]?.GetValue<string>() is not { } tag || !tag.StartsWith('v')) continue;
            var version = tag[1..];
            if (Parse(version) is not { } parsed || parsed <= current || (best is not null && parsed <= Parse(best.Version))) continue;
            var name = "NovaStream-" + version + "-Player-Windows-x64.zip";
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
        var target = Environment.ProcessPath ?? throw new InvalidOperationException("No se encontró NovaStream Player.");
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
                    ?? throw new InvalidOperationException("El paquete de la actualización no contiene NovaStream Player.");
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
