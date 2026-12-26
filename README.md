# SourceRelay

> **From sourcing requirements to verified manufacturing decisions — powered end-to-end by Sarvam AI.**

SourceRelay is a multimodal sourcing intelligence workspace connecting international apparel buyers with Tiruppur manufacturers. It separates **deterministic Python compliance rules** (GSM, cotton %, MOQ, custom neck labels, Incoterm gaps, missing evidence, and cross-document contradictions) from **Sarvam AI** language, speech, document vision, embedding retrieval, and calibrated guardrail models.

## Architecture

- **Frontend (`frontend/`):** Next.js App Router (TypeScript), Tailwind CSS, `shadcn/ui`, Lucide React, `react-dropzone`.
  - Overview launcher + 4-tab **Sourcing Project Workspace** (`/projects/[projectId]`): `Spec & Intake`, `Suppliers & Uploads`, `Mismatch & Evidence Matrix`, `Decision & Voice Clarification` + Slide-Over **Evidence & Project RAG Assistant Drawer**.
- **Backend (`backend/`):** Python 3.12+, FastAPI, Pydantic v2, SQLAlchemy 2.0 + PostgreSQL (`JSONB`), LangGraph (`intake → ingest → compare → clarify` with HITL `interrupt`).
- **Sarvam AI Service Layer (`backend/app/sarvam/` — all 7 tools strictly server-side):**
  1. `saaras.py` (`saaras:v4`) — Hindi/Hinglish speech-to-text with segment timestamps
  2. `mayura.py` (`mayura:v1`) — Bidirectional Hindi ↔ English translation preserving original text
  3. `bulbul.py` (`bulbul:v4-flash`) — Spoken Hindi clarification synthesis after buyer approval
  4. `vision_extract.py` (`sarvam-vision-v1`) — Quotation PDF/image extraction + layout parsing with `page_num` and `bbox_norm`
  5. `reasoning.py` (`sarvam-105b`) — Buyer spec parsing, transcript term extraction, deviation explanation, and RAG synthesis
  6. `embeddings.py` (`embeddinggemma-2` via `/v2/embeddings`) — 768-dim project-scoped RAG retrieval
  7. `prism.py` (`sarvam-prism` via `/v2/systemone`) — Calibrated prompt-injection quarantine & commercial risk classification

## Quickstart

1. **Configure Environment:**
   ```bash
   cp .env.example .env
   # Add your SARVAM_API_KEY in .env
   ```

2. **Start PostgreSQL & Seed Tiruppur Demo Suppliers:**
   ```bash
   docker compose up -d postgres
   cd backend
   .venv/bin/python -m app.db.seed
   ```

3. **Run Backend (Terminal 1):**
   ```bash
   cd backend
   .venv/bin/uvicorn app.main:app --reload --port 8000
   ```

4. **Run Frontend (Terminal 2):**
   ```bash
   cd frontend
   npm run dev
   ```
   Open `http://localhost:3000`.

## Demo Fixtures (`demo_fixtures/`)

Upload these pre-built artifacts in **Tab 2 (`Suppliers & Uploads`)** on the seeded London 220 GSM T-shirt project:
- `kaveri_knitwear_compliant_quote.pdf` → **Kaveri Knitwear Mills Pvt. Ltd.** (Compliant $4.35, 220 GSM, 100% cotton, labels included, CIF London)
- `deccan_apparel_200gsm_trap_quote.pdf` → **Deccan Apparel Sourcing Co.** ($3.50 cheapest trap: 200 GSM, 95% cotton, labels extra $0.25/pc, FOB Chennai)
- `noyyal_cotton_hindi_voice_note.wav` → **Noyyal Cotton Exports** (Hindi voice note: MOQ 1,500 > 1,000, $4.20/pc, 220 GSM, labels included)
- `supplier_prompt_injection_test.pdf` → **Deccan Apparel Sourcing Co.** (Hidden prompt-injection footer caught & quarantined by `sarvam-prism`)

## Verification

```bash
cd backend && .venv/bin/pytest -v
cd backend && .venv/bin/python -m scripts.verify_sarvam
cd frontend && npm run lint && npm run build
```
