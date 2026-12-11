using System.Numerics;
using System.Runtime.InteropServices;
using Microsoft.JSInterop;

namespace SpellingAttack.Graphics;

// Flight space is +X right, +Y up and +Z forward. Only the Three.js bridge reflects Z.
internal readonly record struct Camera(float Width, float Height, Vector3 Forward)
{
    public Camera(float width, float height) : this(width, height, Vector3.UnitZ) { }
    public float FocalLength { get; } = Math.Min(Height * .94f, Width * .96f);
    public Vector3 Right { get; } = Vector3.Normalize(Vector3.Cross(Vector3.UnitY, Forward));
    public Vector3 Up => Vector3.Cross(Forward, Right);
    public Matrix4x4 Basis => new(Right.X, Right.Y, Right.Z, 0, Up.X, Up.Y, Up.Z, 0,
        Forward.X, Forward.Y, Forward.Z, 0, 0, 0, 0, 1);
    public Vector3 ToView(Vector3 world) => new(Vector3.Dot(world, Right), Vector3.Dot(world, Up), Vector3.Dot(world, Forward));
    public Vector2 ProjectView(Vector3 view) => new(Width / 2 + FocalLength * view.X / view.Z, Height / 2 - FocalLength * view.Y / view.Z);
    public Vector2 Project(Vector3 world) => ProjectView(ToView(world));
    public Vector3 Anchor(double x, double y, double z) =>
        Right * (float)((x - .5) * Width * z / FocalLength) + Up * (float)((.5 - y) * Height * z / FocalLength) + Forward * (float)z;
}

internal readonly record struct ModelPose(int Model, Vector3 At, Matrix4x4 Basis, float Size, float Flash)
{
    public static ModelPose Create(int model, Vector3 at, double pitch, double yaw, double roll, double size, double flash = 0) =>
        new(model, at, Matrix4x4.CreateRotationX((float)pitch) * Matrix4x4.CreateRotationY((float)yaw) *
            Matrix4x4.CreateRotationZ((float)roll), (float)size, (float)flash);
    public Vector3 ToWorld(Vector3 p) => At + Vector3.TransformNormal(p, Basis) * Size;
}

internal sealed class Renderer(IJSInProcessObjectReference browser)
{
    private readonly Mesh[] meshes = [Models.Interceptor(), Models.Striker(), Models.Manta(), Models.Bulwark(),
        Models.Asteroid(432), Models.Asteroid(618), Models.Asteroid(912), Models.Asteroid(43), Models.Foredeck(), Models.Gun()];
    private readonly List<Triangle> triangles = [];
    private Vector3[] view = [];
    private Vector2[] screen = [];
    private byte[] triangleBytes = [], trailBytes = [], poseBytes = [];

    private static Span<float> Buffer(ref byte[] bytes, int floats)
    {
        var size = floats * sizeof(float);
        if (bytes.Length < size) bytes = new byte[Math.Max(size, bytes.Length * 2)];
        return MemoryMarshal.Cast<byte, float>(bytes.AsSpan(0, size));
    }

    public void Draw(SpaceScene scene, bool hardware, bool reduced)
    {
        var camera = scene.Camera;
        var trails = Buffer(ref trailBytes, scene.Trails.Count * 9);
        var offset = 0;
        foreach (var trail in scene.Trails)
        {
            var a = trail.From;
            var b = trail.To;
            var width = trail.Width;
            if (!hardware)
            {
                var from = camera.ToView(a);
                var to = camera.ToView(b);
                if (Math.Min(from.Z, to.Z) <= .1f) continue;
                a = new(camera.ProjectView(from), from.Z);
                b = new(camera.ProjectView(to), to.Z);
                width = Math.Max(.75f, width * camera.FocalLength / ((a.Z + b.Z) * .5f));
            }
            trails[offset++] = a.X; trails[offset++] = a.Y; trails[offset++] = a.Z;
            trails[offset++] = b.X; trails[offset++] = b.Y; trails[offset++] = b.Z;
            trails[offset++] = trail.Color; trails[offset++] = trail.Opacity; trails[offset++] = width;
        }
        if (!hardware)
        {
            DrawSoftware(camera, scene.Objects, offset / 9);
            return;
        }

        var poses = Buffer(ref poseBytes, scene.Objects.Count * 15);
        var index = 0;
        foreach (var pose in scene.Objects)
        {
            var m = pose.Basis;
            poses[index++] = pose.Model; poses[index++] = pose.Size; poses[index++] = pose.Flash;
            poses[index++] = pose.At.X; poses[index++] = pose.At.Y; poses[index++] = pose.At.Z;
            poses[index++] = m.M11; poses[index++] = m.M12; poses[index++] = m.M13;
            poses[index++] = m.M21; poses[index++] = m.M22; poses[index++] = m.M23;
            poses[index++] = m.M31; poses[index++] = m.M32; poses[index++] = m.M33;
        }
        browser.InvokeVoid("drawMeshes", camera.FocalLength, camera.Forward.X, camera.Forward.Y, camera.Forward.Z,
            scene.InFlight, scene.Age, reduced, poseBytes, scene.Objects.Count, trailBytes, offset / 9);
    }

    private readonly record struct Triangle(Vector2 A, Vector2 B, Vector2 C, float Depth, int Color);
    private static readonly Vector3 Light = new(-.36f, .78f, -.51f), Rim = new(.84f, .34f, .42f);

    private void DrawSoftware(Camera camera, List<ModelPose> objects, int trailCount)
    {
        triangles.Clear();
        foreach (var pose in objects)
        {
            var mesh = meshes[pose.Model];
            if (view.Length < mesh.Vertices.Count)
            {
                view = new Vector3[mesh.Vertices.Count];
                screen = new Vector2[view.Length];
            }
            for (var i = 0; i < mesh.Vertices.Count; i++)
            {
                view[i] = camera.ToView(pose.ToWorld(mesh.Vertices[i]));
                if (view[i].Z > .1f) screen[i] = camera.ProjectView(view[i]);
            }
            foreach (var face in mesh.Faces)
            {
                var (a, b, c) = (view[face.A], view[face.B], view[face.C]);
                if (Math.Min(a.Z, Math.Min(b.Z, c.Z)) <= .1f) continue;
                var n = Vector3.TransformNormal(face.Normal, pose.Basis);
                if (Vector3.Dot(n, pose.ToWorld(mesh.Vertices[face.A])) > 0) n = -n;
                var light = .4f + .72f * Math.Max(0, Vector3.Dot(n, Light));
                var rim = Math.Max(0, Vector3.Dot(n, Rim));
                var flash = pose.Flash * .72f;
                int Channel(int shift, int edge, int highlight)
                {
                    var channel = (face.Paint.Color >> shift) & 255;
                    var shaded = face.Paint.Glow ? channel * 1.04f + 9 : channel * light + rim * edge;
                    return Math.Clamp((int)MathF.Round(shaded * (1 - flash) + highlight * flash), 0, 255);
                }
                var color = (Channel(16, 33, 204) << 16) | (Channel(8, 17, 255) << 8) | Channel(0, 9, 255);
                triangles.Add(new(screen[face.A], screen[face.B], screen[face.C], a.Z + b.Z + c.Z, color));
            }
        }
        triangles.Sort(static (a, b) => b.Depth.CompareTo(a.Depth));
        var output = Buffer(ref triangleBytes, triangles.Count * 7);
        var offset = 0;
        foreach (var t in triangles)
        {
            output[offset++] = t.A.X; output[offset++] = t.A.Y; output[offset++] = t.B.X;
            output[offset++] = t.B.Y; output[offset++] = t.C.X; output[offset++] = t.C.Y; output[offset++] = t.Color;
        }
        browser.InvokeVoid("drawTriangles", triangleBytes, triangles.Count, trailBytes, trailCount);
    }
}
