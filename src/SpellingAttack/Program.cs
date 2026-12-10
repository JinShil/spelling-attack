using Microsoft.AspNetCore.Components.WebAssembly.Hosting;
using SpellingAttack;

var builder = WebAssemblyHostBuilder.CreateDefault(args);
builder.RootComponents.Add<App>("#root");
await builder.Build().RunAsync();
