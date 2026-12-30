import { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Navigation, AlertTriangle, Play, Pause, RotateCcw, Clock, Layers } from 'lucide-react';
import type { Campaign, GeofenceEvaluationResult, NotificationEvent, Store } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { formatMeters } from '../lib/format.ts';
import { LeafletMap } from './LeafletMap.tsx';

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

interface GeofencingLabProps {
  stores: Store[];
  campaigns: Campaign[];
  notificationEvents: NotificationEvent[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

interface TransitionLogEntry {
  id: string;
  time: string;
  type: 'ENTER' | 'DWELL_TICK' | 'TRIGGERED' | 'SUPPRESSED' | 'EXIT';
  storeName: string;
  detail: string;
}

// Realistic Al-Hillah commercial route:
// شارع الثورة → جسر الحلة → شارع بابل → حي نادر → الجمعية / شارع 40 → كورنيش شط الحلة
const HILLA_ROUTE_WAYPOINTS: Array<{ name: string; lat: number; lng: number }> = [
  { name: 'شارع الثورة', lat: 32.4806, lng: 44.4289 },
  { name: 'مدخل جسر الحلة', lat: 32.4815, lng: 44.4307 },
  { name: 'جسر الحلة / المركز', lat: 32.4822, lng: 44.4328 },
  { name: 'شارع بابل التجاري', lat: 32.4832, lng: 44.4342 },
  { name: 'حي نادر', lat: 32.4844, lng: 44.4354 },
  { name: 'الجمعية / شارع 40', lat: 32.4856, lng: 44.4335 },
  { name: 'تقاطع الجامعة', lat: 32.4843, lng: 44.4310 },
  { name: 'كورنيش شط الحلة', lat: 32.4829, lng: 44.4294 },
  { name: 'العودة إلى شارع الثورة', lat: 32.4806, lng: 44.4289 },
];

function interpolateRoute(
  points: Array<{ name: string; lat: number; lng: number }>,
  stepsPerSegment = 6
): Array<{ name: string; lat: number; lng: number }> {
  const result: Array<{ name: string; lat: number; lng: number }> = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    for (let s = 0; s < stepsPerSegment; s++) {
      const t = s / stepsPerSegment;
      result.push({
        name: s < stepsPerSegment / 2 ? a.name : b.name,
        lat: Number((a.lat + (b.lat - a.lat) * t).toFixed(6)),
        lng: Number((a.lng + (b.lng - a.lng) * t).toFixed(6)),
      });
    }
  }
  result.push(points[points.length - 1]);
  return result;
}

const LOG_TYPE_META: Record<TransitionLogEntry['type'], { label: string; color: string }> = {
  ENTER: { label: 'دخول النطاق', color: 'text-sky-700 dark:text-sky-400' },
  DWELL_TICK: { label: 'مؤقت المكوث', color: 'text-slate-600 dark:text-slate-400' },
  TRIGGERED: { label: 'تأهيل وإرسال', color: 'text-emerald-700 dark:text-emerald-400' },
  SUPPRESSED: { label: 'حجب / تبريد', color: 'text-amber-700 dark:text-amber-400' },
  EXIT: { label: 'خروج من النطاق', color: 'text-slate-500 dark:text-slate-400' },
};

export function GeofencingLab({
  stores,
  campaigns,
  notificationEvents,
  onRefresh,
  onNotify,
}: GeofencingLabProps) {
  const [userLat, setUserLat] = useState(HILLA_ROUTE_WAYPOINTS[0].lat);
  const [userLng, setUserLng] = useState(HILLA_ROUTE_WAYPOINTS[0].lng);
  const [platform, setPlatform] = useState<'android' | 'ios'>('android');
  const [jitterMeters, setJitterMeters] = useState(12);
  const [simTime, setSimTime] = useState('13:30');
  const [ignoreCooldown, setIgnoreCooldown] = useState(true);
  const [evaluating, setEvaluating] = useState(false);
  const [result, setResult] = useState<GeofenceEvaluationResult | null>(null);

  // Live Route Playback & Dwell Timer
  const routeSamples = useMemo(() => interpolateRoute(HILLA_ROUTE_WAYPOINTS, 6), []);
  const routeCoords = useMemo<[number, number][]>(
    () => HILLA_ROUTE_WAYPOINTS.map((p) => [p.lat, p.lng]),
    []
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2 | 4>(2);
  const [routeIdx, setRouteIdx] = useState(0);
  const [dwellSeconds, setDwellSeconds] = useState(0);
  const [activeZoneName, setActiveZoneName] = useState<string | null>(null);
  const [transitionLogs, setTransitionLogs] = useState<TransitionLogEntry[]>([]);
  const [highlightOverlaps, setHighlightOverlaps] = useState(true);

  const overlapAnalysis = useMemo(() => {
    const items = campaigns
      .map((camp) => {
        const store = stores.find((s) => s.id === camp.storeId);
        return store ? { camp, store } : null;
      })
      .filter((x): x is { camp: Campaign; store: Store } => x !== null);

    const pairs: Array<{
      id: string;
      a: { camp: Campaign; store: Store };
      b: { camp: Campaign; store: Store };
      distanceMeters: number;
      overlapMeters: number;
      sameCategory: boolean;
      severity: 'high' | 'medium' | 'low';
      winnerName: string;
      midLat: number;
      midLng: number;
    }> = [];

    const conflictingIds = new Set<number>();

    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const first = items[i];
        const second = items[j];
        if (first.store.id === second.store.id) continue;

        const dist = haversineMeters(
          first.store.lat,
          first.store.lng,
          second.store.lat,
          second.store.lng
        );
        const overlap = first.camp.radiusMeters + second.camp.radiusMeters - dist;
        if (overlap > 0) {
          conflictingIds.add(first.camp.id);
          conflictingIds.add(second.camp.id);
          const sameCategory = first.store.categoryId === second.store.categoryId;
          const severity: 'high' | 'medium' | 'low' =
            overlap >= 120 || sameCategory ? 'high' : overlap >= 50 ? 'medium' : 'low';
          const winnerName =
            first.camp.priorityScore !== second.camp.priorityScore
              ? first.camp.priorityScore > second.camp.priorityScore
                ? first.store.nameAr
                : second.store.nameAr
              : first.camp.radiusMeters <= second.camp.radiusMeters
                ? first.store.nameAr
                : second.store.nameAr;
          pairs.push({
            id: `${first.camp.id}-${second.camp.id}`,
            a: first,
            b: second,
            distanceMeters: Math.round(dist),
            overlapMeters: Math.round(overlap),
            sameCategory,
            severity,
            winnerName,
            midLat: Number(((first.store.lat + second.store.lat) / 2).toFixed(6)),
            midLng: Number(((first.store.lng + second.store.lng) / 2).toFixed(6)),
          });
        }
      }
    }

    pairs.sort((x, y) => y.overlapMeters - x.overlapMeters);
    return {
      pairs,
      conflictingIds,
      sameCategoryCount: pairs.filter((p) => p.sameCategory).length,
      highCount: pairs.filter((p) => p.severity === 'high').length,
    };
  }, [campaigns, stores]);

  const prevInsideSetRef = useRef<Set<number>>(new Set());
  const activeWinnerIdRef = useRef<number | null>(null);
  const dispatchedIdsRef = useRef<Set<number>>(new Set());
  const dwellRef = useRef(0);
  const evaluatingRef = useRef(false);

  const dwellThreshold = platform === 'ios' ? 20 : 5;

  const pushLog = (
    type: TransitionLogEntry['type'],
    storeName: string,
    detail: string
  ) => {
    const time = new Date().toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setTransitionLogs((prev) => [
      { id: `${Date.now()}-${Math.random()}`, time, type, storeName, detail },
      ...prev.slice(0, 39),
    ]);
  };

  const runEvaluation = async (
    dispatch: boolean,
    lat = userLat,
    lng = userLng,
    fromPlayback = false
  ) => {
    if (fromPlayback && evaluatingRef.current) return;
    evaluatingRef.current = true;
    if (!fromPlayback) setEvaluating(true);
    try {
      const res = await api.evaluateGeofence({
        lat,
        lng,
        platform,
        jitterMeters,
        simulatedTime: simTime,
        ignoreCooldown,
        dispatch,
      });
      const evalData = res.evaluation;
      setResult(evalData);

      // Update zone transition logs
      const nextInside = new Set<number>();
      for (const t of evalData.traces) {
        if (t.checks.withinEffectiveRadius) {
          nextInside.add(t.campaignId);
          if (!prevInsideSetRef.current.has(t.campaignId)) {
            pushLog(
              'ENTER',
              t.storeNameAr,
              `دخول نطاق ${formatMeters(t.radiusMeters)} (المسافة ${formatMeters(t.distanceMeters)})`
            );
          }
        } else if (prevInsideSetRef.current.has(t.campaignId)) {
          pushLog(
            'EXIT',
            t.storeNameAr,
            `خروج من النطاق (المسافة ${formatMeters(t.distanceMeters)})`
          );
        }
      }
      prevInsideSetRef.current = nextInside;

      // Update Dwell Timer for winning candidate
      const winner = evalData.winner;
      if (winner) {
        setActiveZoneName(winner.storeNameAr);
        if (activeWinnerIdRef.current === winner.campaignId) {
          const nextDwell = dwellRef.current + (fromPlayback ? speed * 2 : 5);
          dwellRef.current = nextDwell;
          setDwellSeconds(nextDwell);
          if (fromPlayback && nextDwell < dwellThreshold) {
            pushLog(
              'DWELL_TICK',
              winner.storeNameAr,
              `ثبات داخل النطاق: ${nextDwell}ث / ${dwellThreshold}ث (${platform.toUpperCase()})`
            );
          }
          if (
            fromPlayback &&
            nextDwell >= dwellThreshold &&
            !dispatchedIdsRef.current.has(winner.campaignId)
          ) {
            dispatchedIdsRef.current.add(winner.campaignId);
            pushLog(
              'TRIGGERED',
              winner.storeNameAr,
              `اكتمل زمن المكوث (${dwellThreshold}ث) — الإعلان مؤهل للإرسال عبر ${platform === 'ios' ? 'APNs' : 'FCM'}`
            );
          }
        } else {
          activeWinnerIdRef.current = winner.campaignId;
          dwellRef.current = fromPlayback ? speed * 2 : 0;
          setDwellSeconds(dwellRef.current);
        }
      } else {
        const suppressedInZone = evalData.traces.find(
          (t) => t.checks.withinEffectiveRadius && t.outcome === 'suppressed'
        );
        if (suppressedInZone && fromPlayback) {
          pushLog('SUPPRESSED', suppressedInZone.storeNameAr, suppressedInZone.reason);
        }
        activeWinnerIdRef.current = null;
        dwellRef.current = 0;
        setDwellSeconds(0);
        setActiveZoneName(null);
      }

      if (dispatch && res.dispatchedEvent) {
        pushLog(
          'TRIGGERED',
          res.dispatchedEvent.storeNameAr,
          `تم تسجيل إرسال فعلي (${res.dispatchedEvent.channel.toUpperCase()}) على بعد ${formatMeters(res.dispatchedEvent.distanceMeters)}`
        );
        await onRefresh();
        onNotify(
          `تم إرسال إشعار من ${res.dispatchedEvent.storeNameAr} (${res.dispatchedEvent.channel.toUpperCase()}).`,
          'success'
        );
      } else if (dispatch && !evalData.winner) {
        onNotify('لا توجد حملة مؤهلة عند هذه النقطة لإرسال إشعار.', 'error');
      }
    } catch (err) {
      if (!fromPlayback) {
        onNotify(err instanceof Error ? err.message : 'فشل تقييم النطاق.', 'error');
      }
    } finally {
      evaluatingRef.current = false;
      if (!fromPlayback) setEvaluating(false);
    }
  };

  useEffect(() => {
    if (!isPlaying) return;
    const intervalMs = Math.max(450, Math.round(1400 / speed));
    const timer = window.setInterval(() => {
      setRouteIdx((prev) => {
        const next = prev + 1;
        if (next >= routeSamples.length) {
          setIsPlaying(false);
          return prev;
        }
        const point = routeSamples[next];
        setUserLat(point.lat);
        setUserLng(point.lng);
        void runEvaluation(false, point.lat, point.lng, true);
        return next;
      });
    }, intervalMs);

    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, speed, platform, jitterMeters, simTime, ignoreCooldown, routeSamples]);

  const handleMoveUser = (lat: number, lng: number) => {
    setIsPlaying(false);
    setUserLat(lat);
    setUserLng(lng);
    void runEvaluation(false, lat, lng);
  };

  const handleResetRoute = () => {
    setIsPlaying(false);
    setRouteIdx(0);
    setDwellSeconds(0);
    dwellRef.current = 0;
    setActiveZoneName(null);
    activeWinnerIdRef.current = null;
    prevInsideSetRef.current = new Set();
    dispatchedIdsRef.current = new Set();
    setTransitionLogs([]);
    const start = routeSamples[0];
    setUserLat(start.lat);
    setUserLng(start.lng);
    void runEvaluation(false, start.lat, start.lng);
  };

  const dwellPercent = Math.min(100, Math.round((dwellSeconds / dwellThreshold) * 100));
  const currentWaypoint = routeSamples[routeIdx]?.name ?? HILLA_ROUTE_WAYPOINTS[0].name;

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 dark:border-slate-800 pb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          مختبر محرك Geofencing المستقل
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          شغّل جولة حية داخل شوارع الحلة لمحاكاة الدخول، مؤقت المكوث (Dwell Timer)، قيود Android (100) وiOS (20)، وسجل التحولات اللحظي.
        </p>
      </div>

      {/* Controls */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4 items-end">
        <div>
          <label className="block text-xs text-slate-500 mb-1">نظام التشغيل المحاكى</label>
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
            <button
              type="button"
              onClick={() => setPlatform('android')}
              className={`py-1.5 text-xs font-medium rounded-md ${platform === 'android' ? 'bg-white dark:bg-slate-800 shadow-sm' : 'text-slate-500'}`}
            >
              Android (100)
            </button>
            <button
              type="button"
              onClick={() => setPlatform('ios')}
              className={`py-1.5 text-xs font-medium rounded-md ${platform === 'ios' ? 'bg-white dark:bg-slate-800 shadow-sm' : 'text-slate-500'}`}
            >
              iOS (20)
            </button>
          </div>
        </div>

        <div>
          <label className="block text-xs text-slate-500 mb-1">
            ضجيج إشارة GPS: <span className="font-mono tabular-nums">{jitterMeters}م</span>
          </label>
          <input
            type="range"
            min={0}
            max={80}
            value={jitterMeters}
            onChange={(e) => setJitterMeters(Number(e.target.value))}
            className="w-full accent-teal-700"
          />
        </div>

        <div>
          <label className="block text-xs text-slate-500 mb-1">وقت المحاكاة</label>
          <input
            type="time"
            value={simTime}
            onChange={(e) => setSimTime(e.target.value)}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm font-mono"
          />
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 pb-2 cursor-pointer">
          <input
            type="checkbox"
            checked={ignoreCooldown}
            onChange={(e) => setIgnoreCooldown(e.target.checked)}
            className="accent-teal-700"
          />
          تجاوز فترة التبريد للاختبار
        </label>

        <div className="flex gap-2">
          <button
            type="button"
            disabled={evaluating}
            onClick={() => runEvaluation(false)}
            className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            تقييم فقط
          </button>
          <button
            type="button"
            disabled={evaluating}
            onClick={() => runEvaluation(true)}
            className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-3 py-2 text-xs font-medium whitespace-nowrap"
          >
            <Bell className="w-3.5 h-3.5" />
            تقييم وإرسال
          </button>
        </div>
      </div>

      {/* Live Al-Hillah Route Playback & Dwell Timer */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsPlaying((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-4 py-2 text-xs font-medium whitespace-nowrap"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {isPlaying ? 'إيقاف المسار مؤقتاً' : 'تشغيل مسار الحلة الحي'}
          </button>
          <button
            type="button"
            onClick={handleResetRoute}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            إعادة المسار
          </button>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg mr-1">
            {([1, 2, 4] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSpeed(s)}
                className={`px-2.5 py-1 text-xs font-mono rounded ${
                  speed === s
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                {s}x
              </button>
            ))}
          </div>

          <span className="text-xs text-slate-600 dark:text-slate-400 mr-2">
            المحطة: <span className="font-medium text-slate-900 dark:text-slate-100">{currentWaypoint}</span>
            <span className="mx-1.5 text-slate-400">·</span>
            <span className="font-mono tabular-nums">{routeIdx + 1}/{routeSamples.length}</span>
          </span>
        </div>

        {/* Dwell Timer Progress */}
        <div className="w-full lg:w-72 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
              <Clock className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
              مؤقت المكوث ({activeZoneName || 'خارج النطاق'})
            </span>
            <span className="font-mono tabular-nums font-medium text-teal-700 dark:text-teal-400">
              {dwellSeconds}ث / {dwellThreshold}ث
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                dwellSeconds >= dwellThreshold ? 'bg-emerald-600' : 'bg-teal-600'
              }`}
              style={{ width: `${dwellPercent}%` }}
            />
          </div>
        </div>
      </div>

      {/* Quick Teleport Presets in Al-Hillah */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-slate-500">انتقال سريع داخل الحلة:</span>
        {stores.map((store) => (
          <button
            key={store.id}
            type="button"
            onClick={() => handleMoveUser(store.lat, store.lng)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 hover:border-teal-600"
          >
            <Navigation className="w-3 h-3 text-teal-700 dark:text-teal-400" />
            {store.nameAr}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>المسار التجريبي: شارع الثورة → جسر الحلة → بابل → حي نادر → الجمعية → الكورنيش</span>
            <span className="font-mono tabular-nums">
              {userLat.toFixed(5)}, {userLng.toFixed(5)}
            </span>
          </div>
          <LeafletMap
            center={[32.4828, 44.4322]}
            zoom={15}
            heightClass="h-[460px]"
            routePath={routeCoords}
            userPin={[userLat, userLng]}
            draggableUserPin
            onMapClick={handleMoveUser}
            onUserPinDrag={handleMoveUser}
            circles={campaigns
              .map((c) => {
                const s = stores.find((x) => x.id === c.storeId);
                if (!s) return null;
                const isConflict = highlightOverlaps && overlapAnalysis.conflictingIds.has(c.id);
                return {
                  id: c.id,
                  lat: s.lat,
                  lng: s.lng,
                  radiusMeters: c.radiusMeters,
                  label: s.nameAr,
                  sublabel: isConflict ? `${formatMeters(c.radiusMeters)} · متداخل` : formatMeters(c.radiusMeters),
                  color: isConflict ? '#be123c' : c.status === 'active' ? '#0f766e' : '#d97706',
                  fillOpacity: isConflict ? 0.16 : 0.12,
                };
              })
              .filter((x): x is NonNullable<typeof x> => x !== null)}
          />
        </div>

        <div className="xl:col-span-5 space-y-4">
          {/* Winning Push Notification Preview */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
            <div className="text-xs font-medium text-slate-500">معاينة الإشعار الناتج من المحرك</div>
            {result?.winner ? (
              <div className="space-y-2">
                <div className="flex gap-3 items-start">
                  <img
                    src={result.winner.imageUrl}
                    alt={result.winner.storeNameAr}
                    referrerPolicy="no-referrer"
                    className="w-14 h-14 rounded-lg object-cover shrink-0 bg-slate-100"
                  />
                  <div className="min-w-0">
                    <div className="text-xs text-teal-700 dark:text-teal-400 font-medium">
                      {result.winner.storeNameAr} · يبعد {formatMeters(result.winner.distanceMeters)}
                    </div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {result.winner.titleAr}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                      {result.winner.headlineAr}
                    </p>
                  </div>
                </div>
                <div className="text-[11px] font-mono text-slate-500 pt-2 border-t border-slate-100 dark:border-slate-800">
                  القناة: {platform === 'ios' ? 'APNs' : 'FCM'} · الرمز: {result.winner.promoCode} · ينتهي: {result.winner.endDate}
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                اضغط «تشغيل مسار الحلة الحي» أو انقل دبوس المستخدم إلى داخل أحد النطاقات الخضراء في الخريطة.
              </p>
            )}

            {result && result.warnings.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                {result.warnings.map((w, idx) => (
                  <p key={idx} className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </p>
                ))}
              </div>
            )}
          </div>

          {/* Live Chronological Transition Log */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold flex items-center justify-between">
              <span>سجل التحولات الزمني ({transitionLogs.length})</span>
              <span className="font-mono text-slate-500">ENTER · DWELL · EXIT</span>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-52 overflow-y-auto">
              {transitionLogs.length === 0 ? (
                <p className="px-4 py-4 text-slate-500">
                  ابدأ تشغيل المسار لرصد أحداث الدخول والمكوث والتأهيل والخروج.
                </p>
              ) : (
                transitionLogs.map((entry) => {
                  const meta = LOG_TYPE_META[entry.type];
                  return (
                    <div key={entry.id} className="px-4 py-2 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className={`font-medium ${meta.color}`}>
                          {meta.label} · {entry.storeName}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {entry.time}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-400">{entry.detail}</div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Pipeline Trace Table */}
          {result && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold flex items-center justify-between">
                <span>سجل تقييم القواعد ({result.registeredCount} / حد {result.platformLimit})</span>
                <span className="font-mono text-slate-500">Haversine + Hysteresis</span>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-48 overflow-y-auto">
                {result.traces.map((t) => (
                  <div key={t.campaignId} className="px-4 py-2.5 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-slate-900 dark:text-slate-100">{t.storeNameAr}</span>
                      <span
                        className={`font-medium ${
                          t.outcome === 'triggered'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : t.outcome === 'suppressed'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-500'
                        }`}
                      >
                        {t.outcome === 'triggered' ? 'مؤهل' : t.outcome === 'suppressed' ? 'محجوب' : 'خارج النطاق'}
                      </span>
                    </div>
                    <div className="text-slate-500 font-mono tabular-nums">
                      المسافة: {t.distanceMeters}م · الحد الفعّال: {t.effectiveRadiusMeters}م (من {t.radiusMeters}م) · أولوية: {t.priorityScore}
                    </div>
                    <div className="text-slate-600 dark:text-slate-400">{t.reason}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Recent Dispatched Events */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold">
              آخر الإشعارات المسجلة
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-36 overflow-y-auto">
              {notificationEvents.slice(0, 6).map((ev) => (
                <div key={ev.id} className="px-4 py-2 flex items-center justify-between gap-2">
                  <span>{ev.storeNameAr}</span>
                  <span className="font-mono text-slate-500">
                    {ev.distanceMeters}م · {ev.channel.toUpperCase()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Overlap & Competition Analysis */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold flex items-center gap-2 text-slate-900 dark:text-slate-100">
              <Layers className="w-4 h-4 text-rose-700 dark:text-rose-400" />
              تحليل تداخل النطاقات والمنافسة بين المحلات المتجاورة
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              انقر على أي زوج متداخل لنقل مؤشر المستخدم مباشرة إلى منتصف منطقة التنافس واختبار أولوية الفوز.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={highlightOverlaps}
              onChange={(e) => setHighlightOverlaps(e.target.checked)}
              className="accent-rose-700"
            />
            إبراز الدوائر المتداخلة على الخريطة
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
            <div className="text-slate-500">الأزواج المتداخلة</div>
            <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {overlapAnalysis.pairs.length}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
            <div className="text-slate-500">تنافس مرتفع (تداخل ≥ 120م)</div>
            <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-rose-700 dark:text-rose-400">
              {overlapAnalysis.highCount}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
            <div className="text-slate-500">تداخل ضمن نفس التصنيف</div>
            <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-400">
              {overlapAnalysis.sameCategoryCount}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="py-2 font-medium">المحلات المتداخلة</th>
                <th className="py-2 font-medium">المسافة الفاصلة</th>
                <th className="py-2 font-medium">عمق التداخل</th>
                <th className="py-2 font-medium">مستوى المنافسة</th>
                <th className="py-2 font-medium">المرجّح للفوز</th>
                <th className="py-2 font-medium">اختبار</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {overlapAnalysis.pairs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-500">
                    لا توجد نطاقات متداخلة بين المحلات حالياً.
                  </td>
                </tr>
              ) : (
                overlapAnalysis.pairs.map((pair) => (
                  <tr key={pair.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                    <td className="py-2.5 font-medium text-slate-900 dark:text-slate-100">
                      {pair.a.store.nameAr} ↔ {pair.b.store.nameAr}
                      {pair.sameCategory && (
                        <span className="mr-1.5 text-[11px] text-amber-700 dark:text-amber-400">(نفس التصنيف)</span>
                      )}
                    </td>
                    <td className="py-2.5 font-mono tabular-nums">{formatMeters(pair.distanceMeters)}</td>
                    <td className="py-2.5 font-mono tabular-nums text-rose-700 dark:text-rose-400">
                      {formatMeters(pair.overlapMeters)}
                    </td>
                    <td className={`py-2.5 font-medium ${pair.severity === 'high' ? 'text-rose-700 dark:text-rose-400' : pair.severity === 'medium' ? 'text-amber-700 dark:text-amber-400' : 'text-slate-500'}`}>
                      {pair.severity === 'high' ? 'مرتفع' : pair.severity === 'medium' ? 'متوسط' : 'منخفض'}
                    </td>
                    <td className="py-2.5 text-teal-700 dark:text-teal-400 font-medium">{pair.winnerName}</td>
                    <td className="py-2.5">
                      <button
                        type="button"
                        onClick={() => handleMoveUser(pair.midLat, pair.midLng)}
                        className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 hover:border-teal-600 text-teal-700 dark:text-teal-400 font-medium whitespace-nowrap"
                      >
                        اختبار المنتصف
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
