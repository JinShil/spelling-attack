using System.Collections.Concurrent;
using System.Net;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.Logging;
using Microsoft.Playwright;
using Xunit;

namespace SpellingAttack.BrowserTests;

public sealed class PublishedSite : IAsyncLifetime
{
    private WebApplication app = null!;
    private IPlaywright playwright = null!;
    private readonly Dictionary<string, IBrowser> browsers = [];
    public string Url { get; private set; } = "";
    public volatile bool FailVoice;
    public ConcurrentQueue<string> RecordingRequests { get; } = new();
    public static string Root { get; } = Path.GetFullPath("../../../../../", AppContext.BaseDirectory);

    public async Task InitializeAsync()
    {
        var webRoot = Path.Combine(Root, "artifacts", "site", "wwwroot");
        if (!File.Exists(Path.Combine(webRoot, "index.html")))
            throw new DirectoryNotFoundException("Publish the game first with dotnet publish src/SpellingAttack -c Release -o artifacts/site");
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { WebRootPath = webRoot });
        builder.WebHost.ConfigureKestrel(options => options.Listen(IPAddress.Loopback, 0));
        builder.Logging.ClearProviders();
        app = builder.Build();
        app.Map("/spelling-attack", site =>
        {
            site.Use(async (context, next) =>
            {
                if (context.Request.Path.StartsWithSegments("/word-lists") &&
                    context.Request.Path.Value?.EndsWith(".wav", StringComparison.Ordinal) == true)
                {
                    RecordingRequests.Enqueue(context.Request.Path + context.Request.QueryString);
                    if (FailVoice)
                    {
                        context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
                        context.Response.Headers.CacheControl = "no-store";
                        return;
                    }
                }
                await next(context);
            });
            site.UseDefaultFiles();
            var types = new FileExtensionContentTypeProvider();
            types.Mappings[".glb"] = "model/gltf-binary";
            site.UseStaticFiles(new StaticFileOptions { ContentTypeProvider = types });
        });
        await app.StartAsync();
        Url = app.Urls.Single() + "/spelling-attack/";
        playwright = await Playwright.CreateAsync();
    }

    public async Task<IBrowserContext> NewContext(string device, bool realAudio)
    {
        var engine = device == "iPhone 13" ? playwright.Webkit : playwright.Chromium;
        if (!browsers.TryGetValue(engine.Name, out var browser))
            browsers.Add(engine.Name, browser = await engine.LaunchAsync());
        var options = new BrowserNewContextOptions(playwright.Devices[device]) { BaseURL = Url };
        if (device == "Desktop Chrome") options.ViewportSize = new() { Width = 1440, Height = 900 };
        var context = await browser.NewContextAsync(options);
        var fixture = await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "audio-fixture.js"));
        await context.AddInitScriptAsync(fixture + (realAudio ? "\nobserveVoice();" : "\ncontrolVoice();"));
        return context;
    }

    public async Task DisposeAsync()
    {
        foreach (var browser in browsers.Values) await browser.CloseAsync();
        playwright?.Dispose();
        if (app is not null) await app.DisposeAsync();
    }
}
