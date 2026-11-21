using System.Diagnostics;
using System.Drawing;
using System.Text.Json;

namespace UmbraStream;

internal sealed record UpdateReply(string? State, string? Version, string? Notes, string? Error, string? Work, string? Node, string? Script);

internal sealed class UpdateCommand(string runtime)
{
    private static ProcessStartInfo StartInfo(string node, string script, params string[] arguments)
    {
        var start = new ProcessStartInfo(node) { UseShellExecute = false, CreateNoWindow = true };
        start.ArgumentList.Add(script);
        foreach (var argument in arguments) start.ArgumentList.Add(argument);
        start.Environment.Remove("NODE_OPTIONS");
        start.Environment.Remove("NODE_PATH");
        return start;
    }

    public async Task<UpdateReply> Request(params string[] arguments)
    {
        var start = StartInfo(Path.Combine(runtime, "bin", "node.exe"), Path.Combine(runtime, "scripts", "update.mjs"), arguments);
        start.RedirectStandardOutput = true;
        using var process = Process.Start(start) ?? throw new InvalidOperationException("No se abrió el asistente de actualización.");
        string output = await process.StandardOutput.ReadToEndAsync();
        await process.WaitForExitAsync();
        var reply = JsonSerializer.Deserialize<UpdateReply>(output, JsonSerializerOptions.Web);
        if (reply is null || reply.Error is not null || process.ExitCode != 0)
            throw new InvalidOperationException(reply?.Error ?? "No se pudo consultar la actualización.");
        return reply;
    }

    public static void Apply(UpdateReply reply)
    {
        if (reply is not { Node: not null, Script: not null, Work: not null })
            throw new InvalidOperationException("No se pudo preparar la instalación.");
        var start = StartInfo(reply.Node, reply.Script, "apply", reply.Work);
        start.WorkingDirectory = reply.Work;
        using var process = Process.Start(start) ?? throw new InvalidOperationException("No se abrió el instalador.");
    }
}

internal sealed class UpdateProgress : Form
{
    private readonly Label message = new() { AutoSize = true, Left = 20, Top = 20 };

    public UpdateProgress()
    {
        Text = "Actualizaciones de UmbraStream";
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(390, 86);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        StartPosition = FormStartPosition.CenterScreen;
        ControlBox = false;
        var progress = new ProgressBar { Left = 20, Top = 49, Width = 350, Height = 10, Style = ProgressBarStyle.Marquee };
        Controls.AddRange([message, progress]);
    }

    public void Display(string text)
    {
        message.Text = text;
        Show();
        Activate();
    }
}

internal sealed class UpdateStartup
{
    private readonly string status;

    private UpdateStartup(string status) { this.status = status; }

    public static UpdateStartup? Read()
    {
        string[] arguments = Environment.GetCommandLineArgs();
        int marker = Array.IndexOf(arguments, "--nova-update-status");
        return marker >= 0 && marker + 1 < arguments.Length ? new UpdateStartup(arguments[marker + 1]) : null;
    }

    public void Report(string state)
    {
        string pending = status + ".tmp";
        try
        {
            File.WriteAllText(pending, JsonSerializer.Serialize(new { pid = Environment.ProcessId, state }));
            File.Move(pending, status, true);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }
}
