using System.Text.Json;
using System.Text.RegularExpressions;
using FluentValidation;
using Microsoft.EntityFrameworkCore;
using Platform.Application.Abstractions.Agents;
using Platform.Application.Abstractions.Persistence;
using Platform.Application.Abstractions.Security;
using Platform.Application.DTOs;
using Platform.Domain.Agents;
using Platform.Domain.Common;

namespace Platform.Application.Tools;

public sealed partial class ClinicalSchemaValidationTool : ITool
{
    private readonly IValidator<ClinicalExtractionData> _validator;

    public ClinicalSchemaValidationTool(IValidator<ClinicalExtractionData> validator) => _validator = validator;

    public string Name => "clinical_schema_validation";
    public string Description => "Validates clinical extraction data types, ranges and medication actions.";

    public Task<ToolResult> ExecuteAsync(ToolRequest request, CancellationToken cancellationToken)
    {
        if (!request.Arguments.TryGetValue("data", out var json) || string.IsNullOrWhiteSpace(json))
        {
            return Task.FromResult(new ToolResult(false, "Missing clinical data payload."));
        }

        var data = JsonSerializer.Deserialize<ClinicalExtractionData>(json,
            new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
        if (data is null)
        {
            return Task.FromResult(new ToolResult(false, "Clinical payload could not be parsed."));
        }

        var result = _validator.Validate(data);
        return Task.FromResult(result.IsValid
            ? new ToolResult(true, "Clinical schema and business ranges are valid.")
            : new ToolResult(false, string.Join("; ", result.Errors.Take(10).Select(e => e.ErrorMessage))));
    }
}

public sealed partial class LogisticsSchemaValidationTool : ITool
{
    private readonly IValidator<LogisticsExtractionData> _validator;

    public LogisticsSchemaValidationTool(IValidator<LogisticsExtractionData> validator) => _validator = validator;

    public string Name => "logistics_schema_validation";
    public string Description => "Validates logistics data types, positive quantities and optional formats.";

    public Task<ToolResult> ExecuteAsync(ToolRequest request, CancellationToken cancellationToken)
    {
        if (!request.Arguments.TryGetValue("data", out var json) || string.IsNullOrWhiteSpace(json))
        {
            return Task.FromResult(new ToolResult(false, "Missing logistics data payload."));
        }

        var data = JsonSerializer.Deserialize<LogisticsExtractionData>(json,
            new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
        if (data is null)
        {
            return Task.FromResult(new ToolResult(false, "Logistics payload could not be parsed."));
        }

        var result = _validator.Validate(data);
        return Task.FromResult(result.IsValid
            ? new ToolResult(true, "Logistics schema and business ranges are valid.")
            : new ToolResult(false, string.Join("; ", result.Errors.Take(10).Select(e => e.ErrorMessage))));
    }
}

public sealed partial class PincodeValidationTool : ITool
{
    public string Name => "pincode_validation";
    public string Description => "Checks a PIN/postal code against the configured 6-digit format.";

    public Task<ToolResult> ExecuteAsync(ToolRequest request, CancellationToken cancellationToken)
    {
        request.Arguments.TryGetValue("pincode", out var pincode);
        if (string.IsNullOrWhiteSpace(pincode))
        {
            return Task.FromResult(new ToolResult(false, "No PIN code supplied."));
        }

        return Task.FromResult(PincodeRegex().IsMatch(pincode.Trim())
            ? new ToolResult(true, "PIN code format is valid.")
            : new ToolResult(false, "PIN code must contain exactly 6 digits."));
    }

    [GeneratedRegex(@"^\d{6}$")]
    private static partial Regex PincodeRegex();
}

public sealed partial class PhoneValidationTool : ITool
{
    public string Name => "phone_validation";
    public string Description => "Checks a phone number for 7-15 digits with an optional + prefix.";

    public Task<ToolResult> ExecuteAsync(ToolRequest request, CancellationToken cancellationToken)
    {
        request.Arguments.TryGetValue("phone", out var phone);
        if (string.IsNullOrWhiteSpace(phone))
        {
            return Task.FromResult(new ToolResult(false, "No phone number supplied."));
        }

        return Task.FromResult(PhoneRegex().IsMatch(phone.Trim())
            ? new ToolResult(true, "Phone number format is valid.")
            : new ToolResult(false, "Phone number must contain 7-15 digits, optionally prefixed with +."));
    }

    [GeneratedRegex(@"^\+?\d{7,15}$")]
    private static partial Regex PhoneRegex();
}

public sealed class DateNormalizationTool : ITool
{
    public string Name => "date_validation";
    public string Description => "Parses ISO dates and rejects past pickup dates.";

    public Task<ToolResult> ExecuteAsync(ToolRequest request, CancellationToken cancellationToken)
    {
        request.Arguments.TryGetValue("date", out var raw);
        if (!DateOnly.TryParse(raw, out var date))
        {
            return Task.FromResult(new ToolResult(false, "Date must use an ISO format (yyyy-MM-dd)."));
        }

        return Task.FromResult(date < DateOnly.FromDateTime(DateTime.UtcNow)
            ? new ToolResult(false, "Pickup date cannot be in the past.")
            : new ToolResult(true, $"Date {date:yyyy-MM-dd} is valid."));
    }
}

public sealed class ToolRegistry : IToolRegistry
{
    private readonly Dictionary<string, ITool> _tools;
    private readonly IApplicationDbContext _db;
    private readonly ICurrentUser _currentUser;

    public ToolRegistry(IEnumerable<ITool> tools, IApplicationDbContext db, ICurrentUser currentUser)
    {
        _tools = tools.ToDictionary(t => t.Name, StringComparer.OrdinalIgnoreCase);
        _db = db;
        _currentUser = currentUser;
    }

    public IReadOnlyList<ToolDefinition> Definitions =>
        _tools.Values.Select(t => new ToolDefinition(t.Name, t.Description)).ToList();

    public async Task<ToolResult> ExecuteAsync(Guid executionId, string toolName,
        IReadOnlyDictionary<string, string?> arguments, CancellationToken cancellationToken)
    {
        if (!_currentUser.IsAuthenticated)
        {
            return new ToolResult(false, "Tool execution requires an authenticated user.");
        }

        if (!_tools.TryGetValue(toolName, out var tool))
        {
            return new ToolResult(false, $"Tool '{toolName}' is not registered.");
        }

        var log = new ToolExecutionLog(executionId, tool.Name, string.Join(",", arguments.Keys));
        log.Start();
        _db.ToolExecutionLogs.Add(log);

        try
        {
            if (!_tools.ContainsKey(toolName))
            {
                throw new InvalidOperationException("Tool is not registered.");
            }

            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(10));
            var result = await tool.ExecuteAsync(new ToolRequest(executionId, arguments), timeout.Token);

            if (result.Success)
            {
                log.Complete(result.Summary);
            }
            else
            {
                log.Fail(result.Summary);
            }

            await _db.SaveChangesAsync(cancellationToken);
            return result;
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            log.Fail("Tool execution timed out after 10 seconds.");
            await _db.SaveChangesAsync(CancellationToken.None);
            return new ToolResult(false, "Tool execution timed out.");
        }
        catch (Exception)
        {
            log.Fail("Tool execution failed.");
            await _db.SaveChangesAsync(CancellationToken.None);
            return new ToolResult(false, "Tool execution failed.");
        }
    }
}
