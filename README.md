# zmk-dynamic-keymapper

ZMK 向けの動的設定モジュールです。  
Web GUI 上で動的にキーマップ、コンボ、マクロを編集できます。  
ファームウェアを再書き込みする必要がなく、保存内容はキーボード本体に保持されます。

## 導入方法

公式 ZMK v0.3に対応しています。  
v0.4での動作は未確認です。


利用したいキーボードのFW上で以下の設定を行ってください。
1. `config/west.yml` の `manifest.projects` にこのモジュールを追加します。
```west.yml
  projects:
    - name: zmk-dynamic-keymapper
      url: https://github.com/alektor-diy/zmk-dynamic-keymapper
      revision: main
```

2. 普段使う `.keymap` の冒頭に `#include <zdkm.dtsi>` を追加します。
```<任意の文字列>.keymap
#include <zdkm.dtsi>
```

3. 任意のキーに `&zdkm_unlock` を割り当てます。これはZMK Dynamic Keymapper上で設定を書き込む際に使用します。
```<任意の文字列>.keymap
&zdkm_unlock
```

設定後、FWをビルドして書き込みます。  
分割キーボードの場合は central 側のみ書き込めば利用可能です。  

## Web GUI

Chrome または Edge で [ZMK Dynamic Keymapper](https://alektor-diy.github.io/zmk-dynamic-keymapper/) を開き、`USB で接続` から ZDKM 専用の USB ポートを選びます。  
解除ダイアログでは、`&zdkm_unlock` が割り当てられているレイヤーとキーの位置を表示します。表示されたレイヤーを有効にし、黄色で示されたキーをキーボード上で押してください。

別のキーに `&zdkm_unlock` が残っていれば、解除キーを変更できます。1つしかない場合は、先に別のキーにも `&zdkm_unlock` を割り当てて保存してください。

接続後に「キーテスト」を開くと、押しているキーと反応済みのキーを物理配列で確認できます。レイヤー切替キーや `&zdkm_unlock` も確認できます。テスト中も通常のキー出力とショートカットは動作します。キーテストには、この機能を含むファームウェアが必要です。分割キーボードでは central 側を更新してください。
