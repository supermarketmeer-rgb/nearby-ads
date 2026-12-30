import { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Download, MessageCircle, Share2, X } from 'lucide-react';
import type { Campaign, Store } from '../../shared/types.ts';

interface ShareOfferModalProps {
  campaign: Campaign;
  store: Store;
  onClose: () => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function ShareOfferModal({ campaign, store, onClose, onNotify }: ShareOfferModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [cardUrl, setCardUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const shareText = useMemo(() => {
    const appOrigin = typeof window !== 'undefined' ? window.location.origin : '';
    return [
      `🔥 عرض قريب في ${store.nameAr} (الحلة)`,
      `${campaign.discountText} — ${campaign.titleAr}`,
      campaign.headlineAr,
      `📍 العنوان: ${store.addressAr}`,
      `🎟️ رمز الخصم: ${campaign.promoCode}`,
      `⏳ ساري حتى: ${campaign.endDate}`,
      appOrigin ? `🔗 افتح العرض عبر Nearby Ads: ${appOrigin}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }, [campaign, store]);

  const whatsappUrl = useMemo(
    () => `https://wa.me/?text=${encodeURIComponent(shareText)}`,
    [shareText]
  );

  useEffect(() => {
    let cancelled = false;

    async function renderCard() {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const W = 720;
      const H = 900;
      canvas.width = W;
      canvas.height = H;

      // Background gradient
      const bg = ctx.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, '#0f766e');
      bg.addColorStop(0.55, '#115e59');
      bg.addColorStop(1, '#0f172a');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // Decorative subtle circles
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.beginPath();
      ctx.arc(640, 120, 170, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(70, 820, 190, 0, Math.PI * 2);
      ctx.fill();

      // White card container
      ctx.fillStyle = '#ffffff';
      const pad = 42;
      const cardX = pad;
      const cardY = 110;
      const cardW = W - pad * 2;
      const cardH = H - 170;
      const r = 28;
      ctx.beginPath();
      ctx.moveTo(cardX + r, cardY);
      ctx.lineTo(cardX + cardW - r, cardY);
      ctx.quadraticCurveTo(cardX + cardW, cardY, cardX + cardW, cardY + r);
      ctx.lineTo(cardX + cardW, cardY + cardH - r);
      ctx.quadraticCurveTo(cardX + cardW, cardY + cardH, cardX + cardW - r, cardY + cardH);
      ctx.lineTo(cardX + r, cardY + cardH);
      ctx.quadraticCurveTo(cardX, cardY + cardH, cardX, cardY + cardH - r);
      ctx.lineTo(cardX, cardY + r);
      ctx.quadraticCurveTo(cardX, cardY, cardX + r, cardY);
      ctx.closePath();
      ctx.fill();

      // Top brand bar
      ctx.direction = 'rtl';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText('Nearby Ads · الإعلانات القريبة', W / 2, 62);
      ctx.font = '18px sans-serif';
      ctx.fillStyle = 'rgba(204,251,241,0.92)';
      ctx.fillText('عروض مدينة الحلة — محافظة بابل', W / 2, 90);

      // Discount badge
      ctx.fillStyle = '#fef3c7';
      ctx.fillRect(150, 148, W - 300, 74);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 3;
      ctx.strokeRect(150, 148, W - 300, 74);
      ctx.fillStyle = '#92400e';
      ctx.font = 'bold 34px sans-serif';
      ctx.fillText(campaign.discountText, W / 2, 196);

      // Store name & offer title
      ctx.fillStyle = '#0f766e';
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText(store.nameAr, W / 2, 272);

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 26px sans-serif';
      ctx.fillText(campaign.titleAr.slice(0, 38), W / 2, 322);

      ctx.fillStyle = '#475569';
      ctx.font = '20px sans-serif';
      const headline = campaign.headlineAr.length > 52 ? `${campaign.headlineAr.slice(0, 50)}…` : campaign.headlineAr;
      ctx.fillText(headline, W / 2, 362);

      // QR Code inside card
      try {
        const qrDataUrl = await QRCode.toDataURL(
          `NEARBY:${campaign.id}:${campaign.promoCode.toUpperCase()}`,
          { width: 250, margin: 1, color: { dark: '#0f172a', light: '#ffffff' } }
        );
        const img = new Image();
        img.src = qrDataUrl;
        await new Promise<void>((resolve) => {
          img.onload = () => resolve();
          img.onerror = () => resolve();
        });
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(W / 2 - 140, 392, 280, 280);
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 2;
        ctx.strokeRect(W / 2 - 140, 392, 280, 280);
        ctx.drawImage(img, W / 2 - 125, 407, 250, 250);
      } catch {
        // Skip QR bitmap if encoding fails
      }

      // Promo code pill
      ctx.fillStyle = '#0f766e';
      ctx.fillRect(190, 692, W - 380, 56);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 28px monospace';
      ctx.fillText(campaign.promoCode.toUpperCase(), W / 2, 729);

      // Address & expiry
      ctx.fillStyle = '#334155';
      ctx.font = '19px sans-serif';
      ctx.fillText(`📍 ${store.addressAr.slice(0, 48)}`, W / 2, 782);
      ctx.fillStyle = '#64748b';
      ctx.font = '17px sans-serif';
      ctx.fillText(`صالح حتى ${campaign.endDate} · أبرز البطاقة عند الكاشير`, W / 2, 814);

      if (!cancelled) {
        setCardUrl(canvas.toDataURL('image/png'));
      }
    }

    renderCard();
    return () => {
      cancelled = true;
    };
  }, [campaign, store]);

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      onNotify('تم نسخ نص العرض للمشاركة على واتساب أو تيليغرام.', 'success');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify('تعذر النسخ التلقائي، يمكنك تنزيل الصورة أو فتح رابط واتساب.', 'error');
    }
  };

  const handleDownloadPng = () => {
    if (!cardUrl) return;
    const link = document.createElement('a');
    link.href = cardUrl;
    link.download = `nearby-offer-${campaign.promoCode.toLowerCase()}.png`;
    link.click();
    onNotify('تم تنزيل بطاقة العرض كصورة عالية الدقة.', 'success');
  };

  const handleNativeShare = async () => {
    if (!navigator.share) {
      await handleCopyText();
      return;
    }
    try {
      if (cardUrl && navigator.canShare) {
        const blob = await (await fetch(cardUrl)).blob();
        const file = new File([blob], `nearby-offer-${campaign.promoCode.toLowerCase()}.png`, {
          type: 'image/png',
        });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            title: `${store.nameAr} — ${campaign.discountText}`,
            text: shareText,
            files: [file],
          });
          return;
        }
      }
      await navigator.share({
        title: `${store.nameAr} — ${campaign.discountText}`,
        text: shareText,
      });
    } catch {
      // User canceled native share sheet
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="مشاركة بطاقة العرض"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Share2 className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <h3 className="text-sm font-bold">مشاركة بطاقة العرض</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 flex items-center justify-center">
            <canvas ref={canvasRef} className="hidden" />
            {cardUrl ? (
              <img
                src={cardUrl}
                alt={`بطاقة عرض ${store.nameAr}`}
                className="w-full max-h-80 object-contain"
              />
            ) : (
              <div className="py-20 text-xs text-slate-500">جاري تجهيز بطاقة العرض...</div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 text-xs font-semibold"
            >
              <MessageCircle className="w-4 h-4" />
              مشاركة عبر واتساب
            </a>
            <button
              type="button"
              onClick={handleNativeShare}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-3 py-2 text-xs font-semibold"
            >
              <Share2 className="w-4 h-4" />
              تطبيقات أخرى
            </button>
            <button
              type="button"
              onClick={handleDownloadPng}
              disabled={!cardUrl}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              تنزيل البطاقة PNG
            </button>
            <button
              type="button"
              onClick={handleCopyText}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
              {copied ? 'تم النسخ' : 'نسخ النص'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
