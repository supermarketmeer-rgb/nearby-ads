<?php
// Nearby Ads – Complete PHP 8.2 REST API Front Controller (XAMPP / Apache / MySQL / MariaDB)
// Supports: Auth (Register/Login/Me), Stores CRUD, Campaigns CRUD, Geofence Engine,
//           Invoices & Webhook Verification, Complaints, Settings, Audit Logs, and RBAC.

declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/geofence_engine.php';

function jsonBody(): array
{
    $raw = file_get_contents('php://input') ?: '{}';
    $data = json_decode($raw, true);
    return is_array($data) ? $data : [];
}

function respond(int $status, array $payload): never
{
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function audit(PDO $pdo, ?array $actor, string $action, string $entityType, string $entityId, string $summary): void
{
    $stmt = $pdo->prepare('
        INSERT INTO admin_audit_logs (actor_user_id, actor_email, action_type, entity_type, entity_id, summary, ip_address)
        VALUES (:uid, :email, :action, :etype, :eid, :summary, :ip)
    ');
    $stmt->execute([
        ':uid' => $actor['sub'] ?? null,
        ':email' => $actor['email'] ?? 'system@nearbyads.iq',
        ':action' => $action,
        ':etype' => $entityType,
        ':eid' => $entityId,
        ':summary' => $summary,
        ':ip' => $_SERVER['REMOTE_ADDR'] ?? null,
    ]);
}

function resolveMerchantId(PDO $pdo, array $auth): ?int
{
    if (($auth['role'] ?? '') !== 'merchant') {
        return null;
    }
    $stmt = $pdo->prepare('SELECT id FROM merchants WHERE owner_user_id = :uid LIMIT 1');
    $stmt->execute([':uid' => (int)($auth['sub'] ?? 0)]);
    $row = $stmt->fetch();
    return $row ? (int)$row['id'] : null;
}

function assertMerchantOwnership(PDO $pdo, array $auth, int $targetMerchantId): void
{
    if (($auth['role'] ?? '') !== 'merchant') {
        return;
    }
    $ownedId = resolveMerchantId($pdo, $auth);
    if ($ownedId === null || $ownedId !== $targetMerchantId) {
        respond(403, ['error' => 'لا يمكنك تعديل موارد تابعة لحساب تاجر آخر.']);
    }
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$rawPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
// Normalize base folder path when hosted at /nearby-ads/api/... on XAMPP
$apiPos = strpos($rawPath, '/api/');
$path = $apiPos !== false ? substr($rawPath, $apiPos) : $rawPath;

try {
    $pdo = Database::connect();

    // ─── Auth Routes ──────────────────────────────────────────────
    if ($method === 'POST' && $path === '/api/auth/register') {
        $body = jsonBody();
        $fullName = trim((string)($body['full_name'] ?? ''));
        $email = strtolower(trim((string)($body['email'] ?? '')));
        $phone = trim((string)($body['phone'] ?? '')) ?: null;
        $password = (string)($body['password'] ?? '');
        $role = ($body['role'] ?? 'user') === 'merchant' ? 'merchant' : 'user';

        if ($fullName === '' || !filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($password) < 8) {
            respond(422, ['error' => 'البيانات غير مكتملة أو كلمة المرور أقل من 8 أحرف.']);
        }

        $check = $pdo->prepare('SELECT id FROM users WHERE email = :email LIMIT 1');
        $check->execute([':email' => $email]);
        if ($check->fetch()) {
            respond(409, ['error' => 'البريد الإلكتروني مسجل مسبقاً.']);
        }

        $stmt = $pdo->prepare('
            INSERT INTO users (full_name, email, phone, password_hash, role, is_active)
            VALUES (:name, :email, :phone, :hash, :role, 1)
        ');
        $stmt->execute([
            ':name' => $fullName,
            ':email' => $email,
            ':phone' => $phone,
            ':hash' => Auth::hashPassword($password),
            ':role' => $role,
        ]);
        $userId = (int)$pdo->lastInsertId();
        $merchantId = null;
        if ($role === 'merchant') {
            $mStmt = $pdo->prepare("
                INSERT INTO merchants (owner_user_id, business_name_ar, business_name_en, contact_phone, approval_status)
                VALUES (:uid, :bar, :ben, :phone, 'pending')
            ");
            $mStmt->execute([
                ':uid' => $userId,
                ':bar' => $fullName,
                ':ben' => $fullName,
                ':phone' => $phone ?? '',
            ]);
            $merchantId = (int)$pdo->lastInsertId();
        }
        $user = ['id' => $userId, 'full_name' => $fullName, 'email' => $email, 'role' => $role, 'merchant_id' => $merchantId];
        audit($pdo, ['sub' => $userId, 'email' => $email], 'user.registered', 'user', (string)$userId, "تسجيل حساب جديد ($role).");
        respond(201, ['user' => $user, 'token' => Auth::signToken($user)]);
    }

    if ($method === 'POST' && $path === '/api/auth/login') {
        $body = jsonBody();
        $email = strtolower(trim((string)($body['email'] ?? '')));
        $password = (string)($body['password'] ?? '');

        $stmt = $pdo->prepare('SELECT id, full_name, email, role, password_hash, is_active FROM users WHERE email = :email LIMIT 1');
        $stmt->execute([':email' => $email]);
        $user = $stmt->fetch();

        if (!$user || !(int)$user['is_active'] || !Auth::verifyPassword($password, (string)$user['password_hash'])) {
            respond(401, ['error' => 'بيانات الدخول غير صحيحة.']);
        }

        unset($user['password_hash']);
        respond(200, ['user' => $user, 'token' => Auth::signToken($user)]);
    }

    if ($method === 'GET' && $path === '/api/auth/me') {
        $auth = Auth::requireAuth();
        $stmt = $pdo->prepare('SELECT id, full_name, email, phone, role, mfa_enabled, is_active, created_at FROM users WHERE id = :id');
        $stmt->execute([':id' => (int)$auth['sub']]);
        $user = $stmt->fetch();
        if (!$user) {
            respond(404, ['error' => 'المستخدم غير موجود.']);
        }
        respond(200, ['user' => $user]);
    }

    // ─── Stores CRUD ──────────────────────────────────────────────
    if ($method === 'GET' && $path === '/api/stores') {
        $stmt = $pdo->query("
            SELECT s.id, s.merchant_id, s.category_id, s.city_id, s.name_ar, s.name_en,
                   s.description_ar, s.phone, s.approval_status, s.is_active, s.cover_image_url,
                   c.name_ar AS category_ar, l.latitude, l.longitude, l.address_ar, l.landmark_ar
            FROM stores s
            INNER JOIN store_categories c ON c.id = s.category_id
            INNER JOIN locations l ON l.id = s.location_id
            WHERE s.is_active = 1
            ORDER BY s.id DESC
        ");
        respond(200, ['stores' => $stmt->fetchAll()]);
    }

    if ($method === 'POST' && $path === '/api/stores') {
        $auth = Auth::requireRoles(['merchant', 'super_admin']);
        $body = jsonBody();
        $effectiveMerchantId = (int)($body['merchant_id'] ?? 1);
        if (($auth['role'] ?? '') === 'merchant') {
            $ownedId = resolveMerchantId($pdo, $auth);
            if ($ownedId === null) {
                respond(403, ['error' => 'لا يوجد ملف تاجر مرتبط بهذا الحساب.']);
            }
            $effectiveMerchantId = $ownedId;
        }

        $pdo->beginTransaction();
        $locStmt = $pdo->prepare('
            INSERT INTO locations (city_id, address_ar, landmark_ar, latitude, longitude)
            VALUES (:city, :addr, :landmark, :lat, :lng)
        ');
        $locStmt->execute([
            ':city' => (int)($body['city_id'] ?? 1),
            ':addr' => trim((string)($body['address_ar'] ?? '')),
            ':landmark' => trim((string)($body['landmark_ar'] ?? '')),
            ':lat' => (float)($body['lat'] ?? 32.4822),
            ':lng' => (float)($body['lng'] ?? 44.4328),
        ]);
        $locationId = (int)$pdo->lastInsertId();

        $storeStmt = $pdo->prepare("
            INSERT INTO stores (merchant_id, category_id, city_id, location_id, name_ar, name_en, description_ar, phone, approval_status)
            VALUES (:mid, :cid, :city, :loc, :nar, :nen, :desc, :phone, 'pending')
        ");
        $storeStmt->execute([
            ':mid' => $effectiveMerchantId,
            ':cid' => (int)($body['category_id'] ?? 1),
            ':city' => (int)($body['city_id'] ?? 1),
            ':loc' => $locationId,
            ':nar' => trim((string)($body['name_ar'] ?? '')),
            ':nen' => trim((string)($body['name_en'] ?? '')),
            ':desc' => trim((string)($body['description_ar'] ?? '')),
            ':phone' => trim((string)($body['phone'] ?? '')),
        ]);
        $storeId = (int)$pdo->lastInsertId();
        $pdo->commit();

        audit($pdo, $auth, 'store.created', 'store', (string)$storeId, 'تسجيل محل تجاري جديد بانتظار المراجعة.');
        respond(201, ['id' => $storeId, 'merchant_id' => $effectiveMerchantId, 'approval_status' => 'pending']);
    }

    if ($method === 'PATCH' && preg_match('#^/api/stores/(\d+)$#', $path, $m)) {
        $storeId = (int)$m[1];
        $body = jsonBody();
        if (isset($body['approval_status'])) {
            $auth = Auth::requireRoles(['super_admin', 'moderator']);
            $stmt = $pdo->prepare('UPDATE stores SET approval_status = :status, rejection_reason = :reason WHERE id = :id');
            $stmt->execute([
                ':status' => (string)$body['approval_status'],
                ':reason' => $body['rejection_reason'] ?? null,
                ':id' => $storeId,
            ]);
            audit($pdo, $auth, 'store.' . $body['approval_status'], 'store', (string)$storeId, 'تحديث حالة اعتماد المتجر.');
            respond(200, ['updated' => true]);
        }

        $auth = Auth::requireRoles(['merchant', 'super_admin']);
        $chk = $pdo->prepare('SELECT merchant_id FROM stores WHERE id = :id LIMIT 1');
        $chk->execute([':id' => $storeId]);
        $existingStore = $chk->fetch();
        if (!$existingStore) {
            respond(404, ['error' => 'المحل التجاري غير موجود.']);
        }
        assertMerchantOwnership($pdo, $auth, (int)$existingStore['merchant_id']);

        $stmt = $pdo->prepare('UPDATE stores SET name_ar = :nar, name_en = :nen, phone = :phone, description_ar = :desc WHERE id = :id');
        $stmt->execute([
            ':nar' => trim((string)($body['name_ar'] ?? '')),
            ':nen' => trim((string)($body['name_en'] ?? '')),
            ':phone' => trim((string)($body['phone'] ?? '')),
            ':desc' => trim((string)($body['description_ar'] ?? '')),
            ':id' => $storeId,
        ]);
        audit($pdo, $auth, 'store.updated', 'store', (string)$storeId, 'تعديل بيانات المتجر.');
        respond(200, ['updated' => true]);
    }

    if ($method === 'DELETE' && preg_match('#^/api/stores/(\d+)$#', $path, $m)) {
        $auth = Auth::requireRoles(['super_admin']);
        $storeId = (int)$m[1];
        $stmt = $pdo->prepare('DELETE FROM stores WHERE id = :id');
        $stmt->execute([':id' => $storeId]);
        audit($pdo, $auth, 'store.deleted', 'store', (string)$storeId, 'حذف المتجر نهائياً.');
        respond(200, ['deleted' => true]);
    }

    // ─── Campaigns CRUD ───────────────────────────────────────────
    if ($method === 'GET' && $path === '/api/campaigns') {
        $stmt = $pdo->query('
            SELECT c.id, c.store_id, c.merchant_id, c.name_ar, c.status, c.budget_iqd,
                   c.radius_meters, c.priority_score, c.start_date, c.end_date,
                   a.title_ar, a.headline_ar, a.discount_text, a.promo_code
            FROM campaigns c
            INNER JOIN advertisements a ON a.id = c.advertisement_id
            ORDER BY c.id DESC
        ');
        respond(200, ['campaigns' => $stmt->fetchAll()]);
    }

    if ($method === 'PATCH' && preg_match('#^/api/campaigns/(\d+)$#', $path, $m)) {
        $campId = (int)$m[1];
        $body = jsonBody();
        if (isset($body['status']) && in_array($body['status'], ['active', 'rejected'], true)) {
            $auth = Auth::requireRoles(['super_admin', 'moderator']);
            $stmt = $pdo->prepare('UPDATE campaigns SET status = :status, rejection_reason = :reason WHERE id = :id');
            $stmt->execute([
                ':status' => (string)$body['status'],
                ':reason' => $body['rejection_reason'] ?? null,
                ':id' => $campId,
            ]);
            audit($pdo, $auth, 'campaign.' . $body['status'], 'campaign', (string)$campId, 'تحديث حالة نشر الحملة.');
            respond(200, ['updated' => true]);
        }

        $auth = Auth::requireRoles(['merchant', 'super_admin']);
        $chk = $pdo->prepare('SELECT merchant_id FROM campaigns WHERE id = :id LIMIT 1');
        $chk->execute([':id' => $campId]);
        $existingCamp = $chk->fetch();
        if (!$existingCamp) {
            respond(404, ['error' => 'الحملة الإعلانية غير موجودة.']);
        }
        assertMerchantOwnership($pdo, $auth, (int)$existingCamp['merchant_id']);

        $stmt = $pdo->prepare('UPDATE campaigns SET name_ar = :name, radius_meters = :rad, budget_iqd = :budget WHERE id = :id');
        $stmt->execute([
            ':name' => trim((string)($body['name_ar'] ?? '')),
            ':rad' => max(50, (int)($body['radius_meters'] ?? 200)),
            ':budget' => max(0, (float)($body['budget_iqd'] ?? 0)),
            ':id' => $campId,
        ]);
        audit($pdo, $auth, 'campaign.updated', 'campaign', (string)$campId, 'تعديل تفاصيل الحملة.');
        respond(200, ['updated' => true]);
    }

    if ($method === 'DELETE' && preg_match('#^/api/campaigns/(\d+)$#', $path, $m)) {
        $auth = Auth::requireRoles(['super_admin']);
        $campId = (int)$m[1];
        $stmt = $pdo->prepare('DELETE FROM campaigns WHERE id = :id');
        $stmt->execute([':id' => $campId]);
        audit($pdo, $auth, 'campaign.deleted', 'campaign', (string)$campId, 'حذف الحملة الإعلانية.');
        respond(200, ['deleted' => true]);
    }

    // ─── Geofencing Engine ────────────────────────────────────────
    if ($method === 'POST' && $path === '/api/geofence/evaluate') {
        $body = jsonBody();
        $lat = isset($body['lat']) ? (float)$body['lat'] : null;
        $lng = isset($body['lng']) ? (float)$body['lng'] : null;
        $userId = isset($body['user_id']) ? (int)$body['user_id'] : 0;

        if ($lat === null || $lng === null || $userId <= 0) {
            respond(422, ['error' => 'Invalid coordinates or user_id']);
        }

        $matches = GeofenceEngine::evaluate($pdo, $userId, $lat, $lng);
        respond(200, ['matches' => $matches]);
    }

    // ─── Invoices & Payment Verification ──────────────────────────
    if ($method === 'GET' && $path === '/api/invoices') {
        Auth::requireRoles(['merchant', 'finance_admin', 'super_admin']);
        $stmt = $pdo->query('SELECT * FROM invoices ORDER BY id DESC');
        respond(200, ['invoices' => $stmt->fetchAll()]);
    }

    if ($method === 'POST' && $path === '/api/payments/verify-webhook') {
        $auth = Auth::requireRoles(['finance_admin', 'super_admin']);
        $body = jsonBody();
        $invoiceId = (int)($body['invoice_id'] ?? 0);
        $txRef = trim((string)($body['gateway_tx_ref'] ?? ''));
        $gateway = (string)($body['gateway'] ?? 'zaincash');

        if ($invoiceId <= 0 || $txRef === '') {
            respond(422, ['error' => 'رقم الفاتورة ومرجع العملية مطلوبان.']);
        }

        $invStmt = $pdo->prepare('SELECT * FROM invoices WHERE id = :id LIMIT 1');
        $invStmt->execute([':id' => $invoiceId]);
        $inv = $invStmt->fetch();
        if (!$inv) {
            respond(404, ['error' => 'الفاتورة غير موجودة.']);
        }

        $pdo->beginTransaction();
        $payStmt = $pdo->prepare("
            INSERT INTO payments (invoice_id, merchant_id, gateway, gateway_tx_ref, amount_iqd, currency, status, verified_at)
            VALUES (:iid, :mid, :gw, :ref, :amt, 'IQD', 'verified', NOW())
        ");
        $payStmt->execute([
            ':iid' => $invoiceId,
            ':mid' => (int)$inv['merchant_id'],
            ':gw' => in_array($gateway, ['zaincash', 'qicard', 'manual_verified'], true) ? $gateway : 'zaincash',
            ':ref' => $txRef,
            ':amt' => (float)$inv['total_iqd'],
        ]);
        $updStmt = $pdo->prepare("UPDATE invoices SET status = 'paid', paid_at = NOW() WHERE id = :id");
        $updStmt->execute([':id' => $invoiceId]);
        $pdo->commit();

        audit($pdo, $auth, 'payment.verified', 'invoice', (string)$invoiceId, "تأكيد دفع الفاتورة عبر $gateway ($txRef).");
        respond(200, ['verified' => true, 'invoice_id' => $invoiceId]);
    }

    // ─── Complaints & Settings & Audit Logs ───────────────────────
    if ($method === 'GET' && $path === '/api/complaints') {
        Auth::requireRoles(['moderator', 'super_admin']);
        $stmt = $pdo->query('SELECT * FROM complaints ORDER BY id DESC');
        respond(200, ['complaints' => $stmt->fetchAll()]);
    }

    if ($method === 'POST' && $path === '/api/complaints') {
        $body = jsonBody();
        $stmt = $pdo->prepare('
            INSERT INTO complaints (reporter_user_id, advertisement_id, reason_category, details)
            VALUES (:uid, :aid, :reason, :details)
        ');
        $user = Auth::bearerUser();
        $stmt->execute([
            ':uid' => $user['sub'] ?? null,
            ':aid' => (int)($body['advertisement_id'] ?? 1),
            ':reason' => trim((string)($body['reason_category'] ?? 'محتوى غير مناسب')),
            ':details' => trim((string)($body['details'] ?? '')),
        ]);
        respond(201, ['id' => (int)$pdo->lastInsertId()]);
    }

    if ($method === 'GET' && $path === '/api/settings') {
        Auth::requireRoles(['super_admin']);
        $stmt = $pdo->query('SELECT setting_key, setting_value, description_ar FROM system_settings');
        respond(200, ['settings' => $stmt->fetchAll()]);
    }

    if ($method === 'GET' && $path === '/api/audit-logs') {
        Auth::requireRoles(['super_admin']);
        $stmt = $pdo->query('SELECT * FROM admin_audit_logs ORDER BY id DESC LIMIT 100');
        respond(200, ['audit_logs' => $stmt->fetchAll()]);
    }

    // ─── QR Promo Coupon Redemptions ─────────────────────────────
    if ($method === 'GET' && $path === '/api/redemptions') {
        $storeFilter = isset($_GET['store_id']) ? (int)$_GET['store_id'] : 0;
        if ($storeFilter > 0) {
            $stmt = $pdo->prepare('
                SELECT r.*, c.name_ar AS campaign_name_ar, s.name_ar AS store_name_ar
                FROM promo_redemptions r
                INNER JOIN campaigns c ON c.id = r.campaign_id
                INNER JOIN stores s ON s.id = r.store_id
                WHERE r.store_id = :sid
                ORDER BY r.id DESC
                LIMIT 200
            ');
            $stmt->execute([':sid' => $storeFilter]);
        } else {
            $stmt = $pdo->query('
                SELECT r.*, c.name_ar AS campaign_name_ar, s.name_ar AS store_name_ar
                FROM promo_redemptions r
                INNER JOIN campaigns c ON c.id = r.campaign_id
                INNER JOIN stores s ON s.id = r.store_id
                ORDER BY r.id DESC
                LIMIT 200
            ');
        }
        respond(200, ['redemptions' => $stmt->fetchAll()]);
    }

    if ($method === 'POST' && $path === '/api/redemptions/verify') {
        $body = jsonBody();
        $rawCode = strtoupper(trim((string)($body['code_or_token'] ?? $body['codeOrToken'] ?? '')));
        $requestedStoreId = isset($body['store_id']) ? (int)$body['store_id'] : (isset($body['storeId']) ? (int)$body['storeId'] : 0);
        $customerRef = trim((string)($body['customer_ref'] ?? $body['customerRef'] ?? ''));
        $note = trim((string)($body['note'] ?? ''));
        $discountAmountIqd = max(0.0, (float)($body['discount_amount_iqd'] ?? $body['discountAmountIqd'] ?? 0));

        if ($rawCode === '') {
            respond(422, ['error' => 'يرجى إدخال رمز الخصم أو مسح رمز QR أولاً.']);
        }

        $parsedCampaignId = 0;
        $promoCode = $rawCode;
        if (str_starts_with($rawCode, 'NEARBY:')) {
            $parts = explode(':', $rawCode, 3);
            if (count($parts) === 3 && ctype_digit($parts[1]) && $parts[2] !== '') {
                $parsedCampaignId = (int)$parts[1];
                $promoCode = trim($parts[2]);
            }
        }

        $pdo->beginTransaction();
        if ($parsedCampaignId > 0) {
            $cStmt = $pdo->prepare('
                SELECT c.id, c.store_id, c.name_ar, c.status, c.end_date, c.max_redemptions,
                       a.promo_code, a.discount_text, s.approval_status
                FROM campaigns c
                INNER JOIN advertisements a ON a.id = c.advertisement_id
                INNER JOIN stores s ON s.id = c.store_id
                WHERE c.id = :cid AND UPPER(a.promo_code) = :code
                LIMIT 1
                FOR UPDATE
            ');
            $cStmt->execute([':cid' => $parsedCampaignId, ':code' => $promoCode]);
        } else {
            $cStmt = $pdo->prepare('
                SELECT c.id, c.store_id, c.name_ar, c.status, c.end_date, c.max_redemptions,
                       a.promo_code, a.discount_text, s.approval_status
                FROM campaigns c
                INNER JOIN advertisements a ON a.id = c.advertisement_id
                INNER JOIN stores s ON s.id = c.store_id
                WHERE UPPER(a.promo_code) = :code
                ORDER BY c.id DESC
                LIMIT 1
                FOR UPDATE
            ');
            $cStmt->execute([':code' => $promoCode]);
        }

        $camp = $cStmt->fetch();
        if (!$camp) {
            $pdo->rollBack();
            respond(404, ['error' => 'رمز الخصم أو قسيمة QR غير صالحة.']);
        }

        $actor = Auth::bearerUser();
        if ($actor !== null && in_array(($actor['role'] ?? ''), ['merchant', 'cashier'], true)) {
            $ownedId = null;
            if (($actor['role'] ?? '') === 'merchant') {
                $ownedId = resolveMerchantId($pdo, $actor);
            } else {
                $mcStmt = $pdo->prepare('SELECT merchant_id FROM merchant_cashiers WHERE user_id = :uid LIMIT 1');
                $mcStmt->execute([':uid' => (int)($actor['sub'] ?? 0)]);
                $mcRow = $mcStmt->fetch();
                $ownedId = $mcRow ? (int)$mcRow['merchant_id'] : null;
            }
            $sOwner = $pdo->prepare('SELECT merchant_id FROM stores WHERE id = :sid LIMIT 1');
            $sOwner->execute([':sid' => (int)$camp['store_id']]);
            $sRow = $sOwner->fetch();
            if ($ownedId === null || !$sRow || (int)$sRow['merchant_id'] !== $ownedId) {
                $pdo->rollBack();
                respond(403, ['error' => 'لا يمكنك استرداد قسيمة تابعة لحساب تاجر آخر.']);
            }
        }

        if ($requestedStoreId > 0 && (int)$camp['store_id'] !== $requestedStoreId) {
            $pdo->rollBack();
            respond(403, ['error' => 'هذه القسيمة تابعة لمحل تجاري آخر.']);
        }
        if ((string)$camp['approval_status'] !== 'approved' || (string)$camp['status'] !== 'active') {
            $pdo->rollBack();
            respond(409, ['error' => 'الحملة غير نشطة حالياً أو المحل غير معتمد.']);
        }
        if ((string)$camp['end_date'] < date('Y-m-d')) {
            $pdo->rollBack();
            respond(410, ['error' => 'انتهت صلاحية هذا العرض الترويجي.']);
        }

        $maxCap = (int)$camp['max_redemptions'];
        if ($maxCap > 0) {
            $cntStmt = $pdo->prepare('SELECT COUNT(*) FROM promo_redemptions WHERE campaign_id = :cid');
            $cntStmt->execute([':cid' => (int)$camp['id']]);
            if ((int)$cntStmt->fetchColumn() >= $maxCap) {
                $pdo->rollBack();
                respond(409, ['error' => 'تم بلوغ الحد الأقصى لاستخدام هذه القسيمة.']);
            }
        }

        if ($customerRef !== '') {
            $dupStmt = $pdo->prepare('
                SELECT id FROM promo_redemptions
                WHERE campaign_id = :cid AND LOWER(customer_ref) = LOWER(:ref)
                LIMIT 1
            ');
            $dupStmt->execute([':cid' => (int)$camp['id'], ':ref' => $customerRef]);
            if ($dupStmt->fetch()) {
                $pdo->rollBack();
                respond(409, ['error' => 'تم استخدام هذا المرجع مسبقاً لنفس الحملة.']);
            }
        }

        $token = 'NEARBY:' . (int)$camp['id'] . ':' . strtoupper((string)$camp['promo_code']);
        $ins = $pdo->prepare('
            INSERT INTO promo_redemptions (campaign_id, store_id, promo_code, token, discount_text, discount_amount_iqd, customer_ref, note)
            VALUES (:cid, :sid, :code, :token, :dtext, :damt, :ref, :note)
        ');
        $ins->execute([
            ':cid' => (int)$camp['id'],
            ':sid' => (int)$camp['store_id'],
            ':code' => strtoupper((string)$camp['promo_code']),
            ':token' => $token,
            ':dtext' => (string)$camp['discount_text'],
            ':damt' => $discountAmountIqd,
            ':ref' => $customerRef !== '' ? $customerRef : null,
            ':note' => $note !== '' ? $note : null,
        ]);
        $redId = (int)$pdo->lastInsertId();

        // Non-fatal automatic loyalty stamp increment for returning customers
        try {
            $stampRef = $customerRef !== '' ? $customerRef : 'walk-in-user';
            $loyUpd = $pdo->prepare('
                INSERT INTO loyalty_cards (store_id, customer_ref, stamps, target_stamps, rewards_claimed)
                VALUES (:sid, :ref, 1, 5, 0)
                ON DUPLICATE KEY UPDATE stamps = stamps + 1, updated_at = CURRENT_TIMESTAMP
            ');
            $loyUpd->execute([
                ':sid' => (int)$camp['store_id'],
                ':ref' => $stampRef,
            ]);
        } catch (Throwable $ignore) {
            // Keep redemption valid if loyalty_cards table has not been migrated yet.
        }

        $pdo->commit();

        $actor = Auth::bearerUser();
        audit(
            $pdo,
            $actor,
            'promo.redeemed',
            'campaign',
            (string)$camp['id'],
            'تسجيل استرداد القسيمة ' . $camp['promo_code'] . ($discountAmountIqd > 0 ? " بقيمة خصم {$discountAmountIqd} د.ع" : '')
        );
        respond(201, [
            'redemption' => [
                'id' => $redId,
                'campaign_id' => (int)$camp['id'],
                'store_id' => (int)$camp['store_id'],
                'promo_code' => strtoupper((string)$camp['promo_code']),
                'token' => $token,
                'discount_text' => (string)$camp['discount_text'],
                'discount_amount_iqd' => $discountAmountIqd,
                'customer_ref' => $customerRef !== '' ? $customerRef : null,
                'note' => $note !== '' ? $note : null,
            ],
        ]);
    }

    // ─── Multi-Branch CRUD (Plan Limited) ─────────────────────────
    if ($method === 'GET' && $path === '/api/branches') {
        $merchantFilter = isset($_GET['merchant_id']) ? (int)$_GET['merchant_id'] : 0;
        $storeFilter = isset($_GET['store_id']) ? (int)$_GET['store_id'] : 0;

        if ($merchantFilter === 0 && $storeFilter > 0) {
            $sStmt = $pdo->prepare('SELECT merchant_id FROM stores WHERE id = :sid LIMIT 1');
            $sStmt->execute([':sid' => $storeFilter]);
            $sRow = $sStmt->fetch();
            $merchantFilter = $sRow ? (int)$sRow['merchant_id'] : -1;
        }

        if ($merchantFilter > 0) {
            $stmt = $pdo->prepare('
                SELECT b.id, b.merchant_id, b.location_id, b.branch_name_ar, b.branch_name_en,
                       b.phone, b.is_primary, b.is_active,
                       l.city_id, l.address_ar, l.landmark_ar, l.latitude, l.longitude
                FROM merchant_branches b
                INNER JOIN locations l ON l.id = b.location_id
                WHERE b.merchant_id = :mid
                ORDER BY b.is_primary DESC, b.id DESC
            ');
            $stmt->execute([':mid' => $merchantFilter]);
        } else {
            $stmt = $pdo->query('
                SELECT b.id, b.merchant_id, b.location_id, b.branch_name_ar, b.branch_name_en,
                       b.phone, b.is_primary, b.is_active,
                       l.city_id, l.address_ar, l.landmark_ar, l.latitude, l.longitude
                FROM merchant_branches b
                INNER JOIN locations l ON l.id = b.location_id
                ORDER BY b.id DESC
                LIMIT 200
            ');
        }
        respond(200, ['branches' => $stmt->fetchAll()]);
    }

    if ($method === 'POST' && $path === '/api/branches') {
        $auth = Auth::requireRoles(['merchant', 'super_admin']);
        $body = jsonBody();

        $targetMerchantId = (int)($body['merchant_id'] ?? 0);
        $storeId = (int)($body['store_id'] ?? 0);
        if ($targetMerchantId <= 0 && $storeId > 0) {
            $sStmt = $pdo->prepare('SELECT merchant_id FROM stores WHERE id = :sid LIMIT 1');
            $sStmt->execute([':sid' => $storeId]);
            $sRow = $sStmt->fetch();
            if (!$sRow) {
                respond(404, ['error' => 'المحل التجاري غير موجود.']);
            }
            $targetMerchantId = (int)$sRow['merchant_id'];
        }

        if (($auth['role'] ?? '') === 'merchant') {
            $ownedId = resolveMerchantId($pdo, $auth);
            if ($ownedId === null) {
                respond(403, ['error' => 'لا يوجد ملف تاجر مرتبط بهذا الحساب.']);
            }
            if ($targetMerchantId > 0 && $targetMerchantId !== $ownedId) {
                respond(403, ['error' => 'لا يمكنك إضافة فروع لحساب تاجر آخر.']);
            }
            $targetMerchantId = $ownedId;
        }

        if ($targetMerchantId <= 0) {
            respond(422, ['error' => 'معرف التاجر أو المتجر مطلوب.']);
        }

        $branchNameAr = trim((string)($body['branch_name_ar'] ?? $body['name_ar'] ?? ''));
        if ($branchNameAr === '') {
            respond(422, ['error' => 'اسم الفرع مطلوب.']);
        }

        // Enforce active subscription plan max_branches limit
        $planStmt = $pdo->prepare("
            SELECT sp.max_branches, sp.name_ar AS plan_name
            FROM subscriptions s
            INNER JOIN subscription_plans sp ON sp.id = s.plan_id
            WHERE s.merchant_id = :mid AND s.status IN ('active','trial')
            ORDER BY s.id DESC
            LIMIT 1
        ");
        $planStmt->execute([':mid' => $targetMerchantId]);
        $planRow = $planStmt->fetch();
        $maxBranches = $planRow ? (int)$planRow['max_branches'] : 1;

        $cntStmt = $pdo->prepare('SELECT COUNT(*) FROM merchant_branches WHERE merchant_id = :mid AND is_active = 1');
        $cntStmt->execute([':mid' => $targetMerchantId]);
        $activeCount = (int)$cntStmt->fetchColumn();
        if ($activeCount >= $maxBranches) {
            respond(403, ['error' => "لقد وصلت إلى الحد الأقصى للفروع ({$maxBranches}) في باقتك الحالية. قم بالترقية لإضافة المزيد."]);
        }

        $pdo->beginTransaction();
        $locStmt = $pdo->prepare('
            INSERT INTO locations (city_id, address_ar, landmark_ar, latitude, longitude)
            VALUES (:city, :addr, :landmark, :lat, :lng)
        ');
        $locStmt->execute([
            ':city' => (int)($body['city_id'] ?? 1),
            ':addr' => trim((string)($body['address_ar'] ?? 'الحلة - بابل')),
            ':landmark' => trim((string)($body['landmark_ar'] ?? '')),
            ':lat' => (float)($body['lat'] ?? 32.4822),
            ':lng' => (float)($body['lng'] ?? 44.4328),
        ]);
        $locationId = (int)$pdo->lastInsertId();

        $bStmt = $pdo->prepare('
            INSERT INTO merchant_branches (merchant_id, location_id, branch_name_ar, branch_name_en, phone, is_primary, is_active)
            VALUES (:mid, :loc, :nar, :nen, :phone, :prim, 1)
        ');
        $bStmt->execute([
            ':mid' => $targetMerchantId,
            ':loc' => $locationId,
            ':nar' => $branchNameAr,
            ':nen' => trim((string)($body['branch_name_en'] ?? '')) ?: null,
            ':phone' => trim((string)($body['phone'] ?? '')) ?: null,
            ':prim' => !empty($body['is_primary']) ? 1 : 0,
        ]);
        $branchId = (int)$pdo->lastInsertId();
        $pdo->commit();

        audit($pdo, $auth, 'branch.created', 'branch', (string)$branchId, "إضافة فرع جديد: {$branchNameAr}");
        respond(201, ['id' => $branchId, 'merchant_id' => $targetMerchantId, 'location_id' => $locationId]);
    }

    if ($method === 'PATCH' && preg_match('#^/api/branches/(\d+)$#', $path, $m)) {
        $auth = Auth::requireRoles(['merchant', 'super_admin']);
        $branchId = (int)$m[1];
        $body = jsonBody();

        $chk = $pdo->prepare('SELECT merchant_id, location_id FROM merchant_branches WHERE id = :id LIMIT 1');
        $chk->execute([':id' => $branchId]);
        $existing = $chk->fetch();
        if (!$existing) {
            respond(404, ['error' => 'الفرع غير موجود.']);
        }
        assertMerchantOwnership($pdo, $auth, (int)$existing['merchant_id']);

        $pdo->beginTransaction();
        $upd = $pdo->prepare('
            UPDATE merchant_branches
            SET branch_name_ar = COALESCE(:nar, branch_name_ar),
                branch_name_en = COALESCE(:nen, branch_name_en),
                phone = COALESCE(:phone, phone),
                is_active = COALESCE(:act, is_active)
            WHERE id = :id
        ');
        $upd->execute([
            ':nar' => isset($body['branch_name_ar']) ? trim((string)$body['branch_name_ar']) : null,
            ':nen' => isset($body['branch_name_en']) ? trim((string)$body['branch_name_en']) : null,
            ':phone' => isset($body['phone']) ? trim((string)$body['phone']) : null,
            ':act' => isset($body['is_active']) ? ((bool)$body['is_active'] ? 1 : 0) : null,
            ':id' => $branchId,
        ]);
        if (isset($body['lat'], $body['lng']) || isset($body['address_ar'])) {
            $locUpd = $pdo->prepare('
                UPDATE locations
                SET address_ar = COALESCE(:addr, address_ar),
                    latitude = COALESCE(:lat, latitude),
                    longitude = COALESCE(:lng, longitude)
                WHERE id = :lid
            ');
            $locUpd->execute([
                ':addr' => isset($body['address_ar']) ? trim((string)$body['address_ar']) : null,
                ':lat' => isset($body['lat']) ? (float)$body['lat'] : null,
                ':lng' => isset($body['lng']) ? (float)$body['lng'] : null,
                ':lid' => (int)$existing['location_id'],
            ]);
        }
        $pdo->commit();
        audit($pdo, $auth, 'branch.updated', 'branch', (string)$branchId, 'تحديث بيانات الفرع.');
        respond(200, ['updated' => true]);
    }

    if ($method === 'DELETE' && preg_match('#^/api/branches/(\d+)$#', $path, $m)) {
        $auth = Auth::requireRoles(['merchant', 'super_admin']);
        $branchId = (int)$m[1];

        $chk = $pdo->prepare('SELECT merchant_id FROM merchant_branches WHERE id = :id LIMIT 1');
        $chk->execute([':id' => $branchId]);
        $existing = $chk->fetch();
        if (!$existing) {
            respond(404, ['error' => 'الفرع غير موجود.']);
        }
        assertMerchantOwnership($pdo, $auth, (int)$existing['merchant_id']);

        $del = $pdo->prepare('DELETE FROM merchant_branches WHERE id = :id');
        $del->execute([':id' => $branchId]);
        audit($pdo, $auth, 'branch.deleted', 'branch', (string)$branchId, 'حذف الفرع.');
        respond(200, ['deleted' => true]);
    }

    // ─── Secure Image Upload (Base64 PNG/JPEG/WEBP, max 2MB) ───────
    if ($method === 'POST' && $path === '/api/uploads/image') {
        $auth = Auth::requireRoles(['merchant', 'super_admin']);
        $body = jsonBody();
        $dataUri = (string)($body['data_url'] ?? $body['image'] ?? '');
        if ($dataUri === '') {
            respond(422, ['error' => 'بيانات الصورة مطلوبة.']);
        }

        $base64 = $dataUri;
        if (str_contains($dataUri, ',')) {
            [$prefix, $base64] = explode(',', $dataUri, 2);
            if (!preg_match('#^data:image/(png|jpeg|jpg|webp);base64$#i', $prefix)) {
                respond(422, ['error' => 'صيغة الصورة غير مدعومة. المسموح: PNG, JPEG, WEBP.']);
            }
        }

        $binary = base64_decode($base64, true);
        if ($binary === false || $binary === '') {
            respond(422, ['error' => 'ترميز الصورة غير صالح.']);
        }
        if (strlen($binary) > 2 * 1024 * 1024) {
            respond(413, ['error' => 'حجم الصورة يتجاوز الحد المسموح (2 ميجابايت).']);
        }

        $finfo = new finfo(FILEINFO_MIME_TYPE);
        $detectedMime = (string)$finfo->buffer($binary);
        $mimeMap = [
            'image/png' => '.png',
            'image/jpeg' => '.jpg',
            'image/webp' => '.webp',
        ];
        if (!isset($mimeMap[$detectedMime])) {
            respond(422, ['error' => 'نوع الملف الفعلي غير مسموح به. المسموح فقط صور PNG أو JPEG أو WEBP.']);
        }

        $uploadDir = __DIR__ . '/uploads';
        if (!is_dir($uploadDir) && !mkdir($uploadDir, 0755, true) && !is_dir($uploadDir)) {
            respond(500, ['error' => 'تعذر إنشاء مجلد الرفع على الخادم.']);
        }

        $filename = bin2hex(random_bytes(16)) . $mimeMap[$detectedMime];
        $targetPath = $uploadDir . '/' . $filename;
        if (file_put_contents($targetPath, $binary, LOCK_EX) === false) {
            respond(500, ['error' => 'فشل حفظ ملف الصورة.']);
        }

        $publicUrl = 'uploads/' . $filename;
        audit($pdo, $auth, 'upload.image', 'file', $filename, 'رفع صورة إعلان أو متجر عبر API.');
        respond(201, [
            'url' => $publicUrl,
            'mime' => $detectedMime,
            'size_bytes' => strlen($binary),
        ]);
    }

    // ─── Customer Store Reviews ───────────────────────────────────
    if ($method === 'GET' && $path === '/api/reviews') {
        $storeFilter = isset($_GET['store_id']) ? (int)$_GET['store_id'] : (isset($_GET['storeId']) ? (int)$_GET['storeId'] : 0);
        if ($storeFilter > 0) {
            $stmt = $pdo->prepare('
                SELECT r.*, s.name_ar AS store_name_ar
                FROM store_reviews r
                INNER JOIN stores s ON s.id = r.store_id
                WHERE r.store_id = :sid
                ORDER BY r.id DESC
                LIMIT 200
            ');
            $stmt->execute([':sid' => $storeFilter]);
        } else {
            $stmt = $pdo->query('
                SELECT r.*, s.name_ar AS store_name_ar
                FROM store_reviews r
                INNER JOIN stores s ON s.id = r.store_id
                ORDER BY r.id DESC
                LIMIT 200
            ');
        }
        respond(200, ['reviews' => $stmt->fetchAll()]);
    }

    if ($method === 'POST' && $path === '/api/reviews') {
        $body = jsonBody();
        $storeId = (int)($body['store_id'] ?? $body['storeId'] ?? 0);
        $reviewerName = trim((string)($body['reviewer_name'] ?? $body['reviewerName'] ?? ''));
        $rating = (int)($body['rating'] ?? 0);
        $comment = trim((string)($body['comment'] ?? ''));
        $promoCode = strtoupper(trim((string)($body['promo_code'] ?? $body['promoCode'] ?? '')));

        if ($storeId <= 0 || mb_strlen($reviewerName) < 2 || $rating < 1 || $rating > 5 || mb_strlen($comment) < 3) {
            respond(422, ['error' => 'يرجى اختيار تقييم من 1 إلى 5 نجوم وكتابة اسم وتعليق واضحين.']);
        }
        if (mb_strlen($reviewerName) > 100 || mb_strlen($comment) > 400) {
            respond(422, ['error' => 'النص يتجاوز الحد المسموح به.']);
        }

        $sStmt = $pdo->prepare('SELECT id FROM stores WHERE id = :sid LIMIT 1');
        $sStmt->execute([':sid' => $storeId]);
        if (!$sStmt->fetch()) {
            respond(404, ['error' => 'المتجر غير موجود.']);
        }

        $redemptionId = null;
        $verifiedRedemption = 0;
        if ($promoCode !== '') {
            $rStmt = $pdo->prepare('
                SELECT id, promo_code FROM promo_redemptions
                WHERE store_id = :sid AND UPPER(promo_code) = :code
                ORDER BY id DESC
                LIMIT 1
            ');
            $rStmt->execute([':sid' => $storeId, ':code' => $promoCode]);
            $matched = $rStmt->fetch();
            if ($matched) {
                $redemptionId = (int)$matched['id'];
                $promoCode = strtoupper((string)$matched['promo_code']);
                $verifiedRedemption = 1;
            }
        }

        $ins = $pdo->prepare('
            INSERT INTO store_reviews (store_id, reviewer_name, rating, comment, promo_code, redemption_id, verified_redemption, is_hidden)
            VALUES (:sid, :name, :rating, :comment, :pcode, :rid, :verified, 0)
        ');
        $ins->execute([
            ':sid' => $storeId,
            ':name' => $reviewerName,
            ':rating' => $rating,
            ':comment' => $comment,
            ':pcode' => $promoCode !== '' ? $promoCode : null,
            ':rid' => $redemptionId,
            ':verified' => $verifiedRedemption,
        ]);
        $revId = (int)$pdo->lastInsertId();
        $out = $pdo->prepare('SELECT * FROM store_reviews WHERE id = :id LIMIT 1');
        $out->execute([':id' => $revId]);
        respond(201, ['review' => $out->fetch()]);
    }

    if ($method === 'PATCH' && preg_match('#^/api/reviews/(\d+)$#', $path, $m)) {
        $auth = Auth::requireRoles(['merchant', 'moderator', 'super_admin']);
        $reviewId = (int)$m[1];
        $body = jsonBody();

        $chk = $pdo->prepare('
            SELECT r.id, r.store_id, s.merchant_id
            FROM store_reviews r
            INNER JOIN stores s ON s.id = r.store_id
            WHERE r.id = :id
            LIMIT 1
        ');
        $chk->execute([':id' => $reviewId]);
        $existing = $chk->fetch();
        if (!$existing) {
            respond(404, ['error' => 'التقييم غير موجود.']);
        }
        assertMerchantOwnership($pdo, $auth, (int)$existing['merchant_id']);

        $isHidden = !empty($body['is_hidden'] ?? $body['isHidden'] ?? false) ? 1 : 0;
        $upd = $pdo->prepare('UPDATE store_reviews SET is_hidden = :hidden WHERE id = :id');
        $upd->execute([':hidden' => $isHidden, ':id' => $reviewId]);

        $out = $pdo->prepare('SELECT * FROM store_reviews WHERE id = :id LIMIT 1');
        $out->execute([':id' => $reviewId]);
        audit($pdo, $auth, 'review.moderated', 'review', (string)$reviewId, $isHidden ? 'إخفاء تقييم زبون.' : 'إظهار تقييم زبون.');
        respond(200, ['review' => $out->fetch()]);
    }

    if ($method === 'DELETE' && preg_match('#^/api/reviews/(\d+)$#', $path, $m)) {
        $auth = Auth::requireRoles(['super_admin', 'moderator']);
        $reviewId = (int)$m[1];
        $del = $pdo->prepare('DELETE FROM store_reviews WHERE id = :id');
        $del->execute([':id' => $reviewId]);
        if ($del->rowCount() === 0) {
            respond(404, ['error' => 'التقييم غير موجود.']);
        }
        audit($pdo, $auth, 'review.deleted', 'review', (string)$reviewId, 'حذف تقييم زبون نهائياً.');
        respond(200, ['deleted' => true]);
    }

    // ─── Digital Loyalty Stamp Cards ──────────────────────────────
    if ($method === 'GET' && $path === '/api/loyalty') {
        $storeFilter = isset($_GET['store_id']) ? (int)$_GET['store_id'] : (isset($_GET['storeId']) ? (int)$_GET['storeId'] : 0);
        if ($storeFilter > 0) {
            $stmt = $pdo->prepare('
                SELECT l.*, s.name_ar AS store_name_ar
                FROM loyalty_cards l
                INNER JOIN stores s ON s.id = l.store_id
                WHERE l.store_id = :sid
                ORDER BY l.updated_at DESC
                LIMIT 200
            ');
            $stmt->execute([':sid' => $storeFilter]);
        } else {
            $stmt = $pdo->query('
                SELECT l.*, s.name_ar AS store_name_ar
                FROM loyalty_cards l
                INNER JOIN stores s ON s.id = l.store_id
                ORDER BY l.updated_at DESC
                LIMIT 200
            ');
        }
        respond(200, ['loyaltyCards' => $stmt->fetchAll()]);
    }

    if ($method === 'POST' && $path === '/api/loyalty/claim') {
        $body = jsonBody();
        $storeId = (int)($body['store_id'] ?? $body['storeId'] ?? 0);
        $customerRef = trim((string)($body['customer_ref'] ?? $body['customerRef'] ?? 'walk-in-user'));
        if ($storeId <= 0 || $customerRef === '') {
            respond(422, ['error' => 'معرف المتجر أو مرجع الزبون غير صالح.']);
        }

        $pdo->beginTransaction();
        $chk = $pdo->prepare('
            SELECT * FROM loyalty_cards
            WHERE store_id = :sid AND customer_ref = :ref
            LIMIT 1
            FOR UPDATE
        ');
        $chk->execute([':sid' => $storeId, ':ref' => $customerRef]);
        $card = $chk->fetch();
        if (!$card || (int)$card['stamps'] < (int)$card['target_stamps']) {
            $pdo->rollBack();
            respond(409, ['error' => 'لم تكتمل عدد الطوابع المطلوبة للمكافأة بعد.']);
        }

        $upd = $pdo->prepare('
            UPDATE loyalty_cards
            SET stamps = stamps - target_stamps,
                rewards_claimed = rewards_claimed + 1,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = :id
        ');
        $upd->execute([':id' => (int)$card['id']]);
        $pdo->commit();

        $out = $pdo->prepare('SELECT * FROM loyalty_cards WHERE id = :id LIMIT 1');
        $out->execute([':id' => (int)$card['id']]);
        respond(200, ['loyaltyCard' => $out->fetch()]);
    }

    // ─── Subscription Discount Coupons ────────────────────────────
    if ($method === 'GET' && $path === '/api/coupons') {
        Auth::requireRoles(['super_admin', 'finance_admin', 'merchant']);
        $stmt = $pdo->query('SELECT * FROM subscription_coupons ORDER BY id DESC LIMIT 200');
        respond(200, ['coupons' => $stmt->fetchAll()]);
    }

    if ($method === 'POST' && $path === '/api/coupons') {
        $auth = Auth::requireRoles(['super_admin', 'finance_admin']);
        $body = jsonBody();
        $code = strtoupper(trim((string)($body['code'] ?? '')));
        $discountPercent = (float)($body['discount_percent'] ?? $body['discountPercent'] ?? 0);
        $maxUses = (int)($body['max_uses'] ?? $body['maxUses'] ?? 100);
        $expiresAt = trim((string)($body['expires_at'] ?? $body['expiresAt'] ?? ''));

        if (!preg_match('/^[A-Z0-9_-]{3,40}$/', $code) || $discountPercent < 1 || $discountPercent > 90 || $maxUses < 1 || $maxUses > 10000 || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $expiresAt)) {
            respond(422, ['error' => 'بيانات الكوبون غير صالحة (رمز إنجليزي، نسبة 1-90%، وتاريخ YYYY-MM-DD).']);
        }

        $dup = $pdo->prepare('SELECT id FROM subscription_coupons WHERE code = :code LIMIT 1');
        $dup->execute([':code' => $code]);
        if ($dup->fetch()) {
            respond(409, ['error' => 'رمز الكوبون مستخدم مسبقاً.']);
        }

        $ins = $pdo->prepare('
            INSERT INTO subscription_coupons (code, discount_percent, max_uses, used_count, expires_at, is_active)
            VALUES (:code, :pct, :maxu, 0, :exp, 1)
        ');
        $ins->execute([
            ':code' => $code,
            ':pct' => $discountPercent,
            ':maxu' => $maxUses,
            ':exp' => $expiresAt,
        ]);
        $cid = (int)$pdo->lastInsertId();
        $out = $pdo->prepare('SELECT * FROM subscription_coupons WHERE id = :id LIMIT 1');
        $out->execute([':id' => $cid]);
        audit($pdo, $auth, 'coupon.created', 'coupon', (string)$cid, "إنشاء كوبون اشتراك {$code} بنسبة {$discountPercent}%.");
        respond(201, ['coupon' => $out->fetch()]);
    }

    if ($method === 'PATCH' && preg_match('#^/api/coupons/(\d+)$#', $path, $m)) {
        $auth = Auth::requireRoles(['super_admin', 'finance_admin']);
        $cid = (int)$m[1];
        $body = jsonBody();

        $chk = $pdo->prepare('SELECT * FROM subscription_coupons WHERE id = :id LIMIT 1');
        $chk->execute([':id' => $cid]);
        $existing = $chk->fetch();
        if (!$existing) {
            respond(404, ['error' => 'الكوبون غير موجود.']);
        }

        $isActive = array_key_exists('is_active', $body) || array_key_exists('isActive', $body)
            ? (!empty($body['is_active'] ?? $body['isActive']) ? 1 : 0)
            : (int)$existing['is_active'];
        $discountPercent = isset($body['discount_percent']) || isset($body['discountPercent'])
            ? (float)($body['discount_percent'] ?? $body['discountPercent'])
            : (float)$existing['discount_percent'];
        $maxUses = isset($body['max_uses']) || isset($body['maxUses'])
            ? (int)($body['max_uses'] ?? $body['maxUses'])
            : (int)$existing['max_uses'];
        $expiresAt = isset($body['expires_at']) || isset($body['expiresAt'])
            ? trim((string)($body['expires_at'] ?? $body['expiresAt']))
            : (string)$existing['expires_at'];

        if ($discountPercent < 1 || $discountPercent > 90 || $maxUses < 1 || $maxUses > 10000 || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $expiresAt)) {
            respond(422, ['error' => 'بيانات تحديث الكوبون غير صالحة.']);
        }

        $upd = $pdo->prepare('
            UPDATE subscription_coupons
            SET is_active = :act, discount_percent = :pct, max_uses = :maxu, expires_at = :exp
            WHERE id = :id
        ');
        $upd->execute([
            ':act' => $isActive,
            ':pct' => $discountPercent,
            ':maxu' => $maxUses,
            ':exp' => $expiresAt,
            ':id' => $cid,
        ]);

        $out = $pdo->prepare('SELECT * FROM subscription_coupons WHERE id = :id LIMIT 1');
        $out->execute([':id' => $cid]);
        audit($pdo, $auth, 'coupon.updated', 'coupon', (string)$cid, 'تحديث كوبون الاشتراك ' . $existing['code'] . '.');
        respond(200, ['coupon' => $out->fetch()]);
    }

    if ($method === 'DELETE' && preg_match('#^/api/coupons/(\d+)$#', $path, $m)) {
        $auth = Auth::requireRoles(['super_admin', 'finance_admin']);
        $cid = (int)$m[1];
        $del = $pdo->prepare('DELETE FROM subscription_coupons WHERE id = :id');
        $del->execute([':id' => $cid]);
        if ($del->rowCount() === 0) {
            respond(404, ['error' => 'الكوبون غير موجود.']);
        }
        audit($pdo, $auth, 'coupon.deleted', 'coupon', (string)$cid, 'حذف كوبون اشتراك.');
        respond(200, ['deleted' => true]);
    }

    // ─── Merchant Sub-Account Cashier Staff (QR Scan-Only RBAC) ──
    if ($method === 'GET' && $path === '/api/merchant/cashiers') {
        $auth = Auth::requireRoles(['merchant', 'super_admin']);
        if (($auth['role'] ?? '') === 'merchant') {
            $ownedId = resolveMerchantId($pdo, $auth);
            if ($ownedId === null) {
                respond(200, ['cashiers' => []]);
            }
            $stmt = $pdo->prepare("
                SELECT u.id, u.full_name, u.email, u.phone, u.role, u.is_active, u.created_at, mc.merchant_id
                FROM users u
                INNER JOIN merchant_cashiers mc ON mc.user_id = u.id
                WHERE u.role = 'cashier' AND mc.merchant_id = :mid
                ORDER BY u.id DESC
            ");
            $stmt->execute([':mid' => $ownedId]);
        } else {
            $stmt = $pdo->query("
                SELECT u.id, u.full_name, u.email, u.phone, u.role, u.is_active, u.created_at, mc.merchant_id
                FROM users u
                LEFT JOIN merchant_cashiers mc ON mc.user_id = u.id
                WHERE u.role = 'cashier'
                ORDER BY u.id DESC
            ");
        }
        respond(200, ['cashiers' => $stmt->fetchAll()]);
    }

    if ($method === 'POST' && $path === '/api/merchant/cashiers') {
        $auth = Auth::requireRoles(['merchant', 'super_admin']);
        $body = jsonBody();
        $fullName = trim((string)($body['full_name'] ?? $body['fullName'] ?? ''));
        $email = strtolower(trim((string)($body['email'] ?? '')));
        $phone = trim((string)($body['phone'] ?? '')) ?: null;
        $password = (string)($body['password'] ?? '');

        if (mb_strlen($fullName) < 2 || !filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($password) < 6) {
            respond(422, ['error' => 'يرجى التحقق من اسم الكاشير والبريد وكلمة المرور (6 أحرف على الأقل).']);
        }

        $effectiveMerchantId = ($auth['role'] ?? '') === 'merchant'
            ? resolveMerchantId($pdo, $auth)
            : (int)($body['merchant_id'] ?? $body['merchantId'] ?? 0);
        if (!$effectiveMerchantId || $effectiveMerchantId <= 0) {
            respond(422, ['error' => 'معرف التاجر غير متوفر لربط حساب الكاشير.']);
        }

        $mChk = $pdo->prepare('SELECT id FROM merchants WHERE id = :mid LIMIT 1');
        $mChk->execute([':mid' => $effectiveMerchantId]);
        if (!$mChk->fetch()) {
            respond(404, ['error' => 'حساب التاجر غير موجود.']);
        }

        $dup = $pdo->prepare('SELECT id FROM users WHERE email = :email LIMIT 1');
        $dup->execute([':email' => $email]);
        if ($dup->fetch()) {
            respond(409, ['error' => 'البريد الإلكتروني مستخدم مسبقاً.']);
        }

        $pdo->beginTransaction();
        $ins = $pdo->prepare("
            INSERT INTO users (full_name, email, phone, password_hash, role, is_active)
            VALUES (:name, :email, :phone, :hash, 'cashier', 1)
        ");
        $ins->execute([
            ':name' => $fullName,
            ':email' => $email,
            ':phone' => $phone,
            ':hash' => Auth::hashPassword($password),
        ]);
        $cashierId = (int)$pdo->lastInsertId();

        $link = $pdo->prepare('INSERT INTO merchant_cashiers (user_id, merchant_id) VALUES (:uid, :mid)');
        $link->execute([':uid' => $cashierId, ':mid' => $effectiveMerchantId]);

        $perm = $pdo->prepare('INSERT INTO user_permissions (user_id, permission_key, granted_by) VALUES (:uid, :pkey, :gby)');
        $perm->execute([
            ':uid' => $cashierId,
            ':pkey' => 'redemptions.verify',
            ':gby' => (int)($auth['sub'] ?? 0) ?: null,
        ]);
        $pdo->commit();

        audit($pdo, $auth, 'cashier.created', 'user', (string)$cashierId, "إنشاء حساب كاشير فرعي ({$email}) مرتبط بالتاجر #{$effectiveMerchantId}.");
        respond(201, [
            'cashier' => [
                'id' => $cashierId,
                'full_name' => $fullName,
                'email' => $email,
                'phone' => $phone,
                'role' => 'cashier',
                'merchant_id' => $effectiveMerchantId,
                'is_active' => 1,
            ],
        ]);
    }

    if ($method === 'PATCH' && preg_match('#^/api/merchant/cashiers/(\d+)$#', $path, $m)) {
        $auth = Auth::requireRoles(['merchant', 'super_admin']);
        $cashierId = (int)$m[1];
        $body = jsonBody();

        $chk = $pdo->prepare("
            SELECT u.id, u.role, mc.merchant_id
            FROM users u
            LEFT JOIN merchant_cashiers mc ON mc.user_id = u.id
            WHERE u.id = :id AND u.role = 'cashier'
            LIMIT 1
        ");
        $chk->execute([':id' => $cashierId]);
        $target = $chk->fetch();
        if (!$target) {
            respond(404, ['error' => 'حساب الكاشير غير موجود.']);
        }
        if (($auth['role'] ?? '') === 'merchant') {
            $ownedId = resolveMerchantId($pdo, $auth);
            if ($ownedId === null || (int)($target['merchant_id'] ?? 0) !== $ownedId) {
                respond(403, ['error' => 'لا يمكنك تعديل كاشير تابع لتاجر آخر.']);
            }
        }

        $isActive = !empty($body['is_active'] ?? $body['isActive'] ?? false) ? 1 : 0;
        $upd = $pdo->prepare("UPDATE users SET is_active = :act WHERE id = :id AND role = 'cashier'");
        $upd->execute([':act' => $isActive, ':id' => $cashierId]);

        $out = $pdo->prepare("
            SELECT u.id, u.full_name, u.email, u.phone, u.role, u.is_active, mc.merchant_id
            FROM users u
            LEFT JOIN merchant_cashiers mc ON mc.user_id = u.id
            WHERE u.id = :id
            LIMIT 1
        ");
        $out->execute([':id' => $cashierId]);
        audit($pdo, $auth, 'cashier.updated', 'user', (string)$cashierId, $isActive ? 'تفعيل حساب كاشير.' : 'إيقاف حساب كاشير.');
        respond(200, ['cashier' => $out->fetch()]);
    }

    if ($method === 'DELETE' && preg_match('#^/api/merchant/cashiers/(\d+)$#', $path, $m)) {
        $auth = Auth::requireRoles(['merchant', 'super_admin']);
        $cashierId = (int)$m[1];

        $chk = $pdo->prepare("
            SELECT u.id, u.role, mc.merchant_id
            FROM users u
            LEFT JOIN merchant_cashiers mc ON mc.user_id = u.id
            WHERE u.id = :id AND u.role = 'cashier'
            LIMIT 1
        ");
        $chk->execute([':id' => $cashierId]);
        $target = $chk->fetch();
        if (!$target) {
            respond(404, ['error' => 'حساب الكاشير غير موجود.']);
        }
        if (($auth['role'] ?? '') === 'merchant') {
            $ownedId = resolveMerchantId($pdo, $auth);
            if ($ownedId === null || (int)($target['merchant_id'] ?? 0) !== $ownedId) {
                respond(403, ['error' => 'لا يمكنك حذف كاشير تابع لتاجر آخر.']);
            }
        }

        $del = $pdo->prepare("DELETE FROM users WHERE id = :id AND role = 'cashier'");
        $del->execute([':id' => $cashierId]);
        audit($pdo, $auth, 'cashier.deleted', 'user', (string)$cashierId, 'حذف حساب كاشير فرعي.');
        respond(200, ['deleted' => true]);
    }

    respond(404, ['error' => 'Route not found']);
} catch (Throwable $e) {
    if (isset($pdo) && $pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    error_log('NearbyAds API Error: ' . $e->getMessage());
    respond(500, ['error' => 'Internal server error']);
}
