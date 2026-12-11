using Microsoft.EntityFrameworkCore;
using OrderBookingAgent.Domain.Entities;

namespace OrderBookingAgent.Infrastructure.Persistence;

/// <summary>
/// EF Core context. Provider-agnostic mapping: works with the in-memory provider for the POC and with
/// PostgreSQL (Npgsql) by switching "Database:Provider".
/// </summary>
public sealed class OrderBookingDbContext(DbContextOptions<OrderBookingDbContext> options) : DbContext(options)
{
    public DbSet<Product> Products => Set<Product>();
    public DbSet<Customer> Customers => Set<Customer>();
    public DbSet<Order> Orders => Set<Order>();
    public DbSet<OrderLine> OrderLines => Set<OrderLine>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Product>(b =>
        {
            b.ToTable("products");
            b.HasKey(p => p.Id);
            b.Property(p => p.Id).ValueGeneratedNever();
            b.Property(p => p.Sku).HasMaxLength(40).IsRequired();
            b.HasIndex(p => p.Sku).IsUnique();
            b.Property(p => p.Name).HasMaxLength(200).IsRequired();
            b.Property(p => p.Description).HasMaxLength(1000);
            b.Property(p => p.Category).HasMaxLength(100).IsRequired();
            b.Property(p => p.UnitPrice).HasPrecision(18, 2);
            b.Property(p => p.Currency).HasMaxLength(3);
            b.Property(p => p.Status).HasConversion<string>().HasMaxLength(20);
            b.Property(p => p.StockVersion).IsConcurrencyToken();
            b.Ignore(p => p.IsOrderable);
        });

        modelBuilder.Entity<Customer>(b =>
        {
            b.ToTable("customers");
            b.HasKey(c => c.Id);
            b.Property(c => c.CustomerCode).HasMaxLength(20).IsRequired();
            b.HasIndex(c => c.CustomerCode).IsUnique();
            b.Property(c => c.FullName).HasMaxLength(100).IsRequired();
            b.Property(c => c.Email).HasMaxLength(254).IsRequired();
            b.HasIndex(c => c.Email).IsUnique();
            b.Property(c => c.Phone).HasMaxLength(20).IsRequired();
            b.OwnsOne(c => c.DefaultAddress, a => ConfigureAddress(a));
        });

        modelBuilder.Entity<Order>(b =>
        {
            b.ToTable("orders");
            b.HasKey(o => o.Id);
            b.Property(o => o.OrderNumber).HasMaxLength(40);
            b.HasIndex(o => o.OrderNumber).IsUnique();
            b.Property(o => o.SessionId).HasMaxLength(64).IsRequired();
            b.HasIndex(o => o.SessionId);
            b.Property(o => o.CustomerName).HasMaxLength(100);
            b.Property(o => o.CustomerEmail).HasMaxLength(254);
            b.Property(o => o.CustomerPhone).HasMaxLength(20);
            b.Property(o => o.Status).HasConversion<string>().HasMaxLength(30);
            b.Property(o => o.Version).IsConcurrencyToken();
            b.Property(o => o.Currency).HasMaxLength(3);
            b.Property(o => o.IdempotencyKey).HasMaxLength(100);
            b.HasIndex(o => o.IdempotencyKey).IsUnique();
            b.Property(o => o.ConfirmationChannel).HasMaxLength(30);
            b.Property(o => o.CancellationReason).HasMaxLength(500);
            foreach (var money in new[] { nameof(Order.Subtotal), nameof(Order.DiscountTotal), nameof(Order.TaxAmount), nameof(Order.DeliveryCharge), nameof(Order.GrandTotal) })
            {
                b.Property(money).HasPrecision(18, 2);
            }

            b.OwnsOne(o => o.DeliveryAddress, a => ConfigureAddress(a));
            b.HasMany(o => o.Lines).WithOne().HasForeignKey(l => l.OrderId).OnDelete(DeleteBehavior.Cascade);
            b.Navigation(o => o.Lines).UsePropertyAccessMode(PropertyAccessMode.Field).HasField("_lines");
            b.Ignore(o => o.IsEditable);
        });

        modelBuilder.Entity<OrderLine>(b =>
        {
            b.ToTable("order_lines");
            b.HasKey(l => l.Id);
            b.Property(l => l.Id).ValueGeneratedNever();
            b.Property(l => l.Sku).HasMaxLength(40);
            b.Property(l => l.ProductName).HasMaxLength(200);
            b.Property(l => l.UnitPrice).HasPrecision(18, 2);
            b.Property(l => l.DiscountPercent).HasPrecision(5, 2);
            b.Property(l => l.LineDiscount).HasPrecision(18, 2);
            b.Property(l => l.LineTotal).HasPrecision(18, 2);
            b.Ignore(l => l.GrossAmount);
        });
    }

    private static void ConfigureAddress<TOwner>(Microsoft.EntityFrameworkCore.Metadata.Builders.OwnedNavigationBuilder<TOwner, Domain.ValueObjects.DeliveryAddress> a)
        where TOwner : class
    {
        a.Property(x => x.Line1).HasMaxLength(200);
        a.Property(x => x.Line2).HasMaxLength(200);
        a.Property(x => x.City).HasMaxLength(100);
        a.Property(x => x.State).HasMaxLength(100);
        a.Property(x => x.PostalCode).HasMaxLength(10);
        a.Property(x => x.Country).HasMaxLength(60);
    }
}
