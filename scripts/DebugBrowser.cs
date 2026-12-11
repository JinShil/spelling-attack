#:property PublishAot=false
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

// VS Code supplies the browser debug port and private profile. Keep the OS-selected
// browser attached to that session so Stop also closes the debug window.
try
{
    var command = DefaultHttpBrowser();
    var start = new ProcessStartInfo(command[0]) { UseShellExecute = false };
    foreach (var value in command.Skip(1)) start.ArgumentList.Add(value);
    var browserName = Path.GetFileNameWithoutExtension(command[0]);
    var profileKey = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(string.Join('\0', command))))[..12];
    foreach (var value in args)
    {
        // Different browsers must not open one another's VS Code profiles.
        start.ArgumentList.Add(value.StartsWith("--user-data-dir=", StringComparison.Ordinal)
            ? value + "-" + browserName + "-" + profileKey : value);
    }
    if (OperatingSystem.IsWindows() && browserName.Equals("msedge", StringComparison.OrdinalIgnoreCase))
        start.ArgumentList.Add("--edge-skip-compat-layer-relaunch");
    using var browser = Process.Start(start) ?? throw new InvalidOperationException("The default browser could not be started.");
    browser.WaitForExit();
    return browser.ExitCode;
}
catch (Exception error)
{
    Console.Error.WriteLine($"Could not launch the default browser for debugging. {error.Message}");
    return 1;
}

static string[] DefaultHttpBrowser()
{
    if (OperatingSystem.IsWindows())
    {
        // ASSOCF_IS_PROTOCOL and ASSOCSTR_EXECUTABLE ask the Shell for the current HTTP handler.
        uint length = 0;
        Marshal.ThrowExceptionForHR(AssocQueryString(0x1000, 2, "http", "open", null, ref length));
        if (length == 0) throw new InvalidOperationException("Windows did not return a default HTTP application.");
        var path = new StringBuilder(checked((int)length));
        Marshal.ThrowExceptionForHR(AssocQueryString(0x1000, 2, "http", "open", path, ref length));
        return [path.ToString()];
    }
    if (OperatingSystem.IsMacOS())
    {
        var query = new ProcessStartInfo("/usr/bin/osascript") { RedirectStandardOutput = true, UseShellExecute = false };
        query.ArgumentList.Add("-l");
        query.ArgumentList.Add("JavaScript");
        query.ArgumentList.Add("-e");
        query.ArgumentList.Add("""
            ObjC.import('AppKit');
            const url = $.NSURL.URLWithString('http://localhost/');
            const app = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL(url);
            ObjC.unwrap($.NSBundle.bundleWithURL(app).executableURL.path);
            """);
        using var process = Process.Start(query)!;
        var path = process.StandardOutput.ReadToEnd().Trim();
        process.WaitForExit();
        if (process.ExitCode == 0 && File.Exists(path)) return [path];
        throw new InvalidOperationException("Launch Services did not return an executable for HTTP.");
    }

    // GIO resolves desktop entries and their launcher arguments, including packaged browsers.
    var app = g_app_info_get_default_for_uri_scheme("http");
    if (app == 0) throw new InvalidOperationException("No default HTTP application is registered.");
    try
    {
        if (!g_shell_parse_argv(g_app_info_get_commandline(app), out var count, out var argv, 0))
            throw new InvalidOperationException("The desktop entry has an invalid launch command.");
        try
        {
            return Enumerable.Range(0, count)
                .Select(i => Marshal.PtrToStringUTF8(Marshal.ReadIntPtr(argv, i * IntPtr.Size))!)
                .Where(arg => arg is not ("%u" or "%U" or "%f" or "%F" or "%i" or "%c" or "%k" or "@@" or "@@u"))
                .ToArray();
        }
        finally { g_strfreev(argv); }
    }
    finally { g_object_unref(app); }
}

[DllImport("shlwapi.dll", CharSet = CharSet.Unicode, EntryPoint = "AssocQueryStringW")]
static extern int AssocQueryString(uint flags, uint query, string scheme, string verb, StringBuilder? value, ref uint length);
[DllImport("libgio-2.0.so.0")] static extern nint g_app_info_get_default_for_uri_scheme(string scheme);
[DllImport("libgio-2.0.so.0")] static extern nint g_app_info_get_commandline(nint app);
[DllImport("libglib-2.0.so.0")] static extern bool g_shell_parse_argv(nint command, out int count, out nint argv, nint error);
[DllImport("libglib-2.0.so.0")] static extern void g_strfreev(nint argv);
[DllImport("libgobject-2.0.so.0")] static extern void g_object_unref(nint app);
