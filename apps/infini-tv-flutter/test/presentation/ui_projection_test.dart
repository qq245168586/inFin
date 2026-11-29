import 'package:flutter_test/flutter_test.dart';
import 'package:infini_tv_flutter/presentation/ui_controller.dart';
import 'package:infini_tv_flutter/presentation/ui_projection.dart';

void main() {
  test('UI-SCHEDULE-001 filters blank IDs then keeps first three in order', () {
    final courses = [
      for (final id in ['', 'a', ' ', 'b', 'c', 'd']) CourseUi(id: id),
    ];
    expect(visibleCourses(courses).map((item) => item.id), ['a', 'b', 'c']);
    expect(courses.length, 6);
  });
  test('UI-SYNC-001 unknown totals stay indeterminate; counts clamp', () {
    expect(progressFraction(4, 0), isNull);
    expect(progressFraction(4, -1), isNull);
    expect(progressFraction(-1, 10), 0);
    expect(progressFraction(3, 4), .75);
    expect(progressFraction(20, 10), 1);
  });
  test('UI-UPDATE-001 progress rejects nonfinite and clamps', () {
    expect(boundedProgress(double.nan), isNull);
    expect(boundedProgress(double.infinity), isNull);
    expect(boundedProgress(null), isNull);
    expect(boundedProgress(-2), 0);
    expect(boundedProgress(2), 1);
  });
  test('UI-PLAN-001 landscape alternates section indices', () {
    expect(planColumnIndices(5, true), [
      [0, 2, 4],
      [1, 3],
    ]);
    expect(planColumnIndices(3, false), [
      [0, 1, 2],
    ]);
    expect(planColumnIndices(0, true), [<int>[], <int>[]]);
  });
  test('UI-CONFIG-001 no insecure defaults or embedded credentials', () {
    const invalid = ConnectionDraft(
      httpsApiBase: 'http://example.invalid/api',
      wssBroker: 'wss://name:secret@example.invalid/mqtt',
    );
    expect(validateConfiguration(invalid), {
      'httpsApiBase': UiText.invalidHttps,
      'wssBroker': UiText.invalidWss,
    });
    expect(
      validateConfiguration(
        const ConnectionDraft(
          httpsApiBase: '',
          wssBroker: 'wss://example.invalid/mqtt#fragment',
        ),
      ),
      hasLength(2),
    );
  });
  test('UI-CONFIG-002 paths preserved and credentials explicit', () {
    const valid = ConnectionDraft(
      httpsApiBase: 'https://example.invalid/api/v1/',
      wssBroker: 'wss://example.invalid:443/mqtt',
      credentialEdit: CredentialEdit.replace,
    );
    expect(validateConfiguration(valid), {'password': UiText.passwordRequired});
    expect(
      validateConfiguration(
        const ConnectionDraft(
          httpsApiBase: 'https://example.invalid/api/v1/',
          wssBroker: 'wss://example.invalid/mqtt',
        ),
      ),
      isEmpty,
    );
    expect(valid.httpsApiBase, 'https://example.invalid/api/v1/');
  });
}
