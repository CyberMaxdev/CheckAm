# CheckAm Architecture Note

## 1. Security & Hashing Model
- **Zero-PII Consumer Experience**: Consumers never register. A random anonymous token (`ckm_...`) is generated client-side and hashed server-side with SHA-256 before persistence.
- **No Raw Secrets in DB**: Serialized QR tokens, 12-digit scratch-off PINs, optional follow-up phone numbers, and client IP addresses are normalized and hashed with SHA-256 (salted via server-side `CKAM_HASH_SALT`). Comparisons use `crypto.timingSafeEqual` (`safeHashEquals`) to prevent timing side channels.
- **Multi-Dimension Rate Limiting**: Verification and reporting endpoints enforce sliding-window limits keyed by hashed IP address, device token hash, and optional phone number hash (`HTTP 429`).
- **Idempotency**: Report submissions accept an `Idempotency-Key` header (persisted with a unique index on `counterfeit_reports.idempotency_key`) so poor-network retries on low-end Android phones never create duplicate cases.
- **Auditability**: Every product, batch, unit generation, recall, NDPA erasure request, and report status transition (including manufacturer `disputed` reasons) inserts an immutable record in `audit_events`.

## 2. Rules-Based Risk Engine (`src/lib/risk-engine.ts`)
Each verification runs through a deterministic 0–100 scoring model returning both a machine verdict (`genuine`, `suspicious`, `fake`, `unknown`, `recalled`) and plain-language English & Nigerian Pidgin explanations:
- **Hard overrides**: Missing unit → `unknown` (0). Active recall → `recalled` (<50).
- **Positive trust signals**: Valid DB match & signature (+40), active product (+15), active batch (+10), inside expected Nigerian distribution states (+10), first-ever scan (+15), normal device/IP velocity (+5), packaging vision score above threshold (+5).
- **Risk deductions**: Repeated scans (`>= 3` → −10, `>= 6` → −20), impossible 24-hour geographic jumps >180 km (−25), nearby confirmed counterfeit cluster within 5 km (−15), voided/expired unit penalties.
- **Thresholds**: `>= 80` Genuine, `50–79` Suspicious, `< 50` Fake.

## 3. Geospatial Design & Privacy
- **Geohash Cell Clustering**: Coordinates submitted with scans and reports are encoded into precision-5 geohash cells (~4.9 km × 4.9 km). Both `/api/reports/nearby` and `/api/analytics/heatmap` return cell centers (`decodeGeohashCenter`) so exact consumer home or street coordinates are never exposed.
- **Fair Store Policy**: Public `/api/stores/nearby` suppresses unverified single-report shops and returns only verified stores or stores with `>= 2` independent reports, replacing accusatory labels with neutral `"under_review"` status.
- **Rendering Performance**: Leaflet, `leaflet.markercluster`, `leaflet.heat`, and Recharts are code-split via `React.lazy` + `Suspense` with skeleton fallbacks so the initial consumer scanner stays fast on slow 3G networks.
