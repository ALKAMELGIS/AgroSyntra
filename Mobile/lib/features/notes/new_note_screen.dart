import 'dart:io';

import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/api/api_client.dart';
import '../../core/theme/tokens.dart';

const _colors = ['#E5484D', '#F5A524', '#E9D23C', '#16B364', '#3BCB7F', '#3B82F6', '#6366F1', '#A855F7', '#EC4899'];
const _categories = {'pest': 'Pests', 'disease': 'Disease', 'weed': 'Weeds', 'water': 'Water', 'nutrient': 'Nutrient', 'damage': 'Damage', 'other': 'Other'};

Color hex(String h) => Color(int.parse('FF${h.substring(1)}', radix: 16));

/// Thrown by [currentPosition]; toString() returns a clean, user-facing message
/// (unlike a plain Exception, which prints with an "Exception: " prefix).
class LocationException implements Exception {
  LocationException(this.message);
  final String message;
  @override
  String toString() => message;
}

/// Requests location permission and returns the current GPS fix.
Future<Position> currentPosition() async {
  if (!await Geolocator.isLocationServiceEnabled()) throw LocationException('Turn on location services');
  var p = await Geolocator.checkPermission();
  if (p == LocationPermission.denied) p = await Geolocator.requestPermission();
  if (p == LocationPermission.denied || p == LocationPermission.deniedForever) throw LocationException('Location permission is required');
  return Geolocator.getCurrentPosition(locationSettings: const LocationSettings(accuracy: LocationAccuracy.best));
}

class NewNoteScreen extends StatefulWidget {
  const NewNoteScreen({super.key, required this.fieldId});
  final String fieldId;
  @override
  State<NewNoteScreen> createState() => _NewNoteScreenState();
}

class _NewNoteScreenState extends State<NewNoteScreen> {
  String _color = _colors.first;
  String _category = 'pest';
  final _sub = TextEditingController();
  final _text = TextEditingController();
  final List<XFile> _photos = [];
  Position? _pos;
  String? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    currentPosition().then((p) => setState(() => _pos = p)).catchError((e) => setState(() => _error = e.toString()));
  }

  Future<void> _pick(ImageSource src) async {
    final picker = ImagePicker();
    if (src == ImageSource.camera) {
      final x = await picker.pickImage(source: src, maxWidth: 2048, imageQuality: 85);
      if (x != null) setState(() => _photos.add(x));
    } else {
      final xs = await picker.pickMultiImage(maxWidth: 2048, imageQuality: 85, limit: 10 - _photos.length);
      setState(() => _photos.addAll(xs));
    }
  }

  Future<void> _save() async {
    if (_pos == null) return;
    setState(() => _busy = true);
    try {
      final api = ApiClient.instance;
      final n = await api.post('/notes', {
        'field_id': widget.fieldId,
        'lon': _pos!.longitude,
        'lat': _pos!.latitude,
        'color': _color,
        'category': _category,
        'subcategory': _sub.text,
        'text': _text.text,
        'observed_at': DateTime.now().toUtc().toIso8601String(),
      });
      for (final p in _photos) {
        await api.upload('/notes/${n['id']}/photos', p.path, p.mimeType ?? 'image/jpeg');
      }
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('New note'), actions: [TextButton(onPressed: _busy || _pos == null ? null : _save, child: const Text('Add', style: TextStyle(color: Colors.white)))]),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Wrap(spacing: 10, children: _colors.map((c) => GestureDetector(
              onTap: () => setState(() => _color = c),
              child: CircleAvatar(radius: 15, backgroundColor: hex(c), child: _color == c ? const Icon(Icons.check, size: 16, color: Colors.white) : null),
            )).toList()),
        const SizedBox(height: 16),
        SizedBox(
          height: 96,
          child: ListView(scrollDirection: Axis.horizontal, children: [
            ..._photos.map((p) => Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: Stack(children: [
                    ClipRRect(borderRadius: BorderRadius.circular(12), child: Image.file(File(p.path), width: 96, height: 96, fit: BoxFit.cover)),
                    Positioned(right: 2, top: 2, child: GestureDetector(onTap: () => setState(() => _photos.remove(p)), child: const CircleAvatar(radius: 11, child: Icon(Icons.close, size: 14)))),
                  ]),
                )),
          ]),
        ),
        Row(children: [
          Expanded(child: OutlinedButton.icon(onPressed: _photos.length >= 10 ? null : () => _pick(ImageSource.camera), icon: const Icon(Icons.photo_camera_outlined), label: const Text('Take photo'))),
          const SizedBox(width: 8),
          Expanded(child: OutlinedButton.icon(onPressed: _photos.length >= 10 ? null : () => _pick(ImageSource.gallery), icon: const Icon(Icons.photo_library_outlined), label: const Text('Select photo'))),
        ]),
        const SizedBox(height: 16),
        DropdownButtonFormField<String>(
          value: _category,
          decoration: const InputDecoration(labelText: 'Category'),
          items: _categories.entries.map((e) => DropdownMenuItem(value: e.key, child: Text(e.value))).toList(),
          onChanged: (v) => setState(() => _category = v!),
        ),
        const SizedBox(height: 12),
        TextField(controller: _sub, decoration: const InputDecoration(labelText: 'Detail (e.g. Stink bugs)')),
        const SizedBox(height: 12),
        TextField(controller: _text, maxLines: 5, decoration: const InputDecoration(labelText: 'Note', alignLabelWithHint: true)),
        const SizedBox(height: 12),
        Text(_pos != null ? 'GPS ${_pos!.latitude.toStringAsFixed(6)}, ${_pos!.longitude.toStringAsFixed(6)} (±${_pos!.accuracy.toStringAsFixed(0)} m)' : (_error ?? 'Getting GPS position…'),
            style: TextStyle(color: _error != null ? SyntraColors.danger : SyntraColors.gray500)),
        if (_busy) const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator())),
      ]),
    );
  }
}
