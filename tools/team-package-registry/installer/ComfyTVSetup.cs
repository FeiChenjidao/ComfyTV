using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed class ComfyTVSetup : Form
{
    private readonly ComboBox instances = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Dock = DockStyle.Fill, AccessibleName = "ComfyUI 实例" };
    private readonly Button browse = MakeButton("选择目录…");
    private readonly Button scan = MakeButton("重新扫描");
    private readonly Button install = MakeButton("安装团队稳定版");
    private readonly Button connect = MakeButton("接入团队更新");
    private readonly Button archive = MakeButton("卸载并备份");
    private readonly Label local = new Label { AutoSize = true, Dock = DockStyle.Fill, MaximumSize = new Size(620, 0) };
    private readonly TextBox status = new TextBox { Multiline = true, ReadOnly = true, Dock = DockStyle.Fill, ScrollBars = ScrollBars.Vertical, AccessibleName = "操作状态" };
    private bool working;

    [STAThread]
    internal static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new ComfyTVSetup());
    }

    private ComfyTVSetup()
    {
        Text = "ComfyTV 安装助手";
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(690, 305);
        MinimumSize = new Size(650, 340);
        Font = new Font("Microsoft YaHei UI", 10);
        var layout = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(20), ColumnCount = 1, RowCount = 5 };
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        Controls.Add(layout);
        layout.Controls.Add(new Label { Text = "ComfyTV 插件", AutoSize = true, Font = new Font(Font, FontStyle.Bold), Margin = new Padding(0, 0, 0, 9) });

        var selection = new TableLayoutPanel { ColumnCount = 3, AutoSize = true, Dock = DockStyle.Top, Margin = new Padding(0, 0, 0, 8) };
        selection.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        selection.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        selection.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        selection.Controls.Add(instances, 0, 0);
        selection.Controls.Add(browse, 1, 0);
        selection.Controls.Add(scan, 2, 0);
        layout.Controls.Add(selection);
        layout.Controls.Add(local);
        var actions = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, WrapContents = false, Margin = new Padding(0, 10, 0, 10) };
        actions.Controls.AddRange(new Control[] { install, connect, archive });
        layout.Controls.Add(actions);
        layout.Controls.Add(status);

        instances.SelectedIndexChanged += (sender, args) => RefreshState();
        scan.Click += async (sender, args) => await Rescan();
        browse.Click += (sender, args) => Browse();
        install.Click += async (sender, args) => await Modify("安装团队稳定版", (nodes, progress) =>
            "已安装 ComfyTV " + RegistryInstall.Install(nodes, progress) + "。现在可以启动 ComfyUI。");
        connect.Click += async (sender, args) => await Modify("接入团队更新", (nodes, progress) =>
        {
            RegistryInstall.Connect(RegistryInstall.PluginPath(nodes));
            string environment = Environment.GetEnvironmentVariable("COMFYTV_UPDATE_SERVER");
            string message = "已写入团队仓地址 " + RegistryInstall.Server + "。启动 ComfyUI 后，打开「设置 → ComfyTV 更新」检查更新。";
            if (!String.IsNullOrWhiteSpace(environment) && environment.TrimEnd('/') != RegistryInstall.Server)
                message += " 当前 Windows 环境的 COMFYTV_UPDATE_SERVER 优先级更高，请在 ComfyUI 的启动环境中同步修改此变量。";
            return message;
        });
        archive.Click += async (sender, args) => await Modify("卸载 ComfyTV 并保留完整备份", (nodes, progress) =>
            "已卸载。备份位置 " + RegistryInstall.ArchivePlugin(nodes));
        FormClosing += (sender, args) => { args.Cancel = working; };
        Shown += async (sender, args) => await Rescan();
    }

    private static Button MakeButton(string text)
    {
        return new Button { Text = text, AutoSize = true, Padding = new Padding(8, 3, 8, 3), Margin = new Padding(3, 0, 3, 0) };
    }

    private async Task Rescan()
    {
        string current = instances.SelectedItem as string;
        await Run(async () =>
        {
            status.Text = "正在查找 ComfyUI 实例…";
            string[] found = await Task.Run(() => Discover());
            foreach (string path in found) AddInstance(path);
            instances.SelectedItem = current ?? (instances.Items.Count > 0 ? instances.Items[0] : null);
            status.Text = instances.Items.Count == 0 ? "请选择 ComfyUI 根目录或该实例的 custom_nodes 目录。" :
                "请选择要管理的实例。安装、接入或卸载前请关闭该实例的 ComfyUI。";
        });
    }

    private async Task Modify(string action, Func<string, Action<string>, string> perform)
    {
        var nodes = instances.SelectedItem as string;
        if (nodes == null) return;
        string confirmation = "请先关闭这个 ComfyUI 实例，然后确认" + action + "。\r\n\r\n" + RegistryInstall.PluginPath(nodes);
        if (MessageBox.Show(this, confirmation, Text, MessageBoxButtons.OKCancel, MessageBoxIcon.Information) != DialogResult.OK) return;
        await Run(async () =>
        {
            var progress = new Progress<string>(message => status.Text = message);
            status.Text = action + "…";
            status.Text = await Task.Run(() => perform(nodes, ((IProgress<string>)progress).Report));
        });
    }

    private async Task Run(Func<Task> operation)
    {
        working = true;
        RefreshState();
        try { await operation(); }
        catch (Exception error) { status.Text = "操作失败。" + error.Message; }
        finally { working = false; RefreshState(); }
    }

    private void RefreshState()
    {
        browse.Enabled = scan.Enabled = instances.Enabled = !working;
        var nodes = instances.SelectedItem as string;
        install.Enabled = connect.Enabled = archive.Enabled = false;
        if (nodes == null)
        {
            local.Text = "尚未选择 ComfyUI 实例";
            return;
        }
        var plugin = RegistryInstall.PluginPath(nodes);
        try
        {
            if (!Directory.Exists(plugin))
            {
                local.Text = "尚未安装 ComfyTV";
                install.Enabled = !working && !File.Exists(plugin);
                return;
            }
            bool canConnect = File.Exists(Path.Combine(plugin, "__init__.py")) && RegistryInstall.SupportsTeamUpdate(plugin);
            var version = RegistryInstall.InstalledVersion(plugin) ?? "版本未知";
            local.Text = "已找到 ComfyTV · " + version;
            if (!canConnect) local.Text += "。此版本可先卸载备份，再安装团队版。";
            connect.Enabled = !working && canConnect;
            archive.Enabled = !working;
        }
        catch (IOException error) { local.Text = error.Message; }
        catch (UnauthorizedAccessException error) { local.Text = error.Message; }
    }

    private void Browse()
    {
        using (var dialog = new FolderBrowserDialog { Description = "选择 ComfyUI 根目录或 custom_nodes 目录", ShowNewFolderButton = false })
        {
            if (dialog.ShowDialog(this) != DialogResult.OK) return;
            var nodes = ResolveInstance(dialog.SelectedPath, true);
            if (nodes == null)
            {
                status.Text = "没有找到 ComfyUI。请选择包含 main.py 的 ComfyUI 根目录，或直接选择 custom_nodes。";
                return;
            }
            AddInstance(nodes);
            instances.SelectedItem = instances.Items.Cast<string>().First(path => String.Equals(path, nodes, StringComparison.OrdinalIgnoreCase));
            status.Text = "已选择 ComfyUI 实例。";
        }
    }

    private void AddInstance(string path)
    {
        if (!instances.Items.Cast<string>().Contains(path, StringComparer.OrdinalIgnoreCase)) instances.Items.Add(path);
    }

    private static string[] Discover()
    {
        var directories = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var profile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        foreach (string root in new[] { profile, Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), AppDomain.CurrentDomain.BaseDirectory })
            ProbeContainer(root, directories);
        var desktop = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Comfy Desktop");
        foreach (string file in new[] { Path.Combine(desktop, "installations.json"), Path.Combine(desktop, "settings.json"), Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "ComfyUI", "config.json") })
        {
            try { if (File.Exists(file)) ReadDesktopPaths(RegistryInstall.Parse(File.ReadAllText(file)), directories); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            catch (ArgumentException) { }
            catch (InvalidOperationException) { }
        }
        ScanInstallRoot(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Comfy-Desktop", "ComfyUI-Installs"), directories);
        ScanInstallRoot(Path.Combine(profile, "ComfyUI-Installs"), directories);
        foreach (var drive in DriveInfo.GetDrives().Where(item => item.DriveType == DriveType.Fixed))
        {
            ProbeContainer(drive.RootDirectory.FullName, directories);
            ScanInstallRoot(Path.Combine(drive.RootDirectory.FullName, "ComfyUI-Installs"), directories);
            ScanInstallRoot(Path.Combine(drive.RootDirectory.FullName, "Comfy-Desktop", "ComfyUI-Installs"), directories);
        }
        return directories.OrderBy(path => path, StringComparer.OrdinalIgnoreCase).ToArray();
    }

    private static void ReadDesktopPaths(object value, HashSet<string> directories)
    {
        var mapping = value as IDictionary<string, object>;
        if (mapping != null)
        {
            foreach (var pair in mapping)
            {
                var path = pair.Value as string;
                if (path != null && Path.IsPathRooted(path) && new[] { "installPath", "installDir", "basePath", "base_path", "custom_nodes" }.Contains(pair.Key))
                {
                    if (pair.Key == "installDir") ScanInstallRoot(path, directories);
                    AddResolved(path, directories, true);
                }
                else ReadDesktopPaths(pair.Value, directories);
            }
        }
        else if (value is IEnumerable && !(value is string))
            foreach (object element in (IEnumerable)value) ReadDesktopPaths(element, directories);
    }

    private static void ScanInstallRoot(string root, HashSet<string> directories)
    {
        if (!Directory.Exists(root)) return;
        try { foreach (string child in Directory.EnumerateDirectories(root)) AddResolved(child, directories, true); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private static void ProbeContainer(string root, HashSet<string> directories)
    {
        foreach (string name in new[] { "ComfyUI", "ComfyUI_windows_portable" }) AddResolved(Path.Combine(root, name), directories);
    }

    private static void AddResolved(string path, HashSet<string> directories, bool desktopDataRoot = false)
    {
        var nodes = ResolveInstance(path, desktopDataRoot);
        if (nodes != null) directories.Add(nodes);
    }

    private static string ResolveInstance(string path, bool allowExistingCustomNodes)
    {
        if (!Directory.Exists(path)) return null;
        path = Path.GetFullPath(path).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        if (allowExistingCustomNodes && Path.GetFileName(path).Equals("custom_nodes", StringComparison.OrdinalIgnoreCase)) return path;
        foreach (string root in new[] { path, Path.Combine(path, "ComfyUI") })
        {
            var nodes = Path.Combine(root, "custom_nodes");
            if (File.Exists(Path.Combine(root, "main.py")) || (allowExistingCustomNodes && Directory.Exists(nodes))) return nodes;
        }
        return null;
    }
}
