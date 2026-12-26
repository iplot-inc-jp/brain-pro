'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { ConfidenceSelect, FieldLabel, Pill, SourceFields, selectClass } from '@/components/provenance/provenance'
import { knowledgeDocumentApi, type KnowledgeDocumentDetail } from '@/lib/knowledge-documents'

export function LatestPill({ value }: { value: boolean | null }) {
  if (value === null) return null
  return value ? (
    <Pill className="bg-blue-100 text-blue-700">最新</Pill>
  ) : (
    <Pill className="bg-gray-200 text-gray-600">旧版</Pill>
  )
}

/** 題名・要約・資料の日付や版・出どころ・確かさを直す。 */
export function DocumentInfoDialog({
  document: doc,
  onClose,
  onSaved,
}: {
  document: KnowledgeDocumentDetail
  onClose: () => void
  onSaved: (document: KnowledgeDocumentDetail) => void
}) {
  const [draft, setDraft] = useState({
    title: doc.title,
    summary: doc.summary ?? '',
    docDate: doc.docDate ?? '',
    version: doc.version ?? '',
    isLatest: doc.isLatest,
    externalRef: doc.externalRef ?? '',
    source: doc.source ?? {},
    confidence: doc.confidence,
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }))

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      onSaved(
        await knowledgeDocumentApi.update(doc.id, {
          ...draft,
          summary: draft.summary || null,
          docDate: draft.docDate || null,
          version: draft.version || null,
          externalRef: draft.externalRef || null,
        }),
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存できませんでした')
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>資料の情報を直す</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <FieldLabel label="題名">
            <Input value={draft.title} onChange={(e) => set({ title: e.target.value })} className="h-9" />
          </FieldLabel>
          <FieldLabel label="要約">
            <Textarea value={draft.summary} onChange={(e) => set({ summary: e.target.value })} rows={3} />
          </FieldLabel>
          <div className="grid gap-3 sm:grid-cols-3">
            <FieldLabel label="資料の日付">
              <Input type="date" value={draft.docDate} onChange={(e) => set({ docDate: e.target.value })} className="h-9" />
            </FieldLabel>
            <FieldLabel label="版">
              <Input value={draft.version} onChange={(e) => set({ version: e.target.value })} placeholder="例: 第3版" className="h-9" />
            </FieldLabel>
            <FieldLabel label="最新か旧版か">
              <select
                value={draft.isLatest === null ? '' : String(draft.isLatest)}
                onChange={(e) => set({ isLatest: e.target.value === '' ? null : e.target.value === 'true' })}
                className={selectClass}
              >
                <option value="">未設定</option>
                <option value="true">最新</option>
                <option value="false">旧版</option>
              </select>
            </FieldLabel>
          </div>
          <SourceFields value={draft.source} onChange={(source) => set({ source })} />
          <div className="grid gap-3 sm:grid-cols-3">
            <FieldLabel label="確かさ">
              <ConfidenceSelect value={draft.confidence} onChange={(confidence) => set({ confidence })} />
            </FieldLabel>
            <FieldLabel label="取り込み元の番号" className="sm:col-span-2">
              <Input value={draft.externalRef} onChange={(e) => set({ externalRef: e.target.value })} className="h-9" />
            </FieldLabel>
          </div>
          <p className="text-xs text-gray-500">
            取り込み元の番号が同じ文書をもう一度取り込むと、この文書が更新されます。
          </p>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>やめる</Button>
          <Button onClick={() => void save()} disabled={saving || !draft.title.trim()}>
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
