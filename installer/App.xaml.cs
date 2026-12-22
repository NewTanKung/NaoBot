using System.IO;
using System.Windows;

namespace NaoBotSetup;

public partial class App : Application
{
    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        bool uninstallMode = false;
        bool silent = false;
        string? targetDir = null;

        for (int i = 0; i < e.Args.Length; i++)
        {
            if (string.Equals(e.Args[i], "--uninstall", StringComparison.OrdinalIgnoreCase))
                uninstallMode = true;
            else if (string.Equals(e.Args[i], "--silent", StringComparison.OrdinalIgnoreCase))
                silent = true;
            else if (string.Equals(e.Args[i], "--dir", StringComparison.OrdinalIgnoreCase) && i + 1 < e.Args.Length)
                targetDir = e.Args[++i];
        }

        if (string.IsNullOrWhiteSpace(targetDir))
        {
            targetDir = uninstallMode
                ? Path.GetDirectoryName(Environment.ProcessPath ?? AppContext.BaseDirectory)
                  ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "NaoBot")
                : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "NaoBot");
        }

        var win = new MainWindow(uninstallMode, silent, targetDir);
        MainWindow = win;
        win.Show();
    }
}
