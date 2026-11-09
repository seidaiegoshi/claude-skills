import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionRateLimit, UiPressArgument } from 'claude-code'

import type {
  Background,
  Commit,
  CommitState,
  Entry,
  EntryStatus,
  GitOp,
  GitOpKind,
  Graph,
  GraphCommit,
  PaneTab,
  Place,
  Task,
  TaskStatus,
  WeeklyLimit,
} from '../types'

const PANE = 'session-log'
const TITLE = '指示の履歴'
const MAX_ENTRIES = 200
const PROGRESS_TOOL = 'mcp__session-log__progress'
// アプリのタスク一覧の道具。これがあるセッションでは段階の申告をここから作り、progress を別に呼ばせない
const PLAN_TOOL = 'mcp__ccd_turn__update_plan'
const BAR_CELLS = 12

// 小さい作業だと申告を省いて進捗バーが準備中のまま終わるので、道具を使う作業は規模によらず申告させる
const PROGRESS_RULE =
  `道具を使って進める作業は、規模によらず着手時に ${PROGRESS_TOOL} で plan(段階名の配列、2〜6個)を送る。` +
  '段階を終えるたびに done(終えた段階の数)を送る。質問に答えるだけで道具を使わないときは送らない。'

const entries = atom({ plugin: 'session-log', key: 'entries' } as const, [])
const now = atom({ plugin: 'session-log', key: 'now' } as const, 0)
const place = atom({ plugin: 'session-log', key: 'place' } as const, null)
const tasks = atom({ plugin: 'session-log', key: 'tasks' } as const, [])
const lastHead = atom({ plugin: 'session-log', key: 'lastHead' } as const, null)
const sessionTitle = atom({ plugin: 'session-log', key: 'title' } as const, null)
const sessionOverview = atom({ plugin: 'session-log', key: 'overview' } as const, null)
const background = atom({ plugin: 'session-log', key: 'background' } as const, [])
const paneTab = atom({ plugin: 'session-log', key: 'tab' } as const, 'history')
const graph = atom({ plugin: 'session-log', key: 'graph' } as const, null)
const weekly = atom({ plugin: 'session-log', key: 'weekly' } as const, null)

const TITLE_MODEL = 'haiku'
const TITLE_HISTORY = 4
const BACKFILL = 5
const OVERVIEW_HISTORY = 8
const TITLE_RULE =
  'Claude Code のセッションに、いま何に取り組んでいてどこまで進んだかが一目で分かるタイトルを付ける。' +
  '50字以内の日本語1行で「内容 — 状態」の形にし、タイトルだけを返す。' +
  '内容はいまの指示の話題で書き、前の指示は、いまの指示が短くて何の話か分からないときの手がかりにだけ使って前の話題を引きずらない。' +
  'どの画面・機能の何をどうするのかを具体的な名詞で書く(「修正」「対応」だけで終わらせない)。' +
  'Issue 番号は別の場所に出すので付けない。状態は渡された段階をもとに短く書く。'
const OVERVIEW_RULE =
  'Claude Code のセッション全体が何の作業かを、あとで見返す人が一目で分かるように説明する。' +
  '40字ほどの日本語1行にし、概要だけを返す。渡された指示と作業を通して見て、' +
  '最近の指示1つの話題ではなく、セッションを貫く作業の目的を、画面・機能などの具体的な名詞で書く。' +
  '状態や進み具合・Issue 番号は書かない。'

const ICON: Record<EntryStatus, string> = {
  queued: '…',
  running: '▶',
  done: '✓',
  aborted: '■',
  error: '✗',
}
const STATUS_WORD: Record<EntryStatus, string> = {
  queued: '待ち',
  running: '作業中',
  done: '完了',
  aborted: '中断',
  error: 'エラー',
}
// 人が打った指示だけを残す(デスクトップアプリからの送信は sdk になる)
const PERSON_ORIGINS = new Set(['composer', 'bridge', 'sdk', 'channel', 'slack-ping'])

const HHMM = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo',
  hour: '2-digit',
  minute: '2-digit',
})

const MAX_TEXT = 4000
const PANE_LIMIT = 50
const PANE_COLUMNS = 30
const TRACK_H = 20
const AMBER = '#D97706'
const FONT = '-apple-system, system-ui, sans-serif'

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

// 全文を見せるので改行は残し、行末の空白と3行以上の空行だけ詰める
const tidy = (text: string) =>
  text
    .split('\n')
    .map(line => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT)

// 過去の指示には system-reminder などの付帯ブロックが混ざるので落とす
const stripTags = (text: string) =>
  text.replace(/<([a-z][\w-]*)[^>]*>[\s\S]*?<\/\1>/g, '').trim()

const matchKey = (text: string) => oneLine(text).slice(0, 80)

const clock = (ms: number) => (ms === 0 ? '--:--' : HHMM.format(ms))

const duration = (seconds: number) =>
  seconds < 60 ? `${seconds}秒` : `${Math.floor(seconds / 60)}分${seconds % 60}秒`

const isRunning = (entry: Entry) => entry.status === 'running'
const isQueued = (entry: Entry) => entry.status === 'queued'

// 色は作業中と待ちだけに付け、終わった指示は状態を問わずグレーにする
const toneOf = (entry: Entry) => (isRunning(entry) ? 'blue' : isQueued(entry) ? 'yellow' : 'gray')

const latestRunning = (list: Entry[]) => list.findLast(isRunning)

// 走っているターンに待ちの指示が取り込まれると作業中が複数になる。
// 進捗を申告した指示があればそれを主とし、バーがそちらから外れないようにする
const focusRunning = (list: Entry[]) =>
  list.findLast(entry => isRunning(entry) && entry.steps.length > 0) ?? latestRunning(list)

const newEntry = (
  fields: Pick<Entry, 'id' | 'text' | 'at' | 'startedAt' | 'status' | 'turnId'>,
): Entry => ({
  ...fields,
  seconds: null,
  files: [],
  steps: [],
  done: 0,
  commits: [],
  gitOps: [],
  ask: null,
  summary: null,
})

const bar = (done: number, total: number, cells = BAR_CELLS) => {
  const filled = Math.round((done / total) * cells)
  return { filled: '█'.repeat(filled), rest: '░'.repeat(cells - filled) }
}

// 終えた段階の次を「いまの段階」とみなす
const currentStep = (entry: Entry) => entry.steps[entry.done] ?? '仕上げ'

const stepLabel = (entry: Entry) =>
  `${Math.min(entry.done + 1, entry.steps.length)}/${entry.steps.length} ${currentStep(entry)}`

const firstLine = (text: string) => text.split('\n')[0] ?? ''

type Meter = { done: number; total: number; label: string; tone: 'running' | 'done' | 'stopped' }

// 段階の申告が無い作業も1段のバーにして、帯にいつもバーを出す
const meterOf = (entry: Entry): Meter => {
  const total = entry.steps.length
  if (isRunning(entry) || isQueued(entry)) {
    return total > 0
      ? { done: entry.done, total, label: stepLabel(entry), tone: 'running' }
      : { done: 0, total: 1, label: '準備中', tone: 'running' }
  }
  // 最後の done を送らずに終えることがあるので、完了した作業は満たす
  if (entry.status === 'done') {
    return total > 0
      ? { done: total, total, label: `${total}/${total} 完了`, tone: 'done' }
      : { done: 1, total: 1, label: '完了', tone: 'done' }
  }
  return { done: entry.done, total: Math.max(total, 1), label: STATUS_WORD[entry.status], tone: 'stopped' }
}

const METER_FILL: Record<Meter['tone'], string> = { running: AMBER, done: '#16A34A', stopped: '#8A8780' }
const METER_COLOR: Record<Meter['tone'], string> = { running: 'yellow', done: 'green', stopped: 'gray' }

// 通知を取りこぼすと残り続けるので、長く経った記録は終わったものとみなす
const BACKGROUND_TTL_MS = 3 * 60 * 60 * 1000
const liveBackground = (list: Background[], at: number) => list.filter(item => at - item.at < BACKGROUND_TTL_MS)

// 通知の本文に ID がある作業を消す。ID の分からない Bash は古い順に1件ずつ消す
const settleBackground = (list: Background[], notice: string) => {
  const rest = list.filter(item => !(item.id && notice.includes(item.id)))
  if (rest.length < list.length) return rest
  const blind = rest.findIndex(item => item.kind === 'shell' && item.id === null)
  return blind === -1 ? rest : rest.filter((_, i) => i !== blind)
}

// 帯に出すのは作業中の指示、無ければ最後に終わった指示
const bandTarget = (list: Entry[]) => focusRunning(list) ?? list.findLast(entry => !isQueued(entry))

const elapsedOf = (entry: Entry, current: number) =>
  isRunning(entry) ? Math.max(0, Math.round((current - entry.startedAt) / 1000)) : entry.seconds

const startRunning = (entry: Entry, turnId: string | null, at: number): Entry => ({
  ...entry,
  status: 'running',
  turnId,
  startedAt: isRunning(entry) ? entry.startedAt : at,
  seconds: null,
})

const escapeXml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// SVG の文字幅の見積もり。全角は字の大きさぶん、半角はその6割
const textWidth = (text: string, size: number) =>
  [...text].reduce((sum, ch) => sum + ((ch.codePointAt(0) ?? 0) > 0x2e80 ? size : size * 0.6), 0)

const fitText = (text: string, size: number, room: number) => {
  if (textWidth(text, size) <= room) return text
  let cut = [...text]
  while (cut.length > 1 && textWidth(`${cut.join('')}…`, size) > room) cut = cut.slice(0, -1)
  return `${cut.join('')}…`
}

// plan-progress に倣い、溝の上を塗りが進み、先頭のカプセルにいまの段階を書く
const trackSvg = (meter: Meter, width: number) => {
  const { total } = meter
  const color = METER_FILL[meter.tone]
  const fx = (meter.done / total) * width
  const r = TRACK_H / 2
  const marks = Array.from({ length: total - 1 }, (_, i) => i)
    .map(i => {
      const x = ((i + 1) / total) * width
      const passed = x < fx - 1
      return `<circle cx="${x.toFixed(1)}" cy="${r}" r="1.6" fill="${passed ? '#FFFFFF' : '#A8A69E'}" opacity="${passed ? 0.85 : 0.6}"/>`
    })
    .join('')
  const label = fitText(meter.label, 11, width - 20)
  const pillW = Math.min(width, textWidth(label, 11) + 20)
  const pillX = Math.max(0, Math.min(width - pillW, fx - pillW / 2))
  const fill = fx > 0 ? `<rect width="${Math.max(fx, TRACK_H).toFixed(1)}" height="${TRACK_H}" rx="${r}" fill="${color}" opacity="0.45"/>` : ''

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${TRACK_H}" viewBox="0 0 ${width} ${TRACK_H}">` +
    `<rect width="${width}" height="${TRACK_H}" rx="${r}" fill="#808080" opacity="0.18"/>` +
    fill +
    marks +
    `<rect x="${pillX.toFixed(1)}" width="${pillW.toFixed(1)}" height="${TRACK_H}" rx="${r}" fill="${color}"/>` +
    `<text x="${(pillX + pillW / 2).toFixed(1)}" y="${r + 4}" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="600" fill="#FFFFFF">${escapeXml(label)}</text>` +
    '</svg>'
  )
}

const updateEntry = (list: Entry[], target: Entry | undefined, change: (entry: Entry) => Entry) =>
  target ? list.map(entry => (entry.id === target.id ? change(entry) : entry)) : list

const updateRunning = (list: Entry[], change: (entry: Entry) => Entry) =>
  updateEntry(list, latestRunning(list), change)

const TASK_ORDER: Record<TaskStatus, number> = { in_progress: 0, pending: 1, completed: 2 }

// 残っているタスクを、手を付けているもの → 未着手の順に並べる
const openTasks = (list: Task[]) =>
  list
    .filter(task => task.status !== 'completed')
    .sort((a, b) => TASK_ORDER[a.status] - TASK_ORDER[b.status])

const isTaskStatus = (value: unknown): value is TaskStatus =>
  value === 'pending' || value === 'in_progress' || value === 'completed'

const asSteps = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((step): step is string => typeof step === 'string' && step.trim() !== '')
    : null

// update_plan の1回の呼び出しを、段階名の一覧と終えた数に直す。items は丸ごとの置き換え、ほかは終えた数の増分
const planChange = (e: { items?: unknown; advance?: unknown; done?: unknown }, entry: Entry) => {
  if (Array.isArray(e.items)) {
    const items = e.items.filter(
      (item): item is { content: string; status?: unknown } =>
        typeof item?.content === 'string' && item.content.trim() !== '',
    )
    return {
      steps: items.map(item => item.content),
      done: items.filter(item => item.status === 'completed').length,
    }
  }
  const added = (e.advance === true ? 1 : 0) + (Array.isArray(e.done) ? e.done.length : 0)
  return { steps: entry.steps, done: Math.min(entry.steps.length, entry.done + added) }
}

const basename = (path: string) => path.replace(/\/+$/, '').split('/').pop() ?? path

const COMMIT_COLOR: Record<CommitState, string> = {
  branch: 'yellow',
  merged: 'cyan',
  pushed: 'green',
  gone: 'gray',
}

const commitWord = (state: CommitState, base: string) =>
  ({
    branch: '未マージ',
    merged: `${base}にマージ済み`,
    pushed: `${base}にマージ・push済み`,
    gone: '書き換え済み',
  })[state]

// /start-issue が切る <接頭辞>/<番号>-<スラッグ> の形だけを Issue に紐づくブランチとみなす
const ISSUE_BRANCH = /^(?:[^/]+\/)?(\d+)-(.+)$/

// 例: 「#45 pane-width」「develop」。作業ブランチに付く claude/ は省く
const branchLabel = (branch: string) => {
  const issue = ISSUE_BRANCH.exec(branch)
  return issue ? `#${issue[1]} ${issue[2]}` : branch.replace(/^claude\//, '')
}

// git@github.com:o/r.git・https://github.com/o/r.git・ssh://git@github.com/o/r の3つの書き方を受ける
const GITHUB_REMOTE = /^(?:(?:https?|ssh):\/\/)?(?:[^@/]+@)?github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/

const githubUrlOf = (remote: string | null) => {
  const matched = remote ? GITHUB_REMOTE.exec(remote) : null
  return matched ? `https://github.com/${matched[1]}/${matched[2]}` : null
}

type ChipKind = 'local' | 'cloud' | 'issue' | 'from' | 'worktree' | 'branch' | 'dirty' | 'ahead' | 'merged' | 'pushed' | 'weekly'
// color は種類の決まった色の代わりに使う色(週の利用枠は使った割合に応じて変える)
type Chip = { kind: ChipKind; text: string; href?: string; color?: string }

// 色は明るい配色でも暗い配色でも読める中間の濃さ。ブランチ名は太字にするのでアイコンだけ薄くする
// icon は Lucide(ISC)の線画、emoji は SVG を描けないターミナルでの代わり
const CHIP_STYLE: Record<ChipKind, { color: string; name: string; emoji: string; icon: string }> = {
  local: { color: '#8A877F', name: 'ローカル', emoji: '💻', icon: '<path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16"/>' },
  cloud: { color: '#22A6B8', name: 'クラウド', emoji: '☁️', icon: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>' },
  issue: { color: '#A855F7', name: 'Issue', emoji: '🎫', icon: '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2"/><path d="M13 17v2"/><path d="M13 11v2"/>' },
  from: { color: '#3B82F6', name: '切った元', emoji: '🌱', icon: '<circle cx="12" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><path d="M18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9"/><path d="M12 12v3"/>' },
  worktree: { color: '#22A055', name: 'ワークツリー', emoji: '🌳', icon: '<path d="M20 10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2.5a1 1 0 0 1-.8-.4l-.9-1.2A1 1 0 0 0 15 3h-2a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z"/><path d="M20 21a1 1 0 0 0 1-1v-3a1 1 0 0 0-1-1h-2.9a1 1 0 0 1-.88-.55l-.42-.85a1 1 0 0 0-.92-.6H13a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z"/><path d="M3 5a2 2 0 0 0 2 2h3"/><path d="M3 3v13a2 2 0 0 0 2 2h3"/>' },
  branch: { color: '#8A877F', name: 'ブランチ', emoji: '🌿', icon: '<line x1="6" x2="6" y1="3" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>' },
  dirty: { color: '#D08A10', name: '未コミット', emoji: '✏️', icon: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/>' },
  ahead: { color: '#E0682C', name: '未マージ', emoji: '⬆️', icon: '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M6 21V9a9 9 0 0 0 9 9"/>' },
  merged: { color: '#22A055', name: 'マージ済み', emoji: '✅', icon: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>' },
  pushed: { color: '#0EA5E9', name: 'push 済み', emoji: '☁️', icon: '<path d="m17 15-5.5 5.5L9 18"/><path d="M5 17.743A7 7 0 1 1 15.71 10h1.79a4.5 4.5 0 0 1 1.5 8.742"/>' },
  weekly: { color: '#8A877F', name: '週制限', emoji: '📊', icon: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>' },
}

const ICON_SIZE = 14

// 帯の札。デスクトップのボタンは中の文字の色を描かないので、色は Button の外に置いた線画で出す。
// ターミナルは線画を描けないので、絵文字と色付きの文字にする
const TAB_STYLE: Record<PaneTab, { color: string; label: string; emoji: string; icon: string }> = {
  history: {
    color: '#3B82F6',
    label: '履歴',
    emoji: '🕘',
    icon: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  },
  git: {
    color: '#E0682C',
    label: 'Git',
    emoji: '🔀',
    icon: '<circle cx="5" cy="6" r="3"/><path d="M5 9v6"/><circle cx="5" cy="18" r="3"/><path d="M12 3v18"/><circle cx="19" cy="6" r="3"/><path d="M16 15.7A9 9 0 0 0 19 9"/>',
  },
}

const lineSvg = (color: string, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${ICON_SIZE}" height="${ICON_SIZE}" viewBox="0 0 24 24" fill="none" ` +
  `stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`

const DAY_MS = 24 * 60 * 60 * 1000
const JST_MS = 9 * 60 * 60 * 1000
const jstDay = (ms: number) => Math.floor((ms + JST_MS) / DAY_MS)

// 今日の分の使用率の幅。リセットの日は前後で 7% ずつ、ほかの日は 14% ずつ使う。
// 例: 水曜リセットなら 水 0〜7・木 7〜21・…・火 77〜91・リセット前の水 91〜98。目安は幅の終わり
type DayBudget = { start: number; target: number }

const weeklyBudget = (resetsAt: string | null, at: number): DayBudget | null => {
  const reset = resetsAt ? Date.parse(resetsAt) : Number.NaN
  if (Number.isNaN(reset) || reset <= at) return null
  const daysLeft = jstDay(reset) - jstDay(at)
  if (daysLeft > 7) return null
  if (daysLeft === 0) return { start: 91, target: 98 }
  if (daysLeft === 7) return { start: 0, target: 7 }
  const target = 7 + 14 * (7 - daysLeft)
  return { start: target - 14, target }
}

// 今日の分に届いていなければグレー、今日の分の半分までは水色、目安までは黄色、目安を超えたら赤。
// 目安が分からないときは使用率だけで、半分までグレー・8割まで黄色・その上は赤
const weeklyColor = (percent: number, budget: DayBudget | null) => {
  if (!budget) return percent >= 80 ? '#DC2626' : percent >= 50 ? '#CA8A04' : '#8A877F'
  if (percent > budget.target) return '#DC2626'
  if (percent < budget.start) return '#8A877F'
  return percent - budget.start <= (budget.target - budget.start) / 2 ? '#0EA5E9' : '#CA8A04'
}

const weeklyOf = (limits: readonly SessionRateLimit[]): WeeklyLimit | null => {
  const found = limits.find(limit => limit.kind === 'seven_day')
  return found ? { percentUsed: found.percentUsed, resetsAt: found.resetsAt ?? null } : null
}

// 何の数字かはアイコンで分かるので、使用率/今日の目安だけ出す。例: 23%/35%
const weeklyChip = (limit: WeeklyLimit, at: number): Chip => {
  const used = Math.round(limit.percentUsed)
  // 前の版で覚えた値には resetsAt が無い
  const budget = weeklyBudget(limit.resetsAt ?? null, at)
  return {
    kind: 'weekly',
    text: budget ? `${used}%/${budget.target}%` : `${used}%`,
    color: weeklyColor(used, budget),
  }
}

const iconSvg = (chip: Chip) => lineSvg(chip.color ?? CHIP_STYLE[chip.kind].color, CHIP_STYLE[chip.kind].icon)

// 書き換えで消えた gone は作り直した側と二重になるので数えない
const hasSessionCommits = (list: Entry[]) => list.some(entry => entry.commits.some(commit => commit.state !== 'gone'))

// 例: ローカル #160 feature から ワークツリー dispatch-by-slot 未コミット 3 未マージ 2(それぞれにアイコン)。
// 未マージが無くなると、develop マージ済み・未push か push 済み のどちらかを出す。
// 切ったばかりのブランチも未マージ 0 なので、このセッションでコミットしたときだけ出す
const placeChips = (where: Place, isWorked: boolean): Chip[] => {
  const issue = where.branch ? ISSUE_BRANCH.exec(where.branch) : null
  // 前の版で覚えた場所には githubUrl が無い
  const githubUrl = where.githubUrl ?? null
  const chips: (Chip | null)[] = [
    where.isCloud ? { kind: 'cloud', text: 'クラウド' } : { kind: 'local', text: 'ローカル' },
    issue
      ? { kind: 'issue', text: `#${issue[1]}`, ...(githubUrl ? { href: `${githubUrl}/issues/${issue[1]}` } : {}) }
      : null,
    where.worktree && where.from ? { kind: 'from', text: `${where.from} から` } : null,
    where.worktree ? { kind: 'worktree', text: 'ワークツリー' } : null,
    where.branch ? { kind: 'branch', text: issue?.[2] ?? branchLabel(where.branch) } : null,
    where.dirty > 0 ? { kind: 'dirty', text: `未コミット ${where.dirty}` } : null,
    where.base && where.ahead > 0 ? { kind: 'ahead', text: `未マージ ${where.ahead}` } : null,
    isWorked && where.landed === 'merged' ? { kind: 'merged', text: `${where.base} マージ済み・未push` } : null,
    isWorked && where.landed === 'pushed' ? { kind: 'pushed', text: 'push 済み' } : null,
  ]
  return chips.filter((chip): chip is Chip => chip !== null)
}

async function gitLine($: EngineInterface, args: string[], cwd?: string) {
  const ran = await $.process.run(['git', ...args], { timeoutMs: 5000, ...(cwd ? { cwd } : {}) })
  return ran.exitCode === 0 ? ran.stdout.trim() || null : null
}

// 何も出力しない判定(merge-base --is-ancestor など)は終了コードで答えを読む
async function gitOk($: EngineInterface, args: string[]) {
  const ran = await $.process.run(['git', ...args], { timeoutMs: 5000 })
  return ran.exitCode === 0
}

const lines = (text: string | null) => (text ? text.split('\n').filter(line => line !== '') : [])

// マージ先は origin/HEAD が指すブランチ。設定の無いリポジトリでは よくある名前を探す
async function baseBranch($: EngineInterface, root: string) {
  const remoteHead = await gitLine($, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], root)
  if (remoteHead) return remoteHead.replace(/^origin\//, '')
  for (const name of ['develop', 'main', 'master']) {
    if (await gitLine($, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`], root)) return name
  }
  return null
}

// ワークツリーは作業の締めで消えるので、判定はメインの作業ツリーで行う
async function commitState($: EngineInterface, root: string, base: string, sha: string) {
  const holders = lines(
    await gitLine($, ['branch', '-a', '--contains', sha, '--format=%(refname:short)'], root),
  )
  if (holders.includes(`origin/${base}`)) return 'pushed'
  if (holders.includes(base)) return 'merged'
  return holders.length > 0 ? 'branch' : 'gone'
}

// push まで届いたコミットはそれ以上動かないので見直さない
async function refreshCommits($: EngineInterface) {
  const repo = await $.session.repo()
  const base = repo ? await baseBranch($, repo.root) : null
  if (!repo || !base) return

  const list = await read($, entries)
  const states = new Map<string, CommitState>()
  for (const commit of list.flatMap(entry => entry.commits)) {
    if (commit.state !== 'pushed' && !states.has(commit.sha)) {
      states.set(commit.sha, await commitState($, repo.root, base, commit.sha))
    }
  }
  if (states.size === 0) return

  await update($, entries, current =>
    current.map(entry =>
      entry.commits.some(commit => states.has(commit.sha))
        ? {
            ...entry,
            commits: entry.commits.map(commit => ({
              ...commit,
              state: states.get(commit.sha) ?? commit.state,
            })),
          }
        : entry,
    ),
  )
}

const GIT_OP_WORD: Record<GitOpKind, string> = {
  commit: 'コミット',
  merge: 'マージ',
  rebase: 'リベース',
  'cherry-pick': 'cherry-pick',
  reset: 'リセット',
  push: 'push',
  pull: 'pull',
  branch: 'ブランチ作成',
  'branch-delete': 'ブランチ削除',
  worktree: 'ワークツリー作成',
  'worktree-remove': 'ワークツリー削除',
  tag: 'タグ',
  'pr-create': 'PR作成',
  'pr-merge': 'PRマージ',
  'pr-close': 'PRクローズ',
}

// 引用符の中の空白では切らない。$(...) や heredoc までは解かない
const tokenize = (segment: string) =>
  [...segment.matchAll(/"((?:\\.|[^"\\])*)"|'([^']*)'|(\S+)/g)].map(m => m[1] ?? m[2] ?? m[3] ?? '')

// 値を取るオプション。これらの次の語は相手(ブランチ名など)として数えない
const VALUE_FLAGS = new Set(['-m', '-F', '-s', '-X', '--strategy', '--onto', '-b', '-B', '-c', '-C', '--title', '--body', '-t', '-T'])

const positionals = (args: string[]) =>
  args.filter((arg, i) => !arg.startsWith('-') && !VALUE_FLAGS.has(args[i - 1] ?? ''))

const has = (args: string[], ...flags: string[]) => args.some(arg => flags.includes(arg))

const op = (kind: GitOpKind, label: string, sha: string | null = null): GitOp => ({ kind, label, sha })

// git commit の出力の1行目「[ブランチ 短いsha] 件名」
const COMMIT_LINE = /^\[[^\]]*?\s([0-9a-f]{7,40})\] (.+)$/m
const PR_URL = /\/pull\/(\d+)/

const gitOpOf = (args: string[], stdout: string): GitOp | null => {
    let i = 0
  while (i < args.length && args[i]?.startsWith('-')) i += args[i] === '-C' || args[i] === '-c' ? 2 : 1
  const [sub, ...rest] = args.slice(i)
  const names = positionals(rest)
  const target = names.join(' ')
  const force = has(rest, '-f', '--force', '--force-with-lease') ? ' (force)' : ''

  if (has(rest, '--abort', '--quit', '--dry-run')) return null
  switch (sub) {
    case 'commit': {
      const made = COMMIT_LINE.exec(stdout)
      return made ? op('commit', made[2] ?? '', made[1] ?? null) : null
    }
    case 'merge':
      return op('merge', target)
    case 'rebase':
      return op('rebase', has(rest, '--continue') ? '続行' : target)
    case 'cherry-pick':
      return op('cherry-pick', target)
    case 'reset':
      return has(rest, '--hard') ? op('reset', target || 'HEAD') : null
    case 'push':
      return has(rest, '-d', '--delete') ? op('branch-delete', target) : op('push', `${target}${force}`.trim())
    case 'pull':
      return op('pull', target)
    case 'checkout':
    case 'switch': {
      const at = rest.findIndex(arg => ['-b', '-B', '-c', '-C'].includes(arg))
      return at >= 0 ? op('branch', rest[at + 1] ?? '') : null
    }
    case 'branch':
      if (has(rest, '-d', '-D', '--delete')) return op('branch-delete', target)
      return names.length > 0 && !has(rest, '--list', '-l', '-a', '-r', '-v', '-vv', '--contains', '--merged', '--no-merged', '--show-current') ? op('branch', names[0] ?? '') : null
    case 'worktree':
      if (names[0] === 'add') return op('worktree', basename(names[1] ?? ''))
      if (names[0] === 'remove') return op('worktree-remove', basename(names[1] ?? ''))
      return null
    case 'tag':
      return names.length > 0 && !has(rest, '-l', '--list', '-d') ? op('tag', names[0] ?? '') : null
    default:
      return null
  }
}

const ghOpOf = (args: string[], stdout: string): GitOp | null => {
  const [area, action, ...rest] = args
  if (area !== 'pr') return null
  const number = positionals(rest)[0]?.match(PR_URL)?.[1] ?? positionals(rest)[0]
  const label = number ? `#${number.replace(/^#/, '')}` : ''
  if (action === 'create') {
    const made = PR_URL.exec(stdout)
    return op('pr-create', made ? `#${made[1]}` : '')
  }
  if (action === 'merge') return op('pr-merge', label)
  if (action === 'close') return op('pr-close', label)
  return null
}

// cd や && で繋いだ1行から git / gh の操作を拾う。git の出力は最後の操作のものとみなす
const gitOpsOf = (command: string, stdout: string): GitOp[] =>
  command
    .split(/&&|\|\||;|\||\n/)
    .map(segment => tokenize(segment.trim()))
    .map(tokens => tokens.slice(tokens.findIndex(token => !/^[A-Z_][A-Z0-9_]*=/.test(token))))
    .map(([tool, ...args]) => (tool === 'git' ? gitOpOf(args, stdout) : tool === 'gh' ? ghOpOf(args, stdout) : null))
    .filter((found): found is GitOp => found !== null)

const readHead = ($: EngineInterface) => gitLine($, ['rev-parse', 'HEAD'])

// 前に見た HEAD から増えたコミットを、いま作業中の指示に付ける。
// 基点ブランチを取り込んだときに相手側のコミットまで付けないよう、第1親だけたどる
async function collectCommits($: EngineInterface) {
  const head = await readHead($)
  const last = await read($, lastHead)
  if (!head || head === last) return

  await update($, lastHead, () => head)
  if (!last) return

  const found: Commit[] = lines(await gitLine($, ['log', '--reverse', '--first-parent', '--format=%H%x09%s', `${last}..${head}`])).map(
    line => {
      const [sha = '', ...subject] = line.split('\t')
      return { sha, subject: subject.join('\t'), state: 'branch' }
    },
  )
  if (found.length === 0) return

  await update($, entries, list =>
    updateEntry(list, focusRunning(list) ?? list.at(-1), entry => ({
      ...entry,
      commits: [...entry.commits, ...found.filter(c => !entry.commits.some(known => known.sha === c.sha))],
    })),
  )
}

// どちらも取れなくても履歴と進捗の表示は続ける
async function refreshGit($: EngineInterface) {
  await collectCommits($).catch(() => {})
  await refreshCommits($).catch(() => {})
  await refreshPlace($)
  await refreshGraph($).catch(() => {})
}

// ブランチは指示のたびに切り替わりうるので毎回取り直す
async function refreshPlace($: EngineInterface) {
  try {
    await readPlace($)
  } catch {
    // 取れなくても履歴と進捗の表示は続ける
  }
}

// Git は切った元のブランチ名を残さないので、分岐点がいちばん近いブランチを切った元とみなす。
// 並んだら、ワークツリーを切るときの元になるメインの作業ツリーのブランチ、次にマージ先を選ぶ
async function cutFromBranch($: EngineInterface, root: string, current: string, base: string | null) {
  const mainBranch = await gitLine($, ['branch', '--show-current'], root)
  // 先頭の塊がメインの作業ツリー。ほかのワークツリーの作業ブランチは元にならない
  const others = new Set(
    lines(await gitLine($, ['worktree', 'list', '--porcelain'], root))
      .filter(line => line.startsWith('branch refs/heads/'))
      .map(line => line.slice('branch refs/heads/'.length))
      .filter(name => name !== mainBranch),
  )
  const candidates = lines(await gitLine($, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'], root)).filter(
    name => name !== current && !others.has(name),
  )
  const rank = (name: string) => (name === mainBranch ? 0 : name === base ? 1 : 2)
  let best: { name: string; distance: number } | null = null
  for (const name of candidates) {
    const counted = await gitLine($, ['rev-list', '--count', `${name}..HEAD`])
    if (counted === null) continue
    const distance = Number(counted)
    if (!best || distance < best.distance || (distance === best.distance && rank(name) < rank(best.name))) {
      best = { name, distance }
    }
  }
  return best?.name ?? null
}

async function readPlace($: EngineInterface) {
  const repo = await $.session.repo()
  const top = await gitLine($, ['rev-parse', '--show-toplevel'])
  const branch = await gitLine($, ['branch', '--show-current'])
  const base = repo ? await baseBranch($, repo.root) : null
  const isWorkBranch = Boolean(base && branch && branch !== base)
  const ahead = isWorkBranch ? Number(await gitLine($, ['rev-list', '--count', `${base}..HEAD`])) || 0 : 0
  // 未マージが無ければ、origin の基点ブランチまで届いたかで push 済みかを分ける
  const landed =
    isWorkBranch && ahead === 0
      ? (await gitOk($, ['merge-base', '--is-ancestor', 'HEAD', `origin/${base}`]))
        ? ('pushed' as const)
        : ('merged' as const)
      : null
  const worktree = repo && top && top !== repo.root ? basename(top) : null
  // 切った元はあとでメインの作業ツリーが切り替わると推定が変わるので、初めて見たときの値を使い続ける
  const previous = await read($, place)
  const from =
    !repo || !worktree || !branch
      ? null
      : previous?.worktree === worktree && previous.from
        ? previous.from
        : await cutFromBranch($, repo.root, branch, base)
  const where: Place = {
    // クラウドでは CLAUDE_CODE_REMOTE が立つ
    isCloud: (await $.env.get('CLAUDE_CODE_REMOTE')) === 'true',
    repo: repo ? basename(repo.root) : null,
    branch,
    worktree,
    from,
    base,
    githubUrl: githubUrlOf(repo?.remote ?? null),
    dirty: lines(await gitLine($, ['status', '--porcelain'])).length,
    ahead,
    landed,
  }
  await update($, place, () => where)
}

const GRAPH_LIMIT = 150
const GRAPH_COLUMNS = 90
const LANE_W = 12
const ROW_H = 24
const LANE_COLORS = ['#0EA5E9', '#D946EF', '#F59E0B', '#22C55E', '#EF4444', '#8B5CF6', '#14B8A6', '#F97316']
const laneColor = (lane: number) => LANE_COLORS[lane % LANE_COLORS.length] ?? '#8A8780'

// 件名にタブが入っていても切れないよう、件名を最後の項目にして残りをまとめる
const parseCommit = (line: string): GraphCommit | null => {
  const [sha = '', parents = '', refs = '', author = '', at = '0', ...subject] = line.split('\t')
  if (!sha) return null
  return {
    sha,
    parents: parents.split(' ').filter(Boolean),
    refs: refs.split(', ').filter(ref => ref !== '' && !ref.endsWith('/HEAD')),
    subject: subject.join('\t'),
    author,
    at: Number(at) || 0,
  }
}

async function loadGraph($: EngineInterface): Promise<Graph | null> {
  const repo = await $.session.repo()
  const log = await gitLine($, ['log', '--all', '--topo-order', `-n${GRAPH_LIMIT}`, '--format=%H%x09%P%x09%D%x09%an%x09%ct%x09%s'])
  if (log === null) return null
  const worktreeBranches = lines(await gitLine($, ['worktree', 'list', '--porcelain'], repo?.root))
    .filter(line => line.startsWith('branch refs/heads/'))
    .map(line => line.slice('branch refs/heads/'.length))
  return {
    commits: lines(log)
      .map(parseCommit)
      .filter((commit): commit is GraphCommit => commit !== null),
    worktreeBranches,
    loadedAt: await $.clock.now(),
  }
}

// 読めなかったときに何も書かないと、初回は「読み込んでいます」のまま止まって見える
async function refreshGraph($: EngineInterface) {
  const loaded = await loadGraph($).catch(() => null)
  await update($, graph, prev =>
    loaded ?? { commits: prev?.commits ?? [], worktreeBranches: prev?.worktreeBranches ?? [], loadedAt: prev?.loadedAt ?? 0, isFailed: true },
  )
}

// before / after はその行に入る前と出たあとの、レーンごとに待っている sha。forks はこのコミットから親へ伸びるレーン
type GraphRow = {
  commit: GraphCommit
  lane: number
  before: (string | null)[]
  after: (string | null)[]
  forks: number[]
}

const freeLane = (lanes: (string | null)[]) => {
  const at = lanes.indexOf(null)
  return at === -1 ? lanes.length : at
}

// 新しい順にたどり、コミットは自分を待つレーンに置き、第1親がそのレーンを継ぐ。
// ほかの親は待っているレーンがあれば合流し、無ければ空いたレーンを割り当てる
const layoutGraph = (commits: GraphCommit[]): GraphRow[] => {
  const lanes: (string | null)[] = []
  return commits.map(commit => {
    const before = [...lanes]
    const found = lanes.indexOf(commit.sha)
    const lane = found === -1 ? freeLane(lanes) : found
    lanes.forEach((waiting, i) => {
      if (waiting === commit.sha) lanes[i] = null
    })
    const [first, ...rest] = commit.parents
    lanes[lane] = first ?? null
    const forks = first ? [lane] : []
    for (const parent of rest) {
      const waiting = lanes.indexOf(parent)
      const target = waiting === -1 ? freeLane(lanes) : waiting
      lanes[target] = parent
      forks.push(target)
    }
    while (lanes.length > 0 && lanes.at(-1) === null) lanes.pop()
    return { commit, lane, before, after: [...lanes], forks }
  })
}

const laneX = (lane: number) => lane * LANE_W + LANE_W / 2

const curve = (x1: number, y1: number, x2: number, y2: number, color: string) => {
  const my = (y1 + y2) / 2
  return `<path d="M${x1} ${y1}C${x1} ${my} ${x2} ${my} ${x2} ${y2}" stroke="${color}" stroke-width="2" fill="none"/>`
}

// 行の上半分は前の行から来た線、下半分は次の行へ続く線。行の SVG を縦に積むと1本につながる
const rowLines = (row: GraphRow) => {
  const mid = ROW_H / 2
  const x = laneX(row.lane)
  const top = row.before.map((waiting, i) =>
    waiting === null ? '' : curve(laneX(i), 0, waiting === row.commit.sha ? x : laneX(i), mid, laneColor(i)),
  )
  const bottom = row.after.map((waiting, i) => {
    if (waiting === null) return ''
    const above = row.before[i] ?? null
    const pass = above !== null && above !== row.commit.sha ? curve(laneX(i), mid, laneX(i), ROW_H, laneColor(i)) : ''
    const fork = row.forks.includes(i) ? curve(x, mid, laneX(i), ROW_H, laneColor(i)) : ''
    return pass + fork
  })
  return [...top, ...bottom].join('')
}

const ago = (seconds: number) =>
  seconds < 3600
    ? `${Math.max(1, Math.floor(seconds / 60))}分前`
    : seconds < 86400
      ? `${Math.floor(seconds / 3600)}時間前`
      : `${Math.floor(seconds / 86400)}日前`

// copy は押したときにクリップボードへ入れる名前(HEAD -> と tag: を外したもの)
type RefBadge = { text: string; copy: string; isRemote: boolean; isHead: boolean }

// origin/ とタグは枠だけの印に、ワークツリーで開いているブランチは 🌳 を添える
const refBadges = (refs: string[], worktreeBranches: string[]): RefBadge[] =>
  refs.map(ref => {
    const isHead = ref.startsWith('HEAD -> ')
    const name = ref.replace(/^HEAD -> /, '')
    const isRemote = name.startsWith('origin/') || name.startsWith('tag: ')
    const label = name.replace(/^tag: /, '🏷 ').replace(/^claude\//, '')
    return {
      text: worktreeBranches.includes(name) && !isHead ? `🌳 ${label}` : label,
      copy: name.replace(/^tag: /, ''),
      isRemote,
      isHead,
    }
  })

// 件名やブランチ名は押せるよう Text で描くので、SVG はレーンの線と点だけにする
const graphLanesSvg = (row: GraphRow, laneCount: number) => {
  const mid = ROW_H / 2
  const x = laneX(row.lane)
  const color = laneColor(row.lane)
  const width = laneCount * LANE_W
  const isHead = row.commit.refs.some(ref => ref === 'HEAD' || ref.startsWith('HEAD -> '))
  const node = isHead
    ? `<circle cx="${x}" cy="${mid}" r="5" fill="none" stroke="${color}" stroke-width="2.5"/><circle cx="${x}" cy="${mid}" r="2" fill="${color}"/>`
    : `<circle cx="${x}" cy="${mid}" r="4" fill="${color}"/>`
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${ROW_H}" viewBox="0 0 ${width} ${ROW_H}">` +
    rowLines(row) +
    node +
    '</svg>'
  )
}

// デスクトップなどのリモートの画面は $.ui.copy の経路がまだ無いので、macOS の pbcopy に渡す
async function copyText($: EngineInterface, text: string, surface: UiPressArgument['surface']) {
  const copied = await $.ui.copy({ text, surface }).catch(() => null)
  const isCopied =
    copied?.isCopied ||
    (await $.process
      .run(['pbcopy'], { stdin: text, timeoutMs: 3000 })
      .then(ran => ran.exitCode === 0)
      .catch(() => false))
  await $.ui.toast(isCopied ? `コピーしました: ${text}` : `コピーできませんでした: ${text}`)
}

// ターミナルは SVG を描かないので、レーンを ● と │ の文字で並べる
const graphRowLanes = (row: GraphRow, laneCount: number) =>
  Array.from({ length: laneCount }, (_, i) =>
    i === row.lane ? '●' : (row.before[i] ?? null) !== null || (row.after[i] ?? null) !== null ? '│' : ' ',
  ).join('')

// いまの指示より前の数件を、話題の手がかりとして古い順に渡す
const titleClues = (list: Entry[], target: Entry) => {
  const before = list.filter(entry => entry.id < target.id).slice(-TITLE_HISTORY)
  return before.length > 0
    ? ['前の指示(手がかりだけ、古い順):', ...before.map(entry => `- ${oneLine(entry.text).slice(0, 150)}`)]
    : []
}

const titlePrompt = (list: Entry[], target: Entry, where: Place | null, pending: number) =>
  [
    where?.branch ? `ブランチ: ${branchLabel(where.branch)}` : null,
    `いまの指示:\n${oneLine(target.text).slice(0, 300)}`,
    ...titleClues(list, target),
    !isRunning(target) && pending > 0
      ? `状態: 指示の作業はひと区切りし、バックグラウンドの作業 ${pending} 件の終わりを待っている`
      : !isRunning(target)
      ? `状態: 指示の作業を${STATUS_WORD[target.status]}で終え、次の指示を待っている`
      : target.steps.length > 0
        ? `段階: ${target.steps.map((step, i) => `${i < target.done ? '✓' : i === target.done ? '▶' : '○'}${step}`).join(' ')}`
        : '段階: 着手したところ',
  ]
    .filter(Boolean)
    .join('\n')

// 前置きや括弧、帯の一番上に出している Issue 番号を付けて返すことがあるので、1行目の中身だけを残す。概要も同じ形で返る
const cleanTitle = (text: string) =>
  firstLine(text.trim())
    .replace(/^(タイトル|title|概要|overview)\s*[:：]\s*/i, '')
    .replace(/^[「『"']+|[」』"']+$/g, '')
    .replace(/^#\d+\s*/, '')
    .trim()
    .slice(0, 60)

// 返事を待つ間に次の付け直しが始まったら、遅れた返事は捨てる
let titleRequest = 0
let overviewRequest = 0

// グラフは横幅が要るので、Git タブのときだけペインを広げる
const openPane = async ($: EngineInterface) =>
  $.ui.open({ id: PANE, title: TITLE, columns: (await read($, paneTab)) === 'git' ? GRAPH_COLUMNS : PANE_COLUMNS })

async function selectTab($: EngineInterface, tab: PaneTab) {
  await update($, paneTab, () => tab)
  await openPane($)
  // 人がターミナルで打った git 操作も拾えるよう、開くたびに読み直す
  if (tab === 'git') await refreshGraph($).catch(() => {})
}

// ペインは開きっぱなしにせず、帯を押したときだけ出し、もう一度押すと閉じる
// 帯から開くときは見たいタブを選んで開く。同じタブで開いていれば閉じる
async function togglePane($: EngineInterface, tab: PaneTab) {
  const pane = (await $.ui.panes()).find(open => open.id === PANE)
  const isVisible = pane?.isPlaced && pane.isShown
  if (isVisible && (await read($, paneTab)) === tab) {
    await $.ui.close({ id: PANE })
    return
  }
  // 開いている id への open は題名を付け直すだけで表に出ないので、裏や置き場待ちのペインは開き直す
  if (pane && !isVisible) await $.ui.close({ id: PANE })
  await selectTab($, tab)
}

async function refreshTitle($: EngineInterface) {
  const request = ++titleRequest
  const list = await read($, entries)
  const target = bandTarget(list)
  if (!target) return

  const reply = await $.model
    .complete({
      model: TITLE_MODEL,
      system: TITLE_RULE,
      prompt: titlePrompt(
        list,
        target,
        await read($, place),
        liveBackground(await read($, background), await $.clock.now()).length,
      ),
      maxTokens: 160,
      effort: 'low',
      timeoutMs: 15000,
    })
    .catch(() => null)
  const title = reply?.isAnswered ? cleanTitle(reply.text) : ''
  if (request !== titleRequest) return

  // 付けられなかったときは、前の指示のタイトルを残さず指示の1行目に戻す
  await update($, sessionTitle, () => title || null)
}

// 始まっている指示の要点と作業の要約を古い順に渡す。要約の無い指示は1行目で補う
const overviewPrompt = (list: Entry[]) =>
  list
    .filter(entry => !isQueued(entry))
    .slice(-OVERVIEW_HISTORY)
    .map(entry =>
      [`- 指示: ${entry.ask ?? oneLine(firstLine(entry.text)).slice(0, 150)}`, entry.summary ? `  作業: ${entry.summary}` : null]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n')

async function refreshOverview($: EngineInterface) {
  const request = ++overviewRequest
  const prompt = overviewPrompt(await read($, entries))
  if (!prompt) return

  const reply = await $.model
    .complete({
      model: TITLE_MODEL,
      system: OVERVIEW_RULE,
      prompt: `これまでの指示と作業(古い順):\n${prompt}`,
      maxTokens: 160,
      effort: 'low',
      timeoutMs: 15000,
    })
    .catch(() => null)
  const overview = reply?.isAnswered ? cleanTitle(reply.text) : ''
  if (request !== overviewRequest) return

  // 付けられなかったときは、前の概要を残す
  if (overview) await update($, sessionOverview, () => overview)
}

const SUMMARY_RULE =
  'Claude Code で人が出した指示と、それに対してやった作業を、あとで履歴を見返す人のために要約する。' +
  '次の2行だけを返す。\n指示: 指示の要点(40字以内)\n作業: 実際にやったことと結果(80字以内。終わっていない点があれば含める)'

const gitOpText = (found: GitOp) => `${GIT_OP_WORD[found.kind]} ${found.label}`.trim()

const summaryPrompt = (entry: Entry, answer: string) =>
  [
    `指示:\n${entry.text.slice(0, 1500)}`,
    `作業の終わりの返答:\n${answer.slice(0, 3000) || '(なし)'}`,
    entry.files.length > 0 ? `変えたファイル: ${entry.files.map(basename).join(', ')}` : null,
    entry.commits.length > 0 ? `コミット: ${entry.commits.map(commit => commit.subject).join(' / ')}` : null,
    entry.gitOps.length > 0 ? `git の操作: ${entry.gitOps.map(gitOpText).join(' / ')}` : null,
    `状態: ${STATUS_WORD[entry.status]}`,
  ]
    .filter(Boolean)
    .join('\n\n')

const pickLine = (text: string, head: string) =>
  new RegExp(`^\\s*${head}\\s*[:：]\\s*(.+)$`, 'm').exec(text)?.[1]?.trim() || null

// answers は指示の id から、その作業の終わりの返答へ
async function summarize($: EngineInterface, answers: Map<number, string>) {
  for (const entry of (await read($, entries)).filter(item => answers.has(item.id))) {
    const answer = answers.get(entry.id) ?? ''
    if (!answer && entry.files.length === 0 && entry.gitOps.length === 0) continue

    const reply = await $.model
      .complete({
        model: TITLE_MODEL,
        system: SUMMARY_RULE,
        prompt: summaryPrompt(entry, answer),
        maxTokens: 300,
        effort: 'low',
        timeoutMs: 20000,
      })
      .catch(() => null)
    const ask = reply?.isAnswered ? pickLine(reply.text, '指示') : null
    const summary = reply?.isAnswered ? pickLine(reply.text, '作業') : null
    if (!ask && !summary) continue

    await update($, entries, list =>
      updateEntry(list, entry, item => ({ ...item, ask: ask ?? item.ask, summary: summary ?? item.summary })),
    )
  }
}

// 裏の作業が終わった通知。待機中に届いたら、通知を受けて動くターンを最後の指示の続きとして作業中に戻す
async function settleNotice($: EngineInterface, text: string) {
  await update($, background, list => settleBackground(list, text))
  const list = await read($, entries)
  const last = list.findLast(entry => !isQueued(entry))
  if (last?.status === 'done' && !list.some(isRunning)) {
    await update($, entries, items =>
      updateEntry(items, last, entry => ({ ...entry, status: 'running' as const, turnId: null, seconds: null })),
    )
  }
}

// 裏で走らせた Bash を数える。ID は通知の本文と照らすために使い、結果の形が変わって取れなくても数には入れる
async function trackShell($: EngineInterface, result: unknown) {
  const id = /"backgroundTaskId":"([^"]+)"/.exec(JSON.stringify(result))?.[1] ?? null
  const at = await $.clock.now()
  await update($, background, list => [...list, { kind: 'shell' as const, id, at }])
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'session-log',
      description: 'このセッションの指示の履歴と進捗をペインで開く',
    })
    await $.tool.register({
      name: 'progress',
      description:
        '指示の作業の進み具合を、人が見ている進捗バーに出す。' +
        '着手時に plan で段階名の一覧を送り(送り直すと置き換わり、done は 0 に戻る)、' +
        '段階を終えるたびに done で終えた段階の数を送る。' +
        '道具を使って進める作業では規模によらず使い、質問に答えるだけのときは使わない。',
      inputSchema: {
        type: 'object',
        properties: {
          plan: {
            type: 'array',
            items: { type: 'string' },
            description: '段階名の一覧。各20字以内の日本語で、作業の順に並べる',
          },
          done: { type: 'integer', minimum: 0, description: '終えた段階の数' },
        },
      },
    })

    const known = await read($, entries)
    if (known.length === 0) {
      // 再開したセッションや途中から読み込んだときは、過去の指示を完了扱いで埋める
      // 指示ごとに、次の指示までの最後の返答を作業の結果として持っておく
      const past: { text: string; answer: string }[] = []
      for (const m of await $.session.messages()) {
        const last = past.at(-1)
        if (m.role === 'user' && !m.toolResults?.length) {
          const text = tidy(stripTags(m.text))
          if (text.length > 0) past.push({ text, answer: '' })
        } else if (m.role === 'assistant' && m.text.trim() && last) {
          last.answer = m.text
        }
      }
      const filled = past.slice(-MAX_ENTRIES).map((item, i, list) => ({
        ...item,
        entry: newEntry({
          id: -(list.length - i),
          text: item.text,
          at: 0,
          startedAt: 0,
          status: 'done',
          turnId: null,
        }),
      }))
      await update($, entries, () => filled.map(item => item.entry))
      // Haiku を呼びすぎないよう、要約は直近の数件だけ付ける
      void summarize($, new Map(filled.slice(-BACKFILL).map(item => [item.entry.id, item.answer])))
    } else {
      // 前の版が残した記録に、増えた項目の既定値を足す
      await update($, entries, list =>
        list.map(entry => ({
          ...entry,
          steps: entry.steps ?? [],
          done: entry.done ?? 0,
          startedAt: entry.startedAt ?? entry.at,
          commits: entry.commits ?? [],
          gitOps: entry.gitOps ?? [],
          ask: entry.ask ?? null,
          summary: entry.summary ?? null,
        })),
      )
    }

    // セッションを開き直すと裏の作業は残っていないので、前の記録を捨てる
    await update($, background, () => [])
    await refreshPlace($)
    void refreshGraph($).catch(() => {})
    // 次に測られるまで空にならないよう、いま分かっている週の利用枠を読んでおく
    const usage = await $.session.usage().catch(() => null)
    if (usage) await update($, weekly, () => weeklyOf(usage.rateLimits))

    // 作業中だけ経過時間を進める
    $.clock.every(5000, async () => {
      const list = await read($, entries)
      if (list.some(isRunning)) {
        const at = await $.clock.now()
        await update($, now, () => at)
      }
    })

    return next(e)
  })

  // 利用枠が1ポイント動くたびに届く。週の枠が消えたら(サブスクリプションでなくなったなど)出さない
  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('rateLimits')) {
      const found = weeklyOf(e.rateLimits)
      await update($, weekly, () => found)
    }
    return next(e)
  })

  on('command.run', { command: 'session-log' }, async $ => {
    await openPane($)

    return { text: '指示の履歴を開きました。' }
  })

  on('prompt.submit', async ($, e, next) => {
    if (e.origin.kind === 'task-notification') {
      await settleNotice($, e.text)
      return next(e)
    }
    const isPerson = PERSON_ORIGINS.has(e.origin.kind)
    const text = tidy(e.text)

    if (!isPerson || text.length === 0) {
      return next(e)
    }

    const at = await $.clock.now()
    // 走っているターンの最中に打った指示は、自分の番が来るまで待ちにする
    const queued = e.turnId !== undefined
    const entry = newEntry({
      id: at,
      text,
      at,
      startedAt: queued ? 0 : at,
      status: queued ? 'queued' : 'running',
      turnId: null,
    })
    await update($, entries, list => [...list, entry].slice(-MAX_ENTRIES))
    await update($, now, () => at)

    // タスク一覧の道具があれば進捗はそこから拾えるので、申告の決まりは足さない
    const tools = await $.tool.list().catch(() => [])
    if (tools.some(tool => tool.name === PLAN_TOOL)) {
      return next(e)
    }

    return next({ ...e, context: [...(e.context ?? []), PROGRESS_RULE] })
  })

  // 待ちの指示が自分のターンで始まったら、本文を照らして作業中に移す
  on('turn.start', async ($, e, next) => {
    // 指示の外(人の手元)で増えたコミットは拾わないよう、ターンの頭で HEAD を取り直す
    const head = await readHead($).catch(() => null)
    if (head) await update($, lastHead, () => head)
    const started = matchKey(e.text)
    const at = await $.clock.now()
    await update($, entries, list => {
      // 同じ文面の指示が前にもあるので、照らすのは最新の1件だけ
      const matched =
        started.length > 0
          ? list.findLast(
              entry => entry.at > 0 && entry.turnId === null && started.startsWith(matchKey(entry.text)),
            )
          : undefined
      // 他のフックが本文を書き換えると照らせないので、何も走っていなければ最も古い待ちを始める
      const own =
        matched ?? (list.some(isRunning) ? undefined : list.find(isQueued))
      return list.map(entry => {
        if (entry.id === own?.id) {
          return startRunning(entry, e.turnId, at)
        }
        // 待ちは送った順に進むので、追い越された待ちは取り込まれ済みとみなす
        if (own && isQueued(entry) && entry.id < own.id) {
          return { ...entry, status: 'done' as const }
        }
        if (isRunning(entry) && entry.turnId === null) {
          return { ...entry, turnId: e.turnId }
        }
        return entry
      })
    })
    // サブエージェントのターンでは付け直さない。ターンを待たせないよう返事は待たない
    if (focusRunning(await read($, entries))?.turnId === e.turnId) {
      void refreshTitle($)
    }

    return next(e)
  })

  // 待ちの指示は、走っているターンに途中から取り込まれることもある
  on('prompt.attachment', { type: 'queued_command' }, async ($, e, next) => {
    const body = oneLine(e.text)
    const at = await $.clock.now()
    await update($, entries, list => {
      const absorbed = list.find(entry => isQueued(entry) && body.includes(matchKey(entry.text)))
      const turnId = latestRunning(list)?.turnId ?? null
      return updateEntry(list, absorbed, entry => startRunning(entry, turnId, at))
    })

    return next(e)
  })

  on('tool.call', { tool: PROGRESS_TOOL }, async ($, e) => {
    const plan = asSteps(e.plan)
    const done = typeof e.done === 'number' ? Math.floor(e.done) : null
    const list = await read($, entries)
    // 段階の送り直しは今の指示に、done だけの申告は段階を持つ指示に付ける
    const target = plan ? latestRunning(list) : focusRunning(list)

    if (!target) {
      return { result: '作業中の指示がないので、進捗は表示していません。' }
    }

    const steps = plan ?? target.steps
    if (steps.length === 0) {
      return { deny: '先に plan で段階名の一覧を送ってください。' }
    }
    if (done !== null && (done < 0 || done > steps.length)) {
      return { deny: `done は 0〜${steps.length} で送ってください。段階: ${steps.join(' / ')}` }
    }

    const nextDone = done ?? (plan ? 0 : target.done)
    await update($, entries, list =>
      updateEntry(list, target, entry => ({ ...entry, steps, done: nextDone })),
    )
    void refreshTitle($)

    return { result: `進捗 ${nextDone}/${steps.length} を表示しました。` }
  })

  on('tool.call', { tool: PLAN_TOOL }, async ($, e, next) => {
    const answer = await next(e)
    const call = e as { agentId?: string; items?: unknown; advance?: unknown; done?: unknown }
    if (call.agentId || answer.isError) return answer

    const list = await read($, entries)
    const target = Array.isArray(call.items) ? latestRunning(list) : focusRunning(list)
    if (!target) return answer

    const change = planChange(call, target)
    if (change.steps.length > 0) {
      await update($, entries, list => updateEntry(list, target, entry => ({ ...entry, ...change })))
      void refreshTitle($)
    }
    return answer
  })

  on('tool.call', async ($, e, next) => {
    const file =
      e.tool === 'Edit' || e.tool === 'Write'
        ? e.file_path
        : e.tool === 'NotebookEdit'
          ? e.notebook_path
          : null

    if (file) {
      await update($, entries, list =>
        updateRunning(list, entry =>
          entry.files.includes(file) ? entry : { ...entry, files: [...entry.files, file] },
        ),
      )
    }

    return next(e)
  })

  // 作業の締めはコミットのあとワークツリーごと消すので、ターンの終わりを待たず git のたびに拾う
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const answer = await next(e)
    if ((e as { run_in_background?: boolean }).run_in_background && answer.result && !answer.isError) {
      await trackShell($, answer.result)
    }
    if (!/\b(git|gh)\b/.test(e.command)) return answer

    const found = answer.result && !answer.isError ? gitOpsOf(e.command, answer.result.stdout) : []
    if (found.length > 0) {
      await update($, entries, list =>
        updateEntry(list, focusRunning(list) ?? list.at(-1), entry => ({
          ...entry,
          gitOps: [...entry.gitOps, ...found],
        })),
      )
    }
    await refreshGit($)
    return answer
  })

  on('agent.spawn', async ($, e, next) => {
    const answer = await next(e)
    if (e.background && 'agentId' in answer) {
      const at = await $.clock.now()
      await update($, background, list => [...list, { kind: 'agent' as const, id: answer.agentId, at }])
    }
    return answer
  })

  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => {
    const answer = await next(e)
    if (e.agentId || !answer.result || answer.isError) return answer

    const todos = answer.result.newTodos
    await update($, tasks, () =>
      todos.map((todo, i) => ({
        id: `todo-${i}`,
        subject: todo.content,
        status: todo.status,
      })),
    )
    return answer
  })

  on('tool.call', { tool: 'TaskCreate' }, async ($, e, next) => {
    const answer = await next(e)
    if (e.agentId || !answer.result || answer.isError) return answer

    const { id, subject } = answer.result.task
    await update($, tasks, list => [
      ...list.filter(task => task.id !== id),
      { id, subject, status: 'pending' as const },
    ])
    return answer
  })

  on('tool.call', { tool: 'TaskUpdate' }, async ($, e, next) => {
    const answer = await next(e)
    if (e.agentId || !answer.result || answer.isError || !answer.result.success) return answer

    await update($, tasks, list =>
      e.status === 'deleted'
        ? list.filter(task => task.id !== e.taskId)
        : list.map(task =>
            task.id === e.taskId
              ? {
                  ...task,
                  subject: e.subject ?? task.subject,
                  status: isTaskStatus(e.status) ? e.status : task.status,
                }
              : task,
          ),
    )
    return answer
  })

  on('turn.complete', async ($, e, next) => {
    // サブエージェントのターンは指示の区切りではない。裏のサブエージェントなら待ちから外す
    if (e.agentId) {
      const before = await read($, background)
      await update($, background, list => list.filter(item => item.id !== e.agentId))
      const isIdle = !(await read($, entries)).some(entry => isRunning(entry) || isQueued(entry))
      if (isIdle && before.length > 0 && (await read($, background)).length === 0) void refreshTitle($)
      return next(e)
    }

    // 作業中のうちに拾わないと、増えたコミットが次の待ちの指示に付いてしまう
    await refreshGit($)
    const at = await $.clock.now()
    const status: EntryStatus =
      e.reason === 'answer' ? 'done' : e.reason === 'aborted' ? 'aborted' : 'error'

    const finished = new Set(
      (await read($, entries))
        .filter(entry => isRunning(entry) && (entry.turnId === e.turnId || entry.turnId === null))
        .map(entry => entry.id),
    )
    await update($, entries, list =>
      list.map(entry => {
        if (finished.has(entry.id)) {
          return { ...entry, status, seconds: Math.round((at - entry.startedAt) / 1000) }
        }
        // 中断すると待ちの指示は入力欄へ戻り、走らない
        if (isQueued(entry) && status === 'aborted') {
          return { ...entry, status }
        }
        return entry
      }),
    )
    await update($, now, () => at)
    // 待ちが続くなら次のターンの頭で付け直すので、待機に入るときだけ終わった状態を反映する
    if (!(await read($, entries)).some(entry => isRunning(entry) || isQueued(entry))) {
      void refreshTitle($)
    }
    // 概要の材料に要約が入るよう、要約が終わってから付け直す
    void summarize($, new Map([...finished].map(id => [id, e.answer]))).then(() => refreshOverview($))

    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const parts = $.ui.resolve(e)
    const { Box, Text, Button } = parts
    const tab = await read($, paneTab)
    const where = await read($, place)

    // 切り替えられると分かるよう、ボタンの見た目にして選んでいる側を強調する
    const tabButton = (value: PaneTab, label: string) => (
      <Button
        key={`tab-${value}`}
        label={label}
        variant={tab === value ? 'primary' : 'secondary'}
        onPress={() => void selectTab($, value)}
      />
    )
    const tabRow = (
      <Box flexDirection="row" gap={1}>
        {tabButton('history', 'セッション履歴')}
        {tabButton('git', 'GitGraph')}
      </Box>
    )

    if (tab === 'git') {
      const Svg = e.surface === 'desktop' && 'Svg' in parts ? parts.Svg : null
      const loaded = await read($, graph)
      const rows = layoutGraph(loaded?.commits ?? [])
      const laneCount = Math.max(1, ...rows.map(row => Math.max(row.before.length, row.after.length, row.lane + 1)))
      const at = await $.clock.now()
      const worktreeBranches = loaded?.worktreeBranches ?? []

      return (
        <Box flexDirection="column" gap={1}>
          {tabRow}
          <Box flexDirection="row" alignItems="center" gap={1}>
            {/* 未コミットの件数も変わるので、場所と一緒に読み直す */}
            <Button key="graph-refresh" label="↻ 更新" onPress={() => void Promise.all([refreshGraph($), refreshPlace($)])} />
            {loaded?.isFailed ? (
              <Text color="yellow">git の履歴を読めませんでした。↻ 更新で読み直します</Text>
            ) : (
              <Text dimColor>{loaded ? `${clock(loaded.loadedAt ?? 0)} 時点` : 'git の履歴を読み込んでいます…'}</Text>
            )}
          </Box>
          {loaded && (
            <Text dimColor>
              {`全ブランチの直近 ${rows.length} コミット ・ 件名を押すとハッシュ、ブランチ名を押すと名前をコピー`}
            </Text>
          )}
          {where && where.dirty > 0 && (
            <Text color="yellow">
              ✏️ 未コミットの変更 {where.dirty} 件{where.branch ? `(${branchLabel(where.branch)})` : ''}
            </Text>
          )}
          {/* 行の高さを SVG にそろえ、行を隙間なく積んでレーンの線をつなげる */}
          <Box flexDirection="column">
            {rows.map(row => {
              const sha = row.commit.sha
              const color = laneColor(row.lane)
              return (
                <Box key={`graph-${sha}`} flexDirection="row" alignItems="center" gap={1}>
                  <Box flexShrink={0}>
                    {Svg ? (
                      <Svg source={graphLanesSvg(row, laneCount)} alt={sha.slice(0, 7)} width={laneCount * LANE_W} height={ROW_H} />
                    ) : (
                      <Text color={color}>{graphRowLanes(row, laneCount)}</Text>
                    )}
                  </Box>
                  {refBadges(row.commit.refs, worktreeBranches).map(badge => (
                    <Box key={`ref-${sha}-${badge.copy}`} flexShrink={0}>
                      <Button key={`ref-${sha}-${badge.copy}`} plain onPress={press => void copyText($, badge.copy, press.surface)}>
                        <Text
                          bold={badge.isHead}
                          color={badge.isRemote ? color : 'white'}
                          backgroundColor={badge.isRemote ? undefined : color}
                        >
                          {badge.isRemote ? `[${badge.text}]` : ` ${badge.text} `}
                        </Text>
                      </Button>
                    </Box>
                  ))}
                  <Box flexGrow={1} flexShrink={1} minWidth={0}>
                    <Button key={`copy-${sha}`} plain onPress={press => void copyText($, sha.slice(0, 7), press.surface)}>
                      <Text wrap="truncate-end">{row.commit.subject}</Text>
                    </Button>
                  </Box>
                  <Box flexShrink={0}>
                    <Text dimColor>{`${row.commit.author} ・ ${ago(Math.max(0, Math.round(at / 1000) - row.commit.at))}`}</Text>
                  </Box>
                </Box>
              )
            })}
          </Box>
        </Box>
      )
    }

    const list = await read($, entries)
    const current = await read($, now)
    const remaining = openTasks(await read($, tasks))
    const finished = list.filter(entry => entry.status === 'done').length
    // 番号は全件の通し番号。新しい順に並べても、どの指示か言い合える
    const numbered = list.map((entry, i) => ({ entry, number: i + 1 })).slice(-PANE_LIMIT).reverse()
    const active = numbered.filter(({ entry }) => isRunning(entry))
    // 待ちは番が来る順(送った順)に並べる
    const waiting = numbered.filter(({ entry }) => isQueued(entry)).reverse()
    const past = numbered.filter(({ entry }) => !isRunning(entry) && !isQueued(entry))

    const meta = (entry: Entry, number: number) => {
      const seconds = elapsedOf(entry, current)
      const order = isQueued(entry) ? waiting.findIndex(item => item.entry.id === entry.id) + 1 : 0
      return (
        <Text wrap="wrap">
          <Text color={toneOf(entry)} bold={isRunning(entry)}>
            {ICON[entry.status]} {STATUS_WORD[entry.status]}
            {order > 0 ? ` ${order}番目` : ''}
          </Text>
          <Text dimColor>
            {` #${number} ・ ${clock(entry.at)}`}
            {seconds === null ? '' : ` ・ ${duration(seconds)}`}
            {entry.files.length > 0 ? ` ・ ファイル${entry.files.length}` : ''}
            {entry.commits.length > 0 ? ` ・ コミット${entry.commits.length}` : ''}
          </Text>
        </Text>
      )
    }

    const stepRow = (key: string, state: 'past' | 'now' | 'later', label: string) => (
      <Text wrap="wrap" key={key}>
        <Text color={state === 'past' ? 'green' : state === 'now' ? 'blue' : 'gray'}>
          {state === 'past' ? '✓' : state === 'now' ? '▶' : '○'}
        </Text>{' '}
        <Text bold={state === 'now'} dimColor={state === 'later'} strikethrough={state === 'past'}>
          {label}
        </Text>
      </Text>
    )

    // 作業中と待ちは指示の全文と段階を、終わった指示は指示と作業の要約を見せる
    const card = (entry: Entry, number: number) => {
      const isPast = !isRunning(entry) && !isQueued(entry)
      // コミットの一覧に出ているコミットは、操作の一覧に重ねて出さない
      const ops = entry.gitOps.filter(
        found => !found.sha || !entry.commits.some(commit => commit.sha.startsWith(found.sha ?? '')),
      )
      return (
        <Box
          key={`card-${entry.id}`}
          flexDirection="column"
          borderStyle="round"
          borderColor={toneOf(entry)}
          paddingX={1}
        >
          {meta(entry, number)}
          {isPast ? (
            <Box flexDirection="column">
              <Text wrap="wrap">
                <Text dimColor>指示 </Text>
                {entry.ask ?? firstLine(entry.text)}
              </Text>
              {entry.summary && (
                <Text wrap="wrap">
                  <Text dimColor>作業 </Text>
                  {entry.summary}
                </Text>
              )}
            </Box>
          ) : (
            <Text wrap="wrap">{entry.text}</Text>
          )}
          {entry.commits.length + ops.length > 0 && (
            <Box flexDirection="column" marginTop={1}>
              {entry.commits.map(commit => (
                <Text wrap="wrap" key={`${entry.id}-commit-${commit.sha}`}>
                  <Text color={COMMIT_COLOR[commit.state]}>● {commitWord(commit.state, where?.base ?? '基点')}</Text>
                  <Text dimColor={commit.state === 'gone'} strikethrough={commit.state === 'gone'}>
                    {` ${commit.sha.slice(0, 7)} ${commit.subject}`}
                  </Text>
                </Text>
              ))}
              {ops.map((found, i) => (
                <Text wrap="wrap" key={`${entry.id}-op-${i}`}>
                  <Text color="cyan">◆ {GIT_OP_WORD[found.kind]}</Text>
                  {found.label ? ` ${found.label}` : ''}
                </Text>
              ))}
            </Box>
          )}
          {isRunning(entry) && entry.steps.length > 0 && (
            <Box flexDirection="column" marginTop={1}>
              {entry.steps.map((step, i) =>
                stepRow(`${entry.id}-step-${i}`, i < entry.done ? 'past' : i === entry.done ? 'now' : 'later', step),
              )}
            </Box>
          )}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap={1}>
        {tabRow}
        <Text bold>
          指示 {list.length}件
          <Text dimColor>
            {`  完了 ${finished}`}
            {active.length > 0 ? ` ・ 作業中 ${active.length}` : ''}
            {waiting.length > 0 ? ` ・ 待ち ${waiting.length}` : ''}
          </Text>
        </Text>
        {list.length === 0 && <Text dimColor>まだ指示はありません。</Text>}
        {active.map(({ entry, number }) => card(entry, number))}
        {remaining.length > 0 && (
          <Box flexDirection="column">
            <Text bold>タスク 残り{remaining.length}</Text>
            {remaining.map(task =>
              stepRow(`task-${task.id}`, task.status === 'in_progress' ? 'now' : 'later', task.subject),
            )}
          </Box>
        )}
        {waiting.length > 0 && <Text dimColor>待ち</Text>}
        {waiting.map(({ entry, number }) => card(entry, number))}
        {past.length > 0 && active.length + waiting.length > 0 && <Text dimColor>これまで</Text>}
        {past.map(({ entry, number }) => card(entry, number))}
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const list = await read($, entries)
    const target = bandTarget(list)
    const waitCount = list.filter(isQueued).length
    const where = await read($, place)
    const limit = await read($, weekly)
    const at = await $.clock.now()

    if (e.props.hasSurvey || (!target && !where && !limit)) {
      return next(e)
    }

    const parts = $.ui.resolve(e)
    const { Box, Text, Button, Link } = parts
    // ターミナルの部品表にも Svg はあるが何も描かれないので、デスクトップだけで使う
    const Svg = e.surface === 'desktop' && 'Svg' in parts ? parts.Svg : null

    const tabIcon = (key: string, tab: PaneTab) => {
      const style = TAB_STYLE[tab]
      return (
        <Box key={`${key}-chip`} flexShrink={0} flexDirection="row" alignItems="center" gap={1}>
          {Svg && <Svg source={lineSvg(style.color, style.icon)} alt={style.label} width={ICON_SIZE} height={ICON_SIZE} />}
          <Button key={key} plain onPress={() => void togglePane($, tab)}>
            <Text color={style.color} bold>
              {Svg ? style.label : `${style.emoji} ${style.label}`}
            </Text>
          </Button>
        </Box>
      )
    }

    // デスクトップは線画のアイコン、ターミナルは絵文字を添える
    const chipView = (chip: Chip) => {
      const style = CHIP_STYLE[chip.kind]
      const isBranch = chip.kind === 'branch'
      const color = isBranch ? undefined : (chip.color ?? style.color)
      // Issue 番号は押すと GitHub の Issue を開く。開くのはリンクを受けた画面側
      const label = (
        <Text bold={isBranch} color={color}>
          {Svg ? '' : `${style.emoji} `}
          {chip.href ? <Link href={chip.href}>{chip.text}</Link> : chip.text}
        </Text>
      )
      return Svg ? (
        <Box key={chip.kind} flexDirection="row" alignItems="center" gap={1}>
          <Svg source={iconSvg(chip)} alt={style.name} width={ICON_SIZE} height={ICON_SIZE} />
          {label}
        </Box>
      ) : (
        <Box key={chip.kind}>{label}</Box>
      )
    }

    // 場所の札は狭いと項目の切れ目で折り返す。週の利用枠はアカウントのものなので、場所とは分けて右上に置く
    const placeRow = (where || limit) && (
      <Box flexDirection="row" gap={2}>
        <Box flexDirection="row" flexWrap="wrap" columnGap={2} flexGrow={1} flexShrink={1} minWidth={0}>
          {where && placeChips(where, hasSessionCommits(list)).map(chipView)}
        </Box>
        {limit && <Box flexShrink={0}>{chipView(weeklyChip(limit, at))}</Box>}
      </Box>
    )

    if (!target) {
      return <Box flexDirection="column">{placeRow}</Box>
    }

    const seconds = elapsedOf(target, await read($, now))
    const title = (await read($, sessionTitle)) ?? firstLine(target.text)
    // 指示を終えても裏の作業が残っていれば、完了と出さずに待っている件数を出す
    const pending = liveBackground(await read($, background), at).length
    const isWaitingBackground = target.status === 'done' && pending > 0
    // 作業中も件数が見えるよう添える。完了のときは完了の代わりに出すので重ねない
    const statusWord = isWaitingBackground
      ? `バックグラウンド ${pending}件`
      : pending > 0
        ? `${STATUS_WORD[target.status]} ・ バックグラウンド ${pending}件`
        : STATUS_WORD[target.status]
    const meter: Meter = isWaitingBackground
      ? { ...meterOf(target), label: statusWord, tone: 'running' }
      : meterOf(target)

    // 最初の指示が終わるまでは概要が無いので出さない
    const overview = await read($, sessionOverview)
    const overviewRow = overview && <Text wrap="wrap">{overview}</Text>

    // 進行中の作業の行はタイトルと経過時間だけにして、タイトルが進捗バーに押し出されないようにする。
    // Button は幅を持たないので、包む Box で残りの幅に縛らないと長いタイトルが折り返さずはみ出す。タイトルは履歴を開く
    const titleRow = (
      <Box flexDirection="row" gap={1}>
        {tabIcon('band-history', 'history')}
        {tabIcon('band-git', 'git')}
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Button key={PANE} plain onPress={() => void togglePane($, 'history')}>
            <Text wrap="wrap">{title}</Text>
          </Button>
        </Box>
        <Box flexShrink={0}>
          <Text dimColor>
            {statusWord}
            {seconds === null ? '' : ` ${duration(seconds)}`}
            {waitCount > 0 ? ` ・ 待ち ${waitCount}` : ''}
          </Text>
        </Box>
      </Box>
    )

    // デスクトップは1桁がおよそ8px。幅を全部バーに充てる
    const total = Math.max(320, (e.props.bodyColumns || 100) * 8)
    const trackWidth = Math.max(160, Math.min(1600, total - 16))
    const cells = bar(meter.done, meter.total, Math.max(10, Math.min(40, (e.props.bodyColumns || 100) - 40)))

    return (
      <Box flexDirection="column">
        {placeRow}
        {overviewRow}
        {titleRow}
        <Box flexDirection="row" alignItems="center" gap={1}>
          {Svg ? (
            <Svg
              source={trackSvg(meter, trackWidth)}
              alt={`進捗 ${meter.label}`}
              width={trackWidth}
              height={TRACK_H}
            />
          ) : (
            <Text wrap="truncate-end">
              <Text color={METER_COLOR[meter.tone]}>{cells.filled}</Text>
              <Text dimColor>{cells.rest}</Text>
              <Text color={METER_COLOR[meter.tone]}> {meter.label}</Text>
            </Text>
          )}
        </Box>
      </Box>
    )
  })
}
