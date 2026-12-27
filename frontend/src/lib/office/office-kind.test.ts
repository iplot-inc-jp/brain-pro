import { describe, expect, it } from 'vitest';
import { isOldOffice, officeKind } from './office-kind';

const OOXML = 'application/vnd.openxmlformats-officedocument.';

describe('officeKind', () => {
  it.each([
    ['定例.pptx', '', 'slides'],
    ['定例.PPTX', 'application/octet-stream', 'slides'],
    ['要件.docx', '', 'document'],
    ['表.xlsx', '', 'sheet'],
    ['マクロ.xlsm', '', 'sheet'],
    ['一覧.csv', 'text/csv', 'sheet'],
    ['拡張子なし', `${OOXML}presentationml.presentation`, 'slides'],
    ['拡張子なし', `${OOXML}wordprocessingml.document`, 'document'],
    ['拡張子なし', `${OOXML}spreadsheetml.sheet`, 'sheet'],
    ['提案.pdf', 'application/pdf', null],
    ['古い.ppt', 'application/vnd.ms-powerpoint', null],
  ])('%s（%s）は %s', (name, mime, kind) => {
    expect(officeKind(name, mime)).toBe(kind);
  });

  it('古い形式は、新しい形式で保存し直してもらう', () => {
    expect(['a.doc', 'a.ppt', 'a.XLS'].map(isOldOffice)).toEqual([true, true, true]);
    expect(['a.docx', 'a.pdf', 'doc'].map(isOldOffice)).toEqual([false, false, false]);
  });
});
