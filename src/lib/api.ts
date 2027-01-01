import type {
  AuditLogEntry,
  Campaign,
  City,
  Complaint,
  Coupon,
  GeofenceEvaluationResult,
  Governorate,
  Invoice,
  LoyaltyCard,
  NotificationEvent,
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
  TicketPriority,
  UserPrivacyPreferences,
  WalletGateway,
  WalletTransaction,
} from '../../shared/types.ts';

export interface BootstrapResponse {
  meta: {
    driver: 'local' | 'mysql' | 'postgres';
    adminClaimed: boolean;
    envAdminConfigured: boolean;
  };
  governorates: Governorate[];
  cities: City[];
  categories: StoreCategory[];
  plans: SubscriptionPlan[];
  coupons: Coupon[];
  users: SafeUser[];
  stores: Store[];
  campaigns: Campaign[];
  subscriptions: Subscription[];
  invoices: Invoice[];
  payments: Payment[];
  notificationEvents: NotificationEvent[];
  promoRedemptions: PromoRedemption[];
  branches: StoreBranch[];
  reviews: StoreReview[];
  loyaltyCards: LoyaltyCard[];
  walletTransactions: WalletTransaction[];
  complaints: Complaint[];
  auditLogs: AuditLogEntry[];
  settings: SystemSettings;
  userPrefs: UserPrivacyPreferences;
}

export interface ExportFileItem {
  id: string;
  labelAr: string;
  relPath: string;
  fileName: string;
  group: 'mysql' | 'postgres' | 'php' | 'docs';
  mime: string;
  sizeBytes: number;
  content: string;
}

export const XAMPP_ZIP_URL = '/api/exports/xampp-bundle.zip';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

// Keep auth token strictly in memory (never localStorage)
let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  const response = await fetch(url, { ...init, headers });
  const data = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new ApiError(data.error || `حدث خطأ في الاتصال (${response.status})`, response.status);
  }
  return data;
}

export const api = {
  bootstrap: () => request<BootstrapResponse>('/api/bootstrap'),

  getPushPublicKey: () =>
    request<{ publicKey: string; subscribersCount: number }>('/api/push/public-key'),

  subscribePush: (body: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    customerId?: string;
  }) =>
    request<{ subscribed: boolean }>('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  unsubscribePush: (endpoint: string) =>
    request<{ unsubscribed: boolean }>('/api/push/unsubscribe', {
      method: 'POST',
      body: JSON.stringify({ endpoint }),
    }),

  getWalletStatus: () =>
    request<{ googleWalletEnabled: boolean; appleWalletEnabled: boolean }>('/api/wallet/status'),

  createGoogleWalletSaveLink: (body: { campaignId: number; customerId?: string }) =>
    request<{ saveUrl: string }>('/api/wallet/google/save-link', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  uploadImage: (dataUrl: string) =>
    request<{ url: string }>('/api/uploads/image', {
      method: 'POST',
      body: JSON.stringify({ dataUrl }),
    }),

  setupAdmin: (body: { fullName: string; email: string; password: string }) =>
    request<{ user: SafeUser; token: string }>('/api/auth/setup-admin', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  register: (body: {
    fullName: string;
    email?: string;
    phone?: string;
    password: string;
    role: 'user' | 'merchant';
  }) =>
    request<{ user: SafeUser; token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  login: (body: { identifier?: string; email?: string; phone?: string; password: string }) =>
    request<{ user: SafeUser; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  createAdminUser: (body: {
    fullName: string;
    email: string;
    phone?: string;
    password: string;
    role: SafeUser['role'];
    mfaEnabled: boolean;
    permissions: string[];
  }) =>
    request<{ user: SafeUser }>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateAdminUser: (
    id: number,
    body: Partial<Pick<SafeUser, 'role' | 'mfaEnabled' | 'isActive' | 'permissions'>>
  ) =>
    request<{ user: SafeUser }>(`/api/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  updateGovernorate: (id: number, isActive: boolean) =>
    request<{ governorate: Governorate }>(`/api/governorates/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    }),

  createCity: (body: Omit<City, 'id'>) =>
    request<{ city: City }>('/api/cities', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateCity: (id: number, isActive: boolean) =>
    request<{ city: City }>(`/api/cities/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    }),

  createCategory: (body: { nameAr: string; nameEn: string; slug: string }) =>
    request<{ category: StoreCategory }>('/api/categories', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  createPlan: (body: {
    nameAr: string;
    nameEn?: string;
    priceIqd: number;
    billingCycleDays: number;
    maxActiveCampaigns: number;
    maxRadiusMeters: number;
    maxBranches: number;
    priorityWeight?: number;
    schedulingEnabled?: boolean;
    detailedReports?: boolean;
    isActive?: boolean;
  }) =>
    request<{ plan: SubscriptionPlan }>('/api/plans', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updatePlan: (
    id: number,
    body: Partial<
      Pick<
        SubscriptionPlan,
        | 'nameAr'
        | 'nameEn'
        | 'priceIqd'
        | 'billingCycleDays'
        | 'maxActiveCampaigns'
        | 'maxRadiusMeters'
        | 'maxBranches'
        | 'priorityWeight'
        | 'schedulingEnabled'
        | 'detailedReports'
        | 'isActive'
      >
    >
  ) =>
    request<{ plan: SubscriptionPlan }>(`/api/plans/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  deletePlan: (id: number) =>
    request<{ deleted: boolean }>(`/api/plans/${id}`, { method: 'DELETE' }),

  createCoupon: (body: { code: string; discountPercent: number; maxUses: number; expiresAt: string }) =>
    request<{ coupon: Coupon }>('/api/coupons', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateCoupon: (id: number, body: Partial<Pick<Coupon, 'isActive' | 'discountPercent' | 'maxUses' | 'expiresAt'>>) =>
    request<{ coupon: Coupon }>(`/api/coupons/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  deleteCoupon: (id: number) =>
    request<{ deleted: boolean }>(`/api/coupons/${id}`, { method: 'DELETE' }),

  extendSubscription: (id: number, days: number) =>
    request<{ subscription: Subscription }>(`/api/subscriptions/${id}/extend`, {
      method: 'POST',
      body: JSON.stringify({ days }),
    }),

  sendRenewalReminder: (id: number) =>
    request<{ sent: boolean }>(`/api/subscriptions/${id}/remind`, {
      method: 'POST',
    }),

  listCashiers: () => request<{ cashiers: SafeUser[] }>('/api/merchant/cashiers'),

  createCashier: (body: { fullName: string; email: string; phone?: string; password: string; merchantId?: number }) =>
    request<{ cashier: SafeUser }>('/api/merchant/cashiers', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateCashier: (id: number, body: { isActive: boolean }) =>
    request<{ cashier: SafeUser }>(`/api/merchant/cashiers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  deleteCashier: (id: number) =>
    request<{ deleted: boolean }>(`/api/merchant/cashiers/${id}`, { method: 'DELETE' }),

  listReviews: (storeId?: number) =>
    request<{ reviews: StoreReview[] }>(storeId ? `/api/reviews?storeId=${storeId}` : '/api/reviews'),

  createReview: (body: { storeId: number; reviewerName: string; rating: number; comment: string; promoCode?: string }) =>
    request<{ review: StoreReview }>('/api/reviews', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateReview: (id: number, body: { isHidden: boolean }) =>
    request<{ review: StoreReview }>(`/api/reviews/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  deleteReview: (id: number) =>
    request<{ deleted: boolean }>(`/api/reviews/${id}`, { method: 'DELETE' }),

  listLoyaltyCards: (storeId?: number) =>
    request<{ loyaltyCards: LoyaltyCard[] }>(
      storeId ? `/api/loyalty?storeId=${storeId}` : '/api/loyalty'
    ),

  claimLoyaltyReward: (storeId: number, customerRef: string) =>
    request<{ loyaltyCard: LoyaltyCard }>('/api/loyalty/claim', {
      method: 'POST',
      body: JSON.stringify({ storeId, customerRef }),
    }),

  createStore: (body: {
    nameAr: string;
    nameEn: string;
    categoryId: number;
    cityId: number;
    descriptionAr: string;
    phone: string;
    addressAr: string;
    landmarkAr: string;
    lat: number;
    lng: number;
    imageUrl?: string;
  }) =>
    request<{ store: Store }>('/api/stores', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateStore: (id: number, body: Partial<Store>) =>
    request<{ store: Store }>(`/api/stores/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  deleteStore: (id: number) =>
    request<{ deleted: boolean }>(`/api/stores/${id}`, { method: 'DELETE' }),

  createCampaign: (body: {
    storeId: number;
    nameAr: string;
    titleAr: string;
    headlineAr: string;
    detailsAr: string;
    discountText: string;
    promoCode: string;
    bannerUrl?: string;
    radiusMeters: number;
    budgetIqd: number;
    priorityScore: number;
    cooldownMinutes: number;
    maxRedemptions?: number;
    audienceMode?: 'all' | 'returning_customers';
    minPurchases?: number;
    minPurchasesWindowDays?: number;
    startDate: string;
    endDate: string;
    schedule: { daysOfWeek: number[]; startTime: string; endTime: string };
  }) =>
    request<{ campaign: Campaign }>('/api/campaigns', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  createBranch: (body: {
    storeId: number;
    nameAr: string;
    addressAr: string;
    phone: string;
    lat: number;
    lng: number;
  }) =>
    request<{ branch: StoreBranch }>('/api/branches', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateBranch: (id: number, body: Partial<StoreBranch>) =>
    request<{ branch: StoreBranch }>(`/api/branches/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  deleteBranch: (id: number) =>
    request<{ deleted: boolean }>(`/api/branches/${id}`, { method: 'DELETE' }),

  updateCampaign: (id: number, body: Partial<Campaign>) =>
    request<{ campaign: Campaign }>(`/api/campaigns/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  deleteCampaign: (id: number) =>
    request<{ deleted: boolean }>(`/api/campaigns/${id}`, { method: 'DELETE' }),

  interactCampaign: (id: number, type: 'adOpens' | 'saves' | 'directionsClicks' | 'promoCopies') =>
    request<{ campaign: Campaign }>(`/api/campaigns/${id}/interact`, {
      method: 'POST',
      body: JSON.stringify({ type }),
    }),

  listRedemptions: (storeId?: number) =>
    request<{ redemptions: PromoRedemption[] }>(
      storeId ? `/api/redemptions?storeId=${storeId}` : '/api/redemptions'
    ),

  verifyRedemption: (body: {
    codeOrToken: string;
    storeId?: number;
    customerRef?: string;
    discountAmountIqd?: number;
    note?: string;
  }) =>
    request<{ redemption: PromoRedemption; campaign: Campaign }>('/api/redemptions/verify', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  checkoutSubscription: (body: {
    merchantId: number;
    merchantNameAr: string;
    planId: number;
    couponCode?: string;
  }) =>
    request<{ subscription: Subscription; invoice: Invoice }>('/api/subscriptions/checkout', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  verifyPaymentWebhook: (body: {
    invoiceId: number;
    gateway: 'zaincash' | 'qicard' | 'manual_verified';
    gatewayTxRef: string;
  }) =>
    request<{ payment: Payment; invoice: Invoice }>('/api/payments/verify-webhook', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  evaluateGeofence: (body: {
    lat: number;
    lng: number;
    platform: 'android' | 'ios';
    jitterMeters: number;
    simulatedDay?: number;
    simulatedTime?: string;
    simulatedDate?: string;
    ignoreCooldown?: boolean;
    dispatch?: boolean;
  }) =>
    request<{ evaluation: GeofenceEvaluationResult; dispatchedEvent: NotificationEvent | null }>(
      '/api/geofence/evaluate',
      { method: 'POST', body: JSON.stringify(body) }
    ),

  savePreferences: (body: Partial<UserPrivacyPreferences>) =>
    request<{ prefs: UserPrivacyPreferences }>('/api/user/preferences', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  deleteUserData: () =>
    request<{ prefs: UserPrivacyPreferences; deleted: boolean }>('/api/user/delete-data', {
      method: 'POST',
    }),

  listWalletTransactions: (merchantId?: number) =>
    request<{ transactions: WalletTransaction[]; balanceIqd: number }>(
      merchantId ? `/api/merchant/wallet?merchantId=${merchantId}` : '/api/merchant/wallet'
    ),

  requestWalletTopup: (body: {
    merchantId: number;
    merchantNameAr: string;
    gateway: Exclude<WalletGateway, 'wallet_debit'>;
    amountIqd: number;
    referenceCode: string;
    note?: string;
    autoApproveSandbox?: boolean;
  }) =>
    request<{ transaction: WalletTransaction; balanceIqd: number }>('/api/merchant/wallet/topup', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  payInvoiceWithWallet: (body: { invoiceId: number; merchantId: number }) =>
    request<{ transaction: WalletTransaction; invoice: Invoice; payment: Payment; balanceIqd: number }>(
      '/api/merchant/wallet/pay-invoice',
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),

  reviewWalletTopup: (id: number, body: { status: 'approved' | 'rejected'; note?: string }) =>
    request<{ transaction: WalletTransaction }>(`/api/admin/wallet/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  createComplaint: (body: {
    campaignId: number;
    reasonCategory: string;
    details: string;
    priority?: TicketPriority;
    reporterName?: string;
  }) =>
    request<{ complaint: Complaint }>('/api/complaints', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateComplaint: (
    id: number,
    body: {
      status: Complaint['status'];
      resolutionNote?: string;
      adminReply?: string;
      priority?: TicketPriority;
    }
  ) =>
    request<{ complaint: Complaint }>(`/api/complaints/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  updateSettings: (body: Partial<SystemSettings>) =>
    request<{ settings: SystemSettings }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  getExportFiles: () => request<{ files: ExportFileItem[] }>('/api/exports/files'),
};
