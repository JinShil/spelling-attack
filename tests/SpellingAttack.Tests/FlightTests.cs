using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using SpellingAttack.Core;
using Xunit;

namespace SpellingAttack.Tests;

public sealed class FlightTests
{
    private static Flight Ordered() => new(Enumerable.Range(0, Vocabulary.Words.Count));
    private static void Spell(Flight flight, int? target = null)
    {
        var id = target ?? flight.Locked ?? flight.Ships[0].Id;
        Assert.True(flight.LockTarget(id));
        var word = flight.WordList.Words[id];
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
        var hashes = new HashSet<string>();
        foreach (var list in Vocabulary.Lists)
        {
            var folder = Path.Combine(AppContext.BaseDirectory, "word-lists", list.Id);
            Assert.NotEmpty(list.Words);
            Assert.All(list.Words, word => Assert.Matches("^[a-z]{1,32}$", word));
            Assert.Equal(list.Words.Order(), Directory.GetFiles(folder, "*.wav").Select(Path.GetFileNameWithoutExtension).Order());
            foreach (var word in list.Words)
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
    }

    [Fact]
    public void SelectedVocabularyDeterminesTheMissionCheckpointAndPracticeWords()
    {
        var list = Assert.IsType<WordList>(Vocabulary.Find("short-vowels"));
        var flight = Flight.NewMission(new Random(0), list);
        Assert.Equal(Enumerable.Range(0, list.Words.Count), flight.Pending.Order());
        Assert.Equal(list.Words.Count, flight.Total);
        Assert.Equal(0, flight.Cleared);
        Spell(flight);
        flight.Advance(flight.SecondsUntilSpawn);
        var ship = Assert.Single(flight.Ships);
        Assert.True(flight.LockTarget(ship.Id));
        flight.Fire(ship.Word[0]);
        flight.Fire('z');

        var pilot = new Pilot { Flight = flight, WordListId = "silent-e" };
        var saved = PilotSave.Write(pilot);
        var loaded = PilotSave.Read(saved, null, false);
        Assert.Equal("silent-e", loaded.WordListId);
        var restored = Assert.IsType<Flight>(loaded.Flight);
        Assert.Same(list, restored.WordList);
        Assert.Equal(1, restored.Cleared);
        Assert.Equal(ship.Word, Assert.Single(restored.Ships).Word);
        Assert.Equal(ship.Word[..1], restored.Prefix);

        var practice = Flight.NewPractice(restored.Mistakes, restored.WordList);
        Assert.Equal(ship.Word, Assert.Single(practice.Ships).Word);
        Assert.Equal(1, practice.Total);
        Spell(practice);
        Assert.Equal(1, practice.Cleared);

        var damaged = JsonNode.Parse(saved)!;
        damaged["flight"]!["pending"]![0] = list.Words.Count;
        Assert.Null(PilotSave.Read(damaged.ToJsonString(), null, false).Flight);
    }

    [Fact]
    public void LettersRequireALockedTargetAndMissesPreserveProgress()
    {
        var flight = Ordered();
        var lead = Assert.Single(flight.Ships);
        Assert.Equal(ShotKind.Ignored, flight.Fire(' ').Kind);
        Assert.Equal(ShotKind.Ignored, flight.Fire('h').Kind);
        Assert.Equal(ShotKind.Ignored, flight.Fire('C').Kind);
        Assert.Null(flight.Locked);
        Assert.Empty(flight.Prefix);
        Assert.Empty(flight.Mistakes);
        Assert.True(flight.LockTarget(lead.Id));
        Assert.Equal(new Shot(ShotKind.Hit, lead), flight.Fire('C'));
        Assert.Equal(new Shot(ShotKind.Miss, lead), flight.Fire('s'));
        Assert.Equal(new Shot(ShotKind.Miss, lead), flight.Fire('z'));
        Assert.Equal("c", flight.Prefix);
        Assert.Equal(3, flight.Shields);
        Assert.Equal([0], flight.Mistakes);
        Spell(flight);
        Assert.Equal((1, 0L, 130L, "", true), (flight.Cleared, flight.Chain, flight.Score, flight.Prefix, flight.Clean));
        Assert.Null(flight.Locked);
        Assert.Empty(flight.Ships);
        Assert.Equal(ShotKind.Ignored, flight.Fire('d').Kind);
        flight.Advance(flight.SecondsUntilSpawn);
        var next = Assert.Single(flight.Ships);
        Assert.Equal(1, next.Id);
        Assert.Equal(0, next.Progress);
    }

    [Fact]
    public void ShipsKeepEnteringOneAtATimePastFive()
    {
        var flight = new Flight(Enumerable.Range(0, Vocabulary.Words.Count), new Random(2));
        Assert.Single(flight.Ships);
        for (var count = 2; count <= 6; count++)
        {
            Assert.InRange(flight.SecondsUntilSpawn, double.Epsilon, 2);
            flight.Advance(flight.SecondsUntilSpawn / 2);
            Assert.Equal(count - 1, flight.Ships.Count);
            Assert.Empty(flight.Advance(flight.SecondsUntilSpawn));
            Assert.Equal(Enumerable.Range(0, count), flight.Ships.Select(s => s.Id));
            Assert.Equal(0, flight.Ships[^1].Progress);
        }
        Assert.Contains(flight.Ships, s => s.Word == "cat");
        Assert.Contains(flight.Ships, s => s.Word == "cup");
        Assert.Equal(flight.Ships.Count, flight.Ships.Select(s => s.Lane).Distinct().Count());
    }

    [Fact]
    public void SpawnWindowScalesNewAndResumedCountdowns()
    {
        var pilot = new Pilot();
        Assert.Equal(2, pilot.Settings.SpawnWindowSeconds);
        pilot.Settings.SpawnWindowSeconds = 6;
        var flight = pilot.Flight = Flight.NewMission(new Random(1), settings: pilot.Settings);
        var baseline = Flight.NewMission(new Random(1));
        Assert.Single(flight.Ships);
        Assert.Equal(baseline.SecondsUntilSpawn * 3, flight.SecondsUntilSpawn);

        flight.Advance(flight.SecondsUntilSpawn / 2);
        var restored = PilotSave.Read(PilotSave.Write(pilot), null, false);
        var resumed = Assert.IsType<Flight>(restored.Flight);
        Assert.Equal(6, restored.Settings.SpawnWindowSeconds);
        Assert.Equal(flight.SecondsUntilSpawn, resumed.SecondsUntilSpawn, 12);
        restored.Settings.SpawnWindowSeconds = .5;
        Assert.Equal(flight.SecondsUntilSpawn / 12, resumed.SecondsUntilSpawn, 12);
        resumed.Advance(resumed.SecondsUntilSpawn);
        Assert.Equal(2, resumed.Ships.Count);
        Assert.InRange(resumed.SecondsUntilSpawn, double.Epsilon, .5);
    }

    [Fact]
    public void LateUpdateSpawnsOnlyOneShipAndStartsAFreshCountdown()
    {
        var flight = Flight.NewMission(new Random(1));
        flight.Advance(5);
        Assert.Equal(flight.Pending.Take(2), flight.Ships.Select(ship => ship.Id));
        Assert.InRange(flight.SecondsUntilSpawn, double.Epsilon, 2);
    }

    [Fact]
    public void SpawnDelayVariesWithinTwoSecondsAndSurvivesAnEmptyCheckpoint()
    {
        var flight = new Flight(Enumerable.Range(0, Vocabulary.Words.Count), new Random(0));
        var delay = flight.SecondsUntilSpawn;
        Assert.InRange(delay, double.Epsilon, 2);
        Spell(flight);
        Assert.Equal(delay, flight.SecondsUntilSpawn);
        var json = PilotSave.Write(new Pilot { Flight = flight });
        var restored = PilotSave.Read(json, null, false).Flight!;
        Assert.Empty(restored.Ships);
        Assert.Equal(delay, restored.SecondsUntilSpawn);
        restored.Advance(delay / 2);
        Assert.Empty(restored.Ships);
        restored.Advance(restored.SecondsUntilSpawn);
        Assert.Equal(1, Assert.Single(restored.Ships).Id);

        flight.Advance(delay);
        Assert.InRange(flight.SecondsUntilSpawn, double.Epsilon, 2);
        Assert.NotEqual(delay, flight.SecondsUntilSpawn);
    }

    [Fact]
    public void BreachedShipReturnsAtTheEndOfTheQueueAndOtherLocksSurvive()
    {
        var flight = Ordered();
        flight.Advance(flight.SecondsUntilSpawn);
        var fast = flight.Ships[0];
        var slow = flight.Ships[1];
        Assert.True(flight.LockTarget(slow.Id));
        flight.Fire(slow.Word[0]);
        Assert.Empty(flight.Advance(2));
        var before = slow.Progress;
        Assert.True(fast.Progress > before && before > 0);
        Assert.Equal([fast], flight.Advance((1 - fast.Progress) * flight.TimeLimit(fast) + .01));
        Assert.Equal((2, 0L, 0, slow.Id, slow.Word[..1]), (flight.Shields, flight.Chain, flight.Cleared, flight.Locked, flight.Prefix));
        Assert.InRange(slow.Progress, before, 1);
        Assert.Equal(Enumerable.Range(1, 19).Append(fast.Id), flight.Pending);
        while (flight.Pending.Count > 1)
        {
            Spell(flight);
            if (flight.Ships.Count == 0) flight.Advance(flight.SecondsUntilSpawn);
        }
        Assert.Equal(fast.Id, Assert.Single(flight.Ships).Id);
        Assert.Equal(fast.Id, Assert.Single(flight.Advance(30)).Id);
        Assert.True(flight.LockTarget(fast.Id));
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
        var entries = new HashSet<int>();
        for (var i = 0; i < 20; i++)
        {
            Assert.True(flight.IsFlying);
            var ship = Assert.Single(flight.Ships);
            var before = flight.Score;
            Assert.True(heard.Add(ship.Id));
            Assert.True(entries.Add(Assert.IsType<int>(ship.Entry)));
            Spell(flight);
            Assert.Equal(100 * Math.Min(5, i + 1) + ship.Word.Length * 10, flight.Score - before);
            flight.Advance(flight.SecondsUntilSpawn);
        }
        Assert.Equal(20, flight.BestChain);
        Assert.Equal(20, flight.Cleared);
        Assert.False(flight.IsFlying);
    }

    [Fact]
    public void SavesRoundTripWithEmptyOrPartialLocksAndMigrateLeadOnlyApproaches()
    {
        var pilot = PilotSave.Read(null, """{"settings":{"voice":77},"list":["outside"]}""", true);
        Assert.Equal(77, pilot.Settings.Voice);
        Assert.Equal(2, pilot.Settings.SpawnWindowSeconds);
        Assert.True(pilot.Settings.ReducedMotion);
        Assert.Null(pilot.Flight);
        var f = pilot.Flight = Ordered();
        f.Advance(f.SecondsUntilSpawn);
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
        data.AsObject().Remove("wordListId");
        saved.Remove("wordListId");
        data["pace"] = "cadet";
        saved["pace"] = "cadet";
        saved["secondsUntilSpawn"] = 5.75;
        var migrated = PilotSave.Read(data.ToJsonString(), null, false).Flight!;
        Assert.Equal(2, migrated.SecondsUntilSpawn);
        Assert.Equal(f.TimeLimit(f.Ships[0]), migrated.TimeLimit(migrated.Ships[0]));

        saved.Remove("secondsUntilSpawn");
        saved.Remove("entryOffset");
        foreach (var ship in saved["ships"]!.AsArray()) ship!.AsObject().Remove("entry");
        var oldSave = PilotSave.Read(data.ToJsonString(), null, false).Flight!;
        Assert.Equal(f.Ships.Select(s => (s.Lane, s.Progress)), oldSave.Ships.Select(s => (s.Lane, s.Progress)));
        Assert.All(oldSave.Ships, ship => Assert.Null(ship.Entry));
        Assert.Equal(f.Locked, oldSave.Locked);
        saved.Remove("ships");
        saved.Remove("locked");
        saved["prefix"] = "ca";
        saved["remaining"] = (23 + f.Ships[0].Word.Length * .85) * .9;
        var restored = PilotSave.Read(data.ToJsonString(), null, false).Flight!;
        Assert.Equal(0, restored.Locked);
        Assert.Equal("ca", restored.Prefix);
        var lead = Assert.Single(restored.Ships);
        Assert.Equal(.1, lead.Progress, 10);
        Assert.Null(lead.Entry);
    }

    [Fact]
    public void InvalidCheckpointsCannotIntroduceUnlistedWordsOrInvalidShips()
    {
        var flight = Ordered();
        flight.Advance(flight.SecondsUntilSpawn);
        Assert.True(flight.LockTarget(1));
        flight.Fire('d');
        var json = PilotSave.Write(new Pilot { Flight = flight, Best = 130 });
        Action<JsonNode>[] corrupt =
        [
            f => f["pending"]![0] = 32, f => f["pending"] = new JsonArray(1,1),
            f => f["prefix"] = "outside", f => f["locked"] = 3, f => f["ships"]![1]!["id"] = 20,
            f => f["ships"]![1]!["id"] = 0, f => f["ships"]![1]!["lane"] = 0,
            f => f["ships"]![1]!["lane"] = 20, f => f["ships"]![1]!["progress"] = 1,
            f => f["ships"]![1]!["entry"] = 24, f => f["entryOffset"] = -1,
            f => f["shields"] = 0, f => f["clean"] = null,
            f => f["secondsUntilSpawn"] = -1, f => f["secondsUntilSpawn"] = 6.01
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
