import crypto from 'crypto';

const HASH_SALT =
  process.env['CKAM_HASH_SALT'] ||
  process.env['CHECKAM_HASH_SALT'] ||
  'checkam-nigeria-v1-salt';

export function sha256(value: string): string {
  return crypto
    .createHash('sha256')
    .update(`${HASH_SALT}:${value.trim().toLowerCase()}`)
    .digest('hex');
}

export function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
}

export function hashCode(raw: string): string {
  return sha256(normalizeCode(raw).replace(/-/g, ''));
}

export function safeHashEquals(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

export function generateReferenceCode(): string {
  const digits = crypto.randomInt(100000, 999999);
  return `CKA-${digits}`;
}

export function generateUnitCodes(prefix: string): {
  serial: string;
  qrToken: string;
  pin: string;
  codeHint: string;
} {
  const serialSuffix = crypto.randomBytes(4).toString('hex').toUpperCase();
  const serial = `${prefix}-${serialSuffix}`;
  const qrToken = `CKM-${prefix}-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const pinNum = Array.from({ length: 12 }, () => crypto.randomInt(0, 10)).join('');
  const codeHint = `${pinNum.slice(0, 4)}-••••-${pinNum.slice(8)}`;
  return { serial, qrToken, pin: pinNum, codeHint };
}

// Pure-TS base32 geohash encoder (precision 6 ≈ 1.2km x 0.6km, precision 5 ≈ 4.9km x 4.9km)
const GEOHASH_BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

export function encodeGeohash(lat: number, lng: number, precision = 6): string {
  let idx = 0;
  let bit = 0;
  let evenBit = true;
  let hash = '';
  let latMin = -90,
    latMax = 90;
  let lngMin = -180,
    lngMax = 180;

  while (hash.length < precision) {
    if (evenBit) {
      const mid = (lngMin + lngMax) / 2;
      if (lng >= mid) {
        idx = idx * 2 + 1;
        lngMin = mid;
      } else {
        idx = idx * 2;
        lngMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat >= mid) {
        idx = idx * 2 + 1;
        latMin = mid;
      } else {
        idx = idx * 2;
        latMax = mid;
      }
    }
    evenBit = !evenBit;
    if (++bit === 5) {
      hash += GEOHASH_BASE32[idx];
      bit = 0;
      idx = 0;
    }
  }
  return hash;
}

export function decodeGeohashCenter(geohash: string): { lat: number; lng: number } {
  let evenBit = true;
  let latMin = -90,
    latMax = 90;
  let lngMin = -180,
    lngMax = 180;

  for (const ch of geohash.toLowerCase()) {
    const idx = GEOHASH_BASE32.indexOf(ch);
    if (idx === -1) continue;
    for (let n = 4; n >= 0; n--) {
      const bit = (idx >> n) & 1;
      if (evenBit) {
        const mid = (lngMin + lngMax) / 2;
        if (bit === 1) lngMin = mid;
        else lngMax = mid;
      } else {
        const mid = (latMin + latMax) / 2;
        if (bit === 1) latMin = mid;
        else latMax = mid;
      }
      evenBit = !evenBit;
    }
  }
  return {
    lat: Number(((latMin + latMax) / 2).toFixed(4)),
    lng: Number(((lngMin + lngMax) / 2).toFixed(4)),
  };
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface NigerianLocation {
  state: string;
  lga: string;
  lat: number;
  lng: number;
}

export const NIGERIAN_HUBS: NigerianLocation[] = [
  { state: 'Lagos', lga: 'Ikeja', lat: 6.6018, lng: 3.3515 },
  { state: 'Lagos', lga: 'Lagos Island', lat: 6.4541, lng: 3.3947 },
  { state: 'Lagos', lga: 'Surulere', lat: 6.4969, lng: 3.3547 },
  { state: 'Lagos', lga: 'Yaba', lat: 6.5095, lng: 3.3711 },
  { state: 'Lagos', lga: 'Lekki', lat: 6.4474, lng: 3.4723 },
  { state: 'Lagos', lga: 'Oshodi-Isolo', lat: 6.555, lng: 3.3436 },
  { state: 'Lagos', lga: 'Alimosho', lat: 6.6122, lng: 3.2718 },
  { state: 'Lagos', lga: 'Mushin', lat: 6.5333, lng: 3.35 },
  { state: 'Abuja FCT', lga: 'Wuse II', lat: 9.0765, lng: 7.4785 },
  { state: 'Abuja FCT', lga: 'Garki', lat: 9.0333, lng: 7.4833 },
  { state: 'Kano', lga: 'Fagge', lat: 12.0022, lng: 8.5919 },
  { state: 'Rivers', lga: 'Port Harcourt', lat: 4.8156, lng: 7.0498 },
  { state: 'Oyo', lga: 'Ibadan North', lat: 7.3775, lng: 3.947 },
  { state: 'Anambra', lga: 'Onitsha North', lat: 6.1498, lng: 6.7857 },
  { state: 'Enugu', lga: 'Enugu North', lat: 6.4584, lng: 7.5464 },
  { state: 'Kaduna', lga: 'Kaduna North', lat: 10.5105, lng: 7.4165 },
];

export function resolveNigerianLocation(lat?: number | null, lng?: number | null): {
  state: string;
  lga: string;
} {
  if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { state: 'Lagos', lga: 'Unknown' };
  }
  let closest = NIGERIAN_HUBS[0];
  let minDist = Infinity;
  for (const hub of NIGERIAN_HUBS) {
    const d = haversineKm(lat, lng, hub.lat, hub.lng);
    if (d < minDist) {
      minDist = d;
      closest = hub;
    }
  }
  if (minDist > 220) {
    return { state: 'Outside Nigeria', lga: 'Unknown' };
  }
  return { state: closest.state, lga: closest.lga };
}
