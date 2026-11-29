# Application integration, 2026-11-19

User requests completion of the independent Flutter TV application, a commit, and Android device testing. This extends the prior foundation task; production services and the original Android project remain untouched.

## Ownership

- `packages/tv_runtime`: application session/binding/sync/clock state and injected ports.
- `packages/tv_playback`: actual course codec, compiled playback plan, pure evaluator.
- `packages/tv_infrastructure`: concrete HTTP/MQTT/cache/storage/diagnostics.
- `pigeons`, `lib/platform`, Android app source: typed bridge and native whole-page playback/system execution.
- `lib/features`, `lib/presentation`: Flutter screens, presentation contracts and localization.
- Coordinator: central declarations, dependency/build configuration, composition root, gates and acceptance.

No worker edits another owner's implementation. Native performs no course-loop/session decisions or independent HTTP/MQTT. Shared runtime survives playback host navigation.

## Verification evidence

- Gate expansion Red: `node --test tests/tooling/verification.test.mjs` on 2026-11-19: 5 passed, 1 expected failure because new packages/native tests were absent from full gate.
- Android attached: DEVICE-REDACTED, Sony G8142, Android 9, 1080x1920. Functional testing permitted. This device cannot certify target-board 6/8/10-stream performance.
- UI/bridge smoke passed 5/5; real controller/runtime/compiler/Pigeon lifecycle smoke passed 1/1. See `../IMPLEMENTATION_STATUS.md` for evidence and scope.

## Safety

Independent ID `com.infini.tv.flutter`; do not overwrite native reference, use its storage, or install packages from the old update feed. Configuration is injected without committed credentials. Tests started with isolated fixtures; the user subsequently authorized the confirmed test venue's live binding and obsolete offline-device cleanup. Other venues, production code and course data remain out of scope.
