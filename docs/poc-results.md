# PoC (段階 1) の結果

2026-11-28 に、左右分割と zoom の 2 つのアクションを実機で確かめた記録です。
[段階 0 の調査結果](stage0-findings.md) の「PoC で確かめること」への答えも、ここに書きます。

## 確かめた環境

- Stream Deck app 7.6.1、15 キーの device
- herdr 0.9.5
- 対象の session: 使い捨ての名前付き session (`herdr --session <名前>`)。普段の session とは別の socket を持つ。

## 結果

- Split Right と Zoom Toggle のキーが動いた。キーに緑のチェックが出て、フォーカス中のペインが分割され、zoom が切り替わった。
- 普段の session は、確認の前後で workspace、tab、pane の数とペインの ID が同じだった。変更系の command は届いていない。
- 設定画面で保存した値が plugin に届いた。Property Inspector の `getGlobalSettings` と `setGlobalSettings` の `context` には、
  `connectElgatoStreamDeckSocket` に渡される uuid を使えばよい。
- shell から同じ client で、`pane split` は `type: pane_info`、`pane zoom --toggle` は `type: pane_zoom` の結果を返すことを、実際の出力で確かめた。

## 段階 0 で「PoC で確かめる」とした項目

| 項目 | 結果 |
| --- | --- |
| Stream Deck から起動した process の Node.js と、herdr の見つけ方 | plugin は Stream Deck が同梱する Node.js 24 (v24.22.1) で動いた。herdr と socket は、設定の絶対 path で渡す |
| 名前付きの session が別の server と socket を持つか | 持つ。`herdr session list --json` の `socket_path` が session ごとに違い、snapshot の中身も別だった |
| 普通の shell のペインの `agent_status` | エージェントのいないペインは `unknown` を返した (`agent` の field は無い)。終了の保護で `unknown` を拒むと、普通のペインを閉じられない。段階 2 で、close の保護には `agent_status` を使わず、`pane process-info` の前面の process で判断することにした (Issue #23)。[herdr の振る舞い](herdr-behavior.md) |
| タブの表示の順と、`tabs` の配列の順 | 同じ (herdr の source で確かめた)。`number` は位置ではない。段階 2 で、socket の API の `tab.move` で並べ替えたタブの上で、前後のタブのキーが表示の順に動くことを実機で確かめた (PR #19)。[herdr の振る舞い](herdr-behavior.md) |
| ペインの巡回の順と端の折り返し | snapshot の `panes` の順 (分割の木の深さ優先) で、端で折り返す (source で確かめた)。段階 2 で、左右と上下の分割を組み合わせた 5 つのペインのタブで、plugin の client が同じ順で巡回し、両端で折り返すことを使い捨ての session で確かめた (Issue #17)。[herdr の振る舞い](herdr-behavior.md) |
| 最後のペインやタブを CLI で閉じたときの影響 | タブの最後のペインを閉じるとタブも、workspace の最後のタブを閉じると workspace も閉じる。確認は出ない (source で確かめた)。段階 2 で、使い捨ての session で CLI からタブの最後のペインを閉じ、タブも閉じることを確かめた (Issue #23)。CLI からタブを閉じると、そのペインもまとめて閉じた (Issue #24)。[herdr の振る舞い](herdr-behavior.md) |

タブとペインの順は、段階 2 の実装の後に実機でも確かめた。close の影響は、タブの最後のペインの場合を確かめた。workspace まで閉じる場合は、plugin が拒むので確かめていない。
