import { useState } from 'react';
import { Copy, Printer, Smartphone, X } from 'lucide-react';
import type { Store } from '../../shared/types.ts';
import { QrCodeImg } from './QrCodeImg.tsx';

interface AppInstallQrPosterModalProps {
  store: Store;
  onClose: () => void;
  onNotify?: (msg: string, tone?: 'success' | 'error') => void;
}

/**
 * Printable Arabic RTL QR poster for merchants to stick inside their store
 * so visiting customers can scan and install the Nearby Ads customer app.
 */
export function AppInstallQrPosterModal({ store, onClose, onNotify }: AppInstallQrPosterModalProps) {
  const defaultUrl = `${window.location.origin}/app?store=${store.id}`;
  const [appUrl, setAppUrl] = useState(defaultUrl);

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(appUrl.trim() || defaultUrl);
      onNotify?.('تم نسخ رابط تطبيق الزبائن بنجاح.', 'success');
    } catch {
      onNotify?.('تعذر نسخ الرابط.', 'error');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 overflow-y-auto">
      <div className="print-surface w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white text-slate-900 p-7 space-y-5 shadow-2xl text-center">
        {/* Controls (hidden when printing) */}
        <div className="no-print space-y-3 border-b border-slate-200 pb-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-600">
              ملصق QR لتثبيت تطبيق الزبائن (للطباعة واللصق في المتجر)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-3.5 py-1.5 text-xs font-medium"
              >
                <Printer className="w-3.5 h-3.5" />
                طباعة / PDF
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="إغلاق"
                className="rounded-lg border border-slate-300 p-1.5 text-slate-600 hover:bg-slate-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-right">
            <input
              type="url"
              dir="ltr"
              value={appUrl}
              onChange={(e) => setAppUrl(e.target.value)}
              placeholder="رابط تثبيت تطبيق الزبائن"
              className="flex-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[11px] font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
            <button
              type="button"
              onClick={() => void handleCopyUrl()}
              title="نسخ الرابط"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Printable Poster Content */}
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-center gap-2">
            <img src="/pwa-192x192.png" alt="Nearby Ads" className="w-9 h-9 rounded-lg object-cover border border-slate-200" />
            <div className="text-right">
              <div className="text-xs font-bold tracking-wide text-teal-700">Nearby Ads · الإعلانات القريبة</div>
              <div className="text-[11px] text-slate-500">تطبيق العروض والخصومات المحلية</div>
            </div>
          </div>
          <h2 className="text-2xl font-bold text-slate-900 pt-1">{store.nameAr}</h2>
          {store.addressAr && <p className="text-xs text-slate-500">{store.addressAr}</p>}
        </div>

        <div className="rounded-2xl border-2 border-dashed border-teal-600/40 bg-teal-50/40 p-5 space-y-4">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-teal-700 text-white px-3.5 py-1 text-xs font-semibold">
            <Smartphone className="w-3.5 h-3.5" />
            <span>امسح الرمز بكاميرا هاتفك</span>
          </div>

          <div className="flex justify-center">
            <QrCodeImg
              value={appUrl.trim() || defaultUrl}
              size={220}
              alt={`رمز QR تثبيت تطبيق الزبائن لمتجر ${store.nameAr}`}
              className="p-2 shadow-sm"
            />
          </div>

          <div className="space-y-1.5 pt-1">
            <p className="text-sm font-bold text-slate-900">
              ثبّت تطبيق الزبائن الآن للاستفادة من العروض الخاصة بمتجر «{store.nameAr}»
            </p>
            <p className="text-xs text-slate-600 leading-relaxed">
              امسح رمز الـ QR أعلاه لتثبيت تطبيق <strong>Nearby Ads</strong> على هاتفك، واحصل فوراً على خصوماتنا الحصرية وقسائم الشراء وتنبيهات العروض فور اقترابك من المتجر.
            </p>
          </div>
        </div>

        <div className="text-[11px] font-mono text-slate-400 break-all" dir="ltr">
          {appUrl.trim() || defaultUrl}
        </div>
      </div>
    </div>
  );
}
