using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

internal static class RegistryInstall
{
    internal const string Server = "http://10.9.55.167:8787";
    private const string Manifest = "comfytv-release.json";
    private const string UpdateProperty = "plugin-update-server";
    private const int MaxFiles = 10000;
    private const long MaxUnpacked = 1024L * 1024 * 1024;
    private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 4 * 1024 * 1024 };
    private static readonly Regex StableVersion = new Regex(@"\A[0-9]+\.[0-9]+\.[0-9]+(?:\+[a-zA-Z0-9.-]+)?\z");
    private static readonly Regex Sha256 = new Regex(@"\A[a-f0-9]{64}\z");
    private static readonly HashSet<string> RuntimeDirectories = new HashSet<string> {
        "api", "assets", "bot", "js", "locales", "mesh3d", "nodes", "photoshop", "runners", "runtime", "skills", "storage", "workflows"
    };
    private static readonly HashSet<string> RuntimeFiles = new HashSet<string> {
        Manifest, "__init__.py", "backup.py", "db.py", "db_migrations.py", "git_runtime.py", "plugin_release.py", "settings.py",
        "skill_store.py", "storage_cleanup.py", "pyproject.toml", "requirements.txt", "package.json", "package-lock.json", "LICENSE"
    };

    internal static string PluginPath(string customNodes)
    {
        return Path.Combine(customNodes, "ComfyTV");
    }

    internal static string InstalledVersion(string plugin)
    {
        var metadata = Path.Combine(plugin, "pyproject.toml");
        if (!File.Exists(metadata)) return null;
        var match = Regex.Match(File.ReadAllText(metadata), @"(?m)^[ \t]*version[ \t]*=[ \t]*['""]([^'""\r\n]+)['""]");
        return match.Success ? match.Groups[1].Value : null;
    }

    internal static bool SupportsTeamUpdate(string plugin)
    {
        var updater = Path.Combine(plugin, "api", "plugin_update.py");
        return File.Exists(updater) && File.ReadAllText(updater).Contains(UpdateProperty);
    }

    internal static void Connect(string plugin)
    {
        if (!File.Exists(Path.Combine(plugin, "__init__.py")) || !SupportsTeamUpdate(plugin))
            throw new InvalidOperationException("此安装尚未包含团队更新功能。请备份现有插件后安装团队版。");

        EnsureRegular(plugin);
        var path = Path.Combine(plugin, "comfytv.properties");
        EnsureRegular(path);
        bool exists = File.Exists(path);
        var original = exists ? File.ReadAllText(path, Utf8) : "";
        var setting = UpdateProperty + "=" + Server;
        var matches = new Regex(@"(?m)^[ \t]*plugin-update-server[ \t]*=[^\r\n]*");
        var newline = original.Contains("\r\n") ? "\r\n" : "\n";
        var updated = matches.IsMatch(original) ? matches.Replace(original, setting) :
            original + (original.Length > 0 && !original.EndsWith("\n") ? newline : "") + setting + newline;
        if (updated == original) return;

        var staged = Path.Combine(plugin, ".comfytv-properties-" + Guid.NewGuid().ToString("N"));
        try
        {
            File.WriteAllText(staged, updated, Utf8);
            if (exists) File.Replace(staged, path, null);
            else File.Move(staged, path);
        }
        finally { File.Delete(staged); }
    }

    internal static string Install(string customNodes, Action<string> progress)
    {
        var plugin = PluginPath(customNodes);
        if (Directory.Exists(plugin) || File.Exists(plugin))
            throw new IOException("已存在 ComfyTV 目录。请选择「接入团队更新」，或先备份并卸载旧版。");

        progress("正在查询团队稳定版…");
        var release = GetRelease();
        Directory.CreateDirectory(customNodes);
        var work = Path.Combine(customNodes, ".comfytv-install-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(work);
        try
        {
            var archive = Path.Combine(work, "download.zip");
            progress("正在下载 ComfyTV " + release.Version + "…");
            using (var response = Get(release.Path))
            using (var input = response.GetResponseStream())
            using (var output = File.Create(archive))
                CopyExactly(input, output, release.Size);

            progress("正在校验并准备插件文件…");
            if (Digest(archive) != release.Hash) throw new InvalidDataException("插件包的 SHA-256 校验失败。");
            var stage = Path.Combine(work, "plugin");
            Directory.CreateDirectory(stage);
            Extract(archive, stage, release.Version);
            Connect(stage);
            Directory.Move(stage, plugin);
            return release.Version;
        }
        finally
        {
            if (Directory.Exists(work)) Directory.Delete(work, true);
        }
    }

    internal static string ArchivePlugin(string customNodes)
    {
        var plugin = PluginPath(customNodes);
        EnsureRegular(plugin);
        if (!Directory.Exists(plugin)) throw new DirectoryNotFoundException(plugin);
        var backupRoot = Path.Combine(Path.GetDirectoryName(customNodes), "ComfyTV-backups");
        EnsureRegular(backupRoot);
        Directory.CreateDirectory(backupRoot);
        var backup = Path.Combine(backupRoot, "ComfyTV-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + "-" + Guid.NewGuid().ToString("N").Substring(0, 8));
        Directory.Move(plugin, backup);
        return backup;
    }

    internal static Dictionary<string, object> Parse(string text)
    {
        return Json.Deserialize<Dictionary<string, object>>(text);
    }

    private sealed class Release
    {
        internal string Version, Path, Hash;
        internal long Size;
    }

    private static Release GetRelease()
    {
        const string path = "/api/v1/update-check?product=comfyui&package=comfytv&currentVersion=0.0.0&channel=stable&platform=any";
        Dictionary<string, object> check;
        using (var response = Get(path))
        using (var input = response.GetResponseStream())
        using (var reader = new StreamReader(input, Utf8))
            check = Parse(reader.ReadToEnd());

        if (!Equals(check["schemaVersion"], 1) || !Equals(check["product"], "comfyui") ||
            !Equals(check["package"], "comfytv") || !Equals(check["updateAvailable"], true))
            throw new InvalidDataException("团队仓没有可安装的 ComfyTV 稳定版。");
        var release = (Dictionary<string, object>)check["release"];
        var artifact = (Dictionary<string, object>)release["artifact"];
        var version = (string)release["version"];
        var fileName = (string)artifact["fileName"];
        var hash = (string)artifact["sha256"];
        var size = Convert.ToInt64(artifact["size"]);
        var artifactPath = "/api/v1/artifacts/" + hash + "/" + fileName;
        if (!StableVersion.IsMatch(version) || !Equals(release["channel"], "stable") || !Equals(artifact["platform"], "any") ||
            !Sha256.IsMatch(hash) || !Regex.IsMatch(fileName, @"\A[a-zA-Z0-9._-]+\.zip\z") ||
            !Equals(artifact["url"], artifactPath) || size < 1 || size > 512L * 1024 * 1024)
            throw new InvalidDataException("团队仓返回的插件包信息无效。");
        return new Release { Version = version, Path = artifactPath, Hash = hash, Size = size };
    }

    private static HttpWebResponse Get(string path)
    {
        var request = (HttpWebRequest)WebRequest.Create(Server + path);
        request.Proxy = null;
        request.AllowAutoRedirect = false;
        request.Timeout = 15000;
        request.ReadWriteTimeout = 30000;
        var response = (HttpWebResponse)request.GetResponse();
        if (response.StatusCode == HttpStatusCode.OK) return response;
        response.Dispose();
        throw new IOException("团队仓返回了意外的 HTTP 状态。");
    }

    private static void Extract(string archivePath, string stage, string version)
    {
        using (var archive = ZipFile.OpenRead(archivePath))
        {
            if (archive.Entries.Count > MaxFiles + 1) throw new InvalidDataException("插件包文件过多。");
            var manifest = archive.GetEntry(Manifest);
            if (manifest == null || manifest.Length > Json.MaxJsonLength) throw new InvalidDataException("缺少有效的插件清单。");
            Dictionary<string, object> metadata;
            using (var input = manifest.Open())
            using (var reader = new StreamReader(input, Utf8))
                metadata = Parse(reader.ReadToEnd());

            if (!Equals(metadata["schemaVersion"], 1) || !Equals(metadata["product"], "comfyui") ||
                !Equals(metadata["package"], "comfytv") || !Equals(metadata["version"], version))
                throw new InvalidDataException("文件清单与 ComfyTV 发布信息不符。");
            var files = (Dictionary<string, object>)metadata["files"];
            if (files.Count + 1 != archive.Entries.Count) throw new InvalidDataException("插件包的文件数量与清单不符。");

            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            long totalSize = 0;
            foreach (var entry in archive.Entries)
            {
                if (!seen.Add(entry.FullName)) throw new InvalidDataException("插件包含有重复路径。");
                var target = SafePath(stage, entry.FullName);
                long length = entry.Length;
                if (length < 0 || length > MaxUnpacked - totalSize) throw new InvalidDataException("插件包解压后过大。");
                totalSize += length;
                string hash = null;
                if (entry != manifest)
                {
                    object file;
                    if (!files.TryGetValue(entry.FullName, out file)) throw new InvalidDataException("插件包含有未列入清单的文件。");
                    var info = (Dictionary<string, object>)file;
                    hash = (string)info["sha256"];
                    if (!Sha256.IsMatch(hash) || Convert.ToInt64(info["size"]) != length)
                        throw new InvalidDataException("插件文件大小或摘要无效。");
                }
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                using (var input = entry.Open())
                using (var output = new FileStream(target, FileMode.CreateNew, FileAccess.Write))
                    CopyExactly(input, output, length);
                if (hash != null && Digest(target) != hash) throw new InvalidDataException("插件文件的 SHA-256 校验失败。");
            }
            foreach (var required in new[] { "__init__.py", "pyproject.toml", "js/main.js", "api/plugin_update.py", "plugin_release.py" })
                if (!files.ContainsKey(required)) throw new InvalidDataException("插件包缺少必需文件。");
            if (InstalledVersion(stage) != version) throw new InvalidDataException("插件版本与清单不符。");
        }
    }

    private static string SafePath(string root, string relative)
    {
        var parts = relative.Split('/');
        if ((parts.Length == 1 && !RuntimeFiles.Contains(relative)) || (parts.Length > 1 && !RuntimeDirectories.Contains(parts[0])) ||
            relative.StartsWith("photoshop/data/", StringComparison.OrdinalIgnoreCase) || relative.Equals("runners/config.json", StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("插件包包含不属于发布范围的文件。");
        foreach (var part in parts)
        {
            if (part.Length == 0 || part.EndsWith(".") || part.EndsWith(" ") || part.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
                Regex.IsMatch(part, @"\A(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|\z)", RegexOptions.IgnoreCase) ||
                (part.StartsWith(".") && relative != "workflows/.gitignore"))
                throw new InvalidDataException("插件包含有无效路径。");
        }
        return Path.Combine(root, Path.Combine(parts));
    }

    private static void CopyExactly(Stream input, Stream output, long size)
    {
        var buffer = new byte[64 * 1024];
        long remaining = size;
        while (remaining > 0)
        {
            int count = input.Read(buffer, 0, (int)Math.Min(buffer.Length, remaining));
            if (count == 0) throw new InvalidDataException("文件大小与清单不符，下载可能中断。");
            output.Write(buffer, 0, count);
            remaining -= count;
        }
        if (input.ReadByte() != -1) throw new InvalidDataException("文件大小超过清单记录。");
    }

    private static string Digest(string path)
    {
        using (var sha = SHA256.Create())
        using (var stream = File.OpenRead(path))
            return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }

    private static void EnsureRegular(string path)
    {
        if ((File.Exists(path) || Directory.Exists(path)) && (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new IOException("请手动管理链接目录或文件 " + path);
    }
}
