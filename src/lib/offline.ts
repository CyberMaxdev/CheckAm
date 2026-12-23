import type { Verdict } from './risk-engine.ts';

const DEVICE_TOKEN_KEY = 'checkam_device_token';
const RECENT_RESULTS_KEY = 'checkam_recent_results';
const OFFLINE_QUEUE_KEY = 'checkam_offline_queue';
const SAVED_REPORTS_KEY = 'checkam_saved_reports';
const LANG_KEY = 'checkam_language';

export interface CachedVerification {
  scan_id: string;
  code: string;
  verdict: Verdict;
  confidence: number;
  explanation: string;
  explanation_pidgin?: string;
  next_action: string;
  next_action_pidgin?: string;
  product: {
    id: string;
    name: string;
    brand: string;
    category: string;
    nafdac_number: string;
    image_url: string | null;
    batch_number: string;
    expires_on: string;
  } | null;
  checked_at: string;
  channel: string;
  offline?: boolean;
}

export interface OfflineQueuedScan {
  id: string;
  code: string;
  channel: 'qr' | 'barcode' | 'pin' | 'image';
  geo: { lat: number; lng: number } | null;
  created_at: string;
}

export interface SavedReportRef {
  id: string;
  reference_code: string;
  product_name: string;
  status: string;
  created_at: string;
}

export function getOrCreateDeviceToken(): string {
  if (typeof window === 'undefined') return 'server-device';
  let token = window.localStorage.getItem(DEVICE_TOKEN_KEY);
  if (!token || token.length < 12) {
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    token = 'ckm_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    window.localStorage.setItem(DEVICE_TOKEN_KEY, token);
  }
  return token;
}

export function getSavedLanguage(): 'en' | 'pcm' {
  if (typeof window === 'undefined') return 'en';
  return window.localStorage.getItem(LANG_KEY) === 'pcm' ? 'pcm' : 'en';
}

export function setSavedLanguage(lang: 'en' | 'pcm'): void {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(LANG_KEY, lang);
  }
}

export function getRecentResults(): CachedVerification[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_RESULTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 20) : [];
  } catch {
    return [];
  }
}

export function saveRecentResult(result: CachedVerification): void {
  if (typeof window === 'undefined') return;
  const existing = getRecentResults().filter((r) => r.scan_id !== result.scan_id);
  const next = [result, ...existing].slice(0, 20);
  window.localStorage.setItem(RECENT_RESULTS_KEY, JSON.stringify(next));
}

export function getOfflineQueue(): OfflineQueuedScan[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineScan(scan: Omit<OfflineQueuedScan, 'id' | 'created_at'>): OfflineQueuedScan {
  const item: OfflineQueuedScan = {
    ...scan,
    id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    created_at: new Date().toISOString(),
  };
  const next = [...getOfflineQueue(), item].slice(-30);
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(next));
  }
  return item;
}

export function clearOfflineQueueItem(id: string): void {
  if (typeof window === 'undefined') return;
  const next = getOfflineQueue().filter((item) => item.id !== id);
  window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(next));
}

export function getSavedReports(): SavedReportRef[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SAVED_REPORTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveReportRef(ref: SavedReportRef): void {
  if (typeof window === 'undefined') return;
  const existing = getSavedReports().filter((r) => r.id !== ref.id);
  window.localStorage.setItem(SAVED_REPORTS_KEY, JSON.stringify([ref, ...existing].slice(0, 30)));
}
