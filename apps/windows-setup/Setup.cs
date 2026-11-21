using System.Diagnostics;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using Microsoft.Win32;

namespace NovaStreamSetup;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 22000))
        {
            MessageBox.Show("UmbraStream requiere Windows 11.", "Instalar UmbraStream", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        Application.Run(new SetupWindow());
    }
}

internal sealed class SetupWindow : Form
{
    private static readonly string Version = Assembly.GetExecutingAssembly().GetName().Version?.ToString(3) ?? "";
    private readonly string defaultFolder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "UmbraStream");
    private readonly Panel options = new() { Dock = DockStyle.Fill, Padding = new Padding(24) };
    private readonly Panel working = new() { Dock = DockStyle.Fill, Padding = new Padding(24), Visible = false };
    private readonly CheckBox server = new() { Text = "UmbraStream Server", Checked = true, AutoSize = true, Font = new Font(SystemFonts.MessageBoxFont!, FontStyle.Bold) };
    private readonly CheckBox player = new() { Text = "UmbraStream Player", Checked = true, AutoSize = true, Font = new Font(SystemFonts.MessageBoxFont!, FontStyle.Bold) };
    private readonly CheckBox desktop = new() { Text = "Crear accesos directos en el escritorio", Checked = true, AutoSize = true };
    private readonly TextBox folder = new() { ReadOnly = true, Width = 380 };
    private readonly Button install = new() { Text = "Instalar", Width = 110, Height = 32 };
    private readonly Label status = new() { AutoSize = true, MaximumSize = new Size(500, 0) };
    private readonly ProgressBar progress = new() { Width = 500, Height = 14, Style = ProgressBarStyle.Marquee };
    private readonly Button finish = new() { Text = "Finalizar", Width = 110, Height = 32, Visible = false };
    private readonly CheckBox launch = new() { Text = "Abrir UmbraStream al terminar", Checked = true, AutoSize = true, Visible = false };

    public SetupWindow()
    {
        Text = "Instalar UmbraStream " + Version;
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(560, 430);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        Font = SystemFonts.MessageBoxFont!;
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (ArgumentException) { }
        folder.Text = ExistingFolder() ?? defaultFolder;

        var flow = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoScroll = true };
        Label Paragraph(string value, float size = 0, FontStyle style = FontStyle.Regular) => new()
        {
            Text = value, AutoSize = true, MaximumSize = new Size(500, 0), Margin = new Padding(0, 0, 0, 10),
            Font = size > 0 ? new Font(SystemFonts.MessageBoxFont!.FontFamily, size, style) : Font
        };
        var change = new Button { Text = "Cambiar…", AutoSize = true };
        change.Click += (_, _) =>
        {
            using var dialog = new FolderBrowserDialog { SelectedPath = folder.Text, Description = "Carpeta de instalación de UmbraStream", UseDescriptionForTitle = true };
            if (dialog.ShowDialog(this) == DialogResult.OK) folder.Text = Path.Combine(dialog.SelectedPath, "UmbraStream");
        };
        var location = new FlowLayoutPanel { AutoSize = true, Margin = new Padding(0, 4, 0, 12) };
        location.Controls.AddRange([folder, change]);
        var buttons = new FlowLayoutPanel { AutoSize = true, FlowDirection = FlowDirection.RightToLeft, Width = 500, Margin = new Padding(0, 8, 0, 0) };
        var cancel = new Button { Text = "Cancelar", Width = 110, Height = 32 };
        cancel.Click += (_, _) => Close();
        install.Click += async (_, _) => await Install();
        buttons.Controls.AddRange([install, cancel]);
        flow.Controls.AddRange([
            Paragraph("Instalar UmbraStream " + Version, 15, FontStyle.Bold),
            Paragraph("Elige qué quieres instalar. Se instala en tu usuario, sin permisos de administrador. Si ya tenías UmbraStream, se actualiza y se conservan tus cuentas, bibliotecas y progreso."),
            server, Paragraph("El servidor multimedia. Organiza tus películas, series, música y fotos y las comparte con tus dispositivos. Aparece como un icono junto al reloj."),
            player, Paragraph("La app para ver tu biblioteca desde este PC o desde otro, sin usar el navegador."),
            desktop, Paragraph("Carpeta de instalación"), location, buttons
        ]);
        options.Controls.Add(flow);

        var steps = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false };
        finish.Click += (_, _) => Finish();
        steps.Controls.AddRange([Paragraph("Instalando UmbraStream", 15, FontStyle.Bold), status, progress, launch, finish]);
        working.Controls.Add(steps);
        Controls.AddRange([working, options]);
        server.CheckedChanged += (_, _) => install.Enabled = server.Checked || player.Checked;
        player.CheckedChanged += (_, _) => install.Enabled = server.Checked || player.Checked;
    }

    private static string? ExistingFolder()
    {
        using var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\NovaStream");
        return key?.GetValue("InstallLocation") as string;
    }

    private void SetStatus(string text) => status.Text = text;

    private async Task Install()
    {
        var target = folder.Text;
        var running = Running(target);
        if (running.Count > 0)
        {
            MessageBox.Show(this, "Cierra antes " + string.Join(" y ", running) + ". En UmbraStream Server usa «Salir de UmbraStream» en el icono junto al reloj.",
                "Instalar UmbraStream", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return;
        }
        options.Visible = false;
        working.Visible = true;
        bool withServer = server.Checked, withPlayer = player.Checked, shortcuts = desktop.Checked;
        try
        {
            await Task.Run(() =>
            {
                Directory.CreateDirectory(target);
                if (withServer)
                {
                    Invoke(() => SetStatus("Copiando UmbraStream Server…"));
                    var destination = Path.Combine(target, "Server");
                    if (Directory.Exists(Path.Combine(destination, "runtime"))) Directory.Delete(Path.Combine(destination, "runtime"), true);
                    Extract("server.zip", destination);
                }
                if (withPlayer)
                {
                    Invoke(() => SetStatus("Copiando UmbraStream Player…"));
                    Extract("player.zip", Path.Combine(target, "Player"));
                }
                Invoke(() => SetStatus("Creando los accesos directos…"));
                var programs = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
                var desktopFolder = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                foreach (var (enabled, name, exe) in new[] {
                    (withServer, "UmbraStream Server", Path.Combine(target, "Server", "NovaStream.exe")),
                    (withPlayer, "UmbraStream Player", Path.Combine(target, "Player", "NovaStream Player.exe")) })
                {
                    if (!enabled) continue;
                    Shortcut(Path.Combine(programs, name + ".lnk"), exe);
                    if (shortcuts) Shortcut(Path.Combine(desktopFolder, name + ".lnk"), exe);
                }
                // Accesos directos con el nombre anterior (NovaStream).
                foreach (var old in new[] { "NovaStream Server.lnk", "NovaStream Player.lnk" })
                    foreach (var folder in new[] { programs, desktopFolder })
                        try { File.Delete(Path.Combine(folder, old)); } catch (IOException) { } catch (UnauthorizedAccessException) { }
                if (withPlayer) RegisterPlayerLink(Path.Combine(target, "Player", "NovaStream Player.exe"));
                RegisterUninstall(target);
            });
            SetStatus("UmbraStream " + Version + " está instalado. Encontrarás UmbraStream Server y UmbraStream Player en el menú Inicio.");
            progress.Style = ProgressBarStyle.Continuous;
            progress.Value = progress.Maximum;
            launch.Text = withServer ? "Abrir UmbraStream Server al terminar" : "Abrir UmbraStream Player al terminar";
            launch.Visible = finish.Visible = true;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or InvalidDataException or InvalidOperationException)
        {
            MessageBox.Show(this, "No se pudo completar la instalación: " + error.Message, "Instalar UmbraStream", MessageBoxButtons.OK, MessageBoxIcon.Error);
            working.Visible = false;
            options.Visible = true;
        }
    }

    private void Finish()
    {
        if (launch.Checked)
        {
            var app = server.Checked ? Path.Combine(folder.Text, "Server", "NovaStream.exe") : Path.Combine(folder.Text, "Player", "NovaStream Player.exe");
            try { Process.Start(new ProcessStartInfo(app) { UseShellExecute = true, WorkingDirectory = Path.GetDirectoryName(app) })?.Dispose(); }
            catch (System.ComponentModel.Win32Exception) { }
        }
        Close();
    }

    private static List<string> Running(string target)
    {
        var names = new List<string>();
        foreach (var (process, name) in new[] { ("NovaStream", "NovaStream Server"), ("NovaStream Player", "NovaStream Player") })
        {
            foreach (var item in Process.GetProcessesByName(process))
            {
                using (item)
                {
                    string? path = null;
                    try { path = item.MainModule?.FileName; }
                    catch (System.ComponentModel.Win32Exception) { }
                    catch (InvalidOperationException) { continue; }
                    if (path is null || path.StartsWith(target, StringComparison.OrdinalIgnoreCase)) { names.Add(name); break; }
                }
            }
        }
        return names;
    }

    private static void Extract(string resource, string destination)
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(resource)
            ?? throw new InvalidOperationException("Este instalador está incompleto (" + resource + ").");
        using var zip = new ZipArchive(stream, ZipArchiveMode.Read);
        var root = Path.GetFullPath(destination) + Path.DirectorySeparatorChar;
        foreach (var entry in zip.Entries)
        {
            var path = Path.GetFullPath(Path.Combine(destination, entry.FullName));
            if (!path.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("El paquete contiene una ruta no válida.");
            if (entry.FullName.EndsWith('/')) { Directory.CreateDirectory(path); continue; }
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            entry.ExtractToFile(path, true);
        }
    }

    private static void Shortcut(string link, string target)
    {
        var type = Type.GetTypeFromProgID("WScript.Shell") ?? throw new InvalidOperationException("No se pudo crear el acceso directo.");
        var shell = Activator.CreateInstance(type)!;
        try
        {
            var shortcut = type.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, [link])!;
            var kind = shortcut.GetType();
            kind.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, [target]);
            kind.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, [Path.GetDirectoryName(target)!]);
            kind.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, [target + ",0"]);
            kind.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
            System.Runtime.InteropServices.Marshal.FinalReleaseComObject(shortcut);
        }
        finally { System.Runtime.InteropServices.Marshal.FinalReleaseComObject(shell); }
    }

    private static void RegisterPlayerLink(string exe)
    {
        using var key = Registry.CurrentUser.CreateSubKey(@"Software\Classes\novastream-player");
        key.SetValue("", "URL:UmbraStream Player");
        key.SetValue("URL Protocol", "");
        using var icon = key.CreateSubKey("DefaultIcon");
        icon.SetValue("", "\"" + exe + "\",0");
        using var command = key.CreateSubKey(@"shell\open\command");
        command.SetValue("", "\"" + exe + "\" \"%1\"");
    }

    private static void RegisterUninstall(string target)
    {
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("uninstall.ps1")!)
        using (var reader = new StreamReader(stream))
            File.WriteAllText(Path.Combine(target, "Desinstalar UmbraStream.ps1"), reader.ReadToEnd(), new UTF8Encoding(true));
        try { File.Delete(Path.Combine(target, "Desinstalar NovaStream.ps1")); } catch (IOException) { }
        long size = new DirectoryInfo(target).EnumerateFiles("*", SearchOption.AllDirectories).Sum(file => file.Length) / 1024;
        var icon = File.Exists(Path.Combine(target, "Server", "NovaStream.exe")) ? Path.Combine(target, "Server", "NovaStream.exe") : Path.Combine(target, "Player", "NovaStream Player.exe");
        using var key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\NovaStream");
        key.SetValue("DisplayName", "UmbraStream");
        key.SetValue("DisplayVersion", Version);
        key.SetValue("Publisher", "Mitsuri");
        key.SetValue("DisplayIcon", icon);
        key.SetValue("InstallLocation", target);
        key.SetValue("UninstallString", "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + Path.Combine(target, "Desinstalar UmbraStream.ps1") + "\"");
        key.SetValue("NoModify", 1, RegistryValueKind.DWord);
        key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        key.SetValue("EstimatedSize", (int)Math.Min(size, int.MaxValue), RegistryValueKind.DWord);
    }
}
