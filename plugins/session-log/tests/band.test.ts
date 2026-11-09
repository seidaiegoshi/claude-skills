import { describe, expect, mock, test } from 'claude-code/testing'

import { bandText, complete, setup, submit } from './helpers'

const PROGRESS = 'mcp__session-log__progress'

describe('入力欄の上の帯の進捗バー', () => {
  test('作業中で段階の申告がまだ無いときは、準備中の空のバーを出し割合は出さない', async ($, on) => {
    const clock = setup(on)

    await submit($, clock, '文言を直して')
    await $.turn.start({ text: '文言を直して', turnId: 't1' })

    const shown = await bandText($)
    expect(shown).toMatch(/作業中/)
    expect(shown).toMatch(/準備中/)
    expect(shown).not.toMatch(/%/)
  })

  test('待機中も直前の作業のタイトルと、終わった進み具合を出し続ける', async ($, on) => {
    const clock = setup(on)

    await submit($, clock, '文言を直して')
    await $.turn.start({ text: '文言を直して', turnId: 't1' })
    await complete($, 't1', 'answer')

    const shown = await bandText($)
    expect(shown).toMatch(/文言を直して/)
    expect(shown).toMatch(/完了/)
  })

  test('段階を申告した作業は、最後の done を送らずに終わっても完了なら100%にする', async ($, on) => {
    const clock = setup(on)

    await submit($, clock, '一覧を直して')
    await $.turn.start({ text: '一覧を直して', turnId: 't1' })
    await $.tool.call({ tool: PROGRESS, plan: ['調べる', '直す', '確かめる'], done: 2 } as never)
    await complete($, 't1', 'answer')

    const shown = await bandText($)
    expect(shown).toMatch(/3\/3 完了/)
  })

  test('中断した作業は、止まったところの進み具合のまま中断と出す', async ($, on) => {
    const clock = setup(on)

    await submit($, clock, '一覧を直して')
    await $.turn.start({ text: '一覧を直して', turnId: 't1' })
    await $.tool.call({ tool: PROGRESS, plan: ['調べる', '直す', '確かめる', '仕上げ'], done: 1 } as never)
    await complete($, 't1', 'aborted')

    const shown = await bandText($)
    expect(shown).toMatch(/中断/)
    expect(shown).toMatch(/░/)
  })
})

describe('進捗の申告の決まり', () => {
  test('道具を使う作業は規模によらず着手時に段階を申告させ、答えるだけのときは申告させない', async ($, on) => {
    const contexts: string[][] = []
    mock.clock(on, { now: 1_000_000 })
    on('prompt.submit', (_$, e) => {
      contexts.push(e.context ?? [])
      return { text: e.text }
    })

    await $.prompt.submit({ text: 'コミットして', origin: { kind: 'composer' }, wait: false } as never)

    const rule = contexts.at(-1)?.join('\n') ?? ''
    expect(rule).toMatch(/規模によらず/)
    expect(rule).toMatch(/答えるだけ/)
    expect(rule).not.toMatch(/1〜2手で終わる作業では呼ばない/)
  })
})

describe('アプリのタスク一覧から進捗を作る', () => {
  const PLAN = 'mcp__ccd_turn__update_plan'

  test('update_plan の items を段階にし、advance と done で進める', async ($, on) => {
    const clock = setup(on)
    on('tool.call', { tool: PLAN } as never, () => ({ result: 'ok' }) as never)

    await submit($, clock, '一覧を直して')
    await $.turn.start({ text: '一覧を直して', turnId: 't1' })
    await $.tool.call({
      tool: PLAN,
      items: [
        { content: '調べる', status: 'in_progress' },
        { content: '直す', status: 'pending' },
        { content: '確かめる', status: 'pending' },
        { content: '仕上げ', status: 'pending' },
      ],
    } as never)
    expect(await bandText($)).toMatch(/1\/4 調べる/)

    await $.tool.call({ tool: PLAN, advance: true } as never)
    expect(await bandText($)).toMatch(/2\/4 直す/)

    await $.tool.call({ tool: PLAN, done: [2, 3], start: 4 } as never)
    expect(await bandText($)).toMatch(/4\/4 仕上げ/)
  })

  test('タスク一覧の道具があるセッションでは、progress の申告を求めない', async ($, on) => {
    const contexts: string[][] = []
    mock.clock(on, { now: 1_000_000 })
    on('tool.list' as never, (() => ({ value: [{ name: PLAN, description: '' }] })) as never)
    on('prompt.submit', (_$, e) => {
      contexts.push(e.context ?? [])
      return { text: e.text }
    })

    await $.prompt.submit({ text: 'コミットして', origin: { kind: 'composer' }, wait: false } as never)

    expect(contexts.at(-1)?.join('\n') ?? '').not.toMatch(/規模によらず/)
  })
})

describe('帯を押してペインを開け閉めする', () => {
  const mountBand = ($: Parameters<typeof bandText>[0], surface: 'terminal' | 'desktop') =>
    $.ui.mount({
      plugin: 'session-log',
      surface,
      component: 'AbovePrompt',
      props: { hasSurvey: false, isWorking: true, maxRows: 20, bodyColumns: 100 },
    } as never)

  // テストのエンジンはペインを持たないので、開いている id だけを覚える偽の実装を置く
  const fakePanes = (on: Parameters<typeof setup>[0]) => {
    const open = new Set<string>()
    on('ui.panes', () => ({
      value: [...open].map((id) => ({ id, title: id, isShown: true, isFocused: false, isPlaced: true as const })),
    }))
    on('ui.open', (_$, e) => {
      open.add(e.id)
      return { value: { isPlaced: true as const } }
    })
    on('ui.close', (_$, e) => {
      open.delete(e.id)
      return { value: undefined }
    })
    return open
  }

  for (const surface of ['terminal', 'desktop'] as const) {
    test(`${surface}: ペインは帯を押すまで開かず、押すと開き、もう一度押すと閉じる`, async ($, on) => {
      const clock = setup(on)
      const open = fakePanes(on)

      await submit($, clock, '文言を直して')
      await $.turn.start({ text: '文言を直して', turnId: 't1' })
      expect(open.has('session-log')).toBe(false)

      const band = await mountBand($, surface)
      await band.press({ key: 'session-log' })
      expect(open.has('session-log')).toBe(true)

      await band.press({ key: 'session-log' })
      expect(open.has('session-log')).toBe(false)
      await band.unmount()
    })

    test(`${surface}: 3行目の Git の札は GitGraph タブ、履歴の札は履歴タブでペインを開き、同じタブをもう一度押すと閉じる`, async ($, on) => {
      const clock = setup(on)
      const open = fakePanes(on)
      const activeTab = async () => {
        const pane = await $.ui.mount({
          plugin: 'session-log',
          surface,
          component: 'Pane',
          requestId: 'session-log',
          props: { title: '指示の履歴', isFocused: false },
        } as never)
        const tab = (await pane.findAll({ type: 'Button' })).find(b => b.props.variant === 'primary')?.props.label
        await pane.unmount()
        return tab
      }

      await submit($, clock, '文言を直して')
      await $.turn.start({ text: '文言を直して', turnId: 't1' })

      const band = await mountBand($, surface)
      await band.press({ key: 'band-git' })
      expect(open.has('session-log')).toBe(true)
      expect(await activeTab()).toBe('GitGraph')

      await band.press({ key: 'band-history' })
      expect(open.has('session-log')).toBe(true)
      expect(await activeTab()).toBe('セッション履歴')

      await band.press({ key: 'band-history' })
      expect(open.has('session-log')).toBe(false)
      await band.unmount()
    })

    test(`${surface}: 開いた扱いでも画面に出ていないペインは、同じタブを押すと閉じずに開き直して出す`, async ($, on) => {
      const clock = setup(on)
      const calls: string[] = []
      let state: 'hidden' | 'shown' | 'closed' = 'shown'
      on('ui.panes', () => ({
        value:
          state === 'closed'
            ? []
            : [{ id: 'session-log', title: '指示の履歴', isShown: state === 'shown', isFocused: false, isPlaced: state === 'shown' }],
      }))
      on('ui.open', (_$, e) => {
        calls.push(`open ${e.id}`)
        // 開いている id への open は題名を付け直すだけで、裏のペインは裏のまま
        if (state === 'closed') state = 'shown'
        return { value: { isPlaced: true as const } }
      })
      on('ui.close', (_$, e) => {
        calls.push(`close ${e.id}`)
        state = 'closed'
        return { value: undefined }
      })

      await submit($, clock, '文言を直して')
      await $.turn.start({ text: '文言を直して', turnId: 't1' })

      const band = await mountBand($, surface)
      await band.press({ key: 'band-git' })
      state = 'hidden'
      calls.length = 0
      await band.press({ key: 'band-git' })
      expect(calls).toEqual(['close session-log', 'open session-log'])
      expect(state).toBe('shown')

      await band.press({ key: 'band-git' })
      await band.unmount()
      expect(state).toBe('closed')
    })
  }
})
