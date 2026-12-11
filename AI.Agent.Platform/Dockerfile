FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY Directory.Build.props AI.Agent.Platform.sln ./
COPY src/ src/
RUN dotnet restore src/Agent.API/Agent.API.csproj
RUN dotnet publish src/Agent.API/Agent.API.csproj -c Release -o /out --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /out .
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "Agent.API.dll"]
