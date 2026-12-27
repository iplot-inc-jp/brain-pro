import { describe, expect, it } from 'vitest';
import { hitLines, readTranscriptFile, transcriptLines } from './transcript';

describe('transcriptLines', () => {
  it('行の頭の時刻と話者を分ける。本文の中の時刻や「:」には触らない', () => {
    const text = '# 定例会\n\n## 00:10:00\n[00:01] はじめます\n[00:10:05] A: 次です\n佐藤 (1:05): 送ります\n時間は 10:30 に決めた。理由: 混むので';
    expect(transcriptLines(text)).toEqual([
      { heading: true, time: null, speaker: null, text: '定例会' },
      { heading: true, time: null, speaker: null, text: '00:10:00' },
      { heading: false, time: '00:01', speaker: null, text: 'はじめます' },
      { heading: false, time: '00:10:05', speaker: 'A', text: '次です' },
      { heading: false, time: '1:05', speaker: '佐藤', text: '送ります' },
      { heading: false, time: null, speaker: null, text: '時間は 10:30 に決めた。理由: 混むので' },
    ]);
  });
});

describe('hitLines', () => {
  it('言葉を含む行の番号を返す。全角・半角、大文字・小文字は区別しない', () => {
    const lines = transcriptLines('ＡＢＣ１２の話\n別の話\nabc12につなぐ');
    expect(hitLines(lines, 'ABC12')).toEqual([0, 2]);
    expect(hitLines(lines, ' ')).toEqual([]);
  });
});

describe('readTranscriptFile', () => {
  const file = (name: string, body: BlobPart) => new File([body], name);

  it('字幕のファイル（vtt・srt）は、時刻つきの文に直す', async () => {
    const vtt = 'WEBVTT\n\n1\n00:00:01.000 --> 00:00:04.000\n<v 佐藤>はじめます</v>\n\n00:01:02.500 --> 00:01:04.000\nはい\nどうぞ\n';
    expect(await readTranscriptFile(file('a.vtt', vtt))).toBe('[00:00:01] 佐藤: はじめます\n[00:01:02] はい どうぞ');
    const srt = '1\r\n00:00:01,000 --> 00:00:02,000\r\nこんにちは\r\n';
    expect(await readTranscriptFile(file('a.srt', srt))).toBe('[00:00:01] こんにちは');
  });

  it('文章のファイルは、そのまま読む。Shift_JIS も読める', async () => {
    expect(await readTranscriptFile(file('a.txt', '[00:01] 話'))).toBe('[00:01] 話');
    expect(await readTranscriptFile(file('b.txt', new Uint8Array([0x82, 0xa0])))).toBe('あ');
  });

  it('読めない種類は、理由を返す', async () => {
    await expect(readTranscriptFile(file('a.docx', 'x'))).rejects.toThrow('txt・md・vtt・srt');
  });
});
