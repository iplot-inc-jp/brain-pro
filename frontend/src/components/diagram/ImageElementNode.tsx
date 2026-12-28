import { NodeResizer } from '@xyflow/react';
import { X } from 'lucide-react';
import { FileImage } from '@/components/ui/protected-file';

export type ImageElementNodeData = {
  url: string;
  /** x/y はリサイズ後の左上座標（上端/左端ハンドルで広げると左上も動くため一緒に渡す）。 */
  onResizeEnd?: (id: string, size: { width: number; height: number; x?: number; y?: number }) => void;
  /** 選択中に出る削除ボタン（確認は呼び出し側で行う）。 */
  onDelete?: (id: string) => void;
};

export function ImageElementNode({ id, data, selected }: { id: string; data: ImageElementNodeData; selected?: boolean }) {
  return (
    <div className={`h-full w-full overflow-hidden rounded ${selected ? 'ring-2 ring-blue-500' : ''}`}>
      {data.onResizeEnd && (
        <NodeResizer
          minWidth={40} minHeight={40} isVisible={!!selected} keepAspectRatio={false}
          onResizeEnd={(_, p) =>
            data.onResizeEnd?.(id, {
              width: Math.round(p.width),
              height: Math.round(p.height),
              x: Math.round(p.x),
              y: Math.round(p.y),
            })
          }
        />
      )}
      {selected && data.onDelete && (
        <button
          type="button"
          title="画像を削除"
          aria-label="画像を削除"
          onClick={(e) => {
            e.stopPropagation();
            data.onDelete?.(id);
          }}
          className="nodrag nopan absolute right-1 top-1 z-10 rounded-full border border-red-300 bg-white p-0.5 text-red-600 shadow-sm hover:bg-red-50"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
      <FileImage src={data.url} alt="" className="h-full w-full object-contain" draggable={false} />
    </div>
  );
}
