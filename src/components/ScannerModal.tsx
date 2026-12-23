import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, Upload, Keyboard, X, AlertCircle, Loader2 } from 'lucide-react';
import type { Language } from '../lib/i18n.ts';
import { getTranslations } from '../lib/i18n.ts';

interface ScannerModalProps {
  open: boolean;
  initialTab?: 'camera' | 'manual';
  lang: Language;
  onClose: () => void;
  onDetected: (code: string, channel: 'qr' | 'barcode' | 'pin' | 'image') => void;
}

export const ScannerModal: React.FC<ScannerModalProps> = ({
  open,
  initialTab = 'camera',
  lang,
  onClose,
  onDetected,
}) => {
  const t = getTranslations(lang);
  const [tab, setTab] = useState<'camera' | 'manual'>(initialTab);
  const [manualCode, setManualCode] = useState('');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [startingCamera, setStartingCamera] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setCameraError(null);
      setUploadStatus(null);
    }
  }, [open, initialTab]);

  const stopCamera = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    if (!open || tab !== 'camera') {
      stopCamera();
      return;
    }

    let cancelled = false;

    const start = async () => {
      setCameraError(null);
      setStartingCamera(true);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Camera access is not available in this browser. Upload a photo or enter the 12-digit PIN.');
        setStartingCamera(false);
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((tr) => tr.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setStartingCamera(false);

        const BarcodeDetectorCtor = (window as unknown as {
          BarcodeDetector?: new (opts?: { formats: string[] }) => {
            detect: (src: HTMLVideoElement | HTMLCanvasElement) => Promise<Array<{ rawValue: string; format: string }>>;
          };
        }).BarcodeDetector;
        const barcodeDetector = BarcodeDetectorCtor
          ? new BarcodeDetectorCtor({ formats: ['qr_code', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'] })
          : null;

        const tick = async () => {
          if (cancelled || !videoRef.current || !canvasRef.current) return;
          const video = videoRef.current;
          if (video.readyState === video.HAVE_ENOUGH_DATA) {
            const canvas = canvasRef.current;
            canvas.width = Math.min(640, video.videoWidth || 480);
            canvas.height = Math.round((canvas.width / Math.max(1, video.videoWidth)) * (video.videoHeight || 360));
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

              if (barcodeDetector) {
                try {
                  const found = await barcodeDetector.detect(video);
                  if (found[0]?.rawValue) {
                    stopCamera();
                    onDetected(found[0].rawValue, found[0].format === 'qr_code' ? 'qr' : 'barcode');
                    return;
                  }
                } catch {
                  // Fall back silently to jsQR
                }
              }

              const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const qr = jsQR(imageData.data, imageData.width, imageData.height, {
                inversionAttempts: 'dontInvert',
              });
              if (qr?.data) {
                stopCamera();
                onDetected(qr.data, 'qr');
                return;
              }
            }
          }
          rafRef.current = requestAnimationFrame(tick);
        };

        rafRef.current = requestAnimationFrame(tick);
      } catch {
        setStartingCamera(false);
        setCameraError('Camera permission was denied or unavailable. Upload a photo or type the code below.');
      }
    };

    start();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, tab, onDetected]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadStatus('Reading code from image...');
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1024 / Math.max(img.width, img.height));
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(url);
        setUploadStatus('Could not inspect image. Please type the code manually.');
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const qr = jsQR(data.data, data.width, data.height);
      URL.revokeObjectURL(url);
      if (qr?.data) {
        setUploadStatus(null);
        stopCamera();
        onDetected(qr.data, 'image');
      } else {
        setUploadStatus('No QR code detected in that photo. Try brighter lighting or type the 12-digit PIN.');
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setUploadStatus('Could not open image file.');
    };
    img.src = url;
    e.target.value = '';
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#042326]/70 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={tab === 'camera' ? t.scanProduct : t.enterCode}
    >
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#07292C] overflow-hidden shadow-2xl border border-[#DCE3E0] dark:border-[#1B4246]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#ECEFED] dark:border-[#1B4246]">
          <h2 className="text-base font-bold text-[#042326] dark:text-white">
            {tab === 'camera' ? t.scanProduct : t.enterCode}
          </h2>
          <button
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#0A383C] cursor-pointer"
            aria-label="Close scanner"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode switch */}
        <div className="p-4 pb-0">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#F1F5F3] dark:bg-[#042326]">
            <button
              onClick={() => setTab('camera')}
              className={`inline-flex items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                tab === 'camera'
                  ? 'bg-white dark:bg-[#0A383C] text-[#042326] dark:text-[#C6FF00] shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-[#042326] dark:hover:text-white'
              }`}
            >
              <Camera className="w-4 h-4" />
              Camera scan
            </button>
            <button
              onClick={() => setTab('manual')}
              className={`inline-flex items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                tab === 'manual'
                  ? 'bg-white dark:bg-[#0A383C] text-[#042326] dark:text-[#C6FF00] shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-[#042326] dark:hover:text-white'
              }`}
            >
              <Keyboard className="w-4 h-4" />
              PIN / Code
            </button>
          </div>
        </div>

        <div className="p-5">
          {tab === 'camera' ? (
            <div className="space-y-4">
              <div className="relative aspect-[4/3] w-full rounded-2xl overflow-hidden bg-[#042326] flex items-center justify-center">
                {cameraError ? (
                  <div className="p-6 text-center text-white space-y-2">
                    <AlertCircle className="w-8 h-8 text-[#C6FF00] mx-auto" />
                    <p className="text-xs leading-relaxed text-white/90">{cameraError}</p>
                  </div>
                ) : (
                  <>
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className="w-full h-full object-cover"
                    />
                    <canvas ref={canvasRef} className="hidden" />
                    {/* Viewfinder frame */}
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <div className="w-48 h-48 rounded-2xl border-2 border-[#C6FF00] shadow-[0_0_0_999px_rgba(4,35,38,0.35)]" />
                    </div>
                    {startingCamera && (
                      <div className="absolute inset-0 bg-[#042326]/70 flex items-center justify-center text-white gap-2 text-sm">
                        <Loader2 className="w-5 h-5 animate-spin text-[#C6FF00]" />
                        Opening camera...
                      </div>
                    )}
                  </>
                )}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileUpload}
                className="hidden"
              />

              <button
                onClick={() => fileInputRef.current?.click()}
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl border border-[#DCE3E0] bg-white px-4 py-2.5 text-sm font-semibold text-[#042326] hover:bg-[#F6F8F7] transition-colors cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                Upload QR code photo
              </button>

              {uploadStatus && (
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                  {uploadStatus}
                </p>
              )}
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const cleaned = manualCode.trim();
                if (cleaned.length < 3) return;
                const isPin = /^\d[\d-\s]{9,}$/.test(cleaned);
                onDetected(cleaned, isPin ? 'pin' : 'qr');
              }}
              className="space-y-4"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-2">
                  12-digit scratch PIN, QR code, or barcode
                </label>
                <input
                  type="text"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder={t.manualPlaceholder}
                  autoFocus
                  className="w-full min-h-[50px] rounded-xl border border-[#DCE3E0] bg-[#F6F8F7] px-4 text-base font-mono font-semibold text-[#042326] tracking-wide focus:outline-none focus:ring-2 focus:ring-[#042326]"
                />
              </div>

              <button
                type="submit"
                disabled={manualCode.trim().length < 3}
                className="w-full min-h-[50px] rounded-xl bg-[#C6FF00] text-[#042326] font-bold text-sm hover:bg-[#B5EB00] transition-colors disabled:opacity-50 cursor-pointer"
              >
                {t.verifyNow}
              </button>

              <p className="text-xs text-slate-500 text-center">
                Scratch off the silver foil gently on the pack to reveal your code.
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
