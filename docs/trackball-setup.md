# トラックボール設定

ZDKM は ZMK の相対移動イベントを加工して、移動速度・反転・軸交換と、スクロールの速度・方向を変更します。センサーの DPI/CPI やドライバの設定は変更しません。

## 初回の組み込み

通常の ZDKM の導入に加え、Central 側の overlay に設定用 Input Processor を定義し、対象の Input Listener の処理列へ追加します。`CONFIG_ZMK_POINTING=y` が必要です。

```dts
/ {
    right_ball_settings: right-ball-settings {
        compatible = "zdkm,input-processor-trackball";
        #input-processor-cells = <0>;
        setting-id = <0>;
        label = "Right trackball";
        mode = "both";
    };
};

&right_trackball_listener {
    input-processors = <&existing_trackball_router 1>, <&right_ball_settings>;
};
```

`existing_trackball_router` と `right_trackball_listener` は説明用の名前です。実際のキーボードのノード名・引数へ置き換えてください。既存の `input-processors` を省略せず、その動作を維持して追加します。既存の Processor がない場合は `input-processors = <&right_ball_settings>;` とします。

- `setting-id`: 0〜255 の重複しない番号。保存データと結び付くため、ファームウェア更新時も同じ入力経路には同じ番号を使います。
- `label`: GUI に表示する名前。改行なし、UTF-8 で100バイト以内。
- `mode`: `pointer`（カーソルのみ）、`scroll`（スクロールのみ）、`both`（両方、既定値）。GUI は対応項目だけを表示します。
- 左右を個別設定する場合は、別々の Processor を定義し、それぞれ異なる `setting-id` を指定します。同じ Processor を複数の独立した入力経路で共有しないでください。

標準のマウス入力や複数センサーにも利用できます。相対座標の `INPUT_REL_X/Y`、`INPUT_REL_WHEEL/HWHEEL` が対象で、絶対座標や独自の HID 直出力は対象外です。

## 処理を挿入する位置

カーソル設定は X/Y イベント、スクロール設定は WHEEL/HWHEEL イベントに適用します。スクロール変換がある場合は、その変換後に配置します。既存のレイヤー別上書きが親の Processor をスキップする場合は、対象の各処理列にも適切に追加してください。

iOra のようにボールから音量等のキー入力を発火する場合は、その処理より後へ置きます。キー入力用のイベントを既存処理が消費してから残ったカーソル／スクロール入力を調整することで、キー入力の発火感度に影響しません。既存処理が常にイベントを消費する構成では、その処理の内部で適切な位置へ接続する必要があります。

分割キーボードの Peripheral 側のボールは、Central の `zmk,input-split` を参照する Listener に追加します。Peripheral のドライバやファームウェアへ、この機能のための設定受信処理を追加する必要はありません。設定用 Processor の定義は Central 側だけに置いてください。

## GUI と保存

メニューの「トラックボール」を開くと、登録済みの入力経路が表示されます。登録がない機種や旧ファームウェアでは設定項目を表示しません。

設定を変更すると、書き込み許可を確認したうえで RAM 上へ反映します。「設定を保存」で不揮発メモリに記録し、「保存済みに戻す」で未保存の調整を取り消します。未保存の調整は USB を切断しても動作中の RAM に残り、再接続すると再取得されます。電源を切ると保存済み設定へ戻ります。

初期値は両方の倍率が1倍、反転・軸交換なしです。取り付け方向を補正する既存の反転や速度設定への追加調整であり、既存ドライバの初期設定を解除するものではありません。軸交換後の軸に左右・上下の反転を適用します。設定は全レイヤー共通です。

低速設定で失われる端数は軸ごとに保持します。設定変更は X/Y のレポート境界で反映し、以前の端数をクリアします。倍率は分子・分母それぞれ1〜16で、極端な移動量は16ビットの範囲へ制限します。

設定の書き出しには保存済みの値を含めます。RAM 上の未保存調整は含めません。読み込み時は入力経路のID・対応項目の一致と値の範囲を検証します。

設定ファイルの読み込みでは、RAM 上だけの調整もファイルの値に戻します。

## 通信

既存の ZDKM プロトコル v1 の追加コマンドです。未対応ファームウェアの `ERR UNKNOWN` はGUIで設定対象なしとして扱います。

| コマンド | 応答・用途 |
| --- | --- |
| `TRACKBALLS` | `OK TRACKBALLS count` |
| `TRACKBALL index` | `OK TRACKBALL id mode saved[5] current[5] label` |
| `TRACKBALLCHECK id values[5]` | `OK VALID`（復元前の検証） |
| `TRACKBALLPREVIEW id values[5]` | `OK APPLIED`（RAMのみ） |
| `TRACKBALLREVERT id` | `OK APPLIED`（保存済みへ戻す） |
| `TRACKBALLSET id values[5]` | `OK SAVED`（保存・反映） |

変更コマンドには既存の書き込み認証が必要です。セッション対応時は `WRITE token command` で送信します。`mode` はカーソル=1、スクロール=2、両方=3。5個の値は移動倍率の分子・分母、スクロール倍率の分子・分母、反転フラグの順です。フラグはX反転=1、Y反転=2、軸交換=4、横スクロール反転=8、縦スクロール反転=16です。

## 開発時の検証

```sh
node --test tests/trackball.mjs
cc -std=c11 -Wall -Wextra -Werror -Iinclude tests/trackball.c -o trackball-test
./trackball-test
```

実機では Central のファームウェアを更新し、左右個別設定、カーソルとスクロールの切替、キー入力モード、保存後の再起動を確認してください。
