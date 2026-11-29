import 'package:tv_contracts/tv_contracts.dart';

abstract final class ScreenMediaResourcePolicy {
  static MediaPolicy forScreen(int screenNumber) =>
      ScreenMapping.metadataOnly.contains(screenNumber)
          ? MediaPolicy.valueMetadataOnly
          : MediaPolicy.valueCacheRequired;
}
