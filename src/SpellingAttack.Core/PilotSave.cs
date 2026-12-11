using System.Text.Json;
using System.Text.Json.Serialization;

namespace SpellingAttack.Core;

public sealed class SoundSettings
{
    public double Voice { get; set; } = 100;
    public double Effects { get; set; } = 55;
    public bool ReducedMotion { get; set; }
}

public sealed class Pilot
{
    public Flight? Flight { get; set; }
    public long Best { get; set; }
    public Pace Pace { get; set; } = Pace.Pilot;
    public SoundSettings Settings { get; } = new();
}

[JsonSerializable(typeof(Pilot))]
[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase, UseStringEnumConverter = true)]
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
            var sound = Field(prior?.RootElement ?? data, "settings");
            pilot.Settings.Voice = Volume(sound, "voice", 100, 15);
            pilot.Settings.Effects = Volume(sound, "effects", 55, 0);
            pilot.Settings.ReducedMotion = Boolean(Field(sound, "reducedMotion")) ?? reducedMotion;
            pilot.Best = Count(Field(data, "best")) ?? 0;
            pilot.Pace = ReadPace(Field(data, "pace")) ?? Pace.Pilot;
            pilot.Flight = ReadFlight(Field(data, "flight"));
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

    private static Pace? ReadPace(JsonElement value) => value.ValueKind != JsonValueKind.String ? null : value.GetString() switch
    {
        "cadet" => Pace.Cadet,
        "pilot" => Pace.Pilot,
        "ace" => Pace.Ace,
        _ => null
    };

    private static List<int>? Ids(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.Array || value.GetArrayLength() > Vocabulary.Words.Count) return null;
        var ids = new List<int>();
        foreach (var entry in value.EnumerateArray())
        {
            if (Count(entry) is not long id || id >= Vocabulary.Words.Count || ids.Contains((int)id)) return null;
            ids.Add((int)id);
        }
        return ids;
    }

    private static Flight? ReadFlight(JsonElement data)
    {
        if (ReadPace(Field(data, "pace")) is not Pace pace || Ids(Field(data, "pending")) is not { Count: > 0 } pending ||
            Ids(Field(data, "mistakes")) is not { } mistakes || Count(Field(data, "shields")) is not long shields ||
            shields is < 1 or > Flight.MaxShields || Count(Field(data, "score")) is not long score ||
            Count(Field(data, "chain")) is not long chain || Count(Field(data, "bestChain")) is not long best || best < chain ||
            Field(data, "prefix") is not { ValueKind: JsonValueKind.String } prefix || Boolean(Field(data, "clean")) is not bool clean)
            return null;

        var flight = new Flight(pace, pending)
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
            if (Number(spawn) is not double seconds || seconds is < 0 or > Flight.MaxSpawnInterval) return null;
            flight.SecondsUntilSpawn = seconds;
        }
        var ships = Field(data, "ships");
        if (ships.ValueKind == JsonValueKind.Undefined)
        {
            // The first orbital saves stored only the lead ship's remaining approach time.
            var lead = flight.Ships[0];
            var duration = flight.TimeLimit(lead);
            if (Number(Field(data, "remaining")) is not double seconds || seconds <= 0 || seconds > duration) return null;
            lead.Progress = 1 - seconds / duration;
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
        var word = Vocabulary.Words[target];
        return word != flight.Prefix && word.StartsWith(flight.Prefix, StringComparison.Ordinal) ? flight : null;
    }

    private static bool RestoreShips(Flight flight, JsonElement ships)
    {
        if (ships.ValueKind != JsonValueKind.Array || ships.GetArrayLength() is < 1 or > Flight.LaneCount) return false;
        flight.Ships.Clear();
        foreach (var ship in ships.EnumerateArray())
        {
            if (Count(Field(ship, "id")) is not long id || id >= Vocabulary.Words.Count || !flight.Pending.Contains((int)id) ||
                Count(Field(ship, "lane")) is not long lane || lane >= Flight.LaneCount ||
                Number(Field(ship, "progress")) is not double progress || progress is < 0 or >= 1 ||
                flight.Ships.Any(s => s.Lane == lane || s.Word[0] == Vocabulary.Words[(int)id][0])) return false;
            flight.Ships.Add(new Ship((int)id, (int)lane, progress));
        }
        return true;
    }
}
