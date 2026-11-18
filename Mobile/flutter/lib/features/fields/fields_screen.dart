import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/api/api_client.dart';
import '../../core/models.dart';
import '../../core/session.dart';
import '../../core/theme/theme.dart';
import 'field_map_screen.dart';

class FieldsScreen extends StatefulWidget {
  const FieldsScreen({super.key});
  @override
  State<FieldsScreen> createState() => _FieldsScreenState();
}

class _FieldsScreenState extends State<FieldsScreen> {
  late Future<List<FieldItem>> _fields = _load();
  String _q = '';

  Future<List<FieldItem>> _load() async {
    final data = await ApiClient.instance.get('/fields') as List;
    return data.map((e) => FieldItem.fromJson(e)).toList();
  }

  @override
  Widget build(BuildContext context) {
    final s = context.watch<Session>();
    return Scaffold(
      appBar: AppBar(
        title: Text(s.org?.orgName ?? 'Fields'),
        actions: [
          if (s.memberships.length > 1)
            PopupMenuButton<String>(
              icon: const Icon(Icons.swap_horiz),
              onSelected: s.switchOrg,
              itemBuilder: (_) => s.memberships.map((m) => PopupMenuItem(value: m.orgId, child: Text('${m.orgName} · ${m.role}'))).toList(),
            ),
          IconButton(icon: const Icon(Icons.logout), onPressed: s.logout, tooltip: 'Sign out'),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: () async => setState(() => _fields = _load()),
        child: FutureBuilder<List<FieldItem>>(
          future: _fields,
          builder: (context, snap) {
            if (snap.connectionState != ConnectionState.done) return const Center(child: CircularProgressIndicator());
            if (snap.hasError) return ListView(children: [Padding(padding: const EdgeInsets.all(24), child: Text('${snap.error}'))]);
            final items = snap.data!.where((f) => f.name.toLowerCase().contains(_q.toLowerCase())).toList();
            final total = snap.data!.fold<double>(0, (a, f) => a + f.areaHa);
            return ListView(
              padding: const EdgeInsets.all(12),
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(4, 4, 4, 12),
                  child: Text('${snap.data!.length} fields · ${total.toStringAsFixed(0)} ha', style: Theme.of(context).textTheme.titleMedium),
                ),
                TextField(decoration: const InputDecoration(prefixIcon: Icon(Icons.search), hintText: 'Search field'), onChanged: (v) => setState(() => _q = v)),
                const SizedBox(height: 8),
                if (items.isEmpty) const Padding(padding: EdgeInsets.all(32), child: Center(child: Text('No fields. Add field boundaries in the web app.'))),
                ...items.map((f) => Card(
                      margin: const EdgeInsets.symmetric(vertical: 4),
                      child: ListTile(
                        leading: Container(
                          width: 40,
                          height: 40,
                          decoration: BoxDecoration(color: ndviColor(f.latestNdvi), borderRadius: BorderRadius.circular(10)),
                          alignment: Alignment.center,
                          child: Text(f.latestNdvi?.toStringAsFixed(2) ?? '—', style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700)),
                        ),
                        title: Text(f.name, style: const TextStyle(fontWeight: FontWeight.w700)),
                        subtitle: Text('${f.areaHa.toStringAsFixed(1)} ha${f.crop != null ? ' · ${f.crop}' : ''}'),
                        trailing: const Icon(Icons.chevron_right),
                        onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => FieldMapScreen(field: f))),
                      ),
                    )),
              ],
            );
          },
        ),
      ),
    );
  }
}
