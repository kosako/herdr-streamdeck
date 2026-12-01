# Repository Instructions

この repo で作業する agent と人のための決まりです。

## 言語

- 日々のやり取りと docs は日本語にする。利用者が別の言語を求めたときは、それに従う。

## project

- `herdr-streamdeck` は、Stream Deck のボタンで herdr のターミナルの layout を操作する plugin。
- plugin は herdr の操作だけを持つ。アプリのランチャー、キーの配置、プロファイルは利用者の側で管理し、この repo に入れない。
- エージェントの状態の監視や、承認・拒否の操作は扱わない。対象は macOS。

## 正本

- `docs/stage0-findings.md`: 実装の前の調査の記録。herdr の snapshot で取れるもの、API の制約、既存の OSS との比較。
- `docs/poc-results.md`: PoC (段階 1) の実機での確認の記録と、段階 0 で残した問いの答え。
- `docs/herdr-behavior.md`: herdr 0.9.5 の source で確かめた振る舞い (タブとペインの順序、前後移動の計算、close の範囲、
  `agent_status`)。前後移動と close は、ここに書いた herdr の動きに合わせる。
- `README.md`: 利用者向けの説明と今の状態。
- planning の文書 (dashboard、作業ログ、private な参照先) は repo の外に置く。手元の参照先は `.agent-context.local.md` に
  まとめる。この file は git の管理外で、利用者が持ち、agent は読むだけにする。中の参照先を tracked な file に写さない。

## herdr の操作の決まり

- herdr は `src/herdr/runner.ts` の runner で、shell を通さずに起動する。子の環境変数は渡したものだけにする。
- 接続先は、設定した socket の 1 つの server だけ。`HERDR_SOCKET_PATH` で明示し、別の session や socket に切り替えない。
  server の起動や再起動もしない。
- CLI で ID を指定できない操作 (今はペインのフォーカスだけ) は、`src/herdr/socket.ts` で同じ socket の API を直接呼ぶ。
  1 回の接続で 1 つの request を送り、応答の 1 行を読んで閉じる。timeout と応答の大きさの上限を持ち、失敗しても再実行しない。
  使う method は `pane.focus` だけにする。公式の docs の method の一覧に無いので、herdr を上げたら応答の形を確かめ直す。
- 操作の対象は snapshot の focused の ID から決め、ID を明示して渡す。`--current` は使わない。
  ID が欠けたり、ペインやタブの一覧と食い違ったりしたら、何も操作しない。
- 変更系の command の結果が分からないとき (timeout など) は、再実行しない。
- 閉じる操作 (close) は、キーを 1 秒押し続けたときだけ行い、閉じる直前に snapshot と前面の process を読み直す。
  フォーカスが変わった (Close Pane は別のペイン、Close Tab は別のタブ)、前面で何かが動いている (`pane process-info` の
  前面の process group の ID が shell の pid と違う、または分からない。Close Tab はタブのすべてのペインで確かめる)、
  workspace まで閉じる、タブとペインの一覧が食い違う、close を送る前にキーが離された、のどれかなら閉じない。
  close の判断に `agent_status` は使わない。
- 開発中の確認は、使い捨ての名前付き session で行う。利用者が普段使う session に変更系の command を送らない。

## Stream Deck の plugin

- plugin の folder は `io.github.kosako.herdr-streamdeck.sdPlugin/`。manifest、アイコン、設定画面 (`ui/settings.html` と `ui/settings.js`) を置く。
  `bin/` と `logs/` は build と実行で作られ、git の対象にしない。
- plugin の UUID (`io.github.kosako.herdr-streamdeck`) と各アクションの UUID は変えない。利用者のプロファイルが UUID で参照する。
- 設定は global settings の `herdrPath` と `socketPath` (どちらも絶対 path)。既定値で補わない。
- 設定画面の script は `ui/settings.js` に置き、plugin の folder の外の script は読まない。Property Inspector の WebSocket の仕組みを直接使う。
- アクションの class は薄くし、判断 (設定の検査、対象の決定、連打の抑止) は node の test で確かめられる module に置く。
  decorator を使う action の file は node の test から import しない (Node の型の除去は decorator を扱えない)。
- アクションのアイコンは、`imgs/actions/<名前>/` の 2 つの SVG で、次の形と色にそろえる。新しいアクションも同じにする。
  - キー (`key.svg`、144×144): 背景は `#1f2430`。枠や形は `#e5e7eb`、動きの印は `#38bdf8`、閉じる印は `#f87171`。
    線の太さは 7 で、矢印、`+`、`×` は 9 にして端を丸める。面は印の色で、不透明度を 0.55 にする。
  - 一覧 (`icon.svg`、20×20): 背景は透明で、白 (`#FFFFFF`) の線 1.5。線の端と角を丸める。面は白で、不透明度を 0.45 にする。
  - 枠の形で対象を分ける。ペインは角を丸めた四角、タブはタブの付いた形、zoom は四隅の括弧。
- build は `bin/` に、この repo の `LICENSE` と、bundle に入った第三者の package の license をまとめた
  `THIRD_PARTY_NOTICES.txt` も書く (`scripts/third-party-notices.ts`)。bundle は minify で license の注記が消えるため。
  license の field か file が無い package が bundle に入ると、build が止まる。

## release

- 配布は `.streamDeckPlugin` を GitHub Releases に置く。asset は package と、その SHA-256 の file (`.sha256`) の 2 つで、
  名前に版を入れない (利用者が `releases/download/<tag>/` の決まった名前で取る)。
- 版の正本は manifest の `Version` (`X.Y.Z.0`)。tag は `vX.Y.Z` にする。版を上げるときは、manifest を変える PR を出す。
- 手順。tag の push と release の公開は、利用者に確かめてから行う。
  1. 版を上げた PR を merge し、main の commit に tag `vX.Y.Z` を付けて push する。
  2. `.github/workflows/release.yml` が、tag と manifest の版と main に入っていることを確かめ、CI と同じ検査、pack、
     package の検査 (`scripts/check-package.py`)、SHA-256 を経て、draft の release を作る。
  3. draft の asset を取り、SHA-256 と `python3 -I scripts/check-package.py <package> --version X.Y.Z` で確かめる。
     Stream Deck に入れて動きを確かめてから、release を公開する。
- 公開した版の tag と asset は付け替えない。直すときは版を上げる。
- `streamdeck pack` は manifest を書き直す (末尾の改行が消える)。手元で試すときは、出力先を repo の外にし、
  manifest の末尾の改行を戻す。

## 開発

- Issue ごとに小さな PR にする。無関係な refactor をしない。
- tracked な file に、手元の path、secret、private な URL、利用者の情報を入れない。commit message と PR の本文も同じ。
  session の URL などの識別子も書かない。
- 例に home の下の path を書くときは、名前を placeholder にする (`/Users/<名前>/`)。URL の query などに同じ形が入るときも、
  placeholder か `%2F` に書き換える (CI の検査が URL の中も見るため)。
- AI が書いた commit には、書いた AI の `Co-Authored-By:` trailer を付ける。
- module の間の import は、`.ts` の拡張子まで書く (node の test が型の除去で TypeScript を直接読むため)。
- `package.json` の `overrides` で、`@elgato/utils` が使う zod を脆弱性の修正の版 (4.6.6 以上) にしている。`@elgato/utils` は
  `zod/v4-mini` だけを使い、zod 4 もこの入口を持つ。`@elgato/streamdeck` を上げるときは、この overrides が要るかを見直す。

## 検査

- CI の job `check` が、default branch の必須の check になっている。tracked な JSON が読めること、tracked な file に
  home の下の path が無いこと (`scripts/check-home-paths.py`)、型の検査、単体 test、plugin の build と Elgato の CLI の検証、
  pack した package の中身 (`scripts/check-package.py`) を確かめる。`scripts/tests/` の Python の `unittest` で、
  home path の検査の検出と許可、および package の検査の正常系と拒否も確かめる。
- `tests/settings-page.test.ts` は、設定画面の script を WebSocket と入力欄の fake で試す。
- 検査を足すときも、この job に step を足し、job の名前は変えない (変えるなら `.github/repo-baseline.json` も同じ PR で直す)。
  paths で job を絞らない (必須の check が報告されない PR は merge できない)。
- 手元では `npm run typecheck`、`npm test`、`npm run build`、`npm run validate`、`python3 -I scripts/check-home-paths.py` で
  同じ検査を走らせられる。Python の test は `python3 -I -B -m unittest discover -s scripts/tests -v` で走らせる。
  package の検査は、上の「release」の注意のとおりに pack してから行う。
  node の版は `.node-version`。
