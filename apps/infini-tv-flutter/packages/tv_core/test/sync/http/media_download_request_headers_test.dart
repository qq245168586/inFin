import 'package:test/test.dart';
import 'package:tv_core/src/sync/http/media_download_request_headers.dart';

void main() {
  test('LEG-MEDIAHEADERS-001 create_includesStableTvMediaIdentity', () {
    final headers = MediaDownloadRequestHeaders.create(
      'TV-ABC123',
      3,
      'checksum-1',
      '1.0.69',
    );
    expect(headers['X-Infini-Media-Intent'], 'cache');
    expect(headers['X-Infini-Device-Id'], 'TV-ABC123');
    expect(headers['X-Infini-Screen-Number'], '3');
    expect(headers['X-Infini-Media-Checksum'], 'checksum-1');
    expect(headers['X-Infini-App-Version'], '1.0.69');
  });
  test('LEG-MEDIAHEADERS-002 create_omitsUnknownOptionalIdentity', () {
    final headers = MediaDownloadRequestHeaders.create('', 0, '', '1.0.69');
    expect(headers['X-Infini-Media-Intent'], 'cache');
    expect(headers.containsKey('X-Infini-Device-Id'), isFalse);
    expect(headers.containsKey('X-Infini-Screen-Number'), isFalse);
    expect(headers.containsKey('X-Infini-Media-Checksum'), isFalse);
  });
  test('G1_HEADERS_001_nullIdentityOmittedAndSuppliedIdentityTrimmed', () {
    expect(MediaDownloadRequestHeaders.create(null, -1, null, null).length, 1);
    final headers = MediaDownloadRequestHeaders.create(
      ' id ',
      5,
      ' sum ',
      ' version ',
    );
    expect(headers['X-Infini-Device-Id'], 'id');
    expect(headers['X-Infini-Media-Checksum'], 'sum');
    expect(headers['X-Infini-App-Version'], 'version');
    expect(headers['X-Infini-Screen-Number'], '5');
    expect(headers['X-Infini-Media-Intent'], 'cache');
  });
}
