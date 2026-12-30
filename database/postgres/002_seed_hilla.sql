-- Nearby Ads – الإعلانات القريبة
-- PostgreSQL 15+ Seed Script (Al-Hillah, Babylon Pilot)
-- Migration: 002_seed_hilla.sql

INSERT INTO governorates (id, name_ar, name_en, code, is_active) VALUES
  (1, 'بابل', 'Babylon', 'IQ-BB', TRUE),
  (2, 'بغداد', 'Baghdad', 'IQ-BG', FALSE),
  (3, 'النجف', 'Najaf', 'IQ-NA', FALSE),
  (4, 'كربلاء', 'Karbala', 'IQ-KA', FALSE),
  (5, 'البصرة', 'Basra', 'IQ-BA', FALSE)
ON CONFLICT (code) DO NOTHING;

INSERT INTO cities (id, governorate_id, name_ar, name_en, center_lat, center_lng, default_zoom, is_active) VALUES
  (1, 1, 'الحلة', 'Al-Hillah', 32.4822, 44.4328, 15, TRUE),
  (2, 1, 'المسيب', 'Al-Musayyib', 32.7789, 44.2901, 14, FALSE),
  (3, 1, 'المحاويل', 'Al-Mahawil', 32.6584, 44.4063, 14, FALSE),
  (4, 1, 'الهاشمية', 'Al-Hashimiyah', 32.3698, 44.6562, 14, FALSE),
  (5, 2, 'الكرادة', 'Karrada', 33.3062, 44.4264, 14, FALSE)
ON CONFLICT (id) DO NOTHING;

INSERT INTO store_categories (id, name_ar, name_en, slug, is_active, sort_order) VALUES
  (1, 'مطاعم ومأكولات', 'Restaurants', 'restaurants', TRUE, 1),
  (2, 'أزياء وملابس', 'Fashion & Apparel', 'fashion', TRUE, 2),
  (3, 'صيدليات وعناية', 'Pharmacies & Care', 'pharmacies', TRUE, 3),
  (4, 'مواد غذائية', 'Groceries', 'groceries', TRUE, 4),
  (5, 'مقاهي ومخابز', 'Cafes & Bakeries', 'cafes', TRUE, 5),
  (6, 'مراكز تجارية', 'Shopping Centers', 'malls', TRUE, 6)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO subscription_plans
  (id, code, name_ar, name_en, price_iqd, currency, billing_cycle_days, max_active_campaigns, max_radius_meters, max_branches, priority_weight, scheduling_enabled, detailed_reports, is_active)
VALUES
  (1, 'basic', 'الباقة الأساسية', 'Basic Plan', 35000.00, 'IQD', 30, 1, 200, 1, 1, FALSE, FALSE, TRUE),
  (2, 'pro', 'الباقة الاحترافية', 'Professional Plan', 75000.00, 'IQD', 30, 5, 500, 2, 2, TRUE, TRUE, TRUE),
  (3, 'business', 'باقة الأعمال', 'Business Plan', 150000.00, 'IQD', 30, 20, 1500, 10, 3, TRUE, TRUE, TRUE)
ON CONFLICT (code) DO NOTHING;

INSERT INTO system_settings (setting_key, setting_value, description_ar) VALUES
  ('default_currency', 'IQD', 'العملة الأساسية للاشتراكات والفواتير'),
  ('pilot_city_id', '1', 'مدينة الإطلاق التجريبي (الحلة)'),
  ('default_user_daily_cap', '6', 'الحد الأقصى الافتراضي للإشعارات لكل مستخدم يومياً'),
  ('default_cooldown_minutes', '240', 'فترة التبريد الافتراضية قبل تكرار نفس الإعلان (بالدقائق)'),
  ('min_ios_recommended_radius', '200', 'الحد الموصى به لنصف القطر في نظام iOS لضمان الدقة'),
  ('default_hysteresis_meters', '20', 'هامش الاستقرار لمنع تقلب قراءات GPS حول الحد'),
  ('retain_raw_location_logs', 'false', 'حظر التخزين الدائم لتحركات المستخدم التفصيلية')
ON CONFLICT (setting_key) DO NOTHING;
