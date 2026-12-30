import 'dart:convert';
import 'dart:io';
import 'package:http/http.dart' as http;
import '../config/api_config.dart';
import '../models/nearby_models.dart';

class ApiService {
  static Future<BootstrapData> fetchBootstrap() async {
    final baseUrl = await ApiConfig.getBaseUrl();
    final res = await http
        .get(Uri.parse('$baseUrl/api/bootstrap'))
        .timeout(const Duration(seconds: 10));

    if (res.statusCode != 200) {
      throw Exception('تعذر الاتصال بالخادم (HTTP ${res.statusCode})');
    }
    final decoded = jsonDecode(utf8.decode(res.bodyBytes)) as Map<String, dynamic>;
    return BootstrapData.fromJson(decoded);
  }

  static Future<GeofenceWinner?> evaluateGeofence({
    required double lat,
    required double lng,
    bool ignoreCooldown = false,
  }) async {
    final baseUrl = await ApiConfig.getBaseUrl();
    final platform = Platform.isIOS ? 'ios' : 'android';
    final res = await http
        .post(
          Uri.parse('$baseUrl/api/geofence/evaluate'),
          headers: {'Content-Type': 'application/json'},
          body: jsonEncode({
            'userLat': lat,
            'userLng': lng,
            'platform': platform,
            'ignoreCooldown': ignoreCooldown,
          }),
        )
        .timeout(const Duration(seconds: 10));

    if (res.statusCode != 200) {
      throw Exception('تعذر فحص النطاق الجغرافي (HTTP ${res.statusCode})');
    }
    final decoded = jsonDecode(utf8.decode(res.bodyBytes)) as Map<String, dynamic>;
    final winner = decoded['winner'];
    if (winner is Map<String, dynamic>) {
      return GeofenceWinner.fromJson(winner);
    }
    return null;
  }

  static Future<void> submitComplaint({
    required int storeId,
    required int campaignId,
    required String reason,
  }) async {
    final baseUrl = await ApiConfig.getBaseUrl();
    final res = await http
        .post(
          Uri.parse('$baseUrl/api/complaints'),
          headers: {'Content-Type': 'application/json'},
          body: jsonEncode({
            'storeId': storeId,
            'campaignId': campaignId,
            'reporterName': 'مستخدم تطبيق الموبايل',
            'reason': reason,
          }),
        )
        .timeout(const Duration(seconds: 10));

    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw Exception('تعذر إرسال البلاغ (HTTP ${res.statusCode})');
    }
  }
}
