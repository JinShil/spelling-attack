using System.Numerics;
using PlanPoint = (double X, double Z);
using Ring = (double Z, double Width, double Bottom, double Top);
using WingRib = (double Span, double Leading, double Trailing, double Y);

namespace SpellingAttack.Graphics;

internal static class Models
{
    internal const int ForedeckId = 8, GunId = 9;
    private const int Alloy = 0xd8e1df, Ceramic = 0xf3eee1, Shadow = 0x222c3a, Graphite = 0x384457;
    private const int Steel = 0x708593, Orange = 0xf36925, Amber = 0xffad54;
    private const int Obsidian = 0x28263d, Plum = 0x493853, Violet = 0x7766a2, Lavender = 0xb4a3cb;
    private static readonly Paint Ion = new(0x68f6ff, true), Frost = new(0xe2ffff, true);
    private static readonly Paint Flare = new(0xff7841, true), Hot = new(0xffdfa0, true);
    private static readonly Paint Orchid = new(0xd88cff, true), Pearl = new(0xffddff, true);
    private static readonly int[] Hands = [-1, 1];
    private static readonly (double U, double V)[] Section =
        [(.56, 0), (1, .36), (.77, .81), (.40, 1), (-.40, 1), (-.77, .81), (-1, .36), (-.56, 0)];

    internal static Vector3 V(double x, double y, double z) => new((float)x, (float)y, (float)z);

    private static void Hull(Mesh mesh, double x, Ring[] rings, Paint[] paint, Paint? nose = null)
    {
        Paint[] stripes = [paint[0], paint[1], paint[2], paint[3], paint[2], paint[1], paint[0], paint[0]];
        var ribs = rings.Select(r => mesh.Add(Section.Select(p =>
            V(x + p.U * r.Width, r.Bottom + (r.Top - r.Bottom) * p.V, r.Z)))).ToArray();
        mesh.Panel(ribs[0], paint[0], -Vector3.UnitZ);
        for (var i = 0; i < ribs.Length - 1; i++)
        {
            var back = rings[i];
            var front = rings[i + 1];
            var inside = V(x, (back.Bottom + back.Top + front.Bottom + front.Top) / 4, (back.Z + front.Z) / 2);
            Join(mesh, ribs[i], ribs[i + 1], stripes, inside);
        }
        mesh.Panel(ribs[^1], nose ?? paint[1], Vector3.UnitZ);
    }

    private static void Join(Mesh mesh, int[] back, int[] front, Paint[] paint, Vector3 inside)
    {
        for (var j = 0; j < back.Length; j++)
        {
            var k = (j + 1) % back.Length;
            mesh.Exterior([back[j], back[k], front[k], front[j]], paint[j], inside);
        }
    }

    private static void Wing(Mesh mesh, int hand, WingRib[] ribs, Paint[] top)
    {
        var profiles = ribs.Select(r =>
        {
            var chord = r.Leading - r.Trailing;
            var t = Math.Min(.07, .035 + chord * .038);
            var x = hand * r.Span;
            return mesh.Add([V(x, r.Y - t * .40, r.Trailing), V(x, r.Y + t * .36, r.Trailing + chord * .18),
                V(x, r.Y + t, r.Leading - chord * .20), V(x, r.Y, r.Leading), V(x, r.Y - t * .74, r.Leading - chord * .23)]);
        }).ToArray();
        mesh.Panel(profiles[0], Shadow, V(-hand, 0, 0));
        for (var i = 0; i < profiles.Length - 1; i++)
        {
            var a = profiles[i];
            var b = profiles[i + 1];
            Paint[] paint = [Steel, top[i], top[i].Color == Orange ? Amber : Alloy, Graphite, Shadow];
            Join(mesh, a, b, paint, mesh.Center(a.Concat(b)));
        }
        mesh.Panel(profiles[^1], Graphite, V(hand, 0, 0));
    }

    private static PlanPoint[] Mirror(PlanPoint[] points, int hand) =>
        points.Select(p => (p.X * hand, p.Z)).ToArray();

    private static void Plate(Mesh mesh, PlanPoint[] outline, double bottom, Func<double, double, double> top,
        Paint face, Paint trim, Paint underside, (double Width, double Height, Paint Paint)? bevel = null)
    {
        var lower = mesh.Add(outline.Select(p => V(p.X, bottom, p.Z)));
        var upper = mesh.Add(outline.Select(p => V(p.X, top(p.X, p.Z) - (bevel?.Height ?? 0), p.Z)));
        if (bevel is { } edge)
        {
            var center = mesh.Center(lower);
            var inset = mesh.Add(outline.Select(p =>
            {
                var x = p.X + (center.X - p.X) * edge.Width;
                var z = p.Z + (center.Z - p.Z) * edge.Width;
                return V(x, top(x, z), z);
            }));
            mesh.Panel(inset, face, Vector3.UnitY);
            for (var i = 0; i < inset.Length; i++)
            {
                var j = (i + 1) % inset.Length;
                mesh.Panel([upper[i], upper[j], inset[j], inset[i]], edge.Paint, Vector3.UnitY);
            }
        }
        else mesh.Panel(upper, face, Vector3.UnitY);
        mesh.Panel(lower, underside, -Vector3.UnitY);
        Join(mesh, lower, upper, Enumerable.Repeat(trim, lower.Length).ToArray(), mesh.Center(upper.Concat(lower)));
    }

    private static void TailFin(Mesh mesh, int h)
    {
        Vector3[] outline = [V(.29, .13, -.39), V(.44, .45, -.84), V(.48, .49, -1.09), V(.43, .28, -1.03), V(.32, .12, -1.07)];
        var inner = mesh.Add(outline.Select(p => V(h * (p.X - .025), p.Y, p.Z)));
        var outer = mesh.Add(outline.Select(p => V(h * (p.X + .023), p.Y, p.Z)));
        mesh.Panel(inner, Alloy, V(-h, 0, 0));
        mesh.Panel(outer, Ceramic, V(h, 0, 0));
        Join(mesh, inner, outer, [Steel, Orange, Steel, Steel, Steel], mesh.Center(inner.Concat(outer)));
        mesh.Decal([V(h * .433, .395, -.83), V(h * .47, .45, -1.025), V(h * .455, .39, -1.01)], Orange, V(h, 0, 0));
    }

    private static void Lens(Mesh mesh, double x, double y, double z, double rx, double ry,
        int direction, Paint rim, Paint light, Paint center)
    {
        const int sides = 7;
        var axis = V(0, 0, direction);
        int[] Socket(double scale, double depth) => mesh.Add(Enumerable.Range(0, sides).Select(i =>
        {
            var angle = (i + .5) * Math.Tau / sides;
            return V(x + Math.Cos(angle) * rx * scale, y + Math.Sin(angle) * ry * scale, z + direction * depth);
        }));
        var outside = Socket(1, 0);
        var middle = Socket(.79, .038);
        var inner = Socket(.49, .041);
        for (var i = 0; i < sides; i++)
        {
            var j = (i + 1) % sides;
            mesh.Panel([outside[i], outside[j], middle[j], middle[i]], rim, axis);
            mesh.Panel([middle[i], middle[j], inner[j], inner[i]], light, axis);
        }
        mesh.Panel(inner, center, axis);
    }

    public static Mesh Interceptor()
    {
        var mesh = new Mesh();
        Hull(mesh, 0, [(-1.09,.235,-.13,.15), (-.67,.34,-.18,.23), (-.03,.30,-.17,.25),
            (.54,.22,-.13,.20), (1.13,.11,-.065,.095), (1.50,.018,-.009,.018)], [Shadow, Steel, Alloy, Ceramic]);
        WingRib[] ribs = [(.15,.78,-.95,.01), (.39,.42,-.87,.015), (.50,.26,-.83,.025), (.62,.09,-.81,.035),
            (.87,-.26,-.77,.055), (1.035,-.46,-.79,.065), (1.14,-.59,-.84,.075)];
        foreach (var h in Hands)
        {
            Wing(mesh, h, ribs, [Alloy, Ceramic, Orange, Ceramic, Alloy, Orange]);
            Hull(mesh, h * .36, [(-1.245,.145,-.15,.13), (-.96,.16,-.145,.19), (-.55,.145,-.12,.205),
                (-.22,.074,-.035,.11)], [Shadow, Graphite, Steel, Alloy]);
            Lens(mesh, h * .36, -.01, -1.249, .144, .13, -1, Graphite, Ion, Frost);
            TailFin(mesh, h);
            var fairing = Mirror([(.69, -.17), (.721, -.10), (.754, -.20), (.763, -.45), (.718, -.53), (.685, -.42)], h);
            Plate(mesh, fairing, .025, (_, _) => .111, Graphite, Steel, Shadow);
            mesh.Decal([V(h * .702, .113, -.27), V(h * .72, .113, -.16), V(h * .736, .113, -.27)], Ion);
            for (var i = 0; i < 3; i++)
            {
                var z = -.79 + i * .083;
                mesh.Decal([V(h * .34, .209, z), V(h * .40, .206, z - .012), V(h * .40, .206, z + .017), V(h * .34, .209, z + .03)], Graphite);
            }
        }
        Hull(mesh, 0, [(-.27,.12,.198,.266), (-.014,.206,.21,.366), (.34,.167,.19,.346),
            (.72,.039,.135,.184)], [Shadow, Graphite, Orange, Graphite]);
        Hull(mesh, 0, [(-.21,.095,.255,.295), (.015,.17,.245,.445), (.32,.143,.245,.414),
            (.665,.036,.17,.211)], [0x134858, 0x176376, 0x299db1, 0x82e2e3], 0x4db7c3);
        mesh.Decal([V(-.026, .174, .72), V(.031, .174, .72), V(.011, .045, 1.39)], Orange);
        mesh.Decal([V(-.106, .253, -.28), V(-.052, .253, -.28), V(-.062, .232, -.66), V(-.108, .232, -.66)], Orange);
        mesh.Decal([V(-.79, .099, -.47), V(-.83, .099, -.55), V(-.78, .099, -.55)], Graphite);
        return mesh;
    }

    private static void Gem(Mesh mesh, double z, double w, double length, double y, Paint bright, Paint shade)
    {
        var p = mesh.Add([V(0, y, z + length), V(w, y, z), V(0, y, z - length), V(-w, y, z), V(-w * .12, y + w * .77, z + length * .08)]);
        for (var i = 0; i < 4; i++)
            mesh.Panel([p[i], p[(i + 1) % 4], p[4]], i % 2 == 0 ? bright : shade, Vector3.UnitY);
    }

    public static Mesh Striker()
    {
        var mesh = new Mesh();
        Hull(mesh, 0, [(-1.26, .075, -.06, .07), (-.52, .32, -.19, .24), (.28, .34, -.21, .25), (.79, .22, -.15, .19)], [Obsidian, Plum, Violet, Lavender]);
        foreach (var h in Hands)
        {
            Plate(mesh, Mirror([(.15, .13), (.69, .69), (.88, .51), (.81, -.34), (.40, -.71), (.19, -.57)], h),
                -.085, (x, _) => .165 - Math.Abs(x) * .13, Violet, Plum, Obsidian);
            var channel = Mirror([(.32, -.06), (.61, .38), (.693, .42), (.627, .28), (.35, -.14)], h);
            mesh.Decal(channel.Select(p => V(p.X, .168 - Math.Abs(p.X) * .13, p.Z)), Plum);
            Plate(mesh, Mirror([(.64, -.30), (.89, 1.35), (1.055, .94), (1.12, .15), (.91, -.44)], h),
                -.045, (_, z) => .15 - z * .027, Lavender, Plum, Obsidian, (.30, .085, 0x8d7eaa));
            mesh.Decal([V(h * .89, .130, .79), V(h * .912, .120, 1.22), V(h * .978, .131, .77)], Flare);
        }
        Lens(mesh, 0, .017, .795, .216, .153, 1, Plum, Flare, Hot);
        Gem(mesh, .23, .19, .38, .248, Flare, 0xe3473d);
        return mesh;
    }

    public static Mesh Manta()
    {
        var mesh = new Mesh();
        Hull(mesh, 0, [(-1.36, .038, -.025, .055), (-.52, .22, -.105, .185), (.28, .39, -.17, .25), (.88, .18, -.115, .15)],
            [0x242941, 0x3f4c68, 0x677ba0, 0x94a9bd]);
        foreach (var h in Hands)
        {
            Plate(mesh, Mirror([(.08, .76), (.49, .83), (.83, .41), (1.14, -.18), (1, -.35), (.23, -.53)], h),
                -.085, (x, z) => .195 - Math.Abs(x) * .11 + z * .04, 0x6c779b, 0x45536a, Obsidian);
            var slash = Mirror([(.283, .17), (.59, .045), (.891, -.176), (.60, -.056), (.307, .091)], h);
            mesh.Decal(slash.Select(p => V(p.X, .198 - Math.Abs(p.X) * .11 + p.Z * .04, p.Z)), Plum);
            Plate(mesh, Mirror([(.44, .79), (.70, 1.22), (.92, .88), (1.12, .16), (1.14, -.18), (.80, .27)], h),
                -.045, (x, z) => .24 - Math.Abs(x) * .10 + z * .035, Lavender, 0x59637d, Obsidian, (.21, .072, 0x969ab8));
            mesh.Decal([V(h * .73, .201, .87), V(h * .73, .211, 1.12), V(h * .87, .185, .76)], Orchid);
        }
        Lens(mesh, 0, .012, .885, .176, .125, 1, 0x4d486d, Orchid, Pearl);
        Gem(mesh, .21, .245, .34, .246, Orchid, 0x9b5ed2);
        return mesh;
    }

    public static Mesh Bulwark()
    {
        var mesh = new Mesh();
        Hull(mesh, 0, [(-1.25, .15, -.105, .11), (-.58, .34, -.205, .23), (.35, .41, -.235, .32), (.99, .28, -.18, .235)],
            [Obsidian, 0x5e4350, 0x96646b, 0xb99793]);
        foreach (var h in Hands)
        {
            Plate(mesh, Mirror([(.23, .45), (.70, .60), (.96, .25), (.93, -.48), (.51, -.70), (.25, -.53)], h),
                -.09, (x, _) => .145 - Math.Abs(x) * .08, 0x85586c, Plum, Obsidian);
            Plate(mesh, Mirror([(.645, .74), (.77, 1.27), (1.035, 1.055), (1.12, .45), (1.035, -.89), (.79, -1.08), (.635, -.54)], h),
                -.112, (_, z) => .18 + z * .052, 0xb98b7c, 0x684d59, Obsidian, (.24, .10, 0x967083));
            for (var i = 0; i < 3; i++)
            {
                var at = -.48 + i * .16;
                var slat = Mirror([(.73, at), (.972, at - .09), (.967, at - .015), (.725, at + .075)], h);
                mesh.Decal(slat.Select(p => V(p.X, .183 + p.Z * .052, p.Z)), Plum);
            }
            var inset = Mirror([(.752, .77), (.82, 1.04), (.95, .89), (.982, .63), (.875, .39)], h);
            mesh.Decal(inset.Select(p => V(p.X, .183 + p.Z * .052, p.Z)), Plum);
            mesh.Decal([V(h * .827, .231, .88), V(h * .939, .226, .77), V(h * .91, .217, .58), V(h * .85, .223, .71)], Orchid);
        }
        Lens(mesh, 0, .02, .995, .272, .188, 1, Plum, Flare, Hot);
        Gem(mesh, .33, .255, .35, .311, Flare, 0xe95850);
        return mesh;
    }

    public static Mesh Foredeck()
    {
        var mesh = new Mesh();
        Hull(mesh, 0, [(-.75,.64,-.28,.18), (-.32,.48,-.25,.15), (.37,.29,-.15,.08), (.75,.10,-.08,.012)],
            [Shadow, Steel, Alloy, Ceramic], Graphite);
        mesh.Decal([V(-.055,.165,-.45), V(.055,.165,-.45), V(.023,.052,.52), V(-.023,.052,.52)], Orange);
        return mesh;
    }

    public static Mesh Gun()
    {
        var mesh = new Mesh();
        Hull(mesh, 0, [(-.75,.27,-.20,.14), (-.45,.25,-.18,.22), (.02,.19,-.15,.12), (.28,.14,-.10,.10),
            (.64,.11,-.08,.08), (.75,.105,-.08,.08)], [Shadow, Graphite, Steel, Alloy], Graphite);
        Lens(mesh, 0, 0, .71, .08, .065, 1, Graphite, Ion, Frost);
        return mesh;
    }

    public static Mesh Asteroid(uint seed)
    {
        double Next() { seed = unchecked(1664525 * seed + 1013904223); return seed / 4294967296d; }
        var g = (1 + Math.Sqrt(5)) / 2;
        Vector3[] corners = [V(-1,g,0),V(1,g,0),V(-1,-g,0),V(1,-g,0),V(0,-1,g),V(0,1,g),
            V(0,-1,-g),V(0,1,-g),V(g,0,-1),V(g,0,1),V(-g,0,-1),V(-g,0,1)];
        (int A, int B, int C)[] facets = [(0,11,5),(0,5,1),(0,1,7),(0,7,10),(0,10,11),(1,5,9),(5,11,4),
            (11,10,2),(10,7,6),(7,1,8),(3,9,4),(3,4,2),(3,2,6),(3,6,8),(3,8,9),(4,9,5),(2,4,11),(6,2,10),(8,6,7),(9,8,1)];
        var nodes = corners.Select(Vector3.Normalize).ToList();
        var edges = new Dictionary<(int, int), int>();
        int Midpoint(int a, int b)
        {
            var edge = (Math.Min(a, b), Math.Max(a, b));
            if (edges.TryGetValue(edge, out var known)) return known;
            var index = nodes.Count;
            nodes.Add(Vector3.Normalize(nodes[a] + nodes[b]));
            return edges[edge] = index;
        }
        var faces = new List<int[]>();
        foreach (var (a, b, c) in facets)
        {
            var ab = Midpoint(a, b);
            var bc = Midpoint(b, c);
            var ca = Midpoint(c, a);
            faces.AddRange([[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]]);
        }
        var axes = V(.90 + Next() * .23, .72 + Next() * .29, .85 + Next() * .23);
        var mesh = new Mesh();
        mesh.Add(nodes.Select(p => V(p.X + p.Z * .11, p.Y - p.X * .08, p.Z) * axes * (float)(.82 + Next() * .33)));
        int[] stone = [0x534d60, 0x60586b, 0x645f71, 0x726a78, 0x756d79, 0x635969, 0x817880];
        foreach (var face in faces) mesh.Exterior(face, stone[(int)(Next() * stone.Length)], Vector3.Zero);
        return mesh;
    }
}
