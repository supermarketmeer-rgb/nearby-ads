import 'dart:math';

class CategoryModel {
  final int id;
  final String nameAr;

  CategoryModel({required this.id, required this.nameAr});

  factory CategoryModel.fromJson(Map<String, dynamic> json) {
    return CategoryModel(
      id: (json['id'] as num).toInt(),
      nameAr: (json['nameAr'] ?? json['name_ar'] ?? '').toString(),
    );
  }
}

class StoreModel {
  final int id;
  final String nameAr;
  final int categoryId;
  final double lat;
  final double lng;
  final String addressText;
  final String phone;
  final String imageUrl;
  final String approvalStatus;
  final bool isActive;

  StoreModel({
    required this.id,
    required this.nameAr,
    required this.categoryId,
    required this.lat,
    required this.lng,
    required this.addressText,
    required this.phone,
    required this.imageUrl,
    required this.approvalStatus,
    required this.isActive,
  });

  factory StoreModel.fromJson(Map<String, dynamic> json) {
    return StoreModel(
      id: (json['id'] as num).toInt(),
      nameAr: (json['nameAr'] ?? '').toString(),
      categoryId: (json['categoryId'] as num? ?? 1).toInt(),
      lat: (json['lat'] as num? ?? 32.4822).toDouble(),
      lng: (json['lng'] as num? ?? 44.4328).toDouble(),
      addressText: (json['addressText'] ?? '').toString(),
      phone: (json['phone'] ?? '').toString(),
      imageUrl: (json['imageUrl'] ?? '').toString(),
      approvalStatus: (json['approvalStatus'] ?? 'approved').toString(),
      isActive: json['isActive'] != false,
    );
  }
}

class CampaignModel {
  final int id;
  final int storeId;
  final String titleAr;
  final String headlineAr;
  final String bodyAr;
  final String discountText;
  final String promoCode;
  final int radiusMeters;
  final String startDate;
  final String endDate;
  final String status;

  CampaignModel({
    required this.id,
    required this.storeId,
    required this.titleAr,
    required this.headlineAr,
    required this.bodyAr,
    required this.discountText,
    required this.promoCode,
    required this.radiusMeters,
    required this.startDate,
    required this.endDate,
    required this.status,
  });

  factory CampaignModel.fromJson(Map<String, dynamic> json) {
    return CampaignModel(
      id: (json['id'] as num).toInt(),
      storeId: (json['storeId'] as num).toInt(),
      titleAr: (json['titleAr'] ?? '').toString(),
      headlineAr: (json['headlineAr'] ?? '').toString(),
      bodyAr: (json['bodyAr'] ?? '').toString(),
      discountText: (json['discountText'] ?? '').toString(),
      promoCode: (json['promoCode'] ?? '').toString(),
      radiusMeters: (json['radiusMeters'] as num? ?? 200).toInt(),
      startDate: (json['startDate'] ?? '').toString(),
      endDate: (json['endDate'] ?? '').toString(),
      status: (json['status'] ?? 'active').toString(),
    );
  }
}

class NotificationEventModel {
  final int id;
  final int campaignId;
  final int storeId;
  final String titleAr;
  final String bodyAr;
  final int distanceMeters;
  final String deliveryStatus;
  final String createdAt;

  NotificationEventModel({
    required this.id,
    required this.campaignId,
    required this.storeId,
    required this.titleAr,
    required this.bodyAr,
    required this.distanceMeters,
    required this.deliveryStatus,
    required this.createdAt,
  });

  factory NotificationEventModel.fromJson(Map<String, dynamic> json) {
    return NotificationEventModel(
      id: (json['id'] as num? ?? 0).toInt(),
      campaignId: (json['campaignId'] as num? ?? 0).toInt(),
      storeId: (json['storeId'] as num? ?? 0).toInt(),
      titleAr: (json['titleAr'] ?? 'عرض قريب منك').toString(),
      bodyAr: (json['bodyAr'] ?? '').toString(),
      distanceMeters: (json['distanceMeters'] as num? ?? 0).toInt(),
      deliveryStatus: (json['deliveryStatus'] ?? 'sent').toString(),
      createdAt: (json['createdAt'] ?? '').toString(),
    );
  }
}

class UserPrefsModel {
  final bool locationConsentGranted;
  final bool nearbyAdsEnabled;
  final bool pushEnabled;
  final bool respectDnd;
  final String quietStart;
  final String quietEnd;
  final int dailyCap;

  UserPrefsModel({
    required this.locationConsentGranted,
    required this.nearbyAdsEnabled,
    required this.pushEnabled,
    required this.respectDnd,
    required this.quietStart,
    required this.quietEnd,
    required this.dailyCap,
  });

  factory UserPrefsModel.fromJson(Map<String, dynamic> json) {
    return UserPrefsModel(
      locationConsentGranted: json['locationConsentGranted'] != false,
      nearbyAdsEnabled: json['nearbyAdsEnabled'] != false,
      pushEnabled: json['pushEnabled'] != false,
      respectDnd: json['respectDnd'] != false,
      quietStart: (json['quietStart'] ?? '23:00').toString(),
      quietEnd: (json['quietEnd'] ?? '08:00').toString(),
      dailyCap: (json['dailyCap'] as num? ?? 6).toInt(),
    );
  }
}

class GeofenceWinner {
  final int campaignId;
  final int storeId;
  final String storeNameAr;
  final String titleAr;
  final String headlineAr;
  final String discountText;
  final String promoCode;
  final int distanceMeters;

  GeofenceWinner({
    required this.campaignId,
    required this.storeId,
    required this.storeNameAr,
    required this.titleAr,
    required this.headlineAr,
    required this.discountText,
    required this.promoCode,
    required this.distanceMeters,
  });

  factory GeofenceWinner.fromJson(Map<String, dynamic> json) {
    return GeofenceWinner(
      campaignId: (json['campaignId'] as num).toInt(),
      storeId: (json['storeId'] as num).toInt(),
      storeNameAr: (json['storeNameAr'] ?? '').toString(),
      titleAr: (json['titleAr'] ?? '').toString(),
      headlineAr: (json['headlineAr'] ?? '').toString(),
      discountText: (json['discountText'] ?? '').toString(),
      promoCode: (json['promoCode'] ?? '').toString(),
      distanceMeters: (json['distanceMeters'] as num? ?? 0).toInt(),
    );
  }
}

class BootstrapData {
  final List<CategoryModel> categories;
  final List<StoreModel> stores;
  final List<CampaignModel> campaigns;
  final List<NotificationEventModel> notifications;
  final UserPrefsModel userPrefs;

  BootstrapData({
    required this.categories,
    required this.stores,
    required this.campaigns,
    required this.notifications,
    required this.userPrefs,
  });

  factory BootstrapData.fromJson(Map<String, dynamic> json) {
    return BootstrapData(
      categories: ((json['categories'] as List?) ?? [])
          .map((e) => CategoryModel.fromJson(e as Map<String, dynamic>))
          .toList(),
      stores: ((json['stores'] as List?) ?? [])
          .map((e) => StoreModel.fromJson(e as Map<String, dynamic>))
          .toList(),
      campaigns: ((json['campaigns'] as List?) ?? [])
          .map((e) => CampaignModel.fromJson(e as Map<String, dynamic>))
          .toList(),
      notifications: ((json['notificationEvents'] as List?) ?? [])
          .map((e) => NotificationEventModel.fromJson(e as Map<String, dynamic>))
          .toList(),
      userPrefs: UserPrefsModel.fromJson(
        (json['userPrefs'] as Map<String, dynamic>?) ?? {},
      ),
    );
  }
}

int haversineMeters(double lat1, double lng1, double lat2, double lng2) {
  const double earthRadius = 6371000;
  final dLat = (lat2 - lat1) * pi / 180;
  final dLng = (lng2 - lng1) * pi / 180;
  final a = sin(dLat / 2) * sin(dLat / 2) +
      cos(lat1 * pi / 180) *
          cos(lat2 * pi / 180) *
          sin(dLng / 2) *
          sin(dLng / 2);
  return (2 * earthRadius * asin(min(1.0, sqrt(a)))).round();
}
