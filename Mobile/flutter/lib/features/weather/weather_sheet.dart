import 'package:flutter/material.dart';

import '../../core/api/api_client.dart';
import '../../core/theme/tokens.dart';

class WeatherSheet extends StatefulWidget {
  const WeatherSheet({super.key, required this.fieldId});
  final String fieldId;
  @override
  State<WeatherSheet> createState() => _WeatherSheetState();
}

class _WeatherSheetState extends State<WeatherSheet> {
  late final Future<dynamic> _weather = ApiClient.instance.get('/fields/${widget.fieldId}/weather');

  @override
  Widget build(BuildContext context) {
    return DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.6,
      builder: (context, controller) => FutureBuilder(
        future: _weather,
        builder: (context, snap) {
          if (!snap.hasData) return Center(child: snap.hasError ? Text('${snap.error}') : const CircularProgressIndicator());
          final w = snap.data as Map<String, dynamic>;
          final c = w['current'] as Map<String, dynamic>?;
          final d = w['daily'] as Map<String, dynamic>;
          final windows = (w['spray_windows'] as List).cast<Map<String, dynamic>>();
          final next = windows.where((x) => x['suitable'] == true).firstOrNull;
          return ListView(controller: controller, padding: const EdgeInsets.all(20), children: [
            Text('Weather', style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
            if (c != null)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 12),
                child: Text('${c['temperature_2m']}°C · ${c['relative_humidity_2m']}% RH · wind ${c['wind_speed_10m']} km/h', style: Theme.of(context).textTheme.titleMedium),
              ),
            Card(
              color: next != null ? SyntraColors.green50 : SyntraColors.gray50,
              child: ListTile(
                leading: Icon(Icons.water_drop_outlined, color: next != null ? SyntraColors.green700 : SyntraColors.gray500),
                title: Text(next != null ? 'Next spray window' : 'No spray window in 72 h'),
                subtitle: Text(next != null ? (next['time'] as String).replaceAll('T', ' ') : 'Wind, rain or temperature out of range'),
              ),
            ),
            const SizedBox(height: 8),
            ...List.generate((d['time'] as List).length, (i) => ListTile(
                  dense: true,
                  title: Text(d['time'][i]),
                  trailing: Text('${d['temperature_2m_min'][i]}° / ${d['temperature_2m_max'][i]}°  ·  ${d['precipitation_sum'][i]} mm'),
                )),
            Text('Forecast: ${w['provider'] == 'openweathermap' ? 'OpenWeatherMap' : 'Open-Meteo'} · ${w['step_hours'] ?? 1}-hour steps', style: const TextStyle(color: SyntraColors.gray500, fontSize: 12)),
          ]);
        },
      ),
    );
  }
}
