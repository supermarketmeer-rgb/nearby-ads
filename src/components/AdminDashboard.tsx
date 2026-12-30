import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, Bell, Check, X, Plus, Printer, ShieldCheck, Trash2, Users, Lock, Download, Star } from 'lucide-react';
import type {
  AuditLogEntry,
  Campaign,
  City,
  Complaint,
  Coupon,
  Governorate,
  Invoice,
  Payment,
  PromoRedemption,
  SafeUser,
  Store,
  StoreBranch,
  StoreCategory,
  StoreReview,
  Subscription,
  SubscriptionPlan,
  SystemSettings,
  UserRole,
} from '../../shared/types.ts';
import { api, ApiError, setAuthToken } from '../lib/api.ts';
import { downloadCsv } from '../lib/exportUtils.ts';
import { LeafletMap, type HeatPointItem } from './LeafletMap.tsx';
import {
  APPROVAL_STATUS_LABEL,
  CAMPAIGN_STATUS_LABEL,
  COMPLAINT_STATUS_LABEL,
  INVOICE_STATUS_LABEL,
  formatDateAr,
  formatIqd,
  formatMeters,
} from '../lib/format.ts';

interface AdminDashboardProps {
  meta: { driver: string; adminClaimed: boolean; envAdminConfigured: boolean };
  currentUser: SafeUser | null;
  onUserChange: (user: SafeUser | null) => void;
  governorates: Governorate[];
  cities: City[];
  categories: StoreCategory[];
  plans: SubscriptionPlan[];
  coupons: Coupon[];
  users: SafeUser[];
  stores: Store[];
  branches: StoreBranch[];
  campaigns: Campaign[];
  invoices: Invoice[];
  payments: Payment[];
  subscriptions?: Subscription[];
  promoRedemptions: PromoRedemption[];
  reviews?: StoreReview[];
  complaints: Complaint[];
  auditLogs: AuditLogEntry[];
  settings: SystemSettings;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const ROLE_LABELS: Record<UserRole, string> = {
  user: 'مستخدم تطبيق',
  merchant: 'صاحب محل',
  cashier: 'كاشير فرعي',
  moderator: 'مشرف محتوى',
  finance_admin: 'مسؤول مالي',
  super_admin: 'مدير عام',
};

const ALL_PERMISSIONS: Array<{ key: string; label: string }> = [
  { key: 'stores.approve', label: 'اعتماد المحلات' },
  { key: 'campaigns.approve', label: 'اعتماد الإعلانات' },
  { key: 'finance.manage', label: 'إدارة المالية' },
  { key: 'settings.edit', label: 'تعديل الإعدادات' },
  { key: 'audit.view', label: 'عرض التدقيق' },
  { key: 'users.manage', label: 'إدارة المستخدمين' },
];

export function AdminDashboard({
  meta,
  currentUser,
  onUserChange,
  governorates,
  cities,
  categories,
  plans,
  coupons,
  users,
  stores,
  branches,
  campaigns,
  invoices,
  payments,
  subscriptions = [],
  promoRedemptions,
  reviews = [],
  complaints,
  auditLogs,
  settings,
  onRefresh,
  onNotify,
}: AdminDashboardProps) {
  const [tab, setTab] = useState<
    'approvals' | 'analytics' | 'users' | 'geo' | 'plans' | 'finance' | 'complaints' | 'audit'
  >('approvals');
  const [busy, setBusy] = useState(false);

  // Printable monthly merchant tax statement state
  const [stmtMerchantId, setStmtMerchantId] = useState<string>('all');
  const [stmtMonth, setStmtMonth] = useState<string>(() => new Date().toISOString().slice(0, 7));
  const [stmtTaxPercent, setStmtTaxPercent] = useState<number>(0);
  const [showStatementPreview, setShowStatementPreview] = useState(false);

  // Admin claim/login state
  const [authEmail, setAuthEmail] = useState('admin@nearbyads.iq');
  const [authName, setAuthName] = useState('مدير المنصة');
  const [authPass, setAuthPass] = useState('');
  const [showAuthForm, setShowAuthForm] = useState(false);
  const [showExpiryAlerts, setShowExpiryAlerts] = useState(false);
  const [authBanner, setAuthBanner] = useState<string | null>(null);

  // Reject reason inline map
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});

  // New RBAC user form
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPhone, setNewUserPhone] = useState('');
  const [newUserPass, setNewUserPass] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('moderator');
  const [newUserMfa, setNewUserMfa] = useState(true);
  const [newUserPerms, setNewUserPerms] = useState<string[]>(['stores.approve', 'campaigns.approve']);

  // New city
  const [cityNameAr, setCityNameAr] = useState('');
  const [cityNameEn, setCityNameEn] = useState('');
  const [cityGovId, setCityGovId] = useState<number>(governorates[0]?.id ?? 1);
  const [cityLat, setCityLat] = useState(32.4822);
  const [cityLng, setCityLng] = useState(44.4328);
  const [geocodingCity, setGeocodingCity] = useState(false);

  // New category
  const [catAr, setCatAr] = useState('');
  const [catEn, setCatEn] = useState('');

  // Editable dynamic plans
  const [planDrafts, setPlanDrafts] = useState<
    Record<
      number,
      {
        nameAr: string;
        priceIqd: number;
        billingCycleDays: number;
        maxActiveCampaigns: number;
        maxRadiusMeters: number;
        maxBranches: number;
        isActive: boolean;
      }
    >
  >({});
  const [newPlanNameAr, setNewPlanNameAr] = useState('');
  const [newPlanPrice, setNewPlanPrice] = useState(50000);
  const [newPlanDays, setNewPlanDays] = useState(30);
  const [newPlanCampaigns, setNewPlanCampaigns] = useState(3);
  const [newPlanRadius, setNewPlanRadius] = useState(500);
  const [newPlanBranches, setNewPlanBranches] = useState(1);

  // New coupon
  const [couponCode, setCouponCode] = useState('');
  const [couponPct, setCouponPct] = useState(15);

  // Settings drafts
  const [dailyCap, setDailyCap] = useState(settings.defaultUserDailyCap);
  const [cooldownMin, setCooldownMin] = useState(settings.defaultCooldownMinutes);
  const [minIosRadius, setMinIosRadius] = useState(settings.minIosRecommendedRadius);
  const [opEx, setOpEx] = useState(settings.operatingExpensesMonthlyIqd);

  const pendingStores = stores.filter((s) => s.approvalStatus === 'pending');
  const pendingCampaigns = campaigns.filter((c) => c.status === 'pending_review');

  const financeSummary = useMemo(() => {
    const collected = invoices
      .filter((i) => i.status === 'paid')
      .reduce((sum, i) => sum + i.totalIqd, 0);
    const pendingTotal = invoices
      .filter((i) => i.status === 'pending')
      .reduce((sum, i) => sum + i.totalIqd, 0);
    const overdueTotal = invoices
      .filter((i) => i.status === 'overdue')
      .reduce((sum, i) => sum + i.totalIqd, 0);
    const net = collected - settings.operatingExpensesMonthlyIqd;
    return { collected, pendingTotal, overdueTotal, net };
  }, [invoices, settings.operatingExpensesMonthlyIqd]);

  const analytics = useMemo(() => {
    // 1. Revenue by Plan (IQD)
    const planMap = new Map<string, { plan: string; محصّل: number; مستحق: number }>();
    for (const plan of plans) {
      planMap.set(plan.nameAr, { plan: plan.nameAr, محصّل: 0, مستحق: 0 });
    }
    for (const inv of invoices) {
      const entry = planMap.get(inv.planNameAr) ?? { plan: inv.planNameAr, محصّل: 0, مستحق: 0 };
      if (inv.status === 'paid') {
        entry.محصّل += inv.totalIqd;
      } else if (inv.status === 'pending' || inv.status === 'overdue') {
        entry.مستحق += inv.totalIqd;
      }
      planMap.set(inv.planNameAr, entry);
    }

    // 2. Category performance (stores & ad opens & redemptions)
    const catMap = new Map<number, { category: string; متاجر: number; فتحات: number; استردادات: number }>();
    for (const cat of categories) {
      catMap.set(cat.id, { category: cat.nameAr, متاجر: 0, فتحات: 0, استردادات: 0 });
    }
    for (const store of stores) {
      const entry = catMap.get(store.categoryId);
      if (entry) entry.متاجر += 1;
    }
    for (const camp of campaigns) {
      const store = stores.find((s) => s.id === camp.storeId);
      if (!store) continue;
      const entry = catMap.get(store.categoryId);
      if (entry) {
        entry.فتحات += camp.stats.adOpens;
        entry.استردادات += camp.stats.redemptions ?? 0;
      }
    }

    // 3. Al-Hillah District / Area reach (derived cleanly from store addressAr)
    const distMap = new Map<string, { district: string; إشعارات: number; تفاعلات: number }>();
    const extractDistrict = (addressAr: string) => {
      const head = addressAr.split(/[،,]/)[0]?.trim() || 'مركز الحلة';
      return head.length > 22 ? `${head.slice(0, 22)}…` : head;
    };
    for (const camp of campaigns) {
      const store = stores.find((s) => s.id === camp.storeId);
      const dist = store ? extractDistrict(store.addressAr) : 'غير محدد';
      const entry = distMap.get(dist) ?? { district: dist, إشعارات: 0, تفاعلات: 0 };
      entry.إشعارات += camp.stats.notificationsSent;
      entry.تفاعلات +=
        camp.stats.adOpens +
        camp.stats.saves +
        camp.stats.directionsClicks +
        camp.stats.promoCopies +
        (camp.stats.redemptions ?? 0);
      distMap.set(dist, entry);
    }

    const totalRedemptions = campaigns.reduce((sum, c) => sum + (c.stats.redemptions ?? 0), 0);
    const totalOpens = campaigns.reduce((sum, c) => sum + c.stats.adOpens, 0);
    const totalSent = campaigns.reduce((sum, c) => sum + c.stats.notificationsSent, 0);
    const totalDiscountSavedIqd = promoRedemptions.reduce((sum, r) => sum + (r.discountAmountIqd ?? 0), 0);

    // 4. Al-Hillah Offer & Redemption Density Heatpoints
    const rawHeat = stores.map((store) => {
      const storeCamps = campaigns.filter((c) => c.storeId === store.id);
      const opens = storeCamps.reduce((s, c) => s + c.stats.adOpens, 0);
      const sent = storeCamps.reduce((s, c) => s + c.stats.notificationsSent, 0);
      const redCount = storeCamps.reduce((s, c) => s + (c.stats.redemptions ?? 0), 0);
      const savedIqd = promoRedemptions
        .filter((r) => r.storeId === store.id)
        .reduce((s, r) => s + (r.discountAmountIqd ?? 0), 0);
      const score = opens + redCount * 12 + Math.round(sent / 10);
      return { store, opens, sent, redCount, savedIqd, score, activeCount: storeCamps.filter((c) => c.status === 'active').length };
    });
    const maxScore = Math.max(1, ...rawHeat.map((h) => h.score));
    const heatPoints: HeatPointItem[] = rawHeat.map((h) => ({
      id: h.store.id,
      lat: h.store.lat,
      lng: h.store.lng,
      intensity: Math.min(1, Math.max(0.12, h.score / maxScore)),
      radiusMeters: 220 + Math.round((h.score / maxScore) * 320),
      label: h.store.nameAr,
      detail: `${h.activeCount} حملات نشطة · ${h.opens} فتح · ${h.redCount} استرداد · ${formatIqd(h.savedIqd)} خصومات`,
    }));

    return {
      revenueByPlan: Array.from(planMap.values()),
      categoryStats: Array.from(catMap.values()).filter((x) => x.متاجر > 0 || x.فتحات > 0),
      districtStats: Array.from(distMap.values()),
      totalRedemptions,
      totalOpens,
      totalSent,
      totalDiscountSavedIqd,
      heatPoints,
    };
  }, [plans, invoices, categories, stores, campaigns, promoRedemptions]);

  const handleActionError = (err: unknown, fallback: string) => {
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
      setShowAuthForm(true);
      setAuthBanner(err.message);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      onNotify(err.message, 'error');
      return;
    }
    onNotify(err instanceof Error ? err.message : fallback, 'error');
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = meta.adminClaimed
        ? await api.login({ email: authEmail, password: authPass })
        : await api.setupAdmin({ fullName: authName, email: authEmail, password: authPass });
      setAuthToken(res.token);
      onUserChange(res.user);
      setAuthPass('');
      setShowAuthForm(false);
      setAuthBanner(null);
      await onRefresh();
      onNotify(
        meta.adminClaimed ? 'تم تسجيل دخول الإدارة بنجاح.' : 'تم إنشاء حساب المدير العام وقفل الإعداد الأولي.',
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'فشلت المصادقة.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = () => {
    setAuthToken(null);
    onUserChange(null);
    onNotify('تم تسجيل الخروج من جلسة الإدارة.', 'success');
  };

  const handleStoreDecision = async (store: Store, status: 'approved' | 'rejected') => {
    const key = `store-${store.id}`;
    const reason = rejectReasons[key]?.trim();
    if (status === 'rejected' && !reason) {
      onNotify('يرجى كتابة سبب الرفض قبل رفض المحل.', 'error');
      return;
    }
    setBusy(true);
    try {
      await api.updateStore(store.id, {
        approvalStatus: status,
        rejectionReason: status === 'rejected' ? reason : undefined,
      });
      await onRefresh();
      onNotify(status === 'approved' ? `تم اعتماد ${store.nameAr}.` : `تم رفض ${store.nameAr} مع توضيح السبب.`, 'success');
    } catch (err) {
      handleActionError(err, 'تعذر تحديث حالة المحل.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteStore = async (store: Store) => {
    setBusy(true);
    try {
      await api.deleteStore(store.id);
      await onRefresh();
      onNotify(`تم حذف المحل ${store.nameAr} وحملاته المرتبطة.`, 'success');
    } catch (err) {
      handleActionError(err, 'تعذر حذف المحل.');
    } finally {
      setBusy(false);
    }
  };

  const handleCampaignDecision = async (camp: Campaign, status: 'active' | 'rejected') => {
    const key = `camp-${camp.id}`;
    const reason = rejectReasons[key]?.trim();
    if (status === 'rejected' && !reason) {
      onNotify('يرجى كتابة سبب الرفض قبل رفض الإعلان.', 'error');
      return;
    }
    setBusy(true);
    try {
      await api.updateCampaign(camp.id, {
        status,
        rejectionReason: status === 'rejected' ? reason : undefined,
      });
      await onRefresh();
      onNotify(status === 'active' ? `تمت الموافقة ونشر حملة ${camp.nameAr}.` : `تم رفض حملة ${camp.nameAr}.`, 'success');
    } catch (err) {
      handleActionError(err, 'تعذر تحديث حالة الحملة.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCampaign = async (camp: Campaign) => {
    setBusy(true);
    try {
      await api.deleteCampaign(camp.id);
      await onRefresh();
      onNotify(`تم حذف حملة ${camp.nameAr}.`, 'success');
    } catch (err) {
      handleActionError(err, 'تعذر حذف الحملة.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.createAdminUser({
        fullName: newUserName,
        email: newUserEmail,
        phone: newUserPhone || undefined,
        password: newUserPass,
        role: newUserRole,
        mfaEnabled: newUserMfa,
        permissions: newUserPerms,
      });
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPhone('');
      setNewUserPass('');
      await onRefresh();
      onNotify('تم إنشاء حساب المستخدم والصلاحيات بنجاح.', 'success');
    } catch (err) {
      handleActionError(err, 'تعذر إنشاء المستخدم.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateUser = async (
    userId: number,
    patch: Partial<Pick<SafeUser, 'role' | 'mfaEnabled' | 'isActive' | 'permissions'>>
  ) => {
    setBusy(true);
    try {
      await api.updateAdminUser(userId, patch);
      await onRefresh();
      onNotify('تم تحديث صلاحيات الحساب بنجاح.', 'success');
    } catch (err) {
      handleActionError(err, 'تعذر تحديث صلاحيات المستخدم.');
    } finally {
      setBusy(false);
    }
  };

  const toggleUserPermission = (user: SafeUser, permKey: string) => {
    const current = user.permissions ?? [];
    const next = current.includes(permKey)
      ? current.filter((p) => p !== permKey)
      : [...current, permKey];
    void handleUpdateUser(user.id, { permissions: next });
  };

  const handleAutoGeocodeCity = async () => {
    const query = (cityNameAr.trim() || cityNameEn.trim());
    if (!query) {
      onNotify('يرجى كتابة اسم المدينة أولاً لجلب إحداثياتها.', 'error');
      return;
    }
    const gov = governorates.find((g) => g.id === cityGovId);
    const fullQuery = gov ? `${query}, ${gov.nameAr}, Iraq` : `${query}, Iraq`;
    setGeocodingCity(true);
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&countrycodes=iq&limit=1&q=${encodeURIComponent(fullQuery)}`
      );
      const rows = (await res.json()) as Array<{ lat: string; lon: string }>;
      if (rows.length > 0) {
        setCityLat(Number(Number(rows[0].lat).toFixed(4)));
        setCityLng(Number(Number(rows[0].lon).toFixed(4)));
        onNotify(`تم جلب إحداثيات "${query}" تلقائياً.`, 'success');
      } else {
        onNotify('لم يتم العثور على إحداثيات مطابقة، يمكنك إدخالها يدوياً.', 'error');
      }
    } catch {
      onNotify('تعذر الاتصال بخدمة الخرائط لجلب الإحداثيات.', 'error');
    } finally {
      setGeocodingCity(false);
    }
  };

  const handleAddCity = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.createCity({
        governorateId: cityGovId,
        nameAr: cityNameAr,
        nameEn: cityNameEn,
        centerLat: Number(cityLat),
        centerLng: Number(cityLng),
        defaultZoom: 14,
        isActive: true,
      });
      setCityNameAr('');
      setCityNameEn('');
      await onRefresh();
      onNotify('تمت إضافة المدينة الجديدة وتفعيلها على المنصة.', 'success');
    } catch (err) {
      handleActionError(err, 'تعذر إضافة المدينة.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const slug = catEn.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      await api.createCategory({ nameAr: catAr, nameEn: catEn, slug: slug || `cat-${Date.now()}` });
      setCatAr('');
      setCatEn('');
      await onRefresh();
      onNotify('تمت إضافة التصنيف التجاري بنجاح.', 'success');
    } catch (err) {
      handleActionError(err, 'تعذر إضافة التصنيف.');
    } finally {
      setBusy(false);
    }
  };

  const getPlanDraft = (plan: SubscriptionPlan) =>
    planDrafts[plan.id] ?? {
      nameAr: plan.nameAr,
      priceIqd: plan.priceIqd,
      billingCycleDays: plan.billingCycleDays,
      maxActiveCampaigns: plan.maxActiveCampaigns,
      maxRadiusMeters: plan.maxRadiusMeters,
      maxBranches: plan.maxBranches,
      isActive: plan.isActive,
    };

  const patchPlanDraft = (
    plan: SubscriptionPlan,
    patch: Partial<{
      nameAr: string;
      priceIqd: number;
      billingCycleDays: number;
      maxActiveCampaigns: number;
      maxRadiusMeters: number;
      maxBranches: number;
      isActive: boolean;
    }>
  ) => {
    setPlanDrafts((prev) => ({
      ...prev,
      [plan.id]: { ...getPlanDraft(plan), ...patch },
    }));
  };

  const handleSavePlan = async (plan: SubscriptionPlan) => {
    const draft = getPlanDraft(plan);
    setBusy(true);
    try {
      await api.updatePlan(plan.id, {
        nameAr: draft.nameAr.trim() || plan.nameAr,
        priceIqd: Number(draft.priceIqd),
        billingCycleDays: Math.max(1, Number(draft.billingCycleDays) || 30),
        maxActiveCampaigns: Math.max(1, Number(draft.maxActiveCampaigns) || 1),
        maxRadiusMeters: Math.max(50, Number(draft.maxRadiusMeters) || 200),
        maxBranches: Math.max(1, Number(draft.maxBranches) || 1),
        isActive: draft.isActive,
      });
      await onRefresh();
      onNotify(`تم حفظ تعديلات باقة «${draft.nameAr}» بنجاح.`, 'success');
    } catch (err) {
      handleActionError(err, 'تعذر تحديث الباقة.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlanNameAr.trim()) return;
    setBusy(true);
    try {
      await api.createPlan({
        nameAr: newPlanNameAr.trim(),
        priceIqd: Number(newPlanPrice),
        billingCycleDays: Math.max(1, Number(newPlanDays) || 30),
        maxActiveCampaigns: Math.max(1, Number(newPlanCampaigns) || 1),
        maxRadiusMeters: Math.max(50, Number(newPlanRadius) || 500),
        maxBranches: Math.max(1, Number(newPlanBranches) || 1),
      });
      setNewPlanNameAr('');
      await onRefresh();
      onNotify('تم إنشاء الباقة الجديدة وإتاحتها للتجار.', 'success');
    } catch (err) {
      handleActionError(err, 'تعذر إنشاء الباقة.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePlan = async (plan: SubscriptionPlan) => {
    setBusy(true);
    try {
      await api.deletePlan(plan.id);
      await onRefresh();
      onNotify(`تم حذف باقة «${plan.nameAr}».`, 'success');
    } catch (err) {
      handleActionError(err, 'تعذر حذف الباقة.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.createCoupon({
        code: couponCode,
        discountPercent: Number(couponPct),
        maxUses: 100,
        expiresAt: new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10),
      });
      setCouponCode('');
      await onRefresh();
      onNotify('تم إنشاء كوبون الخصم الترويجي بنجاح.', 'success');
    } catch (err) {
      handleActionError(err, 'تعذر إنشاء الكوبون.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.updateSettings({
        defaultUserDailyCap: Number(dailyCap),
        defaultCooldownMinutes: Number(cooldownMin),
        minIosRecommendedRadius: Number(minIosRadius),
        operatingExpensesMonthlyIqd: Number(opEx),
      });
      await onRefresh();
      onNotify('تم حفظ إعدادات محرك الإعلانات والنظام.', 'success');
    } catch (err) {
      handleActionError(err, 'تعذر حفظ الإعدادات.');
    } finally {
      setBusy(false);
    }
  };

  const expiringSubscriptions = useMemo(() => {
    return subscriptions
      .map((sub) => {
        const daysLeft = Math.ceil((new Date(sub.endsAt).getTime() - Date.now()) / 86400000);
        const store = stores.find((s) => s.merchantId === sub.merchantId);
        const plan = plans.find((p) => p.id === sub.planId);
        return {
          sub,
          daysLeft,
          storeName: store?.nameAr || `تاجر #${sub.merchantId}`,
          planName: plan?.nameAr || `#${sub.planId}`,
        };
      })
      .filter((item) => item.daysLeft <= 3)
      .sort((a, b) => a.daysLeft - b.daysLeft);
  }, [subscriptions, stores, plans]);

  const handleComplaintStatus = async (comp: Complaint, status: Complaint['status']) => {
    setBusy(true);
    try {
      await api.updateComplaint(comp.id, {
        status,
        resolutionNote: status === 'resolved' ? 'تمت المراجعة والتواصل مع صاحب المحل لتعديل الإعلان.' : undefined,
      });
      await onRefresh();
      onNotify(`تم تحديث حالة البلاغ رقم #${comp.id}.`, 'success');
    } catch (err) {
      handleActionError(err, 'تعذر تحديث البلاغ.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            لوحة الإدارة المركزية
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            الإشراف على الموافقات، المستخدمين والصلاحيات (RBAC)، حالة MFA، المدن، الباقات، المالية، الشكاوى، وسجل التدقيق.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* Subscription Expiry Alert Bell (Expired or <= 3 days left) */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowExpiryAlerts((v) => !v)}
              title="تنبيهات الاشتراكات المنتهية أو القريبة من الانتهاء (3 أيام فأقل)"
              className={`relative inline-flex items-center justify-center rounded-lg border px-2.5 py-1.5 transition-colors ${
                expiringSubscriptions.length > 0
                  ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                  : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
              }`}
            >
              <Bell className="w-4 h-4" />
              {expiringSubscriptions.length > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {expiringSubscriptions.length}
                </span>
              )}
            </button>

            {showExpiryAlerts && (
              <div className="absolute left-0 mt-2 w-80 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-lg z-40 overflow-hidden text-right">
                <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                  <span className="font-semibold text-xs text-slate-900 dark:text-slate-100">
                    تنبيهات انتهاء الاشتراك (≤ 3 أيام)
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowExpiryAlerts(false)}
                    className="text-slate-400 hover:text-slate-600 text-xs"
                  >
                    ✕
                  </button>
                </div>
                {expiringSubscriptions.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-500">
                    لا توجد متاجر منتهية أو قريبة من انتهاء الاشتراك خلال 3 أيام.
                  </div>
                ) : (
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {expiringSubscriptions.map(({ sub, daysLeft, storeName, planName }) => (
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
                            {daysLeft <= 0 ? `منتهي منذ ${Math.abs(daysLeft)} يوم` : `متبقي ${daysLeft} يوم`}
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
                <div className="p-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50">
                  <button
                    type="button"
                    onClick={() => {
                      setTab('finance');
                      setShowExpiryAlerts(false);
                    }}
                    className="w-full rounded-lg bg-teal-700 hover:bg-teal-800 text-white py-1.5 text-xs font-medium"
                  >
                    فتح جدول متابعة الاشتراكات
                  </button>
                </div>
              </div>
            )}
          </div>

          <span className="text-slate-500 dark:text-slate-400">
            {currentUser
              ? `${currentUser.fullName} · ${ROLE_LABELS[currentUser.role]}`
              : meta.adminClaimed
                ? 'غير مسجّل الدخول'
                : 'الإعداد الأولي متاح لحساب المدير العام'}
          </span>
          <button
            type="button"
            onClick={() => setShowAuthForm((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
            {currentUser ? 'تبديل الحساب' : meta.adminClaimed ? 'تسجيل دخول' : 'إعداد Super Admin'}
          </button>
          {currentUser && (
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              خروج
            </button>
          )}
        </div>
      </div>

      {/* Auth guard banner */}
      {!currentUser && (
        <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 shrink-0" />
            <span>
              {authBanner ||
                'العمليات الإدارية الحساسة (الاعتماد، الرفض، الحذف، تعديل الأسعار، إدارة المستخدمين والإعدادات) محمية بتسجيل الدخول الحقيقي في الخادم.'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowAuthForm(true)}
            className="rounded-md bg-amber-800 hover:bg-amber-900 text-white px-3 py-1.5 font-medium whitespace-nowrap"
          >
            {meta.adminClaimed ? 'تسجيل الدخول الآن' : 'تهيئة حساب المدير العام'}
          </button>
        </div>
      )}

      {showAuthForm && (
        <form
          onSubmit={handleAuthSubmit}
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
        >
          {!meta.adminClaimed && (
            <div>
              <label className="block text-xs text-slate-500 mb-1">اسم المدير العام</label>
              <input
                required
                value={authName}
                onChange={(e) => setAuthName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
              />
            </div>
          )}
          <div>
            <label className="block text-xs text-slate-500 mb-1">البريد الإلكتروني</label>
            <input
              required
              type="email"
              value={authEmail}
              onChange={(e) => setAuthEmail(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">كلمة المرور (تُحفظ بتجزئة مشفرة)</label>
            <input
              required
              type="password"
              minLength={meta.adminClaimed ? 1 : 8}
              value={authPass}
              onChange={(e) => setAuthPass(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-4 py-2 text-sm font-medium"
          >
            {meta.adminClaimed ? 'دخول آمن' : 'حفظ وقفل الحساب الأول'}
          </button>
        </form>
      )}

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">بانتظار الموافقة</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {pendingStores.length + pendingCampaigns.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {pendingStores.length} محل · {pendingCampaigns.length} حملة
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">الإيرادات المحصّلة</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {formatIqd(financeSummary.collected)}
          </div>
          <div className="mt-1 text-xs text-emerald-700 dark:text-emerald-400">
            صافي الشهر: {formatIqd(financeSummary.net)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">المستخدمون والحماية</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {users.filter((u) => u.mfaEnabled).length} / {users.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            حسابات مفعّل فيها MFA
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">الشكاوى المفتوحة</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {complaints.filter((c) => c.status === 'open').length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            سجل التدقيق: {auditLogs.length} عملية
          </div>
        </div>
      </div>

      {/* Bulk CSV Export Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-4 py-3">
        <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
          تصدير البيانات الشامل (CSV · UTF-8):
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              downloadCsv(
                'nearby-ads-admin-invoices.csv',
                ['رقم الفاتورة', 'المنشأة', 'الباقة', 'الفرعي', 'الخصم', 'الإجمالي', 'العملة', 'الحالة', 'الاستحقاق'],
                invoices.map((i) => [
                  i.invoiceNumber,
                  i.merchantNameAr,
                  i.planNameAr,
                  i.subtotalIqd,
                  i.discountIqd,
                  i.totalIqd,
                  i.currency,
                  INVOICE_STATUS_LABEL[i.status].text,
                  i.dueDate,
                ])
              );
              onNotify('تم تصدير سجل الفواتير بنجاح.', 'success');
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            الفواتير ({invoices.length})
          </button>
          <button
            type="button"
            onClick={() => {
              const storeRows = stores.map((s) => [
                'رئيسي',
                s.nameAr,
                s.nameEn,
                s.addressAr,
                s.phone,
                APPROVAL_STATUS_LABEL[s.approvalStatus].text,
                s.lat,
                s.lng,
                '',
              ]);
              const branchRows = branches.map((b) => {
                const parent = stores.find((s) => s.id === b.storeId);
                return [
                  'فرع إضافي',
                  b.nameAr,
                  '',
                  b.addressAr,
                  b.phone,
                  b.isActive ? 'نشط' : 'متوقف',
                  b.lat,
                  b.lng,
                  parent?.nameAr ?? '',
                ];
              });
              downloadCsv(
                'nearby-ads-admin-stores-branches.csv',
                ['النوع', 'الاسم (عربي)', 'الاسم (إنجليزي)', 'العنوان', 'الهاتف', 'الحالة', 'Lat', 'Lng', 'المنشأة الأم'],
                [...storeRows, ...branchRows]
              );
              onNotify('تم تصدير سجل المتاجر والفروع بنجاح.', 'success');
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            المتاجر والفروع ({stores.length + branches.length})
          </button>
          <button
            type="button"
            onClick={() => {
              downloadCsv(
                'nearby-ads-admin-redemptions.csv',
                ['الرقم', 'الرمز', 'الحملة', 'الوصف', 'قيمة الخصم (IQD)', 'مرجع الفاتورة', 'ملاحظة', 'الوقت'],
                promoRedemptions.map((r) => [
                  r.id,
                  r.promoCode,
                  r.campaignNameAr,
                  r.discountText,
                  r.discountAmountIqd ?? 0,
                  r.customerRef ?? '',
                  r.note ?? '',
                  r.redeemedAt,
                ])
              );
              onNotify('تم تصدير سجل استردادات القسائم بنجاح.', 'success');
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            الاستردادات ({promoRedemptions.length})
          </button>
          <button
            type="button"
            onClick={() => {
              downloadCsv(
                'nearby-ads-admin-audit.csv',
                ['الرقم', 'العملية', 'المنفّذ', 'التفاصيل', 'الكيان', 'التاريخ'],
                auditLogs.map((l) => [l.id, l.actionType, l.actorEmail, l.summary, l.entityType, l.createdAt])
              );
              onNotify('تم تصدير سجل التدقيق بنجاح.', 'success');
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            سجل التدقيق ({auditLogs.length})
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg w-fit border border-slate-200 dark:border-slate-800">
        {[
          { id: 'approvals', label: 'الموافقات والإعلانات' },
          { id: 'analytics', label: 'التحليلات والرسوم' },
          { id: 'users', label: 'المستخدمون والصلاحيات' },
          { id: 'geo', label: 'المحافظات والمدن' },
          { id: 'plans', label: 'الباقات والكوبونات' },
          { id: 'finance', label: 'المالية والمدفوعات' },
          { id: 'complaints', label: 'الشكاوى والإعدادات' },
          { id: 'audit', label: 'سجل التدقيق' },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as typeof tab)}
            className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === t.id
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: Approvals */}
      {tab === 'approvals' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
            <h2 className="text-base font-semibold">مراجعة المحلات ({stores.length})</h2>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {stores.map((store) => {
                const st = APPROVAL_STATUS_LABEL[store.approvalStatus];
                const key = `store-${store.id}`;
                return (
                  <div key={store.id} className="py-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-medium text-sm text-slate-900 dark:text-slate-100">{store.nameAr}</div>
                        <div className="text-xs text-slate-500">
                          {store.addressAr} · {store.phone}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`text-xs font-medium whitespace-nowrap ${st.color}`}>{st.text}</span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDeleteStore(store)}
                          title="حذف المحل نهائياً (مدير عام)"
                          className="p-1 rounded border border-slate-200 dark:border-slate-700 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {store.approvalStatus !== 'approved' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          value={rejectReasons[key] ?? ''}
                          onChange={(e) => setRejectReasons((p) => ({ ...p, [key]: e.target.value }))}
                          placeholder="سبب الرفض (مطلوب عند الرفض)"
                          className="flex-1 min-w-[160px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleStoreDecision(store, 'approved')}
                          className="inline-flex items-center gap-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white px-2.5 py-1.5 text-xs"
                        >
                          <Check className="w-3.5 h-3.5" /> اعتماد
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleStoreDecision(store, 'rejected')}
                          className="inline-flex items-center gap-1 rounded bg-red-700 hover:bg-red-800 text-white px-2.5 py-1.5 text-xs"
                        >
                          <X className="w-3.5 h-3.5" /> رفض
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
            <h2 className="text-base font-semibold">مراجعة الحملات والإعلانات ({campaigns.length})</h2>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {campaigns.map((camp) => {
                const st = CAMPAIGN_STATUS_LABEL[camp.status];
                const key = `camp-${camp.id}`;
                return (
                  <div key={camp.id} className="py-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-medium text-sm text-slate-900 dark:text-slate-100">{camp.nameAr}</div>
                        <div className="text-xs text-slate-500 mt-0.5">{camp.headlineAr}</div>
                        <div className="text-xs font-mono text-slate-500 mt-0.5">
                          نطاق: {formatMeters(camp.radiusMeters)} · {camp.startDate} → {camp.endDate}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`text-xs font-medium whitespace-nowrap ${st.color}`}>{st.text}</span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDeleteCampaign(camp)}
                          title="حذف الحملة نهائياً (مدير عام)"
                          className="p-1 rounded border border-slate-200 dark:border-slate-700 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {camp.status !== 'active' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          value={rejectReasons[key] ?? ''}
                          onChange={(e) => setRejectReasons((p) => ({ ...p, [key]: e.target.value }))}
                          placeholder="سبب الرفض (مطلوب عند الرفض)"
                          className="flex-1 min-w-[160px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleCampaignDecision(camp, 'active')}
                          className="inline-flex items-center gap-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white px-2.5 py-1.5 text-xs"
                        >
                          <Check className="w-3.5 h-3.5" /> نشر
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleCampaignDecision(camp, 'rejected')}
                          className="inline-flex items-center gap-1 rounded bg-red-700 hover:bg-red-800 text-white px-2.5 py-1.5 text-xs"
                        >
                          <X className="w-3.5 h-3.5" /> رفض
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB: Analytics & Growth Charts */}
      {tab === 'analytics' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
              <div className="text-slate-500">إجمالي الإشعارات المرسلة</div>
              <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {analytics.totalSent.toLocaleString('en-US')}
              </div>
              <div className="mt-1 text-slate-500">عبر جميع أحياء الحلة النشطة</div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
              <div className="text-slate-500">إجمالي فتحات الإعلانات</div>
              <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-teal-700 dark:text-teal-400">
                {analytics.totalOpens.toLocaleString('en-US')}
              </div>
              <div className="mt-1 text-slate-500">
                معدل الفتح: {analytics.totalSent > 0 ? ((analytics.totalOpens / analytics.totalSent) * 100).toFixed(1) : '0.0'}%
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
              <div className="text-slate-500">قسائم QR المستردة فعلياً</div>
              <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {analytics.totalRedemptions.toLocaleString('en-US')}
              </div>
              <div className="mt-1 text-slate-500">عمليات تحقق مكتملة لدى التجار</div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
              <div className="text-slate-500">إجمالي الخصومات المقدمة (IQD)</div>
              <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                {formatIqd(analytics.totalDiscountSavedIqd)}
              </div>
              <div className="mt-1 text-slate-500">توفير فعلي مسجّل عبر القسائم</div>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
              <div>
                <h2 className="text-base font-semibold">الإيرادات والمستحقات حسب الباقة (IQD)</h2>
                <p className="text-xs text-slate-500">مقارنة المبالغ المحصّلة مؤكداً مقابل الفواتير المعلقة والمتأخرة.</p>
              </div>
              <div className="h-72 w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.revenueByPlan} margin={{ top: 10, right: 16, left: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.25} />
                    <XAxis dataKey="plan" tick={{ fontSize: 11 }} stroke="#64748b" />
                    <YAxis tick={{ fontSize: 11 }} stroke="#64748b" />
                    <Tooltip formatter={(val) => `${Number(val).toLocaleString('en-US')} IQD`} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="محصّل" fill="#0f766e" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="مستحق" fill="#d97706" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
              <div>
                <h2 className="text-base font-semibold">التفاعل والانتشار حسب أحياء الحلة</h2>
                <p className="text-xs text-slate-500">إجمالي الإشعارات والتفاعلات موزعة جغرافياً وفق عناوين المتاجر.</p>
              </div>
              <div className="h-72 w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.districtStats} margin={{ top: 10, right: 16, left: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.25} />
                    <XAxis dataKey="district" tick={{ fontSize: 11 }} stroke="#64748b" />
                    <YAxis tick={{ fontSize: 11 }} stroke="#64748b" />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="إشعارات" fill="#0284c7" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="تفاعلات" fill="#0f766e" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
            <div>
              <h2 className="text-base font-semibold">الأداء والنمو حسب التصنيف التجاري</h2>
              <p className="text-xs text-slate-500">عدد الفتحات ومرات استرداد القسائم لكل فئة من فئات المتاجر.</p>
            </div>
            <div className="h-72 w-full" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.categoryStats} margin={{ top: 10, right: 16, left: 8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.25} />
                  <XAxis dataKey="category" tick={{ fontSize: 11 }} stroke="#64748b" />
                  <YAxis tick={{ fontSize: 11 }} stroke="#64748b" />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="فتحات" fill="#0f766e" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="استردادات" fill="#16a34a" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold">خريطة الكثافة والحرارة في أحياء الحلة</h2>
                <p className="text-xs text-slate-500">
                  توزيع تفاعل العروض واستردادات القسائم جغرافياً (مرّر المؤشر على أي بؤرة لعرض التفاصيل).
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-slate-600 dark:text-slate-400">
                <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-teal-700 inline-block" /> منخفض</span>
                <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-amber-600 inline-block" /> متوسط</span>
                <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-red-600 inline-block" /> كثافة عالية</span>
              </div>
            </div>
            <LeafletMap
              center={[32.4822, 44.4328]}
              zoom={14}
              heightClass="h-[380px]"
              heatPoints={analytics.heatPoints}
            />
          </div>
        </div>
      )}

      {/* TAB 2: Users & Roles (RBAC) + MFA Status */}
      {tab === 'users' && (
        <div className="space-y-5">
          <form
            onSubmit={handleCreateUser}
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4"
          >
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Users className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              إضافة مستخدم أو موظف إدارة جديد (RBAC)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <input
                required
                value={newUserName}
                onChange={(e) => setNewUserName(e.target.value)}
                placeholder="الاسم الكامل"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
              />
              <input
                required
                type="email"
                value={newUserEmail}
                onChange={(e) => setNewUserEmail(e.target.value)}
                placeholder="البريد الإلكتروني"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono"
              />
              <input
                value={newUserPhone}
                onChange={(e) => setNewUserPhone(e.target.value)}
                placeholder="رقم الهاتف (اختياري)"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono"
              />
              <input
                required
                type="password"
                minLength={8}
                value={newUserPass}
                onChange={(e) => setNewUserPass(e.target.value)}
                placeholder="كلمة مرور (8 أحرف+)"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
              />
              <select
                value={newUserRole}
                onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
              >
                {(Object.keys(ROLE_LABELS) as UserRole[]).map((role) => (
                  <option key={role} value={role}>
                    {ROLE_LABELS[role]}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                {ALL_PERMISSIONS.map((perm) => (
                  <label key={perm.key} className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newUserPerms.includes(perm.key)}
                      onChange={() =>
                        setNewUserPerms((prev) =>
                          prev.includes(perm.key)
                            ? prev.filter((k) => k !== perm.key)
                            : [...prev, perm.key]
                        )
                      }
                      className="accent-teal-700"
                    />
                    <span>{perm.label}</span>
                  </label>
                ))}
                <label className="inline-flex items-center gap-1.5 cursor-pointer mr-2 text-teal-700 dark:text-teal-400 font-medium">
                  <input
                    type="checkbox"
                    checked={newUserMfa}
                    onChange={(e) => setNewUserMfa(e.target.checked)}
                    className="accent-teal-700"
                  />
                  <span>تفعيل MFA</span>
                </label>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-4 py-2 font-medium whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                إنشاء الحساب
              </button>
            </div>
          </form>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">المستخدم</th>
                  <th className="px-4 py-3 font-medium">الدور (RBAC)</th>
                  <th className="px-4 py-3 font-medium">حالة MFA</th>
                  <th className="px-4 py-3 font-medium">الحالة</th>
                  <th className="px-4 py-3 font-medium">الصلاحيات التفصيلية</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {users.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      لا توجد حسابات مسجلة بعد. ابدأ بتهيئة حساب المدير العام أو إضافة أول موظف.
                    </td>
                  </tr>
                ) : (
                  users.map((user) => (
                    <tr key={user.id} className="align-top">
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{user.fullName}</div>
                        <div className="font-mono text-slate-500 mt-0.5">{user.email}</div>
                      </td>
                      <td className="px-4 py-3">
                        <select
                          disabled={busy}
                          value={user.role}
                          onChange={(e) =>
                            void handleUpdateUser(user.id, { role: e.target.value as UserRole })
                          }
                          className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
                        >
                          {(Object.keys(ROLE_LABELS) as UserRole[]).map((role) => (
                            <option key={role} value={role}>
                              {ROLE_LABELS[role]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleUpdateUser(user.id, { mfaEnabled: !user.mfaEnabled })}
                          className={`rounded border px-2.5 py-1 font-medium ${
                            user.mfaEnabled
                              ? 'border-emerald-300 text-emerald-700 dark:border-emerald-800 dark:text-emerald-400'
                              : 'border-amber-300 text-amber-700 dark:border-amber-800 dark:text-amber-400'
                          }`}
                        >
                          {user.mfaEnabled ? 'مفعّل' : 'غير مفعّل'}
                        </button>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleUpdateUser(user.id, { isActive: !user.isActive })}
                          className={`font-medium ${
                            user.isActive
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {user.isActive ? 'نشط' : 'موقوف'}
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                          {ALL_PERMISSIONS.map((perm) => (
                            <label key={perm.key} className="inline-flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                disabled={busy}
                                checked={(user.permissions ?? []).includes(perm.key)}
                                onChange={() => toggleUserPermission(user, perm.key)}
                                className="accent-teal-700"
                              />
                              <span className="text-slate-600 dark:text-slate-300">{perm.label}</span>
                            </label>
                          ))}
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

      {/* TAB 3: Governorates & Cities */}
      {tab === 'geo' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
            <h2 className="text-base font-semibold">المحافظات العراقية</h2>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {governorates.map((gov) => (
                <div key={gov.id} className="py-2.5 flex items-center justify-between text-sm">
                  <div>
                    <span className="font-medium">{gov.nameAr}</span>
                    <span className="text-xs text-slate-500 mr-2 font-mono">{gov.code}</span>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await api.updateGovernorate(gov.id, !gov.isActive);
                        await onRefresh();
                        onNotify(`تم ${!gov.isActive ? 'تفعيل' : 'إيقاف'} محافظة ${gov.nameAr}.`, 'success');
                      } catch (err) {
                        handleActionError(err, 'تعذر تحديث المحافظة.');
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className={`px-3 py-1 rounded text-xs font-medium border ${
                      gov.isActive
                        ? 'border-emerald-300 text-emerald-700 dark:border-emerald-800 dark:text-emerald-400'
                        : 'border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-400'
                    }`}
                  >
                    {gov.isActive ? 'مفعّلة' : 'غير مفعّلة'}
                  </button>
                </div>
              ))}
            </div>

            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <h3 className="text-sm font-semibold">إضافة تصنيف تجاري جديد</h3>
              <form onSubmit={handleAddCategory} className="flex flex-wrap gap-2">
                <input
                  required
                  value={catAr}
                  onChange={(e) => setCatAr(e.target.value)}
                  placeholder="الاسم بالعربية"
                  className="flex-1 min-w-[120px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                />
                <input
                  required
                  value={catEn}
                  onChange={(e) => setCatEn(e.target.value)}
                  placeholder="English name"
                  className="flex-1 min-w-[120px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                />
                <button type="submit" disabled={busy} className="rounded bg-teal-700 text-white px-3 py-1.5 text-xs">
                  إضافة
                </button>
              </form>
              <div className="text-xs text-slate-500">
                التصنيفات الحالية: {categories.map((c) => c.nameAr).join(' · ')}
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
            <h2 className="text-base font-semibold">إدارة المدن والمناطق</h2>
            <form onSubmit={handleAddCity} className="space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  value={cityGovId}
                  onChange={(e) => {
                    const nextGovId = Number(e.target.value);
                    setCityGovId(nextGovId);
                    const sample = cities.find((c) => c.governorateId === nextGovId);
                    if (sample) {
                      setCityLat(Number(sample.centerLat.toFixed(4)));
                      setCityLng(Number(sample.centerLng.toFixed(4)));
                    }
                  }}
                  className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                >
                  {governorates.map((g) => (
                    <option key={g.id} value={g.id}>{g.nameAr}</option>
                  ))}
                </select>
                <input
                  required
                  value={cityNameAr}
                  onChange={(e) => setCityNameAr(e.target.value)}
                  placeholder="اسم المدينة (عربي)"
                  className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                />
                <input
                  required
                  value={cityNameEn}
                  onChange={(e) => setCityNameEn(e.target.value)}
                  placeholder="City (English)"
                  className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center">
                <input
                  type="number"
                  step="0.0001"
                  value={cityLat}
                  onChange={(e) => setCityLat(Number(e.target.value))}
                  placeholder="خط العرض Lat"
                  title="خط العرض (Latitude)"
                  className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
                />
                <input
                  type="number"
                  step="0.0001"
                  value={cityLng}
                  onChange={(e) => setCityLng(Number(e.target.value))}
                  placeholder="خط الطول Lng"
                  title="خط الطول (Longitude)"
                  className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
                />
                <button
                  type="button"
                  disabled={busy || geocodingCity}
                  onClick={handleAutoGeocodeCity}
                  className="inline-flex items-center justify-center gap-1 rounded border border-teal-600 text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40 px-2.5 py-1.5 text-xs font-medium"
                >
                  {geocodingCity ? 'جاري الجلب...' : 'جلب الإحداثيات'}
                </button>
                <button type="submit" disabled={busy} className="inline-flex items-center justify-center gap-1 rounded bg-teal-700 hover:bg-teal-800 text-white px-3 py-1.5 text-xs font-medium">
                  <Plus className="w-3.5 h-3.5" /> إضافة
                </button>
              </div>
            </form>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-2 font-medium">المدينة</th>
                    <th className="py-2 font-medium">المحافظة</th>
                    <th className="py-2 font-medium">الإحداثيات</th>
                    <th className="py-2 font-medium">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {cities.map((c) => {
                    const g = governorates.find((x) => x.id === c.governorateId);
                    return (
                      <tr key={c.id}>
                        <td className="py-2.5 font-medium">{c.nameAr}</td>
                        <td className="py-2.5 text-slate-500">{g?.nameAr}</td>
                        <td className="py-2.5 font-mono tabular-nums text-slate-500">
                          {c.centerLat.toFixed(4)}, {c.centerLng.toFixed(4)}
                        </td>
                        <td className="py-2.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              try {
                                await api.updateCity(c.id, !c.isActive);
                                await onRefresh();
                                onNotify(`تم تحديث حالة مدينة ${c.nameAr}.`, 'success');
                              } catch (err) {
                                handleActionError(err, 'تعذر تحديث المدينة.');
                              } finally {
                                setBusy(false);
                              }
                            }}
                            className={`font-medium ${c.isActive ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500'}`}
                          >
                            {c.isActive ? 'نشطة (انقر للإيقاف)' : 'موقوفة (انقر للتفعيل)'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: Plans & Coupons */}
      {tab === 'plans' && (
        <div className="space-y-5">
          {/* Add New Dynamic Plan */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
            <h2 className="text-base font-semibold">إضافة باقة اشتراك جديدة (ديناميكية)</h2>
            <form onSubmit={handleCreatePlan} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5 items-end text-xs">
              <label className="space-y-1 lg:col-span-2">
                <span className="text-slate-500">اسم الباقة</span>
                <input
                  required
                  value={newPlanNameAr}
                  onChange={(e) => setNewPlanNameAr(e.target.value)}
                  placeholder="مثال: الباقة السنوية VIP"
                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">السعر (د.ع)</span>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  value={newPlanPrice}
                  onChange={(e) => setNewPlanPrice(Number(e.target.value))}
                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">المدة (يوم)</span>
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={newPlanDays}
                  onChange={(e) => setNewPlanDays(Number(e.target.value))}
                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">الحملات</span>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={newPlanCampaigns}
                  onChange={(e) => setNewPlanCampaigns(Number(e.target.value))}
                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">النطاق (م) / الفروع</span>
                <div className="grid grid-cols-2 gap-1">
                  <input
                    type="number"
                    min={50}
                    max={50000}
                    step={50}
                    value={newPlanRadius}
                    onChange={(e) => setNewPlanRadius(Number(e.target.value))}
                    title="أقصى نطاق جغرافي بالمتر"
                    className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-1.5 text-xs font-mono"
                  />
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={newPlanBranches}
                    onChange={(e) => setNewPlanBranches(Number(e.target.value))}
                    title="عدد الفروع المسموحة"
                    className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-1.5 text-xs font-mono"
                  />
                </div>
              </label>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center justify-center gap-1 rounded bg-teal-700 hover:bg-teal-800 text-white px-3 py-2 text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" /> إضافة باقة
              </button>
            </form>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {plans.map((plan) => {
              const draft = getPlanDraft(plan);
              return (
                <div key={plan.id} className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <input
                      value={draft.nameAr}
                      onChange={(e) => patchPlanDraft(plan, { nameAr: e.target.value })}
                      className="flex-1 font-semibold text-sm rounded border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1"
                    />
                    <button
                      type="button"
                      onClick={() => patchPlanDraft(plan, { isActive: !draft.isActive })}
                      className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                        draft.isActive
                          ? 'border-emerald-300 text-emerald-700 dark:border-emerald-800 dark:text-emerald-400'
                          : 'border-slate-300 text-slate-500 dark:border-slate-700'
                      }`}
                    >
                      {draft.isActive ? 'مفعّلة' : 'موقوفة'}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <label className="space-y-1">
                      <span className="text-slate-500">السعر (د.ع)</span>
                      <input
                        type="number"
                        min={0}
                        step={5000}
                        value={draft.priceIqd}
                        onChange={(e) => patchPlanDraft(plan, { priceIqd: Number(e.target.value) })}
                        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono tabular-nums"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-500">المدة (بالأيام)</span>
                      <input
                        type="number"
                        min={1}
                        max={3650}
                        value={draft.billingCycleDays}
                        onChange={(e) => patchPlanDraft(plan, { billingCycleDays: Number(e.target.value) })}
                        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono tabular-nums"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-500">الحملات النشطة</span>
                      <input
                        type="number"
                        min={1}
                        max={500}
                        value={draft.maxActiveCampaigns}
                        onChange={(e) => patchPlanDraft(plan, { maxActiveCampaigns: Number(e.target.value) })}
                        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono tabular-nums"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-500">النطاق الأقصى (م)</span>
                      <input
                        type="number"
                        min={50}
                        max={50000}
                        step={50}
                        value={draft.maxRadiusMeters}
                        onChange={(e) => patchPlanDraft(plan, { maxRadiusMeters: Number(e.target.value) })}
                        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono tabular-nums"
                      />
                    </label>
                    <label className="space-y-1 col-span-2">
                      <span className="text-slate-500">عدد الفروع المسموحة</span>
                      <input
                        type="number"
                        min={1}
                        max={200}
                        value={draft.maxBranches}
                        onChange={(e) => patchPlanDraft(plan, { maxBranches: Number(e.target.value) })}
                        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono tabular-nums"
                      />
                    </label>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleSavePlan(plan)}
                      className="flex-1 rounded bg-teal-700 hover:bg-teal-800 text-white px-3 py-1.5 text-xs font-medium"
                    >
                      حفظ التعديلات
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDeletePlan(plan)}
                      title="حذف الباقة"
                      className="rounded border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 px-2.5 py-1.5 text-xs"
                    >
                      حذف
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
            <h2 className="text-base font-semibold">كوبونات الخصم والعروض الترويجية</h2>
            <form onSubmit={handleCreateCoupon} className="flex flex-wrap items-center gap-3">
              <input
                required
                value={couponCode}
                onChange={(e) => setCouponCode(e.target.value)}
                placeholder="رمز الكوبون (مثال: BABEL25)"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
              />
              <input
                type="number"
                min={1}
                max={90}
                value={couponPct}
                onChange={(e) => setCouponPct(Number(e.target.value))}
                className="w-24 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono"
              />
              <span className="text-xs text-slate-500">% خصم</span>
              <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 dark:bg-teal-700 text-white px-4 py-2 text-xs font-medium">
                إنشاء كوبون
              </button>
            </form>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {coupons.map((cp) => (
                <div key={cp.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-teal-700 dark:text-teal-400">{cp.code}</span>
                  <span>خصم {cp.discountPercent}%</span>
                  <span className="font-mono tabular-nums text-slate-500">
                    الاستخدام: {cp.usedCount} / {cp.maxUses}
                  </span>
                  <span className="font-mono text-slate-500">ينتهي: {cp.expiresAt}</span>
                  <span className={cp.isActive ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-red-600 dark:text-red-400 font-medium'}>
                    {cp.isActive ? 'فعال' : 'متوقف'}
                  </span>
                  <div className="flex items-center gap-1.5 mr-auto">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await api.updateCoupon(cp.id, { isActive: !cp.isActive });
                          await onRefresh();
                          onNotify(cp.isActive ? `تم إيقاف كوبون ${cp.code}.` : `تم تفعيل كوبون ${cp.code}.`, 'success');
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'تعذر تعديل الكوبون.', 'error');
                        }
                      }}
                      className="rounded border border-slate-300 dark:border-slate-700 px-2 py-0.5 text-[11px]"
                    >
                      {cp.isActive ? 'إيقاف' : 'تفعيل'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await api.deleteCoupon(cp.id);
                          await onRefresh();
                          onNotify(`تم حذف كوبون ${cp.code}.`, 'success');
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'تعذر حذف الكوبون.', 'error');
                        }
                      }}
                      className="rounded border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 px-2 py-0.5 text-[11px]"
                    >
                      حذف
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: Finance IQD */}
      {tab === 'finance' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
              <div className="text-slate-500">محصّل مؤكد</div>
              <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatIqd(financeSummary.collected)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
              <div className="text-slate-500">معلّق</div>
              <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                {formatIqd(financeSummary.pendingTotal)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
              <div className="text-slate-500">متأخر عن السداد</div>
              <div className="mt-1 text-lg font-mono font-semibold tabular-nums text-red-700 dark:text-red-400">
                {formatIqd(financeSummary.overdueTotal)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
              <div className="text-slate-500">المصروفات التشغيلية</div>
              <div className="mt-1 text-lg font-mono font-semibold tabular-nums">
                {formatIqd(settings.operatingExpensesMonthlyIqd)}
              </div>
            </div>
          </div>

          {/* Printable Monthly Merchant Account Statement & Tax Invoice */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 no-print">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  كشف حساب وفاتورة ضريبية شهرية للتجار
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  اختر التاجر والشهر لإنشاء كشف حساب رسمي جاهز للطباعة أو الحفظ بصيغة PDF.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  value={stmtMerchantId}
                  onChange={(e) => setStmtMerchantId(e.target.value)}
                  className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                >
                  <option value="all">جميع التجار (كشف شامل)</option>
                  {Array.from(new Set(stores.map((s) => s.merchantId))).map((mid) => {
                    const st = stores.find((s) => s.merchantId === mid);
                    return (
                      <option key={mid} value={String(mid)}>
                        {st?.nameAr || `تاجر #${mid}`} (#{mid})
                      </option>
                    );
                  })}
                </select>
                <input
                  type="month"
                  value={stmtMonth}
                  onChange={(e) => setStmtMonth(e.target.value)}
                  className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono"
                />
                <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <span>ضريبة/رسم %</span>
                  <input
                    type="number"
                    min={0}
                    max={25}
                    value={stmtTaxPercent}
                    onChange={(e) => setStmtTaxPercent(Math.max(0, Math.min(25, Number(e.target.value) || 0)))}
                    className="w-16 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 font-mono"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setShowStatementPreview((v) => !v)}
                  className="rounded border border-teal-300 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 px-3 py-1.5 font-medium"
                >
                  {showStatementPreview ? 'إخفاء المعاينة' : 'معاينة الكشف'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowStatementPreview(true);
                    window.setTimeout(() => window.print(), 120);
                  }}
                  className="inline-flex items-center gap-1.5 rounded bg-teal-700 hover:bg-teal-800 text-white px-3 py-1.5 font-medium"
                >
                  <Printer className="w-3.5 h-3.5" />
                  طباعة / PDF
                </button>
              </div>
            </div>

            {showStatementPreview && (() => {
              const targetMerchantNum = stmtMerchantId === 'all' ? null : Number(stmtMerchantId);
              const filteredInvs = invoices.filter((inv) => {
                if (targetMerchantNum !== null && inv.merchantId !== targetMerchantNum) return false;
                if (stmtMonth && inv.createdAt && !inv.createdAt.startsWith(stmtMonth)) {
                  // Fallback: if no invoice matches the selected month, include all when single merchant chosen? Better stay accurate:
                  return false;
                }
                return true;
              });
              const targetStore = targetMerchantNum !== null ? stores.find((s) => s.merchantId === targetMerchantNum) : null;
              const subtotal = filteredInvs.reduce((s, i) => s + i.subtotalIqd, 0);
              const discounts = filteredInvs.reduce((s, i) => s + i.discountIqd, 0);
              const netBeforeTax = Math.max(0, subtotal - discounts);
              const taxAmount = Math.round((netBeforeTax * stmtTaxPercent) / 100);
              const grandTotal = netBeforeTax + taxAmount;
              const paidTotal = filteredInvs.filter((i) => i.status === 'paid').reduce((s, i) => s + i.totalIqd, 0);
              const refCode = `STMT-${stmtMonth.replace('-', '')}-${stmtMerchantId === 'all' ? 'ALL' : stmtMerchantId}`;

              return (
                <div className="print-surface rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-6 space-y-5 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
                    <div className="space-y-1">
                      <div className="text-lg font-bold text-slate-900 dark:text-white">
                        Nearby Ads — الإعلانات القريبة
                      </div>
                      <div className="text-slate-500">كشف حساب وفاتورة ضريبية شهرية · مدينة الحلة، محافظة بابل، العراق</div>
                    </div>
                    <div className="text-left space-y-1 font-mono" dir="ltr">
                      <div className="font-bold text-teal-700 dark:text-teal-400">{refCode}</div>
                      <div className="text-slate-500">Period: {stmtMonth}</div>
                      <div className="text-slate-500">Issued: {new Date().toISOString().slice(0, 10)}</div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <span className="text-slate-500">الجهة المستفيدة: </span>
                      <strong>{targetStore ? `${targetStore.nameAr} (حساب تاجر #${targetMerchantNum})` : 'كافة التجار المشتركين'}</strong>
                    </div>
                    <div className="sm:text-left">
                      <span className="text-slate-500">العملة المعتمدة: </span>
                      <strong className="font-mono">IQD (دينار عراقي)</strong>
                    </div>
                  </div>

                  <table className="w-full text-xs text-right border-collapse">
                    <thead>
                      <tr className="border-y border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900">
                        <th className="py-2 px-2">رقم الفاتورة</th>
                        <th className="py-2 px-2">التاجر</th>
                        <th className="py-2 px-2">الباقة</th>
                        <th className="py-2 px-2">قبل الخصم</th>
                        <th className="py-2 px-2">الخصم</th>
                        <th className="py-2 px-2">الصافي</th>
                        <th className="py-2 px-2">الحالة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {filteredInvs.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-6 text-center text-slate-500">
                            لا توجد فواتير مسجلة خلال الفترة ({stmtMonth}) للتحديد المختار.
                          </td>
                        </tr>
                      ) : (
                        filteredInvs.map((inv) => (
                          <tr key={inv.id}>
                            <td className="py-2 px-2 font-mono">{inv.invoiceNumber}</td>
                            <td className="py-2 px-2">{inv.merchantNameAr}</td>
                            <td className="py-2 px-2">{inv.planNameAr}</td>
                            <td className="py-2 px-2 font-mono tabular-nums">{formatIqd(inv.subtotalIqd)}</td>
                            <td className="py-2 px-2 font-mono tabular-nums text-emerald-700">{formatIqd(inv.discountIqd)}</td>
                            <td className="py-2 px-2 font-mono tabular-nums font-medium">{formatIqd(inv.totalIqd)}</td>
                            <td className="py-2 px-2">{INVOICE_STATUS_LABEL[inv.status].text}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>

                  <div className="flex justify-end pt-2">
                    <div className="w-full sm:w-80 space-y-1.5 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                      <div className="flex justify-between"><span>الإجمالي قبل الخصم</span><span className="font-mono tabular-nums">{formatIqd(subtotal)}</span></div>
                      <div className="flex justify-between text-emerald-700"><span>إجمالي الخصومات والكوبونات</span><span className="font-mono tabular-nums">-{formatIqd(discounts)}</span></div>
                      <div className="flex justify-between"><span>الضريبة / الرسوم ({stmtTaxPercent}%)</span><span className="font-mono tabular-nums">{formatIqd(taxAmount)}</span></div>
                      <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-700 font-bold text-sm">
                        <span>المبلغ الإجمالي النهائي</span>
                        <span className="font-mono tabular-nums text-teal-700 dark:text-teal-400">{formatIqd(grandTotal)}</span>
                      </div>
                      <div className="flex justify-between text-[11px] text-slate-500">
                        <span>المسدّد فعلياً</span>
                        <span className="font-mono tabular-nums">{formatIqd(paidTotal)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-x-auto">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-semibold text-sm">الفواتير</div>
              <table className="w-full text-xs text-right">
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {invoices.map((inv) => {
                    const st = INVOICE_STATUS_LABEL[inv.status];
                    return (
                      <tr key={inv.id}>
                        <td className="px-4 py-2.5 font-mono">{inv.invoiceNumber}</td>
                        <td className="px-4 py-2.5">{inv.merchantNameAr}</td>
                        <td className="px-4 py-2.5 font-mono tabular-nums">{formatIqd(inv.totalIqd)}</td>
                        <td className={`px-4 py-2.5 font-medium ${st.color}`}>{st.text}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-x-auto">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-semibold text-sm">
                المدفوعات المؤكدة عبر بوابات العراق
              </div>
              <table className="w-full text-xs text-right">
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {payments.map((pay) => (
                    <tr key={pay.id}>
                      <td className="px-4 py-2.5 font-mono">{pay.gatewayTxRef}</td>
                      <td className="px-4 py-2.5 uppercase font-mono">{pay.gateway}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums">{formatIqd(pay.amountIqd)}</td>
                      <td className="px-4 py-2.5 text-emerald-700 dark:text-emerald-400">مؤكد</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Subscription Plan Expiry Alerts */}
          <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-white dark:bg-[#111827] overflow-x-auto">
            <div className="px-4 py-3 border-b border-amber-200/70 dark:border-amber-900/70 flex items-center justify-between gap-2">
              <span className="font-semibold text-sm flex items-center gap-2 text-amber-900 dark:text-amber-300">
                <AlertTriangle className="w-4 h-4" />
                تنبيهات انتهاء الباقات ومتابعة التجديد
              </span>
              <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                {subscriptions.length} اشتراكات مسجلة
              </span>
            </div>
            <table className="w-full text-xs text-right">
              <thead className="border-b border-slate-100 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="px-4 py-2">التاجر / المتجر</th>
                  <th className="px-4 py-2">الباقة</th>
                  <th className="px-4 py-2">تاريخ الاشتراك</th>
                  <th className="px-4 py-2">تاريخ الانتهاء</th>
                  <th className="px-4 py-2">المتبقي</th>
                  <th className="px-4 py-2">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {subscriptions.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                      لا توجد اشتراكات حالية لمتابعتها.
                    </td>
                  </tr>
                ) : (
                  [...subscriptions]
                    .sort((a, b) => new Date(a.endsAt).getTime() - new Date(b.endsAt).getTime())
                    .map((sub) => {
                      const plan = plans.find((p) => p.id === sub.planId);
                      const store = stores.find((s) => s.merchantId === sub.merchantId);
                      const daysLeft = Math.ceil((new Date(sub.endsAt).getTime() - Date.now()) / 86400000);
                      const urgent = daysLeft <= 14;
                      return (
                        <tr key={sub.id} className={urgent ? 'bg-amber-50/50 dark:bg-amber-950/20' : ''}>
                          <td className="px-4 py-2.5 font-medium">
                            {store?.nameAr || `تاجر #${sub.merchantId}`}
                          </td>
                          <td className="px-4 py-2.5">{plan?.nameAr || `#${sub.planId}`}</td>
                          <td className="px-4 py-2.5 font-mono tabular-nums text-slate-500">
                            {sub.startsAt ? sub.startsAt.slice(0, 10) : '—'}
                          </td>
                          <td className="px-4 py-2.5 font-mono tabular-nums">{sub.endsAt.slice(0, 10)}</td>
                          <td className={`px-4 py-2.5 font-mono tabular-nums font-medium ${daysLeft <= 0 ? 'text-red-600 dark:text-red-400' : urgent ? 'text-amber-700 dark:text-amber-400' : 'text-teal-700 dark:text-teal-400'}`}>
                            {daysLeft <= 0 ? `منتهي منذ ${Math.abs(daysLeft)} يوم` : `${daysLeft} يوم`}
                          </td>
                          <td className="px-4 py-2.5 flex items-center gap-2">
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await api.sendRenewalReminder(sub.id);
                                  await onRefresh();
                                  onNotify(`تم تسجيل وإرسال تذكير التجديد للتاجر #${sub.merchantId}.`, 'success');
                                } catch (err) {
                                  onNotify(err instanceof Error ? err.message : 'تعذر إرسال التذكير.', 'error');
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded border border-amber-300 dark:border-amber-800 px-2 py-1 text-[11px] text-amber-800 dark:text-amber-300"
                            >
                              <Bell className="w-3 h-3" />
                              تذكير تجديد
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await api.extendSubscription(sub.id, 30);
                                  await onRefresh();
                                  onNotify(`تم تمديد الاشتراك بمقدار 30 يوماً.`, 'success');
                                } catch (err) {
                                  onNotify(err instanceof Error ? err.message : 'تعذر التمديد.', 'error');
                                }
                              }}
                              className="rounded bg-teal-700 hover:bg-teal-800 text-white px-2 py-1 text-[11px]"
                            >
                              تمديد +30 يوم
                            </button>
                          </td>
                        </tr>
                      );
                    })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 6: Complaints & Settings */}
      {tab === 'complaints' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
            <h2 className="text-base font-semibold">الشكاوى والبلاغات</h2>
            {complaints.length === 0 ? (
              <p className="text-xs text-slate-500">لا توجد بلاغات حالياً.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {complaints.map((c) => {
                  const st = COMPLAINT_STATUS_LABEL[c.status];
                  return (
                    <div key={c.id} className="py-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-medium text-sm">{c.storeNameAr} — {c.reasonCategory}</div>
                          <div className="text-xs text-slate-600 dark:text-slate-400 mt-1">{c.details}</div>
                        </div>
                        <span className={`text-xs font-medium whitespace-nowrap ${st.color}`}>{st.text}</span>
                      </div>
                      {c.status !== 'resolved' && (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleComplaintStatus(c, 'resolved')}
                            className="rounded bg-emerald-700 text-white px-2.5 py-1 text-xs"
                          >
                            تمت المعالجة
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleComplaintStatus(c, 'dismissed')}
                            className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs"
                          >
                            إغلاق البلاغ
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <form
            onSubmit={handleUpdateSettings}
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4"
          >
            <h2 className="text-base font-semibold">إعدادات محرك الإعلانات والنظام</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-slate-500 mb-1">الحد اليومي للإشعارات لكل مستخدم</label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={dailyCap}
                  onChange={(e) => setDailyCap(Number(e.target.value))}
                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">فترة التبريد لمنع التكرار (دقيقة)</label>
                <input
                  type="number"
                  min={15}
                  max={2880}
                  value={cooldownMin}
                  onChange={(e) => setCooldownMin(Number(e.target.value))}
                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">أقل نطاق موصى به لـ iOS (متر)</label>
                <input
                  type="number"
                  min={100}
                  max={1000}
                  value={minIosRadius}
                  onChange={(e) => setMinIosRadius(Number(e.target.value))}
                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">المصروفات التشغيلية الشهرية (د.ع)</label>
                <input
                  type="number"
                  step={50000}
                  value={opEx}
                  onChange={(e) => setOpEx(Number(e.target.value))}
                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
            </div>
            <button type="submit" disabled={busy} className="rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-5 py-2 text-sm font-medium">
              حفظ الإعدادات
            </button>
          </form>

          {/* Customer Reviews Moderation */}
          <div className="lg:col-span-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
            <h3 className="text-base font-semibold flex items-center gap-2">
              <Star className="w-4 h-4 text-amber-500" />
              مراجعة تقييمات وتعليقات الزبائن ({reviews.length})
            </h3>
            {reviews.length === 0 ? (
              <p className="text-xs text-slate-500">لا توجد تقييمات مضافة حتى الآن.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {reviews.map((rev) => {
                  const st = stores.find((s) => s.id === rev.storeId);
                  return (
                    <div key={rev.id} className="py-3 flex flex-wrap items-start justify-between gap-3 text-xs">
                      <div className="space-y-1">
                        <div className="font-semibold">
                          {rev.reviewerName} — <span className="text-teal-700 dark:text-teal-400">{st?.nameAr || `#${rev.storeId}`}</span>
                          <span className="mr-2 font-mono text-amber-600 dark:text-amber-400">★ {rev.rating}/5</span>
                        </div>
                        <p className="text-slate-600 dark:text-slate-300">{rev.comment}</p>
                        <div className="text-[11px] text-slate-500">
                          {rev.verifiedRedemption ? `استرداد موثق (${rev.promoCode})` : 'تقييم عام'} · {rev.isHidden ? 'مخفي عن الزبائن' : 'ظاهر'}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await api.updateReview(rev.id, { isHidden: !rev.isHidden });
                              await onRefresh();
                              onNotify(rev.isHidden ? 'تم إظهار التقييم.' : 'تم إخفاء التقييم.', 'success');
                            } catch (err) {
                              onNotify(err instanceof Error ? err.message : 'تعذر التحديث.', 'error');
                            }
                          }}
                          className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px]"
                        >
                          {rev.isHidden ? 'إظهار' : 'إخفاء'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await api.deleteReview(rev.id);
                              await onRefresh();
                              onNotify('تم حذف التقييم نهائياً.', 'success');
                            } catch (err) {
                              onNotify(err instanceof Error ? err.message : 'تعذر الحذف.', 'error');
                            }
                          }}
                          className="rounded border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 px-2.5 py-1 text-[11px]"
                        >
                          حذف
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 7: Audit Logs */}
      {tab === 'audit' && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">العملية</th>
                <th className="px-4 py-3 font-medium">المنفّذ</th>
                <th className="px-4 py-3 font-medium">التفاصيل</th>
                <th className="px-4 py-3 font-medium">التاريخ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="px-4 py-3 font-mono text-teal-700 dark:text-teal-400 whitespace-nowrap">{log.actionType}</td>
                  <td className="px-4 py-3 font-mono text-slate-500 whitespace-nowrap">{log.actorEmail}</td>
                  <td className="px-4 py-3 text-slate-700 dark:text-slate-300">{log.summary}</td>
                  <td className="px-4 py-3 text-slate-500 whitespace-nowrap">{formatDateAr(log.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
