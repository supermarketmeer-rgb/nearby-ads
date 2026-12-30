import 'dart:async';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';
import 'config/api_config.dart';
import 'models/nearby_models.dart';
import 'screens/offer_detail_sheet.dart';
import 'services/api_service.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const NearbyAdsMobileApp());
}

class NearbyAdsMobileApp extends StatelessWidget {
  const NearbyAdsMobileApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Nearby Ads – الإعلانات القريبة',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF0F766E),
          brightness: Brightness.light,
        ),
        scaffoldBackgroundColor: const Color(0xFFF8FAFC),
      ),
      darkTheme: ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF14B8A6),
          brightness: Brightness.dark,
        ),
      ),
      home: const Directionality(
        textDirection: TextDirection.rtl,
        child: HomeShell(),
      ),
    );
  }
}

class HomeShell extends StatefulWidget {
  const HomeShell({super.key});

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  static const double _hillaLat = 32.4822;
  static const double _hillaLng = 44.4328;

  int _tabIndex = 0;
  bool _loading = true;
  bool _checkingGeo = false;
  String? _error;

  BootstrapData? _data;
  double _userLat = _hillaLat;
  double _userLng = _hillaLng;
  bool _usingRealGps = false;

  String _searchQuery = '';
  int? _selectedCategoryId;
  bool _favoritesOnly = false;
  Set<int> _favoriteCampaignIds = {};
  GeofenceWinner? _latestWinner;
  StoreModel? _navTargetStore;
  StreamSubscription<Position>? _positionSub;
  final MapController _mapController = MapController();

  final TextEditingController _serverUrlCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    _initAll();
  }

  @override
  void dispose() {
    _positionSub?.cancel();
    _serverUrlCtrl.dispose();
    super.dispose();
  }

  Future<void> _initAll() async {
    final prefs = await SharedPreferences.getInstance();
    final savedFavs = prefs.getStringList('nearby_favs') ?? [];
    _favoriteCampaignIds = savedFavs.map(int.tryParse).whereType<int>().toSet();
    _serverUrlCtrl.text = await ApiConfig.getBaseUrl();

    await _refreshLocation(silent: true);
    await _loadData();
  }

  Future<void> _loadData() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await ApiService.fetchBootstrap();
      if (!mounted) return;
      setState(() {
        _data = res;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString();
        _loading = false;
      });
    }
  }

  Future<void> _refreshLocation({bool silent = false}) async {
    try {
      final enabled = await Geolocator.isLocationServiceEnabled();
      if (!enabled) return;

      var perm = await Geolocator.checkPermission();
      if (perm == LocationPermission.denied) {
        perm = await Geolocator.requestPermission();
      }
      if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) {
        return;
      }

      final pos = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.medium,
          timeLimit: Duration(seconds: 8),
        ),
      );
      if (!mounted) return;
      setState(() {
        _userLat = pos.latitude;
        _userLng = pos.longitude;
        _usingRealGps = true;
      });
      if (!silent) {
        _showSnack('تم تحديث موقعك عبر GPS بنجاح.');
      }
    } catch (_) {
      // Fallback safely to Hilla center when GPS is unavailable
    }
  }

  Future<void> _scanNearbyNow() async {
    setState(() => _checkingGeo = true);
    try {
      await _refreshLocation(silent: true);
      final winner = await ApiService.evaluateGeofence(
        lat: _userLat,
        lng: _userLng,
        ignoreCooldown: true,
      );
      if (!mounted) return;
      setState(() => _latestWinner = winner);
      if (winner != null) {
        _showSnack('عرض قريب منك: ${winner.titleAr} (${winner.distanceMeters}م)');
      } else {
        _showSnack('لا يوجد عرض نشط ضمن نطاقك الجغرافي الحالي.');
      }
    } catch (e) {
      if (!mounted) return;
      _showSnack('تعذر فحص النطاق: $e');
    } finally {
      if (mounted) setState(() => _checkingGeo = false);
    }
  }

  Future<void> _toggleFavorite(int campaignId) async {
    setState(() {
      if (_favoriteCampaignIds.contains(campaignId)) {
        _favoriteCampaignIds.remove(campaignId);
      } else {
        _favoriteCampaignIds.add(campaignId);
      }
    });
    final prefs = await SharedPreferences.getInstance();
    await prefs.setStringList(
      'nearby_favs',
      _favoriteCampaignIds.map((e) => e.toString()).toList(),
    );
  }

  Future<void> _saveServerUrl() async {
    await ApiConfig.setBaseUrl(_serverUrlCtrl.text);
    _showSnack('تم حفظ رابط الخادم. جاري التحديث...');
    await _loadData();
  }

  void _showSnack(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(msg), behavior: SnackBarBehavior.floating),
    );
  }

  StoreModel? _findStore(int storeId) {
    final stores = _data?.stores ?? [];
    for (final s in stores) {
      if (s.id == storeId) return s;
    }
    return null;
  }

  List<({CampaignModel campaign, StoreModel store, int distance})> _filteredOffers() {
    final data = _data;
    if (data == null) return [];

    final items = <({CampaignModel campaign, StoreModel store, int distance})>[];
    for (final c in data.campaigns) {
      if (c.status != 'active') continue;
      final s = _findStore(c.storeId);
      if (s == null || s.approvalStatus != 'approved' || !s.isActive) continue;
      if (_selectedCategoryId != null && s.categoryId != _selectedCategoryId) continue;
      if (_favoritesOnly && !_favoriteCampaignIds.contains(c.id)) continue;

      if (_searchQuery.trim().isNotEmpty) {
        final q = _searchQuery.trim().toLowerCase();
        final matches = c.titleAr.toLowerCase().contains(q) ||
            s.nameAr.toLowerCase().contains(q) ||
            c.discountText.toLowerCase().contains(q);
        if (!matches) continue;
      }

      final dist = haversineMeters(_userLat, _userLng, s.lat, s.lng);
      items.add((campaign: c, store: s, distance: dist));
    }

    items.sort((a, b) => a.distance.compareTo(b.distance));
    return items;
  }

  void _openOfferSheet(CampaignModel campaign, StoreModel store, int distance) {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => OfferDetailSheet(
        campaign: campaign,
        store: store,
        distanceMeters: distance,
        onStartLiveTrack: () => _startLiveNavigation(store),
      ),
    );
  }

  Future<void> _startLiveNavigation(StoreModel store) async {
    setState(() {
      _navTargetStore = store;
      _tabIndex = 1;
    });
    await _refreshLocation(silent: true);
    _positionSub?.cancel();

    try {
      final perm = await Geolocator.checkPermission();
      if (perm == LocationPermission.always || perm == LocationPermission.whileInUse) {
        _positionSub = Geolocator.getPositionStream(
          locationSettings: const LocationSettings(
            accuracy: LocationAccuracy.high,
            distanceFilter: 5,
          ),
        ).listen((pos) {
          if (!mounted) return;
          setState(() {
            _userLat = pos.latitude;
            _userLng = pos.longitude;
            _usingRealGps = true;
          });
        });
      }
    } catch (_) {
      // Keep static fallback pin when GPS stream is unavailable
    }

    WidgetsBinding.instance.addPostFrameCallback((_) {
      try {
        _mapController.move(LatLng(_userLat, _userLng), 15.2);
      } catch (_) {}
    });
    _showSnack('بدأ التتبع الحي بالـ GPS نحو ${store.nameAr}');
  }

  void _stopLiveNavigation() {
    _positionSub?.cancel();
    _positionSub = null;
    setState(() => _navTargetStore = null);
  }

  Future<void> _launchExternalMapsForStore(StoreModel store) async {
    final Uri primary = Platform.isIOS
        ? Uri.parse('https://maps.apple.com/?daddr=${store.lat},${store.lng}&dirflg=w')
        : Uri.parse('google.navigation:q=${store.lat},${store.lng}&mode=w');
    final Uri fallback = Uri.parse(
      'https://www.google.com/maps/dir/?api=1&destination=${store.lat},${store.lng}',
    );
    if (await canLaunchUrl(primary)) {
      await launchUrl(primary, mode: LaunchMode.externalApplication);
    } else {
      await launchUrl(fallback, mode: LaunchMode.externalApplication);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text(
          'Nearby Ads – الإعلانات القريبة',
          style: TextStyle(fontWeight: FontWeight.bold, fontSize: 17),
        ),
        actions: [
          IconButton(
            onPressed: _checkingGeo ? null : _scanNearbyNow,
            icon: _checkingGeo
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.radar),
            tooltip: 'فحص العروض القريبة الآن',
          ),
          IconButton(
            onPressed: _loadData,
            icon: const Icon(Icons.refresh),
            tooltip: 'تحديث البيانات',
          ),
        ],
      ),
      body: _tabIndex == 3
          ? _buildSettingsTab()
          : _loading
              ? const Center(child: CircularProgressIndicator())
              : _error != null
                  ? _buildErrorView()
                  : IndexedStack(
                      index: _tabIndex,
                      children: [
                        _buildOffersTab(),
                        _buildMapTab(),
                        _buildNotificationsTab(),
                        _buildSettingsTab(),
                      ],
                    ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tabIndex,
        onDestinationSelected: (i) => setState(() => _tabIndex = i),
        destinations: const [
          NavigationDestination(
            icon: Icon(Icons.local_offer_outlined),
            selectedIcon: Icon(Icons.local_offer),
            label: 'العروض',
          ),
          NavigationDestination(
            icon: Icon(Icons.map_outlined),
            selectedIcon: Icon(Icons.map),
            label: 'الخريطة',
          ),
          NavigationDestination(
            icon: Icon(Icons.notifications_outlined),
            selectedIcon: Icon(Icons.notifications),
            label: 'الإشعارات',
          ),
          NavigationDestination(
            icon: Icon(Icons.settings_outlined),
            selectedIcon: Icon(Icons.settings),
            label: 'الإعدادات',
          ),
        ],
      ),
    );
  }

  Widget _buildErrorView() {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.wifi_off_rounded, size: 48, color: Colors.redAccent),
            const SizedBox(height: 12),
            const Text(
              'تعذر الاتصال بالخادم',
              style: TextStyle(fontSize: 17, fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 6),
            Text(
              _error ?? '',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 12, color: Colors.grey.shade600),
            ),
            const SizedBox(height: 16),
            FilledButton.icon(
              onPressed: _loadData,
              icon: const Icon(Icons.refresh),
              label: const Text('إعادة المحاولة'),
            ),
            const SizedBox(height: 8),
            TextButton(
              onPressed: () => setState(() {
                _error = null;
                _tabIndex = 3;
              }),
              child: const Text('تعديل رابط الخادم في الإعدادات'),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildOffersTab() {
    final offers = _filteredOffers();
    final categories = _data?.categories ?? [];

    return RefreshIndicator(
      onRefresh: _loadData,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
        children: [
          if (_latestWinner != null) ...[
            Card(
              color: const Color(0xFF0F766E),
              child: InkWell(
                borderRadius: BorderRadius.circular(12),
                onTap: () {
                  final s = _findStore(_latestWinner!.storeId);
                  final c = (_data?.campaigns ?? [])
                      .where((x) => x.id == _latestWinner!.campaignId)
                      .firstOrNull;
                  if (s != null && c != null) {
                    _openOfferSheet(c, s, _latestWinner!.distanceMeters);
                  }
                },
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Row(
                    children: [
                      const Icon(Icons.notifications_active, color: Colors.white),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'عرض قريب منك (${_latestWinner!.distanceMeters}م) — اضغط للاتجاهات والـ QR',
                              style: const TextStyle(color: Colors.white70, fontSize: 11),
                            ),
                            Text(
                              '${_latestWinner!.storeNameAr} — ${_latestWinner!.titleAr}',
                              style: const TextStyle(
                                color: Colors.white,
                                fontWeight: FontWeight.bold,
                                fontSize: 14,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const Icon(Icons.directions, color: Colors.white),
                    ],
                  ),
                ),
              ),
            ),
            const SizedBox(height: 10),
          ],
          TextField(
            onChanged: (v) => setState(() => _searchQuery = v),
            decoration: InputDecoration(
              hintText: 'ابحث عن متجر أو خصم قريب...',
              prefixIcon: const Icon(Icons.search),
              filled: true,
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(14),
                borderSide: BorderSide.none,
              ),
              contentPadding: const EdgeInsets.symmetric(vertical: 0, horizontal: 12),
            ),
          ),
          const SizedBox(height: 10),
          SizedBox(
            height: 40,
            child: ListView(
              scrollDirection: Axis.horizontal,
              children: [
                FilterChip(
                  label: const Text('الكل'),
                  selected: _selectedCategoryId == null && !_favoritesOnly,
                  onSelected: (_) => setState(() {
                    _selectedCategoryId = null;
                    _favoritesOnly = false;
                  }),
                ),
                const SizedBox(width: 8),
                FilterChip(
                  avatar: const Icon(Icons.favorite, size: 16),
                  label: const Text('المفضلة'),
                  selected: _favoritesOnly,
                  onSelected: (v) => setState(() => _favoritesOnly = v),
                ),
                const SizedBox(width: 8),
                ...categories.map(
                  (cat) => Padding(
                    padding: const EdgeInsets.only(left: 8),
                    child: FilterChip(
                      label: Text(cat.nameAr),
                      selected: _selectedCategoryId == cat.id,
                      onSelected: (v) => setState(() {
                        _selectedCategoryId = v ? cat.id : null;
                      }),
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Icon(
                _usingRealGps ? Icons.gps_fixed : Icons.location_searching,
                size: 15,
                color: const Color(0xFF0F766E),
              ),
              const SizedBox(width: 6),
              Text(
                _usingRealGps
                    ? 'موقعك الحقيقي (GPS) · ${offers.length} عروض متاحة'
                    : 'موقع افتراضي (مركز الحلة) · ${offers.length} عروض متاحة',
                style: TextStyle(fontSize: 12, color: Colors.grey.shade600),
              ),
            ],
          ),
          const SizedBox(height: 10),
          if (offers.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 48),
              child: Center(child: Text('لا توجد عروض مطابقة لخيارات البحث حالياً.')),
            )
          else
            ...offers.map((item) {
              final isFav = _favoriteCampaignIds.contains(item.campaign.id);
              return Card(
                margin: const EdgeInsets.only(bottom: 12),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                child: InkWell(
                  borderRadius: BorderRadius.circular(16),
                  onTap: () => _openOfferSheet(item.campaign, item.store, item.distance),
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                              decoration: BoxDecoration(
                                color: const Color(0xFF0F766E).withValues(alpha: 0.12),
                                borderRadius: BorderRadius.circular(99),
                              ),
                              child: Text(
                                item.campaign.discountText.isNotEmpty
                                    ? item.campaign.discountText
                                    : 'عرض خاص',
                                style: const TextStyle(
                                  color: Color(0xFF0F766E),
                                  fontWeight: FontWeight.bold,
                                  fontSize: 12,
                                ),
                              ),
                            ),
                            const Spacer(),
                            Text(
                              item.distance >= 1000
                                  ? '${(item.distance / 1000).toStringAsFixed(1)} كم'
                                  : '${item.distance} متر',
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: Colors.grey.shade700,
                              ),
                            ),
                            IconButton(
                              onPressed: () => _toggleFavorite(item.campaign.id),
                              icon: Icon(
                                isFav ? Icons.favorite : Icons.favorite_border,
                                color: isFav ? Colors.redAccent : Colors.grey,
                                size: 20,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 4),
                        Text(
                          item.campaign.titleAr,
                          style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          item.store.nameAr,
                          style: const TextStyle(
                            fontSize: 13,
                            color: Color(0xFF0F766E),
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        if (item.campaign.headlineAr.isNotEmpty) ...[
                          const SizedBox(height: 6),
                          Text(
                            item.campaign.headlineAr,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(fontSize: 13, color: Colors.grey.shade700),
                          ),
                        ],
                        const SizedBox(height: 10),
                        Row(
                          children: [
                            const Icon(Icons.qr_code_2, size: 16, color: Color(0xFF0F766E)),
                            const SizedBox(width: 4),
                            Text(
                              item.campaign.promoCode.isNotEmpty
                                  ? 'كود: ${item.campaign.promoCode}'
                                  : 'عرض QR جاهز',
                              style: const TextStyle(fontSize: 12, fontFamily: 'monospace'),
                            ),
                            const Spacer(),
                            Text(
                              'نطاق ${item.campaign.radiusMeters}م',
                              style: TextStyle(fontSize: 11, color: Colors.grey.shade600),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
              );
            }),
        ],
      ),
    );
  }

  Widget _buildMapTab() {
    final offers = _filteredOffers();
    final target = _navTargetStore;
    final targetDist = target != null
        ? haversineMeters(_userLat, _userLng, target.lat, target.lng)
        : null;
    final walkMins = targetDist != null ? (targetDist / 75).ceil().clamp(1, 999) : null;

    return Stack(
      children: [
        FlutterMap(
          mapController: _mapController,
          options: MapOptions(
            initialCenter: LatLng(_userLat, _userLng),
            initialZoom: 14.5,
          ),
          children: [
            TileLayer(
              urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
              userAgentPackageName: 'iq.nearbyads.mobile',
            ),
            CircleLayer(
              circles: offers
                  .map(
                    (item) => CircleMarker(
                      point: LatLng(item.store.lat, item.store.lng),
                      radius: item.campaign.radiusMeters.toDouble(),
                      useRadiusInMeter: true,
                      color: const Color(0xFF0F766E).withValues(alpha: 0.14),
                      borderColor: const Color(0xFF0F766E),
                      borderStrokeWidth: 1.5,
                    ),
                  )
                  .toList(),
            ),
            if (target != null)
              PolylineLayer(
                polylines: [
                  Polyline(
                    points: [
                      LatLng(_userLat, _userLng),
                      LatLng(target.lat, target.lng),
                    ],
                    color: Colors.blue.shade700,
                    strokeWidth: 4.5,
                  ),
                ],
              ),
            MarkerLayer(
              markers: [
                Marker(
                  point: LatLng(_userLat, _userLng),
                  width: 24,
                  height: 24,
                  child: Container(
                    decoration: BoxDecoration(
                      color: Colors.blue.shade700,
                      shape: BoxShape.circle,
                      border: Border.all(color: Colors.white, width: 3),
                    ),
                  ),
                ),
                ...offers.map(
                  (item) => Marker(
                    point: LatLng(item.store.lat, item.store.lng),
                    width: 40,
                    height: 40,
                    child: GestureDetector(
                      onTap: () => _openOfferSheet(item.campaign, item.store, item.distance),
                      child: Icon(
                        Icons.location_on,
                        color: target?.id == item.store.id
                            ? Colors.redAccent
                            : const Color(0xFF0F766E),
                        size: target?.id == item.store.id ? 42 : 36,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ],
        ),
        if (target != null && targetDist != null)
          Positioned(
            top: 12,
            left: 12,
            right: 12,
            child: Card(
              elevation: 4,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Row(
                      children: [
                        const Icon(Icons.navigation, color: Color(0xFF0F766E)),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'التوجه إلى: ${target.nameAr}',
                                style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
                              ),
                              Text(
                                targetDist >= 1000
                                    ? '${(targetDist / 1000).toStringAsFixed(2)} كم · ~$walkMins دقيقة مشياً'
                                    : '$targetDist متر · ~$walkMins دقيقة مشياً',
                                style: TextStyle(fontSize: 12, color: Colors.grey.shade700),
                              ),
                            ],
                          ),
                        ),
                        IconButton(
                          onPressed: _stopLiveNavigation,
                          icon: const Icon(Icons.close, size: 20),
                          tooltip: 'إيقاف التتبع',
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    SizedBox(
                      width: double.infinity,
                      child: FilledButton.icon(
                        onPressed: () => _launchExternalMapsForStore(target),
                        icon: const Icon(Icons.directions, size: 18),
                        label: const Text('فتح التوجيه الصوتي (Google / Apple Maps)'),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
      ],
    );
  }

  Widget _buildNotificationsTab() {
    final events = _data?.notifications ?? [];
    if (events.isEmpty) {
      return const Center(child: Text('لا توجد إشعارات جغرافية مسجلة بعد.'));
    }
    return ListView.separated(
      padding: const EdgeInsets.all(16),
      itemCount: events.length,
      separatorBuilder: (_, _) => const SizedBox(height: 10),
      itemBuilder: (context, index) {
        final ev = events[index];
        return Card(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          child: ListTile(
            leading: const CircleAvatar(
              backgroundColor: Color(0xFF0F766E),
              child: Icon(Icons.notifications, color: Colors.white, size: 20),
            ),
            title: Text(ev.titleAr, style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 14)),
            subtitle: Text(
              '${ev.bodyAr}\nالمسافة: ${ev.distanceMeters}م',
              style: const TextStyle(fontSize: 12),
            ),
            isThreeLine: true,
          ),
        );
      },
    );
  }

  Widget _buildSettingsTab() {
    final prefs = _data?.userPrefs;
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Card(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'إعدادات الخادم (محلي / سحابي)',
                  style: TextStyle(fontWeight: FontWeight.bold, fontSize: 15),
                ),
                const SizedBox(height: 6),
                Text(
                  'للتجربة المحلية استخدم IP جهازك (مثل http://192.168.1.110:3000)، وعند الرفع للسحابة بدّله إلى رابط موقعك الرسمي.',
                  style: TextStyle(fontSize: 12, color: Colors.grey.shade600),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _serverUrlCtrl,
                  textDirection: TextDirection.ltr,
                  decoration: InputDecoration(
                    labelText: 'رابط الخادم (API Base URL)',
                    hintText: 'http://192.168.1.110:3000',
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                ),
                const SizedBox(height: 10),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: _saveServerUrl,
                    icon: const Icon(Icons.save),
                    label: const Text('حفظ الرابط وإعادة الاتصال'),
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        Card(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          child: Column(
            children: [
              ListTile(
                leading: const Icon(Icons.gps_fixed, color: Color(0xFF0F766E)),
                title: const Text('تحديث الموقع الجغرافي (GPS)'),
                subtitle: Text(
                  'الإحداثيات: ${_userLat.toStringAsFixed(4)}, ${_userLng.toStringAsFixed(4)}',
                ),
                trailing: TextButton(
                  onPressed: () => _refreshLocation(silent: false),
                  child: const Text('تحديث'),
                ),
              ),
              if (prefs != null) ...[
                const Divider(height: 1),
                ListTile(
                  leading: const Icon(Icons.nightlight_round, color: Color(0xFF0F766E)),
                  title: const Text('ساعات الهدوء'),
                  subtitle: Text('${prefs.quietStart} — ${prefs.quietEnd}'),
                ),
                const Divider(height: 1),
                ListTile(
                  leading: const Icon(Icons.shield_outlined, color: Color(0xFF0F766E)),
                  title: const Text('الحد الأقصى للإشعارات اليومية'),
                  subtitle: Text('${prefs.dailyCap} إشعارات يومياً'),
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }
}
