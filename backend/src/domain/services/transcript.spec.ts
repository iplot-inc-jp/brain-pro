import { spokenText } from './transcript';

describe('spokenText', () => {
  it('時刻だけの見出しと、行の頭の時刻、名前ではない話者の印を落とす', () => {
    expect(spokenText('# 定例会\n## 00:10:00\n[00:01] はじめます\n[00:10:05] A: 次です\n\n話者 2: はい')).toBe('# 定例会\nはじめます\n次です\nはい');
  });

  it('話者の名前は、だれの宿題かが分かるように残す', () => {
    expect(spokenText('佐藤 (1:05): 私が送ります\n[02:00] 田中: 了解です')).toBe('佐藤: 私が送ります\n田中: 了解です');
  });

  it('時刻のない普通の文は、そのまま', () => {
    expect(spokenText('見積は 10:30 に出す。')).toBe('見積は 10:30 に出す。');
    expect(spokenText(null)).toBe('');
  });
});
