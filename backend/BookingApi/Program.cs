using BookingApi.Services;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllers();
builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowAngular", policy =>
        policy.WithOrigins("http://localhost:4200")
              .AllowAnyHeader()
              .AllowAnyMethod());
});

var dbPath = Path.Combine(builder.Environment.ContentRootPath, "booking.db");
builder.Services.AddSingleton(_ => new BookingStore(dbPath));
builder.Services.AddHttpClient<BookingAgentService>();

var app = builder.Build();

app.UseCors("AllowAngular");
app.MapControllers();

app.Run();
