using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using SpellingAttack.Core;
using Xunit;
using static Microsoft.Playwright.Assertions;

namespace SpellingAttack.BrowserTests;

public sealed class FlightBrowserTests(PublishedSite site) : IClassFixture<PublishedSite>
{
    public static TheoryData<string> Layouts => new() { "Desktop Chrome", "Pixel 7", "iPhone 13" };
    private static ILocator Button(IPage page, string name) => page.GetByRole(AriaRole.Button, new() { Name = name, Exact = true });
    private static ILocator Row(IPage page, int index) => page.Locator("#ship-words > .ship-word").Nth(index);
    private static Task Selecting(IPage page) => Expect(page.Locator("#signal-label")).ToHaveTextAsync("SELECT A SHIP", new() { Timeout = 8000 });
    private static Task Targeting(IPage page) => Expect(page.Locator("#signal-label")).ToHaveTextAsync("TARGET LOCKED");
    private static Task Slots(ILocator row, string word, string typed = "") => Expect(row.Locator(":scope > span")).ToHaveTextAsync(
        Enumerable.Range(0, word.Length).Select(i => i < typed.Length ? typed[i].ToString() : "").ToArray());
    private static async Task<string> WordHeard(IPage page) =>
        Path.GetFileNameWithoutExtension(new Uri(await page.EvaluateAsync<string>("testVoice.calls.at(-1)")).AbsolutePath);
    private static async Task<Pilot> Saved(IPage page) =>
        PilotSave.Read(await page.EvaluateAsync<string>("k => localStorage.getItem(k)", PilotSave.Key), null, false);
    private static async Task OpenCheckpoint(IPage page, Pilot pilot)
    {
        var value = JsonSerializer.Serialize(PilotSave.Write(pilot));
        await page.AddInitScriptAsync($"localStorage.setItem('{PilotSave.Key}', {value})");
        await page.GotoAsync("./");
    }
    private static Flight WithIncomingShips(params int[] ids)
    {
        var order = ids.Concat(Enumerable.Range(0, Vocabulary.Words.Count).Except(ids));
        var flight = new Flight(order, new Random(0));
        flight.Ships.Clear();
        for (var lane = 0; lane < ids.Length; lane++) flight.Ships.Add(new Ship(ids[lane], lane));
        return flight;
    }
    private static async Task<Flight> ResumeWithShips(IPage page, params int[] ids)
    {
        var flight = WithIncomingShips(ids);
        await OpenCheckpoint(page, new Pilot { Flight = flight });
        await Button(page, "Resume mission").ClickAsync();
        return flight;
    }
    private static async Task Speaker(IPage page, int index, string word)
    {
        var row = Row(page, index);
        await Expect(row).ToHaveClassAsync(new Regex(@"\bspeaking\b"));
        Assert.Equal(word, await WordHeard(page));
        await Slots(row, word);
    }
    private static async Task LockWithEnter(IPage page)
    {
        await Selecting(page);
        await page.Locator("#answer").PressAsync("Enter");
        await Targeting(page);
    }
    private static async Task Start(IPage page, string word)
    {
        await Expect(page.Locator(".ship-word.speaking")).ToHaveCountAsync(1);
        await page.Locator("#answer").PressAsync(word[..1]);
        await Targeting(page);
    }
    private static Task WaitForAnnouncement(IPage page, string word) => page.WaitForFunctionAsync("""
        word => {
            if (testVoice.calls.at(-1)?.includes(`/starter/${word}.wav`)) return true;
            testVoice.finish?.();
            return false;
        }
        """, word, new() { Timeout = 10000 });
    private static Task TypeDuringSecondTransmission(IPage page, string letter) => page.Locator("#answer").EvaluateAsync("""
        (answer, letter) => {
            const rows = document.querySelector('#ship-words');
            const observer = new MutationObserver(() => {
                if (!rows.children[1]?.classList.contains('speaking')) return;
                observer.disconnect();
                answer.value = letter;
                answer.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: letter }));
            });
            observer.observe(rows, { attributes: true, childList: true, subtree: true });
            testVoice.finish();
        }
        """, letter);
    private static async Task<string> TargetSpeaker(IPage page)
    {
        await Selecting(page);
        await Expect(page.Locator(".ship-word.speaking")).ToHaveCountAsync(1);
        var word = await WordHeard(page);
        await Start(page, word);
        await Slots(page.Locator(".ship-word.locked"), word, word[..1]);
        return word;
    }
    private static async Task Launch(IPage page)
    {
        await page.GotoAsync("./");
        await Button(page, "Launch mission").ClickAsync();
        await Selecting(page);
    }
    private static Task Screenshot(IPage page, string device, string name) =>
        page.ScreenshotAsync(new() { Path = Path.Combine(PublishedSite.Root, "artifacts", "screenshots", device, name + ".png"), Scale = ScreenshotScale.Css });

    [Fact]
    public async Task LaunchAndResumeUseTheSelectedWordsAndAudio()
    {
        await using var context = await site.NewContext("Desktop Chrome", true);
        var page = await context.NewPageAsync();
        await page.GotoAsync("./");
        var picker = page.GetByRole(AriaRole.Combobox, new() { Name = "Word list" });
        await Expect(picker).ToHaveValueAsync("starter");
        await picker.SelectOptionAsync("short-vowels");
        await Expect(page.Locator(".mission-spec b").First).ToHaveTextAsync("10");
        await Button(page, "Launch mission").ClickAsync();
        await Expect(page.Locator("#clears")).ToHaveTextAsync("0 / 10 cleared");
        var word = await TargetSpeaker(page);
        Assert.Contains(word, Vocabulary.Find("short-vowels")!.Words);
        Assert.Contains($"/word-lists/short-vowels/{word}.wav", await page.EvaluateAsync<string>("testVoice.calls.at(-1)"));

        await page.ReloadAsync();
        await Expect(picker).ToHaveValueAsync("short-vowels");
        await picker.SelectOptionAsync("starter");
        await Expect(Button(page, "Launch mission")).ToBeVisibleAsync();
        await picker.SelectOptionAsync("short-vowels");
        await Button(page, "Resume mission").ClickAsync();
        await Slots(page.Locator(".ship-word.locked"), word, word[..1]);
        await page.Locator("#answer").FillAsync(word);
        await Expect(page.Locator("#clears")).ToHaveTextAsync("1 / 10 cleared");
    }

    [Theory, MemberData(nameof(Layouts))]
    public async Task ShipsArriveAndSpeakOneAtATimeAndOnlyRevealTypedLetters(string device)
    {
        await using var context = await site.NewContext(device, false);
        var page = await context.NewPageAsync();
        var errors = new List<string>();
        page.PageError += (_, e) => errors.Add(e);
        await page.GotoAsync("./");
        await Expect(page.GetByRole(AriaRole.Heading, new() { NameRegex = new("orbital\\s*intercept", RegexOptions.IgnoreCase) })).ToBeVisibleAsync();
        await Expect(page.Locator("input[type=file],textarea")).ToHaveCountAsync(0);
        await Expect(page.Locator("#ships")).ToHaveAttributeAsync("data-renderer", new Regex("^(webgl2|software-3d)$"));
        Assert.True(await page.EvaluateAsync<bool>("document.documentElement.scrollWidth <= innerWidth"));
        await page.EvaluateAsync("document.fonts.ready.then(() => true)");
        await Screenshot(page, device, "hangar");
        await Button(page, "How to play").ClickAsync();
        await Expect(page.GetByRole(AriaRole.Dialog)).ToContainTextAsync("Each correct letter fires a laser");
        await Button(page, "Got it").ClickAsync();
        await Expect(page.GetByRole(AriaRole.Group, new() { Name = "FLIGHT SPEED" })).ToHaveCountAsync(0);
        await Button(page, "Launch mission").ClickAsync();
        await Selecting(page);
        var answer = page.GetByRole(AriaRole.Textbox, new() { Name = "Your spelling" });
        var slots = page.Locator("#slots");
        var locked = page.Locator(".ship-word.locked");
        var flight = (await Saved(page)).Flight!;
        var word = Assert.Single(flight.Ships).Word;
        var next = Vocabulary.Words[flight.Pending[1]];
        var waiting = page.Locator(".ship-word.waiting");
        await Expect(waiting.First).ToBeAttachedAsync();
        await Expect(page.Locator(".ship-word > span:not(:empty)")).ToHaveCountAsync(0);
        await Expect(answer).ToHaveAccessibleDescriptionAsync("Listen for the incoming words.");
        await Speaker(page, 0, word);
        var first = (await page.Locator(".target-mark.speaking").BoundingBoxAsync())!;
        await Screenshot(page, device, "listening");
        await WaitForAnnouncement(page, next);
        await Expect(waiting.Nth(1)).ToBeAttachedAsync();
        await Speaker(page, 1, next);
        var second = (await page.Locator(".target-mark.speaking").BoundingBoxAsync())!;
        var field = (await page.Locator("#ships").BoundingBoxAsync())!;
        var dx = Math.Abs(first.X + first.Width / 2 - second.X - second.Width / 2);
        var dy = Math.Abs(first.Y + first.Height / 2 - second.Y - second.Height / 2);
        Assert.InRange(dx, field.Width * .23, field.Width);
        Assert.InRange(dy, field.Height * .07, field.Height);
        await Expect(locked).ToHaveCountAsync(0);
        await Expect(answer).ToHaveValueAsync("");
        // More ships can join the rotation before the second announcement ends.
        await WaitForAnnouncement(page, word);
        await Speaker(page, 0, word);
        await Start(page, word);
        await Slots(slots, word, word[..1]);
        await Slots(locked, word, word[..1]);
        await Expect(answer).ToHaveAccessibleDescriptionAsync(word.Length + " letters");
        Assert.Equal("answer", await slots.Locator("span").First.EvaluateAsync<string>("e => { const r=e.getBoundingClientRect(); return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.id; }"));
        Assert.DoesNotMatch(new Regex($@"\b{word}\b", RegexOptions.IgnoreCase), await page.Locator("body").InnerTextAsync());
        await Expect(page.Locator(".ship-word.waiting > span:not(:empty)")).ToHaveCountAsync(0);
        await Screenshot(page, device, "intercept");
        await answer.PressAsync("z");
        await Expect(page.Locator("#feedback")).ToHaveTextAsync("Try that letter again.");
        await Expect(answer).ToHaveValueAsync(word[..1]);
        await Expect(page.Locator("#shields .charged")).ToHaveCountAsync(3);
        await answer.PressAsync("Backspace");
        await Expect(answer).ToHaveValueAsync(word[..1]);
        await Slots(locked, word, word[..1]);
        await answer.PressSequentiallyAsync(word[1..^1]);
        await Slots(slots, word, word[..^1]);
        await Task.WhenAll(Slots(page.Locator(".ship-word.cleared"), word, word), answer.PressAsync(word[^1..]));
        await Expect(page.Locator("#clears")).ToHaveTextAsync("1 / 20 cleared");
        await Selecting(page);
        await Expect(answer).ToHaveValueAsync("");
        await Speaker(page, 0, next);
        await Start(page, next);
        await Slots(locked, next, next[..1]);
        Assert.Equal(1, await page.EvaluateAsync<int>("testVoice.maximum"));
        Assert.Empty(errors);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task WrongLetterDrawsReturnFireAndPlaysExplosionOnImpact(bool reducedMotion)
    {
        await using var context = await site.NewContext("Desktop Chrome", false);
        var page = await context.NewPageAsync();
        await page.AddInitScriptAsync("""
            (() => {
                const probe = window.returnFire = { firedAt: 0, hitAt: 0 };
                const getContext = HTMLCanvasElement.prototype.getContext;
                HTMLCanvasElement.prototype.getContext = function(type, ...args) {
                    return type === 'webgl2' ? null : getContext.call(this, type, ...args);
                };
                const stroke = CanvasRenderingContext2D.prototype.stroke;
                CanvasRenderingContext2D.prototype.stroke = function(...args) {
                    if (!probe.firedAt && this.globalCompositeOperation === 'lighter' && this.strokeStyle === '#ff4128')
                        probe.firedAt = performance.now();
                    return stroke.apply(this, args);
                };
                let explosionData, explosion;
                const arrayBuffer = Response.prototype.arrayBuffer;
                Response.prototype.arrayBuffer = async function() {
                    const data = await arrayBuffer.call(this);
                    if (this.url.includes('/sfx/epic-cinematic-explosion.mp3')) explosionData = data;
                    return data;
                };
                const decode = AudioContext.prototype.decodeAudioData;
                AudioContext.prototype.decodeAudioData = async function(...args) {
                    const buffer = await decode.apply(this, args);
                    if (args[0] === explosionData) {
                        explosion = buffer;
                        probe.explosionReady = true;
                    }
                    return buffer;
                };
                const start = AudioBufferSourceNode.prototype.start;
                AudioBufferSourceNode.prototype.start = function(...args) {
                    if (this.buffer === explosion && !probe.hitAt) probe.hitAt = performance.now();
                    return start.apply(this, args);
                };
                probe.sightError = () => {
                    const mark = document.querySelector('.target-mark.locked')?.getBoundingClientRect();
                    const sight = document.querySelector('#reticle')?.getBoundingClientRect();
                    return mark && sight ? Math.abs(mark.y + mark.height / 2 - sight.y - sight.height / 2) : Infinity;
                };
                new MutationObserver(() => {
                    if (probe.jolt === undefined && document.querySelector('.shield-flash'))
                        probe.jolt = probe.sightError();
                }).observe(document, { childList: true, subtree: true });
            })();
            """);
        var pilot = new Pilot { Flight = WithIncomingShips(0) };
        pilot.Settings.ReducedMotion = reducedMotion;
        await OpenCheckpoint(page, pilot);
        await Button(page, "Resume mission").ClickAsync();
        var answer = page.Locator("#answer");
        await answer.PressAsync("z");
        await LockWithEnter(page);
        await page.WaitForFunctionAsync("returnFire.explosionReady && returnFire.sightError() < 2");
        Assert.Equal(0, await page.EvaluateAsync<double>("returnFire.firedAt"));

        await answer.PressAsync("z");
        await page.WaitForFunctionAsync("returnFire.hitAt > 0 && returnFire.jolt !== undefined");
        Assert.True(await page.EvaluateAsync<bool>("returnFire.firedAt > 0 && returnFire.hitAt > returnFire.firedAt"));
        var jolt = await page.EvaluateAsync<double>("returnFire.jolt");
        Assert.InRange(jolt, reducedMotion ? 0 : 15, reducedMotion ? 2 : 60);
        await Expect(page.Locator("#shields .charged")).ToHaveCountAsync(3);
        await page.WaitForFunctionAsync("returnFire.sightError() < 2 && !document.querySelector('.shield-flash')");
    }

    [Fact]
    public async Task CorrectLettersLayerLasersAndTheFinalLetterPlaysTheExplosion()
    {
        await using var context = await site.NewContext("Desktop Chrome", false);
        var page = await context.NewPageAsync();
        await page.AddInitScriptAsync("""
            (() => {
                const probe = window.laserProbe = { decoded: 0, shots: [], stops: 0 };
                const recordings = new WeakSet();
                const decode = AudioContext.prototype.decodeAudioData;
                AudioContext.prototype.decodeAudioData = async function (...args) {
                    const buffer = await decode.apply(this, args);
                    recordings.add(buffer);
                    probe.context = this;
                    probe.decoded++;
                    return buffer;
                };
                const playing = new Set();
                let laser;
                const start = AudioBufferSourceNode.prototype.start;
                AudioBufferSourceNode.prototype.start = function (...args) {
                    laser ??= this.buffer;
                    probe.shots.push({ overlaps: playing.size > 0, rate: this.playbackRate.value,
                        recorded: recordings.has(this.buffer), laser: this.buffer === laser });
                    playing.add(this);
                    this.addEventListener('ended', () => playing.delete(this), { once: true });
                    return start.apply(this, args);
                };
                const stop = AudioBufferSourceNode.prototype.stop;
                AudioBufferSourceNode.prototype.stop = function (...args) {
                    if (playing.has(this)) probe.stops++;
                    return stop.apply(this, args);
                };
            })();
            """);
        await Launch(page);
        await page.WaitForFunctionAsync("laserProbe.decoded >= 2 && laserProbe.context.state === 'running'");
        var word = await WordHeard(page);
        var answer = page.Locator("#answer");
        await Start(page, word);
        await Task.Delay(80);
        await answer.PressAsync(word[1..2]);
        await Expect(answer).ToHaveValueAsync(word[..2]);
        await page.WaitForFunctionAsync("laserProbe.shots.length === 2");

        Assert.Equal(0, await page.EvaluateAsync<int>("laserProbe.stops"));
        Assert.Equal(1d, await page.EvaluateAsync<double>("laserProbe.shots[0].rate"));
        Assert.True(await page.EvaluateAsync<bool>("laserProbe.shots[1].overlaps && laserProbe.shots[1].rate > 1"));

        await answer.FillAsync(word);
        await Expect(page.Locator(".fireball")).ToBeVisibleAsync();
        await Expect(page.Locator(".score-blast text")).ToHaveTextAsync($"+{word.Length * 10 + 100}");
        await Expect(page.Locator("#clears")).ToHaveTextAsync("1 / 20 cleared");
        Assert.Equal(word.Length + 1, await page.EvaluateAsync<int>("laserProbe.shots.length"));
        Assert.True(await page.EvaluateAsync<bool>("""
            laserProbe.shots.every(shot => shot.recorded) &&
            laserProbe.shots.slice(0, -1).every(shot => shot.laser) && !laserProbe.shots.at(-1).laser
            """));
    }

    [Theory, MemberData(nameof(Layouts))]
    public async Task EnterLocksAndReplaysTheNearestShip(string device)
    {
        await using var context = await site.NewContext(device, false);
        var page = await context.NewPageAsync();
        var flight = WithIncomingShips(0, 1, 2, 4);
        var target = flight.Ships[2] = new Ship(2, 2, progress: .45);
        await OpenCheckpoint(page, new Pilot { Flight = flight });
        await Button(page, "Resume mission").ClickAsync();
        var answer = page.Locator("#answer");
        var locked = page.Locator(".ship-word.locked");
        var speaking = page.Locator(".ship-word.speaking");
        await Speaker(page, 0, "cat");
        await page.Keyboard.PressAsync("Tab");
        await Speaker(page, 1, "dog");

        await LockWithEnter(page);
        await Slots(locked, target.Word);
        await Expect(answer).ToHaveValueAsync("");
        await Expect(page.Locator(".target-mark.locked")).ToBeVisibleAsync();
        await Expect(locked).ToHaveClassAsync(new Regex(@"\bspeaking\b"));
        await Expect(page.Locator("#enter-label")).ToHaveTextAsync("Replay");
        Assert.Equal(target.Word, await WordHeard(page));
        Assert.Equal(target.Id, (await Saved(page)).Flight!.Locked);

        await answer.PressAsync(target.Word[..1]);
        await page.EvaluateAsync("testVoice.finish()");
        await Expect(speaking).ToHaveCountAsync(0);
        await Task.Delay(450);
        Assert.Equal(3, await page.EvaluateAsync<int>("testVoice.calls.length"));
        await Slots(locked, target.Word, target.Word[..1]);

        await page.Keyboard.PressAsync("Enter");
        await Targeting(page);
        await Expect(locked).ToHaveClassAsync(new Regex(@"\bspeaking\b"));
        await Slots(locked, target.Word, target.Word[..1]);
        await Expect(answer).ToHaveValueAsync(target.Word[..1]);
        Assert.Equal(target.Word, await WordHeard(page));
        Assert.Equal(4, await page.EvaluateAsync<int>("testVoice.calls.length"));

        await page.Keyboard.PressAsync("Enter");
        Assert.Equal(target.Word, await WordHeard(page));
        Assert.Equal(5, await page.EvaluateAsync<int>("testVoice.calls.length"));
        Assert.Equal(1, await page.EvaluateAsync<int>("testVoice.maximum"));
    }

    [Theory, MemberData(nameof(Layouts))]
    public async Task TypingCanLockTheLastSpeakerAfterTheNextShipStarts(string device)
    {
        await using var context = await site.NewContext(device, false);
        var page = await context.NewPageAsync();
        await ResumeWithShips(page, 0, 1, 2);
        var answer = page.Locator("#answer");
        await Speaker(page, 0, "cat");
        await answer.FillAsync("sun");
        await Selecting(page);
        await Expect(answer).ToHaveValueAsync("");
        await TypeDuringSecondTransmission(page, "C");
        await Targeting(page);
        Assert.Equal("dog", await WordHeard(page));
        await Expect(Row(page, 0)).ToHaveClassAsync(new Regex(@"\blocked\b"));
        await Slots(Row(page, 0), "cat", "c");
        await Expect(answer).ToHaveValueAsync("c");
        Assert.Equal(0, await page.EvaluateAsync<int>("testVoice.active"));
    }

    [Fact]
    public async Task TypingPrefersTheCurrentSpeakerWhenInitialsMatch()
    {
        await using var context = await site.NewContext("Desktop Chrome", false);
        var page = await context.NewPageAsync();
        await ResumeWithShips(page, 0, 3);
        await Speaker(page, 0, "cat");
        await TypeDuringSecondTransmission(page, "c");
        await Targeting(page);
        Assert.Equal("cup", await WordHeard(page));
        await Slots(Row(page, 1), "cup", "c");
        await Expect(Row(page, 1)).ToHaveClassAsync(new Regex(@"\blocked\b"));
        Assert.Equal(2, await page.EvaluateAsync<int>("testVoice.calls.length"));
    }

    [Fact]
    public async Task AFinishingLaserTakesLongerToReachADistantShip()
    {
        await using var context = await site.NewContext("Desktop Chrome", false);
        var nearDelay = await FireAt(.85);
        var farDelay = await FireAt(0);
        Assert.True(nearDelay >= 25, $"The nearby ship exploded after {nearDelay:F0} ms.");
        Assert.True(farDelay >= nearDelay + 140,
            $"The distant ship exploded after {farDelay:F0} ms and the nearby ship after {nearDelay:F0} ms.");

        async Task<double> FireAt(double progress)
        {
            var page = await context.NewPageAsync();
            var mission = new Flight(Enumerable.Range(0, Vocabulary.Words.Count));
            var checkpoint = JsonNode.Parse(PilotSave.Write(new Pilot { Flight = mission }))!;
            checkpoint["flight"]!["ships"]![0]!["progress"] = progress;
            await page.AddInitScriptAsync($"localStorage.setItem('{PilotSave.Key}',{JsonSerializer.Serialize(checkpoint.ToJsonString())})");
            await page.GotoAsync("./");
            await Expect(page.Locator("#ships")).ToHaveAttributeAsync("data-renderer", "webgl2", new() { Timeout = 20000 });
            await Button(page, "Resume mission").ClickAsync();
            await LockWithEnter(page);
            var answer = page.Locator("#answer");
            await answer.EvaluateAsync("""
                input => input.addEventListener('input', () => {
                    const firedAt = performance.now();
                    const observer = new MutationObserver(() => {
                        if (!document.querySelector('.score-blast')) return;
                        window.blastDelay = performance.now() - firedAt;
                        observer.disconnect();
                    });
                    observer.observe(document.querySelector('.universe'), {childList:true, subtree:true});
                }, { capture:true, once:true })
                """);
            await answer.FillAsync(mission.Ships[0].Word);
            await Expect(page.Locator(".fireball")).ToBeVisibleAsync();
            var delay = await page.EvaluateAsync<double>("blastDelay");
            await page.CloseAsync();
            return delay;
        }
    }

    [Theory, MemberData(nameof(Layouts))]
    public async Task ClearingATargetLetsTheBlastPlayBeforeTheClosestShipSpeaks(string device)
    {
        await using var context = await site.NewContext(device, false);
        var page = await context.NewPageAsync();
        var flight = WithIncomingShips(0, 1, 2);
        var data = JsonNode.Parse(PilotSave.Write(new Pilot { Flight = flight }))!;
        data["flight"]!["ships"]![2]!["progress"] = .45;
        await page.AddInitScriptAsync($"localStorage.setItem('{PilotSave.Key}',{JsonSerializer.Serialize(data.ToJsonString())})");
        await page.GotoAsync("./");
        await Button(page, "Resume mission").ClickAsync();
        await Speaker(page, 0, "cat");
        await page.EvaluateAsync("testVoice.finish()");
        await Speaker(page, 1, "dog");
        await Start(page, "dog");
        var answer = page.Locator("#answer");
        await answer.EvaluateAsync("""
            input => {
                input.addEventListener('input', () => window.finalInputAt = performance.now(), { capture: true, once: true });
                const play = Audio.prototype.play;
                Audio.prototype.play = function () {
                    window.nextTransmissionAt = performance.now();
                    return play.call(this);
                };
            }
            """);
        await answer.FillAsync("dog");
        await Expect(page.Locator("#clears")).ToHaveTextAsync("1 / 20 cleared");
        await Selecting(page);
        await page.WaitForFunctionAsync("window.nextTransmissionAt !== undefined");
        await Speaker(page, 1, "sun");
        var delay = await page.EvaluateAsync<double>("nextTransmissionAt - finalInputAt");
        Assert.True(delay >= 900, $"The next transmission began {delay:F0} ms after the final input.");
        Assert.Equal(1, await page.EvaluateAsync<int>("testVoice.maximum"));
    }

    [Theory, MemberData(nameof(Layouts))]
    public async Task KeyboardCyclesReplaysAndReleasesTheLock(string device)
    {
        await using var context = await site.NewContext(device, false);
        var page = await context.NewPageAsync();
        var flight = WithIncomingShips(0, 1, 2);
        flight.Ships[2] = new Ship(2, 2, progress: .35);
        await OpenCheckpoint(page, new Pilot { Flight = flight });
        await Button(page, "Resume mission").ClickAsync();
        var words = flight.Ships.Select(s => s.Word).ToArray();
        var first = words[0];
        var second = words[1];
        var answer = page.Locator("#answer");
        var locked = page.Locator(".ship-word.locked");
        await Speaker(page, 0, first);
        for (var i = 1; i <= words.Length; i++)
        {
            await page.Keyboard.PressAsync(i == 1 ? "Tab" : "Space");
            await Expect(answer).ToBeFocusedAsync();
            await Speaker(page, i % words.Length, words[i % words.Length]);
            await Expect(locked).ToHaveCountAsync(0);
        }
        await Start(page, first);
        await Slots(locked, first, first[..1]);
        await Slots(page.Locator("#slots"), first, first[..1]);
        await Expect(answer).ToHaveValueAsync(first[..1]);
        await Expect(page.Locator("#space-label")).ToHaveTextAsync("Replay");
        await Expect(page.Locator("#enter-label")).ToHaveTextAsync("Release");
        var calls = await page.EvaluateAsync<int>("testVoice.calls.length");
        await page.Keyboard.PressAsync("Space");
        Assert.Equal(calls + 1, await page.EvaluateAsync<int>("testVoice.calls.length"));
        Assert.Equal(first, await WordHeard(page));
        await page.Keyboard.PressAsync("Tab");
        await Speaker(page, 1, second);
        await Slots(locked, first, first[..1]);
        await page.Keyboard.PressAsync("Space");
        await Slots(page.Locator(".ship-word.locked.speaking"), first, first[..1]);
        var range = page.Locator("#range-fill");
        var replayRange = await range.GetAttributeAsync("style");
        await Expect(range).Not.ToHaveAttributeAsync("style", replayRange!);
        await Expect(locked).ToHaveClassAsync(new Regex(@"\bspeaking\b"));
        await Expect(answer).ToHaveValueAsync(first[..1]);
        await page.Keyboard.PressAsync("Enter");
        await Selecting(page);
        await Expect(locked).ToHaveCountAsync(0);
        await Expect(answer).ToHaveValueAsync("");
        await Expect(page.Locator("#space-label")).ToHaveTextAsync("Next");
        await Expect(page.Locator("#enter-label")).ToHaveTextAsync("Lock");
        var released = (await Saved(page)).Flight!;
        Assert.Null(released.Locked);
        Assert.Equal("", released.Prefix);
        Assert.Equal(0, released.Score);
        Assert.Equal(flight.Pending, released.Pending);
        await page.Keyboard.PressAsync("Space");
        await Speaker(page, 1, second);
        await page.EvaluateAsync("testVoice.finish()");
        var third = words[2];
        await Speaker(page, 2, third);
        await Screenshot(page, device, "keyboard-cue");
        await Start(page, third);
        await Slots(locked, third, third[..1]);
        await Slots(page.Locator("#slots"), third, third[..1]);
        await Expect(answer).ToHaveValueAsync(third[..1]);
        await Expect(page.Locator("#score")).ToHaveTextAsync("0");
        await answer.PressSequentiallyAsync(third[1..]);
        await Expect(page.Locator("#clears")).ToHaveTextAsync("1 / 20 cleared");
        Assert.Equal(1, await page.EvaluateAsync<int>("testVoice.maximum"));
    }

    [Theory, MemberData(nameof(Layouts))]
    public async Task QueuedReplayWaitsThenPlaysDuringApproachAndSurvivesPause(string device)
    {
        await using var context = await site.NewContext(device, false);
        var page = await context.NewPageAsync();
        var ships = (await ResumeWithShips(page, 0, 1)).Ships;
        var word = ships[0].Word;
        var other = ships[1].Word;
        var replay = Button(page, "Hear word again");
        var locked = page.Locator(".ship-word.locked.speaking");
        await Speaker(page, 0, word);
        await Start(page, word);
        await page.Keyboard.PressAsync("Tab");
        await Speaker(page, 1, other);
        await Expect(replay).ToBeEnabledAsync();
        await replay.ClickAsync();
        await Expect(replay).ToBeDisabledAsync();
        await Speaker(page, 1, other);
        var range = page.Locator("#range-fill");
        var approaching = await range.GetAttributeAsync("style");
        await Expect(range).Not.ToHaveAttributeAsync("style", approaching!);
        await page.EvaluateAsync("testVoice.finish()");
        await Slots(locked, word, word[..1]);
        Assert.Equal(word, await WordHeard(page));
        var replayRange = await range.GetAttributeAsync("style");
        await Expect(range).Not.ToHaveAttributeAsync("style", replayRange!);
        await Expect(locked).ToHaveCountAsync(1);
        await page.EvaluateAsync("window.oldEnd = testVoice.late; void 0");
        await page.Keyboard.PressAsync("Escape");
        await Expect(page.GetByRole(AriaRole.Heading, new() { Name = "Flight paused" })).ToBeVisibleAsync();
        Assert.Equal(0, await page.EvaluateAsync<int>("testVoice.active"));
        await Expect(page.Locator(".ship-word.speaking")).ToHaveCountAsync(0);
        await Button(page, "Resume flight").ClickAsync();
        await Slots(locked, word, word[..1]);
        await page.EvaluateAsync("oldEnd()");
        await Slots(locked, word, word[..1]);
        await Expect(page.Locator("#answer")).ToHaveValueAsync(word[..1]);
        await Slots(page.Locator("#slots"), word, word[..1]);
        await page.Locator("#answer").FillAsync(word);
        await Expect(page.Locator("#clears")).ToHaveTextAsync("1 / 20 cleared");
        await Selecting(page);
        await Expect(page.Locator(".ship-word.waiting.speaking")).ToHaveCountAsync(1);
        Assert.NotEqual(word, await WordHeard(page));
        Assert.Equal(1, await page.EvaluateAsync<int>("testVoice.maximum"));
    }

    [Theory, MemberData(nameof(Layouts))]
    public async Task ReloadResumesTheSameWordInAKeyboardSizedViewport(string device)
    {
        await using var context = await site.NewContext(device, false);
        var page = await context.NewPageAsync();
        await page.AddInitScriptAsync($"localStorage.setItem('{PilotSave.LegacyKey}', '{{\"list\":[\"unlisted\"]}}')");
        await Launch(page);
        var word = Assert.Single((await Saved(page)).Flight!.Ships).Word;
        await Start(page, word);
        await Button(page, "Pause flight").ClickAsync();
        await Button(page, "Return to hangar").ClickAsync();
        await page.ReloadAsync();
        await Button(page, "Resume mission").ClickAsync();
        await Targeting(page);
        await Slots(page.Locator(".ship-word.locked.speaking"), word, word[..1]);
        Assert.Equal(word, await WordHeard(page));
        await Expect(page.Locator("#answer")).ToHaveValueAsync(word[..1]);
        await Slots(page.Locator("#slots"), word, word[..1]);
        await page.SetViewportSizeAsync(390, 355);
        await page.WaitForFunctionAsync("""
            [...document.querySelectorAll('#answer,[data-action=replay]')].every(el => {
                const r=el.getBoundingClientRect(); return r.top>=0 && r.bottom<=356 && r.width>30;
            })
            """);
        await page.Locator("#answer").FillAsync(word);
        await Expect(page.Locator("#clears")).ToHaveTextAsync("1 / 20 cleared");
    }

    [Fact]
    public async Task TheLastWordCanSpawnWithAllOtherShipsStillActive()
    {
        await using var context = await site.NewContext("Desktop Chrome", true);
        var page = await context.NewPageAsync();
        var ids = Enumerable.Range(0, Vocabulary.Words.Count).ToArray();
        var flight = new Flight(ids, new Random(1));
        flight.Ships.Clear();
        foreach (var id in ids[..^1])
            flight.Ships.Add(new Ship(id, id, entry: (flight.EntryOffset + id) % (Flight.EntryColumns * Flight.EntryRows)));
        await OpenCheckpoint(page, new Pilot { Flight = flight });
        await Button(page, "Resume mission").ClickAsync();
        var ships = page.Locator(".ship-word.waiting");
        await Expect(ships).ToHaveCountAsync(ids.Length - 1);
        await Expect(ships).ToHaveCountAsync(ids.Length, new() { Timeout = 10000 });
        await Button(page, "Pause flight").ClickAsync();
        await Expect(page.GetByRole(AriaRole.Heading, new() { Name = "Flight paused" })).ToBeVisibleAsync();
        var saved = (await Saved(page)).Flight!;
        Assert.Equal(ids, saved.Ships.Select(s => s.Id));
        Assert.Equal(Flight.MaxShields, saved.Shields);
    }

    [Fact]
    public async Task AnEmptyFlightCanResumeAndWaitForTheNextShip()
    {
        await using var context = await site.NewContext("Desktop Chrome", false);
        var page = await context.NewPageAsync();
        var errors = new List<string>();
        page.PageError += (_, error) => errors.Add(error);
        var flight = new Flight(Enumerable.Range(0, Vocabulary.Words.Count), new Random(1));
        flight.Ships.Clear();
        await OpenCheckpoint(page, new Pilot { Flight = flight });
        await Button(page, "Resume mission").ClickAsync();
        await Expect(page.Locator("#signal-label")).ToHaveTextAsync("AWAITING SHIP");
        await page.Locator("#answer").PressAsync("Space");
        await Expect(page.Locator(".ship-word")).ToHaveCountAsync(0);
        await Selecting(page);
        await Speaker(page, 0, Vocabulary.Words[0]);
        Assert.Empty(errors);
    }

    [Fact]
    public async Task FullMissionPlaysTwentyDistinctRecordingsAndOffersUntimedPractice()
    {
        await using var context = await site.NewContext("Desktop Chrome", true);
        var page = await context.NewPageAsync();
        // Skip the pause for explosion sounds so slow test browsers can keep up with arrivals.
        await page.GotoAsync("./");
        await Button(page, "Settings").ClickAsync();
        await page.Locator("[data-volume=effects]").PressAsync("Home");
        await Button(page, "Done").ClickAsync();
        await Button(page, "Launch mission").ClickAsync();
        var words = new List<string>();
        for (var i = 0; i < Vocabulary.Words.Count; i++)
        {
            var word = await TargetSpeaker(page);
            words.Add(word);
            await Expect(page.Locator(".ship-word.locked.speaking")).ToHaveCountAsync(0);
            if (i == 0) await page.Locator("#answer").FillAsync("z");
            await page.Locator("#answer").FillAsync(word);
            await Expect(page.Locator("#clears")).ToHaveTextAsync($"{i + 1} / 20 cleared");
        }
        var results = page.GetByRole(AriaRole.Heading, new() { Name = "Sector cleared!" });
        await Expect(results).ToBeVisibleAsync();
        Assert.Equal(20, words.Distinct().Count());
        var invalid = await page.EvaluateAsync<string[]>("""
            async () => {
                const quiet = [], decoder = new OfflineAudioContext(1,1,24000);
                for (const url of new Set(testVoice.calls)) {
                    const response = await fetch(url);
                    const audio = await decoder.decodeAudioData(await response.arrayBuffer());
                    const samples = audio.getChannelData(0);
                    const energy = samples.reduce((sum,sample) => sum + sample*sample, 0)/samples.length;
                    if (audio.duration < .2 || energy < .0001) quiet.push(url);
                }
                return quiet;
            }
            """);
        Assert.Empty(invalid);
        var saved = await Saved(page);
        Assert.Null(saved.Flight);
        Assert.True(saved.Best > 2000);
        await Button(page, "Practice tricky words").ClickAsync();
        await Expect(page.Locator("#seconds")).ToHaveTextAsync("Untimed");
        Assert.Equal(words[0], await TargetSpeaker(page));
        await Slots(page.Locator("#slots"), words[0], words[0][..1]);
        await page.Locator("#answer").FillAsync(words[0]);
        await Expect(results).ToBeVisibleAsync();
        await Button(page, "Return to hangar").ClickAsync();
        await page.ReloadAsync();
        await Expect(Button(page, "Launch mission")).ToBeVisibleAsync();
        await Expect(page.Locator("#best")).ToHaveTextAsync(saved.Best.ToString("N0", CultureInfo.InvariantCulture));
    }

    [Theory, MemberData(nameof(Layouts))]
    public async Task FailedRecordingPausesUntilTheSameFileCanBePlayed(string device)
    {
        await using var context = await site.NewContext(device, true);
        var page = await context.NewPageAsync();
        Assert.Matches("maybe|probably", await page.EvaluateAsync<string>("new Audio().canPlayType('audio/wav')"));
        site.RecordingRequests.Clear();
        site.FailVoice = true;
        var requests = new List<Uri>();
        page.Request += (_, req) => requests.Add(new Uri(req.Url));
        try
        {
            await page.GotoAsync("./");
            Assert.Empty(site.RecordingRequests);
            await Button(page, "Launch mission").ClickAsync();
            await Expect(page.GetByRole(AriaRole.Heading, new() { Name = "Reconnect audio" })).ToBeVisibleAsync(new() { Timeout = 15000 });
            var failed = site.RecordingRequests.First();
            var word = await WordHeard(page);
            var url = await page.EvaluateAsync<string>("testVoice.calls[0]");
            site.FailVoice = false;
            await Button(page, "Retry audio").ClickAsync();
            await Speaker(page, 0, word);
            await Start(page, word);
            const string finished = "([url,n]) => testVoice.finished.filter(clip => clip === url).length === n";
            await page.WaitForFunctionAsync(finished, new object[] { url, 1 });
            Assert.True(site.RecordingRequests.Count(p => p == failed) >= 2);
            Assert.Equal([url, url], await page.EvaluateAsync<string[]>("testVoice.calls.slice(0,2)"));
            await Button(page, "Hear word again").ClickAsync();
            await page.WaitForFunctionAsync(finished, new object[] { url, 2 });
            await Slots(page.Locator(".ship-word.locked"), word, word[..1]);
            await page.Locator("#answer").FillAsync(word);
            await Expect(page.Locator("#clears")).ToHaveTextAsync("1 / 20 cleared");
            Assert.All(requests.Where(u => u.Scheme is "http" or "https"), u => Assert.StartsWith(site.Url, u.AbsoluteUri, StringComparison.Ordinal));
        }
        finally { site.FailVoice = false; }
    }

    [Fact]
    public async Task ShieldImpactReplacesTheHullWithALargeFireballWithoutCredit()
    {
        await using var context = await site.NewContext("Desktop Chrome", false);
        var page = await context.NewPageAsync();
        var pilot = new Pilot { Flight = new Flight(Enumerable.Range(0, Vocabulary.Words.Count)) };
        var checkpoint = JsonNode.Parse(PilotSave.Write(pilot))!;
        checkpoint["flight"]!["shields"] = 1;
        checkpoint["flight"]!["ships"]![0]!["progress"] = .97;
        await page.AddInitScriptAsync($"localStorage.setItem('{PilotSave.Key}',{JsonSerializer.Serialize(checkpoint.ToJsonString())})");
        await page.GotoAsync("./");
        await Expect(page.Locator("#ships")).ToHaveAttributeAsync("data-renderer", "webgl2", new() { Timeout = 20000 });
        await page.EvaluateAsync("""
            async () => {
                const { Mesh, Vector3 } = await import(new URL('vendor/three.js', document.baseURI));
                const previous = Mesh.prototype.onBeforeRender;
                window.collisionHulls = [];
                Mesh.prototype.onBeforeRender = function(renderer, scene, camera, ...args) {
                    previous.call(this, renderer, scene, camera, ...args);
                    if (!scene.getObjectByName('Foredeck')?.visible) return;
                    let hull = this;
                    while (hull.parent && hull.parent !== scene) hull = hull.parent;
                    if (hull.name !== 'Exterior' && hull.name !== 'Distant') return;
                    const at = hull.getWorldPosition(new Vector3());
                    if (at.z > -9) collisionHulls.push(!!document.querySelector('.fireball'));
                };
            }
            """);

        await Button(page, "Resume mission").ClickAsync();
        await page.WaitForFunctionAsync("document.querySelector('.fireball')?.getBoundingClientRect().width > innerHeight * .4");
        await Expect(page.Locator("#cockpit:not([hidden]) #shields[aria-label='0 shields remaining']")).ToBeVisibleAsync();
        await Expect(page.Locator(".score-blast, .ship-word.cleared")).ToHaveCountAsync(0);
        await Expect(page.Locator("#score")).ToHaveTextAsync("0");
        await Expect(page.Locator("#clears")).ToHaveTextAsync("0 / 20 cleared");
        await Expect(page.GetByRole(AriaRole.Heading, new() { Name = "Shields down" })).ToBeVisibleAsync();

        var hullFrames = await page.EvaluateAsync<bool[]>("collisionHulls");
        Assert.Contains(false, hullFrames);
        Assert.DoesNotContain(true, hullFrames);
    }

    [Fact]
    public async Task SoftwareRendererSurvivesAnImpactAndOffersPracticeForTheMissedWord()
    {
        await using var context = await site.NewContext("Desktop Chrome", false);
        var page = await context.NewPageAsync();
        await page.AddInitScriptAsync("""
            const original = HTMLCanvasElement.prototype.getContext;
            HTMLCanvasElement.prototype.getContext = function(type,...args) {
                return type === 'webgl2' ? null : original.call(this,type,...args);
            };
            """);
        await Launch(page);
        await Expect(page.Locator("#ships")).ToHaveAttributeAsync("data-renderer", "software-3d");
        await Button(page, "Pause flight").ClickAsync();
        await Button(page, "Return to hangar").ClickAsync();
        var breached = await page.EvaluateAsync<int>("""
            key => {
                const data = JSON.parse(localStorage.getItem(key)), ship = data.flight.ships[0];
                ship.progress = .995;
                data.flight.shields = 1;
                localStorage.setItem(key,JSON.stringify(data));
                return ship.id;
            }
            """, PilotSave.Key);
        await page.ReloadAsync();
        await Button(page, "Resume mission").ClickAsync();
        await Expect(page.Locator(".fireball")).ToBeVisibleAsync();
        var result = page.GetByRole(AriaRole.Heading, new() { Name = "Shields down" });
        await Expect(result).ToBeVisibleAsync();
        await Button(page, "Practice tricky words").ClickAsync();
        var word = await TargetSpeaker(page);
        Assert.Equal(Vocabulary.Words[breached], word);
        await page.Locator("#answer").FillAsync(word);
        await Expect(result).ToBeVisibleAsync();
    }

    [Fact]
    public async Task SettingsPersistAndHidingTheTabPausesAPartialWord()
    {
        await using var context = await site.NewContext("Desktop Chrome", false);
        var page = await context.NewPageAsync();
        await page.GotoAsync("./");
        var settings = Button(page, "Settings");
        await settings.ClickAsync();
        var window = page.GetByRole(AriaRole.Slider, new() { Name = "Spawn window" });
        await Expect(window).ToHaveValueAsync("2");
        await window.PressAsync("ArrowRight");
        await Expect(page.Locator("output[for=spawn-window]")).ToHaveTextAsync("2.5 s");
        await page.Locator("[data-volume=voice]").PressAsync("Home");
        await page.Locator("[data-volume=voice]").PressAsync("ArrowRight");
        await page.Locator("[data-volume=effects]").PressAsync("Home");
        await page.Locator("#motion").CheckAsync();
        await Expect(page.Locator("#voice-value")).ToHaveTextAsync("16%");
        await Expect(page.Locator("#effects-value")).ToHaveTextAsync("0%");
        await Button(page, "Done").FocusAsync();
        await page.Keyboard.PressAsync("Tab");
        await Expect(Button(page, "Close")).ToBeFocusedAsync();
        await page.Keyboard.PressAsync("Shift+Tab");
        await Expect(Button(page, "Done")).ToBeFocusedAsync();
        await page.Keyboard.PressAsync("Escape");
        await Expect(settings).ToBeFocusedAsync();
        await page.ReloadAsync();
        await Expect(page.Locator("#app")).ToHaveClassAsync(new Regex(@"\breduced\b"));
        var sound = (await Saved(page)).Settings;
        Assert.Equal(2.5, sound.SpawnWindowSeconds);
        Assert.Equal(16, sound.Voice);
        Assert.Equal(0, sound.Effects);
        Assert.True(sound.ReducedMotion);
        await Button(page, "Launch mission").ClickAsync();
        var word = await TargetSpeaker(page);
        const string visibility = """
            hidden => {
                Object.defineProperty(document,'hidden',{configurable:true,value:hidden});
                document.dispatchEvent(new Event('visibilitychange'));
            }
            """;
        await page.EvaluateAsync(visibility, true);
        await Expect(page.GetByRole(AriaRole.Heading, new() { Name = "Flight paused" })).ToBeVisibleAsync();
        Assert.Equal(0, await page.EvaluateAsync<int>("testVoice.active"));
        Assert.Equal(word[..1], (await Saved(page)).Flight!.Prefix);
        await page.EvaluateAsync(visibility, false);
        await settings.ClickAsync();
        await Expect(window).ToHaveValueAsync("2.5");
        await window.PressAsync("Home");
        await Expect(window).ToHaveValueAsync("0.5");
        await Button(page, "Done").ClickAsync();
        Assert.Equal(.5, (await Saved(page)).Settings.SpawnWindowSeconds);
        await Button(page, "Resume flight").ClickAsync();
        await Expect(page.Locator("#answer")).ToHaveValueAsync(word[..1]);
        await page.Locator("#answer").FillAsync(word);
        await Expect(page.Locator("#clears")).ToHaveTextAsync("1 / 20 cleared");
    }

    [Fact]
    public async Task ComposedInputCommitsOnceWhenBrowserStorageIsDisabled()
    {
        await using var context = await site.NewContext("Desktop Chrome", false);
        var page = await context.NewPageAsync();
        await page.AddInitScriptAsync("Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Unavailable','SecurityError')}})");
        await Launch(page);
        await Expect(page.Locator(".ship-word.speaking")).ToHaveCountAsync(1);
        var word = await WordHeard(page);
        var answer = page.Locator("#answer");
        await answer.EvaluateAsync("""
            (el,word) => {
                el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
                el.value = word[0];
                el.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));
            }
            """, word);
        await Selecting(page);
        await answer.EvaluateAsync("""
            el => {
                el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
                el.dispatchEvent(new InputEvent('input',{bubbles:true}));
            }
            """);
        await Targeting(page);
        await Slots(page.Locator("#slots"), word, word[..1]);
        await answer.FillAsync(word);
        await Expect(page.Locator("#clears")).ToHaveTextAsync("1 / 20 cleared");
    }

    [Fact]
    public async Task TheCameraTracksLockedHullsAndHoldsAimAfterDestruction()
    {
        await using var context = await site.NewContext("Desktop Chrome", false);
        var page = await context.NewPageAsync();
        await OpenCheckpoint(page, new Pilot { Flight = WithIncomingShips(5, 6, 7) });
        await Expect(page.Locator("#ships")).ToHaveAttributeAsync("data-renderer", "webgl2", new() { Timeout = 20000 });
        // Observe the model matrices actually submitted to Three.js, independently of the Blazor HUD.
        await page.EvaluateAsync("""
            async () => {
                const { Mesh, Vector3 } = await import(new URL('vendor/three.js', document.baseURI));
                const previous = Mesh.prototype.onBeforeRender;
                window.projectedHulls = {};
                Mesh.prototype.onBeforeRender = function(renderer, scene, camera, ...args) {
                    previous.call(this, renderer, scene, camera, ...args);
                    if (!document.querySelector('#reticle')) return;
                    const tint = this.geometry.attributes.tint;
                    if (tint) {
                        for (let i = 0; i < this.geometry.drawRange.count; i += 6) {
                            if (Math.abs(tint.getX(i) - 201/255) < .0001 && tint.getY(i) === 1 && tint.getZ(i) === 1) {
                                window.lastLaserFrameAt = performance.now();
                                if (window.trackRightLaser && window.firstLaserSightError === undefined)
                                    window.firstLaserSightError = sightError('right');
                                break;
                            }
                        }
                    }
                    let hull = this;
                    while (hull.parent && hull.parent !== scene) hull = hull.parent;
                    if (hull.name !== 'Exterior' && hull.name !== 'Distant') return;
                    const at = hull.getWorldPosition(new Vector3()), p = at.clone().project(camera);
                    const nose = new Vector3(0, 0, -1).transformDirection(hull.matrixWorld);
                    window.cameraHeading = camera.matrixWorld.elements.slice(8, 11);
                    const canvas = renderer.domElement.getBoundingClientRect();
                    const side = at.x < -3 ? 'left' : at.x > 3 ? 'right' : 'lead';
                    projectedHulls[side] = { x: canvas.left + (1+p.x)*canvas.width/2,
                        y: canvas.top + (1-p.y)*canvas.height/2, z: at.z,
                        position: at.toArray(), nose: nose.toArray(), facing: -nose.dot(at.clone().normalize()) };
                };
                window.sightError = side => {
                    const p = projectedHulls[side], r = document.querySelector('#reticle')?.getBoundingClientRect();
                    return p && r ? Math.hypot(p.x-r.left-r.width/2, p.y-r.top-r.height/2) : Infinity;
                };
            }
            """);
        await Button(page, "Resume mission").ClickAsync();
        var ships = (await Saved(page)).Flight!.Ships;
        var left = ships.Single(s => s.Lane == 1).Word;
        var right = ships.Single(s => s.Lane == 2).Word;
        await page.Keyboard.PressAsync("Tab");
        await Speaker(page, 1, left);
        await page.WaitForFunctionAsync("() => projectedHulls.left && projectedHulls.right && sightError('left') > 80");
        Assert.InRange(await page.EvaluateAsync<double>("Math.hypot(cameraHeading[0], cameraHeading[1])"), 0, .00001);
        Assert.True(await page.EvaluateAsync<double>("projectedHulls.left.z") < -65);
        Assert.InRange(await page.EvaluateAsync<double>("Math.min(...Object.values(projectedHulls).map(hull => hull.facing))"), .99999, 1.00001);
        var initialRight = await page.EvaluateAsync<double>("projectedHulls.right.x");
        await Start(page, left);
        await Slots(page.Locator(".ship-word.locked"), left, left[..1]);
        await page.WaitForFunctionAsync("() => sightError('left') <= 3");
        Assert.True(await page.EvaluateAsync<double>("projectedHulls.right.x") - initialRight > 40);
        var position = await page.EvaluateAsync<double[]>("projectedHulls.left.position");
        await page.WaitForFunctionAsync("z => projectedHulls.left.z > z + .15 && sightError('left') <= 3", position[2]);
        var alignment = await page.EvaluateAsync<double>("""
            start => {
                const { position, nose } = projectedHulls.left;
                const motion = position.map((value, i) => value - start[i]);
                return motion.reduce((dot, value, i) => dot + value * nose[i], 0) / Math.hypot(...motion);
            }
            """, position);
        Assert.InRange(alignment, .999, 1.00001);

        // Let the left ship’s lock-on shot leave the frame before measuring the right ship’s first shot.
        await page.WaitForFunctionAsync("() => performance.now() - window.lastLaserFrameAt > 200");
        await page.Keyboard.PressAsync("Enter");
        await page.Keyboard.PressAsync("Tab");
        await Speaker(page, 2, right);
        await page.EvaluateAsync("window.trackRightLaser = true");
        await Start(page, right);
        await Slots(page.Locator(".ship-word.locked"), right, right[..1]);
        await page.WaitForFunctionAsync("window.firstLaserSightError !== undefined");
        Assert.InRange(await page.EvaluateAsync<double>("firstLaserSightError"), 0, 3);
        await page.WaitForFunctionAsync("() => sightError('right') <= 3");
        await page.SetViewportSizeAsync(390, 355);
        await page.WaitForFunctionAsync("() => sightError('right') <= 3 && document.querySelector('#reticle').getBoundingClientRect().right < 390");
        var headingBeforeKill = await page.EvaluateAsync<double[]>("cameraHeading");
        await page.Locator("#answer").FillAsync(right);
        await Expect(page.Locator("#clears")).ToHaveTextAsync("1 / 20 cleared");
        var blast = page.Locator(".score-blast");
        await Expect(blast).ToHaveCountAsync(1);
        await Expect(blast).ToHaveCountAsync(0);
        var drift = await page.EvaluateAsync<double>("before => Math.hypot(...cameraHeading.map((v, i) => v - before[i]))", headingBeforeKill);
        Assert.InRange(drift, 0, .01);

        await WaitForAnnouncement(page, left);
        await Start(page, left);
        await page.WaitForFunctionAsync("() => sightError('left') <= 3");
    }

    [Fact]
    public async Task AnOffAxisShipKeepsFlyingStraightAtThePlayerAfterResize()
    {
        await using var context = await site.NewContext("Desktop Chrome", false);
        var page = await context.NewPageAsync();
        var flight = new Flight([5]);
        flight.Ships[0] = new Ship(5, 0, progress: .65, entry: 21);
        await OpenCheckpoint(page, new Pilot { Flight = flight });
        await Expect(page.Locator("#ships")).ToHaveAttributeAsync("data-renderer", "webgl2", new() { Timeout = 20000 });
        await page.EvaluateAsync("""
            async () => {
                const { Mesh, Vector3 } = await import(new URL('vendor/three.js', document.baseURI));
                const previous = Mesh.prototype.onBeforeRender;
                Mesh.prototype.onBeforeRender = function(renderer, scene, camera, ...args) {
                    previous.call(this, renderer, scene, camera, ...args);
                    if (!document.querySelector('#reticle')) return;
                    let hull = this;
                    while (hull.parent && hull.parent !== scene) hull = hull.parent;
                    if (hull.name !== 'Exterior' && hull.name !== 'Distant') return;
                    const at = hull.getWorldPosition(new Vector3());
                    const nose = new Vector3(0, 0, -1).transformDirection(hull.matrixWorld);
                    window.approachingHull = { width: renderer.domElement.clientWidth, position: at.toArray(),
                        facing: -nose.dot(at.normalize()) };
                };
            }
            """);
        await Button(page, "Resume mission").ClickAsync();
        await LockWithEnter(page);
        await page.WaitForFunctionAsync("window.approachingHull?.position[0] > 5");
        var start = await page.EvaluateAsync<double[]>("approachingHull.position");
        Assert.InRange(await page.EvaluateAsync<double>("approachingHull.facing"), .99999, 1.00001);

        await page.SetViewportSizeAsync(390, 620);
        await page.WaitForFunctionAsync("z => approachingHull.width === 390 && approachingHull.position[2] > z + .15", start[2]);
        var alignment = await page.EvaluateAsync<double>("""
            start => {
                const motion = approachingHull.position.map((value, i) => value - start[i]);
                return -motion.reduce((dot, value, i) => dot + value * start[i], 0) / (Math.hypot(...motion) * Math.hypot(...start));
            }
            """, start);
        Assert.InRange(alignment, .99999, 1.00001);
        Assert.InRange(await page.EvaluateAsync<double>("approachingHull.facing"), .99999, 1.00001);
    }

    [Theory, MemberData(nameof(Layouts))]
    public async Task ReducedMotionCentersAllFiveLanesOnTheFirstLockedFrame(string device)
    {
        var flight = WithIncomingShips(5, 6, 7, 8, 2, 0);
        var testedShips = flight.Ships.Take(5).ToArray();
        // Keep a closer ship in range so Enter releases each lock between checks.
        flight.Ships[^1] = new Ship(0, 5, progress: .35);
        flight.Pending.RemoveRange(flight.Ships.Count, flight.Pending.Count - flight.Ships.Count);
        var pilot = new Pilot { Flight = flight };
        pilot.Settings.ReducedMotion = true;
        await using var context = await site.NewContext(device, false);
        var page = await context.NewPageAsync();
        await OpenCheckpoint(page, pilot);
        await Button(page, "Resume mission").ClickAsync();
        await Expect(page.Locator(".ship-word")).ToHaveCountAsync(flight.Ships.Count);
        foreach (var keyboardOpen in new[] { false, true })
        {
            if (keyboardOpen)
            {
                await page.SetViewportSizeAsync(390, 355);
                await page.Keyboard.PressAsync("Tab");
                await page.Keyboard.PressAsync("Tab");
            }
            foreach (var ship in testedShips)
            {
                if (ship.Lane != 0) await page.Keyboard.PressAsync("Tab");
                await Speaker(page, ship.Lane, ship.Word);
                await page.EvaluateAsync("""
                    () => {
                        window.firstLock = null;
                        const observer = new MutationObserver(() => {
                            const mark = document.querySelector('.target-mark.locked');
                            if (!mark) return;
                            const r = mark.getBoundingClientRect(), sight = document.querySelector('#reticle').getBoundingClientRect();
                            const word = document.querySelector('.ship-word.locked').getBoundingClientRect();
                            const panel = document.querySelector('#console').getBoundingClientRect();
                            window.firstLock = {
                                error: Math.hypot(r.x+r.width/2-sight.x-sight.width/2, r.y+r.height/2-sight.y-sight.height/2),
                                readable: word.width > 0 && word.left >= 0 && word.right <= innerWidth && word.top > 0 && word.bottom <= panel.top
                            };
                            observer.disconnect();
                        });
                        observer.observe(document.querySelector('.universe'), {subtree:true, childList:true, attributes:true});
                    }
                    """);
                await Start(page, ship.Word);
                await page.WaitForFunctionAsync("() => firstLock !== null");
                Assert.InRange(await page.EvaluateAsync<double>("firstLock.error"), 0, 3);
                Assert.True(await page.EvaluateAsync<bool>("firstLock.readable"), $"Locked word is obscured in lane {ship.Lane}.");
                await Slots(page.Locator(".ship-word.locked"), ship.Word, ship.Word[..1]);
                await page.Keyboard.PressAsync("Enter");
                await Expect(page.Locator(".target-mark.locked")).ToHaveCountAsync(0);
            }
        }
    }

    [Fact]
    public async Task MissingFleetAssetStillAllowsAFirstPersonLockAndKill()
    {
        await using var context = await site.NewContext("Desktop Chrome", false);
        var page = await context.NewPageAsync();
        await page.RouteAsync("**/fleet/kanara.glb", route => route.AbortAsync());
        await Launch(page);
        var word = Assert.Single((await Saved(page)).Flight!.Ships).Word;
        await Start(page, word);
        await Expect(page.Locator("#ships")).ToHaveAttributeAsync("data-renderer", "software-3d");
        await page.WaitForFunctionAsync("""
            () => {
                const target = document.querySelector('.target-mark.locked')?.getBoundingClientRect();
                const sight = document.querySelector('#reticle')?.getBoundingClientRect();
                if (!target || !sight) return false;
                return Math.hypot(target.x+target.width/2-sight.x-sight.width/2,
                    target.y+target.height/2-sight.y-sight.height/2) <= 3;
            }
            """);
        await page.Locator("#answer").FillAsync(word);
        await Expect(page.Locator("#clears")).ToHaveTextAsync("1 / 20 cleared");
    }

    [Fact]
    public async Task CanvasKeepsDrawingIfTheBrowserReclaimsWebGL()
    {
        await using var context = await site.NewContext("Desktop Chrome", false);
        var page = await context.NewPageAsync();
        await Launch(page);
        var canvas = page.Locator("#ships");
        await Expect(canvas).ToHaveAttributeAsync("data-renderer", "webgl2", new() { Timeout = 20000 });
        var word = await TargetSpeaker(page);
        await canvas.EvaluateAsync("c => { window.loss = c.getContext('webgl2').getExtension('WEBGL_lose_context'); loss.loseContext(); }");
        await Expect(canvas).ToHaveAttributeAsync("data-renderer", "software-3d");
        await page.WaitForFunctionAsync("""
            () => {
                const c = document.querySelector('#fallback');
                return c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(v => v !== 0);
            }
            """);
        await page.EvaluateAsync("loss.restoreContext()");
        await Expect(canvas).ToHaveAttributeAsync("data-renderer", "webgl2");
        await Slots(page.Locator(".ship-word.locked"), word, word[..1]);
        await page.Locator("#answer").FillAsync(word);
        await Expect(page.Locator("#clears")).ToHaveTextAsync("1 / 20 cleared");
    }
}
