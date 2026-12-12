namespace SpellingAttack.Core;

public sealed class WordList
{
    public string Id { get; }
    public string Name { get; }
    public string Description { get; }
    public IReadOnlyList<string> Words { get; }

    internal WordList(string id, string name, string description)
    {
        Id = id;
        Name = name;
        Description = description;
        using var stream = typeof(WordList).Assembly.GetManifestResourceStream($"WordLists/{id}/words.txt")
            ?? throw new InvalidDataException($"Missing words for list '{id}'.");
        using var reader = new StreamReader(stream);
        Words = Array.AsReadOnly(reader.ReadToEnd().Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries));
    }
}

public static class Vocabulary
{
    public static WordList Default { get; } = new("starter", "Starter Words", "Everyday words with three or four letters.");
    public static IReadOnlyList<WordList> Lists { get; } = Array.AsReadOnly<WordList>([
        Default,
        new("short-vowels", "Short Vowels", "Three-letter words that cover all five short vowel sounds."),
        new("blends-and-digraphs", "Blends and Digraphs", "Consonant pairs like fl, ch, sh, and th."),
        new("silent-e", "Silent E", "The final e helps the earlier vowel say its name."),
        new("sight-words", "Common Sight Words", "Frequently used words with tricky spellings.")
    ]);

    public static IReadOnlyList<string> Words => Default.Words;
    public static WordList? Find(string? id) => Lists.FirstOrDefault(list => list.Id == id);
}
