import { describe, it, expect } from 'vitest';
import { evaluateProductRisk } from '../lib/risk-engine.ts';
import {
  decodeGeohashCenter,
  encodeGeohash,
  haversineKm,
  hashCode,
  resolveNigerianLocation,
  safeHashEquals,
} from '../lib/crypto.ts';
import {
  verifySchema,
  createReportSchema,
  updateReportStatusSchema,
  deletionRequestSchema,
} from '../lib/validators.ts';

describe('CheckAm Risk Engine', () => {
  it('scores a valid, first-scan active unit inside region as Genuine (80-100)', () => {
    const result = evaluateProductRisk({
      unitFound: true,
      signatureValid: true,
      productActive: true,
      batchActive: true,
      batchRecalled: false,
      batchExpired: false,
      unitVoided: false,
      insideExpectedRegion: true,
      isFirstScan: true,
      deviceAndIpNormal: true,
      visionMatchAboveThreshold: true,
      scanCount: 1,
      scannedDistantRegionsWithin24h: false,
      knownFakeClusterNearby: false,
    });
    expect(result.score).toBe(100);
    expect(result.verdict).toBe('genuine');
    expect(result.confidence).toBeGreaterThanOrEqual(80);
  });

  it('scores high scan count unit as Suspicious (50-79)', () => {
    const result = evaluateProductRisk({
      unitFound: true,
      signatureValid: true,
      productActive: true,
      batchActive: true,
      batchRecalled: false,
      batchExpired: false,
      unitVoided: false,
      insideExpectedRegion: true,
      isFirstScan: false,
      deviceAndIpNormal: true,
      visionMatchAboveThreshold: false,
      scanCount: 8,
      scannedDistantRegionsWithin24h: false,
      knownFakeClusterNearby: false,
    });
    expect(result.score).toBe(55);
    expect(result.verdict).toBe('suspicious');
  });

  it('scores distant 24h scans + fake cluster as Fake (<50)', () => {
    const result = evaluateProductRisk({
      unitFound: true,
      signatureValid: true,
      productActive: true,
      batchActive: true,
      batchRecalled: false,
      batchExpired: false,
      unitVoided: false,
      insideExpectedRegion: false,
      isFirstScan: false,
      deviceAndIpNormal: true,
      visionMatchAboveThreshold: false,
      scanCount: 12,
      scannedDistantRegionsWithin24h: true,
      knownFakeClusterNearby: true,
    });
    expect(result.score).toBe(5);
    expect(result.verdict).toBe('fake');
  });

  it('always marks recalled batches as Recalled', () => {
    const result = evaluateProductRisk({
      unitFound: true,
      signatureValid: true,
      productActive: true,
      batchActive: false,
      batchRecalled: true,
      batchExpired: false,
      unitVoided: false,
      insideExpectedRegion: true,
      isFirstScan: true,
      deviceAndIpNormal: true,
      visionMatchAboveThreshold: true,
      scanCount: 1,
      scannedDistantRegionsWithin24h: false,
      knownFakeClusterNearby: false,
    });
    expect(result.verdict).toBe('recalled');
    expect(result.score).toBeLessThan(50);
  });

  it('returns Unknown when unit is not found', () => {
    const result = evaluateProductRisk({
      unitFound: false,
      signatureValid: false,
      productActive: false,
      batchActive: false,
      batchRecalled: false,
      batchExpired: false,
      unitVoided: false,
      insideExpectedRegion: false,
      isFirstScan: false,
      deviceAndIpNormal: true,
      visionMatchAboveThreshold: false,
      scanCount: 0,
      scannedDistantRegionsWithin24h: false,
      knownFakeClusterNearby: false,
    });
    expect(result.verdict).toBe('unknown');
    expect(result.score).toBe(0);
  });
});

describe('Crypto & Geospatial Helpers', () => {
  it('normalizes and hashes PINs consistently and compares in constant time', () => {
    const a = hashCode('4829-1038-4756');
    const b = hashCode('482910384756');
    const c = hashCode('111122223333');
    expect(safeHashEquals(a, b)).toBe(true);
    expect(safeHashEquals(a, c)).toBe(false);
    expect(safeHashEquals(a, 'short')).toBe(false);
  });

  it('calculates realistic Lagos to Kano distance (>750km)', () => {
    const d = haversineKm(6.5244, 3.3792, 12.0022, 8.5919);
    expect(d).toBeGreaterThan(750);
    expect(d).toBeLessThan(950);
  });

  it('encodes/decodes geohash cell centers accurately and resolves Nigerian LGAs', () => {
    const gh = encodeGeohash(6.6018, 3.3515, 5);
    expect(gh).toHaveLength(5);
    const center = decodeGeohashCenter(gh);
    expect(haversineKm(6.6018, 3.3515, center.lat, center.lng)).toBeLessThan(5);

    const loc = resolveNigerianLocation(6.4622, 3.3845);
    expect(loc.state).toBe('Lagos');
    expect(loc.lga).toBe('Lagos Island');
  });
});

describe('Zod Validators', () => {
  it('rejects report without any photo', () => {
    const res = createReportSchema.safeParse({
      device_id: 'ckm_testdevice1234',
      store_type: 'market stall',
      photo_urls: [],
    });
    expect(res.success).toBe(false);
  });

  it('accepts valid verify request', () => {
    const res = verifySchema.safeParse({
      code: '482910384756',
      channel: 'pin',
      device_id: 'ckm_testdevice1234',
      geo: { lat: 6.6018, lng: 3.3515 },
    });
    expect(res.success).toBe(true);
  });

  it('requires a reason when marking a report as disputed', () => {
    const missing = updateReportStatusSchema.safeParse({ status: 'disputed' });
    expect(missing.success).toBe(false);
    const valid = updateReportStatusSchema.safeParse({
      status: 'disputed',
      dispute_reason: 'Physical sample matches genuine batch print.',
    });
    expect(valid.success).toBe(true);
  });

  it('validates NDPA deletion request payload', () => {
    expect(deletionRequestSchema.safeParse({}).success).toBe(false);
    expect(
      deletionRequestSchema.safeParse({ device_id: 'ckm_testdevice1234' }).success,
    ).toBe(true);
  });
});
