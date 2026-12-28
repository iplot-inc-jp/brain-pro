'use client';

import { useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FileDropZone } from '@/components/ui/file-drop-zone';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PickField } from '@/components/ui/pick-field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { pageScreenshotApi } from '@/lib/page-screenshots';
import { textOptions } from '@/lib/pick-options';
import { sortByFilename } from '@/lib/screen-images';

type AddSource = 'UPLOAD' | 'IMAGE_URL' | 'FIGMA';

/** 画面の URL に、画像（何枚でも）・画像のリンク・Figma の共有リンクを登録する。 */
export function AddImagesDialog({
  projectId,
  initialUrl,
  knownUrls,
  onAdded,
  onClose,
}: {
  projectId: string;
  initialUrl: string;
  /** 入力の候補に出す URL */
  knownUrls: string[];
  /** 1枚でも登録できたら呼ぶ */
  onAdded: () => Promise<void>;
  onClose: () => void;
}) {
  const [source, setSource] = useState<AddSource>('UPLOAD');
  const [slug, setSlug] = useState(initialUrl);
  const [files, setFiles] = useState<Array<{ file: File; caption: string }>>([]);
  const [linkUrl, setLinkUrl] = useState('');
  const [caption, setCaption] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addFiles = (picked: File[]) =>
    setFiles((prev) => [
      ...prev,
      ...sortByFilename(picked).map((file) => ({ file, caption: file.name.replace(/\.[^.]+$/, '') })),
    ]);

  const upload = async () => {
    const failed: typeof files = [];
    const reasons: string[] = [];
    for (const entry of files) {
      try {
        await pageScreenshotApi.upload(projectId, entry.file, slug.trim(), entry.caption.trim());
      } catch (e) {
        failed.push(entry);
        reasons.push(`${entry.file.name}：${e instanceof Error ? e.message : '登録できませんでした'}`);
      }
    }
    setFiles(failed);
    if (failed.length < files.length) await onAdded();
    if (failed.length > 0) throw new Error(reasons.join('\n'));
  };

  const submit = async () => {
    if (!slug.trim()) return setError('画面の URL を入力してください（例: /orders/list）');
    if (source === 'UPLOAD' ? files.length === 0 : !linkUrl.trim()) {
      return setError(source === 'UPLOAD' ? '画像を選択してください' : 'リンクを入力してください');
    }
    setSaving(true);
    setError(null);
    try {
      if (source === 'UPLOAD') {
        await upload();
      } else {
        await pageScreenshotApi.createLink(projectId, {
          source,
          slug: slug.trim(),
          linkUrl: linkUrl.trim(),
          caption: caption.trim() || undefined,
        });
        await onAdded();
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : '登録できませんでした');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>画面の画像を登録</DialogTitle>
          <DialogDescription>1つの URL に、何枚でも登録できます。</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="page-url">
              画面の URL <span className="text-red-500">*</span>
            </Label>
            <PickField
              id="page-url"
              label="画面の URL"
              options={textOptions(knownUrls)}
              value={slug}
              onChange={setSlug}
              placeholder="/orders/list"
              allowNew
              className="font-mono"
            />
            <p className="text-xs text-gray-500">https:// とドメインの後ろの部分です。番号などの可変部分は [id] と入力します（例: /orders/[id]）。</p>
          </div>
          <div className="space-y-2">
            <Label>登録対象</Label>
            <Select value={source} onValueChange={(v) => setSource(v as AddSource)}>
              <SelectTrigger className="bg-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="bg-white">
                <SelectItem value="UPLOAD">画像ファイル（何枚でも）</SelectItem>
                <SelectItem value="IMAGE_URL">画像のリンク</SelectItem>
                <SelectItem value="FIGMA">Figma の共有リンク</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {source === 'UPLOAD' ? (
            <div className="space-y-2">
              <FileDropZone accept="image/*" busy={saving} onFiles={addFiles}>
                <span>画像をここにドロップ、またはクリックして選択（1枚 4MB まで）</span>
              </FileDropZone>
              {files.length > 0 && (
                <ul className="max-h-48 space-y-1 overflow-auto">
                  {files.map((entry, i) => (
                    <li key={`${entry.file.name}-${i}`} className="flex items-center gap-2">
                      <Input
                        value={entry.caption}
                        onChange={(e) =>
                          setFiles((prev) => prev.map((f, k) => (k === i ? { ...f, caption: e.target.value } : f)))
                        }
                        aria-label={`${entry.file.name} の説明`}
                        placeholder="説明（例: 空のとき）"
                        className="h-8 bg-white text-xs"
                      />
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setFiles((prev) => prev.filter((_, k) => k !== i))}
                        aria-label={`${entry.file.name} を除外`}
                        className="shrink-0 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <Label htmlFor="page-link">
                  {source === 'FIGMA' ? 'Figma の共有リンク' : '画像のリンク'} <span className="text-red-500">*</span>
                </Label>
                <Input
                  id="page-link"
                  placeholder={source === 'FIGMA' ? 'https://www.figma.com/file/...' : 'https://.../shot.png'}
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  className="bg-white"
                />
                {source === 'FIGMA' && (
                  <p className="text-xs text-gray-500">この画面の中に Figma を表示します。業務フローの図には表示されません。</p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="page-caption">説明</Label>
                <Input
                  id="page-caption"
                  placeholder="例: 空のとき、エラーのとき"
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  className="bg-white"
                />
              </div>
            </>
          )}
          {error && (
            <div role="alert" className="whitespace-pre-line rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-700">
              {error}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            キャンセル
          </Button>
          <Button onClick={() => void submit()} disabled={saving} className="bg-blue-600 hover:bg-blue-700">
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {source === 'UPLOAD' && files.length > 0 ? `${files.length}枚を登録` : '登録'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
