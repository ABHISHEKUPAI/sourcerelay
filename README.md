# SourceRelay

**Every requirement checked. Every supplier claim traced to evidence. Every language understood.**

SourceRelay is an **AI Co-Pilot and Multilingual Verification Workbench** built on top of existing sourcing channels (**IndiaMART, Alibaba, Global Sources, Indian trade expos, WhatsApp, and email**). Instead of acting as another supplier directory or requiring factory onboarding, SourceRelay handles the verification, comparison, and cross-language alignment workflow *after* an international buyer finds Indian manufacturers.

Built for the **Sarvam AI Year-End Hackathon 2026** (Track: **Resolution 03 — Save More Money**).

### Live Links
- **Live Web App:** https://sourcerelay-beryl.vercel.app
- **Demo Video:** https://youtu.be/0oTlPKEqKns
- **API Health Check:** https://sourcerelay-backend.vercel.app/health
- **GitHub Repo:** https://github.com/ABHISHEKUPAI/sourcerelay

---

## Why SourceRelay Matters

- **US$ 441.5B** in Indian merchandise exports (part of a record **US$ 862.8B** total exports in FY 2025–26, *PIB / Ministry of Commerce & Industry*).
- **48.58%** of India's exports come from **9.16 crore registered MSMEs** (*Economic Survey 2025–26 & PIB Aug 2026*).
- Yet only **~10.6%** of India's population speaks English (*Census of India*).

When small global brands buy directly from Indian factories in Tiruppur, Surat, Ludhiana, or Pune, they receive inconsistent PDFs and regional voice notes—often paying **20–30% extra to middlemen** or falling for "cheaper" quotes hiding extra fees, missing freight, or downgraded specs. SourceRelay bridges that gap so buyers save money and Indian MSMEs win direct global orders in their own mother tongue.

---

## Key Features

### 1. Companion Tool & Ecosystem Hub (`/`, `/ecosystem`)
- Interactive landing workbench previewing **Verify Quote**, **Voice Bridge**, and **Prompt-Injection Guardrail**.
- **Clusters & Expos Hub:** Reference guide to Indian manufacturing hubs & export promotion councils (`AEPC`, `SRTEPC`, `EEPC`, `EPCH`, `FIEO`) plus **24-hour cached live Indian trade expos** (*Bharat Tex*, *IHGF Delhi Fair*, *PackPlus*, *ENGIMACH*, *FIEO Meets*).

### 2. Multimodal, Category-Agnostic Specs (`Tab 1 — Product Spec`)
- Accepts buyer briefs via **text, PDF/image, or live in-browser voice recording** (`MediaRecorder` → `saaras:v4` + `mayura:v1`).
- Structures requirements into **universal order details** + **dynamic `technical_specs[]`** (works across Apparel, Packaging, CNC Parts, Leather, Handicrafts).
- Explicitly flags unspecified fields as **`missing`**—never guessed—and versions every edit (`v1 → v2`), marking older quotes stale.

### 3. Bring Your Own Supplier, Voice Ingestion & Security (`Tab 2 — Discover & Upload`)
- **Import Supplier:** Paste an IndiaMART / Alibaba / Global Sources URL (with Indian 15-char GSTIN checksum validation) or **scan a trade-expo business card** (`sarvam-vision-v1`).
- **Live Indian Supplier Discovery:** Token-efficient snippet search (Tavily / DuckDuckGo fallback) + single batched `sarvam-105b` call cached per project.
- **Multimodal Quote & Certificate Uploads:** PDF/image quotes, regional voice notes, revised quotes (with diff tracking), and compliance certificates (`ISO`, `GOTS`, `OEKO-TEX`, `IEC`, `GST`).
- **Prompt-Injection Defense (`sarvam-prism`):** Screens every untrusted document/transcript *before* extraction or RAG indexing and quarantines hidden injection attempts.
- **8-Dimension Honest Trust Profile:** Distinguishes `VERIFIED`, `DOCUMENT PROVIDED`, `SELF-DECLARED`, `NOT PROVIDED`, `EXPIRED / NEEDS REVIEW`, and `DEMO DATA`—flagging expired certificates (`CERT_EXPIRED`) and mismatched entity names (`CERT_ENTITY_MISMATCH`).

### 4. Evidence-First Comparison & Landed Cost (`Tab 3 — Review & Compare`)
- **100% Deterministic Python Compliance Engine** (`compliance.py`): compares every supplier across commercial terms and dynamic `technical_specs[]` with strict 3-state semantics (`COMPLIANT`, `INSUFFICIENT DATA`, `NON-COMPLIANT`) plus `CONTRADICTION DETECTED` and `STALE AGAINST CURRENT SPEC`.
- **Visual PDF Evidence Drawer:** Clicking any cell reveals the exact PDF page with `bbox_norm` bounding-box highlights (`pdfjs-dist`), or plays the original regional voice clip with transcript + translation.
- **Transparent Landed-Cost Estimator** (`landed_cost.py`): 8-line EXW/FOB/CIF/DDP breakdown that never double-counts freight and honestly reports *"Cannot calculate reliably yet"* when freight or Incoterms are missing.
- **Project-Scoped RAG Q&A:** Grounded answers using `embeddinggemma-2` (768-dim vectors, safe-only chunks, cosine similarity threshold `>= 0.35`) + `sarvam-105b`.

### 5. Two-Way Mother-Tongue Voice Bridge & Export Handoff (`Tab 4 — Speak & Decide`)
- Ranks suppliers by fewest critical blockers and explicitly displays **`"No Supplier Meets All Requirements Yet"`** instead of forcing a fake winner.
- **One-Click Issue Pills:** Drafts evidence-cited clarifications, pauses durably in PostgreSQL for **human-in-the-loop approval**, translates into the factory's native language (`hi-IN`, `ta-IN`, `gu-IN`, `ml-IN`, `en-IN`), and synthesizes natural speech (`bulbul:v4-flash`)—so factories never need English.
- **`DRAFT — FOR REVIEW` PO PDF & Export Handoff Checklist:** Runs a Pre-Draft Safety Check, prints `[PENDING CONFIRMATION]` for missing terms (never inventing HS codes or bank details), and summarizes readiness for 3rd-party inspection (`SGS · Intertek · QIMA`) and freight forwarders.

---

## All 7 Sarvam AI Integrations

| Model | Role in SourceRelay | Backend Module |
| :--- | :--- | :--- |
| **`saaras:v4`** | Code-mixed STT (`hi-IN`, `ta-IN`, `gu-IN`, `ml-IN`, `en-IN`) with timestamps & dynamic keyterms | `backend/app/sarvam/saaras.py` |
| **`mayura:v1`** | Bidirectional translation preserving original regional messages | `backend/app/sarvam/mayura.py` |
| **`bulbul:v4-flash`** | Natural regional TTS voice synthesis for buyer-approved clarifications | `backend/app/sarvam/bulbul.py` |
| **`sarvam-vision-v1`** | Document AI extraction for PDF/image quotes, certificates, and expo business cards (with `bbox_norm`) | `backend/app/sarvam/vision_extract.py` |
| **`sarvam-105b`** | Spec parsing, deviation explanations, cited clarification drafts, RAG synthesis & batched discovery | `backend/app/sarvam/reasoning.py` |
| **`embeddinggemma-2`** | 768-dim embeddings via Token Factory for grounded project-scoped Q&A | `backend/app/sarvam/embeddings.py` |
| **`sarvam-prism`** | Fast calibrated prompt-injection guardrail (`/v2/systemone`) screening untrusted uploads | `backend/app/sarvam/prism.py` |

---

## Architecture & Tech Stack

- **Frontend (`frontend/`):** Next.js (App Router, TypeScript), Tailwind CSS, `shadcn/ui`, `Bricolage Grotesque` + `Spline Sans Mono`, `pdfjs-dist`, Lucide React. Holds **zero** AI keys and runs **zero** compliance math.
- **Backend (`backend/`):** FastAPI, Pydantic v2, SQLAlchemy + PostgreSQL (`JSONB`), LangGraph (4-node `intake → ingest → compare → clarify` workflow with durable HITL approval), `reportlab`.
- **Database & Deployment:** Neon PostgreSQL (`ap-southeast-1`) + Vercel (separate `frontend` and `backend` deployments).

---

## 1-Click Demo Scenario (Tiruppur Apparel)

Click **`Launch Demo Workspace →`** → **`Reset / Replay Demo`** to test 3 clearly labeled demonstration suppliers:
1. **Deccan Apparel Sourcing Co. (Trading Co.)** — Cheaper `$3.50` FOB trap: drops `220 GSM → 200 GSM`, `100% → 95% cotton`, hides `+$0.25/pc` custom labels, has an expired/mismatched OEKO-TEX preset, and includes a poisoned PDF quarantined by `sarvam-prism`.
2. **Kaveri Knitwear Mills Pvt. Ltd. (Direct Mill)** — Passes all fabric specs (`220 GSM`, `100% combed cotton`, `$4.35/pc`), honestly flagged **`INSUFFICIENT DATA`** because freight & Incoterm are unconfirmed.
3. **Noyyal Cotton Exports (Direct Mill)** — PDF quotes **MOQ 1,000 (CIF London)** while Hindi voice note quotes **MOQ 1,500**, triggering a deterministic **`CONTRADICTION DETECTED`**.

---

## Local Setup

```bash
# Backend
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # add SARVAM_API_KEY and DATABASE_URL
uvicorn app.main:app --reload --port 8000

# Frontend
cd ../frontend
npm install
echo "NEXT_PUBLIC_API_BASE_URL=http://localhost:8000" > .env.local
npm run dev
```

Run pure local unit tests (0 live API calls):
```bash
cd backend && pytest
```

---

## Honest Boundaries & Limitations
- Demo suppliers, certificates, and illustrative freight/FX assumptions are clearly labeled as **`DEMO DATA`** / **`DEMO / ILLUSTRATIVE`**.
- AI extraction is not independent legal/physical verification—physical audits require third-party agencies (`SGS`, `Intertek`, `QIMA`), and all Draft POs are watermarked **`DRAFT — FOR REVIEW`**.

---

by **Abhishek U Pai**  (`@SarvamAI` `@SarvamForDevs` `)