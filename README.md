# herdr-streamdeck

Stream Deck のボタンで、[herdr](https://herdr.dev) のターミナルの layout を操作する plugin です。
ペインの分割、タブとペインのフォーカスの切り替え、zoom、終了を、それぞれ独立したアクションとして提供します。

10 個のアクションが使えます。左右と上下の分割、zoom、新規タブ、前後のタブとペインへの移動、
保護つきのペインとタブの close に対応しています。v0.1.0 の package を GitHub Releases で公開しました (下の「入れ方」)。

## 範囲

- plugin は herdr の layout の操作だけを持ちます。アプリのランチャー、キーの配置、プロファイルは利用者の側で管理します。
- エージェントの状態の監視や、承認・拒否の操作は扱いません。
- 対象は macOS です。

## アクション

| アクション | UUID | 状態 |
| --- | --- | --- |
| 左右に分割 (Split Right) | `io.github.kosako.herdr-streamdeck.pane.split-right` | 使える |
| 上下に分割 (Split Down) | `io.github.kosako.herdr-streamdeck.pane.split-down` | 使える |
| zoom の切り替え (Zoom Toggle) | `io.github.kosako.herdr-streamdeck.pane.zoom-toggle` | 使える |
| タブを足す (New Tab) | `io.github.kosako.herdr-streamdeck.tab.create` | 使える |
| 前のタブ (Previous Tab) | `io.github.kosako.herdr-streamdeck.tab.previous` | 使える |
| 次のタブ (Next Tab) | `io.github.kosako.herdr-streamdeck.tab.next` | 使える |
| 前のペイン (Previous Pane) | `io.github.kosako.herdr-streamdeck.pane.previous` | 使える |
| 次のペイン (Next Pane) | `io.github.kosako.herdr-streamdeck.pane.next` | 使える |
| タブを閉じる (Close Tab、長押しと保護の条件つき) | `io.github.kosako.herdr-streamdeck.tab.close` | 使える |
| ペインを閉じる (Close Pane、長押しと保護の条件つき) | `io.github.kosako.herdr-streamdeck.pane.close` | 使える |

plugin の UUID は `io.github.kosako.herdr-streamdeck` です。プロファイルはアクションを UUID で参照するので、UUID は変えません。

## 動き

- キーを押すたびに `herdr api snapshot` を読み、herdr の UI でフォーカス中のペイン、タブ、workspace を ID で特定して操作します。
  snapshot の中で、フォーカス中の ID がペインやタブの一覧と食い違うときは、何もしません。
- 操作するのは、設定した socket の 1 つの herdr server だけです。別の session に切り替えたり、server を起動したりしません。
- 操作の結果は、キーに緑のチェック (成功) か警告 (失敗) で出ます。herdr の画面には出ません。失敗の理由は plugin の log に残ります。
- 操作の途中で押したキーは捨てます。連打しても、ペインは押した回数より多くはできません。
- 前後のタブは、herdr のキー操作と同じ順 (タブの表示の順) で動き、端では反対の端に戻ります。タブが 1 つなら何もせず、成功として出します。
- 前後のペインは、herdr のペインの巡回と同じ順 (分割の木を深さ優先にたどった順) で、フォーカス中のタブの中を動きます。
  端では反対の端に戻り、ペインが 1 つなら何もせず、成功として出します。zoom 中なら、zoom を保ったまま移ります。
  前後のタブやペインの移動では、対象の一覧に重複した ID があれば何もせず警告を出します。
- ペインのフォーカスは、CLI に ID で指定する command が無いので、同じ socket の API の `pane.focus` を直接呼びます。
  `pane.focus` は herdr の公式の docs の method の一覧に無いため、herdr の更新で動かなくなることがあります。
- Close Pane は、キーを 1 秒押し続けたときだけ、押し始めにフォーカスしていたペインを閉じます。1 秒より前に離せば何もしません。
  閉じる直前に読み直し、次のどれかなら閉じずに警告を出します。
  - フォーカスが別のペインに移った。
  - ペインの前面で何か (エージェント、エディタ、サーバーなど) が動いている。動いているものを閉じたいときは、先に終了してから押します。
  - 閉じると workspace まで閉じる (workspace の最後のタブの最後のペイン)。
  - 読み直しの間にキーを離した。閉じるのは、キーが押されている間だけです。
  - snapshot のタブとペインの一覧が食い違っている。
  タブの最後のペインなら、タブごと閉じます。`&` で裏に回した job は見分けられません。
- Close Tab は、キーを 1 秒押し続けたときだけ、押し始めにフォーカスしていたタブを、そのすべてのペインごと閉じます。
  押し方は Close Pane と同じで、閉じる直前に読み直し、次のどれかなら閉じずに警告を出します。
  - フォーカスが別のタブに移った。同じタブの中で別のペインに移っただけなら、閉じます。
  - タブのどれかのペインの前面で何かが動いている。
  - workspace の最後のタブ (閉じると workspace まで閉じる)。
  - 読み直しの間にキーを離した。
  - snapshot のタブとペインの一覧が食い違っている。
- 変更系の操作 (分割、zoom、タブとペインの切り替えと close、タブの作成) が失敗したり、時間内に終わらなかったりしたときは、再実行しません。

## 必要なもの

- macOS、Stream Deck 7.1 以上
- herdr 0.9.5 で確かめています。

## 入れ方

[Releases](https://github.com/kosako/herdr-streamdeck/releases) から、次の 2 つを同じ directory に取ります。

- `io.github.kosako.herdr-streamdeck.streamDeckPlugin`: plugin の package
- `io.github.kosako.herdr-streamdeck.streamDeckPlugin.sha256`: その SHA-256

asset の名前に版は入りません。決まった版は `https://github.com/kosako/herdr-streamdeck/releases/download/v<版>/<asset の名前>`、
最新の版は `https://github.com/kosako/herdr-streamdeck/releases/latest/download/<asset の名前>` で取れます。

開発中の plugin を `streamdeck link` で入れているときは、下の command で package を開く前に、
「link から入れ替える」の 1 と 2 を済ませます。

```sh
shasum -a 256 -c io.github.kosako.herdr-streamdeck.streamDeckPlugin.sha256
open io.github.kosako.herdr-streamdeck.streamDeckPlugin
```

SHA-256 が `OK` と出たら、package を開きます。Stream Deck の app が plugin を入れます。入れたら、下の「設定」の 2 つを入れます。
新しい版に上げるときも、同じ手順で新しい package を開きます (版を上げての入れ直しは、まだ確かめていません)。

### link から入れ替える

開発中の plugin を `streamdeck link` で入れているときは、次の順で package に入れ替えます。link のまま開くと、
Stream Deck が link の先 (repo の checkout) に書くおそれがあります。

1. link を外し、`list` に `io.github.kosako.herdr-streamdeck` が出なくなったのを確かめます。`unlink` に `-d` は付けません
   (link でない plugin まで消すため)。

   ```sh
   npx streamdeck unlink io.github.kosako.herdr-streamdeck
   npx streamdeck list
   ```

2. Stream Deck の app を終了して、起動し直します。app は link を外した後も、起動したときに読み込んだ plugin を持っています。
   このまま package を開くと、「もう入っている」と見なして入れません (app の log に `AlreadyInstalled` と出る)。
3. 上の「入れ方」の command で、SHA-256 を確かめてから package を開きます。

link を外してから package が入るまで、herdr のキーは「プラグインが見つかりません」の表示になります。入れ替えの後も、
設定の 2 つとプロファイルに置いたキーは残ります (v0.1.0 で確かめた)。

## 開発中の plugin を入れる

```sh
npm ci
npm run build
npx streamdeck link io.github.kosako.herdr-streamdeck.sdPlugin
```

Stream Deck の app のアクションの一覧に「herdr」が出ないときは、app を起動し直します。build し直した plugin を
読み込ませるときも、app を起動し直します (手元では `npx streamdeck restart` が成功と出ても、plugin の process は
起動し直されなかった)。外すときは `npx streamdeck unlink io.github.kosako.herdr-streamdeck` です。

## 設定

アクションをキーに置き、設定欄に次の 2 つを入れます。設定は herdr のすべてのアクションで共有です。

| 欄 | 入れる値 | 調べ方 |
| --- | --- | --- |
| herdr executable | herdr の実行ファイルの絶対 path | shell で `command -v herdr` |
| herdr socket | 操作したい session の socket の絶対 path | `herdr session list --json` の `socket_path` |

Stream Deck から起動した plugin は shell の `PATH` を持たないので、絶対 path で指定します。socket の path は 103 bytes までです
(macOS の上限)。値は入れたとおりに使い、前後の空白は削りません。前後に空白があると、キーに警告が出ます。

## 開発

- `npm run typecheck`: 型の検査
- `npm test`: 単体 test (`node --test`。TypeScript を Node の型の除去で直接読む)
- `npm run build`: plugin を `io.github.kosako.herdr-streamdeck.sdPlugin/bin/` に build する
- `npm run validate`: Elgato の CLI で plugin を検証する
- `python3 -I scripts/check-home-paths.py`: tracked な file に home の下の path が無いことを確かめる
- `python3 -I -B -m unittest discover -s scripts/tests -v`: home の path の検査と package の検査の script を test で確かめる
- `python3 -I scripts/check-package.py <package>`: pack した package の中身を確かめる。pack は manifest を書き直すので、
  手元では出力先を repo の外にし、後で manifest の末尾の改行を戻す (手順は `AGENTS.md` の「release」)
- plugin のアイコン (PNG) は `assets/plugin-icon.svg` から作る: `sips -s format png -z 256 256 assets/plugin-icon.svg --out io.github.kosako.herdr-streamdeck.sdPlugin/imgs/plugin/marketplace.png` (512 の @2x も同じように作る)

変更系の動きを試すときは、使い捨ての名前付き session (`herdr --session <名前>`) の socket を設定し、普段の session は使いません。

## ドキュメント

- [段階 0 の調査結果](docs/stage0-findings.md)
- [PoC の結果](docs/poc-results.md)
- [herdr 0.9.5 の振る舞い (source で確かめたこと)](docs/herdr-behavior.md)

## License

[MIT](LICENSE)
