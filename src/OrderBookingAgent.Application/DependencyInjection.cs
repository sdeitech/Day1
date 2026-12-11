using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using OrderBookingAgent.Application.Options;
using OrderBookingAgent.Application.Services;
using OrderBookingAgent.Application.Sessions;

namespace OrderBookingAgent.Application;

public static class DependencyInjection
{
    public static IServiceCollection AddApplication(this IServiceCollection services, IConfiguration configuration)
    {
        services.Configure<CommerceOptions>(configuration.GetSection(CommerceOptions.SectionName));
        services.Configure<SessionOptions>(configuration.GetSection(SessionOptions.SectionName));

        services.AddSingleton<SessionLockProvider>();
        services.AddSingleton<BookingLock>();
        services.AddSingleton<PricingService>();

        services.AddScoped<SessionService>();
        services.AddScoped<ProductCatalogService>();
        services.AddScoped<CustomerService>();
        services.AddScoped<DraftOrderService>();
        services.AddScoped<OrderBookingService>();
        services.AddScoped<OrderQueryService>();
        return services;
    }
}
