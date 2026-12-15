using Backend.Models;
using Microsoft.EntityFrameworkCore;

namespace Backend.Data;

public class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options)
{
    public DbSet<BusinessDomain> BusinessDomains => Set<BusinessDomain>();
    public DbSet<Booking> Bookings => Set<Booking>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Booking>().HasIndex(x => x.Reference);
        b.Entity<Booking>().HasOne(x => x.Domain).WithMany().HasForeignKey(x => x.DomainId);
    }
}
