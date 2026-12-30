<?php
/**
 * Nearby Ads – الإعلانات القريبة
 * Automated XAMPP / MariaDB Installation Wizard (PHP 8.2+)
 * Open: http://localhost/nearby-ads/install.php
 * Lock/delete this file after setup completes.
 */

declare(strict_types=1);

session_start([
    'cookie_httponly' => true,
    'cookie_samesite' => 'Strict',
]);

$lockFile = __DIR__ . '/install.lock';
$isLocked = is_file($lockFile);

if (empty($_SESSION['install_csrf'])) {
    $_SESSION['install_csrf'] = bin2hex(random_bytes(32));
}
$csrf = (string)$_SESSION['install_csrf'];

function e(string $v): string
{
    return htmlspecialchars($v, ENT_QUOTES, 'UTF-8');
}

function splitSqlStatements(string $sql): array
{
    $sql = preg_replace('/^\s*--.*$/m', '', $sql) ?? $sql;
    $statements = [];
    $buffer = '';
    $inSingle = false;
    $inDouble = false;
    $len = strlen($sql);

    for ($i = 0; $i < $len; $i++) {
        $ch = $sql[$i];
        $prev = $i > 0 ? $sql[$i - 1] : '';

        if ($ch === "'" && !$inDouble && $prev !== '\\') {
            $inSingle = !$inSingle;
        } elseif ($ch === '"' && !$inSingle && $prev !== '\\') {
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

    $last = trim($buffer);
    if ($last !== '') {
        $statements[] = $last;
    }

    return $statements;
}

$checks = [
    ['label' => 'إصدار PHP 8.1 أو أحدث', 'ok' => version_compare(PHP_VERSION, '8.1.0', '>='), 'detail' => PHP_VERSION],
    ['label' => 'امتداد PDO MySQL', 'ok' => extension_loaded('pdo_mysql'), 'detail' => extension_loaded('pdo_mysql') ? 'متوفر' : 'غير مفعّل'],
    ['label' => 'امتداد OpenSSL', 'ok' => extension_loaded('openssl'), 'detail' => extension_loaded('openssl') ? 'متوفر' : 'غير مفعّل'],
    ['label' => 'امتداد mbstring (UTF-8 / العربية)', 'ok' => extension_loaded('mbstring'), 'detail' => extension_loaded('mbstring') ? 'متوفر' : 'غير مفعّل'],
    ['label' => 'صلاحية الكتابة في المجلد', 'ok' => is_writable(__DIR__), 'detail' => is_writable(__DIR__) ? 'قابلة للكتابة' : 'للقراءة فقط'],
];
$allChecksOk = true;
foreach ($checks as $c) {
    if (!$c['ok']) {
        $allChecksOk = false;
    }
}

$schemaPath = __DIR__ . '/sql/001_schema_mariadb.sql';
$seedPath = __DIR__ . '/sql/002_seed_hilla.sql';
if (!is_file($schemaPath)) {
    $schemaPath = dirname(__DIR__) . '/sql/001_schema_mariadb.sql';
}
if (!is_file($seedPath)) {
    $seedPath = dirname(__DIR__) . '/sql/002_seed_hilla.sql';
}

$errors = [];
$success = null;
$installedTables = 0;

if (!$isLocked && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $postedCsrf = (string)($_POST['csrf'] ?? '');
    if (!hash_equals($csrf, $postedCsrf)) {
        $errors[] = 'انتهت صلاحية رمز التحقق (CSRF). أعد تحديث الصفحة وحاول مجدداً.';
    } elseif (!$allChecksOk) {
        $errors[] = 'يرجى استيفاء متطلبات بيئة PHP الموضحة أدناه قبل البدء.';
    } else {
        $host = trim((string)($_POST['db_host'] ?? '127.0.0.1'));
        $port = trim((string)($_POST['db_port'] ?? '3306'));
        $dbName = trim((string)($_POST['db_name'] ?? 'nearby_ads'));
        $dbUser = trim((string)($_POST['db_user'] ?? 'root'));
        $dbPass = (string)($_POST['db_pass'] ?? '');
        $runSeed = isset($_POST['run_seed']);
        $adminName = trim((string)($_POST['admin_name'] ?? 'مدير المنصة'));
        $adminEmail = strtolower(trim((string)($_POST['admin_email'] ?? 'admin@nearbyads.iq')));
        $adminPass = (string)($_POST['admin_pass'] ?? '');

        if (!preg_match('/^[a-zA-Z0-9_]+$/', $dbName)) {
            $errors[] = 'اسم قاعدة البيانات يجب أن يحتوي أحرفاً إنجليزية وأرقاماً وشرطة سفلية فقط.';
        }
        if ($dbUser === '') {
            $errors[] = 'اسم مستخدم قاعدة البيانات مطلوب.';
        }
        if (!filter_var($adminEmail, FILTER_VALIDATE_EMAIL)) {
            $errors[] = 'البريد الإلكتروني للمدير العام غير صالح.';
        }
        if (strlen($adminPass) < 8) {
            $errors[] = 'كلمة مرور المدير العام يجب أن لا تقل عن 8 أحرف.';
        }
        if (!is_file($schemaPath)) {
            $errors[] = 'ملف المخطط 001_schema_mariadb.sql غير موجود داخل مجلد sql/.';
        }

        if (empty($errors)) {
            try {
                $dsnNoDb = sprintf('mysql:host=%s;port=%s;charset=utf8mb4', $host, $port);
                $pdo = new PDO($dsnNoDb, $dbUser, $dbPass, [
                    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                    PDO::ATTR_EMULATE_PREPARES => false,
                ]);

                $pdo->exec("CREATE DATABASE IF NOT EXISTS `{$dbName}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
                $pdo->exec("USE `{$dbName}`");

                $schemaSql = (string)file_get_contents($schemaPath);
                $schemaSql = preg_replace('/CREATE\s+DATABASE\s+IF\s+NOT\s+EXISTS\s+nearby_ads[^;]*;/i', '', $schemaSql) ?? $schemaSql;
                $schemaSql = preg_replace('/USE\s+nearby_ads\s*;/i', '', $schemaSql) ?? $schemaSql;

                foreach (splitSqlStatements($schemaSql) as $stmtSql) {
                    $pdo->exec($stmtSql);
                }

                if ($runSeed && is_file($seedPath)) {
                    $seedSql = (string)file_get_contents($seedPath);
                    $seedSql = preg_replace('/USE\s+nearby_ads\s*;/i', '', $seedSql) ?? $seedSql;
                    foreach (splitSqlStatements($seedSql) as $stmtSql) {
                        $pdo->exec($stmtSql);
                    }
                }

                // Create or skip initial Super Admin
                $checkUser = $pdo->prepare('SELECT id FROM users WHERE email = :email LIMIT 1');
                $checkUser->execute([':email' => $adminEmail]);
                if (!$checkUser->fetch()) {
                    $insertAdmin = $pdo->prepare('
                        INSERT INTO users (full_name, email, password_hash, role, mfa_enabled, is_active)
                        VALUES (:name, :email, :hash, "super_admin", 1, 1)
                    ');
                    $insertAdmin->execute([
                        ':name' => $adminName,
                        ':email' => $adminEmail,
                        ':hash' => password_hash($adminPass, PASSWORD_DEFAULT),
                    ]);
                }

                $tableRows = $pdo->query('SHOW TABLES')->fetchAll();
                $installedTables = count($tableRows);

                $jwtSecret = bin2hex(random_bytes(32));
                $configArr = [
                    'db' => [
                        'host' => $host,
                        'port' => $port,
                        'name' => $dbName,
                        'user' => $dbUser,
                        'pass' => $dbPass,
                        'charset' => 'utf8mb4',
                    ],
                    'auth' => [
                        'jwt_secret' => $jwtSecret,
                        'token_ttl_seconds' => 86400,
                    ],
                ];
                $configPhp = "<?php\n// Auto-generated by install.php on " . date('c') . "\ndeclare(strict_types=1);\n\nreturn " . var_export($configArr, true) . ";\n";
                file_put_contents(__DIR__ . '/config.local.php', $configPhp, LOCK_EX);
                file_put_contents($lockFile, "installed_at=" . date('c') . "\ndb={$dbName}\n", LOCK_EX);

                $isLocked = true;
                $success = "تم إنشاء قاعدة البيانات ({$dbName}) واستيراد {$installedTables} جدولاً بنجاح، وتهيئة حساب المدير العام ({$adminEmail}).";
            } catch (Throwable $ex) {
                $errors[] = 'فشل التنصيب: ' . $ex->getMessage();
            }
        }
    }
}
?>
<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>معالج تنصيب Nearby Ads على XAMPP</title>
  <style>
    :root { --teal: #0f766e; --bg: #f8fafc; --card: #ffffff; --border: #e2e8f0; --text: #0f172a; --muted: #64748b; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "Segoe UI", Tahoma, sans-serif; background: var(--bg); color: var(--text); padding: 24px 16px; line-height: 1.5; }
    .wrap { max-width: 780px; margin: 0 auto; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 22px; margin-bottom: 18px; }
    h1 { margin: 0 0 6px; font-size: 22px; }
    h2 { margin: 0 0 12px; font-size: 16px; }
    p.sub { margin: 0; font-size: 13px; color: var(--muted); }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    @media (max-width: 640px) { .grid { grid-template-columns: 1fr; } }
    label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 4px; }
    input[type=text], input[type=password], input[type=email] { width: 100%; border: 1px solid #cbd5e1; border-radius: 7px; padding: 8px 10px; font-size: 13px; }
    .mono { font-family: Consolas, monospace; direction: ltr; text-align: left; }
    .check-row { display: flex; justify-content: space-between; font-size: 13px; padding: 7px 0; border-bottom: 1px solid #f1f5f9; }
    .check-row:last-child { border-bottom: none; }
    .ok { color: #047857; font-weight: 600; }
    .bad { color: #b91c1c; font-weight: 600; }
    .alert { border-radius: 8px; padding: 12px 14px; font-size: 13px; margin-bottom: 14px; }
    .alert-err { background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; }
    .alert-ok { background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; }
    .btn { display: inline-block; background: var(--teal); color: #fff; border: 0; border-radius: 8px; padding: 10px 18px; font-size: 13px; font-weight: 600; cursor: pointer; text-decoration: none; }
    .btn:hover { background: #115e59; }
    .btn-outline { background: #fff; color: var(--text); border: 1px solid #cbd5e1; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <h1>معالج تنصيب Nearby Ads – الإعلانات القريبة</h1>
      <p class="sub">تهيئة تلقائية لقاعدة بيانات MariaDB وملف الإعدادات على XAMPP (<span class="mono">C:\xampp\htdocs\nearby-ads</span>)</p>
    </div>

    <?php if ($success !== null): ?>
      <div class="alert alert-ok">
        <strong><?= e($success) ?></strong><br />
        تم قفل المعالج بملف <code>install.lock</code>. يُنصح بحذف <code>install.php</code> بعد التحقق.
      </div>
    <?php endif; ?>

    <?php foreach ($errors as $err): ?>
      <div class="alert alert-err"><?= e($err) ?></div>
    <?php endforeach; ?>

    <div class="card">
      <h2>1. فحص جاهزية بيئة PHP</h2>
      <?php foreach ($checks as $c): ?>
        <div class="check-row">
          <span><?= e($c['label']) ?></span>
          <span class="<?= $c['ok'] ? 'ok' : 'bad' ?>"><?= e($c['detail']) ?></span>
        </div>
      <?php endforeach; ?>
    </div>

    <?php if ($isLocked): ?>
      <div class="card">
        <h2>المعالج مقفل بعد اكتمال التنصيب</h2>
        <p class="sub" style="margin-bottom:14px;">النظام جاهز للاستخدام. يمكنك فتح بوابة الإدارة المرئية أو تجربة واجهة API مباشرة.</p>
        <a class="btn" href="dashboard.php">فتح لوحة التشغيل المرئية</a>
        <a class="btn btn-outline" href="api/stores" style="margin-right:8px;">فحص واجهة API</a>
      </div>
    <?php else: ?>
      <form method="post" class="card">
        <input type="hidden" name="csrf" value="<?= e($csrf) ?>" />
        <h2>2. إعدادات قاعدة البيانات (MariaDB / MySQL)</h2>
        <div class="grid" style="margin-bottom:14px;">
          <div>
            <label>المضيف (Host)</label>
            <input type="text" name="db_host" value="127.0.0.1" class="mono" required />
          </div>
          <div>
            <label>المنفذ (Port)</label>
            <input type="text" name="db_port" value="3306" class="mono" required />
          </div>
          <div>
            <label>اسم قاعدة البيانات</label>
            <input type="text" name="db_name" value="nearby_ads" class="mono" required />
          </div>
          <div>
            <label>اسم المستخدم (افتراضي XAMPP: root)</label>
            <input type="text" name="db_user" value="root" class="mono" required />
          </div>
          <div>
            <label>كلمة المرور (فارغة افتراضياً في XAMPP)</label>
            <input type="password" name="db_pass" value="" class="mono" />
          </div>
          <div style="display:flex;align-items:flex-end;padding-bottom:6px;">
            <label style="display:flex;align-items:center;gap:8px;margin:0;color:var(--text);cursor:pointer;">
              <input type="checkbox" name="run_seed" checked />
              <span>إضافة البيانات التأسيسية لمدينة الحلة وبابل</span>
            </label>
          </div>
        </div>

        <h2 style="margin-top:16px;">3. إنشاء حساب المدير العام (Super Admin)</h2>
        <div class="grid" style="margin-bottom:18px;">
          <div>
            <label>الاسم الكامل</label>
            <input type="text" name="admin_name" value="مدير المنصة" required />
          </div>
          <div>
            <label>البريد الإلكتروني</label>
            <input type="email" name="admin_email" value="admin@nearbyads.iq" class="mono" required />
          </div>
          <div style="grid-column: 1 / -1;">
            <label>كلمة المرور (8 أحرف على الأقل — تُشفّر بـ password_hash)</label>
            <input type="password" name="admin_pass" minlength="8" required />
          </div>
        </div>

        <button type="submit" class="btn">بدء التنصيب وإنشاء الجداول الآن</button>
      </form>
    <?php endif; ?>
  </div>
</body>
</html>
