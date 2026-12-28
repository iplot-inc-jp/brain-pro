import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WORK } from '../../lib/common.mjs'
import { button, c, dialog, dialogButton, go, l, pause, points, ring, t } from '../dsl.mjs'

const uses = points('背景・目的を使う場面', ['始まりに、関係者の認識を合わせる', '新しい要望を、やるかどうか決める', '途中から入った人に、いきさつを伝える'])
const tips = points('続けて使うコツ', ['分かる所から書いて、足していく', '会議の始めに開く', '変えたときは、理由を伝える'])
/** 上に並ぶ、見出しと書いた数。押すとその場所へ移る。 */
const step = (id) => c(`main nav a[href="#${id}"]`)
/** 入力欄。名前で探す。 */
const field = (name) => c(`main textarea[aria-label="${name}"]`)
const cell = (kind, state) => field(`${kind}の${state}`)
const pickPerson = (name) => c(`main select[aria-label="${name}"]`)
const heading = (id) => c(`main #${id} h2`)
/** 見出しを押して、その場所まで進む。 */
const jump = (id) => async (s) => { await s.look(null); await s.click(step(id), { ms: 700 }); await s.settle(300) }
const materials = t('関連資料', { exact: true, tag: 'main h2' })
const drop = t('ファイルをドラッグ', { tag: 'main span' })

/** 押すと開く「ファイルを選ぶ窓」に、その場で作った小さなファイルを渡す。 */
const pick = async (s, target, name, body, ms = 800) => {
  const path = join(mkdtempSync(join(tmpdir(), 'guide-')), name)
  writeFileSync(path, body)
  const [chooser] = await Promise.all([s.page.waitForFileChooser(), s.click(target, { ms })])
  await chooser.accept([path])
  await s.settle(200)
}

export default {
  purpose: 'なぜ始めるのか、何を目指すのかを書いておく画面です。書く順番と、人・もの・金の整理、関わる人の決め方を説明します。',
  // 関連資料の見本と、まだ決まっていない役割。画像は、撮影の道具が用意する架空の画面（orders-new.png）を使う
  prepare: async (ctx) => {
    const files = [
      ['発注業務改善_企画書.pdf', 'application/pdf', Buffer.alloc(842_000)],
      ['いまの発注画面.png', 'image/png', readFileSync(join(WORK, 'demo/orders-new.png'))],
    ]
    for (const [filename, mimeType, data] of files) {
      await ctx.attach(`/projects/${ctx.id}/attachments`, { filename, mimeType, data })
    }
    // スポンサーと承認者は、動画の中で選ぶ
    await ctx.put(`/projects/${ctx.id}/charter`, { sponsorStakeholderId: null, approverStakeholderId: null })
  },
  chapters: [
    {
      title: '背景・目的でできること',
      video: [
        ['背景・目的の使い方を、くわしく説明します。', go('/background')],
        ['なぜ始めるのか、何を目指すのかを、言葉にしておく画面です。', async (s) => { await s.trace([field('背景のまとめ'), step('purpose')], { ms: 600, stay: 700 }) }],
        ['会社の人や物、お金の様子と、関わる人も、ここにまとめます。', async (s) => { await s.trace([step('resources'), step('stakeholders'), step('scope')], { ms: 600, stay: 500 }) }],
        ['プロジェクトが進むと、最初の話は忘れられがちです。戻ってくる場所を作っておきます。', ring(t('背景・目的', { tag: 'main h1' }))],
        ['使う場面は、大きく3つあります。', uses(0)],
        ['1つめは、始まりに、関係者の認識を合わせるときです。', uses(1)],
        ['2つめは、新しい要望が出て、やるかどうかを決めるときです。', uses(2)],
        ['3つめは、途中から入った人に、いきさつを伝えるときです。', uses(3)],
      ],
    },
    {
      title: '画面の読み方',
      video: [
        ['まず、画面の読み方です。', async (s, ctx) => { await s.open(ctx.base); await s.settle(300) }],
        ['左のメニューの上のほうにある、「背景・目的」を開きます。', async (s) => { await s.menu('背景・目的') }],
        ['上には、6つの見出しと、どこまで書いたかの数が並びます。', async (s) => { await s.trace([step('background'), step('purpose'), step('success'), step('resources'), step('stakeholders'), step('scope')], { ms: 350, stay: 250 }) }],
        ['見出しを押すと、その場所まで進みます。', async (s) => { await s.click(step('resources'), { ms: 700 }); await s.settle(300); await s.ring(heading('resources')) }],
        ['書いた内容は、入力欄の外を押すと、自動で保存されます。保存のボタンはありません。', async (s) => { await s.click(step('background'), { ms: 700 }); await s.settle(300); await s.ring(field('背景のまとめ')) }],
        ['全部を埋めなくても、かまいません。分かる所から書いて、足していきます。', async (s) => { await s.trace([field('きっかけ・経緯'), field('なぜ今やるのか')], { ms: 600, stay: 900 }) }],
      ],
    },
    {
      title: '「背景」を書く',
      video: [
        ['それでは、「背景」から見ていきます。始める理由を書く所です。', go('/background')],
        ['いちばん上の「まとめ」には、全体の話を、3行くらいで書きます。', async (s) => { await s.look(field('背景のまとめ'), 1.22); await s.ring(field('背景のまとめ')) }],
        ['見本には、手で書き写してFAXで送ることと、ミスが月に10件あることが書いてあります。', async (s) => { await s.point(field('背景のまとめ'), { dx: 0.3, dy: 0.3, ms: 700 }); await s.point(field('背景のまとめ'), { dx: 0.75, dy: 0.3, ms: 1100 }) }],
        ['下の4つの欄では、話を分けて書きます。「きっかけ」は、始めることになった出来事です。', async (s) => { await s.look(field('きっかけ・経緯'), 1.24, { at: [1, 1.5] }); await s.ring(field('きっかけ・経緯')) }],
        ['「外部環境の変化」には、取引先や法律など、会社の外で起きたことを書きます。', ring(field('外部環境の変化'))],
        ['「いま困っていること」には、数字を入れます。直すのに、毎月20時間かかっています。', ring(field('いま困っていることと影響'))],
        ['12月の残業のことも、足しておきます。', async (s) => { await s.append(field('いま困っていることと影響'), '12月は、残業で補っている。', 70) }],
        ['「なぜ今やるのか」には、このまま放っておくと、どうなるかを書きます。', ring(field('なぜ今やるのか'))],
        ['感想ではなく、見たことや聞いたことを書きます。後から読む人が、納得しやすくなります。', async (s) => { await s.look(null); await s.trace([field('きっかけ・経緯'), field('いま困っていることと影響')], { ms: 700, stay: 900 }) }],
      ],
    },
    {
      title: '「目的」と目標を書く',
      video: [
        ['続いて、「目的」です。終わったときに、どうなっていたいのかを書きます。', async (s) => { await jump('purpose')(s); await s.ring(field('目的のまとめ')) }],
        ['よくあるのが、「新しいシステムを入れる」とだけ書いてしまうことです。', async (s) => { await s.look(field('目的のまとめ'), 1.22, { at: [0.5, 1.5] }); await s.point(field('目的のまとめ'), { dx: 0.2, dy: 0.3, ms: 900 }) }],
        ['システムを入れるのは、やり方の1つです。入れた結果、どうなりたいのかまで書きます。', async (s) => { await s.point(field('目的のまとめ'), { dx: 0.6, dy: 0.5, ms: 1100 }) }],
        ['会社の方針とのつながりも書いておくと、上の人に説明しやすくなります。', ring(field('会社の方針・経営目標とのつながり'))],
        ['数字で測れるものは、「測れる目標」の表に入れます。', async (s) => { await s.look(field('1行目の指標'), 1.22, { at: [0.8, 0.5] }); await s.ring(t('測れる目標', { exact: true, tag: 'main h3' })) }],
        ['1行目は、発注ミスを、月に10件から2件以下に減らす、という目標です。', async (s) => { await s.trace([field('1行目の目標'), field('1行目のいまの値'), field('1行目の目指す値')], { ms: 600, stay: 700 }) }],
        ['「目標を追加」を押して、1行足してみます。', async (s) => { await s.click(t('目標を追加', { tag: 'main button' }), { ms: 700 }) }],
        ['発注にかかる時間を、週に14時間から、8時間へ減らします。', async (s) => { await s.fill(field('3行目の目標'), '発注の手間を減らす', 30); await s.fill(field('3行目の指標'), '週の作業時間', 30); await s.fill(field('3行目のいまの値'), '14時間', 40); await s.fill(field('3行目の目指す値'), '8時間', 40); await s.fill(field('3行目の期限'), '2027年9月', 40) }],
        ['今の数字は、先に調べておきます。元の数字が無いと、良くなったのか比べられません。', async (s) => { await s.look(null); await s.click(heading('purpose'), { ms: 700 }); await s.ring(field('3行目のいまの値')) }],
      ],
    },
    {
      title: '「成功基準」を決める',
      video: [
        ['「成功基準」は、うまくいったかどうかを、確かめるための物差しです。', async (s) => { await jump('success')(s); await s.ring(heading('success')) }],
        ['下の表では、誰が、いつ、どうやって確かめるのかまで決めます。', async (s) => { await s.look(field('1行目の基準'), 1.22, { at: [1.3, 1] }); await s.trace([field('1行目の確かめ方'), field('1行目の判定する人'), field('1行目の時期')], { ms: 500, stay: 600 }) }],
        ['見本の1行目は、発注ミスが月に2件以下。毎月の集計表で確かめます。', async (s) => { await s.trace([field('1行目の基準'), field('1行目の確かめ方')], { ms: 600, stay: 1200 }) }],
        ['「判定する人」は、購買部長です。先に決めておくと、終わりの判断で迷いません。', ring(field('1行目の判定する人'))],
        ['数字にしにくいときは、「手順書がそろった」のように、答えがはっきりする形にします。', async (s) => { await s.look(null); await s.ring(t('基準を追加', { tag: 'main button' })) }],
      ],
    },
    {
      title: '人・もの・金を整理する',
      video: [
        ['次は「人・もの・金」です。会社として、今どうで、どうしたいのかを書きます。', async (s) => { await jump('resources')(s); await s.ring(heading('resources')) }],
        ['横には、今の状態、めざす状態、その差の順に、3つの列が並びます。', async (s) => { await s.trace([cell('人', 'ASIS'), cell('人', 'TOBE'), cell('人', 'GAP')], { ms: 600, stay: 800 }) }],
        ['「人」には、人数や、できることを書きます。今、発注の手順が分かるのは、ベテランだけです。', async (s) => { await s.look(cell('人', 'ASIS'), 1.6, { at: [0.6, 0.8] }); await s.ring(cell('人', 'ASIS')) }],
        ['「もの」は、設備やシステム、道具のことです。', ring(cell('もの', 'ASIS'))],
        ['「金」は、費用や売上、予算です。ミスの手直しで、毎月、むだな費用が出ています。', ring(cell('金', 'ASIS'))],
        ['大切なのは、右の列の、「GAP」です。足りないものが、これからやることになります。', async (s) => { await s.look(cell('人', 'GAP'), 1.6, { at: [0.4, 1.4] }); await s.trace([cell('人', 'GAP'), cell('もの', 'GAP')], { ms: 600, stay: 900 }) }],
        ['手順書と研修が足りないと分かれば、早めに準備を始められます。', ring(cell('人', 'GAP'))],
        ['仕事の流れの、今とこれからは、「業務フロー」の画面で描きます。', async (s) => { await s.look(null); await s.ring(t('業務フロー', { exact: true, tag: 'aside a, aside button' })) }],
      ],
    },
    {
      title: '決める人と、関わる人',
      video: [
        ['「ステークホルダー」とは、関わる人や、影響を受ける人のことです。', async (s) => { await jump('stakeholders')(s); await s.ring(heading('stakeholders')) }],
        ['「スポンサー」は、予算を出して、後ろ盾になる人です。渡辺さんを選びます。', async (s) => { await s.ring(pickPerson('スポンサー')); await pause(1800)(s); await s.choose(pickPerson('スポンサー'), '渡辺 剛') }],
        ['「承認者」は、進めてよいと決める人です。ここでは、田中さんにします。', async (s) => { await s.ring(pickPerson('承認者')); await pause(1500)(s); await s.choose(pickPerson('承認者'), '田中 誠') }],
        ['決まっていないと、大事な所で話が止まります。早めに、本人へ頼んでおきましょう。', async (s) => { await s.trace([pickPerson('スポンサー'), pickPerson('承認者')], { ms: 700, stay: 1000 }) }],
        ['下の表では、役割や関心事を、その場で直せます。', async (s) => { await s.trace([c('main input[aria-label="田中 誠の役割"]'), field('田中 誠の関心事')], { ms: 600, stay: 700 }) }],
        ['足りない人がいたら、「人を追加」から入れます。', async (s) => { await s.point(t('人を追加', { tag: 'main button' }), { ms: 700 }); await s.ring(t('人を追加', { tag: 'main button' })) }],
        ['「ステークホルダーマネジメント」の画面とは、同じデータです。どちらで直しても、両方に反映されます。', ring(t('懸念・報告頻度・担当領域は', { tag: 'main a' }))],
      ],
    },
    {
      title: '範囲と予算を書く',
      video: [
        ['「範囲・予算」では、どこまでやるのかを決めます。', async (s) => { await jump('scope')(s); await s.ring(heading('scope')) }],
        ['「範囲」には、やることを書きます。見本では、発注と検収、それに在庫です。', async (s) => { await s.look(field('範囲'), 1.3, { at: [1.2, 0.8] }); await s.ring(field('範囲')) }],
        ['「対象外」には、やらないことを書きます。書いておくと、ここが役に立ちます。', ring(field('対象外'))],
        ['新しい要望が出たときに、今回やるのか、次に回すのかを、ここを見て決められるからです。', async (s) => { await s.trace([field('範囲'), field('対象外')], { ms: 700, stay: 1100 }) }],
        ['「予算」では、最初にかかる費用と、毎年かかる費用を分けて書きます。', async (s) => { await s.look(null); await s.ring(field('予算')) }],
        ['下には、要求や制約、リスクなど、ほかの画面で管理しているものが並びます。', async (s) => { await s.trace([t('要求', { exact: true, tag: 'main #scope a span', nth: -1 }), t('前提と制約', { tag: 'main #scope a span', nth: -1 }), t('主なリスク', { tag: 'main #scope a span', nth: -1 })], { ms: 500, stay: 500 }) }],
        ['件数も出ます。押すと、その画面が開いて、1件ずつ確かめられます。', ring(c('main #scope a[href$="/constraints"]'))],
      ],
    },
    {
      title: '関連資料を置く',
      video: [
        ['次は、資料の置き方です。話の元になった資料を、同じ場所にまとめておきます。', go('/background')],
        ['この枠にファイルを重ねるか、押して選びます。聞き取りのメモを入れてみます。', async (s) => { await pick(s, drop, '購買部_聞き取りメモ.txt', '在庫の数は、毎朝8時に目で数えている。', 600) }],
        ['画像は、小さな絵で並びます。押すと、別のタブで大きく見られます。', ring(c('main li img'))],
        ['脳の形のボタンは、その資料をAIに読ませるための入口です。', async (s) => { await s.look(l('企画書.pdf をナレッジに取り込む'), 1.8); await s.ring(l('企画書.pdf をナレッジに取り込む')) }],
        ['隣のごみ箱で消すと、「ナレッジ取り込み」の一覧からも無くなります。', ring(l('企画書.pdf を削除'))],
        ['ほかの人が使う資料かもしれません。消す前に、一声かけてください。', async (s) => { await s.look(null); await s.ring(materials) }],
      ],
    },
    {
      title: '控えを取る、読み込む',
      video: [
        ['右上の2つのボタンは、この画面だけのものではありません。', null],
        ['「エクスポート」は、プロジェクト全体を、1つのファイルに書き出します。', ring(button('エクスポート'))],
        ['大きく直す前の、控えに向いています。資料のファイルそのものは、入りません。', ring(button('エクスポート'))],
        ['「インポート」は、そのファイルを読み込みます。選ぶと、入れ方を聞かれます。', async (s) => { await pick(s, button('インポート'), '発注業務DX_控え.json', '{}', 700) }],
        ['「追加」は、今ある内容を残したまま、足します。', async (s) => { await s.look(dialog, 1.6); await s.ring(dialogButton('追加で取り込む')) }],
        ['「置換」は、気をつけてください。ファイルに無い内容は、消えてしまいます。', ring(dialogButton('置換で取り込む'))],
        ['迷ったら、ここでは「キャンセル」を押して、先に控えを取りましょう。', async (s) => { await s.click(dialogButton('キャンセル'), { ms: 900 }); await s.look(null); await s.ring(button('エクスポート')) }],
      ],
    },
    {
      title: '続けて使うコツ',
      video: [
        ['最後に、続けて使うコツを3つ紹介します。', null],
        ['1つめは、分かる所から書いて、足していくことです。', async (s) => { await tips(0)(s); await tips(1)(s) }],
        ['2つめは、会議の始めに開くことです。話が目的から外れたときに、気づきやすくなります。', tips(2)],
        ['3つめは、変えたときに、理由を関係者へ伝えることです。状況が変われば、書き直してかまいません。', tips(3)],
        ['背景・目的の説明は、以上です。まず、「背景」のまとめを、3行だけ書いてみてください。', async (s) => { await s.hideBoard(); await jump('background')(s); await s.ring(field('背景のまとめ')) }],
      ],
    },
  ],
}
