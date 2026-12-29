import { describe, expect, test } from 'claude-code/testing'

import { type Engine, setup } from './helpers'

const runCommand = async ($: Engine) =>
  (await $.command.run({ command: 'session-log', args: '' } as never)) as { text?: string }

describe('/session-log の返事', () => {
  test('ペインが画面に出たら、開いたと返す', async ($, on) => {
    setup(on)
    on('ui.open', () => ({ value: { isPlaced: true as const } }))

    expect((await runCommand($)).text).toBe('指示の履歴を開きました。')
  })

  test('ペインを出せない画面では、開いたと言わずに表示できないと返す', async ($, on) => {
    setup(on)
    on('ui.open', () => ({ value: { isPlaced: false as const, reason: 'no-surface' } }))

    expect((await runCommand($)).text).toBe('この画面では指示の履歴のペインを表示できません。')
  })
})
