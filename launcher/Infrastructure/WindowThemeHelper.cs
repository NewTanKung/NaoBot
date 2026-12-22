using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;

namespace NaoBotLauncher.Infrastructure;

public static class WindowThemeHelper
{
    private const int DWMWA_USE_IMMUTABLE_DARK_MODE_BEFORE_20H1 = 19;
    private const int DWMWA_USE_IMMUTABLE_DARK_MODE = 20;

    public static void ApplyDarkTitleBar(Window window)
    {
        try
        {
            var hwnd = new WindowInteropHelper(window).Handle;
            if (hwnd == IntPtr.Zero) return;

            int useDark = 1;
            int hr = DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMUTABLE_DARK_MODE, ref useDark, sizeof(int));
            if (hr != 0)
            {
                DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMUTABLE_DARK_MODE_BEFORE_20H1, ref useDark, sizeof(int));
            }
        }
        catch
        {
            // Ignore on older OS versions where DWM attribute is unavailable.
        }
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int dwAttribute, ref int pvAttribute, int cbAttribute);
}
