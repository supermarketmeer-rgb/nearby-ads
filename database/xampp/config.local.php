<?php
// Nearby Ads – XAMPP Local Override Example
// Place at: C:\xampp\htdocs\nearby-ads\config.local.php
// Protected from browser access by .htaccess.
// Do NOT commit real production passwords to Git.

declare(strict_types=1);

return [
    'db' => [
        'host' => '127.0.0.1',
        'port' => '3306',
        'name' => 'nearby_ads',
        // Enter your local XAMPP MySQL user & password (default user on fresh XAMPP is root)
        'user' => getenv('MYSQL_USER') ?: 'root',
        'pass' => getenv('MYSQL_PASSWORD') ?: '',
        'charset' => 'utf8mb4',
    ],
];
