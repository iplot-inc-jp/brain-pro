'use client'

// 画面1つの仕様。入力欄から離れると、その項目だけを保存する。

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { Loader2, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { ManualButton } from '@/components/ui/manual-dialog'
import { PageHeader } from '@/components/ui/page-header'
import { useToast } from '@/components/ui/use-toast'
import { useReadOnly } from '@/components/read-only-context'
import {
  ConfidencePill,
  ConfidenceSelect,
  FieldLabel,
  Pill,
  SourceFields,
  selectClass,
} from '@/components/provenance/provenance'
import { EditableLines, EditableRows, EditableText, LinkedNames } from '@/components/screens/editable'
import { ScreenImagesCard } from '@/components/screens/screen-images-card'
import { useSyncedDraft } from '@/hooks/use-synced-draft'
import { sourceText, type RecordSource } from '@/lib/provenance'
import {
  EMPTY_LINK_OPTIONS,
  SCREEN_STATUSES,
  SCREEN_STATUS_CLASS,
  SCREEN_STATUS_LABEL,
  screenApi,
  type ScreenAction,
  type ScreenItem,
  type ScreenPatch,
  type ScreenSpec,
  type ScreenStatus,
} from '@/lib/screens'

const BLANK_ITEM: ScreenItem = { name: '', type: '', required: false, description: '' }
const BLANK_ACTION: ScreenAction = { name: '', description: '' }

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="border-gray-200 bg-white">
      <CardContent className="space-y-3 p-4">
        <h2 className="text-sm font-semibold">{title}</h2>
        {children}
      </CardContent>
    </Card>
  )
}

export default function ScreenPage() {
  const params = useParams()
  const projectId = params.projectId as string
  const screenId = params.screenId as string
  const router = useRouter()
  const { toast } = useToast()
  const { canEdit } = useReadOnly()
  const [screen, setScreen] = useState<ScreenSpec | null>(null)
  const [options, setOptions] = useState(EMPTY_LINK_OPTIONS)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(0)

  const load = useCallback(async () => {
    try {
      setScreen(await screenApi.get(screenId))
    } catch (e) {
      setError(e instanceof Error ? e.message : '画面を読み込めませんでした')
    }
  }, [screenId])

  useEffect(() => {
    void load()
    // リンク先が読めなくても、仕様は読めるようにする
    screenApi.linkOptions(projectId).then(setOptions, () => undefined)
  }, [load, projectId])

  // 続けて直しても古い内容で上書きしないよう、順番に保存する
  const queue = useRef<Promise<void>>(Promise.resolve())
  const save = (patch: ScreenPatch) => {
    setSaving((n) => n + 1)
    queue.current = queue.current.then(async () => {
      try {
        setScreen(await screenApi.update(screenId, patch))
      } catch (e) {
        toast({ title: e instanceof Error ? e.message : '保存できませんでした', variant: 'destructive' })
      } finally {
        setSaving((n) => n - 1)
      }
    })
  }

  const listHref = `/dashboard/projects/${projectId}/screens`
  if (!screen) {
    return (
      <div className="space-y-6">
        <PageHeader title="画面の仕様" backHref={listHref} backLabel="画面一覧へ" />
        {error ? (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
        ) : (
          <div className="flex h-[200px] items-center justify-center">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
          </div>
        )}
      </div>
    )
  }

  const remove = async () => {
    if (!confirm(`画面「${screen.code} ${screen.name}」を削除しますか？ 登録した画像も消えます。`)) return
    try {
      await screenApi.remove(screen.id)
      router.push(listHref)
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : '削除できませんでした', variant: 'destructive' })
    }
  }

  const base = `/dashboard/projects/${projectId}`
  return (
    <div className="space-y-5">
      <PageHeader
        title={
          <span className="break-words">
            <span className="mr-2 font-mono text-base text-gray-500">{screen.code}</span>
            {screen.name}
          </span>
        }
        backHref={listHref}
        backLabel="画面一覧へ"
        actions={
          <>
            {canEdit && (
              <span role="status" className="text-xs text-gray-500">{saving > 0 ? '保存しています…' : '入力欄から離れると保存します'}</span>
            )}
            <ManualButton feature="screens" />
            {canEdit && (
              <Button variant="outline" size="sm" onClick={() => void remove()}>
                <Trash2 className="mr-1.5 h-4 w-4" />
                削除
              </Button>
            )}
          </>
        }
      />

      <Section title="基本">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <EditableText label="画面 ID" value={screen.code} canEdit={canEdit} required onSave={(code) => save({ code })} />
          <EditableText label="画面名" value={screen.name} canEdit={canEdit} required onSave={(name) => save({ name })} />
          <EditableText label="URL・パス" value={screen.path ?? ''} canEdit={canEdit} placeholder="例: /orders" onSave={(path) => save({ path })} />
          {canEdit ? (
            <FieldLabel label="状態">
              <select value={screen.status} onChange={(e) => save({ status: e.target.value as ScreenStatus })} className={selectClass}>
                {SCREEN_STATUSES.map((s) => (
                  <option key={s} value={s}>{SCREEN_STATUS_LABEL[s]}</option>
                ))}
              </select>
            </FieldLabel>
          ) : (
            <div className="space-y-1">
              <p className="text-xs font-medium text-gray-500">状態</p>
              <Pill className={SCREEN_STATUS_CLASS[screen.status]}>{SCREEN_STATUS_LABEL[screen.status]}</Pill>
            </div>
          )}
        </div>
        <EditableText
          label="目的"
          value={screen.purpose ?? ''}
          canEdit={canEdit}
          multiline
          placeholder="だれが、何のために使う画面か"
          onSave={(purpose) => save({ purpose })}
        />
      </Section>

      <ScreenImagesCard screen={screen} canEdit={canEdit} onChanged={load} />

      <Section title="項目">
        <EditableRows
          title="項目"
          rows={screen.items}
          blank={BLANK_ITEM}
          columns={[
            { key: 'name', label: '項目名', width: '30%', example: '例：受注番号' },
            { key: 'type', label: '種類', width: '9rem', example: '文字・数値など' },
            { key: 'required', label: '必須', kind: 'check', width: '4rem' },
            { key: 'description', label: '説明', width: '70%' },
          ]}
          emptyText="項目はまだありません。"
          onSave={(items) => save({ items })}
        />
      </Section>

      <Section title="操作">
        <EditableRows
          title="操作"
          hideHint
          rows={screen.actions}
          blank={BLANK_ACTION}
          columns={[
            { key: 'name', label: '操作名', width: '14rem', example: '例：検索する' },
            { key: 'description', label: '何が起きるか', width: '100%' },
          ]}
          emptyText="操作はまだありません。"
          onSave={(actions) => save({ actions })}
        />
      </Section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="決まりごと">
          <EditableLines
            label="決まりごと"
            values={screen.rules}
            emptyText="決まりごとはまだありません。"
            onSave={(rules) => save({ rules })}
          />
        </Section>
        <Section title="決まっていないこと">
          <EditableLines
            label="決まっていないこと"
            values={screen.openQuestions}
            emptyText="決まっていないことはありません。"
            onSave={(openQuestions) => save({ openQuestions })}
          />
        </Section>
      </div>

      <Section title="関係する資料">
        <div className="grid gap-4 md:grid-cols-2">
          <LinkedNames
            label="使う人（ロール）"
            values={screen.roleNames}
            options={options.roles}
            hrefOf={() => `${base}/roles`}
            canEdit={canEdit}
            placeholder="ロールの名前"
            onSave={(roleNames) => save({ roleNames })}
          />
          <LinkedNames
            label="要求"
            values={screen.requirementCodes}
            options={options.requirements}
            hrefOf={() => `${base}/requirements`}
            canEdit={canEdit}
            placeholder="要求の番号"
            onSave={(requirementCodes) => save({ requirementCodes })}
          />
          <LinkedNames
            label="業務フロー"
            values={screen.flowNames}
            options={options.flows}
            hrefOf={(o) => `${base}/flows/${o.id}`}
            canEdit={canEdit}
            placeholder="業務フローの名前"
            onSave={(flowNames) => save({ flowNames })}
          />
          <LinkedNames
            label="表（データカタログ）"
            values={screen.tableNames}
            options={options.tables}
            hrefOf={(o) => `${base}/catalog/${o.id}`}
            canEdit={canEdit}
            placeholder="表の名前"
            onSave={(tableNames) => save({ tableNames })}
          />
        </div>
      </Section>

      <Section title="出どころ・確かさ">
        <Provenance screen={screen} canEdit={canEdit} save={save} />
      </Section>
    </div>
  )
}

function Provenance({
  screen,
  canEdit,
  save,
}: {
  screen: ScreenSpec
  canEdit: boolean
  save: (patch: ScreenPatch) => void
}) {
  const saved = JSON.stringify(screen.source ?? {})
  const [draft, setDraft] = useSyncedDraft(saved)
  const source = JSON.parse(draft) as RecordSource

  if (!canEdit) {
    return (
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <ConfidencePill value={screen.confidence} />
        <span>{sourceText(screen.source) || <span className="text-gray-400">出どころは未記入です。</span>}</span>
        {screen.externalRef && <span className="text-gray-500">番号 {screen.externalRef}</span>}
      </div>
    )
  }
  return (
    <div className="space-y-3">
      <SourceFields
        value={source}
        onChange={(next) => setDraft(JSON.stringify(next))}
        onBlur={() => sourceText(source) !== sourceText(screen.source) && save({ source })}
      />
      <div className="grid gap-3 sm:grid-cols-3">
        <FieldLabel label="確かさ">
          <ConfidenceSelect value={screen.confidence} onChange={(confidence) => save({ confidence })} />
        </FieldLabel>
        <EditableText
          label="取り込み元の番号"
          value={screen.externalRef ?? ''}
          canEdit
          onSave={(externalRef) => save({ externalRef })}
        />
        <EditableText
          label="並び順（小さいほど上）"
          value={String(screen.order)}
          canEdit
          required
          onSave={(value) => {
            const order = Number(value.normalize('NFKC'))
            if (Number.isInteger(order)) save({ order })
          }}
        />
      </div>
    </div>
  )
}
