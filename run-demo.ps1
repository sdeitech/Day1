# Demo mode: no sign-in, no database server (in-memory, resets on restart), LLM-driven agent.
# Put your key in ai-agent/booking-agent-langgraph/.env (ANTHROPIC_API_KEY=... or OPENAI_API_KEY=... and LLM_PROVIDER).
$root = $PSScriptRoot
$envFile = Join-Path $root 'ai-agent/booking-agent-langgraph/.env'
if (Test-Path $envFile) {
  Get-Content $envFile | Where-Object { $_ -match '^\s*[^#=]+=.*' } | ForEach-Object {
    $k, $v = $_ -split '=', 2; [Environment]::SetEnvironmentVariable($k.Trim(), $v.Trim(), 'Process')
  }
}
$env:ASPNETCORE_ENVIRONMENT = 'Development'
$env:Database__Provider = 'SqliteMemory'
$env:Demo__Anonymous = 'true'
$env:Seed__Enabled = 'true'; $env:Seed__DemoPassword = 'Demo#Passw0rd1'
$env:Agent__ApiKey = $env:AGENT_API_KEY
$env:PORT = '4000'; $env:BACKEND_URL = 'http://localhost:5080'
Start-Process dotnet -ArgumentList 'run','--project','BookingAgent.API','--launch-profile','http' -WorkingDirectory (Join-Path $root 'backend') -WindowStyle Minimized
Start-Process npx -ArgumentList 'tsx','src/server.ts' -WorkingDirectory (Join-Path $root 'ai-agent/booking-agent-langgraph') -WindowStyle Minimized
Start-Process npx -ArgumentList 'ng','serve','--port','4300' -WorkingDirectory (Join-Path $root 'frontend/booking-agent-angular') -WindowStyle Minimized
Write-Host 'Open http://localhost:4300 (give it ~30s to start)'
