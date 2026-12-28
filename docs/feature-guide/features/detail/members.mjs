import { c, go, l, pause, points, ring, t } from '../dsl.mjs'

const uses = points('メンバー権限を使う場面', ['関係者だけが見られるようにする', '見るだけの人を決める', '担当が変わったときに見直す'])

const people = [['佐藤 美咲', 'sato@example.com'], ['高橋 健', 'takahashi@example.com'], ['山本 玲奈', 'yamamoto@example.com']]
const person = (nth) => t(people[nth][0], { exact: true, tag: 'main td div' })
/** 佐藤・高橋・山本の「このプロジェクトの権限」。管理者の行には欄が無い。 */
const access = (nth) => c('main select', { nth })
const head = (text) => t(text, { exact: true, tag: 'main th' })
const rule = t('会社の管理者だけが見られます')
const always = t('常に編集')
const company = async (s, ctx) => {
  const { organizationId } = await ctx.get(`/projects/${ctx.id}`)
  await s.open(`/dashboard/companies/${organizationId}`)
  await s.click(t('メンバー', { exact: true, tag: '[role="tab"]' }), { ms: 200 })
  await s.settle(300)
}

export default {
  purpose: 'プロジェクトを見られる人と、書き直せる人を決めます。画面の読み方から、選び方、新しい人の招き方まで説明します。',
  // 見本データの会社には管理者しか居ないので、権限を選べるメンバーを足す（メールは送られない）
  prepare: async (ctx) => {
    const { organizationId } = await ctx.get(`/projects/${ctx.id}`)
    for (const [name, email] of people) await ctx.post(`/organizations/${organizationId}/members`, { email, name, role: 'MEMBER' }).catch(() => {})
  },
  chapters: [
    {
      title: 'メンバー権限でできること',
      video: [
        ['メンバー権限の使い方を、くわしく説明します。', go('/members')],
        ['この画面では、誰がこのプロジェクトを見られて、誰が直せるかを決めます。', async (s) => { await s.trace([person(0), access(0)], { ms: 900, stay: 700 }) }],
        ['使う場面は、大きく3つあります。', uses(0)],
        ['1つめは、関係者だけが見られるように、したいときです。', uses(1)],
        ['2つめは、見るだけの人を決めて、書き間違いを防ぐときです。', uses(2)],
        ['3つめは、担当が変わって、見直すときです。', uses(3)],
      ],
    },
    {
      title: '画面の読み方',
      video: [
        ['では、画面の読み方から見ていきましょう。', async (s, ctx) => { await s.open(ctx.base) }],
        ['左のメニューから「メンバー権限」を開きます。', async (s) => { await s.menu('メンバー権限') }],
        ['1行が1人です。会社に入っている人が並びます。', async (s) => { await s.trace([person(0), person(1), person(2)], { ms: 500, stay: 250 }) }],
        ['「会社ロール」は、会社全体での役目です。', async (s) => { await s.point(head('会社ロール'), { dx: 0.2, ms: 700 }); await s.ring(head('会社ロール')) }],
        ['右の「このプロジェクトの権限」を、ここで決めます。', async (s) => { await s.point(head('このプロジェクトの権限'), { dx: 0.2, ms: 700 }); await s.ring(head('このプロジェクトの権限')) }],
        ['会社の管理者は、いつでも直せます。ここでは変えられません。', async (s) => { await s.ring(always) }],
      ],
    },
    {
      title: '初めの決まりを知る',
      video: [
        ['権限を選ぶ前に、知っておきたい決まりがあります。', go('/members')],
        ['初めは、全員が「なし」です。このときは、会社の管理者だけが見られます。', async (s) => { await s.ring(rule); await pause(1500)(s); await s.trace([access(0), access(1), access(2)], { ms: 450, stay: 200 }) }],
        ['見せたい人を、1人ずつ選びます。', async (s) => { await s.point(access(0), { ms: 800 }); await s.ring(access(0)) }],
        ['「なし」のままの人には、プロジェクトの名前も出ません。', async (s) => { await s.trace([access(1), access(2)], { ms: 800, stay: 700 }) }],
        ['始める前に、使う人を全員書き出しておくと安心です。', async (s) => { await s.trace([person(0), person(1), person(2)], { ms: 500, stay: 250 }) }],
      ],
    },
    {
      title: '権限を選ぶ',
      video: [
        ['では、3人の権限を選んでみましょう。', go('/members')],
        ['佐藤さんは担当者なので、「編集」にします。中身を直せます。', async (s) => { await s.ring(access(0)); await pause(900)(s); await s.choose(access(0), '編集'); await s.settle(200) }],
        ['高橋さんは確かめる役なので、「閲覧」にします。見るだけです。', async (s) => { await s.ring(access(1)); await pause(900)(s); await s.choose(access(1), '閲覧'); await s.settle(200) }],
        ['山本さんは、このプロジェクトに関わらないので、「なし」のままです。', async (s) => { await s.point(access(2), { ms: 800 }); await s.ring(access(2)) }],
        ['選んだその場で保存されます。保存のボタンはありません。', async (s) => { await s.trace([access(0), access(1)], { ms: 800, stay: 500 }) }],
        ['担当が変わったら、この画面で選び直してください。', async (s) => { await s.ring(head('このプロジェクトの権限')) }],
        ['「なし」に戻すと、その人からは見えなくなります。', async (s) => { await s.ring(rule) }],
      ],
    },
    {
      title: '新しい人を招く',
      video: [
        ['一覧に居ない人は、先に会社へ招きます。', company],
        ['左の「会社」から自分の会社の設定を開き、「メンバー」を押すと、ここに来ます。', async (s) => { await s.ring(t('会社', { exact: true, tag: 'aside a, aside button, nav a, nav button' })); await pause(1500)(s); await s.ring(t('メンバー', { exact: true, tag: '[role="tab"]' })) }],
        ['「招待リンク」は、相手が自分で参加するための入り口です。', async (s) => { await s.look(t('招待リンク', { exact: true, nth: 0 }), 1.5, { at: [2, 3] }); await s.ring(t('招待リンク', { exact: true, nth: 0 })) }],
        ['「有効日数」を決めておくと、期限の後は使えなくなります。', async (s) => { await s.look(null); await s.point(t('有効日数'), { ms: 700 }); await s.ring(t('有効日数')) }],
        ['「発行」を押すとリンクができるので、相手に送ります。', async (s) => { await s.point(t('発行', { exact: true, tag: 'main button' }), { ms: 800 }); await s.ring(t('発行', { exact: true, tag: 'main button' })) }],
        ['リンクを知っている人は、誰でも参加できます。送る先に気をつけましょう。', async (s) => { await s.ring(t('リンクを知っている人は')) }],
        ['下の欄で、メールアドレスを入れて、直接加えることもできます。', async (s) => { await s.point(l('user@example.com'), { dx: 0.2, ms: 800 }); await s.ring(l('user@example.com')) }],
        ['参加した後で、「メンバー権限」に戻り、権限を選んでください。', async (s) => { await s.trace([t('メンバー', { exact: true, tag: '[role="tab"]' })], { ms: 900 }) }],
        ['メンバー権限の説明は、以上です。使う人の一覧を、見直してみてください。', async (s, ctx) => { await s.open(`${ctx.base}/members`); await s.ring(head('このプロジェクトの権限')) }],
      ],
    },
  ],
}
