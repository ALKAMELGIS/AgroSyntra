import 'package:flutter/material.dart';

import 'tokens.dart';

ThemeData syntraTheme(Brightness b) {
  final dark = b == Brightness.dark;
  final scheme = ColorScheme.fromSeed(
    seedColor: SyntraColors.green500,
    brightness: b,
    primary: SyntraColors.green500,
    surface: dark ? SyntraColors.navy900 : SyntraColors.gray0,
  );
  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    scaffoldBackgroundColor: dark ? SyntraColors.navy950 : SyntraColors.gray50,
    appBarTheme: AppBarTheme(
      backgroundColor: dark ? SyntraColors.navy900 : SyntraColors.navy900,
      foregroundColor: Colors.white,
      elevation: 0,
      titleTextStyle: const TextStyle(fontWeight: FontWeight.w800, fontSize: 18, color: Colors.white, letterSpacing: -0.3),
    ),
    cardTheme: CardTheme(
      elevation: 0,
      color: dark ? SyntraColors.navy800 : SyntraColors.gray0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(SyntraRadius.rlg),
        side: BorderSide(color: dark ? SyntraColors.navy700 : SyntraColors.gray200),
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: SyntraColors.green500,
        minimumSize: const Size.fromHeight(48),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(SyntraRadius.rmd)),
        textStyle: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: dark ? SyntraColors.navy800 : SyntraColors.gray0,
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(SyntraRadius.rmd), borderSide: const BorderSide(color: SyntraColors.gray200)),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(SyntraRadius.rmd), borderSide: BorderSide(color: dark ? SyntraColors.navy700 : SyntraColors.gray200)),
      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(SyntraRadius.rmd), borderSide: const BorderSide(color: SyntraColors.green500, width: 2)),
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: SyntraColors.navy900,
      indicatorColor: SyntraColors.green600,
      labelTextStyle: WidgetStateProperty.all(const TextStyle(color: Colors.white70, fontSize: 12, fontWeight: FontWeight.w600)),
      iconTheme: WidgetStateProperty.resolveWith((s) => IconThemeData(color: s.contains(WidgetState.selected) ? SyntraColors.lime400 : Colors.white70)),
    ),
  );
}

Color ndviColor(double? v) {
  if (v == null) return SyntraColors.gray300;
  final t = (v / 0.9).clamp(0.0, 0.999);
  return SyntraRamps.ndvi[(t * SyntraRamps.ndvi.length).floor()];
}
