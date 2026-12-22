using System.Runtime.InteropServices;
using System.Text;

namespace NaoBotLauncher.Updater;

public static class DpapiSecretStore
{
    private const int CRYPTPROTECT_UI_FORBIDDEN = 0x1;
    private static readonly byte[] EntropyBytes = Encoding.UTF8.GetBytes("NaoBotLauncher.GitHubToken.v1");

    public static string ProtectToBase64(string? plaintext)
    {
        if (string.IsNullOrEmpty(plaintext)) return string.Empty;
        var input = Encoding.UTF8.GetBytes(plaintext);
        var inBlob = CreateBlob(input);
        var entBlob = CreateBlob(EntropyBytes);
        var outBlob = new DATA_BLOB();

        try
        {
            if (!CryptProtectData(ref inBlob, "NaoBotGitHubToken", ref entBlob, IntPtr.Zero, IntPtr.Zero, CRYPTPROTECT_UI_FORBIDDEN, ref outBlob))
            {
                throw new InvalidOperationException($"DPAPI CryptProtectData failed (error {Marshal.GetLastWin32Error()}).");
            }
            var encrypted = new byte[outBlob.cbData];
            Marshal.Copy(outBlob.pbData, encrypted, 0, outBlob.cbData);
            return Convert.ToBase64String(encrypted);
        }
        finally
        {
            FreeInputBlob(inBlob);
            FreeInputBlob(entBlob);
            if (outBlob.pbData != IntPtr.Zero) LocalFree(outBlob.pbData);
        }
    }

    public static string UnprotectFromBase64(string? base64Cipher)
    {
        if (string.IsNullOrWhiteSpace(base64Cipher)) return string.Empty;
        try
        {
            var cipher = Convert.FromBase64String(base64Cipher.Trim());
            var inBlob = CreateBlob(cipher);
            var entBlob = CreateBlob(EntropyBytes);
            var outBlob = new DATA_BLOB();
            IntPtr descPtr = IntPtr.Zero;

            try
            {
                if (!CryptUnprotectData(ref inBlob, ref descPtr, ref entBlob, IntPtr.Zero, IntPtr.Zero, CRYPTPROTECT_UI_FORBIDDEN, ref outBlob))
                {
                    return string.Empty;
                }
                var plain = new byte[outBlob.cbData];
                Marshal.Copy(outBlob.pbData, plain, 0, outBlob.cbData);
                return Encoding.UTF8.GetString(plain);
            }
            finally
            {
                FreeInputBlob(inBlob);
                FreeInputBlob(entBlob);
                if (descPtr != IntPtr.Zero) LocalFree(descPtr);
                if (outBlob.pbData != IntPtr.Zero) LocalFree(outBlob.pbData);
            }
        }
        catch
        {
            return string.Empty;
        }
    }

    private static DATA_BLOB CreateBlob(byte[] bytes)
    {
        var ptr = Marshal.AllocHGlobal(bytes.Length);
        Marshal.Copy(bytes, 0, ptr, bytes.Length);
        return new DATA_BLOB { cbData = bytes.Length, pbData = ptr };
    }

    private static void FreeInputBlob(DATA_BLOB blob)
    {
        if (blob.pbData != IntPtr.Zero) Marshal.FreeHGlobal(blob.pbData);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DATA_BLOB
    {
        public int cbData;
        public IntPtr pbData;
    }

    [DllImport("crypt32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CryptProtectData(
        ref DATA_BLOB pDataIn,
        string? szDataDescr,
        ref DATA_BLOB pOptionalEntropy,
        IntPtr pvReserved,
        IntPtr pPromptStruct,
        int dwFlags,
        ref DATA_BLOB pDataOut);

    [DllImport("crypt32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CryptUnprotectData(
        ref DATA_BLOB pDataIn,
        ref IntPtr ppszDataDescr,
        ref DATA_BLOB pOptionalEntropy,
        IntPtr pvReserved,
        IntPtr pPromptStruct,
        int dwFlags,
        ref DATA_BLOB pDataOut);

    [DllImport("kernel32.dll")]
    private static extern IntPtr LocalFree(IntPtr hMem);
}
