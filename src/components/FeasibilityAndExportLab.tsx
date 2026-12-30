import { useEffect, useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Copy, Download, Database, FileCode2, Package } from 'lucide-react';
import { api, XAMPP_ZIP_URL, type ExportFileItem } from '../lib/api.ts';
import { formatIqd } from '../lib/format.ts';

interface FeasibilityAndExportLabProps {
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

type ScenarioKey = 'conservative' | 'moderate' | 'optimistic';

const SCENARIO_PRESETS: Record<
  ScenarioKey,
  {
    label: string;
    merchantsMonth12: number;
    arpuIqd: number;
    devCapexIqd: number;
    monthlyInfraIqd: number;
    monthlyMaintenanceIqd: number;
    monthlyMarketingIqd: number;
    cacUserIqd: number;
    usersTarget: number;
  }
> = {
  conservative: {
    label: 'متحفظ',
    merchantsMonth12: 35,
    arpuIqd: 55000,
    devCapexIqd: 22000000,
    monthlyInfraIqd: 450000,
    monthlyMaintenanceIqd: 500000,
    monthlyMarketingIqd: 450000,
    cacUserIqd: 800,
    usersTarget: 3500,
  },
  moderate: {
    label: 'متوسط',
    merchantsMonth12: 85,
    arpuIqd: 72000,
    devCapexIqd: 26000000,
    monthlyInfraIqd: 650000,
    monthlyMaintenanceIqd: 750000,
    monthlyMarketingIqd: 800000,
    cacUserIqd: 650,
    usersTarget: 12000,
  },
  optimistic: {
    label: 'متفائل',
    merchantsMonth12: 180,
    arpuIqd: 90000,
    devCapexIqd: 32000000,
    monthlyInfraIqd: 1200000,
    monthlyMaintenanceIqd: 1100000,
    monthlyMarketingIqd: 1400000,
    cacUserIqd: 500,
    usersTarget: 30000,
  },
};

export function FeasibilityAndExportLab({ onNotify }: FeasibilityAndExportLabProps) {
  const [section, setSection] = useState<'feasibility' | 'exports'>('feasibility');
  const [scenario, setScenario] = useState<ScenarioKey>('moderate');
  const [params, setParams] = useState(SCENARIO_PRESETS.moderate);

  const [exportFiles, setExportFiles] = useState<ExportFileItem[]>([]);
  const [selectedFileId, setSelectedFileId] = useState<string>('xampp-schema');
  const [loadingExports, setLoadingExports] = useState(false);

  const applyScenario = (key: ScenarioKey) => {
    setScenario(key);
    setParams(SCENARIO_PRESETS[key]);
  };

  useEffect(() => {
    if (section !== 'exports' || exportFiles.length > 0) return;
    setLoadingExports(true);
    api
      .getExportFiles()
      .then((res) => {
        setExportFiles(res.files);
        if (res.files[0]) setSelectedFileId(res.files[0].id);
      })
      .catch(() => onNotify('تعذر تحميل ملفات التصدير.', 'error'))
      .finally(() => setLoadingExports(false));
  }, [section, exportFiles.length, onNotify]);

  const model = useMemo(() => {
    const fixedMonthlyOpEx =
      params.monthlyInfraIqd + params.monthlyMaintenanceIqd + params.monthlyMarketingIqd;
    const breakEvenMerchants = Math.ceil(fixedMonthlyOpEx / Math.max(1, params.arpuIqd));

    let cumulativeProfit = -params.devCapexIqd - params.usersTarget * params.cacUserIqd * 0.25;
    let paybackMonth: number | null = null;

    const months = Array.from({ length: 18 }, (_, i) => {
      const m = i + 1;
      const ramp = Math.min(1, Math.pow(m / 12, 0.85));
      const activeMerchants = Math.max(5, Math.round(params.merchantsMonth12 * (m <= 12 ? ramp : 1 + (m - 12) * 0.05)));
      const revenue = activeMerchants * params.arpuIqd;
      const net = revenue - fixedMonthlyOpEx;
      cumulativeProfit += net;
      if (paybackMonth === null && cumulativeProfit >= 0) {
        paybackMonth = m;
      }
      return {
        month: `ش${m}`,
        الإيرادات: revenue,
        التكاليف: fixedMonthlyOpEx,
        صافي: net,
        تراكمي: cumulativeProfit,
      };
    });

    const m12 = months[11];
    return {
      fixedMonthlyOpEx,
      breakEvenMerchants,
      month12Revenue: m12.الإيرادات,
      month12Net: m12.صافي,
      paybackMonth,
      totalInitialInvestment: params.devCapexIqd + params.usersTarget * params.cacUserIqd * 0.25,
      months,
    };
  }, [params]);

  const selectedFile = exportFiles.find((f) => f.id === selectedFileId) ?? exportFiles[0];

  const handleDownload = (file: ExportFileItem) => {
    const blob = new Blob([file.content], { type: `${file.mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.fileName;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`تم تنزيل ${file.fileName}`, 'success');
  };

  const handleCopyFile = async (file: ExportFileItem) => {
    try {
      await navigator.clipboard.writeText(file.content);
      onNotify(`تم نسخ محتوى ${file.fileName}`, 'success');
    } catch {
      onNotify('تعذر النسخ التلقائي — استخدم زر التنزيل.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            دراسة الجدوى الاقتصادية وحزمة التصدير PHP / MySQL
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            نموذج مالي تقديري قابل للتعديل بالكامل (3 سيناريوهات لمدينة الحلة) بالإضافة إلى ملفات الترحيل المستقلة إلى MySQL 8.0 وPostgreSQL وPHP 8.2.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg w-fit border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setSection('feasibility')}
            className={`px-4 py-2 text-xs font-medium rounded-md whitespace-nowrap ${
              section === 'feasibility' ? 'bg-white dark:bg-slate-800 shadow-sm' : 'text-slate-500'
            }`}
          >
            الجدوى الاقتصادية
          </button>
          <button
            type="button"
            onClick={() => setSection('exports')}
            className={`px-4 py-2 text-xs font-medium rounded-md whitespace-nowrap ${
              section === 'exports' ? 'bg-white dark:bg-slate-800 shadow-sm' : 'text-slate-500'
            }`}
          >
            تصدير SQL وPHP 8.2
          </button>
        </div>
      </div>

      {section === 'feasibility' ? (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg w-fit">
              {(Object.keys(SCENARIO_PRESETS) as ScenarioKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => applyScenario(key)}
                  className={`px-4 py-1.5 text-xs font-medium rounded-md ${
                    scenario === key
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                  }`}
                >
                  سيناريو {SCENARIO_PRESETS[key].label}
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500">
              جميع الأرقام تقديرية لأغراض التخطيط المالي ولا تُعد أرباحاً مضمونة.
            </p>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
              <div className="text-xs text-slate-500">نقطة التعادل الشهرية</div>
              <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-teal-700 dark:text-teal-400">
                {model.breakEvenMerchants} محلاً
              </div>
              <div className="mt-1 text-xs text-slate-500">لتغطية المصروفات الشهرية</div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
              <div className="text-xs text-slate-500">إيرادات الشهر 12</div>
              <div className="mt-2 text-xl font-semibold font-mono tabular-nums">
                {formatIqd(model.month12Revenue)}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                التكلفة الشهرية: {formatIqd(model.fixedMonthlyOpEx)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
              <div className="text-xs text-slate-500">صافي ربح الشهر 12</div>
              <div
                className={`mt-2 text-xl font-semibold font-mono tabular-nums ${
                  model.month12Net >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
                }`}
              >
                {formatIqd(model.month12Net)}
              </div>
              <div className="mt-1 text-xs text-slate-500">قبل الضرائب</div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
              <div className="text-xs text-slate-500">فترة استرداد رأس المال</div>
              <div className="mt-2 text-2xl font-semibold font-mono tabular-nums">
                {model.paybackMonth ? `${model.paybackMonth} شهراً` : '> 18 شهراً'}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                استثمار أولي: {formatIqd(model.totalInitialInvestment)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <div className="xl:col-span-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3 text-xs">
              <h2 className="text-sm font-semibold">تعديل الافتراضات المالية (IQD)</h2>
              {[
                { key: 'merchantsMonth12', label: 'عدد المحلات المشتركة بالشهر 12', step: 5 },
                { key: 'arpuIqd', label: 'متوسط الاشتراك الشهري لكل محل', step: 5000 },
                { key: 'devCapexIqd', label: 'تكلفة تطوير التطبيقين والبوابات', step: 1000000 },
                { key: 'monthlyInfraIqd', label: 'تكلفة الخوادم والخرائط شهرياً', step: 50000 },
                { key: 'monthlyMaintenanceIqd', label: 'تكلفة الصيانة والتحديثات شهرياً', step: 50000 },
                { key: 'monthlyMarketingIqd', label: 'ميزانية التسويق في الحلة شهرياً', step: 100000 },
                { key: 'cacUserIqd', label: 'تكلفة اكتساب المستخدم الواحد', step: 100 },
                { key: 'usersTarget', label: 'هدف المستخدمين الفعليين', step: 500 },
              ].map((field) => {
                const k = field.key as keyof typeof params;
                return (
                  <div key={field.key} className="flex items-center justify-between gap-2">
                    <label className="text-slate-600 dark:text-slate-400">{field.label}</label>
                    <input
                      type="number"
                      step={field.step}
                      min={0}
                      value={params[k]}
                      onChange={(e) => setParams((p) => ({ ...p, [k]: Math.max(0, Number(e.target.value)) }))}
                      className="w-32 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono tabular-nums text-left"
                    />
                  </div>
                );
              })}
            </div>

            <div className="xl:col-span-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
              <h2 className="text-sm font-semibold">توقعات الإيرادات مقابل التكاليف التشغيلية (18 شهراً)</h2>
              <div className="h-[340px] w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={model.months} margin={{ top: 10, right: 20, left: 20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.25} />
                    <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="#64748b" />
                    <YAxis
                      tick={{ fontSize: 11 }}
                      stroke="#64748b"
                      tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`}
                    />
                    <Tooltip formatter={(val) => formatIqd(Number(val))} />
                    <Line type="monotone" dataKey="الإيرادات" stroke="#0f766e" strokeWidth={2.5} dot={false} />
                    <Line type="monotone" dataKey="التكاليف" stroke="#d97706" strokeWidth={2} strokeDasharray="4 4" dot={false} />
                    <Line type="monotone" dataKey="صافي" stroke="#2563eb" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <p className="text-xs text-slate-500">
                يعتمد نموذج الإيرادات على اشتراكات المحلات والحملات المدفوعة دون أي اعتماد على Google Ads أو Meta Ads، كما يمكن تقليل تكلفة الخرائط باستخدام OpenStreetMap.
              </p>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-lg border border-teal-200 dark:border-teal-900 bg-teal-50/60 dark:bg-teal-950/30 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="space-y-1">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Package className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                حزمة التشغيل الكاملة على XAMPP (PHP 8.2 + MariaDB)
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                ملف ZIP واحد يحتوي واجهة PHP 8.2 الكاملة، المصادقة JWT، محرك Geofencing، ملف الحماية <span className="font-mono">.htaccess</span>، ومخططات MariaDB / MySQL 8.0 / PostgreSQL مع دليل التنصيب في <span className="font-mono">C:\xampp\htdocs</span>.
              </p>
            </div>
            <a
              href={XAMPP_ZIP_URL}
              download="nearby-ads-xampp.zip"
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-4 py-2.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
            >
              <Download className="w-4 h-4" />
              تنزيل حزمة XAMPP الكاملة (ZIP)
            </a>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <div className="xl:col-span-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold flex items-center gap-2">
              <Database className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              ملفات الترحيل المستقل
            </div>
            {loadingExports ? (
              <p className="p-4 text-xs text-slate-500">جاري قراءة الملفات...</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {exportFiles.map((file) => (
                  <button
                    key={file.id}
                    type="button"
                    onClick={() => setSelectedFileId(file.id)}
                    className={`w-full text-right px-4 py-3 transition-colors hover:bg-slate-50 dark:hover:bg-slate-900/50 ${
                      selectedFile?.id === file.id ? 'bg-teal-50 dark:bg-teal-950/30' : ''
                    }`}
                  >
                    <div className="text-xs font-medium text-slate-900 dark:text-slate-100">{file.labelAr}</div>
                    <div className="text-[11px] font-mono text-slate-500 mt-0.5 flex items-center justify-between">
                      <span>{file.relPath}</span>
                      <span>{(file.sizeBytes / 1024).toFixed(1)} KB</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="xl:col-span-8 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden flex flex-col">
            {selectedFile ? (
              <>
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <FileCode2 className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                    <span>{selectedFile.labelAr}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopyFile(selectedFile)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Copy className="w-3.5 h-3.5" /> نسخ
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownload(selectedFile)}
                      className="inline-flex items-center gap-1 rounded-md bg-teal-700 hover:bg-teal-800 text-white px-3 py-1.5 text-xs font-medium"
                    >
                      <Download className="w-3.5 h-3.5" /> تنزيل
                    </button>
                  </div>
                </div>
                <pre
                  dir="ltr"
                  className="p-4 text-xs leading-relaxed overflow-auto max-h-[540px] bg-slate-950 text-slate-100 font-mono text-left"
                >
                  {selectedFile.content}
                </pre>
              </>
            ) : (
              <p className="p-6 text-xs text-slate-500">اختر ملفاً من القائمة للمعاينة أو التنزيل.</p>
            )}
          </div>
          </div>
        </div>
      )}
    </div>
  );
}
