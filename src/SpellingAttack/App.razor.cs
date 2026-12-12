using System.Diagnostics;
using System.Globalization;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;
using SpellingAttack.Components;
using SpellingAttack.Core;
using SpellingAttack.Graphics;

namespace SpellingAttack;

public partial class App : IAsyncDisposable
{
    private enum Dialog { Help, Settings, Pause, Audio, Results }
    private enum Focus { Answer, Launch }
    private const string SelectHint = "Type the word’s first letter or press Enter for the nearest ship.";
    private const string SpellHint = "Spell the target’s word.";

    [Inject] private IJSRuntime JS { get; set; } = null!;
    private IJSInProcessObjectReference browser = null!;
    private DotNetObjectReference<App>? reference;
    private SpaceView space = null!;
    private ElementReference answerInput, dialogElement, launchButton;
    private readonly Stopwatch clock = Stopwatch.StartNew();
    private double Now => clock.Elapsed.TotalSeconds;
    private Pilot pilot = new();
    private Flight? flight, result;
    private FlightRadio radio = null!;
    private Dialog? modal, displayedDialog;
    private Focus? focus;
    private bool ready, practice, hidden;
    private int announcementId, misses, secondsToImpact;
    private double lastFrame, lastHud, endDelay, toastUntil, rangeFraction;
    private string announcement = "", feedback = "", lastWord = "";

    private WordList SelectedList => Vocabulary.Find(pilot.WordListId) ?? Vocabulary.Default;
    private bool CanResume => pilot.Flight?.WordListId == pilot.WordListId;
    private int Total => flight?.Total ?? SelectedList.Words.Count;
    private int Cleared => flight?.Cleared ?? 0;
    private string Answer => flight?.Prefix is { Length: > 0 } prefix ? prefix : lastWord;
    private int AnswerLength => flight?.Locked is int id ? flight.WordList.Words[id].Length : Math.Max(1, lastWord.Length);
    private string Hint => flight?.Locked is null ? SelectHint : SpellHint;
    private string EnterLabel => flight is not { Locked: int locked } mission ? "Lock" :
        space.Scene.ClosestShip(mission)?.Id == locked ? "Replay" : "Release";
    private bool WaitingForShip => flight is { IsFlying: true, Ships.Count: 0 };
    private string SignalLabel => flight is { IsFlying: false } ? (flight.Shields == 0 ? "SHIELDS DOWN" : "SIGNAL CLEAR") :
        WaitingForShip ? "AWAITING SHIP" : flight?.Locked is null ? "SELECT A SHIP" : "TARGET LOCKED";
    private string MissClass => misses == 0 ? "" : misses % 2 == 0 ? "miss-again" : "miss";
    private static string Score(long value) => value.ToString("N0", CultureInfo.InvariantCulture);

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (firstRender)
        {
            browser = (IJSInProcessObjectReference)await JS.InvokeAsync<IJSObjectReference>("import", "./browser.js");
            pilot = PilotSave.Read(browser.Invoke<string?>("readStorage", PilotSave.Key),
                browser.Invoke<string?>("readStorage", PilotSave.LegacyKey), browser.Invoke<bool>("prefersReducedMotion"));
            radio = new(browser, pilot.Settings);
            space.Initialize(browser);
            space.Scene.LaserFired += index => radio.PlayEffect(Effect.Shot, index);
            space.Scene.ReturnFireHit += () => radio.PlayEffect(Effect.Explode);
            space.Scene.TargetExploded += chain => radio.TargetExploded(chain, Now);
            reference = DotNetObjectReference.Create(this);
            browser.InvokeVoid("connect", reference);
            radio.Mix();
            ready = true;
            StateHasChanged();
        }
        if (modal != displayedDialog)
        {
            displayedDialog = modal;
            browser.InvokeVoid(modal is null ? "closeDialog" : "showDialog", dialogElement);
        }
        var requested = focus;
        focus = null;
        if (requested == Focus.Answer) FocusAnswer();
        if (requested == Focus.Launch) await launchButton.FocusAsync(preventScroll: true);
    }

    private void FocusAnswer()
    {
        if (!hidden && flight is not null && modal is null) browser.InvokeVoid("focusEnd", answerInput);
    }

    private void Save() => browser.InvokeVoid("writeStorage", PilotSave.Key, PilotSave.Write(pilot));
    private void ChangeSettings() { radio.Mix(); Save(); }

    private void Launch(bool resume)
    {
        practice = false;
        var wordList = resume ? SelectedList : result?.WordList ?? SelectedList;
        result = null;
        flight = resume && CanResume ? pilot.Flight : Flight.NewMission(wordList: wordList, settings: pilot.Settings);
        pilot.Flight = flight;
        Save();
        StartFlight();
    }

    private void Practice()
    {
        if (result?.Mistakes is not { Count: > 0 } words) return;
        practice = true;
        flight = Flight.NewPractice(words, result.WordList);
        StartFlight();
    }

    private void StartFlight()
    {
        modal = null;
        focus = Focus.Answer;
        lastWord = "";
        misses = 0;
        toastUntil = 0;
        lastFrame = Now;
        feedback = Hint;
        radio.UnlockAudio();
        radio.Reset();
        space.Reset(flight);
        UpdateRange();
        Announce(practice ? "Practice flight" : "Mission started");
        radio.Next(flight!, Now);
    }

    private void Checkpoint()
    {
        if (practice || flight is null) return;
        if (!flight.IsFlying)
        {
            pilot.Best = Math.Max(pilot.Best, flight.Score);
            pilot.Flight = null;
        }
        Save();
    }

    private void EndApproach(string message)
    {
        radio.Reset();
        endDelay = .36;
        toastUntil = 0;
        feedback = message;
    }

    private void Finish()
    {
        if (flight is null) return;
        radio.Reset();
        if (!practice)
        {
            result = flight;
            Checkpoint();
            if (flight.Pending.Count == 0) radio.PlayEffect(Effect.Win);
        }
        practice = false;
        flight = null;
        lastWord = "";
        space.Reset();
        OpenDialog(Dialog.Results);
    }

    private void Toast(string message) { feedback = message; toastUntil = Now + 1.2; }
    private void Announce(string message) { announcement = message; announcementId++; }

    [JSInvokable]
    public string AcceptText(string value, bool deleting)
    {
        if (flight is not { IsFlying: true } || modal is not null || deleting) return Answer;
        var additions = value.StartsWith(flight.Prefix, StringComparison.Ordinal) ? value.AsSpan(flight.Prefix.Length) : value.AsSpan();
        foreach (var letter in additions)
        {
            if (flight.Locked is null)
            {
                if (!char.IsAsciiLetter(letter)) continue;
                var now = Now;
                if (radio.MatchFirstLetter(letter, now) is not { } speaker || !flight.LockTarget(speaker.Id)) return Answer;
                radio.Locked(speaker, now);
            }
            var index = flight.Prefix.Length;
            var score = flight.Score;
            var shot = flight.Fire(letter);
            if (shot.Kind == ShotKind.Ignored) continue;
            if (shot.Kind == ShotKind.Miss)
            {
                misses++;
                space.Scene.ReturnFire(shot.Target!);
                radio.PlayEffect(Effect.Wrong);
                Toast("Try that letter again.");
                break;
            }
            var target = shot.Target!;
            if (shot.Kind == ShotKind.Destroyed)
            {
                space.Scene.QueueShot(target, index, new(flight.Score - score, flight.Chain));
                TargetCleared(flight, target);
                break;
            }
            space.Scene.QueueShot(target, index);
            toastUntil = 0;
            feedback = SpellHint;
        }
        Checkpoint();
        StateHasChanged();
        return Answer;
    }

    private void TargetCleared(Flight mission, Ship target)
    {
        UpdateRange();
        if (!mission.IsFlying)
        {
            lastWord = target.Word;
            EndApproach("Target cleared!");
            Announce(practice ? "Drill complete" : "Sector clear");
            return;
        }
        radio.DropDeparted(mission, Now, cleared: true);
        Toast("Target cleared!");
    }

    private void Replay(bool immediate)
    {
        if (modal is not null || flight is not { IsFlying: true }) return;
        radio.UnlockAudio();
        FocusAnswer();
        radio.Replay(flight, immediate, Now);
    }

    private void HandleEnter(Flight mission)
    {
        var closest = space.Scene.ClosestShip(mission);
        if (mission.Locked is int locked)
        {
            if (closest?.Id == locked)
            {
                Replay(immediate: true);
                return;
            }
            space.Scene.CancelQueuedShots(locked);
            mission.UnlockTarget();
            radio.Released();
        }
        else if (closest is not null && mission.LockTarget(closest.Id))
        {
            radio.UnlockAudio();
            radio.Locked(closest, Now, announce: true);
        }
        else return;
        feedback = Hint;
        toastUntil = 0;
        FocusAnswer();
        Checkpoint();
    }

    [JSInvokable]
    public bool HandleKey(string key, bool repeat, bool shift, bool onAnswer, bool onBody)
    {
        if (key == "Tab" && modal is not null)
            return browser.Invoke<bool>("wrapDialogTab", dialogElement, shift);
        if (key == "Escape" && (modal is not null || flight is not null))
        {
            if (modal is null) OpenDialog(Dialog.Pause);
            else CloseOverlay();
        }
        else if (flight is not { IsFlying: true } || modal is not null) return false;
        else if ((onAnswer || onBody) && (key is " " or "Enter" || key == "Tab" && !shift))
        {
            if (repeat) return true;
            if (key == "Enter") HandleEnter(flight);
            else if (key == " " && flight.Locked is not null) Replay(true);
            else
            {
                radio.UnlockAudio();
                FocusAnswer();
                radio.Cycle(flight, Now);
            }
        }
        else if (!onAnswer && key.Length == 1 && char.IsAsciiLetter(key[0]))
        {
            FocusAnswer();
            AcceptText(flight.Prefix + key, false);
        }
        else return false;
        StateHasChanged();
        return true;
    }

    private void OpenDialog(Dialog name)
    {
        modal = name;
        if (flight is null) return;
        radio.Suspend(reload: name == Dialog.Audio);
        Checkpoint();
    }

    private void CloseOverlay()
    {
        if (modal == Dialog.Pause) Resume();
        else if (modal == Dialog.Settings && flight is not null) OpenDialog(Dialog.Pause);
        else if (modal is Dialog.Help or Dialog.Settings) modal = null;
    }

    private void Resume()
    {
        if (flight is null) return;
        radio.UnlockAudio();
        modal = null;
        lastFrame = Now;
        focus = Focus.Answer;
        radio.Next(flight, Now);
    }

    private void Home()
    {
        if (practice) { Finish(); return; }
        Checkpoint();
        radio.Reset();
        flight = result = null;
        lastWord = "";
        modal = null;
        focus = Focus.Launch;
        space.Reset();
    }

    [JSInvokable]
    public void VisibilityChanged(bool isHidden)
    {
        hidden = isHidden;
        if (hidden && flight is not null && modal is null) OpenDialog(Dialog.Pause);
        StateHasChanged();
    }

    [JSInvokable]
    public void PageHidden()
    {
        if (flight is null || modal is not null) return;
        OpenDialog(Dialog.Pause);
        StateHasChanged();
    }

    [JSInvokable]
    public void VoiceStarted(int token, double duration) { radio.Started(token, duration, Now); StateHasChanged(); }
    [JSInvokable]
    public void VoiceEnded(int token) { radio.Ended(token, Now); StateHasChanged(); }
    [JSInvokable]
    public void VoiceFailed(int token)
    {
        if (radio.IsCurrent(token)) { OpenDialog(Dialog.Audio); StateHasChanged(); }
    }

    private void UpdateRange()
    {
        var soonest = double.PositiveInfinity;
        rangeFraction = 0;
        foreach (var ship in flight!.Ships)
        {
            var fraction = 1 - ship.Progress;
            var remaining = fraction * flight.TimeLimit(ship);
            if (remaining >= soonest) continue;
            soonest = remaining;
            rangeFraction = fraction;
        }
        secondsToImpact = double.IsFinite(soonest) ? (int)Math.Ceiling(soonest) : 0;
    }

    private void Approach(Flight mission, double dt, double now)
    {
        var impacts = mission.Advance(dt);
        UpdateRange();
        if (impacts.Count == 0) return;
        foreach (var ship in impacts) space.Scene.HitShield(ship);
        radio.PlayEffect(Effect.Impact);
        radio.PlayEffect(Effect.Explode);
        if (mission.IsFlying)
        {
            radio.DropDeparted(mission, now, cleared: false);
            Toast("Shield hit. The word will return.");
        }
        else EndApproach("Shields depleted.");
        Checkpoint();
        StateHasChanged();
    }

    [JSInvokable]
    public void Frame(float width, float height, double pixelRatio, bool hardware)
    {
        if (!ready || hidden || width <= 0 || height <= 0) return;
        var now = Now;
        var dt = Math.Clamp(now - lastFrame, 0, .3);
        lastFrame = now;
        if (flight is not null && modal is null)
        {
            if (!flight.IsFlying)
            {
                endDelay -= dt;
                if (endDelay <= 0 && !space.Scene.HasCombatEffects) { Finish(); StateHasChanged(); }
            }
            else if (radio.TimedOut(now)) { OpenDialog(Dialog.Audio); StateHasChanged(); }
            else
            {
                if (!practice && !radio.HoldsApproach) Approach(flight, dt, now);
                radio.Next(flight, now);
                if (toastUntil > 0 && now >= toastUntil) { feedback = Hint; toastUntil = 0; }
                if (now - lastHud >= .065) { lastHud = now; StateHasChanged(); }
            }
        }
        space.Draw(now, new Camera(width, height), pixelRatio, hardware, flight, radio.Highlighted, radio.Speaking, modal is not null, pilot.Settings.ReducedMotion);
    }

    public async ValueTask DisposeAsync()
    {
        if (ready) browser.InvokeVoid("disconnect");
        reference?.Dispose();
        if (browser is not null) await browser.DisposeAsync();
    }
}
