import { button, c, dialog, dialogButton, go, l, pause, points, ring, t } from '../dsl.mjs'

const uses = points('ナレッジ取り込みを使う場面', ['渡された資料が多く、読み切れない', '資料ごとに違う言葉のつながりを知りたい', '担当が替わっても、中身をたどれるようにしたい'])
/** 一覧の中の、1回分の取り込み。 */
const batch = (name) => t(name, { tag: 'main a' })
const inDialog = (text, more) => t(text, { tag: '[role="dialog"] label, [role="dialog"] span, [role="dialog"] div', ...more })
const file = (name) => t(name, { tag: '[role="dialog"] label' })
const row = (name) => t(name, { tag: 'main tbody tr' })
const node = (text) => t(text, { tag: 'main div, main text' })

export default {
  purpose: '資料をまとめて読み込み、用語・人・システムの関係をAIが取り出します。取り込みの作り方と、失敗の直し方を説明します。',
  // プロジェクトの資料の一覧に出すための、見本の3件（ファイルの中身は無く、名前と大きさだけ）
  prepare: async (ctx) => {
    const files = [
      ['発注ミスの記録.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 48_200],
      ['在庫の数え方.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 36_900],
      ['取引基本契約書_解除済み.pdf', 'application/pdf', 612_000],
    ]
    for (const [filename, mimeType, size] of files) {
      await ctx.attach(`/projects/${ctx.id}/attachments`, { filename, mimeType, data: Buffer.alloc(size) })
    }
  },
  chapters: [
    {
      title: 'ナレッジ取り込みでできること',
      video: [
        ['ナレッジ取り込みの使い方を、くわしく説明します。', go('/knowledge/ingestion')],
        ['ナレッジは、仕事に役立つ知識のことです。ここでは、資料から集めます。', ring(t('ナレッジ取り込み', { tag: 'main h1' }))],
        ['資料を渡すと、AIが読んで、用語や人、システムの名前を取り出します。', async (s) => { await s.trace([batch('仕入先・連携の資料'), batch('現状調査の資料')], { ms: 900, stay: 700 }) }],
        ['取り出した言葉は、線でつながった図になります。これを、ナレッジグラフと呼びます。', async (s, ctx) => { await s.open(`${ctx.base}/knowledge/graph`); await s.settle(100); await s.look(node('有効在庫'), 1.6, { at: [0.5, 0] }) }],
        ['使う場面は、大きく3つあります。', uses(0)],
        ['1つめは、渡された資料が多くて、すぐには読み切れないときです。', uses(1)],
        ['2つめは、資料ごとに違う言葉の、つながりを知りたいときです。', uses(2)],
        ['3つめは、担当が替わっても、中身をたどれるようにしたいときです。', uses(3)],
      ],
    },
    {
      title: '一覧の読み方',
      video: [
        ['まず、一覧の読み方です。これまでに取り込んだものが、ここに並びます。', async (s, ctx) => { await s.open(ctx.base); await s.settle(300) }],
        ['左のメニューの「ナレッジ」にある、「ナレッジ取り込み」を開きます。', async (s) => { await s.menu('ナレッジ取り込み') }],
        ['1つの枠が、1回分の取り込みです。この画面では「バッチ」と呼びます。', ring(batch('仕入先・連携の資料'))],
        ['名前の横に、「完了」や「一部失敗」といった、今の状態が出ます。', async (s) => { await s.look(batch('仕入先・連携の資料'), 1.6, { at: [0.2, 0.3] }); await s.ring(t('一部失敗', { tag: 'main a span' })) }],
        ['右側は、資料の数です。3件のうち、2件が終わり、1件が失敗しています。', async (s) => { await s.look(t('全 3 件', { tag: 'main a div', nth: -2 }), 1.8, { at: [0.8, 0.3] }); await s.ring(t('失敗 1', { tag: 'main a div', nth: -1 })) }],
      ],
    },
    {
      title: '新しい取り込みを作る',
      video: [
        ['では、新しい取り込みを作ってみます。', null],
        ['右上の「新規バッチ」を押します。', async (s) => { await s.click(button('新規バッチ'), { ms: 800 }); await s.settle(200) }],
        ['名前は、後で見て分かるものにします。「発注ミスの調査資料」としました。', async (s) => { await s.fill(l('業務資料'), '発注ミスの調査資料', 110) }],
        ['資料は、この枠に入れます。まとめて入れてもかまいません。', async (s) => { await s.look(dialog, 1.22, { at: [0.5, 0.4] }); await s.ring(inDialog('ファイルをドロップ', { nth: -1 })) }],
        ['PDF、画像、Excel、Word、文字だけのファイルを読み込めます。', ring(inDialog('テキスト / ZIP', { nth: -1 }))],
        ['ZIPは、1つにまとめたファイルのことです。自動で開いて、中を読みます。', ring(inDialog('テキスト / ZIP', { nth: -1 }))],
        ['1回に入れられるのは、最初の設定で200件までです。多いときは分けてください。', ring(inDialog('ファイルをドロップ', { nth: -1 }))],
        ['下には、このプロジェクトに置いてある資料が並びます。', async (s) => { await s.trace([file('取引基本契約書_解除済み.pdf'), file('発注ミスの記録.xlsx')], { ms: 700, stay: 400 }) }],
        ['「背景・目的」やタスクに付けた資料も出るので、入れ直さずに選べます。', async (s) => { await s.click(file('発注ミスの記録.xlsx'), { ms: 800 }); await pause(400)(s); await s.click(file('在庫の数え方.docx'), { ms: 700 }) }],
        ['隣の「Google Drive」からも選べますが、先に管理の担当者の設定が要ります。', ring(t('Google Drive', { tag: '[role="tab"]' }))],
      ],
    },
    {
      title: 'AIの使い方を決める',
      video: [
        ['始める前に、AIの使い方を決めます。', null],
        ['「AI 抽出」は、用語や関係を取り出す働きです。使うと料金がかかります。', async (s) => { await s.look(inDialog('AI 抽出', { nth: -1 }), 1.6, { at: [0.3, 0.5] }); await s.ring(inDialog('AI 抽出', { nth: -1 })) }],
        ['外すと、文章だけを残します。まず保管だけしたいときに向いています。', ring(inDialog('原本テキストのみ', { nth: -1 }))],
        ['その下は、画像や、紙を写した資料の文字を読む設定です。', ring(inDialog('画像解析', { nth: -1 }))],
        ['AIの種類も選べます。迷ったら、最初のままで進めてください。', async (s) => { await s.look(c('#batch-model'), 1.5, { at: [0.4, 0.6] }); await s.ring(c('#batch-model')) }],
        ['選んだ数を見てから、「取り込みを開始」を押します。', async (s) => { await s.look(null); await s.ring(inDialog('選択中', { nth: -1 })); await pause(1300)(s); await s.ring(dialogButton('取り込みを開始')) }],
        ['資料の中身はAIに送られます。社外に出せない資料は、先に確かめてください。', ring(dialogButton('取り込みを開始'))],
      ],
    },
    {
      title: '進み具合を見る',
      video: [
        ['始めると、そのまま、進み具合の画面に移ります。どこまで読めたのかが、ここで分かります。', async (s, ctx) => { await s.open(`${ctx.base}/knowledge/ingestion`); await s.click(batch('仕入先・連携の資料'), { ms: 100 }); await s.settle(300) }],
        ['ここでは、前に取り込んだ「仕入先・連携の資料」で説明します。', ring(t('仕入先・連携の資料', { tag: 'main h1' }))],
        ['1行が、1つの資料です。どこまで進んだかが、線の長さで分かります。', async (s) => { await s.look(c('main table'), 1.22); await s.trace([t('在庫データ項目定義書', { tag: 'main td' }), t('仕入先EDI対応調査', { tag: 'main td' })], { ms: 500, stay: 250 }) }],
        ['読めない種類のファイルは、「スキップ」と出て、飛ばされます。', ring(t('状態', { exact: true, tag: 'main th' }))],
        ['動いている間は、数秒おきに、表示が自動で新しくなります。', ring(c('main table'))],
        ['資料が多いと、時間がかかります。別の画面で仕事を続けてもかまいません。', async (s) => { await s.look(null); await s.trace([t('背景・目的', { exact: true, tag: 'aside a' }), t('取り込み一覧へ', { tag: 'main a' })], { ms: 700, stay: 300 }) }],
      ],
    },
    {
      title: '失敗した資料を直す',
      video: [
        ['次は、失敗した資料の直し方です。', null],
        ['赤い「失敗」の行を見つけたら、右の端のほうにある、丸い印を押します。', async (s) => { await s.look(c('main table'), 1.22); await s.ring(row('取引基本契約書.pdf')); await s.click(l('エラー詳細'), { ms: 800 }); await s.settle(100) }],
        ['理由が出ました。ファイルにパスワードがかかっていて、読めなかったようです。', async (s) => { await s.ring(t('パスワードがかかっている', { tag: 'main td, main td div', nth: -1 })) }],
        ['この場合は、やり直しても、同じファイルを読むので、また失敗します。', ring(l('リトライ', { within: 'main tbody' }))],
        ['パスワードを外したファイルを用意して、新しいバッチで取り込んでください。', async (s) => { await s.point(t('取り込み一覧へ', { tag: 'main a' }), { ms: 900 }); await s.ring(t('取り込み一覧へ', { tag: 'main a' })) }],
        ['通信が切れたなど、一時的な失敗なら、「全リトライ」でまとめてやり直せます。', ring(t('全リトライ', { tag: 'main button' }))],
        ['途中で止まったままのときは、「再開」を押すと、終わっていない資料だけを動かします。', ring(t('再開', { exact: true, tag: 'main button' }))],
        ['終わった資料は、そのまま残ります。最初から全部をやり直す必要はありません。', async (s) => { await s.trace([t('在庫データ項目定義書', { tag: 'main td' }), t('仕入先EDI対応調査', { tag: 'main td' })], { ms: 600, stay: 400 }) }],
      ],
    },
    {
      title: '取り込んだ後にすること',
      video: [
        ['取り込みが終わったら、結果を見ます。何が取り出されたのかを、確かめるためです。', go('/knowledge/graph')],
        ['「ナレッジグラフ」では、四角が用語や人、線がその関係を表します。', async (s) => { await s.click(l('全体表示'), { ms: 800 }) }],
        ['四角を押すと、右側に、説明と、もとになった資料が出ます。', async (s) => { await s.click(node('有効在庫'), { ms: 800 }); await s.settle(200); await s.look(t('出典文書', { tag: 'main h3, main h4, main div, main p' }), 1.7) }],
        ['AIは、読み違えることがあります。大事な言葉は、元の資料と見比べてください。', ring(t('出典文書', { tag: 'main h3, main h4, main div, main p' }))],
        ['間違いは、「ナレッジ一覧編集」の画面で直せます。', async (s, ctx) => { await s.look(null); await s.open(`${ctx.base}/knowledge/list`); await s.ring(l('編集', { within: 'main tbody', nth: 0 })) }],
        ['内容ごとにバッチを分けておくと、後から結果を確かめやすくなります。', async (s, ctx) => { await s.open(`${ctx.base}/knowledge/ingestion`); await s.trace([batch('仕入先・連携の資料'), batch('現状調査の資料')], { ms: 700, stay: 400 }) }],
        ['最初は、中身をよく知っている資料で試すと、結果が正しいかどうかを判断しやすくなります。', ring(button('新規バッチ'))],
        ['ナレッジ取り込みの説明は、以上です。まず、手元の資料を1つ、取り込んでみてください。', async (s) => { await s.trace([batch('仕入先・連携の資料'), button('新規バッチ')], { ms: 900, stay: 600 }) }],
      ],
    },
  ],
}
