import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/api/api_client.dart';
import '../../core/theme/tokens.dart';
import '../notes/new_note_screen.dart' show currentPosition;
import 'plant_model.dart';

/// Plant camera: photograph a leaf → on-device diagnosis (LiteRT, CPU, offline) → advice → saved on the field.
class PlantCameraScreen extends StatefulWidget {
  const PlantCameraScreen({super.key, this.fieldId});
  final String? fieldId;
  @override
  State<PlantCameraScreen> createState() => _PlantCameraScreenState();
}

class _PlantCameraScreenState extends State<PlantCameraScreen> {
  PlantModel? _model;
  XFile? _photo;
  Uint8List? _bytes;
  List<Pred> _top = [];
  double _ood = 0;
  Map<String, dynamic>? _advice;
  Position? _pos;
  String? _error;
  bool _busy = false, _saved = false;
  int? _ms;

  @override
  void initState() {
    super.initState();
    PlantModel.load().then((m) => setState(() => _model = m)).catchError((e) => setState(() => _error = 'The plant model could not be loaded: $e'));
    currentPosition().then((p) => setState(() => _pos = p)).catchError((_) => null);
  }

  Future<void> _take(ImageSource src) async {
    final x = await ImagePicker().pickImage(source: src, maxWidth: 1600, imageQuality: 88);
    if (x == null || _model == null) return;
    final b = await x.readAsBytes();
    final sw = Stopwatch()..start();
    final (top, ood) = _model!.classify(b);
    sw.stop();
    setState(() { _photo = x; _bytes = b; _top = top; _ood = ood; _ms = sw.elapsedMilliseconds; _advice = null; _saved = false; });
    if (ood >= 1 || top.first.p < .5) return; // not sure: no advice, nothing to save
    try {
      final r = await ApiClient.instance.get('/plant/advice?label=${Uri.encodeQueryComponent(top.first.label)}') as Map<String, dynamic>;
      setState(() => _advice = r['advice'] as Map<String, dynamic>);
    } catch (_) {/* offline: the diagnosis still shows */}
  }

  Future<void> _save() async {
    if (_photo == null || _top.isEmpty) return;
    setState(() => _busy = true);
    try {
      final result = {
        'label': _top.first.label, 'confidence': _top.first.p, 'top': _top.map((p) => p.toJson()).toList(),
        'model': 'plant-mnv3s', 'runtime': 'litert (${Platform.operatingSystem}, CPU)',
        if (widget.fieldId != null) 'field_id': widget.fieldId,
        if (_pos != null) 'lat': _pos!.latitude, if (_pos != null) 'lon': _pos!.longitude,
        'taken_at': DateTime.now().toUtc().toIso8601String(),
      };
      await ApiClient.instance.uploadForm('/plant/detections', {'result': jsonEncode(result)}, 'image', _photo!.path, 'image/jpeg');
      setState(() => _saved = true);
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final best = _top.isEmpty ? null : _top.first;
    final (crop, cond) = best == null ? ('', '') : parseLabel(best.label);
    final unknown = best != null && (_ood >= 1 || best.p < .5);
    final level = best == null ? '' : _ood >= 1 ? 'Not a leaf of the 14 crops the model knows — photograph one leaf of these crops, close up' : best.p >= .8 ? 'High confidence' : best.p >= .5 ? 'Medium confidence' : 'Uncertain — retake closer, one leaf, daylight';
    return Scaffold(
      appBar: AppBar(title: const Text('Plant camera')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        if (_error != null) Padding(padding: const EdgeInsets.only(bottom: 12), child: Text(_error!, style: const TextStyle(color: Colors.red))),
        AspectRatio(
          aspectRatio: 1,
          child: ClipRRect(
            borderRadius: BorderRadius.circular(16),
            child: _bytes == null
                ? Container(color: const Color(0xFF0D1410), alignment: Alignment.center,
                    child: const Text('Photograph one leaf, in daylight, filling the frame', style: TextStyle(color: Colors.white70), textAlign: TextAlign.center))
                : Image.memory(_bytes!, fit: BoxFit.cover),
          ),
        ),
        const SizedBox(height: 12),
        Row(children: [
          Expanded(child: FilledButton.icon(onPressed: _model == null ? null : () => _take(ImageSource.camera), icon: const Icon(Icons.photo_camera_outlined), label: const Text('Take photo'))),
          const SizedBox(width: 8),
          Expanded(child: OutlinedButton.icon(onPressed: _model == null ? null : () => _take(ImageSource.gallery), icon: const Icon(Icons.image_outlined), label: const Text('From gallery'))),
        ]),
        if (best != null) ...[
          const SizedBox(height: 16),
          Text(crop.toUpperCase(), style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, letterSpacing: .5)),
          Text(cond, style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800, color: cond == 'healthy' ? SyntraColors.green600 : const Color(0xFFB42318))),
          const SizedBox(height: 8),
          LinearProgressIndicator(value: best.p, minHeight: 8, borderRadius: BorderRadius.circular(8)),
          const SizedBox(height: 6),
          Text('${(best.p * 100).round()}% · $level · on this device${_ms != null ? ' · $_ms ms' : ''}'),
          for (final p in _top.skip(1).take(3)) Text('${parseLabel(p.label).$1} · ${parseLabel(p.label).$2}  ${(p.p * 100).round()}%', style: const TextStyle(color: Colors.black54)),
          if (_advice != null) ...[
            const SizedBox(height: 12),
            Text(_advice!['en'] as String, style: const TextStyle(fontWeight: FontWeight.w600)),
            for (final t in ((_advice!['treat'] as Map)['en'] as List)) Text('• $t'),
            for (final t in ((_advice!['prevent'] as Map)['en'] as List)) Text('• $t'),
          ],
          const SizedBox(height: 16),
          if (!unknown) FilledButton(onPressed: _busy || _saved ? null : _save, child: Text(_saved ? 'Saved to the field record' : 'Save diagnosis')),
        ],
      ]),
    );
  }
}
