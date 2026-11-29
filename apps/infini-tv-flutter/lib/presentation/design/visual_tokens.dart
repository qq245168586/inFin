import 'package:flutter/material.dart';

/// Literal colors/dimensions transcribed from the static Android baseline.
abstract final class TvTokens {
  static const background = Color(0xFF090B11);
  static const panel = Color(0xFF131722);
  static const strongPanel = Color(0xFF171C27);
  static const topBar = Color(0xFF0D1017);
  static const text = Color(0xFFF5F7FB);
  static const subtle = Color(0xFFAAB2C2);
  static const outline = Color(0xFF343B48);
  static const divider = Color(0xFF272D38);
  static const gold = Color(0xFFD8B85A);
  static const brightGold = Color(0xFFF1D06F);
  static const error = Color(0xFFE45245);
  static const overlay = Color(0xF2090B11);
  static const radius = BorderRadius.all(Radius.circular(8));
  static const pagePadding = 28.0;

  static ThemeData get theme => ThemeData(
    useMaterial3: true,
    brightness: Brightness.dark,
    scaffoldBackgroundColor: background,
    colorScheme: const ColorScheme.dark(
      primary: brightGold,
      onPrimary: background,
      surface: panel,
      onSurface: text,
      error: error,
      secondary: gold,
    ),
    textTheme: const TextTheme(
      bodyMedium: TextStyle(fontSize: 16, color: text, letterSpacing: 0),
      bodyLarge: TextStyle(fontSize: 18, color: text, letterSpacing: 0),
      titleLarge: TextStyle(
        fontSize: 30,
        fontWeight: FontWeight.bold,
        letterSpacing: 0,
      ),
      titleMedium: TextStyle(
        fontSize: 22,
        fontWeight: FontWeight.bold,
        letterSpacing: 0,
      ),
      labelLarge: TextStyle(fontSize: 16, letterSpacing: 0),
    ),
    dividerColor: divider,
    focusColor: gold.withValues(alpha: .22),
    iconButtonTheme: IconButtonThemeData(
      style: IconButton.styleFrom(
        minimumSize: const Size(52, 52),
        foregroundColor: text,
        shape: const RoundedRectangleBorder(borderRadius: radius),
      ),
    ),
    inputDecorationTheme: const InputDecorationTheme(
      border: OutlineInputBorder(borderRadius: radius),
      focusedBorder: OutlineInputBorder(
        borderRadius: radius,
        borderSide: BorderSide(color: brightGold, width: 2),
      ),
      contentPadding: EdgeInsets.symmetric(horizontal: 18, vertical: 20),
    ),
  );
}

abstract final class TvSpace {
  static const tiny = 4.0;
  static const tight = 6.0;
  static const compact = 8.0;
  static const small = 10.0;
  static const medium = 12.0;
  static const control = 14.0;
  static const regular = 16.0;
  static const roomy = 18.0;
  static const section = 20.0;
  static const content = 22.0;
  static const group = 24.0;
  static const cardHorizontal = 26.0;
  static const page = 28.0;
  static const gutter = 32.0;
}

abstract final class TvType {
  static const lineHeight = 1.2;
  static const minimum = 10.0;
  static const compactLogo = 11.0;
  static const metadata = 12.0;
  static const pairingMeta = 13.0;
  static const small = 14.0;
  static const caption = 15.0;
  static const body = 16.0;
  static const logo = 17.0;
  static const emphasized = 18.0;
  static const label = 20.0;
  static const subtitle = 22.0;
  static const minimumHeading = 24.0;
  static const compactHeading = 26.0;
  static const sectionHeading = 28.0;
  static const heading = 30.0;
  static const brand = 34.0;
  static const pageHeading = 38.0;
  static const singleLine = 1;
  static const titleLines = 2;
  static const descriptionLines = 3;
}

abstract final class TvLayout {
  static const hairline = 1.0;
  static const focusBorder = 2.0;
  static const qrSize = 300.0;
  static const qrMinimum = 120.0;
  static const qrHorizontalInsets = 108.0;
  static const pairedInsets = 48.0;
  static const statusIcon = 64.0;
  static const inlineIndicator = 20.0;
  static const statusProgressWidth = 360.0;
  static const scheduleWidthFraction = .88;
  static const scheduleMaxWidth = 936.0;
  static const narrowCardBreakpoint = 560.0;
  static const inlineMetricsBreakpoint = 860.0;
  static const compactLogo = 76.0;
  static const portraitLogo = 132.0;
  static const largeLogoBreakpoint = 100.0;
  static const compactCardBody = 142.0;
  static const portraitCardBody = 216.0;
  static const numberWidth = 62.0;
  static const numberHeight = 42.0;
  static const metricsWidth = 390.0;
  static const compactMetricsHeight = 58.0;
  static const portraitMetricsHeight = 88.0;
  static const updateProgressHeight = 16.0;
  static const scheduleCardLimit = 3;
  static const densePlanSections = 4;
  static const landscapeColumns = 2;
  static const portraitColumns = 1;
  static const focusScrollAlignment = .5;
  static const focusScrollDuration = Duration(milliseconds: 160);
}
