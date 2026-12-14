# syntax=docker/dockerfile:1
FROM mcr.microsoft.com/dotnet/sdk:9.0 AS build
WORKDIR /src
COPY BookingAgent.sln ./
COPY BookingAgent.Domain/*.csproj BookingAgent.Domain/
COPY BookingAgent.Application/*.csproj BookingAgent.Application/
COPY BookingAgent.Infrastructure/*.csproj BookingAgent.Infrastructure/
COPY BookingAgent.API/*.csproj BookingAgent.API/
COPY BookingAgent.Tests/*.csproj BookingAgent.Tests/
RUN dotnet restore BookingAgent.API/BookingAgent.API.csproj
COPY . .
RUN dotnet publish BookingAgent.API/BookingAgent.API.csproj -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:9.0 AS runtime
WORKDIR /app
ENV ASPNETCORE_URLS=http://+:8080 DOTNET_EnableDiagnostics=0
COPY --from=build /app .
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "BookingAgent.API.dll"]
