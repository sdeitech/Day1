using System.Security.Cryptography;
using OrderBookingAgent.Application.Abstractions;

namespace OrderBookingAgent.Infrastructure.Services;

public sealed class SystemClock : IClock
{
    public DateTime UtcNow => DateTime.UtcNow;
}

/// <summary>Generates order numbers such as ORD-20261211-7KQ2XM (no ambiguous characters).</summary>
public sealed class OrderNumberGenerator : IOrderNumberGenerator
{
    private const string Alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    public string Generate(DateTime utcNow) =>
        $"ORD-{utcNow:yyyyMMdd}-{RandomNumberGenerator.GetString(Alphabet, 6)}";
}
