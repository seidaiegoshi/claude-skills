# claude-skills

Claude Code 用の自作プラグイン置き場。プラグインは 2 つあり、互いに独立している。

| プラグイン | 種類 | 何をするか |
|---|---|---|
| [`visual-report`](#visual-report) | スキル 1 本 | **終わった作業が見て分かる。** セッションの内容を1ページの「まとめ図」にして見せる |
| [`session-log`](plugins/session-log/README.md) | mod(画面の拡張) | **いま何をしているかを見失わない。** 指示の履歴・git の状態・週の利用枠を、入力欄の上の帯とペインに出す |

## 導入

```bash
claude plugin marketplace add seidaiegoshi/claude-skills
```

```bash
claude plugin install visual-report@claude-skills
```

```bash
claude plugin install session-log@claude-skills
```

要るほうだけ入れればよい。Claude Code の対話セッションからは `/plugin marketplace add seidaiegoshi/claude-skills` →
`/plugin install session-log@claude-skills` でも同じ。反映には再起動が要る。

入ったかどうかは次で分かる。

- `visual-report`: スキル一覧に `visual-report:visual-report` と並ぶ
- `session-log`: 入力欄の上に帯が出て、`/session-log` でペインが開く

## 更新

```bash
claude plugin update visual-report@claude-skills
```

```bash
claude plugin update session-log@claude-skills
```

このリポジトリを更新したら、各 PC でこれを実行すれば降りてくる。
ただし `plugin.json` の**バージョン番号を据え置いたまま中身だけ直した場合は、`update` が
「already at the latest version」で何もせず終わる**ことがある。そのときは入れ直す。

```bash
claude plugin uninstall session-log@claude-skills && claude plugin install session-log@claude-skills
```

### 入れた場所ごとに、更新のされ方が違う

同じプラグインでも、入れ方によって別々の写しになり、片方を更新してももう片方は変わらない。
「push したのに古い画面が出る」ときは、どの写しが動いているかを先に確かめる。

| 入れ方 | 動く場所 | 更新のされ方 |
|---|---|---|
| ターミナルの `claude plugin install` | ターミナルの Claude Code | `claude plugin update` で降りてくる |
| このリポジトリのフォルダをマーケットプレイスとして登録(`claude plugin marketplace add <フォルダ>`) | 同上 | フォルダを直接読むので、編集は次のセッションで反映される |
| claude.ai の「Customize → Plugins → Add → Add marketplace」に GitHub の URL を登録 | デスクトップアプリ・claude.ai | 「Sync automatically」を入れると push に追従する。手動は「Add → Manage marketplaces」の「Check for updates」 |
| claude.ai にフォルダや zip をアップロード(My Uploads) | 同上 | **自動では更新されない。** 変えるたびにアップロードし直す |

ターミナルで入れたプラグインは claude.ai のアカウントには入らない。デスクトップアプリでも使うなら、
claude.ai 側にも登録する。

## visual-report

呼び名は**「まとめ図」**。セッションの内容を、アイコンと図でスマホの 1 画面に凝縮した HTML にする（明るい画面・暗い画面の両方に対応）。理解を助けるためのもので、
毎回は出さない。性質の違う変更がいくつもある、しくみや画面が変わった、影響の違う選択肢を比べて決めてほしい、といった
**図があったほうが分かりやすいときだけ**作る。出なかったときは「まとめ図を出して」と言えば、いつでも作る。
手順は [SKILL.md](plugins/visual-report/skills/visual-report/SKILL.md) に書いてある。

- 載るもの: プロジェクト・Issue・PR・ブランチと切った元・目的と課題・進み具合・残っている問題・決めてほしいこと・
  未確認・変えたこと・しくみの図・前と後の画面・確かめたこと。該当しないものは出ない
- 上から大事な順に並ぶ。スマホでは 1 列、PC では 2 段になり、暗いテーマにも合わせる
- PR・Issue・ブランチは、押すと GitHub で開く。ブランチと切った元は git から自動で読む
- 出力先は `~/.cache/visual-reports/`。外部への通信はなく、Artifact としても公開しない。自動では消えない
- Node が要る。作業した画面の写しも載せるなら、Playwright も要る
- 1 系の、めくって見る報告（自動再生つき）は 2.0.0 でなくした

テスト: `node --test plugins/visual-report/tests/*.test.cjs`

見た目を直したときの評価（機械の検査・初見テスト・デザイン審査）は [evals/README.md](plugins/visual-report/evals/README.md)

## session-log

入力欄の上の帯に、いまの場所(ブランチ・Issue・未コミット・未マージ)、セッションの概要、作業中の指示の
タイトルと経過時間、週の利用枠の使用率を出す。帯を押すとペインが開き、指示ごとの履歴と、全ブランチの
コミットグラフを見られる。

画面に出るもの・前提・テストの走らせ方は [plugins/session-log/README.md](plugins/session-log/README.md) に書いてある。
