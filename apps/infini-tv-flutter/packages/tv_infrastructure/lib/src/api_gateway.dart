import 'dart:convert';
import 'dart:async';
import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'package:tv_contracts/tv_contracts.dart';

enum ApiFailureKind {
  authentication,
  http,
  timeout,
  network,
  invalidResponse,
  cancelled,
  insecureUri,
  redirect,
}

class ApiFailure implements Exception {
  const ApiFailure(this.kind, {this.status});
  final ApiFailureKind kind;
  final int? status;
  @override
  String toString() => 'ApiFailure(${kind.name}, status: $status)';
}

class HttpPolicy {
  HttpPolicy({
    required this.connectTimeout,
    required this.sendTimeout,
    required this.receiveTimeout,
    required this.maxGetAttempts,
    required this.retryDelay,
  }) {
    if (connectTimeout <= Duration.zero ||
        sendTimeout <= Duration.zero ||
        receiveTimeout <= Duration.zero ||
        retryDelay < Duration.zero ||
        maxGetAttempts < 1) {
      throw ArgumentError('Invalid HTTP policy');
    }
  }
  final Duration connectTimeout, sendTimeout, receiveTimeout, retryDelay;
  final int maxGetAttempts;
  factory HttpPolicy.defaults() => HttpPolicy(
    connectTimeout: const Duration(
      milliseconds: TransportPolicy.connectTimeoutMs,
    ),
    sendTimeout: const Duration(milliseconds: TransportPolicy.sendTimeoutMs),
    receiveTimeout: const Duration(
      milliseconds: TransportPolicy.receiveTimeoutMs,
    ),
    maxGetAttempts: TransportPolicy.getMaxAttempts,
    retryDelay: const Duration(milliseconds: TransportPolicy.getRetryDelayMs),
  );
}

class ApiIdentity {
  const ApiIdentity({
    required this.appVersion,
    this.deviceId = '',
    this.screenNumber = 0,
    this.namespace = '',
    this.pairToken = '',
    this.authorization,
  });
  final String appVersion, deviceId, namespace, pairToken;
  final int screenNumber;
  final String? authorization;
  // The legacy client header now selects browser-cookie authentication on the
  // server. TV identifies itself through device/pair headers, not browser scope.
  Map<String, String> toHeaders() => {
    ApiHeaders.appVersion: appVersion,
    if (deviceId.isNotEmpty) ApiHeaders.deviceId: deviceId,
    if (screenNumber > 0) ApiHeaders.screenNumber: '$screenNumber',
    if (namespace.isNotEmpty) ApiHeaders.namespace: namespace,
    if (pairToken.isNotEmpty) ApiHeaders.pairToken: pairToken,
    if (authorization != null) 'Authorization': authorization!,
  };
}

class ApiGateway {
  ApiGateway({
    required this.baseUri,
    required this.headers,
    required this.policy,
    this.fallbackBaseUri,
    HttpClientAdapter? adapter,
    this.testOnlyAllowLoopbackHttp = false,
    this.onFailure,
    Future<void> Function(Duration)? delay,
  }) : _delay = delay ?? Future<void>.delayed {
    _validateUri(baseUri);
    if (baseUri.hasQuery) {
      throw const ApiFailure(ApiFailureKind.insecureUri);
    }
    final fallback = fallbackBaseUri;
    if (fallback != null) {
      _validateUri(fallback);
      if (fallback.hasQuery) {
        throw const ApiFailure(ApiFailureKind.insecureUri);
      }
    }
    _dio = Dio(
      BaseOptions(
        connectTimeout: policy.connectTimeout,
        sendTimeout: policy.sendTimeout,
        receiveTimeout: policy.receiveTimeout,
        followRedirects: false,
        validateStatus: (_) => true,
      ),
    );
    if (adapter != null) {
      _dio.httpClientAdapter = adapter;
    }
  }
  final Uri baseUri;
  final Uri? fallbackBaseUri;
  final ApiIdentity Function() headers;
  final HttpPolicy policy;
  final bool testOnlyAllowLoopbackHttp;
  late final Dio _dio;
  final Future<void> Function(Duration) _delay;

  /// Receives only a safe category/status and GET, POST, or MEDIA operation code.
  /// Never receives request URIs, headers, bodies, or underlying exceptions.
  final FutureOr<void> Function(ApiFailure failure, String operationCode)?
  onFailure;
  bool _reporting = false;
  int _primarySecureFailures = 0;
  void _validateUri(Uri uri) {
    final loopback =
        testOnlyAllowLoopbackHttp &&
        uri.scheme == 'http' &&
        (uri.host == '127.0.0.1' || uri.host == '::1');
    if ((!loopback && uri.scheme != 'https') ||
        uri.host.isEmpty ||
        uri.userInfo.isNotEmpty ||
        uri.hasFragment) {
      throw const ApiFailure(ApiFailureKind.insecureUri);
    }
  }

  Uri resolve(String path, {Map<String, dynamic>? query}) {
    final relative = Uri.tryParse(path);
    if (relative == null ||
        relative.hasScheme ||
        relative.hasAuthority ||
        relative.hasQuery ||
        relative.hasFragment ||
        path.contains('\\')) {
      throw const ApiFailure(ApiFailureKind.insecureUri);
    }
    final segments = <String>[];
    for (final part in path.split('/').where((s) => s.isNotEmpty)) {
      String decoded;
      try {
        decoded = Uri.decodeComponent(part);
      } on FormatException {
        throw const ApiFailure(ApiFailureKind.insecureUri);
      }
      if (decoded == '.' ||
          decoded == '..' ||
          decoded.contains('/') ||
          decoded.contains('\\') ||
          decoded.contains('%')) {
        throw const ApiFailure(ApiFailureKind.insecureUri);
      }
      segments.add(decoded);
    }
    return baseUri.replace(
      pathSegments: [
        ...baseUri.pathSegments.where((s) => s.isNotEmpty),
        ...segments,
      ],
      queryParameters: query,
    );
  }

  Future<Map<String, Object?>> getJson(
    String path, {
    Map<String, dynamic>? query,
  }) => _json(resolve(path, query: query), 'GET');
  Future<Map<String, Object?>> postJson(
    String path,
    Map<String, Object?> body,
  ) => _json(resolve(path), 'POST', data: jsonEncode(body));
  Future<Map<String, Object?>> postNdjson(
    String path,
    Uint8List bytes, {
    Map<String, String> headers = const {},
  }) => _json(
    resolve(path),
    'POST',
    data: bytes,
    extraHeaders: headers,
    contentType: 'application/x-ndjson',
  );

  Future<Map<String, Object?>> _json(
    Uri uri,
    String method, {
    Object? data,
    Map<String, String> extraHeaders = const {},
    String contentType = 'application/json',
  }) async {
    final fallback = method == 'GET' ? _fallbackFor(uri) : null;
    var target = uri;
    for (var attempt = 1; ; attempt++) {
      try {
        final response = await _dio.requestUri<String>(
          target,
          data: data,
          options: Options(
            method: method,
            responseType: ResponseType.plain,
            contentType: contentType,
            headers: {...headers().toHeaders(), ...extraHeaders},
          ),
        );
        _checkStatus(response.statusCode);
        final decoded = jsonDecode(response.data ?? '');
        if (decoded is! Map<String, dynamic>) {
          throw const FormatException();
        }
        if (method == 'GET' && target == uri) {
          _primarySecureFailures = 0;
        }
        return Map<String, Object?>.from(decoded);
      } on FormatException {
        const failure = ApiFailure(ApiFailureKind.invalidResponse);
        if (uri.path != resolve(DiagnosticsApi.path).path) {
          await _report(failure, method);
        }
        throw failure;
      } catch (error) {
        final failure = _failure(error);
        final secureFailure = _secureFailure(failure);
        if (method == 'GET' && target == uri && secureFailure) {
          _recordPrimaryFailure();
        }
        if (method != 'GET' ||
            attempt >= policy.maxGetAttempts ||
            !(_retryable(failure) || (fallback != null && secureFailure))) {
          if (uri.path != resolve(DiagnosticsApi.path).path) {
            await _report(failure, method);
          }
          throw failure;
        }
        if (target == uri &&
            fallback != null &&
            secureFailure &&
            _primarySecureFailures >= SecureFallback.failureThreshold) {
          target = fallback;
        }
        await _delay(policy.retryDelay);
      }
    }
  }

  Stream<List<int>> media(Uri uri, String? checksum) async* {
    _validateUri(uri);
    final fallback = _fallbackFor(uri);
    var target = uri;
    var emittedBytes = false;
    while (true) {
      final trusted =
          target.origin == baseUri.origin ||
          target.origin == fallbackBaseUri?.origin;
      try {
        final response = await _dio.getUri<ResponseBody>(
          target,
          options: Options(
            responseType: ResponseType.stream,
            receiveTimeout: const Duration(
              milliseconds: TransportPolicy.downloadTimeoutMs,
            ),
            headers: {
              if (trusted) ...headers().toHeaders(),
              ApiHeaders.mediaIntent: HttpValues.mediaIntent,
              if (checksum != null) ApiHeaders.mediaChecksum: checksum,
            },
          ),
        );
        try {
          _checkStatus(response.statusCode);
        } catch (_) {
          await response.data?.stream.listen(null).cancel();
          rethrow;
        }
        final body = response.data;
        if (body == null) {
          throw const ApiFailure(ApiFailureKind.invalidResponse);
        }
        await for (final chunk in body.stream) {
          if (chunk.isNotEmpty) {
            emittedBytes = true;
          }
          yield chunk;
        }
        if (target == uri && _withinPrimaryPrefix(uri)) {
          _primarySecureFailures = 0;
        }
        return;
      } catch (error) {
        final failure = _failure(error);
        final secureFailure = _secureFailure(failure);
        if (target == uri && _withinPrimaryPrefix(uri) && secureFailure) {
          _recordPrimaryFailure();
        }
        // Once a byte reaches the caller, its staging file must be discarded by
        // the cache before any retry. Never splice two origins into one stream.
        if (!emittedBytes &&
            target == uri &&
            fallback != null &&
            secureFailure &&
            _primarySecureFailures >= SecureFallback.failureThreshold) {
          target = fallback;
          await _delay(policy.retryDelay);
          continue;
        }
        await _report(failure, 'MEDIA');
        throw failure;
      }
    }
  }

  bool _withinPrimaryPrefix(Uri uri) {
    if (uri.origin != baseUri.origin) {
      return false;
    }
    final prefix =
        baseUri.pathSegments.where((part) => part.isNotEmpty).toList();
    final segments = uri.pathSegments;
    if (segments.length < prefix.length) {
      return false;
    }
    for (var index = 0; index < prefix.length; index++) {
      if (segments[index] != prefix[index]) {
        return false;
      }
    }
    return true;
  }

  Uri? _fallbackFor(Uri uri) {
    final fallback = fallbackBaseUri;
    if (fallback == null || !_withinPrimaryPrefix(uri)) {
      return null;
    }
    final prefixLength =
        baseUri.pathSegments.where((part) => part.isNotEmpty).length;
    final suffix = uri.pathSegments.skip(prefixLength).toList();
    if (suffix.any(
      (part) =>
          part == '.' ||
          part == '..' ||
          part.contains('/') ||
          part.contains('\\') ||
          part.contains('%'),
    )) {
      return null;
    }
    final candidate = fallback.replace(
      pathSegments: [
        ...fallback.pathSegments.where((part) => part.isNotEmpty),
        ...suffix,
      ],
      query: uri.hasQuery ? uri.query : null,
    );
    return candidate == uri ? null : candidate;
  }

  void _recordPrimaryFailure() {
    if (_primarySecureFailures < SecureFallback.failureThreshold) {
      _primarySecureFailures++;
    }
  }

  static bool _secureFailure(ApiFailure failure) =>
      failure.kind == ApiFailureKind.network ||
      failure.kind == ApiFailureKind.timeout ||
      failure.kind == ApiFailureKind.insecureUri;

  static void _checkStatus(int? status) {
    if (status == 401 || status == 403) {
      throw ApiFailure(ApiFailureKind.authentication, status: status);
    }
    if (status != null && status >= 300 && status < 400) {
      throw ApiFailure(ApiFailureKind.redirect, status: status);
    }
    if (status == null || status < 200 || status >= 300) {
      throw ApiFailure(ApiFailureKind.http, status: status);
    }
  }

  static bool _retryable(ApiFailure e) =>
      e.kind == ApiFailureKind.network ||
      e.kind == ApiFailureKind.timeout ||
      (e.kind == ApiFailureKind.http &&
          MediaRetryPolicy.retryableStatuses.contains(e.status));
  Future<void> _report(ApiFailure failure, String operationCode) async {
    if (_reporting || onFailure == null) {
      return;
    }
    _reporting = true;
    try {
      await onFailure!(failure, operationCode);
    } catch (_) {
      // Diagnostics must never replace the original request outcome.
    } finally {
      _reporting = false;
    }
  }

  static ApiFailure _failure(Object error) {
    if (error is ApiFailure) {
      return error;
    }
    if (error is DioException) {
      return ApiFailure(switch (error.type) {
        DioExceptionType.connectionTimeout ||
        DioExceptionType.sendTimeout ||
        DioExceptionType.receiveTimeout => ApiFailureKind.timeout,
        DioExceptionType.cancel => ApiFailureKind.cancelled,
        DioExceptionType.badCertificate => ApiFailureKind.insecureUri,
        _ => ApiFailureKind.network,
      });
    }
    return const ApiFailure(ApiFailureKind.network);
  }

  void close() => _dio.close(force: true);
}
