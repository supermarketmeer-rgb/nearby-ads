import { Printer, X } from 'lucide-react';
import type { Campaign, Store } from '../../shared/types.ts';
import { QrCodeImg } from './QrCodeImg.tsx';

interface QrPosterModalProps {
  store: Store;
  campaign: Campaign;
  onClose: () => void;
}

/**
 * Printable Arabic RTL QR counter poster for merchant cashiers.
 * Uses @media print (.print-surface / .no-print) without window.open.
 */
export function QrPosterModal({ store, campaign, onClose }: QrPosterModalProps) {
  const token = `NEARBY:${campaign.id}:${campaign.promoCode.toUpperCase()}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4">
      <div className="print-surface w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white text-slate-900 p-7 space-y-5 shadow-2xl text-center">
        <div className="no-print flex items-center justify-between border-b border-slate-200 pb-3">
          <span className="text-xs font-semibold text-slate-600">ملصق QR جاهز للطباعة (كونتر المحل)</span>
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
              className="rounded-lg border border-slate-300 p-1.5 text-slate-600 hover:bg-slate-50"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="space-y-1.5 pt-1">
          <div className="text-xs font-semibold tracking-wide text-teal-700">Nearby Ads · الإعلانات القريبة</div>
          <h2 className="text-2xl font-bold text-slate-900">{store.nameAr}</h2>
          <p className="text-sm text-slate-600">{store.addressAr}</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 space-y-3">
          <div className="text-lg font-bold text-teal-800">{campaign.discountText}</div>
          <div className="text-sm font-medium text-slate-800">{campaign.titleAr}</div>
          <div className="flex justify-center pt-1">
            <QrCodeImg value={token} size={200} alt={`ملصق QR ${campaign.promoCode}`} />
          </div>
          <div className="text-lg font-mono font-bold tracking-wider text-slate-900" dir="ltr">
            {campaign.promoCode.toUpperCase()}
          </div>
        </div>

        <div className="space-y-1 text-xs text-slate-600 leading-relaxed">
          <p className="font-semibold text-slate-800">طريقة الاستفادة من الخصم:</p>
          <p>اعرض رمز QR أو الرمز النصي للكاشير قبل إتمام الفاتورة ليتم التحقق الفوري.</p>
          <p className="text-[11px] text-slate-500 pt-1">
            صالح حتى <span className="font-mono">{campaign.endDate}</span>
            {campaign.maxRedemptions && campaign.maxRedemptions > 0
              ? ` · الحد الأقصى للاستخدام: ${campaign.maxRedemptions} قسيمة`
              : ''}
          </p>
        </div>
      </div>
    </div>
  );
}
