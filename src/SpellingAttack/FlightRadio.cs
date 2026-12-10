using Microsoft.JSInterop;
using SpellingAttack.Core;

namespace SpellingAttack;

internal sealed class FlightRadio(IJSInProcessObjectReference browser, SoundSettings settings)
{
    private sealed record Cue(Ship Ship, bool Replay, bool Reload = false);
    private readonly HashSet<Ship> heard = [];
    private Cue? current, interrupted;
    private Ship? queued;
    private bool browsing, announceClosest;
    private int token;
    private double deadline, nextCue;
    public Ship? Highlighted { get; private set; }
    public bool Speaking { get; private set; }
    public bool HoldsApproach => current is not null && (!Speaking || current.Replay);
    public bool TimedOut(double now) => current is not null && now >= deadline;
    public bool IsCurrent(int id) => current is not null && token == id;
    public bool CanQueue(int? locked) => locked is not null && current?.Ship.Id != locked && queued is null;

    public void UnlockAudio()
    {
        browser.InvokeVoid("unlockAudio");
        Mix();
    }

    public void Mix() => browser.InvokeVoid("setLevels", settings.Voice / 100, settings.Effects / 100 * (Speaking ? .13 : .7));

    public void PlayEffect(Effect effect, long streak = 0)
    {
        if (settings.Effects == 0) return;
        double[] notes = effect switch
        {
            Effect.Shot => [1040 + streak * 95],
            Effect.Wrong => [145],
            Effect.Impact => [110, 63],
            Effect.Explode => [138, 400 + Math.Min(5, streak) * 90],
            Effect.Wave => [440, 660, 880],
            Effect.Win => [440, 554, 660, 880, 1109],
            _ => []
        };
        var sweep = effect switch { Effect.Shot => .26, Effect.Impact or Effect.Explode => .42, _ => 1 };
        var duration = effect switch { Effect.Shot => .11, Effect.Impact or Effect.Explode => .32, _ => .19 };
        for (var i = 0; i < notes.Length; i++)
            browser.InvokeVoid("tone", notes[i], notes[i] * sweep, i * (effect == Effect.Win ? .12 : .075), duration,
                effect == Effect.Impact || effect == Effect.Explode && i == 0);
    }

    private void Stop()
    {
        current = null;
        Speaking = false;
        browser.InvokeVoid("stopVoice");
        Mix();
    }

    public void Reset()
    {
        Stop();
        heard.Clear();
        Highlighted = queued = null;
        interrupted = null;
        browsing = announceClosest = false;
        nextCue = 0;
    }

    public void Suspend(bool reload)
    {
        if (current is not null) interrupted = current with { Reload = reload };
        Stop();
    }

    private void Speak(Cue cue, double now)
    {
        current = cue;
        Highlighted = cue.Ship;
        Speaking = false;
        deadline = now + 12;
        Mix();
        browser.InvokeVoid("playVoice", $"voice/{cue.Ship.Word}.wav?v=5", ++token, cue.Reload);
    }

    public void Started(int id, double duration, double now)
    {
        if (!IsCurrent(id)) return;
        Speaking = true;
        deadline = now + duration + 4;
        Mix();
    }

    public void Ended(int id, double now)
    {
        if (!IsCurrent(id)) return;
        heard.Add(current!.Ship);
        current = null;
        Speaking = false;
        nextCue = now + .35;
        Mix();
    }

    public void Next(Flight flight, double now)
    {
        if (current is not null || !flight.IsFlying) return;
        var retry = interrupted;
        interrupted = null;
        if (retry is not null && flight.Ships.Contains(retry.Ship)) { Speak(retry, now); return; }
        var requested = queued;
        queued = null;
        if (requested is not null && flight.Ships.Contains(requested)) { Speak(new(requested, true), now); return; }
        if (now < nextCue) return;

        Ship? ship;
        if (announceClosest)
        {
            announceClosest = false;
            ship = flight.Ships.MaxBy(s => s.Progress);
        }
        else
        {
            if (browsing) return;
            ship = flight.Ships.Find(s => s.Id == flight.Locked && !heard.Contains(s)) ??
                flight.Ships.Find(s => !heard.Contains(s));
        }
        if (ship is not null) Speak(new(ship, false), now);
    }

    public void DropDeparted(Flight flight, double now, bool cleared)
    {
        if (Highlighted is not null && !flight.Ships.Contains(Highlighted)) { Highlighted = null; browsing = false; }
        if (queued is not null && !flight.Ships.Contains(queued)) queued = null;
        if (current is not null && !flight.Ships.Contains(current.Ship)) { Stop(); nextCue = now + .35; }
        if (cleared) announceClosest = flight.Ships.MaxBy(s => s.Progress) != current?.Ship;
    }

    public void Cycle(Flight flight, double now)
    {
        var index = Highlighted is null ? -1 : flight.Ships.IndexOf(Highlighted);
        var next = flight.Ships[(index + 1) % flight.Ships.Count];
        browsing = true;
        announceClosest = false;
        queued = null;
        if (current?.Ship != next) Speak(new(next, false), now);
    }

    public void Replay(Flight flight, bool immediate, double now)
    {
        if (flight.Ships.Find(s => s.Id == flight.Locked) is not { } ship) return;
        if (!immediate && !CanQueue(flight.Locked)) return;
        announceClosest = false;
        if (immediate) { queued = null; Speak(new(ship, true), now); }
        else { queued = ship; Next(flight, now); }
    }

    public void Locked() => browsing = false;
    public void Released() => queued = null;
}

internal enum Effect { Shot, Wrong, Impact, Explode, Wave, Win }
