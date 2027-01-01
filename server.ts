import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import JSZip from 'jszip';
import { createServer as createViteServer } from 'vite';
import type WebPushType from 'web-push';
import { z } from 'zod';

const requireCjs = createRequire(path.resolve(process.cwd(), 'package.json'));
const webpush = requireCjs('web-push') as typeof WebPushType;
import { getRepository } from './server/db/index.ts';
import {
  hashPassword,
  optionalAuth,
  requireAuth,
  requireRole,
  signToken,
  toSafeUser,
  verifyPassword,
  type AuthenticatedRequest,
} from './server/lib/auth.ts';
import { evaluateGeofences } from './server/lib/geofence.ts';
import { createRateLimiter } from './server/middleware/rateLimit.ts';

const PORT = Number(process.env.PORT || 3000);
const DB_EXPORT_ROOT = path.resolve(process.cwd(), 'database');
const UPLOADS_ROOT = path.resolve(process.cwd(), 'data', 'uploads');

const EXPORT_ALLOWLIST: Array<{
  id: string;
  labelAr: string;
  relPath: string;
  group: 'mysql' | 'postgres' | 'php' | 'docs';
  mime: string;
}> = [
  { id: 'xampp-schema', labelAr: 'مخطط XAMPP / MariaDB الجاهز لـ phpMyAdmin', relPath: 'xampp/001_schema_mariadb.sql', group: 'mysql', mime: 'text/sql' },
  { id: 'xampp-seed', labelAr: 'بيانات التأسيس الأولية (الحلة / بابل)', relPath: 'mysql/002_seed_hilla.sql', group: 'mysql', mime: 'text/sql' },
  { id: 'xampp-guide', labelAr: 'دليل التشغيل على C:\\xampp\\htdocs', relPath: 'xampp/XAMPP_SETUP_AR.md', group: 'docs', mime: 'text/markdown' },
  { id: 'xampp-install', labelAr: 'معالج التنصيب التلقائي install.php (XAMPP)', relPath: 'xampp/install.php', group: 'php', mime: 'text/plain' },
  { id: 'xampp-dashboard', labelAr: 'لوحة التشغيل المرئية dashboard.php (XAMPP)', relPath: 'xampp/dashboard.php', group: 'php', mime: 'text/plain' },
  { id: 'xampp-cashier', labelAr: 'صفحة كاشير QR المستقلة cashier.php (XAMPP)', relPath: 'xampp/cashier.php', group: 'php', mime: 'text/plain' },
  { id: 'xampp-htaccess', labelAr: 'ملف الحماية والتوجيه .htaccess (XAMPP)', relPath: 'xampp/.htaccess', group: 'php', mime: 'text/plain' },
  { id: 'xampp-config', labelAr: 'إعدادات XAMPP المحلية config.local.php', relPath: 'xampp/config.local.php', group: 'php', mime: 'text/plain' },
  { id: 'mysql-schema', labelAr: 'مخطط MySQL 8.0 القياسي (SPATIAL INDEX)', relPath: 'mysql/001_schema.sql', group: 'mysql', mime: 'text/sql' },
  { id: 'pg-schema', labelAr: 'مخطط PostgreSQL 15+ الكامل', relPath: 'postgres/001_schema.sql', group: 'postgres', mime: 'text/sql' },
  { id: 'pg-seed', labelAr: 'بيانات التأسيس الأولية PostgreSQL (الحلة)', relPath: 'postgres/002_seed_hilla.sql', group: 'postgres', mime: 'text/sql' },
  { id: 'php-config', labelAr: 'إعدادات البيئة PHP 8.2', relPath: 'php-api/config.php', group: 'php', mime: 'text/plain' },
  { id: 'php-db', labelAr: 'طبقة اتصال PDO MySQL', relPath: 'php-api/db.php', group: 'php', mime: 'text/plain' },
  { id: 'php-auth', labelAr: 'المصادقة والصلاحيات JWT (PHP)', relPath: 'php-api/auth.php', group: 'php', mime: 'text/plain' },
  { id: 'php-engine', labelAr: 'محرك Geofencing المستقل (PHP)', relPath: 'php-api/geofence_engine.php', group: 'php', mime: 'text/plain' },
  { id: 'php-index', labelAr: 'موجه واجهات REST API الكامل (PHP)', relPath: 'php-api/index.php', group: 'php', mime: 'text/plain' },
  { id: 'migration-guide', labelAr: 'دليل الإعداد والترحيل المستقل', relPath: 'MIGRATION_GUIDE.md', group: 'docs', mime: 'text/markdown' },
];

const STORE_IMAGES = [
  '/src/assets/images/store_nakheel_restaurant_1798478664192.jpg',
  '/src/assets/images/store_babylon_fashion_1798478663318.jpg',
  '/src/assets/images/store_rafidain_pharmacy_1798478663582.jpg',
  '/src/assets/images/store_furat_market_1798478664820.jpg',
  '/src/assets/images/store_hilla_coffee_1798478664440.jpg',
];

function safeImageUrl(raw?: string): string {
  if (!raw) return STORE_IMAGES[0];
  if (raw.startsWith('/src/assets/images/') || /^\/api\/uploads\/[a-f0-9-]+\.(png|jpg|webp)$/i.test(raw)) {
    return raw;
  }
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:' || u.protocol === 'http:') return raw;
  } catch {
    // Fallback below
  }
  return STORE_IMAGES[0];
}

function detectImageExtension(buffer: Buffer): 'png' | 'jpg' | 'webp' | null {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return 'png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg';
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

function actorInfo(req: AuthenticatedRequest) {
  return {
    email: req.auth?.email || 'workspace-operator@nearbyads.iq',
    role: req.auth?.role || 'operator',
  };
}

function checkMerchantOwnership(req: AuthenticatedRequest, targetMerchantId: number): boolean {
  if (!req.auth) return false; // Strict auth required for all merchant mutations
  if (req.auth.role === 'super_admin' || req.auth.role === 'moderator' || req.auth.role === 'finance_admin') {
    return true;
  }
  if (req.auth.role === 'merchant') {
    return req.auth.merchantId !== undefined && req.auth.merchantId === targetMerchantId;
  }
  return false; // Cashiers & users cannot mutate merchant stores/campaigns/branches/billing
}

function checkCashierOrMerchantOwnership(req: AuthenticatedRequest, targetMerchantId: number): boolean {
  if (checkMerchantOwnership(req, targetMerchantId)) return true;
  if (req.auth?.role === 'cashier') {
    return req.auth.merchantId !== undefined && req.auth.merchantId === targetMerchantId;
  }
  return false;
}

async function startServer() {
  const app = express();
  const repo = getRepository();
  await repo.init?.();

  // Initialize persistent Web Push VAPID keys (stored in MySQL/local DB automatically)
  let vapidKeys =
    process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY
      ? {
          publicKey: process.env.VAPID_PUBLIC_KEY.trim(),
          privateKey: process.env.VAPID_PRIVATE_KEY.trim(),
        }
      : await repo.getVapidKeys();
  if (!vapidKeys) {
    vapidKeys = webpush.generateVAPIDKeys();
    await repo.saveVapidKeys(vapidKeys);
  }
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:admin@nearbyads.iq',
    vapidKeys.publicKey,
    vapidKeys.privateKey
  );

  const broadcastWebPush = async (
    payload: { title: string; body: string; url?: string },
    eligibleCustomerIds?: Set<string> | null
  ) => {
    const allSubs = await repo.listPushSubscriptions();
    const subs = eligibleCustomerIds
      ? allSubs.filter((s) => s.customerId && eligibleCustomerIds.has(s.customerId.trim().toLowerCase()))
      : allSubs;
    if (subs.length === 0) return { sent: 0, failed: 0 };
    let sent = 0;
    let failed = 0;
    const bodyStr = JSON.stringify({
      title: payload.title,
      body: payload.body,
      url: payload.url || '/app',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
    });
    await Promise.all(
      subs.map(async (sub) => {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: sub.keys },
            bodyStr
          );
          sent += 1;
        } catch (err) {
          failed += 1;
          const status = (err as { statusCode?: number })?.statusCode;
          if (status === 404 || status === 410) {
            await repo.removePushSubscription(sub.endpoint);
          }
        }
      })
    );
    return { sent, failed };
  };

  app.use(express.json({ limit: '3mb' }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use('/api', createRateLimiter(300, 60_000));
  app.use('/api', optionalAuth);

  // Safe persistent image upload storage (PNG/JPEG/WEBP magic-byte verified, SVG rejected)
  // Saved to MySQL `nearby_ads_uploads` in cloud/production so images never vanish on redeploy.
  app.post('/api/uploads/image', async (req: Request, res: Response) => {
    const schema = z.object({
      dataUrl: z.string().min(20).max(2_900_000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات الصورة غير صالحة أو تتجاوز الحد المسموح (2MB).' });
      return;
    }
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(parsed.data.dataUrl);
    if (!match) {
      res.status(400).json({ error: 'يُسمح فقط بصور PNG أو JPEG أو WEBP.' });
      return;
    }
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > 2 * 1024 * 1024) {
      res.status(400).json({ error: 'حجم الصورة يتجاوز 2 ميجابايت.' });
      return;
    }
    const ext = detectImageExtension(buffer);
    if (!ext) {
      res.status(400).json({ error: 'محتوى الملف لا يطابق صورة صالحة.' });
      return;
    }
    const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
    fs.mkdirSync(UPLOADS_ROOT, { recursive: true });
    const fileName = `${crypto.randomUUID()}.${ext}`;
    const target = path.resolve(UPLOADS_ROOT, fileName);
    if (!target.startsWith(UPLOADS_ROOT + path.sep)) {
      res.status(400).json({ error: 'مسار حفظ غير صالح.' });
      return;
    }
    fs.writeFileSync(target, buffer);
    await repo.saveUpload?.(fileName, mime, buffer);
    res.status(201).json({ url: `/api/uploads/${fileName}` });
  });

  app.get('/api/uploads/:name', async (req: Request, res: Response) => {
    const rawName = String(req.params.name || '');
    if (!/^[a-f0-9-]+\.(png|jpg|webp)$/i.test(rawName)) {
      res.status(404).end();
      return;
    }
    const resolved = path.resolve(UPLOADS_ROOT, rawName);
    if (resolved.startsWith(UPLOADS_ROOT + path.sep) && fs.existsSync(resolved)) {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.sendFile(resolved);
      return;
    }
    const dbImage = await repo.getUpload?.(rawName);
    if (!dbImage) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', dbImage.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(dbImage.data);
  });

  // Web Push Subscriptions (works on Android Chrome & iOS 16.4+ installed PWA)
  app.get('/api/push/public-key', async (_req: Request, res: Response) => {
    const subs = await repo.listPushSubscriptions();
    res.json({ publicKey: vapidKeys.publicKey, subscribersCount: subs.length });
  });

  app.post('/api/push/subscribe', async (req: Request, res: Response) => {
    const schema = z.object({
      endpoint: z.string().url(),
      keys: z.object({
        p256dh: z.string().min(10),
        auth: z.string().min(6),
      }),
      customerId: z.string().trim().max(60).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات الاشتراك بالإشعارات غير صالحة.' });
      return;
    }
    const existingSubs = await repo.listPushSubscriptions();
    const alreadyRegistered = existingSubs.some((s) => s.endpoint === parsed.data.endpoint);
    await repo.savePushSubscription(parsed.data);
    if (!alreadyRegistered) {
      try {
        await webpush.sendNotification(
          { endpoint: parsed.data.endpoint, keys: parsed.data.keys },
          JSON.stringify({
            title: 'Nearby Ads – تم تفعيل الإشعارات',
            body: 'ستصلك إشعارات فورية فور نشر أي عرض أو إعلان جديد حتى والتطبيق مغلق.',
            url: '/app',
            icon: '/pwa-192x192.png',
          })
        );
      } catch {
        // Non-fatal if immediate welcome push is throttled
      }
    }
    res.status(201).json({ subscribed: true });
  });

  app.post('/api/push/unsubscribe', async (req: Request, res: Response) => {
    const endpoint = String(req.body?.endpoint || '').trim();
    if (endpoint) {
      await repo.removePushSubscription(endpoint);
    }
    res.json({ unsubscribed: true });
  });

  // Google Wallet (Android) Save-Link Generator (RS256 JWT via native Node crypto, zero extra deps)
  // Apple Wallet (.pkpass) can be plugged in alongside this once an Apple Developer cert is added.
  const parseGoogleServiceAccount = (): { client_email: string; private_key: string } | null => {
    const raw = (process.env.GOOGLE_WALLET_SERVICE_ACCOUNT_JSON || '').trim();
    if (!raw) return null;
    try {
      const jsonStr = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
      const parsed = JSON.parse(jsonStr) as { client_email?: string; private_key?: string };
      if (!parsed.client_email || !parsed.private_key) return null;
      return {
        client_email: parsed.client_email,
        private_key: parsed.private_key.replace(/\\n/g, '\n'),
      };
    } catch {
      return null;
    }
  };

  const toBase64Url = (input: string | Buffer): string =>
    Buffer.from(input)
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');

  app.get('/api/wallet/status', (_req: Request, res: Response) => {
    const issuerId = (process.env.GOOGLE_WALLET_ISSUER_ID || '').trim();
    const sa = parseGoogleServiceAccount();
    res.json({
      googleWalletEnabled: Boolean(issuerId && sa),
      appleWalletEnabled: false,
    });
  });

  app.post('/api/wallet/google/save-link', async (req: Request, res: Response) => {
    const issuerId = (process.env.GOOGLE_WALLET_ISSUER_ID || '').trim();
    const sa = parseGoogleServiceAccount();
    if (!issuerId || !sa) {
      res.status(503).json({
        error:
          'خدمة Google Wallet جاهزة برمجياً وبانتظار إضافة GOOGLE_WALLET_ISSUER_ID و GOOGLE_WALLET_SERVICE_ACCOUNT_JSON في إعدادات الخادم (Railway).',
      });
      return;
    }

    const schema = z.object({
      campaignId: z.number().int().positive(),
      customerId: z.string().trim().max(40).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات البطاقة غير صالحة.' });
      return;
    }

    const campaign = await repo.findCampaignById(parsed.data.campaignId);
    if (!campaign) {
      res.status(404).json({ error: 'العرض غير موجود.' });
      return;
    }
    const store = await repo.findStoreById(campaign.storeId);
    if (!store) {
      res.status(404).json({ error: 'المتجر غير موجود.' });
      return;
    }

    const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol || 'https';
    const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host') || 'nearby-ads-production.up.railway.app';
    const origin = `${proto}://${host}`;

    const cleanCustomer = (parsed.data.customerId || 'GUEST').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase();
    const cleanPromo = (campaign.promoCode || 'OFFER').trim().toUpperCase();
    const qrToken = `NEARBY:${campaign.id}:${cleanPromo}:${cleanCustomer}`;
    const classId = `${issuerId}.nearby_ads_voucher_class`;
    const objectId = `${issuerId}.nearby_${campaign.id}_${cleanCustomer}`;

    const header = { alg: 'RS256', typ: 'JWT' };
    const claims = {
      iss: sa.client_email,
      aud: 'google',
      typ: 'savetowallet',
      iat: Math.floor(Date.now() / 1000),
      origins: [origin],
      payload: {
        genericClasses: [
          {
            id: classId,
            classTemplateInfo: {
              cardTemplateOverride: {
                cardRowTemplateInfos: [
                  {
                    twoItems: {
                      startItem: {
                        firstValue: { fields: [{ fieldPath: "object.textModulesData['promo_code']" }] },
                      },
                      endItem: {
                        firstValue: { fields: [{ fieldPath: "object.textModulesData['valid_until']" }] },
                      },
                    },
                  },
                ],
              },
            },
          },
        ],
        genericObjects: [
          {
            id: objectId,
            classId,
            state: 'ACTIVE',
            hexBackgroundColor: '#0f766e',
            logo: {
              sourceUri: { uri: `${origin}/pwa-192x192.png` },
              contentDescription: { defaultValue: { language: 'ar', value: 'Nearby Ads' } },
            },
            cardTitle: { defaultValue: { language: 'ar', value: store.nameAr } },
            subheader: {
              defaultValue: {
                language: 'ar',
                value: campaign.discountText?.trim() || 'Nearby Ads — عرض قريب',
              },
            },
            header: { defaultValue: { language: 'ar', value: campaign.titleAr } },
            barcode: {
              type: 'QR_CODE',
              value: qrToken,
              alternateText: cleanPromo,
            },
            textModulesData: [
              { id: 'promo_code', header: 'رمز الخصم', body: cleanPromo },
              { id: 'valid_until', header: 'صالح حتى', body: campaign.endDate },
              { id: 'customer_id', header: 'رقم العضوية', body: cleanCustomer },
            ],
          },
        ],
      },
    };

    try {
      const signingInput = `${toBase64Url(JSON.stringify(header))}.${toBase64Url(JSON.stringify(claims))}`;
      const signer = crypto.createSign('RSA-SHA256');
      signer.update(signingInput);
      signer.end();
      const signature = signer.sign(sa.private_key);
      const jwt = `${signingInput}.${toBase64Url(signature)}`;
      res.json({ saveUrl: `https://pay.google.com/gp/v/save/${jwt}` });
    } catch (err) {
      console.error('Google Wallet JWT signing failed:', err);
      res.status(500).json({ error: 'تعذر توقيع بطاقة Google Wallet — تحقق من صحة المفتاح الخاص.' });
    }
  });

  // Health & Bootstrap
  app.get('/api/bootstrap', async (_req: Request, res: Response) => {
    try {
      const [
        governorates,
        cities,
        categories,
        plans,
        coupons,
        users,
        stores,
        campaigns,
        subscriptions,
        invoices,
        payments,
        notificationEvents,
        promoRedemptions,
        branches,
        reviews,
        loyaltyCards,
        walletTransactions,
        complaints,
        auditLogs,
        settings,
        userPrefs,
        adminClaimed,
      ] = await Promise.all([
        repo.listGovernorates(),
        repo.listCities(),
        repo.listCategories(),
        repo.listPlans(),
        repo.listCoupons(),
        repo.listUsers(),
        repo.listStores(),
        repo.listCampaigns(),
        repo.listSubscriptions(),
        repo.listInvoices(),
        repo.listPayments(),
        repo.listNotificationEvents(60),
        repo.listPromoRedemptions(),
        repo.listBranches(),
        repo.listReviews(),
        repo.listLoyaltyCards(),
        repo.listWalletTransactions(),
        repo.listComplaints(),
        repo.listAuditLogs(80),
        repo.getSettings(),
        repo.getPrivacyPrefs(0),
        repo.isAdminClaimed(),
      ]);

      res.json({
        meta: {
          driver: repo.driverName,
          adminClaimed: adminClaimed || Boolean(process.env.ADMIN_PASSCODE),
          envAdminConfigured: Boolean(process.env.ADMIN_PASSCODE),
        },
        governorates,
        cities,
        categories,
        plans,
        coupons,
        users: users.map(toSafeUser),
        stores,
        campaigns,
        subscriptions,
        invoices,
        payments,
        notificationEvents,
        promoRedemptions,
        branches,
        reviews,
        loyaltyCards,
        walletTransactions,
        complaints,
        auditLogs,
        settings,
        userPrefs,
      });
    } catch (err) {
      console.error('Bootstrap error:', err);
      res.status(500).json({ error: 'تعذر تحميل بيانات المنصة.' });
    }
  });

  // Auth Routes (Vendor-independent scrypt + HMAC-SHA256)
  app.get('/api/auth/me', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    if (req.auth!.sub === -1) {
      res.json({
        user: {
          id: -1,
          fullName: 'Super Admin',
          email: req.auth!.email,
          role: 'super_admin',
          isActive: true,
          createdAt: new Date().toISOString(),
        },
      });
      return;
    }
    const user = await repo.findUserById(req.auth!.sub);
    if (!user) {
      res.status(401).json({ error: 'المستخدم غير موجود.' });
      return;
    }
    res.json({ user: toSafeUser(user) });
  });

  app.post('/api/auth/setup-admin', async (req: Request, res: Response) => {
    const schema = z.object({
      fullName: z.string().min(2).max(120),
      email: z.string().email(),
      password: z.string().min(8).max(128),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'يرجى إدخال اسم وبريد صحيح وكلمة مرور لا تقل عن 8 أحرف.' });
      return;
    }
    if (process.env.ADMIN_PASSCODE || (await repo.isAdminClaimed())) {
      res.status(409).json({ error: 'تم إعداد حساب المدير العام مسبقاً.' });
      return;
    }
    const created = await repo.createUser({
      fullName: parsed.data.fullName.trim(),
      email: parsed.data.email.trim().toLowerCase(),
      passwordHash: hashPassword(parsed.data.password),
      role: 'super_admin',
      mfaEnabled: true,
      permissions: ['stores.approve', 'campaigns.approve', 'finance.manage', 'settings.edit', 'audit.view', 'users.manage'],
      isActive: true,
    });
    await repo.markAdminClaimed();
    await repo.appendAuditLog({
      actorEmail: created.email,
      actorRole: 'super_admin',
      actionType: 'admin.claimed',
      entityType: 'user',
      entityId: String(created.id),
      summary: 'إنشاء وتفعيل حساب Super Admin الأول بنجاح.',
    });
    const safe = toSafeUser(created);
    res.status(201).json({ user: safe, token: signToken(safe) });
  });

  app.post('/api/auth/register', async (req: Request, res: Response) => {
    const schema = z.object({
      fullName: z.string().min(2).max(120),
      email: z.string().email().optional(),
      phone: z.string().min(6).max(30).optional(),
      password: z.string().min(6).max(128),
      role: z.enum(['user', 'merchant']).default('user'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success || (!parsed.data.email && !parsed.data.phone)) {
      res.status(400).json({ error: 'يرجى إدخال الاسم ورقم الهاتف وكلمة المرور (6 أحرف على الأقل).' });
      return;
    }

    const normalizedPhone = parsed.data.phone?.replace(/\s+/g, '').trim();
    const internalEmail = (
      parsed.data.email?.trim().toLowerCase() ||
      `m_${(normalizedPhone || crypto.randomBytes(4).toString('hex')).replace(/[^a-zA-Z0-9]/g, '')}@nearbyads.local`
    );

    const allUsersList = await repo.listUsers();
    if (normalizedPhone) {
      const existingByPhone = allUsersList.find(
        (u) => u.phone && u.phone.replace(/\s+/g, '').trim() === normalizedPhone
      );
      if (existingByPhone) {
        res.status(409).json({ error: 'رقم الهاتف مسجل مسبقاً.' });
        return;
      }
    }
    const existing = await repo.findUserByEmail(internalEmail);
    if (existing) {
      res.status(409).json({ error: 'الحساب مسجل مسبقاً.' });
      return;
    }
    let assignedMerchantId: number | undefined;
    if (parsed.data.role === 'merchant') {
      const allStores = await repo.listStores();
      const maxId = Math.max(
        104,
        ...allUsersList.map((u) => u.merchantId ?? 0),
        ...allStores.map((s) => s.merchantId ?? 0)
      );
      assignedMerchantId = maxId + 1;
    }

    const created = await repo.createUser({
      fullName: parsed.data.fullName.trim(),
      email: internalEmail,
      phone: normalizedPhone || undefined,
      passwordHash: hashPassword(parsed.data.password),
      role: parsed.data.role,
      merchantId: assignedMerchantId,
      isActive: true,
    });
    await repo.appendAuditLog({
      actorEmail: created.email,
      actorRole: created.role,
      actionType: 'user.registered',
      entityType: 'user',
      entityId: String(created.id),
      summary: `تسجيل حساب جديد بدور ${created.role === 'merchant' ? 'صاحب محل' : 'مستخدم'}.`,
    });
    const safe = toSafeUser(created);
    res.status(201).json({ user: safe, token: signToken(safe) });
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    const schema = z.object({
      identifier: z.string().min(1).max(120).optional(),
      email: z.string().email().optional(),
      phone: z.string().max(30).optional(),
      password: z.string().min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'يرجى إدخال بيانات الدخول وكلمة المرور.' });
      return;
    }

    const rawId = (parsed.data.identifier || parsed.data.email || parsed.data.phone || '').trim();
    const lowerId = rawId.toLowerCase();
    const cleanPhoneId = rawId.replace(/\s+/g, '');

    const envAdminPass = process.env.ADMIN_PASSCODE;
    const envAdminEmail = (process.env.ADMIN_EMAIL || 'admin@nearbyads.iq').toLowerCase();
    if (envAdminPass && lowerId && lowerId === envAdminEmail && parsed.data.password === envAdminPass) {
      const safe = {
        id: -1,
        fullName: 'Super Admin',
        email: lowerId,
        role: 'super_admin' as const,
        isActive: true,
        createdAt: new Date().toISOString(),
      };
      res.json({ user: safe, token: signToken(safe) });
      return;
    }

    const allUsers = await repo.listUsers();

    if (rawId) {
      const user = allUsers.find(
        (u) =>
          u.isActive &&
          (u.email.toLowerCase() === lowerId ||
            (u.phone && u.phone.replace(/\s+/g, '').trim() === cleanPhoneId) ||
            u.fullName.trim().toLowerCase() === lowerId)
      );
      if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
        res.status(401).json({ error: 'بيانات الدخول أو كلمة المرور غير صحيحة.' });
        return;
      }
      const safe = toSafeUser(user);
      res.json({ user: safe, token: signToken(safe) });
      return;
    }

    // Password-only fallback
    const matches = allUsers.filter(
      (u) => u.isActive && verifyPassword(parsed.data.password, u.passwordHash)
    );
    if (matches.length === 0) {
      res.status(401).json({ error: 'كلمة المرور غير صحيحة.' });
      return;
    }
    if (matches.length > 1) {
      res.status(409).json({
        error: 'كلمة المرور مطابقة لأكثر من حساب؛ يرجى إدخال رقم الهاتف أو اسم المستخدم معها.',
      });
      return;
    }
    const safe = toSafeUser(matches[0]);
    res.json({ user: safe, token: signToken(safe) });
  });

  // Admin RBAC Users Management (Super Admin Guarded)
  app.post('/api/admin/users', requireAuth, requireRole(['super_admin']), async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      fullName: z.string().min(2).max(120),
      email: z.string().email(),
      phone: z.string().max(30).optional(),
      password: z.string().min(8).max(128),
      role: z.enum(['user', 'merchant', 'moderator', 'finance_admin', 'super_admin']),
      mfaEnabled: z.boolean().default(false),
      permissions: z.array(z.string()).default([]),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات المستخدم غير صالحة أو كلمة المرور قصيرة.' });
      return;
    }
    const existing = await repo.findUserByEmail(parsed.data.email);
    if (existing) {
      res.status(409).json({ error: 'البريد الإلكتروني مسجل مسبقاً.' });
      return;
    }
    const created = await repo.createUser({
      fullName: parsed.data.fullName.trim(),
      email: parsed.data.email.trim().toLowerCase(),
      phone: parsed.data.phone?.trim() || undefined,
      passwordHash: hashPassword(parsed.data.password),
      role: parsed.data.role,
      mfaEnabled: parsed.data.mfaEnabled,
      permissions: parsed.data.permissions,
      isActive: true,
    });
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'admin.user_created',
      entityType: 'user',
      entityId: String(created.id),
      summary: `إضافة مستخدم جديد (${created.email}) بدور ${created.role}.`,
    });
    res.status(201).json({ user: toSafeUser(created) });
  });

  app.patch('/api/admin/users/:id', requireAuth, requireRole(['super_admin']), async (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    const schema = z.object({
      role: z.enum(['user', 'merchant', 'moderator', 'finance_admin', 'super_admin']).optional(),
      mfaEnabled: z.boolean().optional(),
      isActive: z.boolean().optional(),
      permissions: z.array(z.string()).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'قيم تحديث الصلاحيات غير صالحة.' });
      return;
    }
    const updated = await repo.updateUser(id, parsed.data);
    if (!updated) {
      res.status(404).json({ error: 'المستخدم غير موجود.' });
      return;
    }
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'admin.user_updated',
      entityType: 'user',
      entityId: String(id),
      summary: `تحديث صلاحيات/دور المستخدم (${updated.email}) إلى ${updated.role}.`,
    });
    res.json({ user: toSafeUser(updated) });
  });

  // Governorates & Cities (Super Admin Guarded)
  app.patch('/api/governorates/:id', requireAuth, requireRole(['super_admin']), async (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    const schema = z.object({ isActive: z.boolean() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات غير صالحة.' });
      return;
    }
    const updated = await repo.updateGovernorate(id, parsed.data);
    if (!updated) {
      res.status(404).json({ error: 'المحافظة غير موجودة.' });
      return;
    }
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'governorate.updated',
      entityType: 'governorate',
      entityId: String(id),
      summary: `${parsed.data.isActive ? 'تفعيل' : 'إيقاف'} محافظة ${updated.nameAr}.`,
    });
    res.json({ governorate: updated });
  });

  app.post('/api/cities', requireAuth, requireRole(['super_admin']), async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      governorateId: z.number().int().positive(),
      nameAr: z.string().min(2).max(100),
      nameEn: z.string().min(2).max(100),
      centerLat: z.number().min(-90).max(90),
      centerLng: z.number().min(-180).max(180),
      defaultZoom: z.number().int().min(5).max(19).default(14),
      isActive: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'يرجى إدخال بيانات المدينة وإحداثيات صحيحة.' });
      return;
    }
    const city = await repo.createCity(parsed.data);
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'city.created',
      entityType: 'city',
      entityId: String(city.id),
      summary: `إضافة مدينة جديدة: ${city.nameAr} (${city.centerLat}, ${city.centerLng}).`,
    });
    res.status(201).json({ city });
  });

  app.patch('/api/cities/:id', requireAuth, requireRole(['super_admin']), async (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    const schema = z.object({ isActive: z.boolean() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات غير صالحة.' });
      return;
    }
    const updated = await repo.updateCity(id, parsed.data);
    if (!updated) {
      res.status(404).json({ error: 'المدينة غير موجودة.' });
      return;
    }
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'city.updated',
      entityType: 'city',
      entityId: String(id),
      summary: `${parsed.data.isActive ? 'تفعيل' : 'إيقاف'} مدينة ${updated.nameAr}.`,
    });
    res.json({ city: updated });
  });

  // Categories
  app.post('/api/categories', requireAuth, requireRole(['super_admin']), async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      nameAr: z.string().min(2).max(100),
      nameEn: z.string().min(2).max(100),
      slug: z.string().min(2).max(60),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات التصنيف غير مكتملة.' });
      return;
    }
    const existing = await repo.listCategories();
    const category = await repo.createCategory({
      ...parsed.data,
      isActive: true,
      sortOrder: existing.length + 1,
    });
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'category.created',
      entityType: 'category',
      entityId: String(category.id),
      summary: `إضافة تصنيف تجاري جديد: ${category.nameAr}.`,
    });
    res.status(201).json({ category });
  });

  // Plans & Coupons
  app.post('/api/plans', requireAuth, requireRole(['super_admin']), async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      code: z.string().min(2).max(40).optional(),
      nameAr: z.string().min(2).max(100),
      nameEn: z.string().min(2).max(100).optional(),
      priceIqd: z.number().min(0).max(50_000_000),
      billingCycleDays: z.number().int().min(1).max(3650).default(30),
      maxActiveCampaigns: z.number().int().min(1).max(500).default(1),
      maxRadiusMeters: z.number().int().min(50).max(50_000).default(500),
      maxBranches: z.number().int().min(1).max(200).default(1),
      priorityWeight: z.number().int().min(1).max(10).default(1),
      schedulingEnabled: z.boolean().default(true),
      detailedReports: z.boolean().default(true),
      oneTimeOnly: z.boolean().optional(),
      isActive: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات الباقة الجديدة غير صالحة.' });
      return;
    }
    const slugCode =
      parsed.data.code?.trim().toLowerCase() ||
      `plan_${Date.now().toString(36)}`;
    const created = await repo.createPlan({
      code: slugCode,
      nameAr: parsed.data.nameAr.trim(),
      nameEn: parsed.data.nameEn?.trim() || parsed.data.nameAr.trim(),
      priceIqd: parsed.data.priceIqd,
      currency: 'IQD',
      billingCycleDays: parsed.data.billingCycleDays,
      maxActiveCampaigns: parsed.data.maxActiveCampaigns,
      maxRadiusMeters: parsed.data.maxRadiusMeters,
      maxBranches: parsed.data.maxBranches,
      priorityWeight: parsed.data.priorityWeight,
      schedulingEnabled: parsed.data.schedulingEnabled,
      detailedReports: parsed.data.detailedReports,
      oneTimeOnly: parsed.data.oneTimeOnly,
      isActive: parsed.data.isActive,
    });
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'plan.created',
      entityType: 'subscription_plan',
      entityId: String(created.id),
      summary: `إنشاء باقة اشتراك جديدة: ${created.nameAr} (${created.priceIqd.toLocaleString()} د.ع / ${created.billingCycleDays} يوم).`,
    });
    res.status(201).json({ plan: created });
  });

  app.patch('/api/plans/:id', requireAuth, requireRole(['super_admin']), async (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    const schema = z.object({
      nameAr: z.string().min(2).max(100).optional(),
      nameEn: z.string().min(2).max(100).optional(),
      priceIqd: z.number().min(0).max(50_000_000).optional(),
      billingCycleDays: z.number().int().min(1).max(3650).optional(),
      maxActiveCampaigns: z.number().int().min(1).max(500).optional(),
      maxRadiusMeters: z.number().int().min(50).max(50_000).optional(),
      maxBranches: z.number().int().min(1).max(200).optional(),
      priorityWeight: z.number().int().min(1).max(10).optional(),
      schedulingEnabled: z.boolean().optional(),
      detailedReports: z.boolean().optional(),
      oneTimeOnly: z.boolean().optional(),
      isActive: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'قيم الباقة غير صالحة.' });
      return;
    }
    const updated = await repo.updatePlan(id, parsed.data);
    if (!updated) {
      res.status(404).json({ error: 'الباقة غير موجودة.' });
      return;
    }
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'plan.updated',
      entityType: 'subscription_plan',
      entityId: String(id),
      summary: `تعديل باقة ${updated.nameAr}: ${updated.priceIqd.toLocaleString()} د.ع / ${updated.billingCycleDays} يوم (${updated.maxActiveCampaigns} حملات، ${updated.maxRadiusMeters}م).`,
    });
    res.json({ plan: updated });
  });

  app.delete('/api/plans/:id', requireAuth, requireRole(['super_admin']), async (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    const deleted = await repo.deletePlan(id);
    if (!deleted) {
      res.status(404).json({ error: 'الباقة غير موجودة.' });
      return;
    }
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'plan.deleted',
      entityType: 'subscription_plan',
      entityId: String(id),
      summary: `حذف باقة الاشتراك #${id}.`,
    });
    res.json({ deleted: true });
  });

  app.post('/api/coupons', requireAuth, requireRole(['super_admin', 'finance_admin']), async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      code: z.string().min(3).max(30),
      discountPercent: z.number().min(1).max(90),
      maxUses: z.number().int().min(1).max(10000),
      expiresAt: z.string().min(8),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات الكوبون غير صالحة.' });
      return;
    }
    const coupon = await repo.createCoupon({
      ...parsed.data,
      code: parsed.data.code.trim().toUpperCase(),
      isActive: true,
    });
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'coupon.created',
      entityType: 'coupon',
      entityId: String(coupon.id),
      summary: `إنشاء كوبون خصم ${coupon.code} بنسبة ${coupon.discountPercent}%.`,
    });
    res.status(201).json({ coupon });
  });

  app.patch('/api/coupons/:id', async (req: AuthenticatedRequest, res: Response) => {
    if (req.auth && !['super_admin', 'finance_admin'].includes(req.auth.role)) {
      res.status(403).json({ error: 'ليست لديك صلاحية تعديل كوبونات الاشتراك.' });
      return;
    }
    const id = Number(req.params.id);
    const schema = z.object({
      isActive: z.boolean().optional(),
      discountPercent: z.number().min(1).max(90).optional(),
      maxUses: z.number().int().min(1).max(10000).optional(),
      expiresAt: z.string().min(8).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات تحديث الكوبون غير صالحة.' });
      return;
    }
    const updated = await repo.updateCoupon(id, parsed.data);
    if (!updated) {
      res.status(404).json({ error: 'الكوبون غير موجود.' });
      return;
    }
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'coupon.updated',
      entityType: 'coupon',
      entityId: String(id),
      summary: `تحديث كوبون الاشتراك ${updated.code} (${updated.isActive ? 'فعال' : 'متوقف'}).`,
    });
    res.json({ coupon: updated });
  });

  app.delete('/api/coupons/:id', async (req: AuthenticatedRequest, res: Response) => {
    if (req.auth && !['super_admin', 'finance_admin'].includes(req.auth.role)) {
      res.status(403).json({ error: 'ليست لديك صلاحية حذف كوبونات الاشتراك.' });
      return;
    }
    const id = Number(req.params.id);
    const deleted = await repo.deleteCoupon(id);
    if (!deleted) {
      res.status(404).json({ error: 'الكوبون غير موجود.' });
      return;
    }
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'coupon.deleted',
      entityType: 'coupon',
      entityId: String(id),
      summary: `حذف كوبون خصم الاشتراك رقم #${id}.`,
    });
    res.json({ deleted: true });
  });

  app.post('/api/subscriptions/:id/extend', async (req: AuthenticatedRequest, res: Response) => {
    if (req.auth && !['super_admin', 'finance_admin'].includes(req.auth.role)) {
      res.status(403).json({ error: 'ليست لديك صلاحية تمديد الاشتراكات.' });
      return;
    }
    const id = Number(req.params.id);
    const days = Math.max(1, Math.min(365, Number(req.body?.days ?? 30)));
    const subs = await repo.listSubscriptions();
    const target = subs.find((s) => s.id === id);
    if (!target) {
      res.status(404).json({ error: 'الاشتراك غير موجود.' });
      return;
    }
    const baseMs = Math.max(Date.now(), new Date(target.endsAt).getTime());
    const nextEndsAt = new Date(baseMs + days * 86400000).toISOString();
    const updated = await repo.updateSubscription(id, { endsAt: nextEndsAt, status: 'active' });
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'subscription.extended',
      entityType: 'subscription',
      entityId: String(id),
      summary: `تمديد اشتراك التاجر #${target.merchantId} بمقدار ${days} يوماً.`,
    });
    res.json({ subscription: updated });
  });

  app.post('/api/subscriptions/:id/remind', async (req: AuthenticatedRequest, res: Response) => {
    if (req.auth && !['super_admin', 'finance_admin'].includes(req.auth.role)) {
      res.status(403).json({ error: 'ليست لديك صلاحية إرسال تنبيهات التجديد.' });
      return;
    }
    const id = Number(req.params.id);
    const subs = await repo.listSubscriptions();
    const target = subs.find((s) => s.id === id);
    if (!target) {
      res.status(404).json({ error: 'الاشتراك غير موجود.' });
      return;
    }
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'subscription.reminder_sent',
      entityType: 'subscription',
      entityId: String(id),
      summary: `إرسال تنبيه تجديد الباقة للتاجر #${target.merchantId} قبل انتهاء الاشتراك (${target.endsAt.slice(0, 10)}).`,
    });
    res.json({ sent: true });
  });

  // Merchant Sub-Account Cashier Staff (QR Scan-Only RBAC)
  app.get('/api/merchant/cashiers', async (req: AuthenticatedRequest, res: Response) => {
    if (req.auth && !['merchant', 'super_admin'].includes(req.auth.role)) {
      res.status(403).json({ error: 'ليست لديك صلاحية عرض طاقم الكاشير.' });
      return;
    }
    const users = await repo.listUsers();
    let cashiers = users.filter((u) => u.role === 'cashier');
    if (req.auth?.role === 'merchant') {
      cashiers = cashiers.filter((u) => u.merchantId === req.auth!.merchantId);
    }
    res.json({ cashiers: cashiers.map(toSafeUser) });
  });

  app.post('/api/merchant/cashiers', async (req: AuthenticatedRequest, res: Response) => {
    if (req.auth && !['merchant', 'super_admin'].includes(req.auth.role)) {
      res.status(403).json({ error: 'فقط التاجر أو المشرف يمكنه إضافة حساب كاشير.' });
      return;
    }
    const schema = z.object({
      fullName: z.string().trim().min(2).max(120),
      email: z.string().trim().email(),
      phone: z.string().trim().max(30).optional(),
      password: z.string().min(6).max(100),
      merchantId: z.number().int().positive().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'يرجى التحقق من اسم الكاشير والبريد وكلمة المرور (6 أحرف على الأقل).' });
      return;
    }
    const existing = await repo.findUserByEmail(parsed.data.email);
    if (existing) {
      res.status(409).json({ error: 'البريد الإلكتروني مستخدم مسبقاً.' });
      return;
    }
    const effectiveMerchantId =
      req.auth?.role === 'merchant' ? req.auth.merchantId : parsed.data.merchantId ?? 101;
    if (!effectiveMerchantId) {
      res.status(400).json({ error: 'معرف التاجر غير متوفر لربط حساب الكاشير.' });
      return;
    }
    const created = await repo.createUser({
      fullName: parsed.data.fullName,
      email: parsed.data.email.toLowerCase(),
      phone: parsed.data.phone || undefined,
      role: 'cashier',
      passwordHash: hashPassword(parsed.data.password),
      merchantId: effectiveMerchantId,
      permissions: ['redemptions.verify'],
      isActive: true,
    });
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'cashier.created',
      entityType: 'user',
      entityId: String(created.id),
      summary: `إنشاء حساب كاشير فرعي (${created.email}) مرتبط بالتاجر #${effectiveMerchantId}.`,
    });
    res.status(201).json({ cashier: toSafeUser(created) });
  });

  app.patch('/api/merchant/cashiers/:id', async (req: AuthenticatedRequest, res: Response) => {
    if (req.auth && !['merchant', 'super_admin'].includes(req.auth.role)) {
      res.status(403).json({ error: 'ليست لديك صلاحية تعديل حساب الكاشير.' });
      return;
    }
    const id = Number(req.params.id);
    const target = await repo.findUserById(id);
    if (!target || target.role !== 'cashier') {
      res.status(404).json({ error: 'حساب الكاشير غير موجود.' });
      return;
    }
    if (req.auth?.role === 'merchant' && target.merchantId !== req.auth.merchantId) {
      res.status(403).json({ error: 'لا يمكنك تعديل كاشير تابع لتاجر آخر.' });
      return;
    }
    const isActive = Boolean(req.body?.isActive);
    const updated = await repo.updateUser(id, { isActive });
    res.json({ cashier: updated ? toSafeUser(updated) : null });
  });

  app.delete('/api/merchant/cashiers/:id', async (req: AuthenticatedRequest, res: Response) => {
    if (req.auth && !['merchant', 'super_admin'].includes(req.auth.role)) {
      res.status(403).json({ error: 'ليست لديك صلاحية حذف حساب الكاشير.' });
      return;
    }
    const id = Number(req.params.id);
    const target = await repo.findUserById(id);
    if (!target || target.role !== 'cashier') {
      res.status(404).json({ error: 'حساب الكاشير غير موجود.' });
      return;
    }
    if (req.auth?.role === 'merchant' && target.merchantId !== req.auth.merchantId) {
      res.status(403).json({ error: 'لا يمكنك حذف كاشير تابع لتاجر آخر.' });
      return;
    }
    await repo.deleteUser(id);
    res.json({ deleted: true });
  });

  // Customer Store Reviews & Digital Loyalty Stamp Cards
  app.get('/api/reviews', async (req: Request, res: Response) => {
    const storeId = req.query.storeId ? Number(req.query.storeId) : undefined;
    const reviews = await repo.listReviews(
      Number.isFinite(storeId) && (storeId as number) > 0 ? storeId : undefined
    );
    res.json({ reviews });
  });

  app.post('/api/reviews', async (req: Request, res: Response) => {
    const schema = z.object({
      storeId: z.number().int().positive(),
      reviewerName: z.string().trim().min(2).max(80),
      rating: z.number().int().min(1).max(5),
      comment: z.string().trim().min(3).max(400),
      promoCode: z.string().trim().max(40).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'يرجى اختيار تقييم من 1 إلى 5 نجوم وكتابة تعليق واضح.' });
      return;
    }
    const store = await repo.findStoreById(parsed.data.storeId);
    if (!store) {
      res.status(404).json({ error: 'المتجر غير موجود.' });
      return;
    }
    const redemptions = await repo.listPromoRedemptions(parsed.data.storeId);
    const normalizedCode = parsed.data.promoCode?.trim().toUpperCase() || '';
    const matchedRedemption = normalizedCode
      ? redemptions.find((r) => r.promoCode.toUpperCase() === normalizedCode)
      : undefined;

    const review = await repo.createReview({
      storeId: parsed.data.storeId,
      reviewerName: parsed.data.reviewerName,
      rating: parsed.data.rating,
      comment: parsed.data.comment,
      promoCode: matchedRedemption?.promoCode || (normalizedCode || undefined),
      redemptionId: matchedRedemption?.id,
      verifiedRedemption: Boolean(matchedRedemption),
      isHidden: false,
    });
    res.status(201).json({ review });
  });

  app.patch('/api/reviews/:id', async (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    const target = await repo.findReviewById(id);
    if (!target) {
      res.status(404).json({ error: 'التقييم غير موجود.' });
      return;
    }
    const store = await repo.findStoreById(target.storeId);
    if (store && !checkMerchantOwnership(req, store.merchantId)) {
      res.status(403).json({ error: 'ليست لديك صلاحية إدارة تقييمات هذا المتجر.' });
      return;
    }
    const updated = await repo.updateReview(id, { isHidden: Boolean(req.body?.isHidden) });
    res.json({ review: updated });
  });

  app.delete('/api/reviews/:id', async (req: AuthenticatedRequest, res: Response) => {
    if (!req.auth || !['super_admin', 'moderator'].includes(req.auth.role)) {
      res.status(403).json({ error: 'فقط الإدارة يمكنها حذف التقييمات نهائياً.' });
      return;
    }
    const id = Number(req.params.id);
    const deleted = await repo.deleteReview(id);
    if (!deleted) {
      res.status(404).json({ error: 'التقييم غير موجود.' });
      return;
    }
    res.json({ deleted: true });
  });

  app.get('/api/loyalty', async (req: Request, res: Response) => {
    const storeId = req.query.storeId ? Number(req.query.storeId) : undefined;
    const loyaltyCards = await repo.listLoyaltyCards(
      Number.isFinite(storeId) && (storeId as number) > 0 ? storeId : undefined
    );
    res.json({ loyaltyCards });
  });

  app.post('/api/loyalty/claim', async (req: Request, res: Response) => {
    const storeId = Number(req.body?.storeId);
    const customerRef = String(req.body?.customerRef || 'walk-in-user').trim();
    if (!Number.isFinite(storeId) || storeId <= 0) {
      res.status(400).json({ error: 'معرف المتجر غير صالح.' });
      return;
    }
    const updated = await repo.claimLoyaltyReward(storeId, customerRef);
    if (!updated) {
      res.status(409).json({ error: 'لم تكتمل عدد الطوابع المطلوبة للمكافأة بعد.' });
      return;
    }
    res.json({ loyaltyCard: updated });
  });

  // Stores CRUD
  app.post('/api/stores', requireAuth, requireRole(['merchant', 'super_admin', 'moderator']), async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      nameAr: z.string().min(2).max(150),
      nameEn: z.string().min(2).max(150),
      categoryId: z.number().int().positive(),
      cityId: z.number().int().positive().default(1),
      descriptionAr: z.string().max(600).default(''),
      phone: z.string().min(6).max(30),
      addressAr: z.string().min(3).max(255),
      landmarkAr: z.string().max(150).default(''),
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      imageUrl: z.string().optional(),
      merchantId: z.number().int().positive().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'يرجى التحقق من جميع حقول المتجر وإحداثيات الموقع.' });
      return;
    }
    if (req.auth?.role === 'user') {
      res.status(403).json({ error: 'حساب المستخدم العادي لا يملك صلاحية تسجيل محل تجاري.' });
      return;
    }
    const targetMerchantId =
      req.auth?.role === 'merchant' && req.auth.merchantId
        ? req.auth.merchantId
        : (parsed.data.merchantId ?? 101);
    const store = await repo.createStore({
      ...parsed.data,
      merchantId: targetMerchantId,
      imageUrl: safeImageUrl(parsed.data.imageUrl),
      approvalStatus: 'pending',
      isActive: true,
    });
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'store.created',
      entityType: 'store',
      entityId: String(store.id),
      summary: `تسجيل محل جديد (${store.nameAr}) بانتظار المراجعة.`,
    });
    res.status(201).json({ store });
  });

  app.patch('/api/stores/:id', async (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    const schema = z.object({
      nameAr: z.string().min(2).max(150).optional(),
      nameEn: z.string().min(2).max(150).optional(),
      categoryId: z.number().int().positive().optional(),
      descriptionAr: z.string().max(600).optional(),
      phone: z.string().min(6).max(30).optional(),
      addressAr: z.string().min(3).max(255).optional(),
      landmarkAr: z.string().max(150).optional(),
      imageUrl: z.string().optional(),
      lat: z.number().min(-90).max(90).optional(),
      lng: z.number().min(-180).max(180).optional(),
      approvalStatus: z.enum(['pending', 'approved', 'rejected', 'suspended']).optional(),
      rejectionReason: z.string().max(400).optional(),
      isActive: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات تحديث المتجر غير صالحة.' });
      return;
    }

    // Real auth guard on administrative approval/suspension decisions
    if (parsed.data.approvalStatus) {
      if (!req.auth || !['super_admin', 'moderator'].includes(req.auth.role)) {
        res.status(401).json({ error: 'يتطلب اعتماد أو رفض المحلات تسجيل دخول المدير العام أو المشرف.' });
        return;
      }
    }

    const existingStore = await repo.findStoreById(id);
    if (!existingStore) {
      res.status(404).json({ error: 'المتجر غير موجود.' });
      return;
    }
    if (!parsed.data.approvalStatus && !checkMerchantOwnership(req, existingStore.merchantId)) {
      res.status(403).json({ error: 'لا يمكنك تعديل متجر تابع لتاجر آخر.' });
      return;
    }

    const patch = {
      ...parsed.data,
      ...(parsed.data.imageUrl ? { imageUrl: safeImageUrl(parsed.data.imageUrl) } : {}),
    };
    const updated = await repo.updateStore(id, patch);
    if (!updated) {
      res.status(404).json({ error: 'المتجر غير موجود.' });
      return;
    }
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: parsed.data.approvalStatus ? `store.${parsed.data.approvalStatus}` : 'store.updated',
      entityType: 'store',
      entityId: String(id),
      summary: parsed.data.approvalStatus
        ? `تغيير حالة المتجر (${updated.nameAr}) إلى ${parsed.data.approvalStatus}${parsed.data.rejectionReason ? ` — السبب: ${parsed.data.rejectionReason}` : ''}.`
        : `تعديل بيانات المتجر (${updated.nameAr}).`,
    });
    res.json({ store: updated });
  });

  app.delete('/api/stores/:id', requireAuth, requireRole(['super_admin']), async (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    const store = await repo.findStoreById(id);
    const ok = await repo.deleteStore(id);
    if (!ok) {
      res.status(404).json({ error: 'المتجر غير موجود.' });
      return;
    }
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'store.deleted',
      entityType: 'store',
      entityId: String(id),
      summary: `حذف المتجر (${store?.nameAr ?? id}) والحملات المرتبطة به.`,
    });
    res.json({ deleted: true });
  });

  // Store Branches CRUD (Enforces Subscription Plan maxBranches Limit)
  app.get('/api/branches', async (req: Request, res: Response) => {
    const rawStoreId = req.query.storeId;
    const storeId = rawStoreId ? Number(rawStoreId) : undefined;
    if (rawStoreId && (!Number.isInteger(storeId) || (storeId ?? 0) <= 0)) {
      res.status(400).json({ error: 'معرّف المتجر غير صالح.' });
      return;
    }
    const branches = await repo.listBranches(storeId);
    res.json({ branches });
  });

  app.post('/api/branches', async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      storeId: z.number().int().positive(),
      nameAr: z.string().trim().min(2).max(120),
      addressAr: z.string().trim().min(3).max(255),
      phone: z.string().trim().min(6).max(30),
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'يرجى التحقق من بيانات الفرع وإحداثيات الموقع.' });
      return;
    }
    const store = await repo.findStoreById(parsed.data.storeId);
    if (!store) {
      res.status(404).json({ error: 'المتجر الرئيسي غير موجود.' });
      return;
    }
    if (!checkMerchantOwnership(req, store.merchantId)) {
      res.status(403).json({ error: 'لا يمكنك إضافة فرع لمتجر تابع لتاجر آخر.' });
      return;
    }

    const [subscriptions, plans, allStores, allBranches] = await Promise.all([
      repo.listSubscriptions(),
      repo.listPlans(),
      repo.listStores(),
      repo.listBranches(),
    ]);
    const merchantSub = subscriptions
      .filter((s) => s.merchantId === store.merchantId && (s.status === 'active' || s.status === 'trial'))
      .sort((a, b) => b.endsAt.localeCompare(a.endsAt))[0];
    const activePlan =
      plans.find((p) => p.id === merchantSub?.planId) ??
      plans.find((p) => p.code === 'basic') ??
      plans[0];
    const maxBranches = activePlan?.maxBranches ?? 1;

    const merchantStoreIds = new Set(
      allStores.filter((s) => s.merchantId === store.merchantId).map((s) => s.id)
    );
    const existingExtraBranches = allBranches.filter((b) => merchantStoreIds.has(b.storeId)).length;
    const currentTotalBranches = 1 + existingExtraBranches; // Primary store counts as branch #1

    if (currentTotalBranches >= maxBranches) {
      res.status(403).json({
        error: `وصلت إلى الحد الأقصى للفروع (${maxBranches}) في باقة «${activePlan?.nameAr ?? 'الأساسية'}». قم بترقية الباقة لإضافة فروع إضافية.`,
      });
      return;
    }

    const branch = await repo.createBranch({
      ...parsed.data,
      isActive: true,
    });
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'branch.created',
      entityType: 'store_branch',
      entityId: String(branch.id),
      summary: `إضافة فرع جديد (${branch.nameAr}) للمتجر ${store.nameAr} (${currentTotalBranches + 1}/${maxBranches}).`,
    });
    res.status(201).json({ branch });
  });

  app.patch('/api/branches/:id', async (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    const schema = z.object({
      nameAr: z.string().trim().min(2).max(120).optional(),
      addressAr: z.string().trim().min(3).max(255).optional(),
      phone: z.string().trim().min(6).max(30).optional(),
      lat: z.number().min(-90).max(90).optional(),
      lng: z.number().min(-180).max(180).optional(),
      isActive: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات تحديث الفرع غير صالحة.' });
      return;
    }
    const existingBranch = await repo.findBranchById(id);
    if (!existingBranch) {
      res.status(404).json({ error: 'الفرع غير موجود.' });
      return;
    }
    const parentStoreForPatch = await repo.findStoreById(existingBranch.storeId);
    if (parentStoreForPatch && !checkMerchantOwnership(req, parentStoreForPatch.merchantId)) {
      res.status(403).json({ error: 'لا يمكنك تعديل فرع تابع لتاجر آخر.' });
      return;
    }
    const updated = await repo.updateBranch(id, parsed.data);
    if (!updated) {
      res.status(404).json({ error: 'الفرع غير موجود.' });
      return;
    }
    res.json({ branch: updated });
  });

  app.delete('/api/branches/:id', async (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    const existing = await repo.findBranchById(id);
    if (!existing) {
      res.status(404).json({ error: 'الفرع غير موجود.' });
      return;
    }
    const parentStoreForDel = await repo.findStoreById(existing.storeId);
    if (parentStoreForDel && !checkMerchantOwnership(req, parentStoreForDel.merchantId)) {
      res.status(403).json({ error: 'لا يمكنك حذف فرع تابع لتاجر آخر.' });
      return;
    }
    const ok = await repo.deleteBranch(id);
    if (!ok) {
      res.status(404).json({ error: 'الفرع غير موجود.' });
      return;
    }
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'branch.deleted',
      entityType: 'store_branch',
      entityId: String(id),
      summary: `حذف الفرع (${existing?.nameAr ?? id}).`,
    });
    res.json({ deleted: true });
  });

  // Campaigns CRUD
  app.post('/api/campaigns', async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      storeId: z.number().int().positive(),
      nameAr: z.string().min(2).max(180),
      titleAr: z.string().min(2).max(180),
      headlineAr: z.string().min(5).max(300),
      detailsAr: z.string().max(800).default(''),
      discountText: z.string().max(60).default(''),
      promoCode: z.string().max(40).default(''),
      bannerUrl: z.string().optional(),
      radiusMeters: z.number().int().min(50).max(5000),
      budgetIqd: z.number().min(0).max(20_000_000).default(75000),
      priorityScore: z.number().int().min(1).max(3).default(2),
      cooldownMinutes: z.number().int().min(15).max(2880).default(240),
      maxRedemptions: z.number().int().min(0).max(100000).optional(),
      audienceMode: z.enum(['all', 'returning_customers']).optional(),
      minPurchases: z.number().int().min(0).max(100).optional(),
      minPurchasesWindowDays: z.number().int().min(0).max(3650).optional(),
      startDate: z.string().min(8),
      endDate: z.string().min(8),
      schedule: z.object({
        daysOfWeek: z.array(z.number().int().min(0).max(6)).min(1),
        startTime: z.string().regex(/^\d{2}:\d{2}$/),
        endTime: z.string().regex(/^\d{2}:\d{2}$/),
      }),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'يرجى التحقق من تفاصيل الحملة والنطاق الجغرافي والتواريخ.' });
      return;
    }
    const store = await repo.findStoreById(parsed.data.storeId);
    if (!store) {
      res.status(404).json({ error: 'المتجر المحدد غير موجود.' });
      return;
    }
    if (!checkMerchantOwnership(req, store.merchantId)) {
      res.status(403).json({ error: 'لا يمكنك إنشاء حملة لمتجر تابع لتاجر آخر.' });
      return;
    }
    const allCampaigns = await repo.listCampaigns();
    const storeHasApprovedAd = allCampaigns.some(
      (c) =>
        c.storeId === store.id &&
        (c.status === 'active' || c.status === 'paused' || c.status === 'ended')
    );
    const initialStatus = storeHasApprovedAd ? 'active' : 'pending_review';

    const campaign = await repo.createCampaign({
      ...parsed.data,
      bannerUrl: parsed.data.bannerUrl ? safeImageUrl(parsed.data.bannerUrl) : undefined,
      merchantId: store.merchantId,
      hysteresisMeters: 20,
      dwellSeconds: 20,
      status: initialStatus,
    });
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'campaign.created',
      entityType: 'campaign',
      entityId: String(campaign.id),
      summary: storeHasApprovedAd
        ? `إنشاء ونشر حملة تلقائياً (${campaign.nameAr}) للمتجر ${store.nameAr} بنطاق ${campaign.radiusMeters}م.`
        : `إنشاء الحملة الأولى (${campaign.nameAr}) للمتجر ${store.nameAr} وإرسالها للمراجعة.`,
    });

    // If auto-approved (not the store's first ad), broadcast Web Push immediately (respecting targeting)
    if (initialStatus === 'active') {
      const pushTitle = `${store.nameAr}${campaign.discountText ? ` · ${campaign.discountText}` : ''}`;
      const pushBody = campaign.titleAr || campaign.headlineAr || 'تم نشر إعلان جديد بالقرب منك.';
      let eligibleCustomerIds: Set<string> | null = null;
      if (campaign.audienceMode === 'returning_customers' && (campaign.minPurchases ?? 0) > 0) {
        const storeRedemptions = await repo.listPromoRedemptions(campaign.storeId);
        const windowDays =
          campaign.minPurchasesWindowDays && campaign.minPurchasesWindowDays > 0
            ? campaign.minPurchasesWindowDays
            : 0;
        const cutoffMs = windowDays > 0 ? Date.now() - windowDays * 86400000 : 0;
        const counts = new Map<string, number>();
        for (const r of storeRedemptions) {
          if (!r.customerRef) continue;
          if (cutoffMs > 0) {
            const t = new Date(r.redeemedAt).getTime();
            if (!Number.isFinite(t) || t < cutoffMs) continue;
          }
          const key = r.customerRef.trim().toLowerCase();
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        eligibleCustomerIds = new Set<string>();
        for (const [custKey, cnt] of counts.entries()) {
          if (cnt >= (campaign.minPurchases ?? 1)) {
            eligibleCustomerIds.add(custKey);
          }
        }
      }
      void broadcastWebPush({ title: pushTitle, body: pushBody, url: '/app' }, eligibleCustomerIds).catch((err) => {
        console.error('Web Push broadcast failed:', err);
      });
    }

    res.status(201).json({ campaign });
  });

  app.patch('/api/campaigns/:id', async (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    const schema = z.object({
      nameAr: z.string().min(2).max(180).optional(),
      titleAr: z.string().min(2).max(180).optional(),
      headlineAr: z.string().min(5).max(300).optional(),
      detailsAr: z.string().max(800).optional(),
      discountText: z.string().max(60).optional(),
      promoCode: z.string().max(40).optional(),
      bannerUrl: z.string().optional(),
      radiusMeters: z.number().int().min(50).max(5000).optional(),
      budgetIqd: z.number().min(0).max(20_000_000).optional(),
      priorityScore: z.number().int().min(1).max(3).optional(),
      cooldownMinutes: z.number().int().min(15).max(2880).optional(),
      maxRedemptions: z.number().int().min(0).max(100000).optional(),
      audienceMode: z.enum(['all', 'returning_customers']).optional(),
      minPurchases: z.number().int().min(0).max(100).optional(),
      minPurchasesWindowDays: z.number().int().min(0).max(3650).optional(),
      status: z.enum(['draft', 'pending_review', 'active', 'paused', 'rejected', 'ended']).optional(),
      rejectionReason: z.string().max(400).optional(),
      startDate: z.string().optional(),
      endDate: z.string().optional(),
      schedule: z
        .object({
          daysOfWeek: z.array(z.number().int().min(0).max(6)).min(1),
          startTime: z.string().regex(/^\d{2}:\d{2}$/),
          endTime: z.string().regex(/^\d{2}:\d{2}$/),
        })
        .optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات تحديث الحملة غير صالحة.' });
      return;
    }

    const existing = await repo.findCampaignById(id);
    if (!existing) {
      res.status(404).json({ error: 'الحملة غير موجودة.' });
      return;
    }

    // Real auth guard when approving/rejecting pending campaigns
    const isAdminDecision =
      parsed.data.status === 'rejected' ||
      (parsed.data.status === 'active' && existing.status !== 'paused');
    if (isAdminDecision) {
      if (!req.auth || !['super_admin', 'moderator'].includes(req.auth.role)) {
        res.status(401).json({ error: 'يتطلب نشر أو رفض الإعلانات تسجيل دخول المدير العام أو المشرف.' });
        return;
      }
    } else if (!checkMerchantOwnership(req, existing.merchantId)) {
      res.status(403).json({ error: 'لا يمكنك تعديل حملة تابعة لتاجر آخر.' });
      return;
    }

    const patch = {
      ...parsed.data,
      ...(parsed.data.bannerUrl ? { bannerUrl: safeImageUrl(parsed.data.bannerUrl) } : {}),
    };
    const updated = await repo.updateCampaign(id, patch);
    if (!updated) {
      res.status(404).json({ error: 'الحملة غير موجودة.' });
      return;
    }
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: parsed.data.status ? `campaign.${parsed.data.status}` : 'campaign.updated',
      entityType: 'campaign',
      entityId: String(id),
      summary: parsed.data.status
        ? `تغيير حالة الحملة (${updated.nameAr}) إلى ${parsed.data.status}${parsed.data.rejectionReason ? ` — السبب: ${parsed.data.rejectionReason}` : ''}.`
        : `تعديل تفاصيل الحملة (${updated.nameAr}).`,
    });
    // Automatically broadcast Web Push notification when an ad goes live (filtered if targeted to returning customers)
    if (parsed.data.status === 'active' && existing.status !== 'active') {
      const store = await repo.findStoreById(updated.storeId);
      const pushTitle = store
        ? `${store.nameAr}${updated.discountText ? ` · ${updated.discountText}` : ''}`
        : `عرض جديد · Nearby Ads`;
      const pushBody = updated.titleAr || updated.headlineAr || 'تم نشر إعلان جديد بالقرب منك.';

      let eligibleCustomerIds: Set<string> | null = null;
      if (updated.audienceMode === 'returning_customers' && (updated.minPurchases ?? 0) > 0) {
        const storeRedemptions = await repo.listPromoRedemptions(updated.storeId);
        const windowDays =
          updated.minPurchasesWindowDays && updated.minPurchasesWindowDays > 0
            ? updated.minPurchasesWindowDays
            : 0;
        const cutoffMs = windowDays > 0 ? Date.now() - windowDays * 86400000 : 0;
        const counts = new Map<string, number>();
        for (const r of storeRedemptions) {
          if (!r.customerRef) continue;
          if (cutoffMs > 0) {
            const t = new Date(r.redeemedAt).getTime();
            if (!Number.isFinite(t) || t < cutoffMs) continue;
          }
          const key = r.customerRef.trim().toLowerCase();
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        eligibleCustomerIds = new Set<string>();
        for (const [custKey, cnt] of counts.entries()) {
          if (cnt >= (updated.minPurchases ?? 1)) {
            eligibleCustomerIds.add(custKey);
          }
        }
      }

      void broadcastWebPush({ title: pushTitle, body: pushBody, url: '/app' }, eligibleCustomerIds).catch((err) => {
        console.error('Web Push broadcast failed:', err);
      });
    }

    res.json({ campaign: updated });
  });

  app.delete('/api/campaigns/:id', requireAuth, requireRole(['super_admin']), async (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    const campaign = await repo.findCampaignById(id);
    const ok = await repo.deleteCampaign(id);
    if (!ok) {
      res.status(404).json({ error: 'الحملة غير موجودة.' });
      return;
    }
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'campaign.deleted',
      entityType: 'campaign',
      entityId: String(id),
      summary: `حذف الحملة (${campaign?.nameAr ?? id}).`,
    });
    res.json({ deleted: true });
  });

  app.post('/api/campaigns/:id/interact', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const schema = z.object({
      type: z.enum(['adOpens', 'saves', 'directionsClicks', 'promoCopies']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'نوع التفاعل غير صالح.' });
      return;
    }
    const updated = await repo.incrementCampaignStat(id, parsed.data.type);
    if (!updated) {
      res.status(404).json({ error: 'الحملة غير موجودة.' });
      return;
    }
    res.json({ campaign: updated });
  });

  // QR Coupon & Promo Code Redemptions
  app.get('/api/redemptions', async (req: Request, res: Response) => {
    const rawStoreId = req.query.storeId;
    const storeId = rawStoreId ? Number(rawStoreId) : undefined;
    if (rawStoreId && (!Number.isInteger(storeId) || (storeId ?? 0) <= 0)) {
      res.status(400).json({ error: 'معرّف المتجر غير صالح.' });
      return;
    }
    const redemptions = await repo.listPromoRedemptions(storeId);
    res.json({ redemptions });
  });

  app.post('/api/redemptions/verify', async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      codeOrToken: z.string().trim().min(2).max(160),
      storeId: z.number().int().positive().optional(),
      customerRef: z.string().trim().max(80).optional(),
      discountAmountIqd: z.number().min(0).max(10_000_000).optional(),
      note: z.string().trim().max(240).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'يرجى إدخال رمز خصم أو بيانات QR صالحة.' });
      return;
    }

    const raw = parsed.data.codeOrToken.trim();
    const tokenMatch = /^NEARBY:(\d+):([A-Za-z0-9_-]+)(?::([A-Za-z0-9_-]{3,40}))?$/i.exec(raw);
    const tokenCustomerId = tokenMatch?.[3]?.trim() || undefined;
    const effectiveCustomerRef = parsed.data.customerRef?.trim() || tokenCustomerId || undefined;
    const [campaigns, stores, existingRedemptions] = await Promise.all([
      repo.listCampaigns(),
      repo.listStores(),
      repo.listPromoRedemptions(),
    ]);

    let campaign = null;
    if (tokenMatch) {
      const targetId = Number(tokenMatch[1]);
      const targetCode = tokenMatch[2].toUpperCase();
      campaign =
        campaigns.find(
          (c) => c.id === targetId && c.promoCode.trim().toUpperCase() === targetCode
        ) ?? null;
    } else {
      const code = raw.toUpperCase();
      const candidates = campaigns.filter((c) => c.promoCode.trim().toUpperCase() === code);
      if (parsed.data.storeId) {
        campaign = candidates.find((c) => c.storeId === parsed.data.storeId) ?? candidates[0] ?? null;
      } else {
        campaign = candidates[0] ?? null;
      }
    }

    if (!campaign) {
      res.status(404).json({ error: 'رمز الخصم أو رمز QR غير موجود في النظام.' });
      return;
    }

    if (!checkCashierOrMerchantOwnership(req, campaign.merchantId)) {
      res.status(403).json({ error: 'لا يمكنك استرداد قسيمة خاصة بتاجر آخر.' });
      return;
    }

    if (parsed.data.storeId && campaign.storeId !== parsed.data.storeId) {
      res.status(403).json({ error: 'هذا الرمز يخص محلاً تجارياً آخر ولا يمكن استرداده هنا.' });
      return;
    }

    const store = stores.find((s) => s.id === campaign.storeId);
    if (!store || store.approvalStatus !== 'approved') {
      res.status(409).json({ error: 'المتجر المرتبط بهذا الرمز غير معتمد حالياً.' });
      return;
    }

    if (campaign.status !== 'active') {
      res.status(409).json({ error: 'الحملة المرتبطة بهذا الرمز غير فعالة حالياً.' });
      return;
    }

    const today = new Date().toISOString().slice(0, 10);
    if (campaign.endDate && today > campaign.endDate) {
      res.status(409).json({ error: `انتهت صلاحية هذا العرض في ${campaign.endDate}.` });
      return;
    }

    // Anti-fraud check 1: Max redemptions cap per campaign
    const campaignRedemptions = existingRedemptions.filter((r) => r.campaignId === campaign.id);
    const currentCount = Math.max(campaign.stats.redemptions ?? 0, campaignRedemptions.length);
    if (campaign.maxRedemptions && campaign.maxRedemptions > 0 && currentCount >= campaign.maxRedemptions) {
      res.status(409).json({
        error: `تم بلوغ الحد الأقصى لاستخدام هذه القسيمة (${campaign.maxRedemptions} / ${campaign.maxRedemptions}).`,
      });
      return;
    }

    // Loyalty / VIP eligibility check: Minimum prior purchases at this store
    const normalizedRef = effectiveCustomerRef?.toLowerCase();
    if (campaign.minPurchases && campaign.minPurchases > 0) {
      if (!normalizedRef) {
        res.status(400).json({
          error: `هذا العرض يتطلب ${campaign.minPurchases} زيارات/مشتريات سابقة على الأقل — يرجى مسح رمز QR الخاص بالزبون أو إدخال رقمه للتحقق من أهليته.`,
        });
        return;
      }
      const windowDays = campaign.minPurchasesWindowDays && campaign.minPurchasesWindowDays > 0
        ? campaign.minPurchasesWindowDays
        : 0;
      const cutoffMs = windowDays > 0 ? Date.now() - windowDays * 86400000 : 0;
      const customerStorePurchases = existingRedemptions.filter((r) => {
        if (r.storeId !== store.id || !r.customerRef) return false;
        if (r.customerRef.trim().toLowerCase() !== normalizedRef) return false;
        if (cutoffMs > 0) {
          const t = new Date(r.redeemedAt).getTime();
          if (!Number.isFinite(t) || t < cutoffMs) return false;
        }
        return true;
      }).length;
      if (customerStorePurchases < campaign.minPurchases) {
        const remaining = campaign.minPurchases - customerStorePurchases;
        const windowLabel = windowDays > 0 ? ` خلال آخر ${windowDays} يوماً` : '';
        res.status(409).json({
          error: `الزبون (${effectiveCustomerRef}) لديه ${customerStorePurchases} زيارات فقط في هذا المتجر${windowLabel}؛ هذا العرض يتطلب ${campaign.minPurchases} زيارات فأكثر (متبقي ${remaining}).`,
        });
        return;
      }
    }

    // Anti-fraud check 2: Prevent duplicate claim on VIP reward campaigns, or same-day duplicate on regular campaigns
    if (normalizedRef) {
      const duplicate = campaignRedemptions.find((r) => {
        if (!r.customerRef || r.customerRef.trim().toLowerCase() !== normalizedRef) return false;
        if (campaign.minPurchases && campaign.minPurchases > 0) return true;
        return r.redeemedAt.startsWith(today);
      });
      if (duplicate) {
        res.status(409).json({
          error:
            campaign.minPurchases && campaign.minPurchases > 0
              ? `استفاد الزبون (${effectiveCustomerRef}) من عرض الولاء هذا مسبقاً.`
              : `تم استخدام هذا المرجع/الزبون (${effectiveCustomerRef}) مسبقاً اليوم لهذه الحملة.`,
        });
        return;
      }
    }

    const updatedCampaign = await repo.incrementCampaignStat(campaign.id, 'redemptions');
    const normalizedToken = `NEARBY:${campaign.id}:${campaign.promoCode.trim().toUpperCase()}${effectiveCustomerRef ? `:${effectiveCustomerRef}` : ''}`;
    const discountAmountIqd =
      typeof parsed.data.discountAmountIqd === 'number' && parsed.data.discountAmountIqd > 0
        ? Math.round(parsed.data.discountAmountIqd)
        : undefined;

    const redemption = await repo.createPromoRedemption({
      campaignId: campaign.id,
      storeId: store.id,
      storeNameAr: store.nameAr,
      campaignNameAr: campaign.nameAr,
      promoCode: campaign.promoCode.trim().toUpperCase(),
      token: normalizedToken,
      discountText: campaign.discountText,
      discountAmountIqd,
      customerRef: effectiveCustomerRef,
      note: parsed.data.note || undefined,
    });

    // Automatically stamp the customer's digital loyalty card for this store
    const loyaltyCard = await repo.upsertLoyaltyStamp(
      store.id,
      effectiveCustomerRef || 'walk-in-user',
      1,
      5
    );

    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'promo.redeemed',
      entityType: 'campaign',
      entityId: String(campaign.id),
      summary: `استرداد قسيمة ${redemption.promoCode} (${redemption.discountText}${discountAmountIqd ? ` · ${discountAmountIqd.toLocaleString()} د.ع` : ''}) لدى ${store.nameAr}.`,
    });

    res.status(201).json({ redemption, campaign: updatedCampaign ?? campaign, loyaltyCard });
  });

  // Subscriptions, Invoices & Server-Verified Payments
  app.post('/api/subscriptions/checkout', async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      merchantId: z.number().int().positive(),
      merchantNameAr: z.string().min(2),
      planId: z.number().int().positive(),
      couponCode: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات الاشتراك غير صالحة.' });
      return;
    }
    if (!checkMerchantOwnership(req, parsed.data.merchantId)) {
      res.status(403).json({ error: 'لا يمكنك إصدار فاتورة اشتراك لحساب تاجر آخر.' });
      return;
    }
    const plans = await repo.listPlans();
    const plan = plans.find((p) => p.id === parsed.data.planId);
    if (!plan) {
      res.status(404).json({ error: 'الباقة غير موجودة.' });
      return;
    }
    if (!plan.isActive) {
      res.status(409).json({ error: 'هذه الباقة موقوفة حالياً.' });
      return;
    }

    // One-time-only enforcement (e.g. Free Trial plan cannot be claimed twice by the same store/merchant)
    if (plan.oneTimeOnly || plan.priceIqd === 0) {
      const [existingSubs, existingInvs] = await Promise.all([
        repo.listSubscriptions(),
        repo.listInvoices(),
      ]);
      const alreadyUsed =
        existingSubs.some((s) => s.merchantId === parsed.data.merchantId && s.planId === plan.id) ||
        existingInvs.some((i) => i.merchantId === parsed.data.merchantId && i.planId === plan.id);
      if (alreadyUsed) {
        res.status(409).json({
          error: 'لا يحق للمتجر الاشتراك في الباقة المجانية أكثر من مرة واحدة.',
        });
        return;
      }
    }

    let discountIqd = 0;
    let appliedCoupon: string | undefined;
    if (parsed.data.couponCode?.trim()) {
      const code = parsed.data.couponCode.trim().toUpperCase();
      const coupons = await repo.listCoupons();
      const todayStr = new Date().toISOString().slice(0, 10);
      const coupon = coupons.find(
        (c) =>
          c.code === code &&
          c.isActive &&
          c.usedCount < c.maxUses &&
          (!c.expiresAt || c.expiresAt >= todayStr)
      );
      if (!coupon) {
        res.status(400).json({ error: 'كوبون الخصم غير صالح أو منتهي الصلاحية أو استُنفد بالكامل.' });
        return;
      }
      discountIqd = Math.round((plan.priceIqd * coupon.discountPercent) / 100);
      appliedCoupon = coupon.code;
      await repo.updateCoupon(coupon.id, { usedCount: coupon.usedCount + 1 });
    }

    const totalIqd = Math.max(0, plan.priceIqd - discountIqd);
    const now = new Date();
    const ends = new Date(now.getTime() + plan.billingCycleDays * 86400000);

    const subscription = await repo.createSubscription({
      merchantId: parsed.data.merchantId,
      planId: plan.id,
      status: 'active',
      startsAt: now.toISOString(),
      endsAt: ends.toISOString(),
      autoRenew: false,
      couponCode: appliedCoupon,
      discountIqd,
    });

    const invoiceNumber = `INV-BB-${now.getFullYear()}-${String(Math.floor(100 + Math.random() * 899))}`;
    const invoice = await repo.createInvoice({
      invoiceNumber,
      merchantId: parsed.data.merchantId,
      merchantNameAr: parsed.data.merchantNameAr,
      planId: plan.id,
      planNameAr: plan.nameAr,
      subtotalIqd: plan.priceIqd,
      discountIqd,
      totalIqd,
      currency: 'IQD',
      status: totalIqd === 0 ? 'paid' : 'pending',
      paidAt: totalIqd === 0 ? now.toISOString() : undefined,
      dueDate: new Date(now.getTime() + 7 * 86400000).toISOString().slice(0, 10),
    });

    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'invoice.created',
      entityType: 'invoice',
      entityId: String(invoice.id),
      summary: `إصدار فاتورة معلقة ${invoice.invoiceNumber} بمبلغ ${totalIqd.toLocaleString()} د.ع (بانتظار تحقق بوابة الدفع).`,
    });

    res.status(201).json({ subscription, invoice });
  });

  app.post('/api/payments/verify-webhook', async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      invoiceId: z.number().int().positive(),
      gateway: z.enum(['zaincash', 'qicard', 'manual_verified']),
      gatewayTxRef: z.string().min(4).max(120),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات التحقق من الدفع غير مكتملة.' });
      return;
    }
    const invoice = await repo.findInvoiceById(parsed.data.invoiceId);
    if (!invoice) {
      res.status(404).json({ error: 'الفاتورة غير موجودة.' });
      return;
    }
    if (invoice.status === 'paid') {
      res.status(409).json({ error: 'الفاتورة مدفوعة ومؤكدة مسبقاً.' });
      return;
    }
    const payment = await repo.createPayment({
      invoiceId: invoice.id,
      merchantId: invoice.merchantId,
      gateway: parsed.data.gateway,
      gatewayTxRef: parsed.data.gatewayTxRef.trim(),
      amountIqd: invoice.totalIqd,
      currency: invoice.currency,
      status: 'verified',
      verifiedAt: new Date().toISOString(),
    });
    const updatedInvoice = await repo.updateInvoice(invoice.id, {
      status: 'paid',
      paidAt: new Date().toISOString(),
    });
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'payment.verified',
      entityType: 'payment',
      entityId: String(payment.id),
      summary: `تأكيد دفع الفاتورة ${invoice.invoiceNumber} عبر ${parsed.data.gateway} (${parsed.data.gatewayTxRef}).`,
    });
    res.json({ payment, invoice: updatedInvoice });
  });

  // Independent Geofencing Engine Evaluation
  app.post('/api/geofence/evaluate', async (req: Request, res: Response) => {
    const schema = z.object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      platform: z.enum(['android', 'ios']).default('android'),
      jitterMeters: z.number().min(0).max(150).default(0),
      simulatedDay: z.number().int().min(0).max(6).optional(),
      simulatedTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      simulatedDate: z.string().optional(),
      ignoreCooldown: z.boolean().default(false),
      dispatch: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'إحداثيات أو معلمات المحاكاة غير صالحة.' });
      return;
    }

    const [stores, campaigns, userPrefs, recentEvents, settings] = await Promise.all([
      repo.listStores(),
      repo.listCampaigns(),
      repo.getPrivacyPrefs(0),
      repo.listNotificationEvents(100),
      repo.getSettings(),
    ]);

    const result = evaluateGeofences({
      userLat: parsed.data.lat,
      userLng: parsed.data.lng,
      platform: parsed.data.platform,
      jitterMeters: parsed.data.jitterMeters,
      simulatedDay: parsed.data.simulatedDay,
      simulatedTime: parsed.data.simulatedTime,
      simulatedDate: parsed.data.simulatedDate,
      ignoreCooldown: parsed.data.ignoreCooldown,
      stores,
      campaigns,
      userPrefs,
      recentEvents,
      settings,
    });

    let dispatchedEvent = null;
    if (parsed.data.dispatch && result.winner) {
      dispatchedEvent = await repo.createNotificationEvent({
        userId: 0,
        campaignId: result.winner.campaignId,
        storeId: result.winner.storeId,
        storeNameAr: result.winner.storeNameAr,
        distanceMeters: result.winner.distanceMeters,
        channel: parsed.data.platform === 'ios' ? 'apns' : 'fcm',
        deliveryStatus: 'sent',
      });
      await repo.incrementCampaignStat(result.winner.campaignId, 'notificationsSent');
    }

    res.json({ evaluation: result, dispatchedEvent });
  });

  // User Privacy Preferences
  app.get('/api/user/preferences', async (_req: Request, res: Response) => {
    const prefs = await repo.getPrivacyPrefs(0);
    res.json({ prefs });
  });

  app.put('/api/user/preferences', async (req: Request, res: Response) => {
    const schema = z.object({
      locationConsentGranted: z.boolean().optional(),
      backgroundAllowed: z.boolean().optional(),
      nearbyAdsEnabled: z.boolean().optional(),
      pushEnabled: z.boolean().optional(),
      soundEnabled: z.boolean().optional(),
      respectDnd: z.boolean().optional(),
      dailyCap: z.number().int().min(1).max(30).optional(),
      quietStart: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      quietEnd: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      allowedCategoryIds: z.array(z.number().int().positive()).optional(),
      savedCampaignIds: z.array(z.number().int().positive()).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'إعدادات الخصوصية غير صالحة.' });
      return;
    }
    const prefs = await repo.savePrivacyPrefs(0, parsed.data);
    res.json({ prefs });
  });

  app.post('/api/user/delete-data', async (_req: Request, res: Response) => {
    const categories = await repo.listCategories();
    const prefs = await repo.savePrivacyPrefs(0, {
      locationConsentGranted: false,
      backgroundAllowed: false,
      nearbyAdsEnabled: false,
      pushEnabled: false,
      savedCampaignIds: [],
      allowedCategoryIds: categories.map((c) => c.id),
    });
    await repo.appendAuditLog({
      actorEmail: 'user-privacy@nearbyads.iq',
      actorRole: 'user',
      actionType: 'privacy.data_deleted',
      entityType: 'user_preferences',
      entityId: '0',
      summary: 'طلب حذف البيانات وإيقاف أذونات الموقع والإشعارات من تطبيق المستخدم.',
    });
    res.json({ prefs, deleted: true });
  });

  // Merchant Wallet & Iraqi Local Payments (ZainCash / AsiaHawala / QiCard / Bank Transfer)
  app.get('/api/merchant/wallet', async (req: AuthenticatedRequest, res: Response) => {
    const requestedMerchantId = req.query.merchantId ? Number(req.query.merchantId) : undefined;
    const effectiveMerchantId =
      req.auth?.role === 'merchant'
        ? req.auth.merchantId
        : Number.isFinite(requestedMerchantId) && (requestedMerchantId as number) > 0
          ? requestedMerchantId
          : undefined;

    if (req.auth?.role === 'merchant' && requestedMerchantId && requestedMerchantId !== req.auth.merchantId) {
      res.status(403).json({ error: 'لا يمكنك عرض محفظة تاجر آخر.' });
      return;
    }

    const transactions = await repo.listWalletTransactions(effectiveMerchantId);
    const balanceIqd = effectiveMerchantId
      ? await repo.getMerchantWalletBalance(effectiveMerchantId)
      : 0;
    res.json({ transactions, balanceIqd });
  });

  app.post('/api/merchant/wallet/topup', async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      merchantId: z.number().int().positive(),
      merchantNameAr: z.string().trim().min(2).max(150),
      gateway: z.enum(['zaincash', 'asiahawala', 'qicard', 'bank_transfer']),
      amountIqd: z.number().min(5000).max(50_000_000),
      referenceCode: z.string().trim().min(4).max(100),
      note: z.string().trim().max(300).optional(),
      autoApproveSandbox: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'يرجى التحقق من مبلغ الشحن (5,000 د.ع على الأقل) ورقم الحوالة/المرجع.' });
      return;
    }
    if (!checkMerchantOwnership(req, parsed.data.merchantId)) {
      res.status(403).json({ error: 'لا يمكنك شحن محفظة تاجر آخر.' });
      return;
    }
    const existing = await repo.listWalletTransactions(parsed.data.merchantId);
    if (existing.some((tx) => tx.referenceCode.toUpperCase() === parsed.data.referenceCode.toUpperCase())) {
      res.status(409).json({ error: 'رقم الحوالة أو المرجع مُسجّل مسبقاً.' });
      return;
    }

    const approvedNow = Boolean(parsed.data.autoApproveSandbox);
    const transaction = await repo.createWalletTransaction({
      merchantId: parsed.data.merchantId,
      merchantNameAr: parsed.data.merchantNameAr,
      type: 'topup',
      gateway: parsed.data.gateway,
      amountIqd: Math.round(parsed.data.amountIqd),
      referenceCode: parsed.data.referenceCode.toUpperCase(),
      note: parsed.data.note,
      status: approvedNow ? 'approved' : 'pending',
      reviewedBy: approvedNow ? 'sandbox-verifier@nearbyads.iq' : undefined,
      reviewedAt: approvedNow ? new Date().toISOString() : undefined,
    });
    const balanceIqd = await repo.getMerchantWalletBalance(parsed.data.merchantId);
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: approvedNow ? 'wallet.topup_verified' : 'wallet.topup_requested',
      entityType: 'wallet',
      entityId: String(transaction.id),
      summary: `شحن محفظة التاجر ${parsed.data.merchantNameAr} بمبلغ ${transaction.amountIqd.toLocaleString()} د.ع عبر ${parsed.data.gateway} (${transaction.referenceCode}).`,
    });
    res.status(201).json({ transaction, balanceIqd });
  });

  app.post('/api/merchant/wallet/pay-invoice', async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      invoiceId: z.number().int().positive(),
      merchantId: z.number().int().positive(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات الفاتورة أو التاجر غير صالحة.' });
      return;
    }
    if (!checkMerchantOwnership(req, parsed.data.merchantId)) {
      res.status(403).json({ error: 'لا يمكنك دفع فاتورة تاجر آخر.' });
      return;
    }
    const invoice = await repo.findInvoiceById(parsed.data.invoiceId);
    if (!invoice || invoice.merchantId !== parsed.data.merchantId) {
      res.status(404).json({ error: 'الفاتورة غير موجودة لهذا التاجر.' });
      return;
    }
    if (invoice.status === 'paid') {
      res.status(409).json({ error: 'تم تسديد هذه الفاتورة مسبقاً.' });
      return;
    }
    const currentBalance = await repo.getMerchantWalletBalance(parsed.data.merchantId);
    if (currentBalance < invoice.totalIqd) {
      res.status(409).json({
        error: `رصيد المحفظة غير كافٍ (${currentBalance.toLocaleString()} د.ع). المطلوب: ${invoice.totalIqd.toLocaleString()} د.ع.`,
      });
      return;
    }

    const txRef = `WALLET-INV-${invoice.invoiceNumber}`;
    const transaction = await repo.createWalletTransaction({
      merchantId: parsed.data.merchantId,
      merchantNameAr: invoice.merchantNameAr,
      type: 'invoice_payment',
      gateway: 'wallet_debit',
      amountIqd: invoice.totalIqd,
      referenceCode: txRef,
      note: `تسديد الفاتورة ${invoice.invoiceNumber} (${invoice.planNameAr}) من رصيد المحفظة.`,
      invoiceId: invoice.id,
      status: 'approved',
      reviewedBy: 'wallet-ledger@nearbyads.iq',
      reviewedAt: new Date().toISOString(),
    });
    const payment = await repo.createPayment({
      invoiceId: invoice.id,
      merchantId: invoice.merchantId,
      gateway: 'manual_verified',
      gatewayTxRef: txRef,
      amountIqd: invoice.totalIqd,
      currency: invoice.currency,
      status: 'verified',
      verifiedAt: new Date().toISOString(),
    });
    const updatedInvoice = await repo.updateInvoice(invoice.id, {
      status: 'paid',
      paidAt: new Date().toISOString(),
    });
    const balanceIqd = await repo.getMerchantWalletBalance(parsed.data.merchantId);
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'wallet.invoice_paid',
      entityType: 'invoice',
      entityId: String(invoice.id),
      summary: `تسديد الفاتورة ${invoice.invoiceNumber} من محفظة التاجر (${invoice.totalIqd.toLocaleString()} د.ع).`,
    });
    res.json({ transaction, invoice: updatedInvoice, payment, balanceIqd });
  });

  app.patch('/api/admin/wallet/:id', requireAuth, requireRole(['super_admin', 'finance_admin']), async (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    const schema = z.object({
      status: z.enum(['approved', 'rejected']),
      note: z.string().trim().max(300).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'حالة المراجعة غير صالحة.' });
      return;
    }
    const existing = await repo.findWalletTransactionById(id);
    if (!existing) {
      res.status(404).json({ error: 'طلب الشحن غير موجود.' });
      return;
    }
    const actor = actorInfo(req);
    const updated = await repo.updateWalletTransaction(id, {
      status: parsed.data.status,
      note: parsed.data.note ?? existing.note,
      reviewedBy: actor.email,
      reviewedAt: new Date().toISOString(),
    });
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: `wallet.${parsed.data.status}`,
      entityType: 'wallet',
      entityId: String(id),
      summary: `${parsed.data.status === 'approved' ? 'اعتماد' : 'رفض'} طلب شحن محفظة التاجر ${existing.merchantNameAr} بمبلغ ${existing.amountIqd.toLocaleString()} د.ع.`,
    });
    res.json({ transaction: updated });
  });

  // Complaints & Support Tickets
  app.post('/api/complaints', async (req: Request, res: Response) => {
    const schema = z.object({
      campaignId: z.number().int().positive(),
      reasonCategory: z.string().min(2).max(100),
      details: z.string().min(5).max(800),
      priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
      reporterName: z.string().trim().min(2).max(100).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'يرجى توضيح سبب الإبلاغ والتفاصيل.' });
      return;
    }
    const campaign = await repo.findCampaignById(parsed.data.campaignId);
    const store = campaign ? await repo.findStoreById(campaign.storeId) : null;
    const complaint = await repo.createComplaint({
      reporterName: parsed.data.reporterName || 'مستخدم مجهول (حماية الخصوصية)',
      campaignId: parsed.data.campaignId,
      storeNameAr: store?.nameAr ?? 'متجر غير معروف',
      reasonCategory: parsed.data.reasonCategory,
      details: parsed.data.details,
      priority: parsed.data.priority ?? 'normal',
      status: 'open',
      updatedAt: new Date().toISOString(),
    });
    res.status(201).json({ complaint });
  });

  app.patch('/api/complaints/:id', requireAuth, requireRole(['super_admin', 'moderator']), async (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    const schema = z.object({
      status: z.enum(['open', 'investigating', 'resolved', 'dismissed']),
      resolutionNote: z.string().max(500).optional(),
      adminReply: z.string().max(800).optional(),
      priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'حالة التذكرة أو بيانات الرد غير صالحة.' });
      return;
    }
    const actor = actorInfo(req);
    const nowIso = new Date().toISOString();
    const updated = await repo.updateComplaint(id, {
      ...parsed.data,
      repliedBy: parsed.data.adminReply ? actor.email : undefined,
      repliedAt: parsed.data.adminReply ? nowIso : undefined,
      updatedAt: nowIso,
    });
    if (!updated) {
      res.status(404).json({ error: 'البلاغ أو التذكرة غير موجودة.' });
      return;
    }
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'complaint.updated',
      entityType: 'complaint',
      entityId: String(id),
      summary: `تحديث تذكرة الدعم رقم ${id} إلى ${parsed.data.status}${parsed.data.adminReply ? ' مع إرسال رد.' : '.'}`,
    });
    res.json({ complaint: updated });
  });

  // System Settings (Super Admin Guarded)
  app.patch('/api/settings', requireAuth, requireRole(['super_admin']), async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      defaultUserDailyCap: z.number().int().min(1).max(30).optional(),
      defaultCooldownMinutes: z.number().int().min(15).max(2880).optional(),
      minIosRecommendedRadius: z.number().int().min(100).max(1000).optional(),
      defaultHysteresisMeters: z.number().int().min(5).max(100).optional(),
      operatingExpensesMonthlyIqd: z.number().min(0).max(50_000_000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'قيم الإعدادات غير صالحة.' });
      return;
    }
    const settings = await repo.updateSettings(parsed.data);
    const actor = actorInfo(req);
    await repo.appendAuditLog({
      actorEmail: actor.email,
      actorRole: actor.role,
      actionType: 'settings.updated',
      entityType: 'system_settings',
      entityId: 'global',
      summary: 'تحديث الإعدادات العامة لمحرك الإعلانات والحدود اليومية.',
    });
    res.json({ settings });
  });

  // Allowlisted Database & PHP Export Bundle
  app.get('/api/exports/files', (_req: Request, res: Response) => {
    const files = EXPORT_ALLOWLIST.map((entry) => {
      const resolved = path.resolve(DB_EXPORT_ROOT, entry.relPath);
      // Strict path confinement check
      if (!resolved.startsWith(DB_EXPORT_ROOT + path.sep) || !fs.existsSync(resolved)) {
        return null;
      }
      const content = fs.readFileSync(resolved, 'utf8');
      return {
        ...entry,
        fileName: path.basename(entry.relPath),
        sizeBytes: Buffer.byteLength(content, 'utf8'),
        content,
      };
    }).filter(Boolean);

    res.json({ files });
  });

  // One-click ready-to-unzip XAMPP deployment bundle
  app.get('/api/exports/xampp-bundle.zip', async (_req: Request, res: Response) => {
    try {
      const zip = new JSZip();
      const map: Array<{ src: string; dest: string }> = [
        { src: 'xampp/.htaccess', dest: 'nearby-ads/.htaccess' },
        { src: 'xampp/install.php', dest: 'nearby-ads/install.php' },
        { src: 'xampp/dashboard.php', dest: 'nearby-ads/dashboard.php' },
        { src: 'xampp/cashier.php', dest: 'nearby-ads/cashier.php' },
        { src: 'xampp/config.local.php', dest: 'nearby-ads/config.local.php' },
        { src: 'php-api/config.php', dest: 'nearby-ads/config.php' },
        { src: 'php-api/db.php', dest: 'nearby-ads/db.php' },
        { src: 'php-api/auth.php', dest: 'nearby-ads/auth.php' },
        { src: 'php-api/geofence_engine.php', dest: 'nearby-ads/geofence_engine.php' },
        { src: 'php-api/index.php', dest: 'nearby-ads/index.php' },
        { src: 'xampp/001_schema_mariadb.sql', dest: 'nearby-ads/sql/001_schema_mariadb.sql' },
        { src: 'mysql/002_seed_hilla.sql', dest: 'nearby-ads/sql/002_seed_hilla.sql' },
        { src: 'xampp/001_schema_mariadb.sql', dest: 'sql/001_schema_mariadb.sql' },
        { src: 'mysql/002_seed_hilla.sql', dest: 'sql/002_seed_hilla.sql' },
        { src: 'mysql/001_schema.sql', dest: 'sql/001_schema_mysql8.sql' },
        { src: 'postgres/001_schema.sql', dest: 'sql/001_schema_postgres.sql' },
        { src: 'postgres/002_seed_hilla.sql', dest: 'sql/002_seed_postgres.sql' },
        { src: 'xampp/XAMPP_SETUP_AR.md', dest: 'XAMPP_SETUP_AR.md' },
        { src: 'MIGRATION_GUIDE.md', dest: 'MIGRATION_GUIDE.md' },
      ];

      for (const item of map) {
        const resolved = path.resolve(DB_EXPORT_ROOT, item.src);
        if (resolved.startsWith(DB_EXPORT_ROOT + path.sep) && fs.existsSync(resolved)) {
          zip.file(item.dest, fs.readFileSync(resolved, 'utf8'));
        }
      }
      // Prevent script execution inside uploaded images directory on Apache/XAMPP
      zip.file(
        'nearby-ads/uploads/.htaccess',
        "Options -Indexes -ExecCGI\n<FilesMatch \"\\.(php|phtml|php5|php7|phar|htaccess)$\">\n  Require all denied\n</FilesMatch>\n"
      );

      const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="nearby-ads-xampp.zip"');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buf);
    } catch (err) {
      console.error('ZIP export failed:', err);
      res.status(500).json({ error: 'تعذر تجهيز ملف ZIP لحزمة XAMPP.' });
    }
  });

  // Vite dev middleware vs static production dist
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Nearby Ads server listening on http://0.0.0.0:${PORT} (DB_DRIVER=${repo.driverName})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Nearby Ads server:', err);
  process.exit(1);
});
