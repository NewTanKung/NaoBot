using System.IO;
using System.Windows;
using NaoBotLauncher.Services;
using Drawing = System.Drawing;
using WinForms = System.Windows.Forms;

namespace NaoBotLauncher.UI;

public sealed class TrayController : IDisposable
{
    private readonly WinForms.NotifyIcon _notifyIcon;
    private readonly WinForms.ContextMenuStrip _menu;
    private readonly Drawing.Icon _icon;
    private bool _disposed;

    public event Action? OpenWindowRequested;
    public event Action? StartAllRequested;
    public event Action? StopAllRequested;
    public event Action? RestartBotRequested;
    public event Action? OpenDashboardRequested;
    public event Action? ExitRequested;

    public TrayController(string botName)
    {
        _icon = LoadTrayIcon();
        _menu = new WinForms.ContextMenuStrip();

        var openItem = new WinForms.ToolStripMenuItem("เปิดหน้าต่าง NaoBot Launcher")
        {
            Font = new Drawing.Font("Segoe UI", 9f, Drawing.FontStyle.Bold)
        };
        openItem.Click += (_, _) => OpenWindowRequested?.Invoke();

        var startAllItem = new WinForms.ToolStripMenuItem("เริ่มทั้งหมด (Start All)");
        startAllItem.Click += (_, _) => StartAllRequested?.Invoke();

        var stopAllItem = new WinForms.ToolStripMenuItem("หยุดทั้งหมด (Stop All)");
        stopAllItem.Click += (_, _) => StopAllRequested?.Invoke();

        var restartBotItem = new WinForms.ToolStripMenuItem("รีสตาร์ต Discord Bot");
        restartBotItem.Click += (_, _) => RestartBotRequested?.Invoke();

        var dashboardItem = new WinForms.ToolStripMenuItem("เปิด Web Dashboard");
        dashboardItem.Click += (_, _) => OpenDashboardRequested?.Invoke();

        var exitItem = new WinForms.ToolStripMenuItem("ปิดทั้งหมด & ออกจากโปรแกรม");
        exitItem.Click += (_, _) => ExitRequested?.Invoke();

        _menu.Items.Add(openItem);
        _menu.Items.Add(new WinForms.ToolStripSeparator());
        _menu.Items.Add(startAllItem);
        _menu.Items.Add(stopAllItem);
        _menu.Items.Add(restartBotItem);
        _menu.Items.Add(new WinForms.ToolStripSeparator());
        _menu.Items.Add(dashboardItem);
        _menu.Items.Add(new WinForms.ToolStripSeparator());
        _menu.Items.Add(exitItem);

        _notifyIcon = new WinForms.NotifyIcon
        {
            Icon = _icon,
            Visible = true,
            ContextMenuStrip = _menu,
            Text = ClampTooltip($"NaoBot ({botName}) - กำลังเริ่มต้น")
        };

        _notifyIcon.DoubleClick += (_, _) => OpenWindowRequested?.Invoke();
    }

    public void UpdateTooltip(ServiceSnapshot ollama, ServiceSnapshot voice, ServiceSnapshot bot)
    {
        if (_disposed) return;
        var text = $"NaoBot | Ollama:{ShortState(ollama.State)} Voice:{ShortState(voice.State)} Bot:{ShortState(bot.State)}";
        _notifyIcon.Text = ClampTooltip(text);
    }

    public void ShowBalloon(string title, string message, bool isError = false)
    {
        if (_disposed) return;
        try
        {
            _notifyIcon.ShowBalloonTip(
                3500,
                title,
                message,
                isError ? WinForms.ToolTipIcon.Error : WinForms.ToolTipIcon.Info);
        }
        catch
        {
            // Ignore balloon notification failures on restricted sessions.
        }
    }

    private static string ShortState(ServiceRunState state) => state switch
    {
        ServiceRunState.Running => "ON",
        ServiceRunState.External => "EXT",
        ServiceRunState.Starting => "INIT",
        ServiceRunState.Building => "BLD",
        ServiceRunState.Stopping => "STOP",
        ServiceRunState.Error => "ERR",
        _ => "OFF"
    };

    private static string ClampTooltip(string text) =>
        text.Length > 63 ? text[..63] : text;

    private static Drawing.Icon LoadTrayIcon()
    {
        try
        {
            var packUri = new Uri("pack://application:,,,/Assets/nao.ico", UriKind.Absolute);
            var streamInfo = Application.GetResourceStream(packUri);
            if (streamInfo?.Stream is not null)
            {
                using var s = streamInfo.Stream;
                return new Drawing.Icon(s, 32, 32);
            }
        }
        catch
        {
            // Fall through to disk icon fallback.
        }

        try
        {
            var diskPath = Path.Combine(AppContext.BaseDirectory, "nao.ico");
            if (File.Exists(diskPath))
            {
                return new Drawing.Icon(diskPath, 32, 32);
            }
        }
        catch
        {
            // Fall through to system icon fallback.
        }

        return (Drawing.Icon)Drawing.SystemIcons.Application.Clone();
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        _notifyIcon.Visible = false;
        _notifyIcon.Dispose();
        _menu.Dispose();
        _icon.Dispose();
    }
}
