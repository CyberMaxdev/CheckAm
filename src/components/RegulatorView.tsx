import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { Loader2, ShieldCheck, Flame, Layers } from 'lucide-react';
import { authFetch, signInWithGoogle } from '../lib/firebase.ts';
import type { MapMarkerPoint } from './LeafletMap.tsx';
import { formatRelativeDate } from '../lib/utils.ts';

const LeafletMap = lazy(() =>
  import('./LeafletMap.tsx').then((m) => ({ default: m.LeafletMap })),
);

interface RegulatorViewProps {
  firebaseUser: User | null;
  authLoading: boolean;
}

export const RegulatorView: React.FC<RegulatorViewProps> = ({ firebaseUser, authLoading }) => {
  const [stateFilter, setStateFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [heatmap, setHeatmap] = useState(true);
  const [loading, setLoading] = useState(false);
  const [hotspots, setHotspots] = useState<
    Array<{ state: string; lga: string; lat: number; lng: number; reports: number; confirmed: number }>
  >([]);
  const [reports, setReports] = useState<
    Array<{
      referenceCode: string;
      productName: string;
      category: string | null;
      batchNumber: string | null;
      storeType: string;
      state: string;
      lga: string;
      status: string;
      createdAt: string;
    }>
  >([]);

  const fetchData = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (stateFilter !== 'all') qs.set('state', stateFilter);
      if (categoryFilter !== 'all') qs.set('category', categoryFilter);
      const [hRes, rRes] = await Promise.all([
        authFetch(`/api/regulator/hotspots?${qs.toString()}`),
        authFetch(`/api/regulator/reports?${qs.toString()}`),
      ]);
      if (hRes.ok) {
        const hJson = await hRes.json();
        setHotspots(hJson.hotspots ?? []);
      }
      if (rRes.ok) {
        const rJson = await rRes.json();
        setReports(rJson.reports ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [firebaseUser, stateFilter, categoryFilter]);

  useEffect(() => {
    if (firebaseUser) fetchData();
  }, [firebaseUser, fetchData]);

  const markers: MapMarkerPoint[] = useMemo(
    () =>
      hotspots.map((h) => ({
        id: `${h.state}-${h.lga}`,
        lat: h.lat,
        lng: h.lng,
        label: `${h.lga}, ${h.state}`,
        sublabel: `${h.reports} reports · ${h.confirmed} confirmed`,
        count: h.reports,
        severity: h.confirmed > 0 ? 'confirmed' : 'investigating',
      })),
    [hotspots],
  );

  if (authLoading) {
    return (
      <div className="max-w-6xl mx-auto px-4 py-16 flex items-center justify-center gap-2 text-slate-600">
        <Loader2 className="w-5 h-5 animate-spin" /> Loading regulator portal...
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <div className="max-w-md mx-auto px-4 py-16">
        <div className="rounded-3xl bg-white border border-[#DCE3E0] p-8 text-center space-y-5 shadow-sm">
          <div className="w-14 h-14 rounded-2xl bg-[#042326] flex items-center justify-center mx-auto">
            <ShieldCheck className="w-7 h-7 text-[#C6FF00]" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-bold text-[#042326]">Regulator Surveillance View</h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Read-only access to national hotspot maps and confirmed counterfeit reports with consumer personal data removed.
            </p>
          </div>
          <button
            onClick={() => signInWithGoogle()}
            className="w-full min-h-[48px] rounded-xl bg-[#042326] text-[#C6FF00] font-semibold text-sm hover:bg-[#0A383C] transition-colors cursor-pointer"
          >
            Sign in with Google
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#042326]">Regulator Hotspot Portal</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Read-only market surveillance · Consumer personal data is excluded
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            className="min-h-[40px] rounded-lg border border-[#DCE3E0] bg-white px-3 text-xs font-medium text-[#042326]"
          >
            <option value="all">All states</option>
            <option value="Lagos">Lagos</option>
            <option value="Abuja FCT">Abuja FCT</option>
            <option value="Kano">Kano</option>
            <option value="Anambra">Anambra</option>
            <option value="Rivers">Rivers</option>
            <option value="Oyo">Oyo</option>
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="min-h-[40px] rounded-lg border border-[#DCE3E0] bg-white px-3 text-xs font-medium text-[#042326]"
          >
            <option value="all">All categories</option>
            <option value="Pharmaceutical">Pharmaceutical</option>
            <option value="Food & Beverage">Food & Beverage</option>
            <option value="Personal Care">Personal Care</option>
          </select>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#EAEFED]">
            <button
              onClick={() => setHeatmap(true)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                heatmap ? 'bg-white text-[#042326] shadow-sm' : 'text-slate-600'
              }`}
            >
              <Flame className="w-3.5 h-3.5" /> Density
            </button>
            <button
              onClick={() => setHeatmap(false)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                !heatmap ? 'bg-white text-[#042326] shadow-sm' : 'text-slate-600'
              }`}
            >
              <Layers className="w-3.5 h-3.5" /> Pins
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 rounded-2xl bg-white dark:bg-[#07292C] border border-[#DCE3E0] dark:border-[#1B4246] p-4">
          <Suspense
            fallback={
              <div className="h-[380px] w-full rounded-xl bg-[#EAEFED] dark:bg-[#0A383C] animate-pulse flex items-center justify-center text-xs text-slate-500">
                Loading hotspot map...
              </div>
            }
          >
            <LeafletMap
              center={[8.2, 5.5]}
              zoom={6}
              markers={markers}
              heatmapMode={heatmap}
              className="h-[380px] w-full rounded-xl overflow-hidden border border-[#DCE3E0] dark:border-[#1B4246]"
              ariaLabel="Regulator surveillance hotspot map"
            />
          </Suspense>
        </div>
        <div className="lg:col-span-4 rounded-2xl bg-white dark:bg-[#07292C] border border-[#DCE3E0] dark:border-[#1B4246] p-5 space-y-3">
          <h2 className="text-sm font-bold text-[#042326]">Hotspot LGAs</h2>
          {loading ? (
            <div className="py-10 text-center text-xs text-slate-500">Loading hotspots...</div>
          ) : (
            <div className="divide-y divide-[#ECEFED]">
              {hotspots.map((h) => (
                <div key={`${h.state}-${h.lga}`} className="py-3 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-semibold text-[#042326]">{h.lga}</div>
                    <div className="text-slate-500">{h.state}</div>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <div className="font-bold text-[#B91C1C]">{h.confirmed} confirmed</div>
                    <div className="text-slate-500">{h.reports} total</div>
                  </div>
                </div>
              ))}
              {hotspots.length === 0 && (
                <p className="py-6 text-center text-xs text-slate-500">No hotspots for this filter.</p>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="rounded-2xl bg-white border border-[#DCE3E0] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#ECEFED]">
          <h2 className="text-sm font-bold text-[#042326]">Confirmed & Active Surveillance Reports</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F6F8F7] text-slate-500 border-b border-[#ECEFED]">
              <tr>
                <th className="py-3 px-4 font-semibold">Report ID</th>
                <th className="py-3 px-4 font-semibold">Product</th>
                <th className="py-3 px-4 font-semibold">Category</th>
                <th className="py-3 px-4 font-semibold">Batch</th>
                <th className="py-3 px-4 font-semibold">LGA / State</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold text-right">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECEFED]">
              {reports.map((r) => (
                <tr key={r.referenceCode}>
                  <td className="py-3 px-4 font-mono font-semibold text-[#042326]">{r.referenceCode}</td>
                  <td className="py-3 px-4 font-medium text-[#042326]">{r.productName}</td>
                  <td className="py-3 px-4 text-slate-600">{r.category ?? '—'}</td>
                  <td className="py-3 px-4 font-mono text-slate-600">{r.batchNumber ?? '—'}</td>
                  <td className="py-3 px-4 text-slate-600">{r.lga}, {r.state}</td>
                  <td className="py-3 px-4 font-semibold capitalize text-[#042326]">{r.status.replace('_', ' ')}</td>
                  <td className="py-3 px-4 text-right text-slate-500 tabular-nums">{formatRelativeDate(r.createdAt)}</td>
                </tr>
              ))}
              {reports.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">No reports match your selected filters.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
