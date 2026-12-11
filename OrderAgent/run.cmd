@echo off
REM Starts Order Agent and opens http://localhost:5110 in your browser.
REM First time only: set your Claude API key (see README.md).
cd /d "%~dp0"
dotnet run --project src\OrderAgent.Web --launch-profile OrderAgent
