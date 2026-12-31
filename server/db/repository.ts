import type {
  AuditLogEntry,
  Campaign,
  City,
  Complaint,
  Coupon,
  Governorate,
  Invoice,
  LoyaltyCard,
  NotificationEvent,
  Payment,
  PromoRedemption,
  PushSubscriptionRecord,
  Store,
  StoreBranch,
  StoreCategory,
  StoreReview,
  Subscription,
  SubscriptionPlan,
  SystemSettings,
  UserPrivacyPreferences,
  UserRecord,
  WalletTransaction,
} from '../../shared/types.ts';

/**
 * Database Abstraction Layer (DAL) Interface
 * Separates all Nearby Ads business logic from the underlying storage engine.
 * Swap drivers via DB_DRIVER=local | mysql | postgres without changing routes or UI.
 */
export interface DatabaseRepository {
  readonly driverName: 'local' | 'mysql' | 'postgres';
  init?(): Promise<void>;
  saveUpload?(fileName: string, mime: string, data: Buffer): Promise<void>;
  getUpload?(fileName: string): Promise<{ mime: string; data: Buffer } | null>;

  // Meta & Admin bootstrap
  isAdminClaimed(): Promise<boolean>;
  markAdminClaimed(): Promise<void>;

  // Reference Geography & Categories
  listGovernorates(): Promise<Governorate[]>;
  updateGovernorate(id: number, patch: Partial<Governorate>): Promise<Governorate | null>;
  listCities(): Promise<City[]>;
  createCity(data: Omit<City, 'id'>): Promise<City>;
  updateCity(id: number, patch: Partial<City>): Promise<City | null>;
  listCategories(): Promise<StoreCategory[]>;
  createCategory(data: Omit<StoreCategory, 'id'>): Promise<StoreCategory>;
  updateCategory(id: number, patch: Partial<StoreCategory>): Promise<StoreCategory | null>;

  // Plans & Coupons
  listPlans(): Promise<SubscriptionPlan[]>;
  createPlan(data: Omit<SubscriptionPlan, 'id'>): Promise<SubscriptionPlan>;
  updatePlan(id: number, patch: Partial<SubscriptionPlan>): Promise<SubscriptionPlan | null>;
  deletePlan(id: number): Promise<boolean>;
  listCoupons(): Promise<Coupon[]>;
  createCoupon(data: Omit<Coupon, 'id' | 'usedCount'>): Promise<Coupon>;
  updateCoupon(id: number, patch: Partial<Coupon>): Promise<Coupon | null>;
  deleteCoupon(id: number): Promise<boolean>;

  // Users & Privacy
  listUsers(): Promise<UserRecord[]>;
  findUserByEmail(email: string): Promise<UserRecord | null>;
  findUserById(id: number): Promise<UserRecord | null>;
  createUser(data: Omit<UserRecord, 'id' | 'createdAt'>): Promise<UserRecord>;
  updateUser(id: number, patch: Partial<UserRecord>): Promise<UserRecord | null>;
  deleteUser(id: number): Promise<boolean>;
  getPrivacyPrefs(userId: number): Promise<UserPrivacyPreferences>;
  savePrivacyPrefs(userId: number, patch: Partial<UserPrivacyPreferences>): Promise<UserPrivacyPreferences>;

  // Stores
  listStores(): Promise<Store[]>;
  findStoreById(id: number): Promise<Store | null>;
  createStore(data: Omit<Store, 'id' | 'createdAt'>): Promise<Store>;
  updateStore(id: number, patch: Partial<Store>): Promise<Store | null>;
  deleteStore(id: number): Promise<boolean>;

  // Campaigns
  listCampaigns(): Promise<Campaign[]>;
  findCampaignById(id: number): Promise<Campaign | null>;
  createCampaign(data: Omit<Campaign, 'id' | 'createdAt' | 'stats'>): Promise<Campaign>;
  updateCampaign(id: number, patch: Partial<Campaign>): Promise<Campaign | null>;
  deleteCampaign(id: number): Promise<boolean>;
  incrementCampaignStat(
    id: number,
    stat: keyof Campaign['stats']
  ): Promise<Campaign | null>;

  // Subscriptions, Invoices & Payments
  listSubscriptions(): Promise<Subscription[]>;
  createSubscription(data: Omit<Subscription, 'id'>): Promise<Subscription>;
  updateSubscription(id: number, patch: Partial<Subscription>): Promise<Subscription | null>;
  listInvoices(): Promise<Invoice[]>;
  findInvoiceById(id: number): Promise<Invoice | null>;
  createInvoice(data: Omit<Invoice, 'id' | 'createdAt'>): Promise<Invoice>;
  updateInvoice(id: number, patch: Partial<Invoice>): Promise<Invoice | null>;
  listPayments(): Promise<Payment[]>;
  createPayment(data: Omit<Payment, 'id' | 'createdAt'>): Promise<Payment>;

  // Notification Events
  listNotificationEvents(limit?: number): Promise<NotificationEvent[]>;
  createNotificationEvent(data: Omit<NotificationEvent, 'id' | 'createdAt'>): Promise<NotificationEvent>;

  // QR Promo Redemptions
  listPromoRedemptions(storeId?: number): Promise<PromoRedemption[]>;
  createPromoRedemption(data: Omit<PromoRedemption, 'id' | 'redeemedAt'>): Promise<PromoRedemption>;

  // Store Branches
  listBranches(storeId?: number): Promise<StoreBranch[]>;
  findBranchById(id: number): Promise<StoreBranch | null>;
  createBranch(data: Omit<StoreBranch, 'id' | 'createdAt'>): Promise<StoreBranch>;
  updateBranch(id: number, patch: Partial<StoreBranch>): Promise<StoreBranch | null>;
  deleteBranch(id: number): Promise<boolean>;

  // Store Reviews & Loyalty Stamp Cards
  listReviews(storeId?: number): Promise<StoreReview[]>;
  findReviewById(id: number): Promise<StoreReview | null>;
  createReview(data: Omit<StoreReview, 'id' | 'createdAt'>): Promise<StoreReview>;
  updateReview(id: number, patch: Partial<StoreReview>): Promise<StoreReview | null>;
  deleteReview(id: number): Promise<boolean>;
  listLoyaltyCards(storeId?: number): Promise<LoyaltyCard[]>;
  upsertLoyaltyStamp(storeId: number, customerRef: string, delta?: number, targetStamps?: number): Promise<LoyaltyCard>;
  claimLoyaltyReward(storeId: number, customerRef: string): Promise<LoyaltyCard | null>;

  // Wallet Transactions (Iraqi Local Payments)
  listWalletTransactions(merchantId?: number): Promise<WalletTransaction[]>;
  findWalletTransactionById(id: number): Promise<WalletTransaction | null>;
  createWalletTransaction(data: Omit<WalletTransaction, 'id' | 'createdAt'>): Promise<WalletTransaction>;
  updateWalletTransaction(id: number, patch: Partial<WalletTransaction>): Promise<WalletTransaction | null>;
  getMerchantWalletBalance(merchantId: number): Promise<number>;

  // Complaints
  listComplaints(): Promise<Complaint[]>;
  createComplaint(data: Omit<Complaint, 'id' | 'createdAt'>): Promise<Complaint>;
  updateComplaint(id: number, patch: Partial<Complaint>): Promise<Complaint | null>;

  // Audit Logs & Settings
  listAuditLogs(limit?: number): Promise<AuditLogEntry[]>;
  appendAuditLog(data: Omit<AuditLogEntry, 'id' | 'createdAt'>): Promise<AuditLogEntry>;
  getSettings(): Promise<SystemSettings>;
  updateSettings(patch: Partial<SystemSettings>): Promise<SystemSettings>;

  // Web Push (VAPID + Subscriptions)
  getVapidKeys(): Promise<{ publicKey: string; privateKey: string } | null>;
  saveVapidKeys(keys: { publicKey: string; privateKey: string }): Promise<void>;
  listPushSubscriptions(): Promise<PushSubscriptionRecord[]>;
  savePushSubscription(sub: Omit<PushSubscriptionRecord, 'createdAt'>): Promise<void>;
  removePushSubscription(endpoint: string): Promise<void>;
}
