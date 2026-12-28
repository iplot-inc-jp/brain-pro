'use client';

/**
 * ErCanvas — ER図のSVGキャンバス。
 *
 * - テーブル＝ERエンティティカード（ヘッダ＋カラム行。PK/FK/UKバッジ、FK行は参照先を表示）
 * - オブジェクト＝点線の角丸囲み（メンバーテーブル群のバウンディングボックス＋余白、color反映）。
 *   テーブルをドラッグすると囲みも追従する。未分類テーブルは薄いグレー点線の「未分類」エリア。
 * - FKエッジ: カード間のベジェ＋FKカラム名ラベル（全カラム表示時はカラム行の高さに接続）
 * - オブジェクト関係線: 囲み同士を結ぶ点線＋カーディナリティ（1-1 / 1-N / N-N）
 * - 上の帯: 表示モード切替（全カラム / キーのみ / テーブル名のみ）・全画面。自動整列は「…」
 * - ドラッグ移動 / ホイールズーム / 背景ドラッグでパン
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { KeyRound, LayoutGrid, Loader2, Table2 } from 'lucide-react';
import { ZoomBar } from '@/components/diagram/ZoomBar';
import { FIT_MAX_ZOOM, clampZoom, useWheelView, zoomAt } from '@/components/diagram/view-zoom';
import { CanvasToolbar, SEGMENTED, ToolButton, segmentClass } from '@/components/ui/canvas-page';
import { FULL_SCREEN_CLASS, useFullScreen } from '@/components/ui/full-screen';
import { HeaderMenuAction } from '@/components/ui/header-menu';
import type { ErGraphDto, ErTableDto } from '@/lib/data-objects';
import { CARDINALITY_STYLES } from '../../object-map/_components/object-map-shared';
import {
  CARD_W,
  HEADER_H,
  ROW_H,
  GROUP_PAD,
  ER_DISPLAY_MODE_OPTIONS,
  cardHeight,
  clipText,
  cubicMidpoint,
  groupRect,
  objectColor,
  padRect,
  rectBoundaryPoint,
  rectCenter,
  unionRect,
  pointFrom,
  visibleColumns,
  type ErDisplayMode,
  type Point,
  type Rect,
} from './er-layout';

/** 関係線の端から 1 / N 表記までの距離 */
const CARDINALITY_MARK_OFFSET = 16;


interface Transform {
  x: number;
  y: number;
  k: number;
}

interface ErCanvasProps {
  graph: ErGraphDto;
  /** テーブルID → ワールド座標（ページ側が保持・保存） */
  positions: Record<string, Point>;
  mode: ErDisplayMode;
  onModeChange: (mode: ErDisplayMode) => void;
  /** ドラッグ中の位置更新（ローカル反映のみ） */
  onMoveTable: (tableId: string, position: Point) => void;
  /** ドラッグ終了（デバウンス保存のトリガ） */
  onDragEnd: () => void;
  /** 無ければ「自動整列」を出さない（閲覧専用） */
  onAutoArrange?: () => void;
  arranging: boolean;
  savingPositions: boolean;
}

/** 上だけ角丸の矩形パス（カードヘッダ用） */
function topRoundedRectPath(x: number, y: number, w: number, h: number, r: number): string {
  return `M ${x} ${y + h} V ${y + r} Q ${x} ${y} ${x + r} ${y} H ${x + w - r} Q ${x + w} ${y} ${x + w} ${y + r} V ${y + h} Z`;
}

export function ErCanvas({
  graph,
  positions,
  mode,
  onModeChange,
  onMoveTable,
  onDragEnd,
  onAutoArrange,
  arranging,
  savingPositions,
}: ErCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  /** 下に浮かぶ凡例とズーム。全体表示のとき、カードがこの下に隠れないように避ける */
  const dockRef = useRef<HTMLDivElement>(null);
  const [transform, setTransform] = useState<Transform>({ x: 0, y: 0, k: 1 });
  const transformRef = useRef(transform);
  transformRef.current = transform;

  // ドラッグ・パンの一時状態（再レンダリング不要なものは ref）
  const dragRef = useRef<{ tableId: string; startClientX: number; startClientY: number; origin: Point } | null>(null);
  const panRef = useRef<{ startClientX: number; startClientY: number; originX: number; originY: number } | null>(null);

  // ===== ジオメトリ計算 =====

  const tableRects = useMemo(() => {
    const map = new Map<string, Rect>();
    for (const t of graph.tables) {
      const p = positions[t.id] ?? { x: t.erPositionX, y: t.erPositionY };
      map.set(t.id, { x: p.x, y: p.y, w: CARD_W, h: cardHeight(t, mode) });
    }
    return map;
  }, [graph.tables, positions, mode]);

  // オブジェクト囲み（メンバーのバウンディングボックス＋余白。ドラッグに追従）
  const objectHulls = useMemo(() => {
    return graph.objects.map((obj, index) => {
      const members = graph.tables.filter((t) => t.dataObjectId === obj.id);
      const memberRects = members
        .map((t) => tableRects.get(t.id))
        .filter((r): r is Rect => Boolean(r));
      const { rect, empty } = groupRect(memberRects, { x: obj.positionX, y: obj.positionY });
      return { obj, rect, empty, color: objectColor(obj, index), memberCount: members.length };
    });
  }, [graph.objects, graph.tables, tableRects]);

  const hullByObjectId = useMemo(() => {
    const map = new Map<string, Rect>();
    for (const h of objectHulls) map.set(h.obj.id, h.rect);
    return map;
  }, [objectHulls]);

  // 未分類エリア（どのオブジェクトにも属さないテーブル群）
  const unassignedHull = useMemo(() => {
    const objectIds = new Set(graph.objects.map((o) => o.id));
    const rects = graph.tables
      .filter((t) => !t.dataObjectId || !objectIds.has(t.dataObjectId))
      .map((t) => tableRects.get(t.id))
      .filter((r): r is Rect => Boolean(r));
    const union = unionRect(rects);
    return union ? padRect(union, GROUP_PAD, 20) : null;
  }, [graph.objects, graph.tables, tableRects]);

  // ===== 座標変換 =====

  const screenToWorld = useCallback((clientX: number, clientY: number): Point => {
    const el = containerRef.current;
    const t = transformRef.current;
    if (!el) return { x: clientX, y: clientY };
    const bounds = el.getBoundingClientRect();
    return {
      x: (clientX - bounds.left - t.x) / t.k,
      y: (clientY - bounds.top - t.y) / t.k,
    };
  }, []);

  const fitView = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const rects: Rect[] = [
      ...objectHulls.map((h) => h.rect),
      ...(unassignedHull ? [unassignedHull] : []),
      ...Array.from(tableRects.values()),
    ];
    const bbox = unionRect(rects);
    if (!bbox) return;
    const bounds = el.getBoundingClientRect();
    const height = bounds.height - (dockRef.current?.offsetHeight ?? 0);
    const pad = 24;
    const k = Math.min(FIT_MAX_ZOOM, clampZoom(Math.min((bounds.width - pad * 2) / Math.max(bbox.w, 1), (height - pad * 2) / Math.max(bbox.h, 1))));
    setTransform({
      x: (bounds.width - bbox.w * k) / 2 - bbox.x * k,
      y: (height - bbox.h * k) / 2 - bbox.y * k,
      k,
    });
  }, [objectHulls, unassignedHull, tableRects]);
  const fullScreen = useFullScreen(fitView);

  // 初回のみ全体フィット
  const didFitRef = useRef(false);
  useEffect(() => {
    if (didFitRef.current || graph.tables.length === 0) return;
    didFitRef.current = true;
    fitView();
  }, [fitView, graph.tables.length]);

  useWheelView(containerRef, setTransform);

  /** 見えている範囲の真ん中を動かさずに、倍率を変える */
  const zoomTo = (zoom: number) => {
    const b = containerRef.current?.getBoundingClientRect();
    if (b) setTransform((v) => zoomAt(v, zoom, b.width / 2, b.height / 2));
  };

  // ===== ドラッグ（テーブル） / パン（背景） =====

  const handleTablePointerDown = useCallback(
    (e: ReactPointerEvent<SVGGElement>, tableId: string) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const pos = positions[tableId];
      if (!pos) return;
      dragRef.current = { tableId, startClientX: e.clientX, startClientY: e.clientY, origin: pos };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [positions],
  );

  const handleTablePointerMove = useCallback(
    (e: ReactPointerEvent<SVGGElement>) => {
      const drag = dragRef.current;
      if (!drag) return;
      const k = transformRef.current.k;
      onMoveTable(drag.tableId, {
        x: Math.round(drag.origin.x + (e.clientX - drag.startClientX) / k),
        y: Math.round(drag.origin.y + (e.clientY - drag.startClientY) / k),
      });
    },
    [onMoveTable],
  );

  const handleTablePointerUp = useCallback(
    (e: ReactPointerEvent<SVGGElement>) => {
      if (!dragRef.current) return;
      dragRef.current = null;
      e.currentTarget.releasePointerCapture(e.pointerId);
      onDragEnd();
    },
    [onDragEnd],
  );

  const handleBackgroundPointerDown = useCallback((e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const t = transformRef.current;
    panRef.current = { startClientX: e.clientX, startClientY: e.clientY, originX: t.x, originY: t.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  }, []);

  const handleBackgroundPointerMove = useCallback((e: ReactPointerEvent<SVGSVGElement>) => {
    const pan = panRef.current;
    if (!pan) return;
    setTransform((prev) => ({
      ...prev,
      x: pan.originX + (e.clientX - pan.startClientX),
      y: pan.originY + (e.clientY - pan.startClientY),
    }));
  }, []);

  const handleBackgroundPointerUp = useCallback((e: ReactPointerEvent<SVGSVGElement>) => {
    if (!panRef.current) return;
    panRef.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
  }, []);

  // ===== FKエッジのアンカー =====

  const tableById = useMemo(() => {
    const map = new Map<string, ErTableDto>();
    for (const t of graph.tables) map.set(t.id, t);
    return map;
  }, [graph.tables]);

  /** カラム行のY座標（カラム行が見えるモードではその行に接続。それ以外はカード辺の中央） */
  const rowAnchorY = useCallback(
    (table: ErTableDto, rect: Rect, columnId: string | null, columnName: string | null): number => {
      if (mode === 'all' || mode === 'keys') {
        const cols = visibleColumns(table, mode);
        const idx = cols.findIndex((c) => (columnId ? c.id === columnId : columnName ? c.name === columnName : false));
        if (idx >= 0) return rect.y + HEADER_H + idx * ROW_H + ROW_H / 2;
        // 行が見つからない場合: キーのみモードは非表示カラムの可能性 → カード中央、全カラムはヘッダ中央
        return mode === 'keys' ? rect.y + rect.h / 2 : rect.y + HEADER_H / 2;
      }
      return rect.y + rect.h / 2;
    },
    [mode],
  );

  // ===== 描画 =====

  return (
    <div className={`flex flex-col ${fullScreen.on ? FULL_SCREEN_CLASS : 'h-full w-full'}`}>
      <CanvasToolbar inline={fullScreen.on}>
        {/* カードの高さが変わっても、線と囲みは追従する */}
        <div role="group" aria-label="カードの表示形式" className={SEGMENTED}>
          {ER_DISPLAY_MODE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              aria-pressed={mode === opt.value}
              onClick={() => onModeChange(opt.value)}
              className={segmentClass(mode === opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
        {onAutoArrange && (
          <HeaderMenuAction
            label="自動整列"
            hint="オブジェクトごとにテーブルを再配置します。現在の位置は上書きされます"
            icon={LayoutGrid}
            disabled={arranging}
            onSelect={onAutoArrange}
          />
        )}
      </CanvasToolbar>
      <div ref={containerRef} className="relative min-h-0 flex-1 select-none overflow-hidden bg-gray-50">
      <svg
        className="h-full w-full cursor-grab touch-none active:cursor-grabbing"
        onPointerDown={handleBackgroundPointerDown}
        onPointerMove={handleBackgroundPointerMove}
        onPointerUp={handleBackgroundPointerUp}
      >
        <defs>
          <marker id="er-fk-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#94a3b8" />
          </marker>
          <pattern id="er-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="1" fill="#e2e8f0" />
          </pattern>
        </defs>

        {/* ドット背景（パン/ズームに追従） */}
        <g transform={`translate(${transform.x},${transform.y}) scale(${transform.k})`}>
          <rect x={-5000} y={-5000} width={10000} height={10000} fill="url(#er-grid)" pointerEvents="none" />

          {/* ── 1. オブジェクトの点線囲み（最背面） ── */}
          {unassignedHull && (
            <g pointerEvents="none">
              <rect
                x={unassignedHull.x}
                y={unassignedHull.y}
                width={unassignedHull.w}
                height={unassignedHull.h}
                rx={14}
                fill="#9ca3af"
                fillOpacity={0.05}
                stroke="#cbd5e1"
                strokeWidth={1.5}
                strokeDasharray="6 5"
              />
              <text x={unassignedHull.x + 12} y={unassignedHull.y + 17} fontSize={11} fontWeight={600} fill="#94a3b8">
                未分類
              </text>
            </g>
          )}
          {objectHulls.map(({ obj, rect, empty, color }) => (
            <g key={obj.id} pointerEvents="none">
              <rect
                x={rect.x}
                y={rect.y}
                width={rect.w}
                height={rect.h}
                rx={14}
                fill={color}
                fillOpacity={0.045}
                stroke={color}
                strokeWidth={1.5}
                strokeDasharray="7 5"
              />
              <circle cx={rect.x + 14} cy={rect.y + 13} r={4} fill={color} />
              <text x={rect.x + 23} y={rect.y + 17} fontSize={11.5} fontWeight={700} fill={color}>
                {clipText(obj.name, Math.max(8, Math.floor((rect.w - 30) / 6)))}
              </text>
              {empty && (
                <text x={rect.x + 14} y={rect.y + 42} fontSize={10} fill="#9ca3af">
                  テーブル未割当
                </text>
              )}
            </g>
          ))}

          {/* ── 2. オブジェクト関係線（囲み同士の点線＋カーディナリティ） ── */}
          {graph.relations.map((rel) => {
            const src = hullByObjectId.get(rel.sourceObjectId);
            const tgt = hullByObjectId.get(rel.targetObjectId);
            if (!src || !tgt) return null;
            const a = rectBoundaryPoint(src, rectCenter(tgt));
            const b = rectBoundaryPoint(tgt, rectCenter(src));
            const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            const srcIndex = graph.objects.findIndex((o) => o.id === rel.sourceObjectId);
            const srcObj = graph.objects[srcIndex];
            const color = srcObj ? objectColor(srcObj, srcIndex) : '#94a3b8';
            // 中央に「1-N」とまとめて書くと、囲みの左右が逆のとき N 側を取り違えるため、両端に書く
            const { sourceMark, targetMark } = CARDINALITY_STYLES[rel.cardinality];
            const marks = [
              { key: 'source', mark: sourceMark, at: pointFrom(a, b, CARDINALITY_MARK_OFFSET) },
              { key: 'target', mark: targetMark, at: pointFrom(b, a, CARDINALITY_MARK_OFFSET) },
            ];
            return (
              <g key={rel.id} pointerEvents="none">
                <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={color} strokeWidth={1.6} strokeDasharray="4 4" strokeOpacity={0.75} />
                {marks.map(({ key, mark, at }) => (
                  <text
                    key={key}
                    x={at.x}
                    y={at.y}
                    fontSize={12}
                    fontWeight={700}
                    fill={color}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    stroke="#f9fafb"
                    strokeWidth={3.5}
                    paintOrder="stroke"
                  >
                    {mark}
                  </text>
                ))}
                {rel.label && (
                  <text
                    x={mid.x}
                    y={mid.y - 4}
                    fontSize={9.5}
                    fill="#64748b"
                    textAnchor="middle"
                    stroke="#f9fafb"
                    strokeWidth={3}
                    paintOrder="stroke"
                  >
                    {clipText(rel.label, 20)}
                  </text>
                )}
              </g>
            );
          })}

          {/* ── 3. FKエッジ（カード間。全カラム表示時はカラム行の高さに接続） ── */}
          {graph.fkEdges.map((edge, i) => {
            const srcTable = tableById.get(edge.sourceTableId);
            const tgtTable = tableById.get(edge.targetTableId);
            const srcRect = tableRects.get(edge.sourceTableId);
            const tgtRect = tableRects.get(edge.targetTableId);
            if (!srcTable || !tgtTable || !srcRect || !tgtRect) return null;
            const srcColumn = srcTable.columns.find((c) => c.id === edge.sourceColumnId) ?? null;
            const sy = rowAnchorY(srcTable, srcRect, edge.sourceColumnId, null);
            const ty = rowAnchorY(tgtTable, tgtRect, null, edge.targetColumnName);

            let d: string;
            let labelPos: Point;
            if (edge.sourceTableId === edge.targetTableId) {
              // 自己参照: 右側にループ
              const x = srcRect.x + srcRect.w;
              const p0 = { x, y: sy };
              const p1 = { x, y: ty === sy ? ty + ROW_H : ty };
              const c1 = { x: x + 56, y: p0.y };
              const c2 = { x: x + 56, y: p1.y };
              d = `M ${p0.x} ${p0.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p1.x} ${p1.y}`;
              labelPos = cubicMidpoint(p0, c1, c2, p1);
            } else {
              const srcCx = srcRect.x + srcRect.w / 2;
              const tgtCx = tgtRect.x + tgtRect.w / 2;
              const sx = tgtCx >= srcCx ? srcRect.x + srcRect.w : srcRect.x;
              const tx = tgtCx >= srcCx ? tgtRect.x : tgtRect.x + tgtRect.w;
              const bend = Math.max(36, Math.min(110, Math.abs(tx - sx) / 2));
              const sDir = tgtCx >= srcCx ? 1 : -1;
              const p0 = { x: sx, y: sy };
              const p1 = { x: tx, y: ty };
              const c1 = { x: sx + sDir * bend, y: sy };
              const c2 = { x: tx - sDir * bend, y: ty };
              d = `M ${p0.x} ${p0.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p1.x} ${p1.y}`;
              labelPos = cubicMidpoint(p0, c1, c2, p1);
            }
            return (
              <g key={`${edge.sourceColumnId}-${i}`} pointerEvents="none">
                <path d={d} fill="none" stroke="#94a3b8" strokeWidth={1.4} markerEnd="url(#er-fk-arrow)" />
                {srcColumn && (
                  <text
                    x={labelPos.x}
                    y={labelPos.y - 4}
                    fontSize={8.5}
                    fill="#64748b"
                    textAnchor="middle"
                    stroke="#f9fafb"
                    strokeWidth={3}
                    paintOrder="stroke"
                  >
                    {clipText(srcColumn.name, 24)}
                  </text>
                )}
              </g>
            );
          })}

          {/* ── 4. テーブルカード（最前面） ── */}
          {graph.tables.map((table) => {
            const rect = tableRects.get(table.id);
            if (!rect) return null;
            const cols = visibleColumns(table, mode);
            const hasPk = table.columns.some((c) => c.isPrimaryKey);
            const ownerIndex = graph.objects.findIndex((o) => o.id === table.dataObjectId);
            const headerColor = ownerIndex >= 0 ? objectColor(graph.objects[ownerIndex], ownerIndex) : '#64748b';
            return (
              <g
                key={table.id}
                className="cursor-move"
                onPointerDown={(e) => handleTablePointerDown(e, table.id)}
                onPointerMove={handleTablePointerMove}
                onPointerUp={handleTablePointerUp}
              >
                {/* カード本体 */}
                <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} rx={8} fill="#ffffff" stroke="#d1d5db" strokeWidth={1.2} />
                {/* ヘッダ（所属オブジェクト色を薄く反映） */}
                <path d={topRoundedRectPath(rect.x, rect.y, rect.w, HEADER_H, 8)} fill={headerColor} fillOpacity={0.12} />
                <line x1={rect.x} y1={rect.y + HEADER_H} x2={rect.x + rect.w} y2={rect.y + HEADER_H} stroke="#e5e7eb" strokeWidth={1} />
                <Table2 x={rect.x + 9} y={rect.y + 9} width={13} height={13} className="text-gray-500" strokeWidth={2} />
                <text x={rect.x + 28} y={rect.y + 20.5} fontSize={11.5} fontWeight={700} fill="#1f2937">
                  {clipText(table.displayName || table.name, hasPk ? 28 : 32)}
                </text>
                {hasPk && (
                  <KeyRound x={rect.x + rect.w - 21} y={rect.y + 10} width={11} height={11} className="text-amber-500" strokeWidth={2.4} />
                )}

                {/* カラム行 */}
                {cols.map((col, idx) => {
                  const rowY = rect.y + HEADER_H + idx * ROW_H;
                  const badges: Array<{ label: string; fill: string; text: string }> = [];
                  if (col.isPrimaryKey) badges.push({ label: 'PK', fill: '#fef3c7', text: '#b45309' });
                  if (col.isForeignKey) badges.push({ label: 'FK', fill: '#e0e7ff', text: '#4338ca' });
                  if (col.isUnique && !col.isPrimaryKey) badges.push({ label: 'UK', fill: '#e0f2fe', text: '#0369a1' });
                  const badgeZone = badges.length * 21;
                  const rightText =
                    col.isForeignKey && col.foreignKeyTable ? `→ ${col.foreignKeyTable}` : col.dataType;
                  return (
                    <g key={col.id}>
                      {idx % 2 === 1 && (
                        <rect x={rect.x + 1} y={rowY} width={rect.w - 2} height={ROW_H} fill="#f8fafc" />
                      )}
                      {badges.map((b, bi) => (
                        <g key={b.label}>
                          <rect x={rect.x + 7 + bi * 21} y={rowY + 4.5} width={18} height={12} rx={3} fill={b.fill} />
                          <text x={rect.x + 7 + bi * 21 + 9} y={rowY + 13.5} fontSize={7.5} fontWeight={700} fill={b.text} textAnchor="middle">
                            {b.label}
                          </text>
                        </g>
                      ))}
                      <text
                        x={rect.x + 9 + badgeZone}
                        y={rowY + 14.5}
                        fontSize={10}
                        fill={col.isPrimaryKey ? '#92400e' : '#374151'}
                        fontWeight={col.isPrimaryKey ? 600 : 400}
                      >
                        {clipText(col.name, Math.max(6, Math.floor((rect.w - 110 - badgeZone) / 5.5)))}
                      </text>
                      <text
                        x={rect.x + rect.w - 9}
                        y={rowY + 14.5}
                        fontSize={8.5}
                        fill={col.isForeignKey && col.foreignKeyTable ? '#4f46e5' : '#9ca3af'}
                        textAnchor="end"
                      >
                        {clipText(rightText, 17)}
                      </text>
                    </g>
                  );
                })}
              </g>
            );
          })}
        </g>
      </svg>

      {/* 凡例（左下）とズーム（右下）。狭いときは上下に分かれ、重ならない */}
      <div ref={dockRef} className="pointer-events-none absolute inset-x-3 bottom-3 flex flex-wrap-reverse items-end gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-gray-200 bg-white/95 px-2.5 py-1.5 text-[11px] text-gray-600 shadow-sm">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-3 w-5 rounded border border-dashed border-indigo-400" />
            オブジェクト
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-px w-5 bg-slate-400" />
            FK参照
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-px w-5 border-t border-dashed border-indigo-400" />
            オブジェクト関係（1-1 / 1-N / N-N）
          </span>
        </div>
        {savingPositions && (
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white/95 px-2.5 py-1.5 text-[11px] text-gray-600 shadow-sm">
            <Loader2 className="h-3 w-3 animate-spin" />
            位置を保存中...
          </div>
        )}
        <ZoomBar zoom={transform.k} onZoom={zoomTo} onFit={fitView} fullScreen={fullScreen} className="ml-auto" />
      </div>
      </div>
    </div>
  );
}
