using System.Text.Json.Serialization;

namespace SpellingAttack.Core;

public enum Pace
{
    [JsonStringEnumMemberName("cadet")] Cadet,
    [JsonStringEnumMemberName("pilot")] Pilot,
    [JsonStringEnumMemberName("ace")] Ace
}

public static class Vocabulary
{
    public static IReadOnlyList<string> Words { get; } = LoadWords();

    private static IReadOnlyList<string> LoadWords()
    {
        using var stream = typeof(Vocabulary).Assembly.GetManifestResourceStream("SpellingAttack.Core.words.txt")!;
        using var reader = new StreamReader(stream);
        return Array.AsReadOnly(reader.ReadToEnd().Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries));
    }
}

// A returning ship gets a new instance, even when it carries the same word.
public sealed class Ship(int id, int lane, double progress = 0)
{
    public int Id { get; } = id;
    public int Lane { get; } = lane;
    public double Progress { get; internal set; } = progress;
    [JsonIgnore] public string Word => Vocabulary.Words[Id];
}

public enum ShotKind { Ignored, Miss, Hit, Destroyed }
public readonly record struct Shot(ShotKind Kind, Ship? Target = null);

public sealed class Flight
{
    public const int WaveSize = 5;
    public const int MaxShields = 3;
    public static int WaveCount => Vocabulary.Words.Count / WaveSize;

    public Pace Pace { get; set; }
    public List<int> Pending { get; }
    public List<Ship> Ships { get; } = [];
    public int? Locked { get; internal set; }
    public int Shields { get; internal set; } = MaxShields;
    public long Score { get; internal set; }
    public long Chain { get; internal set; }
    public long BestChain { get; internal set; }
    public List<int> Mistakes { get; } = [];
    public string Prefix { get; internal set; } = "";
    public bool Clean { get; internal set; } = true;

    [JsonIgnore] public int Cleared => Vocabulary.Words.Count - Pending.Count;
    [JsonIgnore] public int Wave => Math.Min(WaveCount, 1 + Cleared / WaveSize);
    [JsonIgnore] public bool IsFlying => Shields > 0 && Pending.Count > 0;
    internal int WordsLeftInWave => WaveSize - Cleared % WaveSize;
    internal int Capacity => Math.Min(WaveSize, 2 + Wave);

    public Flight(Pace pace, IEnumerable<int> pending)
    {
        Pace = pace;
        Pending = [.. pending];
        FillFormation();
    }

    public static Flight NewMission(Pace pace = Pace.Pilot, Random? random = null)
    {
        var words = Enumerable.Range(0, Vocabulary.Words.Count).ToArray();
        (random ?? Random.Shared).Shuffle(words);
        return new Flight(pace, words);
    }

    public double TimeLimit(Ship ship)
    {
        var seconds = Pace switch { Pace.Cadet => 19, Pace.Pilot => 13, _ => 8.5 };
        return seconds + ship.Word.Length * .85 - (Wave - 1) * .75 + ship.Lane * 3;
    }

    private void FillFormation()
    {
        foreach (var id in Pending.Take(WordsLeftInWave))
        {
            if (Ships.Count == Capacity) break;
            if (Ships.Any(s => s.Word[0] == Vocabulary.Words[id][0])) continue;
            var lane = 0;
            while (Ships.Any(s => s.Lane == lane)) lane++;
            Ships.Add(new Ship(id, lane));
        }
    }

    public bool LockTarget(int id)
    {
        if (!IsFlying || !Ships.Any(s => s.Id == id)) return false;
        if (Locked != id)
        {
            UnlockTarget();
            Locked = id;
        }
        return true;
    }

    public void UnlockTarget()
    {
        Locked = null;
        Prefix = "";
        Clean = true;
    }

    private void Miss(Ship? ship)
    {
        Chain = 0;
        if (ship is null) return;
        if (ship.Id == Locked) Clean = false;
        if (!Mistakes.Contains(ship.Id)) Mistakes.Add(ship.Id);
    }

    private void Depart(Ship ship)
    {
        Ships.Remove(ship);
        if (ship.Id == Locked) UnlockTarget();
        if (IsFlying) FillFormation();
    }

    public Shot Fire(char letter)
    {
        if (!IsFlying || !char.IsAsciiLetter(letter)) return new(ShotKind.Ignored);
        var key = char.ToLowerInvariant(letter);
        var ship = Locked is int id ? Ships.Find(s => s.Id == id) : Ships.Find(s => s.Word[0] == key);
        if (ship is null || ship.Word[Prefix.Length] != key)
        {
            Miss(ship);
            return new(ShotKind.Miss);
        }
        if (Locked is null) LockTarget(ship.Id);
        Prefix += key;
        if (Prefix != ship.Word) return new(ShotKind.Hit, ship);

        if (Clean) Chain++;
        BestChain = Math.Max(BestChain, Chain);
        Score += ship.Word.Length * 10 + 100 * Math.Clamp(Chain, 1, 5);
        Pending.Remove(ship.Id);
        Depart(ship);
        return new(ShotKind.Destroyed, ship);
    }

    public IReadOnlyList<Ship> Advance(double seconds)
    {
        if (!IsFlying) return [];
        List<(Ship Ship, double Remaining)>? arrivals = null;
        foreach (var ship in Ships)
        {
            var duration = TimeLimit(ship);
            var remaining = (1 - ship.Progress) * duration;
            ship.Progress = Math.Min(1, ship.Progress + seconds / duration);
            if (ship.Progress >= 1) (arrivals ??= []).Add((ship, remaining));
        }
        if (arrivals is null) return [];

        var impacts = new List<Ship>();
        foreach (var (ship, _) in arrivals.OrderBy(a => a.Remaining))
        {
            Miss(ship);
            var lastInWave = WordsLeftInWave - 1;
            Pending.Remove(ship.Id);
            Pending.Insert(lastInWave, ship.Id);
            impacts.Add(ship);
            Shields--;
            Depart(ship);
            if (Shields == 0) break;
        }
        return impacts;
    }

}
