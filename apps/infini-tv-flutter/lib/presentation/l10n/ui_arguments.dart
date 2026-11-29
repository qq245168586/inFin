/// Display-template placeholders, not API/protocol field declarations.
abstract final class UiArguments {
  static const number = 'number';
  static const version = 'version';
  static const title = 'title';
  static const size = 'size';
  static const updated = 'updated';
  static const completed = 'completed';
  static const total = 'total';
  static const percent = 'percent';
}

abstract final class UiFormats {
  static const percentScale = 100;
  static const bytesPerMebibyte = 1048576;
  static const sizeDecimalPlaces = 1;
}
