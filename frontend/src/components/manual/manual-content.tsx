'use client'

import * as React from 'react'

/**
 * 機能ごとの簡易マニュアル登録レジストリ。
 * 各エントリは「目的・操作手順・スクショ風の簡易図解(SVG)」を持つ。
 *
 * iplot テーマ:
 *  - navy   #050f3e (見出し/枠線の濃い線)
 *  - blue   #2563eb (アクセント/矢印/強調)
 *  - 背景は白基調。図解は pixel-perfect ではなく schematic な「簡易図解」。
 */

// ---- iplot カラー定数（図解で共用）------------------------------------------
const NAVY = '#050f3e'
const BLUE = '#2563eb'
const BLUE_SOFT = '#dbeafe'
const GRAY_LINE = '#cbd5e1'
const GRAY_FILL = '#f1f5f9'
const TEXT = '#1e293b'

export type ManualIllustration = React.FC

export interface ManualEntry {
  /** レジストリのキー（= 機能のページ名と一致） */
  key: string
  /** 機能名（日本語タイトル） */
  title: string
  /** この機能の目的（1〜2行） */
  purpose: string
  /** 具体的な操作手順（4〜8ステップ） */
  steps: string[]
  /** その画面に似せた簡易 SVG 図解を描く React コンポーネント */
  Illustration: ManualIllustration
}

// ---- 図解で使う小さなヘルパー ------------------------------------------------
function SvgFrame({
  children,
  viewBox = '0 0 320 180',
  label,
}: {
  children: React.ReactNode
  viewBox?: string
  label: string
}) {
  return (
    <svg
      viewBox={viewBox}
      role="img"
      aria-label={label}
      className="w-full h-auto rounded-md border border-slate-200 bg-white"
      preserveAspectRatio="xMidYMid meet"
    >
      <defs>
        <marker
          id="manual-arrow"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill={BLUE} />
        </marker>
      </defs>
      {children}
    </svg>
  )
}

function Box({
  x,
  y,
  w,
  h,
  text,
  fill = '#ffffff',
  stroke = NAVY,
  textFill = TEXT,
  rx = 4,
  fontSize = 9,
}: {
  x: number
  y: number
  w: number
  h: number
  text: string
  fill?: string
  stroke?: string
  textFill?: string
  rx?: number
  fontSize?: number
}) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={rx} fill={fill} stroke={stroke} strokeWidth={1.4} />
      <text
        x={x + w / 2}
        y={y + h / 2}
        fill={textFill}
        fontSize={fontSize}
        textAnchor="middle"
        dominantBaseline="central"
      >
        {text}
      </text>
    </g>
  )
}

function Arrow({
  x1,
  y1,
  x2,
  y2,
}: {
  x1: number
  y1: number
  x2: number
  y2: number
}) {
  return (
    <line
      x1={x1}
      y1={y1}
      x2={x2}
      y2={y2}
      stroke={BLUE}
      strokeWidth={1.6}
      markerEnd="url(#manual-arrow)"
    />
  )
}

// ---- 各機能の図解 ------------------------------------------------------------

const FlowsIllustration: ManualIllustration = () => (
  <SvgFrame label="スイムレーンの業務フロー図解">
    {/* レーン見出し */}
    <rect x={6} y={10} width={48} height={70} fill={NAVY} rx={3} />
    <text x={30} y={45} fill="#fff" fontSize={9} textAnchor="middle" dominantBaseline="central">
      担当A
    </text>
    <rect x={6} y={88} width={48} height={70} fill={BLUE} rx={3} />
    <text x={30} y={123} fill="#fff" fontSize={9} textAnchor="middle" dominantBaseline="central">
      担当B
    </text>
    {/* レーン領域 */}
    <rect x={54} y={10} width={260} height={70} fill={GRAY_FILL} stroke={GRAY_LINE} />
    <rect x={54} y={88} width={260} height={70} fill="#ffffff" stroke={GRAY_LINE} />
    {/* 処理ノード */}
    <Box x={80} y={28} w={70} h={34} text="受付" fill={BLUE_SOFT} />
    <Box x={210} y={106} w={70} h={34} text="承認" fill={BLUE_SOFT} />
    {/* 接続矢印（4辺の接続点をイメージ） */}
    <Arrow x1={150} y1={45} x2={245} y2={106} />
    <circle cx={150} cy={45} r={2.4} fill={BLUE} />
    <circle cx={115} cy={62} r={2.4} fill={BLUE} />
  </SvgFrame>
)

const IssueTreesIllustration: ManualIllustration = () => (
  <SvgFrame label="課題ツリー（問い→なぜ→打ち手）の図解">
    <Box x={110} y={12} w={100} h={30} text="GAP(問い)" fill={NAVY} stroke={NAVY} textFill="#fff" />
    <Box x={36} y={74} w={90} h={28} text="なぜ:原因1" fill={BLUE_SOFT} />
    <Box x={196} y={74} w={90} h={28} text="なぜ:原因2" fill={BLUE_SOFT} />
    <Box x={36} y={134} w={90} h={28} text="打ち手A" fill="#fff" stroke={BLUE} />
    <Box x={196} y={134} w={90} h={28} text="打ち手B" fill="#fff" stroke={BLUE} />
    <Arrow x1={150} y1={42} x2={90} y2={74} />
    <Arrow x1={170} y1={42} x2={232} y2={74} />
    <Arrow x1={81} y1={102} x2={81} y2={134} />
    <Arrow x1={241} y1={102} x2={241} y2={134} />
  </SvgFrame>
)

const GapItemsIllustration: ManualIllustration = () => (
  <SvgFrame label="ASIS と TOBE の差分（GAP）図解">
    <Box x={14} y={62} w={86} h={52} text="ASIS" fill={GRAY_FILL} />
    <Box x={220} y={62} w={86} h={52} text="TOBE" fill={BLUE_SOFT} stroke={BLUE} />
    <Box x={118} y={70} w={84} h={36} text="差分=GAP" fill="#fff" stroke={BLUE} textFill={BLUE} />
    <Arrow x1={100} y1={88} x2={118} y2={88} />
    <Arrow x1={202} y1={88} x2={220} y2={88} />
    <text x={57} y={132} fill={TEXT} fontSize={8} textAnchor="middle">
      現状業務
    </text>
    <text x={263} y={132} fill={TEXT} fontSize={8} textAnchor="middle">
      あるべき姿
    </text>
    <rect x={118} y={120} width={84} height={18} rx={3} fill={NAVY} />
    <text x={160} y={129} fill="#fff" fontSize={8} textAnchor="middle" dominantBaseline="central">
      優先度 高
    </text>
  </SvgFrame>
)

const DfdIllustration: ManualIllustration = () => (
  <SvgFrame label="DFD（外部実体→処理→データストア）図解">
    {/* 外部実体 = 四角 */}
    <Box x={14} y={70} w={70} h={40} text="顧客" fill={GRAY_FILL} />
    {/* 処理 = 円 */}
    <circle cx={160} cy={90} r={34} fill={BLUE_SOFT} stroke={BLUE} strokeWidth={1.6} />
    <text x={160} y={86} fill={TEXT} fontSize={9} textAnchor="middle" dominantBaseline="central">
      受注処理
    </text>
    <text x={160} y={98} fill={BLUE} fontSize={8} textAnchor="middle" dominantBaseline="central">
      1-1
    </text>
    {/* データストア = 開いた箱 */}
    <line x1={236} y1={74} x2={306} y2={74} stroke={NAVY} strokeWidth={1.6} />
    <line x1={236} y1={106} x2={306} y2={106} stroke={NAVY} strokeWidth={1.6} />
    <line x1={236} y1={74} x2={236} y2={106} stroke={NAVY} strokeWidth={1.6} />
    <text x={273} y={90} fill={TEXT} fontSize={8.5} textAnchor="middle" dominantBaseline="central">
      受注DB
    </text>
    <Arrow x1={84} y1={90} x2={124} y2={90} />
    <Arrow x1={196} y1={90} x2={234} y2={90} />
  </SvgFrame>
)

const TasksIllustration: ManualIllustration = () => (
  <SvgFrame label="タスク管理のカンバン（3列）図解">
    {(
      [
        ['未着手', GRAY_FILL, NAVY],
        ['進行中', BLUE_SOFT, BLUE],
        ['完了', '#dcfce7', '#16a34a'],
      ] as const
    ).map(([title, fill, head], i) => {
      const x = 12 + i * 102
      return (
        <g key={title}>
          <rect x={x} y={12} width={92} height={156} rx={4} fill={fill} stroke={GRAY_LINE} />
          <rect x={x} y={12} width={92} height={20} rx={4} fill={head} />
          <text x={x + 46} y={22} fill="#fff" fontSize={9} textAnchor="middle" dominantBaseline="central">
            {title}
          </text>
          <rect x={x + 8} y={42} width={76} height={26} rx={3} fill="#fff" stroke={GRAY_LINE} />
          <rect x={x + 8} y={76} width={76} height={26} rx={3} fill="#fff" stroke={GRAY_LINE} />
        </g>
      )
    })}
    <text x={160} y={150} fill={TEXT} fontSize={8} textAnchor="middle">
      ドラッグで列を移動
    </text>
  </SvgFrame>
)

const TasksGanttIllustration: ManualIllustration = () => (
  <SvgFrame label="WBS/ガントチャートのバーと依存矢印の図解">
    {/* 日付目盛り */}
    <line x1={70} y1={26} x2={310} y2={26} stroke={GRAY_LINE} />
    {[0, 1, 2, 3, 4].map((i) => (
      <text key={i} x={86 + i * 48} y={20} fill={TEXT} fontSize={7} textAnchor="middle">
        {`D${i + 1}`}
      </text>
    ))}
    {/* 行ラベル */}
    <text x={10} y={60} fill={TEXT} fontSize={8}>
      設計
    </text>
    <text x={10} y={104} fill={TEXT} fontSize={8}>
      実装
    </text>
    {/* バー1 */}
    <rect x={74} y={50} width={110} height={18} rx={4} fill={BLUE} />
    <rect x={74} y={50} width={66} height={18} rx={4} fill={NAVY} />
    {/* バー2 */}
    <rect x={150} y={94} width={130} height={18} rx={4} fill={BLUE} />
    {/* 依存矢印 */}
    <path
      d="M184 59 L196 59 L196 94"
      fill="none"
      stroke={NAVY}
      strokeWidth={1.4}
      markerEnd="url(#manual-arrow)"
    />
    <text x={196} y={140} fill={TEXT} fontSize={7.5} textAnchor="middle">
      端をドラッグで日数調整
    </text>
  </SvgFrame>
)

const CrudMatrixIllustration: ManualIllustration = () => (
  <SvgFrame label="CRUD表（ロール×機能）の行列図解">
    {/* ヘッダ行 */}
    <rect x={70} y={14} width={234} height={20} fill={NAVY} />
    {['作成', '参照', '更新', '削除'].map((h, i) => (
      <text
        key={h}
        x={88 + i * 58}
        y={24}
        fill="#fff"
        fontSize={8}
        textAnchor="middle"
        dominantBaseline="central"
      >
        {h}
      </text>
    ))}
    {/* 行 */}
    {['受注', '出荷', '請求'].map((row, r) => {
      const y = 34 + r * 38
      return (
        <g key={row}>
          <rect x={14} y={y} width={56} height={38} fill={GRAY_FILL} stroke={GRAY_LINE} />
          <text x={42} y={y + 19} fill={TEXT} fontSize={8} textAnchor="middle" dominantBaseline="central">
            {row}
          </text>
          {['C', 'R', 'U', 'D'].map((c, i) => {
            const filled = (r + i) % 2 === 0
            return (
              <g key={c}>
                <rect x={70 + i * 58} y={y} width={58} height={38} fill="#fff" stroke={GRAY_LINE} />
                <text
                  x={99 + i * 58}
                  y={y + 19}
                  fill={filled ? BLUE : '#cbd5e1'}
                  fontSize={9}
                  fontWeight={filled ? 700 : 400}
                  textAnchor="middle"
                  dominantBaseline="central"
                >
                  {c}
                </text>
              </g>
            )
          })}
        </g>
      )
    })}
  </SvgFrame>
)

const StakeholderIllustration: ManualIllustration = () => (
  <SvgFrame label="ステークホルダーの3x3マトリクス図解">
    {/* 軸ラベル */}
    <text x={160} y={172} fill={NAVY} fontSize={8} textAnchor="middle">
      支持度 →
    </text>
    <text x={10} y={90} fill={NAVY} fontSize={8} textAnchor="middle" transform="rotate(-90 10 90)">
      影響度 →
    </text>
    {/* 3x3 グリッド */}
    {[0, 1, 2].map((r) =>
      [0, 1, 2].map((c) => (
        <rect
          key={`${r}-${c}`}
          x={30 + c * 90}
          y={14 + r * 48}
          width={90}
          height={48}
          fill={r === 0 && c === 2 ? BLUE_SOFT : '#fff'}
          stroke={GRAY_LINE}
        />
      ))
    )}
    {/* 配置カード */}
    <rect x={232} y={22} width={52} height={24} rx={4} fill={BLUE} />
    <text x={258} y={34} fill="#fff" fontSize={7.5} textAnchor="middle" dominantBaseline="central">
      役員
    </text>
    <rect x={52} y={118} width={52} height={24} rx={4} fill={NAVY} />
    <text x={78} y={130} fill="#fff" fontSize={7.5} textAnchor="middle" dominantBaseline="central">
      現場
    </text>
  </SvgFrame>
)

const RiskIllustration: ManualIllustration = () => (
  <SvgFrame label="リスク管理表（確率×影響度×優先度）の図解">
    <rect x={12} y={14} width={296} height={20} fill={NAVY} />
    {['リスク', '確率', '影響', '優先'].map((h, i) => (
      <text
        key={h}
        x={[60, 150, 210, 272][i]}
        y={24}
        fill="#fff"
        fontSize={8}
        textAnchor="middle"
        dominantBaseline="central"
      >
        {h}
      </text>
    ))}
    {[
      ['納期遅延', '高', '大', BLUE],
      ['要件漏れ', '中', '中', NAVY],
      ['予算超過', '低', '大', '#64748b'],
    ].map((row, r) => {
      const y = 34 + r * 40
      return (
        <g key={r}>
          <rect x={12} y={y} width={296} height={40} fill={r % 2 ? GRAY_FILL : '#fff'} stroke={GRAY_LINE} />
          <text x={60} y={y + 20} fill={TEXT} fontSize={8} textAnchor="middle" dominantBaseline="central">
            {row[0]}
          </text>
          <text x={150} y={y + 20} fill={TEXT} fontSize={8} textAnchor="middle" dominantBaseline="central">
            {row[1]}
          </text>
          <text x={210} y={y + 20} fill={TEXT} fontSize={8} textAnchor="middle" dominantBaseline="central">
            {row[2]}
          </text>
          <rect x={252} y={y + 9} width={40} height={22} rx={11} fill={row[3] as string} />
          <text x={272} y={y + 20} fill="#fff" fontSize={8} textAnchor="middle" dominantBaseline="central">
            優先
          </text>
        </g>
      )
    })}
  </SvgFrame>
)

const CatalogIllustration: ManualIllustration = () => (
  <SvgFrame label="データカタログのテーブル一覧図解">
    <Box x={12} y={14} w={296} h={22} text="DB接続 / スキーマ貼付 → AI解析" fill={BLUE_SOFT} stroke={BLUE} textFill={BLUE} fontSize={8.5} />
    {['users（顧客）', 'orders（受注）', 'items（商品）'].map((t, i) => {
      const y = 46 + i * 42
      return (
        <g key={t}>
          <rect x={12} y={y} width={296} height={36} rx={4} fill="#fff" stroke={GRAY_LINE} />
          <rect x={12} y={y} width={10} height={36} rx={4} fill={NAVY} />
          <text x={34} y={y + 14} fill={NAVY} fontSize={9} dominantBaseline="central">
            {t}
          </text>
          <text x={34} y={y + 26} fill="#64748b" fontSize={7.5} dominantBaseline="central">
            id / name / created_at …
          </text>
        </g>
      )
    })}
  </SvgFrame>
)

const BusinessDefinitionIllustration: ManualIllustration = () => (
  <SvgFrame label="業務定義シートの表図解">
    <rect x={12} y={14} width={296} height={20} fill={NAVY} />
    <text x={160} y={24} fill="#fff" fontSize={8.5} textAnchor="middle" dominantBaseline="central">
      業務定義シート（受注業務）
    </text>
    {[
      ['目的', '受注を正確に登録する'],
      ['担当', '営業 / 受注担当'],
      ['INPUT', '注文書・見積'],
      ['DO', '内容確認→入力→承認'],
      ['OUTPUT', '受注データ・確定通知'],
    ].map((row, i) => {
      const y = 34 + i * 28
      return (
        <g key={i}>
          <rect x={12} y={y} width={78} height={28} fill={GRAY_FILL} stroke={GRAY_LINE} />
          <text x={51} y={y + 14} fill={NAVY} fontSize={8} textAnchor="middle" dominantBaseline="central">
            {row[0]}
          </text>
          <rect x={90} y={y} width={218} height={28} fill="#fff" stroke={GRAY_LINE} />
          <text x={100} y={y + 14} fill={TEXT} fontSize={8} dominantBaseline="central">
            {row[1]}
          </text>
        </g>
      )
    })}
  </SvgFrame>
)

const RoadmapIllustration: ManualIllustration = () => (
  <SvgFrame label="ロードマップ（フェーズ列）図解">
    {(
      [
        ['3ヶ月', NAVY],
        ['1年', BLUE],
        ['3年', '#64748b'],
      ] as const
    ).map(([title, head], i) => {
      const x = 12 + i * 102
      return (
        <g key={title}>
          <rect x={x} y={12} width={92} height={156} rx={4} fill={GRAY_FILL} stroke={GRAY_LINE} />
          <rect x={x} y={12} width={92} height={22} rx={4} fill={head} />
          <text x={x + 46} y={23} fill="#fff" fontSize={9} textAnchor="middle" dominantBaseline="central">
            {title}
          </text>
          <rect x={x + 8} y={44} width={76} height={24} rx={3} fill="#fff" stroke={BLUE} />
          <text x={x + 46} y={56} fill={BLUE} fontSize={7.5} textAnchor="middle" dominantBaseline="central">
            GAP-{i + 1}
          </text>
          <rect x={x + 8} y={76} width={76} height={24} rx={3} fill="#fff" stroke={GRAY_LINE} />
        </g>
      )
    })}
  </SvgFrame>
)

const ScreensIllustration: ManualIllustration = () => (
  <SvgFrame label="画面一覧から1画面の仕様へ進む図">
    <Box x={12} y={16} w={120} h={18} text="画面一覧" fill={NAVY} textFill="#ffffff" />
    <Box x={12} y={40} w={120} h={24} text="S-01 受注一覧" fill={BLUE_SOFT} stroke={BLUE} />
    <Box x={12} y={70} w={120} h={24} text="S-02 受注登録" />
    <Box x={12} y={100} w={120} h={24} text="S-03 在庫照会" />
    <line x1={136} y1={52} x2={164} y2={52} stroke={BLUE} strokeWidth={2} />
    <polygon points="164,48 172,52 164,56" fill={BLUE} />
    <Box x={178} y={16} w={130} h={18} text="S-01 の仕様" fill={BLUE} stroke={BLUE} textFill="#ffffff" />
    <Box x={178} y={40} w={130} h={40} text="画像" fill={GRAY_FILL} stroke={GRAY_LINE} />
    <Box x={178} y={86} w={62} h={22} text="項目" />
    <Box x={246} y={86} w={62} h={22} text="操作" />
    <Box x={178} y={114} w={62} h={22} text="決まりごと" />
    <Box x={246} y={114} w={62} h={22} text="未決" />
    <Box x={178} y={142} w={130} h={22} text="要求・フロー・表へリンク" stroke={BLUE} />
  </SvgFrame>
)

const KnowledgeDocumentsIllustration: ManualIllustration = () => (
  <SvgFrame label="左の目次から、右の本文の章を開く図">
    <Box x={12} y={16} w={90} h={18} text="目次" fill={NAVY} textFill="#ffffff" />
    <Box x={12} y={40} w={90} h={20} text="1. 受注" />
    <Box x={12} y={66} w={90} h={20} text="2. 出荷" fill={BLUE_SOFT} stroke={BLUE} />
    <Box x={12} y={92} w={90} h={20} text="3. 請求" />
    <line x1={106} y1={76} x2={126} y2={76} stroke={BLUE} strokeWidth={2} />
    <polygon points="126,72 134,76 126,80" fill={BLUE} />
    <rect x={140} y={16} width={168} height={148} rx={4} fill="#ffffff" stroke={GRAY_LINE} />
    <Box x={150} y={24} w={40} h={16} text="最新" fill={BLUE_SOFT} stroke={BLUE} fontSize={8} />
    <Box x={196} y={24} w={50} h={16} text="確認済み" fill={GRAY_FILL} stroke={GRAY_LINE} fontSize={8} />
    <Box x={150} y={50} w={148} h={20} text="2. 出荷" fill={BLUE} stroke={BLUE} textFill="#ffffff" />
    <Box x={150} y={78} w={74} h={18} text="作業" fill={GRAY_FILL} />
    <Box x={224} y={78} w={74} h={18} text="担当" fill={GRAY_FILL} />
    <Box x={150} y={96} w={74} h={18} text="梱包" />
    <Box x={224} y={96} w={74} h={18} text="倉庫" />
    <Box x={150} y={114} w={74} h={18} text="送り状" />
    <Box x={224} y={114} w={74} h={18} text="営業事務" />
  </SvgFrame>
)

const RequirementsIllustration: ManualIllustration = () => (
  <SvgFrame label="要求定義のリスト図解">
    <Box x={12} y={14} w={296} h={22} text="要求一覧" fill={NAVY} stroke={NAVY} textFill="#fff" fontSize={9} />
    {['REQ-1 受注を一元管理したい', 'REQ-2 承認の遅延をなくしたい', 'REQ-3 在庫を即時に確認したい'].map(
      (t, i) => {
        const y = 46 + i * 40
        return (
          <g key={t}>
            <rect x={12} y={y} width={296} height={34} rx={4} fill={i % 2 ? GRAY_FILL : '#fff'} stroke={GRAY_LINE} />
            <circle cx={28} cy={y + 17} r={5} fill={BLUE} />
            <text x={44} y={y + 17} fill={TEXT} fontSize={8.5} dominantBaseline="central">
              {t}
            </text>
          </g>
        )
      }
    )}
  </SvgFrame>
)

const DomainsIllustration: ManualIllustration = () => (
  <SvgFrame label="領域とサブ領域のツリー（担当者・関連会議チップ）図解">
    {/* 領域 → サブ領域のツリー */}
    <Box x={12} y={14} w={150} h={26} text="受注管理（領域）" fill={NAVY} stroke={NAVY} textFill="#fff" />
    <Box x={40} y={52} w={140} h={24} text="見積（サブ領域）" fill={GRAY_FILL} />
    <Box x={40} y={86} w={140} h={24} text="出荷（サブ領域）" fill={GRAY_FILL} />
    <line x1={26} y1={40} x2={26} y2={98} stroke={GRAY_LINE} strokeWidth={1.4} />
    <line x1={26} y1={64} x2={40} y2={64} stroke={GRAY_LINE} strokeWidth={1.4} />
    <line x1={26} y1={98} x2={40} y2={98} stroke={GRAY_LINE} strokeWidth={1.4} />
    {/* 担当者チップ（RACI）と関連会議チップ */}
    <rect x={200} y={55} width={52} height={18} rx={9} fill={BLUE_SOFT} stroke={BLUE} />
    <text x={226} y={64} fill={BLUE} fontSize={7.5} textAnchor="middle" dominantBaseline="central">
      佐藤 A
    </text>
    <rect x={200} y={89} width={84} height={18} rx={9} fill="#fff" stroke={GRAY_LINE} />
    <text x={242} y={98} fill={TEXT} fontSize={7.5} textAnchor="middle" dominantBaseline="central">
      定例会議
    </text>
    <text x={160} y={146} fill={TEXT} fontSize={8} textAnchor="middle">
      担当者(RACI)・関連会議をチップで確認
    </text>
  </SvgFrame>
)

const IoTypesIllustration: ManualIllustration = () => (
  <SvgFrame label="帳票一覧（input/output）（具体データ添付・カタログ表紐付け）図解">
    <Box x={12} y={14} w={296} h={22} text="帳票一覧（input/output）" fill={NAVY} stroke={NAVY} textFill="#fff" fontSize={8.5} />
    {/* 1行（分類バッジ + カタログ表チップ） */}
    <rect x={12} y={44} width={296} height={30} rx={4} fill="#fff" stroke={GRAY_LINE} />
    <text x={24} y={59} fill={TEXT} fontSize={8.5} dominantBaseline="central">
      注文書
    </text>
    <rect x={86} y={51} width={34} height={16} rx={8} fill={BLUE_SOFT} stroke={BLUE} />
    <text x={103} y={59} fill={BLUE} fontSize={7} textAnchor="middle" dominantBaseline="central">
      帳票
    </text>
    <rect x={196} y={51} width={100} height={16} rx={8} fill="#fff" stroke={GRAY_LINE} />
    <text x={246} y={59} fill={TEXT} fontSize={7} textAnchor="middle" dominantBaseline="central">
      カタログ表: orders
    </text>
    {/* 具体データの D&D 添付ゾーン */}
    <rect x={12} y={88} width={296} height={50} rx={6} fill={GRAY_FILL} stroke={BLUE} strokeDasharray="5 4" />
    <text x={160} y={107} fill={BLUE} fontSize={8.5} textAnchor="middle">
      具体データをドラッグ＆ドロップで添付
    </text>
    <text x={160} y={123} fill="#64748b" fontSize={7.5} textAnchor="middle">
      PDF・画像など（行を展開して閲覧）
    </text>
  </SvgFrame>
)

const SystemsIllustration: ManualIllustration = () => (
  <SvgFrame label="システムマスタ（対象/周辺の区分と領域紐付け）図解">
    <Box x={12} y={14} w={296} h={22} text="システム一覧" fill={NAVY} stroke={NAVY} textFill="#fff" fontSize={9} />
    {(
      [
        ['基幹システム', '対象', BLUE, '領域: 受注管理'],
        ['会計ソフト', '周辺', '#64748b', '領域: 経理'],
      ] as const
    ).map(([name, kind, color, domain], i) => {
      const y = 48 + i * 44
      return (
        <g key={name}>
          <rect x={12} y={y} width={296} height={36} rx={4} fill={i % 2 ? GRAY_FILL : '#fff'} stroke={GRAY_LINE} />
          <text x={24} y={y + 18} fill={TEXT} fontSize={8.5} dominantBaseline="central">
            {name}
          </text>
          <rect x={120} y={y + 9} width={40} height={18} rx={9} fill={color} />
          <text x={140} y={y + 18} fill="#fff" fontSize={7.5} textAnchor="middle" dominantBaseline="central">
            {kind}
          </text>
          <text x={200} y={y + 18} fill="#64748b" fontSize={7.5} dominantBaseline="central">
            {domain}
          </text>
        </g>
      )
    })}
    <text x={160} y={156} fill={TEXT} fontSize={8} textAnchor="middle">
      対象/周辺の区分と領域への紐付けで整理
    </text>
  </SvgFrame>
)

const ConstraintsIllustration: ManualIllustration = () => (
  <SvgFrame label="制約条件/前提条件のタブ切り替えと一覧の図解">
    {/* kind タブ */}
    <rect x={12} y={14} width={92} height={22} rx={4} fill={NAVY} />
    <text x={58} y={25} fill="#fff" fontSize={8.5} textAnchor="middle" dominantBaseline="central">
      制約条件
    </text>
    <rect x={110} y={14} width={92} height={22} rx={4} fill="#fff" stroke={GRAY_LINE} />
    <text x={156} y={25} fill={TEXT} fontSize={8.5} textAnchor="middle" dominantBaseline="central">
      前提条件
    </text>
    {['法令: 個人情報は社外に出さない', '社内ルール: 承認は2段階まで'].map((t, i) => {
      const y = 48 + i * 40
      return (
        <g key={t}>
          <rect x={12} y={y} width={296} height={32} rx={4} fill={i % 2 ? GRAY_FILL : '#fff'} stroke={GRAY_LINE} />
          <circle cx={28} cy={y + 16} r={5} fill={BLUE} />
          <text x={44} y={y + 16} fill={TEXT} fontSize={8.5} dominantBaseline="central">
            {t}
          </text>
        </g>
      )
    })}
    <text x={160} y={150} fill={TEXT} fontSize={8} textAnchor="middle">
      タブで制約/前提を切り替えて管理
    </text>
  </SvgFrame>
)

const RolesIllustration: ManualIllustration = () => (
  <SvgFrame label="ロールマスタ（人/システムの区分）図解">
    {(
      [
        ['営業担当', '人', BLUE],
        ['受注システム', 'システム', NAVY],
      ] as const
    ).map(([name, kind, color], i) => {
      const x = 16 + i * 152
      return (
        <g key={name}>
          <rect x={x} y={24} width={136} height={88} rx={6} fill="#fff" stroke={GRAY_LINE} />
          <circle cx={x + 24} cy={48} r={12} fill={color} />
          <text x={x + 24} y={48} fill="#fff" fontSize={8} textAnchor="middle" dominantBaseline="central">
            {kind === '人' ? '人' : 'PC'}
          </text>
          <text x={x + 46} y={48} fill={NAVY} fontSize={9} dominantBaseline="central">
            {name}
          </text>
          <rect x={x + 12} y={72} width={56} height={18} rx={9} fill={BLUE_SOFT} stroke={BLUE} />
          <text x={x + 40} y={81} fill={BLUE} fontSize={7.5} textAnchor="middle" dominantBaseline="central">
            {kind}
          </text>
        </g>
      )
    })}
    <text x={160} y={150} fill={TEXT} fontSize={8} textAnchor="middle">
      ロールは業務フローのスイムレーンになる
    </text>
  </SvgFrame>
)

const MeetingsIllustration: ManualIllustration = () => (
  <SvgFrame label="会議マスタ（形式・所要・主催・ステータス）の表図解">
    <rect x={12} y={14} width={296} height={20} fill={NAVY} />
    {['会議名', '形式', '所要', '主催', '状態'].map((h, i) => (
      <text
        key={h}
        x={[56, 130, 180, 230, 282][i]}
        y={24}
        fill="#fff"
        fontSize={8}
        textAnchor="middle"
        dominantBaseline="central"
      >
        {h}
      </text>
    ))}
    <rect x={12} y={34} width={296} height={36} fill="#fff" stroke={GRAY_LINE} />
    <text x={56} y={52} fill={TEXT} fontSize={8} textAnchor="middle" dominantBaseline="central">
      定例会議
    </text>
    <text x={130} y={52} fill={TEXT} fontSize={8} textAnchor="middle" dominantBaseline="central">
      オンライン
    </text>
    <text x={180} y={52} fill={TEXT} fontSize={8} textAnchor="middle" dominantBaseline="central">
      60分
    </text>
    <text x={230} y={52} fill={TEXT} fontSize={8} textAnchor="middle" dominantBaseline="central">
      佐藤
    </text>
    <rect x={262} y={43} width={40} height={18} rx={9} fill={BLUE} />
    <text x={282} y={52} fill="#fff" fontSize={7.5} textAnchor="middle" dominantBaseline="central">
      開催中
    </text>
    {/* 対象ステークホルダー / 対象領域 / レビュー対象リスク のチップ */}
    {(
      [
        ['対象: 役員・現場', BLUE_SOFT, BLUE],
        ['領域: 受注管理', GRAY_FILL, TEXT],
        ['リスク: 納期遅延', '#fee2e2', '#dc2626'],
      ] as const
    ).map(([t, fill, color], i) => (
      <g key={t}>
        <rect x={12 + i * 102} y={86} width={94} height={20} rx={10} fill={fill} stroke={GRAY_LINE} />
        <text x={59 + i * 102} y={96} fill={color} fontSize={7} textAnchor="middle" dominantBaseline="central">
          {t}
        </text>
      </g>
    ))}
    <text x={160} y={140} fill={TEXT} fontSize={8} textAnchor="middle">
      行クリックで全項目を編集
    </text>
  </SvgFrame>
)

const AsisTobeIllustration: ManualIllustration = () => (
  <SvgFrame label="ASIS⇔TOBE比較（上下分割）の図解">
    {/* 上ペイン: ASIS */}
    <rect x={12} y={14} width={296} height={70} rx={4} fill="#fff" stroke="#d97706" strokeWidth={1.4} />
    <text x={26} y={28} fill="#d97706" fontSize={8} fontWeight={700}>
      ASIS（現状）
    </text>
    <Box x={40} y={40} w={70} h={26} text="受付" fill={GRAY_FILL} fontSize={8} />
    <Box x={180} y={40} w={70} h={26} text="手作業転記" fill={GRAY_FILL} fontSize={8} />
    <Arrow x1={110} y1={53} x2={178} y2={53} />
    {/* 下ペイン: TOBE */}
    <rect x={12} y={94} width={296} height={70} rx={4} fill="#fff" stroke="#059669" strokeWidth={1.4} />
    <text x={26} y={108} fill="#059669" fontSize={8} fontWeight={700}>
      TOBE（あるべき姿）
    </text>
    <Box x={40} y={120} w={70} h={26} text="受付" fill={BLUE_SOFT} fontSize={8} />
    <Box x={180} y={120} w={70} h={26} text="自動連携" fill={BLUE_SOFT} fontSize={8} />
    <Arrow x1={110} y1={133} x2={178} y2={133} />
  </SvgFrame>
)

const CharterIllustration: ManualIllustration = () => (
  <SvgFrame label="背景・目的ページの項目の図解">
    <rect x={12} y={14} width={296} height={20} fill={NAVY} />
    <text x={160} y={24} fill="#fff" fontSize={8.5} textAnchor="middle" dominantBaseline="central">
      背景・目的
    </text>
    {[
      ['背景', 'きっかけ・外部の変化・困りごと・なぜ今'],
      ['目的・成功基準', '実現すること・測れる目標・確かめ方'],
      ['人・もの・金', '1項目1行で、ASIS → TOBE → GAP と、つながる GAP 一覧の項目'],
      ['決める人', 'スポンサー・承認者（登録した人から選ぶ）'],
      ['範囲・予算', 'やること・やらないこと・予算'],
    ].map((row, i) => {
      const y = 34 + i * 28
      return (
        <g key={row[0]}>
          <rect x={12} y={y} width={78} height={28} fill={GRAY_FILL} stroke={GRAY_LINE} />
          <text x={51} y={y + 14} fill={NAVY} fontSize={8} textAnchor="middle" dominantBaseline="central">
            {row[0]}
          </text>
          <rect x={90} y={y} width={218} height={28} fill="#fff" stroke={GRAY_LINE} />
          <text x={100} y={y + 14} fill={TEXT} fontSize={8} dominantBaseline="central">
            {row[1]}
          </text>
        </g>
      )
    })}
  </SvgFrame>
)

const InquiriesIllustration: ManualIllustration = () => (
  <SvgFrame label="確認事項・ご意見（状態と回答を書ける一覧）の図解">
    <Box x={12} y={14} w={296} h={22} text="確認事項・ご意見" fill={NAVY} stroke={NAVY} textFill="#fff" fontSize={9} />
    {(
      [
        ['質問', '締め時間は何時ですか', '回答あり', '16時です'],
        ['資料', '注文書の見本をください', '回答待ち', ''],
        ['ご意見', '文字を大きくしてほしい', '対応中', '16pxにする'],
      ] as const
    ).map(([kind, title, status, answer], i) => {
      const y = 44 + i * 34
      return (
        <g key={title}>
          <rect x={12} y={y} width={296} height={30} rx={4} fill="#fff" stroke={GRAY_LINE} />
          <Box x={18} y={y + 7} w={38} h={16} text={kind} fill={BLUE_SOFT} stroke={BLUE_SOFT} fontSize={7.5} />
          <text x={62} y={y + 15} fill={TEXT} fontSize={7.5} dominantBaseline="central">
            {title}
          </text>
          <Box x={168} y={y + 7} w={46} h={16} text={status} fill={GRAY_FILL} stroke={GRAY_LINE} fontSize={7.5} />
          <Box x={220} y={y + 5} w={82} h={20} text={answer} fill="#fff" stroke={GRAY_LINE} fontSize={7.5} />
        </g>
      )
    })}
    <text x={160} y={162} fill={TEXT} fontSize={8} textAnchor="middle">
      状態と回答は一覧でそのまま書ける
    </text>
  </SvgFrame>
)

const DecisionsIllustration: ManualIllustration = () => (
  <SvgFrame label="決定の記録（前の決定から次の決定へのつながり）の図解">
    <Box x={16} y={44} w={120} h={48} text="締め時間は17時" fill={GRAY_FILL} stroke={GRAY_LINE} fontSize={8.5} />
    <text x={76} y={106} fill={TEXT} fontSize={8} textAnchor="middle">
      置き換え済み
    </text>
    <Arrow x1={138} y1={68} x2={182} y2={68} />
    <Box x={184} y={44} w={120} h={48} text="締め時間は16時" fill={BLUE_SOFT} stroke={BLUE} fontSize={8.5} />
    <text x={244} y={106} fill={BLUE} fontSize={8} textAnchor="middle">
      有効
    </text>
    <text x={160} y={142} fill={TEXT} fontSize={8} textAnchor="middle">
      理由・やめた案・決めた人・会議も一緒に残す
    </text>
  </SvgFrame>
)

const HistoryIllustration: ManualIllustration = () => (
  <SvgFrame label="変更履歴（自動記録された操作の一覧）の図解">
    <Box x={12} y={14} w={296} h={22} text="変更履歴（自動記録）" fill={NAVY} stroke={NAVY} textFill="#fff" fontSize={9} />
    {(
      [
        ['10:21 sato@…  業務フロー', '作成', '#16a34a'],
        ['11:05 suzuki@…  タスク', '更新', BLUE],
        ['13:40 sato@…  リスク', '削除', '#dc2626'],
      ] as const
    ).map(([t, action, color], i) => {
      const y = 46 + i * 40
      return (
        <g key={t}>
          <rect x={12} y={y} width={296} height={34} rx={4} fill={i % 2 ? GRAY_FILL : '#fff'} stroke={GRAY_LINE} />
          <text x={24} y={y + 17} fill={TEXT} fontSize={8} dominantBaseline="central">
            {t}
          </text>
          <rect x={252} y={y + 8} width={44} height={18} rx={9} fill={color} />
          <text x={274} y={y + 17} fill="#fff" fontSize={7.5} textAnchor="middle" dominantBaseline="central">
            {action}
          </text>
        </g>
      )
    })}
    <text x={160} y={172} fill={TEXT} fontSize={8} textAnchor="middle">
      操作すると自動で記録される（手入力は不要）
    </text>
  </SvgFrame>
)

const ObjectMapIllustration: ManualIllustration = () => (
  <SvgFrame label="オブジェクト関係性マップ（カード＋カーディナリティ）図解">
    <Box x={12} y={14} w={296} h={22} text="オブジェクト関係性マップ" fill={NAVY} stroke={NAVY} textFill="#fff" fontSize={8.5} />
    {/* オブジェクトカード3枚と関係線 */}
    <Box x={20} y={58} w={80} h={34} text="顧客" stroke="#6366f1" fontSize={8.5} />
    <Box x={130} y={58} w={80} h={34} text="注文" stroke="#10b981" fontSize={8.5} />
    <Box x={230} y={118} w={80} h={34} text="商品" stroke="#f59e0b" fontSize={8.5} />
    <line x1={100} y1={75} x2={130} y2={75} stroke={BLUE} strokeWidth={1.5} markerEnd="url(#manual-arrow)" />
    <line x1={210} y1={80} x2={240} y2={118} stroke={BLUE} strokeWidth={1.5} markerEnd="url(#manual-arrow)" />
    {/* カーディナリティチップ */}
    <rect x={102} y={62} width={26} height={12} rx={6} fill={BLUE_SOFT} stroke={BLUE} />
    <text x={115} y={68} fill={BLUE} fontSize={6.5} textAnchor="middle" dominantBaseline="central">
      1:多
    </text>
    <text x={160} y={168} fill={TEXT} fontSize={8} textAnchor="middle">
      カード間の関係とカーディナリティ（1:1 / 1:多 / 多:多）を設計
    </text>
  </SvgFrame>
)

const ErDiagramIllustration: ManualIllustration = () => (
  <SvgFrame label="ER図（点線囲み＝オブジェクト＋実テーブル）図解">
    <Box x={12} y={14} w={296} h={22} text="ER図（オブジェクト × 実テーブル）" fill={NAVY} stroke={NAVY} textFill="#fff" fontSize={8.5} />
    {/* オブジェクトの点線囲み */}
    <rect x={20} y={50} width={130} height={100} rx={6} fill="none" stroke="#6366f1" strokeDasharray="5 4" />
    <text x={30} y={62} fill="#6366f1" fontSize={7.5}>
      注文（オブジェクト）
    </text>
    {/* テーブル */}
    <Box x={32} y={72} w={104} h={26} text="orders" fontSize={8} />
    <Box x={32} y={108} w={104} h={26} text="order_items" fontSize={8} />
    <Box x={190} y={80} w={104} h={26} text="products" fontSize={8} />
    {/* FKエッジ */}
    <line x1={136} y1={121} x2={190} y2={95} stroke={BLUE} strokeWidth={1.5} markerEnd="url(#manual-arrow)" />
    <text x={160} y={168} fill={TEXT} fontSize={8} textAnchor="middle">
      点線囲み＝オブジェクト、箱＝実テーブル、矢印＝FK参照
    </text>
  </SvgFrame>
)

// ---- レジストリ本体 ----------------------------------------------------------

export const MANUAL_ENTRIES: Record<string, ManualEntry> = {
  domains: {
    key: 'domains',
    title: '領域（共通マスタ）',
    purpose:
      'ASIS/TOBE・課題・成果物を分類する「領域」を管理します。領域の下にサブ領域をぶら下げ、担当者や関連会議もチップで確認できます。',
    steps: [
      '「領域を追加」で最上位の分類軸となる領域を作成します。',
      '「サブ領域を追加」で親領域を選び、領域の下に入れ子のサブ領域を作成します。',
      '名前はクリックして直接編集し、フォーカスを外すと自動保存されます。',
      '各行の担当者チップで、その領域の担当（ステークホルダー×RACI）を確認します。',
      '関連会議チップで、その領域を対象とする会議体を確認します（編集は会議マスタ）。',
      '不要になった領域はゴミ箱アイコンで削除します（サブ領域を持つ領域は先にサブ領域を削除）。',
    ],
    Illustration: DomainsIllustration,
  },
  'io-types': {
    key: 'io-types',
    title: '帳票一覧（input/output）',
    purpose:
      '業務フローとDFDで受け渡す帳票・情報・物を、1か所にまとめます。具体データの添付や、データカタログの表との紐付けも確認できます。',
    steps: [
      '追加フォームに名前を入力し、分類（情報／物体／帳票）を選んで「追加」します。',
      '名前・説明・分類・領域はインライン編集し、フォーカスを外すと自動保存されます。',
      '行頭の「>」をクリックして展開し、具体データ（PDF・画像）を複数まとめてドラッグ＆ドロップで添付できます。フォルダ分けも可能です。',
      'Google Drive のファイルやフォルダは、URLを貼り付けて「リンク追加」で紐付けられます（フォルダはフォルダアイコンで表示）。',
      '「紐づくカタログ表」で、その帳票の中身が入るデータカタログの表を選びます（カタログ側からも選べます）。',
      '業務フロー側では、矢印が運ぶ情報やノードの入出力としてこのマスタから選択します。',
      '不要になった項目はゴミ箱で削除します（紐づく具体データも削除されます）。',
    ],
    Illustration: IoTypesIllustration,
  },
  systems: {
    key: 'systems',
    title: 'システム（共通マスタ）',
    purpose:
      '業務で使っているシステム・ツールを登録します。対象システム／周辺システムの区分と、領域への紐付けで整理します。',
    steps: [
      '上部フォームで名前と区分（対象システム／周辺システム）を入力して追加します。',
      '名前・説明はインライン編集し、フォーカスを外すと自動保存されます。',
      '区分セレクトで対象／周辺を切り替えます（アイコン色で区別されます）。',
      '領域セレクトで、そのシステムが属する領域を紐づけます（任意）。',
      '業務フローのロールや業務定義シートのシステム欄は、このマスタから選択します。',
      '不要になったシステムは削除します。',
    ],
    Illustration: SystemsIllustration,
  },
  constraints: {
    key: 'constraints',
    title: '制約条件（共通マスタ）',
    purpose:
      '設計の前提となる「制約条件（守るべき条件）」と「前提条件（成り立つと仮定する条件）」をタブで区別して管理します。',
    steps: [
      '上部のタブで「制約条件」「前提条件」を切り替えて一覧を絞り込みます。',
      '「追加」で条件を登録し、種別（制約／前提）を選びます。',
      '内容はインライン編集し、フォーカスを外すと自動保存されます。',
      '各条件は領域に紐づけられます（任意）。',
      '登録した制約・前提条件の件数は「背景・目的」のページにも出ます。',
      '不要になった条件は削除します。',
    ],
    Illustration: ConstraintsIllustration,
  },
  roles: {
    key: 'roles',
    title: 'ロール（共通マスタ）',
    purpose:
      '業務フローの担当（スイムレーン）になるロールを管理します。人／システムの区分と、システムマスタ・領域への紐付けで整理します。',
    steps: [
      '「ロール追加」でロール名（例: 顧客、受注システム）を入力して登録します。',
      '種別を 人／システム／その他 から選びます（人＝User／システム＝Server のアイコンと色で区別）。',
      '種別が「システム」のときは、共通マスタのシステム（対象／周辺）を紐付けます。',
      '各カードの編集ボタンから種別・紐付けシステム・色などを変更します。',
      'ステークホルダー管理の「役割と責任」では、ロールごとに領域・責任・KPI を定義できます。',
      '使用中フロー数を確認のうえ、不要になったロールは削除します。',
    ],
    Illustration: RolesIllustration,
  },
  meetings: {
    key: 'meetings',
    title: '会議マスタ',
    purpose:
      '定例・レビューなどの会議体を管理します。形式・所要時間・主催・ステータスのほか、対象ステークホルダー・対象領域・レビュー対象リスクを紐づけます。',
    steps: [
      '「会議体を追加」で会議名・目的を登録します。',
      'Google スライド・ドキュメント・スプレッドシートを読み込むときは、画面上部に出るアドレスを「アドレスをコピー」でコピーし、ファイル（またはフォルダ）の「共有」で閲覧者として追加します。同じ案内は「実会議」「ミーティングドキュメント」にも出ます。',
      '「ミーティングドキュメント」には、会議体ごとに開いた会議が並びます。会議を押すと議事録を読め、「Googleドキュメントを作る」で議事録入りのドキュメントをあなたのGoogleドライブに作れます。PowerPoint・Word・Excel・PDF・画像は、入れるとその場で読めます。Googleの資料がGoogleの画面で見られないときは「この画面で読む」に切り替えます。',
      '「実会議」で会議を開き、「AIでタスクと日程を作る」を押すと、議事録からやることを取り出し、マイルストーンや全体の日程を見て開始日と期限を付けた案を作ります。直してから、選んだものだけが登録されます。',
      '行クリックの編集モーダルで、頻度・曜日時間・所要時間・形式（対面／オンラインなど）を設定します。',
      '主催と対象ステークホルダーをステークホルダーマスタから、対象領域を領域マスタ（領域→サブ領域の入れ子チェック）から選びます。',
      'ステータス列のトグルで開催中／休止を切り替えます。不要になった会議体はゴミ箱アイコンで削除します。',
      'レビュー対象リスクのチップで、その会議でレビューするリスクを確認します（設定はリスク管理側）。',
    ],
    Illustration: MeetingsIllustration,
  },
  flows: {
    key: 'flows',
    title: '業務フロー（スイムレーン）',
    purpose:
      '担当（ロール）ごとのレーンに処理を並べ、矢印でつないで業務の流れを可視化します。ASIS/TOBE の見える化に使います。',
    steps: [
      '図の左上の「ロール」→「追加・編集」で担当レーンを作成し、空いている場所の右クリック →「処理ノード追加」でノードを置いてドラッグで配置します。図の上のツールバーで「選択／移動」を切り替え、選択中も Space＋ドラッグで画面を移動できます。',
      'ノードの上下左右(4辺)の接続点から相手ノードへドラッグして矢印を接続します。端点のドラッグで付け替え、途中の「＋」でノード挿入もできます。MCP や取り込みで作った矢印は、ノードの位置に合わせて出入りする辺が自動で決まります。',
      '付箋・コメント・アイコンの注釈を追加できます。ノードや付箋は選択するとハンドルが出て、マウスでリサイズできます。',
      '「整形」で自動レイアウトします。矢印が運ぶ情報（チップ）の幅も考慮して間隔が決まります。縦／横の切り替えは、手で並べた順番と間隔を保ったまま向きだけを変えます。続けて押すと元の図に戻ります。',
      'ノードの右クリックメニューから詳細フロー・プロパティ・ロール変更・削除を操作できます（ダブルクリックはプロパティ編集）。図には、使っているロールのレーンだけが出ます。ほかのレーンは、図の左上の「ロール」で選ぶと出せます。全画面表示（Esc で解除）も使えます。',
      'ノードをクリックして「画面」→「画面を紐づける」で、その工程で使う画面を選びます。続けて何枚でも選べます。「画面を表示」を押すと、工程の横に画面の画像が並び、画像を押すと全画面で見られます（← → で前後、Esc で閉じる）。並べている間は、場所と大きさは変えられません。',
      '「…」の「共有」で閲覧専用URL（一般公開／組織メンバーのみ）を発行すると、チャット上でも劣化のないプレビューを表示できます。「…」の「画像で保存（PNG）」では、図全体を高解像度で書き出します。',
      'フロー一覧ページでは、カードから「名前変更」「削除」と領域の割り当てができます。',
    ],
    Illustration: FlowsIllustration,
  },
  'asis-tobe': {
    key: 'asis-tobe',
    title: 'ASIS/TOBE管理・比較',
    purpose:
      '現状(ASIS)とあるべき姿(TOBE)の業務フローを領域ごとに管理し、互いに対応付けて上下に並べて比較します。',
    steps: [
      'ASIS管理／TOBE管理では、業務フローのカードが領域（サブ領域）ごとにグループ表示されます。',
      'カードをクリックすると、そのフローの編集画面を開きます。',
      'ASISカードの「対応TOBE」、TOBEカードの「対応ASIS」セレクタで両者を対応付けます。',
      '対応付けたカードには「ASIS⇔TOBE比較」への導線が表示されます。',
      '比較ビュー(/flows/compare)では、ASIS が上・TOBE が下の上下50/50分割で表示されます。',
      'ASISカードの「比較」から開くと、対応する TOBE フローが選ばれた状態で開きます。上部のセレクタで ASIS を選び直しても、対応する TOBE が自動で選ばれます。',
      '上の帯の全画面ボタンで、比較を画面いっぱいに広げられます（Esc で解除）。',
    ],
    Illustration: AsisTobeIllustration,
  },
  'issue-trees': {
    key: 'issue-trees',
    title: '課題ツリー',
    purpose:
      '問題から原因を掘り下げ、打ち手とタスクまでを1本のツリーでつなぎます。「なぜこのタスクをやるのか」を、いつでも上へたどれます。',
    steps: [
      '「ツリー作成」で「原因と打ち手」を選び、いちばん上に問いを置きます。GAP一覧の「課題ツリー作成」からも始められます。',
      'カードの「原因を追加」「さらに なぜ?」で、原因を掘り下げます。原因には ○×△ で確からしさを付けます。',
      'いちばん下の原因に「打ち手を追加」で打ち手を足し、採用・保留・不採用を決めます。「AIで原因」「AIで打ち手」で候補も出せます。',
      '上の「タスクのない打ち手」を押すと、打ち手を、もうあるタスクにつなぐか、新しいタスクにできます。',
      'タスクは灰色のカードで並び、状態・担当・期限が見えます。押すとタスクが開きます。上の「タスク」で隠せます。',
      '「打ち手のない原因」を押すと、まだ手を打っていない原因へ順に移れます。カードを別のカードの下へ移すときは、右の欄の「つなぎ先」で選びます。',
      '原因と打ち手を別のツリーに分けていたときは、残すほうを開き、「…」の「ほかのツリーをまとめる」で1本にします。',
      '「共有」で閲覧専用URL（公開範囲: 一般公開／組織メンバーのみ）を発行できます。チャットに貼るとツリーのプレビューが展開されます。',
    ],
    Illustration: IssueTreesIllustration,
  },
  'gap-items': {
    key: 'gap-items',
    title: 'GAP（ギャップ項目）',
    purpose:
      '現状(ASIS)とあるべき姿(TOBE)の差分を整理します。対象業務・差分・優先度を記録し、課題ツリーへつなげます。',
    steps: [
      '「GAP追加」で新しいギャップ項目を作成します。',
      '対象業務と ASIS の業務フロー、TOBE の業務フローを選択します。',
      '何がどう違うのか「差分」を文章で記述します。',
      '優先度を設定して取り組む順番を決めます。',
      '「分析」タブで内容を多面的に検討します。',
      '「課題一覧／対応表」で関連する課題とのひも付けを確認します。',
      'このGAPから「課題ツリー作成」で原因分析へ展開します。',
    ],
    Illustration: GapItemsIllustration,
  },
  dfd: {
    key: 'dfd',
    title: 'DFD（データフロー図）',
    purpose:
      '業務をデータの流れで表現します。外部実体・処理(ファンクション)・データストアの間のデータの動きを整理します。',
    steps: [
      '第1レベルでは各業務フローがファンクション(処理)として並びます。ダブルクリックすると、その業務フローだけの第2レベル(ノード単位)を同じ画面で開きます。「プロジェクト全体のDFD」で第1レベルへ戻ります。',
      '上の帯の「処理」「外部実体」「オブジェクト」を押して、箱を置きます。外部実体は、システムの外のやり取り相手です。',
      '図は何枚でも作れます。「新しいDFD」で、部門やシステムごとの図を追加します。図の名前を押すと、ほかの図に切り替わります。',
      '要素同士をつないでデータフロー(矢印)を作成します。',
      '「一覧表」に切り替えると、流れを表で確認できます。',
      '各フローに帳票（input/output）を割り当てて、やり取りされる情報を明示します。',
      '「…」の「画像で保存（PNG）」で、図全体を高解像度で書き出します。',
      '「…」の「共有」で閲覧専用URL（公開範囲: 一般公開／組織メンバーのみ）を発行できます。チャットに貼ると図のプレビューが展開されます。',
    ],
    Illustration: DfdIllustration,
  },
  'object-map': {
    key: 'object-map',
    title: 'オブジェクト関係性マップ',
    purpose:
      '業務データの「オブジェクト」（DFDのデータストアと同一マスタ）を並べ、オブジェクト間の関係とカーディナリティ（1:1 / 1:多 / 多:多）を整理します。',
    steps: [
      '「…」の「DFDのデータストアから取り込む」で、プロジェクト全体のDFDにあるデータストアをオブジェクトにします。同じ名前のものは増えません。',
      'カードをドラッグして配置します（自動保存）。2本指のスクロールか背景のドラッグで動かし、右下のバーで拡大・縮小・全体表示・全画面にします（Esc で解除）。',
      'カードにマウスを乗せると4辺に丸ノブが出ます。ノブをドラッグして相手カードで離すと関係線が引けます（「関係線を追加」の2クリック接続も可）。',
      '関係線をクリックすると、件数の対応（1:1 / 1:多 / 多:多）・ラベル・線の形・つなぐ辺を変えたり、削除したりできます。',
      'カードをクリックすると右パネルで詳細編集と「所属テーブル」の付け外しができます。',
      '付箋・メモ・囲みを置けます。領域を付けた囲みに入れたオブジェクトは、自動でその領域に入ります。',
      '「…」の「AIで生成」で、文章や Mermaid の erDiagram からまとめて作れます。',
      '「…」の「共有」で閲覧専用URL（一般公開／組織のみ）を発行できます。チャット貼付でプレビューが展開されます。',
    ],
    Illustration: ObjectMapIllustration,
  },
  'er-diagram': {
    key: 'er-diagram',
    title: 'ER図',
    purpose:
      'オブジェクト（点線囲み）と実テーブル（データカタログ）を重ねて、データ構造の実装レベルを俯瞰します。FK参照はエッジで表示されます。',
    steps: [
      'オブジェクト関係性マップで設計した骨格が、点線囲み（オブジェクト）として表示されます。',
      'データカタログのテーブルは、紐づくオブジェクトの囲みの中に箱として並びます。',
      'テーブル同士のFK（外部キー）参照が矢印エッジで自動描画されます。',
      'テーブルやオブジェクトをドラッグして配置を整えます（位置は自動保存）。「全画面」で画面いっぱいに広げられます（Esc で解除）。',
      'テーブルの中身（カラム定義）の編集はデータカタログ側で行います。',
      'オブジェクトへのテーブル紐付けは、オブジェクト関係性マップの右パネルで行います。',
    ],
    Illustration: ErDiagramIllustration,
  },
  tasks: {
    key: 'tasks',
    title: 'タスク管理',
    purpose:
      '対応すべきタスクを状態・優先度・担当・期日・進捗で管理します。一覧／カンバンで運用し、打ち手や調査ノードと連携します。',
    steps: [
      '「タスク追加」で状態・優先度・担当・期日・進捗を入力します。',
      '親タスクの下にサブタスクを作り、階層で整理します。',
      '「一覧」と「ボード(カンバン)」を切り替えて表示します。',
      'カンバンではカードを別の列へドラッグして状態を変更します。',
      '各タスクにコメントや添付ファイルを追加します。',
      'WBS・ガント表示で日程と進捗を俯瞰します。担当者は名前から色分けされたアバターで表示されます。',
      '課題ツリーの打ち手／調査ノードから作ったタスクと相互に連携します。',
      'タスク詳細では、論点（イシューノード）・リスクに加えて GAP（課題）にも紐付けられます。',
    ],
    Illustration: TasksIllustration,
  },
  'tasks-gantt': {
    key: 'tasks-gantt',
    title: 'WBS / ガントチャート',
    purpose:
      '左の表と右のタイムラインで計画を編集します。スケジュールの調整、遅れの把握、エピックやスプリントでの整理に使います。',
    steps: [
      '表のセルをクリックすると、その場でステータス・担当者・エピック・スプリントなどを変更できます。行をドラッグすると並べ替え、行の中央に重ねて離すと子タスクになります。',
      'バーをドラッグして日程を、両端で期間を、下の丸で進捗を変更します。日程が空の行はドラッグでバーを描けます。',
      'バー右端の丸を別のバーへドラッグすると依存（先行→後続）が引けます。矢印をクリックすると種類（FS/SS/FF/SF）とラグの変更・削除ができます。先行が延びると、重なった後続は自動で後ろへずれます。',
      '上のタブがビューです。「エピック別」「スプリント別」「担当者別」が最初からあり、「＋」で追加、ダブルクリックで名前を変更できます。絞り込み・グループ・並べ替え・列はビューごとに自分用として保存されます。',
      '行のチェックボックスで複数選択すると（Shift＋クリックで範囲選択）、下のバーからスプリントや担当者をまとめて変更できます。',
      '「…」の「今の日程をベースラインに記録」で、計画時の日程を残せます。残すと、以後のずれが灰色の線と「＋◯日」で表示されます。「表示」の「クリティカルパス」は、遅れると全体が遅れる作業を赤で示します。',
      '開始日と期限が同じ日のタスクにマイルストーン名を付けると ◆ で表示されます。親タスクの期間は子タスクに合わせて自動で決まります。',
      'バーやタスク名の横のボタンで右側に詳細が開きます。上の帯で「日／週／月／四半期」と全画面を切り替えられます（Esc で解除）。',
    ],
    Illustration: TasksGanttIllustration,
  },
  'crud-matrix': {
    key: 'crud-matrix',
    title: 'CRUD表',
    purpose:
      '機能を洗い出し、ロールや業務ごとにデータの作成/参照/更新/削除(CRUD)権限を整理します。設計の抜け漏れ検出に使います。',
    steps: [
      '上のタブで見方を切り替えます。まず「機能の洗い出し」で、対象となる機能を書き出します。',
      '「ロール×CRUD」で役割ごとの権限を設定します。',
      '「業務×CRUD」で業務ごとのデータ操作を整理します。',
      '「API×ロール」「ステータス×ロール」など別の切り口でも確認します。',
      'セルをクリックして C/R/U/D の付与・解除を切り替えます。',
      '「権限チェック」に切り替えると、食い違い（例: 参照できないのに更新できる）の一覧が出ます。',
    ],
    Illustration: CrudMatrixIllustration,
  },
  'stakeholder-management': {
    key: 'stakeholder-management',
    title: 'ステークホルダー管理',
    purpose:
      '関係者を内部／外部に分けて把握し、影響度×支持度のマトリクスや RACI で巻き込み方を設計します。関心ごとや会議体、役割分担も管理します。',
    steps: [
      '「ステークホルダー」タブで関係者を登録し、側（内部／外部）を設定します。一覧は外部→内部のセクションで表示されます。',
      '影響度×支持度のマトリクス上にカードを配置し、カードをクリックすると全項目を編集できます。',
      'RACIマトリクス（領域×人）のセルをクリックして R→A→C→I→なし を切り替えます。A が不在／複数の領域行には警告アイコンが出ます。',
      '人の名前をクリックすると人単位ビュー（詳細サイドパネル）が開き、その人の担当領域・参加会議をまとめて確認できます。',
      '「役割と責任」でロールごとに領域・責任・意思決定範囲・関心KPIを定義します。',
      '「関心ごと」「会議・報告」タブで、関心マトリクスと会議体・報告連絡を設計します。',
    ],
    Illustration: StakeholderIllustration,
  },
  'risk-management': {
    key: 'risk-management',
    title: 'リスク管理',
    purpose:
      'プロジェクトで起きるかもしれないことを洗い出し、大きさ・対応策・担当を決めて見守ります。',
    steps: [
      '「自動の点検」を見ます。開くだけで、期限切れの確認事項、担当のいないタスク、仮のままの決定などが並びます。押すと中身と最初の一歩が見え、「リスクに登録」で残せます。',
      '「AIで洗い出す」を押すと、記録から候補を根拠つきで出します。会議を1つ選んだり、議事録を貼り付けたりもできます。選んだものだけが登録されます。',
      '記録が少ないときは「質問に答えて見つける」で、「はい・いいえ・わからない」と答えるだけで候補が出ます。自分で書くときは、右上の「リスクを追加」を押すか、一覧のいちばん上の行に書いて Enter を押します。',
      '起きやすさと影響の大きさ（それぞれ1〜5）で、大きさ（大・中・小）が決まります。空いているものは「空欄を AI で埋める」で案を出し、確かめて選びます。',
      '「いま見るもの」には、対応策がない、担当が決まっていない、期限を過ぎているものが出ます。押すと、その分だけを一覧に出します。',
      '行を押して編集し、「保存して対応タスクを作る」で、対応をタスク管理に入れます。',
      '週に1回「見直しを始める」を押し、1件ずつ「変わらない・大きくなった・終わった」を選びます。',
      '細かく探すときは「くわしく絞り込む」、種別の追加や変更は、いちばん下の「種別を編集する」を使います。',
    ],
    Illustration: RiskIllustration,
  },
  catalog: {
    key: 'catalog',
    title: 'データカタログ',
    purpose:
      '既存システムのテーブル構造を取り込み、データ資産を一覧化します。DB直結またはスキーマ貼り付けから AI解析で整理します。',
    steps: [
      'DBに直接接続するか、スキーマ(DDL等)を貼り付けます。',
      '「AI解析」を実行してテーブル・カラムを自動で読み取ります。',
      'テーブル一覧から各テーブルの内容を確認します。',
      'テーブルを開いてカラムの説明や用途を補記します。',
      '参考マスタを使って項目の意味づけを補完します。',
      '整理した結果を DFD やカタログとして活用します。',
    ],
    Illustration: CatalogIllustration,
  },
  'business-definition': {
    key: 'business-definition',
    title: '業務定義シート',
    purpose:
      'すべての業務フローの定義（目的・担当・INPUT・DO・OUTPUT・頻度・システム）を、1行ずつ見比べます。',
    steps: [
      '1行が1つの業務フローです。親の業務フローの下に、中の詳しい業務フローが並びます。',
      '担当・INPUT・DO・OUTPUT・システムは、フロー図とマスタから出しています。図を直すと、ここも変わります。',
      '目的と頻度は、この表に書けます。欄を離れると保存します。',
      '業務フロー名を押すと「個別定義」が開きます。工程ごとの担当・INPUT・OUTPUT・画面・説明が並び、そこで直すとフロー図も変わります。',
      '個別定義で帳票の名前を押すと、見本のファイルを見て、足せます。図に描けない例外処理や暗黙知、写真・資料もここに残します。',
      '「情報の地図」では、どの情報をだれが作り、使い、直すかを、フロー図と CRUD 表から出します。承認など図から分からない印だけ、マスを押して足します。',
      '「確かめること」に、2か所で作っているもの、作ったあと使わないもの、どこで作るか分からないものが出ます。',
    ],
    Illustration: BusinessDefinitionIllustration,
  },
  roadmap: {
    key: 'roadmap',
    title: 'ロードマップ',
    purpose:
      'TOBE打ち手や GAP をフェーズ列（初期値: 3ヶ月／1年／3年）に割り当て、改善の進め方を時間軸で計画します。フェーズ列は自由に編集できます。',
    steps: [
      '「表示」で TOBE打ち手／GAP／両方 を切り替えます（選択は保存されます）。',
      'カードはカード全体を掴んでドラッグでき、別のフェーズ列へドロップして振り分けます。',
      'フェーズ列は自由に編集できます。列名クリック（または鉛筆）で改名、「＋フェーズ追加」で追加、←/→で並べ替え、ゴミ箱で削除（カードは未分類へ）。',
      '領域フィルタで領域（親子）を絞り込み、「領域ごとにグループ表示」で列内を領域見出しで束ねます。',
      'TOBE打ち手カードの「GAP n件」バッジをクリックすると、紐づく GAP を展開して確認できます。',
      'GAPカードでは期日／目標とメモを入力できます（各列で優先度→並び順にソート）。',
      '変更は自動保存されます。右上の「戻す」か ⌘Z（Windows は Ctrl+Z）で戻せます。',
    ],
    Illustration: RoadmapIllustration,
  },
  requirements: {
    key: 'requirements',
    title: '要求定義',
    purpose:
      'ステークホルダーから出てきた要求を登録し、整理・分類します。後続の要件定義のインプットになります。',
    steps: [
      '「要求を追加」で新しい要求を登録します。「AIで生成」に要望の文章を貼ると、親子の要求に分けて足せます。',
      'タイトルと説明に、誰が何をできるようになればよいかを具体的に書き、タイプと優先度を選びます。',
      '大きな要求は、行の「＋」で子要求に分けます。',
      '行にカーソルを合わせて鉛筆を押すと、内容・優先度・状態（下書き→レビュー中→承認済→実装済→検証済）を直せます。',
      '画面一覧や確認事項では、要求の番号（例: REQ-001）を書いて、この要求とつなげます。',
    ],
    Illustration: RequirementsIllustration,
  },
  charter: {
    key: 'charter',
    title: '背景・目的',
    purpose:
      'なぜやるのか（背景）・何を達成するのか（目的）・何をもって成功とするか（成功基準）に、会社の人・もの・金のいまと目標、範囲と予算を加えて、1ページで管理します。',
    steps: [
      '「背景」「目的」「成功基準」は、上の「まとめ」に全体の文章を、下の小さな欄に中身を分けて書きます。入力欄から離れると自動で保存されます。',
      '「測れる目標」と「成功基準の表」は、Excel のように使えます。セルを選んで打つと書き換わり、Excel からまとめて貼り付けもできます。',
      '「人・もの・金」の表に、1項目を1行で、会社のいま（ASIS）・めざす状態（TOBE）・その差（GAP）を書きます。',
      '「判定する人」（セルの右の「▼」）と「スポンサー・承認者」は、ステークホルダー管理に登録した人から選びます。人の追加と編集は、ステークホルダー管理の画面でします。',
      '「範囲・予算」に、やること・やらないこと・予算を書きます。要求・制約・リスクなどは、その下の一覧から各画面を開いて管理します。',
      '「関連資料」に企画書・現状資料などのファイルをドラッグ＆ドロップで添付します（全形式・複数可）。',
      '画面上部の「2/5」のような数で、書いた欄の数が分かります。すべて埋める必要はありません。',
      '関係者と合意したら、キックオフや迷ったときの判断のよりどころとして見返します。',
    ],
    Illustration: CharterIllustration,
  },
  inquiries: {
    key: 'inquiries',
    title: '確認事項・ご意見',
    purpose:
      'お客様や関係者に聞くこと（質問・資料の依頼・決めてほしいこと）と、もらったご意見・要望を1つの表で管理します。',
    steps: [
      '「追加」で1件ずつ、「まとめて追加」で Excel・CSV の表や箇条書きから足します。番号（ref）が同じものは更新になります。',
      '上のタブで種類を切り替え、状態や部署の件数を押して絞り込みます。「期限切れ」だけを出すこともできます。',
      '状態と回答は一覧でそのまま書けます。欄の外を押すと保存され、回答を書くと「回答あり」になります。',
      '「メールに貼る文」で、相手ごとの文を作ってコピーします。このアプリからメールは送られません。',
      '回答が決まりごとになったら「決定の記録にする」を押すと、決定の記録に残せます。',
      'ご意見は「対応の内容」を書きます。見送るときは状態を「見送り」にして理由を書きます。',
      '「Excel」で、いま見えている内容を書き出します。ご意見のタブでは、お客様に見せる対応表になります。',
    ],
    Illustration: InquiriesIllustration,
  },
  decisions: {
    key: 'decisions',
    title: '決定の記録',
    purpose:
      '決めたことを、理由・やめた案・決めた人と一緒に残します。あとから「なぜこうなったか」をたどれます。',
    steps: [
      '「追加」で、決めたこと・理由・やめた案・決めた人・決めた日を残します。',
      '確認事項の「決定の記録にする」や、実会議（議事録）の決定事項からも作れます。',
      '一覧は新しい順です。状態（有効／仮／置き換え済み）と言葉で絞り込めます。',
      '行を押すと、くわしい内容と、決定の移り変わり（前の決定・次の決定）が見られます。',
      '決め直したときは「新しい決定で置き換える」を押します。前の決定は自動で「置き換え済み」になります。',
    ],
    Illustration: DecisionsIllustration,
  },
  history: {
    key: 'history',
    title: '変更履歴',
    purpose:
      'プロジェクト内で行われた作成・更新・削除の操作が自動で記録されます。「いつ・誰が・何を」変更したかを後から確認できます。',
    steps: [
      'この画面は自動記録です。各画面で作成・更新・削除を行うと、その操作が自動でここに残ります（手動での登録は不要）。',
      '一覧は新しい順に、時刻・操作者・対象・アクション（作成／更新／削除）・内容を表示します。',
      '「対象種別」プルダウンで、業務フロー・タスクなど対象を絞り込みます。',
      '「アクション」プルダウンで、作成／更新／削除を絞り込みます。',
      '最新の操作を反映するには「更新」ボタンを押します。',
      'グレーで打ち消し表示されている行は、失敗した（エラーになった）操作です。',
    ],
    Illustration: HistoryIllustration,
  },
  screens: {
    key: 'screens',
    title: '画面一覧',
    purpose: 'システムの画面を一覧にし、1画面ごとに「何のための画面か・何があるか・何ができるか」を書きます。',
    steps: [
      '画面 ID（例: S-01）と画面名を入れて「追加」を押します。画面 ID を空にすると、次の番号が付きます。',
      '画面名を押すと仕様が開きます。目的・項目・操作・決まりごとを書きます。入力欄から離れると保存されます。',
      '「決まっていないこと」に書いた数が、一覧の「未決」に出ます。',
      '「関係する資料」に、使う人・要求・業務フロー・表の名前を足します。この案件にある名前は、押すとその資料が開きます。',
      '「画像をまとめて登録」で画像を選ぶと、ファイル名の頭の画面 ID（例: S-01_一覧.png）で自動で振り分けます。合わないものは、画面を選んでください。',
      '仕様の画像を押すと全画面で開きます。画面の URL を書いておくと、同じ URL をつないだ業務フローの工程にも、この画像が出ます。',
      '一覧は、文字・状態・使う人で絞り込めます。見出しを押すと並べ替わります。',
      'ファイルの書き出し・取り込みもできます。取り込み元の番号が同じ画面は、増えずに更新されます（画像は含みません）。',
    ],
    Illustration: ScreensIllustration,
  },
  'knowledge-documents': {
    key: 'knowledge-documents',
    title: '文書を読む',
    purpose: '取り込んだ文書を、見出し・表・箇条書きのついた全文で読みます。資料の日付・版・出どころ・確かさも分かります。',
    steps: [
      '一覧で題名を押すと、全文が開きます。',
      '目次の章を押すと、その章に移ります。URL をそのまま送ると、相手も同じ章を開けます。',
      '一覧の「全文から探す」で、文書の中まで探せます。見つかった章を押すと、その場所が開きます。',
      '「資料の情報を直す」で、日付・版・最新か旧版か・出どころ・確かさを書きます。',
      '章の見出しの鉛筆を押すと、その章だけを直せます。全部を直すときは「全文を直す」を押します。',
      'ほかの人が先に直していたときは、保存せずに知らせます。書いた内容は画面に残ります。',
    ],
    Illustration: KnowledgeDocumentsIllustration,
  },
}

export type ManualFeatureKey = keyof typeof MANUAL_ENTRIES

/** キーが未登録なら undefined を返す安全なアクセサ。 */
export function getManualEntry(key: string): ManualEntry | undefined {
  return MANUAL_ENTRIES[key]
}
