using Microsoft.JSInterop;
using SpellingAttack.Core;

namespace SpellingAttack;

internal sealed class FlightRadio(IJSInProcessObjectReference browser, GameSettings settings)
{
    private const double ExplosionAnnouncementDelay = 1;
    private const double RecentSpeechSeconds = 1;
    private sealed record Cue(Ship Ship, bool Reload = false);
    private readonly HashSet<Ship> heard = [];
    private Cue? current, interrupted;
    private Ship? queued, lastSpoken;
    private bool browsing, announceClosest;
    private int token;
    private double deadline, nextCue, blastQuietUntil, lastSpokenUntil;
    public Ship? Highlighted { get; private set; }
    public bool Speaking { get; private set; }
    public bool HoldsApproach => current is not null && !Speaking;
    public bool TimedOut(double now) => current is not null && now >= deadline;
    public bool IsCurrent(int id) => current is not null && token == id;
    public bool CanQueue(int? locked) => locked is not null && current?.Ship.Id != locked && queued is null;

    public void UnlockAudio()
    {
        browser.InvokeVoid("unlockAudio");
        Mix();
    }

    public void Mix() => browser.InvokeVoid("setLevels", settings.Voice / 100, settings.Effects / 100 * (Speaking ? .13 : .7));

    public void PlayEffect(Effect effect, long pitchStep = 0)
    {
        if (settings.Effects == 0) return;
        if (effect is Effect.Shot or Effect.Explode)
        {
            browser.InvokeVoid(effect == Effect.Shot ? "playLaser" : "playExplosion", pitchStep);
            return;
        }

        double[] notes = effect switch
        {
            Effect.Wrong => [145],
            Effect.Impact => [110, 63],
            Effect.Win => [440, 554, 660, 880, 1109],
            _ => []
        };
        var impact = effect == Effect.Impact;
        for (var i = 0; i < notes.Length; i++)
            browser.InvokeVoid("tone", notes[i], notes[i] * (impact ? .42 : 1), i * (effect == Effect.Win ? .12 : .075),
                impact ? .32 : .19, impact);
    }

    public void TargetExploded(long chain, double now)
    {
        if (settings.Effects == 0) return;
        PlayEffect(Effect.Explode, chain);
        blastQuietUntil = now + ExplosionAnnouncementDelay;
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
        Highlighted = queued = lastSpoken = null;
        interrupted = null;
        browsing = announceClosest = false;
        nextCue = blastQuietUntil = 0;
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
        browser.InvokeVoid("playVoice", $"word-lists/{cue.Ship.WordList.Id}/{cue.Ship.Word}.wav?v=12", ++token, cue.Reload);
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
        lastSpoken = current!.Ship;
        lastSpokenUntil = now + RecentSpeechSeconds;
        heard.Add(lastSpoken);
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
        if (requested is not null && flight.Ships.Contains(requested)) { Speak(new(requested), now); return; }
        if (now < nextCue || now < blastQuietUntil) return;

        Ship? ship;
        if (flight.Locked is int locked)
        {
            if (browsing) return;
            ship = flight.Ships.Find(s => s.Id == locked && !heard.Contains(s));
        }
        else if (announceClosest)
        {
            announceClosest = false;
            ship = flight.Ships.MaxBy(s => s.Progress);
        }
        else ship = NextSpeaker(flight);
        if (ship is not null) Speak(new(ship), now);
    }

    public void DropDeparted(Flight flight, double now, bool cleared)
    {
        if (Highlighted is not null && !flight.Ships.Contains(Highlighted)) { Highlighted = null; browsing = false; }
        if (queued is not null && !flight.Ships.Contains(queued)) queued = null;
        if (lastSpoken is not null && !flight.Ships.Contains(lastSpoken)) lastSpoken = null;
        if (current is not null && !flight.Ships.Contains(current.Ship)) { Stop(); nextCue = now + .35; }
        if (cleared)
        {
            if (settings.Effects > 0) blastQuietUntil = now + ExplosionAnnouncementDelay;
            announceClosest = flight.Ships.MaxBy(s => s.Progress) != current?.Ship;
        }
    }

    private Ship? NextSpeaker(Flight flight)
    {
        if (flight.Ships.Count == 0) return null;
        var index = Highlighted is null ? -1 : flight.Ships.IndexOf(Highlighted);
        return flight.Ships[(index + 1) % flight.Ships.Count];
    }

    public void Cycle(Flight flight, double now)
    {
        if (NextSpeaker(flight) is not { } next) return;
        browsing = flight.Locked is not null;
        announceClosest = false;
        queued = null;
        if (current?.Ship != next) Speak(new(next), now);
    }

    public void Replay(Flight flight, bool immediate, double now)
    {
        if (flight.Ships.Find(s => s.Id == flight.Locked) is not { } ship) return;
        if (!immediate && !CanQueue(flight.Locked)) return;
        announceClosest = false;
        if (immediate) { queued = null; Speak(new(ship), now); }
        else { queued = ship; Next(flight, now); }
    }

    public Ship? MatchFirstLetter(char letter, double now)
    {
        var key = char.ToLowerInvariant(letter);
        if (Speaking && current?.Ship is { } speaker && speaker.Word[0] == key) return speaker;
        return now < lastSpokenUntil && lastSpoken is { } recent && recent.Word[0] == key ? recent : null;
    }

    public void Locked(Ship ship, double now, bool announce = false)
    {
        Highlighted = ship;
        browsing = announceClosest = false;
        nextCue = 0;
        if (current?.Ship == ship) return;
        if (announce) Speak(new(ship), now);
        else if (current is not null) Stop();
    }

    public void Released()
    {
        queued = null;
        browsing = false;
    }
}

internal enum Effect { Shot, Wrong, Impact, Explode, Win }
