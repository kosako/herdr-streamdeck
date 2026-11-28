# herdr 0.9.5 の振る舞い (source で確かめたこと)

段階 2 の実装の前提として、herdr の source (GitHub の `herdrdev/herdr`、tag `v0.9.5`、Apache-2.0) を読んで確かめた
振る舞いの記録です。code は写さず、場所と振る舞いだけを書きます。行番号は `v0.9.5` のものです。

「実機」と書いたものは手元の herdr 0.9.5 で確かめたこと、それ以外は source を読んで確かめたことです。

## タブの順序と `number`

- タブの表示の順は、workspace が持つタブの一覧 (`Workspace.tabs`、`src/workspace.rs`) の順です。`tab.move` で並べ替えられます。
- `tab.list` と `session.snapshot` の `tabs` は、この順に並びます (`src/app/api/tabs.rs`、`src/app/api/session.rs`)。
  snapshot は workspace ごと、その中はタブの順にまとまっています。
- tab の `number` は位置ではありません。タブを作るときに workspace ごとに増える固定の番号で、閉じても並べ替えても変わりません
  (`src/app/creation.rs`、`src/workspace.rs`)。tab の ID の末尾 (`<workspace>:t<number>`) と同じ値です。
- workspace の `number` は位置 (1 から数える) です。

## herdr のキー操作の前後移動

herdr の「次のタブ」「前のタブ」「ペインの巡回」は、TUI の client が snapshot から行き先を計算し、`tab.focus` と `pane.focus` を
送る作りです (`src/client/shell/actions.rs`)。API や CLI に、前後移動そのものの command はありません。
`command.invoke` は利用者が設定した command だけを扱い、これらのキー操作は呼べません (`src/app/custom_commands.rs`)。

- 次のタブと前のタブ: フォーカス中の workspace のタブの一覧で、フォーカス中のタブの位置から 1 つ進めるか戻し、端では
  反対の端に折り返します。タブが 1 つなら同じタブのままです。フォーカス中のタブが無いときは何もしません。
- ペインの巡回: snapshot の `panes` をフォーカス中のタブのものに絞り、フォーカス中のペインの位置から 1 つ進めるか戻し、
  端では折り返します。ペインが 1 つなら同じペインのままです。
- ペインの順は、分割の木を深さ優先にたどった順 (先に分けた側が先。左から右、上から下) です。作成の順でも、画面の座標の順でも
  ありません (`src/layout.rs`)。`layouts[].panes` も同じ順です。
- zoom 中にペインのフォーカスを移すと、zoom は保たれたまま、表示が新しいペインに切り替わります (方向の移動の test から推測。
  巡回そのものの経路は確かめていない)。

plugin が同じ計算をすれば、herdr のキー操作と同じ動きになります。

## close の振る舞い

- CLI と API の close は、TUI の確認 (`confirm_close`) を経ません。例外は、linked worktree のまとまりまで閉じるときに返る
  `confirmation_required` だけです。
- `pane.close`: タブの最後のペインを閉じると、そのタブも閉じます。workspace の最後のタブの最後のペインなら、workspace も閉じます
  (`src/workspace.rs`、`src/app/api/panes.rs`)。
- `tab.close`: workspace の最後のタブを閉じると、workspace も閉じます (`src/app/api/tabs.rs`)。
- 最後の workspace も閉じられます。そのときの server の振る舞いは確かめていません。
- 失敗の code の例: `pane_not_found`、`tab_not_found`、`workspace_not_found`、`tab_close_failed`、`confirmation_required`。

## エージェントの状態

- `agent_status` は `idle`、`working`、`blocked`、`done`、`unknown` のどれかで、すべてのペインにあります
  (`src/api/schema/common.rs`、`src/app/api_helpers.rs`)。
- エージェントのいない普通の shell は `unknown` です (検出の状態の初期値が「普通の shell か、認識できない program」)。
  `agent` の field は JSON に出ません (`null` ではなく、key が無い)。実機でも同じでした。
- `idle` と `done` は、認識したエージェントが入力を待てる状態です。フォーカスで見た後が `idle`、まだ見ていないのが `done` です。
- tab の `agent_status` は、そのタブのペインのうち、注意を要する度合いが最も高いものです。ペインが無い場合などは `unknown` です。
