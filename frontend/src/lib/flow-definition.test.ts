import { describe, expect, it } from 'vitest';
import { extraSteps, extraText, type FlowStep } from './flow-definition';

describe('extraText', () => {
  it('図やマスタから出ている名前を除き、手で書いた分だけを残す', () => {
    expect(extraText('要求、商談記録、日報', ['商談記録', '日報'])).toBe('要求');
    expect(extraText('新SFA、生成AIサービス', ['新 SFA'])).toBe('生成AIサービス');
    expect(extraText('日報、商談記録', ['商談記録', '日報'])).toBe('');
  });
  it('重ならない文は、区切りも含めてそのまま残す', () => {
    expect(extraText('急ぎのときは電話、口頭でもよい', ['日報'])).toBe('急ぎのときは電話、口頭でもよい');
    expect(extraText(null, ['日報'])).toBe('');
  });
});

describe('extraSteps', () => {
  const step = (label: string, role: string) => ({ label, role: { id: role, name: role, type: 'HUMAN' } }) as FlowStep;
  it('以前に図から写した手順は、図の工程と同じなので出さない', () => {
    expect(extraSteps(['【営業】録音する', '日報にする', '上長へ電話する', ''], [step('録音する', '営業'), step('日報にする', '生成AI')])).toEqual(['上長へ電話する']);
  });
});
