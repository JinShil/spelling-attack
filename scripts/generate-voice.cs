#:property PublishAot=false

using System.Buffers.Binary;
using System.ComponentModel;
using System.Diagnostics;
using System.Net.Http.Headers;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

return await VoiceGenerator.RunAsync(args);

static class VoiceGenerator
{
    private const int SampleRate = 24_000;
    private static readonly Guid PcmSubformat = new("00000001-0000-0010-8000-00aa00389b71");
    private const string Prompt =
        "Read the input word aloud exactly once as a spelling cue for children. " +
        "Use a clear American English accent, an unhurried pace, and the matter-of-fact delivery " +
        "of a teacher reading a spelling list. " +
        "Articulate the opening and closing consonants and use natural speech inflection. " +
        "Speak only the input word.";

    public static async Task<int> RunAsync(string[] args, [CallerFilePath] string sourcePath = "")
    {
        if (args.Any(arg => arg is "-h" or "--help"))
        {
            Console.WriteLine("""
                dotnet scripts/generate-voice.cs -- [word ... | --replace]

                Generate WAVs for missing mission words.
                Pass individual words to record them again, or use --replace for the full list.
                Set OPENAI_API_KEY when generating recordings.
                """);
            return 0;
        }

        var replace = args.Contains("--replace");
        var requested = args.Where(arg => arg != "--replace").Distinct().ToArray();
        if (replace && requested.Length > 0)
            return Fail("Pass individual words or use --replace.", 2);

        try
        {
            var root = Path.GetFullPath("..", Path.GetDirectoryName(sourcePath)!);
            var output = Path.Combine(root, "public", "voice");
            var manifest = await ReadWordsAsync(root);
            var unknown = requested.Except(manifest).Order(StringComparer.Ordinal).ToArray();
            if (unknown.Length > 0)
                return Fail($"Unknown mission words ({string.Join(", ", unknown)}).", 2);

            var words = requested.Length > 0
                ? requested
                : manifest.Where(word => replace || !File.Exists(Path.Combine(output, $"{word}.wav"))).ToArray();
            if (words.Length == 0)
            {
                Console.WriteLine("All mission words already have recordings.");
                return 0;
            }

            var apiKey = Environment.GetEnvironmentVariable("OPENAI_API_KEY");
            if (string.IsNullOrWhiteSpace(apiKey))
                return Fail("Set OPENAI_API_KEY to render recordings.", 2);

            using var client = new HttpClient
            {
                BaseAddress = new Uri("https://api.openai.com/v1/"),
                Timeout = TimeSpan.FromSeconds(60),
            };
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);

            var staging = Directory.CreateDirectory(Path.Combine(root, $".voice-{Guid.NewGuid():N}"));
            try
            {
                foreach (var word in words)
                {
                    var audio = await RenderWordAsync(client, word);
                    SaveRecording(audio, Path.Combine(staging.FullName, $"{word}.wav"));
                    Console.WriteLine($"Rendered {word}");
                }

                Directory.CreateDirectory(output);
                foreach (var word in words)
                {
                    var filename = $"{word}.wav";
                    File.Move(Path.Combine(staging.FullName, filename), Path.Combine(output, filename), overwrite: true);
                }
            }
            finally
            {
                foreach (var file in staging.EnumerateFiles())
                    file.Delete();
                staging.Delete();
            }

            return 0;
        }
        catch (Exception error) when (error is IOException or InvalidDataException or UnauthorizedAccessException
            or Win32Exception or HttpRequestException or OperationCanceledException or JsonException or FormatException)
        {
            return Fail(error.Message);
        }
    }

    private static int Fail(string message, int exitCode = 1)
    {
        Console.Error.WriteLine(message);
        return exitCode;
    }

    private static async Task<string[]> ReadWordsAsync(string root)
    {
        var node = new ProcessStartInfo("node")
        {
            WorkingDirectory = root,
            RedirectStandardOutput = true,
            ArgumentList =
            {
                "--experimental-strip-types",
                "--input-type=module",
                "-e",
                "import { WORDS } from './src/game.ts'; console.log(JSON.stringify(WORDS));",
            },
        };
        using var process = Process.Start(node) ?? throw new IOException("Could not start Node.js.");
        var output = await process.StandardOutput.ReadToEndAsync();
        await process.WaitForExitAsync();
        if (process.ExitCode != 0)
            throw new IOException("Could not read WORDS from src/game.ts.");

        using var manifest = JsonDocument.Parse(output);
        var words = manifest.RootElement.EnumerateArray().Select(word => word.GetString() ?? "").ToArray();
        if (words.Any(word => word.Length == 0 || word.Any(letter => letter is < 'a' or > 'z')))
            throw new InvalidDataException("Mission words must use lowercase English letters.");
        return words;
    }

    private static async Task<byte[]> RenderWordAsync(HttpClient client, string word)
    {
        var directions = word == "cup" ? Prompt + " Use the short u vowel /ʌ/, as in 'up'." : Prompt;
        var payload = new JsonObject
        {
            ["model"] = "gpt-audio-1.5",
            ["modalities"] = new JsonArray("text", "audio"),
            ["audio"] = new JsonObject { ["voice"] = "cedar", ["format"] = "wav" },
            ["messages"] = new JsonArray(
                new JsonObject { ["role"] = "system", ["content"] = directions },
                new JsonObject { ["role"] = "user", ["content"] = word }),
            ["max_completion_tokens"] = 200,
            ["store"] = false,
        }.ToJsonString();

        for (var attempt = 0; attempt < 3; attempt++)
        {
            using var body = new StringContent(payload, Encoding.UTF8, "application/json");
            using var response = await client.PostAsync("chat/completions", body);
            if (!response.IsSuccessStatusCode)
                throw new HttpRequestException($"OpenAI returned HTTP {(int)response.StatusCode} while rendering '{word}'.");

            using var json = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync());
            var choice = json.RootElement.GetProperty("choices")[0];
            if (choice.GetProperty("finish_reason").GetString() != "stop" ||
                !choice.GetProperty("message").TryGetProperty("audio", out var audio) ||
                audio.ValueKind != JsonValueKind.Object)
                continue;

            if (audio.TryGetProperty("transcript", out var transcript) &&
                string.Equals(transcript.GetString()?.Trim().TrimEnd('.', '!', '?'), word, StringComparison.OrdinalIgnoreCase) &&
                audio.TryGetProperty("data", out var data) && data.GetString() is { Length: > 0 } encoded)
                return Convert.FromBase64String(encoded);
        }

        throw new InvalidDataException($"No complete one-word recording of '{word}' was returned.");
    }

    private static void SaveRecording(byte[] wave, string path)
    {
        var filename = Path.GetFileName(path);
        var samples = ReadSamples(wave, filename);
        var frameCount = samples.Length / sizeof(short);
        if (samples.Length % sizeof(short) != 0 || frameCount is < SampleRate / 10 or > 6 * SampleRate)
            throw new InvalidDataException($"{filename} has an invalid recording length.");

        var peak = 0;
        var energy = 0d;
        for (var offset = 0; offset < samples.Length; offset += sizeof(short))
        {
            var sample = (int)BinaryPrimitives.ReadInt16LittleEndian(samples[offset..]);
            peak = Math.Max(peak, Math.Abs(sample));
            energy += sample * sample;
        }
        if (peak == 0)
            throw new InvalidDataException($"{filename} contains no audio.");

        // Apply one gain to the whole take to match playback levels and leave peak headroom.
        var gain = Math.Min(3100 / Math.Sqrt(energy / frameCount), 27800d / peak);
        using var output = new BinaryWriter(File.Create(path));
        output.Write("RIFF"u8);
        output.Write(36 + samples.Length);
        output.Write("WAVEfmt "u8);
        output.Write(16);
        output.Write((short)1); // PCM
        output.Write((short)1); // Mono
        output.Write(SampleRate);
        output.Write(SampleRate * sizeof(short));
        output.Write((short)sizeof(short));
        output.Write((short)16);
        output.Write("data"u8);
        output.Write(samples.Length);
        for (var offset = 0; offset < samples.Length; offset += sizeof(short))
            output.Write((short)Math.Round(BinaryPrimitives.ReadInt16LittleEndian(samples[offset..]) * gain));
    }

    private static ReadOnlySpan<byte> ReadSamples(ReadOnlySpan<byte> wave, string filename)
    {
        if (wave.Length < 12 || !wave[..4].SequenceEqual("RIFF"u8) || !wave[8..12].SequenceEqual("WAVE"u8))
            throw new InvalidDataException($"{filename} is missing a WAV header.");

        var riffLength = Math.Min(BinaryPrimitives.ReadUInt32LittleEndian(wave[4..]), (uint)(wave.Length - 8));
        wave = wave[..(8 + (int)riffLength)];
        var foundFormat = false;
        for (var offset = 12; offset <= wave.Length - 8;)
        {
            var name = wave.Slice(offset, 4);
            var declaredLength = BinaryPrimitives.ReadUInt32LittleEndian(wave[(offset + 4)..]);
            offset += 8;
            // A streaming header can declare a larger chunk than the received audio.
            var length = (int)Math.Min(declaredLength, (uint)(wave.Length - offset));
            var chunk = wave.Slice(offset, length);
            if (name.SequenceEqual("fmt "u8))
            {
                if (!IsMonoPcm16(chunk))
                    throw new InvalidDataException($"{filename} requires 24 kHz mono PCM16.");
                foundFormat = true;
            }
            else if (name.SequenceEqual("data"u8) && foundFormat)
            {
                return chunk;
            }

            offset += length;
            if ((length & 1) != 0 && offset < wave.Length)
                offset++;
        }

        throw new InvalidDataException($"{filename} is missing WAV sample data.");
    }

    private static bool IsMonoPcm16(ReadOnlySpan<byte> format)
    {
        if (format.Length < 16 ||
            BinaryPrimitives.ReadUInt16LittleEndian(format[2..]) != 1 ||
            BinaryPrimitives.ReadUInt32LittleEndian(format[4..]) != SampleRate ||
            BinaryPrimitives.ReadUInt16LittleEndian(format[14..]) != 16)
            return false;

        var tag = BinaryPrimitives.ReadUInt16LittleEndian(format);
        return tag == 1 || (tag == 0xfffe && format.Length >= 40 && new Guid(format[24..40]) == PcmSubformat);
    }
}
