using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Platform.Application.Abstractions.Persistence;
using Platform.Application.Abstractions.Security;
using Platform.Application.DTOs;
using Platform.Application.Mapping;
using Platform.Domain.Agents;
using Platform.Domain.Common;
using Platform.Domain.Logistics;
using Platform.Shared.Primitives;

namespace Platform.Application.Services.Logistics;

public sealed class LogisticsBookingService
{
    private readonly IApplicationDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AuditTrail _audit;

    public LogisticsBookingService(IApplicationDbContext db, ICurrentUser currentUser, AuditTrail audit)
    {
        _db = db;
        _currentUser = currentUser;
        _audit = audit;
    }

    public async Task<LogisticsBookingDto> CreateAsync(CreateLogisticsBookingRequest request,
        CancellationToken cancellationToken)
    {
        GuardData(request.Data);

        if (!string.IsNullOrWhiteSpace(request.ClientRequestId))
        {
            var actorKey = _currentUser.UserId?.ToString();
            var existing = await QueryWithDetails().FirstOrDefaultAsync(
                b => b.ClientRequestId == request.ClientRequestId && b.CreatedBy == actorKey, cancellationToken);
            if (existing is not null)
            {
                return LogisticsMapping.ToDto(existing);
            }
        }

        await EnsureProcessingLogAsync(request.AIProcessingLogId, cancellationToken);
        var execution = await GetExecutionAsync(request.WorkflowExecutionId, cancellationToken);

        var booking = new LogisticsBooking(request.RawInput, request.Source, request.ClientRequestId)
        {
            CreatedBy = ActorKey
        };
        booking.ApplyDraft(LogisticsMapping.ToDraft(request.Data));
        if (request.AIProcessingLogId.HasValue)
        {
            booking.SetAIProcessingLog(request.AIProcessingLogId.Value);
        }

        if (execution is not null)
        {
            booking.LinkWorkflowExecution(execution.Id);
            execution.SetStatus(WorkflowStatus.Persisted);
        }

        AddVersion(booking, "Initial draft");
        booking.ReviewLogs.Add(new LogisticsReviewLog(booking.Id, ReviewAction.Updated, "Draft created",
            _currentUser.UserId));

        _db.LogisticsBookings.Add(booking);
        _audit.Add("logistics_booking.created", "LogisticsBooking", booking.Id.ToString());

        await SaveAsync(cancellationToken);
        return await GetAsync(booking.Id, cancellationToken);
    }

    public async Task<LogisticsBookingDto> UpdateAsync(Guid id, UpdateLogisticsBookingRequest request,
        CancellationToken cancellationToken)
    {
        GuardData(request.Data);
        var booking = await GetTrackedAsync(id, cancellationToken);
        EnsureRowVersion(booking.RowVersion, request.RowVersion);

        booking.ReopenForReview(Actor);
        booking.ApplyDraft(LogisticsMapping.ToDraft(request.Data));

        if (!string.IsNullOrWhiteSpace(request.RawInput))
        {
            booking.SetRawInput(request.RawInput);
        }

        AddVersion(booking, request.ChangeReason ?? "Operator correction");
        booking.ReviewLogs.Add(new LogisticsReviewLog(booking.Id, ReviewAction.Updated,
            request.ChangeReason ?? "Operator correction", _currentUser.UserId));
        _audit.Add("logistics_booking.updated", "LogisticsBooking", booking.Id.ToString());

        await SaveAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    public async Task<LogisticsBookingDto> SubmitAsync(Guid id, RowVersionRequest request,
        CancellationToken cancellationToken)
    {
        var booking = await GetTrackedAsync(id, cancellationToken);
        EnsureRowVersion(booking.RowVersion, request.RowVersion);

        await EnsureCustomerAsync(booking, cancellationToken);
        booking.Submit(Actor);
        booking.ReviewLogs.Add(new LogisticsReviewLog(booking.Id, ReviewAction.Submitted,
            "Submitted for confirmation", _currentUser.UserId));
        _audit.Add("logistics_booking.submitted", "LogisticsBooking", booking.Id.ToString());

        await SaveAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    public async Task<LogisticsBookingDto> ConfirmAsync(Guid id, ConfirmBookingRequest request,
        CancellationToken cancellationToken)
    {
        var userId = _currentUser.UserId ??
                     throw new ForbiddenException("An authenticated operator is required to confirm bookings.");
        var booking = await GetTrackedAsync(id, cancellationToken);
        EnsureRowVersion(booking.RowVersion, request.RowVersion);

        await EnsureCustomerAsync(booking, cancellationToken);
        booking.Confirm(Actor, userId);
        booking.ReviewLogs.Add(new LogisticsReviewLog(booking.Id, ReviewAction.Confirmed, request.Notes,
            _currentUser.UserId));
        _audit.Add("logistics_booking.confirmed", "LogisticsBooking", booking.Id.ToString(),
            "Human operator confirmation recorded.");

        if (booking.WorkflowExecutionId.HasValue)
        {
            var execution = await _db.WorkflowExecutions.FirstOrDefaultAsync(
                e => e.Id == booking.WorkflowExecutionId.Value, cancellationToken);
            execution?.SetStatus(WorkflowStatus.Completed);
        }

        await SaveAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    public async Task<LogisticsBookingDto> CancelAsync(Guid id, CancelBookingRequest request,
        CancellationToken cancellationToken)
    {
        var booking = await GetTrackedAsync(id, cancellationToken);
        EnsureRowVersion(booking.RowVersion, request.RowVersion);

        booking.Cancel(Actor, request.Reason);
        booking.ReviewLogs.Add(new LogisticsReviewLog(booking.Id, ReviewAction.Cancelled, request.Reason,
            _currentUser.UserId));
        _audit.Add("logistics_booking.cancelled", "LogisticsBooking", booking.Id.ToString());

        await SaveAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    public async Task<LogisticsBookingDto> GetAsync(Guid id, CancellationToken cancellationToken)
    {
        var booking = await QueryWithDetails().AsNoTracking()
                          .FirstOrDefaultAsync(b => b.Id == id, cancellationToken)
                      ?? throw new NotFoundException("LogisticsBooking", id);
        return LogisticsMapping.ToDto(booking);
    }

    public async Task<PagedResult<LogisticsBookingSummaryDto>> ListAsync(LogisticsListQuery query,
        CancellationToken cancellationToken)
    {
        var page = Math.Max(1, query.Page);
        var pageSize = Math.Clamp(query.PageSize, 1, 100);

        var q = _db.LogisticsBookings.AsNoTracking().AsQueryable();
        if (query.Status.HasValue)
        {
            q = q.Where(b => b.Status == query.Status.Value);
        }

        if (!string.IsNullOrWhiteSpace(query.Search))
        {
            var term = query.Search.Trim().ToLowerInvariant();
            q = q.Where(b => (b.CustomerName != null && b.CustomerName.ToLower().Contains(term))
                             || (b.Company != null && b.Company.ToLower().Contains(term))
                             || (b.Commodity != null && b.Commodity.ToLower().Contains(term))
                             || (b.OriginCity != null && b.OriginCity.ToLower().Contains(term))
                             || (b.DestinationCity != null && b.DestinationCity.ToLower().Contains(term)));
        }

        var total = await q.CountAsync(cancellationToken);
        q = (query.SortBy?.ToLowerInvariant(), query.SortDirection?.ToLowerInvariant()) switch
        {
            ("customername", "asc") => q.OrderBy(b => b.CustomerName),
            ("customername", _) => q.OrderByDescending(b => b.CustomerName),
            ("status", "asc") => q.OrderBy(b => b.Status),
            ("status", _) => q.OrderByDescending(b => b.Status),
            ("pickupdate", "asc") => q.OrderBy(b => b.PickupDate),
            ("pickupdate", _) => q.OrderByDescending(b => b.PickupDate),
            ("updatedat", "asc") => q.OrderBy(b => b.UpdatedAtUtc ?? b.CreatedAtUtc),
            ("createdat", "asc") => q.OrderBy(b => b.CreatedAtUtc),
            _ => q.OrderByDescending(b => b.CreatedAtUtc)
        };

        var rows = await q.Skip((page - 1) * pageSize).Take(pageSize)
            .Select(b => new
            {
                b.Id,
                b.CustomerName,
                b.Company,
                b.OriginCity,
                b.DestinationCity,
                b.Commodity,
                b.Status,
                IsAi = b.AIProcessingLogId != null,
                IsMock = b.AIProcessingLog != null && b.AIProcessingLog.IsMock,
                b.CreatedAtUtc,
                b.UpdatedAtUtc,
                Missing = (b.CustomerName == null ? 1 : 0) + (b.Company == null ? 1 : 0) +
                          (b.ContactPhone == null ? 1 : 0) + (b.OriginCity == null ? 1 : 0) +
                          (b.OriginPincode == null ? 1 : 0) + (b.DestinationCity == null ? 1 : 0) +
                          (b.DestinationPincode == null ? 1 : 0) + (b.Commodity == null ? 1 : 0) +
                          (b.PackageCount == null ? 1 : 0) + (b.WeightKg == null ? 1 : 0) +
                          (b.Hazardous == null ? 1 : 0) + (b.PickupDate == null ? 1 : 0)
            })
            .ToListAsync(cancellationToken);

        var items = rows.Select(b => new LogisticsBookingSummaryDto(b.Id, b.CustomerName, b.Company, b.OriginCity,
            b.DestinationCity, b.Commodity, b.Status, b.IsAi, b.IsMock, b.Missing, b.CreatedAtUtc,
            b.UpdatedAtUtc)).ToList();

        return new PagedResult<LogisticsBookingSummaryDto>(items, page, pageSize, total);
    }

    private IQueryable<LogisticsBooking> QueryWithDetails() =>
        _db.LogisticsBookings
            .Include(b => b.Versions)
            .Include(b => b.AIProcessingLog)
            .ThenInclude(l => l!.FieldResults);

    private async Task<LogisticsBooking> GetTrackedAsync(Guid id, CancellationToken cancellationToken) =>
        await QueryWithDetails().FirstOrDefaultAsync(b => b.Id == id, cancellationToken)
        ?? throw new NotFoundException("LogisticsBooking", id);

    private async Task EnsureCustomerAsync(LogisticsBooking booking, CancellationToken cancellationToken)
    {
        if (booking.CustomerId.HasValue)
        {
            return;
        }

        if (string.IsNullOrWhiteSpace(booking.CustomerName) || string.IsNullOrWhiteSpace(booking.Company) ||
            string.IsNullOrWhiteSpace(booking.ContactPhone))
        {
            throw new BusinessRuleException("missing_required_fields",
                "Customer name, company and contact phone are required before submission.");
        }

        var customer = !string.IsNullOrWhiteSpace(booking.ContactPhone)
            ? await _db.Customers.FirstOrDefaultAsync(c => c.Phone == booking.ContactPhone, cancellationToken)
            : null;

        if (customer is null)
        {
            customer = new Customer(booking.CustomerName, booking.Company, booking.ContactPhone,
                booking.ContactEmail);
            _db.Customers.Add(customer);
        }

        booking.LinkCustomer(customer.Id);
    }

    private async Task EnsureProcessingLogAsync(Guid? logId, CancellationToken cancellationToken)
    {
        if (!logId.HasValue)
        {
            return;
        }

        var log = await _db.AIProcessingLogs.AsNoTracking()
            .FirstOrDefaultAsync(l => l.Id == logId.Value && l.Workflow == WorkflowType.Logistics,
                cancellationToken);
        if (log is null)
        {
            throw new BusinessRuleException("invalid_ai_log", "The referenced AI extraction job was not found.");
        }
    }

    private async Task<WorkflowExecution?> GetExecutionAsync(Guid? executionId, CancellationToken cancellationToken)
    {
        if (!executionId.HasValue)
        {
            return null;
        }

        var execution = await _db.WorkflowExecutions
            .FirstOrDefaultAsync(e => e.Id == executionId.Value, cancellationToken)
            ?? throw new BusinessRuleException("invalid_agent_execution",
                "The referenced agent execution was not found.");

        if (execution.Workflow != WorkflowType.Logistics)
        {
            throw new BusinessRuleException("workflow_mismatch",
                "The agent execution belongs to a different workflow.");
        }

        return execution;
    }

    private void AddVersion(LogisticsBooking booking, string? reason)
    {
        var snapshot = JsonSerializer.Serialize(new
        {
            data = LogisticsMapping.ToData(booking),
            status = booking.Status.ToString(),
            capturedAtUtc = DateTime.UtcNow
        });

        booking.Versions.Add(new LogisticsBookingVersion(booking.Id, booking.Versions.Count + 1, snapshot, reason,
            Actor));
    }

    private static void EnsureRowVersion(Guid actual, Guid supplied)
    {
        if (actual != supplied)
        {
            throw new ConflictException("This booking was modified by another user. Reload and try again.");
        }
    }

    private static void GuardData(LogisticsExtractionData data)
    {
        if (data.PackageCount is <= 0)
        {
            throw new BusinessRuleException("invalid_package_count", "Package count must be greater than zero.");
        }

        if (data.WeightKg is <= 0)
        {
            throw new BusinessRuleException("invalid_weight", "Weight must be greater than zero.");
        }

        if (data.PickupDate.HasValue && data.PickupDate.Value < DateOnly.FromDateTime(DateTime.UtcNow))
        {
            throw new BusinessRuleException("invalid_pickup_date", "Pickup date cannot be in the past.");
        }
    }

    private async Task SaveAsync(CancellationToken cancellationToken)
    {
        try
        {
            await _db.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateConcurrencyException)
        {
            throw new ConflictException("The booking was modified concurrently. Reload and try again.");
        }
    }

    private string Actor => _currentUser.DisplayName ?? _currentUser.Email ?? "system";
    private string? ActorKey => _currentUser.UserId?.ToString();
}
