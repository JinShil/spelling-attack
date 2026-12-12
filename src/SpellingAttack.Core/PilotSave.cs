using System.Text.Json;
using System.Text.Json.Serialization;

namespace SpellingAttack.Core;

public sealed class GameSettings
{
    public const double MinSpawnWindow = .5;
    public const double MaxSpawnWindow = 6;
    public const double SpawnWindowStep = .5;
    public double SpawnWindowSeconds
    {
        get;
        set
        {
            if (value is >= MinSpawnWindow and <= MaxSpawnWindow)
                field = Math.Round(value / SpawnWindowStep) * SpawnWindowStep;
        }
    } = 2;
    public double Voice { get; set; } = 100;
    public double Effects { get; set; } = 55;
    public bool ReducedMotion { get; set; }
}

public sealed class Pilot
{
    public Flight? Flight { get; set; }
    public string WordListId { get; set; } = Vocabulary.Default.Id;
    public long Best { get; set; }
    public GameSettings Settings { get; } = new();
}

[JsonSerializable(typeof(Pilot))]
[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase)]
internal partial class SaveJson : JsonSerializerContext;

public static class PilotSave
{
    public const string Key = "spelling-attack.orbital.v1";
    public const string LegacyKey = "spelling-attack.lantern-keep.v1";

    public static string Write(Pilot pilot) => JsonSerializer.Serialize(pilot, SaveJson.Default.Pilot);

    public static Pilot Read(string? current, string? legacy, bool reducedMotion)
    {
        var pilot = new Pilot();
        pilot.Settings.ReducedMotion = reducedMotion;
        try
        {
            using var saved = JsonDocument.Parse(current ?? "null");
            var data = saved.RootElement;
            using var prior = data.ValueKind == JsonValueKind.Null && legacy is not null
                ? JsonDocument.Parse(legacy) : null;
            var settings = Field(prior?.RootElement ?? data, "settings");
            if (Number(Field(settings, "spawnWindowSeconds")) is double window)
                pilot.Settings.SpawnWindowSeconds = window;
            pilot.Settings.Voice = Volume(settings, "voice", 100, 15);
            pilot.Settings.Effects = Volume(settings, "effects", 55, 0);
            pilot.Settings.ReducedMotion = Boolean(Field(settings, "reducedMotion")) ?? reducedMotion;
            pilot.Best = Count(Field(data, "best")) ?? 0;
            pilot.Flight = ReadFlight(Field(data, "flight"), pilot.Settings);
            pilot.WordListId = ReadWordList(Field(data, "wordListId"))?.Id
                ?? pilot.Flight?.WordListId ?? Vocabulary.Default.Id;
        }
        catch (JsonException) { /* An unreadable checkpoint starts a fresh pilot. */ }
        return pilot;
    }

    private static JsonElement Field(JsonElement obj, string key) =>
        obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(key, out var value) ? value : default;

    private static long? Count(JsonElement value) =>
        value.ValueKind == JsonValueKind.Number && value.TryGetInt64(out var n) && n is >= 0 and <= 9_007_199_254_740_991 ? n : null;

    private static double? Number(JsonElement value) =>
        value.ValueKind == JsonValueKind.Number && value.TryGetDouble(out var n) && double.IsFinite(n) ? n : null;

    private static bool? Boolean(JsonElement value) => value.ValueKind switch
    {
        JsonValueKind.True => true,
        JsonValueKind.False => false,
        _ => null
    };

    private static double Volume(JsonElement sound, string key, double fallback, double floor) =>
        Math.Clamp(Number(Field(sound, key)) ?? fallback, floor, 100);

    private static WordList? ReadWordList(JsonElement value) =>
        value.ValueKind == JsonValueKind.String ? Vocabulary.Find(value.GetString()) : null;

    private static List<int>? Ids(JsonElement value, int wordCount)
    {
        if (value.ValueKind != JsonValueKind.Array || value.GetArrayLength() > wordCount) return null;
        var ids = new List<int>();
        foreach (var entry in value.EnumerateArray())
        {
            if (Count(entry) is not long id || id >= wordCount || ids.Contains((int)id)) return null;
            ids.Add((int)id);
        }
        return ids;
    }

    private static Flight? ReadFlight(JsonElement data, GameSettings settings)
    {
        var listId = Field(data, "wordListId");
        var wordList = listId.ValueKind == JsonValueKind.Undefined ? Vocabulary.Default : ReadWordList(listId);
        if (wordList is null || Ids(Field(data, "pending"), wordList.Words.Count) is not { Count: > 0 } pending ||
            Ids(Field(data, "mistakes"), wordList.Words.Count) is not { } mistakes || Count(Field(data, "shields")) is not long shields ||
            shields is < 1 or > Flight.MaxShields || Count(Field(data, "score")) is not long score ||
            Count(Field(data, "chain")) is not long chain || Count(Field(data, "bestChain")) is not long best || best < chain ||
            Field(data, "prefix") is not { ValueKind: JsonValueKind.String } prefix || Boolean(Field(data, "clean")) is not bool clean)
            return null;

        var offset = Field(data, "entryOffset");
        var entryOffset = offset.ValueKind == JsonValueKind.Undefined ? 0 : Count(offset);
        if (entryOffset is not long start || start >= Flight.EntryCount) return null;
        var flight = new Flight(pending, (int)start, wordList, settings: settings)
        {
            Shields = (int)shields,
            Score = score,
            Chain = chain,
            BestChain = best,
            Prefix = prefix.GetString()!,
            Clean = clean
        };
        flight.Mistakes.AddRange(mistakes);
        var spawn = Field(data, "secondsUntilSpawn");
        if (spawn.ValueKind != JsonValueKind.Undefined)
        {
            if (Number(spawn) is not double seconds || seconds is < 0 or > GameSettings.MaxSpawnWindow) return null;
            flight.SecondsUntilSpawn = Math.Min(seconds, settings.SpawnWindowSeconds);
        }
        var ships = Field(data, "ships");
        if (ships.ValueKind == JsonValueKind.Undefined)
        {
            // The first orbital saves stored the lead ship's remaining seconds at its selected speed.
            var lead = new Ship(flight.Ships[0].Id, 0, wordList: wordList);
            var duration = flight.TimeLimit(lead);
            if (Field(data, "pace") is { ValueKind: JsonValueKind.String } pace)
                duration += pace.GetString() switch { "cadet" => 6, "ace" => -4.5, _ => 0 };
            if (Number(Field(data, "remaining")) is not double seconds || seconds <= 0 || seconds > duration) return null;
            lead.Progress = 1 - seconds / duration;
            flight.Ships[0] = lead;
            if (flight.Prefix.Length > 0) flight.Locked = lead.Id;
            else flight.Clean = true;
        }
        else
        {
            if (!RestoreShips(flight, ships)) return null;
            var locked = Field(data, "locked");
            if (locked.ValueKind != JsonValueKind.Null)
            {
                if (Count(locked) is not long id || !flight.Ships.Any(s => s.Id == id)) return null;
                flight.Locked = (int)id;
            }
        }

        if (flight.Locked is not int target) return flight.Prefix.Length == 0 ? flight : null;
        var word = wordList.Words[target];
        return word != flight.Prefix && word.StartsWith(flight.Prefix, StringComparison.Ordinal) ? flight : null;
    }

    private static bool RestoreShips(Flight flight, JsonElement ships)
    {
        if (ships.ValueKind != JsonValueKind.Array || ships.GetArrayLength() > flight.Pending.Count) return false;
        flight.Ships.Clear();
        foreach (var ship in ships.EnumerateArray())
        {
            if (Count(Field(ship, "id")) is not long id || id >= flight.Total || !flight.Pending.Contains((int)id) ||
                Count(Field(ship, "lane")) is not long lane || lane >= flight.Total ||
                Number(Field(ship, "progress")) is not double progress || progress is < 0 or >= 1 ||
                flight.Ships.Any(s => s.Lane == lane || s.Id == id)) return false;
            var savedEntry = Field(ship, "entry");
            var entry = Count(savedEntry);
            if (savedEntry.ValueKind != JsonValueKind.Undefined &&
                (entry is null || entry >= Flight.EntryCount || flight.Ships.Any(s => s.Entry == entry)))
                return false;
            flight.Ships.Add(new Ship((int)id, (int)lane, progress, (int?)entry, flight.WordList));
        }
        return true;
    }
}
