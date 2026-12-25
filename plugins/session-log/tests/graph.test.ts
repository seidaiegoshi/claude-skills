import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { PLUGIN, setup, type Engine } from './helpers'

// develop に feat をマージした形。feat はワークツリーで開いている
const LOG = [
  ['c4', 'c3 c2', 'HEAD -> develop', 'Merge feat'],
  ['c3', 'c1', '', '一覧を直す'],
  ['c2', 'c1', 'claude/feat, origin/claude/feat', '機能を足す'],
  ['c1', '', 'tag: v1', '始まり'],
]
  .map(([sha, parents, refs, subject]) => [sha, parents, refs, 'egoshi', '999000', subject].join('\t'))
  .join('\n')

// 新しい順に count 件の一本道
const linearLog = (count: number) =>
  Array.from({ length: count }, (_, i) => {
    const n = count - i
    return [`s${n}`, n > 1 ? `s${n - 1}` : '', i === 0 ? 'HEAD -> develop' : '', 'egoshi', '999000', `変更 ${n}`].join('\t')
  }).join('\n')

// 同じコミットから切った count 本のブランチが、どれもまだ取り込まれていない形
const parallelLog = (count: number) =>
  [
    ...Array.from({ length: count }, (_, i) => [`b${i}`, 'base', `claude/work-${i}`, 'egoshi', '999000', `作業 ${i}`].join('\t')),
    ['base', '', 'HEAD -> develop', 'egoshi', '999000', '始まり'].join('\t'),
  ].join('\n')

const fakeRepo = (on: On, { isBroken = false, log = LOG } = {}) => {
  // pbcopy に渡した文字と、出したトースト
  const copied: string[] = []
  const toasts: string[] = []
  let logs = 0
  const counts: number[] = []
  const answer = (stdout: string, exitCode = 0) => ({
    value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  })
  mock.env(on, {})
  on('session.repo', () => ({ value: { root: '/repo', remote: null, internal: false, name: null } }))
  on('process.run', (_$, e) => {
    const [, ...args] = e.argv
    if (e.argv[0] === 'pbcopy') {
      copied.push(e.init?.stdin ?? '')
      return answer('')
    }
    if (args[0] === 'log' && args.includes('--all')) {
      logs += 1
      // -n<件数> で頼まれた分だけ返す
      const wanted = Number(args.find(arg => /^-n\d+$/.test(arg))?.slice(2) ?? 0)
      counts.push(wanted)
      return isBroken ? answer('', 128) : answer(log.split('\n').slice(0, wanted).join('\n'))
    }
    if (args.join(' ') === 'worktree list --porcelain') {
      return answer('worktree /repo\nbranch refs/heads/develop\n\nworktree /repo-wt\nbranch refs/heads/claude/feat')
    }
    return answer('', 1)
  })
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  // デスクトップの画面には $.ui.copy の経路がまだ無い
  on('ui.copy', () => ({ value: { isCopied: false as const, reason: 'no-clipboard' as const } }))
  on('ui.toast', (_$, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  return { copied, toasts, logCalls: () => logs, counts }
}

const mountPane = ($: Engine, surface: 'terminal' | 'desktop') =>
  $.ui.mount({
    plugin: PLUGIN,
    surface,
    component: 'Pane',
    requestId: PLUGIN,
    props: { title: '指示の履歴', isFocused: false },
  } as never)

describe('ペインの Git タブ', () => {
  test('terminal: Git タブを押すと、全ブランチのコミットをレーンの文字と印つきで、件名の段とブランチ名の段に分けて並べる', async ($, on) => {
    setup(on)
    fakeRepo(on)

    const pane = await mountPane($, 'terminal')
    await pane.press({ key: 'tab-git' })
    const texts = (await pane.findAll({ type: 'Text' })).map(text => text.text)
    await pane.unmount()

    const shown = texts.join('\n')
    // マージの子は左のレーン、マージされた側は右のレーンに出る
    expect(texts).toContain('●│')
    expect(texts).toContain('│●')
    // 件名は札や作者と同じ行に並べない。件名の次の行に札、その次に作者と時刻
    expect(shown).toMatch(/^機能を足す\n🌳 feat\norigin\/claude\/feat\negoshi ・ /m)
    expect(shown).not.toMatch(/全ブランチの直近/)
    expect(texts).toContain('develop')
    expect(texts).toContain('🌳 feat')
    expect(texts).toContain('origin/claude/feat')
    expect(texts).toContain('[🏷 v1]')
    expect(shown).toMatch(/機能を足す/)
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    test(`${surface}: ブランチは手元も origin/ もレーンの色で塗った札に、タグは塗らない印にする`, async ($, on) => {
      setup(on)
      fakeRepo(on)

      const pane = await mountPane($, surface)
      await pane.press({ key: 'tab-git' })
      const boxes = await pane.findAll({ type: 'Box' })
      const buttons = await pane.findAll({ type: 'Button' })
      const texts = await pane.findAll({ type: 'Text' })
      await pane.unmount()

      const fillsOf = (text: string) =>
        boxes.filter(box => box.text === text && box.props.backgroundColor).map(box => box.props.backgroundColor)
      expect(fillsOf('develop')).toEqual(['#0EA5E9'])
      expect(fillsOf('🌳 feat')).toEqual(['#D946EF'])
      expect(fillsOf('origin/claude/feat')).toEqual(['#D946EF'])
      expect(fillsOf('[🏷 v1]')).toEqual([])
      expect(texts.find(text => text.text === 'develop')?.props.color).toBe('#111111')
      expect(buttons.map(button => button.key)).toEqual(expect.arrayContaining(['ref-c4-develop', 'ref-c1-v1']))
    })
  }

  test('desktop: レーンを1行ずつの SVG で描き、マージは2本の線で親へ伸ばす', async ($, on) => {
    setup(on)
    fakeRepo(on)

    const pane = await mountPane($, 'desktop')
    await pane.press({ key: 'tab-git' })
    const svgs = await pane.findAll({ type: 'Svg' })
    await pane.unmount()

    expect(svgs.map(svg => svg.props.alt)).toEqual(['c4', 'c3', 'c2', 'c1'])
    const merge = String(svgs[0]?.props.source)
    // HEAD は輪の印、親へは左のレーン(x=6)と右のレーン(x=18)へ伸びる。点は件名の段(y=11)、行の高さは2段ぶん(44)
    expect(merge).toMatch(/stroke-width="2.5"/)
    expect(merge).toMatch(/M6 11C6 27.5 6 27.5 6 44/)
    expect(merge).toMatch(/M6 11C6 27.5 18 27.5 18 44/)
    // 最初のコミットへは右のレーンが合流する
    expect(String(svgs[3]?.props.source)).toMatch(/M18 0C18 5.5 6 5.5 6 11/)
  })

  test('desktop: 並行するブランチが多くても、レーンの幅は上限までにして間隔を詰める', async ($, on) => {
    setup(on)
    fakeRepo(on, { log: parallelLog(20) })

    const pane = await mountPane($, 'desktop')
    await pane.press({ key: 'tab-git' })
    const svgs = await pane.findAll({ type: 'Svg' })
    await pane.unmount()

    expect(svgs).toHaveLength(21)
    expect(svgs.map(svg => svg.props.width)).toEqual(Array(21).fill(96))
    // 20本目のレーンの点も幅の中に収まる
    expect(String(svgs[19]?.props.source)).toMatch(/<circle cx="93.6"/)
  })

  test('terminal: 並行するブランチが多いときは、レーンの文字を決まった桁数で切る', async ($, on) => {
    setup(on)
    fakeRepo(on, { log: parallelLog(20) })

    const pane = await mountPane($, 'terminal')
    await pane.press({ key: 'tab-git' })
    const texts = (await pane.findAll({ type: 'Text' })).map(text => text.text)
    await pane.unmount()

    const lanes = texts.filter(text => /^[●│ …]+$/.test(text))
    expect(lanes.length).toBeGreaterThan(0)
    expect(Math.max(...lanes.map(text => text.length))).toBe(12)
    expect(texts).toContain('作業 19')
  })

  test('最初は直近の40件だけ描き、「続きを読み込む」を押すと次の40件を足す。全部読んだらボタンを出さない', async ($, on) => {
    setup(on)
    const repo = fakeRepo(on, { log: linearLog(90) })
    const subjects = async () =>
      (await pane.findAll({ type: 'Text' })).map(text => text.text).filter(text => text.startsWith('変更 '))
    const hasMore = async () => (await pane.findAll({ type: 'Button' })).some(button => button.props.key === 'graph-more')

    const pane = await mountPane($, 'desktop')
    await pane.press({ key: 'tab-git' })
    expect(await subjects()).toHaveLength(40)
    expect(await hasMore()).toBe(true)

    await pane.press({ key: 'graph-more' })
    expect(await subjects()).toHaveLength(80)

    await pane.press({ key: 'graph-more' })
    expect(await subjects()).toHaveLength(90)
    expect(await hasMore()).toBe(false)

    // 更新しても読み進めた分は保ち、タブを開き直すと頭の40件に戻る
    await pane.press({ key: 'graph-refresh' })
    expect(await subjects()).toHaveLength(90)
    await pane.press({ key: 'tab-history' })
    await pane.press({ key: 'tab-git' })
    expect(await subjects()).toHaveLength(40)
    await pane.unmount()

    // 続きがあるかを知るため、どの読み込みも1件多く頼む(開く・続き・続き・更新・開き直す)
    expect(repo.counts).toEqual([41, 81, 121, 91, 41])
  })

  test('下の端が近づくまでスクロールすると、続きを読み込む', async ($, on) => {
    setup(on)
    fakeRepo(on, { log: linearLog(90) })
    on('ui.scroll', () => ({}))
    const scroll = (offset: number) =>
      $.ui.scroll({ component: 'Pane', requestId: PLUGIN, offset, by: 3, bodyRows: 20, contentRows: 80, origin: { kind: 'person' } } as never)

    const pane = await mountPane($, 'desktop')
    await pane.press({ key: 'tab-git' })
    const subjects = async () =>
      (await pane.findAll({ type: 'Text' })).map(text => text.text).filter(text => text.startsWith('変更 '))

    await scroll(10)
    expect(await subjects()).toHaveLength(40)
    await scroll(45)
    expect(await subjects()).toHaveLength(80)
    await pane.unmount()
  })

  test('desktop: 件名を押すと短いハッシュを、ブランチ名を押すとその名前をコピーしてトーストで知らせる', async ($, on) => {
    setup(on)
    const repo = fakeRepo(on)

    const pane = await mountPane($, 'desktop')
    await pane.press({ key: 'tab-git' })
    await pane.press({ key: 'copy-c3' })
    await pane.press({ key: 'ref-c2-origin/claude/feat' })
    await pane.press({ key: 'ref-c1-v1' })
    await pane.unmount()

    expect(repo.copied).toEqual(['c3', 'origin/claude/feat', 'v1'])
    expect(repo.toasts).toEqual(['コピーしました: c3', 'コピーしました: origin/claude/feat', 'コピーしました: v1'])
  })

  test('タブはボタンの見た目で、選んでいる側を強調する', async ($, on) => {
    setup(on)
    fakeRepo(on)

    const pane = await mountPane($, 'desktop')
    const variants = async () =>
      Object.fromEntries((await pane.findAll({ type: 'Button' })).filter(b => String(b.props.key).startsWith('tab-')).map(b => [b.props.label, b.props.variant]))
    expect(await variants()).toEqual({ セッション履歴: 'primary', GitGraph: 'secondary' })
    await pane.press({ key: 'tab-git' })
    expect(await variants()).toEqual({ セッション履歴: 'secondary', GitGraph: 'primary' })
    await pane.unmount()
  })

  test('更新ボタンを押すと git を読み直し、読み込んだ時刻を出し直す', async ($, on) => {
    const clock = setup(on)
    const repo = fakeRepo(on)

    const pane = await mountPane($, 'terminal')
    await pane.press({ key: 'tab-git' })
    const before = repo.logCalls()
    await clock.advance(60_000)
    await pane.press({ key: 'graph-refresh' })
    const shown = (await pane.findAll({ type: 'Text' })).map(text => text.text).join('\n')
    await pane.unmount()

    expect(repo.logCalls()).toBe(before + 1)
    expect(shown).toMatch(/時点/)
  })

  test('履歴タブに戻すと指示の履歴を出す', async ($, on) => {
    setup(on)
    fakeRepo(on)

    const pane = await mountPane($, 'terminal')
    await pane.press({ key: 'tab-git' })
    await pane.press({ key: 'tab-history' })
    const shown = (await pane.findAll({ type: 'Text' })).map(text => text.text).join('\n')
    await pane.unmount()

    expect(shown).toMatch(/指示 0件/)
    expect(shown).not.toMatch(/機能を足す/)
  })

  test('git を読めなかったら、読み込み中のまま止めずに読めなかったと出す', async ($, on) => {
    setup(on)
    fakeRepo(on, { isBroken: true })

    const pane = await mountPane($, 'desktop')
    await pane.press({ key: 'tab-git' })
    const shown = (await pane.findAll({ type: 'Text' })).map(text => text.text).join('\n')
    await pane.unmount()

    expect(shown).toMatch(/git の履歴を読めませんでした/)
    expect(shown).not.toMatch(/読み込んでいます/)
  })
})
