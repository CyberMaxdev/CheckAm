# CheckAm — Product Authenticity Checker & Counterfeit Intelligence Platform

**Check Am Before You Buy Am.** CheckAm is a mobile-first, no-signup consumer PWA paired with manufacturer and regulator dashboards for verifying serialized products, reporting suspected counterfeits in under 30 seconds, and tracing geospatial batch clusters across Nigeria.

## Features
- **No-signup consumer PWA**: Instant verification by QR code, barcode, image upload, or 12-digit scratch-off PIN. Anonymous device token stored in `localStorage`.
- **Offline-first**: Caches the last 20 verification results and queues offline scans for automatic sync on reconnect.
- **English & Nigerian Pidgin**: Translation architecture structured for adding Yoruba, Hausa, and Igbo.
- **3-tap counterfeit reporting**: Requires 1–3 clear photos (client-side blur/brightness checks), supports `Idempotency-Key` deduplication, store picker / map pin drop, and anonymous report ID tracking.
- **Privacy & NDPA compliance**: Precision-5 geohash cell clustering, one-way SHA-256 hashing for codes/PINs/phones/IPs with constant-time `timingSafeEqual` comparisons, dedicated Privacy Policy view, and live Data Deletion Request flow.
- **Geospatial maps**: Leaflet + OpenStreetMap with `leaflet.markercluster` clustering and `leaflet.heat` density heatmaps.
- **Manufacturer & Regulator portals**: Google Sign-In protected dashboards with product/batch/store/date/status filters, report dispute workflow with required reasons, full audit log, recall alerts, and CSV export.

## Stack
- **Frontend**: React 19, Vite, Tailwind CSS v4 (light + dark mode), `vite-plugin-pwa`, Leaflet, Recharts (lazy-loaded)
- **Backend**: Express + TypeScript (`server.ts` on port `3000`)
- **Database**: Cloud SQL PostgreSQL with Drizzle ORM (`src/db/schema.ts`)
- **Auth**: Firebase Authentication (Google Sign-In) with server-side Admin SDK verification

## Environment Variables
See `.env.example`:
- `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME` — Cloud SQL PostgreSQL connection credentials
- `CKAM_HASH_SALT` — Server-side CSPRNG salt for SHA-256 code/phone/IP hashing (re-run the seed script after changing it)
- `GEMINI_API_KEY`, `APP_URL` — Platform runtime variables

## Setup, Seed & Run
```bash
# Install dependencies
npm install

# Push Drizzle schema to PostgreSQL
npx drizzle-kit push --config src/db/drizzle.config.ts

# Seed demo data (2+ manufacturer orgs, 5 products, 10 batches, 1,000 units,
# 50 stores across Lagos/Kano/Port Harcourt, 200 scans, 30 reports, 3 recalls)
npx tsx src/db/seed.ts

# Run development server (Express + Vite middlewares on port 3000)
npm run dev

# Build and start production server
npm run build
NODE_ENV=production npm start
```

## Sample Verification Codes
| Verdict | Code | Product |
| --- | --- | --- |
| Genuine | `482910384756` | Malarastat 20/120mg (PIN) |
| Genuine | `CKM-WCD-2026-1020` | Premium Milk Powder 400g (QR) |
| Genuine | `314159265358` | Botanical Shea Body Lotion 500ml (PIN) |
| Suspicious | `984351726190` | Repeat-scanned unit |
| Fake | `111122223333` | Cloned / voided unit |
| Recalled | `770011229944` | Batch `MLR-2025-11X` |
| Unknown | `000099998888` | Unregistered code (HTTP `404`) |

## Testing
```bash
# Unit & live API integration tests (requires server running on port 3000)
npm test

# End-to-end Playwright suite (360px mobile & desktop)
npx playwright test
```

## Documentation
- [API Reference](./docs/API.md)
- [Architecture & Geospatial Design](./docs/ARCHITECTURE.md)
