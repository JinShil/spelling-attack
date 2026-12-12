using System.Numerics;
using SpellingAttack.Core;
using static SpellingAttack.Graphics.Models;

namespace SpellingAttack.Graphics;

internal sealed class SpaceScene
{
    internal readonly record struct Label(Ship Ship, Vector2 Point, float Radius, string Typed, bool Locked, bool Radio, bool Speaking)
    {
        public Vector2 Slots { get; init; } = new(Point.X, Point.Y + Radius * .74f + 4);
        public bool Crowded { get; init; }
    }
    private readonly record struct Area(float Left, float Top, float Right, float Bottom)
    {
        public bool Overlaps(Area other) => Left < other.Right && Right > other.Left && Top < other.Bottom && Bottom > other.Top;
    }
    internal readonly record struct Trail(Vector3 From, Vector3 To, int Color, float Opacity, float Width);
    internal readonly record struct Fireball(Vector2 Center, double Radius, double Opacity);
    internal readonly record struct ScorePopup(Vector2 Center, double Radius, double Progress, long Score);
    internal readonly record struct Destruction(long Points, long Chain);
    private sealed class Particle(Vector3 at, Vector3 velocity, double life, int color, float width = .037f)
    {
        public Vector3 At = at;
        public readonly Vector3 Velocity = velocity;
        public readonly double Duration = life;
        public double Life = life;
        public readonly int Color = color;
        public readonly float Width = width;
    }
    private sealed class Bolt(Ship target, int letterIndex, Destruction? destruction)
    {
        public readonly Ship Target = target;
        public readonly int LetterIndex = letterIndex;
        public readonly Destruction? Destruction = destruction;
        public Vector3? From;
        public double Elapsed;
    }
    private sealed record EnemyBolt(Vector3 From, Vector3 To, double TravelTime, int Side) { public double Elapsed; }
    private sealed record Blast(ModelPose Pose, Ship Ship, long? Score) { public double Elapsed; }

    private static readonly (Vector3 Entry, float ImpactDepth, float Bank)[] Lanes = [
        (V(1.1, 5.1, 74), 4.55f, 0),
        (V(-26, 6.6, 80), 4.7f, -.12f),
        (V(26, 3.4, 80), 4.7f, .12f),
        (V(-14.6, 16.8, 88), 4.95f, -.21f),
        (V(14.6, 16.8, 88), 4.95f, .21f)];
    private static readonly (Vector3 At, float Size)[] Rocks = [
        (V(-12, -2, 33), 1.45f), (V(11, 4.5, 42), 1.1f), (V(6.8, -3.2, 23), .69f),
        (V(-6.8, 4.6, 51), 1.6f), (V(18, -1.2, 48), 2.3f), (V(-14, 1, 47), .81f)];
    private static readonly Vector3[] Dust = Enumerable.Range(0, 72).Select(i =>
        V(Math.Cos(i * 2.399963) * (3 + i * 31 % 41), Math.Sin(i * 2.399963) * (3 + i * 17 % 27), i * 13.7 % 80)).ToArray();
    private static readonly (double TipOffset, double TipY, double HeelOffset)[] GunPairs =
        [(.305, .76, .45), (.17, .71, .265)];
    internal static readonly Vector3 Planet = new(80, 50, 180);
    internal const float PlanetRadius = 50;
    private const double TurnSeconds = .3;
    private const double BoltSpeed = 120;
    private const double MinBoltSeconds = .075;
    private const float BoltLength = 5;
    private const double EnemyBoltSpeed = 100;
    private const double MinEnemyBoltSeconds = .18;
    private const double ShieldJoltSeconds = .23;
    private const double ShieldFlashSeconds = .48;
    private const double BlastSeconds = .86;
    private const double ScoreSeconds = .65;

    private readonly List<Bolt> bolts = [];
    private readonly List<EnemyBolt> enemyBolts = [];
    private readonly List<Particle> particles = [];
    private readonly List<Blast> blasts = [];
    private readonly List<Area> occupied = [];
    private readonly Dictionary<Ship, Vector3> entryPoints = [];
    private readonly ModelPose[] guns = new ModelPose[GunPairs.Length * 2];
    private Ship? cameraTarget, restoredLock, flashShip;
    private Vector3 heading = Vector3.UnitZ, turnFrom = Vector3.UnitZ, idleHeading = Vector3.UnitZ;
    private Camera entryView = new(1440, 900);
    private double turnTime = TurnSeconds, flash, shieldImpactAge = ShieldFlashSeconds;
    private int muzzle, shieldImpactSide;

    public Camera Camera { get; private set; }
    public bool InFlight { get; private set; }
    public bool HasCombatEffects => bolts.Count > 0 || enemyBolts.Count > 0 || blasts.Count > 0 || shieldImpactAge < ShieldFlashSeconds;
    public event Action<int>? LaserFired;
    public event Action? ReturnFireHit;
    public event Action<long>? TargetExploded;
    public double Age { get; private set; }
    public List<ModelPose> Objects { get; } = [];
    public List<Label> Labels { get; } = [];
    public List<Trail> Trails { get; } = [];
    public List<Fireball> Fireballs { get; } = [];
    public Label? ClearedLabel { get; private set; }
    public ScorePopup? EarnedScore { get; private set; }
    public double ShieldFlash { get; private set; }

    public void Reset(Flight? flight)
    {
        particles.Clear();
        bolts.Clear();
        enemyBolts.Clear();
        blasts.Clear();
        entryPoints.Clear();
        Labels.Clear();
        Trails.Clear();
        Fireballs.Clear();
        ClearedLabel = null;
        EarnedScore = null;
        cameraTarget = flashShip = null;
        restoredLock = flight?.Ships.Find(s => s.Id == flight.Locked);
        heading = turnFrom = idleHeading = Vector3.UnitZ;
        turnTime = TurnSeconds;
        shieldImpactAge = ShieldFlashSeconds;
        ShieldFlash = flash = Age = 0;
        muzzle = 0;
        // Input can arrive between launch and the next animation frame.
        if (flight is not null && Camera.Width > 0)
            Update(new Camera(Camera.Width, Camera.Height), 0, flight, null, false, false);
    }

    public void QueueShot(Ship ship, int letterIndex, Destruction? destruction = null) =>
        bolts.Add(new(ship, letterIndex, destruction));

    public void ReturnFire(Ship ship)
    {
        var raider = Raider(ship);
        var side = ship.Id % 2 * 2 - 1;
        var from = raider.ToWorld(V(.32 * side, .025, .63));
        // Aim at the canopy so the incoming laser crosses the player's view in a head-on lock.
        var sight = new Camera(entryView.Width, entryView.Height, Vector3.Normalize(raider.At));
        var to = sight.Anchor(.5 + .19 * side, .62, 1.45);
        enemyBolts.Add(new(from, to, Math.Max(MinEnemyBoltSeconds, Vector3.Distance(from, to) / EnemyBoltSpeed), side));
    }

    public void CancelQueuedShots(int shipId) => bolts.RemoveAll(bolt => bolt.From is null && bolt.Target.Id == shipId);

    public Ship? ClosestShip(Flight flight) => flight.Ships.MinBy(ship => Raider(ship).At.LengthSquared());

    private Vector3 MuzzlePosition(int barrel) => guns[barrel].ToWorld(new(0, 0, .75f));

    public void HitShield(Ship ship)
    {
        bolts.RemoveAll(bolt => bolt.Target == ship);
        var raider = Raider(ship);
        StrikeShield(ship.Lane == 0 ? ship.Id % 2 * 2 - 1 : Math.Sign(raider.At.X));
        Explode(raider, ship, null);
    }

    private void StrikeShield(int side)
    {
        shieldImpactAge = 0;
        shieldImpactSide = side;
    }

    private void Explode(ModelPose pose, Ship ship, long? score)
    {
        blasts.Add(new(pose, ship, score));
        Burst(pose.At, 38, 6.5, 0xff914d);
        Burst(pose.At, 15, 5, 0xffedb2);
    }

    private void Burst(Vector3 at, int count, double speed, int color)
    {
        var random = Random.Shared;
        for (var i = 0; i < count; i++)
        {
            var v = V(random.NextDouble() - .5, random.NextDouble() - .5, random.NextDouble() - .5);
            v *= (float)((.4 + .6 * random.NextDouble()) * speed / Math.Max(1e-8, v.Length()));
            particles.Add(new(at, v, .25 + random.NextDouble() * .52, color));
        }
    }

    private Vector3 EntryPoint(Ship ship, Vector3 fallback)
    {
        if (ship.Entry is not int cell) return fallback;
        if (entryPoints.TryGetValue(ship, out var entry)) return entry;

        // Choose the entry point from the viewport once so resizing cannot change the ship's course.
        var column = cell * 3 % Flight.EntryColumns;
        var row = cell % Flight.EntryRows;
        var x = .10 + .80 * (column + .25 + ship.Id % 5 * .125) / Flight.EntryColumns;
        var top = Math.Clamp(96 / entryView.Height, .22f, .39f);
        var bottom = Math.Clamp(1 - 115 / entryView.Height, .58f, .69f);
        var y = top + (bottom - top) * (row + .25 + ship.Id / 5 / 6.0) / Flight.EntryRows;
        entry = entryView.Anchor(x, y, fallback.Z);
        entryPoints.Add(ship, entry);
        return entry;
    }

    private ModelPose Raider(Ship ship)
    {
        var (fallback, impactDepth, bank) = Lanes[ship.Lane % Lanes.Length];
        var entry = EntryPoint(ship, fallback);
        // The player is at the origin. The shield intercepts the ship along that line.
        var impact = entry * (impactDepth / entry.Z);
        var at = Vector3.Lerp(entry, impact, (float)ship.Progress);
        var forward = -Vector3.Normalize(entry);
        var pitch = -MathF.Asin(forward.Y);
        var yaw = MathF.Atan2(forward.X, forward.Z);
        var basis = Matrix4x4.CreateRotationZ(bank) * Matrix4x4.CreateRotationX(pitch) * Matrix4x4.CreateRotationY(yaw);
        return new(1 + ship.Id % 3, at, basis, 2.03f, flashShip == ship ? (float)(flash / .16) : 0);
    }

    private bool Aim(Camera viewport, Ship? target, Ship? radio, double dt, bool reduced)
    {
        if (target is null && radio is { Entry: not null } && idleHeading != Vector3.UnitZ)
        {
            // Bring a new radio contact into view if the cockpit is still aimed at a cleared target.
            var idle = new Camera(viewport.Width, viewport.Height, idleHeading);
            var view = idle.ToView(Raider(radio).At);
            var point = idle.ProjectView(view);
            if (view.Z <= 0 || point.X < idle.Width * .06f || point.X > idle.Width * .94f ||
                point.Y < idle.Height * .16f || point.Y > idle.Height * .76f)
            {
                idleHeading = Vector3.UnitZ;
                turnFrom = heading;
                turnTime = 0;
            }
        }
        var desired = target is null ? idleHeading : Vector3.Normalize(Raider(target).At);
        if (target != cameraTarget)
        {
            cameraTarget = target;
            if (target is not null) idleHeading = Vector3.UnitZ;
            turnFrom = heading;
            turnTime = 0;
        }
        turnTime = reduced || target is not null && target == restoredLock ? TurnSeconds : Math.Min(TurnSeconds, turnTime + dt);
        restoredLock = null;
        if (turnTime == TurnSeconds) heading = desired;
        else
        {
            // The quintic blend has zero slope and curvature at both ends.
            var t = turnTime / TurnSeconds;
            var progress = (float)(t * t * t * (t * (6 * t - 15) + 10));
            // Interpolate the shortest rotation so progress controls the angle of the turn.
            var rotation = Quaternion.Normalize(new Quaternion(Vector3.Cross(turnFrom, desired),
                1 + Vector3.Dot(turnFrom, desired)));
            var turn = Quaternion.Slerp(Quaternion.Identity, rotation, progress);
            heading = Vector3.Normalize(Vector3.Transform(turnFrom, turn));
        }
        Camera = new(viewport.Width, viewport.Height, heading);
        return turnTime == TurnSeconds;
    }

    public void Update(Camera viewport, double dt, Flight? flight, Ship? radio, bool speaking, bool reduced)
    {
        InFlight = flight is not null;
        entryView = viewport;
        Age += dt * (reduced ? .12 : 1);
        Objects.Clear();
        Labels.Clear();
        Trails.Clear();
        // A completed word can release the lock before its shots have launched.
        var target = bolts.Find(bolt => bolt.From is null)?.Target ?? flight?.Ships.Find(s => s.Id == flight.Locked);
        var aligned = Aim(viewport, target, radio, dt, reduced);
        UpdateEnemyBolts(dt);
        if (!reduced && shieldImpactAge < ShieldJoltSeconds)
        {
            var kick = (float)(1 - shieldImpactAge / ShieldJoltSeconds);
            var direction = Vector3.UnitY * .044f - Camera.Right * (.019f * shieldImpactSide);
            Camera = new(viewport.Width, viewport.Height, Vector3.Normalize(heading + direction * (kick * kick)));
            aligned = false;
        }
        Asteroids();
        if (flight is null) Showcase();
        else
        {
            Cockpit();
            UpdateBolts(dt, aligned ? target : null);
            // Keep the hull in view until the finishing bolt arrives.
            foreach (var bolt in bolts)
                if (bolt.Destruction is not null) Objects.Add(Raider(bolt.Target));
            foreach (var ship in flight.Ships)
            {
                if (ship.Entry is null && bolts.Exists(bolt => bolt.Destruction is not null &&
                    bolt.Target.Entry is null && bolt.Target.Lane == ship.Lane)) continue;
                var pose = Raider(ship);
                Objects.Add(pose);
                var locked = flight.Locked == ship.Id;
                Labels.Add(new(ship, Camera.Project(pose.At), BracketRadius(pose), locked ? flight.Prefix : "",
                    locked, ship == radio, ship == radio && speaking));
            }
            PlaceWordRows();
        }
        Effects(dt);
        DrawBlasts(dt, flight, reduced);
        ShieldFlash = Math.Max(0, 1 - shieldImpactAge / ShieldFlashSeconds) * (reduced ? .24 : .72);
        shieldImpactAge = Math.Min(ShieldFlashSeconds, shieldImpactAge + dt);
        flash = Math.Max(0, flash - dt);
    }

    private void DrawBlasts(double dt, Flight? flight, bool reduced)
    {
        Fireballs.Clear();
        EarnedScore = null;
        ClearedLabel = null;
        var maxRadius = Math.Min(Camera.Width, Camera.Height) * .36;
        foreach (var blast in blasts)
        {
            var view = Camera.ToView(blast.Pose.At);
            if (view.Z > .1f)
            {
                var center = Camera.ProjectView(view);
                var scale = Camera.FocalLength / view.Z;
                var remaining = 1 - blast.Elapsed / BlastSeconds;
                var expansion = reduced ? .55 : 1 - remaining * remaining * remaining;
                var radius = Math.Clamp((.7 + 1.6 * expansion) * blast.Pose.Size * scale, maxRadius * .12, maxRadius);
                var opacity = Math.Pow(remaining, 1.35) * (reduced ? .65 : 1);
                Fireballs.Add(new(center, radius, opacity));

                if (blast.Score is long score && blast.Elapsed < ScoreSeconds)
                {
                    var progress = blast.Elapsed / ScoreSeconds;
                    EarnedScore = new(center, (.22 + progress * 1.9) * scale, progress, score);
                    if (flight is { Locked: null })
                        ClearedLabel = new(blast.Ship, center, BracketRadius(blast.Pose), blast.Ship.Word, false, false, false);
                }
            }
            blast.Elapsed += dt;
        }
        blasts.RemoveAll(blast => blast.Elapsed >= BlastSeconds);
    }

    private void PlaceWordRows()
    {
        occupied.Clear();
        var compact = Camera.Width < 760 || Camera.Height < 550;
        var minY = Math.Min(Camera.Height * .24f, compact ? 83 : 124);
        var maxY = Math.Max(minY, Camera.Height - (compact ? 103 : 150));
        var hasLock = Labels.Exists(l => l.Locked);
        foreach (var label in Labels)
        {
            var w = label.Radius * (label.Locked ? 1 : .70f);
            var h = label.Radius * (label.Locked ? .74f : .39f);
            occupied.Add(new(label.Point.X - w, label.Point.Y - h - (label.Locked || label.Radio ? 18 : 0),
                label.Point.X + w, label.Point.Y + h));
        }
        // Claim space for the locked word first, then the radio cue, then the remaining contacts.
        for (var priority = 0; priority < 3; priority++)
        for (var i = 0; i < Labels.Count; i++)
        {
            var label = Labels[i];
            var primary = label.Locked || !hasLock && label.Radio;
            if ((primary ? 0 : label.Radio ? 1 : 2) != priority) continue;
            var halfWidth = label.Ship.Word.Length * (label.Locked ? 12 : compact ? 8.5f : 10.5f);
            var rowHeight = label.Locked ? 24 : compact ? 18 : 21;
            var x = Math.Clamp(label.Point.X, Math.Min(halfWidth+3, Camera.Width/2), Math.Max(Camera.Width/2, Camera.Width-halfWidth-3));
            var below = label.Slots.Y;
            var above = label.Point.Y - label.Radius * .74f - rowHeight - (label.Radio || label.Locked ? 24 : 4);
            var visible = false;
            for (var attempt = 0; attempt < 4; attempt++)
            {
                var y = Math.Clamp(attempt switch { 0 => below, 1 => above, 2 => below + rowHeight + 4, _ => above - rowHeight - 4 }, minY, maxY);
                var area = new Area(x - halfWidth - 2, y - 1, x + halfWidth + 2, y + rowHeight + 2);
                if (priority > 0 && OverlapsPlaced(area)) continue;
                if (Math.Abs(label.Point.X-x) > halfWidth + 8) break;
                Labels[i] = label with { Slots = new(x, y) };
                occupied.Add(area);
                visible = true;
                break;
            }
            if (!visible) Labels[i] = label with { Crowded = true };
        }
    }

    private bool OverlapsPlaced(Area candidate)
    {
        foreach (var area in occupied) if (area.Overlaps(candidate)) return true;
        return false;
    }

    private void Asteroids()
    {
        const float spawnDepth = 90;
        const float closestDepth = 2;
        const float initialDepthOffset = 33;
        for (var i = 0; i < Rocks.Length; i++)
        {
            var (at, size) = Rocks[i];
            if (InFlight)
            {
                var distanceTraveled = spawnDepth - (at.Z + initialDepthOffset) + Age * (2 + i % 3 * .48);
                at.Z = (float)(spawnDepth - distanceTraveled % (spawnDepth - closestDepth));
                at.X *= 1.35f;
            }
            else
            {
                if (i > 2) continue;
                at = Camera.Anchor(i == 0 ? .93 : i == 1 ? .54 : .09, i == 1 ? .22 : .77, at.Z);
                size *= .65f;
            }
            at.Y += (float)(Math.Sin(Age * .18 + i) * .26);
            Objects.Add(ModelPose.Create(4 + i % 4, at, .7 + i * .8 + Age * .075, i + Age * .12, i * .9, size));
        }
    }

    private void Showcase()
    {
        var mobile = Camera.Width < 720 && Camera.Height > Camera.Width;
        var at = Camera.Anchor(mobile ? .60 : .735, (mobile ? .22 : .44) + Math.Sin(Age * .58) * .006, 8.5);
        var width = mobile ? Math.Min(Camera.Width * .68, Camera.Height * .29) : Math.Min(Camera.Width * .37, Camera.Height * .56);
        Objects.Add(ModelPose.Create(0, at, .43, -2.27 + Math.Sin(Age * .26) * .13,
            -.13 + Math.Sin(Age * .29) * .045, width * 8.5 / Camera.FocalLength / 2.8));
        for (var i = 0; i < 3; i++)
        {
            var p = Camera.Anchor((mobile ? .13 : .60) + i * .07, (mobile ? .16 : .235) - i * .027, 32 + i * 3);
            Objects.Add(ModelPose.Create(i + 1, p, -.39, 2.05, .24, .62));
        }
    }

    private void Cockpit()
    {
        var basis = Camera.Basis;
        var scale = Math.Min(Camera.Width, Camera.Height) / Camera.FocalLength;
        Objects.Add(new(Models.ForedeckId, Camera.Anchor(.5, .89, 1.95), basis, scale * .81f, 0));
        for (var i = 0; i < guns.Length; i++)
        {
            var (tipOffset, tipY, heelOffset) = GunPairs[i / 2];
            var hand = i % 2 == 0 ? -1 : 1;
            var tip = Camera.Anchor(.5 + hand * tipOffset, tipY, 2.23);
            var heel = Camera.Anchor(.5 + hand * heelOffset, .977, 1.55);
            var direction = Vector3.Normalize(tip - heel);
            var mount = new Camera(Camera.Width, Camera.Height, direction).Basis;
            guns[i] = new(Models.GunId, (tip + heel) / 2, mount, Vector3.Distance(tip, heel) / 1.5f, 0);
            Objects.Add(guns[i]);
        }
    }

    private float BracketRadius(ModelPose pose)
    {
        var z = Vector3.Dot(pose.At, Camera.Forward);
        return Math.Clamp(Camera.FocalLength * pose.Size * 1.12f / z + 5, 20,
            Math.Max(20, Math.Min(Camera.Width * .22f, Camera.Height * .17f)));
    }

    private void UpdateBolts(double dt, Ship? aimedAt)
    {
        for (var i = 0; i < bolts.Count;)
        {
            var bolt = bolts[i];
            if (bolt.From is not Vector3 from)
            {
                if (dt > 0 && bolt.Target == aimedAt)
                {
                    bolt.From = MuzzlePosition(muzzle);
                    muzzle = (muzzle + 1) % guns.Length;
                    if (bolt.Destruction is not null) idleHeading = heading;
                    LaserFired?.Invoke(bolt.LetterIndex);
                }
                i++;
                continue;
            }
            var target = Raider(bolt.Target);
            // Use the same range for all barrels so shots land in firing order.
            var travelTime = Math.Max(MinBoltSeconds, target.At.Length() / BoltSpeed);
            bolt.Elapsed += dt;
            DrawBolt(from, target.At, bolt.Elapsed / travelTime, 0x279dff, 0xc9ffff);
            if (bolt.Elapsed < travelTime)
            {
                i++;
                continue;
            }

            bolts.RemoveAt(i);
            if (bolt.Destruction is { } destruction)
            {
                Explode(target, bolt.Target, destruction.Points);
                TargetExploded?.Invoke(destruction.Chain);
            }
            else
            {
                flash = .16;
                flashShip = bolt.Target;
                Burst(target.At, 6, 2.5, 0x73edff);
            }
        }
    }

    private void UpdateEnemyBolts(double dt)
    {
        for (var i = 0; i < enemyBolts.Count;)
        {
            var bolt = enemyBolts[i];
            bolt.Elapsed += dt;
            DrawBolt(bolt.From, bolt.To, bolt.Elapsed / bolt.TravelTime, 0xff4128, 0xffe2ba);
            if (bolt.Elapsed < bolt.TravelTime)
            {
                i++;
                continue;
            }

            enemyBolts.RemoveAt(i);
            StrikeShield(bolt.Side);
            ReturnFireHit?.Invoke();
        }
    }

    private void DrawBolt(Vector3 from, Vector3 to, double progress, int glow, int core)
    {
        var head = (float)Math.Min(1, progress);
        var tail = Math.Max(0, head - BoltLength / Vector3.Distance(from, to));
        var a = Vector3.Lerp(from, to, tail);
        var b = Vector3.Lerp(from, to, head);
        Trails.Add(new(a, b, glow, .52f, .093f));
        Trails.Add(new(a, b, core, 1, .024f));
    }

    private void Effects(double dt)
    {
        foreach (var star in Dust)
        {
            var z = 83 - (star.Z + Age * (InFlight ? 7.4 : .7)) % 80;
            var at = V(star.X, star.Y, z);
            if (Vector3.Dot(at, Camera.Forward) > 1)
                Trails.Add(new(at, at + V(0, 0, InFlight ? .42 : .07), 0xcbe5ff, .37f, .012f));
        }
        foreach (var particle in particles)
        {
            var from = particle.At;
            particle.At += particle.Velocity * (float)dt;
            Trails.Add(new(from, particle.At + particle.Velocity * .027f, particle.Color,
                (float)(particle.Life / particle.Duration), particle.Width));
            particle.Life -= dt;
        }
        particles.RemoveAll(p => p.Life <= 0);
    }
}
