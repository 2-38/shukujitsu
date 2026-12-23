# shukujitsu

内閣府公式「国民の祝日」CSV（`syukujitsu.csv`）を Cloudflare Workers + Hono + KV + Cron Triggers で毎日自動同期し、UTF-8 JSON / CSV および Streamable HTTP MCP サーバーとして配信する日本の祝日 API です。

- 本番 URL: `https://shukujitsu.2-38.com`
- MCP エンドポイント: `https://shukujitsu.2-38.com/mcp`
- スキル定義: `https://shukujitsu.2-38.com/skill.md`（MCP URI: `skill://shukujitsu-mcp/SKILL.md`）
- MCP ディスカバリ: `https://shukujitsu.2-38.com/.well-known/mcp.json`
- 認証不要・CORS 全開放（`Access-Control-Allow-Origin: *`）

## エンドポイント

| メソッド | パス | 説明 |
| --- | --- | --- |
| `GET` | `/` | 日本語ドキュメント HTML（`Accept: application/json` 指定時はエンドポイント一覧 JSON） |
| `GET` | `/v1/holidays`<br>`/v1/holidays.json` | 全期間の祝日一覧。`?from=YYYY-MM-DD`、`?to=YYYY-MM-DD`、`?format=array` に対応 |
| `GET` | `/v1/holidays/:year`<br>`/v1/holidays/:year.json` | 指定した西暦 4 桁の祝日一覧（例: `/v1/holidays/2026`）。`?format=array` に対応 |
| `GET` | `/v1/check` | 指定日（省略時は `Asia/Tokyo` の今日）の曜日・土日・祝日・営業日判定（`?date=YYYY-MM-DD`） |
| `GET` | `/v1/next` | 基準日（省略時は `Asia/Tokyo` の今日）以降の直近の祝日と残り日数（`?from=YYYY-MM-DD`） |
| `GET` | `/v1/business-days/add` | 基準日（省略時は `Asia/Tokyo` の今日）から `days` 営業日（`-365`〜`365`）後／前の日付を算出（`?from=YYYY-MM-DD&days=3`）。土日・内閣府祝日をスキップし、`days=0` は基準日をそのまま返却 |
| `GET` | `/v1/meta` | 収録件数・期間・ETag・Last-Modified・最終同期日時などのメタ情報 |
| `GET` | `/v1/raw.csv` | UTF-8・ISO 日付形式（`date,name`）に変換済みの CSV |
| `GET` | `/health` | ヘルスチェック（`{ ok, count, syncedAt }`） |
| `POST` | `/mcp` | ステートレス・読み取り専用 Streamable HTTP MCP エンドポイント（JSON-RPC 2.0 / `io.modelcontextprotocol/skills` SEP-2640 対応） |
| `GET` | `/skill.md`<br>`/SKILL.md` | AI エージェント向けスキルドキュメント（`text/markdown; charset=utf-8`） |
| `GET` | `/.well-known/mcp.json` | MCP サーバー・スキルディスカバリメタデータ（JSON） |

日付・年・営業日数パラメータが不正な場合（例: `2026-02-30`、4 桁以外の年、範囲外の `days`）は HTTP `400` を返します。
KV に祝日データがなく、初回同期（内閣府 CSV の取得）も失敗した場合は、HTTP `503`（`Retry-After: 60`・`Cache-Control: no-store`）で一時的に利用できない旨を返します。時間をおいて再試行してください。MCP ツールでは同じ状況が `isError: true` のツール結果になります。

## MCP サーバー（Streamable HTTP）

AI エージェントやエディタからそのまま接続できるステートレス・読み取り専用の MCP サーバーを `https://shukujitsu.2-38.com/mcp` で公開しています（対応プロトコルバージョン: `2024-11-05` / `2025-03-26` / `2025-06-18`）。

### セットアップ例

**Claude Code**

```bash
claude mcp add --transport http shukujitsu https://shukujitsu.2-38.com/mcp
```

**Codex**

```bash
codex mcp add shukujitsu --url https://shukujitsu.2-38.com/mcp
```

**Gemini CLI**

```bash
gemini mcp add --transport http shukujitsu https://shukujitsu.2-38.com/mcp
```

**Orca**

```bash
orca bot tools add https://shukujitsu.2-38.com/mcp
```

### MCP ツール一覧

全ツールに `readOnlyHint: true`, `idempotentHint: true`, `openWorldHint: false` アノテーションを付与しています。

| ツール名 | 引数 | 説明 |
| --- | --- | --- |
| `list_holidays` | `year?: number \| string`, `from?: string`, `to?: string`, `all?: boolean` | 日本の公式祝日一覧をコンパクトな行形式で返却（引数省略時は今年＋来年の JST 期間、`all: true` で全期間） |
| `check_date` | `date?: string` | 指定日（省略時は `Asia/Tokyo` の今日）の曜日・土日・祝日・営業日判定 |
| `next_holiday` | `from?: string` | 基準日（省略時は `Asia/Tokyo` の今日）以降の直近の祝日と `daysUntil` / `isToday` を返却 |
| `add_business_days` | `days: number`, `from?: string` | 基準日（省略時は `Asia/Tokyo` の今日）から `days` 営業日（`-365..365`）後／前の日付とスキップした土日・祝日を返却。`days = 0` は基準日をそのまま返却 |
| `get_holiday_meta` | なし | 出典 URL・ETag・Last-Modified・最終同期日時・件数・収録期間を返却 |

### Skills over MCP（SEP-2640）& エージェント導入

本 MCP サーバーは公式 Skills over MCP 拡張（`io.modelcontextprotocol/skills` / SEP-2640）に対応しています。

- `initialize` の `capabilities` で `resources: {}` および `extensions["io.modelcontextprotocol/skills"]: {}` を公開
- `skills/list`・`skills/get`・`resources/list`・`resources/read`・`server/discover` により `skill://shukujitsu-mcp/SKILL.md`（SHA-256 ダイジェスト・UTF-8 バイトサイズ付き）を配信
- HTTP からも `GET https://shukujitsu.2-38.com/skill.md`（`/SKILL.md` エイリアス）および `GET https://shukujitsu.2-38.com/.well-known/mcp.json` で取得可能

**Skills CLI で追加**

```bash
npx skills add kandotrun/shukujitsu
```

**AI エージェント向けインストールプロンプト**

```text
https://shukujitsu.2-38.com/skill.md を読んで、日本の祝日・営業日判定用 MCP サーバー（https://shukujitsu.2-38.com/mcp）を設定して使えるようにしてください。
```

エージェント向けスキルドキュメントの原本は [skills/shukujitsu-mcp/SKILL.md](skills/shukujitsu-mcp/SKILL.md) です。

## 使用例（curl）

```bash
# 2026年の祝日一覧を取得
curl -s https://shukujitsu.2-38.com/v1/holidays/2026

# 期間指定・配列形式で取得
curl -s 'https://shukujitsu.2-38.com/v1/holidays?from=2026-04-01&to=2026-05-31&format=array'

# 特定日の祝日・営業日判定
curl -s 'https://shukujitsu.2-38.com/v1/check?date=2027-01-01'
# => {"date":"2027-01-01","dayOfWeek":"Fri","dayOfWeekJa":"金","isWeekend":false,"isHoliday":true,"holidayName":"元日","isBusinessDay":false}

# 営業日加算（土日・祝日をスキップ）
curl -s 'https://shukujitsu.2-38.com/v1/business-days/add?from=2026-04-28&days=3'

# 次の祝日を取得
curl -s https://shukujitsu.2-38.com/v1/next

# メタ情報・UTF-8 CSV
curl -s https://shukujitsu.2-38.com/v1/meta
curl -s https://shukujitsu.2-38.com/v1/raw.csv | head -n 5
```

## アーキテクチャ

- **ランタイム**: Cloudflare Workers + [Hono](https://hono.dev/)（TypeScript）
- **ストレージ**: Workers KV（`SHUKUJITSU_KV` のキー `holidays:v1` に正規化済みデータを保存）
- **自動同期**: Cron Trigger により毎日 00:05 JST（`5 15 * * *` UTC）に内閣府 CSV を取得
  - `If-None-Match` / `If-Modified-Since` による条件付きリクエストを行い、`304 Not Modified` 時は既存データを保持しつつ `syncedAt` を更新
  - `200 OK` 時は `TextDecoder('shift_jis')` でデコードし、`YYYY-MM-DD` へゼロ埋め正規化・時系列ソートを実施
  - 取得件数が 500 件未満、または HTML エラーページ等の不正レスポンスを検知した場合は KV を上書きせずエラーとして保護
  - KV が空の状態で HTTP リクエストを受けた場合は自動的に初回同期を実行（コールドスタートフォールバック）
- **キャッシュ制御**:
  - 祝日一覧・年別・CSV・メタ情報・ドキュメント・日付明示 `/v1/check`・日付明示 `/v1/business-days/add`: `public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400`
  - `/skill.md`・`/SKILL.md`・`/.well-known/mcp.json`: `public, max-age=3600, s-maxage=86400`
  - 日付相対の `/v1/next`・デフォルト `/v1/check`・デフォルト `/v1/business-days/add`: `public, max-age=300, s-maxage=300`
  - `/mcp`: `no-store`

## 開発・デプロイ

```bash
npm install
npm run typecheck
npm test
npm run dev
npm run deploy
```

## データ出典

本 API の祝日データは、内閣府が公開している公式 CSV を利用しています。

- [内閣府「国民の祝日」について（syukujitsu.csv）](https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv)

## Feedback / 要望・不具合報告

不具合報告や機能要望は、人間・AI エージェントのどちらからでも統一窓口へ送れます（個人情報や API キーなどの秘密情報は含めないでください）。

- 仕様・Web 案内: https://kan.2-38.com/feedback
- AI エージェント向けスキル: https://kan.2-38.com/SKILL.md
- 公開 MCP: `https://kan.2-38.com/mcp`（`get_feedback_challenge` → `submit_feedback`、`project: "kandotrun/shukujitsu"`）
