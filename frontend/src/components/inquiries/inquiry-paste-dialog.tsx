'use client';

import { ResizableTable } from '@/components/ui/resizable-table';
import { useMemo, useRef, useState } from 'react';
import { ClipboardPaste, FileUp, Loader2, Plus } from 'lucide-react';
import { ErrorNote, Field, RecordModal, inputClass, primaryButton, subtleButton } from '@/components/records/record-modal';
import { INQUIRY_KINDS, KIND_META, type Inquiry, type InquiryKind } from '@/lib/inquiries';
import {
  PASTE_FIELDS, guessColumns, parseTable, toInquiryRows, type ColumnMap, type PasteField,
} from '@/lib/inquiry-paste';
import { featureIo, warningsOf } from '@/lib/io';
import { localDateString } from '@/lib/local-date';
import { readFileAsText } from '@/lib/text-encoding';
import { readXlsx, type ReadSheet } from '@/lib/xlsx-lite';

const PREVIEW_ROWS = 8;
const FILE_LIMIT_MB = 20;

export function InquiryPasteDialog({
  projectId,
  existing,
  defaultKind,
  onDone,
  onClose,
}: {
  projectId: string;
  existing: Inquiry[];
  defaultKind: InquiryKind;
  /** 取り込みが済んだあと（一覧の読み直し） */
  onDone: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [sheets, setSheets] = useState<ReadSheet[]>([]);
  const [table, setTable] = useState<string[][]>([]);
  const [headerRow, setHeaderRow] = useState(-1);
  const [columns, setColumns] = useState<ColumnMap>([]);
  const [kind, setKind] = useState(defaultKind);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ added: number; updated: number; warnings: string[] } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const show = (rows: string[][]) => {
    const guess = guessColumns(rows);
    setTable(rows);
    setHeaderRow(guess.headerRow);
    setColumns(guess.columns);
  };

  const readFile = async (file: File) => {
    setError(null);
    setText('');
    setSheets([]);
    show([]);
    try {
      if (file.size > FILE_LIMIT_MB * 1024 * 1024) throw new Error(`ファイルが大きすぎます（${FILE_LIMIT_MB}MB まで）`);
      if (/\.(csv|tsv|txt)$/i.test(file.name)) {
        show(parseTable(await readFileAsText(file, 'auto'), /\.csv$/i.test(file.name)));
        return;
      }
      const read = readXlsx(new Uint8Array(await file.arrayBuffer())).filter((s) => s.rows.length > 0);
      if (read.length === 0) throw new Error('ファイルに文字が含まれていません');
      setSheets(read);
      show(read[0].rows);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ファイルを読み込めませんでした');
    }
  };

  const data = useMemo(() => table.slice(headerRow + 1), [table, headerRow]);
  const converted = useMemo(
    () => toInquiryRows(data, columns, { kind, existing, today: localDateString() }),
    [data, columns, kind, existing],
  );
  const added = converted.rows.length - converted.updates;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = (await featureIo.importSection(projectId, 'inquiries', { rows: { inquiry: converted.rows } }, 'merge')) as {
        counts?: Record<string, number>;
        updated?: Record<string, number>;
      };
      setResult({ added: res.counts?.inquiry ?? 0, updated: res.updated?.inquiry ?? 0, warnings: warningsOf(res) });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : '追加できませんでした');
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    return (
      <RecordModal title="一括追加" onClose={onClose} footer={<button type="button" onClick={onClose} className={primaryButton}>閉じる</button>}>
        <p className="text-sm text-gray-800">
          {result.added} 件を追加しました。{result.updated > 0 && `${result.updated} 件は、番号が同じため更新しました。`}
        </p>
        {result.warnings.length > 0 && (
          <ul className="list-disc space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3 pl-7 text-sm text-amber-900">
            {result.warnings.map((w) => <li key={w}>{w}</li>)}
          </ul>
        )}
      </RecordModal>
    );
  }

  return (
    <RecordModal
      wide
      title="一括追加"
      icon={<ClipboardPaste className="h-4 w-4 flex-shrink-0 text-blue-600" />}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={subtleButton}>キャンセル</button>
          <button type="button" onClick={() => void submit()} disabled={busy || converted.rows.length === 0} className={primaryButton}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            {[added > 0 && `${added} 件を追加`, converted.updates > 0 && `${converted.updates} 件を更新`].filter(Boolean).join('・') || '追加'}
          </button>
        </>
      }
    >
      <p className="text-sm text-gray-600">Excel の表をコピーして貼り付けるか、ファイルを選択してください。1 行に 1 件の箇条書きでも追加できます。</p>
      <textarea
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setSheets([]);
          setError(null);
          show(parseTable(e.target.value));
        }}
        rows={table.length > 0 ? 3 : 7}
        placeholder={'題名\t部署\t相手\t期限\n注文の締め時間は何時ですか\t営業部\t山田\t2026/4/20'}
        aria-label="貼り付け欄"
        className={`${inputClass} resize-y font-mono text-xs`}
      />
      <div className="flex flex-wrap items-end gap-3">
        <button type="button" onClick={() => fileInput.current?.click()} className={subtleButton}>
          <FileUp className="h-4 w-4" />
          Excel・CSV を選択
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".xlsx,.xlsm,.csv,.tsv,.txt"
          className="hidden"
          aria-label="Excel・CSV のファイル"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void readFile(file);
          }}
        />
        {sheets.length > 1 && (
          <div className="w-48">
            <Field label="シート">
              <select onChange={(e) => show(sheets[Number(e.target.value)].rows)} className={inputClass}>
                {sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}
              </select>
            </Field>
          </div>
        )}
        <div className="w-48">
          <Field label="種類" hint="表に種類がない場合">
            <select value={kind} onChange={(e) => setKind(e.target.value as InquiryKind)} className={inputClass}>
              {INQUIRY_KINDS.map((k) => <option key={k} value={k}>{KIND_META[k].label}</option>)}
            </select>
          </Field>
        </div>
      </div>
      <ErrorNote>{error}</ErrorNote>

      {table.length > 0 && (
        <>
          <p className="text-xs text-gray-500">列の見出しが合っているか確認してください。違う場合は再選択できます。</p>
          <div className="overflow-x-auto rounded-lg border border-gray-200">
            <ResizableTable tableId="inquiry-paste-dialog" className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-gray-50">
                  {columns.map((field, i) => (
                    <th key={i} className="min-w-[8rem] border-b border-r border-gray-200 p-1.5 text-left font-normal">
                      <select
                        value={field}
                        onChange={(e) => {
                          const next = e.target.value as PasteField | '';
                          // 同じ項目は 1 列だけ
                          setColumns((c) => c.map((f, j) => (j === i ? next : f === next ? '' : f)));
                        }}
                        aria-label={`${i + 1} 列目の項目`}
                        className={`w-full rounded border px-1 py-1 text-xs ${field ? 'border-blue-300 bg-blue-50 font-medium text-[#050f3e]' : 'border-gray-300 text-gray-400'}`}
                      >
                        <option value="">使用しない</option>
                        {(Object.keys(PASTE_FIELDS) as PasteField[]).map((f) => <option key={f} value={f}>{PASTE_FIELDS[f].label}</option>)}
                      </select>
                      {headerRow >= 0 && <span className="mt-0.5 block truncate text-[11px] text-gray-400">{table[headerRow][i]}</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.slice(0, PREVIEW_ROWS).map((row, r) => (
                  <tr key={r} className="border-b border-gray-100 align-top">
                    {columns.map((field, i) => (
                      <td key={i} className={`max-w-[16rem] border-r border-gray-100 p-1.5 ${field ? 'text-gray-800' : 'text-gray-300'}`}>
                        <span className="line-clamp-2 whitespace-pre-line">{row[i]}</span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </ResizableTable>
          </div>
          <ul className="space-y-0.5 text-xs text-gray-600">
            {data.length > PREVIEW_ROWS && <li>ほか {data.length - PREVIEW_ROWS} 行</li>}
            {!columns.includes('title') && <li className="text-red-600">「題名」の列を選択してください</li>}
            {converted.duplicates > 0 && <li>同じ内容が既にあるため、{converted.duplicates} 件は追加しません</li>}
            {columns.includes('title') && converted.notes.map((n) => <li key={n} className="text-amber-800">{n}</li>)}
          </ul>
        </>
      )}
    </RecordModal>
  );
}
