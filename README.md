# Simple Healthcare Agent

A small command-line health information assistant built with the OpenAI
Agents SDK. It provides general information only; it does not diagnose
conditions or replace a clinician.

## Run it

1. Create and activate a virtual environment:

   ```bash
   python -m venv .venv
   source .venv/bin/activate
   ```

   On Windows PowerShell, activate it with:

   ```powershell
   .venv\Scripts\Activate.ps1
   ```

2. Install the dependency:

   ```bash
   pip install -r requirements.txt
   ```

3. Set your OpenAI API key in the current terminal:

   ```bash
   export OPENAI_API_KEY="your-api-key"
   ```

   In Windows PowerShell:

   ```powershell
   $env:OPENAI_API_KEY = "your-api-key"
   ```

4. Start the chat:

   ```bash
   python healthcare_agent.py
   ```

Type `/quit` to end the session. Conversation context is kept in memory only
while the program is running. Messages are sent to the configured model
provider, so avoid entering identifying or sensitive personal information.
For emergencies, contact local emergency services or go to an emergency
department.
