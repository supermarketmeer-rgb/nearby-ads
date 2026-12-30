<?php
/**
 * Nearby Ads – الإعلانات القريبة
 * Standalone Mobile-Ready Cashier QR Verification Page (XAMPP / PHP 8.2 + MariaDB PDO)
 * Open: http://localhost/nearby-ads/cashier.php
 */

declare(strict_types=1);

session_start([
    'cookie_httponly' => true,
    'cookie_samesite' => 'Strict',
]);

require_once __DIR__ . '/db.php';

if (empty($_SESSION['dash_csrf'])) {
    $_SESSION['dash_csrf'] = bin2hex(random_bytes(32));
}
$csrf = (string)$_SESSION['dash_csrf'];

function e(mixed $v): string
{
    return htmlspecialchars((string)$v, ENT_QUOTES, 'UTF-8');
}

function checkCsrf(): void
{
    $token = (string)($_POST['csrf'] ?? '');
    if (!hash_equals((string)$_SESSION['dash_csrf'], $token)) {
        http_response_code(403);
        exit('رمز الحماية CSRF غير صالح.');
    }
}

$dbError = null;
$pdo = null;
try {
    $pdo = Database::connect();
} catch (Throwable $ex) {
    $dbError = $ex->getMessage();
}

$currentUser = $_SESSION['nearby_admin'] ?? null;
$allowedRoles = ['super_admin', 'moderator', 'merchant', 'cashier'];
$canRedeem = $currentUser !== null && in_array((string)$currentUser['role'], $allowedRoles, true);
$merchantId = null;

$flash = null;
$flashType = 'ok';
$receipt = null;

if ($pdo !== null && $canRedeem && (string)$currentUser['role'] === 'merchant') {
    $mStmt = $pdo->prepare('SELECT id FROM merchants WHERE owner_user_id = :uid LIMIT 1');
    $mStmt->execute([':uid' => (int)$currentUser['id']]);
    $mRow = $mStmt->fetch();
    $merchantId = $mRow ? (int)$mRow['id'] : -1;
}

if ($_SERVER['REQUEST_METHOD'] === 'POST' && $pdo !== null) {
    checkCsrf();
    $action = (string)($_POST['action'] ?? '');

    if ($action === 'login') {
        $email = strtolower(trim((string)($_POST['email'] ?? '')));
        $pass = (string)($_POST['password'] ?? '');
        $stmt = $pdo->prepare('SELECT id, full_name, email, role, password_hash, is_active FROM users WHERE email = :email LIMIT 1');
        $stmt->execute([':email' => $email]);
        $user = $stmt->fetch();

        if ($user && (int)$user['is_active'] === 1 && password_verify($pass, (string)$user['password_hash'])) {
            if (!in_array((string)$user['role'], $allowedRoles, true)) {
                $flash = 'هذه الصفحة مخصصة للتجار والمشرفين فقط.';
                $flashType = 'err';
            } else {
                session_regenerate_id(true);
                $_SESSION['nearby_admin'] = [
                    'id' => (int)$user['id'],
                    'full_name' => (string)$user['full_name'],
                    'email' => (string)$user['email'],
                    'role' => (string)$user['role'],
                ];
                $currentUser = $_SESSION['nearby_admin'];
                $canRedeem = true;
                if ((string)$currentUser['role'] === 'merchant') {
                    $mStmt = $pdo->prepare('SELECT id FROM merchants WHERE owner_user_id = :uid LIMIT 1');
                    $mStmt->execute([':uid' => (int)$currentUser['id']]);
                    $mRow = $mStmt->fetch();
                    $merchantId = $mRow ? (int)$mRow['id'] : -1;
                }
                $flash = 'تم تسجيل الدخول بنجاح إلى صفحة كاشير QR.';
            }
        } else {
            $flash = 'بيانات الدخول غير صحيحة أو الحساب موقوف.';
            $flashType = 'err';
        }
    } elseif ($action === 'logout') {
        unset($_SESSION['nearby_admin']);
        $currentUser = null;
        $canRedeem = false;
        $merchantId = null;
        $flash = 'تم تسجيل الخروج بنجاح.';
    } elseif ($action === 'verify_coupon') {
        if (!$canRedeem) {
            $flash = 'يرجى تسجيل الدخول بصلاحية تاجر أو مشرف أولاً.';
            $flashType = 'err';
        } else {
            $rawCode = strtoupper(trim((string)($_POST['code_or_token'] ?? '')));
            $requestedStoreId = (int)($_POST['store_id'] ?? 0);
            $customerRef = trim((string)($_POST['customer_ref'] ?? ''));
            $note = trim((string)($_POST['note'] ?? ''));
            $discountAmountIqd = max(0.0, (float)($_POST['discount_amount_iqd'] ?? 0));

            if ($rawCode === '') {
                $flash = 'يرجى إدخال رمز الخصم أو محتوى قسيمة QR أولاً.';
                $flashType = 'err';
            } else {
                $parsedCampaignId = 0;
                $promoCode = $rawCode;
                if (str_starts_with($rawCode, 'NEARBY:')) {
                    $parts = explode(':', $rawCode, 3);
                    if (count($parts) === 3 && ctype_digit($parts[1]) && $parts[2] !== '') {
                        $parsedCampaignId = (int)$parts[1];
                        $promoCode = trim($parts[2]);
                    }
                }

                try {
                    $pdo->beginTransaction();
                    if ($parsedCampaignId > 0) {
                        $cStmt = $pdo->prepare('
                            SELECT c.id, c.store_id, c.merchant_id, c.name_ar, c.status, c.end_date, c.max_redemptions,
                                   a.promo_code, a.discount_text, s.approval_status, s.name_ar AS store_name_ar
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
                            SELECT c.id, c.store_id, c.merchant_id, c.name_ar, c.status, c.end_date, c.max_redemptions,
                                   a.promo_code, a.discount_text, s.approval_status, s.name_ar AS store_name_ar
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
                        $flash = 'رمز الخصم أو قسيمة QR غير صالحة.';
                        $flashType = 'err';
                    } elseif ($merchantId !== null && (int)$camp['merchant_id'] !== $merchantId) {
                        $pdo->rollBack();
                        $flash = 'لا يمكنك استرداد قسيمة تابعة لحساب تاجر آخر.';
                        $flashType = 'err';
                    } elseif ($requestedStoreId > 0 && (int)$camp['store_id'] !== $requestedStoreId) {
                        $pdo->rollBack();
                        $flash = 'هذه القسيمة تابعة لمحل تجاري آخر غير المحل المحدد.';
                        $flashType = 'err';
                    } elseif ((string)$camp['approval_status'] !== 'approved' || (string)$camp['status'] !== 'active') {
                        $pdo->rollBack();
                        $flash = 'الحملة غير نشطة حالياً أو المحل غير معتمد.';
                        $flashType = 'err';
                    } elseif ((string)$camp['end_date'] < date('Y-m-d')) {
                        $pdo->rollBack();
                        $flash = 'انتهت صلاحية هذا العرض الترويجي.';
                        $flashType = 'err';
                    } else {
                        $maxCap = (int)$camp['max_redemptions'];
                        $capExceeded = false;
                        if ($maxCap > 0) {
                            $cntStmt = $pdo->prepare('SELECT COUNT(*) FROM promo_redemptions WHERE campaign_id = :cid');
                            $cntStmt->execute([':cid' => (int)$camp['id']]);
                            if ((int)$cntStmt->fetchColumn() >= $maxCap) {
                                $capExceeded = true;
                            }
                        }

                        $duplicateRef = false;
                        if (!$capExceeded && $customerRef !== '') {
                            $dupStmt = $pdo->prepare('
                                SELECT id FROM promo_redemptions
                                WHERE campaign_id = :cid AND LOWER(customer_ref) = LOWER(:ref)
                                LIMIT 1
                            ');
                            $dupStmt->execute([':cid' => (int)$camp['id'], ':ref' => $customerRef]);
                            if ($dupStmt->fetch()) {
                                $duplicateRef = true;
                            }
                        }

                        if ($capExceeded) {
                            $pdo->rollBack();
                            $flash = 'تم بلوغ الحد الأقصى لاستخدام هذه القسيمة.';
                            $flashType = 'err';
                        } elseif ($duplicateRef) {
                            $pdo->rollBack();
                            $flash = 'تم استخدام هذا المرجع مسبقاً لنفس الحملة.';
                            $flashType = 'err';
                        } else {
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

                            $log = $pdo->prepare('
                                INSERT INTO admin_audit_logs (actor_user_id, actor_email, action_type, entity_type, entity_id, summary, ip_address)
                                VALUES (:uid, :email, "promo.redeemed", "campaign", :eid, :sum, :ip)
                            ');
                            $log->execute([
                                ':uid' => (int)$currentUser['id'],
                                ':email' => (string)$currentUser['email'],
                                ':eid' => (string)$camp['id'],
                                ':sum' => 'استرداد القسيمة ' . $camp['promo_code'] . ' عبر صفحة كاشير XAMPP.',
                                ':ip' => $_SERVER['REMOTE_ADDR'] ?? null,
                            ]);
                            $pdo->commit();

                            $receipt = [
                                'id' => $redId,
                                'store_name' => (string)$camp['store_name_ar'],
                                'campaign_name' => (string)$camp['name_ar'],
                                'promo_code' => strtoupper((string)$camp['promo_code']),
                                'token' => $token,
                                'discount_text' => (string)$camp['discount_text'],
                                'discount_amount_iqd' => $discountAmountIqd,
                                'customer_ref' => $customerRef !== '' ? $customerRef : '—',
                                'note' => $note !== '' ? $note : '—',
                                'redeemed_at' => date('Y-m-d H:i:s'),
                                'cashier' => (string)$currentUser['full_name'],
                            ];
                            $flash = 'تم التحقق من القسيمة وتسجيل الاسترداد بنجاح (إيصال #' . $redId . ').';
                        }
                    }
                } catch (Throwable $ex) {
                    if ($pdo->inTransaction()) {
                        $pdo->rollBack();
                    }
                    error_log('Cashier verify error: ' . $ex->getMessage());
                    $flash = 'حدث خطأ أثناء معالجة القسيمة، يرجى المحاولة مرة أخرى.';
                    $flashType = 'err';
                }
            }
        }
    }
}

$stores = [];
$recentRedemptions = [];
$selectedStoreId = isset($_POST['store_id']) ? (int)$_POST['store_id'] : (isset($_GET['store_id']) ? (int)$_GET['store_id'] : 0);

if ($pdo !== null && $canRedeem) {
    if ($merchantId !== null) {
        $sStmt = $pdo->prepare('SELECT id, name_ar, approval_status FROM stores WHERE merchant_id = :mid ORDER BY id DESC');
        $sStmt->execute([':mid' => $merchantId]);
        $stores = $sStmt->fetchAll();

        $rStmt = $pdo->prepare('
            SELECT r.id, r.promo_code, r.discount_text, r.discount_amount_iqd, r.customer_ref, r.note, r.redeemed_at, s.name_ar AS store_name
            FROM promo_redemptions r
            INNER JOIN stores s ON s.id = r.store_id
            WHERE s.merchant_id = :mid
            ORDER BY r.id DESC
            LIMIT 20
        ');
        $rStmt->execute([':mid' => $merchantId]);
        $recentRedemptions = $rStmt->fetchAll();
    } else {
        $stores = $pdo->query('SELECT id, name_ar, approval_status FROM stores ORDER BY id DESC')->fetchAll();
        try {
            $recentRedemptions = $pdo->query('
                SELECT r.id, r.promo_code, r.discount_text, r.discount_amount_iqd, r.customer_ref, r.note, r.redeemed_at, s.name_ar AS store_name
                FROM promo_redemptions r
                LEFT JOIN stores s ON s.id = r.store_id
                ORDER BY r.id DESC
                LIMIT 20
            ')->fetchAll();
        } catch (Throwable) {
            $recentRedemptions = [];
        }
    }
}
?>
<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>كاشير QR – Nearby Ads XAMPP</title>
  <style>
    :root { --teal: #0f766e; --bg: #f8fafc; --card: #fff; --border: #e2e8f0; --text: #0f172a; --muted: #64748b; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "Segoe UI", Tahoma, sans-serif; background: var(--bg); color: var(--text); }
    header { background: #fff; border-bottom: 1px solid var(--border); padding: 12px 16px; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; }
    .brand { font-weight: 700; font-size: 16px; }
    nav { display: flex; gap: 12px; align-items: center; font-size: 13px; }
    nav a { text-decoration: none; color: var(--teal); font-weight: 600; }
    main { max-width: 920px; margin: 20px auto; padding: 0 14px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 18px; margin-bottom: 16px; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    @media (max-width: 640px) { .grid { grid-template-columns: 1fr; } }
    label { display: block; font-size: 12px; font-weight: 600; color: #334155; margin-bottom: 4px; }
    input, select { width: 100%; border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 12px; font-size: 14px; background: #fff; }
    .mono { font-family: Consolas, monospace; direction: ltr; text-align: left; }
    .btn { background: var(--teal); color: #fff; border: 0; border-radius: 8px; padding: 10px 16px; font-size: 14px; cursor: pointer; font-weight: 700; }
    .btn-ghost { background: #fff; color: var(--text); border: 1px solid #cbd5e1; padding: 7px 12px; font-size: 12px; font-weight: 600; }
    .alert { padding: 12px 14px; border-radius: 8px; font-size: 13px; margin-bottom: 14px; font-weight: 600; }
    .alert-ok { background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; }
    .alert-err { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; }
    .receipt { border: 2px dashed var(--teal); background: #f0fdfa; border-radius: 10px; padding: 18px; margin-bottom: 16px; }
    .receipt-row { display: flex; justify-content: space-between; gap: 12px; padding: 6px 0; border-bottom: 1px solid #ccfbf1; font-size: 13px; }
    .receipt-row:last-child { border-bottom: 0; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: right; padding: 8px 9px; border-bottom: 1px solid #f1f5f9; }
    th { font-size: 12px; color: var(--muted); background: #f8fafc; }
    .table-wrap { overflow-x: auto; }
    @media print {
      .no-print { display: none !important; }
      body { background: #fff; }
      main { margin: 0; max-width: 100%; padding: 0; }
      .receipt { border: 1px solid #0f172a; background: #fff; }
    }
  </style>
</head>
<body>
  <header class="no-print">
    <div class="brand">Nearby Ads · كاشير التحقق من QR</div>
    <nav>
      <a href="dashboard.php">العودة إلى لوحة التشغيل</a>
      <?php if ($currentUser !== null): ?>
        <span style="color:#64748b;font-size:12px;"><?= e($currentUser['full_name']) ?></span>
        <form method="post" style="display:inline;">
          <input type="hidden" name="csrf" value="<?= e($csrf) ?>" />
          <input type="hidden" name="action" value="logout" />
          <button type="submit" class="btn btn-ghost">خروج</button>
        </form>
      <?php endif; ?>
    </nav>
  </header>

  <main>
    <?php if ($dbError !== null): ?>
      <div class="alert alert-err no-print">
        تعذر الاتصال بقاعدة البيانات: <?= e($dbError) ?>
        — يرجى تشغيل <a href="install.php">install.php</a> أولاً.
      </div>
    <?php endif; ?>

    <?php if ($flash !== null): ?>
      <div class="alert no-print <?= $flashType === 'err' ? 'alert-err' : 'alert-ok' ?>"><?= e($flash) ?></div>
    <?php endif; ?>

    <?php if ($receipt !== null): ?>
      <section class="receipt" aria-label="إيصال استرداد القسيمة">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <h2 style="margin:0;font-size:18px;color:#0f766e;">إيصال استرداد قسيمة خصم #<?= e($receipt['id']) ?></h2>
          <button type="button" onclick="window.print()" class="btn no-print" style="padding:7px 14px;font-size:12px;">طباعة الإيصال</button>
        </div>
        <div class="receipt-row"><span>المحل التجاري</span><strong><?= e($receipt['store_name']) ?></strong></div>
        <div class="receipt-row"><span>الحملة</span><span><?= e($receipt['campaign_name']) ?></span></div>
        <div class="receipt-row"><span>رمز الخصم</span><strong class="mono"><?= e($receipt['promo_code']) ?></strong></div>
        <div class="receipt-row"><span>العرض</span><span><?= e($receipt['discount_text']) ?></span></div>
        <div class="receipt-row"><span>قيمة الخصم الفعلي</span><strong class="mono"><?= number_format((float)$receipt['discount_amount_iqd'], 0) ?> IQD</strong></div>
        <div class="receipt-row"><span>مرجع الزبون</span><span class="mono"><?= e($receipt['customer_ref']) ?></span></div>
        <div class="receipt-row"><span>ملاحظة</span><span><?= e($receipt['note']) ?></span></div>
        <div class="receipt-row"><span>الكاشير</span><span><?= e($receipt['cashier']) ?></span></div>
        <div class="receipt-row"><span>وقت الاسترداد</span><span class="mono"><?= e($receipt['redeemed_at']) ?></span></div>
      </section>
    <?php endif; ?>

    <?php if (!$canRedeem && $pdo !== null): ?>
      <section class="card no-print">
        <h1 style="margin:0 0 6px;font-size:19px;">تسجيل دخول الكاشير / التاجر</h1>
        <p style="margin:0 0 14px;font-size:13px;color:#64748b;">سجّل الدخول بحساب التاجر أو المشرف للتحقق من قسائم QR وتسجيل عمليات الاسترداد.</p>
        <form method="post" class="grid">
          <input type="hidden" name="csrf" value="<?= e($csrf) ?>" />
          <input type="hidden" name="action" value="login" />
          <div>
            <label for="login-email">البريد الإلكتروني</label>
            <input id="login-email" type="email" name="email" class="mono" placeholder="merchant@nearbyads.iq" required />
          </div>
          <div>
            <label for="login-pass">كلمة المرور</label>
            <input id="login-pass" type="password" name="password" placeholder="••••••••" required />
          </div>
          <div style="grid-column:1 / -1;">
            <button type="submit" class="btn">دخول إلى شاشة الكاشير</button>
          </div>
        </form>
      </section>
    <?php endif; ?>

    <?php if ($canRedeem && $pdo !== null): ?>
      <section class="card no-print">
        <h1 style="margin:0 0 4px;font-size:19px;">التحقق من قسيمة QR / رمز الخصم</h1>
        <p style="margin:0 0 14px;font-size:13px;color:#64748b;">
          امسح رمز QR بجهاز القارئ أو الصق النص الكامل (مثل <span class="mono">NEARBY:1:HILLA20</span>) أو أدخل رمز الخصم يدوياً.
        </p>
        <form method="post" class="grid">
          <input type="hidden" name="csrf" value="<?= e($csrf) ?>" />
          <input type="hidden" name="action" value="verify_coupon" />
          <div>
            <label for="store_id">المحل التجاري</label>
            <select id="store_id" name="store_id">
              <option value="0">— تحديد تلقائي من القسيمة —</option>
              <?php foreach ($stores as $st): ?>
                <option value="<?= (int)$st['id'] ?>" <?= $selectedStoreId === (int)$st['id'] ? 'selected' : '' ?>>
                  <?= e($st['name_ar']) ?>
                </option>
              <?php endforeach; ?>
            </select>
          </div>
          <div>
            <label for="code_or_token">رمز الخصم أو محتوى QR</label>
            <input id="code_or_token" type="text" name="code_or_token" class="mono" placeholder="NEARBY:1:HILLA20" autofocus required />
          </div>
          <div>
            <label for="customer_ref">مرجع الزبون / الفاتورة (اختياري — يمنع التكرار)</label>
            <input id="customer_ref" type="text" name="customer_ref" class="mono" placeholder="INV-1024 أو رقم الهاتف" />
          </div>
          <div>
            <label for="discount_amount_iqd">قيمة الخصم بالدينار العراقي (اختياري)</label>
            <input id="discount_amount_iqd" type="number" name="discount_amount_iqd" min="0" step="250" class="mono" value="0" />
          </div>
          <div style="grid-column:1 / -1;">
            <label for="note">ملاحظة الكاشير (اختياري)</label>
            <input id="note" type="text" name="note" placeholder="مثال: طلب سفري / الفرع الرئيسي" />
          </div>
          <div style="grid-column:1 / -1;">
            <button type="submit" class="btn">تحقق وسجّل الاسترداد</button>
          </div>
        </form>
      </section>

      <section class="card no-print">
        <h2 style="margin:0 0 12px;font-size:16px;">آخر 20 عملية استرداد</h2>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>المحل</th>
                <th>الرمز</th>
                <th>العرض</th>
                <th>الخصم (د.ع)</th>
                <th>مرجع الزبون</th>
                <th>التوقيت</th>
              </tr>
            </thead>
            <tbody>
              <?php if (empty($recentRedemptions)): ?>
                <tr><td colspan="7" style="color:#64748b;text-align:center;padding:18px;">لا توجد عمليات استرداد مسجلة حتى الآن.</td></tr>
              <?php else: ?>
                <?php foreach ($recentRedemptions as $row): ?>
                  <tr>
                    <td class="mono"><?= (int)$row['id'] ?></td>
                    <td><?= e($row['store_name'] ?? '—') ?></td>
                    <td class="mono"><strong><?= e($row['promo_code']) ?></strong></td>
                    <td><?= e($row['discount_text']) ?></td>
                    <td class="mono"><?= number_format((float)$row['discount_amount_iqd'], 0) ?></td>
                    <td class="mono"><?= e($row['customer_ref'] ?: '—') ?></td>
                    <td class="mono"><?= e($row['redeemed_at']) ?></td>
                  </tr>
                <?php endforeach; ?>
              <?php endif; ?>
            </tbody>
          </table>
        </div>
      </section>
    <?php endif; ?>
  </main>
</body>
</html>
