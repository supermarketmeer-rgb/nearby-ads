import { useCallback, useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import type { SafeUser } from '../shared/types.ts';
import { api, type BootstrapResponse } from './lib/api.ts';
import {
  APP_MODE,
  ROUTES,
  resolveRoute,
  workspaceToPath,
  type AppRoute,
  type WorkspaceKey,
} from './lib/routes.ts';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { FeasibilityAndExportLab } from './components/FeasibilityAndExportLab.tsx';
import { GeofencingLab } from './components/GeofencingLab.tsx';
import { MerchantAuthPage } from './components/MerchantAuthPage.tsx';
import { MerchantPortal } from './components/MerchantPortal.tsx';
import { FullscreenToggleButton, OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton.tsx';
import { UserAppSimulator } from './components/UserAppSimulator.tsx';

const NAV_ITEMS: Array<{ id: WorkspaceKey; label: string }> =
  APP_MODE === 'merchant-only'
    ? [{ id: 'merchant', label: 'بوابة التاجر' }]
    : [
        { id: 'merchant', label: 'أصحاب المحلات' },
        { id: 'admin', label: 'الإدارة المركزية' },
        { id: 'mobile', label: 'تطبيق المستخدم' },
        { id: 'geofence', label: 'مختبر النطاق' },
        { id: 'feasibility', label: 'الجدوى والتصدير' },
      ];

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() => resolveRoute(window.location.pathname));
  const [dark, setDark] = useState(false);
  const [data, setData] = useState<BootstrapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<SafeUser | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: 'success' | 'error' } | null>(null);

  const navigate = useCallback((path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setRoute(resolveRoute(path));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const onPopState = () => setRoute(resolveRoute(window.location.pathname));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Desktop PWA shortcut opens unified Admin/Merchant login; Mobile PWA shortcut stays on /app (Customer App)
  useEffect(() => {
    const isInstalledStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: fullscreen)').matches ||
      window.matchMedia('(display-mode: window-controls-overlay)').matches;
    const isMobileDevice = /android|iphone|ipad|ipod|mobile/i.test(window.navigator.userAgent);
    if (
      isInstalledStandalone &&
      !isMobileDevice &&
      window.location.pathname.toLowerCase().replace(/\/+$/, '') === ROUTES.mobile &&
      !currentUser
    ) {
      navigate(ROUTES.merchantLogin);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isMerchantScoped =
    APP_MODE === 'merchant-only' ||
    currentUser?.role === 'merchant' ||
    currentUser?.role === 'cashier';

  const isPublicCustomerApp = route.view === 'workspace' && route.workspace === 'mobile';
  const requiresUnifiedAuth = !currentUser && !isPublicCustomerApp;

  const active: WorkspaceKey = isMerchantScoped
    ? 'merchant'
    : route.view === 'workspace'
      ? route.workspace
      : 'merchant';
  const isAuthPage = route.view === 'merchant-auth' || requiresUnifiedAuth;
  const authMode: 'login' | 'register' =
    route.view === 'merchant-auth' ? route.mode : 'login';
  const showWorkspaceNav = !isAuthPage && !isMerchantScoped && Boolean(currentUser);

  useEffect(() => {
    if (isMerchantScoped && route.view === 'workspace' && route.workspace !== 'merchant') {
      navigate(ROUTES.merchant);
    }
  }, [isMerchantScoped, route, navigate]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  const notify = useCallback((msg: string, tone: 'success' | 'error' = 'success') => {
    setToast({ msg, tone });
    window.setTimeout(() => {
      setToast((current) => (current?.msg === msg ? null : current));
    }, 3500);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const res = await api.bootstrap();
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الاتصال بالخادم.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div className="min-h-screen overflow-x-hidden bg-slate-50 text-slate-900 dark:bg-[#0B1120] dark:text-slate-100 flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B1120]/95 backdrop-blur">
        <div className="mx-auto max-w-[1400px] px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-6">
          {/* Zone 1: Brand logo + wordmark */}
          <button
            type="button"
            onClick={() => navigate(isPublicCustomerApp && !currentUser ? ROUTES.mobile : ROUTES.merchant)}
            className="inline-flex items-center gap-2 text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            <img src="/pwa-192x192.png" alt="Nearby Ads" className="w-7 h-7 rounded-md object-cover" />
            <span>Nearby Ads</span>
          </button>

          {/* Zone 2: 5 concise single-line nav links (hidden on auth pages or merchant/cashier sessions) */}
          {showWorkspaceNav && (
            <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(workspaceToPath(item.id))}
                  className={`py-1 whitespace-nowrap shrink-0 transition-colors border-b-2 ${
                    active === item.id
                      ? 'border-teal-700 text-teal-700 dark:border-teal-400 dark:text-teal-400'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>
          )}

          {/* Zone 3: Install + Fullscreen + Dark mode */}
          <div className="shrink-0 flex items-center gap-1.5 sm:gap-2">
            <PWAInstallButton />
            <FullscreenToggleButton />
            <button
              type="button"
              onClick={() => setDark((v) => !v)}
              aria-label={dark ? 'الوضع الفاتح' : 'الوضع الداكن'}
              title={dark ? 'الوضع الفاتح' : 'الوضع الداكن'}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 sm:px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              {dark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{dark ? 'فاتح' : 'داكن'}</span>
            </button>
          </div>
        </div>

        {/* Mobile navigation row */}
        {showWorkspaceNav && (
          <nav className="md:hidden flex items-center gap-4 px-4 pb-2.5 overflow-x-auto text-xs font-medium">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(workspaceToPath(item.id))}
                className={`pb-1 whitespace-nowrap shrink-0 border-b-2 ${
                  active === item.id
                    ? 'border-teal-700 text-teal-700 dark:border-teal-400 dark:text-teal-400'
                    : 'border-transparent text-slate-600 dark:text-slate-400'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
        )}
      </header>

      {/* Main Content */}
      <main
        className={`flex-1 mx-auto w-full max-w-[1400px] overflow-x-hidden ${
          isPublicCustomerApp ? 'px-2 sm:px-6 py-3 sm:py-8' : 'px-4 sm:px-6 py-6 sm:py-8'
        }`}
      >
        {isAuthPage ? (
          <MerchantAuthPage
            mode={authMode}
            currentUser={currentUser}
            onAuthSuccess={async (user) => {
              setCurrentUser(user);
              await refresh();
              const isAdminRole =
                user.role === 'super_admin' ||
                user.role === 'moderator' ||
                user.role === 'finance_admin';
              navigate(isAdminRole ? ROUTES.admin : ROUTES.merchant);
            }}
            onNavigate={navigate}
            onNotify={notify}
          />
        ) : loading ? (
          <div className="space-y-4">
            <div className="h-8 w-64 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="h-24 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
              ))}
            </div>
            <div className="h-80 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
          </div>
        ) : error || !data ? (
          <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-6 text-center space-y-3">
            <p className="text-sm text-red-700 dark:text-red-300">{error || 'تعذر تحميل البيانات.'}</p>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                void refresh();
              }}
              className="rounded-lg bg-teal-700 text-white px-4 py-2 text-sm font-medium"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : active === 'merchant' ? (
          <MerchantPortal
            currentUser={currentUser}
            onUserChange={setCurrentUser}
            onNavigate={navigate}
            stores={data.stores}
            campaigns={data.campaigns}
            categories={data.categories}
            cities={data.cities}
            plans={data.plans}
            subscriptions={data.subscriptions}
            invoices={data.invoices}
            promoRedemptions={data.promoRedemptions ?? []}
            branches={data.branches ?? []}
            reviews={data.reviews ?? []}
            loyaltyCards={data.loyaltyCards ?? []}
            onRefresh={refresh}
            onNotify={notify}
          />
        ) : active === 'admin' ? (
          <AdminDashboard
            meta={data.meta}
            currentUser={currentUser}
            onUserChange={setCurrentUser}
            governorates={data.governorates}
            cities={data.cities}
            categories={data.categories}
            plans={data.plans}
            coupons={data.coupons}
            users={data.users}
            stores={data.stores}
            branches={data.branches ?? []}
            campaigns={data.campaigns}
            invoices={data.invoices}
            payments={data.payments}
            subscriptions={data.subscriptions}
            promoRedemptions={data.promoRedemptions ?? []}
            reviews={data.reviews ?? []}
            complaints={data.complaints}
            auditLogs={data.auditLogs}
            settings={data.settings}
            onRefresh={refresh}
            onNotify={notify}
          />
        ) : active === 'mobile' ? (
          <UserAppSimulator
            stores={data.stores}
            campaigns={data.campaigns}
            categories={data.categories}
            userPrefs={data.userPrefs}
            notificationEvents={data.notificationEvents}
            promoRedemptions={data.promoRedemptions ?? []}
            reviews={data.reviews ?? []}
            loyaltyCards={data.loyaltyCards ?? []}
            onRefresh={refresh}
            onNotify={notify}
          />
        ) : active === 'geofence' ? (
          <GeofencingLab
            stores={data.stores}
            campaigns={data.campaigns}
            notificationEvents={data.notificationEvents}
            onRefresh={refresh}
            onNotify={notify}
          />
        ) : (
          <FeasibilityAndExportLab onNotify={notify} />
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 py-4 px-4 sm:px-6 text-xs text-slate-500 dark:text-slate-400">
        <div className="mx-auto max-w-[1400px] flex flex-wrap items-center justify-between gap-2">
          <span>Nearby Ads – الإعلانات القريبة · العراق</span>
          <span>منصة إعلانية جغرافية مستقلة</span>
        </div>
      </footer>

      {/* Subtle Toast */}
      {toast && (
        <div
          role="status"
          className={`nearby-toast fixed bottom-5 left-5 z-50 rounded-lg border px-4 py-2.5 text-sm shadow-sm ${
            toast.tone === 'error'
              ? 'border-red-300 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200'
              : 'border-teal-300 bg-white text-slate-900 dark:border-teal-800 dark:bg-slate-900 dark:text-slate-100'
          }`}
        >
          {toast.msg}
        </div>
      )}
      {/* Offline Mode Banner */}
      <OfflineIndicator />
    </div>
  );
}
