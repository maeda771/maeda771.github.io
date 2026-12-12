# 買い物コマンドの導入手順（レビュー用）

PR #12 のレビューで、既存の `mogumogu_commands_kind_check` は `recipes` と `plans` のみを許可していると報告されています。この手順は既存の2種類を残し、`shopping` を追加します。対象は `public.mogumogu_commands` です。実際のスキーマ、制約名、定義が異なる環境では適用を止めてください。認証、アクセス制御、テーブルと列はそのままです。

## 適用順序

1. 読み取り専用で対象と現行定義を照合し、検証環境で下記SQLを試します。既存コマンドの登録・取り込み、買い物予定の登録・更新、未知の種別が拒否されることを確認します。
2. 本番での承認後、最新の端末からアプリのバックアップを保存し、クラウドのバックアップも確認します。旧版端末を閉じ、同期・共有の切り替え中は記録や強制上書きを控えます。
3. 本番で一時的にコマンド送信を停止してからSQLを適用し、新版を公開します。同期に使う**全端末**で更新を確認します。
4. 最新端末で完全同期と相談用共有を確認してからコネクタで `shopping` を有効にします。クラウド側と端末で履歴が異なる、または履歴欠落で同期が止まった場合は、上書きを選ぶ前に両方をバックアップして比較します。
5. 旧版による強制上書きはサーバー側で阻止できません。旧版端末からの完全同期・強制上書きは停止したままにしてください。

### 事前の読み取り

```sql
SELECT c.conname, pg_get_constraintdef(c.oid), c.convalidated
FROM pg_constraint AS c
WHERE c.conrelid = to_regclass('public.mogumogu_commands')
  AND c.conname = 'mogumogu_commands_kind_check'
  AND c.contype = 'c';
```

### 適用SQL

```sql
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.mogumogu_commands
  DROP CONSTRAINT mogumogu_commands_kind_check,
  ADD CONSTRAINT mogumogu_commands_kind_check
    CHECK (kind IN ('recipes', 'plans', 'shopping'));

COMMIT;
```

## ロールバック

まずコネクタからの `shopping` 送信を停止します。買い物コマンド行が残っている間は、アプリとコネクタだけを戻し、3種類を許可するDB制約を維持できます。既存の買い物依頼は自動削除しません。

元の制約に戻す場合は、残っている買い物コマンドの保全・取り扱いを確認し、対象行がないことを読み取りで確認してから次を実行します。対象行が残っていれば制約追加が失敗し、同一トランザクションでの削除も取り消されます。履歴や保存情報がある端末を旧版で強制同期させないでください。

```sql
SELECT count(*) FROM public.mogumogu_commands WHERE kind = 'shopping';
```

```sql
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.mogumogu_commands
  DROP CONSTRAINT mogumogu_commands_kind_check,
  ADD CONSTRAINT mogumogu_commands_kind_check
    CHECK (kind IN ('recipes', 'plans'));

COMMIT;
```
