/// Shared TV rules. Platform hosts execute capabilities; they do not duplicate
/// these business decisions. Runtime/session authority is a later layer.
library;

export 'package:tv_contracts/tv_contracts.dart';
export 'src/common/text_normalization.dart';
export 'src/course/model/course_script.dart';
export 'src/course/model/tv_schedule_item.dart';
export 'src/course/screen/effective_pod_screen.dart';
export 'src/http/policy/connection_fallback_policy.dart';
export 'src/playback/format/time_display_formatter.dart';
export 'src/playback/layout/training_layout_calculator.dart';
export 'src/presentation/tv_intent.dart';
export 'src/presentation/tv_reducer.dart';
export 'src/presentation/tv_view_state.dart';
export 'src/sync/http/media_download_request_headers.dart';
export 'src/sync/policy/local_video_playback_policy.dart';
export 'src/sync/policy/media_download_retry_policy.dart';
export 'src/sync/policy/screen_media_resource_policy.dart';
export 'src/timeline/model/playback_step.dart';
export 'src/timeline/switch_pod_sequence.dart';
export 'src/timeline/timeline_planner.dart';
export 'src/timeline/training_progress_calculator.dart';
