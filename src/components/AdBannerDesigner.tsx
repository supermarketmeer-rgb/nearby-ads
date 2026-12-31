import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Palette, Save, X } from 'lucide-react';
import { api } from '../lib/api.ts';

interface AdBannerDesignerProps {
  storeName: string;
  title: string;
  discountText: string;
  promoCode: string;
  endDate: string;
  currentBannerUrl?: string;
  onSaveBanner: (url: string) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

type ThemeKey = 'teal' | 'midnight' | 'amber' | 'light';

const THEMES: Record<
  ThemeKey,
  {
    label: string;
    bg1: string;
    bg2: string;
    text: string;
    subtext: string;
    accentBg: string;
    accentText: string;
    badgeBorder: string;
  }
> = {
  teal: {
    label: 'زمردي',
    bg1: '#0f766e',
    bg2: '#134e4a',
    text: '#ffffff',
    subtext: '#ccfbf1',
    accentBg: '#f8fafc',
    accentText: '#0f766e',
    badgeBorder: 'rgba(255,255,255,0.28)',
  },
  midnight: {
    label: 'ليلي فاخر',
    bg1: '#0f172a',
    bg2: '#1e293b',
    text: '#f8fafc',
    subtext: '#cbd5e1',
    accentBg: '#14b8a6',
    accentText: '#042f2e',
    badgeBorder: 'rgba(148,163,184,0.35)',
  },
  amber: {
    label: 'كهرماني دافئ',
    bg1: '#b45309',
    bg2: '#78350f',
    text: '#fffbeb',
    subtext: '#fde68a',
    accentBg: '#ffffff',
    accentText: '#92400e',
    badgeBorder: 'rgba(254,243,199,0.35)',
  },
  light: {
    label: 'أبيض هادئ',
    bg1: '#f8fafc',
    bg2: '#e2e8f0',
    text: '#0f172a',
    subtext: '#475569',
    accentBg: '#0f766e',
    accentText: '#ffffff',
    badgeBorder: 'rgba(15,118,110,0.25)',
  },
};

const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function AdBannerDesigner({
  storeName,
  title,
  discountText,
  promoCode,
  endDate,
  currentBannerUrl,
  onSaveBanner,
  onNotify,
}: AdBannerDesignerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [theme, setTheme] = useState<ThemeKey>('teal');
  const [overlayText, setOverlayText] = useState('');
  const [bgImageDataUrl, setBgImageDataUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const displayTitle = (overlayText || title || 'عرض خاص بالقرب منك').trim();
  const displayStore = (storeName || 'اسم المتجر').trim();
  const displayDiscount = (discountText || '').trim();
  const displayPromo = (promoCode || '').trim().toUpperCase();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = 800;
    const height = 450;
    const palette = THEMES[theme];

    const renderContent = (img?: HTMLImageElement) => {
      // Base gradient
      const grad = ctx.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, palette.bg1);
      grad.addColorStop(1, palette.bg2);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      // Optional uploaded background photo with dark scrim for legibility
      if (img) {
        const scale = Math.max(width / img.width, height / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        const dx = (width - dw) / 2;
        const dy = (height - dh) / 2;
        ctx.drawImage(img, dx, dy, dw, dh);

        const scrim = ctx.createLinearGradient(width, 0, 0, height);
        scrim.addColorStop(0, 'rgba(15, 23, 42, 0.84)');
        scrim.addColorStop(0.65, 'rgba(15, 23, 42, 0.56)');
        scrim.addColorStop(1, 'rgba(15, 23, 42, 0.25)');
        ctx.fillStyle = scrim;
        ctx.fillRect(0, 0, width, height);
      } else {
        // Subtle geometric lines
        ctx.save();
        ctx.strokeStyle = theme === 'light' ? 'rgba(15,118,110,0.08)' : 'rgba(255,255,255,0.07)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(140, 225, 190, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(140, 225, 130, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(140, 225, 70, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      const mainTextColor = img ? '#ffffff' : palette.text;
      const subTextColor = img ? '#e2e8f0' : palette.subtext;

      // Top brand eyebrow (no pills)
      ctx.save();
      ctx.direction = 'rtl';
      ctx.textAlign = 'right';
      ctx.fillStyle = subTextColor;
      ctx.font = '600 22px "IBM Plex Sans Arabic", sans-serif';
      ctx.fillText(`Nearby Ads  ·  ${displayStore}`, width - 52, 74);

      // Discount badge (only render when merchant actually entered a discount)
      if (displayDiscount) {
        drawRoundedRect(ctx, 52, 46, 210, 56, 12);
        ctx.fillStyle = img ? '#0f766e' : palette.accentBg;
        ctx.fill();
        ctx.textAlign = 'center';
        ctx.fillStyle = img ? '#ffffff' : palette.accentText;
        ctx.font = '700 24px "IBM Plex Sans Arabic", sans-serif';
        ctx.fillText(displayDiscount.slice(0, 18), 157, 82);
      }

      // Main headline wrapped neatly
      ctx.textAlign = 'right';
      ctx.fillStyle = mainTextColor;
      ctx.font = '700 44px "IBM Plex Sans Arabic", sans-serif';
      const words = displayTitle.split(' ');
      const lines: string[] = [];
      let current = '';
      for (const word of words) {
        const test = current ? `${current} ${word}` : word;
        if (ctx.measureText(test).width > width - 140 && current) {
          lines.push(current);
          current = word;
        } else {
          current = test;
        }
      }
      if (current) lines.push(current);
      lines.slice(0, 2).forEach((line, idx) => {
        ctx.fillText(line, width - 52, 188 + idx * 62);
      });

      // Footer divider
      ctx.strokeStyle = img ? 'rgba(255,255,255,0.22)' : palette.badgeBorder;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(52, 344);
      ctx.lineTo(width - 52, 344);
      ctx.stroke();

      // Promo code box (only when promoCode is set)
      if (displayPromo) {
        drawRoundedRect(ctx, width - 270, 366, 218, 48, 10);
        ctx.fillStyle = img ? 'rgba(255,255,255,0.14)' : theme === 'light' ? '#ffffff' : 'rgba(255,255,255,0.14)';
        ctx.fill();
        ctx.strokeStyle = palette.badgeBorder;
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.fillStyle = mainTextColor;
        ctx.font = '600 20px "IBM Plex Mono", monospace';
        ctx.fillText(displayPromo.slice(0, 14), width - 161, 397);
      }

      // Validity footer text
      ctx.textAlign = 'left';
      ctx.fillStyle = subTextColor;
      ctx.font = '500 18px "IBM Plex Sans Arabic", sans-serif';
      ctx.fillText(`صالح حتى ${endDate || 'نهاية العرض'}`, 52, 397);
      ctx.restore();
    };

    if (bgImageDataUrl) {
      const img = new Image();
      img.onload = () => renderContent(img);
      img.onerror = () => renderContent();
      img.src = bgImageDataUrl;
    } else {
      renderContent();
    }
  }, [theme, displayStore, displayTitle, displayDiscount, displayPromo, endDate, bgImageDataUrl]);

  const handleFilePick = (file: File | undefined) => {
    if (!file) return;
    if (!ALLOWED_TYPES.includes(file.type)) {
      onNotify('يرجى اختيار صورة بصيغة PNG أو JPG أو WEBP فقط.', 'error');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      onNotify('حجم الصورة يجب ألا يتجاوز 2 ميجابايت.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setBgImageDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveCanvasBanner = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setSaving(true);
    try {
      const dataUrl = canvas.toDataURL('image/png');
      const res = await api.uploadImage(dataUrl);
      onSaveBanner(res.url);
      onNotify('تم حفظ تصميم الإعلان ورفعه بنجاح.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ صورة التصميم.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDirectUpload = async (file: File | undefined) => {
    if (!file) return;
    if (!ALLOWED_TYPES.includes(file.type)) {
      onNotify('يسمح فقط بصور PNG أو JPG أو WEBP.', 'error');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      onNotify('الحد الأقصى لحجم الصورة 2 ميجابايت.', 'error');
      return;
    }
    setSaving(true);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        if (typeof reader.result !== 'string') return;
        const res = await api.uploadImage(reader.result);
        setBgImageDataUrl(reader.result);
        onSaveBanner(res.url);
        onNotify('تم رفع صورة الإعلان وحفظها على الخادم.', 'success');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'فشل رفع الصورة.', 'error');
      } finally {
        setSaving(false);
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
          <Palette className="w-4 h-4 text-teal-700 dark:text-teal-400" />
          <span>مصمم بطاقة الإعلان ورفع الصور (800×450)</span>
        </div>
        {currentBannerUrl && (
          <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
            تم إرفاق صورة للإعلان
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-7">
          <canvas
            ref={canvasRef}
            width={800}
            height={450}
            className="w-full h-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-900"
          />
        </div>

        <div className="lg:col-span-5 space-y-3 text-xs">
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1.5">قالب الألوان</label>
            <div className="grid grid-cols-2 gap-1.5">
              {(Object.keys(THEMES) as ThemeKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTheme(key)}
                  className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    theme === key
                      ? 'border-teal-700 bg-teal-700 text-white'
                      : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {THEMES[key].label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">
              نص بديل على البطاقة (اختياري)
            </label>
            <input
              value={overlayText}
              onChange={(e) => setOverlayText(e.target.value)}
              placeholder={title || 'مثال: خصم 25% عند زيارتنا اليوم'}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs"
            />
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => handleFilePick(e.target.files?.[0])}
          />

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-medium hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              خلفية من جهازك
            </button>
            {bgImageDataUrl && (
              <button
                type="button"
                onClick={() => setBgImageDataUrl(null)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-slate-600 dark:text-slate-300"
              >
                <X className="w-3.5 h-3.5" />
                إزالة الخلفية
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveCanvasBanner}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white px-3 py-2 font-medium whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'جاري الحفظ...' : 'حفظ التصميم كصورة للإعلان'}
            </button>
            <label className="cursor-pointer inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap">
              رفع مباشر
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                disabled={saving}
                onChange={(e) => void handleDirectUpload(e.target.files?.[0])}
              />
            </label>
          </div>

          <p className="text-[11px] text-slate-500">
            يقبل صيغ PNG وJPG وWEBP حتى 2 ميجابايت فقط. يتم التحقق من بنية الملف في الخادم قبل الحفظ.
          </p>
        </div>
      </div>
    </div>
  );
}
