using Backend.Models;
using Microsoft.EntityFrameworkCore;

namespace Backend.Data;

public class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options)
{
    public DbSet<BusinessDomain> BusinessDomains => Set<BusinessDomain>();
    public DbSet<Booking> Bookings => Set<Booking>();
    public DbSet<CatalogItem> CatalogItems => Set<CatalogItem>();
    public DbSet<AppointmentSlot> AppointmentSlots => Set<AppointmentSlot>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Booking>().HasIndex(x => x.Reference).IsUnique();
        b.Entity<Booking>().HasOne(x => x.Domain).WithMany().HasForeignKey(x => x.DomainId);
        b.Entity<AppointmentSlot>().HasIndex(x => new { x.DomainId, x.Start });
    }
}
