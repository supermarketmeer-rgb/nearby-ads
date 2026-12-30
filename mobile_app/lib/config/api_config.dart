import 'package:shared_preferences/shared_preferences.dart';

class ApiConfig {
  static const String _prefKey = 'nearby_ads_api_base_url';

  /// Default local Wi-Fi server URL for testing before cloud deployment.
  /// Change to your production HTTPS domain (e.g. https://api.nearbyads.iq)
  /// or update it directly from the Settings tab inside the app.
  static const String defaultBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'http://192.168.1.102:3005',
  );

  static Future<String> getBaseUrl() async {
    final prefs = await SharedPreferences.getInstance();
    final saved = prefs.getString(_prefKey)?.trim();
    if (saved != null && saved.isNotEmpty) {
      return saved.replaceAll(RegExp(r'/+$'), '');
    }
    return defaultBaseUrl;
  }

  static Future<void> setBaseUrl(String url) async {
    final prefs = await SharedPreferences.getInstance();
    final clean = url.trim().replaceAll(RegExp(r'/+$'), '');
    if (clean.isEmpty) {
      await prefs.remove(_prefKey);
    } else {
      await prefs.setString(_prefKey, clean);
    }
  }
}
