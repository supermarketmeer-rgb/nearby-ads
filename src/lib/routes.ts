export type WorkspaceKey = 'merchant' | 'admin' | 'mobile' | 'geofence' | 'feasibility';

export type AppRoute =
  | { view: 'workspace'; workspace: WorkspaceKey }
  | { view: 'merchant-auth'; mode: 'login' | 'register' };

/**
 * Centralized route paths so moving to production (e.g. separate merchant subdomain
 * or standalone merchant portal via VITE_APP_MODE=merchant-only) requires zero code rewrites.
 */
export const ROUTES = {
  merchant: '/merchant',
  merchantLogin: '/merchant/login',
  merchantRegister: '/merchant/register',
  admin: '/admin',
  mobile: '/app',
  geofence: '/geofence',
  feasibility: '/feasibility',
} as const;

export const APP_MODE: 'all' | 'merchant-only' =
  import.meta.env.VITE_APP_MODE === 'merchant-only' ? 'merchant-only' : 'all';

export function resolveRoute(pathname: string): AppRoute {
  const clean = pathname.toLowerCase().replace(/\/+$/, '') || '/';

  if (clean === ROUTES.merchantRegister) {
    return { view: 'merchant-auth', mode: 'register' };
  }
  if (clean === ROUTES.merchantLogin) {
    return { view: 'merchant-auth', mode: 'login' };
  }

  if (APP_MODE === 'merchant-only') {
    return { view: 'workspace', workspace: 'merchant' };
  }

  if (clean === ROUTES.mobile || clean.startsWith(`${ROUTES.mobile}/`)) {
    return { view: 'workspace', workspace: 'mobile' };
  }
  if (clean === ROUTES.admin || clean.startsWith(`${ROUTES.admin}/`)) {
    return { view: 'workspace', workspace: 'admin' };
  }
  if (clean === ROUTES.geofence) return { view: 'workspace', workspace: 'geofence' };
  if (clean === ROUTES.feasibility) return { view: 'workspace', workspace: 'feasibility' };

  return { view: 'workspace', workspace: 'merchant' };
}

export function workspaceToPath(workspace: WorkspaceKey): string {
  switch (workspace) {
    case 'merchant':
      return ROUTES.merchant;
    case 'admin':
      return ROUTES.admin;
    case 'mobile':
      return ROUTES.mobile;
    case 'geofence':
      return ROUTES.geofence;
    case 'feasibility':
      return ROUTES.feasibility;
  }
}
