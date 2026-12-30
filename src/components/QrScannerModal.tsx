import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, ImageUp, X } from 'lucide-react';

interface QrScannerModalProps {
  onDetected: (value: string) => void;
  onClose: () => void;
}

/**
 * Browser-based QR scanner using `jsqr` (fully local decoding, zero external services).
 * Falls back cleanly to decoding an uploaded image when camera access is unavailable or denied.
 */
export function QrScannerModal({ onDetected, onClose }: QrScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const [status, setStatus] = useState<'starting' | 'scanning' | 'error'>('starting');
  const [errorMsg, setErrorMsg] = useState<string>('');

  useEffect(() => {
    let cancelled = false;

    const stopStream = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };

    const scanLoop = () => {
      if (cancelled) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.readyState === video.HAVE_ENOUGH_DATA) {
        const w = video.videoWidth;
        const h = video.videoHeight;
        if (w > 0 && h > 0) {
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, w, h);
            const imageData = ctx.getImageData(0, 0, w, h);
            const code = jsQR(imageData.data, w, h, { inversionAttempts: 'dontInvert' });
            if (code?.data) {
              stopStream();
              onDetected(code.data.trim());
              return;
            }
          }
        }
      }
      rafRef.current = requestAnimationFrame(scanLoop);
    };

    const startCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('error');
        setErrorMsg('المتصفح الحالي لا يدعم تشغيل الكاميرا مباشرة. يمكنك رفع صورة QR أو الإدخال اليدوي.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setStatus('scanning');
        rafRef.current = requestAnimationFrame(scanLoop);
      } catch {
        if (!cancelled) {
          setStatus('error');
          setErrorMsg('تعذر الوصول إلى الكاميرا (تحقق من الإذن أو استخدم رفع صورة QR بالأسفل).');
        }
      }
    };

    void startCamera();
    return () => {
      cancelled = true;
      stopStream();
    };
  }, [onDetected]);

  const handleImageDecode = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, img.width, img.height);
        const code = jsQR(imageData.data, img.width, img.height);
        if (code?.data) {
          onDetected(code.data.trim());
        } else {
          setStatus('error');
          setErrorMsg('لم يتم العثور على رمز QR واضح داخل الصورة المرفوعة.');
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 space-y-4 shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Camera className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            مسح قسيمة QR بالكاميرا
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 dark:border-slate-700 p-1 text-slate-600 dark:text-slate-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="relative aspect-[4/3] w-full rounded-lg overflow-hidden bg-slate-950 flex items-center justify-center">
          <video
            ref={videoRef}
            playsInline
            muted
            className={`w-full h-full object-cover ${status === 'scanning' ? 'opacity-100' : 'opacity-30'}`}
          />
          <canvas ref={canvasRef} className="hidden" />
          {status === 'scanning' && (
            <div className="pointer-events-none absolute inset-10 rounded-lg border-2 border-teal-400/90" />
          )}
          {status === 'starting' && (
            <div className="absolute text-xs text-white/90">جاري تشغيل الكاميرا...</div>
          )}
          {status === 'error' && (
            <div className="absolute px-4 text-center text-xs text-amber-200 leading-relaxed">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
          <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 font-medium hover:bg-slate-50 dark:hover:bg-slate-800">
            <ImageUp className="w-3.5 h-3.5" />
            فحص صورة QR بدلاً من الكاميرا
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => handleImageDecode(e.target.files?.[0])}
            />
          </label>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-slate-900 dark:bg-slate-700 text-white px-4 py-2 font-medium"
          >
            العودة للإدخال اليدوي
          </button>
        </div>
      </div>
    </div>
  );
}
