namespace Agent.Shared.Common;

public sealed record PagedResult<T>(IReadOnlyList<T> Items, int Total);

/// <summary>A structured UI element attached to an assistant message (slots, products, confirmation card...).</summary>
public sealed record UiBlock(string Type, string? Title, object Data);
