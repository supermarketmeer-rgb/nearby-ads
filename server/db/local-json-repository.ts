import fs from 'node:fs';
import path from 'node:path';
import type {
  AuditLogEntry,
  Campaign,
  City,
  Complaint,
  Coupon,
  DevDatabaseState,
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
import type { DatabaseRepository } from './repository.ts';
import { buildInitialSeedState } from './seed-data.ts';

/**
 * Temporary Development Repository (Atomic File-Backed JSON Store)
 * Keeps all persistence strictly inside the backend with zero cloud dependencies.
 */
export class LocalJsonRepository implements DatabaseRepository {
  readonly driverName: 'local' | 'mysql' | 'postgres' = 'local';
  protected readonly filePath: string;
  protected state: DevDatabaseState;

  constructor(filePath: string, skipInitialPersist = false) {
    this.filePath = path.resolve(filePath);
    this.state = this.loadOrSeed(skipInitialPersist);
  }

  private loadOrSeed(skipInitialPersist = false): DevDatabaseState {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (fs.existsSync(this.filePath)) {
      try {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as DevDatabaseState;
        if (parsed && Array.isArray(parsed.stores) && Array.isArray(parsed.campaigns)) {
          if (!Array.isArray(parsed.promoRedemptions)) {
            parsed.promoRedemptions = [];
          }
          if (!parsed.nextIds) {
            parsed.nextIds = {};
          }
          if (typeof parsed.nextIds.promoRedemptions !== 'number') {
            parsed.nextIds.promoRedemptions = parsed.promoRedemptions.length + 1;
          }
          if (!Array.isArray(parsed.branches)) {
            parsed.branches = [];
          }
          if (typeof parsed.nextIds.branches !== 'number') {
            parsed.nextIds.branches = parsed.branches.length + 1;
          }
          if (!Array.isArray(parsed.reviews)) {
            parsed.reviews = [];
          }
          if (typeof parsed.nextIds.reviews !== 'number') {
            parsed.nextIds.reviews = parsed.reviews.length + 1;
          }
          if (!Array.isArray(parsed.loyaltyCards)) {
            parsed.loyaltyCards = [];
          }
          if (typeof parsed.nextIds.loyaltyCards !== 'number') {
            parsed.nextIds.loyaltyCards = parsed.loyaltyCards.length + 1;
          }
          if (!Array.isArray(parsed.walletTransactions)) {
            parsed.walletTransactions = [];
          }
          if (typeof parsed.nextIds.walletTransactions !== 'number') {
            parsed.nextIds.walletTransactions = parsed.walletTransactions.length + 1;
          }
          return parsed;
        }
      } catch (err) {
        console.warn('Could not read local dev DB, recreating from seed:', err);
      }
    }
    const seed = buildInitialSeedState();
    if (!skipInitialPersist) {
      this.persist(seed);
    }
    return seed;
  }

  protected persist(nextState: DevDatabaseState = this.state): void {
    nextState.meta.lastUpdatedAt = new Date().toISOString();
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(nextState, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  private nextId(bucket: string): number {
    const current = this.state.nextIds[bucket] ?? 1;
    this.state.nextIds[bucket] = current + 1;
    return current;
  }

  async isAdminClaimed(): Promise<boolean> {
    return this.state.meta.adminClaimed;
  }

  async markAdminClaimed(): Promise<void> {
    this.state.meta.adminClaimed = true;
    this.persist();
  }

  async listGovernorates(): Promise<Governorate[]> {
    return [...this.state.governorates];
  }

  async updateGovernorate(id: number, patch: Partial<Governorate>): Promise<Governorate | null> {
    const item = this.state.governorates.find((g) => g.id === id);
    if (!item) return null;
    Object.assign(item, patch, { id });
    this.persist();
    return { ...item };
  }

  async listCities(): Promise<City[]> {
    return [...this.state.cities];
  }

  async createCity(data: Omit<City, 'id'>): Promise<City> {
    const created: City = { ...data, id: this.nextId('cities') };
    this.state.cities.push(created);
    this.persist();
    return { ...created };
  }

  async updateCity(id: number, patch: Partial<City>): Promise<City | null> {
    const item = this.state.cities.find((c) => c.id === id);
    if (!item) return null;
    Object.assign(item, patch, { id });
    this.persist();
    return { ...item };
  }

  async listCategories(): Promise<StoreCategory[]> {
    return [...this.state.categories].sort((a, b) => a.sortOrder - b.sortOrder);
  }

  async createCategory(data: Omit<StoreCategory, 'id'>): Promise<StoreCategory> {
    const created: StoreCategory = { ...data, id: this.nextId('categories') };
    this.state.categories.push(created);
    this.persist();
    return { ...created };
  }

  async updateCategory(id: number, patch: Partial<StoreCategory>): Promise<StoreCategory | null> {
    const item = this.state.categories.find((c) => c.id === id);
    if (!item) return null;
    Object.assign(item, patch, { id });
    this.persist();
    return { ...item };
  }

  async listPlans(): Promise<SubscriptionPlan[]> {
    return [...this.state.plans];
  }

  async createPlan(data: Omit<SubscriptionPlan, 'id'>): Promise<SubscriptionPlan> {
    const nextId = Math.max(1, ...this.state.plans.map((p) => p.id + 1));
    const created: SubscriptionPlan = { ...data, id: nextId };
    this.state.plans.push(created);
    this.persist();
    return { ...created };
  }

  async updatePlan(id: number, patch: Partial<SubscriptionPlan>): Promise<SubscriptionPlan | null> {
    const item = this.state.plans.find((p) => p.id === id);
    if (!item) return null;
    Object.assign(item, patch, { id });
    this.persist();
    return { ...item };
  }

  async deletePlan(id: number): Promise<boolean> {
    const idx = this.state.plans.findIndex((p) => p.id === id);
    if (idx === -1) return false;
    this.state.plans.splice(idx, 1);
    this.persist();
    return true;
  }

  async listCoupons(): Promise<Coupon[]> {
    return [...this.state.coupons];
  }

  async createCoupon(data: Omit<Coupon, 'id' | 'usedCount'>): Promise<Coupon> {
    const created: Coupon = { ...data, id: this.nextId('coupons'), usedCount: 0 };
    this.state.coupons.push(created);
    this.persist();
    return { ...created };
  }

  async updateCoupon(id: number, patch: Partial<Coupon>): Promise<Coupon | null> {
    const item = this.state.coupons.find((c) => c.id === id);
    if (!item) return null;
    Object.assign(item, patch, { id });
    this.persist();
    return { ...item };
  }

  async deleteCoupon(id: number): Promise<boolean> {
    const before = this.state.coupons.length;
    this.state.coupons = this.state.coupons.filter((c) => c.id !== id);
    const changed = this.state.coupons.length < before;
    if (changed) this.persist();
    return changed;
  }

  async listUsers(): Promise<UserRecord[]> {
    return [...this.state.users];
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const normalized = email.trim().toLowerCase();
    const user = this.state.users.find((u) => u.email.toLowerCase() === normalized);
    return user ? { ...user } : null;
  }

  async findUserById(id: number): Promise<UserRecord | null> {
    const user = this.state.users.find((u) => u.id === id);
    return user ? { ...user } : null;
  }

  async createUser(data: Omit<UserRecord, 'id' | 'createdAt'>): Promise<UserRecord> {
    const created: UserRecord = {
      ...data,
      id: this.nextId('users'),
      createdAt: new Date().toISOString(),
    };
    this.state.users.push(created);
    this.persist();
    return { ...created };
  }

  async updateUser(id: number, patch: Partial<UserRecord>): Promise<UserRecord | null> {
    const item = this.state.users.find((u) => u.id === id);
    if (!item) return null;
    Object.assign(item, patch, { id });
    this.persist();
    return { ...item };
  }

  async deleteUser(id: number): Promise<boolean> {
    const before = this.state.users.length;
    this.state.users = this.state.users.filter((u) => u.id !== id);
    const changed = this.state.users.length < before;
    if (changed) this.persist();
    return changed;
  }

  async getPrivacyPrefs(userId: number): Promise<UserPrivacyPreferences> {
    const found = this.state.privacyPrefs.find((p) => p.userId === userId);
    if (found) return { ...found, allowedCategoryIds: [...found.allowedCategoryIds], savedCampaignIds: [...found.savedCampaignIds] };
    const defaultPref: UserPrivacyPreferences = {
      userId,
      locationConsentGranted: true,
      backgroundAllowed: true,
      nearbyAdsEnabled: true,
      pushEnabled: true,
      soundEnabled: true,
      respectDnd: true,
      dailyCap: this.state.settings.defaultUserDailyCap,
      quietStart: '23:30',
      quietEnd: '07:30',
      allowedCategoryIds: this.state.categories.map((c) => c.id),
      savedCampaignIds: [],
      updatedAt: new Date().toISOString(),
    };
    this.state.privacyPrefs.push(defaultPref);
    this.persist();
    return { ...defaultPref };
  }

  async savePrivacyPrefs(
    userId: number,
    patch: Partial<UserPrivacyPreferences>
  ): Promise<UserPrivacyPreferences> {
    const existing = await this.getPrivacyPrefs(userId);
    const idx = this.state.privacyPrefs.findIndex((p) => p.userId === userId);
    const updated: UserPrivacyPreferences = {
      ...existing,
      ...patch,
      userId,
      updatedAt: new Date().toISOString(),
    };
    this.state.privacyPrefs[idx] = updated;
    this.persist();
    return { ...updated };
  }

  async listStores(): Promise<Store[]> {
    return [...this.state.stores].sort((a, b) => b.id - a.id);
  }

  async findStoreById(id: number): Promise<Store | null> {
    const found = this.state.stores.find((s) => s.id === id);
    return found ? { ...found } : null;
  }

  async createStore(data: Omit<Store, 'id' | 'createdAt'>): Promise<Store> {
    const created: Store = {
      ...data,
      id: this.nextId('stores'),
      createdAt: new Date().toISOString(),
    };
    this.state.stores.push(created);
    this.persist();
    return { ...created };
  }

  async updateStore(id: number, patch: Partial<Store>): Promise<Store | null> {
    const item = this.state.stores.find((s) => s.id === id);
    if (!item) return null;
    Object.assign(item, patch, { id });
    this.persist();
    return { ...item };
  }

  async deleteStore(id: number): Promise<boolean> {
    const before = this.state.stores.length;
    this.state.stores = this.state.stores.filter((s) => s.id !== id);
    this.state.campaigns = this.state.campaigns.filter((c) => c.storeId !== id);
    const changed = this.state.stores.length < before;
    if (changed) this.persist();
    return changed;
  }

  async listCampaigns(): Promise<Campaign[]> {
    return [...this.state.campaigns].sort((a, b) => b.id - a.id);
  }

  async findCampaignById(id: number): Promise<Campaign | null> {
    const found = this.state.campaigns.find((c) => c.id === id);
    return found ? { ...found } : null;
  }

  async createCampaign(data: Omit<Campaign, 'id' | 'createdAt' | 'stats'>): Promise<Campaign> {
    const created: Campaign = {
      ...data,
      id: this.nextId('campaigns'),
      stats: {
        notificationsSent: 0,
        adOpens: 0,
        saves: 0,
        directionsClicks: 0,
        promoCopies: 0,
        redemptions: 0,
      },
      createdAt: new Date().toISOString(),
    };
    this.state.campaigns.push(created);
    this.persist();
    return { ...created };
  }

  async updateCampaign(id: number, patch: Partial<Campaign>): Promise<Campaign | null> {
    const item = this.state.campaigns.find((c) => c.id === id);
    if (!item) return null;
    Object.assign(item, patch, { id });
    this.persist();
    return { ...item };
  }

  async deleteCampaign(id: number): Promise<boolean> {
    const before = this.state.campaigns.length;
    this.state.campaigns = this.state.campaigns.filter((c) => c.id !== id);
    const changed = this.state.campaigns.length < before;
    if (changed) this.persist();
    return changed;
  }

  async incrementCampaignStat(
    id: number,
    stat: keyof Campaign['stats']
  ): Promise<Campaign | null> {
    const item = this.state.campaigns.find((c) => c.id === id);
    if (!item) return null;
    item.stats[stat] = (item.stats[stat] ?? 0) + 1;
    this.persist();
    return { ...item };
  }

  async listSubscriptions(): Promise<Subscription[]> {
    return [...this.state.subscriptions];
  }

  async createSubscription(data: Omit<Subscription, 'id'>): Promise<Subscription> {
    const created: Subscription = { ...data, id: this.nextId('subscriptions') };
    this.state.subscriptions.push(created);
    this.persist();
    return { ...created };
  }

  async updateSubscription(id: number, patch: Partial<Subscription>): Promise<Subscription | null> {
    const item = this.state.subscriptions.find((s) => s.id === id);
    if (!item) return null;
    Object.assign(item, patch, { id });
    this.persist();
    return { ...item };
  }

  async listInvoices(): Promise<Invoice[]> {
    return [...this.state.invoices].sort((a, b) => b.id - a.id);
  }

  async findInvoiceById(id: number): Promise<Invoice | null> {
    const found = this.state.invoices.find((i) => i.id === id);
    return found ? { ...found } : null;
  }

  async createInvoice(data: Omit<Invoice, 'id' | 'createdAt'>): Promise<Invoice> {
    const created: Invoice = {
      ...data,
      id: this.nextId('invoices'),
      createdAt: new Date().toISOString(),
    };
    this.state.invoices.push(created);
    this.persist();
    return { ...created };
  }

  async updateInvoice(id: number, patch: Partial<Invoice>): Promise<Invoice | null> {
    const item = this.state.invoices.find((i) => i.id === id);
    if (!item) return null;
    Object.assign(item, patch, { id });
    this.persist();
    return { ...item };
  }

  async listPayments(): Promise<Payment[]> {
    return [...this.state.payments].sort((a, b) => b.id - a.id);
  }

  async createPayment(data: Omit<Payment, 'id' | 'createdAt'>): Promise<Payment> {
    const created: Payment = {
      ...data,
      id: this.nextId('payments'),
      createdAt: new Date().toISOString(),
    };
    this.state.payments.push(created);
    this.persist();
    return { ...created };
  }

  async listNotificationEvents(limit = 50): Promise<NotificationEvent[]> {
    return [...this.state.notificationEvents]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }

  async createNotificationEvent(
    data: Omit<NotificationEvent, 'id' | 'createdAt'>
  ): Promise<NotificationEvent> {
    const created: NotificationEvent = {
      ...data,
      id: this.nextId('notificationEvents'),
      createdAt: new Date().toISOString(),
    };
    this.state.notificationEvents.unshift(created);
    // Keep dev event log compact (data minimization)
    if (this.state.notificationEvents.length > 300) {
      this.state.notificationEvents = this.state.notificationEvents.slice(0, 300);
    }
    this.persist();
    return { ...created };
  }

  async listPromoRedemptions(storeId?: number): Promise<PromoRedemption[]> {
    const items = this.state.promoRedemptions ?? [];
    const filtered = typeof storeId === 'number' ? items.filter((r) => r.storeId === storeId) : items;
    return [...filtered].sort((a, b) => b.redeemedAt.localeCompare(a.redeemedAt));
  }

  async createPromoRedemption(
    data: Omit<PromoRedemption, 'id' | 'redeemedAt'>
  ): Promise<PromoRedemption> {
    if (!Array.isArray(this.state.promoRedemptions)) {
      this.state.promoRedemptions = [];
    }
    const created: PromoRedemption = {
      ...data,
      id: this.nextId('promoRedemptions'),
      redeemedAt: new Date().toISOString(),
    };
    this.state.promoRedemptions.unshift(created);
    this.persist();
    return { ...created };
  }

  async listBranches(storeId?: number): Promise<StoreBranch[]> {
    const items = this.state.branches ?? [];
    const filtered = typeof storeId === 'number' ? items.filter((b) => b.storeId === storeId) : items;
    return [...filtered].sort((a, b) => b.id - a.id);
  }

  async findBranchById(id: number): Promise<StoreBranch | null> {
    const found = (this.state.branches ?? []).find((b) => b.id === id);
    return found ? { ...found } : null;
  }

  async createBranch(data: Omit<StoreBranch, 'id' | 'createdAt'>): Promise<StoreBranch> {
    if (!Array.isArray(this.state.branches)) {
      this.state.branches = [];
    }
    const created: StoreBranch = {
      ...data,
      id: this.nextId('branches'),
      createdAt: new Date().toISOString(),
    };
    this.state.branches.push(created);
    this.persist();
    return { ...created };
  }

  async updateBranch(id: number, patch: Partial<StoreBranch>): Promise<StoreBranch | null> {
    const item = (this.state.branches ?? []).find((b) => b.id === id);
    if (!item) return null;
    Object.assign(item, patch, { id });
    this.persist();
    return { ...item };
  }

  async deleteBranch(id: number): Promise<boolean> {
    if (!Array.isArray(this.state.branches)) return false;
    const before = this.state.branches.length;
    this.state.branches = this.state.branches.filter((b) => b.id !== id);
    const changed = this.state.branches.length < before;
    if (changed) this.persist();
    return changed;
  }

  async listReviews(storeId?: number): Promise<StoreReview[]> {
    const items = this.state.reviews ?? [];
    const filtered = typeof storeId === 'number' ? items.filter((r) => r.storeId === storeId) : items;
    return [...filtered].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async findReviewById(id: number): Promise<StoreReview | null> {
    const found = (this.state.reviews ?? []).find((r) => r.id === id);
    return found ? { ...found } : null;
  }

  async createReview(data: Omit<StoreReview, 'id' | 'createdAt'>): Promise<StoreReview> {
    if (!Array.isArray(this.state.reviews)) {
      this.state.reviews = [];
    }
    const created: StoreReview = {
      ...data,
      id: this.nextId('reviews'),
      createdAt: new Date().toISOString(),
    };
    this.state.reviews.unshift(created);
    this.persist();
    return { ...created };
  }

  async updateReview(id: number, patch: Partial<StoreReview>): Promise<StoreReview | null> {
    const item = (this.state.reviews ?? []).find((r) => r.id === id);
    if (!item) return null;
    Object.assign(item, patch, { id });
    this.persist();
    return { ...item };
  }

  async deleteReview(id: number): Promise<boolean> {
    if (!Array.isArray(this.state.reviews)) return false;
    const before = this.state.reviews.length;
    this.state.reviews = this.state.reviews.filter((r) => r.id !== id);
    const changed = this.state.reviews.length < before;
    if (changed) this.persist();
    return changed;
  }

  async listLoyaltyCards(storeId?: number): Promise<LoyaltyCard[]> {
    const items = this.state.loyaltyCards ?? [];
    const filtered = typeof storeId === 'number' ? items.filter((c) => c.storeId === storeId) : items;
    return [...filtered].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async upsertLoyaltyStamp(
    storeId: number,
    customerRef: string,
    delta = 1,
    targetStamps = 5
  ): Promise<LoyaltyCard> {
    if (!Array.isArray(this.state.loyaltyCards)) {
      this.state.loyaltyCards = [];
    }
    const normalizedRef = customerRef.trim().toLowerCase() || 'walk-in-user';
    let card = this.state.loyaltyCards.find(
      (c) => c.storeId === storeId && c.customerRef.toLowerCase() === normalizedRef
    );
    if (!card) {
      card = {
        id: this.nextId('loyaltyCards'),
        storeId,
        customerRef: normalizedRef,
        stamps: Math.max(0, delta),
        targetStamps: Math.max(2, Math.min(20, targetStamps)),
        rewardsClaimed: 0,
        updatedAt: new Date().toISOString(),
      };
      this.state.loyaltyCards.unshift(card);
    } else {
      card.stamps = Math.max(0, card.stamps + delta);
      card.updatedAt = new Date().toISOString();
    }
    this.persist();
    return { ...card };
  }

  async claimLoyaltyReward(storeId: number, customerRef: string): Promise<LoyaltyCard | null> {
    const normalizedRef = customerRef.trim().toLowerCase() || 'walk-in-user';
    const card = (this.state.loyaltyCards ?? []).find(
      (c) => c.storeId === storeId && c.customerRef.toLowerCase() === normalizedRef
    );
    if (!card || card.stamps < card.targetStamps) return null;
    card.stamps -= card.targetStamps;
    card.rewardsClaimed += 1;
    card.updatedAt = new Date().toISOString();
    this.persist();
    return { ...card };
  }

  async listWalletTransactions(merchantId?: number): Promise<WalletTransaction[]> {
    const list = this.state.walletTransactions ?? [];
    const filtered = merchantId ? list.filter((w) => w.merchantId === merchantId) : list;
    return [...filtered].sort((a, b) => b.id - a.id);
  }

  async findWalletTransactionById(id: number): Promise<WalletTransaction | null> {
    return (this.state.walletTransactions ?? []).find((w) => w.id === id) ?? null;
  }

  async createWalletTransaction(
    data: Omit<WalletTransaction, 'id' | 'createdAt'>
  ): Promise<WalletTransaction> {
    if (!Array.isArray(this.state.walletTransactions)) {
      this.state.walletTransactions = [];
    }
    const created: WalletTransaction = {
      ...data,
      id: this.nextId('walletTransactions'),
      createdAt: new Date().toISOString(),
    };
    this.state.walletTransactions.unshift(created);
    this.persist();
    return { ...created };
  }

  async updateWalletTransaction(
    id: number,
    patch: Partial<WalletTransaction>
  ): Promise<WalletTransaction | null> {
    const item = (this.state.walletTransactions ?? []).find((w) => w.id === id);
    if (!item) return null;
    Object.assign(item, patch, { id });
    this.persist();
    return { ...item };
  }

  async getMerchantWalletBalance(merchantId: number): Promise<number> {
    const list = (this.state.walletTransactions ?? []).filter(
      (w) => w.merchantId === merchantId && w.status === 'approved'
    );
    return list.reduce((sum, tx) => {
      if (tx.type === 'invoice_payment') return sum - tx.amountIqd;
      return sum + tx.amountIqd;
    }, 0);
  }

  async listComplaints(): Promise<Complaint[]> {
    return [...this.state.complaints].sort((a, b) => b.id - a.id);
  }

  async createComplaint(data: Omit<Complaint, 'id' | 'createdAt'>): Promise<Complaint> {
    const created: Complaint = {
      ...data,
      id: this.nextId('complaints'),
      createdAt: new Date().toISOString(),
    };
    this.state.complaints.unshift(created);
    this.persist();
    return { ...created };
  }

  async updateComplaint(id: number, patch: Partial<Complaint>): Promise<Complaint | null> {
    const item = this.state.complaints.find((c) => c.id === id);
    if (!item) return null;
    Object.assign(item, patch, { id });
    this.persist();
    return { ...item };
  }

  async listAuditLogs(limit = 100): Promise<AuditLogEntry[]> {
    return [...this.state.auditLogs]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }

  async appendAuditLog(data: Omit<AuditLogEntry, 'id' | 'createdAt'>): Promise<AuditLogEntry> {
    const created: AuditLogEntry = {
      ...data,
      id: this.nextId('auditLogs'),
      createdAt: new Date().toISOString(),
    };
    this.state.auditLogs.unshift(created);
    this.persist();
    return { ...created };
  }

  async getSettings(): Promise<SystemSettings> {
    return { ...this.state.settings };
  }

  async updateSettings(patch: Partial<SystemSettings>): Promise<SystemSettings> {
    Object.assign(this.state.settings, patch);
    this.persist();
    return { ...this.state.settings };
  }

  async getVapidKeys(): Promise<{ publicKey: string; privateKey: string } | null> {
    return this.state.vapidKeys ? { ...this.state.vapidKeys } : null;
  }

  async saveVapidKeys(keys: { publicKey: string; privateKey: string }): Promise<void> {
    this.state.vapidKeys = { ...keys };
    this.persist();
  }

  async listPushSubscriptions(): Promise<PushSubscriptionRecord[]> {
    return [...(this.state.pushSubscriptions ?? [])];
  }

  async savePushSubscription(sub: Omit<PushSubscriptionRecord, 'createdAt'>): Promise<void> {
    if (!Array.isArray(this.state.pushSubscriptions)) {
      this.state.pushSubscriptions = [];
    }
    const existingIdx = this.state.pushSubscriptions.findIndex((s) => s.endpoint === sub.endpoint);
    const record: PushSubscriptionRecord = {
      endpoint: sub.endpoint,
      keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
      customerId: sub.customerId || (existingIdx >= 0 ? this.state.pushSubscriptions[existingIdx].customerId : undefined),
      createdAt: new Date().toISOString(),
    };
    if (existingIdx >= 0) {
      this.state.pushSubscriptions[existingIdx] = record;
    } else {
      this.state.pushSubscriptions.push(record);
    }
    this.persist();
  }

  async removePushSubscription(endpoint: string): Promise<void> {
    if (!Array.isArray(this.state.pushSubscriptions)) return;
    const before = this.state.pushSubscriptions.length;
    this.state.pushSubscriptions = this.state.pushSubscriptions.filter((s) => s.endpoint !== endpoint);
    if (this.state.pushSubscriptions.length !== before) {
      this.persist();
    }
  }
}
