import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'config/theme.dart';
import 'providers/admin_provider.dart';
import 'services/notification_service.dart';
import 'services/supabase_service.dart';
import 'views/auth/login_screen.dart';
import 'views/main_navigation_screen.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await SupabaseService.initialize();
  runApp(const WaffleExpressAdminApp());
  
  // Non-blocking async initialization for notification service after UI mounts
  NotificationService.instance.initialize().catchError((e) {
    debugPrint('Notification init notice: $e');
  });
}

class WaffleExpressAdminApp extends StatefulWidget {
  const WaffleExpressAdminApp({super.key});

  @override
  State<WaffleExpressAdminApp> createState() => _WaffleExpressAdminAppState();
}

class _WaffleExpressAdminAppState extends State<WaffleExpressAdminApp> {
  bool _isLoggedIn = false;
  bool _checkingAuth = true;

  @override
  void initState() {
    super.initState();
    _checkInitialAuth();
  }

  Future<void> _checkInitialAuth() async {
    try {
      final hasStaffAccess = await SupabaseService.instance.canAccessOrders();

      if (mounted) {
        setState(() {
          _isLoggedIn = hasStaffAccess;
          _checkingAuth = false;
        });
      }
      if (hasStaffAccess) {
        NotificationService.instance.syncFcmToken();
      }
    } catch (e) {
      debugPrint('Auth check error: $e');
      if (mounted) {
        setState(() {
          _checkingAuth = false;
        });
      }
    }
  }

  void _handleLogout() {
    if (mounted) {
      setState(() {
        _isLoggedIn = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_checkingAuth) {
      return MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: AppTheme.lightTheme,
        home: const Scaffold(
          backgroundColor: AppTheme.creamyBackground,
          body: Center(
            child: CircularProgressIndicator(color: AppTheme.primaryAmber),
          ),
        ),
      );
    }

    return MaterialApp(
        title: 'Waffle Da Express Admin',
        debugShowCheckedModeBanner: false,
        theme: AppTheme.lightTheme,
        home: _isLoggedIn
            ? ChangeNotifierProvider(
                create: (_) => AdminProvider()
                  ..initRealtimeOrders()
                  ..fetchMenuItems()
                  ..fetchOffers()
                  ..fetchSettings(),
                child: MainNavigationScreen(onLogout: _handleLogout),
              )
            : LoginScreen(
                onLoginSuccess: () {
                  NotificationService.instance.syncFcmToken();
                  setState(() {
                    _isLoggedIn = true;
                  });
                },
              ),
    );
  }
}
