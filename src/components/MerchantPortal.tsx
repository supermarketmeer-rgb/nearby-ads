import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Plus,
  Pause,
  Play,
  Trash2,
  MapPin,
  CheckCircle2,
  AlertTriangle,
  Pencil,
  ImagePlus,
  Download,
  Printer,
  QrCode,
  Camera,
  Copy,
  Building2,
  LogIn,
  LogOut,
  ShieldCheck,
  Star,
  UserPlus,
  Bell,
  X,
} from 'lucide-react';
import type {
  Campaign,
  City,
  Invoice,
  LoyaltyCard,
  PromoRedemption,
  SafeUser,
  Store,
  StoreBranch,
  StoreCategory,
  StoreReview,
  Subscription,
  SubscriptionPlan,
} from '../../shared/types.ts';
import { api, ApiError, setAuthToken } from '../lib/api.ts';
import { ROUTES } from '../lib/routes.ts';
import { downloadCsv } from '../lib/exportUtils.ts';
import {
  APPROVAL_STATUS_LABEL,
  CAMPAIGN_STATUS_LABEL,
  DAY_LABELS_AR,
  INVOICE_STATUS_LABEL,
  formatDateAr,
  formatIqd,
  formatMeters,
} from '../lib/format.ts';
import { AdBannerDesigner } from './AdBannerDesigner.tsx';
import { LeafletMap } from './LeafletMap.tsx';
import { QrCodeImg } from './QrCodeImg.tsx';
import { QrScannerModal } from './QrScannerModal.tsx';
import { QrPosterModal } from './QrPosterModal.tsx';
import { AppInstallQrPosterModal } from './AppInstallQrPosterModal.tsx';

interface MerchantPortalProps {
  currentUser: SafeUser | null;
  onUserChange: (user: SafeUser | null) => void;
  onNavigate: (path: string) => void;
  stores: Store[];
  campaigns: Campaign[];
  categories: StoreCategory[];
  cities: City[];
  plans: SubscriptionPlan[];
  subscriptions: Subscription[];
  branches: StoreBranch[];
  invoices: Invoice[];
  promoRedemptions: PromoRedemption[];
  reviews?: StoreReview[];
  loyaltyCards?: LoyaltyCard[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const RADIUS_PRESETS = [50, 100, 200, 300, 500, 1000, 5000];
const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

export function MerchantPortal({
  currentUser,
  onUserChange,
  onNavigate,
  stores,
  campaigns,
  categories,
  cities,
  plans,
  subscriptions,
  branches,
  invoices,
  promoRedemptions,
  reviews = [],
  loyaltyCards = [],
  onRefresh,
  onNotify,
}: MerchantPortalProps) {
  const [subTab, setSubTab] = useState<'campaigns' | 'stores' | 'redeem' | 'staff' | 'reports' | 'billing'>('campaigns');
  const [selectedStoreId, setSelectedStoreId] = useState<number>(stores[0]?.id ?? 1);
  const [reportPeriod, setReportPeriod] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [showMerchantAlerts, setShowMerchantAlerts] = useState(false);
  const [showAppInstallPoster, setShowAppInstallPoster] = useState(false);
  const [locatingStoreGps, setLocatingStoreGps] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleAutoDetectStoreLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      onNotify('المتصفح الحالي لا يدعم تحديد الموقع الجغرافي (GPS).', 'error');
      return;
    }
    setLocatingStoreGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setStoreLat(lat);
        setStoreLng(lng);
        setLocatingStoreGps(false);
        onNotify(`تم التقاط موقع المتجر تلقائياً بدقة GPS (${lat}, ${lng}).`, 'success');
      },
      () => {
        setLocatingStoreGps(false);
        onNotify('تعذر الوصول للموقع — يرجى السماح بصلاحية GPS من المتصفح أو النقر يدوياً على الخريطة.', 'error');
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  };

  // Cashier sub-accounts management state
  const [cashiers, setCashiers] = useState<SafeUser[]>([]);
  const [cashierName, setCashierName] = useState('');
  const [cashierEmail, setCashierEmail] = useState('');
  const [cashierPhone, setCashierPhone] = useState('');
  const [cashierPassword, setCashierPassword] = useState('');
  const [cashierBusy, setCashierBusy] = useState(false);

  // Campaign create / edit form
  const [showCampaignForm, setShowCampaignForm] = useState(false);
  const [editingCampaignId, setEditingCampaignId] = useState<number | null>(null);
  const [campName, setCampName] = useState('');
  const [campTitle, setCampTitle] = useState('');
  const [campHeadline, setCampHeadline] = useState('');
  const [campDetails, setCampDetails] = useState('');
  const [campDiscount, setCampDiscount] = useState('خصم 15%');
  const [campPromo, setCampPromo] = useState('HILLA15');
  const [campBannerUrl, setCampBannerUrl] = useState('');
  const [campRadius, setCampRadius] = useState(200);
  const [campBudget, setCampBudget] = useState(75000);
  const [campMaxRedemptions, setCampMaxRedemptions] = useState(0);
  const [campAudienceMode, setCampAudienceMode] = useState<'all' | 'returning_customers'>('all');
  const [campMinPurchases, setCampMinPurchases] = useState(0);
  const [campMinPurchasesWindowDays, setCampMinPurchasesWindowDays] = useState(0);
  const [campStart, setCampStart] = useState(new Date().toISOString().slice(0, 10));
  const [campEnd, setCampEnd] = useState(
    new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
  );
  const [campStartTime, setCampStartTime] = useState('09:00');
  const [campEndTime, setCampEndTime] = useState('23:00');
  const [campDays, setCampDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);

  // Store create / edit form
  const [showStoreForm, setShowStoreForm] = useState(false);
  const [editingStoreId, setEditingStoreId] = useState<number | null>(null);
  const [storeNameAr, setStoreNameAr] = useState('');
  const [storeNameEn, setStoreNameEn] = useState('');
  const activeCities = useMemo(() => {
    const enabled = cities.filter((c) => c.isActive);
    return enabled.length > 0 ? enabled : cities;
  }, [cities]);
  const [storeCityId, setStoreCityId] = useState<number>(() => activeCities[0]?.id ?? 1);
  const [storeCategoryId, setStoreCategoryId] = useState<number>(categories[0]?.id ?? 1);
  const [storePhone, setStorePhone] = useState('0780');
  const [storeAddress, setStoreAddress] = useState('');
  const [storeLandmark, setStoreLandmark] = useState('');
  const [storeDesc, setStoreDesc] = useState('');
  const [storeImageUrl, setStoreImageUrl] = useState('');
  const [storeLat, setStoreLat] = useState(32.4822);
  const [storeLng, setStoreLng] = useState(44.4328);

  // Branch create form
  const [showBranchForm, setShowBranchForm] = useState(false);
  const [branchNameAr, setBranchNameAr] = useState('');
  const [branchAddressAr, setBranchAddressAr] = useState('');
  const [branchPhone, setBranchPhone] = useState('0780');
  const [branchLat, setBranchLat] = useState(32.4828);
  const [branchLng, setBranchLng] = useState(44.4335);

  // Billing & Printable exports
  const [couponInput, setCouponInput] = useState('');
  const [webhookTxRef, setWebhookTxRef] = useState('');
  const [activeInvoiceId, setActiveInvoiceId] = useState<number | null>(null);
  const [gateway, setGateway] = useState<'zaincash' | 'qicard'>('zaincash');
  const [printMode, setPrintMode] = useState<{ type: 'report' } | { type: 'invoice'; invoice: Invoice } | null>(null);

  // QR Coupon Redemption verification & modals
  const [redeemInput, setRedeemInput] = useState('');
  const [redeemRef, setRedeemRef] = useState('');
  const [redeemDiscountIqd, setRedeemDiscountIqd] = useState('');
  const [redeemNote, setRedeemNote] = useState('');
  const [showScanner, setShowScanner] = useState(false);
  const [posterCampaign, setPosterCampaign] = useState<Campaign | null>(null);
  const [redeemResult, setRedeemResult] = useState<{
    tone: 'success' | 'error';
    message: string;
    detail?: string;
  } | null>(null);

  // Strict store ownership isolation when signed in with role 'merchant' or 'cashier'
  const isCashierMode = currentUser?.role === 'cashier';
  const isMerchantIsolated =
    (currentUser?.role === 'merchant' || isCashierMode) && typeof currentUser.merchantId === 'number';
  const visibleStores = useMemo(
    () => (isMerchantIsolated ? stores.filter((s) => s.merchantId === currentUser.merchantId) : stores),
    [stores, isMerchantIsolated, currentUser?.merchantId]
  );

  useEffect(() => {
    if (isCashierMode) {
      setSubTab('redeem');
    }
  }, [isCashierMode]);

  useEffect(() => {
    if (visibleStores.length > 0 && !visibleStores.some((s) => s.id === selectedStoreId)) {
      setSelectedStoreId(visibleStores[0].id);
    }
  }, [visibleStores, selectedStoreId]);

  const loadCashiers = async () => {
    if (isCashierMode) return;
    try {
      const res = await api.listCashiers();
      setCashiers(res.cashiers);
    } catch {
      setCashiers([]);
    }
  };

  useEffect(() => {
    if (subTab === 'staff' && !isCashierMode) {
      void loadCashiers();
    }
  }, [subTab, currentUser?.id, isCashierMode]);

  const activeStore = visibleStores.find((s) => s.id === selectedStoreId) ?? visibleStores[0];
  const storeCampaigns = useMemo(
    () => (activeStore ? campaigns.filter((c) => c.storeId === activeStore.id) : []),
    [campaigns, activeStore]
  );
  const storeRedemptions = useMemo(
    () => (activeStore ? promoRedemptions.filter((r) => r.storeId === activeStore.id) : []),
    [promoRedemptions, activeStore]
  );
  const storeTotalDiscountSavedIqd = useMemo(
    () => storeRedemptions.reduce((sum, r) => sum + (r.discountAmountIqd ?? 0), 0),
    [storeRedemptions]
  );

  const customerPurchaseSummary = useMemo(() => {
    const map = new Map<
      string,
      { customerRef: string; count: number; totalSavedIqd: number; lastCampaign: string; lastRedeemedAt: string }
    >();
    for (const r of storeRedemptions) {
      const ref = r.customerRef?.trim();
      if (!ref) continue;
      const key = ref.toLowerCase();
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          customerRef: ref,
          count: 1,
          totalSavedIqd: r.discountAmountIqd ?? 0,
          lastCampaign: r.campaignNameAr,
          lastRedeemedAt: r.redeemedAt,
        });
      } else {
        existing.count += 1;
        existing.totalSavedIqd += r.discountAmountIqd ?? 0;
        if (r.redeemedAt > existing.lastRedeemedAt) {
          existing.lastRedeemedAt = r.redeemedAt;
          existing.lastCampaign = r.campaignNameAr;
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [storeRedemptions]);

  const activeMerchantPlan = useMemo(() => {
    if (!activeStore) return plans[0];
    const activeSub = subscriptions.find(
      (s) => s.merchantId === activeStore.merchantId && s.status === 'active'
    );
    return plans.find((p) => p.id === activeSub?.planId) ?? plans[0];
  }, [activeStore, subscriptions, plans]);

  const merchantStoreIds = useMemo(
    () =>
      new Set(
        activeStore ? visibleStores.filter((s) => s.merchantId === activeStore.merchantId).map((s) => s.id) : []
      ),
    [activeStore, visibleStores]
  );

  const merchantExtraBranchesCount = useMemo(
    () => branches.filter((b) => merchantStoreIds.has(b.storeId)).length,
    [branches, merchantStoreIds]
  );

  const activeStoreBranches = useMemo(
    () => branches.filter((b) => (activeStore ? b.storeId === activeStore.id : false)),
    [branches, activeStore]
  );

  const merchantTotals = useMemo(() => {
    const sent = storeCampaigns.reduce((sum, c) => sum + c.stats.notificationsSent, 0);
    const opens = storeCampaigns.reduce((sum, c) => sum + c.stats.adOpens, 0);
    const interactions = storeCampaigns.reduce(
      (sum, c) => sum + c.stats.saves + c.stats.directionsClicks + c.stats.promoCopies,
      0
    );
    const redemptions = storeCampaigns.reduce((sum, c) => sum + (c.stats.redemptions ?? 0), 0);
    const activeCount = storeCampaigns.filter((c) => c.status === 'active').length;
    const openRate = sent > 0 ? ((opens / sent) * 100).toFixed(1) : '0.0';
    return { sent, opens, interactions, redemptions, activeCount, openRate };
  }, [storeCampaigns]);

  const reportData = useMemo(() => {
    const baseSent = Math.max(40, merchantTotals.sent || 200);
    const baseOpens = Math.max(12, merchantTotals.opens || 65);
    const labels =
      reportPeriod === 'daily'
        ? ['08:00', '11:00', '14:00', '17:00', '20:00', '22:00']
        : reportPeriod === 'weekly'
          ? ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة']
          : ['الأسبوع 1', 'الأسبوع 2', 'الأسبوع 3', 'الأسبوع 4'];
    const weights =
      reportPeriod === 'daily'
        ? [0.08, 0.14, 0.22, 0.18, 0.26, 0.12]
        : reportPeriod === 'weekly'
          ? [0.13, 0.12, 0.14, 0.13, 0.15, 0.18, 0.15]
          : [0.22, 0.24, 0.26, 0.28];

    return labels.map((label, idx) => ({
      label,
      إشعارات: Math.round(baseSent * weights[idx]),
      فتحات: Math.round(baseOpens * weights[idx]),
    }));
  }, [merchantTotals, reportPeriod]);

  const mapCenter: [number, number] = activeStore
    ? [activeStore.lat, activeStore.lng]
    : [cities[0]?.centerLat ?? 32.4822, cities[0]?.centerLng ?? 44.4328];

  const handleToggleDay = (day: number) => {
    setCampDays((prev) =>
      prev.includes(day) ? (prev.length > 1 ? prev.filter((d) => d !== day) : prev) : [...prev, day]
    );
  };

  const resetCampaignForm = () => {
    setEditingCampaignId(null);
    setCampName('');
    setCampTitle('');
    setCampHeadline('');
    setCampDetails('');
    setCampDiscount('خصم 15%');
    setCampPromo('HILLA15');
    setCampBannerUrl('');
    setCampRadius(200);
    setCampBudget(75000);
    setCampMaxRedemptions(0);
    setCampAudienceMode('all');
    setCampMinPurchases(0);
    setCampMinPurchasesWindowDays(0);
    setCampStart(new Date().toISOString().slice(0, 10));
    setCampEnd(new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10));
    setCampStartTime('09:00');
    setCampEndTime('23:00');
    setCampDays([0, 1, 2, 3, 4, 5, 6]);
  };

  const openCloneCampaign = (camp: Campaign) => {
    setEditingCampaignId(null);
    setCampName(`${camp.nameAr} (نسخة)`);
    setCampTitle(camp.titleAr);
    setCampHeadline(camp.headlineAr);
    setCampDetails(camp.detailsAr || '');
    setCampDiscount(camp.discountText);
    const baseCode = camp.promoCode.replace(/[^A-Z0-9]/gi, '').slice(0, 8).toUpperCase() || 'OFFER';
    setCampPromo(`${baseCode}${String(Math.floor(10 + Math.random() * 89))}`);
    setCampBannerUrl(camp.bannerUrl || '');
    setCampRadius(camp.radiusMeters);
    setCampBudget(camp.budgetIqd);
    setCampMaxRedemptions(camp.maxRedemptions ?? 0);
    setCampAudienceMode(
      camp.audienceMode ?? ((camp.minPurchases ?? 0) > 0 ? 'returning_customers' : 'all')
    );
    setCampMinPurchases(camp.minPurchases ?? 0);
    setCampMinPurchasesWindowDays(camp.minPurchasesWindowDays ?? 0);
    setCampStart(new Date().toISOString().slice(0, 10));
    setCampEnd(new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10));
    setCampStartTime(camp.schedule?.startTime || '09:00');
    setCampEndTime(camp.schedule?.endTime || '23:00');
    setCampDays(camp.schedule?.daysOfWeek ? [...camp.schedule.daysOfWeek] : [0, 1, 2, 3, 4, 5, 6]);
    setShowCampaignForm(true);
    onNotify('تم نسخ الحملة وجدولتها لمدة 30 يوماً — راجع الرمز الترويجي ثم احفظ.', 'success');
  };

  const openEditCampaign = (camp: Campaign) => {
    setEditingCampaignId(camp.id);
    setCampName(camp.nameAr);
    setCampTitle(camp.titleAr);
    setCampHeadline(camp.headlineAr);
    setCampDetails(camp.detailsAr || '');
    setCampDiscount(camp.discountText);
    setCampPromo(camp.promoCode);
    setCampBannerUrl(camp.bannerUrl || '');
    setCampRadius(camp.radiusMeters);
    setCampBudget(camp.budgetIqd);
    setCampMaxRedemptions(camp.maxRedemptions ?? 0);
    setCampAudienceMode(
      camp.audienceMode ?? ((camp.minPurchases ?? 0) > 0 ? 'returning_customers' : 'all')
    );
    setCampMinPurchases(camp.minPurchases ?? 0);
    setCampMinPurchasesWindowDays(camp.minPurchasesWindowDays ?? 0);
    setCampStart(camp.startDate);
    setCampEnd(camp.endDate);
    setCampStartTime(camp.schedule.startTime);
    setCampEndTime(camp.schedule.endTime);
    setCampDays(camp.schedule.daysOfWeek);
    setShowCampaignForm(true);
  };

  const handleSubmitCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStore) return;
    setBusy(true);
    try {
      const payload = {
        nameAr: campName,
        titleAr: campTitle,
        headlineAr: campHeadline,
        detailsAr: campDetails,
        discountText: campDiscount,
        promoCode: campPromo.toUpperCase(),
        ...(campBannerUrl ? { bannerUrl: campBannerUrl } : {}),
        radiusMeters: Number(campRadius),
        budgetIqd: Number(campBudget),
        maxRedemptions: Math.max(0, Math.floor(Number(campMaxRedemptions) || 0)),
        audienceMode: campAudienceMode,
        minPurchases:
          campAudienceMode === 'returning_customers'
            ? Math.max(1, Math.floor(Number(campMinPurchases) || 1))
            : 0,
        minPurchasesWindowDays:
          campAudienceMode === 'returning_customers'
            ? Math.max(0, Math.floor(Number(campMinPurchasesWindowDays) || 0))
            : 0,
        startDate: campStart,
        endDate: campEnd,
        schedule: {
          daysOfWeek: campDays,
          startTime: campStartTime,
          endTime: campEndTime,
        },
      };

      if (editingCampaignId !== null) {
        await api.updateCampaign(editingCampaignId, payload);
        onNotify('تم حفظ تعديلات الحملة الإعلانية بنجاح.', 'success');
      } else {
        const res = await api.createCampaign({
          ...payload,
          storeId: activeStore.id,
          priorityScore: 2,
          cooldownMinutes: 240,
        });
        onNotify(
          res.campaign.status === 'active'
            ? 'تم نشر الحملة الإعلانية مباشرة دون انتظار المراجعة!'
            : 'تم إنشاء الإعلان الأول للمتجر وإرساله لمراجعة الإدارة.',
          'success'
        );
      }
      setShowCampaignForm(false);
      resetCampaignForm();
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ الحملة.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCampaignStatus = async (camp: Campaign) => {
    setBusy(true);
    try {
      const next = camp.status === 'active' ? 'paused' : 'active';
      await api.updateCampaign(camp.id, { status: next });
      await onRefresh();
      onNotify(next === 'paused' ? 'تم إيقاف الحملة مؤقتاً.' : 'تم إعادة تفعيل الحملة.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تعديل حالة الحملة.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCampaign = async (id: number) => {
    setBusy(true);
    try {
      await api.deleteCampaign(id);
      await onRefresh();
      onNotify('تم حذف الحملة بنجاح.', 'success');
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        onNotify('حذف الحملات محمي بصلاحية الدخول: يرجى تسجيل الدخول من تبويب «الإدارة المركزية».', 'error');
      } else {
        onNotify(err instanceof Error ? err.message : 'تعذر حذف الحملة.', 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  const resetStoreForm = () => {
    setEditingStoreId(null);
    setStoreNameAr('');
    setStoreNameEn('');
    setStoreCategoryId(categories[0]?.id ?? 1);
    setStorePhone('0780');
    setStoreAddress('');
    setStoreLandmark('');
    setStoreDesc('');
    setStoreImageUrl('');
    setStoreLat(32.4822);
    setStoreLng(44.4328);
  };

  const openEditStore = (store: Store) => {
    setEditingStoreId(store.id);
    setStoreNameAr(store.nameAr);
    setStoreNameEn(store.nameEn);
    setStoreCategoryId(store.categoryId);
    setStorePhone(store.phone);
    setStoreAddress(store.addressAr);
    setStoreLandmark(store.landmarkAr || '');
    setStoreDesc(store.descriptionAr || '');
    setStoreImageUrl(store.imageUrl || '');
    setStoreLat(store.lat);
    setStoreLng(store.lng);
    setShowStoreForm(true);
  };

  const handleStoreImageUpload = (file: File | undefined) => {
    if (!file) return;
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      onNotify('يرجى اختيار صورة بصيغة PNG أو JPG أو WEBP فقط.', 'error');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      onNotify('الحد الأقصى لحجم صورة المحل هو 2 ميجابايت.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result !== 'string') return;
      setBusy(true);
      try {
        const res = await api.uploadImage(reader.result);
        setStoreImageUrl(res.url);
        onNotify('تم رفع صورة المحل بنجاح.', 'success');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'تعذر رفع صورة المحل.', 'error');
      } finally {
        setBusy(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitStore = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (editingStoreId !== null) {
        await api.updateStore(editingStoreId, {
          nameAr: storeNameAr,
          nameEn: storeNameEn,
          categoryId: storeCategoryId,
          descriptionAr: storeDesc,
          phone: storePhone,
          addressAr: storeAddress,
          landmarkAr: storeLandmark,
          lat: storeLat,
          lng: storeLng,
          ...(storeImageUrl ? { imageUrl: storeImageUrl } : {}),
        });
        onNotify('تم تحديث بيانات المحل وموقعه على الخريطة.', 'success');
      } else {
        const res = await api.createStore({
          nameAr: storeNameAr,
          nameEn: storeNameEn,
          categoryId: storeCategoryId,
          cityId: storeCityId,
          descriptionAr: storeDesc,
          phone: storePhone,
          addressAr: storeAddress,
          landmarkAr: storeLandmark,
          lat: storeLat,
          lng: storeLng,
          ...(storeImageUrl ? { imageUrl: storeImageUrl } : {}),
        });
        setSelectedStoreId(res.store.id);
        onNotify('تم تسجيل المحل التجاري وهو الآن بانتظار موافقة الإدارة.', 'success');
      }
      setShowStoreForm(false);
      resetStoreForm();
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ بيانات المحل.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSubscribe = async (planId: number) => {
    if (!activeStore) return;
    setBusy(true);
    try {
      const res = await api.checkoutSubscription({
        merchantId: activeStore.merchantId,
        merchantNameAr: activeStore.nameAr,
        planId,
        couponCode: couponInput.trim() || undefined,
      });
      setCouponInput('');
      setActiveInvoiceId(res.invoice.id);
      setWebhookTxRef(`ZC-BB-${Math.floor(1000000 + Math.random() * 8999999)}`);
      await onRefresh();
      onNotify(`تم إصدار الفاتورة ${res.invoice.invoiceNumber} بحالة معلقة حتى التحقق من الدفع.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر إصدار الاشتراك.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyPayment = async (invoiceId: number) => {
    if (!webhookTxRef.trim()) {
      onNotify('يرجى إدخال رقم مرجع العملية للتحقق الخادمي.', 'error');
      return;
    }
    setBusy(true);
    try {
      await api.verifyPaymentWebhook({
        invoiceId,
        gateway,
        gatewayTxRef: webhookTxRef.trim(),
      });
      setActiveInvoiceId(null);
      setWebhookTxRef('');
      await onRefresh();
      onNotify('تم التحقق من العملية وتأكيد دفع الفاتورة بنجاح.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'فشل التحقق من الدفع.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyRedemption = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!redeemInput.trim()) return;
    setBusy(true);
    setRedeemResult(null);
    const parsedDiscount = redeemDiscountIqd.trim() ? Number(redeemDiscountIqd) : 0;
    try {
      const res = await api.verifyRedemption({
        codeOrToken: redeemInput.trim(),
        storeId: activeStore?.id,
        customerRef: redeemRef.trim() || undefined,
        discountAmountIqd: Number.isFinite(parsedDiscount) && parsedDiscount > 0 ? parsedDiscount : undefined,
        note: redeemNote.trim() || undefined,
      });
      setRedeemResult({
        tone: 'success',
        message: `تم التحقق بنجاح وتسجيل الاسترداد — ${res.redemption.discountText}`,
        detail: `${res.redemption.campaignNameAr} · الرمز ${res.redemption.promoCode}${
          res.redemption.discountAmountIqd ? ` · توفير ${formatIqd(res.redemption.discountAmountIqd)}` : ''
        }`,
      });
      setRedeemInput('');
      setRedeemRef('');
      setRedeemDiscountIqd('');
      setRedeemNote('');
      await onRefresh();
      onNotify(`تم تسجيل استرداد القسيمة ${res.redemption.promoCode} بنجاح.`, 'success');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذر التحقق من رمز الخصم.';
      setRedeemResult({ tone: 'error', message });
      onNotify(message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStore) return;
    setBusy(true);
    try {
      await api.createBranch({
        storeId: activeStore.id,
        nameAr: branchNameAr.trim(),
        addressAr: branchAddressAr.trim(),
        phone: branchPhone.trim(),
        lat: branchLat,
        lng: branchLng,
      });
      setBranchNameAr('');
      setBranchAddressAr('');
      setBranchPhone(activeStore.phone || '0780');
      setShowBranchForm(false);
      await onRefresh();
      onNotify('تمت إضافة الفرع الجديد وربطه بالمنشأة النشطة.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر إضافة الفرع.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleBranch = async (branch: StoreBranch) => {
    setBusy(true);
    try {
      await api.updateBranch(branch.id, { isActive: !branch.isActive });
      await onRefresh();
      onNotify(branch.isActive ? 'تم إيقاف الفرع مؤقتاً.' : 'تم تفعيل الفرع.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحديث حالة الفرع.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteBranch = async (branch: StoreBranch) => {
    setBusy(true);
    try {
      await api.deleteBranch(branch.id);
      await onRefresh();
      onNotify(`تم حذف الفرع «${branch.nameAr}».`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حذف الفرع.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleMerchantLogout = () => {
    setAuthToken(null);
    onUserChange(null);
    onNotify('تم تسجيل الخروج والعودة إلى وضع العرض التجريبي.', 'success');
  };

  const storeInvoices = activeStore
    ? invoices.filter((i) => i.merchantId === activeStore.merchantId)
    : [];

  const merchantExpiryAlerts = useMemo(() => {
    const allowedMerchantIds = new Set(visibleStores.map((s) => s.merchantId));
    return subscriptions
      .filter((sub) =>
        activeStore ? sub.merchantId === activeStore.merchantId : allowedMerchantIds.has(sub.merchantId)
      )
      .map((sub) => {
        const daysLeft = Math.ceil((new Date(sub.endsAt).getTime() - Date.now()) / 86400000);
        const store = visibleStores.find((s) => s.merchantId === sub.merchantId);
        const plan = plans.find((p) => p.id === sub.planId);
        return {
          sub,
          daysLeft,
          storeName: store?.nameAr || activeStore?.nameAr || `متجر #${sub.merchantId}`,
          planName: plan?.nameAr || `#${sub.planId}`,
        };
      })
      .filter((item) => item.daysLeft <= 3)
      .sort((a, b) => a.daysLeft - b.daysLeft);
  }, [subscriptions, visibleStores, activeStore, plans]);

  return (
    <div className="space-y-6">
      {/* Header & Store Selector */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            بوابة أصحاب المحلات
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            إدارة مستقلة لكل منشأة تجارية، تصميم بطاقات الإعلان، تعديل الحملات والمواقع، نطاقات Geofencing، والفواتير بالدينار العراقي.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {visibleStores.length > 0 && (
            <>
              <label className="text-xs text-slate-500 dark:text-slate-400" htmlFor="merchant-store-select">
                المنشأة النشطة:
              </label>
              <select
                id="merchant-store-select"
                value={activeStore?.id ?? ''}
                onChange={(e) => setSelectedStoreId(Number(e.target.value))}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {visibleStores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nameAr} — {APPROVAL_STATUS_LABEL[s.approvalStatus].text}
                  </option>
                ))}
              </select>
            </>
          )}

          {/* Printable Customer App Install QR Poster Button */}
          {activeStore && (
            <button
              type="button"
              onClick={() => setShowAppInstallPoster(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/30 hover:bg-teal-100 dark:hover:bg-teal-950/60 px-3 py-2 text-xs font-medium text-teal-800 dark:text-teal-300 whitespace-nowrap transition-colors"
            >
              <QrCode className="w-3.5 h-3.5" />
              ملصق QR تثبيت التطبيق
            </button>
          )}

          {/* Merchant Subscription Expiry Notification Bell */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowMerchantAlerts((v) => !v)}
              title="تنبيهات انتهاء الاشتراك"
              className={`relative inline-flex items-center justify-center rounded-lg border px-2.5 py-2 transition-colors ${
                merchantExpiryAlerts.length > 0
                  ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                  : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
              }`}
            >
              <Bell className="w-4 h-4" />
              {merchantExpiryAlerts.length > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {merchantExpiryAlerts.length}
                </span>
              )}
            </button>

            {showMerchantAlerts && (
              <div className="absolute left-0 mt-2 w-80 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-lg z-40 overflow-hidden text-right">
                <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                  <span className="font-semibold text-xs text-slate-900 dark:text-slate-100">
                    تنبيهات اشتراك المتجر
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowMerchantAlerts(false)}
                    className="text-slate-400 hover:text-slate-600 text-xs"
                  >
                    ✕
                  </button>
                </div>
                {merchantExpiryAlerts.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-500">
                    اشتراكك ساري المفعول ولا توجد تنبيهات انتهاء قريبة.
                  </div>
                ) : (
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {merchantExpiryAlerts.map(({ sub, daysLeft, storeName, planName }) => (
                      <div key={sub.id} className="p-3 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-xs text-slate-900 dark:text-slate-100">
                            {storeName}
                          </span>
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                              daysLeft <= 0
                                ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                            }`}
                          >
                            {daysLeft <= 0 ? `منتهي منذ ${Math.abs(daysLeft)} يوم` : `ينتهي خلال ${daysLeft} يوم`}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 flex items-center justify-between">
                          <span>{planName}</span>
                          <span className="font-mono">ينتهي: {sub.endsAt.slice(0, 10)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {!isCashierMode && (
                  <div className="p-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50">
                    <button
                      type="button"
                      onClick={() => {
                        setSubTab('billing');
                        setShowMerchantAlerts(false);
                      }}
                      className="w-full rounded-lg bg-teal-700 hover:bg-teal-800 text-white py-1.5 text-xs font-medium"
                    >
                      تجديد الاشتراك والباقات
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {currentUser ? (
            <button
              type="button"
              onClick={handleMerchantLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              خروج ({currentUser.fullName})
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate(ROUTES.merchantRegister)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-3.5 py-2 text-xs font-medium text-white whitespace-nowrap transition-colors"
              >
                <UserPlus className="w-3.5 h-3.5" />
                تسجيل تاجر جديد
              </button>
              <button
                type="button"
                onClick={() => onNavigate(ROUTES.merchantLogin)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 whitespace-nowrap transition-colors"
              >
                <LogIn className="w-3.5 h-3.5" />
                دخول التاجر
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Ownership Isolation Status Strip */}
      {isMerchantIsolated && (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 px-4 py-2.5 text-xs text-emerald-900 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            عزل الحساب مفعّل: تشاهد وتدير متاجر وحملات وفروع حسابك فقط (#{currentUser.merchantId}).
          </span>
          <span className="font-mono">{visibleStores.length} متاجر مرتبطة</span>
        </div>
      )}

      {/* New isolated merchant empty state */}
      {isMerchantIsolated && visibleStores.length === 0 && (
        <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] p-6 text-center space-y-3">
          <div className="text-base font-semibold text-slate-900 dark:text-slate-100">
            أهلاً بك {currentUser.fullName} — حسابك جاهز ولا توجد متاجر مرتبطة به بعد
          </div>
          <p className="text-xs text-slate-500">
            سجّل أول محل تجاري لك لبدء إطلاق الحملات الجغرافية وقسائم QR الخاصة بك.
          </p>
          <button
            type="button"
            onClick={() => {
              resetStoreForm();
              setSubTab('stores');
              setShowStoreForm(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-4 py-2 text-xs font-medium"
          >
            <Plus className="w-4 h-4" />
            تسجيل أول محل تجاري
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">إشعارات مرسلة</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {merchantTotals.sent.toLocaleString('en-US')}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            للحملات التابعة لهذا المتجر
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">مرات فتح الإعلان</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {merchantTotals.opens.toLocaleString('en-US')}
          </div>
          <div className="mt-1 text-xs text-teal-700 dark:text-teal-400 tabular-nums">
            معدل الفتح: {merchantTotals.openRate}%
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">إجمالي التفاعلات</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {merchantTotals.interactions.toLocaleString('en-US')}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            حفظ · اتجاهات · نسخ رمز
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">قسائم مستردة فعلياً</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {merchantTotals.redemptions.toLocaleString('en-US')}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {merchantTotals.activeCount} / {storeCampaigns.length} حملات فعالة
          </div>
        </div>
      </div>

      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg w-fit border border-slate-200 dark:border-slate-800">
        {(isCashierMode
          ? [{ id: 'redeem', label: 'مسح واسترداد QR (وضع الكاشير)' }]
          : [
              { id: 'campaigns', label: 'الحملات والمصمم' },
              { id: 'stores', label: 'بيانات المحل والخريطة' },
              { id: 'redeem', label: 'استرداد القسائم QR' },
              { id: 'staff', label: 'الكاشير والتقييمات' },
              { id: 'reports', label: 'التقارير والأداء' },
              { id: 'billing', label: 'الباقات والفواتير IQD' },
            ]
        ).map((tab) => (
          <button
            key={tab.id}
            onClick={() => setSubTab(tab.id as typeof subTab)}
            className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              subTab === tab.id
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: Campaigns + Ad Banner Designer */}
      {subTab === 'campaigns' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              حملات {activeStore?.nameAr}
            </h2>
            <button
              onClick={() => {
                if (showCampaignForm) {
                  setShowCampaignForm(false);
                  resetCampaignForm();
                } else {
                  resetCampaignForm();
                  setShowCampaignForm(true);
                }
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2 text-sm font-medium text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              {showCampaignForm ? 'إغلاق النموذج' : 'حملة إعلانية جديدة'}
            </button>
          </div>

          {showCampaignForm && (
            <form
              onSubmit={handleSubmitCampaign}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {editingCampaignId !== null
                    ? `تعديل الحملة رقم #${editingCampaignId}`
                    : 'إنشاء حملة إعلانية جديدة'}
                </h3>
                {editingCampaignId !== null && (
                  <button
                    type="button"
                    onClick={() => {
                      resetCampaignForm();
                      setShowCampaignForm(false);
                    }}
                    className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                  >
                    إلغاء التعديل
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">اسم الحملة الداخلي</label>
                  <input
                    required
                    value={campName}
                    onChange={(e) => setCampName(e.target.value)}
                    placeholder="مثال: عرض الغداء اليومي"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">عنوان الإعلان</label>
                  <input
                    required
                    value={campTitle}
                    onChange={(e) => setCampTitle(e.target.value)}
                    placeholder="خصم 20% على الوجبات اليوم"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">الخصم / رمز العرض</label>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      value={campDiscount}
                      onChange={(e) => setCampDiscount(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                    />
                    <input
                      value={campPromo}
                      onChange={(e) => setCampPromo(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">العبارة الإعلانية للإشعار</label>
                  <input
                    required
                    value={campHeadline}
                    onChange={(e) => setCampHeadline(e.target.value)}
                    placeholder="أهلاً بك، أنت بالقرب من محلنا. استمتع بخصم خاص اليوم."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">تفاصيل إضافية وشروط العرض</label>
                  <input
                    value={campDetails}
                    onChange={(e) => setCampDetails(e.target.value)}
                    placeholder="يسري العرض للطلبات داخل الصالة أو الاستلام المباشر..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <AdBannerDesigner
                storeName={activeStore?.nameAr || ''}
                title={campTitle}
                discountText={campDiscount}
                promoCode={campPromo}
                endDate={campEnd}
                currentBannerUrl={campBannerUrl}
                onSaveBanner={(url) => setCampBannerUrl(url)}
                onNotify={onNotify}
              />

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                    النطاق الجغرافي (بالمتر)
                  </label>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {RADIUS_PRESETS.map((r) => (
                      <button
                        type="button"
                        key={r}
                        onClick={() => setCampRadius(r)}
                        className={`px-3 py-1 text-xs rounded-md border transition-colors font-mono tabular-nums ${
                          campRadius === r
                            ? 'bg-teal-700 text-white border-teal-700'
                            : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {r >= 5000 ? `${r / 1000} كم` : `${r}م`}
                      </button>
                    ))}
                  </div>
                  <input
                    type="number"
                    min={50}
                    max={5000}
                    value={campRadius}
                    onChange={(e) => setCampRadius(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono tabular-nums"
                  />
                  {campRadius < 200 && (
                    <p className="mt-1.5 flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>تنبيه تقني: أقل من 200م قد يقلل دقة الرصد في الخلفية على أجهزة iOS وداخل المباني المغلقة.</span>
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">تاريخ البداية</label>
                    <input
                      type="date"
                      value={campStart}
                      onChange={(e) => setCampStart(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">تاريخ النهاية</label>
                    <input
                      type="date"
                      value={campEnd}
                      onChange={(e) => setCampEnd(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">ساعة البدء</label>
                    <input
                      type="time"
                      value={campStartTime}
                      onChange={(e) => setCampStartTime(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">ساعة الانتهاء</label>
                    <input
                      type="time"
                      value={campEndTime}
                      onChange={(e) => setCampEndTime(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(DAY_LABELS_AR).map(([dayNum, label]) => {
                    const num = Number(dayNum);
                    const active = campDays.includes(num);
                    return (
                      <button
                        type="button"
                        key={num}
                        onClick={() => handleToggleDay(num)}
                        className={`px-2.5 py-1 text-xs rounded-md border ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900 dark:bg-teal-700 dark:border-teal-700'
                            : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-slate-600 dark:text-slate-400">سقف القسائم:</label>
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      value={campMaxRedemptions}
                      onChange={(e) => setCampMaxRedemptions(Number(e.target.value))}
                      title="0 يعني غير محدود"
                      placeholder="0 = غير محدود"
                      className="w-24 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm font-mono tabular-nums"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">الجمهور المستهدف:</label>
                    <select
                      value={campAudienceMode}
                      onChange={(e) => {
                        const mode = e.target.value as 'all' | 'returning_customers';
                        setCampAudienceMode(mode);
                        if (mode === 'returning_customers' && campMinPurchases < 1) {
                          setCampMinPurchases(5);
                        } else if (mode === 'all') {
                          setCampMinPurchases(0);
                          setCampMinPurchasesWindowDays(0);
                        }
                      }}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium"
                    >
                      <option value="all">الكل بدون استثناء (جميع الزبائن)</option>
                      <option value="returning_customers">زبائن محددون حسب عدد الزيارات (إعلان حصري)</option>
                    </select>
                  </div>
                  {campAudienceMode === 'returning_customers' && (
                    <>
                      <div className="flex items-center gap-2">
                        <label className="text-xs text-slate-600 dark:text-slate-400">عدد الزيارات (فأكثر):</label>
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={campMinPurchases}
                          onChange={(e) => setCampMinPurchases(Math.max(1, Number(e.target.value) || 1))}
                          className="w-20 rounded-lg border border-teal-400 dark:border-teal-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm font-mono tabular-nums"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <label className="text-xs text-slate-600 dark:text-slate-400">خلال فترة:</label>
                        <select
                          value={campMinPurchasesWindowDays}
                          onChange={(e) => setCampMinPurchasesWindowDays(Number(e.target.value))}
                          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                        >
                          <option value={0}>كل الفترات</option>
                          <option value={30}>آخر شهر (30 يوماً)</option>
                          <option value={90}>آخر 3 أشهر (90 يوماً)</option>
                          <option value={180}>آخر 6 أشهر (180 يوماً)</option>
                          <option value={365}>آخر سنة (365 يوماً)</option>
                        </select>
                      </div>
                      {activeStore && (() => {
                        const cutoffMs =
                          campMinPurchasesWindowDays > 0
                            ? Date.now() - campMinPurchasesWindowDays * 86400000
                            : 0;
                        const counts = new Map<string, number>();
                        for (const r of promoRedemptions) {
                          if (r.storeId !== activeStore.id || !r.customerRef) continue;
                          if (cutoffMs > 0) {
                            const t = new Date(r.redeemedAt).getTime();
                            if (!Number.isFinite(t) || t < cutoffMs) continue;
                          }
                          const key = r.customerRef.trim().toLowerCase();
                          counts.set(key, (counts.get(key) ?? 0) + 1);
                        }
                        let eligibleCount = 0;
                        for (const c of counts.values()) {
                          if (c >= Math.max(1, campMinPurchases)) eligibleCount += 1;
                        }
                        return (
                          <span className="inline-flex items-center rounded-full border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                            المؤهلون حالياً: {eligibleCount} زبون
                          </span>
                        );
                      })()}
                    </>
                  )}
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-slate-600 dark:text-slate-400">الميزانية (د.ع):</label>
                    <input
                      type="number"
                      min={0}
                      step={5000}
                      value={campBudget}
                      onChange={(e) => setCampBudget(Number(e.target.value))}
                      className="w-32 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm font-mono tabular-nums"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-5 py-2 text-sm font-medium text-white whitespace-nowrap"
                  >
                    {editingCampaignId !== null ? 'حفظ التعديلات' : 'إرسال للمراجعة'}
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <div className="xl:col-span-7 overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
              <table className="w-full text-sm text-right">
                <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-medium">الحملة</th>
                    <th className="px-4 py-3 font-medium">النطاق</th>
                    <th className="px-4 py-3 font-medium">الحالة</th>
                    <th className="px-4 py-3 font-medium">الأداء</th>
                    <th className="px-4 py-3 font-medium">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {storeCampaigns.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                        لا توجد حملات مسجلة لهذا المتجر بعد. اضغط «حملة إعلانية جديدة» للبدء.
                      </td>
                    </tr>
                  ) : (
                    storeCampaigns.map((camp) => {
                      const st = CAMPAIGN_STATUS_LABEL[camp.status];
                      return (
                        <tr key={camp.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                          <td className="px-4 py-3">
                            <div className="flex items-start gap-2.5">
                              {camp.bannerUrl && (
                                <img
                                  src={camp.bannerUrl}
                                  alt={camp.nameAr}
                                  referrerPolicy="no-referrer"
                                  className="w-16 h-9 rounded object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                                />
                              )}
                              <div>
                                <div className="font-medium text-slate-900 dark:text-slate-100">{camp.nameAr}</div>
                                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                  {camp.discountText} · {camp.startDate} إلى {camp.endDate}
                                </div>
                                {camp.rejectionReason && (
                                  <div className="text-xs text-red-600 dark:text-red-400 mt-1">
                                    سبب الرفض: {camp.rejectionReason}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {formatMeters(camp.radiusMeters)}
                          </td>
                          <td className={`px-4 py-3 text-xs font-medium whitespace-nowrap ${st.color}`}>
                            {st.text}
                          </td>
                          <td className="px-4 py-3 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {camp.stats.notificationsSent} إرسال · {camp.stats.adOpens} فتح
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => openEditCampaign(camp)}
                                title="تعديل الحملة وتصميم الإعلان"
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => openCloneCampaign(camp)}
                                title="نسخ الحملة وإعادة جدولتها"
                                className="p-1.5 rounded-md border border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/30"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              {(camp.status === 'active' || camp.status === 'paused') && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleToggleCampaignStatus(camp)}
                                  title={camp.status === 'active' ? 'إيقاف مؤقت' : 'تفعيل'}
                                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  {camp.status === 'active' ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleDeleteCampaign(camp.id)}
                                title="حذف الحملة (يتطلب دخول الإدارة)"
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="xl:col-span-5 space-y-2">
              <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>النطاق الجغرافي الحي (OpenStreetMap)</span>
                {activeStore && (
                  <span className="font-mono tabular-nums">
                    {activeStore.lat.toFixed(4)}, {activeStore.lng.toFixed(4)}
                  </span>
                )}
              </div>
              <LeafletMap
                center={mapCenter}
                zoom={15}
                heightClass="h-[340px]"
                circles={storeCampaigns.map((c) => ({
                  id: c.id,
                  lat: activeStore?.lat ?? 32.4822,
                  lng: activeStore?.lng ?? 44.4328,
                  radiusMeters: c.radiusMeters,
                  label: c.nameAr,
                  sublabel: formatMeters(c.radiusMeters),
                  color: c.status === 'active' ? '#0f766e' : '#d97706',
                }))}
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Stores (Create + Full Edit + Image Upload) */}
      {subTab === 'stores' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              تسجيل وتعديل المحلات التجارية
            </h2>
            <button
              onClick={() => {
                if (showStoreForm) {
                  setShowStoreForm(false);
                  resetStoreForm();
                } else {
                  resetStoreForm();
                  setShowStoreForm(true);
                }
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2 text-sm font-medium text-white whitespace-nowrap shrink-0"
            >
              <MapPin className="w-4 h-4" />
              {showStoreForm ? 'إخفاء النموذج' : 'تسجيل محل جديد'}
            </button>
          </div>

          {showStoreForm && (
            <form
              onSubmit={handleSubmitStore}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 grid grid-cols-1 lg:grid-cols-12 gap-5"
            >
              <div className="lg:col-span-6 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                  <h3 className="text-sm font-semibold">
                    {editingStoreId !== null ? `تعديل بيانات المحل #${editingStoreId}` : 'تسجيل محل تجاري جديد'}
                  </h3>
                  {editingStoreId !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        resetStoreForm();
                        setShowStoreForm(false);
                      }}
                      className="text-xs text-slate-500"
                    >
                      إلغاء
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">اسم المحل (عربي)</label>
                    <input
                      required
                      value={storeNameAr}
                      onChange={(e) => setStoreNameAr(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">اسم المحل (إنجليزي)</label>
                    <input
                      required
                      value={storeNameEn}
                      onChange={(e) => setStoreNameEn(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">نوع النشاط التجاري</label>
                    <select
                      value={storeCategoryId}
                      onChange={(e) => setStoreCategoryId(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                    >
                      {categories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.nameAr}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">رقم التواصل</label>
                    <input
                      required
                      value={storePhone}
                      onChange={(e) => setStorePhone(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">المدينة</label>
                    <select
                      value={storeCityId}
                      onChange={(e) => {
                        const nextId = Number(e.target.value);
                        setStoreCityId(nextId);
                        const city = cities.find((c) => c.id === nextId);
                        if (city) {
                          setStoreLat(city.centerLat);
                          setStoreLng(city.centerLng);
                        }
                      }}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                    >
                      {activeCities.map((city) => (
                        <option key={city.id} value={city.id}>
                          {city.nameAr}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">العنوان التفصيلي</label>
                    <input
                      required
                      value={storeAddress}
                      onChange={(e) => setStoreAddress(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">أقرب نقطة دالة</label>
                    <input
                      value={storeLandmark}
                      onChange={(e) => setStoreLandmark(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">وصف النشاط</label>
                  <textarea
                    rows={2}
                    value={storeDesc}
                    onChange={(e) => setStoreDesc(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                  />
                </div>

                {/* Store image upload */}
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800">
                    <ImagePlus className="w-3.5 h-3.5" />
                    رفع صورة المحل
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => handleStoreImageUpload(e.target.files?.[0])}
                    />
                  </label>
                  {storeImageUrl && (
                    <img
                      src={storeImageUrl}
                      alt="معاينة صورة المحل"
                      referrerPolicy="no-referrer"
                      className="h-10 w-16 rounded object-cover border border-slate-200 dark:border-slate-700"
                    />
                  )}
                </div>

                <div className="flex items-center justify-between pt-2">
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    GPS: {storeLat.toFixed(5)}, {storeLng.toFixed(5)}
                  </span>
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-lg bg-teal-700 hover:bg-teal-800 px-5 py-2 text-sm font-medium text-white"
                  >
                    {editingStoreId !== null ? 'حفظ تعديلات المحل' : 'حفظ وإرسال للموافقة'}
                  </button>
                </div>
              </div>

              <div className="lg:col-span-6 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    حدد موقع المحل يدوياً بالنقر على الخريطة، أو تلقائياً من داخل المحل:
                  </p>
                  <button
                    type="button"
                    disabled={locatingStoreGps}
                    onClick={handleAutoDetectStoreLocation}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>{locatingStoreGps ? 'جاري تحديد الموقع...' : 'تعيين موقعي الحالي تلقائياً (GPS)'}</span>
                  </button>
                </div>
                <LeafletMap
                  center={[storeLat, storeLng]}
                  zoom={16}
                  heightClass="h-80"
                  onMapClick={(lat, lng) => {
                    setStoreLat(lat);
                    setStoreLng(lng);
                  }}
                  circles={[
                    {
                      id: 'store-form-preview',
                      lat: storeLat,
                      lng: storeLng,
                      radiusMeters: 200,
                      label: storeNameAr || 'موقع المحل',
                      sublabel: 'معاينة 200م',
                      color: '#0f766e',
                    },
                  ]}
                />
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {visibleStores.map((store) => {
              const cat = categories.find((c) => c.id === store.categoryId);
              const status = APPROVAL_STATUS_LABEL[store.approvalStatus];
              return (
                <div
                  key={store.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden flex flex-col"
                >
                  <div className="aspect-[4/3] w-full bg-slate-100 dark:bg-slate-900 overflow-hidden">
                    <img
                      src={store.imageUrl}
                      alt={store.nameAr}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="p-4 flex-1 flex flex-col gap-2">
                    <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                      <span>{cat?.nameAr ?? 'متجر'}</span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-medium ${status.color}`}>{status.text}</span>
                    </div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      {store.nameAr}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                      {store.addressAr} — {store.landmarkAr}
                    </p>
                    <div className="mt-auto pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono tabular-nums text-slate-500">
                        {store.lat.toFixed(4)}, {store.lng.toFixed(4)}
                      </span>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => openEditStore(store)}
                          className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-200 hover:underline font-medium"
                        >
                          <Pencil className="w-3 h-3" />
                          تعديل
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedStoreId(store.id);
                            setSubTab('campaigns');
                          }}
                          className="text-teal-700 dark:text-teal-400 font-medium hover:underline"
                        >
                          الحملات
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Multi-Branch Management tied to subscription plan */}
          {activeStore && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h3 className="text-base font-semibold flex items-center gap-2 text-slate-900 dark:text-slate-100">
                    <Building2 className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                    الفروع الإضافية لـ {activeStore.nameAr}
                  </h3>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    الاستهلاك الحالي: فرع رئيسي (1) + {merchantExtraBranchesCount} إضافي من أصل{' '}
                    {activeMerchantPlan?.maxBranches ?? 1} فروع مسموحة في باقة «{activeMerchantPlan?.nameAr ?? 'الأساسية'}»
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setBranchLat(Number((activeStore.lat + 0.0012).toFixed(5)));
                    setBranchLng(Number((activeStore.lng + 0.0012).toFixed(5)));
                    setBranchPhone(activeStore.phone);
                    setShowBranchForm((v) => !v);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {showBranchForm ? 'إخفاء نموذج الفرع' : 'إضافة فرع إضافي'}
                </button>
              </div>

              {1 + merchantExtraBranchesCount >= (activeMerchantPlan?.maxBranches ?? 1) && (
                <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    وصلت المنشأة للحد الأقصى من الفروع في الباقة الحالية ({activeMerchantPlan?.maxBranches ?? 1}). يرجى الترقية من تبويب «الباقات والفواتير IQD» لإضافة فروع أخرى.
                  </span>
                </div>
              )}

              {showBranchForm && (
                <form onSubmit={handleCreateBranch} className="grid grid-cols-1 lg:grid-cols-12 gap-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 p-4">
                  <div className="lg:col-span-6 space-y-3 text-xs">
                    <div>
                      <label className="block text-slate-600 dark:text-slate-400 mb-1">اسم الفرع</label>
                      <input
                        required
                        value={branchNameAr}
                        onChange={(e) => setBranchNameAr(e.target.value)}
                        placeholder="مثال: فرع شارع 60"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 dark:text-slate-400 mb-1">العنوان</label>
                      <input
                        required
                        value={branchAddressAr}
                        onChange={(e) => setBranchAddressAr(e.target.value)}
                        placeholder="قرب تقاطع جامعة بابل"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 dark:text-slate-400 mb-1">رقم الهاتف</label>
                      <input
                        required
                        value={branchPhone}
                        onChange={(e) => setBranchPhone(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
                      />
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <span className="font-mono tabular-nums text-slate-500">
                        {branchLat.toFixed(5)}, {branchLng.toFixed(5)}
                      </span>
                      <button
                        type="submit"
                        disabled={busy}
                        className="rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white px-4 py-2 font-medium"
                      >
                        حفظ الفرع
                      </button>
                    </div>
                  </div>
                  <div className="lg:col-span-6 space-y-1">
                    <p className="text-[11px] text-slate-500">انقر على الخريطة لتحديد إحداثيات الفرع الجديد</p>
                    <LeafletMap
                      center={[branchLat, branchLng]}
                      zoom={15}
                      heightClass="h-52"
                      onMapClick={(lat, lng) => {
                        setBranchLat(lat);
                        setBranchLng(lng);
                      }}
                      circles={[
                        {
                          id: 'branch-preview',
                          lat: branchLat,
                          lng: branchLng,
                          radiusMeters: 150,
                          label: branchNameAr || 'الفرع الجديد',
                          sublabel: '150م',
                          color: '#0f766e',
                        },
                      ]}
                    />
                  </div>
                </form>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-2 font-medium">الفرع</th>
                      <th className="py-2 font-medium">العنوان</th>
                      <th className="py-2 font-medium">الهاتف</th>
                      <th className="py-2 font-medium">الإحداثيات</th>
                      <th className="py-2 font-medium">الحالة</th>
                      <th className="py-2 font-medium">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {activeStoreBranches.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-slate-500">
                          لا توجد فروع إضافية مسجلة لهذا المحل بعد (الفرع الرئيسي معتمد تلقائياً).
                        </td>
                      </tr>
                    ) : (
                      activeStoreBranches.map((branch) => (
                        <tr key={branch.id}>
                          <td className="py-2.5 font-medium text-slate-900 dark:text-slate-100">{branch.nameAr}</td>
                          <td className="py-2.5 text-slate-600 dark:text-slate-400">{branch.addressAr}</td>
                          <td className="py-2.5 font-mono text-slate-500">{branch.phone}</td>
                          <td className="py-2.5 font-mono tabular-nums text-slate-500">
                            {branch.lat.toFixed(4)}, {branch.lng.toFixed(4)}
                          </td>
                          <td className={`py-2.5 font-medium ${branch.isActive ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500'}`}>
                            {branch.isActive ? 'نشط' : 'متوقف'}
                          </td>
                          <td className="py-2.5 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleToggleBranch(branch)}
                                className="text-teal-700 dark:text-teal-400 hover:underline font-medium"
                              >
                                {branch.isActive ? 'إيقاف' : 'تفعيل'}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleDeleteBranch(branch)}
                                title="حذف الفرع"
                                className="p-1 rounded border border-slate-200 dark:border-slate-700 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB: QR Coupon Verification & Redemption History */}
      {subTab === 'redeem' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <form
              onSubmit={handleVerifyRedemption}
              className="lg:col-span-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4"
            >
              <div className="flex items-center gap-2 text-base font-semibold">
                <QrCode className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                التحقق من قسيمة QR أو رمز الخصم
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                أدخل رمز الخصم الذي أبرزه الزبون أو الصق نص QR الكامل بصيغة <span className="font-mono" dir="ltr">NEARBY:id:CODE</span> لتأكيد الصلاحية وتسجيل الاسترداد فعلياً.
              </p>

              <div className="space-y-3 text-xs">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-slate-600 dark:text-slate-400">رمز الخصم أو نص QR</label>
                    <button
                      type="button"
                      onClick={() => setShowScanner(true)}
                      className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 hover:underline font-medium"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      مسح بالكاميرا
                    </button>
                  </div>
                  <input
                    required
                    value={redeemInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setRedeemInput(val);
                      const m = /^NEARBY:\d+:[A-Za-z0-9_-]+:([A-Za-z0-9_-]{3,40})$/i.exec(val.trim());
                      if (m?.[1]) setRedeemRef(m[1].toUpperCase());
                    }}
                    placeholder="مثال: NAKHEEL20 أو NEARBY:1:NAKHEEL20:CUST-XXXXXX"
                    dir="ltr"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-600 dark:text-slate-400 mb-1">مرجع الفاتورة / الزبون</label>
                    <input
                      value={redeemRef}
                      onChange={(e) => setRedeemRef(e.target.value)}
                      placeholder="فاتورة #1042"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 dark:text-slate-400 mb-1">قيمة الخصم الفعلية د.ع (اختياري)</label>
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={redeemDiscountIqd}
                      onChange={(e) => setRedeemDiscountIqd(e.target.value)}
                      placeholder="مثال: 5000"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono tabular-nums"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-slate-600 dark:text-slate-400 mb-1">ملاحظة الكاشير (اختياري)</label>
                  <input
                    value={redeemNote}
                    onChange={(e) => setRedeemNote(e.target.value)}
                    placeholder="مثال: طلب داخلي / استلام مباشر"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white py-2.5 text-sm font-medium"
              >
                تحقق وسجّل استرداد الخصم
              </button>

              {redeemResult && (
                <div
                  className={`rounded-lg border px-3.5 py-2.5 text-xs space-y-1 ${
                    redeemResult.tone === 'success'
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200'
                      : 'border-red-300 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200'
                  }`}
                >
                  <div className="font-semibold">{redeemResult.message}</div>
                  {redeemResult.detail && <div>{redeemResult.detail}</div>}
                </div>
              )}
            </form>

            <div className="lg:col-span-7 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold">بطاقات QR لحملات {activeStore?.nameAr}</h3>
                <span className="text-xs text-slate-500">توليد محلي بدون خدمات خارجية</span>
              </div>
              {storeCampaigns.length === 0 ? (
                <p className="text-xs text-slate-500 py-8 text-center">لا توجد حملات مسجلة لهذا المحل.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {storeCampaigns.map((camp) => {
                    const token = `NEARBY:${camp.id}:${camp.promoCode.toUpperCase()}`;
                    const maxCap = camp.maxRedemptions ?? 0;
                    return (
                      <div
                        key={camp.id}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 flex items-center gap-3"
                      >
                        <QrCodeImg value={token} size={88} alt={`QR ${camp.promoCode}`} className="shrink-0" />
                        <div className="min-w-0 space-y-1 text-xs">
                          <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {camp.nameAr}
                          </div>
                          <div className="font-mono text-teal-700 dark:text-teal-400">
                            {camp.promoCode} · {camp.discountText}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                            الاستردادات: {camp.stats.redemptions ?? 0} / {maxCap > 0 ? maxCap : 'غير محدود'}
                          </div>
                          <div className="flex flex-wrap items-center gap-3 pt-0.5">
                            <button
                              type="button"
                              onClick={() => setRedeemInput(token)}
                              className="text-[11px] font-medium text-teal-700 dark:text-teal-400 hover:underline"
                            >
                              إدراج في التحقق
                            </button>
                            <button
                              type="button"
                              onClick={() => setPosterCampaign(camp)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:underline"
                            >
                              <Printer className="w-3 h-3" />
                              ملصق للطباعة
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-x-auto">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">
                عدد مشتريات الزبائن بناءً على الإعلانات ({customerPurchaseSummary.length} زبون)
              </h3>
              <span className="text-xs text-slate-500">
                يُستخدم تلقائياً للتحقق من أهلية عروض الولاء المشروطة (مثل 4 مشتريات فأكثر)
              </span>
            </div>
            <table className="w-full text-xs text-right">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 font-medium">رقم / مرجع الزبون</th>
                  <th className="px-4 py-2.5 font-medium">عدد مرات الشراء</th>
                  <th className="px-4 py-2.5 font-medium">آخر إعلان مستخدم</th>
                  <th className="px-4 py-2.5 font-medium">إجمالي الخصم</th>
                  <th className="px-4 py-2.5 font-medium">آخر زيارة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {customerPurchaseSummary.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                      أدخل رقم/مرجع الزبون عند صرف القسائم ليبدأ احتساب عدد مرات الشراء لكل زبون تلقائياً.
                    </td>
                  </tr>
                ) : (
                  customerPurchaseSummary.map((row) => (
                    <tr key={row.customerRef}>
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {row.customerRef}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-mono font-semibold ${
                            row.count >= 4
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {row.count} {row.count >= 4 ? 'مشتريات · مؤهل VIP' : 'مشتريات'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">{row.lastCampaign}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {row.totalSavedIqd > 0 ? formatIqd(row.totalSavedIqd) : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">
                        {formatDateAr(row.lastRedeemedAt)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-x-auto">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">سجل عمليات الاسترداد المؤكدة ({storeRedemptions.length})</h3>
              <span className="text-xs font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                إجمالي الخصومات المقدمة: {formatIqd(storeTotalDiscountSavedIqd)}
              </span>
            </div>
            <table className="w-full text-xs text-right">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 font-medium">الرمز</th>
                  <th className="px-4 py-2.5 font-medium">الحملة</th>
                  <th className="px-4 py-2.5 font-medium">الخصم</th>
                  <th className="px-4 py-2.5 font-medium">قيمة الخصم (د.ع)</th>
                  <th className="px-4 py-2.5 font-medium">مرجع الفاتورة</th>
                  <th className="px-4 py-2.5 font-medium">ملاحظة</th>
                  <th className="px-4 py-2.5 font-medium">وقت التحقق</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {storeRedemptions.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      لم تُسجّل عمليات استرداد قسائم لهذا المحل بعد.
                    </td>
                  </tr>
                ) : (
                  storeRedemptions.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2.5 font-mono font-semibold text-teal-700 dark:text-teal-400">{r.promoCode}</td>
                      <td className="px-4 py-2.5">{r.campaignNameAr}</td>
                      <td className="px-4 py-2.5">{r.discountText}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {r.discountAmountIqd ? formatIqd(r.discountAmountIqd) : '—'}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-500">{r.customerRef || '—'}</td>
                      <td className="px-4 py-2.5 text-slate-500">{r.note || '—'}</td>
                      <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{formatDateAr(r.redeemedAt)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: Cashier Sub-Accounts & Store Reviews / Loyalty */}
      {subTab === 'staff' && !isCashierMode && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                حسابات الكاشير الفرعية (صلاحية مسح القسائم فقط)
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                يمكن لحساب الكاشير الدخول والتحقق من قسائم QR لمتجرك فقط دون القدرة على تعديل الحملات أو الفروع أو الفواتير.
              </p>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!cashierName.trim() || !cashierEmail.trim() || cashierPassword.length < 6) {
                  onNotify('أدخل اسم الكاشير وبريده وكلمة مرور لا تقل عن 6 أحرف.', 'error');
                  return;
                }
                setCashierBusy(true);
                try {
                  await api.createCashier({
                    fullName: cashierName.trim(),
                    email: cashierEmail.trim(),
                    phone: cashierPhone.trim() || undefined,
                    password: cashierPassword,
                    merchantId: activeStore?.merchantId,
                  });
                  setCashierName('');
                  setCashierEmail('');
                  setCashierPhone('');
                  setCashierPassword('');
                  await loadCashiers();
                  await onRefresh();
                  onNotify('تم إنشاء حساب الكاشير الفرعي بنجاح.', 'success');
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'تعذر إنشاء حساب الكاشير.', 'error');
                } finally {
                  setCashierBusy(false);
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3"
            >
              <input
                type="text"
                required
                value={cashierName}
                onChange={(e) => setCashierName(e.target.value)}
                placeholder="اسم الكاشير"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
              <input
                type="email"
                dir="ltr"
                required
                value={cashierEmail}
                onChange={(e) => setCashierEmail(e.target.value)}
                placeholder="cashier@store.iq"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
              />
              <input
                type="text"
                dir="ltr"
                value={cashierPhone}
                onChange={(e) => setCashierPhone(e.target.value)}
                placeholder="0780..."
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
              />
              <input
                type="password"
                required
                minLength={6}
                value={cashierPassword}
                onChange={(e) => setCashierPassword(e.target.value)}
                placeholder="كلمة المرور (6+ أحرف)"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={cashierBusy}
                className="rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-4 py-2 text-xs font-medium disabled:opacity-60"
              >
                {cashierBusy ? 'جارٍ الإضافة...' : 'إضافة كاشير'}
              </button>
            </form>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-2 px-3">الاسم</th>
                    <th className="py-2 px-3">البريد الإلكتروني</th>
                    <th className="py-2 px-3">الهاتف</th>
                    <th className="py-2 px-3">الحالة</th>
                    <th className="py-2 px-3">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {cashiers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-500">
                        لا يوجد موظفو كاشير مسجلون حالياً.
                      </td>
                    </tr>
                  ) : (
                    cashiers.map((cash) => (
                      <tr key={cash.id}>
                        <td className="py-2.5 px-3 font-medium">{cash.fullName}</td>
                        <td className="py-2.5 px-3 font-mono" dir="ltr">{cash.email}</td>
                        <td className="py-2.5 px-3 font-mono" dir="ltr">{cash.phone || '—'}</td>
                        <td className="py-2.5 px-3">
                          <span className={cash.isActive ? 'text-teal-700 dark:text-teal-400 font-medium' : 'text-red-600 dark:text-red-400 font-medium'}>
                            {cash.isActive ? 'مفعل (مسح QR فقط)' : 'موقوف'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await api.updateCashier(cash.id, { isActive: !cash.isActive });
                                await loadCashiers();
                                onNotify(cash.isActive ? 'تم إيقاف حساب الكاشير.' : 'تم تفعيل حساب الكاشير.', 'success');
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'تعذر التحديث.', 'error');
                              }
                            }}
                            className="rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-[11px]"
                          >
                            {cash.isActive ? 'إيقاف' : 'تفعيل'}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await api.deleteCashier(cash.id);
                                await loadCashiers();
                                onNotify('تم حذف حساب الكاشير.', 'success');
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'تعذر الحذف.', 'error');
                              }
                            }}
                            className="rounded border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 px-2 py-1 text-[11px]"
                          >
                            حذف
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Star className="w-4 h-4 text-amber-500" />
                تقييمات الزبائن لمتجر {activeStore?.nameAr}
              </h3>
              {(() => {
                const sRevs = activeStore ? reviews.filter((r) => r.storeId === activeStore.id) : [];
                if (sRevs.length === 0) {
                  return <p className="text-xs text-slate-500 py-4 text-center">لا توجد تقييمات مسجلة لهذا المتجر بعد.</p>;
                }
                return (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {sRevs.map((rev) => (
                      <div key={rev.id} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{rev.reviewerName}</span>
                          <span className="font-mono text-amber-600 dark:text-amber-400">★ {rev.rating}/5</span>
                        </div>
                        <p className="text-slate-600 dark:text-slate-300">{rev.comment}</p>
                        <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
                          <span>{rev.verifiedRedemption ? `استرداد موثق (${rev.promoCode})` : 'تقييم عام'}</span>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await api.updateReview(rev.id, { isHidden: !rev.isHidden });
                                await onRefresh();
                                onNotify(rev.isHidden ? 'تم إظهار التقييم مجدداً.' : 'تم إخفاء التقييم عن الزبائن.', 'success');
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'تعذر تعديل التقييم.', 'error');
                              }
                            }}
                            className="text-teal-700 dark:text-teal-400 hover:underline"
                          >
                            {rev.isHidden ? 'إظهار' : 'إخفاء'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                بطاقات الولاء النشطة للزبائن
              </h3>
              {(() => {
                const sCards = activeStore ? loyaltyCards.filter((lc) => lc.storeId === activeStore.id) : [];
                if (sCards.length === 0) {
                  return <p className="text-xs text-slate-500 py-4 text-center">تُنشأ بطاقات الولاء تلقائياً عند استرداد أي قسيمة QR.</p>;
                }
                return (
                  <table className="w-full text-xs text-right">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <tr>
                        <th className="py-2">مرجع الزبون</th>
                        <th className="py-2">الطوابع</th>
                        <th className="py-2">المكافآت</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {sCards.map((lc) => (
                        <tr key={lc.id}>
                          <td className="py-2 font-mono" dir="ltr">{lc.customerRef}</td>
                          <td className="py-2 font-mono tabular-nums">{lc.stamps} / {lc.targetStamps}</td>
                          <td className="py-2 font-mono tabular-nums text-amber-700 dark:text-amber-400">{lc.rewardsClaimed}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Reports */}
      {subTab === 'reports' && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                تقرير الأداء — {activeStore?.nameAr}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                مقارنة عدد الإشعارات المرسلة بمرات فتح الإعلان (توزيع تقديري للفترة المختارة استناداً إلى إجمالي الحملة).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
                {[
                  { id: 'daily', label: 'يومي' },
                  { id: 'weekly', label: 'أسبوعي' },
                  { id: 'monthly', label: 'شهري' },
                ].map((p) => (
                  <button
                    key={p.id}
                    onClick={() => setReportPeriod(p.id as typeof reportPeriod)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                      reportPeriod === p.id
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  downloadCsv(
                    `nearby-ads-campaigns-${activeStore?.id ?? 'all'}.csv`,
                    ['الحملة', 'العنوان', 'الخصم', 'الرمز', 'النطاق (م)', 'الحالة', 'الإشعارات', 'الفتحات', 'الحفظ', 'الاتجاهات', 'نسخ الرمز', 'الاستردادات', 'البداية', 'النهاية'],
                    storeCampaigns.map((c) => [
                      c.nameAr,
                      c.titleAr,
                      c.discountText,
                      c.promoCode,
                      c.radiusMeters,
                      CAMPAIGN_STATUS_LABEL[c.status].text,
                      c.stats.notificationsSent,
                      c.stats.adOpens,
                      c.stats.saves,
                      c.stats.directionsClicks,
                      c.stats.promoCopies,
                      c.stats.redemptions ?? 0,
                      c.startDate,
                      c.endDate,
                    ])
                  );
                  onNotify('تم تصدير تقرير الحملات بصيغة CSV (UTF-8).', 'success');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                تصدير CSV
              </button>
              <button
                type="button"
                onClick={() => setPrintMode({ type: 'report' })}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-3 py-1.5 text-xs font-medium whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                طباعة التقرير
              </button>
            </div>
          </div>

          <div className="h-72 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={reportData} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.25} />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} stroke="#64748b" />
                <YAxis tick={{ fontSize: 12 }} stroke="#64748b" />
                <Tooltip />
                <Bar dataKey="إشعارات" fill="#0f766e" radius={[4, 4, 0, 0]} />
                <Bar dataKey="فتحات" fill="#3b82f6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* TAB 4: Billing & Plans */}
      {subTab === 'billing' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                الباقات والاشتراكات (بالدينار العراقي IQD)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                لا تُسجّل أي عملية دفع كمؤكدة إلا بعد تحقق خادمي عبر بوابة ZainCash أو QiCard.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={couponInput}
                onChange={(e) => setCouponInput(e.target.value)}
                placeholder="كوبون خصم (مثل HILLA2026)"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => {
                  downloadCsv(
                    `nearby-ads-invoices-${activeStore?.id ?? 'all'}.csv`,
                    ['رقم الفاتورة', 'المنشأة', 'الباقة', 'المبلغ الفرعي', 'الخصم', 'الإجمالي', 'العملة', 'الحالة', 'تاريخ الاستحقاق'],
                    storeInvoices.map((inv) => [
                      inv.invoiceNumber,
                      inv.merchantNameAr,
                      inv.planNameAr,
                      inv.subtotalIqd,
                      inv.discountIqd,
                      inv.totalIqd,
                      inv.currency,
                      INVOICE_STATUS_LABEL[inv.status].text,
                      inv.dueDate,
                    ])
                  );
                  onNotify('تم تصدير الفواتير بصيغة CSV بنجاح.', 'success');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                تصدير الفواتير CSV
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {plans.filter((p) => p.isActive).map((plan) => {
              const isFreeOrOneTime = Boolean(plan.oneTimeOnly || plan.priceIqd === 0);
              const alreadyUsed = Boolean(
                isFreeOrOneTime &&
                  activeStore &&
                  (subscriptions.some((s) => s.merchantId === activeStore.merchantId && s.planId === plan.id) ||
                    invoices.some((i) => i.merchantId === activeStore.merchantId && i.planId === plan.id))
              );
              return (
                <div
                  key={plan.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-col"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">{plan.nameAr}</h3>
                    {isFreeOrOneTime && (
                      <span className="shrink-0 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 px-2 py-0.5 text-[10px] font-semibold">
                        لمرة واحدة
                      </span>
                    )}
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-teal-700 dark:text-teal-400">
                    {plan.priceIqd === 0 ? 'مجانية' : formatIqd(plan.priceIqd)}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    لمدة {plan.billingCycleDays} يوماً
                  </div>
                  <ul className="mt-4 space-y-2 text-xs text-slate-700 dark:text-slate-300 flex-1 border-t border-slate-100 dark:border-slate-800 pt-4">
                    <li>الحملات الفعالة: {plan.maxActiveCampaigns} حملات</li>
                    <li>أقصى نطاق جغرافي: {formatMeters(plan.maxRadiusMeters)}</li>
                    <li>الفروع المسموحة: {plan.maxBranches}</li>
                    <li>الجدولة الزمنية: {plan.schedulingEnabled ? 'مدعومة' : 'غير مشمولة'}</li>
                    <li>التقارير التفصيلية: {plan.detailedReports ? 'مدعومة' : 'تقارير أساسية'}</li>
                  </ul>
                  <button
                    type="button"
                    disabled={busy || alreadyUsed}
                    onClick={() => handleSubscribe(plan.id)}
                    className={`mt-5 w-full rounded-lg px-4 py-2 text-xs font-medium transition-colors ${
                      alreadyUsed
                        ? 'bg-slate-200 dark:bg-slate-800 text-slate-500 cursor-not-allowed'
                        : 'bg-slate-900 hover:bg-slate-800 dark:bg-teal-700 dark:hover:bg-teal-800 text-white'
                    }`}
                  >
                    {alreadyUsed
                      ? 'تمت الاستفادة منها مسبقاً'
                      : plan.priceIqd === 0
                        ? 'تفعيل الباقة المجانية فوراً'
                        : 'إصدار فاتورة اشتراك'}
                  </button>
                </div>
              );
            })}
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">رقم الفاتورة</th>
                  <th className="px-4 py-3 font-medium">الباقة</th>
                  <th className="px-4 py-3 font-medium">الإجمالي</th>
                  <th className="px-4 py-3 font-medium">الحالة</th>
                  <th className="px-4 py-3 font-medium">الاستحقاق</th>
                  <th className="px-4 py-3 font-medium">التحقق من الدفع</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {storeInvoices.map((inv) => {
                  const st = INVOICE_STATUS_LABEL[inv.status];
                  return (
                    <tr key={inv.id}>
                      <td className="px-4 py-3 font-mono text-xs">{inv.invoiceNumber}</td>
                      <td className="px-4 py-3 text-xs">{inv.planNameAr}</td>
                      <td className="px-4 py-3 font-mono tabular-nums text-xs">
                        {formatIqd(inv.totalIqd)}
                        {inv.discountIqd > 0 && (
                          <span className="block text-emerald-700 dark:text-emerald-400">
                            خصم {formatIqd(inv.discountIqd)}
                          </span>
                        )}
                      </td>
                      <td className={`px-4 py-3 text-xs font-medium ${st.color}`}>{st.text}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-500">{inv.dueDate}</td>
                      <td className="px-4 py-3">
                        {inv.status === 'paid' ? (
                          <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            تم التحقق
                          </span>
                        ) : activeInvoiceId === inv.id ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <select
                              value={gateway}
                              onChange={(e) => setGateway(e.target.value as 'zaincash' | 'qicard')}
                              className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
                            >
                              <option value="zaincash">ZainCash</option>
                              <option value="qicard">QiCard</option>
                            </select>
                            <input
                              value={webhookTxRef}
                              onChange={(e) => setWebhookTxRef(e.target.value)}
                              placeholder="مرجع العملية"
                              className="w-28 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-mono"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleVerifyPayment(inv.id)}
                              className="rounded bg-teal-700 text-white px-2.5 py-1 text-xs"
                            >
                              تأكيد
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveInvoiceId(inv.id);
                              setWebhookTxRef(`ZC-BB-${Math.floor(1000000 + Math.random() * 8999999)}`);
                            }}
                            className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
                          >
                            تحقق عبر Webhook
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setPrintMode({ type: 'invoice', invoice: inv })}
                          className="mr-3 inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 hover:underline"
                          title="طباعة الفاتورة بالعربية"
                        >
                          <Printer className="w-3 h-3" />
                          طباعة
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Printable Arabic RTL Modal (uses @media print, no window.open) */}
      {printMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="print-surface w-full max-w-2xl rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 space-y-5 shadow-xl">
            <div className="flex items-start justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <div className="text-lg font-bold text-slate-900 dark:text-white">Nearby Ads – الإعلانات القريبة</div>
                <div className="text-xs text-slate-500">
                  {printMode.type === 'report'
                    ? `تقرير أداء الحملات · ${activeStore?.nameAr ?? ''}`
                    : `فاتورة اشتراك رسمية · ${printMode.invoice.invoiceNumber}`}
                </div>
              </div>
              <div className="no-print flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-3.5 py-1.5 text-xs font-medium"
                >
                  <Printer className="w-3.5 h-3.5" />
                  طباعة / حفظ PDF
                </button>
                <button
                  type="button"
                  onClick={() => setPrintMode(null)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 p-1.5 text-slate-600 dark:text-slate-300"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {printMode.type === 'report' ? (
              <div className="space-y-4 text-xs">
                <div className="grid grid-cols-3 gap-3">
                  <div className="rounded border border-slate-200 p-3">
                    <div className="text-slate-500">إشعارات مرسلة</div>
                    <div className="mt-1 text-lg font-mono font-bold tabular-nums">{merchantTotals.sent}</div>
                  </div>
                  <div className="rounded border border-slate-200 p-3">
                    <div className="text-slate-500">مرات الفتح</div>
                    <div className="mt-1 text-lg font-mono font-bold tabular-nums">{merchantTotals.opens} ({merchantTotals.openRate}%)</div>
                  </div>
                  <div className="rounded border border-slate-200 p-3">
                    <div className="text-slate-500">التفاعلات</div>
                    <div className="mt-1 text-lg font-mono font-bold tabular-nums">{merchantTotals.interactions}</div>
                  </div>
                </div>
                <table className="w-full text-right border-collapse">
                  <thead>
                    <tr className="border-b border-slate-300 text-slate-500">
                      <th className="py-2">الحملة</th>
                      <th className="py-2">النطاق</th>
                      <th className="py-2">إرسال</th>
                      <th className="py-2">فتح</th>
                      <th className="py-2">الحالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {storeCampaigns.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2 font-medium">{c.nameAr}</td>
                        <td className="py-2 font-mono">{formatMeters(c.radiusMeters)}</td>
                        <td className="py-2 font-mono">{c.stats.notificationsSent}</td>
                        <td className="py-2 font-mono">{c.stats.adOpens}</td>
                        <td className="py-2">{CAMPAIGN_STATUS_LABEL[c.status].text}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="space-y-4 text-sm">
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <div className="text-slate-500">الجهة المشتركة</div>
                    <div className="font-semibold mt-0.5">{printMode.invoice.merchantNameAr}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">تاريخ الاستحقاق</div>
                    <div className="font-mono mt-0.5">{printMode.invoice.dueDate}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">الباقة</div>
                    <div className="font-semibold mt-0.5">{printMode.invoice.planNameAr}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">حالة الفاتورة</div>
                    <div className="font-semibold mt-0.5">{INVOICE_STATUS_LABEL[printMode.invoice.status].text}</div>
                  </div>
                </div>
                <div className="border-t border-slate-200 pt-3 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-500">المبلغ الفرعي</span>
                    <span className="font-mono">{formatIqd(printMode.invoice.subtotalIqd)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">الخصم الترويجي</span>
                    <span className="font-mono">{formatIqd(printMode.invoice.discountIqd)}</span>
                  </div>
                  <div className="flex justify-between text-base font-bold pt-2 border-t border-slate-200">
                    <span>الإجمالي المستحق</span>
                    <span className="font-mono text-teal-700">{formatIqd(printMode.invoice.totalIqd)}</span>
                  </div>
                </div>
              </div>
            )}

            <div className="text-[11px] text-slate-500 border-t border-slate-200 dark:border-slate-800 pt-3">
              العراق · منصة إعلانية جغرافية مستقلة (Nearby Ads)
            </div>
          </div>
        </div>
      )}
      {showScanner && (
        <QrScannerModal
          onDetected={(value) => {
            const cleaned = value.trim();
            setRedeemInput(cleaned);
            const m = /^NEARBY:\d+:[A-Za-z0-9_-]+:([A-Za-z0-9_-]{3,40})$/i.exec(cleaned);
            if (m?.[1]) {
              setRedeemRef(m[1].toUpperCase());
            }
            setShowScanner(false);
            onNotify(
              m?.[1]
                ? `تمت قراءة رمز QR ورقم الزبون (${m[1].toUpperCase()}) تلقائياً. يمكنك الآن تأكيد الاسترداد.`
                : 'تمت قراءة رمز QR بنجاح. يمكنك الآن تأكيد الاسترداد.',
              'success'
            );
          }}
          onClose={() => setShowScanner(false)}
        />
      )}

      {posterCampaign && activeStore && (
        <QrPosterModal
          store={activeStore}
          campaign={posterCampaign}
          onClose={() => setPosterCampaign(null)}
        />
      )}

      {showAppInstallPoster && activeStore && (
        <AppInstallQrPosterModal
          store={activeStore}
          onClose={() => setShowAppInstallPoster(false)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
