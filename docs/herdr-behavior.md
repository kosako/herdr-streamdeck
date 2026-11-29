# herdr 0.9.5 の振る舞い (source で確かめたこと)

段階 2 の実装の前提として、herdr の source (GitHub の `herdrdev/herdr`、tag `v0.9.5`、Apache-2.0) を読んで確かめた
振る舞いの記録です。code は写さず、場所 (file と関数) と振る舞いだけを書きます。

「実機」と書いたものは手元の herdr 0.9.5 で確かめたこと、それ以外は source を読んで確かめたことです。

## タブの順序と `number`

- タブの表示の順は、workspace が持つタブの一覧 (`Workspace.tabs`、`src/workspace.rs`) の順です。`tab.move` で並べ替えられます。
- `tab.list` と `session.snapshot` の `tabs` は、この順に並びます (`src/app/api/tabs.rs`、`src/app/api/session.rs`)。
  snapshot は workspace ごと、その中はタブの順にまとまっています。
- tab の `number` は位置ではありません。タブを作るときに workspace ごとに増える固定の番号で、閉じても並べ替えても変わりません
  (`src/app/creation.rs`、`src/workspace.rs`)。tab の ID (`<workspace>:t<末尾>`) の末尾は、この番号を 32 進数で書いたものと読めます
  (実機の snapshot で、I、L、O、U を除く 32 進数として読んだ値が `number` と一致した。例: `t26` が 70、`t4D` が 141)。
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
- zoom 中に `pane.focus` でペインのフォーカスを移すと、そのタブの `layouts[].zoomed` は `true` のまま、`focused_pane_id` が
  新しいペインに変わります (実機)。zoom の表示が新しいペインに切り替わることは、方向の移動の test から推測しています。

plugin が同じ計算をすれば、herdr のキー操作と同じ動きになります。

### CLI でできること (実機の help と schema で確かめた)

- タブは `herdr tab focus <tab_id>` で ID を指定してフォーカスできます。結果は `type: tab_info` で、`tab` にフォーカスしたタブの
  `TabInfo` (`focused: true`) が入ります (実機)。無い ID は `tab_not_found` で失敗します (実機)。
- ペインを ID で指定してフォーカスする CLI の command はありません。`herdr pane focus` は方向 (`--direction left|right|up|down`)
  の指定が必須で、`--pane` は移動の起点です。
- socket の API には、ID で指定する `pane.focus` (params は `pane_id`) が schema にあります。TUI の client のペインの巡回もこれを
  使います。ただし公式の socket API の docs の method の一覧には載っていません。herdr の更新で変わりうるので、plugin を
  新しい herdr で使う前に、下の応答の形を確かめ直します。
- socket の API は、Unix domain socket の上の 1 行 1 request の JSON (`{"id", "method", "params"}`) です (公式の docs)。
- `pane.focus` の応答 (実機)。server は応答の 1 行を送った後に接続を閉じます。
  - 成功: `{"id", "result": {"type": "pane_info", "pane": PaneInfo}}`。`pane` はフォーカスしたペインで、`focused: true`。
    `cwd` などの path も入るので、plugin は ID だけを確かめ、log に残しません。
  - 失敗: `{"id", "error": {"code", "message"}}`。無い ID は `pane_not_found`。

## close の振る舞い

- CLI と API の close は、TUI の確認 (`confirm_close`) を経ません。linked worktree のまとまりが関わるときだけ、次の 2 つで止まります。
  - `pane.close` と `tab.close`: その close で linked worktree のまとまりまで閉じることになり、`confirm_close` が有効なとき、
    `confirmation_required` を返します (`src/app/api/panes.rs`、`src/app/api/tabs.rs`)。
  - `workspace.close`: linked worktree の workspace があり、まとめて閉じる指定 (`close_group`) が無いとき、
    `workspace_group_close_required` を返します (同梱の agent 向けの説明。schema の `WorkspaceCloseParams` に `close_group` がある)。
- `pane.close`: タブの最後のペインを閉じると、そのタブも閉じます。workspace の最後のタブの最後のペインなら、workspace も閉じます
  (`src/workspace.rs`、`src/app/api/panes.rs`)。
- `tab.close`: workspace の最後のタブを閉じると、workspace も閉じます (`src/app/api/tabs.rs`)。
- 最後の workspace も閉じられます。そのときの server の振る舞いは確かめていません。
- ほかの失敗の code の例: `pane_not_found`、`tab_not_found`、`workspace_not_found`、`tab_close_failed`。
- `herdr pane close <pane_id>` の結果は `{"type": "ok"}` だけで、ID などは返りません (実機)。タブの最後のペインを閉じると
  タブも閉じることを、使い捨ての session で確かめました (実機)。無い ID は `pane_not_found` で失敗します (実機)。
- `herdr tab close <tab_id>` の結果も `{"type": "ok"}` だけです。ペインが 2 つのタブを閉じると、ペインもまとめて閉じました。
  無い ID は `tab_not_found` で失敗します (どれも実機)。

## 前面の process (`pane process-info`)

- `herdr pane process-info --pane <pane_id>` は `{"type": "pane_process_info", "process_info": {...}}` を返します。
  `process_info` には `pane_id`、`shell_pid`、`foreground_process_group_id`、`foreground_processes`、`tty` が入ります。
  schema で必須なのは `pane_id` だけで、`shell_pid` と `foreground_process_group_id` は null になりえます。
- 何も動いていない shell では、`foreground_process_group_id` が `shell_pid` と同じでした。`sleep` や Claude Code が前面で動く
  ペインでは、違う値でした (実機)。plugin の Close Pane と Close Tab は、この一致を「前面で何も動いていない」の条件にします。
  `&` で裏に回した job は前面に出ないので、この条件では見えません。
- `foreground_processes` には process の名前、argv、cwd が入ります。plugin はこれを読まず、log にも出しません。

## エージェントの状態

- `agent_status` は `idle`、`working`、`blocked`、`done`、`unknown` のどれかで、すべてのペインにあります
  (`src/api/schema/common.rs`、`src/app/api_helpers.rs`)。
- エージェントのいない普通の shell は `unknown` です (検出の状態の初期値が「普通の shell か、認識できない program」)。
  `agent` の field は JSON に出ません (`null` ではなく、key が無い)。実機でも同じでした。
- `idle` と `done` は、ふつうは認識したエージェントが入力を待てる状態です。フォーカスで見た後が `idle`、まだ見ていないのが `done` です。
  ただし、同梱の agent 向けの説明によると、見慣れない承認の画面を認識できていないこともあり、エージェントが foreground に
  いるとも限りません。`unknown` も、エージェントがいないことの証明ではありません。close の保護の判断に使うときは、
  この限界を前提にします。
- tab の `agent_status` は、そのタブのペインのうち、注意を要する度合いが最も高いものです。ペインが無い場合などは `unknown` です。
