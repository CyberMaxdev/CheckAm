import { describe, it, expect } from 'vitest';

const BASE_URL = process.env.TEST_BASE_URL ?? 'http://127.0.0.1:3000';

describe('CheckAm API Integration', () => {
  const testDeviceId = `ckm_int_${Date.now()}_device`;

  it('returns 200 on health check', async () => {
    const res = await fetch(`${BASE_URL}/api/health`);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
  });

  it('returns 200 for a recalled seeded code and 404 for an unknown code', async () => {
    const recalled = await fetch(`${BASE_URL}/api/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: '770011229944',
        channel: 'pin',
        device_id: testDeviceId,
        geo: { lat: 6.5244, lng: 3.3792 },
      }),
    });
    expect(recalled.status).toBe(200);
    const rJson = await recalled.json();
    expect(rJson.verdict).toBe('recalled');
    expect(rJson.product?.batch_number).toBe('MLR-2025-11X');

    const unknown = await fetch(`${BASE_URL}/api/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: '000099998888',
        channel: 'pin',
        device_id: testDeviceId,
      }),
    });
    expect(unknown.status).toBe(404);
    const uJson = await unknown.json();
    expect(uJson.verdict).toBe('unknown');
  });

  it('returns 422 for invalid verify payloads and photo-less reports', async () => {
    const badVerify = await fetch(`${BASE_URL}/api/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'x', device_id: 'short' }),
    });
    expect(badVerify.status).toBe(422);

    const badReport = await fetch(`${BASE_URL}/api/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: testDeviceId,
        store_type: 'pharmacy',
        photo_urls: [],
      }),
    });
    expect(badReport.status).toBe(422);
  });

  it('creates a report with idempotency replay protection and tracks its status', async () => {
    const idemKey = `idem-int-${Date.now()}`;
    const payload = {
      device_id: testDeviceId,
      product_name: 'Integration Test Medicine',
      batch_number: 'INT-2026-01',
      submitted_code: '111122223333',
      store_type: 'market stall',
      description: 'Automated integration test submission',
      photo_urls: ['/src/assets/images/product_paracetamol_pack_1798018198801.jpg'],
      geo: { lat: 6.5244, lng: 3.3792 },
    };

    const first = await fetch(`${BASE_URL}/api/reports`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': idemKey,
      },
      body: JSON.stringify(payload),
    });
    expect(first.status).toBe(201);
    const created = await first.json();
    expect(created.reference_code).toMatch(/^CKA-/);

    const replay = await fetch(`${BASE_URL}/api/reports`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': idemKey,
      },
      body: JSON.stringify(payload),
    });
    expect(replay.status).toBe(200);
    const replayed = await replay.json();
    expect(replayed.id).toBe(created.id);
    expect(replayed.idempotent_replay).toBe(true);

    const tracked = await fetch(`${BASE_URL}/api/reports/track/${created.reference_code}`, {
      headers: { 'X-Device-Token': testDeviceId },
    });
    expect(tracked.status).toBe(200);
    const tJson = await tracked.json();
    expect(tJson.status).toBe('received');
    expect(tJson.is_owner).toBe(true);
  });

  it('returns anonymized geohash clusters for nearby reports without PII', async () => {
    const res = await fetch(`${BASE_URL}/api/reports/nearby?lat=6.5244&lng=3.3792&radius=100`);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(Array.isArray(json.clusters)).toBe(true);
    for (const c of json.clusters) {
      expect(typeof c.geohash).toBe('string');
      expect(c.geohash.length).toBe(5);
      expect(c.reporterDeviceHash).toBeUndefined();
      expect(c.followUpPhoneHash).toBeUndefined();
    }
  });

  it('rejects unauthenticated access to protected manufacturer and regulator endpoints', async () => {
    const r1 = await fetch(`${BASE_URL}/api/reports`);
    expect(r1.status).toBe(401);
    const r2 = await fetch(`${BASE_URL}/api/regulator/hotspots`);
    expect(r2.status).toBe(401);
    const r3 = await fetch(`${BASE_URL}/api/audit-events`);
    expect(r3.status).toBe(401);
  });

  it('processes NDPA data deletion requests and returns a receipt', async () => {
    const res = await fetch(`${BASE_URL}/api/privacy/deletion-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: testDeviceId,
        reason: 'Integration test erasure cleanup',
      }),
    });
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.reference_code).toMatch(/^DEL-/);
    expect(json.status).toBe('completed');
  });
});
