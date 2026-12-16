import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../config/constants.dart';
import '../models/order_model.dart';
import '../models/menu_item_model.dart';
import '../models/offer_model.dart';

class SupabaseService {
  static final SupabaseService instance = SupabaseService._internal();
  SupabaseService._internal();

  static const _rememberSessionPreference = 'remember_owner_session';
  static const _sessionStorageKey = 'sb-ytlyquodnssesdcyrdrf-auth-token';

  SupabaseClient get client => Supabase.instance.client;

  static Future<void> initialize() async {
    await Supabase.initialize(
      url: AppConstants.supabaseUrl,
      publishableKey: AppConstants.supabaseAnonKey,
      authOptions: FlutterAuthClientOptions(
        localStorage: _OwnerSessionStorage(),
      ),
    );
  }

  static Future<bool> rememberOwnerSession() async {
    final preferences = await SharedPreferences.getInstance();
    return preferences.getBool(_rememberSessionPreference) ?? true;
  }

  static Future<void> setRememberOwnerSession(bool remember) async {
    final preferences = await SharedPreferences.getInstance();
    await preferences.setBool(_rememberSessionPreference, remember);
  }

  // --- AUTHENTICATION ---
  static const _ownerLoginAlias =
      '643d0c9a0c15700694e04b7c4fff3e57@staff.invalid';

  Future<AuthResponse> loginOwner(String password) async {
    final response = await client.auth.signInWithPassword(
      email: _ownerLoginAlias, password: password,
    );
    if (!await canAccessOrders()) {
      await client.auth.signOut(scope: SignOutScope.local);
      throw StateError('Staff access denied.');
    }
    return response;
  }

  Future<void> changeOwnerPasscode({
    required String currentPasscode,
    required String newPasscode,
  }) async {
    if (currentUser == null) throw StateError('Sign in again before changing the passcode.');
    await client.auth.signInWithPassword(
      email: _ownerLoginAlias,
      password: currentPasscode,
    );
    if (!await canAccessOrders()) throw StateError('Staff access denied.');
    await client.auth.updateUser(UserAttributes(password: newPasscode));
  }

  Future<void> logout() async {
    try {
      final token = await FirebaseMessaging.instance.getToken().timeout(const Duration(seconds: 3));
      if (token != null) {
        await client.rpc('remove_admin_fcm_token', params: {'fcm_token': token});
      }
    } catch (_) {
      // A push service outage must not prevent logout.
    }
    await client.auth.signOut();
  }

  User? get currentUser => client.auth.currentUser;

  Future<bool> canAccessOrders() async {
    if (currentUser == null) return false;
    return await client.rpc('is_order_staff') == true;
  }

  // --- ORDERS ---
  Future<List<OrderModel>> fetchOrders() async {
    final response = await client
        .from('orders')
        .select()
        .order('created_at', ascending: false);
    return (response as List).map((json) => OrderModel.fromJson(json)).toList();
  }

  Future<void> updateOrderStatus(String id, String status) async {
    await client.from('orders').update({'status': status, 'seen': true}).eq('id', id);
  }

  Future<void> markOrderAsSeen(String id) async {
    await client.from('orders').update({'seen': true}).eq('id', id);
  }

  Future<void> deleteOrder(String id) async {
    await client.from('orders').delete().eq('id', id);
  }

  // Realtime Orders Stream
  Stream<List<Map<String, dynamic>>> streamOrders() {
    return client.from('orders').stream(primaryKey: ['id']).order('created_at', ascending: false);
  }

  // --- MENU ITEMS ---
  Future<List<MenuItemModel>> fetchMenuItems() async {
    final response = await client
        .from('menu_items')
        .select()
        .order('sort_order', ascending: true);
    return (response as List).map((json) => MenuItemModel.fromJson(json)).toList();
  }

  Future<void> toggleMenuItemAvailability(String id, bool available) async {
    await client.from('menu_items').update({'available': available}).eq('id', id);
  }

  Future<void> saveMenuItem(MenuItemModel item) async {
    final data = item.toJson();
    await client.from('menu_items').upsert(data);
  }

  Future<void> deleteMenuItem(String id) async {
    await client.from('menu_items').delete().eq('id', id);
  }

  // --- OFFERS ---
  Future<List<OfferModel>> fetchOffers() async {
    final response = await client.from('offers').select().order('created_at', ascending: false);
    return (response as List).map((json) => OfferModel.fromJson(json)).toList();
  }

  Future<void> toggleOfferActive(String id, bool isActive) async {
    await client.from('offers').update({'is_active': isActive}).eq('id', id);
  }

  Future<void> saveOffer(OfferModel offer) async {
    await client.from('offers').upsert(offer.toJson());
  }

  Future<void> deleteOffer(String id) async {
    await client.from('offers').delete().eq('id', id);
  }

  // --- SETTINGS ---
  Future<Map<String, String>> fetchSettings() async {
    try {
      final response = await client.from('settings').select();
      final Map<String, String> map = {};
      for (var item in (response as List)) {
        map[item['key'].toString()] = item['value'].toString();
      }
      return map;
    } catch (_) {
      return {};
    }
  }

  Future<void> updateSetting(String key, String value) async {
    await client.from('settings').upsert({
      'key': key,
      'value': value,
      'updated_at': DateTime.now().toIso8601String(),
    });
  }
}

class _OwnerSessionStorage extends LocalStorage {
  late final SharedPreferencesLocalStorage _sessionStorage;
  late final SharedPreferences _preferences;

  bool get _shouldRemember =>
      _preferences.getBool(SupabaseService._rememberSessionPreference) ?? true;

  @override
  Future<void> initialize() async {
    _preferences = await SharedPreferences.getInstance();
    _sessionStorage = SharedPreferencesLocalStorage(
      persistSessionKey: SupabaseService._sessionStorageKey,
    );
    await _sessionStorage.initialize();
  }

  @override
  Future<bool> hasAccessToken() async {
    if (!_shouldRemember) {
      await _sessionStorage.removePersistedSession();
      return false;
    }
    return _sessionStorage.hasAccessToken();
  }

  @override
  Future<String?> accessToken() =>
      _shouldRemember ? _sessionStorage.accessToken() : Future.value(null);

  @override
  Future<void> removePersistedSession() =>
      _sessionStorage.removePersistedSession();

  @override
  Future<void> persistSession(String persistSessionString) async {
    if (_shouldRemember) {
      await _sessionStorage.persistSession(persistSessionString);
    } else {
      await _sessionStorage.removePersistedSession();
    }
  }
}
