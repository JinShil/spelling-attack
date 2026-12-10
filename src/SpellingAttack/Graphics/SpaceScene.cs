using System.Numerics;
using System.Text;
using SpellingAttack.Core;
using static SpellingAttack.Graphics.Models;

namespace SpellingAttack.Graphics;

internal sealed class SpaceScene
{
    internal readonly record struct Label(Ship Ship, Vector2 Point, float Radius, string Typed, bool Locked, bool Radio, bool Speaking);
    internal readonly record struct Exhaust(Vector2 Nozzle, Vector2 Tail, float Radius, string Path);
    internal readonly record struct Line(Vector2 Start, Vector2 End, string Color, double Opacity, double Width);
    internal readonly record struct Explosion(Vector2 Center, double Radius, double Progress, long Score);
    private sealed class Particle(Vector3 at, Vector3 velocity, double life, string color)
    {
        public Vector3 At = at;
        public readonly Vector3 Velocity = velocity;
        public readonly double Duration = life;
        public double Life = life;
        public readonly string Color = color;
    }
    private sealed record Bolt(Vector3 From, Vector3 To) { public double Life = .22; }
    private sealed record Ring(ModelPose Target, Ship Ship, long Score) { public double Life = .65; }

    private static readonly (double X, double Y)[] Lanes = [(.50, .38), (.20, .34), (.80, .34), (.34, .26), (.66, .26)];
    private static readonly (double X, double Y, double Z, double Size)[] Rocks =
        [(.94, .70, 21, 1), (.566, .31, 42, .6), (.492, .70, 22, .50), (.705, .72, 38, .36)];
    private static readonly double[] NarrowX = [.96, .16, .125, .84], NarrowY = [.31, .14, .22, .30], FlightX = [.954, .76, .055, .2];
    private static readonly Vector3[] Stars = Enumerable.Range(0, 96).Select(i =>
        V(Math.Cos(i * 2.399963) * (3 + i * 31 % 41), Math.Sin(i * 2.399963) * (3 + i * 17 % 27), i * 13.7 % 80)).ToArray();
    private readonly StringBuilder[] starPaths = [new(), new(), new(), new()];
    private readonly Dictionary<Ship, ModelPose> tracks = [];
    private readonly List<Bolt> bolts = [];
    private readonly List<Particle> particles = [];
    private Ring? ring;
    private Ship? flashShip;
    private ModelPose player;
    private double age, flash, impact;
    private int muzzle = 1;

    public Camera Camera { get; private set; }
    public List<ModelPose> Objects { get; } = [];
    public List<Label> Labels { get; } = [];
    public Label? ClearedLabel { get; private set; }
    public Exhaust[] Engines { get; } = new Exhaust[2];
    public string[] StarPaths { get; } = new string[4];
    public List<Line> Sparks { get; } = [];
    public Explosion? Blast { get; private set; }
    public double ShieldFlash { get; private set; }

    public void Reset()
    {
        tracks.Clear();
        particles.Clear();
        bolts.Clear();
        Labels.Clear();
        ClearedLabel = null;
        ring = null;
        flashShip = null;
        impact = flash = 0;
    }

    public void Shoot(Ship ship)
    {
        if (!tracks.TryGetValue(ship, out var target)) return;
        muzzle = -muzzle;
        bolts.Add(new(player.ToWorld(V(muzzle * .72, .04, -.15)), target.At));
        flash = .16;
        flashShip = ship;
        Burst(target.At, 6, 2.5, "#73edff");
    }

    public void Destroy(Ship ship, long points)
    {
        if (!tracks.Remove(ship, out var target)) return;
        Burst(target.At, 42, 6.5, "#ff8247");
        Burst(target.At, 16, 5, "#73edff");
        ring = new(target, ship, points);
    }

    public void HitShield(Ship ship)
    {
        impact = .55;
        if (tracks.Remove(ship, out var target)) Burst(target.At, 26, 5, "#ff8247");
    }

    private void Burst(Vector3 at, int count, double speed, string color)
    {
        var random = Random.Shared;
        for (var i = 0; i < count; i++)
        {
            var v = V(random.NextDouble() - .5, random.NextDouble() - .5, random.NextDouble() - .5);
            v *= (float)((.4 + .6 * random.NextDouble()) * speed / Math.Max(1e-8, v.Length()));
            particles.Add(new(at, v, .25 + random.NextDouble() * .52, color));
        }
    }

    public void Update(Camera camera, double dt, Flight? flight, Ship? radio, bool speaking, bool reduced)
    {
        if (Camera != camera) tracks.Clear();
        Camera = camera;
        age += dt * (reduced ? .12 : 1);
        Objects.Clear();
        Labels.Clear();
        Starfield(flight is null);
        Asteroids(flight is null);
        if (flight is null) Showcase();
        else Squadron(flight, radio, speaking, dt);
        Objects.Add(player);
        Thrusters();
        Effects(dt, reduced, flight);
        flash = Math.Max(0, flash - dt);
        impact = Math.Max(0, impact - dt);
    }

    private void Starfield(bool menu)
    {
        foreach (var path in starPaths) path.Clear();
        foreach (var star in Stars)
        {
            var z = 85 - (star.Z + age * (menu ? .65 : 7.4)) % 80;
            var at = V(star.X, star.Y, z);
            var p = Camera.Project(at);
            if (p.X < 0 || p.X > Camera.Width || p.Y < 0 || p.Y > Camera.Height) continue;
            var tail = Camera.Project(at + V(0, 0, menu ? .05 : .73));
            var path = starPaths[Math.Clamp((int)((80 - z) / 75 * 5), 0, 3)];
            path.Append($"M{p.X:F1} {p.Y:F1}L{tail.X + .2f:F1} {tail.Y + .2f:F1}");
        }
        for (var i = 0; i < starPaths.Length; i++) StarPaths[i] = starPaths[i].ToString();
    }

    private void Asteroids(bool menu)
    {
        var narrow = Camera.Width / Camera.Height < .9;
        for (var i = 0; i < Rocks.Length; i++)
        {
            var (x, y, z, size) = Rocks[i];
            var at = Camera.Anchor(menu ? (narrow ? NarrowX[i] : x) : FlightX[i], menu && narrow ? NarrowY[i] : y, z);
            if (!menu) at.Z = (float)(z - (age * 1.35 + i * 2) % 15 + 2);
            at.Y += (float)(Math.Sin(age * .18 + i) * .13);
            Objects.Add(ModelPose.Create(4 + i, at, .7 + i * .8 + age * .055, i + age * .11, i * .9 + age * .055, size));
        }
    }

    private void Showcase()
    {
        var mobile = Camera.Width < 720 && Camera.Height > Camera.Width;
        var at = Camera.Anchor(mobile ? .59 : .737, (mobile ? .245 : .466) + Math.Sin(age * .58) * .007, 8.5);
        var size = mobile ? Math.Min(Camera.Width * .63, Camera.Height * .30) : Math.Min(Camera.Width * .394, Camera.Height * .64);
        player = ModelPose.Create(0, at, -.58 + Math.Sin(age * .32) * .045, 1.02 + Math.Sin(age * .22) * .09,
            -.25 + Math.Sin(age * .31) * .07, size * 8.5 / Camera.FocalLength / 2.8);
        for (var i = 0; i < 3; i++)
        {
            var p = Camera.Anchor((mobile ? .19 : .60) + i * .057, (mobile ? .20 : .25) - i * .029, 30 + i * 3);
            Objects.Add(ModelPose.Create(i + 1, p, -.65, .97, .3, .57 - i * .05));
        }
    }

    private void Squadron(Flight flight, Ship? radio, bool speaking, double dt)
    {
        var mobile = Camera.Width < Camera.Height;
        var compact = Camera.Height < 550;
        var size = compact ? 1.08 : mobile ? 1.25 : 1.57;
        double aim = 0;
        foreach (var ship in flight.Ships)
        {
            var (x, y) = Lanes[ship.Lane];
            var progress = ship.Progress;
            var z = double.Lerp(27, 6.8, progress);
            x = double.Lerp(x, .5 + (x - .5) * .54, progress) + Math.Sin(age * .68 + ship.Id) * .017;
            y = double.Lerp(y, .51 + (y - .30) * .65, progress) + Math.Sin(age * .51 + ship.Id) * .012;
            var at = Camera.Anchor(x, y, z);
            if (tracks.TryGetValue(ship, out var old)) at = Vector3.Lerp(old.At, at, (float)(1 - Math.Exp(-dt * 4.5)));
            var locked = flight.Locked == ship.Id;
            var pose = ModelPose.Create(1 + ship.Id % 3, at, .70 + Math.Sin(age * .78 + ship.Id) * .13,
                Math.PI + .37 * Math.Sin(age * .46 + ship.Id), .23 * Math.Sin(age * .72 + ship.Id), size,
                locked && flashShip == ship ? flash / .16 : 0);
            Objects.Add(pose);
            tracks[ship] = pose;
            var point = Camera.Project(at);
            if (locked) aim = point.X / Camera.Width - .5;
            Labels.Add(new(ship, point, BracketRadius(pose), locked ? flight.Prefix : "", locked, ship == radio, ship == radio && speaking));
        }
        var desired = Math.Min(Camera.Width * (mobile ? .34 : .23), Camera.Height * .29);
        var panelHeight = compact || mobile ? 87 : 124;
        var height = Math.Min(Camera.Height * .735, Camera.Height - panelHeight - desired * .56) / Camera.Height;
        player = ModelPose.Create(0, Camera.Anchor(.5 + aim * .15, height + Math.Sin(age * 1.45) * .003, 5.1), -.30, -aim * .58,
            -aim * .8 + Math.Sin(age * .73) * .027, desired * 5.1 / Camera.FocalLength / 2.3);
    }

    private float BracketRadius(ModelPose pose) => Math.Clamp(Camera.FocalLength * pose.Size * 1.55f / pose.At.Z + 7,
        24, Math.Max(24, Math.Min(Camera.Width * .26f, Camera.Height * .22f)));

    private void Thrusters()
    {
        for (var i = 0; i < Engines.Length; i++)
        {
            var side = i * 2 - 1;
            var nozzle = player.ToWorld(V(side * .36, -.015, -1.22));
            var a = Camera.Project(nozzle);
            var b = Camera.Project(player.ToWorld(V(side * .36, -.03, -2.18 - .085 * Math.Sin(age * 22 + side))));
            var direction = b - a;
            var r = Math.Clamp(Camera.FocalLength * player.Size * .104f / nozzle.Z, 1, 32);
            var normal = new Vector2(-direction.Y, direction.X) * (r / Math.Max(.001f, direction.Length()));
            static string Point(Vector2 p) => $"{p.X:F1} {p.Y:F1}";
            var path = $"M{Point(a + normal)}Q{Point(a + direction * .52f + normal * .8f)} {Point(b)}Q{Point(a + direction * .42f - normal * .8f)} {Point(a - normal)}Z";
            Engines[i] = new(a, b, r, path);
        }
    }

    private void Effects(double dt, bool reduced, Flight? flight)
    {
        Sparks.Clear();
        foreach (var bolt in bolts)
        {
            var t = 1 - bolt.Life / .22;
            var a = Camera.Project(Vector3.Lerp(bolt.From, bolt.To, (float)Math.Clamp(t * 1.4 - .36, 0, .985)));
            var b = Camera.Project(Vector3.Lerp(bolt.From, bolt.To, (float)Math.Clamp(t * 1.4 + .07, 0, 1)));
            Sparks.Add(new(a, b, "#38cafa", .68, 5));
            Sparks.Add(new(a, b, "#edffff", 1, 1.8));
            bolt.Life -= dt;
        }
        bolts.RemoveAll(b => b.Life <= 0);
        foreach (var p in particles)
        {
            var a = Camera.Project(p.At);
            p.At += p.Velocity * (float)dt;
            var b = Camera.Project(p.At + p.Velocity * .018f) + new Vector2(.5f);
            Sparks.Add(new(a, b, p.Color, p.Life / p.Duration, 2));
            p.Life -= dt;
        }
        particles.RemoveAll(p => p.Life <= 0);
        Blast = null;
        ClearedLabel = null;
        if (ring is not null)
        {
            var t = 1 - ring.Life / .65;
            var p = Camera.Project(ring.Target.At);
            Blast = new(p, (.22 + t * 1.9) * Camera.FocalLength / ring.Target.At.Z, t, ring.Score);
            if (flight is { Locked: null })
                ClearedLabel = new(ring.Ship, p, BracketRadius(ring.Target), ring.Ship.Word, false, false, false);
            ring.Life -= dt;
            if (ring.Life <= 0) ring = null;
        }
        ShieldFlash = impact * (reduced ? .35 : .8);
    }
}
