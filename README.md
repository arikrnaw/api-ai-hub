# api-ai-hub

Centralized **Multi-Provider AI Gateway** (Gemini, OpenAI, Groq, DeepSeek, Custom OpenAI-compatible) & **WhatsApp WAHA Router Hub** untuk banyak project dalam 1 VPS (`infra_net`).

## Fitur Utama
- **AI Gateway (`/api/v1/ai/*`)**:
  - `POST /chat` — text, multimodal vision, & native tool/function calling
  - `POST /json` — structured JSON output (OCR struk, evaluasi analitik, ekstraksi data)
  - `POST /transcribe` — Voice Note audio → teks (Gemini Audio / OpenAI Whisper / Groq Whisper)
  - Auto-fallback antar provider berdasarkan prioritas + dukungan BYOK per-request + pencatatan token & latency.
- **WAHA Hub (`/api/v1/wa/*`)**:
  - `POST /send` — kirim pesan WA terpusat (auto-normalisasi `08xxx` → `628xxx@c.us` & anti-echo guard)
  - `GET /sessions` — cek kesehatan sesi WAHA
  - `POST /webhook/:instanceCode` — terima webhook WAHA, selesaikan `@lid`, unduh media/VN (opsional auto-transkrip), lalu teruskan ke app sesuai `wa_routing_rules` (`group`, `phone`, `prefix`, `all`).
- **Admin Control Plane API (`/api/v1/admin/*`)**:
  - Dikelola dari `ui-saas` menggunakan header `X-Hub-Admin-Key`.

## Quick Start VPS (Docker)
```bash
# 1. Buat database ai_hub di vps-postgres
docker exec vps-postgres psql -U postgres -c "CREATE DATABASE ai_hub;"

# 2. Siapkan .env lalu jalankan
cp .env.example .env
docker compose up -d --build
docker compose exec -T api npm run migrate
```
