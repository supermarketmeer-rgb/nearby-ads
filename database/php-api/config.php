<?php
// Nearby Ads – PHP 8.2+ Independent Configuration
// Keep this file outside public_html or protect via .htaccess in production.

declare(strict_types=1);

$base = [
    'db' => [
        'host' => getenv('MYSQL_HOST') ?: '127.0.0.1',
        'port' => getenv('MYSQL_PORT') ?: '3306',
        'name' => getenv('MYSQL_DATABASE') ?: 'nearby_ads',
        'user' => getenv('MYSQL_USER') ?: '',
        'pass' => getenv('MYSQL_PASSWORD') ?: '',
        'charset' => 'utf8mb4',
    ],
    'auth' => [
        'jwt_secret' => getenv('SESSION_SECRET') ?: '',
        'token_ttl_seconds' => 86400,
    ],
    'geofence' => [
        'default_daily_cap' => 6,
        'default_cooldown_minutes' => 240,
        'default_hysteresis_meters' => 20,
        'ios_recommended_min_radius' => 200,
    ],
];

$localOverride = __DIR__ . '/config.local.php';
if (is_file($localOverride)) {
    $override = require $localOverride;
    if (is_array($override)) {
        $base = array_replace_recursive($base, $override);
    }
}

return $base;
