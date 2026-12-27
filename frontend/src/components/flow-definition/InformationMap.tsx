'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import * as Popover from '@radix-ui/react-popover';
import { AlertCircle, Check, Loader2, X } from 'lucide-react';
import { useReadOnly } from '@/components/read-only-context';
import { PickButton, PickField } from '@/components/ui/pick-field';
import { ResizableTable } from '@/components/ui/resizable-table';
import { useWholeSave } from '@/hooks/use-whole-save';
import {
  addLine, addRole, cruoaApi, linkLine, MANUAL_TAGS, mergeMap, removeColumn, removeLine, TAG_LABEL, toggleTag,
  type FlowMap, type ManualMap, type MapColumn, type MapLine, type MapTag,
} from '@/lib/cruoa';
import type { InformationType } from '@/lib/dfd';
import type { FlowInformation } from '@/lib/flow-definition';
import { informationTypeOptions, roleOptions } from '@/lib/pick-options';
import { cn } from '@/lib/utils';
import { InformationFilesDialog, InformationIcon, InformationName } from './information';

const TAG_COLOR: Record<MapTag, string> = {
  C: 'bg-blue-100 text-blue-800 border-blue-300',
  R: 'bg-gray-100 text-gray-800 border-gray-300',
  U: 'bg-amber-100 text-amber-900 border-amber-300',
  D: 'bg-red-100 text-red-800 border-red-300',
  O: 'bg-violet-100 text-violet-800 border-violet-300',
  A: 'bg-emerald-100 text-emerald-800 border-emerald-300',
};
const TH = 'px-3 py-2 text-left text-xs font-medium text-gray-600';

/**
 * 情報の地図。どの情報を、だれが作り、使い、直すか。
 * 行・担当・印は、フロー図と CRUD 表から出す。手で足すのは、図から分からないこと（承認・出力など）だけ。
 */
export function InformationMap({
  flowId, projectId, version, informationTypes, roles, onCreateInformationType,
}: {
  flowId: string;
  projectId: string;
  /** 操作を戻すたびに変わる値。変わったら読み直す */
  version: number;
  informationTypes: InformationType[];
  roles: readonly { id: string; name: string; type?: string | null; color?: string | null }[];
  onCreateInformationType: (name: string) => Promise<InformationType | null>;
}) {
  const { canEdit } = useReadOnly();
  const [flow, setFlow] = useState<FlowMap | null>(null);
  const [manual, setManual] = useState<ManualMap>({ cols: [], rows: [], cells: [] });
  const [failed, setFailed] = useState(false);
  const [opened, setOpened] = useState<FlowInformation | null>(null);
  const { status, changed, retry } = useWholeSave(() => cruoaApi.save(flowId, manual));

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const { fromFlow, ...saved } = await cruoaApi.get(flowId);
      setFlow(fromFlow);
      setManual(saved);
    } catch {
      setFailed(true);
    }
  }, [flowId]);
  useEffect(() => void load(), [load, version]);

  const map = useMemo(() => flow && mergeMap(flow, manual, { types: informationTypes, roles }), [flow, manual, informationTypes, roles]);

  // 読めないまま保存すると、手で足した分を空で上書きしてしまう。だから何も触れないようにする
  if (failed) {
    return (
      <div role="alert" className="flex flex-col items-center gap-3 rounded-lg border border-red-200 bg-red-50 py-10 text-sm text-red-700">
        情報の地図を読み込めませんでした。
        <button type="button" onClick={() => void load()} className="font-medium underline">もう一度読み込む</button>
      </div>
    );
  }
  if (!map) return <Loader2 className="mx-auto my-16 h-6 w-6 animate-spin text-blue-600" aria-label="読み込み中" />;

  const edit = (next: ManualMap) => {
    setManual(next);
    changed();
  };
  const { columns, lines } = map;
  const freeTypes = informationTypes.filter((type) => !lines.some((line) => line.informationTypeId === type.id));
  const freeRoles = roles.filter((role) => !columns.some((column) => column.roleId === role.id));
  const add = async (value: string) => {
    const type = informationTypes.find((one) => one.id === value) ?? (await onCreateInformationType(value));
    if (type) setManual((now) => addLine(now, type));
    if (type) changed();
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm text-gray-700">
        <p className="mr-auto">
          色の付いた印は、フロー図と CRUD 表から出しています。
          <span className="mx-1 rounded border border-dashed border-gray-500 px-1.5 text-xs">点線</span>
          は、手で足した印です。
        </p>
        <SaveStatus status={status} retry={() => void retry()} />
        {canEdit && (
          <>
            <PickButton label="情報" options={informationTypeOptions(freeTypes)} allowNew onPick={(value) => void add(value)}>情報を足す</PickButton>
            <PickButton label="担当" options={roleOptions(freeRoles)} onPick={(id) => edit(addRole(manual, roles.find((role) => role.id === id)!))}>担当を足す</PickButton>
          </>
        )}
      </div>

      {lines.length === 0 ? (
        <p className="rounded-lg border border-dashed border-gray-300 px-4 py-6 text-sm text-gray-600">
          フロー図の工程に INPUT・OUTPUT を付けると、ここに並びます。
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
          <ResizableTable tableId="information-map" className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50">
                <th className={cn(TH, 'min-w-[12rem]')}>情報</th>
                {columns.map((column) => (
                  <th key={column.key} className={cn(TH, 'min-w-[6.5rem]')}>
                    <span className="flex items-center gap-1">
                      {column.name}
                      {canEdit && !column.fromFlow && <RemoveButton name={column.name} onClick={() => edit(removeColumn(manual, column))} />}
                    </span>
                  </th>
                ))}
                <th className={cn(TH, 'min-w-[11rem]')}>ほかの業務フロー</th>
                <th className={cn(TH, 'min-w-[14rem]')}>確かめること</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.key} className="border-b border-gray-100 align-top last:border-0">
                  <td className="px-3 py-2">
                    <div className="flex items-start gap-1">
                      <LineName line={line} onOpen={setOpened} />
                      {canEdit && !line.fromFlow && <RemoveButton name={line.name} onClick={() => edit(removeLine(manual, line))} />}
                    </div>
                    {canEdit && line.kind === 'TEXT' && (
                      <PickField
                        label="マスタの項目"
                        options={informationTypeOptions(freeTypes)}
                        value=""
                        onChange={(id) => edit(linkLine(manual, line, informationTypes.find((type) => type.id === id)!))}
                        emptyLabel="マスタの項目とつなぐ"
                        className="mt-1"
                      />
                    )}
                  </td>
                  {columns.map((column) => (
                    <td key={column.key} className="px-1.5 py-1.5">
                      <MapCell line={line} column={column} onToggle={canEdit ? (tag) => edit(toggleTag(manual, line, column, tag)) : undefined} />
                    </td>
                  ))}
                  <td className="px-3 py-2">
                    {line.elsewhere.map((one) => (
                      <div key={one.flowId} className="flex flex-wrap items-center gap-x-2">
                        <Link href={`/dashboard/projects/${projectId}/flows/${one.flowId}?tab=cruoa`} className="text-blue-700 hover:underline">{one.name}</Link>
                        <span className="text-xs text-gray-600">{one.tags.map((tag) => TAG_LABEL[tag]).join('・')}</span>
                      </div>
                    ))}
                  </td>
                  <td className="px-3 py-2 text-gray-800">
                    {line.checks.map((check) => <p key={check}>{check}</p>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </ResizableTable>
        </div>
      )}

      {opened && <InformationFilesDialog projectId={projectId} item={opened} onClose={() => setOpened(null)} onChanged={() => void load()} />}
    </div>
  );
}

function LineName({ line, onOpen }: { line: MapLine; onOpen: (item: FlowInformation) => void }) {
  if (line.informationTypeId && line.category) {
    return <InformationName item={{ id: line.informationTypeId, name: line.name, category: line.category, fileCount: line.fileCount }} onOpen={onOpen} />;
  }
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-gray-900" title={line.kind === 'TABLE' ? 'テーブル' : 'マスタに無い名前'}>
      {line.kind === 'TABLE' && <InformationIcon category={null} />}
      <span className="min-w-0 break-words">{line.name}</span>
    </span>
  );
}

const RemoveButton = ({ name, onClick }: { name: string; onClick: () => void }) => (
  <button type="button" onClick={onClick} aria-label={`${name}を表から外す`} className="shrink-0 rounded p-0.5 text-gray-500 hover:bg-gray-200 hover:text-gray-900">
    <X className="h-3.5 w-3.5" />
  </button>
);

/** 行 × 担当の1マス。押すと、どの工程から出た印かが分かり、図から分からない印を足せる */
function MapCell({ line, column, onToggle }: { line: MapLine; column: MapColumn; onToggle?: (tag: MapTag) => void }) {
  const marks = line.cells[column.key] ?? [];
  const fromFlow = marks.filter((mark) => mark.fromFlow);
  if (marks.length === 0 && !onToggle) return null;
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={`${line.name} × ${column.name}：${marks.map((mark) => TAG_LABEL[mark.tag]).join('・') || '印なし'}`}
          className="flex min-h-[1.75rem] w-full flex-wrap items-center gap-1 rounded px-1 py-0.5 text-left hover:bg-gray-100"
        >
          {marks.map(({ tag, fromFlow: solid }) => (
            <span key={tag} className={cn('rounded border px-1.5 text-xs font-medium leading-5', solid ? TAG_COLOR[tag] : 'border-dashed border-gray-500 bg-white text-gray-800')}>
              {TAG_LABEL[tag]}
            </span>
          ))}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={4} collisionPadding={8} className="z-50 w-72 space-y-3 rounded-lg border border-gray-200 bg-white p-3 text-sm text-gray-900 shadow-lg">
          <p className="font-medium">{line.name} × {column.name}</p>
          {fromFlow.length > 0 && (
            <dl className="space-y-1">
              {fromFlow.map(({ tag, steps }) => (
                <div key={tag} className="flex gap-2">
                  <dt className="w-10 shrink-0 text-gray-600">{TAG_LABEL[tag]}</dt>
                  <dd className="min-w-0">{steps.map((step) => <span key={step} className="block">{step}</span>)}</dd>
                </div>
              ))}
            </dl>
          )}
          {onToggle && (
            <fieldset>
              <legend className="mb-1 text-gray-600">手で足す</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {MANUAL_TAGS.filter((tag) => !fromFlow.some((mark) => mark.tag === tag)).map((tag) => (
                  <label key={tag} className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={marks.some((mark) => mark.tag === tag)} onChange={() => onToggle(tag)} className="h-4 w-4" />
                    {TAG_LABEL[tag]}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function SaveStatus({ status, retry }: { status: ReturnType<typeof useWholeSave>['status']; retry: () => void }) {
  if (status === 'idle') return null;
  return (
    <span role={status === 'error' ? 'alert' : 'status'} className={cn('inline-flex items-center gap-1', status === 'error' ? 'text-red-700' : 'text-gray-600')}>
      {status === 'saving' ? <Loader2 className="h-4 w-4 animate-spin" /> : status === 'saved' ? <Check className="h-4 w-4 text-emerald-600" /> : <AlertCircle className="h-4 w-4" />}
      {status === 'saving' ? '保存しています' : status === 'saved' ? '保存しました' : '保存できませんでした。'}
      {status === 'error' && <button type="button" onClick={retry} className="font-medium underline">もう一度保存</button>}
    </span>
  );
}
