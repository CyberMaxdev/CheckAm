import React, { useState } from 'react';
import {
  ShieldCheck,
  AlertTriangle,
  ShieldAlert,
  HelpCircle,
  Ban,
  ScanLine,
  Flag,
  Package,
} from 'lucide-react';
import type { CachedVerification } from '../lib/offline.ts';
import type { Language } from '../lib/i18n.ts';
import { getTranslations } from '../lib/i18n.ts';

interface ResultCardProps {
  result: CachedVerification;
  lang: Language;
  onScanAgain: () => void;
  onReport: (result: CachedVerification) => void;
}

const verdictMeta = {
  genuine: {
    bg: 'bg-[#DCFCE7]',
    border: 'border-[#86EFAC]',
    headerBg: 'bg-[#15803D]',
    text: 'text-[#14532D]',
    icon: ShieldCheck,
  },
  suspicious: {
    bg: 'bg-[#FEF3C7]',
    border: 'border-[#FCD34D]',
    headerBg: 'bg-[#B45309]',
    text: 'text-[#78350F]',
    icon: AlertTriangle,
  },
  fake: {
    bg: 'bg-[#FEE2E2]',
    border: 'border-[#FCA5A5]',
    headerBg: 'bg-[#B91C1C]',
    text: 'text-[#7F1D1D]',
    icon: ShieldAlert,
  },
  unknown: {
    bg: 'bg-[#F1F5F9]',
    border: 'border-[#CBD5E1]',
    headerBg: 'bg-[#475569]',
    text: 'text-[#1E293B]',
    icon: HelpCircle,
  },
  recalled: {
    bg: 'bg-[#F3E8FF]',
    border: 'border-[#D8B4FE]',
    headerBg: 'bg-[#7E22CE]',
    text: 'text-[#581C87]',
    icon: Ban,
  },
};

export const ResultCard: React.FC<ResultCardProps> = ({
  result,
  lang,
  onScanAgain,
  onReport,
}) => {
  const t = getTranslations(lang);
  const [imgError, setImgError] = useState(false);
  const meta = verdictMeta[result.verdict] ?? verdictMeta.unknown;
  const Icon = meta.icon;

  const verdictLabel = {
    genuine: t.verdictGenuine,
    suspicious: t.verdictSuspicious,
    fake: t.verdictFake,
    unknown: t.verdictUnknown,
    recalled: t.verdictRecalled,
  }[result.verdict];

  const explanation =
    lang === 'pcm' && result.explanation_pidgin
      ? result.explanation_pidgin
      : result.explanation;
  const nextAction =
    lang === 'pcm' && result.next_action_pidgin
      ? result.next_action_pidgin
      : result.next_action;

  return (
    <div className={`rounded-2xl border ${meta.border} bg-white dark:bg-[#07292C] overflow-hidden shadow-sm`}>
      {/* Verdict banner — clear color + icon + text */}
      <div className={`${meta.headerBg} px-5 py-5 text-white flex items-center justify-between gap-4`}>
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
            <Icon className="w-7 h-7 text-white" />
          </div>
          <div>
            <div className="text-xs font-medium text-white/85">Verification verdict</div>
            <h2 className="text-2xl font-bold tracking-tight leading-tight">{verdictLabel}</h2>
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-xs text-white/80">{t.confidenceLabel}</div>
          <div className="text-2xl font-bold tabular-nums font-mono">{result.confidence}%</div>
        </div>
      </div>

      <div className="p-5 space-y-5">
        {/* Explanation */}
        <div className={`rounded-xl ${meta.bg} px-4 py-3.5 ${meta.text}`}>
          <p className="text-sm font-semibold leading-snug">{explanation}</p>
        </div>

        {/* Product details */}
        <div className="flex items-start gap-4">
          {result.product?.image_url && !imgError ? (
            <img
              src={result.product.image_url}
              alt={result.product.name}
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="w-20 h-20 rounded-xl object-cover border border-[#DCE3E0] dark:border-[#1B4246] shrink-0 bg-slate-50"
            />
          ) : (
            <div className="w-20 h-20 rounded-xl border border-[#DCE3E0] dark:border-[#1B4246] bg-[#F6F8F7] dark:bg-[#042326] flex items-center justify-center shrink-0 text-slate-400">
              <Package className="w-7 h-7" />
            </div>
          )}

          <div className="min-w-0 flex-1 space-y-1.5">
            <h3 className="text-base font-bold text-[#042326] dark:text-white leading-snug">
              {result.product ? result.product.name : 'Unregistered Product'}
            </h3>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 dark:text-slate-300">
              <span>{result.product ? result.product.brand : 'Unknown brand'}</span>
              {result.product?.nafdac_number && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">NAFDAC {result.product.nafdac_number}</span>
                </>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#ECEFED] dark:border-[#1B4246] text-xs">
              <div>
                <div className="text-slate-500 dark:text-slate-400">{t.batchLabel}</div>
                <div className="font-mono font-semibold text-[#042326] dark:text-white tabular-nums">
                  {result.product?.batch_number ?? 'Not found'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">{t.expiryLabel}</div>
                <div className="font-mono font-semibold text-[#042326] dark:text-white tabular-nums">
                  {result.product?.expires_on ?? '—'}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Code checked */}
        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 border-t border-[#ECEFED] dark:border-[#1B4246] pt-3">
          <span>Code checked</span>
          <span className="font-mono font-medium text-[#042326] dark:text-[#C6FF00] tabular-nums">{result.code}</span>
        </div>

        {/* Next action */}
        <div className="border-t border-[#ECEFED] dark:border-[#1B4246] pt-3.5">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">{t.nextActionLabel}</div>
          <p className="text-sm text-[#042326] dark:text-slate-100 leading-relaxed">{nextAction}</p>
        </div>

        {/* Actions */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          <button
            onClick={onScanAgain}
            className="inline-flex items-center justify-center gap-2 min-h-[48px] rounded-xl bg-[#042326] dark:bg-[#C6FF00] px-4 py-3 text-sm font-semibold text-[#C6FF00] dark:text-[#042326] hover:bg-[#0A383C] dark:hover:bg-[#B5EB00] transition-colors cursor-pointer"
          >
            <ScanLine className="w-4 h-4" />
            {t.scanAgain}
          </button>
          <button
            onClick={() => onReport(result)}
            className="inline-flex items-center justify-center gap-2 min-h-[48px] rounded-xl border border-[#DCE3E0] dark:border-[#1B4246] bg-white dark:bg-[#042326] px-4 py-3 text-sm font-semibold text-[#042326] dark:text-white hover:bg-[#F6F8F7] dark:hover:bg-[#0A383C] transition-colors cursor-pointer"
          >
            <Flag className="w-4 h-4 text-[#B91C1C]" />
            {t.reportThisProduct}
          </button>
        </div>

        {result.offline && (
          <p className="text-xs text-slate-500 dark:text-slate-400 text-center">
            Viewing saved offline result.
          </p>
        )}
      </div>
    </div>
  );
};
