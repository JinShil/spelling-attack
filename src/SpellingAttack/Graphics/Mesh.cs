using System.Numerics;

namespace SpellingAttack.Graphics;

internal readonly record struct Paint(int Color, bool Glow = false)
{
    public static implicit operator Paint(int color) => new(color);
}

internal readonly record struct Face(int A, int B, int C, Paint Paint, Vector3 Normal);

internal sealed class Mesh
{
    public List<Vector3> Vertices { get; } = [];
    public List<Face> Faces { get; } = [];

    public int[] Add(IEnumerable<Vector3> points)
    {
        var first = Vertices.Count;
        Vertices.AddRange(points);
        return Enumerable.Range(first, Vertices.Count - first).ToArray();
    }

    public Vector3 Center(IEnumerable<int> indices)
    {
        var sum = Vector3.Zero;
        var count = 0;
        foreach (var i in indices) { sum += Vertices[i]; count++; }
        return sum / count;
    }

    public void Panel(int[] indices, Paint paint, Vector3 outward)
    {
        for (var i = 1; i < indices.Length - 1; i++)
        {
            var (a, b, c) = (indices[0], indices[i], indices[i + 1]);
            var normal = Vector3.Cross(Vertices[b] - Vertices[a], Vertices[c] - Vertices[a]);
            if (normal.LengthSquared() < 1e-15f) continue;
            if (Vector3.Dot(normal, outward) < 0) { (b, c) = (c, b); normal = -normal; }
            Faces.Add(new(a, b, c, paint, Vector3.Normalize(normal)));
        }
    }

    public void Exterior(int[] indices, Paint paint, Vector3 interior) =>
        Panel(indices, paint, Center(indices) - interior);

    public void Decal(IEnumerable<Vector3> points, Paint paint, Vector3? outward = null) =>
        Panel(Add(points), paint, outward ?? Vector3.UnitY);
}
