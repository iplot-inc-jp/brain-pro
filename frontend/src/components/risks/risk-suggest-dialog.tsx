'use client';

import { useEffect, useRef, useState } from 'react';
import { Plus, Sparkles } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { KnownItems } from '@/components/known/known-items';
import { PickField } from '@/components/ui/pick-field';
import { listMeetingOccurrences, type MeetingOccurrence } from '@/lib/meeting-occurrences';
import { occurrenceOptions } from '@/lib/pick-options';
import { createRisk, suggestRisks, type RiskSuggestion, type RiskSuggestResult } from '@/lib/risks';
import { ownSuggestion, suggestionToInput } from '@/lib/risk-view';
import { RiskCandidate, planText } from './risk-candidate';
import { ActionButton, DialogActions, DialogError, DialogWaiting } from './risk-dialog-parts';
import { useChosen } from './use-chosen';

type Source = 'project' | 'meeting' | 'text';
const SOURCES: { value: Source; label: string }[] = [
  { value: 'project', label: 'プロジェクトの全記録' },
  { value: 'meeting', label: '登録した会議の記録' },
  { value: 'text', label: '議事録を貼り付け' },
];
const INPUT =
  'mt-1 w-full rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm font-normal text-gray-800 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';

type MeetingRef = Pick<MeetingOccurrence, 'id' | 'title' | 'heldAt'>;
/** 会議の名前と、日本時間の開催日。 */
const meetingName = ({ title, heldAt }: MeetingRef) =>
  heldAt
    ? `${title}（${new Date(heldAt).toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' })}）`
    : title;

/** 記録（すべて、または1つの会議）から AI でリスクの候補を出し、選んだものだけを登録する。 */
export function RiskSuggestDialog({
  projectId,
  meeting,
  nextOrder,
  personName,
  onRegistered,
  onRestored,
  onClose,
}: {
  projectId: string;
  /** 指定すると、その会議の記録だけを読む */
  meeting?: MeetingRef;
  nextOrder?: number;
  personName?: (id: string) => string | undefined;
  /** 1件でも登録できたら呼ぶ */
  onRegistered: (count: number) => void;
  /** 前に削除したリスクを復元したら呼ぶ */
  onRestored?: () => unknown;
  onClose: () => void;
}) {
  const [source, setSource] = useState<Source>(meeting ? 'meeting' : 'project');
  const [meetings, setMeetings] = useState<MeetingRef[] | null>(meeting ? [meeting] : null);
  const [meetingId, setMeetingId] = useState(meeting?.id ?? '');
  const [text, setText] = useState('');
  const [focus, setFocus] = useState('');
  const [own, setOwn] = useState('');
  const [result, setResult] = useState<(RiskSuggestResult & { meeting?: string }) | null>(null);
  const { items, chosen, saving, show, add, toggle, save } = useChosen<RiskSuggestion>();
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const choose = async (next: Source) => {
    setSource(next);
    if (next !== 'meeting' || meetings) return;
    try {
      const all = await listMeetingOccurrences(projectId);
      setMeetings(all.filter((m) => [m.minutes, m.decisions, m.nextActions, m.agenda].some((t) => t?.trim())));
    } catch (e) {
      setError(e instanceof Error ? e.message : '会議を読み込めませんでした。');
    }
  };
  const ready = source === 'project' || (source === 'meeting' ? !!meetingId : !!text.trim());

  const run = async () => {
    const controller = new AbortController();
    request.current = controller;
    setReading(true);
    setError(null);
    try {
      const next = await suggestRisks(
        projectId,
        {
          focus,
          ...(source === 'meeting' && { meetingOccurrenceId: meetingId }),
          ...(source === 'text' && { meetingText: text }),
        },
        controller.signal,
      );
      const from = source === 'meeting' && meetings?.find((m) => m.id === meetingId);
      setResult({
        ...next,
        meeting: from ? meetingName(from) : source === 'text' ? '貼り付けた議事録' : undefined,
      });
      show(next.suggestions);
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(e instanceof Error ? e.message : '抽出に失敗しました。');
    }
    setReading(false);
  };

  const addOwn = () => {
    if (!own.trim()) return;
    add(ownSuggestion(own.trim()));
    setOwn('');
  };
  const register = async () => {
    setError(null);
    const { done, failed } = await save((item, n) =>
      createRisk(projectId, suggestionToInput(item, nextOrder === undefined ? undefined : nextOrder + n, result?.meeting)),
    );
    if (done > 0) onRegistered(done);
    if (failed === 0) return onClose();
    setError(`${failed}件を登録できませんでした。再度お試しください。`);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle className="text-base">
            {meeting ? '会議の記録からリスクを抽出' : 'AIでリスクを抽出'}
          </DialogTitle>
          <DialogDescription>
            {meeting
              ? `「${meetingName(meeting)}」の議事録・決定事項・ネクストアクションから、未登録のリスクを根拠付きで抽出します。選択したものだけを登録します。`
              : '記録から、未登録のリスクを根拠付きで抽出します。選択したものだけを登録します。'}
          </DialogDescription>
        </DialogHeader>

        {reading ? (
          <DialogWaiting>
            記録を読み込んでいます。1〜2分かかることがあります。この画面を開いたままお待ちください。
          </DialogWaiting>
        ) : (
          <>
            {result && (
              <div>
                <p className="text-xs text-gray-500">
                  読み込んだ記録: {result.meeting ? `${result.meeting} ` : ''}
                  {result.sources.map((s) => `${s.label} ${s.count}件`).join('・')}
                </p>
                {items.length === 0 && (
                  <p className="mt-2 rounded-md bg-gray-50 p-4 text-sm text-gray-600">
                    現在の記録から、新しいリスクは見つかりませんでした。
                  </p>
                )}
                <ul className="mt-2 space-y-2">
                  {items.map((item, index) => (
                    <RiskCandidate
                      key={index}
                      title={item.event}
                      probability={item.probabilityScore}
                      impact={item.impactScore}
                      checked={chosen.has(item)}
                      disabled={saving}
                      onToggle={(on) => toggle(item, on)}
                      rows={[
                        ['理由', item.reason],
                        ['対応策', planText(item.strategy, item.responsePlan)],
                        ['担当案', item.ownerStakeholderId && personName?.(item.ownerStakeholderId)],
                        [
                          '根拠',
                          item.evidence.length > 0 && <ul key="evidence" className="space-y-0.5">
                            {item.evidence.map((e, i) => (
                              <li key={i} className="text-xs leading-5 text-gray-600">
                                <span className="mr-1.5 rounded bg-gray-100 px-1.5 py-0.5 text-gray-700">{e.label}</span>
                                {e.text}
                              </li>
                            ))}
                          </ul>,
                        ],
                      ]}
                    />
                  ))}
                </ul>
                <KnownItems projectId={projectId} items={result.known} onRestored={onRestored} className="mt-2" />
                <div className="mt-2 flex gap-2">
                  <input
                    value={own}
                    onChange={(e) => setOwn(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) addOwn();
                    }}
                    disabled={saving}
                    aria-label="リスクを手入力で追加"
                    placeholder="他のリスクを入力して追加"
                    className={INPUT}
                  />
                  <button
                    type="button"
                    onClick={addOwn}
                    disabled={saving || !own.trim()}
                    className="mt-1 inline-flex shrink-0 items-center gap-1 rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    <Plus className="h-4 w-4" />
                    追加
                  </button>
                </div>
              </div>
            )}

            {!meeting && (
              <fieldset disabled={saving} className="space-y-2">
                <legend className="text-xs font-medium text-gray-600">対象の記録</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {SOURCES.map(({ value, label }) => (
                    <label key={value} className="flex cursor-pointer items-center gap-1.5 text-sm text-gray-800">
                      <input
                        type="radio"
                        name="risk-source"
                        checked={source === value}
                        onChange={() => void choose(value)}
                        className="h-4 w-4"
                      />
                      {label}
                    </label>
                  ))}
                </div>
                {source === 'project' && (
                  <p className="text-xs leading-5 text-gray-500">
                    背景・目的、制約条件、GAP、要求定義、確認事項、決定の記録、タスク、ナレッジ、議事録などが対象です。
                  </p>
                )}
                {source === 'meeting' &&
                  (meetings?.length === 0 ? (
                    <p className="text-sm text-gray-600">
                      文章のある会議の記録が、まだありません。「実会議」の画面で議事録を登録するか、貼り付けてください。
                    </p>
                  ) : (
                    <label className="block text-xs font-medium text-gray-600">
                      会議
                      <PickField
                        label="会議"
                        options={occurrenceOptions(meetings ?? [])}
                        value={meetingId}
                        onChange={setMeetingId}
                        emptyLabel={meetings ? '選択してください' : '読込中'}
                        className="mt-1 font-normal"
                      />
                    </label>
                  ))}
                {source === 'text' && (
                  <label className="block text-xs font-medium text-gray-600">
                    議事録
                    <textarea
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      rows={7}
                      maxLength={300000}
                      placeholder="議事録や録音の文字起こしを貼り付けます。貼り付けた文章は保存されません。"
                      className={`${INPUT} resize-y`}
                    />
                  </label>
                )}
              </fieldset>
            )}

            <label className="block text-xs font-medium text-gray-600">
              特に確認してほしい点（任意）
              <textarea
                value={focus}
                onChange={(e) => setFocus(e.target.value)}
                rows={2}
                maxLength={1000}
                placeholder="例：基幹システムとの連携、年度末のスケジュール"
                className={`${INPUT} resize-y`}
              />
            </label>
          </>
        )}

        <DialogError>{error}</DialogError>
        <DialogActions>
          <ActionButton onClick={onClose} disabled={saving}>
            キャンセル
          </ActionButton>
          <ActionButton onClick={run} disabled={reading || saving || !ready} primary={items.length === 0}>
            <Sparkles className="h-4 w-4" />
            {result ? '再抽出' : '抽出'}
          </ActionButton>
          {items.length > 0 && (
            <ActionButton onClick={register} disabled={reading || saving || chosen.size === 0} busy={saving} primary>
              {chosen.size}件を登録
            </ActionButton>
          )}
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
