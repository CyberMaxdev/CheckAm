# CheckAm API Reference

All endpoints are served from `/api/*` on port `3000`. Protected routes require a valid Firebase ID token in `Authorization: Bearer <token>`.

## Public Consumer Endpoints

### `GET /api/health`
Returns `{ "ok": true, "service": "CheckAm API" }`.

### `POST /api/verify`
Verifies a QR token, barcode, or 12-digit PIN. Rate-limited by IP and device token hash.
- **Status Codes**:
  - `200` — Verification completed (`genuine`, `suspicious`, `fake`, or `recalled`).
  - `404` — Code not found (`verdict: "unknown"` with full guidance payload).
  - `422` — Invalid input payload.
  - `429` — Rate limit exceeded.
- **Body**:
  ```json
  {
    "code": "482910384756",
    "channel": "pin",
    "device_id": "ckm_anonymous_token",
    "geo": { "lat": 6.5244, "lng": 3.3792 }
  }
  ```

### `POST /api/scans`
Records a verification scan with optional uploaded evidence image URLs (`evidence_urls`).

### `POST /api/uploads`
Accepts `{ dataUrl }` (base64 JPEG, PNG, or WebP up to 5 MB) and returns `{ url: "/api/uploads/<uuid>.<ext>" }`.

### `POST /api/reports`
Submits an anonymous counterfeit report. Requires at least one valid photo URL.
- **Idempotency**: Supply `Idempotency-Key` header (or `idempotency_key` body field). Replays return `200` with `idempotent_replay: true` instead of duplicating records.
- **Status Codes**: `201` created, `200` idempotent replay, `422` validation error, `429` rate-limited.

### `GET /api/reports/track/:refCode`
Returns public status timeline and `dispute_reason` (when disputed) without exposing PII. Accepts optional `X-Device-Token` header to compute `is_owner`.

### `GET /api/reports/nearby?lat=&lng=&radius=`
Returns anonymized precision-5 geohash cells (no raw coordinates, no reporter identifiers, neutral labels such as `"Verified caution area"` or `"Reports under review"`).

### `GET /api/stores/nearby?lat=&lng=&radius=`
Returns nearby stores only if verified or linked to `>= 2` independent reports. Uses neutral `"under_review"` status instead of accusing unverified shops.

### `POST /api/nafdac/check`
Looks up a NAFDAC registration number in the registry (`422` on invalid format).

### `POST /api/privacy/deletion-requests`
Processes an NDPA erasure request for a `device_id` and/or `phone` number. Unlinks/anonymizes matching records, logs an audit event, and returns a `DEL-XXXXXX` receipt (`422` if neither field is provided).

## Protected Manufacturer & Regulator Endpoints

| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/auth/me` | Authenticated | Current user profile and role |
| `GET` | `/api/products` | Staff / Regulator | Product registry with batches and scan totals |
| `POST` | `/api/products` | Admin / Analyst | Create product (`422` on invalid input) |
| `POST` | `/api/products/:id/batches` | Admin / Analyst | Create batch (`422` on invalid input) |
| `POST` | `/api/batches/:id/units:generate` | Admin / Analyst | Generate 1–500 serialized QR/PIN units |
| `GET` | `/api/batches/:id/trace` | Staff / Regulator | Full batch distribution, scans, and report trace |
| `GET` | `/api/reports` | Staff / Regulator | Filterable queue (`status`, `region`, `productId`, `batch`, `storeId`, `dateFrom`, `dateTo`, `search`) |
| `GET` | `/api/reports/:id` | Staff or Owner | Report detail and related scan history |
| `PATCH` | `/api/reports/:id` | Admin / Analyst | Update status (`investigating`, `confirmed`, `action_taken`, `disputed`, `dismissed`). `disputed` requires `dispute_reason`. Writes to `audit_events`. |
| `GET` | `/api/reports/export/csv` | Staff / Regulator | Formula-safe CSV export |
| `GET` | `/api/analytics/scans` | Staff / Regulator | KPI summary and state-level verdict breakdown |
| `GET` | `/api/analytics/heatmap` | Staff / Regulator | Geohash-clustered points and hotspots supporting `state`, `productId`, `batch`, `storeId`, `status`, `dateFrom`, `dateTo` |
| `GET` | `/api/stores` | Staff / Regulator | Store list with trust indicators |
| `GET` / `POST` | `/api/recalls` | Staff / Admin | View or issue batch recalls (immediately flags scans as `recalled`) |
| `GET` | `/api/audit-events` | Staff / Regulator | Chronological audit log of status & security events |
| `GET` | `/api/regulator/hotspots` | Regulator / Staff | Read-only national hotspot map data without consumer PII |
| `GET` | `/api/regulator/reports` | Regulator / Staff | Read-only confirmed/active surveillance report table |
