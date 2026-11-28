# 段階 0 の調査結果

2026-11-28 に、実装の前に確かめたことの記録です。読み取りの command だけを使い、変更系の command は実行していません。
「確かめた」は実際の出力で確認した事実、「推定」は PoC で確かめる予定のことです。

## 対象の版

- herdr 0.9.5 (socket API の protocol 22)
- Stream Deck app 7.6.1、15 キーの device
- `@elgato/streamdeck` 3.0.6、`@elgato/cli` 1.10.5

## herdr の外から操作の対象を特定できるか

Stream Deck の plugin は herdr のペインの外で動くので、herdr がペインに渡す `HERDR_PANE_ID` などの変数を持ちません。
これらの変数を外した状態で確かめました。

- 確かめた: `herdr api snapshot` は、変数なしでも既定の socket で読める。
- 確かめた: snapshot に `focused_workspace_id`、`focused_tab_id`、`focused_pane_id` がある。UI でフォーカス中の対象を、明示 ID で決められる。
- 確かめた: schema では、この 3 つの field は必須ではなく、値は文字列か `null`。
  plugin は、操作に要る ID が 1 つでも欠けていれば何も操作しない。
- 確かめた: 変数なしで `herdr pane current --current` を呼ぶと、エラーにならず、UI でフォーカス中のペインを返した。
  herdr の中では呼び出し元のペインを指すので、`--current` の意味は起動した環境で変わる。
  plugin は `--current` を使わず、snapshot で決めた ID を明示して渡す。

## snapshot から取れるもの

| 対象 | 主な field |
| --- | --- |
| workspace | `workspace_id`、`focused`、`active_tab_id`、`tab_count`、`pane_count`、`agent_status` |
| tab | `tab_id`、`focused`、`pane_count`、`agent_status`、`number` |
| pane | `pane_id`、`tab_id`、`focused`、`agent`、`agent_status` |
| layout (tab ごと) | `zoomed`、`focused_pane_id`、ペインの矩形、split の木 |

- 確かめた: 観測した snapshot では、tab の `number` は tab の ID の末尾を 32 進数として読んだ値と一致した。`tabs` の配列の中で、`number` の順に並んでいない tab があった。
- 推定: `number` は ID と同じく作成の順で決まり、表示の順ではない。表示の順は `tabs` の配列の順。PoC で TUI の表示と照らして確かめる。
- 確かめた: `agent_status` は `idle`、`working`、`blocked`、`done`、`unknown` のどれか。終了の保護の判断に使える。

## API の制約

- 確かめた: 前後のタブにフォーカスを移す method と、ペインのフォーカスを巡回させる method は無い。`tab.focus` と `pane.focus` を ID で呼ぶ。
  herdr のキー操作には `previous_tab`、`next_tab`、`cycle_pane_next`、`cycle_pane_previous` がある。
  plugin の順序と端の折り返しを、これらと合わせる方法は PoC で確かめる。
- 確かめた: `pane.split` は `right` と `down` の方向を持ち、作ったペインにフォーカスするかを指定できる。
- 確かめた: `pane.zoom` は `toggle`、`on`、`off` を持つ。
- 確かめた (herdr 同梱の agent 向けの説明): CLI / API の close は、TUI の「最後のペインを閉じる確認」を引き継がない。
  最後のペインやタブを閉じたときの影響は、使い捨ての session で確かめる。
- 確かめた (help と同梱の説明): `herdr --session <名前>` で名前付きの session を作れる。`herdr session list --json` は session ごとに socket の path を返す。
- 推定: 名前付きの session は、別の server と socket を持つ。PoC で確かめ、検証はこちらで行う。普段の session は操作しない。
- 確かめた: `HERDR_SOCKET_PATH` に存在しない socket を指定すると、CLI は `server_not_running` で失敗した。既定の session に切り替えず、directory も作らなかった。
- 確かめた: socket の path が長すぎると、CLI は接続の前に失敗する (macOS の `sockaddr_un` の上限)。plugin の設定で socket の path を受けるときは、この上限に注意する。

## 既存の OSS

| repo | license | 対象の device | 主な機能 | layout の操作 |
| --- | --- | --- | --- | --- |
| [timvdhoorn/stream-deck-herdr-plugin](https://github.com/timvdhoorn/stream-deck-herdr-plugin) | MIT | Mini (6 キー)、macOS | エージェントの状態の表示、ペインへのフォーカス | 無し |
| [JJLiebig/herdr-plugins](https://github.com/JJLiebig/herdr-plugins) の stream-deck | MIT | Stream Deck+ (dial が必須) | スレッドの pin、inbox、Continue / Zoom / Stop | zoom だけ |
| [vaclavik-xyz/herdeck](https://github.com/vaclavik-xyz/herdeck) | MIT | Ulanzi D200 / Elgato (Python) | 承認、拒否、停止のパネル | 無し |

- どれも主な目的はエージェントの監視と承認です。分割、タブのフォーカスの切り替え、終了の保護を単独のアクションとして持つものはありません。
- そのため fork はせず、新しく作ります。
- timvdhoorn の CLI client は、shell を通さずに `execFile` で herdr を起動し、`HERDR_SOCKET_PATH` で接続先を選びます。構成と test の参考にします。
- JJLiebig の plugin の UUID は `dev.herdr.streamdeck` です。この plugin の UUID は、これと衝突しない名前にします。

## Stream Deck SDK の前提

- 開発の前提は Node.js 24 以上と Stream Deck 7.1 以上 (公式の getting started)。
- 公式の docs の版の表から、plugin は Stream Deck が同梱する Node.js で動くと読めます (推定)。PoC で `process.version` を記録して確かめます。
- manifest の `Nodejs.Version` は `"20"` か `"24"` を取ります。
- plugin が切り替えられるプロファイルは、その plugin が同梱したものだけです。この plugin はプロファイルを同梱せず、配置は利用者に任せます。
- plugin の UUID と各アクションの UUID は、一度決めたら変えません。プロファイルからの参照が壊れるためです。

## PoC で確かめること

- タブの表示の順と、`tabs` の配列の順が一致するか。
- ペインの巡回の順と、端の折り返しを herdr のキー操作に合わせる方法。
- 最後のペインやタブを CLI で閉じたときに、上位の tab や workspace が閉じるか。
- Stream Deck から起動した process で、herdr の実行ファイルと socket を見つけられるか。そのときの Node.js の版と `PATH`。
- 名前付きの session が、別の server と socket を持つか。
- エージェントのいない普通の shell のペインが、`agent_status` で何を返すか。`unknown` なら、終了の保護の条件を見直す。
