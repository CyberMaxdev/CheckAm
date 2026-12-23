import React, { useEffect, useState } from 'react';
import { Search, CheckCircle2, Clock, Loader2, ArrowLeft } from 'lucide-react';
import { getOrCreateDeviceToken, getSavedReports, type SavedReportRef } from '../lib/offline.ts';
import { formatRelativeDate } from '../lib/utils.ts';

interface TrackedReport {
  id: string;
  reference_code: string;
  product_name: string;
  batch_number: string | null;
  store_type: string;
  region: string;
  lga: string;
  status: string;
  dispute_reason?: string | null;
  expected_review_time: string;
  status_history: Array<{ status: string; note: string; timestamp: string }>;
  created_at: string;
}

const PROGRESS_STEPS = [
  { key: 'received', label: 'Received' },
  { key: 'investigating', label: 'Investigating' },
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'action_taken', label: 'Action taken' },
];

interface ReportTrackerProps {
  initialRef?: string;
  onBack: () => void;
}

export const ReportTracker: React.FC<ReportTrackerProps> = ({ initialRef = '', onBack }) => {
  const [refInput, setRefInput] = useState(initialRef || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tracked, setTracked] = useState<TrackedReport | null>(null);
  const [savedReports, setSavedReports] = useState<SavedReportRef[]>([]);

  useEffect(() => {
    setSavedReports(getSavedReports());
  }, []);

  const lookup = async (code: string) => {
    const clean = code.trim().toUpperCase();
    if (!clean) return;
    setLoading(true);
    setError(null);
    setTracked(null);
    try {
      const res = await fetch(`/api/reports/track/${encodeURIComponent(clean)}`, {
        headers: { 'X-Device-Token': getOrCreateDeviceToken() },
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'Report not found.');
      setTracked(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check status.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialRef) {
      setRefInput(initialRef);
      lookup(initialRef);
    }
  }, [initialRef]);

  const currentIdx = tracked
    ? PROGRESS_STEPS.findIndex((s) => s.key === tracked.status)
    : -1;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <button
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-[#042326] cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to verify
      </button>

      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-[#042326] dark:text-white">Track a counterfeit report</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Enter your CheckAm report ID (for example <span className="font-mono font-medium">CKA-482101</span>) to see live investigation progress.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          lookup(refInput);
        }}
        className="flex flex-col sm:flex-row gap-2.5"
      >
        <input
          type="text"
          aria-label="CheckAm report ID"
          value={refInput}
          onChange={(e) => setRefInput(e.target.value)}
          placeholder="CKA-482101"
          className="flex-1 min-h-[48px] rounded-xl border border-[#DCE3E0] dark:border-[#1B4246] bg-white dark:bg-[#07292C] px-4 text-sm font-mono uppercase text-[#042326] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#042326] dark:focus:ring-[#C6FF00]"
        />
        <button
          type="submit"
          disabled={loading}
          className="min-h-[48px] px-6 rounded-xl bg-[#042326] dark:bg-[#C6FF00] text-[#C6FF00] dark:text-[#042326] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
          Check status
        </button>
      </form>

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {tracked && (
        <div className="rounded-2xl bg-white dark:bg-[#07292C] border border-[#DCE3E0] dark:border-[#1B4246] p-6 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#ECEFED] dark:border-[#1B4246] pb-4">
            <div>
              <div className="font-mono text-xs text-slate-500 dark:text-slate-400">{tracked.reference_code}</div>
              <h2 className="text-lg font-bold text-[#042326] dark:text-white mt-0.5">{tracked.product_name}</h2>
              <div className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                {tracked.store_type} · {tracked.lga}, {tracked.region}
                {tracked.batch_number ? ` · Batch ${tracked.batch_number}` : ''}
              </div>
            </div>
            <div className="text-right">
              <div className="text-xs text-slate-500 dark:text-slate-400">Current status</div>
              <div className="text-sm font-bold text-[#042326] dark:text-[#C6FF00] capitalize">
                {tracked.status.replace('_', ' ')}
              </div>
            </div>
          </div>

          {tracked.status === 'dismissed' ? (
            <div className="rounded-xl bg-slate-100 dark:bg-[#0A383C] px-4 py-3 text-sm text-slate-700 dark:text-slate-200">
              This report was closed as dismissed after review. Thank you for helping verify products.
            </div>
          ) : tracked.status === 'disputed' ? (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 px-4 py-3 text-sm text-amber-900 dark:text-amber-100 space-y-1">
              <div className="font-bold">Disputed by manufacturer</div>
              <p className="text-xs leading-relaxed">
                {tracked.dispute_reason || 'The manufacturer has requested additional review of this report.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {PROGRESS_STEPS.map((st, idx) => {
                const done = currentIdx >= idx;
                return (
                  <div key={st.key} className="space-y-1.5">
                    <div className={`h-2 rounded-full ${done ? 'bg-[#15803D]' : 'bg-[#ECEFED] dark:bg-[#1B4246]'}`} />
                    <div className={`flex items-center gap-1.5 text-xs font-semibold ${done ? 'text-[#042326] dark:text-white' : 'text-slate-400'}`}>
                      {done ? <CheckCircle2 className="w-3.5 h-3.5 text-[#15803D]" /> : <Clock className="w-3.5 h-3.5" />}
                      {st.label}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="space-y-3 pt-2 border-t border-[#ECEFED]">
            <h3 className="text-xs font-bold text-slate-500">Status updates</h3>
            <div className="space-y-3">
              {(tracked.status_history ?? []).map((entry, idx) => (
                <div key={idx} className="flex items-start justify-between gap-4 text-sm">
                  <div>
                    <span className="font-semibold text-[#042326] capitalize">
                      {entry.status.replace('_', ' ')}
                    </span>
                    <span className="text-slate-600"> — {entry.note}</span>
                  </div>
                  <span className="text-xs text-slate-400 tabular-nums shrink-0">
                    {formatRelativeDate(entry.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Sample & Local Report Refs */}
      <div className="rounded-2xl bg-white border border-[#DCE3E0] p-5 space-y-3">
        <h3 className="text-sm font-bold text-[#042326]">
          {savedReports.length > 0 ? 'Reports from this device' : 'Example report IDs to inspect'}
        </h3>
        <div className="divide-y divide-[#ECEFED]">
          {(savedReports.length > 0
            ? savedReports
            : [
                { id: '1', reference_code: 'CKA-482101', product_name: 'Panacare Paracetamol 500mg', status: 'confirmed', created_at: new Date().toISOString() },
                { id: '2', reference_code: 'CKA-519304', product_name: 'Panacare Paracetamol 500mg', status: 'investigating', created_at: new Date().toISOString() },
                { id: '3', reference_code: 'CKA-603882', product_name: 'Malarastat 20/120mg Tablets', status: 'action_taken', created_at: new Date().toISOString() },
              ]
          ).map((r) => (
            <button
              key={r.reference_code}
              onClick={() => {
                setRefInput(r.reference_code);
                lookup(r.reference_code);
              }}
              className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[#F6F8F7] -mx-2 px-2 rounded-lg transition-colors cursor-pointer"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#042326] truncate">{r.product_name}</div>
                <div className="text-[11px] text-slate-500 capitalize">{r.status.replace('_', ' ')}</div>
              </div>
              <span className="font-mono text-xs font-semibold text-[#042326] tabular-nums shrink-0">
                {r.reference_code}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
