import 'package:flutter/foundation.dart';

import 'api/api_client.dart';
import 'models.dart';

/// App-wide session state: signed-in user and selected organization (tenant).
class Session extends ChangeNotifier {
  final api = ApiClient.instance;
  bool ready = false;
  String? email;
  List<Membership> memberships = [];

  Membership? get org => memberships.where((m) => m.orgId == api.orgId).firstOrNull ?? memberships.firstOrNull;
  bool can(String perm) => org?.permissions.contains(perm) ?? false;
  bool get signedIn => api.signedIn && memberships.isNotEmpty;

  Future<void> init() async {
    await api.restore();
    if (api.signedIn) {
      try {
        await _loadMe();
      } catch (_) {
        await api.logout();
      }
    }
    ready = true;
    notifyListeners();
  }

  Future<void> _loadMe() async {
    final me = await api.get('/auth/me') as Map<String, dynamic>;
    email = me['user']['email'];
    memberships = (me['memberships'] as List).map((m) => Membership.fromJson(m)).toList();
    if (org != null && api.orgId != org!.orgId) await api.setOrg(org!.orgId);
  }

  Future<void> login(String email, String password) async {
    await api.login(email, password);
    await _loadMe();
    notifyListeners();
  }

  Future<void> switchOrg(String id) async {
    await api.setOrg(id);
    notifyListeners();
  }

  Future<void> logout() async {
    await api.logout();
    memberships = [];
    email = null;
    notifyListeners();
  }
}
