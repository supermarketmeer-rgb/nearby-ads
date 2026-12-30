-- Nearby Ads – الإعلانات القريبة
-- PostgreSQL 15+ Complete Relational Schema
-- Migration: 001_schema.sql
-- Optional Production Upgrade: ENABLE PostGIS extension for GIST geography indexes

CREATE TABLE IF NOT EXISTS governorates (
  id BIGSERIAL PRIMARY KEY,
  name_ar VARCHAR(100) NOT NULL,
  name_en VARCHAR(100) NOT NULL,
  code VARCHAR(20) NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cities (
  id BIGSERIAL PRIMARY KEY,
  governorate_id BIGINT NOT NULL REFERENCES governorates(id) ON DELETE RESTRICT,
  name_ar VARCHAR(120) NOT NULL,
  name_en VARCHAR(120) NOT NULL,
  center_lat DOUBLE PRECISION NOT NULL,
  center_lng DOUBLE PRECISION NOT NULL,
  default_zoom SMALLINT NOT NULL DEFAULT 14,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cities_gov ON cities(governorate_id, is_active);

CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  full_name VARCHAR(150) NOT NULL,
  email VARCHAR(190) UNIQUE,
  phone VARCHAR(30) UNIQUE,
  password_hash TEXT NOT NULL,
  role VARCHAR(30) NOT NULL DEFAULT 'user'
    CHECK (role IN ('user','merchant','moderator','finance_admin','super_admin')),
  mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  preferred_lang VARCHAR(5) NOT NULL DEFAULT 'ar' CHECK (preferred_lang IN ('ar','en')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_permissions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission_key VARCHAR(100) NOT NULL,
  granted_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, permission_key)
);

CREATE TABLE IF NOT EXISTS user_location_permissions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  consent_granted BOOLEAN NOT NULL DEFAULT FALSE,
  background_allowed BOOLEAN NOT NULL DEFAULT FALSE,
  nearby_ads_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  consent_version VARCHAR(20) NOT NULL DEFAULT '1.0',
  consented_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notification_preferences (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  push_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  sound_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  respect_dnd BOOLEAN NOT NULL DEFAULT TRUE,
  daily_cap SMALLINT NOT NULL DEFAULT 6,
  quiet_start TIME DEFAULT '23:00',
  quiet_end TIME DEFAULT '08:00',
  allowed_category_ids JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS store_categories (
  id BIGSERIAL PRIMARY KEY,
  name_ar VARCHAR(100) NOT NULL,
  name_en VARCHAR(100) NOT NULL,
  slug VARCHAR(80) NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS merchants (
  id BIGSERIAL PRIMARY KEY,
  owner_user_id BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  business_name_ar VARCHAR(150) NOT NULL,
  business_name_en VARCHAR(150) NOT NULL,
  contact_phone VARCHAR(30) NOT NULL,
  tax_or_reg_no VARCHAR(80),
  approval_status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (approval_status IN ('pending','approved','rejected','suspended')),
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS locations (
  id BIGSERIAL PRIMARY KEY,
  city_id BIGINT NOT NULL REFERENCES cities(id) ON DELETE RESTRICT,
  address_ar VARCHAR(255) NOT NULL,
  address_en VARCHAR(255),
  landmark_ar VARCHAR(150),
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_locations_bbox ON locations(city_id, latitude, longitude);

CREATE TABLE IF NOT EXISTS merchant_branches (
  id BIGSERIAL PRIMARY KEY,
  merchant_id BIGINT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  location_id BIGINT NOT NULL REFERENCES locations(id) ON DELETE RESTRICT,
  branch_name_ar VARCHAR(150) NOT NULL,
  branch_name_en VARCHAR(150),
  phone VARCHAR(30),
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS stores (
  id BIGSERIAL PRIMARY KEY,
  merchant_id BIGINT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  category_id BIGINT NOT NULL REFERENCES store_categories(id) ON DELETE RESTRICT,
  city_id BIGINT NOT NULL REFERENCES cities(id) ON DELETE RESTRICT,
  location_id BIGINT NOT NULL REFERENCES locations(id) ON DELETE RESTRICT,
  name_ar VARCHAR(150) NOT NULL,
  name_en VARCHAR(150) NOT NULL,
  description_ar TEXT,
  phone VARCHAR(30) NOT NULL,
  logo_url VARCHAR(500),
  cover_image_url VARCHAR(500),
  approval_status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (approval_status IN ('pending','approved','rejected','suspended')),
  rejection_reason TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_stores_city_status ON stores(city_id, approval_status, is_active);

CREATE TABLE IF NOT EXISTS geofences (
  id BIGSERIAL PRIMARY KEY,
  store_id BIGINT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  label_ar VARCHAR(120) NOT NULL,
  center_lat DOUBLE PRECISION NOT NULL,
  center_lng DOUBLE PRECISION NOT NULL,
  radius_meters INT NOT NULL DEFAULT 200,
  hysteresis_meters INT NOT NULL DEFAULT 20,
  dwell_seconds SMALLINT NOT NULL DEFAULT 20,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_geofences_active_bbox ON geofences(is_active, center_lat, center_lng);

CREATE TABLE IF NOT EXISTS advertisements (
  id BIGSERIAL PRIMARY KEY,
  store_id BIGINT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  merchant_id BIGINT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  title_ar VARCHAR(180) NOT NULL,
  headline_ar VARCHAR(300) NOT NULL,
  details_ar TEXT,
  discount_text VARCHAR(60),
  promo_code VARCHAR(40),
  expires_at TIMESTAMPTZ,
  review_status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('draft','pending','approved','rejected','paused')),
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS advertisement_media (
  id BIGSERIAL PRIMARY KEY,
  advertisement_id BIGINT NOT NULL REFERENCES advertisements(id) ON DELETE CASCADE,
  media_url VARCHAR(500) NOT NULL,
  media_type VARCHAR(20) NOT NULL DEFAULT 'image',
  sort_order SMALLINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subscription_plans (
  id BIGSERIAL PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  name_ar VARCHAR(100) NOT NULL,
  name_en VARCHAR(100) NOT NULL,
  price_iqd NUMERIC(14,2) NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'IQD',
  billing_cycle_days INT NOT NULL DEFAULT 30,
  max_active_campaigns INT NOT NULL DEFAULT 1,
  max_radius_meters INT NOT NULL DEFAULT 200,
  max_branches INT NOT NULL DEFAULT 1,
  priority_weight SMALLINT NOT NULL DEFAULT 1,
  scheduling_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  detailed_reports BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id BIGSERIAL PRIMARY KEY,
  merchant_id BIGINT NOT NULL REFERENCES merchants(id) ON DELETE RESTRICT,
  plan_id BIGINT NOT NULL REFERENCES subscription_plans(id) ON DELETE RESTRICT,
  status VARCHAR(20) NOT NULL DEFAULT 'active'
    CHECK (status IN ('trial','active','past_due','expired','cancelled')),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  auto_renew BOOLEAN NOT NULL DEFAULT FALSE,
  coupon_code VARCHAR(40),
  discount_iqd NUMERIC(14,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS invoices (
  id BIGSERIAL PRIMARY KEY,
  invoice_number VARCHAR(50) NOT NULL UNIQUE,
  merchant_id BIGINT NOT NULL REFERENCES merchants(id) ON DELETE RESTRICT,
  subscription_id BIGINT REFERENCES subscriptions(id) ON DELETE SET NULL,
  subtotal_iqd NUMERIC(14,2) NOT NULL,
  discount_iqd NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_iqd NUMERIC(14,2) NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'IQD',
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','paid','overdue','void')),
  due_date DATE NOT NULL,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payments (
  id BIGSERIAL PRIMARY KEY,
  invoice_id BIGINT NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  merchant_id BIGINT NOT NULL REFERENCES merchants(id) ON DELETE RESTRICT,
  gateway VARCHAR(30) NOT NULL CHECK (gateway IN ('zaincash','qicard','manual_verified')),
  gateway_tx_ref VARCHAR(150) UNIQUE,
  amount_iqd NUMERIC(14,2) NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'IQD',
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','verified','failed','refunded')),
  webhook_payload JSONB,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS campaigns (
  id BIGSERIAL PRIMARY KEY,
  advertisement_id BIGINT NOT NULL REFERENCES advertisements(id) ON DELETE CASCADE,
  store_id BIGINT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  merchant_id BIGINT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  name_ar VARCHAR(180) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('draft','pending_review','active','paused','rejected','ended')),
  budget_iqd NUMERIC(14,2) NOT NULL DEFAULT 0,
  radius_meters INT NOT NULL DEFAULT 200,
  priority_score SMALLINT NOT NULL DEFAULT 1,
  cooldown_minutes INT NOT NULL DEFAULT 240,
  max_redemptions INT NOT NULL DEFAULT 0,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS campaign_schedules (
  id BIGSERIAL PRIMARY KEY,
  campaign_id BIGINT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE(campaign_id, day_of_week)
);

CREATE TABLE IF NOT EXISTS campaign_targets (
  id BIGSERIAL PRIMARY KEY,
  campaign_id BIGINT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  geofence_id BIGINT NOT NULL REFERENCES geofences(id) ON DELETE CASCADE,
  UNIQUE(campaign_id, geofence_id)
);

CREATE TABLE IF NOT EXISTS notification_events (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  campaign_id BIGINT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  advertisement_id BIGINT NOT NULL REFERENCES advertisements(id) ON DELETE CASCADE,
  store_id BIGINT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  distance_meters INT NOT NULL,
  channel VARCHAR(20) NOT NULL DEFAULT 'in_app',
  delivery_status VARCHAR(20) NOT NULL DEFAULT 'queued',
  suppression_reason VARCHAR(120),
  sent_at TIMESTAMPTZ,
  opened_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS advertisement_interactions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  advertisement_id BIGINT NOT NULL REFERENCES advertisements(id) ON DELETE CASCADE,
  campaign_id BIGINT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  interaction_type VARCHAR(30) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS analytics_events (
  id BIGSERIAL PRIMARY KEY,
  event_type VARCHAR(80) NOT NULL,
  city_id BIGINT,
  store_id BIGINT,
  campaign_id BIGINT,
  metric_value NUMERIC(12,2) NOT NULL DEFAULT 1,
  metadata JSONB,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS complaints (
  id BIGSERIAL PRIMARY KEY,
  reporter_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  advertisement_id BIGINT NOT NULL REFERENCES advertisements(id) ON DELETE CASCADE,
  reason_category VARCHAR(80) NOT NULL,
  details TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','investigating','resolved','dismissed')),
  resolution_note TEXT,
  resolved_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  actor_email VARCHAR(190),
  action_type VARCHAR(100) NOT NULL,
  entity_type VARCHAR(80) NOT NULL,
  entity_id VARCHAR(80) NOT NULL,
  summary TEXT NOT NULL,
  payload JSONB,
  ip_address VARCHAR(60),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS system_settings (
  setting_key VARCHAR(120) PRIMARY KEY,
  setting_value TEXT NOT NULL,
  description_ar VARCHAR(255),
  updated_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS promo_redemptions (
  id BIGSERIAL PRIMARY KEY,
  campaign_id BIGINT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  store_id BIGINT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  promo_code VARCHAR(80) NOT NULL,
  token VARCHAR(160),
  discount_text VARCHAR(160) NOT NULL,
  discount_amount_iqd NUMERIC(14,2) NOT NULL DEFAULT 0,
  customer_ref VARCHAR(120),
  note VARCHAR(255),
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_promo_red_camp_ref ON promo_redemptions (campaign_id, customer_ref);
CREATE INDEX IF NOT EXISTS idx_promo_red_store ON promo_redemptions (store_id, redeemed_at);

CREATE TABLE IF NOT EXISTS store_reviews (
  id BIGSERIAL PRIMARY KEY,
  store_id BIGINT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  reviewer_name VARCHAR(100) NOT NULL,
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL,
  promo_code VARCHAR(80),
  redemption_id BIGINT REFERENCES promo_redemptions(id) ON DELETE SET NULL,
  verified_redemption BOOLEAN NOT NULL DEFAULT FALSE,
  is_hidden BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_store_reviews_store ON store_reviews (store_id, created_at);

CREATE TABLE IF NOT EXISTS loyalty_cards (
  id BIGSERIAL PRIMARY KEY,
  store_id BIGINT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  customer_ref VARCHAR(120) NOT NULL,
  stamps INT NOT NULL DEFAULT 0,
  target_stamps INT NOT NULL DEFAULT 5,
  rewards_claimed INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (store_id, customer_ref)
);

CREATE TABLE IF NOT EXISTS subscription_coupons (
  id BIGSERIAL PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  discount_percent NUMERIC(5,2) NOT NULL CHECK (discount_percent BETWEEN 1 AND 90),
  max_uses INT NOT NULL DEFAULT 100,
  used_count INT NOT NULL DEFAULT 0,
  expires_at DATE NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sub_coupons_active ON subscription_coupons (is_active, expires_at);

CREATE TABLE IF NOT EXISTS merchant_cashiers (
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  merchant_id BIGINT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_mc_merchant ON merchant_cashiers (merchant_id);

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id BIGSERIAL PRIMARY KEY,
  merchant_id BIGINT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  type VARCHAR(24) NOT NULL DEFAULT 'topup' CHECK (type IN ('topup','invoice_payment','refund')),
  gateway VARCHAR(24) NOT NULL CHECK (gateway IN ('zaincash','asiahawala','qicard','bank_transfer','wallet_debit')),
  amount_iqd NUMERIC(14,2) NOT NULL,
  reference_code VARCHAR(100) NOT NULL UNIQUE,
  invoice_id BIGINT REFERENCES invoices(id) ON DELETE SET NULL,
  note VARCHAR(300),
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reviewed_by VARCHAR(190),
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_wallet_merchant ON wallet_transactions (merchant_id, status);

