# SupportDesk AI — .NET 10 + Ollama

An interactive ASP.NET Core / Blazor Web App based on the uploaded `SupportAgent` reference. It keeps the original online-store support use case (order lookup and refund requests) and adds a responsive chat workspace, durable data storage, role-aware refund review, OpenID Connect authentication, health checks, and a Visual Studio solution.

> **Production note:** This is a production-oriented application foundation, not a turnkey deployment. Before production, configure your real identity provider and SQL Server, create/apply the EF Core migration described below, map identity subjects to customer IDs, and complete the operational checklist. The development sign-in routes and sample orders are only enabled in `Development`.

## Technology

- .NET 10 / ASP.NET Core 10
- Blazor Web App with Interactive Server rendering
- Ollama local inference through `OllamaSharp` and `Microsoft.Extensions.AI`
- EF Core 10 with SQLite for local development and SQL Server provider for deployment
- OpenID Connect + secure authentication cookie
- Function/tool calling with a bounded iteration count

## Open in Visual Studio

1. Install the **.NET 10 SDK** and a Visual Studio release that supports .NET 10, with the **ASP.NET and web development** workload.
2. Extract this folder and open `SupportAgent.sln`.
3. In Visual Studio, set `SupportAgent` as the startup project.
4. Restore NuGet packages.
5. Start Ollama and download the configured model:

   ```powershell
   ollama serve
   ollama pull llama3.1
   ```

   If Ollama is already running as a service, the `ollama serve` command may report that the port is in use; that is okay. Confirm `http://localhost:11434/api/tags` responds.
6. Press **F5**. The app uses SQLite at `data/supportagent.db` in Development and seeds two sample customer orders on first run.
7. The unauthenticated development sign-in page offers the demo flow. Direct development URLs are:
   - `/dev-login` — Alice (customer)
   - `/dev-login?user=bob` — Bob (customer)
   - `/dev-login/support` — support reviewer

The local development sign-in endpoints are not mapped in Production.

## How the agent works

1. The signed-in identity subject (`sub`) is passed to the agent service by the server. The browser and model cannot choose a customer identity.
2. `OrderTools` is created for that subject on every request. The model can list only that customer's orders, retrieve an owned order's status, or create a refund request.
3. Refund requests are persisted as `Pending`. No payment gateway is called and no money is moved by the agent.
4. Only a principal in the `Support` role is shown the review controls. Approval and order status changes are persisted together in a database transaction.
5. Conversation turns, orders, and approval records are stored in the configured database.

## Configuration

Use environment variables or a secret store for production secrets; do not commit client secrets or connection strings.

| Setting | Development default | Production guidance |
|---|---|---|
| `Ollama:Endpoint` | `http://127.0.0.1:11434` | Private/restricted Ollama endpoint reachable by the app server |
| `Ollama:Model` | `llama3.1` | Choose a tool-calling capable model and validate tool-call behavior with your workload |
| `Database:Provider` | `Sqlite` | Set to `SqlServer` |
| `Database:Path` | `data/supportagent.db` | Used only by SQLite |
| `ConnectionStrings:SupportAgent` | empty | SQL Server connection string from a secret store/environment variable |
| `Authentication:Authority` | empty | OIDC authority, e.g. your Auth0 tenant issuer URL |
| `Authentication:ClientId` | empty | OIDC application client ID |
| `Authentication:ClientSecret` | empty | OIDC application secret from a secret store |
| `Agent:MaxIterations` | `6` | Maximum model/tool loop iterations |
| `Agent:TimeoutSeconds` | `90` | Per-request inference timeout |
| `Agent:MaxMessageLength` | `4000` | Maximum accepted message size |
| `Agent:MaxHistoryTurns` | `20` | Stored context window in turns |
| `Agent:RequestsPerMinute` | `12` | In-process fixed-window limit; use a distributed limiter for multi-instance deployments |

Example PowerShell environment configuration for SQL Server + Auth0:

```powershell
$env:Database__Provider = "SqlServer"
$env:ConnectionStrings__SupportAgent = "Server=YOUR_SQL_SERVER;Database=SupportAgent;Encrypt=True;TrustServerCertificate=False;..."
$env:Authentication__Authority = "https://YOUR_AUTH0_DOMAIN/"
$env:Authentication__ClientId = "YOUR_CLIENT_ID"
$env:Authentication__ClientSecret = "YOUR_CLIENT_SECRET"
$env:ASPNETCORE_ENVIRONMENT = "Production"
```

Configure the OIDC application callback URL as `https://YOUR_HOST/signin-oidc` and logout URL as appropriate for your identity provider. The application expects a stable `sub` claim and a `role` claim containing `Support` for support reviewers. If your provider emits roles under a namespaced/custom claim, add an explicit claims transformation before enabling support approvals. Map each authenticated `sub` to the corresponding `OrderEntity.CustomerId`; do not use the demo IDs in production.

## EF Core migrations for production

Development uses `EnsureCreated` for a zero-friction local database. Production intentionally refuses to start without migrations.

In Visual Studio **Package Manager Console**:

```powershell
Add-Migration InitialCreate
Update-Database
```

Or from a terminal in this project folder:

```powershell
dotnet tool install --global dotnet-ef --version 10.*
dotnet ef migrations add InitialCreate
dotnet ef database update
```

Commit the generated `Migrations` folder. At startup, non-development environments apply pending migrations with `MigrateAsync`. Test migrations against a staging database before production deployment.

## Production deployment checklist

- [ ] Use SQL Server (or another managed relational database) with backups, encryption in transit/at rest, least-privilege credentials, and a tested migration/rollback plan.
- [ ] Configure OIDC with HTTPS callback URLs, secure secrets, stable subject IDs, and verified role claims. Remove/disable all development identities and sample data by running only in `Production`.
- [ ] Restrict the Ollama service to the application network. Do not expose port `11434` publicly. Confirm the selected model supports the required tool calls.
- [ ] Put the app behind HTTPS; configure trusted forwarded headers only for known reverse proxies.
- [ ] Replace the in-process rate limiter with a distributed limiter if running multiple instances. Use a shared database and consider distributed coordination for long-running agent requests.
- [ ] Add operational monitoring, alerting, structured log redaction, retention/deletion policies for conversations, and database backup/restore tests.
- [ ] Add business-specific refund policy checks, duplicate-request protection, audit retention, and integration with your actual payment/refund provider. The included flow deliberately does not move money.
- [ ] Load-test concurrent chats and tool calls with your actual Ollama model and hardware.

## Project layout

- `Program.cs` — hosting, auth, database, Ollama client, health endpoints, chat endpoint
- `Components/Pages/Home.razor` — interactive chat and refund-review UI
- `Services/AgentService.cs` — system prompt, conversation orchestration, timeout and tool loop
- `Services/OrderTools.cs` — customer-scoped model tools
- `Services/Stores.cs` — EF Core repositories and transactional approval review
- `Data/` — persistent entities and DbContext
- `wwwroot/css/app.css` — responsive dashboard styling

## Important implementation boundaries

- This sample uses Interactive Server UI, so chat interactions execute on the server. Do not add browser-side secrets or send database credentials to the client.
- `OllamaSharp` is used as the `IChatClient` implementation; `Microsoft.Extensions.AI` provides the provider abstraction and function invocation pipeline.
- The current sample uses a basic conversation history strategy. For longer conversations, introduce token-aware truncation/summarization and a retention policy.
- The health readiness endpoint checks database connectivity and the Ollama `/api/tags` endpoint. Protect operational diagnostics at the infrastructure layer if your deployment requires it.
