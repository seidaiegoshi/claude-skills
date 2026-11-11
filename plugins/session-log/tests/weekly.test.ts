import { describe, expect, mock, test } from 'claude-code/testing'
import type { On, SessionRateLimit } from 'claude-code'

import { PLUGIN, bandText, setup, submit } from './helpers'
import type { Engine } from './helpers'

const context = { maxTokens: 200_000, usedTokens: null } as never

const measure = (rateLimits: SessionRateLimit[], changed: ('context' | 'rateLimits')[] = ['rateLimits']) => ({ context, rateLimits, changed })

// 週の札の文字と色。帯の Text から % を含むものを拾う
const weeklyText = async ($: Engine) => {
  const ui = await $.ui.mount({
    plugin: PLUGIN,
    surface: 'terminal',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isWorking: true, maxRows: 20, bodyColumns: 100 },
  } as never)
  const found = (await ui.findAll({ type: 'Text' })).find(element => element.text.includes('%'))
  await ui.unmount()
  return { text: found?.text ?? '', color: found?.props.color }
}

// 水曜 09:00(日本時間)リセットの週
const WED_RESET = '2026-11-11T00:00:00Z'
const GRAY = '#8A877F'
const SKY = '#0EA5E9'
const YELLOW = '#CA8A04'
const RED = '#DC2626'

describe('帯の週の利用枠', () => {
  test('週の枠は使用率だけを出し、リセットの時刻は出さない', async ($, on) => {
    const clock = setup(on)
    on('session.measure', (_$, e) => ({ changed: e.changed }))

    await submit($, clock, '文言を直して')
    await $.session.measure(
      measure([
        { kind: 'five_hour', percentUsed: 61 },
        { kind: 'seven_day', percentUsed: 23.4, resetsAt: '2026-11-09T00:00:00Z' },
      ]),
    )

    const shown = await bandText($)
    expect(shown).toMatch(/📊 23\.4%/)
    expect(shown).not.toMatch(/リセット|11\/9/)
    // 5時間の枠は出さない
    expect(shown).not.toMatch(/61%/)
  })

  test('指示を出す前でも、週の枠が分かれば帯に出す', async ($, on) => {
    setup(on)
    on('session.measure', (_$, e) => ({ changed: e.changed }))

    await $.session.measure(measure([{ kind: 'seven_day', percentUsed: 85 }]))

    expect(await bandText($)).toMatch(/📊 85%/)
  })

  test('使用率が1ポイント動かない計測でも、小数の変化を拾う', async ($, on) => {
    setup(on)
    on('session.measure', (_$, e) => ({ changed: e.changed }))

    await $.session.measure(measure([{ kind: 'seven_day', percentUsed: 90 }]))
    await $.session.measure(measure([{ kind: 'seven_day', percentUsed: 90.6 }], ['context']))

    expect(await bandText($)).toMatch(/📊 90\.6%/)
  })

  test('週の枠がまだ読めていない計測では、前の値を残す', async ($, on) => {
    setup(on)
    on('session.measure', (_$, e) => ({ changed: e.changed }))

    await $.session.measure(measure([{ kind: 'seven_day', percentUsed: 40 }]))
    await $.session.measure(measure([], ['context']))

    expect(await bandText($)).toMatch(/📊 40%/)
  })

  test('週の枠が消えたら出さない', async ($, on) => {
    const clock = setup(on)
    on('session.measure', (_$, e) => ({ changed: e.changed }))

    await submit($, clock, '文言を直して')
    await $.session.measure(measure([{ kind: 'seven_day', percentUsed: 40 }]))
    await $.session.measure(measure([]))

    expect(await bandText($)).not.toMatch(/📊/)
  })

  describe('曜日ごとの目安', () => {
    const at = async ($: Engine, on: On, now: string, percentUsed: number, resetsAt = WED_RESET) => {
      mock.clock(on, { now: Date.parse(now) })
      on('session.measure', (_$, e) => ({ changed: e.changed }))
      await $.session.measure(measure([{ kind: 'seven_day', percentUsed, resetsAt }]))
      return weeklyText($)
    }

    test('金曜は目安 35% を使用率の後ろに出す', async ($, on) => {
      // 金曜 12:00
      expect((await at($, on, '2026-11-06T03:00:00Z', 30)).text).toMatch(/30%\/35%/)
    })

    test('リセット直後の水曜は 7%', async ($, on) => {
      // 水曜 10:00(リセットの1時間後)。次のリセットは翌週の水曜
      expect((await at($, on, '2026-11-11T01:00:00Z', 2, '2026-11-18T00:00:00Z')).text).toMatch(/2%\/7%/)
    })

    test('火曜は 91%', async ($, on) => {
      expect((await at($, on, '2026-11-10T03:00:00Z', 80)).text).toMatch(/80%\/91%/)
    })

    test('リセット前の水曜は 98%', async ($, on) => {
      // 水曜 08:00(リセットの1時間前)
      expect((await at($, on, '2026-11-10T23:00:00Z', 95)).text).toMatch(/95%\/98%/)
    })

    // 金曜は今日の分が 21〜35%。半分の 28% までは水色
    const friday: [number, string][] = [
      [20, GRAY],
      [21, SKY],
      [28, SKY],
      [29, YELLOW],
      [35, YELLOW],
      [36, RED],
    ]
    for (const [percent, color] of friday) {
      test(`金曜に ${percent}% なら、今日の分のどこまで使ったかで色を変える`, async ($, on) => {
        // 金曜 12:00
        expect((await at($, on, '2026-11-06T03:00:00Z', percent)).color).toBe(color)
      })
    }

    test('色は出している数字で決める。35.4% は 35.4%/35% と出し、目安を超えるので赤', async ($, on) => {
      expect(await at($, on, '2026-11-06T03:00:00Z', 35.4)).toEqual({ text: expect.stringMatching(/35\.4%\/35%/), color: RED })
    })

    test('リセット前の水曜は 91〜98% が今日の分。94% までは水色', async ($, on) => {
      expect((await at($, on, '2026-11-10T23:00:00Z', 94)).color).toBe(SKY)
    })

    test('リセット直後の水曜は 0〜7% が今日の分。4% からは黄色', async ($, on) => {
      expect((await at($, on, '2026-11-11T01:00:00Z', 4, '2026-11-18T00:00:00Z')).color).toBe(YELLOW)
    })
  })
})

