import type { ApprovalStatus, CampaignStatus, ComplaintStatus, InvoiceStatus } from '../../shared/types.ts';

export function formatIqd(amount: number): string {
  return `${Math.round(amount).toLocaleString('en-US')} د.ع`;
}

export function formatMeters(meters: number): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(2)} كم`;
  }
  return `${Math.round(meters)} م`;
}

export function formatDateAr(iso: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  return date.toLocaleDateString('ar-IQ', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export const DAY_LABELS_AR: Record<number, string> = {
  0: 'الأحد',
  1: 'الاثنين',
  2: 'الثلاثاء',
  3: 'الأربعاء',
  4: 'الخميس',
  5: 'الجمعة',
  6: 'السبت',
};

export const APPROVAL_STATUS_LABEL: Record<ApprovalStatus, { text: string; color: string }> = {
  approved: { text: 'معتمد', color: 'text-emerald-700 dark:text-emerald-400' },
  pending: { text: 'قيد المراجعة', color: 'text-amber-700 dark:text-amber-400' },
  rejected: { text: 'مرفوض', color: 'text-red-700 dark:text-red-400' },
  suspended: { text: 'موقوف', color: 'text-slate-600 dark:text-slate-400' },
};

export const CAMPAIGN_STATUS_LABEL: Record<CampaignStatus, { text: string; color: string }> = {
  active: { text: 'فعالة', color: 'text-emerald-700 dark:text-emerald-400' },
  pending_review: { text: 'بانتظار المراجعة', color: 'text-amber-700 dark:text-amber-400' },
  paused: { text: 'متوقفة مؤقتاً', color: 'text-slate-600 dark:text-slate-400' },
  rejected: { text: 'مرفوضة', color: 'text-red-700 dark:text-red-400' },
  draft: { text: 'مسودة', color: 'text-slate-500 dark:text-slate-400' },
  ended: { text: 'منتهية', color: 'text-slate-500 dark:text-slate-400' },
};

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, { text: string; color: string }> = {
  paid: { text: 'مدفوعة ومؤكدة', color: 'text-emerald-700 dark:text-emerald-400' },
  pending: { text: 'بانتظار الدفع', color: 'text-amber-700 dark:text-amber-400' },
  overdue: { text: 'متأخرة', color: 'text-red-700 dark:text-red-400' },
  void: { text: 'ملغاة', color: 'text-slate-500 dark:text-slate-400' },
};

export const COMPLAINT_STATUS_LABEL: Record<ComplaintStatus, { text: string; color: string }> = {
  open: { text: 'مفتوح', color: 'text-red-700 dark:text-red-400' },
  investigating: { text: 'قيد التحقق', color: 'text-amber-700 dark:text-amber-400' },
  resolved: { text: 'تمت المعالجة', color: 'text-emerald-700 dark:text-emerald-400' },
  dismissed: { text: 'مغلق', color: 'text-slate-500 dark:text-slate-400' },
};
