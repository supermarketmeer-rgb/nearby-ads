-- Nearby Ads – الإعلانات القريبة
-- MySQL 8.0+ Development Seed Script (Al-Hillah, Babylon Pilot)
-- Migration: 002_seed_hilla.sql

SET NAMES utf8mb4;

INSERT IGNORE INTO governorates (id, name_ar, name_en, code, is_active) VALUES
  (1, 'بابل', 'Babylon', 'IQ-BB', 1),
  (2, 'بغداد', 'Baghdad', 'IQ-BG', 0),
  (3, 'النجف', 'Najaf', 'IQ-NA', 0),
  (4, 'كربلاء', 'Karbala', 'IQ-KA', 0),
  (5, 'البصرة', 'Basra', 'IQ-BA', 0);

INSERT IGNORE INTO cities (id, governorate_id, name_ar, name_en, center_lat, center_lng, default_zoom, is_active) VALUES
  (1, 1, 'الحلة', 'Al-Hillah', 32.4822000, 44.4328000, 15, 1),
  (2, 1, 'المسيب', 'Al-Musayyib', 32.7789000, 44.2901000, 14, 0),
  (3, 1, 'المحاويل', 'Al-Mahawil', 32.6584000, 44.4063000, 14, 0),
  (4, 1, 'الهاشمية', 'Al-Hashimiyah', 32.3698000, 44.6562000, 14, 0),
  (5, 2, 'الكرادة', 'Karrada', 33.3062000, 44.4264000, 14, 0);

INSERT IGNORE INTO store_categories (id, name_ar, name_en, slug, is_active, sort_order) VALUES
  (1, 'مطاعم ومأكولات', 'Restaurants', 'restaurants', 1, 1),
  (2, 'أزياء وملابس', 'Fashion & Apparel', 'fashion', 1, 2),
  (3, 'صيدليات وعناية', 'Pharmacies & Care', 'pharmacies', 1, 3),
  (4, 'مواد غذائية', 'Groceries', 'groceries', 1, 4),
  (5, 'مقاهي ومخابز', 'Cafes & Bakeries', 'cafes', 1, 5),
  (6, 'مراكز تجارية', 'Shopping Centers', 'malls', 1, 6);

INSERT IGNORE INTO subscription_plans
  (id, code, name_ar, name_en, price_iqd, currency, billing_cycle_days, max_active_campaigns, max_radius_meters, max_branches, priority_weight, scheduling_enabled, detailed_reports, is_active)
VALUES
  (1, 'basic', 'الباقة الأساسية', 'Basic Plan', 35000.00, 'IQD', 30, 1, 200, 1, 1, 0, 0, 1),
  (2, 'pro', 'الباقة الاحترافية', 'Professional Plan', 75000.00, 'IQD', 30, 5, 500, 2, 2, 1, 1, 1),
  (3, 'business', 'باقة الأعمال', 'Business Plan', 150000.00, 'IQD', 30, 20, 1500, 10, 3, 1, 1, 1);

INSERT IGNORE INTO system_settings (setting_key, setting_value, description_ar) VALUES
  ('default_currency', 'IQD', 'العملة الأساسية للاشتراكات والفواتير'),
  ('pilot_city_id', '1', 'مدينة الإطلاق التجريبي (الحلة)'),
  ('default_user_daily_cap', '6', 'الحد الأقصى الافتراضي للإشعارات لكل مستخدم يومياً'),
  ('default_cooldown_minutes', '240', 'فترة التبريد الافتراضية قبل تكرار نفس الإعلان (بالدقائق)'),
  ('min_ios_recommended_radius', '200', 'الحد الموصى به لنصف القطر في نظام iOS لضمان الدقة'),
  ('default_hysteresis_meters', '20', 'هامش الاستقرار لمنع تقلب قراءات GPS حول الحد'),
  ('retain_raw_location_logs', 'false', 'حظر التخزين الدائم لتحركات المستخدم التفصيلية');
