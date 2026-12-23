import React, { useState } from 'react';
import { ArrowLeft, ShieldCheck, Trash2, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { getOrCreateDeviceToken } from '../lib/offline.ts';

interface PrivacyViewProps {
  onBack: () => void;
  onClearedLocal: () => void;
}

export const PrivacyView: React.FC<PrivacyViewProps> = ({ onBack, onClearedLocal }) => {
  const [phone, setPhone] = useState('');
  const [reason, setReason] = useState('');
  const [clearDevice, setClearDevice] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{
    reference_code: string;
    records_affected: number;
    message: string;
  } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const deviceId = getOrCreateDeviceToken();
      const res = await fetch('/api/privacy/deletion-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          device_id: clearDevice ? deviceId : undefined,
          phone: phone.trim() || undefined,
          reason: reason.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error ?? 'Could not process deletion request.');
      }
      if (clearDevice) {
        localStorage.removeItem('checkam_recent_results');
        localStorage.removeItem('checkam_offline_queue');
        localStorage.removeItem('checkam_saved_reports');
        localStorage.removeItem('checkam_device_token');
        onClearedLocal();
      }
      setReceipt(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit request right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <button
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-[#042326] dark:hover:text-[#C6FF00] cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to verify
      </button>

      <div className="space-y-1.5">
        <h1 className="text-2xl font-bold text-[#042326] dark:text-white">
          Privacy Policy & Data Deletion
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Built to respect your rights under the Nigeria Data Protection Act (NDPA).
        </p>
      </div>

      <section className="rounded-2xl bg-white dark:bg-[#07292C] border border-[#DCE3E0] dark:border-[#1B4246] p-6 space-y-4 text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
        <div className="flex items-center gap-2.5 text-[#042326] dark:text-[#C6FF00] font-bold">
          <ShieldCheck className="w-5 h-5" />
          <h2>How CheckAm protects your privacy</h2>
        </div>

        <div className="space-y-3">
          <div>
            <h3 className="font-bold text-[#042326] dark:text-white">No account required</h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-0.5">
              You never need an email, password, or phone number to verify products or report suspected fakes. Your phone creates a random anonymous ID stored only in your browser.
            </p>
          </div>
          <div>
            <h3 className="font-bold text-[#042326] dark:text-white">How location is used</h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-0.5">
              If you allow location, CheckAm uses it to spot impossible scan jumps and group suspected counterfeit reports into rough neighborhood squares (about 5 km wide). Your exact street position is never shown publicly or to other consumers.
            </p>
          </div>
          <div>
            <h3 className="font-bold text-[#042326] dark:text-white">Codes, phones, and network details</h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-0.5">
              Scratch-off PINs, QR tokens, optional follow-up phone numbers, and network addresses are converted into one-way protected fingerprints before storage. Raw values are not saved in the database.
            </p>
          </div>
          <div>
            <h3 className="font-bold text-[#042326] dark:text-white">Fair store reporting</h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-0.5">
              CheckAm never publicly labels a pharmacy or shop as selling fakes based on an unverified report. Public store pins only appear once verified or after multiple independent reports.
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-2xl bg-white dark:bg-[#07292C] border border-[#DCE3E0] dark:border-[#1B4246] p-6 space-y-4">
        <div className="flex items-center gap-2 text-[#042326] dark:text-white font-bold">
          <Trash2 className="w-4 h-4 text-[#B91C1C]" />
          <h2>Request data deletion</h2>
        </div>
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
          Remove any optional phone number linked to your reports, unlink your anonymous browser ID, and clear saved history from this device.
        </p>

        {receipt ? (
          <div className="rounded-xl bg-[#DCFCE7] dark:bg-emerald-950/60 border border-[#86EFAC] dark:border-emerald-700 p-4 space-y-2 text-sm text-[#14532D] dark:text-emerald-100">
            <div className="flex items-center gap-2 font-bold">
              <CheckCircle2 className="w-5 h-5" />
              Deletion request completed
            </div>
            <p className="text-xs leading-relaxed">{receipt.message}</p>
            <div className="text-xs font-mono pt-1">
              Receipt: <strong>{receipt.reference_code}</strong> · Records updated: {receipt.records_affected}
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <label className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={clearDevice}
                onChange={(e) => setClearDevice(e.target.checked)}
                className="mt-1 rounded border-slate-300"
              />
              <span>
                Unlink this browser’s anonymous ID and erase my locally cached checks and report list
              </span>
            </label>

            <div>
              <label htmlFor="delete-phone" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Optional follow-up phone number to erase
              </label>
              <input
                id="delete-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+234 803 000 0000"
                className="w-full min-h-[44px] rounded-xl border border-[#DCE3E0] dark:border-[#1B4246] bg-[#F6F8F7] dark:bg-[#042326] px-3.5 text-sm font-mono text-[#042326] dark:text-white"
              />
            </div>

            <div>
              <label htmlFor="delete-reason" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Reason (optional)
              </label>
              <input
                id="delete-reason"
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. No longer want follow-up updates"
                className="w-full min-h-[44px] rounded-xl border border-[#DCE3E0] dark:border-[#1B4246] bg-[#F6F8F7] dark:bg-[#042326] px-3.5 text-sm text-[#042326] dark:text-white"
              />
            </div>

            {error && (
              <div className="flex items-start gap-2 rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 px-3 py-2.5 text-xs text-red-800 dark:text-red-200">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || (!clearDevice && !phone.trim())}
              className="w-full sm:w-auto min-h-[46px] px-6 rounded-xl bg-[#B91C1C] text-white text-sm font-semibold hover:bg-[#991B1B] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              Delete my data
            </button>
          </form>
        )}
      </section>
    </div>
  );
};
