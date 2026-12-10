using System.Numerics;
using System.Runtime.InteropServices;
using Microsoft.JSInterop;

namespace SpellingAttack.Graphics;

internal readonly record struct Camera(float Width, float Height)
{
    public float FocalLength { get; } = Math.Min(Height * .99f, Width * 1.38f);
    public Vector2 Project(Vector3 p) => new(Width / 2 + FocalLength * p.X / p.Z, Height / 2 - FocalLength * p.Y / p.Z);
    public Vector3 Anchor(double x, double y, double z) =>
        Models.V((x - .5) * Width * z / FocalLength, (.5 - y) * Height * z / FocalLength, z);
}

internal readonly record struct ModelPose(int Model, Vector3 At, Matrix4x4 Basis, float Size, float Flash)
{
    public static ModelPose Create(int model, Vector3 at, double pitch, double yaw, double roll, double size, double flash = 0) =>
        new(model, at, Matrix4x4.CreateRotationX((float)pitch) * Matrix4x4.CreateRotationY((float)yaw) *
            Matrix4x4.CreateRotationZ((float)roll), (float)size, (float)flash);

    public Vector3 ToWorld(Vector3 p) => At + Vector3.TransformNormal(p, Basis) * Size;
}

internal sealed class Renderer
{
    private readonly Mesh[] meshes = [Models.Interceptor(), Models.Striker(), Models.Manta(), Models.Bulwark(),
        Models.Asteroid(432), Models.Asteroid(618), Models.Asteroid(912), Models.Asteroid(43)];
    private readonly IJSInProcessObjectReference browser;
    private readonly List<Triangle> triangles = [];
    private Vector3[] world = [];
    private Vector2[] screen = [];
    private byte[] triangleBytes = [];
    // Four rocks, at most five raiders, one player. Each pose is 15 floats on the GPU bridge.
    private readonly byte[] poseBytes = new byte[10 * 15 * sizeof(float)];

    public Renderer(IJSInProcessObjectReference browser)
    {
        this.browser = browser;
        browser.InvokeVoid("initGraphics", VertexShader, FragmentShader);
        foreach (var mesh in meshes)
        {
            var data = new List<float>(mesh.Faces.Count * 30);
            foreach (var face in mesh.Faces)
            {
                var n = face.Normal;
                var color = face.Paint.Color;
                foreach (var index in new[] { face.A, face.B, face.C })
                {
                    var p = mesh.Vertices[index];
                    data.AddRange([p.X, p.Y, p.Z, n.X, n.Y, n.Z, ((color >> 16) & 255) / 255f,
                        ((color >> 8) & 255) / 255f, (color & 255) / 255f, face.Paint.Glow ? 1 : 0]);
                }
            }
            browser.InvokeVoid("uploadMesh", MemoryMarshal.AsBytes(CollectionsMarshal.AsSpan(data)).ToArray());
        }
    }

    public void Draw(Camera camera, List<ModelPose> objects, bool hardware)
    {
        if (!hardware)
        {
            DrawSoftware(camera, objects);
            return;
        }
        var poses = MemoryMarshal.Cast<byte, float>(poseBytes.AsSpan());
        var offset = 0;
        foreach (var pose in objects)
        {
            var m = pose.Basis;
            var values = poses.Slice(offset, 15);
            values[0] = pose.Model; values[1] = pose.Size; values[2] = pose.Flash;
            values[3] = pose.At.X; values[4] = pose.At.Y; values[5] = pose.At.Z;
            values[6] = m.M11; values[7] = m.M12; values[8] = m.M13;
            values[9] = m.M21; values[10] = m.M22; values[11] = m.M23;
            values[12] = m.M31; values[13] = m.M32; values[14] = m.M33;
            offset += values.Length;
        }
        browser.InvokeVoid("drawMeshes", 2 * camera.FocalLength / camera.Width, 2 * camera.FocalLength / camera.Height,
            poseBytes, objects.Count);
    }

    private readonly record struct Triangle(Vector2 A, Vector2 B, Vector2 C, float Depth, int Color);
    private static readonly Vector3 Light = new(-.36f, .78f, -.51f), Rim = new(.84f, .34f, .42f);

    private void DrawSoftware(Camera camera, List<ModelPose> objects)
    {
        triangles.Clear();
        foreach (var pose in objects)
        {
            var mesh = meshes[pose.Model];
            if (world.Length < mesh.Vertices.Count)
            {
                world = new Vector3[mesh.Vertices.Count];
                screen = new Vector2[world.Length];
            }
            for (var i = 0; i < mesh.Vertices.Count; i++)
            {
                world[i] = pose.ToWorld(mesh.Vertices[i]);
                screen[i] = camera.Project(world[i]);
            }
            foreach (var face in mesh.Faces)
            {
                var (a, b, c) = (world[face.A], world[face.B], world[face.C]);
                if (Math.Min(a.Z, Math.Min(b.Z, c.Z)) < .25f) continue;
                var n = Vector3.TransformNormal(face.Normal, pose.Basis);
                if (Vector3.Dot(n, a) > 0) n = -n;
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
        var length = triangles.Count * 7 * sizeof(float);
        if (triangleBytes.Length < length) triangleBytes = new byte[length];
        var output = MemoryMarshal.Cast<byte, float>(triangleBytes.AsSpan());
        var offset = 0;
        foreach (var t in triangles)
        {
            output[offset++] = t.A.X; output[offset++] = t.A.Y; output[offset++] = t.B.X;
            output[offset++] = t.B.Y; output[offset++] = t.C.X; output[offset++] = t.C.Y; output[offset++] = t.Color;
        }
        browser.InvokeVoid("drawTriangles", triangleBytes, triangles.Count);
    }

    private const string VertexShader = """
        attribute vec3 aPosition, aNormal, aColor;
        attribute float aGlow;
        uniform mat3 uBasis;
        uniform vec3 uAt;
        uniform vec2 uLens;
        uniform float uSize, uFlash;
        varying lowp vec3 vColor;
        void main() {
            vec3 pos = uAt + uSize * (uBasis * aPosition);
            vec3 n = uBasis * aNormal;
            if (dot(n, pos) > 0.0) n = -n;
            float light = max(dot(n, vec3(-0.36, 0.78, -0.51)), 0.0);
            float rim = max(dot(n, vec3(0.84, 0.34, 0.42)), 0.0);
            vec3 lit = aColor * (0.40 + 0.72 * light) + rim * vec3(0.13, 0.065, 0.034);
            vColor = mix(mix(lit, aColor * 1.04 + 0.035, aGlow), vec3(0.8, 1.0, 1.0), uFlash * 0.72);
            gl_Position = vec4(pos.xy * uLens, 1.002 * pos.z - 0.40, pos.z);
        }
        """;
    private const string FragmentShader = """
        precision mediump float;
        varying lowp vec3 vColor;
        void main() { gl_FragColor = vec4(vColor, 1.0); }
        """;
}
