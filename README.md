# Booking Agent — City Health Clinic & Bloom Flower Shop

A full-stack AI booking chatbot powered by **Python (FastAPI + Groq API)** and **Angular**.

- **City Health Clinic**: Book doctor appointments in plain English (checks real-time doctors & open time slots).
- **Bloom Flower Shop**: Order fresh flower bouquets for delivery (checks real-time catalog & stock).
- **Built-in Guardrails**: Prompt-injection protection, medical emergency triage, no medical advice/diagnosis, domain isolation per service, atomic slot/stock verification, explicit user confirmation before booking, and output sanitization so customers only see plain English chat and clean confirmation cards.

## Quick Start

### 1. Configure Groq API Key
Open `backend/.env` and set your Groq API key:

```env
GROQ_API_KEY=your_actual_groq_api_key
GROQ_MODEL=llama-3.3-70b-versatile
```

### 2. Run the Python Backend (Port 8000)

```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

### 3. Run the Angular Frontend (Port 4200)

```powershell
cd frontend
npm.cmd start
```

Then open **http://localhost:4200** in your browser, click **Clinic Appointment** or **Flowers Orders**, and start chatting!
