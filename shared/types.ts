export type UserRole = 'user' | 'merchant' | 'cashier' | 'moderator' | 'finance_admin' | 'super_admin';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'suspended';
export type CampaignStatus = 'draft' | 'pending_review' | 'active' | 'paused' | 'rejected' | 'ended';
export type InvoiceStatus = 'pending' | 'paid' | 'overdue' | 'void';
export type PaymentGateway = 'zaincash' | 'qicard' | 'manual_verified';
export type WalletGateway = 'zaincash' | 'asiahawala' | 'qicard' | 'bank_transfer' | 'wallet_debit';
export type WalletTransactionType = 'topup' | 'invoice_payment' | 'refund';
export type WalletTransactionStatus = 'pending' | 'approved' | 'rejected';
export type TicketPriority = 'low' | 'normal' | 'high' | 'urgent';
export type PaymentStatus = 'pending' | 'verified' | 'failed' | 'refunded';
export type ComplaintStatus = 'open' | 'investigating' | 'resolved' | 'dismissed';

export interface Governorate {
  id: number;
  nameAr: string;
  nameEn: string;
  code: string;
  isActive: boolean;
}

export interface City {
  id: number;
  governorateId: number;
  nameAr: string;
  nameEn: string;
  centerLat: number;
  centerLng: number;
  defaultZoom: number;
  isActive: boolean;
}

export interface StoreCategory {
  id: number;
  nameAr: string;
  nameEn: string;
  slug: string;
  isActive: boolean;
  sortOrder: number;
}

export interface SubscriptionPlan {
  id: number;
  code: string;
  nameAr: string;
  nameEn: string;
  priceIqd: number;
  currency: 'IQD' | 'USD';
  billingCycleDays: number;
  maxActiveCampaigns: number;
  maxRadiusMeters: number;
  maxBranches: number;
  priorityWeight: number;
  schedulingEnabled: boolean;
  detailedReports: boolean;
  oneTimeOnly?: boolean;
  isActive: boolean;
}

export interface Coupon {
  id: number;
  code: string;
  discountPercent: number;
  maxUses: number;
  usedCount: number;
  expiresAt: string;
  isActive: boolean;
}

export interface UserRecord {
  id: number;
  fullName: string;
  email: string;
  phone?: string;
  role: UserRole;
  passwordHash: string;
  merchantId?: number;
  mfaEnabled?: boolean;
  permissions?: string[];
  isActive: boolean;
  createdAt: string;
}

export interface SafeUser {
  id: number;
  fullName: string;
  email: string;
  phone?: string;
  role: UserRole;
  merchantId?: number;
  mfaEnabled?: boolean;
  permissions?: string[];
  isActive: boolean;
  createdAt: string;
}

export interface UserPrivacyPreferences {
  userId: number;
  locationConsentGranted: boolean;
  backgroundAllowed: boolean;
  nearbyAdsEnabled: boolean;
  pushEnabled: boolean;
  soundEnabled: boolean;
  respectDnd: boolean;
  dailyCap: number;
  quietStart: string; // HH:MM
  quietEnd: string; // HH:MM
  allowedCategoryIds: number[];
  savedCampaignIds: number[];
  updatedAt: string;
}

export interface Store {
  id: number;
  merchantId: number;
  categoryId: number;
  cityId: number;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  phone: string;
  addressAr: string;
  landmarkAr: string;
  lat: number;
  lng: number;
  imageUrl: string;
  approvalStatus: ApprovalStatus;
  rejectionReason?: string;
  isActive: boolean;
  createdAt: string;
}

export interface CampaignSchedule {
  daysOfWeek: number[]; // 0=Sun..6=Sat
  startTime: string; // HH:MM
  endTime: string; // HH:MM
}

export interface Campaign {
  id: number;
  storeId: number;
  merchantId: number;
  nameAr: string;
  titleAr: string;
  headlineAr: string;
  detailsAr: string;
  discountText: string;
  promoCode: string;
  bannerUrl?: string;
  radiusMeters: number;
  hysteresisMeters: number;
  dwellSeconds: number;
  budgetIqd: number;
  priorityScore: number;
  cooldownMinutes: number;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  schedule: CampaignSchedule;
  status: CampaignStatus;
  rejectionReason?: string;
  maxRedemptions?: number;
  audienceMode?: 'all' | 'returning_customers';
  minPurchases?: number;
  minPurchasesWindowDays?: number;
  stats: {
    notificationsSent: number;
    adOpens: number;
    saves: number;
    directionsClicks: number;
    promoCopies: number;
    redemptions?: number;
  };
  createdAt: string;
}

export interface Subscription {
  id: number;
  merchantId: number;
  planId: number;
  status: 'trial' | 'active' | 'past_due' | 'expired' | 'cancelled';
  startsAt: string;
  endsAt: string;
  autoRenew: boolean;
  couponCode?: string;
  discountIqd: number;
}

export interface Invoice {
  id: number;
  invoiceNumber: string;
  merchantId: number;
  merchantNameAr: string;
  planId: number;
  planNameAr: string;
  subtotalIqd: number;
  discountIqd: number;
  totalIqd: number;
  currency: 'IQD' | 'USD';
  status: InvoiceStatus;
  dueDate: string;
  paidAt?: string;
  createdAt: string;
}

export interface Payment {
  id: number;
  invoiceId: number;
  merchantId: number;
  gateway: PaymentGateway;
  gatewayTxRef: string;
  amountIqd: number;
  currency: 'IQD' | 'USD';
  status: PaymentStatus;
  verifiedAt?: string;
  createdAt: string;
}

export interface NotificationEvent {
  id: number;
  userId: number;
  campaignId: number;
  storeId: number;
  storeNameAr: string;
  distanceMeters: number;
  channel: 'fcm' | 'apns' | 'in_app';
  deliveryStatus: 'queued' | 'sent' | 'delivered' | 'opened' | 'suppressed' | 'failed';
  suppressionReason?: string;
  createdAt: string;
}

export interface PromoRedemption {
  id: number;
  campaignId: number;
  storeId: number;
  storeNameAr: string;
  campaignNameAr: string;
  promoCode: string;
  token: string;
  discountText: string;
  discountAmountIqd?: number;
  customerRef?: string;
  note?: string;
  redeemedAt: string;
}

export interface StoreBranch {
  id: number;
  storeId: number;
  nameAr: string;
  addressAr: string;
  phone: string;
  lat: number;
  lng: number;
  isActive: boolean;
  createdAt: string;
}

export interface StoreReview {
  id: number;
  storeId: number;
  reviewerName: string;
  rating: number;
  comment: string;
  promoCode?: string;
  redemptionId?: number;
  verifiedRedemption: boolean;
  isHidden: boolean;
  createdAt: string;
}

export interface LoyaltyCard {
  id: number;
  storeId: number;
  customerRef: string;
  stamps: number;
  targetStamps: number;
  rewardsClaimed: number;
  updatedAt: string;
}

export interface WalletTransaction {
  id: number;
  merchantId: number;
  merchantNameAr: string;
  type: WalletTransactionType;
  gateway: WalletGateway;
  amountIqd: number;
  referenceCode: string;
  note?: string;
  invoiceId?: number;
  status: WalletTransactionStatus;
  reviewedBy?: string;
  reviewedAt?: string;
  createdAt: string;
}

export interface Complaint {
  id: number;
  reporterName: string;
  campaignId: number;
  storeNameAr: string;
  reasonCategory: string;
  details: string;
  priority?: TicketPriority;
  status: ComplaintStatus;
  resolutionNote?: string;
  adminReply?: string;
  repliedBy?: string;
  repliedAt?: string;
  updatedAt?: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: number;
  actorEmail: string;
  actorRole: string;
  actionType: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: string;
}

export interface SystemSettings {
  defaultCurrency: 'IQD' | 'USD';
  pilotCityId: number;
  defaultUserDailyCap: number;
  defaultCooldownMinutes: number;
  minIosRecommendedRadius: number;
  defaultHysteresisMeters: number;
  retainRawLocationLogs: boolean;
  operatingExpensesMonthlyIqd: number;
}

export interface GeofenceTraceItem {
  campaignId: number;
  storeId: number;
  storeNameAr: string;
  categoryId: number;
  distanceMeters: number;
  radiusMeters: number;
  effectiveRadiusMeters: number;
  hysteresisMeters: number;
  priorityScore: number;
  outcome: 'triggered' | 'suppressed' | 'outside';
  reason: string;
  checks: {
    activeAndApproved: boolean;
    withinSchedule: boolean;
    userConsentAndCategory: boolean;
    withinEffectiveRadius: boolean;
    withinCooldownAndCap: boolean;
  };
}

export interface GeofenceEvaluationResult {
  evaluatedAt: string;
  platform: 'android' | 'ios';
  platformLimit: number;
  userLat: number;
  userLng: number;
  jitterAppliedMeters: number;
  registeredCount: number;
  droppedByOsLimitCount: number;
  winner: (GeofenceTraceItem & { headlineAr: string; titleAr: string; discountText: string; promoCode: string; endDate: string; imageUrl: string }) | null;
  traces: GeofenceTraceItem[];
  warnings: string[];
}

export interface PushSubscriptionRecord {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  customerId?: string;
  createdAt: string;
}

export interface DevDatabaseState {
  meta: {
    schemaVersion: number;
    driver: 'local' | 'mysql' | 'postgres';
    adminClaimed: boolean;
    lastUpdatedAt: string;
  };
  governorates: Governorate[];
  cities: City[];
  categories: StoreCategory[];
  plans: SubscriptionPlan[];
  coupons: Coupon[];
  users: UserRecord[];
  privacyPrefs: UserPrivacyPreferences[];
  stores: Store[];
  campaigns: Campaign[];
  subscriptions: Subscription[];
  invoices: Invoice[];
  payments: Payment[];
  notificationEvents: NotificationEvent[];
  promoRedemptions?: PromoRedemption[];
  branches?: StoreBranch[];
  reviews?: StoreReview[];
  loyaltyCards?: LoyaltyCard[];
  walletTransactions?: WalletTransaction[];
  complaints: Complaint[];
  auditLogs: AuditLogEntry[];
  settings: SystemSettings;
  vapidKeys?: { publicKey: string; privateKey: string };
  pushSubscriptions?: PushSubscriptionRecord[];
  nextIds: Record<string, number>;
}
