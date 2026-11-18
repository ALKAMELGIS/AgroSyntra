import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_client.dart';
import '../../core/models.dart';
import '../../core/session.dart';
import '../../core/theme/tokens.dart';
import '../notes/new_note_screen.dart' show currentPosition;

/// Field collection of soil samples: shows distance/bearing to each planned point
/// and records the actual GPS location when the sample is taken.
class SamplingScreen extends StatefulWidget {
  const SamplingScreen({super.key, required this.field});
  final FieldItem field;
  @override
  State<SamplingScreen> createState() => _SamplingScreenState();
}

class _SamplingScreenState extends State<SamplingScreen> {
  List<Map<String, dynamic>> _plans = [];
  String? _planId;
  List<SamplePoint> _points = [];
  Position? _pos;
  String? _error;
  String? _loadError;

  @override
  void initState() {
    super.initState();
    _init();
    Geolocator.getPositionStream(locationSettings: const LocationSettings(accuracy: LocationAccuracy.best, distanceFilter: 3))
        .listen((p) => mounted ? setState(() => _pos = p) : null, onError: (_) {});
  }

  Future<void> _init() async {
    try {
      _pos = await currentPosition();
    } catch (e) {
      _error = e.toString();
    }
    try {
      final plans = await ApiClient.instance.get('/fields/${widget.field.id}/sampling-plans') as List;
      setState(() => _plans = plans.cast<Map<String, dynamic>>());
      if (_plans.isNotEmpty) await _loadPlan(_plans.first['id']);
    } catch (e) {
      if (mounted) setState(() => _loadError = e.toString());
    }
  }

  Future<void> _loadPlan(String id) async {
    try {
      final p = await ApiClient.instance.get('/sampling-plans/$id') as Map<String, dynamic>;
      setState(() {
        _planId = id;
        _points = (p['points'] as List).map((e) => SamplePoint.fromJson(e)).toList();
      });
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
    }
  }

  Future<void> _collect(SamplePoint p) async {
    try {
      final pos = _pos ?? await currentPosition();
      await ApiClient.instance.patch('/sample-points/${p.id}', {'status': 'collected', 'collected_lon': pos.longitude, 'collected_lat': pos.latitude});
      await _loadPlan(_planId!);
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
    }
  }

  String _distance(SamplePoint p) {
    if (_pos == null) return '';
    final d = Geolocator.distanceBetween(_pos!.latitude, _pos!.longitude, p.lat, p.lon);
    final b = Geolocator.bearingBetween(_pos!.latitude, _pos!.longitude, p.lat, p.lon);
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    final dir = dirs[(((b + 360) % 360) / 45).round() % 8];
    return d < 1000 ? '${d.toStringAsFixed(0)} m $dir' : '${(d / 1000).toStringAsFixed(1)} km $dir';
  }

  @override
  Widget build(BuildContext context) {
    final canWrite = context.watch<Session>().can('sampling:write');
    final pending = _points.where((p) => p.status == 'pending').toList();
    if (_pos != null) {
      pending.sort((a, b) => Geolocator.distanceBetween(_pos!.latitude, _pos!.longitude, a.lat, a.lon)
          .compareTo(Geolocator.distanceBetween(_pos!.latitude, _pos!.longitude, b.lat, b.lon)));
    }
    final done = _points.where((p) => p.status != 'pending').toList();
    return Scaffold(
      appBar: AppBar(title: const Text('Soil sampling')),
      body: _plans.isEmpty
          ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(_loadError ?? 'No sampling plan for this field. Create one in the web app.')))
          : ListView(padding: const EdgeInsets.all(12), children: [
              if (_plans.length > 1)
                DropdownButtonFormField<String>(
                  value: _planId,
                  items: _plans.map((p) => DropdownMenuItem(value: p['id'] as String, child: Text('${p['name']} (${p['collected']}/${p['point_count']})'))).toList(),
                  onChanged: (v) => _loadPlan(v!),
                ),
              if (_error != null) Padding(padding: const EdgeInsets.all(8), child: Text(_error!, style: const TextStyle(color: SyntraColors.danger))),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: LinearProgressIndicator(value: _points.isEmpty ? 0 : done.length / _points.length, minHeight: 8, borderRadius: BorderRadius.circular(8)),
              ),
              Text('${done.length} of ${_points.length} collected', style: Theme.of(context).textTheme.titleSmall),
              const SizedBox(height: 8),
              ...pending.map((p) => Card(
                    child: ListTile(
                      leading: CircleAvatar(backgroundColor: SyntraColors.navy800, child: Text('${p.number}', style: const TextStyle(color: Colors.white))),
                      title: Text('Point ${p.number}${p.zone != null ? ' · zone ${p.zone}' : ''}'),
                      subtitle: Text(_distance(p)),
                      trailing: canWrite ? FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(0, 40)), onPressed: () => _collect(p), child: const Text('Collected')) : null,
                    ),
                  )),
              if (done.isNotEmpty) const Padding(padding: EdgeInsets.fromLTRB(4, 16, 4, 4), child: Text('Collected', style: TextStyle(fontWeight: FontWeight.w700))),
              ...done.map((p) => ListTile(
                    leading: const Icon(Icons.check_circle, color: SyntraColors.green500),
                    title: Text('Point ${p.number}'),
                    subtitle: Text(p.results.isEmpty ? p.status : p.results.entries.map((e) => '${e.key}: ${e.value}').join(' · ')),
                  )),
            ]),
    );
  }
}
