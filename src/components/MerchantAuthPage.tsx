import { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, LogIn, ShieldCheck, Store, UserPlus } from 'lucide-react';
import type { SafeUser } from '../../shared/types.ts';
import { api, setAuthToken } from '../lib/api.ts';
import { APP_MODE, ROUTES } from '../lib/routes.ts';

interface MerchantAuthPageProps {
  mode: 'login' | 'register';
  currentUser: SafeUser | null;
  onAuthSuccess: (user: SafeUser) => Promise<void>;
  onNavigate: (path: string) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const ONBOARDING_STEPS = [
  {
    title: '1. إنشاء حساب التاجر',
    desc: 'سجّل بياناتك الأساسية ليتم إنشاء مساحة معزولة وآمنة خاصة بمنشأتك.',
  },
  {
    title: '2. إضافة المتجر وتحديد الموقع',
    desc: 'أدخل تفاصيل المحل والفروع وحدد موقعك الجغرافي بدقة على الخريطة.',
  },
  {
    title: '3. موافقة الإدارة والباقة',
    desc: 'بعد اعتماد المتجر، اختر الباقة المناسبة بالدينار العراقي وسدّد عبر ZainCash أو QiCard.',
  },
  {
    title: '4. إطلاق الحملات الجغرافية',
    desc: 'ابدأ بإرسال عروضك للمستخدمين القريبين وتابع قسائم QR والتقارير مباشرة.',
  },
];

export function MerchantAuthPage({
  mode,
  currentUser,
  onAuthSuccess,
  onNavigate,
  onNotify,
}: MerchantAuthPageProps) {
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('0780');
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setPassword('');
  }, [mode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res =
        mode === 'login'
          ? await api.login({ identifier: loginId.trim() || undefined, password })
          : await api.register({
              fullName: fullName.trim(),
              phone: phone.trim(),
              password,
              role: 'merchant',
            });

      setAuthToken(res.token);
      setPassword('');
      onNotify(
        mode === 'login'
          ? `مرحباً ${res.user.fullName}. تم تسجيل الدخول بنجاح.`
          : 'تم إنشاء حساب التاجر بنجاح. يمكنك الآن تسجيل أول محل تجاري لك.',
        'success'
      );
      await onAuthSuccess(res.user);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر إتمام العملية.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl py-4 sm:py-8 space-y-6">
      {/* Top badge */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {currentUser ? (
          <button
            type="button"
            onClick={() => onNavigate(ROUTES.merchant)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 transition-colors"
          >
            <ArrowRight className="w-4 h-4" />
            <span>{APP_MODE === 'merchant-only' ? 'الذهاب إلى لوحة التاجر' : 'العودة إلى لوحة التحكم'}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onNavigate(ROUTES.mobile)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 transition-colors"
          >
            <ArrowRight className="w-4 h-4" />
            <span>تصفح العروض كتطبيق زبون</span>
          </button>
        )}

        <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-200 dark:border-teal-900 bg-teal-50 dark:bg-teal-950/40 px-3 py-1 text-xs font-medium text-teal-800 dark:text-teal-300">
          <Store className="w-3.5 h-3.5" />
          بوابة الدخول الموحدة — Nearby Ads
        </span>
      </div>

      {currentUser && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
          <div className="flex items-center gap-2 text-emerald-900 dark:text-emerald-200">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              أنت مسجّل الدخول حالياً باسم <strong>{currentUser.fullName}</strong>
              {currentUser.phone ? ` (${currentUser.phone})` : ''}.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate(ROUTES.merchant)}
            className="rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-4 py-1.5 text-xs font-medium"
          >
            فتح لوحة التحكم
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-start">
        {/* Auth Card */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 sm:p-7 shadow-sm space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <h1 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
                {mode === 'register' ? (
                  <UserPlus className="w-5 h-5 text-teal-700 dark:text-teal-400" />
                ) : (
                  <LogIn className="w-5 h-5 text-teal-700 dark:text-teal-400" />
                )}
                <span>{mode === 'register' ? 'طلب تسجيل تاجر جديد' : 'تسجيل الدخول الموحد'}</span>
              </h1>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {mode === 'register'
                  ? 'أنشئ حسابك التجاري برقم الهاتف وكلمة المرور فقط.'
                  : 'سجّل الدخول كصاحب محل (رقم الهاتف/الاسم) أو كإدارة مركزية (البريد/الاسم) مع كلمة المرور.'}
              </p>
            </div>

            <div className="inline-flex rounded-lg border border-slate-300 dark:border-slate-700 overflow-hidden text-xs font-medium">
              <button
                type="button"
                onClick={() => onNavigate(ROUTES.merchantRegister)}
                className={`px-3 py-1.5 transition-colors ${
                  mode === 'register'
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                حساب جديد
              </button>
              <button
                type="button"
                onClick={() => onNavigate(ROUTES.merchantLogin)}
                className={`px-3 py-1.5 transition-colors ${
                  mode === 'login'
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                تسجيل الدخول
              </button>
            </div>
          </div>

          <div className="space-y-4">
            {mode === 'register' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    الاسم الكامل / اسم المستخدم
                  </span>
                  <input
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="مثال: علي حسين الكعبي"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    رقم الهاتف (العراق)
                  </span>
                  <input
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="0780..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </label>
              </div>
            ) : (
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  رقم الهاتف أو اسم المستخدم
                </span>
                <input
                  required
                  value={loginId}
                  onChange={(e) => setLoginId(e.target.value)}
                  placeholder="0780... أو اسم المستخدم"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </label>
            )}

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                كلمة المرور {mode === 'register' && '(6 أحرف على الأقل)'}
              </span>
              <input
                required
                type="password"
                minLength={mode === 'register' ? 6 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white px-5 py-2.5 text-sm font-medium transition-colors"
          >
            {busy
              ? 'جاري المعالجة...'
              : mode === 'register'
                ? 'إنشاء حساب التاجر والمتابعة'
                : 'تسجيل الدخول الآمن'}
          </button>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3 flex items-start gap-2 text-xs text-slate-600 dark:text-slate-400">
            <ShieldCheck className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
            <span>
              يتم التحقق في الخادم وعزل بيانات كل تاجر بالكامل لمنع أي وصول غير مصرح به للمتاجر أو الفروع أو الفواتير.
            </span>
          </div>
        </form>

        {/* Onboarding Guide */}
        <aside className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            خطوات الانضمام كتاجر
          </h2>
          <ol className="space-y-3.5">
            {ONBOARDING_STEPS.map((step) => (
              <li key={step.title} className="space-y-0.5">
                <div className="text-xs font-semibold text-teal-800 dark:text-teal-300">
                  {step.title}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {step.desc}
                </p>
              </li>
            ))}
          </ol>
        </aside>
      </div>
    </div>
  );
}
