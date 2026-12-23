import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, MapPin, ShieldCheck, AlertTriangle, Loader2 } from 'lucide-react';
import type { MapMarkerPoint } from './LeafletMap.tsx';
import { formatRelativeDate } from '../lib/utils.ts';

const LeafletMap = lazy(() =>
  import('./LeafletMap.tsx').then((m) => ({ default: m.LeafletMap })),
);

interface NearbyCluster {
  geohash: string;
  lat: number;
  lng: number;
  state: string;
  lga: string;
  count: number;
  confirmed: number;
  store_types: string[];
  latest_at: string;
  distance_km: number;
  label: string;
}

interface NearbyReportsViewProps {
  geo: { lat: number; lng: number } | null;
  onBack: () => void;
}

export const NearbyReportsView: React.FC<NearbyReportsViewProps> = ({ geo, onBack }) => {
  const [radiusKm, setRadiusKm] = useState(50);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [clusters, setClusters] = useState<NearbyCluster[]>([]);
  const [heatmap, setHeatmap] = useState(false);

  const centerLat = geo?.lat ?? 6.5244;
  const centerLng = geo?.lng ?? 3.3792;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(
      `/api/reports/nearby?lat=${encodeURIComponent(centerLat)}&lng=${encodeURIComponent(centerLng)}&radius=${radiusKm}`,
    )
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error ?? 'Could not load nearby reports.');
        return json;
      })
      .then((json) => {
        if (!cancelled) setClusters(json.clusters ?? []);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to reach server right now.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [centerLat, centerLng, radiusKm]);

  const markers: MapMarkerPoint[] = useMemo(
    () =>
      clusters.map((c) => ({
        id: c.geohash,
        lat: c.lat,
        lng: c.lng,
        label: `${c.lga}, ${c.state} · ${c.label}`,
        sublabel: `${c.count} report${c.count === 1 ? '' : 's'} · ${c.distance_km} km away`,
        count: c.count,
        severity: c.confirmed > 0 ? 'confirmed' : 'investigating',
      })),
    [clusters],
  );

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-[#042326] dark:hover:text-[#C6FF00] cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to verify
        </button>

        <div className="flex items-center gap-2">
          <label htmlFor="nearby-radius" className="text-xs font-medium text-slate-600 dark:text-slate-300">
            Distance
          </label>
          <select
            id="nearby-radius"
            value={radiusKm}
            onChange={(e) => setRadiusKm(Number(e.target.value))}
            className="min-h-[38px] rounded-lg border border-[#DCE3E0] dark:border-[#1B4246] bg-white dark:bg-[#07292C] px-2.5 text-xs font-semibold text-[#042326] dark:text-white"
          >
            <option value={15}>15 km</option>
            <option value={50}>50 km</option>
            <option value={150}>150 km</option>
            <option value={400}>400 km</option>
          </select>
        </div>
      </div>

      <div className="space-y-1.5">
        <h1 className="text-2xl font-bold text-[#042326] dark:text-white">Nearby community reports</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300 max-w-2xl">
          {geo
            ? 'Grouped around rough neighborhood areas near you. Exact shopper locations and store accusations are never shown publicly.'
            : 'Location access is off, so we are showing rough areas around Lagos. Enable location to center on your city.'}
        </p>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 px-4 py-3 text-sm text-red-800 dark:text-red-200">
          {error}
        </div>
      )}

      <div className="rounded-2xl bg-white dark:bg-[#07292C] border border-[#DCE3E0] dark:border-[#1B4246] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
            <ShieldCheck className="w-4 h-4 text-[#15803D] shrink-0" />
            <span>Approximate area grid — zero personal data exposed</span>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F1F5F3] dark:bg-[#042326]">
            <button
              type="button"
              onClick={() => setHeatmap(false)}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                !heatmap
                  ? 'bg-white dark:bg-[#0A383C] text-[#042326] dark:text-[#C6FF00] shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Clusters
            </button>
            <button
              type="button"
              onClick={() => setHeatmap(true)}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                heatmap
                  ? 'bg-white dark:bg-[#0A383C] text-[#042326] dark:text-[#C6FF00] shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Heatmap
            </button>
          </div>
        </div>

        <Suspense
          fallback={
            <div className="h-[340px] w-full rounded-xl bg-[#EAEFED] dark:bg-[#0A383C] animate-pulse flex items-center justify-center text-xs text-slate-500">
              Loading map...
            </div>
          }
        >
          <LeafletMap
            center={[centerLat, centerLng]}
            zoom={10}
            markers={markers}
            heatmapMode={heatmap}
            className="h-[340px] w-full rounded-xl overflow-hidden border border-[#DCE3E0] dark:border-[#1B4246]"
            ariaLabel="Map of anonymized nearby counterfeit report areas"
          />
        </Suspense>
      </div>

      <div className="rounded-2xl bg-white dark:bg-[#07292C] border border-[#DCE3E0] dark:border-[#1B4246] p-5 space-y-3">
        <h2 className="text-sm font-bold text-[#042326] dark:text-white">
          Areas within {radiusKm} km ({clusters.length})
        </h2>

        {loading ? (
          <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-300">
            <Loader2 className="w-4 h-4 animate-spin" />
            Finding nearby reports...
          </div>
        ) : clusters.length === 0 ? (
          <div className="py-8 text-center space-y-1.5">
            <MapPin className="w-6 h-6 text-slate-300 dark:text-slate-600 mx-auto" />
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No grouped reports found within {radiusKm} km. Try widening your distance filter.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#ECEFED] dark:divide-[#1B4246]">
            {clusters.map((c) => (
              <div key={c.geohash} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                      c.confirmed > 0
                        ? 'bg-[#FEE2E2] text-[#B91C1C] dark:bg-red-950/60 dark:text-red-300'
                        : 'bg-[#FEF3C7] text-[#B45309] dark:bg-amber-950/60 dark:text-amber-300'
                    }`}
                  >
                    <AlertTriangle className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#042326] dark:text-white">
                      {c.lga}, {c.state}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {c.label} · {c.store_types.join(', ')} · updated {formatRelativeDate(c.latest_at)}
                    </div>
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums shrink-0">
                  <div className="text-sm font-bold text-[#042326] dark:text-[#C6FF00]">
                    {c.count} report{c.count === 1 ? '' : 's'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">{c.distance_km} km</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
