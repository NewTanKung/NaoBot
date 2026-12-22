using System.IO;

namespace NaoBotLauncher.Services;

public static class BuildFreshnessChecker
{
    public static (bool NeedsBuild, string Reason) Check(string botDir)
    {
        var distEntry = Path.Combine(botDir, "dist", "index.js");
        if (!File.Exists(distEntry))
        {
            return (true, "ยังไม่มีไฟล์ dist/index.js");
        }

        var distTime = File.GetLastWriteTimeUtc(distEntry);

        foreach (var configFile in new[] { "tsconfig.json", "package.json" })
        {
            var path = Path.Combine(botDir, configFile);
            if (File.Exists(path) && File.GetLastWriteTimeUtc(path) > distTime)
            {
                return (true, $"พบไฟล์ {configFile} แก้ไขใหม่กว่า dist");
            }
        }

        var srcDir = Path.Combine(botDir, "src");
        if (Directory.Exists(srcDir))
        {
            foreach (var file in Directory.EnumerateFiles(srcDir, "*", SearchOption.AllDirectories))
            {
                if (File.GetLastWriteTimeUtc(file) > distTime)
                {
                    var relative = Path.GetRelativePath(botDir, file);
                    return (true, $"พบไฟล์แก้ไขใหม่ใน {relative}");
                }
            }
        }

        return (false, "dist เป็นเวอร์ชันล่าสุดแล้ว");
    }
}
