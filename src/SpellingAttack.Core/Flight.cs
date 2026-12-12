using System.Text.Json.Serialization;

namespace SpellingAttack.Core;

// A returning ship gets a new instance, even when it carries the same word.
public sealed class Ship(int id, int lane, double progress = 0, int? entry = null, WordList? wordList = null)
{
    public int Id { get; } = id;
    public int Lane { get; } = lane;
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public int? Entry { get; } = entry;
    public double Progress { get; internal set; } = progress;
    [JsonIgnore] public WordList WordList { get; } = wordList ?? Vocabulary.Default;
    [JsonIgnore] public string Word => WordList.Words[Id];
}

public enum ShotKind { Ignored, Miss, Hit, Destroyed }
public readonly record struct Shot(ShotKind Kind, Ship? Target = null);

public sealed class Flight
{
    public const int MaxShields = 3;
    private const int ApproachTimeVariants = 5;
    public const int EntryColumns = 8;
    public const int EntryRows = 3;
    internal const int EntryCount = EntryColumns * EntryRows;
    private readonly Random random;
    private readonly bool untimed;
    private readonly GameSettings settings;
    private double spawnFraction;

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
    // Keep the same fraction of the countdown when the player changes the window while paused.
    public double SecondsUntilSpawn
    {
        get => spawnFraction * settings.SpawnWindowSeconds;
        internal set => spawnFraction = value / settings.SpawnWindowSeconds;
    }
    public int EntryOffset { get; }
    public string WordListId => WordList.Id;

    [JsonIgnore] public WordList WordList { get; }
    [JsonIgnore] public int Total { get; }
    [JsonIgnore] public int Cleared => Total - Pending.Count;
    [JsonIgnore] public bool IsFlying => Shields > 0 && Pending.Count > 0;

    public Flight(IEnumerable<int> pending, Random? random = null) :
        this(pending, (random ?? Random.Shared).Next(EntryCount), Vocabulary.Default, random) { }

    internal Flight(IEnumerable<int> pending, int entryOffset, WordList wordList, Random? random = null,
        bool untimed = false, GameSettings? settings = null)
    {
        this.random = random ?? Random.Shared;
        this.settings = settings ?? new();
        this.untimed = untimed;
        Pending = [.. pending];
        WordList = wordList;
        Total = untimed ? Pending.Count : WordList.Words.Count;
        EntryOffset = entryOffset;
        SpawnShip();
    }

    public static Flight NewMission(Random? random = null, WordList? wordList = null, GameSettings? settings = null)
    {
        wordList ??= Vocabulary.Default;
        var words = Enumerable.Range(0, wordList.Words.Count).ToArray();
        random ??= Random.Shared;
        random.Shuffle(words);
        return new Flight(words, random.Next(EntryCount), wordList, random, settings: settings);
    }

    public static Flight NewPractice(IEnumerable<int> words, WordList? wordList = null) =>
        new(words, Random.Shared.Next(EntryCount), wordList ?? Vocabulary.Default, untimed: true);

    public double TimeLimit(Ship ship) => 17 + ship.Word.Length * .85 + (ship.Lane % ApproachTimeVariants) * 3;

    private void SpawnShip()
    {
        if (!IsFlying || Ships.Count == Pending.Count) return;
        var id = Pending.FirstOrDefault(id => Ships.All(s => s.Id != id), -1);
        if (id < 0) return;
        var lane = 0;
        while (Ships.Any(s => s.Lane == lane)) lane++;
        // Cleared ships, shield hits and active ships account for every arrival so far.
        var spawned = Cleared + (MaxShields - Shields) + Ships.Count;
        var entry = (EntryOffset + spawned) % EntryCount;
        Ships.Add(new Ship(id, lane, entry: entry, wordList: WordList));
        spawnFraction = 1 - random.NextDouble();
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

    private void Miss(Ship ship)
    {
        Chain = 0;
        if (ship.Id == Locked) Clean = false;
        if (!Mistakes.Contains(ship.Id)) Mistakes.Add(ship.Id);
    }

    private void Depart(Ship ship)
    {
        Ships.Remove(ship);
        if (ship.Id == Locked) UnlockTarget();
        if (untimed && Ships.Count == 0) SpawnShip();
    }

    public Shot Fire(char letter)
    {
        if (!IsFlying || Locked is not int id || !char.IsAsciiLetter(letter) ||
            Ships.Find(s => s.Id == id) is not { } ship) return new(ShotKind.Ignored);
        var key = char.ToLowerInvariant(letter);
        if (ship.Word[Prefix.Length] != key)
        {
            Miss(ship);
            return new(ShotKind.Miss, ship);
        }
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
        if (!IsFlying || untimed || seconds <= 0) return [];
        SecondsUntilSpawn = Math.Max(0, SecondsUntilSpawn - seconds);
        List<(Ship Ship, double Remaining)>? arrivals = null;
        foreach (var ship in Ships)
        {
            var duration = TimeLimit(ship);
            var remaining = (1 - ship.Progress) * duration;
            ship.Progress = Math.Min(1, ship.Progress + seconds / duration);
            if (ship.Progress >= 1) (arrivals ??= []).Add((ship, remaining));
        }
        List<Ship>? impacts = null;
        if (arrivals is not null)
        {
            impacts = [];
            foreach (var (ship, _) in arrivals.OrderBy(a => a.Remaining))
            {
                Miss(ship);
                Pending.Remove(ship.Id);
                Pending.Add(ship.Id);
                impacts.Add(ship);
                Shields--;
                Depart(ship);
                if (Shields == 0) break;
            }
        }
        if (SecondsUntilSpawn == 0) SpawnShip();
        return impacts is null ? [] : impacts;
    }
}
