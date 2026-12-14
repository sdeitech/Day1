using BookingAgent.Application.Abstractions;
using BookingAgent.Application.Common;
using BookingAgent.Application.Services;
using FluentValidation;
using Microsoft.Extensions.DependencyInjection;

namespace BookingAgent.Application;

public static class DependencyInjection
{
    public static IServiceCollection AddApplication(this IServiceCollection services)
    {
        services.AddSingleton<IClock, SystemClock>();
        services.AddScoped<AvailabilityService>();
        services.AddScoped<CatalogService>();
        services.AddScoped<PricingService>();
        services.AddScoped<IdempotencyService>();
        services.AddScoped<IAuditService, AuditService>();
        services.AddScoped<AppointmentService>();
        services.AddScoped<ReservationService>();
        services.AddScoped<OrderService>();
        services.AddScoped<ActionService>();
        services.AddScoped<AuthService>();
        services.AddScoped<ChatService>();
        services.AddScoped<SupportService>();
        services.AddValidatorsFromAssemblyContaining<BusinessOptions>();
        return services;
    }
}
