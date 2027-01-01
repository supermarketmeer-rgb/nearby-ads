import { useEffect, useMemo, useState } from 'react';
import { Award, Bell, Bookmark, CheckCheck, Clock, Copy, Download, Flag, Gift, Heart, List, Map as MapIcon, MapPin, Search, Shield, Star, Trash2, Wallet } from 'lucide-react';
import QRCode from 'qrcode';
import type {
  Campaign,
  LoyaltyCard,
  NotificationEvent,
  PromoRedemption,
  Store,
  StoreCategory,
  StoreReview,
  UserPrivacyPreferences,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatDateAr, formatMeters } from '../lib/format.ts';
import { LeafletMap } from './LeafletMap.tsx';
import { QrCodeImg } from './QrCodeImg.tsx';

const HILLA_CENTER = { lat: 32.4822, lng: 44.4328 };

function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(a))));
}

function formatCountdownAr(endDate: string, nowMs: number): { text: string; urgent: boolean } {
  const target = new Date(`${endDate}T23:59:59`).getTime();
  if (!Number.isFinite(target)) return { text: endDate, urgent: false };
  const diffMs = target - nowMs;
  if (diffMs <= 0) return { text: 'منتهي', urgent: true };
  const totalMinutes = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days >= 2) return { text: `باقي ${days} يوم و ${hours} س`, urgent: false };
  if (days === 1) return { text: `باقي يوم و ${hours} س`, urgent: true };
  if (hours > 0) return { text: `باقي ${hours} س و ${minutes} د`, urgent: true };
  return { text: `باقي ${Math.max(1, minutes)} دقيقة`, urgent: true };
}

const FAV_STORAGE_KEY = 'nearby_ads_fav_ids';
const WALLET_STORAGE_KEY = 'nearby_ads_wallet_passes';
const CUSTOMER_ID_STORAGE_KEY = 'nearby_ads_customer_id';

function getOrCreateCustomerId(): string {
  const generate = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = 'CUST-';
    for (let i = 0; i < 6; i += 1) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  };
  if (typeof window === 'undefined') return generate();
  try {
    const existing = window.localStorage.getItem(CUSTOMER_ID_STORAGE_KEY);
    if (existing && /^CUST-[A-Z0-9]{4,12}$/i.test(existing.trim())) {
      return existing.trim().toUpperCase();
    }
    const fresh = generate();
    window.localStorage.setItem(CUSTOMER_ID_STORAGE_KEY, fresh);
    return fresh;
  } catch {
    return generate();
  }
}

interface WalletPassItem {
  campaignId: number;
  storeId: number;
  storeNameAr: string;
  titleAr: string;
  discountText: string;
  promoCode: string;
  token: string;
  endDate: string;
  savedAt: string;
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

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

interface UserAppSimulatorProps {
  stores: Store[];
  campaigns: Campaign[];
  categories: StoreCategory[];
  userPrefs: UserPrivacyPreferences;
  notificationEvents: NotificationEvent[];
  promoRedemptions?: PromoRedemption[];
  reviews?: StoreReview[];
  loyaltyCards?: LoyaltyCard[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function UserAppSimulator({
  stores,
  campaigns,
  categories,
  userPrefs,
  notificationEvents,
  promoRedemptions = [],
  reviews = [],
  loyaltyCards = [],
  onRefresh,
  onNotify,
}: UserAppSimulatorProps) {
  const [customerId] = useState<string>(() => getOrCreateCustomerId());
  const [phoneTab, setPhoneTab] = useState<'map' | 'offers' | 'inbox' | 'saved' | 'privacy'>('offers');
  const [selectedCampaignId, setSelectedCampaignId] = useState<number | null>(null);
  const [reportingId, setReportingId] = useState<number | null>(null);
  const [reportReason, setReportReason] = useState('إعلان غير دقيق أو منتهي');
  const [reportDetails, setReportDetails] = useState('');
  const [busy, setBusy] = useState(false);

  // Walking route & user pin state for map directions (uses real mobile GPS, falls back to nearest store)
  const initialFallbackCoords = useMemo(() => {
    const first = stores.find((s) => s.approvalStatus === 'approved' && s.isActive) ?? stores[0];
    if (first) {
      return { lat: Number((first.lat - 0.0012).toFixed(6)), lng: Number((first.lng - 0.0012).toFixed(6)) };
    }
    return HILLA_CENTER;
  }, [stores]);

  const PUSH_OPT_OUT_KEY = 'nearby_ads_push_opted_out';
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number }>(initialFallbackCoords);
  const [gpsActive, setGpsActive] = useState(false);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushOptedOut, setPushOptedOut] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(PUSH_OPT_OUT_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [pushBusy, setPushBusy] = useState(false);
  const [routeTargetStoreId, setRouteTargetStoreId] = useState<number | null>(null);

  const subscribeToWebPush = async (silent = false) => {
    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      !('serviceWorker' in navigator) ||
      !('PushManager' in window)
    ) {
      if (!silent) {
        onNotify('المتصفح الحالي لا يدعم إشعارات الخلفية — ثبّت التطبيق على الشاشة الرئيسية أولاً.', 'error');
      }
      return;
    }
    setPushBusy(true);
    try {
      let permission = Notification.permission;
      if (permission === 'default') {
        permission = await Notification.requestPermission();
      }
      if (permission !== 'granted') {
        if (!silent) {
          onNotify('يرجى السماح بالإشعارات من إعدادات المتصفح لتلقي العروض.', 'error');
        }
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const { publicKey } = await api.getPushPublicKey();
      const padding = '='.repeat((4 - (publicKey.length % 4)) % 4);
      const base64 = (publicKey + padding).replace(/-/g, '+').replace(/_/g, '/');
      const rawData = window.atob(base64);
      const appServerKey = new Uint8Array(rawData.length);
      for (let i = 0; i < rawData.length; i += 1) {
        appServerKey[i] = rawData.charCodeAt(i);
      }
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appServerKey,
        });
      }
      const json = sub.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        throw new Error('تعذر قراءة مفاتيح الاشتراك من المتصفح.');
      }
      await api.subscribePush({
        endpoint: json.endpoint,
        keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
        customerId,
      });
      try {
        window.localStorage.removeItem(PUSH_OPT_OUT_KEY);
      } catch {
        // ignore
      }
      setPushOptedOut(false);
      setPushSubscribed(true);
      if (!silent) {
        onNotify('تم تفعيل الإشعارات الفورية بنجاح! ستصلك تنبيهات العروض حتى والتطبيق مغلق.', 'success');
      }
    } catch (err) {
      if (!silent) {
        onNotify(err instanceof Error ? err.message : 'تعذر تفعيل الإشعارات الفورية.', 'error');
      }
    } finally {
      setPushBusy(false);
    }
  };

  const handleToggleWebPush = async () => {
    if (pushSubscribed) {
      setPushBusy(true);
      try {
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.ready;
          const sub = await reg.pushManager.getSubscription();
          if (sub) {
            await api.unsubscribePush(sub.endpoint).catch(() => {});
            await sub.unsubscribe().catch(() => {});
          }
        }
        try {
          window.localStorage.setItem(PUSH_OPT_OUT_KEY, '1');
        } catch {
          // ignore
        }
        setPushOptedOut(true);
        setPushSubscribed(false);
        onNotify('تم إيقاف الإشعارات الفورية بناءً على اختيارك.', 'success');
      } finally {
        setPushBusy(false);
      }
      return;
    }
    await subscribeToWebPush(false);
  };

  // Auto-enable Web Push by default unless the customer explicitly opted out
  useEffect(() => {
    if (pushOptedOut) return;
    void subscribeToWebPush(true);

    // If the browser requires a user tap before showing permission prompt, trigger on first interaction
    const onFirstTap = () => {
      if (!pushOptedOut && typeof Notification !== 'undefined' && Notification.permission === 'default') {
        void subscribeToWebPush(true);
      }
      window.removeEventListener('pointerdown', onFirstTap);
    };
    window.addEventListener('pointerdown', onFirstTap, { once: true });
    return () => window.removeEventListener('pointerdown', onFirstTap);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pushOptedOut]);

  const requestRealGps = (silent = true) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      if (!silent) onNotify('المتصفح لا يدعم تحديد الموقع الجغرافي (GPS).', 'error');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserCoords({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
        setGpsActive(true);
        if (!silent) onNotify('تم تحديث موقعك الحقيقي عبر GPS بنجاح.', 'success');
      },
      () => {
        if (!silent) onNotify('يرجى السماح بصلاحية الموقع (GPS) من إعدادات المتصفح.', 'error');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
    );
  };

  useEffect(() => {
    if (!gpsActive) {
      setUserCoords(initialFallbackCoords);
    }
  }, [initialFallbackCoords, gpsActive]);

  useEffect(() => {
    requestRealGps(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Store reviews & loyalty stamp card state
  const [reviewerName, setReviewerName] = useState('');
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
  const [reviewPromoCode, setReviewPromoCode] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);
  const [loyaltyBusy, setLoyaltyBusy] = useState(false);

  // Live inbox read state
  const [readIds, setReadIds] = useState<number[]>([]);
  const [inboxFilter, setInboxFilter] = useState<'all' | 'unread'>('all');

  // Offers search, filter, map toggle, favorites-only, and live countdown clock
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | 'all'>('all');
  const [sortBy, setSortBy] = useState<'nearest' | 'newest'>('nearest');
  const [offersView, setOffersView] = useState<'list' | 'map'>('list');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [localFavIds, setLocalFavIds] = useState<number[]>(() => {
    try {
      const raw = window.localStorage.getItem(FAV_STORAGE_KEY);
      if (!raw) return userPrefs.savedCampaignIds;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x): x is number => typeof x === 'number') : userPrefs.savedCampaignIds;
    } catch {
      return userPrefs.savedCampaignIds;
    }
  });
  const [walletPasses, setWalletPasses] = useState<WalletPassItem[]>(() => {
    try {
      const raw = window.localStorage.getItem(WALLET_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as WalletPassItem[]) : [];
    } catch {
      return [];
    }
  });
  const [walletDownloadingId, setWalletDownloadingId] = useState<number | null>(null);
  const [googleWalletBusyId, setGoogleWalletBusyId] = useState<number | null>(null);
  const [googleWalletEnabled, setGoogleWalletEnabled] = useState(false);
  const isAndroidDevice = useMemo(
    () => typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent),
    []
  );

  useEffect(() => {
    void api
      .getWalletStatus()
      .then((res) => setGoogleWalletEnabled(Boolean(res.googleWalletEnabled)))
      .catch(() => {});
  }, []);

  const handleSaveToGoogleWallet = async (campaignId: number) => {
    setGoogleWalletBusyId(campaignId);
    try {
      const { saveUrl } = await api.createGoogleWalletSaveLink({ campaignId, customerId });
      window.open(saveUrl, '_blank', 'noopener,noreferrer');
      onNotify('جارٍ فتح Google Wallet لحفظ البطاقة...', 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'تعذر الاتصال بخدمة Google Wallet حالياً.',
        'error'
      );
    } finally {
      setGoogleWalletBusyId(null);
    }
  };

  const persistWalletPasses = (next: WalletPassItem[]) => {
    setWalletPasses(next);
    try {
      window.localStorage.setItem(WALLET_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const buildVoucherToken = (camp: Campaign) =>
    `NEARBY:${camp.id}:${(camp.promoCode || 'OFFER').toUpperCase()}:${customerId}`;

  const buildWalletPassFromCampaign = (camp: Campaign, store: Store): WalletPassItem => ({
    campaignId: camp.id,
    storeId: store.id,
    storeNameAr: store.nameAr,
    titleAr: camp.titleAr,
    discountText: camp.discountText ?? '',
    promoCode: camp.promoCode ?? '',
    token: buildVoucherToken(camp),
    endDate: camp.endDate,
    savedAt: new Date().toISOString(),
  });

  const isInWallet = (campaignId: number) =>
    walletPasses.some((p) => p.campaignId === campaignId);

  const toggleWalletPass = (camp: Campaign, store: Store) => {
    if (isInWallet(camp.id)) {
      persistWalletPasses(walletPasses.filter((p) => p.campaignId !== camp.id));
      onNotify('تمت إزالة البطاقة من محفظتك المحلية.', 'success');
      return;
    }
    const item = buildWalletPassFromCampaign(camp, store);
    persistWalletPasses([item, ...walletPasses.filter((p) => p.campaignId !== camp.id)]);
    onNotify('تم حفظ البطاقة في محفظتك! يمكنك فتحها في أي وقت حتى بدون إنترنت.', 'success');
  };

  const removeWalletPass = (campaignId: number) => {
    persistWalletPasses(walletPasses.filter((p) => p.campaignId !== campaignId));
    onNotify('تمت إزالة البطاقة من المحفظة.', 'success');
  };

  const downloadWalletPassPng = async (pass: WalletPassItem) => {
    setWalletDownloadingId(pass.campaignId);
    try {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready.catch(() => {});
      }
      const qrDataUrl = await QRCode.toDataURL(pass.token, {
        width: 340,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: { dark: '#0f172a', light: '#ffffff' },
      });

      const qrImg = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = qrDataUrl;
      });

      const W = 720;
      const H = 980;
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas context unavailable');

      // Background
      ctx.fillStyle = '#0b1220';
      ctx.fillRect(0, 0, W, H);

      // Outer card with phosphorescent border
      drawRoundedRect(ctx, 28, 28, W - 56, H - 56, 30);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#00d992';
      ctx.stroke();

      // Header band
      ctx.save();
      drawRoundedRect(ctx, 28, 28, W - 56, 150, 30);
      ctx.clip();
      const grad = ctx.createLinearGradient(28, 28, W - 28, 178);
      grad.addColorStop(0, '#0f766e');
      grad.addColorStop(1, '#065f46');
      ctx.fillStyle = grad;
      ctx.fillRect(28, 28, W - 56, 150);
      ctx.restore();

      // Header text
      ctx.direction = 'rtl';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#a7f3d0';
      ctx.font = '700 22px "Cairo", sans-serif';
      ctx.fillText('Nearby Ads — الإعلانات القريبة', W / 2, 82);

      ctx.fillStyle = '#ffffff';
      ctx.font = '800 32px "Cairo", sans-serif';
      ctx.fillText(pass.storeNameAr, W / 2, 136);

      // Offer title
      ctx.fillStyle = '#0f172a';
      ctx.font = '700 30px "Cairo", sans-serif';
      const titleLines = wrapCanvasText(ctx, pass.titleAr, W - 120, 2);
      let cursorY = 232;
      for (const line of titleLines) {
        ctx.fillText(line, W / 2, cursorY);
        cursorY += 44;
      }

      // Optional discount pill
      const cleanDiscount = pass.discountText.trim();
      if (cleanDiscount) {
        ctx.font = '700 24px "Cairo", sans-serif';
        const pillText = cleanDiscount;
        const textW = ctx.measureText(pillText).width;
        const pillW = Math.min(W - 140, textW + 56);
        const pillH = 48;
        const pillX = (W - pillW) / 2;
        const pillY = cursorY + 4;
        drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 24);
        ctx.fillStyle = '#ecfdf5';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#00d992';
        ctx.stroke();
        ctx.fillStyle = '#0f766e';
        ctx.fillText(pillText, W / 2, pillY + 32);
        cursorY = pillY + pillH + 24;
      } else {
        cursorY += 14;
      }

      // QR frame
      const qrBoxSize = 368;
      const qrBoxX = (W - qrBoxSize) / 2;
      const qrBoxY = Math.max(cursorY, 355);
      drawRoundedRect(ctx, qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 22);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#cbd5e1';
      ctx.stroke();

      ctx.drawImage(qrImg, qrBoxX + 14, qrBoxY + 14, qrBoxSize - 28, qrBoxSize - 28);

      // Token & Promo code
      let infoY = qrBoxY + qrBoxSize + 40;
      ctx.direction = 'ltr';
      ctx.fillStyle = '#0f766e';
      ctx.font = '700 22px monospace';
      ctx.fillText(pass.token, W / 2, infoY);

      if (pass.promoCode.trim()) {
        infoY += 44;
        ctx.direction = 'rtl';
        ctx.fillStyle = '#334155';
        ctx.font = '700 24px "Cairo", sans-serif';
        ctx.fillText(`رمز الخصم: ${pass.promoCode}`, W / 2, infoY);
      }

      // Footer
      ctx.direction = 'rtl';
      ctx.fillStyle = '#64748b';
      ctx.font = '600 20px "Cairo", sans-serif';
      ctx.fillText(`صالح حتى: ${pass.endDate}`, W / 2, H - 102);
      ctx.fillStyle = '#0f766e';
      ctx.font = '700 20px "Cairo", sans-serif';
      ctx.fillText('أبرز هذه البطاقة لصاحب المحل للتحقق الفوري', W / 2, H - 64);

      const pngUrl = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.href = pngUrl;
      link.download = `nearby-pass-${pass.campaignId}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      onNotify('تم حفظ بطاقة العرض كصورة في جهازك بنجاح.', 'success');
    } catch {
      onNotify('تعذر إنشاء صورة البطاقة حالياً، حاول مرة أخرى.', 'error');
    } finally {
      setWalletDownloadingId(null);
    }
  };

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const favoriteIds = useMemo(() => {
    return Array.from(new Set([...userPrefs.savedCampaignIds, ...localFavIds]));
  }, [userPrefs.savedCampaignIds, localFavIds]);

  const myRedemptions = useMemo(() => {
    const idLower = customerId.toLowerCase();
    return promoRedemptions.filter(
      (r) => r.customerRef && r.customerRef.trim().toLowerCase() === idLower
    );
  }, [promoRedemptions, customerId]);

  const myLoyaltyCards = useMemo(() => {
    const idLower = customerId.toLowerCase();
    return loyaltyCards.filter((lc) => lc.customerRef.trim().toLowerCase() === idLower);
  }, [loyaltyCards, customerId]);

  const myTotalRewardsClaimed = useMemo(
    () => myLoyaltyCards.reduce((sum, lc) => sum + (lc.rewardsClaimed ?? 0), 0),
    [myLoyaltyCards]
  );

  const getMyStoreVisits = (storeId: number, windowDays = 0): number => {
    const cutoffMs = windowDays > 0 ? Date.now() - windowDays * 86400000 : 0;
    return myRedemptions.filter((r) => {
      if (r.storeId !== storeId) return false;
      if (cutoffMs > 0) {
        const t = new Date(r.redeemedAt).getTime();
        if (!Number.isFinite(t) || t < cutoffMs) return false;
      }
      return true;
    }).length;
  };

  const myStoreVisitSummary = useMemo(() => {
    const map = new Map<number, { storeId: number; storeNameAr: string; visits: number; lastVisit: string }>();
    for (const r of myRedemptions) {
      const existing = map.get(r.storeId);
      if (!existing) {
        map.set(r.storeId, {
          storeId: r.storeId,
          storeNameAr: r.storeNameAr,
          visits: 1,
          lastVisit: r.redeemedAt,
        });
      } else {
        existing.visits += 1;
        if (r.redeemedAt > existing.lastVisit) existing.lastVisit = r.redeemedAt;
      }
    }
    return Array.from(map.values()).sort((a, b) => b.visits - a.visits);
  }, [myRedemptions]);

  const activeCampaigns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = campaigns
      .map((c) => {
        const store = stores.find((s) => s.id === c.storeId);
        if (!store) return null;
        if (c.status !== 'active' || store.approvalStatus !== 'approved') return null;
        // Exclusive / targeted campaigns only appear to customers meeting the store visit filter
        const isTargeted = c.audienceMode === 'returning_customers' || (c.minPurchases ?? 0) > 0;
        if (isTargeted && (c.minPurchases ?? 0) > 0) {
          const visits = getMyStoreVisits(store.id, c.minPurchasesWindowDays ?? 0);
          if (visits < (c.minPurchases ?? 0)) return null;
        }
        if (!userPrefs.allowedCategoryIds.includes(store.categoryId)) return null;
        if (selectedCategoryId !== 'all' && store.categoryId !== selectedCategoryId) return null;
        if (favoritesOnly && !favoriteIds.includes(c.id)) return null;
        if (q) {
          const hay = `${store.nameAr} ${store.nameEn} ${c.titleAr} ${c.headlineAr} ${c.promoCode} ${c.discountText}`.toLowerCase();
          if (!hay.includes(q)) return null;
        }
        return {
          campaign: c,
          store,
          distance: distanceMeters(HILLA_CENTER.lat, HILLA_CENTER.lng, store.lat, store.lng),
        };
      })
      .filter((x): x is { campaign: Campaign; store: Store; distance: number } => x !== null);

    if (sortBy === 'nearest') {
      list.sort((a, b) => a.distance - b.distance);
    } else {
      list.sort((a, b) => b.campaign.id - a.campaign.id);
    }
    return list;
  }, [campaigns, stores, userPrefs.allowedCategoryIds, selectedCategoryId, searchQuery, sortBy, favoritesOnly, favoriteIds, myRedemptions]);

  const savedCampaigns = campaigns.filter((c) => favoriteIds.includes(c.id));
  const detailCampaign = campaigns.find((c) => c.id === selectedCampaignId) ?? null;
  const detailStore = detailCampaign ? stores.find((s) => s.id === detailCampaign.storeId) : null;

  const unreadCount = useMemo(
    () => notificationEvents.filter((ev) => !readIds.includes(ev.id)).length,
    [notificationEvents, readIds]
  );

  const visibleNotifications = useMemo(
    () =>
      inboxFilter === 'unread'
        ? notificationEvents.filter((ev) => !readIds.includes(ev.id))
        : notificationEvents,
    [notificationEvents, readIds, inboxFilter]
  );

  const markRead = (id: number) => {
    setReadIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };

  const markAllRead = () => {
    setReadIds(notificationEvents.map((ev) => ev.id));
    onNotify('تم تعليم جميع الإشعارات كمقروءة.', 'success');
  };

  const togglePref = async (patch: Partial<UserPrivacyPreferences>) => {
    setBusy(true);
    try {
      await api.savePreferences(patch);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحديث الإعدادات.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleCategory = async (categoryId: number) => {
    const exists = userPrefs.allowedCategoryIds.includes(categoryId);
    const next = exists
      ? userPrefs.allowedCategoryIds.filter((id) => id !== categoryId)
      : [...userPrefs.allowedCategoryIds, categoryId];
    await togglePref({ allowedCategoryIds: next });
  };

  const toggleSave = async (campaignId: number) => {
    const exists = favoriteIds.includes(campaignId);
    const next = exists
      ? favoriteIds.filter((id) => id !== campaignId)
      : [...favoriteIds, campaignId];
    setLocalFavIds(next);
    try {
      window.localStorage.setItem(FAV_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
    await togglePref({ savedCampaignIds: next });
    if (!exists) {
      await api.interactCampaign(campaignId, 'saves');
      await onRefresh();
    }
    onNotify(exists ? 'تمت إزالة العرض من المفضلة.' : 'تم حفظ العرض في المفضلة.', 'success');
  };

  const handleOpenOffer = async (camp: Campaign) => {
    setSelectedCampaignId(camp.id);
    try {
      await api.interactCampaign(camp.id, 'adOpens');
      await onRefresh();
    } catch {
      // Non-blocking interaction tracking
    }
  };

  const handleCopyPromo = async (camp: Campaign) => {
    try {
      await navigator.clipboard.writeText(camp.promoCode);
      await api.interactCampaign(camp.id, 'promoCopies');
      await onRefresh();
      onNotify(`تم نسخ رمز العرض: ${camp.promoCode}`, 'success');
    } catch {
      onNotify(`رمز العرض: ${camp.promoCode}`, 'success');
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportingId) return;
    setBusy(true);
    try {
      await api.createComplaint({
        campaignId: reportingId,
        reasonCategory: reportReason,
        details: reportDetails,
      });
      setReportingId(null);
      setReportDetails('');
      await onRefresh();
      onNotify('تم إرسال البلاغ للإدارة المركزية لمراجعته.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر إرسال البلاغ.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteData = async () => {
    setBusy(true);
    try {
      await api.deleteUserData();
      await onRefresh();
      onNotify('تم إيقاف الموقع وحذف التفضيلات والمحفوظات بنجاح.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حذف البيانات.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 w-full max-w-full overflow-x-hidden">
      <div className="mx-auto w-full max-w-[440px]">
        {/* Mobile Viewport Frame */}
        <div className="w-full rounded-2xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F172A] overflow-hidden shadow-sm">
          {/* App Top Bar */}
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">الإعلانات القريبة</div>
              <div className="text-[11px] text-slate-500">العروض القريبة · العراق</div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={pushBusy}
                onClick={() => void handleToggleWebPush()}
                title={pushSubscribed ? 'اضغط لإيقاف الإشعارات' : 'اضغط لتفعيل الإشعارات'}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium border transition-colors whitespace-nowrap ${
                  pushSubscribed
                    ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100'
                    : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100'
                }`}
              >
                <Bell className="w-3 h-3" />
                <span>{pushBusy ? '...' : pushSubscribed ? 'الإشعارات مفعّلة' : 'الإشعارات متوقفة'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPhoneTab('inbox');
                  setSelectedCampaignId(null);
                }}
                className="relative text-slate-600 dark:text-slate-300 hover:text-teal-700 dark:hover:text-teal-400"
                title="صندوق الإشعارات الحي"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1.5 -left-1.5 min-w-[16px] h-4 px-1 rounded-full bg-teal-700 text-white text-[10px] font-mono leading-4 text-center">
                    {unreadCount}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Mobile Body */}
          <div className="p-3 sm:p-4 h-[520px] overflow-y-auto overflow-x-hidden space-y-3">
            {detailCampaign && detailStore ? (
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => setSelectedCampaignId(null)}
                  className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
                >
                  العودة إلى القائمة
                </button>
                <div className="aspect-[16/9] rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800">
                  <img
                    src={detailCampaign.bannerUrl || detailStore.imageUrl}
                    alt={detailCampaign.titleAr}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
                  <span>{detailStore.nameAr} · {detailCampaign.discountText}</span>
                  {(() => {
                    const cd = formatCountdownAr(detailCampaign.endDate, nowMs);
                    return (
                      <span className={`inline-flex items-center gap-1 font-mono tabular-nums ${cd.urgent ? 'text-amber-700 dark:text-amber-400 font-medium' : 'text-teal-700 dark:text-teal-400'}`}>
                        <Clock className="w-3 h-3" />
                        {cd.text}
                      </span>
                    );
                  })()}
                </div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {detailCampaign.titleAr}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {detailCampaign.headlineAr}
                </p>
                <p className="text-xs text-slate-500 leading-relaxed">{detailCampaign.detailsAr}</p>

                <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 p-3 flex items-center gap-3">
                  <QrCodeImg
                    value={buildVoucherToken(detailCampaign)}
                    size={96}
                    alt={`رمز QR لعرض ${detailStore.nameAr}`}
                    className="shrink-0"
                  />
                  <div className="space-y-1 text-[11px] min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">قسيمة QR للاسترداد المباشر</div>
                    <div className="text-slate-500 dark:text-slate-400 leading-relaxed">
                      أبرز هذا الرمز لصاحب المحل للتحقق الفوري وتسجيل زيارتك تلقائياً برقمك الخاص ({customerId}).
                    </div>
                    <div className="font-mono text-[10px] text-teal-700 dark:text-teal-400 truncate" dir="ltr">
                      {buildVoucherToken(detailCampaign)}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => toggleWalletPass(detailCampaign, detailStore)}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      isInWallet(detailCampaign.id)
                        ? 'border-emerald-400 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'border-teal-600 bg-teal-50/70 text-teal-800 hover:bg-teal-100 dark:border-teal-700 dark:bg-teal-950/30 dark:text-teal-300'
                    }`}
                  >
                    <Wallet className="w-3.5 h-3.5" />
                    {isInWallet(detailCampaign.id) ? 'محفوظة في محفظتي ✓' : 'حفظ في محفظتي'}
                  </button>
                  <button
                    type="button"
                    disabled={walletDownloadingId === detailCampaign.id}
                    onClick={() =>
                      void downloadWalletPassPng(buildWalletPassFromCampaign(detailCampaign, detailStore))
                    }
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-teal-500 text-slate-800 dark:text-slate-100 px-3 py-2 text-xs font-semibold disabled:opacity-60"
                  >
                    <Download className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                    {walletDownloadingId === detailCampaign.id ? 'جارٍ التجهيز...' : 'حفظ البطاقة كصورة'}
                  </button>
                </div>

                {(isAndroidDevice || googleWalletEnabled) && (
                  <button
                    type="button"
                    disabled={googleWalletBusyId === detailCampaign.id}
                    onClick={() => void handleSaveToGoogleWallet(detailCampaign.id)}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-60"
                  >
                    <Wallet className="w-3.5 h-3.5 text-emerald-400 dark:text-teal-700" />
                    <span>
                      {googleWalletBusyId === detailCampaign.id
                        ? 'جارٍ تجهيز بطاقة Google Wallet...'
                        : 'إضافة إلى Google Wallet (أندرويد)'}
                    </span>
                  </button>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyPromo(detailCampaign)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-3 py-2 text-xs font-medium font-mono"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {detailCampaign.promoCode}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleSave(detailCampaign.id)}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium ${
                      favoriteIds.includes(detailCampaign.id)
                        ? 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-300'
                        : 'border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    <Bookmark className="w-3.5 h-3.5" />
                    {favoriteIds.includes(detailCampaign.id) ? 'في المفضلة' : 'حفظ العرض'}
                  </button>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={async () => {
                      await api.interactCampaign(detailCampaign.id, 'directionsClicks');
                      await onRefresh();
                      setRouteTargetStoreId(detailStore.id);
                      setPhoneTab('map');
                      setSelectedCampaignId(null);
                      onNotify(`تم رسم مسار المشي نحو ${detailStore.nameAr} على الخريطة.`, 'success');
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    مسار المشي على الخريطة
                  </button>
                  <button
                    type="button"
                    onClick={() => setReportingId(detailCampaign.id)}
                    className="inline-flex items-center gap-1 text-xs text-red-600 dark:text-red-400"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    الإبلاغ عن الإعلان
                  </button>
                </div>

                {reportingId === detailCampaign.id && (
                  <form onSubmit={handleReportSubmit} className="pt-2 space-y-2 border-t border-slate-100 dark:border-slate-800">
                    <select
                      value={reportReason}
                      onChange={(e) => setReportReason(e.target.value)}
                      className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs"
                    >
                      <option value="إعلان غير دقيق أو منتهي">إعلان غير دقيق أو منتهي</option>
                      <option value="اختلاف تفاصيل الخصم">اختلاف تفاصيل الخصم</option>
                      <option value="محتوى غير مناسب">محتوى غير مناسب</option>
                    </select>
                    <textarea
                      required
                      rows={2}
                      value={reportDetails}
                      onChange={(e) => setReportDetails(e.target.value)}
                      placeholder="اشرح المشكلة بإيجاز..."
                      className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs"
                    />
                    <button type="submit" disabled={busy} className="w-full rounded bg-red-700 text-white py-1.5 text-xs font-medium">
                      إرسال البلاغ للإدارة
                    </button>
                  </form>
                )}

                {/* Digital Loyalty Stamp Card (personalized to this customer's anonymous ID) */}
                {(() => {
                  const card =
                    myLoyaltyCards.find((lc) => lc.storeId === detailStore.id) ?? null;
                  const target = card?.targetStamps ?? 5;
                  const stamps = card?.stamps ?? 0;
                  const rewardsClaimed = card?.rewardsClaimed ?? 0;
                  const myVisitsHere = getMyStoreVisits(detailStore.id, 0);
                  const ready = stamps >= target;
                  return (
                    <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/20 p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-300">
                          <Award className="w-4 h-4" />
                          <span>بطاقة الولاء الخاصة بك ({myVisitsHere} زيارة)</span>
                        </div>
                        <span className="font-mono text-[11px] tabular-nums text-amber-800 dark:text-amber-400">
                          {Math.min(stamps, target)}/{target}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {Array.from({ length: target }).map((_, idx) => {
                          const filled = idx < stamps;
                          return (
                            <div
                              key={idx}
                              className={`flex-1 h-8 rounded border flex items-center justify-center text-xs font-semibold transition-colors ${
                                filled
                                  ? 'bg-amber-500 border-amber-600 text-white'
                                  : 'bg-white dark:bg-slate-900 border-amber-200 dark:border-amber-800 text-amber-300'
                              }`}
                            >
                              {filled ? '★' : idx + 1}
                            </div>
                          );
                        })}
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-amber-900/80 dark:text-amber-300/80">
                        <span>تُضاف الطوابع تلقائياً عند كل استرداد QR.</span>
                        {rewardsClaimed > 0 && (
                          <span className="font-mono tabular-nums">مكافآت مستلمة: {rewardsClaimed}</span>
                        )}
                      </div>
                      {ready && card && (
                        <button
                          type="button"
                          disabled={loyaltyBusy}
                          onClick={async () => {
                            setLoyaltyBusy(true);
                            try {
                              await api.claimLoyaltyReward(detailStore.id, card.customerRef);
                              await onRefresh();
                              onNotify(`تم تفعيل مكافأة الولاء لدى ${detailStore.nameAr}!`, 'success');
                            } catch (err) {
                              onNotify(err instanceof Error ? err.message : 'تعذر استلام المكافأة.', 'error');
                            } finally {
                              setLoyaltyBusy(false);
                            }
                          }}
                          className="w-full inline-flex items-center justify-center gap-1.5 rounded bg-amber-600 hover:bg-amber-700 text-white py-1.5 text-xs font-semibold disabled:opacity-60"
                        >
                          <Gift className="w-3.5 h-3.5" />
                          استلام مكافأة الولاء المجانية
                        </button>
                      )}
                    </div>
                  );
                })()}

                {/* Customer Star Reviews & Verified Redemptions */}
                {(() => {
                  const storeReviews = reviews.filter((r) => r.storeId === detailStore.id && !r.isHidden);
                  const avg =
                    storeReviews.length > 0
                      ? storeReviews.reduce((s, r) => s + r.rating, 0) / storeReviews.length
                      : 0;
                  return (
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          تقييمات الزبائن ({storeReviews.length})
                        </h4>
                        {storeReviews.length > 0 && (
                          <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-amber-600 dark:text-amber-400">
                            <Star className="w-3.5 h-3.5 fill-current" />
                            {avg.toFixed(1)}
                          </span>
                        )}
                      </div>

                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (!reviewerName.trim() || !reviewComment.trim()) return;
                          setReviewBusy(true);
                          try {
                            const res = await api.createReview({
                              storeId: detailStore.id,
                              reviewerName: reviewerName.trim(),
                              rating: reviewRating,
                              comment: reviewComment.trim(),
                              promoCode: reviewPromoCode.trim() || detailCampaign.promoCode,
                            });
                            setReviewerName('');
                            setReviewComment('');
                            setReviewPromoCode('');
                            setReviewRating(5);
                            await onRefresh();
                            onNotify(
                              res.review.verifiedRedemption
                                ? 'تم نشر تقييمك الموثق المرتبط باسترداد القسيمة.'
                                : 'تم نشر تقييمك بنجاح.',
                              'success'
                            );
                          } catch (err) {
                            onNotify(err instanceof Error ? err.message : 'تعذر إرسال التقييم.', 'error');
                          } finally {
                            setReviewBusy(false);
                          }
                        }}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-2.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">أضف تقييمك</span>
                          <div className="flex items-center gap-0.5">
                            {[1, 2, 3, 4, 5].map((star) => (
                              <button
                                key={star}
                                type="button"
                                onClick={() => setReviewRating(star)}
                                aria-label={`تقييم ${star} نجوم`}
                                className="p-0.5"
                              >
                                <Star
                                  className={`w-4 h-4 ${
                                    star <= reviewRating
                                      ? 'fill-amber-400 text-amber-500'
                                      : 'text-slate-300 dark:text-slate-600'
                                  }`}
                                />
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <input
                            type="text"
                            required
                            value={reviewerName}
                            onChange={(e) => setReviewerName(e.target.value)}
                            placeholder="الاسم"
                            className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px]"
                          />
                          <input
                            type="text"
                            dir="ltr"
                            value={reviewPromoCode}
                            onChange={(e) => setReviewPromoCode(e.target.value.toUpperCase())}
                            placeholder={detailCampaign.promoCode}
                            className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] font-mono"
                          />
                        </div>
                        <textarea
                          required
                          rows={2}
                          value={reviewComment}
                          onChange={(e) => setReviewComment(e.target.value)}
                          placeholder="شارك تجربتك مع المحل والعرض..."
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px]"
                        />
                        <button
                          type="submit"
                          disabled={reviewBusy}
                          className="w-full rounded bg-teal-700 hover:bg-teal-800 text-white py-1.5 text-[11px] font-medium disabled:opacity-60"
                        >
                          {reviewBusy ? 'جارٍ النشر...' : 'إرسال التقييم'}
                        </button>
                      </form>

                      {storeReviews.length === 0 ? (
                        <p className="text-[11px] text-slate-500 text-center py-2">لا توجد تقييمات بعد — كن أول من يقيّم.</p>
                      ) : (
                        <div className="space-y-2">
                          {storeReviews.slice(0, 8).map((rev) => (
                            <div
                              key={rev.id}
                              className="rounded border border-slate-200 dark:border-slate-800 p-2.5 space-y-1 text-[11px]"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-slate-900 dark:text-slate-100">{rev.reviewerName}</span>
                                <span className="inline-flex items-center gap-0.5 text-amber-500 font-mono tabular-nums">
                                  <Star className="w-3 h-3 fill-current" />
                                  {rev.rating}
                                </span>
                              </div>
                              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{rev.comment}</p>
                              <div className="flex items-center justify-between text-[10px] text-slate-500">
                                <span>{formatDateAr(rev.createdAt)}</span>
                                {rev.verifiedRedemption && (
                                  <span className="text-teal-700 dark:text-teal-400 font-medium">
                                    استرداد موثق ({rev.promoCode})
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            ) : phoneTab === 'offers' ? (
              <div className="space-y-3">
                {/* Search & Sort Controls */}
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="ابحث عن محل أو خصم أو رمز..."
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pr-8 pl-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as 'nearest' | 'newest')}
                    aria-label="ترتيب العروض"
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-[11px] shrink-0"
                  >
                    <option value="nearest">الأقرب مسافة</option>
                    <option value="newest">الأحدث</option>
                  </select>
                </div>

                {/* Category Filter Chips + Favorites Toggle + List/Map Switch */}
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setFavoritesOnly((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] whitespace-nowrap shrink-0 ${
                      favoritesOnly
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Heart className={`w-3 h-3 ${favoritesOnly ? 'fill-current' : ''}`} />
                    المفضلة فقط ({favoriteIds.length})
                  </button>
                  <div className="inline-flex items-center rounded border border-slate-300 dark:border-slate-700 overflow-hidden text-[11px] shrink-0">
                    <button
                      type="button"
                      onClick={() => setOffersView('list')}
                      className={`inline-flex items-center gap-1 px-2 py-1 ${
                        offersView === 'list' ? 'bg-teal-700 text-white' : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <List className="w-3 h-3" />
                      قائمة
                    </button>
                    <button
                      type="button"
                      onClick={() => setOffersView('map')}
                      className={`inline-flex items-center gap-1 px-2 py-1 ${
                        offersView === 'map' ? 'bg-teal-700 text-white' : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <MapIcon className="w-3 h-3" />
                      خريطة
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  <button
                    type="button"
                    onClick={() => setSelectedCategoryId('all')}
                    className={`px-2.5 py-1 rounded border text-[11px] whitespace-nowrap shrink-0 ${
                      selectedCategoryId === 'all'
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    الكل
                  </button>
                  {categories.map((cat) => (
                    <button
                      type="button"
                      key={cat.id}
                      onClick={() => setSelectedCategoryId(cat.id)}
                      className={`px-2.5 py-1 rounded border text-[11px] whitespace-nowrap shrink-0 ${
                        selectedCategoryId === cat.id
                          ? 'bg-teal-700 text-white border-teal-700'
                          : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {cat.nameAr}
                    </button>
                  ))}
                </div>

                {!userPrefs.locationConsentGranted || !userPrefs.nearbyAdsEnabled ? (
                  <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-300 space-y-2">
                    <p>استقبال الإعلانات القريبة متوقف حالياً احتراماً لخصوصيتك.</p>
                    <button
                      type="button"
                      onClick={() => togglePref({ locationConsentGranted: true, nearbyAdsEnabled: true, pushEnabled: true })}
                      className="rounded bg-teal-700 text-white px-3 py-1.5 text-xs font-medium"
                    >
                      تفعيل العروض القريبة بموافقتي
                    </button>
                  </div>
                ) : activeCampaigns.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-8">
                    {favoritesOnly
                      ? 'لا توجد عروض محفوظة مطابقة للبحث حالياً.'
                      : 'لا توجد عروض مطابقة للبحث أو الفئة المختارة حالياً.'}
                  </p>
                ) : offersView === 'map' ? (
                  <div className="space-y-2">
                    <p className="text-[11px] text-slate-500">انقر على أي دائرة عرض لفتح التفاصيل وقسيمة QR.</p>
                    <LeafletMap
                      center={[userCoords.lat, userCoords.lng]}
                      zoom={15}
                      heightClass="h-[340px]"
                      circles={activeCampaigns.map(({ campaign: c, store: s }) => ({
                        id: c.id,
                        lat: s.lat,
                        lng: s.lng,
                        radiusMeters: c.radiusMeters,
                        label: s.nameAr,
                        sublabel: `${c.discountText} · ${formatCountdownAr(c.endDate, nowMs).text}`,
                        color: favoriteIds.includes(c.id) ? '#e11d48' : '#0f766e',
                      }))}
                      onSelectCircle={(id) => {
                        const camp = campaigns.find((c) => c.id === id);
                        if (camp) void handleOpenOffer(camp);
                      }}
                    />
                  </div>
                ) : (
                  activeCampaigns.map(({ campaign: camp, store, distance }) => {
                    const isFav = favoriteIds.includes(camp.id);
                    const cd = formatCountdownAr(camp.endDate, nowMs);
                    return (
                      <div
                        key={camp.id}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden cursor-pointer hover:border-teal-600 transition-colors"
                        onClick={() => handleOpenOffer(camp)}
                      >
                        <div className="relative aspect-[16/9] bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <img
                            src={camp.bannerUrl || store.imageUrl}
                            alt={camp.titleAr}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void toggleSave(camp.id);
                            }}
                            title={isFav ? 'إزالة من المفضلة' : 'إضافة إلى المفضلة'}
                            className={`absolute top-2 left-2 p-1.5 rounded-full border transition-colors ${
                              isFav
                                ? 'bg-rose-600 border-rose-600 text-white'
                                : 'bg-white/90 border-slate-200 text-slate-700 hover:text-rose-600'
                            }`}
                          >
                            <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
                          </button>
                        </div>
                        <div className="p-3 space-y-1.5">
                          <div className="text-[11px] text-slate-500 flex items-center justify-between gap-1.5">
                            <span className="truncate font-medium text-slate-700 dark:text-slate-300">
                              {store.nameAr}{camp.discountText ? ` · ${camp.discountText}` : ''}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void api.interactCampaign(camp.id, 'directionsClicks').catch(() => {});
                                setRouteTargetStoreId(store.id);
                                setPhoneTab('map');
                              }}
                              className="inline-flex items-center gap-1 rounded-full border border-teal-300 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/40 px-2 py-0.5 text-[10px] font-medium text-teal-800 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-900/50 shrink-0 whitespace-nowrap"
                            >
                              <MapPin className="w-3 h-3" />
                              <span>مسار المشي على الخريطة</span>
                            </button>
                            <span className="font-mono tabular-nums text-teal-700 dark:text-teal-400 shrink-0">
                              {formatMeters(distance)}
                            </span>
                          </div>
                          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {camp.titleAr}
                          </div>
                          <div className="text-[11px] flex items-center justify-between gap-2 pt-0.5">
                            <span className="text-slate-500 font-mono tabular-nums inline-flex items-center gap-1.5">
                              <span>{camp.promoCode}</span>
                              {(() => {
                                const sRevs = reviews.filter((r) => r.storeId === store.id && !r.isHidden);
                                if (sRevs.length === 0) return null;
                                const avg = sRevs.reduce((acc, r) => acc + r.rating, 0) / sRevs.length;
                                return (
                                  <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400">
                                    <Star className="w-3 h-3 fill-current" />
                                    {avg.toFixed(1)}
                                  </span>
                                );
                              })()}
                            </span>
                            <span className={`inline-flex items-center gap-1 font-mono tabular-nums shrink-0 ${cd.urgent ? 'text-amber-700 dark:text-amber-400 font-medium' : 'text-slate-500'}`}>
                              <Clock className="w-3 h-3" />
                              {cd.text}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleWalletPass(camp, store);
                              }}
                              className={`inline-flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                                isInWallet(camp.id)
                                  ? 'border-emerald-400 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                  : 'border-teal-600 bg-teal-50/70 text-teal-800 hover:bg-teal-100 dark:border-teal-700 dark:bg-teal-950/30 dark:text-teal-300'
                              }`}
                            >
                              <Wallet className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{isInWallet(camp.id) ? 'في محفظتي ✓' : 'حفظ في محفظتي'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={walletDownloadingId === camp.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                void downloadWalletPassPng(buildWalletPassFromCampaign(camp, store));
                              }}
                              className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-teal-500 text-slate-800 dark:text-slate-100 px-2 py-1.5 text-[11px] font-semibold disabled:opacity-60"
                            >
                              <Download className="w-3.5 h-3.5 shrink-0 text-teal-600 dark:text-teal-400" />
                              <span className="truncate">
                                {walletDownloadingId === camp.id ? 'جارٍ التجهيز...' : 'حفظ البطاقة كصورة'}
                              </span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            ) : phoneTab === 'inbox' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded text-[11px]">
                    <button
                      type="button"
                      onClick={() => setInboxFilter('all')}
                      className={`px-2 py-1 rounded ${inboxFilter === 'all' ? 'bg-white dark:bg-slate-900 shadow-sm font-medium' : 'text-slate-500'}`}
                    >
                      الكل ({notificationEvents.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setInboxFilter('unread')}
                      className={`px-2 py-1 rounded ${inboxFilter === 'unread' ? 'bg-white dark:bg-slate-900 shadow-sm font-medium' : 'text-slate-500'}`}
                    >
                      غير مقروء ({unreadCount})
                    </button>
                  </div>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={markAllRead}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 dark:text-teal-400 hover:underline"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      تعليم الكل كمقروء
                    </button>
                  )}
                </div>

                {visibleNotifications.length === 0 ? (
                  <div className="text-center py-10 space-y-2 text-xs text-slate-500">
                    <Bell className="w-6 h-6 mx-auto opacity-40" />
                    <p>لا توجد إشعارات {inboxFilter === 'unread' ? 'غير مقروءة' : 'مسجلة'} حالياً.</p>
                    <p className="text-[11px]">
                      انتقل إلى «مختبر النطاق» واضغط «تقييم وإرسال» لتصل الإشعارات هنا مباشرة.
                    </p>
                  </div>
                ) : (
                  visibleNotifications.map((ev) => {
                    const camp = campaigns.find((c) => c.id === ev.campaignId);
                    const isUnread = !readIds.includes(ev.id);
                    return (
                      <div
                        key={ev.id}
                        onClick={() => {
                          markRead(ev.id);
                          if (camp) void handleOpenOffer(camp);
                        }}
                        className={`rounded-lg border p-3 space-y-1 cursor-pointer transition-colors ${
                          isUnread
                            ? 'border-teal-300 dark:border-teal-800 bg-teal-50/40 dark:bg-teal-950/25'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {ev.storeNameAr}
                          </span>
                          <span className="text-[10px] font-mono uppercase text-teal-700 dark:text-teal-400">
                            {ev.channel} · {formatMeters(ev.distanceMeters)}
                          </span>
                        </div>
                        <div className="text-xs text-slate-600 dark:text-slate-300">
                          {camp ? camp.headlineAr : 'إشعار جغرافي مرسل عند دخول النطاق'}
                        </div>
                        <div className="text-[10px] text-slate-500 flex items-center justify-between pt-0.5">
                          <span>{formatDateAr(ev.createdAt)}</span>
                          <span>{isUnread ? 'جديد · انقر للفتح' : 'مقروء'}</span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            ) : phoneTab === 'map' ? (
              <div className="space-y-3">
                {(() => {
                  const targetStore = routeTargetStoreId
                    ? stores.find((s) => s.id === routeTargetStoreId) ?? null
                    : null;
                  const routeDist = targetStore
                    ? distanceMeters(userCoords.lat, userCoords.lng, targetStore.lat, targetStore.lng)
                    : 0;
                  const walkMinutes = Math.max(1, Math.round(routeDist / 80));
                  const driveMinutes = Math.max(1, Math.round(routeDist / 400));
                  const routeCoords: [number, number][] = targetStore
                    ? [
                        [userCoords.lat, userCoords.lng],
                        [
                          (userCoords.lat + targetStore.lat) / 2 + 0.00045,
                          (userCoords.lng + targetStore.lng) / 2 - 0.00035,
                        ],
                        [targetStore.lat, targetStore.lng],
                      ]
                    : [];
                  return (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] text-slate-500">
                          {gpsActive
                            ? 'موقعك الحقيقي (GPS) مفعّل — انقر على أي متجر لعرض المسار.'
                            : 'اسحب دبوس موقعك أو فعّل GPS لعرض المسار الدقيق نحو المتجر.'}
                        </p>
                        <button
                          type="button"
                          onClick={() => requestRealGps(false)}
                          className="shrink-0 rounded-md border border-teal-300 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/40 px-2 py-1 text-[10px] font-medium text-teal-800 dark:text-teal-300"
                        >
                          تحديث موقعي GPS
                        </button>
                      </div>
                      {targetStore && (
                        <div className="rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30 p-3 space-y-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <div className="space-y-0.5 min-w-0">
                              <div className="font-semibold text-teal-900 dark:text-teal-200 truncate">
                                المسار نحو: {targetStore.nameAr}
                              </div>
                              <div className="text-[11px] text-teal-800 dark:text-teal-300 font-mono tabular-nums">
                                المسافة: {formatMeters(routeDist)} · مشياً ~{walkMinutes} د · بالسيارة ~{driveMinutes} د
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => setRouteTargetStoreId(null)}
                              className="rounded border border-teal-300 dark:border-teal-700 px-2 py-1 text-[10px] text-teal-800 dark:text-teal-200 shrink-0"
                            >
                              إغلاق
                            </button>
                          </div>
                          <a
                            href={`https://www.google.com/maps/dir/?api=1&destination=${targetStore.lat},${targetStore.lng}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white py-1.5 text-[11px] font-medium"
                          >
                            فتح التوجيه الحقيقي في خرائط Google
                          </a>
                        </div>
                      )}
                      <LeafletMap
                        center={targetStore ? [targetStore.lat, targetStore.lng] : [userCoords.lat, userCoords.lng]}
                        zoom={15}
                        heightClass="h-[385px]"
                        userPin={[userCoords.lat, userCoords.lng]}
                        draggableUserPin
                        onUserPinDrag={(lat, lng) => setUserCoords({ lat, lng })}
                        routePath={routeCoords}
                        selectedStoreId={targetStore?.id ?? null}
                        circles={activeCampaigns.map(({ campaign: c, store: s }) => ({
                          id: s.id,
                          lat: s.lat,
                          lng: s.lng,
                          radiusMeters: c.radiusMeters,
                          label: s.nameAr,
                          sublabel: `${c.discountText} · ${formatMeters(distanceMeters(userCoords.lat, userCoords.lng, s.lat, s.lng))}`,
                          color: targetStore?.id === s.id ? '#0d9488' : undefined,
                        }))}
                        onSelectCircle={(id) => {
                          setRouteTargetStoreId(Number(id));
                        }}
                      />
                    </>
                  );
                })()}
              </div>
            ) : phoneTab === 'saved' ? (
              <div className="space-y-4">
                {/* Personal Anonymous Customer Visits & Redeemed Discounts Summary */}
                <div className="rounded-xl border border-teal-300 dark:border-teal-800 bg-teal-50/60 dark:bg-teal-950/25 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1.5 text-xs font-bold text-teal-900 dark:text-teal-200">
                      <Award className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                      <span>سجل زياراتي وبطاقات الخصم</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(customerId).catch(() => {});
                        onNotify(`تم نسخ رقمك الخاص: ${customerId}`, 'success');
                      }}
                      title="نسخ رقمك الخاص"
                      className="inline-flex items-center gap-1 rounded-full border border-teal-300 dark:border-teal-700 bg-white dark:bg-slate-900 px-2 py-0.5 text-[10px] font-mono font-semibold text-teal-800 dark:text-teal-300"
                      dir="ltr"
                    >
                      <Copy className="w-3 h-3" />
                      <span>{customerId}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5 text-center">
                    <div className="rounded-lg bg-white dark:bg-slate-900 p-2 border border-teal-100 dark:border-teal-900/60">
                      <div className="text-base font-bold font-mono tabular-nums text-teal-700 dark:text-teal-400">
                        {myRedemptions.length}
                      </div>
                      <div className="text-[10px] text-slate-500">زياراتي</div>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-slate-900 p-2 border border-teal-100 dark:border-teal-900/60">
                      <div className="text-base font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {myRedemptions.length}
                      </div>
                      <div className="text-[10px] text-slate-500">خصومات مستفاد منها</div>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-slate-900 p-2 border border-teal-100 dark:border-teal-900/60">
                      <div className="text-base font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                        {myTotalRewardsClaimed}
                      </div>
                      <div className="text-[10px] text-slate-500">مكافآت الولاء</div>
                    </div>
                  </div>

                  {myStoreVisitSummary.length > 0 ? (
                    <div className="space-y-1 pt-1">
                      {myStoreVisitSummary.map((item) => {
                        const card = myLoyaltyCards.find((lc) => lc.storeId === item.storeId);
                        return (
                          <div
                            key={item.storeId}
                            className="flex items-center justify-between gap-2 rounded-lg bg-white/90 dark:bg-slate-900/80 px-2.5 py-1.5 text-[11px]"
                          >
                            <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {item.storeNameAr}
                            </span>
                            <span className="shrink-0 font-mono tabular-nums text-teal-700 dark:text-teal-400">
                              {item.visits} زيارة{card ? ` · طوابع ${Math.min(card.stamps, card.targetStamps)}/${card.targetStamps}` : ''}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[10px] text-slate-600 dark:text-slate-400 leading-relaxed">
                      بمجرد مسح قسيمة QR لدى أي متجر، تُسجَّل زيارتك تلقائياً برقمك الخاص ({customerId}) دون الحاجة لرقم هاتف أو كلمة مرور.
                    </p>
                  )}
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-slate-100">
                      <Wallet className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                      <span>محفظة البطاقات (تعمل بدون إنترنت)</span>
                    </div>
                    <span className="text-[10px] text-slate-500 font-mono">
                      {walletPasses.length} بطاقة
                    </span>
                  </div>

                  {walletPasses.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-4 text-center space-y-1 text-xs text-slate-500">
                      <p>لا توجد بطاقات محفوظة في محفظتك بعد.</p>
                      <p className="text-[11px]">
                        افتح أي عرض واضغط «حفظ في محفظتي» لتبقى قسيمة QR متاحة لديك في أي وقت.
                      </p>
                    </div>
                  ) : (
                    walletPasses.map((pass) => {
                      const liveCamp = campaigns.find((c) => c.id === pass.campaignId);
                      return (
                        <div
                          key={pass.campaignId}
                          className="rounded-xl border border-teal-300 dark:border-teal-800 bg-white dark:bg-slate-900 p-3 space-y-2.5 overflow-hidden"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="text-[11px] font-semibold text-teal-700 dark:text-teal-400 truncate">
                                {pass.storeNameAr}
                                {pass.discountText ? ` · ${pass.discountText}` : ''}
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  if (liveCamp) void handleOpenOffer(liveCamp);
                                }}
                                className="w-full text-right text-sm font-bold text-slate-900 dark:text-slate-100 leading-snug line-clamp-2 break-words hover:underline"
                              >
                                {pass.titleAr}
                              </button>
                            </div>
                            <span className="shrink-0 text-[10px] font-mono text-slate-500">
                              حتى {pass.endDate}
                            </span>
                          </div>

                          <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5 flex items-center gap-3">
                            <QrCodeImg
                              value={pass.token}
                              size={84}
                              alt={`QR ${pass.storeNameAr}`}
                              className="shrink-0"
                            />
                            <div className="min-w-0 flex-1 space-y-1 text-[11px]">
                              <div className="font-semibold text-slate-800 dark:text-slate-100">
                                قسيمة جاهزة للمسح
                              </div>
                              <div className="font-mono text-[10px] text-teal-700 dark:text-teal-400 truncate" dir="ltr">
                                {pass.token}
                              </div>
                              {pass.promoCode && (
                                <div className="text-[10px] text-slate-500 font-mono">
                                  الرمز: {pass.promoCode}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={walletDownloadingId === pass.campaignId}
                              onClick={() => void downloadWalletPassPng(pass)}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white py-1.5 px-2.5 text-xs font-medium disabled:opacity-60"
                            >
                              <Download className="w-3.5 h-3.5" />
                              {walletDownloadingId === pass.campaignId ? 'جارٍ التجهيز...' : 'حفظ كصورة'}
                            </button>
                            <button
                              type="button"
                              onClick={() => removeWalletPass(pass.campaignId)}
                              className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-2.5 py-1.5 text-xs font-medium text-red-600 dark:text-red-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              إزالة
                            </button>
                          </div>
                          {(isAndroidDevice || googleWalletEnabled) && (
                            <button
                              type="button"
                              disabled={googleWalletBusyId === pass.campaignId}
                              onClick={() => void handleSaveToGoogleWallet(pass.campaignId)}
                              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 py-1.5 px-2.5 text-[11px] font-semibold disabled:opacity-60"
                            >
                              <Wallet className="w-3.5 h-3.5 text-emerald-400 dark:text-teal-700" />
                              <span>
                                {googleWalletBusyId === pass.campaignId
                                  ? 'جارٍ التجهيز...'
                                  : 'إضافة إلى Google Wallet'}
                              </span>
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                {savedCampaigns.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      العروض المفضلة ({savedCampaigns.length})
                    </div>
                    {savedCampaigns.map((camp) => {
                      const store = stores.find((s) => s.id === camp.storeId);
                      return (
                        <div key={camp.id} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-between gap-3 overflow-hidden">
                          <div className="flex-1 min-w-0 overflow-hidden">
                            <div className="text-xs text-slate-500 truncate">{store?.nameAr}</div>
                            <button
                              type="button"
                              onClick={() => handleOpenOffer(camp)}
                              className="w-full text-sm font-semibold text-right leading-snug line-clamp-2 break-words block hover:underline text-slate-900 dark:text-slate-100"
                            >
                              {camp.titleAr}
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => toggleSave(camp.id)}
                            className="shrink-0 rounded-md border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-2.5 py-1 text-xs font-medium text-red-600 dark:text-red-400"
                          >
                            إزالة
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4 text-xs">
                <div className="flex items-start gap-2 text-slate-600 dark:text-slate-300 leading-relaxed">
                  <Shield className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
                  <span>
                    لا تتم مشاركة هويتك أو رقم هاتفك مع أصحاب المحلات ولا يُباع موقعك لأي جهة إعلانية خارجية.
                  </span>
                </div>
                <div className="space-y-2.5 border-t border-slate-100 dark:border-slate-800 pt-3">
                  {[
                    { key: 'locationConsentGranted', label: 'الموافقة على إذن الموقع الجغرافي' },
                    { key: 'nearbyAdsEnabled', label: 'استقبال الإعلانات القريبة' },
                    { key: 'pushEnabled', label: 'تشغيل إشعارات الدفع (Push)' },
                    { key: 'soundEnabled', label: 'السماح بصوت الإشعارات' },
                    { key: 'respectDnd', label: 'احترام وضع عدم الإزعاج وساعات الهدوء' },
                  ].map((item) => {
                    const k = item.key as keyof UserPrivacyPreferences;
                    const checked = Boolean(userPrefs[k]);
                    return (
                      <label key={item.key} className="flex items-center justify-between gap-3 cursor-pointer">
                        <span>{item.label}</span>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePref({ [k]: !checked } as Partial<UserPrivacyPreferences>)}
                          className="accent-teal-700 w-4 h-4"
                        />
                      </label>
                    );
                  })}
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                  <div className="font-medium">الفئات الإعلانية المسموح بها</div>
                  <div className="flex flex-wrap gap-1.5">
                    {categories.map((cat) => {
                      const active = userPrefs.allowedCategoryIds.includes(cat.id);
                      return (
                        <button
                          type="button"
                          key={cat.id}
                          onClick={() => toggleCategory(cat.id)}
                          className={`px-2.5 py-1 rounded border text-[11px] ${
                            active
                              ? 'bg-teal-700 text-white border-teal-700'
                              : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {cat.nameAr}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleDeleteData}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-300 dark:border-red-900 text-red-700 dark:text-red-400 py-2 font-medium"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    إيقاف الموقع وحذف بياناتي المحلية
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Mobile Bottom Nav */}
          <div className="grid grid-cols-5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
            {[
              { id: 'offers', label: 'العروض' },
              { id: 'inbox', label: unreadCount > 0 ? `الإشعارات (${unreadCount})` : 'الإشعارات' },
              { id: 'map', label: 'الخريطة' },
              { id: 'saved', label: walletPasses.length > 0 ? `محفظتي (${walletPasses.length})` : 'محفظتي' },
              { id: 'privacy', label: 'الخصوصية' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setPhoneTab(item.id as typeof phoneTab);
                  setSelectedCampaignId(null);
                }}
                className={`py-2.5 px-0.5 text-[10px] sm:text-[11px] font-medium transition-colors truncate ${
                  phoneTab === item.id
                    ? 'text-teal-700 dark:text-teal-400 border-t-2 border-teal-700'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
