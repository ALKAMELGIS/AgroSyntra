import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:maplibre_gl/maplibre_gl.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_client.dart';
import '../../core/models.dart';
import '../../core/session.dart';
import '../../core/theme/tokens.dart';
import '../notes/new_note_screen.dart';
import '../plant/plant_camera_screen.dart';
import '../sampling/sampling_screen.dart';
import '../weather/weather_sheet.dart';

const _basemap = String.fromEnvironment('BASEMAP_URL',
    defaultValue: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}');

String _style() => jsonEncode({
      'version': 8,
      'sources': {
        'sat': {'type': 'raster', 'tiles': [_basemap], 'tileSize': 256, 'maxzoom': 19, 'attribution': 'Imagery © Esri'}
      },
      'layers': [
        {'id': 'sat', 'type': 'raster', 'source': 'sat'}
      ],
    });

class FieldMapScreen extends StatefulWidget {
  const FieldMapScreen({super.key, required this.field});
  final FieldItem field;
  @override
  State<FieldMapScreen> createState() => _FieldMapScreenState();
}

class _FieldMapScreenState extends State<FieldMapScreen> {
  MapLibreMapController? _map;
  String _index = 'ndvi';
  Observation? _obs;
  List<Note> _notes = [];
  String? _error;

  FieldItem get f => widget.field;

  Future<void> _onStyleLoaded() async {
    final m = _map!;
    await m.addGeoJsonSource('field', {'type': 'Feature', 'geometry': f.geometry, 'properties': {}});
    await m.addLineLayer('field', 'field-line', const LineLayerProperties(lineColor: '#BEF264', lineWidth: 2.5));
    await m.addGeoJsonSource('notes', {'type': 'FeatureCollection', 'features': []});
    await m.addCircleLayer('notes', 'notes-circle',
        const CircleLayerProperties(circleRadius: 8, circleColor: ['get', 'color'], circleStrokeColor: '#FFFFFF', circleStrokeWidth: 2.5));
    await m.moveCamera(CameraUpdate.newLatLngBounds(LatLngBounds(southwest: LatLng(f.bbox[1], f.bbox[0]), northeast: LatLng(f.bbox[3], f.bbox[2])),
        left: 40, right: 40, top: 40, bottom: 160));
    await Future.wait([_loadIndex(), _loadNotes()]);
  }

  Future<void> _loadIndex() async {
    try {
      final list = (await ApiClient.instance.get('/fields/${f.id}/observations?index=$_index') as List).map((e) => Observation.fromJson(e)).toList();
      final m = _map!;
      try {
        await m.removeLayer('index');
        await m.removeSource('index');
      } catch (_) {}
      if (list.isEmpty || list.last.imageUrl == null || list.last.corners == null) {
        setState(() => _obs = null);
        return;
      }
      final o = list.last;
      final png = await ApiClient.instance.bytes(o.imageUrl!);
      final c = o.corners!;
      await m.addImageSource('index', png, LatLngQuad(topLeft: LatLng(c[0][1], c[0][0]), topRight: LatLng(c[1][1], c[1][0]), bottomRight: LatLng(c[2][1], c[2][0]), bottomLeft: LatLng(c[3][1], c[3][0])));
      await m.addRasterLayer('index', 'index', const RasterLayerProperties(rasterOpacity: 0.95), belowLayerId: 'field-line');
      setState(() => _obs = o);
    } catch (e) {
      setState(() => _error = e.toString());
    }
  }

  Future<void> _loadNotes() async {
    final notes = (await ApiClient.instance.get('/notes?field_id=${f.id}') as List).map((e) => Note.fromJson(e)).toList();
    setState(() => _notes = notes);
    await _map?.setGeoJsonSource('notes', {
      'type': 'FeatureCollection',
      'features': notes.map((n) => {'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [n.lon, n.lat]}, 'properties': {'color': n.color}}).toList(),
    });
  }

  @override
  Widget build(BuildContext context) {
    final s = context.watch<Session>();
    return Scaffold(
      appBar: AppBar(title: Text(f.name), actions: [
        IconButton(icon: const Icon(Icons.cloud_outlined), tooltip: 'Weather', onPressed: () => showModalBottomSheet(context: context, isScrollControlled: true, builder: (_) => WeatherSheet(fieldId: f.id))),
        IconButton(icon: const Icon(Icons.document_scanner_outlined), tooltip: 'Plant camera', onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => PlantCameraScreen(fieldId: f.id)))),
        IconButton(icon: const Icon(Icons.science_outlined), tooltip: 'Soil sampling', onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => SamplingScreen(field: f)))),
      ]),
      body: Stack(children: [
        MapLibreMap(
          styleString: _style(),
          initialCameraPosition: CameraPosition(target: LatLng((f.bbox[1] + f.bbox[3]) / 2, (f.bbox[0] + f.bbox[2]) / 2), zoom: 13),
          myLocationEnabled: true,
          onMapCreated: (c) => _map = c,
          onStyleLoadedCallback: _onStyleLoaded,
          attributionButtonPosition: AttributionButtonPosition.bottomLeft,
        ),
        Positioned(
          top: 12,
          left: 12,
          child: SegmentedButton<String>(
            segments: const [ButtonSegment(value: 'ndvi', label: Text('NDVI')), ButtonSegment(value: 'ndmi', label: Text('NDMI')), ButtonSegment(value: 'ndwi', label: Text('NDWI'))],
            selected: {_index},
            style: SegmentedButton.styleFrom(backgroundColor: SyntraColors.navy900.withValues(alpha: 0.85), foregroundColor: Colors.white, selectedBackgroundColor: SyntraColors.green600),
            onSelectionChanged: (v) {
              setState(() => _index = v.first);
              _loadIndex();
            },
          ),
        ),
        Positioned(
          left: 12,
          right: 12,
          bottom: 16,
          child: Card(
            color: SyntraColors.navy900.withValues(alpha: 0.92),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Row(children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                    Text(_obs != null ? '${_index.toUpperCase()} ${_obs!.mean?.toStringAsFixed(2) ?? '—'}' : 'No ${_index.toUpperCase()} map yet',
                        style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 16)),
                    Text(_obs != null ? 'Sentinel-2 · ${_obs!.date}' : (_error ?? 'Run an analysis from the web app'), style: const TextStyle(color: Colors.white60, fontSize: 12)),
                    Text('${f.areaHa.toStringAsFixed(1)} ha · ${_notes.length} notes', style: const TextStyle(color: Colors.white60, fontSize: 12)),
                  ]),
                ),
                if (s.can('notes:write'))
                  FilledButton.icon(
                    style: FilledButton.styleFrom(minimumSize: const Size(0, 44)),
                    icon: const Icon(Icons.add_location_alt_outlined),
                    label: const Text('Note'),
                    onPressed: () async {
                      final created = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => NewNoteScreen(fieldId: f.id)));
                      if (created == true) _loadNotes();
                    },
                  ),
              ]),
            ),
          ),
        ),
      ]),
    );
  }
}
