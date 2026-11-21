using System.Diagnostics;
using System.Drawing;
using System.Net;
using System.Net.Sockets;
using System.Text.Json;

namespace UmbraStream;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        Rebrand.Migrate("Server");
        if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 22000))
        {
            MessageBox.Show("Esta edición de UmbraStream requiere Windows 11.", "UmbraStream");
            return;
        }
        using var instance = new Mutex(true, @"Local\UmbraStream.PortableTray", out var first);
        if (!first)
        {
            MessageBox.Show("UmbraStream ya está abierto. Busca su icono en la bandeja del sistema.", "UmbraStream");
            return;
        }
        try
        {
            using var tray = new Tray();
            Application.Run(tray);
        }
        catch (Exception error) { MessageBox.Show(error.Message, "UmbraStream", MessageBoxButtons.OK, MessageBoxIcon.Error); }
    }
}

internal sealed record Preferences(int Port = 4330, string Browser = "");

internal sealed class Tray : ApplicationContext
{
    private const string EdgeExecutable = @"Microsoft\Edge\Application\msedge.exe";
    private const string ReleasesUrl = "https://github.com/MitsuriKan255/UmbraStream-Downloads/releases";
    private readonly string root = Path.Combine(AppContext.BaseDirectory, "runtime");
    private readonly string state = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "NovaStream");
    private readonly HttpClient http = new(new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false }) { Timeout = TimeSpan.FromSeconds(2) };
    private readonly NotifyIcon tray;
    private readonly Icon icon;
    private readonly ToolStripMenuItem status = new("Iniciando servidor…") { Enabled = false };
    private readonly ToolStripMenuItem browser = new("Abrir en navegador");
    private readonly ToolStripMenuItem webApp = new("Abrir como app");
    private readonly ToolStripMenuItem restart = new("Reiniciar servidor");
    private readonly ToolStripMenuItem preferencesItem = new("Preferencias…");
    private readonly ToolStripMenuItem updates = new("Buscar actualizaciones");
    private readonly ToolStripMenuItem quit = new("Salir de UmbraStream");
    private readonly System.Windows.Forms.Timer timer = new() { Interval = 800 };
    private readonly System.Windows.Forms.Timer updateTimer = new() { Interval = 60_000 };
    private string? availableVersion;
    private readonly object logLock = new();

    private Process? process;
    private ChildGroup? serverGroup;
    private ChildGroup? browserGroup;
    private CancellationTokenSource? startup;
    private string? stopFile;
    private Preferences prefs;
    private bool busy, quitting, ready, updating;
    private UpdateStartup? updateStartup = UpdateStartup.Read();
    private int listenPort;
    private string Log => Path.Combine(state, "server.log");
    private string PrefsFile => Path.Combine(state, "tray.json");
    private string NotifiedFile => Path.Combine(state, "update-notified.txt");
    private string Address => "http://127.0.0.1:" + listenPort + "/";

    public Tray()
    {
        Directory.CreateDirectory(state);
        prefs = ReadPreferences();
        icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? (Icon)SystemIcons.Application.Clone();
        var menu = new ContextMenuStrip();
        menu.Items.AddRange([status, new ToolStripSeparator(), browser, webApp,
            new ToolStripMenuItem("Mostrar logs", null, (_, _) => ShowLogs()), restart, new ToolStripSeparator(), preferencesItem,
            updates, quit]);
        tray = new NotifyIcon { Text = "UmbraStream", Icon = icon, Visible = true, ContextMenuStrip = menu };
        browser.Click += (_, _) => OpenBrowser(false);
        webApp.Click += (_, _) => OpenBrowser(true);
        restart.Click += async (_, _) => await Restart();
        updates.Click += async (_, _) => await CheckForUpdates();
        quit.Click += async (_, _) => await Quit();
        preferencesItem.Click += (_, _) => ShowPreferences();
        tray.DoubleClick += (_, _) => { if (ready) OpenBrowser(true); else if (!busy) ShowLogs(); };
        timer.Tick += FirstStart;
        tray.BalloonTipClicked += async (_, _) => { if (availableVersion is not null) await CheckForUpdates(); };
        updateTimer.Tick += async (_, _) =>
        {
            updateTimer.Interval = 24 * 60 * 60 * 1000;
            await CheckInBackground();
        };
        if (updateStartup is null) updateTimer.Start();
        updateStartup?.Report("starting");
        Update("Iniciando servidor…");
        if (Environment.GetCommandLineArgs().Contains("--nova-update-rollback"))
            tray.ShowBalloonTip(6500, "UmbraStream", "La nueva versión no arrancó. Se recuperó la versión anterior.", ToolTipIcon.Warning);
        timer.Start();
    }

    private async void FirstStart(object? sender, EventArgs args)
    {
        timer.Stop();
        timer.Tick -= FirstStart;
        await Start();
    }

    private Preferences ReadPreferences()
    {
        try
        {
            var saved = JsonSerializer.Deserialize<Preferences>(File.ReadAllText(PrefsFile));
            if (saved is { Port: >= 1024 and <= 65535, Browser: not null }) return saved;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException) { }
        return new Preferences();
    }

    private void AppendLog(string? message)
    {
        if (string.IsNullOrEmpty(message)) return;
        lock (logLock)
        {
            try { File.AppendAllText(Log, message + Environment.NewLine); }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
        }
    }

    private void Update(string text)
    {
        status.Text = text;
        tray.Text = "UmbraStream · " + text;
        browser.Enabled = webApp.Enabled = ready && !quitting;
        restart.Enabled = preferencesItem.Enabled = !busy && !quitting && !updating;
        restart.Text = ready ? "Reiniciar servidor" : "Iniciar servidor";
        quit.Enabled = !quitting && !updating;
        updates.Enabled = !quitting && !updating;
    }

    private void ShowError(string message) => MessageBox.Show(message, "UmbraStream", MessageBoxButtons.OK, MessageBoxIcon.Warning);

    private async Task Start()
    {
        if (busy || quitting) return;
        busy = true;
        ready = false;
        listenPort = prefs.Port;
        Update("Iniciando el servidor local…");
        using var cancel = new CancellationTokenSource();
        startup = cancel;
        string? gate = null;
        try
        {
            var portCheck = new TcpListener(IPAddress.Loopback, listenPort);
            try { portCheck.Start(); }
            catch (SocketException) { throw new InvalidOperationException($"El puerto {listenPort} está ocupado. Cámbialo en Preferencias."); }
            finally { portCheck.Stop(); }

            var node = Path.Combine(root, "bin", "node.exe");
            if (!File.Exists(node)) throw new FileNotFoundException("Faltan archivos de UmbraStream. Extrae la carpeta Windows completa.");
            if (File.Exists(Log) && new FileInfo(Log).Length > 2_000_000) File.Move(Log, Path.Combine(state, "server.previous.log"), true);
            AppendLog("--- UmbraStream · " + DateTimeOffset.Now.ToString("O") + " ---");
            var start = new ProcessStartInfo(node)
            {
                WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardError = true
            };
            start.ArgumentList.Add(Path.Combine("scripts", "portable.mjs"));
            gate = Path.Combine(state, "start-" + Guid.NewGuid().ToString("N"));
            stopFile = Path.Combine(state, "stop-" + Guid.NewGuid().ToString("N"));
            start.Environment["NOVASTREAM_START_GATE"] = gate;
            start.Environment["NOVASTREAM_STOP_FILE"] = stopFile;
            start.Environment["NOVASTREAM_STATE"] = state;
            start.Environment["NOVASTREAM_TRAY_PORT"] = listenPort.ToString(System.Globalization.CultureInfo.InvariantCulture);
            start.Environment.Remove("NOVASTREAM_PARENT_PID");
            start.Environment.Remove("NODE_OPTIONS");
            start.Environment.Remove("NODE_PATH");
            serverGroup = new ChildGroup();
            var child = new Process { StartInfo = start, EnableRaisingEvents = true };
            child.OutputDataReceived += (_, args) => AppendLog(args.Data);
            child.ErrorDataReceived += (_, args) => AppendLog(args.Data);
            child.Exited += (_, _) => Interlocked.Exchange(ref serverExited, 1);
            Interlocked.Exchange(ref serverExited, 0);
            if (!child.Start()) { child.Dispose(); throw new InvalidOperationException("No se pudo iniciar Node.js."); }
            process = child;
            serverGroup.Attach(child);
            child.BeginOutputReadLine();
            child.BeginErrorReadLine();
            File.WriteAllText(gate, "");
            var deadline = DateTime.UtcNow.AddMinutes(6);
            while (DateTime.UtcNow < deadline)
            {
                cancel.Token.ThrowIfCancellationRequested();
                if (child.HasExited) throw new InvalidOperationException("El servidor se detuvo. Consulta los logs.");
                try
                {
                    string health = await http.GetStringAsync(Address + "api/health", cancel.Token);
                    using var response = JsonDocument.Parse(health);
                    if (response.RootElement.TryGetProperty("service", out var name) && name.GetString() == "novastream" && !child.HasExited)
                    {
                        ready = true;
                        timer.Tick -= Monitor;
                        timer.Tick += Monitor;
                        timer.Start();
                        Update("Servidor en marcha");
                        updateStartup?.Report("ready");
                        updateStartup = null;
                        return;
                    }
                }
                catch (Exception error) when (error is HttpRequestException or TaskCanceledException or JsonException) { }
                await Task.Delay(350, cancel.Token);
            }
            throw new TimeoutException("La preparación no terminó a tiempo. Consulta los logs y vuelve a iniciar el servidor.");
        }
        catch (OperationCanceledException) when (quitting) { }
        catch (Exception error)
        {
            AppendLog(error.Message);
            await Stop(false);
            Update(error.Message.Contains("puerto", StringComparison.OrdinalIgnoreCase) ? "Puerto ocupado · abre Preferencias" : "Servidor detenido · consulta los logs");
            if (updateStartup is not null)
            {
                updateStartup.Report("failed");
                updateStartup = null;
                await Quit();
                return;
            }
            if (!quitting) tray.ShowBalloonTip(6500, "UmbraStream", error.Message, ToolTipIcon.Warning);
        }
        finally
        {
            if (gate is not null) Erase(gate);
            if (ReferenceEquals(startup, cancel)) startup = null;
            busy = false;
            if (ready) Update("Servidor en marcha");
            else if (!quitting) Update(status.Text ?? "Servidor detenido");
        }
    }

    private int serverExited;

    private void Monitor(object? sender, EventArgs args)
    {
        if (quitting || busy || !ready || Volatile.Read(ref serverExited) == 0) return;
        timer.Stop();
        ready = false;
        serverGroup?.Dispose();
        serverGroup = null;
        process?.Dispose();
        process = null;
        Update("Servidor detenido · consulta los logs");
    }

    private async Task Stop(bool clean)
    {
        timer.Stop();
        ready = false;
        var child = process;
        process = null;
        var group = serverGroup;
        serverGroup = null;
        if (child is not null)
        {
            try
            {
                if (clean && !child.HasExited && stopFile is not null)
                {
                    File.WriteAllText(stopFile, "");
                    using var wait = new CancellationTokenSource(TimeSpan.FromSeconds(7));
                    await child.WaitForExitAsync(wait.Token);
                }
            }
            catch (Exception error) when (error is OperationCanceledException or IOException or InvalidOperationException or UnauthorizedAccessException)
            {
                AppendLog("Cierre del servidor: " + error.Message);
            }
            finally
            {
                group?.Dispose();
                if (!child.HasExited)
                {
                    try { child.Kill(entireProcessTree: true); }
                    catch (Exception error) when (error is InvalidOperationException or System.ComponentModel.Win32Exception) { AppendLog(error.Message); }
                    using var wait = new CancellationTokenSource(TimeSpan.FromSeconds(3));
                    try { await child.WaitForExitAsync(wait.Token); }
                    catch (OperationCanceledException) { AppendLog("El servidor tardó en confirmar la salida."); }
                }
                child.Dispose();
            }
        }
        else group?.Dispose();
        if (stopFile is not null) Erase(stopFile);
        stopFile = null;
    }

    private static void Erase(string path)
    {
        try { File.Delete(path); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }

    private async Task Restart()
    {
        if (busy || quitting) return;
        busy = true;
        Update("Reiniciando servidor…");
        try { await Stop(true); }
        finally { busy = false; }
        await Start();
    }

    private async Task Quit()
    {
        if (quitting) return;
        quitting = true;
        updateTimer.Stop();
        startup?.Cancel();
        Update("Cerrando UmbraStream…");
        try { await Stop(true); }
        finally
        {
            browserGroup?.Dispose();
            browserGroup = null;
            ExitThread();
        }
    }

    private string? FindChromium()
    {
        if (!string.IsNullOrWhiteSpace(prefs.Browser)) return File.Exists(prefs.Browser) ? prefs.Browser : null;
        return FindInstalledBrowser(EdgeExecutable, @"Google\Chrome\Application\chrome.exe", @"Chromium\Application\chrome.exe");
    }

    private static string? FindInstalledBrowser(params string[] bins)
    {
        return new[] { Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.LocalApplicationData }
            .Select(Environment.GetFolderPath).Where(directory => directory.Length != 0)
            .SelectMany(directory => bins.Select(bin => Path.Combine(directory, bin))).FirstOrDefault(File.Exists);
    }

    private void OpenBrowser(bool standalone)
    {
        if (!ready) return;
        try
        {
            if (!standalone)
            {
                Process.Start(new ProcessStartInfo(Address) { UseShellExecute = true })?.Dispose();
                return;
            }
            // Con UmbraStream Player instalado, «Abrir como app» lo abre ya conectado a este servidor.
            using (var player = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Classes\novastream-player\shell\open\command"))
            {
                if (player?.GetValue("") is string command && command.Length > 0)
                {
                    Process.Start(new ProcessStartInfo("novastream-player://connect?server=" + Uri.EscapeDataString(Address)) { UseShellExecute = true })?.Dispose();
                    return;
                }
            }
            var chromium = FindChromium() ?? throw new InvalidOperationException("Instala Edge, Chrome o Chromium, o selecciónalo en Preferencias.");
            var profile = Path.Combine(state, "Browser");
            string preferences = Path.Combine(profile, "Default", "Preferences");
            Directory.CreateDirectory(Path.GetDirectoryName(preferences)!);
            if (!File.Exists(preferences)) File.WriteAllText(preferences, "{\"credentials_enable_service\":false,\"profile\":{\"password_manager_enabled\":false}}");
            browserGroup ??= new ChildGroup();
            browserGroup.LaunchBrowser(chromium, [
                "--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check", "--app=" + Address
            ]);
        }
        catch (Exception error) { ShowError(error.Message); }
    }

    private static string CurrentVersion => System.Reflection.Assembly.GetExecutingAssembly().GetName().Version!.ToString(3);

    // Comprueba en silencio un minuto después de arrancar y luego cada día. Solo avisa una vez por versión.
    private async Task CheckInBackground()
    {
        if (updating || quitting) return;
        try
        {
            var release = await new UpdateCommand(root).Request("check", CurrentVersion, "windows");
            ShowAvailable(release.State == "available" ? release.Version : null);
            if (availableVersion is null) return;
            var notified = File.Exists(NotifiedFile) ? File.ReadAllText(NotifiedFile).Trim() : "";
            if (notified == availableVersion) return;
            File.WriteAllText(NotifiedFile, availableVersion);
            tray.ShowBalloonTip(10000, "UmbraStream " + availableVersion + " disponible", "Haz clic para ver las novedades e instalarla.", ToolTipIcon.Info);
        }
        catch (Exception error) when (error is not OutOfMemoryException) { }
    }

    private void ShowAvailable(string? version)
    {
        availableVersion = version;
        updates.Text = version is null ? "Buscar actualizaciones" : "Instalar UmbraStream " + version + "…";
        updates.Font = new Font(updates.Font, version is null ? FontStyle.Regular : FontStyle.Bold);
    }

    private async Task CheckForUpdates()
    {
        if (updating || quitting) return;
        updating = true;
        Update(status.Text ?? "");
        using var progress = new UpdateProgress();
        try
        {
            string current = CurrentVersion;
            var command = new UpdateCommand(root);
            progress.Display("Buscando actualizaciones…");
            var release = await command.Request("check", current, "windows");
            progress.Hide();
            ShowAvailable(release.State == "available" ? release.Version : null);
            switch (release.State)
            {
                case "current":
                    MessageBox.Show("Ya tienes la última versión de UmbraStream (" + current + ").", "Actualizaciones");
                    return;
                case "available":
                    if (release.Version is null) throw new InvalidOperationException("La publicación no indica su versión.");
                    using (var confirmation = new Form { Text = "UmbraStream " + release.Version + " disponible",
                        AutoScaleMode = AutoScaleMode.Dpi, ClientSize = new Size(520, 301), StartPosition = FormStartPosition.CenterScreen,
                        FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false })
                    {
                        var version = new Label { Text = "Versión instalada " + current, AutoSize = true, Left = 18, Top = 14 };
                        var notes = new TextBox { Text = (release.Notes ?? "").ReplaceLineEndings(), ReadOnly = true, Multiline = true,
                            ScrollBars = ScrollBars.Vertical, Left = 18, Top = 44, Width = 484, Height = 198 };
                        var install = new Button { Text = "Actualizar y reiniciar", DialogResult = DialogResult.OK,
                            Left = 240, Top = 256, Width = 156, Height = 30 };
                        var cancel = new Button { Text = "Ahora no", DialogResult = DialogResult.Cancel,
                            Left = 405, Top = 256, Width = 97, Height = 30 };
                        confirmation.Controls.AddRange([version, notes, install, cancel]);
                        confirmation.AcceptButton = install;
                        confirmation.CancelButton = cancel;
                        if (confirmation.ShowDialog() != DialogResult.OK) return;
                    }
                    progress.Display("Descargando y verificando UmbraStream " + release.Version + "…");
                    var prepared = await command.Request("prepare", Application.ExecutablePath, "windows",
                        current, release.Version, Environment.ProcessId.ToString());
                    progress.Hide();
                    UpdateCommand.Apply(prepared);
                    await Quit();
                    return;
                case "feed-unavailable":
                    if (MessageBox.Show("No se pudieron consultar las publicaciones. ¿Quieres abrir las descargas de UmbraStream en GitHub?",
                        "Actualizaciones", MessageBoxButtons.YesNo) == DialogResult.Yes)
                    {
                        var edge = FindInstalledBrowser(EdgeExecutable);
                        var start = new ProcessStartInfo(edge ?? ReleasesUrl) { UseShellExecute = edge is null };
                        if (edge is not null) start.ArgumentList.Add(ReleasesUrl);
                        Process.Start(start)?.Dispose();
                    }
                    return;
                default:
                    MessageBox.Show("No hay un paquete de actualización compatible disponible.", "Actualizaciones");
                    return;
            }
        }
        catch (Exception error) { progress.Hide(); ShowError(error.Message); }
        finally
        {
            updating = false;
            if (!quitting) Update(status.Text ?? "");
        }
    }

    private void ShowLogs()
    {
        try
        {
            lock (logLock) { if (!File.Exists(Log)) File.WriteAllText(Log, "UmbraStream" + Environment.NewLine); }
            Process.Start(new ProcessStartInfo(Log) { UseShellExecute = true })?.Dispose();
        }
        catch (Exception error) { ShowError(error.Message); }
    }

    private void ShowPreferences()
    {
        using var form = new Form { Text = "Preferencias de UmbraStream", Icon = icon, StartPosition = FormStartPosition.CenterScreen,
            FormBorderStyle = FormBorderStyle.FixedDialog, MinimizeBox = false, MaximizeBox = false, ClientSize = new Size(620, 200), AutoScaleMode = AutoScaleMode.Dpi };
        using var grid = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(16), ColumnCount = 3, RowCount = 4 };
        grid.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 120));
        grid.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        grid.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 98));
        for (int i = 0; i < 4; i++) grid.RowStyles.Add(new RowStyle(SizeType.Absolute, 39));
        var port = new NumericUpDown { Minimum = 1024, Maximum = 65535, Value = prefs.Port, Width = 115 };
        var executable = new TextBox { Text = prefs.Browser, PlaceholderText = "Automático · Edge, Chrome o Chromium", Dock = DockStyle.Fill };
        var pick = new Button { Text = "Elegir…" };
        pick.Click += (_, _) =>
        {
            using var dialog = new OpenFileDialog { Title = "Ejecutable de Chromium", Filter = "Ejecutable (*.exe)|*.exe" };
            if (dialog.ShowDialog(form) == DialogResult.OK) executable.Text = dialog.FileName;
        };
        var save = new Button { Text = "Guardar", DialogResult = DialogResult.OK };
        var cancel = new Button { Text = "Cancelar", DialogResult = DialogResult.Cancel };
        var open = new Button { Text = "Abrir carpeta de datos", AutoSize = true };
        open.Click += (_, _) => Process.Start(new ProcessStartInfo(state) { UseShellExecute = true })?.Dispose();
        grid.Controls.Add(new Label { Text = "Puerto local", AutoSize = true }, 0, 0);
        grid.Controls.Add(port, 1, 0);
        grid.Controls.Add(new Label { Text = "Navegador app", AutoSize = true }, 0, 1);
        grid.Controls.Add(executable, 1, 1);
        grid.Controls.Add(pick, 2, 1);
        grid.Controls.Add(open, 1, 2);
        grid.Controls.Add(save, 1, 3);
        grid.Controls.Add(cancel, 2, 3);
        form.Controls.Add(grid);
        form.AcceptButton = save;
        form.CancelButton = cancel;
        if (form.ShowDialog() != DialogResult.OK) return;
        var path = executable.Text.Trim();
        if (path.Length != 0 && (!Path.IsPathFullyQualified(path) || !File.Exists(path) || !Path.GetExtension(path).Equals(".exe", StringComparison.OrdinalIgnoreCase)))
        {
            ShowError("Selecciona un ejecutable válido de Edge, Chrome o Chromium.");
            return;
        }
        try
        {
            var next = new Preferences((int)port.Value, path);
            File.WriteAllText(PrefsFile + ".new", JsonSerializer.Serialize(next));
            File.Move(PrefsFile + ".new", PrefsFile, true);
            prefs = next;
            if (listenPort != prefs.Port) MessageBox.Show("Reinicia el servidor para aplicar el puerto nuevo.", "UmbraStream");
        }
        catch (Exception error) { ShowError(error.Message); }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            timer.Dispose();
            tray.Visible = false;
            tray.ContextMenuStrip?.Dispose();
            tray.Dispose();
            icon.Dispose();
            serverGroup?.Dispose();
            browserGroup?.Dispose();
            process?.Dispose();
            http.Dispose();
        }
        base.Dispose(disposing);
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
