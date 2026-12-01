# AccessVision AI (React Frontend + FastAPI Backend)

Real-time multilingual assistive vision companion separated cleanly into:
- **`frontend/`** — React + TypeScript + Vite + Tailwind CSS UI
- **`backend/`** — Python FastAPI + Google GenAI SDK (`/api/*` vision, streaming speech, live PCM failover, translation, and voice Q&A)

---

## Run Locally in VS Code (FastAPI + React)

Open two terminals in VS Code:

### Terminal 1 — Backend (Python FastAPI on port `8000`)
```bash
cd backend
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# macOS/Linux:        source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# Add your real GEMINI_API_KEY inside backend/.env
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

### Terminal 2 — Frontend (React + Vite on port `5173`)
```bash
cd frontend
npm install
npm run dev
```

Open **`http://localhost:5173`** in Chrome or Edge. All `/api/*` requests from React automatically proxy to FastAPI on `http://127.0.0.1:8000`.
