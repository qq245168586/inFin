# UI adapter contract

Entry: `lib/presentation/infini_tv_app.dart`: `InfiniTvApp(controller: adapter)`.
Contract: `lib/presentation/ui_controller.dart` (available before page implementation).

- Implement `UiController`; expose a stable `ValueListenable<UiState>` and publish fresh immutable snapshots. App does not dispose the injected controller.
- All abstract actions return `Future<void>`. Runtime publishes loading, success and localized error snapshots; unexpected rejected futures receive a generic localized UI error. Actions must enforce authorization and serialize/deduplicate IO themselves.
- `previewCourse(id)` opens native preview, not formal playback. Playback/finish pages are wholly native. `UiSurface.nativePlayback` is an intentionally dark Flutter underlay while the native host is visible.
- Runtime chooses base `surface`; settings navigation is UI-local. `requestBack()` owns exit/native semantics, never translates Back into terminate implicitly. `closeCoursePlan()` handles plan dismissal. Updates take input priority; Back only dismisses when `canDismiss` is true.
- `PairingUi.qrPayload` is opaque runtime data. Parent adds `qr_flutter: 4.1.0`. No mock pairing data or network clients in presentation.
- Course image bytes are supplied by runtime after resolution/cache. Only first three courses with nonblank IDs render. Metrics are display values, not recomputed business rules.
- `UpdateUi` capability booleans are authoritative. UI cannot enable unauthorized install. Runtime must keep production/automatic updates disabled and isolate feeds.
- `saveConfiguration(ConnectionDraft)` receives HTTPS API base, WSS broker, optional MQTT username/password and explicit credential edit mode. Empty defaults; preserve URL path prefixes. UI checks scheme/host and rejects user-info/fragments. Runtime validates, securely persists and applies configuration. Snapshot never contains a password. Preserve means retain stored password; clear removes stored MQTT credentials; replace supplies the new password/username.
- `UiState.language` chooses zh/en/ru resources. Settings calls `setLanguage(UiLanguage)`; adapter persists and publishes the new language. Adapter supplies server content unchanged. UI-owned errors use `UiMessage(UiText..., arguments)`; keys are `UiArguments` resource constants. Never expose secrets through message arguments.
- Dependencies supplied by parent: `qr_flutter: 4.1.0` and `flutter_localizations` from the Flutter SDK. No dependency files were edited by the UI worker.
- For unconfigured startup publish `PairingPhase.error` with `UiMessage(UiText.connectionSettings)` or `UiText.invalidHttps`; the settings gear stays reachable. The UI does not invent configuration or infer network availability from an empty URL.
- Sony G8142 Android 9, 1080x1920 is reported connected by coordinator. No device execution or screenshot evidence is claimed by this worker.

Owned files only: `lib/features/**`, `lib/presentation/**`, `test/presentation/**`, `docs/flutter-implementation/**`. Root dependencies/composition/contracts/native code belong to other workers.
