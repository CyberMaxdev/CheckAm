import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  ShieldCheck,
  FileSearch,
  Building2,
  Globe,
  ScanLine,
  Sun,
  Moon,
} from 'lucide-react';
import { auth } from './lib/firebase.ts';
import {
  clearOfflineQueueItem,
  enqueueOfflineScan,
  getOfflineQueue,
  getOrCreateDeviceToken,
  getRecentResults,
  getSavedLanguage,
  saveRecentResult,
  setSavedLanguage,
  type CachedVerification,
} from './lib/offline.ts';
import { getTranslations, type Language } from './lib/i18n.ts';
import { ConsumerHome } from './components/ConsumerHome.tsx';
import { ResultCard } from './components/ResultCard.tsx';
import { ScannerModal } from './components/ScannerModal.tsx';
import { ReportModal } from './components/ReportModal.tsx';
import { ReportTracker } from './components/ReportTracker.tsx';
import { OfflineBar, PWAInstallButton, useOnlineStatus } from './components/PWAInstallButton.tsx';

const ManufacturerDashboard = lazy(() =>
  import('./components/ManufacturerDashboard.tsx').then((m) => ({
    default: m.ManufacturerDashboard,
  })),
);
const RegulatorView = lazy(() =>
  import('./components/RegulatorView.tsx').then((m) => ({ default: m.RegulatorView })),
);
const NearbyReportsView = lazy(() =>
  import('./components/NearbyReportsView.tsx').then((m) => ({
    default: m.NearbyReportsView,
  })),
);
const PrivacyView = lazy(() =>
  import('./components/PrivacyView.tsx').then((m) => ({ default: m.PrivacyView })),
);

type View = 'home' | 'result' | 'tracker' | 'nearby' | 'privacy' | 'dashboard' | 'regulator';

function ViewSkeleton() {
  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-4" aria-busy="true">
      <div className="h-8 w-56 rounded-lg bg-[#EAEFED] dark:bg-[#07292C] animate-pulse" />
      <div className="h-64 w-full rounded-2xl bg-[#EAEFED] dark:bg-[#07292C] animate-pulse" />
    </div>
  );
}

export default function App() {
  const isOnline = useOnlineStatus();
  const [view, setView] = useState<View>('home');
  const [lang, setLang] = useState<Language>(() => getSavedLanguage());
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('checkam_theme') === 'dark';
    } catch {
      return false;
    }
  });
  const t = getTranslations(lang);

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  const [recentResults, setRecentResults] = useState<CachedVerification[]>(() => getRecentResults());
  const [activeResult, setActiveResult] = useState<CachedVerification | null>(null);
  const [queueCount, setQueueCount] = useState(() => getOfflineQueue().length);
  const [syncingQueue, setSyncingQueue] = useState(false);

  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerTab, setScannerTab] = useState<'camera' | 'manual'>('camera');
  const [reportOpen, setReportOpen] = useState(false);
  const [reportPrefill, setReportPrefill] = useState<CachedVerification | null>(null);
  const [trackRef, setTrackRef] = useState('');

  const [verifying, setVerifying] = useState(false);
  const [geo, setGeo] = useState<{ lat: number; lng: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('checkam_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  useEffect(() => {
    getOrCreateDeviceToken();
    const unsub = onAuthStateChanged(auth, (u) => {
      setFirebaseUser(u);
      setAuthLoading(false);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => setGeo({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        () => {},
        { maximumAge: 120_000, timeout: 4000 },
      );
    }
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const toggleLanguage = () => {
    const next: Language = lang === 'en' ? 'pcm' : 'en';
    setLang(next);
    setSavedLanguage(next);
  };

  const syncOfflineQueue = useCallback(async () => {
    const queue = getOfflineQueue();
    if (queue.length === 0 || !navigator.onLine) return;
    setSyncingQueue(true);
    let synced = 0;
    const deviceId = getOrCreateDeviceToken();
    for (const item of queue) {
      try {
        const res = await fetch('/api/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code: item.code,
            channel: 'offline_sync',
            geo: item.geo,
            device_id: deviceId,
          }),
        });
        const data = await res.json();
        if (res.ok || (res.status === 404 && data?.verdict === 'unknown')) {
          saveRecentResult({ ...data, channel: 'offline_sync' });
          clearOfflineQueueItem(item.id);
          synced++;
        }
      } catch {
        break;
      }
    }
    setQueueCount(getOfflineQueue().length);
    setRecentResults(getRecentResults());
    setSyncingQueue(false);
    if (synced > 0) {
      showToast(`Synced ${synced} offline scan${synced === 1 ? '' : 's'}.`);
    }
  }, []);

  useEffect(() => {
    if (isOnline && getOfflineQueue().length > 0) {
      syncOfflineQueue();
    }
  }, [isOnline, syncOfflineQueue]);

  const handleVerify = useCallback(
    async (code: string, channel: 'qr' | 'barcode' | 'pin' | 'image') => {
      setScannerOpen(false);
      setVerifying(true);
      const deviceId = getOrCreateDeviceToken();

      if (!navigator.onLine) {
        enqueueOfflineScan({ code, channel, geo });
        setQueueCount(getOfflineQueue().length);
        const offlineEntry: CachedVerification = {
          scan_id: `offline_${Date.now()}`,
          code: code.toUpperCase(),
          verdict: 'unknown',
          confidence: 0,
          explanation:
            'You are offline. This code is saved and will verify automatically when your network returns.',
          explanation_pidgin:
            'Network no dey now. We don save this code and go check am once network back.',
          next_action: 'Keep the product sealed until verification finishes when you reconnect.',
          next_action_pidgin: 'Keep the pack closed till network back make we confirm am.',
          product: null,
          checked_at: new Date().toISOString(),
          channel,
          offline: true,
        };
        saveRecentResult(offlineEntry);
        setRecentResults(getRecentResults());
        setActiveResult(offlineEntry);
        setView('result');
        setVerifying(false);
        return;
      }

      try {
        const res = await fetch('/api/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code, channel, geo, device_id: deviceId }),
        });
        const data = await res.json();
        // API contract returns 404 for unknown codes alongside the full verdict payload
        if (!res.ok && !(res.status === 404 && data?.verdict === 'unknown')) {
          throw new Error(data.error ?? 'Verification failed.');
        }
        const cached: CachedVerification = { ...data, channel };
        saveRecentResult(cached);
        setRecentResults(getRecentResults());
        setActiveResult(cached);
        setView('result');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to check code right now.');
      } finally {
        setVerifying(false);
      }
    },
    [geo],
  );

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F8F7] dark:bg-[#031517] text-[#042326] dark:text-[#F1F5F4] transition-colors">
      {/* Offline Banner */}
      <OfflineBar
        isOnline={isOnline}
        queueCount={queueCount}
        offlineText={t.offlineBanner}
        pendingText={t.pendingSync}
        syncLabel={t.syncNow}
        onSync={syncOfflineQueue}
        syncing={syncingQueue}
      />

      {/* Top Navigation Bar — clean 3-zone contract */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#042326]/95 backdrop-blur-md border-b border-[#DCE3E0] dark:border-[#1B4246]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          {/* Zone 1: Brand Wordmark */}
          <button
            onClick={() => setView('home')}
            className="inline-flex items-center gap-2 text-lg font-extrabold tracking-tight text-[#042326] dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img src="/icon.svg" alt="" className="w-7 h-7 rounded-lg" />
            CheckAm
          </button>

          {/* Zone 2: Clean text nav links (desktop) */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-5 text-sm font-medium text-slate-600 dark:text-slate-300"
          >
            <button
              onClick={() => setView('home')}
              className={`hover:text-[#042326] dark:hover:text-[#C6FF00] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                view === 'home' || view === 'result'
                  ? 'text-[#042326] dark:text-[#C6FF00] font-semibold'
                  : ''
              }`}
            >
              {t.navHome}
            </button>
            <button
              onClick={() => setView('nearby')}
              className={`hover:text-[#042326] dark:hover:text-[#C6FF00] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                view === 'nearby' ? 'text-[#042326] dark:text-[#C6FF00] font-semibold' : ''
              }`}
            >
              Nearby
            </button>
            <button
              onClick={() => {
                setTrackRef('');
                setView('tracker');
              }}
              className={`hover:text-[#042326] dark:hover:text-[#C6FF00] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                view === 'tracker' ? 'text-[#042326] dark:text-[#C6FF00] font-semibold' : ''
              }`}
            >
              {t.navReports}
            </button>
            <button
              onClick={() => setView('dashboard')}
              className={`hover:text-[#042326] dark:hover:text-[#C6FF00] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                view === 'dashboard' ? 'text-[#042326] dark:text-[#C6FF00] font-semibold' : ''
              }`}
            >
              {t.navDashboard}
            </button>
            <button
              onClick={() => setView('regulator')}
              className={`hover:text-[#042326] dark:hover:text-[#C6FF00] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                view === 'regulator' ? 'text-[#042326] dark:text-[#C6FF00] font-semibold' : ''
              }`}
            >
              {t.navRegulator}
            </button>
          </nav>

          {/* Zone 3: Theme toggle + PWA Install + Primary Scan */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setDarkMode((v) => !v)}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              className="w-9 h-9 rounded-lg border border-[#DCE3E0] dark:border-[#1B4246] flex items-center justify-center text-slate-600 dark:text-[#C6FF00] hover:bg-[#F6F8F7] dark:hover:bg-[#0A383C] cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <PWAInstallButton />
            <button
              onClick={() => {
                setScannerTab('camera');
                setScannerOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#C6FF00] px-3 py-2 text-xs font-bold text-[#042326] hover:bg-[#B5EB00] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ScanLine className="w-3.5 h-3.5" />
              {t.navScan}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 pb-20 md:pb-8">
        {view === 'home' && (
          <ConsumerHome
            lang={lang}
            recentResults={recentResults}
            verifying={verifying}
            onOpenScanner={(tab) => {
              setScannerTab(tab);
              setScannerOpen(true);
            }}
            onQuickVerify={handleVerify}
            onOpenReport={(prefill) => {
              setReportPrefill(prefill ?? null);
              setReportOpen(true);
            }}
            onSelectResult={(r) => {
              setActiveResult(r);
              setView('result');
            }}
            onTrackReport={(ref) => {
              setTrackRef(ref ?? '');
              setView('tracker');
            }}
            onOpenNearby={() => setView('nearby')}
          />
        )}

        {view === 'result' && activeResult && (
          <div className="max-w-xl mx-auto px-4 sm:px-6 py-6 sm:py-10">
            <ResultCard
              result={activeResult}
              lang={lang}
              onScanAgain={() => {
                setScannerTab('camera');
                setScannerOpen(true);
              }}
              onReport={(r) => {
                setReportPrefill(r);
                setReportOpen(true);
              }}
            />
            <button
              onClick={() => setView('home')}
              className="mt-4 w-full text-center text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-[#042326] dark:hover:text-[#C6FF00] py-2 cursor-pointer"
            >
              Back to home
            </button>
          </div>
        )}

        {view === 'tracker' && (
          <ReportTracker initialRef={trackRef} onBack={() => setView('home')} />
        )}

        {view === 'nearby' && (
          <Suspense fallback={<ViewSkeleton />}>
            <NearbyReportsView geo={geo} onBack={() => setView('home')} />
          </Suspense>
        )}

        {view === 'privacy' && (
          <Suspense fallback={<ViewSkeleton />}>
            <PrivacyView
              onBack={() => setView('home')}
              onClearedLocal={() => {
                setRecentResults([]);
                setQueueCount(0);
              }}
            />
          </Suspense>
        )}

        {view === 'dashboard' && (
          <Suspense fallback={<ViewSkeleton />}>
            <ManufacturerDashboard firebaseUser={firebaseUser} authLoading={authLoading} />
          </Suspense>
        )}

        {view === 'regulator' && (
          <Suspense fallback={<ViewSkeleton />}>
            <RegulatorView firebaseUser={firebaseUser} authLoading={authLoading} />
          </Suspense>
        )}
      </main>

      {/* Clean Footer with Language Switch + NDPA Privacy & Deletion */}
      <footer className="border-t border-[#DCE3E0] dark:border-[#1B4246] bg-white dark:bg-[#042326] mb-16 md:mb-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
          <span>CheckAm · Check Am Before You Buy Am · Nigeria</span>
          <div className="flex items-center gap-4">
            <button
              onClick={() => setView('privacy')}
              className="font-semibold text-[#042326] dark:text-slate-200 hover:underline cursor-pointer"
            >
              Privacy & Data Deletion
            </button>
            <button
              onClick={toggleLanguage}
              className="inline-flex items-center gap-1.5 font-semibold text-[#042326] dark:text-[#C6FF00] hover:underline cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5" />
              {lang === 'en' ? 'Nigerian Pidgin' : 'English'}
            </button>
          </div>
        </div>
      </footer>

      {/* Mobile Bottom Tab Bar (Thumb zone, compact 60px) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-[#042326]/95 backdrop-blur-md border-t border-[#DCE3E0] dark:border-[#1B4246] grid grid-cols-5 h-15"
      >
        <button
          onClick={() => setView('home')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold cursor-pointer ${
            view === 'home' || view === 'result'
              ? 'text-[#042326] dark:text-[#C6FF00]'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <ShieldCheck className="w-5 h-5" />
          <span>{t.navHome}</span>
        </button>
        <button
          onClick={() => {
            setTrackRef('');
            setView('tracker');
          }}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold cursor-pointer ${
            view === 'tracker'
              ? 'text-[#042326] dark:text-[#C6FF00]'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <FileSearch className="w-5 h-5" />
          <span>{t.navReports}</span>
        </button>
        <button
          onClick={() => {
            setScannerTab('camera');
            setScannerOpen(true);
          }}
          className="flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold text-[#042326] bg-[#C6FF00] cursor-pointer"
        >
          <ScanLine className="w-5 h-5" />
          <span>{t.navScan}</span>
        </button>
        <button
          onClick={() => setView('dashboard')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold cursor-pointer ${
            view === 'dashboard'
              ? 'text-[#042326] dark:text-[#C6FF00]'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <Building2 className="w-5 h-5" />
          <span>Ops</span>
        </button>
        <button
          onClick={toggleLanguage}
          className="flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
        >
          <Globe className="w-5 h-5" />
          <span>{lang === 'en' ? 'Pidgin' : 'EN'}</span>
        </button>
      </nav>

      {/* Modals */}
      <ScannerModal
        open={scannerOpen}
        initialTab={scannerTab}
        lang={lang}
        onClose={() => setScannerOpen(false)}
        onDetected={handleVerify}
      />

      <ReportModal
        open={reportOpen}
        prefill={reportPrefill}
        lang={lang}
        geo={geo}
        onClose={() => setReportOpen(false)}
        onSubmitted={(refCode) => {
          setTrackRef(refCode);
          setView('tracker');
        }}
      />

      {/* Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 rounded-xl bg-[#042326] dark:bg-[#C6FF00] text-white dark:text-[#042326] px-4 py-2.5 text-xs font-semibold shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
