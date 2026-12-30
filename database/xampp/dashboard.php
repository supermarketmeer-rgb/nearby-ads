<?php
/**
 * Nearby Ads – الإعلانات القريبة
 * Standalone Visual Operations Portal for XAMPP (PHP 8.2 + MariaDB PDO)
 * Open: http://localhost/nearby-ads/dashboard.php
 */

declare(strict_types=1);

session_start([
    'cookie_httponly' => true,
    'cookie_samesite' => 'Strict',
]);

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/geofence_engine.php';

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

$flash = null;
$flashType = 'ok';
$currentUser = $_SESSION['nearby_admin'] ?? null;

// Handle Auth Actions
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
            session_regenerate_id(true);
            $_SESSION['nearby_admin'] = [
                'id' => (int)$user['id'],
                'full_name' => (string)$user['full_name'],
                'email' => (string)$user['email'],
                'role' => (string)$user['role'],
            ];
            $currentUser = $_SESSION['nearby_admin'];
            $flash = 'تم تسجيل الدخول بنجاح إلى بوابة التشغيل المحلية.';
        } else {
            $flash = 'بيانات الدخول غير صحيحة أو الحساب موقوف.';
            $flashType = 'err';
        }
    } elseif ($action === 'logout') {
        unset($_SESSION['nearby_admin']);
        $currentUser = null;
        $flash = 'تم تسجيل الخروج بنجاح.';
    } elseif ($action === 'export_sql' && $currentUser !== null && $currentUser['role'] === 'super_admin') {
        $filename = 'nearby_ads_backup_' . date('Ymd_His') . '.sql';
        header('Content-Type: application/sql; charset=utf-8');
        header('Content-Disposition: attachment; filename="' . $filename . '"');
        header('X-Content-Type-Options: nosniff');
        echo "-- Nearby Ads MariaDB Backup\n";
        echo '-- Generated: ' . date('Y-m-d H:i:s') . "\n";
        echo "SET NAMES utf8mb4;\n";
        echo "SET FOREIGN_KEY_CHECKS = 0;\n\n";

        $tables = $pdo->query('SHOW TABLES')->fetchAll(PDO::FETCH_NUM);
        foreach ($tables as $tRow) {
            $table = (string)$tRow[0];
            $safeTable = '`' . str_replace('`', '``', $table) . '`';
            $createRow = $pdo->query('SHOW CREATE TABLE ' . $safeTable)->fetch(PDO::FETCH_NUM);
            if (!$createRow || !isset($createRow[1])) {
                continue;
            }
            echo "DROP TABLE IF EXISTS {$safeTable};\n";
            echo $createRow[1] . ";\n\n";

            $rows = $pdo->query('SELECT * FROM ' . $safeTable);
            while ($row = $rows->fetch(PDO::FETCH_ASSOC)) {
                $cols = [];
                $vals = [];
                foreach ($row as $col => $val) {
                    $cols[] = '`' . str_replace('`', '``', (string)$col) . '`';
                    $vals[] = $val === null ? 'NULL' : $pdo->quote((string)$val);
                }
                echo 'INSERT INTO ' . $safeTable . ' (' . implode(', ', $cols) . ') VALUES (' . implode(', ', $vals) . ");\n";
            }
            echo "\n";
        }
        echo "SET FOREIGN_KEY_CHECKS = 1;\n";

        try {
            $log = $pdo->prepare('INSERT INTO admin_audit_logs (actor_user_id, actor_email, action_type, entity_type, entity_id, summary) VALUES (:uid, :email, "db.backup_exported", "database", "all", :sum)');
            $log->execute([
                ':uid' => $currentUser['id'],
                ':email' => $currentUser['email'],
                ':sum' => 'تصدير نسخة احتياطية كاملة SQL (' . $filename . ').',
            ]);
        } catch (Throwable) {
            // Skip audit log failure during streaming download
        }
        exit;
    } elseif ($action === 'restore_sql' && $currentUser !== null && $currentUser['role'] === 'super_admin') {
        $file = $_FILES['sql_file'] ?? null;
        if (!is_array($file) || ($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
            $flash = 'يرجى اختيار ملف نسخة احتياطية SQL صالح.';
            $flashType = 'err';
        } elseif ((int)($file['size'] ?? 0) > 10 * 1024 * 1024) {
            $flash = 'حجم ملف SQL يتجاوز الحد المسموح (10 ميجابايت).';
            $flashType = 'err';
        } else {
            $origName = strtolower((string)($file['name'] ?? ''));
            if (!str_ends_with($origName, '.sql')) {
                $flash = 'يُسمح فقط برفع ملفات بامتداد .sql.';
                $flashType = 'err';
            } else {
                $sqlContent = (string)file_get_contents((string)$file['tmp_name']);
                $dangerousPattern = '/\b(INTO\s+OUTFILE|INTO\s+DUMPFILE|LOAD\s+DATA|LOAD_FILE\s*\()\b/i';
                if (preg_match($dangerousPattern, $sqlContent) === 1) {
                    $flash = 'تم رفض الملف لاحتوائه على تعليمات SQL غير آمنة.';
                    $flashType = 'err';
                } else {
                    // Split SQL statements cleanly while respecting quoted strings & comments
                    $statements = [];
                    $buffer = '';
                    $len = strlen($sqlContent);
                    $inSingle = false;
                    $inDouble = false;
                    $escaped = false;
                    for ($i = 0; $i < $len; $i++) {
                        $ch = $sqlContent[$i];
                        $next = $i + 1 < $len ? $sqlContent[$i + 1] : '';

                        if (!$inSingle && !$inDouble) {
                            if ($ch === '-' && $next === '-') {
                                while ($i < $len && $sqlContent[$i] !== "\n") {
                                    $i++;
                                }
                                continue;
                            }
                            if ($ch === '#') {
                                while ($i < $len && $sqlContent[$i] !== "\n") {
                                    $i++;
                                }
                                continue;
                            }
                            if ($ch === '/' && $next === '*') {
                                $i += 2;
                                while ($i + 1 < $len && !($sqlContent[$i] === '*' && $sqlContent[$i + 1] === '/')) {
                                    $i++;
                                }
                                $i++;
                                continue;
                            }
                        }

                        if ($escaped) {
                            $buffer .= $ch;
                            $escaped = false;
                            continue;
                        }
                        if ($ch === '\\' && ($inSingle || $inDouble)) {
                            $buffer .= $ch;
                            $escaped = true;
                            continue;
                        }
                        if ($ch === "'" && !$inDouble) {
                            $inSingle = !$inSingle;
                        } elseif ($ch === '"' && !$inSingle) {
                            $inDouble = !$inDouble;
                        }

                        if ($ch === ';' && !$inSingle && !$inDouble) {
                            $trimmed = trim($buffer);
                            if ($trimmed !== '') {
                                $statements[] = $trimmed;
                            }
                            $buffer = '';
                        } else {
                            $buffer .= $ch;
                        }
                    }
                    $tail = trim($buffer);
                    if ($tail !== '') {
                        $statements[] = $tail;
                    }

                    $executed = 0;
                    try {
                        $pdo->exec('SET FOREIGN_KEY_CHECKS = 0');
                        foreach ($statements as $stmtSql) {
                            $pdo->exec($stmtSql);
                            $executed++;
                        }
                        $pdo->exec('SET FOREIGN_KEY_CHECKS = 1');

                        try {
                            $log = $pdo->prepare('INSERT INTO admin_audit_logs (actor_user_id, actor_email, action_type, entity_type, entity_id, summary) VALUES (:uid, :email, "db.backup_restored", "database", "all", :sum)');
                            $log->execute([
                                ':uid' => $currentUser['id'],
                                ':email' => $currentUser['email'],
                                ':sum' => 'استعادة قاعدة البيانات من ملف ' . basename($origName) . ' (' . $executed . ' أمر SQL).',
                            ]);
                        } catch (Throwable) {
                            // Non-fatal
                        }
                        $flash = 'تمت استعادة النسخة الاحتياطية بنجاح (' . $executed . ' أمر SQL منفذ).';
                    } catch (Throwable $rx) {
                        try {
                            $pdo->exec('SET FOREIGN_KEY_CHECKS = 1');
                        } catch (Throwable) {
                            // ignore
                        }
                        $flash = 'تعذرت استعادة قاعدة البيانات: ' . $rx->getMessage();
                        $flashType = 'err';
                    }
                }
            }
        }
    } elseif ($action === 'update_plan_price' && $currentUser !== null && in_array($currentUser['role'], ['super_admin', 'finance_admin'], true)) {
        $planId = (int)($_POST['plan_id'] ?? 0);
        $newPrice = (float)($_POST['price_iqd'] ?? -1);
        if ($planId > 0 && $newPrice >= 0 && $newPrice <= 50000000) {
            $upd = $pdo->prepare('UPDATE subscription_plans SET price_iqd = :price WHERE id = :id');
            $upd->execute([':price' => $newPrice, ':id' => $planId]);

            $log = $pdo->prepare('INSERT INTO admin_audit_logs (actor_user_id, actor_email, action_type, entity_type, entity_id, summary) VALUES (:uid, :email, "plan.updated", "subscription_plan", :eid, :sum)');
            $log->execute([
                ':uid' => $currentUser['id'],
                ':email' => $currentUser['email'],
                ':eid' => (string)$planId,
                ':sum' => 'تحديث تسعيرة الباقة رقم ' . $planId . ' إلى ' . number_format($newPrice, 0) . ' د.ع من لوحة XAMPP.',
            ]);
            $flash = 'تم تحديث سعر الباقة رقم #' . $planId . ' إلى ' . number_format($newPrice, 0) . ' د.ع.';
        } else {
            $flash = 'قيمة السعر غير صالحة.';
            $flashType = 'err';
        }
    } elseif ($currentUser !== null && in_array($currentUser['role'], ['super_admin', 'moderator'], true)) {
        if ($action === 'approve_store' || $action === 'reject_store') {
            $storeId = (int)($_POST['store_id'] ?? 0);
            $newStatus = $action === 'approve_store' ? 'approved' : 'rejected';
            $upd = $pdo->prepare('UPDATE stores SET approval_status = :st WHERE id = :id');
            $upd->execute([':st' => $newStatus, ':id' => $storeId]);

            $log = $pdo->prepare('INSERT INTO admin_audit_logs (actor_user_id, actor_email, action_type, entity_type, entity_id, summary) VALUES (:uid, :email, :act, "store", :eid, :sum)');
            $log->execute([
                ':uid' => $currentUser['id'],
                ':email' => $currentUser['email'],
                ':act' => 'store.' . $newStatus,
                ':eid' => (string)$storeId,
                ':sum' => "تحديث حالة المتجر رقم {$storeId} إلى {$newStatus} من لوحة XAMPP.",
            ]);
            $flash = "تم تحديث حالة المتجر رقم #{$storeId}.";
        } elseif ($action === 'activate_campaign' || $action === 'pause_campaign') {
            $campId = (int)($_POST['campaign_id'] ?? 0);
            $newStatus = $action === 'activate_campaign' ? 'active' : 'paused';
            $upd = $pdo->prepare('UPDATE campaigns SET status = :st WHERE id = :id');
            $upd->execute([':st' => $newStatus, ':id' => $campId]);
            $flash = "تم تحديث حالة الحملة رقم #{$campId}.";
        }
    } else {
        $flash = 'يتطلب هذا الإجراء تسجيل دخول بصلاحية إدارية مناسبة.';
        $flashType = 'err';
    }
}

$tab = (string)($_GET['tab'] ?? 'overview');
$kpi = ['stores' => 0, 'campaigns' => 0, 'users' => 0, 'complaints' => 0, 'paid_iqd' => 0.0, 'redemptions' => 0, 'discounts_iqd' => 0.0];
$stores = [];
$campaigns = [];
$plans = [];
$mapPoints = [];
$promoRedemptions = [];
$users = [];
$logs = [];
$geoResult = null;

if ($pdo !== null) {
    $kpi['stores'] = (int)$pdo->query('SELECT COUNT(*) FROM stores')->fetchColumn();
    $kpi['campaigns'] = (int)$pdo->query("SELECT COUNT(*) FROM campaigns WHERE status = 'active'")->fetchColumn();
    $kpi['users'] = (int)$pdo->query('SELECT COUNT(*) FROM users')->fetchColumn();
    $kpi['complaints'] = (int)$pdo->query("SELECT COUNT(*) FROM complaints WHERE status = 'open'")->fetchColumn();
    $kpi['paid_iqd'] = (float)$pdo->query("SELECT COALESCE(SUM(total_iqd), 0) FROM invoices WHERE status = 'paid'")->fetchColumn();

    $stores = $pdo->query('
        SELECT s.id, s.name_ar, s.phone, s.approval_status, c.name_ar AS city_name, l.address_ar, l.latitude, l.longitude
        FROM stores s
        LEFT JOIN cities c ON c.id = s.city_id
        LEFT JOIN locations l ON l.id = s.location_id
        ORDER BY s.id DESC
        LIMIT 50
    ')->fetchAll();

    $campaigns = $pdo->query('
        SELECT ca.id, ca.store_id, ca.name_ar, ca.radius_meters, ca.status, ca.start_date, ca.end_date, s.name_ar AS store_name
        FROM campaigns ca
        LEFT JOIN stores s ON s.id = ca.store_id
        ORDER BY ca.id DESC
        LIMIT 50
    ')->fetchAll();

    $plans = $pdo->query('
        SELECT id, code, name_ar, name_en, price_iqd, currency, billing_cycle_days, max_active_campaigns, max_radius_meters, max_branches, is_active
        FROM subscription_plans
        ORDER BY price_iqd ASC
    ')->fetchAll();

    $mapRows = $pdo->query('
        SELECT s.id AS store_id, s.name_ar AS store_name, s.approval_status, l.address_ar, l.latitude, l.longitude,
               ca.name_ar AS campaign_name, ca.radius_meters, ca.status AS campaign_status
        FROM stores s
        INNER JOIN locations l ON l.id = s.location_id
        LEFT JOIN campaigns ca ON ca.store_id = s.id AND ca.status = "active"
        WHERE l.latitude IS NOT NULL AND l.longitude IS NOT NULL
        LIMIT 100
    ')->fetchAll();
    foreach ($mapRows as $mr) {
        $mapPoints[] = [
            'storeName' => (string)$mr['store_name'],
            'address' => (string)($mr['address_ar'] ?? ''),
            'approval' => (string)$mr['approval_status'],
            'lat' => (float)$mr['latitude'],
            'lng' => (float)$mr['longitude'],
            'campaignName' => (string)($mr['campaign_name'] ?? ''),
            'radiusMeters' => $mr['radius_meters'] !== null ? (int)$mr['radius_meters'] : 0,
        ];
    }

    $users = $pdo->query('SELECT id, full_name, email, role, mfa_enabled, is_active FROM users ORDER BY id DESC LIMIT 50')->fetchAll();
    $logs = $pdo->query('SELECT action_type, actor_email, summary, created_at FROM admin_audit_logs ORDER BY id DESC LIMIT 30')->fetchAll();

    try {
        $kpi['redemptions'] = (int)$pdo->query('SELECT COUNT(*) FROM promo_redemptions')->fetchColumn();
        $kpi['discounts_iqd'] = (float)$pdo->query('SELECT COALESCE(SUM(discount_amount_iqd), 0) FROM promo_redemptions')->fetchColumn();
        $promoRedemptions = $pdo->query('
            SELECT r.promo_code, r.discount_text, r.discount_amount_iqd, r.customer_ref, r.redeemed_at, s.name_ar AS store_name
            FROM promo_redemptions r
            LEFT JOIN stores s ON s.id = r.store_id
            ORDER BY r.id DESC
            LIMIT 25
        ')->fetchAll();
    } catch (Throwable) {
        $promoRedemptions = [];
    }

    if ($tab === 'geofence' && isset($_GET['lat'], $_GET['lng'])) {
        $lat = (float)$_GET['lat'];
        $lng = (float)$_GET['lng'];
        $geoResult = GeofenceEngine::evaluate($pdo, (int)($currentUser['id'] ?? 0), $lat, $lng, 2500);
    }
}
?>
<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>لوحة تشغيل Nearby Ads – XAMPP</title>
  <?php if ($tab === 'map'): ?>
    <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" crossorigin="anonymous" />
    <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" crossorigin="anonymous"></script>
  <?php endif; ?>
  <style>
    :root { --teal: #0f766e; --bg: #f8fafc; --card: #fff; --border: #e2e8f0; --text: #0f172a; --muted: #64748b; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "Segoe UI", Tahoma, sans-serif; background: var(--bg); color: var(--text); }
    header { background: #fff; border-bottom: 1px solid var(--border); padding: 14px 20px; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; }
    .brand { font-weight: 700; font-size: 17px; }
    nav { display: flex; flex-wrap: wrap; gap: 14px; font-size: 13px; }
    nav a { text-decoration: none; color: var(--muted); font-weight: 600; padding-bottom: 3px; border-bottom: 2px solid transparent; }
    nav a.active { color: var(--teal); border-bottom-color: var(--teal); }
    main { max-width: 1180px; margin: 22px auto; padding: 0 16px; }
    .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 18px; }
    @media (max-width: 820px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 16px; margin-bottom: 16px; }
    .kpi-label { font-size: 12px; color: var(--muted); }
    .kpi-val { font-size: 22px; font-weight: 700; margin-top: 6px; font-family: Consolas, monospace; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: right; padding: 9px 10px; border-bottom: 1px solid #f1f5f9; }
    th { font-size: 12px; color: var(--muted); background: #f8fafc; }
    .mono { font-family: Consolas, monospace; direction: ltr; display: inline-block; }
    .btn { background: var(--teal); color: #fff; border: 0; border-radius: 6px; padding: 6px 12px; font-size: 12px; cursor: pointer; font-weight: 600; }
    .btn-red { background: #b91c1c; }
    .btn-ghost { background: #fff; color: var(--text); border: 1px solid #cbd5e1; }
    .alert { padding: 11px 14px; border-radius: 8px; font-size: 13px; margin-bottom: 14px; }
    .alert-ok { background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; }
    .alert-err { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; }
    input[type=email], input[type=password], input[type=text] { border: 1px solid #cbd5e1; border-radius: 6px; padding: 7px 10px; font-size: 13px; }
  </style>
</head>
<body>
  <header>
    <div class="brand">Nearby Ads · لوحة XAMPP</div>
    <nav>
      <a class="<?= $tab === 'overview' ? 'active' : '' ?>" href="?tab=overview">ملخص التشغيل</a>
      <a class="<?= $tab === 'stores' ? 'active' : '' ?>" href="?tab=stores">المحلات والحملات</a>
      <a class="<?= $tab === 'map' ? 'active' : '' ?>" href="?tab=map">خريطة الحلة (Leaflet)</a>
      <a class="<?= $tab === 'plans' ? 'active' : '' ?>" href="?tab=plans">الباقات والأسعار</a>
      <a class="<?= $tab === 'geofence' ? 'active' : '' ?>" href="?tab=geofence">مختبر النطاق (PHP)</a>
      <a class="<?= $tab === 'users' ? 'active' : '' ?>" href="?tab=users">المستخدمون والتدقيق</a>
      <a class="<?= $tab === 'backup' ? 'active' : '' ?>" href="?tab=backup">نسخ احتياطي SQL</a>
      <a href="cashier.php">كاشير QR</a>
      <a href="api/stores" target="_blank" rel="noopener">REST API</a>
    </nav>
    <div style="font-size:12px;">
      <?php if ($currentUser !== null): ?>
        <span><?= e($currentUser['full_name']) ?> (<?= e($currentUser['role']) ?>)</span>
        <form method="post" style="display:inline;margin-right:8px;">
          <input type="hidden" name="csrf" value="<?= e($csrf) ?>" />
          <input type="hidden" name="action" value="logout" />
          <button type="submit" class="btn btn-ghost">خروج</button>
        </form>
      <?php else: ?>
        <span style="color:#64748b;">وضع العرض — سجّل الدخول للتعديل</span>
      <?php endif; ?>
    </div>
  </header>

  <main>
    <?php if ($dbError !== null): ?>
      <div class="alert alert-err">
        تعذر الاتصال بقاعدة البيانات: <?= e($dbError) ?><br />
        افتح <a href="install.php" style="font-weight:700;color:#991b1b;">install.php</a> لإعداد قاعدة البيانات وتوليد ملف الإعدادات تلقائياً.
      </div>
    <?php endif; ?>

    <?php if ($flash !== null): ?>
      <div class="alert <?= $flashType === 'err' ? 'alert-err' : 'alert-ok' ?>"><?= e($flash) ?></div>
    <?php endif; ?>

    <?php if ($currentUser === null && $pdo !== null): ?>
      <form method="post" class="card" style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;">
        <input type="hidden" name="csrf" value="<?= e($csrf) ?>" />
        <input type="hidden" name="action" value="login" />
        <strong style="font-size:13px;">دخول الإدارة:</strong>
        <input type="email" name="email" placeholder="admin@nearbyads.iq" class="mono" required />
        <input type="password" name="password" placeholder="كلمة المرور" required />
        <button type="submit" class="btn">تسجيل الدخول</button>
      </form>
    <?php endif; ?>

    <div class="kpis">
      <div class="card"><div class="kpi-label">إجمالي المحلات</div><div class="kpi-val"><?= e($kpi['stores']) ?></div></div>
      <div class="card"><div class="kpi-label">الحملات الفعالة</div><div class="kpi-val"><?= e($kpi['campaigns']) ?></div></div>
      <div class="card"><div class="kpi-label">الفواتير المحصلة (IQD)</div><div class="kpi-val"><?= e(number_format($kpi['paid_iqd'], 0)) ?></div></div>
      <div class="card"><div class="kpi-label">الشكاوى المفتوحة</div><div class="kpi-val"><?= e($kpi['complaints']) ?></div></div>
    </div>

    <?php if ($tab === 'overview' || $tab === 'stores'): ?>
      <div class="card">
        <h3 style="margin-top:0;font-size:15px;">المحلات المسجلة في MariaDB (<?= count($stores) ?>)</h3>
        <div style="overflow-x:auto;">
          <table>
            <thead><tr><th>المحل</th><th>المدينة / العنوان</th><th>الهاتف</th><th>الحالة</th><th>إجراء</th></tr></thead>
            <tbody>
              <?php if (empty($stores)): ?>
                <tr><td colspan="5" style="text-align:center;color:#64748b;padding:20px;">لا توجد محلات بعد. أضف المحلات عبر REST API أو phpMyAdmin.</td></tr>
              <?php else: foreach ($stores as $s): ?>
                <tr>
                  <td><?= e($s['name_ar']) ?></td>
                  <td><?= e($s['city_name']) ?> · <?= e($s['address_ar']) ?></td>
                  <td><span class="mono"><?= e($s['phone']) ?></span></td>
                  <td><?= e($s['approval_status']) ?></td>
                  <td>
                    <form method="post" style="display:inline-flex;gap:6px;">
                      <input type="hidden" name="csrf" value="<?= e($csrf) ?>" />
                      <input type="hidden" name="store_id" value="<?= e($s['id']) ?>" />
                      <button type="submit" name="action" value="approve_store" class="btn">اعتماد</button>
                      <button type="submit" name="action" value="reject_store" class="btn btn-red">رفض</button>
                    </form>
                  </td>
                </tr>
              <?php endforeach; endif; ?>
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <h3 style="margin-top:0;font-size:15px;">الحملات الإعلانية (<?= count($campaigns) ?>)</h3>
        <div style="overflow-x:auto;">
          <table>
            <thead><tr><th>الحملة</th><th>المحل</th><th>النطاق</th><th>الفترة</th><th>الحالة</th><th>إجراء</th></tr></thead>
            <tbody>
              <?php if (empty($campaigns)): ?>
                <tr><td colspan="6" style="text-align:center;color:#64748b;padding:20px;">لا توجد حملات مسجلة بعد.</td></tr>
              <?php else: foreach ($campaigns as $c): ?>
                <tr>
                  <td><?= e($c['name_ar']) ?></td>
                  <td><?= e($c['store_name']) ?></td>
                  <td><span class="mono"><?= e($c['radius_meters']) ?>m</span></td>
                  <td><span class="mono"><?= e($c['start_date']) ?> → <?= e($c['end_date']) ?></span></td>
                  <td><?= e($c['status']) ?></td>
                  <td>
                    <form method="post" style="display:inline-flex;gap:6px;">
                      <input type="hidden" name="csrf" value="<?= e($csrf) ?>" />
                      <input type="hidden" name="campaign_id" value="<?= e($c['id']) ?>" />
                      <button type="submit" name="action" value="activate_campaign" class="btn">تفعيل</button>
                      <button type="submit" name="action" value="pause_campaign" class="btn btn-ghost">إيقاف</button>
                    </form>
                  </td>
                </tr>
              <?php endforeach; endif; ?>
            </tbody>
          </table>
        </div>
      </div>

      <?php if ($tab === 'overview'): ?>
        <div class="card">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;">
            <h3 style="margin:0;font-size:15px;">آخر استردادات قسائم QR (<?= e($kpi['redemptions']) ?>)</h3>
            <span class="mono" style="font-size:12px;color:#0f766e;">إجمالي الخصومات: <?= e(number_format($kpi['discounts_iqd'], 0)) ?> IQD</span>
          </div>
          <div style="overflow-x:auto;">
            <table>
              <thead><tr><th>الرمز</th><th>المحل</th><th>الخصم</th><th>القيمة (د.ع)</th><th>المرجع</th><th>الوقت</th></tr></thead>
              <tbody>
                <?php if (empty($promoRedemptions)): ?>
                  <tr><td colspan="6" style="text-align:center;color:#64748b;padding:18px;">لا توجد استردادات مسجلة بعد (تأكد من تحديث جدول promo_redemptions).</td></tr>
                <?php else: foreach ($promoRedemptions as $r): ?>
                  <tr>
                    <td><span class="mono" style="color:#0f766e;font-weight:700;"><?= e($r['promo_code']) ?></span></td>
                    <td><?= e($r['store_name'] ?? '—') ?></td>
                    <td><?= e($r['discount_text']) ?></td>
                    <td><span class="mono"><?= e(number_format((float)$r['discount_amount_iqd'], 0)) ?></span></td>
                    <td><span class="mono"><?= e($r['customer_ref'] ?? '—') ?></span></td>
                    <td><span class="mono"><?= e($r['redeemed_at']) ?></span></td>
                  </tr>
                <?php endforeach; endif; ?>
              </tbody>
            </table>
          </div>
        </div>
      <?php endif; ?>
    <?php elseif ($tab === 'geofence'): ?>
      <div class="card">
        <h3 style="margin-top:0;font-size:15px;">اختبار محرك Geofencing مباشرة عبر PHP + MariaDB</h3>
        <form method="get" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:14px;">
          <input type="hidden" name="tab" value="geofence" />
          <label style="font-size:12px;">Lat: <input type="text" name="lat" value="<?= e($_GET['lat'] ?? '32.4822') ?>" class="mono" style="width:130px;" /></label>
          <label style="font-size:12px;">Lng: <input type="text" name="lng" value="<?= e($_GET['lng'] ?? '44.4328') ?>" class="mono" style="width:130px;" /></label>
          <button type="submit" class="btn">تقييم الإحداثية</button>
        </form>
        <?php if ($geoResult !== null): ?>
          <p style="font-size:13px;color:#475569;">عدد الحملات المؤهلة: <strong><?= count($geoResult) ?></strong></p>
          <?php if (!empty($geoResult)): ?>
            <table>
              <thead><tr><th>المتجر</th><th>العنوان</th><th>المسافة</th><th>النطاق</th><th>الأولوية</th></tr></thead>
              <tbody>
                <?php foreach ($geoResult as $row): ?>
                  <tr>
                    <td><?= e($row['store_name_ar']) ?></td>
                    <td><?= e($row['title_ar']) ?></td>
                    <td><span class="mono"><?= e($row['distance_meters']) ?>m</span></td>
                    <td><span class="mono"><?= e($row['radius_meters']) ?>m</span></td>
                    <td><?= e($row['priority_score']) ?></td>
                  </tr>
                <?php endforeach; ?>
              </tbody>
            </table>
          <?php endif; ?>
        <?php endif; ?>
      </div>
    <?php elseif ($tab === 'map'): ?>
      <div class="card">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:12px;">
          <div>
            <h3 style="margin:0;font-size:15px;">خريطة المحلات ونطاقات الحملات النشطة (OpenStreetMap / Leaflet)</h3>
            <p style="margin:4px 0 0;font-size:12px;color:#64748b;">تعرض البيانات الحية مباشرة من MariaDB مع دوائر النطاق الجغرافي للحملات الفعالة.</p>
          </div>
          <span class="mono" style="font-size:12px;color:#0f766e;">32.4822, 44.4328 · الحلة</span>
        </div>
        <div id="nearby-map" style="height:460px;width:100%;border-radius:8px;border:1px solid #cbd5e1;z-index:1;"></div>
      </div>
      <script>
        (function () {
          if (typeof L === 'undefined') return;
          var points = <?= json_encode($mapPoints, JSON_HEX_TAG | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_HEX_AMP | JSON_UNESCAPED_UNICODE) ?>;
          var map = L.map('nearby-map').setView([32.4822, 44.4328], 14);
          L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; OpenStreetMap contributors'
          }).addTo(map);

          var bounds = [];
          points.forEach(function (pt) {
            if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) return;
            var ll = [pt.lat, pt.lng];
            bounds.push(ll);

            var color = pt.approval === 'approved' ? '#0f766e' : '#d97706';
            var marker = L.circleMarker(ll, {
              radius: 7,
              color: color,
              fillColor: color,
              fillOpacity: 0.9,
              weight: 2
            }).addTo(map);

            var popupEl = document.createElement('div');
            popupEl.style.direction = 'rtl';
            popupEl.style.textAlign = 'right';
            popupEl.style.fontFamily = 'Segoe UI, Tahoma, sans-serif';
            popupEl.style.fontSize = '12px';

            var titleEl = document.createElement('strong');
            titleEl.textContent = pt.storeName;
            popupEl.appendChild(titleEl);

            if (pt.address) {
              var addrEl = document.createElement('div');
              addrEl.textContent = pt.address;
              popupEl.appendChild(addrEl);
            }
            if (pt.campaignName && pt.radiusMeters > 0) {
              var campEl = document.createElement('div');
              campEl.style.color = '#0f766e';
              campEl.textContent = 'حملة نشطة: ' + pt.campaignName + ' (' + pt.radiusMeters + 'م)';
              popupEl.appendChild(campEl);
            }
            marker.bindPopup(popupEl);

            if (pt.radiusMeters > 0) {
              L.circle(ll, {
                radius: pt.radiusMeters,
                color: '#0f766e',
                fillColor: '#0f766e',
                fillOpacity: 0.14,
                weight: 1.5
              }).addTo(map);
            }
          });
          if (bounds.length > 0) {
            map.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
          }
        })();
      </script>
    <?php elseif ($tab === 'plans'): ?>
      <div class="card">
        <h3 style="margin-top:0;font-size:15px;">إدارة الباقات وتعديل الأسعار (IQD)</h3>
        <p style="font-size:12px;color:#64748b;margin-top:0;">
          تعديل الأسعار محمي بتسجيل دخول المدير العام (<span class="mono">super_admin</span>) أو المسؤول المالي (<span class="mono">finance_admin</span>) ويُسجّل تلقائياً في سجل التدقيق.
        </p>
        <div style="overflow-x:auto;">
          <table>
            <thead><tr><th>الباقة</th><th>الحدود</th><th>المدة</th><th>الحالة</th><th>السعر الشهري (د.ع)</th></tr></thead>
            <tbody>
              <?php if (empty($plans)): ?>
                <tr><td colspan="5" style="text-align:center;color:#64748b;padding:20px;">لا توجد باقات في قاعدة البيانات. استورد ملف <span class="mono">002_seed_hilla.sql</span>.</td></tr>
              <?php else: foreach ($plans as $p): ?>
                <tr>
                  <td>
                    <strong><?= e($p['name_ar']) ?></strong><br />
                    <span class="mono" style="font-size:11px;color:#64748b;"><?= e($p['code']) ?></span>
                  </td>
                  <td><?= e($p['max_active_campaigns']) ?> حملات · <?= e($p['max_radius_meters']) ?>م · <?= e($p['max_branches']) ?> فروع</td>
                  <td><span class="mono"><?= e($p['billing_cycle_days']) ?>d</span></td>
                  <td><?= (int)$p['is_active'] === 1 ? 'مفعّلة' : 'موقوفة' ?></td>
                  <td>
                    <form method="post" style="display:flex;gap:8px;align-items:center;">
                      <input type="hidden" name="csrf" value="<?= e($csrf) ?>" />
                      <input type="hidden" name="action" value="update_plan_price" />
                      <input type="hidden" name="plan_id" value="<?= e($p['id']) ?>" />
                      <input type="text" name="price_iqd" value="<?= e((int)$p['price_iqd']) ?>" class="mono" style="width:120px;" required />
                      <button type="submit" class="btn">حفظ السعر</button>
                    </form>
                  </td>
                </tr>
              <?php endforeach; endif; ?>
            </tbody>
          </table>
        </div>
      </div>
    <?php elseif ($tab === 'users'): ?>
      <div class="card">
        <h3 style="margin-top:0;font-size:15px;">المستخدمون وحالة MFA (<?= count($users) ?>)</h3>
        <table>
          <thead><tr><th>الاسم</th><th>البريد</th><th>الدور</th><th>MFA</th><th>الحالة</th></tr></thead>
          <tbody>
            <?php foreach ($users as $u): ?>
              <tr>
                <td><?= e($u['full_name']) ?></td>
                <td><span class="mono"><?= e($u['email']) ?></span></td>
                <td><?= e($u['role']) ?></td>
                <td><?= (int)$u['mfa_enabled'] === 1 ? 'مفعّل' : 'غير مفعّل' ?></td>
                <td><?= (int)$u['is_active'] === 1 ? 'نشط' : 'موقوف' ?></td>
              </tr>
            <?php endforeach; ?>
          </tbody>
        </table>
      </div>
      <div class="card">
        <h3 style="margin-top:0;font-size:15px;">سجل التدقيق (آخر 30 عملية)</h3>
        <table>
          <thead><tr><th>العملية</th><th>المنفّذ</th><th>التفاصيل</th><th>الوقت</th></tr></thead>
          <tbody>
            <?php foreach ($logs as $l): ?>
              <tr>
                <td><span class="mono"><?= e($l['action_type']) ?></span></td>
                <td><span class="mono"><?= e($l['actor_email']) ?></span></td>
                <td><?= e($l['summary']) ?></td>
                <td><span class="mono"><?= e($l['created_at']) ?></span></td>
              </tr>
            <?php endforeach; ?>
          </tbody>
        </table>
      </div>
    <?php elseif ($tab === 'backup'): ?>
      <div class="card">
        <h3 style="margin-top:0;font-size:16px;">النسخ الاحتياطي واستعادة قاعدة البيانات (SQL)</h3>
        <p style="font-size:13px;color:#64748b;margin-top:4px;">
          أداة مخصصة للمدير العام (<span class="mono">super_admin</span>) لتصدير نسخة كاملة من جداول MariaDB/MySQL عبر PDO دون الاعتماد على أوامر النظام الخارجية، أو استعادة نسخة سابقة بأمان.
        </p>

        <?php if ($currentUser === null || $currentUser['role'] !== 'super_admin'): ?>
          <div class="alert alert-err" style="margin-top:12px;">
            يتطلب التصدير والاستعادة تسجيل الدخول بحساب <span class="mono">super_admin</span> أولاً.
          </div>
        <?php else: ?>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px;margin-top:16px;">
            <form method="post" style="border:1px solid var(--border);border-radius:10px;padding:16px;background:#f8fafc;">
              <input type="hidden" name="csrf" value="<?= e($csrf) ?>" />
              <input type="hidden" name="action" value="export_sql" />
              <h4 style="margin:0 0 6px;font-size:14px;">تصدير نسخة احتياطية كاملة</h4>
              <p style="margin:0 0 12px;font-size:12px;color:#64748b;">
                يحمّل ملف <span class="mono">.sql</span> يشمل بنية الجداول وجميع البيانات بترميز UTF-8 الكامل للعربية.
              </p>
              <button type="submit" class="btn">تحميل ملف SQL الآن</button>
            </form>

            <form method="post" enctype="multipart/form-data" style="border:1px solid #fecaca;border-radius:10px;padding:16px;background:#fef2f2;">
              <input type="hidden" name="csrf" value="<?= e($csrf) ?>" />
              <input type="hidden" name="action" value="restore_sql" />
              <h4 style="margin:0 0 6px;font-size:14px;color:#991b1b;">استعادة من ملف SQL (حد أقصى 10MB)</h4>
              <p style="margin:0 0 10px;font-size:12px;color:#7f1d1d;">
                تنبيه: سيتم استبدال البيانات الحالية بمحتوى النسخة المرفوعة. يُفضّل تحميل نسخة احتياطية أولاً.
              </p>
              <input type="file" name="sql_file" accept=".sql" required style="margin-bottom:10px;display:block;font-size:12px;" />
              <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:#7f1d1d;margin-bottom:10px;">
                <input type="checkbox" name="confirm_restore" value="1" required />
                أؤكد استبدال البيانات الحالية بمحتوى الملف المرفوع
              </label>
              <button type="submit" class="btn btn-red">تنفيذ الاستعادة</button>
            </form>
          </div>
        <?php endif; ?>
      </div>
    <?php endif; ?>
  </main>
</body>
</html>
