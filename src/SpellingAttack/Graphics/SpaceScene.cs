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
    internal readonly record struct Explosion(Vector2 Center, double Radius, double Progress, long Score);
    private sealed class Particle(Vector3 at, Vector3 velocity, double life, int color, float width = .037f)
    {
        public Vector3 At = at;
        public readonly Vector3 Velocity = velocity;
        public readonly double Duration = life;
        public double Life = life;
        public readonly int Color = color;
        public readonly float Width = width;
    }
    private sealed class Bolt(Ship target, int barrel, Vector3 impact, Vector3? from)
    {
        public readonly Ship Target = target;
        public readonly int Barrel = barrel;
        public readonly Vector3 Impact = impact;
        public Vector3? From = from;
        public double Life = .22;
    }
    private sealed record Ring(ModelPose Target, Ship Ship, long Score) { public double Life = .65; }
    private sealed record Collision(ModelPose Hull, int Side) { public double Elapsed; }

    private static readonly (Vector3 Entry, Vector3 Impact, float Bank)[] Lanes = [
        (V(.7, 3.2, 46), V(-.01, .05, 4.55), 0),
        (V(-16, 4.1, 50), V(-.95, .10, 4.7), -.12f),
        (V(16, 2.1, 50), V(.95, -.04, 4.7), .12f),
        (V(-9.1, 10.5, 55), V(-.43, .48, 4.95), -.21f),
        (V(9.1, 10.5, 55), V(.43, .48, 4.95), .21f)];
    private static readonly (Vector3 At, float Size)[] Rocks = [
        (V(-12, -2, 33), 1.45f), (V(11, 4.5, 42), 1.1f), (V(6.8, -3.2, 23), .69f),
        (V(-6.8, 4.6, 51), 1.6f), (V(18, -1.2, 48), 2.3f), (V(-14, 1, 47), .81f)];
    private static readonly Vector3[] Dust = Enumerable.Range(0, 72).Select(i =>
        V(Math.Cos(i * 2.399963) * (3 + i * 31 % 41), Math.Sin(i * 2.399963) * (3 + i * 17 % 27), i * 13.7 % 80)).ToArray();
    internal static readonly Vector3 Planet = new(80, 50, 180);
    internal const float PlanetRadius = 50;
    private const double TurnSeconds = .3;
    private const double CollisionSeconds = .86;

    private readonly List<Bolt> bolts = [];
    private readonly List<Particle> particles = [];
    private readonly List<Collision> collisions = [];
    private readonly List<Area> occupied = [];
    private readonly ModelPose[] guns = new ModelPose[2];
    private Ring? ring;
    private Ship? cameraTarget, restoredLock, flashShip;
    private Vector3 heading = Vector3.UnitZ, turnFrom = Vector3.UnitZ, idleHeading = Vector3.UnitZ;
    private double turnTime = TurnSeconds, flash;
    private int muzzle;

    public Camera Camera { get; private set; }
    public bool InFlight { get; private set; }
    public bool HasCollision => collisions.Count > 0;
    public double Age { get; private set; }
    public List<ModelPose> Objects { get; } = [];
    public List<Label> Labels { get; } = [];
    public List<Trail> Trails { get; } = [];
    public Label? ClearedLabel { get; private set; }
    public Explosion? Blast { get; private set; }
    public double ShieldFlash { get; private set; }

    public void Reset(Flight? flight)
    {
        particles.Clear();
        bolts.Clear();
        collisions.Clear();
        Labels.Clear();
        Trails.Clear();
        ClearedLabel = null;
        Blast = null;
        ring = null;
        cameraTarget = flashShip = null;
        restoredLock = flight?.Ships.Find(s => s.Id == flight.Locked);
        heading = turnFrom = idleHeading = Vector3.UnitZ;
        turnTime = TurnSeconds;
        ShieldFlash = flash = Age = 0;
        muzzle = 0;
        // Input can arrive between launch and the next animation frame.
        if (flight is not null && Camera.Width > 0)
            Update(new Camera(Camera.Width, Camera.Height), 0, flight, null, false, false);
    }

    public void Shoot(Ship ship)
    {
        var at = Raider(ship).At;
        Vector3? from = guns[muzzle].Size > 0 ? MuzzlePosition(muzzle) : null;
        bolts.Add(new(ship, muzzle, at, from));
        muzzle = 1 - muzzle;
        flash = .16;
        flashShip = ship;
        Burst(at, 6, 2.5, 0x73edff);
    }

    private Vector3 MuzzlePosition(int barrel) => guns[barrel].ToWorld(new(0, 0, .75f));

    public void Destroy(Ship ship, long points)
    {
        var target = Raider(ship);
        idleHeading = Vector3.Normalize(target.At);
        Burst(target.At, 38, 6.5, 0xff914d);
        Burst(target.At, 15, 5, 0x96efff);
        ring = new(target, ship, points);
    }

    public void HitShield(Ship ship)
    {
        var hull = Raider(ship);
        var side = ship.Lane == 0 ? ship.Id % 2 * 2 - 1 : Math.Sign(hull.At.X);
        collisions.Add(new(hull, side));

        var contact = hull.ToWorld(new(0, 0, 1.47f));
        var random = Random.Shared;
        for (var i = 0; i < 18; i++)
        {
            var angle = random.NextDouble() * Math.Tau;
            var speed = 1.4 + random.NextDouble() * 3.2;
            var velocity = V(Math.Cos(angle) * speed, Math.Sin(angle) * speed, .4 + random.NextDouble());
            particles.Add(new(contact, velocity, .18 + random.NextDouble() * .34,
                i % 3 == 0 ? 0xfff2bc : 0xff9956, .012f));
        }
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

    private ModelPose Raider(Ship ship)
    {
        var (entry, impact, bank) = Lanes[ship.Lane];
        var at = Vector3.Lerp(entry, impact, (float)ship.Progress);
        var forward = Vector3.Normalize(impact - entry);
        var pitch = -MathF.Asin(forward.Y);
        var yaw = MathF.Atan2(forward.X, forward.Z);
        var basis = Matrix4x4.CreateRotationZ(bank) * Matrix4x4.CreateRotationX(pitch) * Matrix4x4.CreateRotationY(yaw);
        return new(1 + ship.Id % 3, at, basis, 2.03f, flashShip == ship ? (float)(flash / .16) : 0);
    }

    private void Aim(Camera viewport, Ship? target, double dt, bool reduced)
    {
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
        var t = (float)(turnTime / TurnSeconds);
        heading = t == 1 ? desired : Vector3.Normalize(Vector3.Lerp(turnFrom, desired, t * t * (3 - 2 * t)));
        Camera = new(viewport.Width, viewport.Height, heading);
        if (!reduced && HasCollision)
        {
            var collision = collisions[^1];
            var kick = (float)Math.Max(0, 1 - collision.Elapsed / .23);
            var direction = Vector3.UnitY * .044f - Camera.Right * (.019f * collision.Side);
            Camera = new(viewport.Width, viewport.Height, Vector3.Normalize(heading + direction * (kick * kick)));
        }
    }

    public void Update(Camera viewport, double dt, Flight? flight, Ship? radio, bool speaking, bool reduced)
    {
        InFlight = flight is not null;
        Age += dt * (reduced ? .12 : 1);
        Objects.Clear();
        Labels.Clear();
        Trails.Clear();
        Aim(viewport, flight?.Ships.Find(s => s.Id == flight.Locked), dt, reduced);
        Asteroids();
        if (flight is null) Showcase();
        else
        {
            foreach (var ship in flight.Ships)
            {
                var pose = Raider(ship);
                Objects.Add(pose);
                var locked = flight.Locked == ship.Id;
                Labels.Add(new(ship, Camera.Project(pose.At), BracketRadius(pose), locked ? flight.Prefix : "",
                    locked, ship == radio, ship == radio && speaking));
            }
            PlaceWordRows();
            Cockpit();
            DrawCollisions(dt, reduced);
        }
        Effects(dt, flight, reduced);
        flash = Math.Max(0, flash - dt);
    }

    private void DrawCollisions(double dt, bool reduced)
    {
        ShieldFlash = 0;
        foreach (var collision in collisions)
        {
            var hull = collision.Hull;
            var t = (float)(collision.Elapsed / CollisionSeconds);
            var forward = Vector3.TransformNormal(Vector3.UnitZ, hull.Basis);
            var recoil = 1.55f * MathF.Sin(t * MathF.PI / 2);
            var slide = new Vector3(6 * collision.Side, -5.2f, 0) * (t * t);
            var basis = reduced ? hull.Basis : Matrix4x4.CreateRotationX(-.42f * t) *
                Matrix4x4.CreateRotationZ(.72f * collision.Side * t) * hull.Basis;
            var flare = Math.Max(0, 1 - collision.Elapsed / .48);
            Objects.Add(hull with { At = hull.At - forward * recoil + slide, Basis = basis,
                Flash = (float)(flare * (reduced ? .16 : .38)) });
            ShieldFlash = Math.Max(ShieldFlash, flare * (reduced ? .24 : .72));
            collision.Elapsed += dt;
        }
        collisions.RemoveAll(collision => collision.Elapsed >= CollisionSeconds);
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
        for (var i = 0; i < Rocks.Length; i++)
        {
            var (at, size) = Rocks[i];
            if (InFlight)
            {
                at.Z = (float)(57 - (57 - at.Z + Age * (2 + i % 3 * .48)) % 55);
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
            var hand = i * 2 - 1;
            var tip = Camera.Anchor(.5 + hand * .255, .735, 2.23);
            var heel = Camera.Anchor(.5 + hand * .405, .977, 1.24);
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

    private void Effects(double dt, Flight? flight, bool reduced)
    {
        foreach (var star in Dust)
        {
            var z = 83 - (star.Z + Age * (InFlight ? 7.4 : .7)) % 80;
            var at = V(star.X, star.Y, z);
            if (Vector3.Dot(at, Camera.Forward) > 1)
                Trails.Add(new(at, at + V(0, 0, InFlight ? .42 : .07), 0xcbe5ff, .37f, .012f));
        }
        foreach (var bolt in bolts)
        {
            var from = bolt.From ??= MuzzlePosition(bolt.Barrel);
            var to = flight?.Ships.Contains(bolt.Target) == true ? Raider(bolt.Target).At : bolt.Impact;
            var t = 1 - bolt.Life / .22;
            var a = Vector3.Lerp(from, to, (float)Math.Clamp(t * 1.45 - .36, 0, .98));
            var b = Vector3.Lerp(from, to, (float)Math.Clamp(t * 1.45 + .065, 0, 1));
            Trails.Add(new(a, b, 0x279dff, .52f, .093f));
            Trails.Add(new(a, b, 0xc9ffff, 1, .024f));
            bolt.Life -= dt;
        }
        bolts.RemoveAll(b => b.Life <= 0);
        foreach (var particle in particles)
        {
            var from = particle.At;
            particle.At += particle.Velocity * (float)dt;
            Trails.Add(new(from, particle.At + particle.Velocity * .027f, particle.Color,
                (float)(particle.Life / particle.Duration), particle.Width));
            particle.Life -= dt;
        }
        particles.RemoveAll(p => p.Life <= 0);
        Blast = null;
        ClearedLabel = null;
        if (ring is not null)
        {
            var t = 1 - ring.Life / .65;
            var p = Camera.Project(ring.Target.At);
            Blast = new(p, (.22 + t * 1.9) * Camera.FocalLength / Vector3.Dot(ring.Target.At, Camera.Forward), t, ring.Score);
            if (flight is { Locked: null })
                ClearedLabel = new(ring.Ship, p, BracketRadius(ring.Target), ring.Ship.Word, false, false, false);
            ring.Life -= dt;
            if (ring.Life <= 0) ring = null;
        }
    }
}
