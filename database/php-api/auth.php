<?php
// Nearby Ads – PHP 8.2 Authentication & RBAC Helper (HS256 JWT + password_hash)

declare(strict_types=1);

final class Auth
{
    private static function secret(): string
    {
        $config = require __DIR__ . '/config.php';
        $secret = (string)($config['auth']['jwt_secret'] ?? '');
        if ($secret === '') {
            throw new RuntimeException('SESSION_SECRET must be configured in environment or config.local.php.');
        }
        return $secret;
    }

    private static function base64UrlEncode(string $data): string
    {
        return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
    }

    private static function base64UrlDecode(string $data): string
    {
        $padded = strtr($data, '-_', '+/');
        $rem = strlen($padded) % 4;
        if ($rem > 0) {
            $padded .= str_repeat('=', 4 - $rem);
        }
        return base64_decode($padded, true) ?: '';
    }

    public static function hashPassword(string $password): string
    {
        return password_hash($password, PASSWORD_DEFAULT);
    }

    public static function verifyPassword(string $password, string $hash): bool
    {
        return password_verify($password, $hash);
    }

    public static function signToken(array $user): string
    {
        $config = require __DIR__ . '/config.php';
        $ttl = (int)($config['auth']['token_ttl_seconds'] ?? 86400);

        $header = self::base64UrlEncode((string)json_encode(['alg' => 'HS256', 'typ' => 'JWT']));
        $payload = self::base64UrlEncode((string)json_encode([
            'sub' => (int)$user['id'],
            'email' => (string)$user['email'],
            'role' => (string)$user['role'],
            'exp' => time() + $ttl,
        ]));

        $signature = self::base64UrlEncode(hash_hmac('sha256', "$header.$payload", self::secret(), true));
        return "$header.$payload.$signature";
    }

    public static function bearerUser(): ?array
    {
        $header = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
        if (!str_starts_with($header, 'Bearer ')) {
            return null;
        }
        $token = trim(substr($header, 7));
        $parts = explode('.', $token);
        if (count($parts) !== 3) {
            return null;
        }
        [$h, $p, $s] = $parts;
        $expected = self::base64UrlEncode(hash_hmac('sha256', "$h.$p", self::secret(), true));
        if (!hash_equals($expected, $s)) {
            return null;
        }
        $decoded = json_decode(self::base64UrlDecode($p), true);
        if (!is_array($decoded) || ($decoded['exp'] ?? 0) < time()) {
            return null;
        }
        return $decoded;
    }

    public static function requireAuth(): array
    {
        $user = self::bearerUser();
        if ($user === null) {
            http_response_code(401);
            echo json_encode(['error' => 'يرجى تسجيل الدخول للمتابعة.'], JSON_UNESCAPED_UNICODE);
            exit;
        }
        return $user;
    }

    public static function requireRoles(array $allowedRoles): array
    {
        $user = self::requireAuth();
        if (!in_array((string)($user['role'] ?? ''), $allowedRoles, true)) {
            http_response_code(403);
            echo json_encode(['error' => 'ليست لديك صلاحية تنفيذ هذا الإجراء.'], JSON_UNESCAPED_UNICODE);
            exit;
        }
        return $user;
    }
}
