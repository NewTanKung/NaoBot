using System.Diagnostics;
using System.IO;
using Microsoft.Win32;

namespace NaoBotSetup.Core;

public static class WindowsInstallRegistration
{
    public const string UninstallKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\NaoBot";
    public const string AppVersion = "2.1.0";

    public static void CreateShortcut(string lnkPath, string targetExe, string workingDir, string iconPath, string description)
    {
        var shellType = Type.GetTypeFromProgID("WScript.Shell");
        if (shellType is null) return;
        dynamic? wsh = Activator.CreateInstance(shellType);
        if (wsh is null) return;

        dynamic shortcut = wsh.CreateShortcut(lnkPath);
        shortcut.TargetPath = targetExe;
        shortcut.WorkingDirectory = workingDir;
        shortcut.IconLocation = $"{iconPath},0";
        shortcut.Description = description;
        shortcut.Save();
    }

    public static void CreateShortcuts(string installDir, bool desktop, bool startMenu)
    {
        var exePath = Path.Combine(installDir, "launcher", "dist", "NaoBotLauncher.exe");
        var iconPath = Path.Combine(installDir, "launcher", "dist", "nao.ico");
        if (!File.Exists(iconPath)) iconPath = exePath;

        if (desktop)
        {
            var lnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "NaoBot.lnk");
            CreateShortcut(lnk, exePath, installDir, iconPath, "NaoBot Launcher (Ollama + Voice + Discord + Swarm)");
        }

        if (startMenu)
        {
            var lnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "NaoBot.lnk");
            CreateShortcut(lnk, exePath, installDir, iconPath, "NaoBot Launcher (Ollama + Voice + Discord + Swarm)");
        }
    }

    public static void RegisterUninstaller(string installDir, string uninstallerExePath)
    {
        using var key = Registry.CurrentUser.CreateSubKey(UninstallKeyPath, writable: true);
        if (key is null) return;

        var iconPath = Path.Combine(installDir, "launcher", "dist", "nao.ico");
        key.SetValue("DisplayName", "NaoBot (Discord AI + Swarm Launcher)");
        key.SetValue("DisplayVersion", AppVersion);
        key.SetValue("Publisher", "NaoBot");
        key.SetValue("InstallLocation", installDir);
        key.SetValue("DisplayIcon", File.Exists(iconPath) ? iconPath : uninstallerExePath);
        key.SetValue("UninstallString", $"\"{uninstallerExePath}\" --uninstall --dir \"{installDir}\"");
        key.SetValue("QuietUninstallString", $"\"{uninstallerExePath}\" --uninstall --dir \"{installDir}\" --silent");
        key.SetValue("NoModify", 1, RegistryValueKind.DWord);
        key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
    }

    public static void RemoveRegistrationAndShortcuts()
    {
        try { Registry.CurrentUser.DeleteSubKeyTree(UninstallKeyPath, throwOnMissingSubKey: false); } catch { }
        try { NaoBotLauncher.Infrastructure.StartupRegistry.SetEnabled(false, string.Empty); } catch { }

        foreach (var path in new[]
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "NaoBot.lnk"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "NaoBot.lnk")
        })
        {
            try { if (File.Exists(path)) File.Delete(path); } catch { }
        }
    }

    public static void StopInstalledLauncherProcesses(string installDir)
    {
        var full = Path.GetFullPath(installDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        foreach (var proc in Process.GetProcessesByName("NaoBotLauncher"))
        {
            try
            {
                var file = proc.MainModule?.FileName;
                if (file is not null && file.StartsWith(full, StringComparison.OrdinalIgnoreCase))
                {
                    proc.Kill(entireProcessTree: true);
                    proc.WaitForExit(4000);
                }
            }
            catch { }
            finally { proc.Dispose(); }
        }
    }

    public static void DeleteDirectoryPreservingOption(string installDir, bool keepUserData, Action<string> log)
    {
        if (!Directory.Exists(installDir)) return;
        foreach (var entry in Directory.EnumerateFileSystemEntries(installDir))
        {
            var name = Path.GetFileName(entry);
            if (keepUserData && (name.Equals("data", StringComparison.OrdinalIgnoreCase)
                                 || name.Equals(".env", StringComparison.OrdinalIgnoreCase)
                                 || name.Equals("config", StringComparison.OrdinalIgnoreCase)))
            {
                log($"เก็บข้อมูลผู้ใช้ไว้: {name}");
                continue;
            }
            if (name.Equals("Uninstall-NaoBot.exe", StringComparison.OrdinalIgnoreCase))
            {
                // Scheduled for self-deletion after exit
                continue;
            }

            try
            {
                if (Directory.Exists(entry)) Directory.Delete(entry, recursive: true);
                else File.Delete(entry);
            }
            catch (Exception ex)
            {
                log($"ลบ {name} ไม่สำเร็จ: {ex.Message}");
            }
        }
    }

    public static void ScheduleSelfDelete(string installDir, string exePath, bool removeEmptyRoot)
    {
        try
        {
            var cmd = removeEmptyRoot
                ? $"/c timeout /t 2 >nul & del /f /q \"{exePath}\" >nul 2>&1 & rmdir \"{installDir}\" >nul 2>&1"
                : $"/c timeout /t 2 >nul & del /f /q \"{exePath}\" >nul 2>&1";
            Process.Start(new ProcessStartInfo("cmd.exe", cmd) { CreateNoWindow = true, UseShellExecute = false });
        }
        catch { }
    }
}
