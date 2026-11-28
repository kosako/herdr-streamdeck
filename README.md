# herdr-streamdeck

Stream Deck のボタンで、[herdr](https://herdr.dev) のターミナルの layout を操作する plugin です。
ペインの分割、タブとペインのフォーカスの切り替え、zoom、終了を、それぞれ独立したアクションとして提供します。

今は調査と PoC の段階で、まだ動く plugin はありません。

## 範囲

- plugin は herdr の layout の操作だけを持ちます。アプリのランチャー、キーの配置、プロファイルは利用者の側で管理します。
- エージェントの状態の監視や、承認・拒否の操作は扱いません。
- 対象は macOS です。

## 予定しているアクション

| ID 候補 | 機能 |
| --- | --- |
| `tab.previous` / `tab.next` | 今の workspace の前後のタブにフォーカスを移す |
| `tab.create` | 今の workspace にタブを足す |
| `tab.close` | タブを閉じる (長押しと保護の条件つき) |
| `pane.previous` / `pane.next` | 今のタブの前後のペインにフォーカスを移す |
| `pane.split-right` / `pane.split-down` | 今のペインを左右、上下に分割する |
| `pane.zoom-toggle` | 今のペインの zoom を切り替える |
| `pane.close` | ペインを閉じる (長押しと保護の条件つき) |

## ドキュメント

- [段階 0 の調査結果](docs/stage0-findings.md)

## License

[MIT](LICENSE)
