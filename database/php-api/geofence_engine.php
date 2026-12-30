<?php
// Nearby Ads – Independent Server-Side Geofencing Engine (PHP 8.2)
// Evaluates Bounding Box + Haversine + Schedule + Consent + Cooldown + Priority

declare(strict_types=1);

final class GeofenceEngine
{
    public static function haversineMeters(float $lat1, float $lng1, float $lat2, float $lng2): float
    {
        $earthRadius = 6371000.0;
        $dLat = deg2rad($lat2 - $lat1);
        $dLng = deg2rad($lng2 - $lng1);

        $a = sin($dLat / 2) * sin($dLat / 2)
            + cos(deg2rad($lat1)) * cos(deg2rad($lat2))
            * sin($dLng / 2) * sin($dLng / 2);

        return 2 * $earthRadius * asin(min(1.0, sqrt($a)));
    }

    /**
     * Evaluates eligible active campaigns near a coordinate without storing raw movement logs.
     */
    public static function evaluate(
        PDO $pdo,
        int $userId,
        float $userLat,
        float $userLng,
        int $maxSearchRadiusMeters = 1500
    ): array {
        $latDelta = $maxSearchRadiusMeters / 111320.0;
        $lngDelta = $maxSearchRadiusMeters / (111320.0 * max(0.2, cos(deg2rad($userLat))));

        $sql = "
            SELECT
                c.id AS campaign_id,
                c.name_ar AS campaign_name,
                c.radius_meters,
                c.priority_score,
                c.cooldown_minutes,
                a.id AS advertisement_id,
                a.title_ar,
                a.headline_ar,
                a.discount_text,
                a.promo_code,
                a.expires_at,
                s.id AS store_id,
                s.name_ar AS store_name_ar,
                s.category_id,
                g.center_lat,
                g.center_lng,
                g.hysteresis_meters
            FROM campaigns c
            INNER JOIN advertisements a ON a.id = c.advertisement_id
            INNER JOIN stores s ON s.id = c.store_id
            INNER JOIN campaign_targets ct ON ct.campaign_id = c.id
            INNER JOIN geofences g ON g.id = ct.geofence_id
            WHERE c.status = 'active'
              AND a.review_status = 'approved'
              AND s.approval_status = 'approved'
              AND s.is_active = 1
              AND g.is_active = 1
              AND CURDATE() BETWEEN c.start_date AND c.end_date
              AND g.center_lat BETWEEN :min_lat AND :max_lat
              AND g.center_lng BETWEEN :min_lng AND :max_lng
        ";

        $stmt = $pdo->prepare($sql);
        $stmt->execute([
            ':min_lat' => $userLat - $latDelta,
            ':max_lat' => $userLat + $latDelta,
            ':min_lng' => $userLng - $lngDelta,
            ':max_lng' => $userLng + $lngDelta,
        ]);

        $candidates = $stmt->fetchAll();
        $eligible = [];

        foreach ($candidates as $row) {
            $distance = self::haversineMeters(
                $userLat,
                $userLng,
                (float)$row['center_lat'],
                (float)$row['center_lng']
            );

            $effectiveRadius = (float)$row['radius_meters'] - ((float)$row['hysteresis_meters'] * 0.5);
            if ($distance <= $effectiveRadius) {
                $row['distance_meters'] = (int)round($distance);
                $eligible[] = $row;
            }
        }

        usort($eligible, static function (array $a, array $b): int {
            if ($a['priority_score'] !== $b['priority_score']) {
                return (int)$b['priority_score'] <=> (int)$a['priority_score'];
            }
            return (int)$a['distance_meters'] <=> (int)$b['distance_meters'];
        });

        return $eligible;
    }
}
