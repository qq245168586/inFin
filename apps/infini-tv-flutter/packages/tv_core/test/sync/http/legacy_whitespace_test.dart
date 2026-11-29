import 'package:test/test.dart';
import 'package:tv_core/src/sync/http/media_download_request_headers.dart';

void main() {
  test('G1_HEADERS_002_nbspIdentityRemainsPresentAndUntrimmed', () {
    expect(
      MediaDownloadRequestHeaders.create(
        '\u00a0',
        0,
        '\u00a0sum\u00a0',
        '\u00a0version\u00a0',
      ),
      {
        'X-Infini-Media-Intent': 'cache',
        'X-Infini-Device-Id': '\u00a0',
        'X-Infini-Media-Checksum': '\u00a0sum\u00a0',
        'X-Infini-App-Version': '\u00a0version\u00a0',
      },
    );
  });
  test('G1_HEADERS_003_nulIdentityEdgesAreTrimmedAndEmptyValuesOmitted', () {
    expect(
      MediaDownloadRequestHeaders.create(
        '\u0000 \tid\r\n\u0000',
        0,
        '\u0000',
        '\u0000version\u0000',
      ),
      {
        'X-Infini-Media-Intent': 'cache',
        'X-Infini-Device-Id': 'id',
        'X-Infini-App-Version': 'version',
      },
    );
    expect(
      MediaDownloadRequestHeaders.create(
        'i\u0000d',
        0,
        null,
        null,
      )['X-Infini-Device-Id'],
      'i\u0000d',
    );
  });
}
