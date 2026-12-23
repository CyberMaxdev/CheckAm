import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { and, desc, eq, gte, ilike, inArray, lte, or, sql } from 'drizzle-orm';
import { createServer as createViteServer } from 'vite';
import { db } from './src/db/index.ts';
import {
  auditEvents,
  batchDistribution,
  batches,
  counterfeitReports,
  dataDeletionRequests,
  organizations,
  productUnits,
  products,
  recalls,
  reportLocations,
  riskAssessments,
  scanEvidence,
  scans,
  stores,
} from './src/db/schema.ts';
import {
  decodeGeohashCenter,
  encodeGeohash,
  generateReferenceCode,
  generateUnitCodes,
  hashCode,
  haversineKm,
  normalizeCode,
  resolveNigerianLocation,
  safeHashEquals,
  sha256,
} from './src/lib/crypto.ts';
import { evaluateProductRisk } from './src/lib/risk-engine.ts';
import {
  createBatchSchema,
  createProductSchema,
  createRecallSchema,
  createReportSchema,
  createStoreSchema,
  deletionRequestSchema,
  generateUnitsSchema,
  nafdacCheckSchema,
  scanWithEvidenceSchema,
  updateReportStatusSchema,
  verifySchema,
} from './src/lib/validators.ts';
import { requireAuth, requireRoles, type AuthRequest } from './src/middleware/auth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPLOADS_DIR = path.resolve(__dirname, 'uploads');

if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '10mb' }));

// Clean security headers (avoid X-Frame-Options so AI Studio iframe preview works seamlessly)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Sliding-window rate limiter by IP, device hash, and optional phone hash
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkBucket(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= maxRequests) {
    return false;
  }
  bucket.count++;
  return true;
}

function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ipKey = `ip:${req.path}:${sha256(req.ip ?? 'unknown')}`;
    const rawDevice =
      (typeof req.body?.device_id === 'string' && req.body.device_id) ||
      (typeof req.headers['x-device-token'] === 'string' && req.headers['x-device-token']) ||
      '';
    const rawPhone = typeof req.body?.follow_up_phone === 'string' ? req.body.follow_up_phone : '';

    if (!checkBucket(ipKey, maxRequests, windowMs)) {
      res.status(429).json({ error: 'Too many requests from this network. Please wait a minute and try again.' });
      return;
    }
    if (rawDevice && !checkBucket(`dev:${req.path}:${sha256(rawDevice)}`, maxRequests, windowMs)) {
      res.status(429).json({ error: 'Too many checks from this device. Please pause briefly.' });
      return;
    }
    if (rawPhone.trim().length >= 7 && !checkBucket(`ph:${req.path}:${sha256(rawPhone)}`, Math.max(5, Math.floor(maxRequests / 2)), windowMs)) {
      res.status(429).json({ error: 'Too many submissions linked to this phone number.' });
      return;
    }
    next();
  };
}

// Cleanup stale buckets periodically
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of rateBuckets.entries()) {
    if (now > v.resetAt) rateBuckets.delete(k);
  }
}, 60_000).unref();

function isValidUuid(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

function escapeCsvCell(val: unknown): string {
  let str = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function safeImageUrl(url: string): boolean {
  if (!url) return false;
  return (
    url.startsWith('/api/uploads/') ||
    url.startsWith('/src/assets/images/') ||
    url.startsWith('/assets/')
  );
}

// Shared verification helper
async function performVerification(params: {
  code: string;
  channel: string;
  geo?: { lat: number; lng: number } | null;
  deviceId: string;
  ip: string;
  visionScore?: number;
}) {
  const startedAt = Date.now();
  const normalized = normalizeCode(params.code);
  const hashed = hashCode(normalized);
  const deviceHash = sha256(params.deviceId);
  const ipHash = sha256(params.ip);
  const loc = resolveNigerianLocation(params.geo?.lat, params.geo?.lng);

  // Look up product unit by QR token hash OR 12-digit PIN hash OR exact serial
  const unitRows = await db
    .select({
      unit: productUnits,
      batch: batches,
      product: products,
    })
    .from(productUnits)
    .innerJoin(batches, eq(productUnits.batchId, batches.id))
    .innerJoin(products, eq(batches.productId, products.id))
    .where(
      or(
        eq(productUnits.qrTokenHash, hashed),
        eq(productUnits.pinHash, hashed),
        eq(productUnits.serial, normalized),
      ),
    )
    .limit(1);

  const match = unitRows[0];

  let scannedDistantWithin24h = false;
  let knownFakeClusterNearby = false;
  let insideExpectedRegion = true;
  let isFirstScan = true;
  let batchRecalled = false;
  let batchExpired = false;
  let deviceAndIpNormal = true;

  // Check nearby fake/confirmed reports within 5km
  if (params.geo?.lat != null && params.geo?.lng != null) {
    const recentConfirmed = await db
      .select({ lat: counterfeitReports.lat, lng: counterfeitReports.lng })
      .from(counterfeitReports)
      .where(eq(counterfeitReports.status, 'confirmed'))
      .limit(100);
    knownFakeClusterNearby = recentConfirmed.some(
      (r) =>
        r.lat != null &&
        r.lng != null &&
        haversineKm(params.geo!.lat, params.geo!.lng, r.lat, r.lng) <= 5,
    );
  }

  // Check recent burst from same device hash (> 25 scans in 10 mins)
  const tenMinsAgo = new Date(Date.now() - 10 * 60 * 1000);
  const [{ recentDeviceCount }] = await db
    .select({ recentDeviceCount: sql<number>`count(*)::int` })
    .from(scans)
    .where(and(eq(scans.deviceHash, deviceHash), gte(scans.scannedAt, tenMinsAgo)));
  if (recentDeviceCount > 25) {
    deviceAndIpNormal = false;
  }

  if (match) {
    const meta = (match.batch.metadata ?? {}) as { expectedRegions?: string[] };
    const expectedRegions = Array.isArray(meta.expectedRegions) ? meta.expectedRegions : [];
    if (expectedRegions.length > 0 && loc.state !== 'Unknown') {
      insideExpectedRegion = expectedRegions.includes(loc.state);
    }

    isFirstScan = match.unit.scanCount === 0;
    batchRecalled = match.batch.status === 'recalled' || match.unit.status === 'recalled';
    const today = new Date().toISOString().slice(0, 10);
    batchExpired = match.batch.status === 'expired' || match.batch.expiresOn < today;

    // Also check active recall rows
    if (!batchRecalled) {
      const [activeRecall] = await db
        .select({ id: recalls.id })
        .from(recalls)
        .where(and(eq(recalls.batchId, match.batch.id), eq(recalls.status, 'active')))
        .limit(1);
      if (activeRecall) batchRecalled = true;
    }

    // Check distant-region velocity within last 24h
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentUnitScans = await db
      .select({ lat: scans.lat, lng: scans.lng, region: scans.region })
      .from(scans)
      .where(and(eq(scans.unitId, match.unit.id), gte(scans.scannedAt, oneDayAgo)))
      .limit(20);

    if (params.geo?.lat != null && params.geo?.lng != null) {
      scannedDistantWithin24h = recentUnitScans.some(
        (s) =>
          s.lat != null &&
          s.lng != null &&
          haversineKm(params.geo!.lat, params.geo!.lng, s.lat, s.lng) > 180,
      );
    } else if (recentUnitScans.length > 0) {
      const distinctRegions = new Set(recentUnitScans.map((s) => s.region).filter(Boolean));
      scannedDistantWithin24h = distinctRegions.size >= 2;
    }
  }

  const visionAboveThreshold = (params.visionScore ?? 0) >= 0.72;
  const risk = evaluateProductRisk({
    unitFound: Boolean(match),
    signatureValid: Boolean(match),
    productActive: match ? match.product.status === 'active' : false,
    batchActive: match ? match.batch.status === 'active' : false,
    batchRecalled,
    batchExpired,
    unitVoided: match ? match.unit.status === 'voided' : false,
    insideExpectedRegion,
    isFirstScan,
    deviceAndIpNormal,
    visionMatchAboveThreshold: visionAboveThreshold,
    scanCount: match ? match.unit.scanCount + 1 : 0,
    scannedDistantRegionsWithin24h: scannedDistantWithin24h,
    knownFakeClusterNearby,
  });

  const latencyMs = Math.max(1, Date.now() - startedAt);

  const scanGeohash =
    params.geo?.lat != null && params.geo?.lng != null
      ? encodeGeohash(params.geo.lat, params.geo.lng, 5)
      : null;

  // Persist scan (hashes only — never raw device/IP/PIN)
  const [insertedScan] = await db
    .insert(scans)
    .values({
      unitId: match?.unit.id ?? null,
      channel: params.channel,
      lat: params.geo?.lat ?? null,
      lng: params.geo?.lng ?? null,
      geohash: scanGeohash,
      region: loc.state,
      lga: loc.lga,
      deviceHash,
      ipHash,
      result: risk.verdict,
      riskScore: risk.score,
      riskReasons: risk.signals.filter((s) => !s.passed || s.delta < 0).map((s) => s.label),
      latencyMs,
    })
    .returning();

  // Persist detailed risk assessment (manufacturer/audit only)
  await db.insert(riskAssessments).values({
    scanId: insertedScan.id,
    score: risk.score,
    verdict: risk.verdict,
    modelVersion: risk.modelVersion,
    signals: risk.signals,
  });

  // Update unit scan counter
  if (match) {
    await db
      .update(productUnits)
      .set({
        scanCount: sql`${productUnits.scanCount} + 1`,
        ...(match.unit.firstScanAt == null
          ? {
              firstScanAt: new Date(),
              firstScanLat: params.geo?.lat ?? null,
              firstScanLng: params.geo?.lng ?? null,
              firstScanRegion: loc.state,
            }
          : {}),
      })
      .where(eq(productUnits.id, match.unit.id));
  }

  return {
    scan_id: insertedScan.id,
    code: normalized,
    verdict: risk.verdict,
    confidence: risk.confidence,
    explanation: risk.consumerReason,
    explanation_pidgin: risk.consumerReasonPidgin,
    next_action: risk.nextAction,
    next_action_pidgin: risk.nextActionPidgin,
    actions:
      risk.verdict === 'genuine'
        ? ['scan_again', 'report_issue']
        : ['report_this_product', 'scan_again'],
    product: match
      ? {
          id: match.product.id,
          name: match.product.name,
          brand: match.product.brand,
          category: match.product.category,
          nafdac_number: match.product.nafdacNumber,
          image_url: match.product.imageUrl,
          batch_number: match.batch.batchNumber,
          expires_on: match.batch.expiresOn,
          unit_id: match.unit.id,
        }
      : null,
    checked_at: insertedScan.scannedAt.toISOString(),
  };
}

// =======================
// PUBLIC CONSUMER ROUTES
// =======================

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'CheckAm API' });
});

app.get('/api/sample-codes', async (_req, res) => {
  res.json({
    samples: [
      { label: 'Genuine Antimalarial', code: '482910384756', type: 'pin', expected: 'genuine' },
      { label: 'Genuine Milk Powder', code: 'CKM-WCD-2026-1020', type: 'qr', expected: 'genuine' },
      { label: 'Suspicious (Repeat Scan)', code: '984351726190', type: 'pin', expected: 'suspicious' },
      { label: 'Fake (Cloned & Voided)', code: '111122223333', type: 'pin', expected: 'fake' },
      { label: 'Recalled Batch', code: '770011229944', type: 'pin', expected: 'recalled' },
      { label: 'Unknown Code', code: '000099998888', type: 'pin', expected: 'unknown' },
    ],
  });
});

app.post('/api/verify', rateLimit(60, 60_000), async (req, res) => {
  try {
    const parsed = verifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ error: parsed.error.issues[0]?.message ?? 'Invalid verification input.' });
      return;
    }
    const result = await performVerification({
      code: parsed.data.code,
      channel: parsed.data.channel,
      geo: parsed.data.geo ?? null,
      deviceId: parsed.data.device_id,
      ip: req.ip ?? '0.0.0.0',
      visionScore: parsed.data.visionScore,
    });
    // Contract: 200 for completed check, 404 for unknown code
    const statusCode = result.verdict === 'unknown' ? 404 : 200;
    res.status(statusCode).json(result);
  } catch (error) {
    console.error('Verification failed:', error);
    res.status(500).json({ error: 'Unable to verify this code right now. Please try again.' });
  }
});

app.post('/api/scans', rateLimit(30, 60_000), async (req, res) => {
  try {
    const parsed = scanWithEvidenceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ error: parsed.error.issues[0]?.message ?? 'Invalid scan request.' });
      return;
    }
    const validEvidence = parsed.data.evidence_urls.filter((e) => safeImageUrl(e.image_url));
    const bestVisionScore = validEvidence.reduce((acc, item) => Math.max(acc, item.vision_score ?? 0.78), 0);

    const result = await performVerification({
      code: parsed.data.code,
      channel: parsed.data.channel,
      geo: parsed.data.geo ?? null,
      deviceId: parsed.data.device_id,
      ip: req.ip ?? '0.0.0.0',
      visionScore: validEvidence.length > 0 ? bestVisionScore : undefined,
    });

    if (validEvidence.length > 0) {
      await db.insert(scanEvidence).values(
        validEvidence.map((e) => ({
          scanId: result.scan_id,
          kind: e.kind,
          imageUrl: e.image_url,
          visionScore: e.vision_score ?? 0.78,
          visionLabels: { quality: 'accepted' },
        })),
      );
    }

    res.status(201).json({
      ...result,
      review_status: result.verdict === 'genuine' ? 'auto_cleared' : 'ready_for_report',
      evidence_count: validEvidence.length,
    });
  } catch (error) {
    console.error('Scan with evidence failed:', error);
    res.status(500).json({ error: 'Unable to record scan right now.' });
  }
});

// Safe image upload endpoint (JSON base64 JPEG/PNG/WEBP, max 5MB, strictly confined to uploads/)
app.post('/api/uploads', rateLimit(30, 60_000), (req, res) => {
  try {
    const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl : '';
    const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) {
      res.status(400).json({ error: 'Only clear JPEG, PNG, or WebP images are accepted.' });
      return;
    }
    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
      res.status(400).json({ error: 'Image must be smaller than 5 MB.' });
      return;
    }
    const filename = `${crypto.randomUUID()}.${ext}`;
    const destPath = path.resolve(UPLOADS_DIR, filename);
    if (!destPath.startsWith(UPLOADS_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid upload path.' });
      return;
    }
    fs.writeFileSync(destPath, buffer);
    res.status(201).json({ url: `/api/uploads/${filename}` });
  } catch (error) {
    console.error('Upload failed:', error);
    res.status(500).json({ error: 'Could not save uploaded image.' });
  }
});

app.get('/api/uploads/:filename', (req, res) => {
  const filename = req.params.filename;
  if (!/^[0-9a-f-]{36}\.(jpg|png|webp)$/i.test(filename)) {
    res.status(400).json({ error: 'Invalid file name.' });
    return;
  }
  const filePath = path.resolve(UPLOADS_DIR, filename);
  if (!filePath.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Image not found.' });
    return;
  }
  res.sendFile(filePath);
});

app.post('/api/reports', rateLimit(20, 60_000), async (req, res) => {
  try {
    const parsed = createReportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ error: parsed.error.issues[0]?.message ?? 'Invalid report submission.' });
      return;
    }
    const safePhotos = parsed.data.photo_urls.filter(safeImageUrl);
    if (safePhotos.length === 0) {
      res.status(422).json({ error: 'Please attach at least one valid product photo.' });
      return;
    }

    // Idempotency key support (header takes precedence over body)
    const headerKey = typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'].trim() : '';
    const idemKey = headerKey || parsed.data.idempotency_key?.trim() || null;

    if (idemKey) {
      const [existingByKey] = await db
        .select({
          id: counterfeitReports.id,
          referenceCode: counterfeitReports.referenceCode,
          status: counterfeitReports.status,
          expectedReviewTime: counterfeitReports.expectedReviewTime,
          followUpOptIn: counterfeitReports.followUpOptIn,
          createdAt: counterfeitReports.createdAt,
        })
        .from(counterfeitReports)
        .where(eq(counterfeitReports.idempotencyKey, idemKey))
        .limit(1);

      if (existingByKey) {
        res.status(200).json({
          id: existingByKey.id,
          reference_code: existingByKey.referenceCode,
          status: existingByKey.status,
          expected_review_time: existingByKey.expectedReviewTime,
          sms_queued: existingByKey.followUpOptIn,
          idempotent_replay: true,
          created_at: existingByKey.createdAt,
        });
        return;
      }
    }

    const deviceHash = sha256(parsed.data.device_id);
    const lat = parsed.data.geo?.lat ?? 6.5244;
    const lng = parsed.data.geo?.lng ?? 3.3792;
    const geohash = encodeGeohash(lat, lng, 5);
    const loc = resolveNigerianLocation(lat, lng);
    const referenceCode = generateReferenceCode();
    const nowIso = new Date().toISOString();

    const phoneHash =
      parsed.data.follow_up_phone && parsed.data.follow_up_phone.trim().length >= 7
        ? sha256(parsed.data.follow_up_phone)
        : null;

    // Never store raw PIN/QR tokens in submittedCode — hash long codes
    const safeCodeSummary = parsed.data.submitted_code
      ? `${parsed.data.submitted_code.slice(0, 4)}-••••`
      : null;

    const [created] = await db
      .insert(counterfeitReports)
      .values({
        referenceCode,
        reporterDeviceHash: deviceHash,
        unitId: parsed.data.unit_id ?? null,
        productId: parsed.data.product_id ?? null,
        batchNumber: parsed.data.batch_number ?? null,
        submittedCode: safeCodeSummary,
        productNameInput: parsed.data.product_name ?? 'Suspected product',
        storeType: parsed.data.store_type,
        description: parsed.data.description,
        photoUrls: safePhotos,
        lat,
        lng,
        geohash,
        region: loc.state,
        lga: loc.lga,
        idempotencyKey: idemKey,
        followUpPhoneHash: phoneHash,
        followUpOptIn: Boolean(phoneHash && parsed.data.follow_up_opt_in),
        status: 'received',
        expectedReviewTime: 'Within 24 hours',
        statusHistory: [
          {
            status: 'received',
            note: 'Report submitted anonymously. Thank you for helping keep Nigeria safe.',
            timestamp: nowIso,
          },
        ],
      })
      .returning();

    if (parsed.data.geo?.lat != null && parsed.data.geo?.lng != null) {
      await db.insert(reportLocations).values({
        reportId: created.id,
        storeId: parsed.data.store_id ?? null,
        source: parsed.data.location_source,
        lat: parsed.data.geo.lat,
        lng: parsed.data.geo.lng,
        accuracyM: parsed.data.geo.accuracyM ?? null,
      });
    }

    await db.insert(auditEvents).values({
      entityType: 'counterfeit_report',
      entityId: created.id,
      action: 'report_created',
      metadata: { referenceCode, storeType: parsed.data.store_type, region: loc.state, lga: loc.lga, geohash },
    });

    res.status(201).json({
      id: created.id,
      reference_code: created.referenceCode,
      status: created.status,
      expected_review_time: created.expectedReviewTime,
      sms_queued: Boolean(phoneHash && parsed.data.follow_up_opt_in),
      created_at: created.createdAt,
    });
  } catch (error) {
    console.error('Create report failed:', error);
    res.status(500).json({ error: 'Could not submit report right now. Please retry.' });
  }
});

app.post('/api/reports/:id/evidence', rateLimit(20, 60_000), async (req, res) => {
  try {
    const id = req.params.id;
    const deviceId = typeof req.body?.device_id === 'string' ? req.body.device_id : '';
    const photoUrls: string[] = Array.isArray(req.body?.photo_urls)
      ? req.body.photo_urls.filter((u: unknown): u is string => typeof u === 'string' && safeImageUrl(u))
      : [];

    if (!isValidUuid(id) || !deviceId || photoUrls.length === 0) {
      res.status(400).json({ error: 'Valid report ID, device token, and photo URLs are required.' });
      return;
    }

    const [report] = await db
      .select()
      .from(counterfeitReports)
      .where(eq(counterfeitReports.id, id))
      .limit(1);

    if (!report || !safeHashEquals(report.reporterDeviceHash, sha256(deviceId))) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }

    const merged = Array.from(new Set([...(report.photoUrls ?? []), ...photoUrls])).slice(0, 3);
    const [updated] = await db
      .update(counterfeitReports)
      .set({ photoUrls: merged, updatedAt: new Date() })
      .where(eq(counterfeitReports.id, id))
      .returning();

    res.json({ id: updated.id, photo_urls: updated.photoUrls });
  } catch (error) {
    console.error('Attach evidence failed:', error);
    res.status(500).json({ error: 'Unable to attach evidence photo.' });
  }
});

// Consumer "Nearby reports" view — strictly anonymized via precision-5 geohash cells (no PII, no exact coords!)
app.get('/api/reports/nearby', async (req, res) => {
  try {
    const lat = Number(req.query.lat ?? 6.5244);
    const lng = Number(req.query.lng ?? 3.3792);
    const radiusKm = Math.min(400, Math.max(2, Number(req.query.radius ?? 50)));

    const rows = await db
      .select({
        geohash: counterfeitReports.geohash,
        region: counterfeitReports.region,
        lga: counterfeitReports.lga,
        productName: counterfeitReports.productNameInput,
        status: counterfeitReports.status,
        storeType: counterfeitReports.storeType,
        createdAt: counterfeitReports.createdAt,
        lat: counterfeitReports.lat,
        lng: counterfeitReports.lng,
      })
      .from(counterfeitReports)
      .where(inArray(counterfeitReports.status, ['received', 'investigating', 'confirmed', 'action_taken']))
      .orderBy(desc(counterfeitReports.createdAt))
      .limit(200);

    const cells = new Map<
      string,
      { geohash: string; lat: number; lng: number; state: string; lga: string; count: number; confirmed: number; latestAt: string; categories: Set<string>; distance_km: number }
    >();

    for (const r of rows) {
      const gh = (r.geohash || (r.lat != null && r.lng != null ? encodeGeohash(r.lat, r.lng, 5) : '')).slice(0, 5);
      if (!gh) continue;
      const center = decodeGeohashCenter(gh);
      const dist = haversineKm(lat, lng, center.lat, center.lng);
      if (dist > radiusKm) continue;

      const cur = cells.get(gh) ?? {
        geohash: gh,
        lat: center.lat,
        lng: center.lng,
        state: r.region,
        lga: r.lga,
        count: 0,
        confirmed: 0,
        latestAt: r.createdAt.toISOString(),
        categories: new Set<string>(),
        distance_km: Number(dist.toFixed(1)),
      };
      cur.count++;
      if (r.status === 'confirmed' || r.status === 'action_taken') cur.confirmed++;
      if (r.storeType) cur.categories.add(r.storeType);
      cells.set(gh, cur);
    }

    res.json({
      clusters: Array.from(cells.values())
        .map((c) => ({
          geohash: c.geohash,
          lat: c.lat,
          lng: c.lng,
          state: c.state,
          lga: c.lga,
          count: c.count,
          confirmed: c.confirmed,
          store_types: Array.from(c.categories),
          latest_at: c.latestAt,
          distance_km: c.distance_km,
          label: c.confirmed > 0 ? 'Verified caution area' : 'Reports under review',
        }))
        .sort((a, b) => a.distance_km - b.distance_km),
    });
  } catch (error) {
    console.error('Nearby reports failed:', error);
    res.status(500).json({ error: 'Unable to load nearby reports.' });
  }
});

// NDPA Data Deletion Request Flow
app.post('/api/privacy/deletion-requests', rateLimit(10, 60_000), async (req, res) => {
  try {
    const parsed = deletionRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ error: parsed.error.issues[0]?.message ?? 'Invalid deletion request.' });
      return;
    }

    const deviceHash = parsed.data.device_id ? sha256(parsed.data.device_id) : null;
    const phoneHash = parsed.data.phone ? sha256(parsed.data.phone) : null;
    let recordsAffected = 0;

    if (phoneHash) {
      const updatedReports = await db
        .update(counterfeitReports)
        .set({ followUpPhoneHash: null, followUpOptIn: false, updatedAt: new Date() })
        .where(eq(counterfeitReports.followUpPhoneHash, phoneHash))
        .returning({ id: counterfeitReports.id });
      recordsAffected += updatedReports.length;
    }

    if (deviceHash) {
      const anonymizedToken = sha256(`deleted:${crypto.randomUUID()}`);
      const updatedByDevice = await db
        .update(counterfeitReports)
        .set({ reporterDeviceHash: anonymizedToken, followUpPhoneHash: null, followUpOptIn: false, updatedAt: new Date() })
        .where(eq(counterfeitReports.reporterDeviceHash, deviceHash))
        .returning({ id: counterfeitReports.id });
      recordsAffected += updatedByDevice.length;
    }

    const ref = `DEL-${crypto.randomInt(100000, 999999)}`;
    const [receipt] = await db
      .insert(dataDeletionRequests)
      .values({
        referenceCode: ref,
        deviceHash,
        phoneHash,
        reason: parsed.data.reason ?? 'User requested erasure under NDPA',
        recordsAffected,
        status: 'completed',
        processedAt: new Date(),
      })
      .returning();

    await db.insert(auditEvents).values({
      entityType: 'data_deletion_request',
      entityId: receipt.id,
      action: 'ndpa_erasure_completed',
      metadata: { referenceCode: ref, recordsAffected },
    });

    res.status(201).json({
      reference_code: receipt.referenceCode,
      status: receipt.status,
      records_affected: receipt.recordsAffected,
      message: 'Any linked phone numbers and device identifiers have been erased or anonymized.',
    });
  } catch (error) {
    console.error('Data deletion request failed:', error);
    res.status(500).json({ error: 'Unable to process deletion request right now.' });
  }
});

app.get('/api/reports/track/:refCode', async (req, res) => {
  try {
    const ref = req.params.refCode.trim().toUpperCase();
    const deviceId = (req.headers['x-device-token'] as string) || '';
    const [report] = await db
      .select({
        id: counterfeitReports.id,
        referenceCode: counterfeitReports.referenceCode,
        reporterDeviceHash: counterfeitReports.reporterDeviceHash,
        productNameInput: counterfeitReports.productNameInput,
        batchNumber: counterfeitReports.batchNumber,
        storeType: counterfeitReports.storeType,
        region: counterfeitReports.region,
        lga: counterfeitReports.lga,
        status: counterfeitReports.status,
        disputeReason: counterfeitReports.disputeReason,
        expectedReviewTime: counterfeitReports.expectedReviewTime,
        statusHistory: counterfeitReports.statusHistory,
        createdAt: counterfeitReports.createdAt,
        updatedAt: counterfeitReports.updatedAt,
      })
      .from(counterfeitReports)
      .where(or(eq(counterfeitReports.referenceCode, ref), isValidUuid(ref) ? eq(counterfeitReports.id, ref) : sql`false`))
      .limit(1);

    if (!report) {
      res.status(404).json({ error: 'Report ID not found. Check the code (e.g. CKA-482101).' });
      return;
    }

    // Safe public status payload (no PII, no phone hash)
    res.json({
      id: report.id,
      reference_code: report.referenceCode,
      product_name: report.productNameInput,
      batch_number: report.batchNumber,
      store_type: report.storeType,
      region: report.region,
      lga: report.lga,
      status: report.status,
      dispute_reason: report.disputeReason,
      expected_review_time: report.expectedReviewTime,
      status_history: report.statusHistory,
      is_owner: Boolean(deviceId && safeHashEquals(sha256(deviceId), report.reporterDeviceHash)),
      created_at: report.createdAt,
      updated_at: report.updatedAt,
    });
  } catch (error) {
    console.error('Track report failed:', error);
    res.status(500).json({ error: 'Unable to fetch report status right now.' });
  }
});

app.get('/api/stores/nearby', async (req, res) => {
  try {
    const lat = Number(req.query.lat ?? 6.5244);
    const lng = Number(req.query.lng ?? 3.3792);
    const radiusKm = Math.min(200, Math.max(1, Number(req.query.radius ?? 25)));

    const allStores = await db.select().from(stores).limit(100);
    const reportCounts = await db
      .select({
        storeId: reportLocations.storeId,
        count: sql<number>`count(*)::int`,
      })
      .from(reportLocations)
      .groupBy(reportLocations.storeId);
    const countMap = new Map(reportCounts.map((r) => [r.storeId, r.count]));

    const nearby = allStores
      .map((s) => {
        const rc = countMap.get(s.id) ?? 0;
        return {
          id: s.id,
          name: s.name,
          store_type: s.storeType,
          address: s.address,
          lga: s.lga,
          state: s.state,
          lat: s.lat,
          lng: s.lng,
          verification: s.verification === 'flagged' ? 'under_review' : s.verification,
          report_count: rc,
          distance_km: Number(haversineKm(lat, lng, s.lat, s.lng).toFixed(2)),
        };
      })
      // Privacy/fairness rule: show public store marker only when verified or has >= 2 reports
      .filter((s) => (s.verification === 'verified' || s.report_count >= 2) && s.distance_km <= radiusKm)
      .sort((a, b) => a.distance_km - b.distance_km);

    res.json({ stores: nearby.slice(0, 20) });
  } catch (error) {
    console.error('Nearby stores lookup failed:', error);
    res.status(500).json({ error: 'Unable to load nearby stores.' });
  }
});

app.post('/api/stores', rateLimit(15, 60_000), async (req, res) => {
  try {
    const parsed = createStoreSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ error: parsed.error.issues[0]?.message ?? 'Invalid store details.' });
      return;
    }
    const [created] = await db
      .insert(stores)
      .values({
        name: parsed.data.name,
        storeType: parsed.data.store_type,
        address: parsed.data.address,
        lga: parsed.data.lga,
        state: parsed.data.state,
        lat: parsed.data.lat,
        lng: parsed.data.lng,
        geohash: encodeGeohash(parsed.data.lat, parsed.data.lng, 6),
        phoneHash: parsed.data.phone ? sha256(parsed.data.phone) : null,
        verification: 'community',
        createdBy: 'community-submission',
      })
      .returning({
        id: stores.id,
        name: stores.name,
        storeType: stores.storeType,
        address: stores.address,
        lga: stores.lga,
        state: stores.state,
        lat: stores.lat,
        lng: stores.lng,
        verification: stores.verification,
      });

    res.status(201).json({ store: created });
  } catch (error) {
    console.error('Create store failed:', error);
    res.status(500).json({ error: 'Unable to save store location.' });
  }
});

app.post('/api/nafdac/check', rateLimit(40, 60_000), async (req, res) => {
  try {
    const parsed = nafdacCheckSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ error: 'Enter a valid NAFDAC registration number (e.g. A4-102938).' });
      return;
    }
    const regNo = parsed.data.nafdac_number.trim().toUpperCase();
    const rows = await db
      .select({
        product: products,
        orgName: organizations.name,
      })
      .from(products)
      .innerJoin(organizations, eq(products.orgId, organizations.id))
      .where(ilike(products.nafdacNumber, regNo))
      .limit(1);

    if (!rows[0]) {
      res.json({
        found: false,
        nafdac_number: regNo,
        status: 'unknown',
        message: 'No matching registration found in the CheckAm verified registry. Inspect the pack carefully before buying.',
      });
      return;
    }

    const activeRecalls = await db
      .select({ id: recalls.id, batchId: recalls.batchId, reason: recalls.reason, severity: recalls.severity })
      .from(recalls)
      .innerJoin(batches, eq(recalls.batchId, batches.id))
      .where(and(eq(batches.productId, rows[0].product.id), eq(recalls.status, 'active')));

    res.json({
      found: true,
      nafdac_number: rows[0].product.nafdacNumber,
      status: activeRecalls.length > 0 ? 'has_recalled_batch' : rows[0].product.status,
      product: {
        id: rows[0].product.id,
        name: rows[0].product.name,
        brand: rows[0].product.brand,
        category: rows[0].product.category,
        gtin: rows[0].product.gtin,
        manufacturer: rows[0].orgName,
        image_url: rows[0].product.imageUrl,
      },
      active_recalls: activeRecalls.length,
    });
  } catch (error) {
    console.error('NAFDAC check failed:', error);
    res.status(500).json({ error: 'Unable to check NAFDAC number right now.' });
  }
});

// =======================
// AUTH & ROLE INFO
// =======================

app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
  res.json({
    user: {
      id: req.appUser!.id,
      email: req.appUser!.email,
      displayName: req.appUser!.displayName,
      role: req.appUser!.role,
      orgId: req.appUser!.orgId,
    },
  });
});

// =======================
// MANUFACTURER DASHBOARD
// =======================

app.get(
  '/api/products',
  requireAuth,
  requireRoles('manufacturer_admin', 'manufacturer_analyst', 'regulator_viewer'),
  async (_req: AuthRequest, res) => {
    try {
      const prodRows = await db.select().from(products).orderBy(desc(products.createdAt));
      const batchRows = await db.select().from(batches).orderBy(desc(batches.createdAt));
      const unitCounts = await db
        .select({
          batchId: productUnits.batchId,
          count: sql<number>`count(*)::int`,
          totalScans: sql<number>`coalesce(sum(${productUnits.scanCount}), 0)::int`,
        })
        .from(productUnits)
        .groupBy(productUnits.batchId);
      const countMap = new Map(unitCounts.map((u) => [u.batchId, u]));

      const enriched = prodRows.map((p) => ({
        ...p,
        batches: batchRows
          .filter((b) => b.productId === p.id)
          .map((b) => ({
            ...b,
            unitCount: countMap.get(b.id)?.count ?? 0,
            totalScans: countMap.get(b.id)?.totalScans ?? 0,
          })),
      }));

      res.json({ products: enriched });
    } catch (error) {
      console.error('List products failed:', error);
      res.status(500).json({ error: 'Unable to fetch products.' });
    }
  },
);

app.post(
  '/api/products',
  requireAuth,
  requireRoles('manufacturer_admin', 'manufacturer_analyst'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = createProductSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(422).json({ error: parsed.error.issues[0]?.message ?? 'Invalid product fields.' });
        return;
      }
      let orgId = req.appUser!.orgId;
      if (!orgId) {
        const [org] = await db.select({ id: organizations.id }).from(organizations).limit(1);
        orgId = org?.id ?? null;
      }
      if (!orgId) {
        res.status(400).json({ error: 'No organization assigned to account.' });
        return;
      }

      const [created] = await db
        .insert(products)
        .values({
          orgId,
          name: parsed.data.name,
          brand: parsed.data.brand,
          category: parsed.data.category,
          gtin: parsed.data.gtin,
          nafdacNumber: parsed.data.nafdac_number.toUpperCase(),
          imageUrl: parsed.data.image_url && safeImageUrl(parsed.data.image_url) ? parsed.data.image_url : null,
          status: 'active',
        })
        .returning();

      await db.insert(auditEvents).values({
        actorId: req.appUser!.id,
        entityType: 'product',
        entityId: created.id,
        action: 'product_created',
        metadata: { name: created.name, nafdacNumber: created.nafdacNumber },
      });

      res.status(201).json({ product: created });
    } catch (error) {
      console.error('Create product failed:', error);
      res.status(500).json({ error: 'Unable to create product.' });
    }
  },
);

app.post(
  '/api/products/:id/batches',
  requireAuth,
  requireRoles('manufacturer_admin', 'manufacturer_analyst'),
  async (req: AuthRequest, res) => {
    try {
      if (!isValidUuid(req.params.id)) {
        res.status(400).json({ error: 'Invalid product ID.' });
        return;
      }
      const parsed = createBatchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(422).json({ error: parsed.error.issues[0]?.message ?? 'Invalid batch fields.' });
        return;
      }

      const [created] = await db
        .insert(batches)
        .values({
          productId: req.params.id,
          batchNumber: parsed.data.batch_number.toUpperCase(),
          manufacturedOn: parsed.data.manufactured_on,
          expiresOn: parsed.data.expires_on,
          quantity: parsed.data.quantity,
          status: 'active',
          metadata: {
            expectedRegions: parsed.data.expected_regions ?? ['Lagos', 'Abuja FCT', 'Oyo', 'Rivers'],
          },
        })
        .returning();

      await db.insert(auditEvents).values({
        actorId: req.appUser!.id,
        entityType: 'batch',
        entityId: created.id,
        action: 'batch_created',
        metadata: { batchNumber: created.batchNumber, quantity: created.quantity },
      });

      res.status(201).json({ batch: created });
    } catch (error) {
      console.error('Create batch failed:', error);
      res.status(500).json({ error: 'Unable to create batch.' });
    }
  },
);

app.post(
  /^\/api\/batches\/([^/]+)\/units:generate$/,
  requireAuth,
  requireRoles('manufacturer_admin', 'manufacturer_analyst'),
  async (req: AuthRequest, res) => {
    try {
      const batchId = req.params[0];
      if (!isValidUuid(batchId)) {
        res.status(400).json({ error: 'Invalid batch ID.' });
        return;
      }
      const parsed = generateUnitsSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(422).json({ error: 'Count must be between 1 and 500.' });
        return;
      }
      const [batch] = await db.select().from(batches).where(eq(batches.id, batchId)).limit(1);
      if (!batch) {
        res.status(404).json({ error: 'Batch not found.' });
        return;
      }

      const prefix = batch.batchNumber.replace(/[^A-Z0-9]/gi, '').slice(0, 6).toUpperCase();
      const rawOutput: Array<{ serial: string; qrToken: string; pin: string }> = [];
      const toInsert = Array.from({ length: parsed.data.count }, () => {
        const codes = generateUnitCodes(prefix);
        rawOutput.push({ serial: codes.serial, qrToken: codes.qrToken, pin: codes.pin });
        return {
          batchId,
          serial: codes.serial,
          qrTokenHash: hashCode(codes.qrToken),
          pinHash: hashCode(codes.pin),
          codeHint: codes.codeHint,
          status: 'active',
        };
      });

      await db.insert(productUnits).values(toInsert);
      await db.insert(auditEvents).values({
        actorId: req.appUser!.id,
        entityType: 'batch',
        entityId: batchId,
        action: 'units_generated',
        metadata: { count: toInsert.length },
      });

      res.status(201).json({ generated: toInsert.length, units: rawOutput });
    } catch (error) {
      console.error('Generate units failed:', error);
      res.status(500).json({ error: 'Unable to generate verification codes.' });
    }
  },
);

app.get(
  '/api/batches/:id/units',
  requireAuth,
  requireRoles('manufacturer_admin', 'manufacturer_analyst', 'regulator_viewer'),
  async (req: AuthRequest, res) => {
    try {
      if (!isValidUuid(req.params.id)) {
        res.status(400).json({ error: 'Invalid batch ID.' });
        return;
      }
      const rows = await db
        .select({
          id: productUnits.id,
          serial: productUnits.serial,
          codeHint: productUnits.codeHint,
          status: productUnits.status,
          scanCount: productUnits.scanCount,
          firstScanAt: productUnits.firstScanAt,
          firstScanRegion: productUnits.firstScanRegion,
          createdAt: productUnits.createdAt,
        })
        .from(productUnits)
        .where(eq(productUnits.batchId, req.params.id))
        .orderBy(desc(productUnits.createdAt))
        .limit(200);
      res.json({ units: rows });
    } catch (error) {
      console.error('List units failed:', error);
      res.status(500).json({ error: 'Unable to fetch batch units.' });
    }
  },
);

app.post(
  '/api/units/:id/void',
  requireAuth,
  requireRoles('manufacturer_admin', 'manufacturer_analyst'),
  async (req: AuthRequest, res) => {
    try {
      if (!isValidUuid(req.params.id)) {
        res.status(400).json({ error: 'Invalid unit ID.' });
        return;
      }
      const [updated] = await db
        .update(productUnits)
        .set({ status: 'voided' })
        .where(eq(productUnits.id, req.params.id))
        .returning({ id: productUnits.id, serial: productUnits.serial, status: productUnits.status });
      if (!updated) {
        res.status(404).json({ error: 'Unit not found.' });
        return;
      }
      await db.insert(auditEvents).values({
        actorId: req.appUser!.id,
        entityType: 'product_unit',
        entityId: updated.id,
        action: 'unit_voided',
        metadata: { serial: updated.serial },
      });
      res.json({ unit: updated });
    } catch (error) {
      console.error('Void unit failed:', error);
      res.status(500).json({ error: 'Unable to void unit.' });
    }
  },
);

app.get(
  '/api/reports',
  requireAuth,
  requireRoles('manufacturer_admin', 'manufacturer_analyst', 'regulator_viewer'),
  async (req: AuthRequest, res) => {
    try {
      const status = typeof req.query.status === 'string' && req.query.status !== 'all' ? req.query.status : undefined;
      const region = typeof req.query.region === 'string' && req.query.region !== 'all' ? req.query.region : undefined;
      const batch = typeof req.query.batch === 'string' && req.query.batch.trim() ? req.query.batch.trim() : undefined;
      const productId = typeof req.query.productId === 'string' && isValidUuid(req.query.productId) ? req.query.productId : undefined;
      const storeId = typeof req.query.storeId === 'string' && isValidUuid(req.query.storeId) ? req.query.storeId : undefined;
      const dateFrom = typeof req.query.dateFrom === 'string' && req.query.dateFrom ? new Date(req.query.dateFrom) : undefined;
      const dateTo = typeof req.query.dateTo === 'string' && req.query.dateTo ? new Date(`${req.query.dateTo}T23:59:59Z`) : undefined;
      const search = typeof req.query.search === 'string' && req.query.search.trim() ? req.query.search.trim() : undefined;

      const conditions = [];
      if (status) conditions.push(eq(counterfeitReports.status, status));
      if (region) conditions.push(eq(counterfeitReports.region, region));
      if (batch) conditions.push(ilike(counterfeitReports.batchNumber, `%${batch}%`));
      if (productId) conditions.push(eq(counterfeitReports.productId, productId));
      if (dateFrom && !isNaN(dateFrom.getTime())) conditions.push(gte(counterfeitReports.createdAt, dateFrom));
      if (dateTo && !isNaN(dateTo.getTime())) conditions.push(lte(counterfeitReports.createdAt, dateTo));
      if (storeId) {
        const linked = await db
          .select({ reportId: reportLocations.reportId })
          .from(reportLocations)
          .where(eq(reportLocations.storeId, storeId));
        const reportIds = linked.map((l) => l.reportId);
        if (reportIds.length === 0) {
          res.json({ reports: [] });
          return;
        }
        conditions.push(inArray(counterfeitReports.id, reportIds));
      }
      if (search) {
        conditions.push(
          or(
            ilike(counterfeitReports.referenceCode, `%${search}%`),
            ilike(counterfeitReports.productNameInput, `%${search}%`),
            ilike(counterfeitReports.lga, `%${search}%`),
          ),
        );
      }

      const rows = await db
        .select({
          id: counterfeitReports.id,
          referenceCode: counterfeitReports.referenceCode,
          unitId: counterfeitReports.unitId,
          productId: counterfeitReports.productId,
          productName: counterfeitReports.productNameInput,
          batchNumber: counterfeitReports.batchNumber,
          submittedCode: counterfeitReports.submittedCode,
          storeType: counterfeitReports.storeType,
          description: counterfeitReports.description,
          photoUrls: counterfeitReports.photoUrls,
          lat: counterfeitReports.lat,
          lng: counterfeitReports.lng,
          region: counterfeitReports.region,
          lga: counterfeitReports.lga,
          status: counterfeitReports.status,
          disputeReason: counterfeitReports.disputeReason,
          statusHistory: counterfeitReports.statusHistory,
          createdAt: counterfeitReports.createdAt,
          updatedAt: counterfeitReports.updatedAt,
          followUpOptIn: counterfeitReports.followUpOptIn,
        })
        .from(counterfeitReports)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(counterfeitReports.createdAt))
        .limit(200);

      res.json({ reports: rows });
    } catch (error) {
      console.error('List reports failed:', error);
      res.status(500).json({ error: 'Unable to load reports.' });
    }
  },
);

app.get(
  '/api/reports/export/csv',
  requireAuth,
  requireRoles('manufacturer_admin', 'manufacturer_analyst', 'regulator_viewer'),
  async (_req: AuthRequest, res) => {
    try {
      const rows = await db
        .select({
          referenceCode: counterfeitReports.referenceCode,
          productName: counterfeitReports.productNameInput,
          batchNumber: counterfeitReports.batchNumber,
          storeType: counterfeitReports.storeType,
          region: counterfeitReports.region,
          lga: counterfeitReports.lga,
          lat: counterfeitReports.lat,
          lng: counterfeitReports.lng,
          status: counterfeitReports.status,
          createdAt: counterfeitReports.createdAt,
        })
        .from(counterfeitReports)
        .orderBy(desc(counterfeitReports.createdAt))
        .limit(1000);

      const header = ['Report ID', 'Product', 'Batch', 'Store Type', 'State', 'LGA', 'Latitude', 'Longitude', 'Status', 'Created At'].join(',');
      const lines = rows.map((r) =>
        [
          escapeCsvCell(r.referenceCode),
          escapeCsvCell(r.productName),
          escapeCsvCell(r.batchNumber),
          escapeCsvCell(r.storeType),
          escapeCsvCell(r.region),
          escapeCsvCell(r.lga),
          escapeCsvCell(r.lat),
          escapeCsvCell(r.lng),
          escapeCsvCell(r.status),
          escapeCsvCell(r.createdAt.toISOString()),
        ].join(','),
      );

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="checkam-reports.csv"');
      res.send([header, ...lines].join('\n'));
    } catch (error) {
      console.error('Export CSV failed:', error);
      res.status(500).json({ error: 'Unable to export CSV.' });
    }
  },
);

// GET /api/reports/:id (supports either owner device token OR authenticated dashboard staff)
app.get('/api/reports/:id', async (req: AuthRequest, res) => {
  try {
    const id = req.params.id;
    if (!isValidUuid(id)) {
      res.status(400).json({ error: 'Invalid report ID.' });
      return;
    }
    const [report] = await db
      .select()
      .from(counterfeitReports)
      .where(eq(counterfeitReports.id, id))
      .limit(1);

    if (!report) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }

    const deviceToken = (req.headers['x-device-token'] as string) || '';
    const isOwner = Boolean(deviceToken && sha256(deviceToken) === report.reporterDeviceHash);

    let isStaff = false;
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      try {
        const { adminAuth } = await import('./src/lib/firebase-admin.ts');
        const decoded = await adminAuth.verifyIdToken(authHeader.slice(7).trim());
        const { syncFirebaseUser } = await import('./src/middleware/auth.ts');
        const user = await syncFirebaseUser(decoded);
        isStaff = ['manufacturer_admin', 'manufacturer_analyst', 'regulator_viewer'].includes(user.role);
      } catch {
        isStaff = false;
      }
    }

    if (!isOwner && !isStaff) {
      res.status(401).json({ error: 'Authentication or matching device token required.' });
      return;
    }

    let relatedScans: Array<{
      id: string;
      channel: string;
      result: string;
      riskScore: number;
      region: string | null;
      lga: string | null;
      scannedAt: Date;
    }> = [];
    if (isStaff && report.unitId) {
      relatedScans = await db
        .select({
          id: scans.id,
          channel: scans.channel,
          result: scans.result,
          riskScore: scans.riskScore,
          region: scans.region,
          lga: scans.lga,
          scannedAt: scans.scannedAt,
        })
        .from(scans)
        .where(eq(scans.unitId, report.unitId))
        .orderBy(desc(scans.scannedAt))
        .limit(20);
    }

    const [locRow] = await db
      .select({
        storeId: reportLocations.storeId,
        source: reportLocations.source,
        accuracyM: reportLocations.accuracyM,
        storeName: stores.name,
        storeAddress: stores.address,
      })
      .from(reportLocations)
      .leftJoin(stores, eq(reportLocations.storeId, stores.id))
      .where(eq(reportLocations.reportId, report.id))
      .limit(1);

    res.json({
      report: {
        id: report.id,
        referenceCode: report.referenceCode,
        productId: report.productId,
        productName: report.productNameInput,
        batchNumber: report.batchNumber,
        submittedCode: isStaff ? report.submittedCode : undefined,
        storeType: report.storeType,
        description: report.description,
        photoUrls: report.photoUrls,
        lat: report.lat,
        lng: report.lng,
        region: report.region,
        lga: report.lga,
        status: report.status,
        statusHistory: report.statusHistory,
        expectedReviewTime: report.expectedReviewTime,
        createdAt: report.createdAt,
        updatedAt: report.updatedAt,
        location: locRow ?? null,
      },
      relatedScans,
    });
  } catch (error) {
    console.error('Get report detail failed:', error);
    res.status(500).json({ error: 'Unable to load report details.' });
  }
});

app.patch(
  '/api/reports/:id',
  requireAuth,
  requireRoles('manufacturer_admin', 'manufacturer_analyst'),
  async (req: AuthRequest, res) => {
    try {
      if (!isValidUuid(req.params.id)) {
        res.status(400).json({ error: 'Invalid report ID.' });
        return;
      }
      const parsed = updateReportStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(422).json({ error: parsed.error.issues[0]?.message ?? 'Invalid status update.' });
        return;
      }

      const [existing] = await db
        .select()
        .from(counterfeitReports)
        .where(eq(counterfeitReports.id, req.params.id))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Report not found.' });
        return;
      }

      const noteText =
        parsed.data.status === 'disputed' && parsed.data.dispute_reason
          ? `Disputed: ${parsed.data.dispute_reason}`
          : parsed.data.note ||
            `Status updated to ${parsed.data.status.replace('_', ' ')} by ${req.appUser!.displayName ?? 'Brand QA'}.`;

      const newHistory = [
        ...(existing.statusHistory ?? []),
        {
          status: parsed.data.status,
          note: noteText,
          timestamp: new Date().toISOString(),
        },
      ];

      const [updated] = await db
        .update(counterfeitReports)
        .set({
          status: parsed.data.status,
          disputeReason: parsed.data.status === 'disputed' ? parsed.data.dispute_reason ?? null : existing.disputeReason,
          statusHistory: newHistory,
          assignedTo: req.appUser!.id,
          updatedAt: new Date(),
        })
        .where(eq(counterfeitReports.id, req.params.id))
        .returning();

      await db.insert(auditEvents).values({
        actorId: req.appUser!.id,
        entityType: 'counterfeit_report',
        entityId: updated.id,
        action: `status_${parsed.data.status}`,
        metadata: {
          referenceCode: updated.referenceCode,
          previousStatus: existing.status,
          newStatus: parsed.data.status,
          disputeReason: parsed.data.dispute_reason ?? null,
          note: parsed.data.note ?? null,
        },
      });

      res.json({ report: updated });
    } catch (error) {
      console.error('Update report status failed:', error);
      res.status(500).json({ error: 'Unable to update report status.' });
    }
  },
);

app.get(
  '/api/audit-events',
  requireAuth,
  requireRoles('manufacturer_admin', 'manufacturer_analyst', 'regulator_viewer'),
  async (_req: AuthRequest, res) => {
    try {
      const rows = await db
        .select({
          id: auditEvents.id,
          entityType: auditEvents.entityType,
          entityId: auditEvents.entityId,
          action: auditEvents.action,
          metadata: auditEvents.metadata,
          createdAt: auditEvents.createdAt,
        })
        .from(auditEvents)
        .orderBy(desc(auditEvents.createdAt))
        .limit(80);
      res.json({ events: rows });
    } catch (error) {
      console.error('Audit events failed:', error);
      res.status(500).json({ error: 'Unable to load audit log.' });
    }
  },
);

app.get(
  '/api/analytics/scans',
  requireAuth,
  requireRoles('manufacturer_admin', 'manufacturer_analyst', 'regulator_viewer'),
  async (_req: AuthRequest, res) => {
    try {
      const scanCounts = await db
        .select({
          result: scans.result,
          count: sql<number>`count(*)::int`,
        })
        .from(scans)
        .groupBy(scans.result);

      const reportCounts = await db
        .select({
          status: counterfeitReports.status,
          count: sql<number>`count(*)::int`,
        })
        .from(counterfeitReports)
        .groupBy(counterfeitReports.status);

      const [{ activeRecallCount }] = await db
        .select({ activeRecallCount: sql<number>`count(*)::int` })
        .from(recalls)
        .where(eq(recalls.status, 'active'));

      const totalScans = scanCounts.reduce((acc, r) => acc + r.count, 0);
      const countByResult = Object.fromEntries(scanCounts.map((r) => [r.result, r.count]));
      const countByStatus = Object.fromEntries(reportCounts.map((r) => [r.status, r.count]));

      const genuineCount = countByResult.genuine ?? 0;
      const suspiciousCount = countByResult.suspicious ?? 0;
      const fakeCount = countByResult.fake ?? 0;

      // Daily/region breakdown for chart
      const byRegion = await db
        .select({
          region: scans.region,
          genuine: sql<number>`count(*) filter (where ${scans.result} = 'genuine')::int`,
          suspicious: sql<number>`count(*) filter (where ${scans.result} = 'suspicious')::int`,
          fake: sql<number>`count(*) filter (where ${scans.result} in ('fake', 'recalled'))::int`,
          total: sql<number>`count(*)::int`,
        })
        .from(scans)
        .groupBy(scans.region)
        .orderBy(desc(sql`count(*)`))
        .limit(8);

      res.json({
        kpis: {
          totalScans,
          genuineRate: totalScans > 0 ? Math.round((genuineCount / totalScans) * 100) : 0,
          suspiciousRate: totalScans > 0 ? Math.round(((suspiciousCount + fakeCount) / totalScans) * 100) : 0,
          openReports: (countByStatus.received ?? 0) + (countByStatus.investigating ?? 0),
          confirmedFakes: countByStatus.confirmed ?? 0,
          activeRecalls: activeRecallCount,
        },
        verdictBreakdown: scanCounts,
        regionBreakdown: byRegion,
      });
    } catch (error) {
      console.error('Analytics scans failed:', error);
      res.status(500).json({ error: 'Unable to load scan analytics.' });
    }
  },
);

app.get(
  '/api/analytics/heatmap',
  requireAuth,
  requireRoles('manufacturer_admin', 'manufacturer_analyst', 'regulator_viewer'),
  async (req: AuthRequest, res) => {
    try {
      const stateFilter = typeof req.query.state === 'string' && req.query.state !== 'all' ? req.query.state : undefined;
      const productId = typeof req.query.productId === 'string' && isValidUuid(req.query.productId) ? req.query.productId : undefined;
      const storeId = typeof req.query.storeId === 'string' && isValidUuid(req.query.storeId) ? req.query.storeId : undefined;
      const batchFilter = typeof req.query.batch === 'string' && req.query.batch.trim() ? req.query.batch.trim() : undefined;
      const statusFilter = typeof req.query.status === 'string' && req.query.status !== 'all' ? req.query.status : undefined;
      const dateFrom = typeof req.query.dateFrom === 'string' && req.query.dateFrom ? new Date(req.query.dateFrom) : undefined;
      const dateTo = typeof req.query.dateTo === 'string' && req.query.dateTo ? new Date(req.query.dateTo + 'T23:59:59Z') : undefined;

      const conditions = [];
      if (stateFilter) conditions.push(eq(counterfeitReports.region, stateFilter));
      if (productId) conditions.push(eq(counterfeitReports.productId, productId));
      if (batchFilter) conditions.push(ilike(counterfeitReports.batchNumber, `%${batchFilter}%`));
      if (statusFilter) conditions.push(eq(counterfeitReports.status, statusFilter));
      if (dateFrom && !isNaN(dateFrom.getTime())) conditions.push(gte(counterfeitReports.createdAt, dateFrom));
      if (dateTo && !isNaN(dateTo.getTime())) conditions.push(lte(counterfeitReports.createdAt, dateTo));
      if (storeId) {
        const linked = await db
          .select({ reportId: reportLocations.reportId })
          .from(reportLocations)
          .where(eq(reportLocations.storeId, storeId));
        const reportIds = linked.map((l) => l.reportId);
        if (reportIds.length === 0) {
          res.json({ points: [], clusters: [] });
          return;
        }
        conditions.push(inArray(counterfeitReports.id, reportIds));
      }

      const reportRows = await db
        .select({
          id: counterfeitReports.id,
          referenceCode: counterfeitReports.referenceCode,
          lat: counterfeitReports.lat,
          lng: counterfeitReports.lng,
          geohash: counterfeitReports.geohash,
          region: counterfeitReports.region,
          lga: counterfeitReports.lga,
          status: counterfeitReports.status,
          storeType: counterfeitReports.storeType,
          productName: counterfeitReports.productNameInput,
          batchNumber: counterfeitReports.batchNumber,
          createdAt: counterfeitReports.createdAt,
        })
        .from(counterfeitReports)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(counterfeitReports.createdAt))
        .limit(500);

      // Server-side geohash cell clustering (protects exact consumer GPS coordinates)
      const clusterMap = new Map<
        string,
        { key: string; geohash: string; state: string; lga: string; lat: number; lng: number; count: number; confirmed: number }
      >();
      for (const r of reportRows) {
        const gh = (r.geohash || (r.lat != null && r.lng != null ? encodeGeohash(r.lat, r.lng, 5) : '')).slice(0, 5);
        if (!gh) continue;
        const center = decodeGeohashCenter(gh);
        const existing = clusterMap.get(gh);
        if (existing) {
          existing.count++;
          if (r.status === 'confirmed' || r.status === 'action_taken') existing.confirmed++;
        } else {
          clusterMap.set(gh, {
            key: gh,
            geohash: gh,
            state: r.region,
            lga: r.lga,
            lat: center.lat,
            lng: center.lng,
            count: 1,
            confirmed: r.status === 'confirmed' || r.status === 'action_taken' ? 1 : 0,
          });
        }
      }

      res.json({
        points: reportRows
          .map((r) => {
            const gh = (r.geohash || (r.lat != null && r.lng != null ? encodeGeohash(r.lat, r.lng, 5) : '')).slice(0, 5);
            if (!gh) return null;
            const center = decodeGeohashCenter(gh);
            return {
              id: r.id,
              referenceCode: r.referenceCode,
              geohash: gh,
              lat: center.lat,
              lng: center.lng,
              region: r.region,
              lga: r.lga,
              status: r.status,
              storeType: r.storeType,
              productName: r.productName,
              batchNumber: r.batchNumber,
              createdAt: r.createdAt,
            };
          })
          .filter(Boolean),
        clusters: Array.from(clusterMap.values()).sort((a, b) => b.count - a.count),
      });
    } catch (error) {
      console.error('Heatmap failed:', error);
      res.status(500).json({ error: 'Unable to load heatmap data.' });
    }
  },
);

app.get(
  '/api/stores',
  requireAuth,
  requireRoles('manufacturer_admin', 'manufacturer_analyst', 'regulator_viewer'),
  async (_req: AuthRequest, res) => {
    try {
      const storeRows = await db.select().from(stores).orderBy(stores.name);
      const locCounts = await db
        .select({
          storeId: reportLocations.storeId,
          totalReports: sql<number>`count(*)::int`,
          confirmedReports: sql<number>`count(*) filter (where ${counterfeitReports.status} in ('confirmed', 'action_taken'))::int`,
        })
        .from(reportLocations)
        .innerJoin(counterfeitReports, eq(reportLocations.reportId, counterfeitReports.id))
        .groupBy(reportLocations.storeId);

      const map = new Map(locCounts.map((l) => [l.storeId, l]));
      res.json({
        stores: storeRows.map((s) => {
          const stats = map.get(s.id);
          const total = stats?.totalReports ?? 0;
          const confirmed = stats?.confirmedReports ?? 0;
          const trust =
            confirmed >= 2 || s.verification === 'flagged'
              ? 'high_risk'
              : total >= 1
                ? 'watch'
                : 'trusted';
          return {
            id: s.id,
            name: s.name,
            storeType: s.storeType,
            address: s.address,
            lga: s.lga,
            state: s.state,
            lat: s.lat,
            lng: s.lng,
            verification: s.verification,
            totalReports: total,
            confirmedReports: confirmed,
            trustIndicator: trust,
          };
        }),
      });
    } catch (error) {
      console.error('List stores failed:', error);
      res.status(500).json({ error: 'Unable to load stores.' });
    }
  },
);

app.get(
  '/api/batches/:id/trace',
  requireAuth,
  requireRoles('manufacturer_admin', 'manufacturer_analyst', 'regulator_viewer'),
  async (req: AuthRequest, res) => {
    try {
      if (!isValidUuid(req.params.id)) {
        res.status(400).json({ error: 'Invalid batch ID.' });
        return;
      }
      const [batchInfo] = await db
        .select({
          batch: batches,
          product: products,
        })
        .from(batches)
        .innerJoin(products, eq(batches.productId, products.id))
        .where(eq(batches.id, req.params.id))
        .limit(1);

      if (!batchInfo) {
        res.status(404).json({ error: 'Batch not found.' });
        return;
      }

      const unitIds = (
        await db
          .select({ id: productUnits.id })
          .from(productUnits)
          .where(eq(productUnits.batchId, batchInfo.batch.id))
      ).map((u) => u.id);

      const batchScans =
        unitIds.length > 0
          ? await db
              .select({
                id: scans.id,
                channel: scans.channel,
                result: scans.result,
                riskScore: scans.riskScore,
                region: scans.region,
                lga: scans.lga,
                scannedAt: scans.scannedAt,
              })
              .from(scans)
              .where(inArray(scans.unitId, unitIds))
              .orderBy(desc(scans.scannedAt))
              .limit(100)
          : [];

      const batchReports = await db
        .select({
          id: counterfeitReports.id,
          referenceCode: counterfeitReports.referenceCode,
          status: counterfeitReports.status,
          storeType: counterfeitReports.storeType,
          region: counterfeitReports.region,
          lga: counterfeitReports.lga,
          description: counterfeitReports.description,
          createdAt: counterfeitReports.createdAt,
        })
        .from(counterfeitReports)
        .where(eq(counterfeitReports.batchNumber, batchInfo.batch.batchNumber))
        .orderBy(desc(counterfeitReports.createdAt));

      const distRows = await db
        .select({
          id: batchDistribution.id,
          region: batchDistribution.region,
          quantity: batchDistribution.quantity,
          shippedAt: batchDistribution.shippedAt,
          expected: batchDistribution.expected,
          storeName: stores.name,
        })
        .from(batchDistribution)
        .leftJoin(stores, eq(batchDistribution.storeId, stores.id))
        .where(eq(batchDistribution.batchId, batchInfo.batch.id));

      res.json({
        batch: batchInfo.batch,
        product: batchInfo.product,
        distribution: distRows,
        scans: batchScans,
        reports: batchReports,
      });
    } catch (error) {
      console.error('Batch trace failed:', error);
      res.status(500).json({ error: 'Unable to trace batch.' });
    }
  },
);

app.get(
  '/api/recalls',
  requireAuth,
  requireRoles('manufacturer_admin', 'manufacturer_analyst', 'regulator_viewer'),
  async (_req: AuthRequest, res) => {
    try {
      const rows = await db
        .select({
          id: recalls.id,
          reason: recalls.reason,
          severity: recalls.severity,
          status: recalls.status,
          issuedAt: recalls.issuedAt,
          closedAt: recalls.closedAt,
          batchId: batches.id,
          batchNumber: batches.batchNumber,
          productName: products.name,
          brand: products.brand,
        })
        .from(recalls)
        .innerJoin(batches, eq(recalls.batchId, batches.id))
        .innerJoin(products, eq(batches.productId, products.id))
        .orderBy(desc(recalls.issuedAt));
      res.json({ recalls: rows });
    } catch (error) {
      console.error('List recalls failed:', error);
      res.status(500).json({ error: 'Unable to load recalls.' });
    }
  },
);

app.post(
  '/api/recalls',
  requireAuth,
  requireRoles('manufacturer_admin', 'manufacturer_analyst'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = createRecallSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(422).json({ error: parsed.error.issues[0]?.message ?? 'Invalid recall payload.' });
        return;
      }

      const [batchInfo] = await db
        .select({ batch: batches, product: products })
        .from(batches)
        .innerJoin(products, eq(batches.productId, products.id))
        .where(eq(batches.id, parsed.data.batch_id))
        .limit(1);

      if (!batchInfo) {
        res.status(404).json({ error: 'Batch not found.' });
        return;
      }

      const [created] = await db
        .insert(recalls)
        .values({
          orgId: batchInfo.product.orgId,
          batchId: batchInfo.batch.id,
          reason: parsed.data.reason,
          severity: parsed.data.severity,
          status: 'active',
        })
        .returning();

      await db
        .update(batches)
        .set({ status: 'recalled' })
        .where(eq(batches.id, batchInfo.batch.id));

      await db
        .update(productUnits)
        .set({ status: 'recalled' })
        .where(eq(productUnits.batchId, batchInfo.batch.id));

      await db.insert(auditEvents).values({
        actorId: req.appUser!.id,
        entityType: 'recall',
        entityId: created.id,
        action: 'recall_issued',
        metadata: { batchNumber: batchInfo.batch.batchNumber, severity: created.severity },
      });

      res.status(201).json({ recall: created });
    } catch (error) {
      console.error('Create recall failed:', error);
      res.status(500).json({ error: 'Unable to issue recall.' });
    }
  },
);

// =======================
// REGULATOR READ-ONLY API (strictly NO consumer PII)
// =======================

app.get(
  '/api/regulator/hotspots',
  requireAuth,
  requireRoles('regulator_viewer', 'manufacturer_admin', 'manufacturer_analyst'),
  async (req: AuthRequest, res) => {
    try {
      const state = typeof req.query.state === 'string' && req.query.state !== 'all' ? req.query.state : undefined;
      const category = typeof req.query.category === 'string' && req.query.category !== 'all' ? req.query.category : undefined;

      const conditions = [];
      if (state) conditions.push(eq(counterfeitReports.region, state));
      if (category) conditions.push(eq(products.category, category));

      const rows = await db
        .select({
          region: counterfeitReports.region,
          lga: counterfeitReports.lga,
          category: products.category,
          lat: counterfeitReports.lat,
          lng: counterfeitReports.lng,
          status: counterfeitReports.status,
          referenceCode: counterfeitReports.referenceCode,
          batchNumber: counterfeitReports.batchNumber,
          productName: counterfeitReports.productNameInput,
          createdAt: counterfeitReports.createdAt,
        })
        .from(counterfeitReports)
        .leftJoin(products, eq(counterfeitReports.productId, products.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(counterfeitReports.createdAt))
        .limit(300);

      const clusters = new Map<
        string,
        { state: string; lga: string; lat: number; lng: number; reports: number; confirmed: number }
      >();
      for (const r of rows) {
        if (r.lat == null || r.lng == null) continue;
        const key = `${r.region}|${r.lga}`;
        const cur = clusters.get(key) ?? {
          state: r.region,
          lga: r.lga,
          lat: r.lat,
          lng: r.lng,
          reports: 0,
          confirmed: 0,
        };
        cur.reports++;
        if (r.status === 'confirmed' || r.status === 'action_taken') cur.confirmed++;
        clusters.set(key, cur);
      }

      res.json({
        hotspots: Array.from(clusters.values()).sort((a, b) => b.reports - a.reports),
        points: rows.map((r) => ({
          referenceCode: r.referenceCode,
          state: r.region,
          lga: r.lga,
          lat: r.lat,
          lng: r.lng,
          status: r.status,
          batchNumber: r.batchNumber,
          productName: r.productName,
          category: r.category ?? 'Unspecified',
          createdAt: r.createdAt,
        })),
      });
    } catch (error) {
      console.error('Regulator hotspots failed:', error);
      res.status(500).json({ error: 'Unable to load regulator hotspots.' });
    }
  },
);

app.get(
  '/api/regulator/reports',
  requireAuth,
  requireRoles('regulator_viewer', 'manufacturer_admin', 'manufacturer_analyst'),
  async (req: AuthRequest, res) => {
    try {
      const state = typeof req.query.state === 'string' && req.query.state !== 'all' ? req.query.state : undefined;
      const category = typeof req.query.category === 'string' && req.query.category !== 'all' ? req.query.category : undefined;
      const conditions = [inArray(counterfeitReports.status, ['confirmed', 'action_taken', 'investigating'])];
      if (state) conditions.push(eq(counterfeitReports.region, state));
      if (category) conditions.push(eq(products.category, category));

      const rows = await db
        .select({
          referenceCode: counterfeitReports.referenceCode,
          productName: counterfeitReports.productNameInput,
          category: products.category,
          batchNumber: counterfeitReports.batchNumber,
          storeType: counterfeitReports.storeType,
          state: counterfeitReports.region,
          lga: counterfeitReports.lga,
          status: counterfeitReports.status,
          createdAt: counterfeitReports.createdAt,
        })
        .from(counterfeitReports)
        .leftJoin(products, eq(counterfeitReports.productId, products.id))
        .where(and(...conditions))
        .orderBy(desc(counterfeitReports.createdAt))
        .limit(200);

      res.json({ reports: rows });
    } catch (error) {
      console.error('Regulator reports failed:', error);
      res.status(500).json({ error: 'Unable to load regulator reports.' });
    }
  },
);

app.get(
  '/api/regulator/batches/:id',
  requireAuth,
  requireRoles('regulator_viewer', 'manufacturer_admin', 'manufacturer_analyst'),
  async (req: AuthRequest, res) => {
    try {
      if (!isValidUuid(req.params.id)) {
        res.status(400).json({ error: 'Invalid batch ID.' });
        return;
      }
      const [info] = await db
        .select({ batch: batches, product: products })
        .from(batches)
        .innerJoin(products, eq(batches.productId, products.id))
        .where(eq(batches.id, req.params.id))
        .limit(1);
      if (!info) {
        res.status(404).json({ error: 'Batch not found.' });
        return;
      }
      const reports = await db
        .select({
          referenceCode: counterfeitReports.referenceCode,
          status: counterfeitReports.status,
          storeType: counterfeitReports.storeType,
          state: counterfeitReports.region,
          lga: counterfeitReports.lga,
          createdAt: counterfeitReports.createdAt,
        })
        .from(counterfeitReports)
        .where(eq(counterfeitReports.batchNumber, info.batch.batchNumber))
        .orderBy(desc(counterfeitReports.createdAt));

      res.json({
        batch: {
          id: info.batch.id,
          batchNumber: info.batch.batchNumber,
          status: info.batch.status,
          manufacturedOn: info.batch.manufacturedOn,
          expiresOn: info.batch.expiresOn,
          quantity: info.batch.quantity,
        },
        product: {
          name: info.product.name,
          brand: info.product.brand,
          category: info.product.category,
          nafdacNumber: info.product.nafdacNumber,
        },
        reports,
      });
    } catch (error) {
      console.error('Regulator batch trace failed:', error);
      res.status(500).json({ error: 'Unable to load regulator batch trace.' });
    }
  },
);

// =======================
// VITE DEV / PROD SERVER
// =======================

async function syncDemoUnitHashes() {
  const demoUnits = [
    { serial: 'MLR-2608-0001', qr: 'CKM-MLR-2026-0001', pin: '482910384756' },
    { serial: 'PNC-2604-0092', qr: 'CKM-PNC-CLONE-92', pin: '984351726190' },
    { serial: 'PNC-2604-0777', qr: 'CKM-PNC-FAKE-777', pin: '111122223333' },
    { serial: 'MLR-2511-0412', qr: 'CKM-MLR-RECALL-01', pin: '770011229944' },
    { serial: 'WCD-2606-1020', qr: 'CKM-WCD-2026-1020', pin: '605128493017' },
    { serial: 'BSH-2603-2040', qr: 'CKM-BSH-2026-2040', pin: '314159265358' },
  ];
  try {
    for (const du of demoUnits) {
      await db
        .update(productUnits)
        .set({
          qrTokenHash: hashCode(du.qr),
          pinHash: hashCode(du.pin),
        })
        .where(eq(productUnits.serial, du.serial));
    }
  } catch (err) {
    console.warn('Demo unit hash sync skipped:', err instanceof Error ? err.message : err);
  }
}

async function startServer() {
  await syncDemoUnitHashes();
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT ?? 3000);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CheckAm server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup failed:', err);
  process.exit(1);
});
