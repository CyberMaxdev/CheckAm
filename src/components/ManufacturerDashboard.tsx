import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Download,
  Loader2,
  MapPin,
  Plus,
  Search,
  ShieldAlert,
  X,
  LogOut,
  Flame,
  Layers,
  GitBranch,
  QrCode,
  Ban,
  History,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { authFetch, logOut, signInWithGoogle } from '../lib/firebase.ts';
import type { MapMarkerPoint } from './LeafletMap.tsx';
import { formatNumber, formatRelativeDate } from '../lib/utils.ts';

const LeafletMap = lazy(() =>
  import('./LeafletMap.tsx').then((m) => ({ default: m.LeafletMap })),
);
const ScanVolumeChart = lazy(() =>
  import('./ScanVolumeChart.tsx').then((m) => ({ default: m.ScanVolumeChart })),
);

interface DashboardProps {
  firebaseUser: User | null;
  authLoading: boolean;
}

interface Kpis {
  totalScans: number;
  genuineRate: number;
  suspiciousRate: number;
  openReports: number;
  confirmedFakes: number;
  activeRecalls: number;
}

interface ReportItem {
  id: string;
  referenceCode: string;
  productName: string;
  batchNumber: string | null;
  storeType: string;
  description: string;
  photoUrls: string[];
  lat: number | null;
  lng: number | null;
  region: string;
  lga: string;
  status: string;
  createdAt: string;
}

interface ProductItem {
  id: string;
  name: string;
  brand: string;
  category: string;
  gtin: string;
  nafdacNumber: string;
  imageUrl: string | null;
  status: string;
  batches: Array<{
    id: string;
    batchNumber: string;
    manufacturedOn: string;
    expiresOn: string;
    quantity: number;
    status: string;
    unitCount: number;
    totalScans: number;
  }>;
}

interface StoreItem {
  id: string;
  name: string;
  storeType: string;
  address: string;
  lga: string;
  state: string;
  lat: number;
  lng: number;
  verification: string;
  totalReports: number;
  confirmedReports: number;
  trustIndicator: 'trusted' | 'watch' | 'high_risk';
}

interface RecallItem {
  id: string;
  reason: string;
  severity: string;
  status: string;
  issuedAt: string;
  batchId: string;
  batchNumber: string;
  productName: string;
  brand: string;
}

interface AuditEventItem {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

type DashTab = 'overview' | 'reports' | 'products' | 'stores' | 'recalls' | 'audit';

const STATUS_STYLE: Record<string, string> = {
  received: 'text-slate-700 dark:text-slate-300',
  investigating: 'text-[#B45309] dark:text-amber-400',
  confirmed: 'text-[#B91C1C] dark:text-red-400',
  action_taken: 'text-[#15803D] dark:text-emerald-400',
  disputed: 'text-amber-700 dark:text-amber-300',
  dismissed: 'text-slate-500 dark:text-slate-400',
};

export const ManufacturerDashboard: React.FC<DashboardProps> = ({
  firebaseUser,
  authLoading,
}) => {
  const [tab, setTab] = useState<DashTab>('overview');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [heatmapMode, setHeatmapMode] = useState(false);

  const [kpis, setKpis] = useState<Kpis | null>(null);
  const [regionBreakdown, setRegionBreakdown] = useState<
    Array<{ region: string; genuine: number; suspicious: number; fake: number }>
  >([]);
  const [clusters, setClusters] = useState<
    Array<{ key: string; state: string; lga: string; lat: number; lng: number; count: number; confirmed: number }>
  >([]);
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [stores, setStores] = useState<StoreItem[]>([]);
  const [recalls, setRecalls] = useState<RecallItem[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEventItem[]>([]);

  // Filters (shared across map + reports queue)
  const [statusFilter, setStatusFilter] = useState('all');
  const [regionFilter, setRegionFilter] = useState('all');
  const [productFilter, setProductFilter] = useState('all');
  const [batchFilter, setBatchFilter] = useState('');
  const [storeFilter, setStoreFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [searchFilter, setSearchFilter] = useState('');

  // Detail & modals
  const [selectedReport, setSelectedReport] = useState<{
    report: ReportItem & {
      submittedCode?: string;
      disputeReason?: string | null;
      location?: { storeName?: string; storeAddress?: string } | null;
      statusHistory?: Array<{ status: string; note: string; timestamp: string }>;
    };
    relatedScans: Array<{ id: string; channel: string; result: string; riskScore: number; region: string | null; lga: string | null; scannedAt: string }>;
  } | null>(null);
  const [disputeReason, setDisputeReason] = useState('');
  const [showDisputeInput, setShowDisputeInput] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const [traceData, setTraceData] = useState<{
    batch: { id: string; batchNumber: string; status: string; manufacturedOn: string; expiresOn: string; quantity: number };
    product: { name: string; brand: string; nafdacNumber: string };
    distribution: Array<{ id: string; region: string; quantity: number; storeName: string | null; shippedAt: string }>;
    scans: Array<{ id: string; channel: string; result: string; riskScore: number; region: string | null; lga: string | null; scannedAt: string }>;
    reports: Array<{ id: string; referenceCode: string; status: string; storeType: string; region: string; lga: string; createdAt: string }>;
  } | null>(null);

  const [generatedCodes, setGeneratedCodes] = useState<{
    batchNumber: string;
    units: Array<{ serial: string; qrToken: string; pin: string }>;
  } | null>(null);

  const [newProductForm, setNewProductForm] = useState({ name: '', brand: '', category: 'Pharmaceutical', gtin: '', nafdac_number: '' });
  const [showProductForm, setShowProductForm] = useState(false);
  const [recallForm, setRecallForm] = useState({ batch_id: '', reason: '', severity: 'high' });

  const buildFilterQuery = useCallback(() => {
    const qs = new URLSearchParams();
    if (statusFilter !== 'all') qs.set('status', statusFilter);
    if (regionFilter !== 'all') {
      qs.set('region', regionFilter);
      qs.set('state', regionFilter);
    }
    if (productFilter !== 'all') qs.set('productId', productFilter);
    if (batchFilter.trim()) qs.set('batch', batchFilter.trim());
    if (storeFilter !== 'all') qs.set('storeId', storeFilter);
    if (dateFrom) qs.set('dateFrom', dateFrom);
    if (dateTo) qs.set('dateTo', dateTo);
    return qs.toString();
  }, [statusFilter, regionFilter, productFilter, batchFilter, storeFilter, dateFrom, dateTo]);

  const loadAll = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const qs = buildFilterQuery();
      const suffix = qs ? `?${qs}` : '';
      const [anRes, hmRes, rpRes, prRes, stRes, rcRes, auRes] = await Promise.all([
        authFetch('/api/analytics/scans'),
        authFetch(`/api/analytics/heatmap${suffix}`),
        authFetch(`/api/reports${suffix}`),
        authFetch('/api/products'),
        authFetch('/api/stores'),
        authFetch('/api/recalls'),
        authFetch('/api/audit-events'),
      ]);

      if (!anRes.ok) {
        const j = await anRes.json().catch(() => ({}));
        throw new Error(j.error ?? 'Failed to load dashboard data.');
      }

      const an = await anRes.json();
      const hm = await hmRes.json();
      const rp = await rpRes.json();
      const pr = await prRes.json();
      const st = await stRes.json();
      const rc = await rcRes.json();
      const au = auRes.ok ? await auRes.json() : { events: [] };

      setKpis(an.kpis);
      setRegionBreakdown(an.regionBreakdown ?? []);
      setClusters(hm.clusters ?? []);
      setReports(rp.reports ?? []);
      setProducts(pr.products ?? []);
      setStores(st.stores ?? []);
      setRecalls(rc.recalls ?? []);
      setAuditEvents(au.events ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser, buildFilterQuery]);

  useEffect(() => {
    if (firebaseUser) loadAll();
  }, [firebaseUser, loadAll]);

  const filteredReports = useMemo(() => {
    return reports.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (regionFilter !== 'all' && r.region !== regionFilter) return false;
      if (searchFilter.trim()) {
        const q = searchFilter.toLowerCase();
        return (
          r.referenceCode.toLowerCase().includes(q) ||
          (r.productName ?? '').toLowerCase().includes(q) ||
          (r.batchNumber ?? '').toLowerCase().includes(q) ||
          r.lga.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [reports, statusFilter, regionFilter, searchFilter]);

  const mapMarkers: MapMarkerPoint[] = useMemo(() => {
    return clusters.map((c) => ({
      id: c.key,
      lat: c.lat,
      lng: c.lng,
      label: `${c.lga}, ${c.state}`,
      sublabel: `${c.count} report${c.count === 1 ? '' : 's'} · ${c.confirmed} confirmed`,
      count: c.count,
      severity: c.confirmed > 0 ? 'confirmed' : 'investigating',
    }));
  }, [clusters]);

  const allBatches = useMemo(
    () =>
      products.flatMap((p) =>
        p.batches.map((b) => ({
          id: b.id,
          label: `${p.name} — ${b.batchNumber} (${b.status})`,
          batchNumber: b.batchNumber,
          status: b.status,
        })),
      ),
    [products],
  );

  const openReportDetail = async (id: string) => {
    try {
      const res = await authFetch(`/api/reports/${id}`);
      if (!res.ok) throw new Error('Failed to load report details.');
      const json = await res.json();
      setSelectedReport(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open report.');
    }
  };

  const updateReportStatus = async (
    id: string,
    status: string,
    note: string,
    disputeReasonText?: string,
  ) => {
    setActionBusy(true);
    try {
      const res = await authFetch(`/api/reports/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          note,
          ...(disputeReasonText ? { dispute_reason: disputeReasonText } : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? 'Failed to update status.');
      setShowDisputeInput(false);
      setDisputeReason('');
      await loadAll();
      await openReportDetail(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const openBatchTrace = async (batchId: string) => {
    try {
      const res = await authFetch(`/api/batches/${batchId}/trace`);
      if (!res.ok) throw new Error('Unable to load batch trace.');
      setTraceData(await res.json());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to trace batch.');
    }
  };

  const handleGenerateCodes = async (batchId: string, batchNumber: string) => {
    setActionBusy(true);
    try {
      const res = await authFetch(`/api/batches/${batchId}/units:generate`, {
        method: 'POST',
        body: JSON.stringify({ count: 10 }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'Failed to generate codes.');
      setGeneratedCodes({ batchNumber, units: json.units ?? [] });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Code generation failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleExportCsv = async () => {
    try {
      const res = await authFetch('/api/reports/export/csv');
      if (!res.ok) throw new Error('Export failed.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'checkam-reports.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not export CSV.');
    }
  };

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionBusy(true);
    try {
      const res = await authFetch('/api/products', {
        method: 'POST',
        body: JSON.stringify(newProductForm),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'Could not create product.');
      setShowProductForm(false);
      setNewProductForm({ name: '', brand: '', category: 'Pharmaceutical', gtin: '', nafdac_number: '' });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create product.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleCreateRecall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recallForm.batch_id || !recallForm.reason.trim()) return;
    setActionBusy(true);
    try {
      const res = await authFetch('/api/recalls', {
        method: 'POST',
        body: JSON.stringify(recallForm),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'Could not issue recall.');
      setRecallForm({ batch_id: '', reason: '', severity: 'high' });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not issue recall.');
    } finally {
      setActionBusy(false);
    }
  };

  if (authLoading) {
    return (
      <div className="max-w-6xl mx-auto px-4 py-16 flex items-center justify-center gap-2 text-slate-600">
        <Loader2 className="w-5 h-5 animate-spin" />
        Checking sign-in session...
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <div className="max-w-md mx-auto px-4 py-16">
        <div className="rounded-3xl bg-white border border-[#DCE3E0] p-8 text-center space-y-5 shadow-sm">
          <div className="w-14 h-14 rounded-2xl bg-[#042326] flex items-center justify-center mx-auto">
            <ShieldAlert className="w-7 h-7 text-[#C6FF00]" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-bold text-[#042326]">Brand Operations Portal</h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Sign in with Google to review counterfeit reports, inspect hotspot maps, trace batches, generate QR/PIN codes, and manage recalls.
            </p>
          </div>
          <button
            onClick={() => signInWithGoogle()}
            className="w-full min-h-[48px] rounded-xl bg-[#042326] text-[#C6FF00] font-semibold text-sm hover:bg-[#0A383C] transition-colors cursor-pointer"
          >
            Sign in with Google
          </button>
          <p className="text-xs text-slate-500">
            Consumers do not need an account to scan or report products.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#042326]">Manufacturer Dashboard</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Signed in as {firebaseUser.email} · PharmaCare Solutions Nigeria Ltd
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 min-h-[40px] rounded-lg border border-[#DCE3E0] bg-white px-3.5 text-xs font-semibold text-[#042326] hover:bg-[#F6F8F7] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            onClick={() => logOut()}
            className="inline-flex items-center gap-1.5 min-h-[40px] rounded-lg border border-[#DCE3E0] bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-[#F6F8F7] cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-red-800 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Total scans', value: kpis ? formatNumber(kpis.totalScans) : '—' },
          { label: 'Genuine rate', value: kpis ? `${kpis.genuineRate}%` : '—', tone: 'text-[#15803D]' },
          { label: 'Suspicious / Fake', value: kpis ? `${kpis.suspiciousRate}%` : '—', tone: 'text-[#B45309]' },
          { label: 'Open reports', value: kpis ? formatNumber(kpis.openReports) : '—' },
          { label: 'Confirmed fakes', value: kpis ? formatNumber(kpis.confirmedFakes) : '—', tone: 'text-[#B91C1C]' },
          { label: 'Active recalls', value: kpis ? formatNumber(kpis.activeRecalls) : '—', tone: 'text-[#7E22CE]' },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-xl bg-white border border-[#DCE3E0] p-4">
            <div className="text-xs text-slate-500">{kpi.label}</div>
            <div className={`text-2xl font-bold tabular-nums font-mono mt-1 ${kpi.tone ?? 'text-[#042326]'}`}>
              {kpi.value}
            </div>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1 bg-[#EAEFED] dark:bg-[#07292C] rounded-xl overflow-x-auto w-fit max-w-full">
        {(
          [
            { id: 'overview', label: 'Overview & Map' },
            { id: 'reports', label: `Reports (${reports.length})` },
            { id: 'products', label: 'Products & Batches' },
            { id: 'stores', label: 'Stores & Trust' },
            { id: 'recalls', label: 'Recalls' },
            { id: 'audit', label: 'Audit Log' },
          ] as Array<{ id: DashTab; label: string }>
        ).map((item) => (
          <button
            key={item.id}
            onClick={() => setTab(item.id)}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              tab === item.id
                ? 'bg-white dark:bg-[#0A383C] text-[#042326] dark:text-[#C6FF00] shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-[#042326] dark:hover:text-white'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Shared Map & Queue Filters */}
      {(tab === 'overview' || tab === 'reports') && (
        <div className="rounded-xl bg-white dark:bg-[#07292C] border border-[#DCE3E0] dark:border-[#1B4246] p-3 grid grid-cols-2 md:grid-cols-6 gap-2.5">
          <select
            aria-label="Filter by product"
            value={productFilter}
            onChange={(e) => setProductFilter(e.target.value)}
            className="min-h-[38px] rounded-lg border border-[#DCE3E0] dark:border-[#1B4246] px-2.5 text-xs bg-white dark:bg-[#042326] text-[#042326] dark:text-white"
          >
            <option value="all">All products</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <input
            aria-label="Filter by batch number"
            type="text"
            value={batchFilter}
            onChange={(e) => setBatchFilter(e.target.value)}
            placeholder="Batch (e.g. PNC-2026)"
            className="min-h-[38px] rounded-lg border border-[#DCE3E0] dark:border-[#1B4246] px-2.5 text-xs font-mono bg-white dark:bg-[#042326] text-[#042326] dark:text-white"
          />
          <select
            aria-label="Filter by store"
            value={storeFilter}
            onChange={(e) => setStoreFilter(e.target.value)}
            className="min-h-[38px] rounded-lg border border-[#DCE3E0] dark:border-[#1B4246] px-2.5 text-xs bg-white dark:bg-[#042326] text-[#042326] dark:text-white"
          >
            <option value="all">All stores</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-h-[38px] rounded-lg border border-[#DCE3E0] dark:border-[#1B4246] px-2.5 text-xs bg-white dark:bg-[#042326] text-[#042326] dark:text-white"
          >
            <option value="all">All statuses</option>
            <option value="received">Received</option>
            <option value="investigating">Investigating</option>
            <option value="confirmed">Confirmed</option>
            <option value="action_taken">Action taken</option>
            <option value="disputed">Disputed</option>
            <option value="dismissed">Dismissed</option>
          </select>
          <input
            aria-label="Start date"
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="min-h-[38px] rounded-lg border border-[#DCE3E0] dark:border-[#1B4246] px-2.5 text-xs bg-white dark:bg-[#042326] text-[#042326] dark:text-white"
          />
          <input
            aria-label="End date"
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="min-h-[38px] rounded-lg border border-[#DCE3E0] dark:border-[#1B4246] px-2.5 text-xs bg-white dark:bg-[#042326] text-[#042326] dark:text-white"
          />
        </div>
      )}

      {loading && !kpis ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6" aria-busy="true" aria-label="Loading dashboard">
          <div className="lg:col-span-7 h-[420px] rounded-2xl bg-[#EAEFED] dark:bg-[#07292C] animate-pulse" />
          <div className="lg:col-span-5 h-[420px] rounded-2xl bg-[#EAEFED] dark:bg-[#07292C] animate-pulse" />
        </div>
      ) : null}

      {/* OVERVIEW & MAP */}
      {tab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 rounded-2xl bg-white dark:bg-[#07292C] border border-[#DCE3E0] dark:border-[#1B4246] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#042326] dark:text-white">Geospatial Report Map</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Server-side geohash clusters across Nigeria — exact consumer GPS stays private
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F1F5F3] dark:bg-[#042326]">
                <button
                  onClick={() => setHeatmapMode(false)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                    !heatmapMode
                      ? 'bg-white dark:bg-[#0A383C] text-[#042326] dark:text-[#C6FF00] shadow-sm'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" /> Clusters
                </button>
                <button
                  onClick={() => setHeatmapMode(true)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                    heatmapMode
                      ? 'bg-white dark:bg-[#0A383C] text-[#042326] dark:text-[#C6FF00] shadow-sm'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Flame className="w-3.5 h-3.5" /> Heatmap
                </button>
              </div>
            </div>
            <Suspense
              fallback={
                <div className="h-[360px] w-full rounded-xl bg-[#EAEFED] dark:bg-[#0A383C] animate-pulse flex items-center justify-center text-xs text-slate-500">
                  Loading map...
                </div>
              }
            >
              <LeafletMap
                center={[7.8, 5.2]}
                zoom={6}
                markers={mapMarkers}
                heatmapMode={heatmapMode}
                className="h-[360px] w-full rounded-xl overflow-hidden border border-[#DCE3E0] dark:border-[#1B4246]"
                ariaLabel="Manufacturer report hotspot map"
              />
            </Suspense>
          </div>

          <div className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#07292C] border border-[#DCE3E0] dark:border-[#1B4246] p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-[#042326] dark:text-white">Scans by State</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Genuine, suspicious, and fake/recalled volumes</p>
            </div>
            <div className="h-[260px] w-full">
              <Suspense
                fallback={
                  <div className="h-full w-full rounded-xl bg-[#EAEFED] dark:bg-[#0A383C] animate-pulse" />
                }
              >
                <ScanVolumeChart data={regionBreakdown} />
              </Suspense>
            </div>
            <div className="border-t border-[#ECEFED] dark:border-[#1B4246] pt-3 space-y-2">
              <div className="text-xs font-bold text-slate-500 dark:text-slate-400">Top hotspot LGAs</div>
              {clusters.slice(0, 4).map((c) => (
                <div key={c.key} className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#042326] dark:text-white">{c.lga}, {c.state}</span>
                  <span className="font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                    {c.count} reports · {c.confirmed} confirmed
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* REPORTS QUEUE */}
      {tab === 'reports' && (
        <div className="rounded-2xl bg-white border border-[#DCE3E0] overflow-hidden">
          <div className="p-4 border-b border-[#ECEFED] flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                placeholder="Search report ID, product, batch, or LGA..."
                className="w-full min-h-[40px] rounded-lg border border-[#DCE3E0] pl-9 pr-3 text-xs focus:outline-none focus:ring-2 focus:ring-[#042326]"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="min-h-[40px] rounded-lg border border-[#DCE3E0] px-3 text-xs font-medium text-[#042326] bg-white"
            >
              <option value="all">All statuses</option>
              <option value="received">Received</option>
              <option value="investigating">Investigating</option>
              <option value="confirmed">Confirmed</option>
              <option value="action_taken">Action taken</option>
              <option value="dismissed">Dismissed</option>
            </select>
            <select
              value={regionFilter}
              onChange={(e) => setRegionFilter(e.target.value)}
              className="min-h-[40px] rounded-lg border border-[#DCE3E0] px-3 text-xs font-medium text-[#042326] bg-white"
            >
              <option value="all">All states</option>
              {Array.from(new Set(reports.map((r) => r.region))).map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F6F8F7] text-slate-500 border-b border-[#ECEFED]">
                <tr>
                  <th className="py-3 px-4 font-semibold">Report ID</th>
                  <th className="py-3 px-4 font-semibold">Product</th>
                  <th className="py-3 px-4 font-semibold">Batch</th>
                  <th className="py-3 px-4 font-semibold">Location</th>
                  <th className="py-3 px-4 font-semibold">Store type</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                  <th className="py-3 px-4 font-semibold text-right">Submitted</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEFED]">
                {filteredReports.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => openReportDetail(r.id)}
                    className="hover:bg-[#F6F8F7] cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-4 font-mono font-semibold text-[#042326]">{r.referenceCode}</td>
                    <td className="py-3 px-4 font-medium text-[#042326]">{r.productName}</td>
                    <td className="py-3 px-4 font-mono text-slate-600">{r.batchNumber ?? '—'}</td>
                    <td className="py-3 px-4 text-slate-600">{r.lga}, {r.region}</td>
                    <td className="py-3 px-4 text-slate-600 capitalize">{r.storeType}</td>
                    <td className={`py-3 px-4 font-semibold capitalize ${STATUS_STYLE[r.status] ?? 'text-slate-600'}`}>
                      {r.status.replace('_', ' ')}
                    </td>
                    <td className="py-3 px-4 text-right text-slate-500 tabular-nums">
                      {formatRelativeDate(r.createdAt)}
                    </td>
                  </tr>
                ))}
                {filteredReports.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-500">
                      No reports match your current filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* PRODUCTS & BATCHES */}
      {tab === 'products' && (
        <div className="space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#042326]">Product Registry & Batches</h2>
            <button
              onClick={() => setShowProductForm((v) => !v)}
              className="inline-flex items-center gap-1.5 min-h-[40px] rounded-xl bg-[#042326] px-4 text-xs font-semibold text-[#C6FF00] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add product
            </button>
          </div>

          {showProductForm && (
            <form onSubmit={handleCreateProduct} className="rounded-2xl bg-white border border-[#DCE3E0] p-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input required placeholder="Product name" value={newProductForm.name} onChange={(e) => setNewProductForm({ ...newProductForm, name: e.target.value })} className="min-h-[42px] rounded-lg border border-[#DCE3E0] px-3 text-xs" />
              <input required placeholder="Brand" value={newProductForm.brand} onChange={(e) => setNewProductForm({ ...newProductForm, brand: e.target.value })} className="min-h-[42px] rounded-lg border border-[#DCE3E0] px-3 text-xs" />
              <select value={newProductForm.category} onChange={(e) => setNewProductForm({ ...newProductForm, category: e.target.value })} className="min-h-[42px] rounded-lg border border-[#DCE3E0] px-3 text-xs bg-white">
                <option>Pharmaceutical</option>
                <option>Food & Beverage</option>
                <option>Personal Care</option>
                <option>Electronics</option>
                <option>Agro-Chemical</option>
              </select>
              <input required placeholder="GTIN / Barcode" value={newProductForm.gtin} onChange={(e) => setNewProductForm({ ...newProductForm, gtin: e.target.value })} className="min-h-[42px] rounded-lg border border-[#DCE3E0] px-3 text-xs font-mono" />
              <input required placeholder="NAFDAC No. (e.g. A4-998811)" value={newProductForm.nafdac_number} onChange={(e) => setNewProductForm({ ...newProductForm, nafdac_number: e.target.value })} className="min-h-[42px] rounded-lg border border-[#DCE3E0] px-3 text-xs font-mono uppercase" />
              <button type="submit" disabled={actionBusy} className="min-h-[42px] rounded-lg bg-[#C6FF00] text-[#042326] font-bold text-xs cursor-pointer">
                Save product
              </button>
            </form>
          )}

          <div className="space-y-4">
            {products.map((p) => (
              <div key={p.id} className="rounded-2xl bg-white border border-[#DCE3E0] p-5 space-y-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    {p.imageUrl && (
                      <img src={p.imageUrl} alt={p.name} className="w-12 h-12 rounded-xl object-cover border border-[#ECEFED]" />
                    )}
                    <div>
                      <h3 className="text-sm font-bold text-[#042326]">{p.name}</h3>
                      <div className="text-xs text-slate-500">
                        {p.brand} · {p.category} · <span className="font-mono">NAFDAC {p.nafdacNumber}</span>
                      </div>
                    </div>
                  </div>
                </div>

                {p.batches.length > 0 && (
                  <div className="overflow-x-auto border-t border-[#ECEFED] pt-3">
                    <table className="w-full text-left text-xs">
                      <thead className="text-slate-500">
                        <tr>
                          <th className="py-2 pr-4 font-semibold">Batch</th>
                          <th className="py-2 pr-4 font-semibold">Expires</th>
                          <th className="py-2 pr-4 font-semibold">Status</th>
                          <th className="py-2 pr-4 font-semibold text-right">Units</th>
                          <th className="py-2 pr-4 font-semibold text-right">Scans</th>
                          <th className="py-2 font-semibold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#ECEFED]">
                        {p.batches.map((b) => (
                          <tr key={b.id}>
                            <td className="py-2.5 pr-4 font-mono font-semibold text-[#042326]">{b.batchNumber}</td>
                            <td className="py-2.5 pr-4 font-mono text-slate-600 tabular-nums">{b.expiresOn}</td>
                            <td className={`py-2.5 pr-4 font-semibold capitalize ${b.status === 'recalled' ? 'text-[#7E22CE]' : b.status === 'expired' ? 'text-[#B45309]' : 'text-[#15803D]'}`}>
                              {b.status}
                            </td>
                            <td className="py-2.5 pr-4 text-right font-mono tabular-nums">{b.unitCount}</td>
                            <td className="py-2.5 pr-4 text-right font-mono tabular-nums">{b.totalScans}</td>
                            <td className="py-2.5 text-right whitespace-nowrap">
                              <button
                                onClick={() => openBatchTrace(b.id)}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-[#042326] hover:underline mr-3 cursor-pointer"
                              >
                                <GitBranch className="w-3.5 h-3.5" /> Trace
                              </button>
                              <button
                                onClick={() => handleGenerateCodes(b.id, b.batchNumber)}
                                disabled={actionBusy}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-[#042326] hover:underline cursor-pointer"
                              >
                                <QrCode className="w-3.5 h-3.5" /> +10 Codes
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* STORES & TRUST */}
      {tab === 'stores' && (
        <div className="rounded-2xl bg-white border border-[#DCE3E0] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F6F8F7] text-slate-500 border-b border-[#ECEFED]">
                <tr>
                  <th className="py-3 px-4 font-semibold">Store</th>
                  <th className="py-3 px-4 font-semibold">Type</th>
                  <th className="py-3 px-4 font-semibold">Location</th>
                  <th className="py-3 px-4 font-semibold text-right">Reports</th>
                  <th className="py-3 px-4 font-semibold text-right">Confirmed</th>
                  <th className="py-3 px-4 font-semibold">Trust indicator</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEFED]">
                {stores.map((s) => (
                  <tr key={s.id}>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-[#042326]">{s.name}</div>
                      <div className="text-[11px] text-slate-500">{s.address}</div>
                    </td>
                    <td className="py-3 px-4 capitalize text-slate-600">{s.storeType}</td>
                    <td className="py-3 px-4 text-slate-600">{s.lga}, {s.state}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{s.totalReports}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{s.confirmedReports}</td>
                    <td className={`py-3 px-4 font-bold ${
                      s.trustIndicator === 'high_risk'
                        ? 'text-[#B91C1C]'
                        : s.trustIndicator === 'watch'
                          ? 'text-[#B45309]'
                          : 'text-[#15803D]'
                    }`}>
                      {s.trustIndicator === 'high_risk' ? 'High risk' : s.trustIndicator === 'watch' ? 'Watch' : 'Trusted'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* RECALLS */}
      {tab === 'recalls' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 rounded-2xl bg-white border border-[#DCE3E0] p-5 space-y-4">
            <h2 className="text-base font-bold text-[#042326]">Issue a Batch Recall</h2>
            <p className="text-xs text-slate-600">
              Recalling a batch immediately triggers purple consumer warnings on every future verification scan.
            </p>
            <form onSubmit={handleCreateRecall} className="space-y-3">
              <select
                required
                value={recallForm.batch_id}
                onChange={(e) => setRecallForm({ ...recallForm, batch_id: e.target.value })}
                className="w-full min-h-[42px] rounded-xl border border-[#DCE3E0] px-3 text-xs bg-white"
              >
                <option value="">Select batch to recall...</option>
                {allBatches.filter((b) => b.status !== 'recalled').map((b) => (
                  <option key={b.id} value={b.id}>{b.label}</option>
                ))}
              </select>
              <select
                value={recallForm.severity}
                onChange={(e) => setRecallForm({ ...recallForm, severity: e.target.value })}
                className="w-full min-h-[42px] rounded-xl border border-[#DCE3E0] px-3 text-xs bg-white"
              >
                <option value="critical">Critical safety risk</option>
                <option value="high">High severity</option>
                <option value="medium">Medium severity</option>
                <option value="low">Low / precautionary</option>
              </select>
              <textarea
                required
                rows={3}
                value={recallForm.reason}
                onChange={(e) => setRecallForm({ ...recallForm, reason: e.target.value })}
                placeholder="Reason for recall (e.g. packaging defect, potency variance, counterfeit infiltration)"
                className="w-full rounded-xl border border-[#DCE3E0] px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={actionBusy}
                className="w-full min-h-[44px] rounded-xl bg-[#7E22CE] text-white font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Ban className="w-4 h-4" />
                Issue Recall Alert
              </button>
            </form>
          </div>

          <div className="lg:col-span-7 rounded-2xl bg-white border border-[#DCE3E0] p-5 space-y-4">
            <h2 className="text-base font-bold text-[#042326]">Active & Past Recalls</h2>
            <div className="divide-y divide-[#ECEFED]">
              {recalls.map((rc) => (
                <div key={rc.id} className="py-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-bold text-[#042326]">{rc.productName}</div>
                    <span className="text-xs font-bold text-[#7E22CE] capitalize">{rc.severity} · {rc.status}</span>
                  </div>
                  <div className="text-xs font-mono text-slate-500">Batch {rc.batchNumber} · Issued {formatRelativeDate(rc.issuedAt)}</div>
                  <p className="text-xs text-slate-600 pt-1">{rc.reason}</p>
                </div>
              ))}
              {recalls.length === 0 && (
                <p className="py-8 text-center text-xs text-slate-500">No recalls recorded.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* AUDIT LOG */}
      {tab === 'audit' && (
        <div className="rounded-2xl bg-white dark:bg-[#07292C] border border-[#DCE3E0] dark:border-[#1B4246] overflow-hidden">
          <div className="px-5 py-4 border-b border-[#ECEFED] dark:border-[#1B4246] flex items-center gap-2">
            <History className="w-4 h-4 text-[#042326] dark:text-[#C6FF00]" />
            <h2 className="text-sm font-bold text-[#042326] dark:text-white">
              Status & Security Audit Log ({auditEvents.length})
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F6F8F7] dark:bg-[#042326] text-slate-500 dark:text-slate-400 border-b border-[#ECEFED] dark:border-[#1B4246]">
                <tr>
                  <th className="py-3 px-4 font-semibold">Action</th>
                  <th className="py-3 px-4 font-semibold">Entity</th>
                  <th className="py-3 px-4 font-semibold">Summary</th>
                  <th className="py-3 px-4 font-semibold text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEFED] dark:divide-[#1B4246]">
                {auditEvents.map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-3 px-4 font-mono font-semibold text-[#042326] dark:text-[#C6FF00]">
                      {ev.action}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                      {ev.entityType}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                      {typeof ev.metadata?.referenceCode === 'string' ? ev.metadata.referenceCode : ''}
                      {typeof ev.metadata?.newStatus === 'string' ? ` → ${ev.metadata.newStatus}` : ''}
                      {typeof ev.metadata?.disputeReason === 'string' ? ` (${ev.metadata.disputeReason})` : ''}
                      {typeof ev.metadata?.batchNumber === 'string' ? `Batch ${ev.metadata.batchNumber}` : ''}
                    </td>
                    <td className="py-3 px-4 text-right text-slate-500 dark:text-slate-400 tabular-nums">
                      {formatRelativeDate(ev.createdAt)}
                    </td>
                  </tr>
                ))}
                {auditEvents.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-500 dark:text-slate-400">
                      No audit events recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* REPORT DETAIL MODAL */}
      {selectedReport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#042326]/65 p-4">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white shadow-2xl border border-[#DCE3E0]">
            <div className="sticky top-0 bg-white border-b border-[#ECEFED] px-5 py-4 flex items-center justify-between z-10">
              <div>
                <div className="font-mono text-xs text-slate-500">{selectedReport.report.referenceCode}</div>
                <h3 className="text-base font-bold text-[#042326]">{selectedReport.report.productName}</h3>
              </div>
              <button onClick={() => setSelectedReport(null)} className="p-2 rounded-lg hover:bg-slate-100 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <div className="p-5 space-y-5">
              {/* Photos */}
              <div className="grid grid-cols-3 gap-3">
                {selectedReport.report.photoUrls.map((url, idx) => (
                  <img key={idx} src={url} alt={`Evidence ${idx + 1}`} className="aspect-square rounded-xl object-cover border border-[#DCE3E0]" />
                ))}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs border-y border-[#ECEFED] py-3">
                <div><div className="text-slate-500">Status</div><div className="font-bold capitalize">{selectedReport.report.status.replace('_', ' ')}</div></div>
                <div><div className="text-slate-500">Batch</div><div className="font-mono font-semibold">{selectedReport.report.batchNumber ?? '—'}</div></div>
                <div><div className="text-slate-500">Store type</div><div className="capitalize font-semibold">{selectedReport.report.storeType}</div></div>
                <div><div className="text-slate-500">Location</div><div className="font-semibold">{selectedReport.report.lga}, {selectedReport.report.region}</div></div>
              </div>

              {selectedReport.report.description && (
                <p className="text-sm text-slate-700 leading-relaxed">{selectedReport.report.description}</p>
              )}

              {selectedReport.report.lat != null && selectedReport.report.lng != null && (
                <Suspense
                  fallback={
                    <div className="h-[180px] w-full rounded-xl bg-[#EAEFED] dark:bg-[#0A383C] animate-pulse" />
                  }
                >
                  <LeafletMap
                    center={[selectedReport.report.lat, selectedReport.report.lng]}
                    zoom={13}
                    markers={[{
                      id: selectedReport.report.id,
                      lat: selectedReport.report.lat,
                      lng: selectedReport.report.lng,
                      label: selectedReport.report.referenceCode,
                      sublabel: selectedReport.report.location?.storeName ?? selectedReport.report.lga,
                      severity: 'confirmed',
                    }]}
                    className="h-[180px] w-full rounded-xl overflow-hidden border border-[#DCE3E0] dark:border-[#1B4246]"
                    ariaLabel="Report location preview"
                  />
                </Suspense>
              )}

              {selectedReport.relatedScans.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-slate-500">Related scan history</div>
                  <div className="divide-y divide-[#ECEFED] text-xs">
                    {selectedReport.relatedScans.slice(0, 5).map((s) => (
                      <div key={s.id} className="py-2 flex items-center justify-between">
                        <span>{s.lga}, {s.region} · {s.channel}</span>
                        <span className="font-mono font-semibold capitalize">{s.result} ({s.riskScore}/100)</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {showDisputeInput && (
                <div className="rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 p-3.5 space-y-2.5">
                  <label htmlFor="dispute-reason" className="block text-xs font-bold text-amber-900 dark:text-amber-200">
                    Reason for disputing this report (minimum 5 characters)
                  </label>
                  <input
                    id="dispute-reason"
                    type="text"
                    value={disputeReason}
                    onChange={(e) => setDisputeReason(e.target.value)}
                    placeholder="e.g. Verified genuine batch code on physical inspection"
                    className="w-full min-h-[40px] rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-[#042326] px-3 text-xs text-[#042326] dark:text-white"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      disabled={actionBusy || disputeReason.trim().length < 5}
                      onClick={() =>
                        updateReportStatus(
                          selectedReport.report.id,
                          'disputed',
                          `Disputed: ${disputeReason.trim()}`,
                          disputeReason.trim(),
                        )
                      }
                      className="min-h-[36px] px-3.5 rounded-lg bg-amber-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      Submit dispute
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowDisputeInput(false);
                        setDisputeReason('');
                      }}
                      className="min-h-[36px] px-3 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Actions */}
              <div className="flex flex-wrap gap-2 pt-2 border-t border-[#ECEFED]">
                <button disabled={actionBusy} onClick={() => updateReportStatus(selectedReport.report.id, 'investigating', 'Assigned for field inspection.')} className="min-h-[40px] px-4 rounded-xl bg-amber-600 text-white text-xs font-semibold cursor-pointer">Investigate</button>
                <button disabled={actionBusy} onClick={() => updateReportStatus(selectedReport.report.id, 'confirmed', 'Confirmed counterfeit indicators verified.')} className="min-h-[40px] px-4 rounded-xl bg-[#B91C1C] text-white text-xs font-semibold cursor-pointer">Confirm fake</button>
                <button disabled={actionBusy} onClick={() => updateReportStatus(selectedReport.report.id, 'action_taken', 'Escalated to market surveillance and distributor.')} className="min-h-[40px] px-4 rounded-xl bg-[#15803D] text-white text-xs font-semibold cursor-pointer">Escalate / Action taken</button>
                <button disabled={actionBusy} onClick={() => setShowDisputeInput((v) => !v)} className="min-h-[40px] px-4 rounded-xl bg-amber-100 text-amber-900 border border-amber-300 text-xs font-semibold cursor-pointer">Dispute</button>
                <button disabled={actionBusy} onClick={() => updateReportStatus(selectedReport.report.id, 'dismissed', 'Closed after QA verification.')} className="min-h-[40px] px-4 rounded-xl border border-[#DCE3E0] bg-white text-slate-700 text-xs font-semibold cursor-pointer">Dismiss</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* BATCH TRACE MODAL */}
      {traceData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#042326]/65 p-4">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white shadow-2xl border border-[#DCE3E0] p-5 space-y-5">
            <div className="flex items-center justify-between border-b border-[#ECEFED] pb-3">
              <div>
                <div className="font-mono text-xs text-slate-500">Batch Trace · {traceData.batch.batchNumber}</div>
                <h3 className="text-base font-bold text-[#042326]">{traceData.product.name}</h3>
              </div>
              <button onClick={() => setTraceData(null)} className="p-2 rounded-lg hover:bg-slate-100 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <div className="space-y-3">
              <h4 className="text-xs font-bold text-slate-500">Distribution ({traceData.distribution.length})</h4>
              {traceData.distribution.map((d) => (
                <div key={d.id} className="flex items-center justify-between text-xs border-b border-[#ECEFED] pb-2">
                  <span className="flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5 text-slate-400" /> {d.storeName ?? d.region}</span>
                  <span className="font-mono">{formatNumber(d.quantity)} units</span>
                </div>
              ))}
            </div>
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-500">Scans timeline ({traceData.scans.length})</h4>
              <div className="divide-y divide-[#ECEFED] text-xs max-h-48 overflow-y-auto">
                {traceData.scans.map((s) => (
                  <div key={s.id} className="py-2 flex items-center justify-between">
                    <span>{s.lga}, {s.region} ({s.channel})</span>
                    <span className="font-mono capitalize">{s.result} · {formatRelativeDate(s.scannedAt)}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-500">Reports ({traceData.reports.length})</h4>
              <div className="divide-y divide-[#ECEFED] text-xs">
                {traceData.reports.map((r) => (
                  <div key={r.id} className="py-2 flex items-center justify-between">
                    <span className="font-mono font-semibold">{r.referenceCode} — {r.lga}, {r.region}</span>
                    <span className="capitalize font-semibold">{r.status.replace('_', ' ')}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* GENERATED CODES MODAL */}
      {generatedCodes && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#042326]/65 p-4">
          <div className="w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-2xl bg-white p-5 space-y-4 shadow-2xl border border-[#DCE3E0]">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#042326]">Generated Codes ({generatedCodes.batchNumber})</h3>
                <p className="text-xs text-slate-500">Save or print these codes now — raw PINs are stored hashed on the server.</p>
              </div>
              <button onClick={() => setGeneratedCodes(null)} className="p-2 rounded-lg hover:bg-slate-100 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <div className="divide-y divide-[#ECEFED] text-xs font-mono">
              {generatedCodes.units.map((u) => (
                <div key={u.serial} className="py-2 flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#042326]">{u.pin}</span>
                  <span className="text-slate-500 truncate">{u.qrToken}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
