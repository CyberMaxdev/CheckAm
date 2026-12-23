import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  MapPin,
  X,
  AlertCircle,
  Loader2,
  Trash2,
  HeartHandshake,
} from 'lucide-react';
import type { CachedVerification } from '../lib/offline.ts';
import { getOrCreateDeviceToken, saveReportRef } from '../lib/offline.ts';
import { checkImageQuality, compressImageForUpload } from '../lib/image-quality.ts';
import type { Language } from '../lib/i18n.ts';
import { getTranslations } from '../lib/i18n.ts';

const LeafletMap = lazy(() =>
  import('./LeafletMap.tsx').then((m) => ({ default: m.LeafletMap })),
);

interface NearbyStore {
  id: string;
  name: string;
  store_type: string;
  address: string;
  lga: string;
  state: string;
  lat: number;
  lng: number;
  distance_km: number;
}

interface ReportModalProps {
  open: boolean;
  prefill?: CachedVerification | null;
  lang: Language;
  geo: { lat: number; lng: number } | null;
  onClose: () => void;
  onSubmitted: (refCode: string) => void;
}

const STORE_TYPES = [
  { id: 'pharmacy', label: 'Pharmacy' },
  { id: 'supermarket', label: 'Supermarket' },
  { id: 'market stall', label: 'Market stall' },
  { id: 'kiosk', label: 'Kiosk' },
  { id: 'online', label: 'Online' },
  { id: 'unknown', label: 'Unknown' },
] as const;

const PHOTO_SLOTS = ['Front label', 'Batch / expiry', 'Seal'];

export const ReportModal: React.FC<ReportModalProps> = ({
  open,
  prefill,
  lang,
  geo,
  onClose,
  onSubmitted,
}) => {
  const t = getTranslations(lang);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [photos, setPhotos] = useState<Array<{ url: string; label: string }>>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const [storeType, setStoreType] = useState<typeof STORE_TYPES[number]['id']>('market stall');
  const [nearbyStores, setNearbyStores] = useState<NearbyStore[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null);
  const [pinPosition, setPinPosition] = useState<{ lat: number; lng: number }>({
    lat: geo?.lat ?? 6.5244,
    lng: geo?.lng ?? 3.3792,
  });
  const [showMap, setShowMap] = useState(false);

  const [productName, setProductName] = useState('');
  const [batchNumber, setBatchNumber] = useState('');
  const [description, setDescription] = useState('');
  const [phone, setPhone] = useState('');
  const [optInSms, setOptInSms] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string>('');
  const [confirmation, setConfirmation] = useState<{
    reference_code: string;
    expected_review_time: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setPhotos([]);
    setPhotoError(null);
    setSubmitError(null);
    setConfirmation(null);
    setShowMap(false);
    setProductName(prefill?.product?.name ?? '');
    setBatchNumber(prefill?.product?.batch_number ?? '');
    setDescription('');
    setPhone('');
    setOptInSms(false);
    setSelectedStoreId(null);
    setIdempotencyKey(
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `ckm-idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    );

    const lat = geo?.lat ?? 6.5244;
    const lng = geo?.lng ?? 3.3792;
    setPinPosition({ lat, lng });

    fetch(`/api/stores/nearby?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}&radius=35`)
      .then((r) => (r.ok ? r.json() : { stores: [] }))
      .then((data) => setNearbyStores(data.stores ?? []))
      .catch(() => setNearbyStores([]));
  }, [open, prefill, geo]);

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || photos.length >= 3) return;

    setPhotoError(null);
    setUploadingPhoto(true);
    try {
      const quality = await checkImageQuality(file);
      if (!quality.ok) {
        setPhotoError(quality.reason ?? 'Photo is too blurry or dark. Please retake in better light.');
        setUploadingPhoto(false);
        return;
      }

      const compressed = await compressImageForUpload(file);
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Could not read photo'));
        reader.readAsDataURL(compressed);
      });

      const res = await fetch('/api/uploads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl }),
      });
      const json = await res.json();
      if (!res.ok || !json.url) {
        throw new Error(json.error ?? 'Photo upload failed.');
      }

      const slotLabel = PHOTO_SLOTS[photos.length] ?? 'Evidence';
      setPhotos((prev) => [...prev, { url: json.url, label: slotLabel }]);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Unable to process photo.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSubmit = async () => {
    if (photos.length === 0) {
      setPhotoError('Please add at least one clear photo before submitting.');
      setStep(1);
      return;
    }
    setSubmitError(null);
    setSubmitting(true);
    try {
      const deviceId = getOrCreateDeviceToken();
      const res = await fetch('/api/reports', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        },
        body: JSON.stringify({
          device_id: deviceId,
          idempotency_key: idempotencyKey || undefined,
          scan_id: prefill?.scan_id?.startsWith('offline_') ? null : prefill?.scan_id ?? null,
          product_id: prefill?.product?.id ?? null,
          product_name: productName.trim() || prefill?.product?.name || 'Suspected counterfeit product',
          batch_number: batchNumber.trim() || prefill?.product?.batch_number || undefined,
          submitted_code: prefill?.code || undefined,
          store_type: storeType,
          store_id: selectedStoreId,
          description: description.trim(),
          photo_urls: photos.map((p) => p.url),
          geo: pinPosition,
          location_source: selectedStoreId ? 'store_pick' : showMap ? 'pin_drop' : geo ? 'gps' : 'pin_drop',
          follow_up_phone: phone.trim() || null,
          follow_up_opt_in: Boolean(phone.trim() && optInSms),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error ?? 'Could not submit report.');
      }

      saveReportRef({
        id: json.id,
        reference_code: json.reference_code,
        product_name: productName.trim() || prefill?.product?.name || 'Suspected product',
        status: json.status,
        created_at: new Date().toISOString(),
      });

      setConfirmation({
        reference_code: json.reference_code,
        expected_review_time: json.expected_review_time,
      });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to send report. Check connection.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#042326]/70 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t.reportTitle}
    >
      <div className="w-full sm:max-w-lg max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#07292C] overflow-hidden shadow-2xl border border-[#DCE3E0] dark:border-[#1B4246]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#ECEFED] dark:border-[#1B4246] shrink-0">
          <div>
            <h2 className="text-base font-bold text-[#042326] dark:text-white">
              {confirmation ? t.reportSubmitted : t.reportTitle}
            </h2>
            {!confirmation && (
              <p className="text-xs text-slate-500 dark:text-slate-300 mt-0.5">{t.reportSubtitle}</p>
            )}
          </div>
          <button
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#0A383C] cursor-pointer"
            aria-label="Close report modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-5">
          {confirmation ? (
            <div className="py-4 text-center space-y-4">
              <div className="w-16 h-16 rounded-2xl bg-[#DCFCE7] text-[#15803D] flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-9 h-9" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[#042326] max-w-sm mx-auto leading-relaxed">
                  {t.reportThankYou}
                </p>
              </div>

              <div className="rounded-xl bg-[#F6F8F7] border border-[#DCE3E0] p-4 grid grid-cols-2 gap-4 text-left">
                <div>
                  <div className="text-xs text-slate-500">{t.reportIdLabel}</div>
                  <div className="text-lg font-mono font-bold text-[#042326] tabular-nums">
                    {confirmation.reference_code}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">{t.reviewTimeLabel}</div>
                  <div className="text-sm font-semibold text-[#042326]">
                    {confirmation.expected_review_time}
                  </div>
                </div>
              </div>

              <button
                onClick={() => {
                  onSubmitted(confirmation.reference_code);
                  onClose();
                }}
                className="w-full min-h-[48px] rounded-xl bg-[#042326] text-[#C6FF00] font-semibold text-sm hover:bg-[#0A383C] transition-colors cursor-pointer"
              >
                {t.checkReportStatus}
              </button>
            </div>
          ) : (
            <>
              {/* Non-shaming encouragement */}
              <div className="flex items-start gap-3 rounded-xl bg-[#F6F8F7] border border-[#DCE3E0] px-3.5 py-3 text-xs text-slate-700">
                <HeartHandshake className="w-4 h-4 text-[#042326] shrink-0 mt-0.5" />
                <span>{t.reportThankYou}</span>
              </div>

              {/* 3-tap step indicator */}
              <div className="grid grid-cols-3 gap-2">
                {[1, 2, 3].map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setStep(s as 1 | 2 | 3)}
                    className={`h-1.5 rounded-full transition-colors cursor-pointer ${
                      step >= s ? 'bg-[#042326]' : 'bg-[#DCE3E0]'
                    }`}
                    aria-label={`Step ${s}`}
                  />
                ))}
              </div>

              {step === 1 && (
                <div className="space-y-4">
                  {/* Auto-filled summary */}
                  {prefill?.code && (
                    <div className="flex items-center justify-between text-xs bg-[#F6F8F7] rounded-xl px-3.5 py-2.5 border border-[#DCE3E0]">
                      <span className="font-medium text-slate-600 truncate">
                        {prefill.product?.name ?? 'Unknown product'}
                      </span>
                      <span className="font-mono text-[#042326] shrink-0 ml-2">{prefill.code}</span>
                    </div>
                  )}

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-sm font-bold text-[#042326]">{t.photosLabel}</label>
                      <span className="text-xs text-slate-500 tabular-nums">{photos.length}/3</span>
                    </div>
                    <p className="text-xs text-slate-500 mb-3">{t.photoHint}</p>

                    <div className="grid grid-cols-3 gap-2.5">
                      {photos.map((p, idx) => (
                        <div key={p.url} className="relative aspect-square rounded-xl overflow-hidden border border-[#DCE3E0] bg-slate-100">
                          <img src={p.url} alt={p.label} className="w-full h-full object-cover" />
                          <button
                            type="button"
                            onClick={() => setPhotos((prev) => prev.filter((_, i) => i !== idx))}
                            className="absolute top-1 right-1 w-7 h-7 rounded-lg bg-[#042326]/80 text-white flex items-center justify-center cursor-pointer"
                            aria-label="Remove photo"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                          <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/75 to-transparent px-2 py-1 text-[10px] font-medium text-white">
                            {p.label}
                          </div>
                        </div>
                      ))}

                      {photos.length < 3 && (
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={uploadingPhoto}
                          className="aspect-square rounded-xl border-2 border-dashed border-[#CBD5E1] bg-[#F6F8F7] hover:border-[#042326] flex flex-col items-center justify-center gap-1.5 text-slate-600 transition-colors cursor-pointer disabled:opacity-60"
                        >
                          {uploadingPhoto ? (
                            <Loader2 className="w-5 h-5 animate-spin text-[#042326]" />
                          ) : (
                            <Camera className="w-5 h-5 text-[#042326]" />
                          )}
                          <span className="text-[11px] font-semibold">
                            {PHOTO_SLOTS[photos.length] ?? 'Add photo'}
                          </span>
                        </button>
                      )}
                    </div>

                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={handlePhotoSelect}
                      className="hidden"
                    />

                    {photoError && (
                      <div className="mt-3 flex items-start gap-2 rounded-xl bg-red-50 border border-red-200 px-3 py-2.5 text-xs text-red-800">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{photoError}</span>
                      </div>
                    )}
                  </div>

                  {!prefill?.product && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">Product name</label>
                        <input
                          type="text"
                          value={productName}
                          onChange={(e) => setProductName(e.target.value)}
                          placeholder="e.g. Paracetamol 500mg"
                          className="w-full min-h-[44px] rounded-xl border border-[#DCE3E0] px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#042326]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">Batch number (optional)</label>
                        <input
                          type="text"
                          value={batchNumber}
                          onChange={(e) => setBatchNumber(e.target.value)}
                          placeholder="e.g. PNC-2026-04C"
                          className="w-full min-h-[44px] rounded-xl border border-[#DCE3E0] px-3 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#042326]"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {step === 2 && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-bold text-[#042326] mb-2.5">{t.whereBought}</label>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {STORE_TYPES.map((st) => (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => setStoreType(st.id)}
                          className={`min-h-[44px] rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                            storeType === st.id
                              ? 'bg-[#042326] text-[#C6FF00] border-[#042326]'
                              : 'bg-white text-slate-700 border-[#DCE3E0] hover:border-[#042326]/50'
                          }`}
                        >
                          {st.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {nearbyStores.length > 0 && (
                    <div>
                      <div className="text-xs font-semibold text-slate-600 mb-2">
                        Pick a nearby store (optional)
                      </div>
                      <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                        {nearbyStores.slice(0, 5).map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => {
                              setSelectedStoreId(selectedStoreId === s.id ? null : s.id);
                              setPinPosition({ lat: s.lat, lng: s.lng });
                              setStoreType(
                                (STORE_TYPES.find((t) => t.id === s.store_type)?.id ?? storeType),
                              );
                            }}
                            className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                              selectedStoreId === s.id
                                ? 'border-[#042326] bg-[#C6FF00]/25'
                                : 'border-[#ECEFED] bg-[#F6F8F7] hover:bg-white'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-[#042326] truncate">{s.name}</div>
                              <div className="text-[11px] text-slate-500 truncate">{s.lga}, {s.state}</div>
                            </div>
                            <span className="text-[11px] font-mono text-slate-500 shrink-0 tabular-nums">
                              {s.distance_km} km
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    {!geo && (
                      <p className="text-[11px] text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-lg px-3 py-2 mb-2.5">
                        Location access is off — tap "Drop a pin on map" below or pick the store area manually.
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowMap((v) => !v)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#042326] dark:text-[#C6FF00] underline underline-offset-4 cursor-pointer"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      {showMap ? 'Hide map pin' : 'Drop a pin on map'}
                    </button>
                    {showMap && (
                      <div className="mt-2.5">
                        <Suspense
                          fallback={
                            <div className="h-[190px] w-full rounded-xl bg-[#EAEFED] dark:bg-[#0A383C] animate-pulse flex items-center justify-center text-xs text-slate-500">
                              Loading map...
                            </div>
                          }
                        >
                          <LeafletMap
                            center={[pinPosition.lat, pinPosition.lng]}
                            zoom={13}
                            selectable
                            selectedPosition={pinPosition}
                            onSelectPosition={(pos) => {
                              setSelectedStoreId(null);
                              setPinPosition(pos);
                            }}
                            className="h-[190px] w-full rounded-xl overflow-hidden border border-[#DCE3E0] dark:border-[#1B4246]"
                            ariaLabel="Select purchase location on map"
                          />
                        </Suspense>
                        <p className="text-[11px] text-slate-500 dark:text-slate-300 mt-1 font-mono tabular-nums">
                          Pin: {pinPosition.lat.toFixed(4)}, {pinPosition.lng.toFixed(4)}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {step === 3 && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      Short note (optional)
                    </label>
                    <textarea
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      rows={3}
                      placeholder="What looked unusual? e.g. broken seal, smudged label, already scanned many times."
                      className="w-full rounded-xl border border-[#DCE3E0] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#042326]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      {t.optionalPhone}
                    </label>
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+234 803 000 0000"
                      className="w-full min-h-[44px] rounded-xl border border-[#DCE3E0] px-3.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#042326]"
                    />
                    {phone.trim().length > 0 && (
                      <label className="mt-2 flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={optInSms}
                          onChange={(e) => setOptInSms(e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        Send me SMS status updates for this report ID
                      </label>
                    )}
                  </div>

                  {submitError && (
                    <div className="flex items-start gap-2 rounded-xl bg-red-50 border border-red-200 px-3 py-2.5 text-xs text-red-800">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{submitError}</span>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer actions */}
        {!confirmation && (
          <div className="p-4 border-t border-[#ECEFED] dark:border-[#1B4246] bg-[#F6F8F7] dark:bg-[#042326] flex items-center justify-between gap-3 shrink-0">
            {step > 1 ? (
              <button
                type="button"
                onClick={() => setStep((s) => (s - 1) as 1 | 2 | 3)}
                className="min-h-[46px] px-4 rounded-xl border border-[#DCE3E0] dark:border-[#1B4246] bg-white dark:bg-[#07292C] text-sm font-semibold text-[#042326] dark:text-white cursor-pointer"
              >
                Back
              </button>
            ) : (
              <span className="text-xs text-slate-500 dark:text-slate-300">Step {step} of 3</span>
            )}

            {step < 3 ? (
              <button
                type="button"
                onClick={() => {
                  if (step === 1 && photos.length === 0) {
                    setPhotoError('Please add at least one clear photo to continue.');
                    return;
                  }
                  setPhotoError(null);
                  setStep((s) => (s + 1) as 1 | 2 | 3);
                }}
                className="flex-1 sm:flex-none min-w-[150px] min-h-[46px] px-5 rounded-xl bg-[#042326] dark:bg-[#C6FF00] text-[#C6FF00] dark:text-[#042326] text-sm font-semibold hover:bg-[#0A383C] dark:hover:bg-[#B5EB00] transition-colors cursor-pointer"
              >
                Continue
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSubmit}
                disabled={submitting}
                className="flex-1 sm:flex-none min-w-[150px] min-h-[46px] px-5 rounded-xl bg-[#C6FF00] text-[#042326] text-sm font-bold hover:bg-[#B5EB00] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                {t.submitReport}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
