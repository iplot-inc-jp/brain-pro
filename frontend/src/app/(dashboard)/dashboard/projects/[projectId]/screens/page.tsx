'use client'

// 画面一覧。システムの画面を並べ、1画面ごとの仕様（/screens/:id）へつなぐ。

import { ResizableTable } from '@/components/ui/resizable-table';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useParams } from 'next/navigation'
import { useKeptState } from '@/components/history/page-history'
import Link from 'next/link'
import { ImagePlus, Loader2, Plus, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { HowToPanel } from '@/components/ui/how-to-panel'
import { ImageViewer } from '@/components/ui/image-viewer'
import { Input } from '@/components/ui/input'
import { ManualButton } from '@/components/ui/manual-dialog'
import { PageHeader } from '@/components/ui/page-header'
import { PickField } from '@/components/ui/pick-field'
import { SortableTh } from '@/components/ui/sortable-th'
import { useReadOnly } from '@/components/read-only-context'
import { FeatureSectionIo } from '@/components/io/FeatureSectionIo'
import { ConfidencePill, FieldLabel, Pill, selectClass } from '@/components/provenance/provenance'
import { ImageAssignDialog } from '@/components/screens/image-assign-dialog'
import { ScreenImageView } from '@/components/screens/screen-image-view'
import {
  SCREEN_STATUSES,
  SCREEN_STATUS_CLASS,
  SCREEN_STATUS_LABEL,
  filterScreens,
  screenApi,
  screenHref,
  screenViewerImages,
  type ScreenSpec,
  type ScreenStatus,
} from '@/lib/screens'
import { textOptions } from '@/lib/pick-options'
import { CONFIDENCES } from '@/lib/provenance'
import { useTableSort } from '@/lib/use-table-sort'
import { cn } from '@/lib/utils'

const ACCESSORS = {
  code: (s: ScreenSpec) => s.code,
  name: (s: ScreenSpec) => s.name,
  roles: (s: ScreenSpec) => s.roleNames.join(' '),
  status: (s: ScreenSpec) => SCREEN_STATUSES.indexOf(s.status),
  confidence: (s: ScreenSpec) => (s.confidence ? CONFIDENCES.indexOf(s.confidence) : null),
  open: (s: ScreenSpec) => s.openQuestions.length,
}

export default function ScreensPage() {
  const projectId = useParams().projectId as string
  const { canEdit } = useReadOnly()
  const [screens, setScreens] = useState<ScreenSpec[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useKeptState('query', '')
  const [status, setStatus] = useState<ScreenStatus | ''>('')
  const [role, setRole] = useState('')
  const [newCode, setNewCode] = useState('')
  const [newName, setNewName] = useState('')
  const [creating, setCreating] = useState(false)
  const [assigning, setAssigning] = useState(false)
  const [viewing, setViewing] = useState<number | null>(null)

  const load = useCallback(async () => {
    try {
      setScreens(await screenApi.list(projectId))
    } catch (e) {
      setError(e instanceof Error ? e.message : '画面の一覧を読み込めませんでした')
    }
  }, [projectId])

  useEffect(() => {
    setLoading(true)
    void load().finally(() => setLoading(false))
  }, [load])

  const roles = useMemo(
    () => Array.from(new Set(screens.flatMap((s) => s.roleNames))).sort((a, b) => a.localeCompare(b, 'ja')),
    [screens],
  )
  const filtered = useMemo(() => filterScreens(screens, { query, status, role }), [screens, query, status, role])
  const { sorted, sortKey, sortDir, toggleSort } = useTableSort(filtered, ACCESSORS)
  const viewerImages = useMemo(() => sorted.flatMap(screenViewerImages), [sorted])

  const create = async (e: FormEvent) => {
    e.preventDefault()
    if (!newName.trim()) return
    setCreating(true)
    setError(null)
    try {
      await screenApi.create(projectId, { name: newName, ...(newCode.trim() ? { code: newCode } : {}) })
      setNewCode('')
      setNewName('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '画面を追加できませんでした')
    } finally {
      setCreating(false)
    }
  }

  const th = (label: string, key: string, className?: string) => (
    <SortableTh
      label={label}
      sortKey={key}
      current={sortKey}
      dir={sortDir}
      onToggle={toggleSort}
      className={`text-left text-xs font-semibold text-gray-600 ${className ?? ''}`}
    />
  )
  const plainTh = (label: string, className: string) => (
    <th className={`px-3 py-2 text-left text-xs font-semibold text-gray-600 ${className}`}>{label}</th>
  )

  return (
    <div className="space-y-6">
      <PageHeader
        title="画面一覧"
        description="システムの画面を並べ、1画面ごとに仕様を書きます。"
        backHref={`/dashboard/projects/${projectId}`}
        backLabel="プロジェクトへ戻る"
        actions={
          <>
            {canEdit && (
              <Button size="sm" onClick={() => setAssigning(true)} disabled={screens.length === 0}>
                <ImagePlus className="mr-1.5 h-4 w-4" />
                画像をまとめて登録
              </Button>
            )}
            <HowToPanel
              steps={[
                '画面 ID と画面名を入れて「追加」を押します。画面 ID を空にすると、次の番号が付きます。',
                '画面名を押すと仕様が開きます。目的・項目・操作・決まりごとを、その場で書けます。',
                '上の欄で文字・状態・使う人を選ぶと絞り込めます。見出しを押すと並べ替わります。',
                '「画像をまとめて登録」では、ファイル名の頭の画面 ID（例: S-01_一覧.png）で自動で振り分けます。',
                '画像を押すと全画面で開きます。← → で前後の画像へ送れます。URL を書いた画面の画像は、同じ URL をつないだ業務フローの工程にも出ます。',
              ]}
            />
            <ManualButton feature="screens" />
            <FeatureSectionIo projectId={projectId} sectionKey="screens" label="画面一覧" canEdit={canEdit} onDone={() => void load()} />
          </>
        }
      />

      {canEdit && (
        <Card className="border-gray-200 bg-white">
          <CardContent className="p-4">
            <form onSubmit={create} className="flex flex-wrap items-end gap-2">
              <FieldLabel label="画面 ID" className="w-32">
                <Input value={newCode} onChange={(e) => setNewCode(e.target.value)} placeholder="自動" className="h-9" />
              </FieldLabel>
              <FieldLabel label="画面名" className="min-w-[200px] flex-1">
                <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="例: 受注一覧" className="h-9" />
              </FieldLabel>
              <Button type="submit" size="sm" className="h-9" disabled={creating || !newName.trim()}>
                {creating ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Plus className="mr-1 h-4 w-4" />}
                追加
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="画面名・目的・項目など"
            aria-label="画面を探す"
            className="h-9 bg-white pl-8"
          />
        </div>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value as ScreenStatus | '')}
          aria-label="状態で絞り込む"
          className={cn(selectClass, 'w-auto')}
        >
          <option value="">状態: すべて</option>
          {SCREEN_STATUSES.map((s) => (
            <option key={s} value={s}>
              {SCREEN_STATUS_LABEL[s]}（{screens.filter((x) => x.status === s).length}）
            </option>
          ))}
        </select>
        <PickField
          label="絞り込む使う人"
          options={textOptions(roles)}
          value={role}
          onChange={setRole}
          emptyLabel="使う人: すべて"
          className="w-auto max-w-[14rem]"
        />
        <span className="text-xs text-muted-foreground">{sorted.length} 画面</span>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
      )}

      {loading ? (
        <div className="flex h-[200px] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      ) : (
        <Card className="border-gray-200 bg-white">
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <ResizableTable tableId="screens" className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-gray-200 bg-gray-50">
                    {th('画面 ID', 'code', 'min-w-[90px]')}
                    {plainTh('画像', 'w-28')}
                    {th('画面名', 'name', 'min-w-[180px]')}
                    {plainTh('目的', 'min-w-[220px]')}
                    {th('使う人', 'roles', 'min-w-[130px]')}
                    {th('状態', 'status', 'min-w-[100px]')}
                    {th('確かさ', 'confidence', 'min-w-[90px]')}
                    {th('未決', 'open', 'min-w-[70px]')}
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((s) => (
                    <tr key={s.id} className="border-b border-gray-100 align-top hover:bg-blue-50/30">
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-xs leading-5 text-gray-600">{s.code}</td>
                      <td className="px-3 py-2">
                        {s.images[0] && (
                          <button
                            type="button"
                            onClick={() => setViewing(viewerImages.findIndex((i) => i.id === s.images[0].id))}
                            className="relative block w-20 cursor-zoom-in"
                            title="全画面で見る"
                            aria-label={`${s.name} の画像を全画面で見る`}
                          >
                            <ScreenImageView image={s.images[0]} className="h-12 w-20 rounded border border-gray-200 bg-white object-cover object-top" />
                            {s.images.length > 1 && (
                              <span className="absolute bottom-0.5 right-0.5 rounded bg-black/60 px-1 text-[10px] text-white">{s.images.length}</span>
                            )}
                          </button>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <Link href={screenHref(projectId, s.id)} className="font-medium text-[#050f3e] hover:underline">{s.name}</Link>
                        {s.path && <p className="break-all text-xs text-gray-400">{s.path}</p>}
                      </td>
                      <td className="px-3 py-2 text-gray-600"><p className="line-clamp-2">{s.purpose}</p></td>
                      <td className="px-3 py-2 text-gray-600">{s.roleNames.join('、')}</td>
                      <td className="px-3 py-2"><Pill className={SCREEN_STATUS_CLASS[s.status]}>{SCREEN_STATUS_LABEL[s.status]}</Pill></td>
                      <td className="px-3 py-2"><ConfidencePill value={s.confidence} /></td>
                      <td className="px-3 py-2">
                        {s.openQuestions.length > 0 && <span className="font-semibold text-amber-700">{s.openQuestions.length}</span>}
                      </td>
                    </tr>
                  ))}
                  {sorted.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-sm text-gray-400">
                        {screens.length > 0
                          ? '条件に合う画面がありません。'
                          : canEdit
                            ? 'まだ画面がありません。上の欄から追加してください。'
                            : 'まだ画面がありません。'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </ResizableTable>
            </div>
          </CardContent>
        </Card>
      )}

      {viewing !== null && (
        <ImageViewer images={viewerImages} index={viewing} onIndexChange={setViewing} onClose={() => setViewing(null)} />
      )}

      {assigning && (
        <ImageAssignDialog projectId={projectId} screens={screens} onClose={() => setAssigning(false)} onChanged={load} />
      )}
    </div>
  )
}
