import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import 'core/session.dart';
import 'core/theme/theme.dart';
import 'features/auth/login_screen.dart';
import 'features/fields/fields_screen.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(ChangeNotifierProvider(create: (_) => Session()..init(), child: const AgroSyntraApp()));
}

class AgroSyntraApp extends StatelessWidget {
  const AgroSyntraApp({super.key});

  @override
  Widget build(BuildContext context) {
    final s = context.watch<Session>();
    return MaterialApp(
      title: 'AgroSyntra',
      debugShowCheckedModeBanner: false,
      theme: syntraTheme(Brightness.light),
      darkTheme: syntraTheme(Brightness.dark),
      home: !s.ready
          ? const Scaffold(body: Center(child: CircularProgressIndicator()))
          : s.signedIn
              ? FieldsScreen(key: ValueKey(s.org?.orgId))
              : const LoginScreen(),
    );
  }
}
