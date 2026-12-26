import { googleFileKind, parseGoogleFileUrl } from './google-file-url';

const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';

describe('parseGoogleFileUrl', () => {
  it.each([
    [`https://docs.google.com/document/d/${ID}/edit?tab=t.0`, 'file'],
    [`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0`, 'file'],
    [`https://docs.google.com/presentation/d/${ID}/edit`, 'file'],
    [`https://docs.google.com/a/example.com/document/d/${ID}/edit`, 'file'],
    [`https://docs.google.com/document/u/1/d/${ID}/edit`, 'file'],
    [`https://drive.google.com/file/d/${ID}/view?usp=sharing`, 'file'],
    [`https://drive.google.com/drive/folders/${ID}?usp=drive_link`, 'folder'],
    [`https://drive.google.com/drive/u/0/folders/${ID}`, 'folder'],
    [`https://drive.google.com/folderview?id=${ID}`, 'folder'],
    [`https://drive.google.com/open?id=${ID}`, 'unknown'],
    [`  https://drive.google.com/open?usp=x&id=${ID}  `, 'unknown'],
  ])('%s → %s', (url, type) => {
    expect(parseGoogleFileUrl(url)).toEqual({ id: ID, type });
  });

  it.each([
    '',
    'ただの文字',
    ID,
    `https://example.com/document/d/${ID}/edit`,
    `https://docs.google.com.example.com/document/d/${ID}/edit`,
    `https://example.com/?u=https://docs.google.com/document/d/${ID}/edit`,
    `ftp://drive.google.com/file/d/${ID}/view`,
    'https://drive.google.com/drive/my-drive',
    'https://drive.google.com/drive/folders/root',
    // 「ウェブに公開」のアドレスには、ファイルの ID が入っていない
    'https://docs.google.com/document/d/e/2PACX-1vQabcdefghijklmnop/pub',
  ])('%j は読み取れない', (url) => {
    expect(parseGoogleFileUrl(url)).toBeNull();
  });
});

describe('googleFileKind', () => {
  it.each([
    ['application/vnd.google-apps.document', 'document'],
    ['application/vnd.google-apps.spreadsheet', 'spreadsheet'],
    ['application/vnd.google-apps.presentation', 'presentation'],
    ['application/vnd.google-apps.folder', 'folder'],
    ['application/pdf', 'file'],
    ['', 'file'],
  ])('%s → %s', (mime, kind) => expect(googleFileKind(mime)).toBe(kind));
});
