import 'ui_controller.dart';
import 'design/visual_tokens.dart';

List<CourseUi> visibleCourses(List<CourseUi> courses) => List.unmodifiable(
  courses
      .where((course) => course.id.trim().isNotEmpty)
      .take(TvLayout.scheduleCardLimit),
);

double? progressFraction(int completed, int total) =>
    total <= 0 ? null : boundedProgress(completed / total);

double? boundedProgress(double? value) =>
    value == null || !value.isFinite ? null : value.clamp(0.0, 1.0);

List<List<int>> planColumnIndices(int count, bool landscape) {
  final columns = List.generate(
    landscape ? TvLayout.landscapeColumns : TvLayout.portraitColumns,
    (_) => <int>[],
  );
  for (var index = 0; index < count; index++) {
    columns[index % columns.length].add(index);
  }
  return columns;
}

Map<String, UiText> validateConfiguration(ConnectionDraft draft) {
  final errors = <String, UiText>{};
  bool valid(String value, String scheme) {
    final uri = Uri.tryParse(value);
    return uri != null &&
        uri.scheme == scheme &&
        uri.host.isNotEmpty &&
        uri.userInfo.isEmpty &&
        !uri.hasFragment &&
        !RegExp(r'\s').hasMatch(value);
  }

  if (!valid(draft.httpsApiBase, 'https')) {
    errors['httpsApiBase'] = UiText.invalidHttps;
  }
  if (!valid(draft.wssBroker, 'wss')) {
    errors['wssBroker'] = UiText.invalidWss;
  }
  if (draft.credentialEdit == CredentialEdit.replace &&
      draft.password.isEmpty) {
    errors['password'] = UiText.passwordRequired;
  }
  return errors;
}
