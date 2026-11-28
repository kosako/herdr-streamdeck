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
- `README.md`: 利用者向けの説明と今の状態。
- planning の文書 (dashboard、作業ログ、private な参照先) は repo の外に置く。手元の参照先は `.agent-context.local.md` に
  まとめる。この file は git の管理外で、利用者が持ち、agent は読むだけにする。中の参照先を tracked な file に写さない。

## herdr の操作の決まり

- herdr は `src/herdr/runner.ts` の runner で、shell を通さずに起動する。子の環境変数は渡したものだけにする。
- 接続先は、設定した socket の 1 つの server だけ。`HERDR_SOCKET_PATH` で明示し、別の session や socket に切り替えない。
  server の起動や再起動もしない。
- 操作の対象は snapshot の focused の ID から決め、ID を明示して渡す。`--current` は使わない。
  ID が欠けたり、ペインの一覧と食い違ったりしたら、何も操作しない。
- 変更系の command の結果が分からないとき (timeout など) は、再実行しない。
- 開発中の確認は、使い捨ての名前付き session で行う。利用者が普段使う session に変更系の command を送らない。

## 開発

- Issue ごとに小さな PR にする。無関係な refactor をしない。
- tracked な file に、手元の path、secret、private な URL、利用者の情報を入れない。commit message と PR の本文も同じ。
  session の URL などの識別子も書かない。
- 例に home の下の path を書くときは、名前を placeholder にする (`/Users/<名前>/`)。URL の query などに同じ形が入るときも、
  placeholder か `%2F` に書き換える (CI の検査が URL の中も見るため)。
- AI が書いた commit には、書いた AI の `Co-Authored-By:` trailer を付ける。
- module の間の import は、`.ts` の拡張子まで書く (node の test が型の除去で TypeScript を直接読むため)。

## 検査

- CI の job `check` が、default branch の必須の check になっている。tracked な JSON が読めること、tracked な file に
  home の下の path が無いこと (`scripts/check-home-paths.py`)、型の検査、単体 test を確かめる。
- 検査を足すときも、この job に step を足し、job の名前は変えない (変えるなら `.github/repo-baseline.json` も同じ PR で直す)。
  paths で job を絞らない (必須の check が報告されない PR は merge できない)。
- 手元では `npm run typecheck`、`npm test`、`python3 -I scripts/check-home-paths.py` で同じ検査を走らせられる。
  node の版は `.node-version`。
