import { describe, expect, test } from 'claude-code/testing'
import type { SessionRateLimit } from 'claude-code'

import { bandText, setup, submit } from './helpers'

const context = { maxTokens: 200_000, usedTokens: null } as never

const measure = (rateLimits: SessionRateLimit[]) => ({ context, rateLimits, changed: ['rateLimits' as const] })

describe('帯の週の利用枠', () => {
  test('週の枠の使用率とリセットの時刻を、日本時間で場所の行に出す', async ($, on) => {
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
    expect(shown).toMatch(/週制限 23%\(11\/9\(月\) 09:00 リセット\)/)
    // 5時間の枠は出さない
    expect(shown).not.toMatch(/61%/)
  })

  test('指示を出す前でも、週の枠が分かれば帯に出す', async ($, on) => {
    setup(on)
    on('session.measure', (_$, e) => ({ changed: e.changed }))

    await $.session.measure(measure([{ kind: 'seven_day', percentUsed: 85 }]))

    expect(await bandText($)).toMatch(/週制限 85%/)
  })

  test('週の枠が消えたら出さない', async ($, on) => {
    const clock = setup(on)
    on('session.measure', (_$, e) => ({ changed: e.changed }))

    await submit($, clock, '文言を直して')
    await $.session.measure(measure([{ kind: 'seven_day', percentUsed: 40 }]))
    await $.session.measure(measure([]))

    expect(await bandText($)).not.toMatch(/週制限/)
  })
})
