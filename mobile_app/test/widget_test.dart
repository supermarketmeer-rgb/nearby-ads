import 'package:flutter_test/flutter_test.dart';
import 'package:nearby_ads_mobile/main.dart';

void main() {
  testWidgets('NearbyAdsMobileApp smoke test', (WidgetTester tester) async {
    await tester.pumpWidget(const NearbyAdsMobileApp());
    expect(find.text('Nearby Ads – الإعلانات القريبة'), findsOneWidget);
  });
}
