using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using SpellingAttack.Core;
using Xunit;

namespace SpellingAttack.Tests;

public sealed class FlightTests
{
    private static Flight Ordered() => new(Pace.Pilot, Enumerable.Range(0, Vocabulary.Words.Count));
    private static void Spell(Flight flight, int? target = null)
    {
        var id = target ?? flight.Locked ?? flight.Ships[0].Id;
        var word = Vocabulary.Words[id];
        for (var i = flight.Prefix.Length; i < word.Length; i++)
        {
            var shot = flight.Fire(word[i]);
            Assert.Equal(i == word.Length - 1 ? ShotKind.Destroyed : ShotKind.Hit, shot.Kind);
            Assert.Equal(id, shot.Target?.Id);
        }
    }

    [Fact]
    public void MissionsShuffleTheSameTwentyWords()
    {
        Assert.Equal(20, Vocabulary.Words.Count);
        Assert.Equal(20, Vocabulary.Words.Distinct().Count());
        Assert.All(Vocabulary.Words, w => Assert.Matches("^[a-z]{3,4}$", w));
        var a = Flight.NewMission(random: new Random(1));
        var b = Flight.NewMission(random: new Random(78));
        Assert.NotEqual(a.Pending.ToArray(), b.Pending.ToArray());
        Assert.Equal(Enumerable.Range(0, 20), a.Pending.Order());
        Assert.Equal(a.Pending[0], Assert.Single(a.Ships).Id);
    }

    [Fact]
    public void EveryWordHasItsOwnLosslessRecording()
    {
        var folder = Path.Combine(AppContext.BaseDirectory, "voice");
        Assert.Equal(Vocabulary.Words.Order(), Directory.GetFiles(folder, "*.wav").Select(Path.GetFileNameWithoutExtension).Order());
        var hashes = new HashSet<string>();
        foreach (var word in Vocabulary.Words)
        {
            var clip = File.ReadAllBytes(Path.Combine(folder, word + ".wav"));
            Assert.True(clip.Length > 1024);
            Assert.True(clip.AsSpan(0, 4).SequenceEqual("RIFF"u8) && clip.AsSpan(8, 4).SequenceEqual("WAVE"u8));
            Assert.Equal(1, BinaryPrimitives.ReadUInt16LittleEndian(clip.AsSpan(20)));
            Assert.Equal(1, BinaryPrimitives.ReadUInt16LittleEndian(clip.AsSpan(22)));
            Assert.Equal(24000U, BinaryPrimitives.ReadUInt32LittleEndian(clip.AsSpan(24)));
            Assert.Equal(16, BinaryPrimitives.ReadUInt16LittleEndian(clip.AsSpan(34)));
            Assert.True(hashes.Add(Convert.ToHexString(SHA256.HashData(clip))));
        }
    }

    [Fact]
    public void InitialLocksOneVisibleTargetAndMissesPreserveProgress()
    {
        var flight = Ordered();
        var lead = Assert.Single(flight.Ships);
        Assert.Equal(ShotKind.Ignored, flight.Fire(' ').Kind);
        Assert.Equal(ShotKind.Miss, flight.Fire('h').Kind);
        Assert.Null(flight.Locked);
        Assert.Empty(flight.Mistakes);
        Assert.Equal(new Shot(ShotKind.Hit, lead), flight.Fire('C'));
        Assert.Equal(ShotKind.Miss, flight.Fire('s').Kind);
        Assert.Equal(ShotKind.Miss, flight.Fire('z').Kind);
        Assert.Equal("c", flight.Prefix);
        Assert.Equal(3, flight.Shields);
        Assert.Equal([0], flight.Mistakes);
        Spell(flight);
        Assert.Equal((1, 0L, 130L, "", true), (flight.Cleared, flight.Chain, flight.Score, flight.Prefix, flight.Clean));
        Assert.Null(flight.Locked);
        var next = Assert.Single(flight.Ships);
        Assert.Equal(1, next.Id);
        Assert.Equal(0, next.Progress);
    }

    [Fact]
    public void ShipsEnterOneAtATimeUntilTheLanesFill()
    {
        var flight = new Flight(Pace.Cadet, Enumerable.Range(0, Vocabulary.Words.Count));
        flight.Advance(4.5);
        Assert.Single(flight.Ships);
        flight.Advance(.5);
        Assert.Equal([0, 1], flight.Ships.Select(s => s.Id));
        Assert.Equal(0, flight.Ships[^1].Progress);
        for (var count = 3; count <= 5; count++)
        {
            flight.Advance(5);
            Assert.Equal(count, flight.Ships.Count);
        }
        Assert.Equal([0, 1, 2, 4, 5], flight.Ships.Select(s => s.Id));
        flight.Advance(2);
        Spell(flight, 4);
        Assert.Equal(4, flight.Ships.Count);
        flight.Advance(3);
        Assert.Equal([0, 1, 2, 5, 6], flight.Ships.Select(s => s.Id));
        Assert.Equal(0, flight.Ships[^1].Progress);
    }

    [Fact]
    public void BreachedShipReturnsAtTheEndOfTheQueueAndOtherLocksSurvive()
    {
        var flight = Ordered();
        flight.Advance(4);
        var fast = flight.Ships[0];
        var slow = flight.Ships[1];
        flight.Fire(slow.Word[0]);
        Assert.Empty(flight.Advance(2));
        var before = slow.Progress;
        Assert.True(fast.Progress > before && before > 0);
        Assert.Equal([fast], flight.Advance((1 - fast.Progress) * flight.TimeLimit(fast) + .01));
        Assert.Equal((2, 0L, 0, slow.Id, slow.Word[..1]), (flight.Shields, flight.Chain, flight.Cleared, flight.Locked, flight.Prefix));
        Assert.InRange(slow.Progress, before, 1);
        Assert.Equal(Enumerable.Range(1, 19).Append(fast.Id), flight.Pending);
        while (flight.Pending.Count > 1) Spell(flight);
        Assert.Equal(fast.Id, Assert.Single(flight.Ships).Id);
        Assert.Equal(fast.Id, Assert.Single(flight.Advance(30)).Id);
        flight.Fire(fast.Word[0]);
        Assert.Equal(fast.Id, Assert.Single(flight.Advance(30)).Id);
        Assert.False(flight.IsFlying);
        Assert.Null(flight.Locked);
        Assert.Equal("", flight.Prefix);
        Assert.Equal([fast.Id], flight.Mistakes);
        Assert.Equal(ShotKind.Ignored, flight.Fire(fast.Word[0]).Kind);
    }

    [Fact]
    public void TwentyKillsClearTheMissionWithABonusCappedAtFive()
    {
        var flight = Flight.NewMission();
        var heard = new HashSet<int>();
        for (var i = 0; i < 20; i++)
        {
            Assert.True(flight.IsFlying);
            var ship = Assert.Single(flight.Ships);
            var before = flight.Score;
            Assert.True(heard.Add(ship.Id));
            Spell(flight);
            Assert.Equal(100 * Math.Min(5, i + 1) + ship.Word.Length * 10, flight.Score - before);
        }
        Assert.Equal(20, flight.BestChain);
        Assert.Equal(20, flight.Cleared);
        Assert.False(flight.IsFlying);
        var limits = Enum.GetValues<Pace>().Select(p =>
        {
            var f = Flight.NewMission(p, new Random(7));
            return f.TimeLimit(f.Ships[0]);
        }).ToArray();
        Assert.True(limits[0] > limits[1] && limits[1] > limits[2]);
    }

    [Fact]
    public void SavesRoundTripWithEmptyOrPartialLocksAndMigrateLeadOnlyApproaches()
    {
        var pilot = PilotSave.Read(null, """{"settings":{"voice":77},"list":["outside"]}""", true);
        Assert.Equal(77, pilot.Settings.Voice);
        Assert.True(pilot.Settings.ReducedMotion);
        Assert.Null(pilot.Flight);
        var f = pilot.Flight = Ordered();
        f.Advance(4);
        f.Advance(1);
        Assert.True(f.LockTarget(1));
        void RoundTrip()
        {
            var json = PilotSave.Write(pilot);
            Assert.Equal(json, PilotSave.Write(PilotSave.Read(json, null, false)));
        }
        RoundTrip();
        f.Fire('d');
        RoundTrip();

        var data = JsonNode.Parse(PilotSave.Write(pilot))!;
        var saved = data["flight"]!.AsObject();
        saved.Remove("secondsUntilSpawn");
        var oldSave = PilotSave.Read(data.ToJsonString(), null, false).Flight!;
        Assert.Equal(f.Ships.Select(s => (s.Lane, s.Progress)), oldSave.Ships.Select(s => (s.Lane, s.Progress)));
        Assert.Equal(f.Locked, oldSave.Locked);
        saved.Remove("ships");
        saved.Remove("locked");
        saved["prefix"] = "ca";
        saved["remaining"] = f.TimeLimit(f.Ships[0]) / 2;
        var restored = PilotSave.Read(data.ToJsonString(), null, false).Flight!;
        Assert.Equal(0, restored.Locked);
        Assert.Equal("ca", restored.Prefix);
        Assert.Equal(.5, Assert.Single(restored.Ships).Progress);
    }

    [Fact]
    public void InvalidCheckpointsCannotIntroduceUnlistedWordsOrInvalidShips()
    {
        var flight = Ordered();
        flight.Advance(4);
        flight.Fire('d');
        var json = PilotSave.Write(new Pilot { Flight = flight, Best = 130 });
        Action<JsonNode>[] corrupt =
        [
            f => f["pending"]![0] = 32, f => f["pending"] = new JsonArray(1,1),
            f => f["prefix"] = "outside", f => f["locked"] = 3, f => f["ships"]![1]!["id"] = 20,
            f => f["ships"]![1]!["lane"] = 0, f => f["ships"]![1]!["progress"] = 1,
            f => f["shields"] = 0, f => f["clean"] = null, f => f["secondsUntilSpawn"] = -1
        ];
        foreach (var change in corrupt)
        {
            var data = JsonNode.Parse(json)!;
            change(data["flight"]!);
            var loaded = PilotSave.Read(data.ToJsonString(), null, false);
            Assert.Null(loaded.Flight);
            Assert.Equal(130, loaded.Best);
        }
        Assert.Null(PilotSave.Read("{", null, false).Flight);
    }
}
