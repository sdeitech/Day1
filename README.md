# Clinical Consultation AI Agent (Angular 19)

A 100% frontend-only Angular 19 and TypeScript application that analyzes doctor-patient conversations (via **text input** or **Web Speech API voice input**), classifies every extracted field as **Extracted**, **Inferred**, or **Missing**, computes relative follow-up dates deterministically, validates structured JSON, and requires doctor review before approval.

## Project Structure

```text
src/app/
  components/
    consultation/        # Main workflow, AI config, text/voice switch, sample loader
    voice-input/         # Web Speech API Start/Stop/Clear + editable transcript
    extraction-result/   # Categorized review UI, missing field inputs, doctor approval, JSON output
  models/
    consultation.model.ts
  services/
    ai-extraction.service.ts      # AI provider integration (Mock, OpenAI, Gemini)
    speech-recognition.service.ts # Browser Web Speech API wrapper
    date-inference.service.ts     # Deterministic relative follow-up date calculator
    json-validation.service.ts    # Schema validation, normalization, and summary sync
```

## Security Notice

- **Mock Mode** works completely offline without an API key using dynamic rule-based extraction.
- **Direct browser AI API calls** (OpenAI / Gemini) are included **only for local experimentation with non-sensitive sample data**. Never embed private API keys in frontend source code or send real patient data directly from a browser.

## Running the Application

Ensure Node.js (v18.19+ or v20/v22+) is active on your `PATH`, then install dependencies and start the Angular development server:

```bash
npm install
ng serve
```

Open `http://localhost:4200/` in Google Chrome or Microsoft Edge (recommended for Web Speech API voice input).

## Running Unit Tests

```bash
ng test
```
