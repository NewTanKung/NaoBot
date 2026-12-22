using System.Diagnostics;
using System.IO;
using System.Text;
using System.Windows;
using NaoBotLauncher.Infrastructure;
using NaoBotLauncher.Swarm;
using NaoBotSetup.Core;
using WinForms = System.Windows.Forms;

namespace NaoBotSetup;

public sealed record PrereqRow(string DisplayName, string StatusText, string VersionOrNote, string WingetId, bool Installed, bool Optional);

public partial class MainWindow : Window
{
    private readonly bool _uninstallMode;
    private readonly bool _silent;
    private readonly string _initialDir;

    private int _step = 1;
    private bool _installSucceeded;
    private bool _isBusy;
    private DecryptedPairingBundle? _pairedBundle;
    private IReadOnlyList<PrerequisiteStatus> _lastPrereqs = [];

    public MainWindow(bool uninstallMode, bool silent, string initialDir)
    {
        _uninstallMode = uninstallMode;
        _silent = silent;
        _initialDir = initialDir;

        InitializeComponent();
        SourceInitialized += (_, _) => WindowThemeHelper.ApplyDarkTitleBar(this);

        if (_uninstallMode)
        {
            HeaderTitle.Text = "ถอนการติดตั้ง NaoBot";
            HeaderSubtitle.Text = "ลบไฟล์โปรแกรม, Shortcut และรายการติดตั้งออกจาก Windows";
            Step1Panel.Visibility = Visibility.Collapsed;
            UninstallPanel.Visibility = Visibility.Visible;
            FooterPanel.Visibility = Visibility.Collapsed;
            UninstallPathText.Text = $"ตำแหน่งติดตั้ง: {_initialDir}";

            if (_silent)
            {
                Loaded += async (_, _) => await RunUninstallAsync(keepUserData: true, closeAfter: true);
            }
            return;
        }

        InstallPathBox.Text = _initialDir;
        PayloadNoticeText.Text = PayloadExtractor.HasEmbeddedPayload()
            ? "พบไฟล์แพ็กเกจ NaoBot ครบในตัวติดตั้ง พร้อมติดตั้งแบบออฟไลน์ในส่วนแอปและ Launcher"
            : "โหมด Development Build: ยังไม่พบ embedded payload.zip (สร้างผ่าน .\\scripts\\build-installer.ps1)";
    }

    private void BrowseBtn_Click(object sender, RoutedEventArgs e)
    {
        using var dlg = new WinForms.FolderBrowserDialog
        {
            Description = "เลือกโฟลเดอร์สำหรับติดตั้ง NaoBot",
            SelectedPath = InstallPathBox.Text,
            ShowNewFolderButton = true
        };
        if (dlg.ShowDialog() == WinForms.DialogResult.OK)
        {
            InstallPathBox.Text = dlg.SelectedPath;
        }
    }

    private async void RefreshPrereqBtn_Click(object sender, RoutedEventArgs e) => await LoadPrerequisitesAsync();

    private async Task LoadPrerequisitesAsync()
    {
        RefreshPrereqBtn.IsEnabled = false;
        InstallMissingBtn.IsEnabled = false;
        PrereqStatusText.Text = "กำลังตรวจสอบโปรแกรมในเครื่อง...";
        try
        {
            _lastPrereqs = await PrerequisiteDetector.CheckAllAsync();
            PrereqList.ItemsSource = _lastPrereqs.Select(p => new PrereqRow(
                p.DisplayName,
                p.Installed ? "✅ พร้อมใช้งาน" : (p.Optional ? "ℹ️ ไม่มี (optional)" : "⚠️ ยังไม่ติดตั้ง"),
                p.VersionOrNote,
                p.WingetId,
                p.Installed,
                p.Optional)).ToList();

            var missingRequired = _lastPrereqs.Where(p => !p.Installed && !p.Optional).ToList();
            PrereqStatusText.Text = missingRequired.Count == 0
                ? "โปรแกรมจำเป็นพร้อมครบทุกตัวแล้ว กดถัดไปได้เลย!"
                : $"พบรายการที่ยังไม่ได้ติดตั้ง {missingRequired.Count} รายการ — กด 'ติดตั้งที่ขาดทั้งหมด (winget)' ได้เลย";
            InstallMissingBtn.IsEnabled = missingRequired.Count > 0;
        }
        finally
        {
            RefreshPrereqBtn.IsEnabled = true;
        }
    }

    private async void InstallMissingBtn_Click(object sender, RoutedEventArgs e)
    {
        var missing = _lastPrereqs.Where(p => !p.Installed && !p.Optional && !string.IsNullOrEmpty(p.WingetId)).ToList();
        if (missing.Count == 0) return;

        if (!await PrerequisiteDetector.HasWingetAsync())
        {
            PrereqStatusText.Text = "ไม่พบคำสั่ง winget ในเครื่องนี้ กรุณาติดตั้งเครื่องมือที่ขาดด้วยตัวเองแล้วกด 'ตรวจสอบอีกครั้ง'";
            return;
        }

        InstallMissingBtn.IsEnabled = false;
        RefreshPrereqBtn.IsEnabled = false;
        NextBtn.IsEnabled = false;
        try
        {
            foreach (var item in missing)
            {
                PrereqStatusText.Text = $"กำลังติดตั้ง {item.DisplayName}...";
                await PrerequisiteDetector.InstallViaWingetAsync(item.WingetId, msg =>
                    Dispatcher.BeginInvoke(() => PrereqStatusText.Text = $"{item.DisplayName}: {msg}"));
            }
            await LoadPrerequisitesAsync();
        }
        finally
        {
            RefreshPrereqBtn.IsEnabled = true;
            NextBtn.IsEnabled = true;
        }
    }

    private void SetupMode_Changed(object sender, RoutedEventArgs e)
    {
        if (ModeNewBox is null || ModeJoinBox is null) return;
        bool isJoin = ModeJoinRadio.IsChecked == true;
        ModeNewBox.IsEnabled = !isJoin;
        ModeJoinBox.IsEnabled = isJoin;
    }

    private void KeepExistingEnv_Changed(object sender, RoutedEventArgs e)
    {
        bool keep = KeepExistingEnvCheck.IsChecked == true;
        DiscordTokenBox.IsEnabled = !keep;
        DiscordClientIdBox.IsEnabled = !keep;
        BotNameBox.IsEnabled = !keep;
        OllamaModelBox.IsEnabled = !keep;
    }

    private async void ScanLanBtn_Click(object sender, RoutedEventArgs e)
    {
        ScanLanBtn.IsEnabled = false;
        PairStatusText.Text = "กำลังสแกน LAN...";
        try
        {
            var hosts = await SwarmDiscovery.ScanForPairingHostsAsync(18764, 3500);
            if (hosts.Count == 0)
            {
                PairStatusText.Text = "ไม่พบบน LAN (กรอก IP:Port ได้เอง)";
            }
            else
            {
                PairHostBox.Text = hosts[0].Endpoint;
                PairStatusText.Text = $"พบ {hosts[0].NodeName}!";
            }
        }
        finally
        {
            ScanLanBtn.IsEnabled = true;
        }
    }

    private async void PairFetchBtn_Click(object sender, RoutedEventArgs e)
    {
        PairFetchBtn.IsEnabled = false;
        PairStatusText.Text = "กำลังเชื่อมต่อและถอดรหัส...";
        try
        {
            _pairedBundle = await SwarmPairingManager.JoinClusterWithCodeAsync(
                PairHostBox.Text,
                PairCodeBox.Text,
                Guid.NewGuid().ToString("N"),
                Environment.MachineName,
                18765);
            PairStatusText.Text = $"✅ จับคู่กับ {_pairedBundle.PrimaryNodeName} สำเร็จ!";
        }
        catch (Exception ex)
        {
            _pairedBundle = null;
            PairStatusText.Text = $"❌ {ex.Message}";
        }
        finally
        {
            PairFetchBtn.IsEnabled = true;
        }
    }

    private void BackBtn_Click(object sender, RoutedEventArgs e)
    {
        if (_isBusy || _step <= 1 || _step >= 4) return;
        ShowStep(_step - 1);
    }

    private void CancelBtn_Click(object sender, RoutedEventArgs e)
    {
        if (_isBusy) return;
        Close();
    }

    private async void NextBtn_Click(object sender, RoutedEventArgs e)
    {
        if (_isBusy) return;

        if (_step == 1)
        {
            if (string.IsNullOrWhiteSpace(InstallPathBox.Text))
            {
                MessageBox.Show("กรุณาเลือกโฟลเดอร์ติดตั้ง", "NaoBot Setup", MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }
            ShowStep(2);
            await LoadPrerequisitesAsync();
            return;
        }

        if (_step == 2)
        {
            var existingEnv = File.Exists(Path.Combine(InstallPathBox.Text.Trim(), ".env"));
            KeepExistingEnvCheck.Visibility = existingEnv ? Visibility.Visible : Visibility.Collapsed;
            KeepExistingEnvCheck.IsChecked = existingEnv;
            ShowStep(3);
            return;
        }

        if (_step == 3)
        {
            if (ModeJoinRadio.IsChecked == true && _pairedBundle is null)
            {
                MessageBox.Show("กรุณากด 'ทดสอบ & ดึงการตั้งค่า' เพื่อจับคู่กับเครื่องหลักด้วย Pairing Code 6 หลักก่อนติดตั้ง", "NaoBot Setup", MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }
            ShowStep(4);
            await RunInstallationAsync();
            return;
        }

        if (_step == 5)
        {
            if (_installSucceeded && LaunchNowCheck.IsChecked == true)
            {
                var installDir = InstallPathBox.Text.Trim();
                var launcherExe = Path.Combine(installDir, "launcher", "dist", "NaoBotLauncher.exe");
                if (File.Exists(launcherExe))
                {
                    try
                    {
                        Process.Start(new ProcessStartInfo(launcherExe)
                        {
                            WorkingDirectory = installDir,
                            UseShellExecute = true
                        });
                    }
                    catch { }
                }
            }
            Close();
        }
    }

    private void ShowStep(int step)
    {
        _step = step;
        Step1Panel.Visibility = step == 1 ? Visibility.Visible : Visibility.Collapsed;
        Step2Panel.Visibility = step == 2 ? Visibility.Visible : Visibility.Collapsed;
        Step3Panel.Visibility = step == 3 ? Visibility.Visible : Visibility.Collapsed;
        Step4Panel.Visibility = step == 4 ? Visibility.Visible : Visibility.Collapsed;
        Step5Panel.Visibility = step == 5 ? Visibility.Visible : Visibility.Collapsed;

        BackBtn.IsEnabled = step is 2 or 3;
        CancelBtn.Visibility = step == 5 ? Visibility.Collapsed : Visibility.Visible;
        NextBtn.Content = step switch
        {
            3 => "เริ่มติดตั้ง",
            5 => "เสร็จสิ้น",
            _ => "ถัดไป →"
        };
        NextBtn.IsEnabled = step != 4;
    }

    private void AppendInstallLog(string line)
    {
        Dispatcher.BeginInvoke(() =>
        {
            InstallLogBox.AppendText($"[{DateTime.Now:HH:mm:ss}] {line}{Environment.NewLine}");
            InstallLogBox.ScrollToEnd();
        });
    }

    private async Task RunInstallationAsync()
    {
        _isBusy = true;
        var installDir = InstallPathBox.Text.Trim();
        var setupVoice = SetupVoiceCheck.IsChecked == true;
        var pullModel = PullOllamaModelCheck.IsChecked == true;
        var isJoin = ModeJoinRadio.IsChecked == true;
        var enableSwarmNew = EnableSwarmOnNewCheck.IsChecked == true;
        var keepExistingEnv = KeepExistingEnvCheck.IsChecked == true;
        var desktopShortcut = DesktopShortcutCheck.IsChecked == true;
        var startMenuShortcut = StartMenuShortcutCheck.IsChecked == true;
        var startWithWindows = StartWithWindowsCheck.IsChecked == true;

        var token = DiscordTokenBox.Text;
        var clientId = DiscordClientIdBox.Text;
        var botName = BotNameBox.Text;
        var ollamaModel = OllamaModelBox.Text;

        try
        {
            // 1. Stop any old installed launcher
            InstallStageText.Text = "ขั้นตอน 4/5 — กำลังแตกไฟล์โปรแกรม...";
            InstallProgress.Value = 10;
            WindowsInstallRegistration.StopInstalledLauncherProcesses(installDir);

            using var payloadStream = PayloadExtractor.OpenEmbeddedPayload();
            if (payloadStream is null)
            {
                throw new InvalidOperationException("ไม่พบ payload.zip ในตัวติดตั้ง กรุณาคอมไพล์ด้วย .\\scripts\\build-installer.ps1");
            }
            int files = await PayloadExtractor.ExtractZipToDirectoryAsync(
                payloadStream, installDir, preserveExistingUserData: true, log: AppendInstallLog);
            AppendInstallLog($"แตกไฟล์โปรแกรมเรียบร้อย ({files} ไฟล์)");
            InstallProgress.Value = 30;

            // 2. Write .env and Swarm settings
            InstallStageText.Text = "ขั้นตอน 4/5 — กำลังบันทึกการตั้งค่า...";
            if (isJoin && _pairedBundle is not null)
            {
                if (!string.IsNullOrEmpty(_pairedBundle.EnvContent))
                {
                    await File.WriteAllTextAsync(Path.Combine(installDir, ".env"), _pairedBundle.EnvContent, Encoding.UTF8);
                }
                if (!string.IsNullOrEmpty(_pairedBundle.InitialSyncZipBase64))
                {
                    var syncVer = await SwarmStateSync.ApplySyncBundleAsync(installDir, Convert.FromBase64String(_pairedBundle.InitialSyncZipBase64));
                    AppendInstallLog($"ซิงก์ฐานข้อมูลเริ่มต้นจากเครื่องหลักสำเร็จ (v:{syncVer})");
                }
                EnvAndConfigWriter.WriteLauncherSettings(
                    installDir,
                    swarmEnabled: true,
                    clusterKey: _pairedBundle.ClusterKey,
                    manualPeer: _pairedBundle.PrimaryAddress);
                AppendInstallLog($"ตั้งค่า Swarm เพื่อเชื่อมกับ {_pairedBundle.PrimaryNodeName} เรียบร้อย");
            }
            else
            {
                EnvAndConfigWriter.WriteOrUpdateEnv(installDir, token, clientId, botName, ollamaModel, keepExistingEnv);
                EnvAndConfigWriter.WriteLauncherSettings(installDir, swarmEnabled: enableSwarmNew);
                AppendInstallLog("บันทึก .env และ launcher-settings.json เรียบร้อย");
            }
            InstallProgress.Value = 45;

            // 3. Install Node dependencies in bot/
            PrerequisiteDetector.RefreshProcessPathFromRegistry();
            InstallStageText.Text = "ขั้นตอน 4/5 — กำลังติดตั้ง dependencies ฝั่ง Bot (npm)...";
            var botDir = Path.Combine(installDir, "bot");
            var npmOk = await RunShellAsync("cmd.exe", "/c npm.cmd ci --omit=dev", botDir);
            if (!npmOk)
            {
                AppendInstallLog("npm ci ไม่สำเร็จ — ลอง npm install --omit=dev แทน...");
                npmOk = await RunShellAsync("cmd.exe", "/c npm.cmd install --omit=dev", botDir);
            }
            if (!npmOk)
            {
                AppendInstallLog("[WARN] ติดตั้ง npm packages ไม่สมบูรณ์ (ตรวจ Node.js หรืออินเทอร์เน็ตแล้วรันใหม่ได้)");
            }
            InstallProgress.Value = 65;

            // 4. Optional Voice-Service Python environment
            if (setupVoice)
            {
                InstallStageText.Text = "ขั้นตอน 4/5 — กำลังตั้งค่า Voice-Service (uv/Python 3.11)...";
                var voiceDir = Path.Combine(installDir, "voice-service");
                if (Directory.Exists(voiceDir))
                {
                    await RunShellAsync("cmd.exe", "/c uv venv --python 3.11 --clear", voiceDir);
                    await RunShellAsync("cmd.exe", "/c uv pip install -r pyproject.toml", voiceDir);
                    var venvPy = Path.Combine(voiceDir, ".venv", "Scripts", "python.exe");
                    if (File.Exists(venvPy))
                    {
                        await RunShellAsync(venvPy, "scripts/download_models.py", voiceDir);
                    }
                }
            }
            InstallProgress.Value = 82;

            // 5. Optional Ollama model pull
            if (pullModel && !string.IsNullOrWhiteSpace(ollamaModel))
            {
                var ollamaExe = PrerequisiteDetector.ResolveOllamaPath();
                if (ollamaExe is not null)
                {
                    InstallStageText.Text = $"ขั้นตอน 4/5 — กำลังดาวน์โหลดโมเดล {ollamaModel}...";
                    await RunShellAsync(ollamaExe, $"pull {ollamaModel.Trim()}", installDir);
                }
            }
            InstallProgress.Value = 92;

            // 6. Register uninstaller + shortcuts + startup
            InstallStageText.Text = "ขั้นตอน 4/5 — กำลังสร้าง Shortcut และจดทะเบียนแอปใน Windows...";
            var currentExe = Environment.ProcessPath;
            var uninstallerPath = Path.Combine(installDir, "Uninstall-NaoBot.exe");
            if (!string.IsNullOrEmpty(currentExe) && File.Exists(currentExe))
            {
                File.Copy(currentExe, uninstallerPath, overwrite: true);
            }
            WindowsInstallRegistration.RegisterUninstaller(installDir, uninstallerPath);
            WindowsInstallRegistration.CreateShortcuts(installDir, desktopShortcut, startMenuShortcut);
            if (startWithWindows)
            {
                var launcherExe = Path.Combine(installDir, "launcher", "dist", "NaoBotLauncher.exe");
                StartupRegistry.SetEnabled(true, launcherExe);
            }

            InstallProgress.Value = 100;
            _installSucceeded = true;
            FinishSummaryText.Text = isJoin && _pairedBundle is not null
                ? $"ติดตั้งและเข้าร่วม Swarm ของ '{_pairedBundle.PrimaryNodeName}' สำเร็จแล้ว\nตำแหน่ง: {installDir}"
                : $"ติดตั้ง NaoBot เรียบร้อยแล้วที่:\n{installDir}\nสามารถเปิดจาก Shortcut 'NaoBot' บน Desktop หรือ Start Menu ได้ทันที";
            ShowStep(5);
        }
        catch (Exception ex)
        {
            AppendInstallLog($"[ERROR] {ex.Message}");
            InstallStageText.Text = "ติดตั้งไม่สำเร็จ";
            MessageBox.Show($"เกิดข้อผิดพลาดระหว่างติดตั้ง:\n{ex.Message}", "NaoBot Setup", MessageBoxButton.OK, MessageBoxImage.Error);
            CancelBtn.Visibility = Visibility.Visible;
            BackBtn.IsEnabled = true;
        }
        finally
        {
            _isBusy = false;
        }
    }

    private async Task<bool> RunShellAsync(string fileName, string args, string workingDir)
    {
        AppendInstallLog($"> {fileName} {args}");
        try
        {
            var psi = new ProcessStartInfo(fileName, args)
            {
                WorkingDirectory = workingDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8
            };
            using var proc = new Process { StartInfo = psi };
            proc.OutputDataReceived += (_, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) AppendInstallLog(e.Data); };
            proc.ErrorDataReceived += (_, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) AppendInstallLog(e.Data); };
            if (!proc.Start()) return false;
            proc.BeginOutputReadLine();
            proc.BeginErrorReadLine();
            await proc.WaitForExitAsync().ConfigureAwait(false);
            return proc.ExitCode == 0;
        }
        catch (Exception ex)
        {
            AppendInstallLog($"[WARN] {ex.Message}");
            return false;
        }
    }

    private async void ConfirmUninstallBtn_Click(object sender, RoutedEventArgs e)
    {
        await RunUninstallAsync(KeepUserDataCheck.IsChecked == true, closeAfter: false);
    }

    private async Task RunUninstallAsync(bool keepUserData, bool closeAfter)
    {
        ConfirmUninstallBtn.IsEnabled = false;
        KeepUserDataCheck.IsEnabled = false;
        UninstallStatusText.Text = "กำลังหยุดโปรแกรมและถอนการติดตั้ง...";
        await Task.Run(() =>
        {
            WindowsInstallRegistration.StopInstalledLauncherProcesses(_initialDir);
            WindowsInstallRegistration.RemoveRegistrationAndShortcuts();
            WindowsInstallRegistration.DeleteDirectoryPreservingOption(_initialDir, keepUserData, msg =>
                Dispatcher.BeginInvoke(() => UninstallStatusText.Text = msg));
        });

        var currentExe = Environment.ProcessPath;
        if (!string.IsNullOrEmpty(currentExe) && currentExe.StartsWith(_initialDir, StringComparison.OrdinalIgnoreCase))
        {
            WindowsInstallRegistration.ScheduleSelfDelete(_initialDir, currentExe, removeEmptyRoot: !keepUserData);
        }

        UninstallStatusText.Text = "✅ ถอนการติดตั้ง NaoBot เรียบร้อยแล้ว";
        ConfirmUninstallBtn.Visibility = Visibility.Collapsed;
        if (closeAfter)
        {
            Close();
        }
        else
        {
            MessageBox.Show("ถอนการติดตั้ง NaoBot เรียบร้อยแล้ว", "NaoBot Uninstall", MessageBoxButton.OK, MessageBoxImage.Information);
            Close();
        }
    }
}
