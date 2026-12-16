import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:waffle_express_admin/services/supabase_service.dart';
import 'package:waffle_express_admin/views/auth/login_screen.dart';

void main() {
  test('normalizes phone formats to the same staff account', () {
    for (final phone in ['9876543210', '+91 98765 43210', '91-9876543210']) {
      expect(SupabaseService.staffAlias(phone),
          'b61587c7d95f154181c527af8a598030@staff.invalid');
    }
  });

  test('does not accept an alias or incomplete number as a phone', () {
    for (final input in ['admin@staff.invalid', '', '12345']) {
      expect(() => SupabaseService.staffAlias(input), throwsFormatException);
    }
  });

  testWidgets('invalid mobile never opens the staff dashboard', (tester) async {
    var opened = false;
    await tester.pumpWidget(MaterialApp(
      home: LoginScreen(onLoginSuccess: () => opened = true),
    ));
    expect(find.text('Staff mobile number'), findsOneWidget);
    expect(tester.widget<TextField>(find.byType(TextField).last).obscureText,
        isTrue);
    await tester.enterText(find.byType(TextField).first, '123');
    await tester.tap(find.text('SIGN IN'));
    await tester.pumpAndSettle();
    expect(opened, isFalse);
    expect(find.textContaining('Could not sign in'), findsOneWidget);
  });
}
