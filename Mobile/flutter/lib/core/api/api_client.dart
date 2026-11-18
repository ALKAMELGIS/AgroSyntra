import 'dart:convert';
import 'dart:io' show Platform;
import 'dart:typed_data';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart' show MediaType;

/// Base URL of the AgroSyntra API, e.g. https://api.agrosyntra.app
/// Pass with: flutter run --dart-define=API_URL=https://...
const apiUrl = String.fromEnvironment('API_URL', defaultValue: 'http://10.0.2.2:8000');

class ApiException implements Exception {
  ApiException(this.status, this.code, this.message);
  final int status;
  final String code;
  final String message;
  @override
  String toString() => message;
}

/// REST client shared by all screens. Tokens live in the platform keystore
/// (Android Keystore / iOS Keychain) via flutter_secure_storage.
class ApiClient {
  ApiClient._();
  static final instance = ApiClient._();

  final _storage = const FlutterSecureStorage();
  String? _access;
  String? _refresh;
  String? orgId;

  String get platform => Platform.isIOS ? 'ios' : 'android';
  bool get signedIn => _refresh != null;

  Future<void> restore() async {
    _access = await _storage.read(key: 'access');
    _refresh = await _storage.read(key: 'refresh');
    orgId = await _storage.read(key: 'org');
  }

  Future<void> _save() async {
    await _storage.write(key: 'access', value: _access);
    await _storage.write(key: 'refresh', value: _refresh);
    await _storage.write(key: 'org', value: orgId);
  }

  Future<void> setOrg(String id) async {
    orgId = id;
    await _storage.write(key: 'org', value: id);
  }

  Map<String, String> headers({bool json = false}) => {
        'X-Client-Platform': platform,
        if (_access != null) 'Authorization': 'Bearer $_access',
        if (orgId != null) 'X-Org-Id': orgId!,
        if (json) 'Content-Type': 'application/json',
      };

  Future<void> login(String email, String password) async {
    final t = await post('/auth/login', {'email': email, 'password': password}, auth: false) as Map<String, dynamic>;
    _access = t['access_token'];
    _refresh = t['refresh_token'];
    await _save();
  }

  Future<void> logout() async {
    if (_refresh != null) {
      try {
        await post('/auth/logout', {'refresh_token': _refresh}, auth: false);
      } catch (_) {}
    }
    _access = _refresh = orgId = null;
    await _storage.deleteAll();
  }

  Future<bool> _tryRefresh() async {
    if (_refresh == null) return false;
    final r = await http.post(Uri.parse('$apiUrl/api/v1/auth/refresh'),
        headers: {'Content-Type': 'application/json', 'X-Client-Platform': platform}, body: jsonEncode({'refresh_token': _refresh}));
    if (r.statusCode != 200) {
      _access = _refresh = null;
      await _storage.deleteAll();
      return false;
    }
    final t = jsonDecode(r.body);
    _access = t['access_token'];
    _refresh = t['refresh_token'];
    await _save();
    return true;
  }

  Future<http.Response> _send(Future<http.Response> Function() call, {bool auth = true}) async {
    var r = await call();
    if (r.statusCode == 401 && auth && await _tryRefresh()) r = await call();
    if (r.statusCode >= 400) {
      String msg = r.reasonPhrase ?? 'Error';
      String code = 'error';
      try {
        final d = jsonDecode(r.body)['detail'];
        if (d is Map) {
          msg = d['message'] ?? msg;
          code = d['code'] ?? code;
        } else if (d is String) {
          msg = d;
        }
      } catch (_) {}
      throw ApiException(r.statusCode, code, msg);
    }
    return r;
  }

  Uri _u(String path) => Uri.parse('$apiUrl/api/v1$path');

  Future<dynamic> get(String path) async {
    final r = await _send(() => http.get(_u(path), headers: headers()));
    return jsonDecode(r.body);
  }

  Future<Uint8List> bytes(String path) async {
    final p = path.startsWith('/api/v1') ? path.substring(7) : path;
    final r = await _send(() => http.get(_u(p), headers: headers()));
    return r.bodyBytes;
  }

  Future<dynamic> post(String path, Object body, {bool auth = true}) async {
    final r = await _send(() => http.post(_u(path), headers: headers(json: true), body: jsonEncode(body)), auth: auth);
    return r.body.isEmpty ? null : jsonDecode(r.body);
  }

  Future<dynamic> patch(String path, Object body) async {
    final r = await _send(() => http.patch(_u(path), headers: headers(json: true), body: jsonEncode(body)));
    return jsonDecode(r.body);
  }

  Future<dynamic> upload(String path, String filePath, String contentType) async {
    final r = await _send(() async {
      final req = http.MultipartRequest('POST', _u(path))
        ..headers.addAll(headers())
        ..files.add(await http.MultipartFile.fromPath('file', filePath, contentType: _mediaType(contentType)));
      return http.Response.fromStream(await req.send());
    });
    return jsonDecode(r.body);
  }

  /// Multipart form with text fields and one file (e.g. a plant-camera result and its photo).
  Future<dynamic> uploadForm(String path, Map<String, String> fields, String fileField, String filePath, String contentType) async {
    final r = await _send(() async {
      final req = http.MultipartRequest('POST', _u(path))
        ..headers.addAll(headers())
        ..fields.addAll(fields)
        ..files.add(await http.MultipartFile.fromPath(fileField, filePath, contentType: _mediaType(contentType)));
      return http.Response.fromStream(await req.send());
    });
    return jsonDecode(r.body);
  }
}

MediaType _mediaType(String ct) {
  final parts = ct.split('/');
  return MediaType(parts[0], parts.length > 1 ? parts[1] : 'octet-stream');
}
