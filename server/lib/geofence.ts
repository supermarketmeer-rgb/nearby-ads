import type {
  Campaign,
  GeofenceEvaluationResult,
  GeofenceTraceItem,
  NotificationEvent,
  Store,
  SystemSettings,
  UserPrivacyPreferences,
} from '../../shared/types.ts';

const EARTH_RADIUS_M = 6371000;

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((n) => Number(n) || 0);
  return h * 60 + m;
}

function isWithinQuietHours(nowMinutes: number, start: string, end: string): boolean {
  const s = parseMinutes(start);
  const e = parseMinutes(end);
  if (s === e) return false;
  if (s < e) {
    return nowMinutes >= s && nowMinutes <= e;
  }
  // Overnight quiet window (e.g. 23:00 -> 08:00)
  return nowMinutes >= s || nowMinutes <= e;
}

export interface EvaluateInput {
  userLat: number;
  userLng: number;
  platform: 'android' | 'ios';
  jitterMeters?: number;
  simulatedDay?: number; // 0-6
  simulatedTime?: string; // HH:MM
  simulatedDate?: string; // YYYY-MM-DD
  ignoreCooldown?: boolean;
  stores: Store[];
  campaigns: Campaign[];
  userPrefs: UserPrivacyPreferences;
  recentEvents: NotificationEvent[];
  settings: SystemSettings;
}

export function evaluateGeofences(input: EvaluateInput): GeofenceEvaluationResult {
  const {
    userLat,
    userLng,
    platform,
    jitterMeters = 0,
    stores,
    campaigns,
    userPrefs,
    recentEvents,
    settings,
  } = input;

  const now = new Date();
  const currentDay = input.simulatedDay ?? now.getDay();
  const currentTime =
    input.simulatedTime ??
    `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const currentDate = input.simulatedDate ?? now.toISOString().slice(0, 10);
  const nowMinutes = parseMinutes(currentTime);

  const platformLimit = platform === 'ios' ? 20 : 100;
  const warnings: string[] = [];

  if (!userPrefs.locationConsentGranted || !userPrefs.nearbyAdsEnabled) {
    warnings.push('المستخدم لم يمنح موافقة الموقع أو قام بإيقاف استقبال الإعلانات القريبة.');
  }
  if (!userPrefs.pushEnabled) {
    warnings.push('الإشعارات الفورية موقوفة من إعدادات المستخدم.');
  }
  if (userPrefs.respectDnd && isWithinQuietHours(nowMinutes, userPrefs.quietStart, userPrefs.quietEnd)) {
    warnings.push(`الوقت الحالي (${currentTime}) يقع ضمن ساعات الهدوء (${userPrefs.quietStart} - ${userPrefs.quietEnd}).`);
  }

  // Deterministic pseudo-offset when jitter simulation is active
  const jitterLat = jitterMeters > 0 ? (Math.sin(userLat * 1000 + userLng * 1000) * jitterMeters) / 111320 : 0;
  const jitterLng =
    jitterMeters > 0
      ? (Math.cos(userLat * 1000 - userLng * 1000) * jitterMeters) /
        (111320 * Math.max(0.2, Math.cos((userLat * Math.PI) / 180)))
      : 0;

  const effUserLat = userLat + jitterLat;
  const effUserLng = userLng + jitterLng;

  const storeMap = new Map<number, Store>();
  for (const s of stores) storeMap.set(s.id, s);

  const todayPrefix = currentDate;
  const sentTodayCount = recentEvents.filter(
    (e) =>
      e.userId === userPrefs.userId &&
      e.createdAt.startsWith(todayPrefix) &&
      (e.deliveryStatus === 'sent' || e.deliveryStatus === 'delivered' || e.deliveryStatus === 'opened')
  ).length;

  const inQuietHours =
    userPrefs.respectDnd &&
    isWithinQuietHours(nowMinutes, userPrefs.quietStart, userPrefs.quietEnd);

  // Measure distance for every campaign and apply dynamic OS swapping limit
  const rankedByDistance = campaigns
    .map((campaign) => {
      const store = storeMap.get(campaign.storeId);
      if (!store) return null;
      const distanceMeters = Math.round(
        haversineMeters(effUserLat, effUserLng, store.lat, store.lng)
      );
      return { campaign, store, distanceMeters };
    })
    .filter((item): item is { campaign: Campaign; store: Store; distanceMeters: number } => item !== null)
    .sort((a, b) => a.distanceMeters - b.distanceMeters);

  const registeredSet = rankedByDistance.slice(0, platformLimit);
  const droppedByOsLimitCount = Math.max(0, rankedByDistance.length - registeredSet.length);

  if (platform === 'ios' && rankedByDistance.some((r) => r.campaign.radiusMeters < settings.minIosRecommendedRadius)) {
    warnings.push(
      `بعض الحملات تستخدم نطاقاً أقل من ${settings.minIosRecommendedRadius}م — قد يتأخر الرصد أو يفشل في الخلفية على نظام iOS.`
    );
  }

  const traces: GeofenceTraceItem[] = [];
  const eligible: Array<GeofenceTraceItem & { campaign: Campaign; store: Store }> = [];

  for (const { campaign, store, distanceMeters } of registeredSet) {
    const hysteresis = campaign.hysteresisMeters || settings.defaultHysteresisMeters;
    const effectiveRadiusMeters = Math.max(25, Math.round(campaign.radiusMeters - hysteresis * 0.5));

    const activeAndApproved =
      campaign.status === 'active' &&
      store.approvalStatus === 'approved' &&
      store.isActive &&
      currentDate >= campaign.startDate &&
      currentDate <= campaign.endDate;

    const startMin = parseMinutes(campaign.schedule.startTime);
    const endMin = parseMinutes(campaign.schedule.endTime);
    const withinSchedule =
      campaign.schedule.daysOfWeek.includes(currentDay) &&
      nowMinutes >= startMin &&
      nowMinutes <= endMin &&
      !inQuietHours;

    const userConsentAndCategory =
      userPrefs.locationConsentGranted &&
      userPrefs.nearbyAdsEnabled &&
      userPrefs.pushEnabled &&
      userPrefs.allowedCategoryIds.includes(store.categoryId);

    const withinEffectiveRadius = distanceMeters <= effectiveRadiusMeters;

    const lastSentForCampaign = recentEvents.find(
      (e) =>
        e.userId === userPrefs.userId &&
        e.campaignId === campaign.id &&
        (e.deliveryStatus === 'sent' || e.deliveryStatus === 'delivered' || e.deliveryStatus === 'opened')
    );

    const cooldownMs = (campaign.cooldownMinutes || settings.defaultCooldownMinutes) * 60 * 1000;
    const inCooldown =
      !input.ignoreCooldown &&
      lastSentForCampaign !== undefined &&
      now.getTime() - new Date(lastSentForCampaign.createdAt).getTime() < cooldownMs;

    const exceededDailyCap = !input.ignoreCooldown && sentTodayCount >= userPrefs.dailyCap;
    const withinCooldownAndCap = !inCooldown && !exceededDailyCap;

    let outcome: 'triggered' | 'suppressed' | 'outside' = 'outside';
    let reason = `خارج النطاق الفعّال (${distanceMeters}م > ${effectiveRadiusMeters}م بعد خصم هامش الاستقرار)`;

    if (withinEffectiveRadius) {
      if (!activeAndApproved) {
        outcome = 'suppressed';
        reason = 'الحملة أو المتجر غير معتمد أو خارج فترة الصلاحية';
      } else if (!userConsentAndCategory) {
        outcome = 'suppressed';
        reason = 'موافقة الموقع/الإشعارات غير مفعلة أو الفئة مستبعدة من تفضيلات المستخدم';
      } else if (!withinSchedule) {
        outcome = 'suppressed';
        reason = inQuietHours ? 'الوقت ضمن ساعات الهدوء للمستخدم' : 'خارج أيام أو ساعات عرض الحملة';
      } else if (!withinCooldownAndCap) {
        outcome = 'suppressed';
        reason = exceededDailyCap
          ? `تجاوز الحد اليومي للمستخدم (${sentTodayCount}/${userPrefs.dailyCap})`
          : 'الحملة ضمن فترة التبريد لمنع الإزعاج المتكرر';
      } else {
        outcome = 'triggered';
        reason =
          platform === 'ios'
            ? `مؤهل للإرسال (مع مراعاة مهلة تحقق iOS ~${campaign.dwellSeconds}ث)`
            : 'مؤهل للإرسال الفوري';
      }
    }

    const trace: GeofenceTraceItem = {
      campaignId: campaign.id,
      storeId: store.id,
      storeNameAr: store.nameAr,
      categoryId: store.categoryId,
      distanceMeters,
      radiusMeters: campaign.radiusMeters,
      effectiveRadiusMeters,
      hysteresisMeters: hysteresis,
      priorityScore: campaign.priorityScore,
      outcome,
      reason,
      checks: {
        activeAndApproved,
        withinSchedule,
        userConsentAndCategory,
        withinEffectiveRadius,
        withinCooldownAndCap,
      },
    };

    traces.push(trace);
    if (outcome === 'triggered') {
      eligible.push({ ...trace, campaign, store });
    }
  }

  // Sort eligible by priority descending, then closest distance ascending
  eligible.sort((a, b) => {
    if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
    return a.distanceMeters - b.distanceMeters;
  });

  const best = eligible[0] ?? null;
  if (eligible.length > 1) {
    warnings.push(
      `تم اكتشاف ${eligible.length} حملات مؤهلة في نفس المنطقة؛ تم اختيار الأعلى أولوية (${best.storeNameAr}) لمنع تكدس الإشعارات.`
    );
  }

  return {
    evaluatedAt: now.toISOString(),
    platform,
    platformLimit,
    userLat: Number(effUserLat.toFixed(6)),
    userLng: Number(effUserLng.toFixed(6)),
    jitterAppliedMeters: jitterMeters,
    registeredCount: registeredSet.length,
    droppedByOsLimitCount,
    winner: best
      ? {
          campaignId: best.campaignId,
          storeId: best.storeId,
          storeNameAr: best.storeNameAr,
          categoryId: best.categoryId,
          distanceMeters: best.distanceMeters,
          radiusMeters: best.radiusMeters,
          effectiveRadiusMeters: best.effectiveRadiusMeters,
          hysteresisMeters: best.hysteresisMeters,
          priorityScore: best.priorityScore,
          outcome: 'triggered',
          reason: best.reason,
          checks: best.checks,
          titleAr: best.campaign.titleAr,
          headlineAr: best.campaign.headlineAr,
          discountText: best.campaign.discountText,
          promoCode: best.campaign.promoCode,
          endDate: best.campaign.endDate,
          imageUrl: best.store.imageUrl,
        }
      : null,
    traces,
    warnings,
  };
}
