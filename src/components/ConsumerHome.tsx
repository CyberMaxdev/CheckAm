import React, { useState } from 'react';
import {
  ScanLine,
  Keyboard,
  ShieldCheck,
  Flag,
  ChevronRight,
  HelpCircle,
  Clock,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  Ban,
  Search,
  Loader2,
  X,
} from 'lucide-react';
import type { CachedVerification } from '../lib/offline.ts';
import type { Language } from '../lib/i18n.ts';
import { getTranslations } from '../lib/i18n.ts';
import { formatRelativeDate } from '../lib/utils.ts';

interface ConsumerHomeProps {
  lang: Language;
  recentResults: CachedVerification[];
  onOpenScanner: (tab: 'camera' | 'manual') => void;
  onQuickVerify: (code: string, channel: 'qr' | 'pin') => void;
  onOpenReport: (prefill?: CachedVerification | null) => void;
  onSelectResult: (result: CachedVerification) => void;
  onTrackReport: (refCode?: string) => void;
  onOpenNearby: () => void;
  verifying: boolean;
}

const SAMPLE_CODES = [
  { label: 'Genuine', sub: 'Malarastat PIN', code: '482910384756', type: 'pin' as const, tone: 'text-[#15803D]' },
  { label: 'Suspicious', sub: 'Repeat scan PIN', code: '984351726190', type: 'pin' as const, tone: 'text-[#B45309]' },
  { label: 'Fake', sub: 'Cloned PIN', code: '111122223333', type: 'pin' as const, tone: 'text-[#B91C1C]' },
  { label: 'Recalled', sub: 'Lot MLR-2025-11X', code: '770011229944', type: 'pin' as const, tone: 'text-[#7E22CE]' },
  { label: 'Unknown', sub: 'Unregistered', code: '000099998888', type: 'pin' as const, tone: 'text-slate-600' },
];

const verdictIcon = {
  genuine: { Icon: CheckCircle2, cls: 'text-[#15803D] bg-[#DCFCE7]' },
  suspicious: { Icon: AlertTriangle, cls: 'text-[#B45309] bg-[#FEF3C7]' },
  fake: { Icon: ShieldAlert, cls: 'text-[#B91C1C] bg-[#FEE2E2]' },
  unknown: { Icon: HelpCircle, cls: 'text-slate-600 bg-slate-100' },
  recalled: { Icon: Ban, cls: 'text-[#7E22CE] bg-[#F3E8FF]' },
};

export const ConsumerHome: React.FC<ConsumerHomeProps> = ({
  lang,
  recentResults,
  onOpenScanner,
  onQuickVerify,
  onOpenReport,
  onSelectResult,
  onTrackReport,
  onOpenNearby,
  verifying,
}) => {
  const t = getTranslations(lang);
  const [showNafdac, setShowNafdac] = useState(false);
  const [nafdacInput, setNafdacInput] = useState('');
  const [nafdacLoading, setNafdacLoading] = useState(false);
  const [nafdacResult, setNafdacResult] = useState<{
    found: boolean;
    nafdac_number: string;
    status: string;
    message?: string;
    active_recalls?: number;
    product?: { name: string; brand: string; category: string; manufacturer: string };
  } | null>(null);
  const [showHowItWorks, setShowHowItWorks] = useState(false);

  const handleCheckNafdac = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nafdacInput.trim()) return;
    setNafdacLoading(true);
    setNafdacResult(null);
    try {
      const res = await fetch('/api/nafdac/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nafdac_number: nafdacInput.trim() }),
      });
      const json = await res.json();
      setNafdacResult(json);
    } catch {
      setNafdacResult({
        found: false,
        nafdac_number: nafdacInput.trim().toUpperCase(),
        status: 'error',
        message: 'Could not reach registry right now. Please try again.',
      });
    } finally {
      setNafdacLoading(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-8">
      {/* Main 2-column responsive layout (expands cleanly on desktop, stacks naturally on mobile) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Electric Lime CheckAm Focal Action Card */}
        <section className="lg:col-span-7 rounded-3xl bg-[#C6FF00] text-[#042326] p-6 sm:p-8 flex flex-col justify-between shadow-sm">
          <div className="space-y-5">
            {/* Attached CheckAm Logo lockup */}
            <div className="inline-flex items-center gap-3 rounded-2xl overflow-hidden">
              <img
                src="/assets/aistudio/IMG_20261126_144439_095560f1.jpg"
                alt="CheckAm"
                className="h-14 sm:h-16 w-auto object-cover rounded-xl"
              />
            </div>

            <div className="space-y-2 max-w-xl">
              <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight leading-[1.1] text-[#042326]">
                {t.tagline}
              </h1>
              <p className="text-sm sm:text-base text-[#042326]/80 leading-relaxed">
                {t.subTagline} {t.noSignupNote}
              </p>
            </div>
          </div>

          <div className="mt-8 space-y-3">
            {/* Primary dominant action */}
            <button
              onClick={() => onOpenScanner('camera')}
              disabled={verifying}
              className="w-full min-h-[56px] rounded-2xl bg-[#042326] px-6 py-3.5 text-base font-bold text-[#C6FF00] hover:bg-[#0A383C] active:scale-[0.99] transition-all inline-flex items-center justify-center gap-2.5 shadow-sm cursor-pointer disabled:opacity-60"
            >
              {verifying ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <ScanLine className="w-5 h-5" />
              )}
              {t.scanProduct}
            </button>

            {/* Secondary actions */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                onClick={() => onOpenScanner('manual')}
                className="min-h-[46px] rounded-xl bg-white/85 hover:bg-white text-[#042326] px-3.5 py-2.5 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Keyboard className="w-4 h-4 shrink-0" />
                {t.enterCode}
              </button>
              <button
                onClick={() => setShowNafdac((v) => !v)}
                className="min-h-[46px] rounded-xl bg-white/85 hover:bg-white text-[#042326] px-3.5 py-2.5 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4 shrink-0" />
                {t.checkNafdac}
              </button>
              <button
                onClick={() => onOpenReport(null)}
                className="min-h-[46px] rounded-xl bg-white/85 hover:bg-white text-[#042326] px-3.5 py-2.5 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Flag className="w-4 h-4 shrink-0 text-[#B91C1C]" />
                {t.reportFake}
              </button>
            </div>

            <div className="pt-2 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#042326]/85">
              <button
                onClick={() => setShowHowItWorks(true)}
                className="inline-flex items-center gap-1.5 underline underline-offset-4 hover:text-[#042326] cursor-pointer"
              >
                <HelpCircle className="w-3.5 h-3.5" />
                {t.howItWorks}
              </button>
              <div className="flex items-center gap-4">
                <button
                  onClick={onOpenNearby}
                  className="inline-flex items-center gap-1 hover:underline underline-offset-4 cursor-pointer"
                >
                  Nearby reports
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => onTrackReport()}
                  className="inline-flex items-center gap-1 hover:underline underline-offset-4 cursor-pointer"
                >
                  {t.checkReportStatus}
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Right: Quick Sample Checks + Recently Checked */}
        <section className="lg:col-span-5 flex flex-col gap-5">
          {/* Instant Test Codes Card */}
          <div className="rounded-2xl bg-white dark:bg-[#07292C] border border-[#DCE3E0] dark:border-[#1B4246] p-5">
            <h2 className="text-sm font-bold text-[#042326] dark:text-white mb-3">{t.trySampleCodes}</h2>
            <div className="divide-y divide-[#ECEFED] dark:divide-[#1B4246]">
              {SAMPLE_CODES.map((sc) => (
                <button
                  key={sc.code}
                  type="button"
                  disabled={verifying}
                  onClick={() => onQuickVerify(sc.code, sc.type)}
                  className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[#F6F8F7] dark:hover:bg-[#0A383C] -mx-2 px-2 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      <span className={`font-bold ${sc.tone}`}>{sc.label}</span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                      <span className="text-slate-600 dark:text-slate-300 truncate">{sc.sub}</span>
                    </div>
                  </div>
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    {sc.code}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Recently Checked (Offline-Cached Last 20) */}
          <div className="rounded-2xl bg-white dark:bg-[#07292C] border border-[#DCE3E0] dark:border-[#1B4246] p-5 flex-1">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-bold text-[#042326] dark:text-white">{t.recentlyChecked}</h2>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">{recentResults.length}/20</span>
            </div>

            {recentResults.length === 0 ? (
              <div className="py-6 text-center space-y-1.5">
                <Clock className="w-6 h-6 text-slate-300 dark:text-slate-600 mx-auto" />
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto leading-relaxed">
                  {t.emptyRecent}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#ECEFED] dark:divide-[#1B4246] max-h-[250px] overflow-y-auto pr-1">
                {recentResults.slice(0, 6).map((item) => {
                  const meta = verdictIcon[item.verdict] ?? verdictIcon.unknown;
                  const VIcon = meta.Icon;
                  return (
                    <button
                      key={item.scan_id}
                      onClick={() => onSelectResult(item)}
                      className="w-full py-2.5 flex items-center gap-3 text-left hover:bg-[#F6F8F7] dark:hover:bg-[#0A383C] -mx-2 px-2 rounded-lg transition-colors cursor-pointer"
                    >
                      <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${meta.cls}`}>
                        <VIcon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-[#042326] dark:text-white truncate">
                          {item.product?.name ?? item.code}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                          <span className="capitalize font-medium">{item.verdict}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{formatRelativeDate(item.checked_at)}</span>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Inline NAFDAC Registry Lookup */}
      {showNafdac && (
        <section className="rounded-2xl bg-white dark:bg-[#07292C] border border-[#DCE3E0] dark:border-[#1B4246] p-5 sm:p-6">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-bold text-[#042326] dark:text-white">{t.checkNafdac}</h2>
            <button
              onClick={() => setShowNafdac(false)}
              className="p-1.5 rounded-lg text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#0A383C] cursor-pointer"
              aria-label="Close NAFDAC lookup"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleCheckNafdac} className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              aria-label="NAFDAC registration number"
              value={nafdacInput}
              onChange={(e) => setNafdacInput(e.target.value)}
              placeholder={t.nafdacPlaceholder}
              className="flex-1 min-h-[46px] rounded-xl border border-[#DCE3E0] dark:border-[#1B4246] bg-[#F6F8F7] dark:bg-[#042326] px-4 text-sm font-mono uppercase text-[#042326] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#042326] dark:focus:ring-[#C6FF00]"
            />
            <button
              type="submit"
              disabled={nafdacLoading}
              className="min-h-[46px] px-5 rounded-xl bg-[#042326] dark:bg-[#C6FF00] text-[#C6FF00] dark:text-[#042326] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              {nafdacLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              {t.checkNow}
            </button>
          </form>

          {nafdacResult && (
            <div className="mt-4 pt-4 border-t border-[#ECEFED] dark:border-[#1B4246]">
              {nafdacResult.found && nafdacResult.product ? (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-[#042326] dark:text-white">{nafdacResult.product.name}</div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                      {nafdacResult.product.manufacturer} · {nafdacResult.product.category} ·{' '}
                      <span className="font-mono">{nafdacResult.nafdac_number}</span>
                    </div>
                  </div>
                  <div className={`text-xs font-bold ${nafdacResult.active_recalls ? 'text-[#7E22CE]' : 'text-[#15803D]'}`}>
                    {nafdacResult.active_recalls
                      ? `Registered (${nafdacResult.active_recalls} active recall)`
                      : 'Registered & Active'}
                  </div>
                </div>
              ) : (
                <p className="text-sm text-slate-600 dark:text-slate-300">{nafdacResult.message}</p>
              )}
            </div>
          )}
        </section>
      )}

      {/* 3-Step Scratch-off PIN Guide */}
      <section className="pt-2 border-t border-[#DCE3E0] dark:border-[#1B4246]">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-bold text-[#042326] dark:text-white">{t.howItWorks}</h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">Verify · Report · Trace · Act</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="space-y-1.5">
            <h3 className="text-sm font-bold text-[#042326] dark:text-[#C6FF00]">{t.howStep1Title}</h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{t.howStep1Body}</p>
          </div>
          <div className="space-y-1.5">
            <h3 className="text-sm font-bold text-[#042326] dark:text-[#C6FF00]">{t.howStep2Title}</h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{t.howStep2Body}</p>
          </div>
          <div className="space-y-1.5">
            <h3 className="text-sm font-bold text-[#042326] dark:text-[#C6FF00]">{t.howStep3Title}</h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{t.howStep3Body}</p>
          </div>
        </div>
      </section>

      {/* How It Works Modal */}
      {showHowItWorks && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-[#DCE3E0] space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#042326]">{t.howItWorks}</h3>
              <button
                onClick={() => setShowHowItWorks(false)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-4 text-sm">
              <div>
                <div className="font-bold text-[#042326]">{t.howStep1Title}</div>
                <p className="text-slate-600 mt-0.5 leading-relaxed">{t.howStep1Body}</p>
              </div>
              <div>
                <div className="font-bold text-[#042326]">{t.howStep2Title}</div>
                <p className="text-slate-600 mt-0.5 leading-relaxed">{t.howStep2Body}</p>
              </div>
              <div>
                <div className="font-bold text-[#042326]">{t.howStep3Title}</div>
                <p className="text-slate-600 mt-0.5 leading-relaxed">{t.howStep3Body}</p>
              </div>
            </div>
            <button
              onClick={() => setShowHowItWorks(false)}
              className="w-full min-h-[46px] rounded-xl bg-[#042326] text-[#C6FF00] text-sm font-semibold cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
