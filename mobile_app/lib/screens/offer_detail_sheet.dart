import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:url_launcher/url_launcher.dart';
import '../models/nearby_models.dart';
import '../services/api_service.dart';

class OfferDetailSheet extends StatefulWidget {
  final CampaignModel campaign;
  final StoreModel store;
  final int distanceMeters;
  final VoidCallback? onStartLiveTrack;

  const OfferDetailSheet({
    super.key,
    required this.campaign,
    required this.store,
    required this.distanceMeters,
    this.onStartLiveTrack,
  });

  @override
  State<OfferDetailSheet> createState() => _OfferDetailSheetState();
}

class _OfferDetailSheetState extends State<OfferDetailSheet> {
  bool _reporting = false;

  Future<void> _copyPromo() async {
    await Clipboard.setData(ClipboardData(text: widget.campaign.promoCode));
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text('تم نسخ كود الخصم: ${widget.campaign.promoCode}'),
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  Future<void> _openExternalMaps() async {
    final lat = widget.store.lat;
    final lng = widget.store.lng;
    final Uri primary = Platform.isIOS
        ? Uri.parse('https://maps.apple.com/?daddr=$lat,$lng&dirflg=w')
        : Uri.parse('google.navigation:q=$lat,$lng&mode=w');
    final Uri fallback = Uri.parse(
      'https://www.google.com/maps/dir/?api=1&destination=$lat,$lng',
    );

    try {
      if (await canLaunchUrl(primary)) {
        await launchUrl(primary, mode: LaunchMode.externalApplication);
        return;
      }
      await launchUrl(fallback, mode: LaunchMode.externalApplication);
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('تعذر فتح تطبيق الخرائط على الجهاز.'),
          behavior: SnackBarBehavior.floating,
        ),
      );
    }
  }

  Future<void> _reportOffer() async {
    setState(() => _reporting = true);
    try {
      await ApiService.submitComplaint(
        storeId: widget.store.id,
        campaignId: widget.campaign.id,
        reason: 'بلاغ من تطبيق الموبايل: عرض غير دقيق أو منتهي',
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('تم إرسال البلاغ للإدارة بنجاح.'),
          behavior: SnackBarBehavior.floating,
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('تعذر إرسال البلاغ: $e'),
          behavior: SnackBarBehavior.floating,
        ),
      );
    } finally {
      if (mounted) setState(() => _reporting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.campaign;
    final s = widget.store;
    final qrPayload = c.promoCode.isNotEmpty
        ? c.promoCode
        : 'NEARBY-${s.id}-${c.id}';

    return Directionality(
      textDirection: TextDirection.rtl,
      child: DraggableScrollableSheet(
        initialChildSize: 0.85,
        minChildSize: 0.55,
        maxChildSize: 0.95,
        expand: false,
        builder: (context, scrollController) {
          return Container(
            decoration: BoxDecoration(
              color: Theme.of(context).colorScheme.surface,
              borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
            ),
            child: ListView(
              controller: scrollController,
              padding: const EdgeInsets.fromLTRB(20, 12, 20, 28),
              children: [
                Center(
                  child: Container(
                    width: 42,
                    height: 4,
                    margin: const EdgeInsets.only(bottom: 16),
                    decoration: BoxDecoration(
                      color: Colors.grey.shade400,
                      borderRadius: BorderRadius.circular(99),
                    ),
                  ),
                ),
                Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                      decoration: BoxDecoration(
                        color: const Color(0xFF0F766E).withValues(alpha: 0.12),
                        borderRadius: BorderRadius.circular(99),
                      ),
                      child: Text(
                        c.discountText.isNotEmpty ? c.discountText : 'عرض خاص',
                        style: const TextStyle(
                          color: Color(0xFF0F766E),
                          fontWeight: FontWeight.bold,
                          fontSize: 12,
                        ),
                      ),
                    ),
                    const Spacer(),
                    Icon(Icons.near_me, size: 16, color: Colors.grey.shade600),
                    const SizedBox(width: 4),
                    Text(
                      widget.distanceMeters >= 1000
                          ? '${(widget.distanceMeters / 1000).toStringAsFixed(1)} كم'
                          : '${widget.distanceMeters} متر',
                      style: TextStyle(fontSize: 12, color: Colors.grey.shade700),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Text(
                  c.titleAr,
                  style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 6),
                Text(
                  s.nameAr,
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                    color: Color(0xFF0F766E),
                  ),
                ),
                if (s.addressText.isNotEmpty) ...[
                  const SizedBox(height: 4),
                  Row(
                    children: [
                      Icon(Icons.location_on_outlined, size: 16, color: Colors.grey.shade600),
                      const SizedBox(width: 4),
                      Expanded(
                        child: Text(
                          s.addressText,
                          style: TextStyle(fontSize: 12, color: Colors.grey.shade600),
                        ),
                      ),
                    ],
                  ),
                ],
                const SizedBox(height: 14),
                Text(
                  c.bodyAr.isNotEmpty ? c.bodyAr : c.headlineAr,
                  style: const TextStyle(fontSize: 14, height: 1.5),
                ),
                const SizedBox(height: 16),
                Row(
                  children: [
                    Expanded(
                      child: FilledButton.icon(
                        onPressed: _openExternalMaps,
                        style: FilledButton.styleFrom(
                          backgroundColor: const Color(0xFF0F766E),
                        ),
                        icon: const Icon(Icons.directions, size: 18),
                        label: const Text('التوجه للمتجر (خرائط)'),
                      ),
                    ),
                    if (widget.onStartLiveTrack != null) ...[
                      const SizedBox(width: 8),
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: () {
                            Navigator.of(context).pop();
                            widget.onStartLiveTrack!();
                          },
                          icon: const Icon(Icons.my_location, size: 18),
                          label: const Text('تتبع حي هنا'),
                        ),
                      ),
                    ],
                  ],
                ),
                const SizedBox(height: 18),
                Container(
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: Colors.teal.withValues(alpha: 0.06),
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(color: Colors.teal.withValues(alpha: 0.25)),
                  ),
                  child: Column(
                    children: [
                      const Text(
                        'أبرز كود الـ QR للكاشير للاستفادة من الخصم',
                        style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                      ),
                      const SizedBox(height: 14),
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: QrImageView(
                          data: qrPayload,
                          version: QrVersions.auto,
                          size: 170,
                        ),
                      ),
                      const SizedBox(height: 12),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Text(
                            qrPayload,
                            style: const TextStyle(
                              fontFamily: 'monospace',
                              fontWeight: FontWeight.bold,
                              fontSize: 16,
                              letterSpacing: 1.2,
                            ),
                          ),
                          const SizedBox(width: 8),
                          IconButton(
                            onPressed: _copyPromo,
                            icon: const Icon(Icons.copy_rounded, size: 20),
                            tooltip: 'نسخ الكود',
                          ),
                        ],
                      ),
                      if (c.endDate.isNotEmpty)
                        Text(
                          'ساري حتى: ${c.endDate} · نطاق الاستهداف: ${c.radiusMeters}م',
                          style: TextStyle(fontSize: 11, color: Colors.grey.shade600),
                        ),
                    ],
                  ),
                ),
                const SizedBox(height: 16),
                Row(
                  children: [
                    Expanded(
                      child: FilledButton.icon(
                        onPressed: _copyPromo,
                        icon: const Icon(Icons.copy, size: 18),
                        label: const Text('نسخ كود الخصم'),
                      ),
                    ),
                    const SizedBox(width: 10),
                    OutlinedButton.icon(
                      onPressed: _reporting ? null : _reportOffer,
                      icon: const Icon(Icons.flag_outlined, size: 18),
                      label: Text(_reporting ? '...' : 'إبلاغ'),
                    ),
                  ],
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}
