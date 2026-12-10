using System.ComponentModel.DataAnnotations;

namespace EditorAssistant.AI.Umbraco.Models;

public sealed record SaveAISettingsRequest([property: Required] string Provider, [property: Required] string Model, string? Endpoint, string? ApiKey, bool Enabled = true, [property: MaxLength(4000)] string? WritingGuidelines = null);
