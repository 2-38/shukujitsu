import { MCP_TOOLS } from './mcp.js';
import {
  MCP_SKILLS_EXTENSION,
  SKILL_FRONTMATTER,
  SKILL_NAME,
  SKILL_URI,
} from './skill.js';
import { SOURCE_URL } from './sync.js';

export const BASE_URL = 'https://shukujitsu.2-38.com';
export const MCP_URL = `${BASE_URL}/mcp`;
export const SKILL_URL = `${BASE_URL}/skill.md`;
export const WELL_KNOWN_MCP_URL = `${BASE_URL}/.well-known/mcp.json`;
export const REPOSITORY_URL = 'https://github.com/kandotrun/shukujitsu';
export const AGENT_INSTALL_PROMPT = `https://shukujitsu.2-38.com/skill.md を読んで、日本の祝日・営業日判定用 MCP サーバー（https://shukujitsu.2-38.com/mcp）を設定して使えるようにしてください。`;

export function buildWellKnownMcp() {
  return {
    name: SKILL_NAME,
    description: SKILL_FRONTMATTER.description,
    endpoint: MCP_URL,
    transport: 'streamable-http',
    auth: 'none',
    readOnly: true,
    extensions: [MCP_SKILLS_EXTENSION],
    skills: [
      {
        name: SKILL_NAME,
        uri: SKILL_URI,
        url: SKILL_URL,
      },
    ],
    repository: REPOSITORY_URL,
    feedback: {
      url: "https://kan.2-38.com/feedback",
      skillUrl: "https://kan.2-38.com/SKILL.md",
      mcpEndpoint: "https://kan.2-38.com/mcp",
      project: "kandotrun/shukujitsu",
    },
    tools: MCP_TOOLS.map((tool) => tool.name),
  };
}

export function buildApiDirectory() {
  return {
    name: 'shukujitsu.2-38.com',
    description: '内閣府公式「国民の祝日」CSVをJSON/CSVおよびMCPで配信する日本の祝日API',
    baseUrl: BASE_URL,
    mcpUrl: MCP_URL,
    skillUrl: SKILL_URL,
    wellKnownMcpUrl: WELL_KNOWN_MCP_URL,
    sourceUrl: SOURCE_URL,
    mcp: {
      endpoint: MCP_URL,
      transport: 'streamable-http',
      stateless: true,
      readOnly: true,
      extensions: [MCP_SKILLS_EXTENSION],
      skills: [
        {
          name: SKILL_NAME,
          uri: SKILL_URI,
          url: SKILL_URL,
        },
      ],
      tools: MCP_TOOLS.map((tool) => tool.name),
    },
    endpoints: [
      {
        method: 'GET',
        path: '/v1/holidays',
        aliases: ['/v1/holidays.json'],
        description: '全期間の祝日一覧を取得（?from=YYYY-MM-DD&to=YYYY-MM-DD&format=array 対応）',
      },
      {
        method: 'GET',
        path: '/v1/holidays/:year',
        aliases: ['/v1/holidays/:year.json'],
        description: '指定した西暦4桁の祝日一覧を取得（?format=array 対応）',
      },
      {
        method: 'GET',
        path: '/v1/check',
        description: '指定日（省略時はJSTの今日）の曜日・土日・祝日・営業日判定（?date=YYYY-MM-DD）',
      },
      {
        method: 'GET',
        path: '/v1/next',
        description: '基準日（省略時はJSTの今日）以降の直近の祝日を取得（?from=YYYY-MM-DD）',
      },
      {
        method: 'GET',
        path: '/v1/business-days/add',
        description:
          '基準日（省略時はJSTの今日）から指定営業日数（-365〜365）前後の日付を算出（?from=YYYY-MM-DD&days=3）',
      },
      {
        method: 'GET',
        path: '/v1/meta',
        description: 'データ件数・収録期間・最終同期日時などのメタ情報を取得',
      },
      {
        method: 'GET',
        path: '/v1/raw.csv',
        description: 'UTF-8・ISO日付形式（date,name）に変換済みのCSVを取得',
      },
      {
        method: 'GET',
        path: '/health',
        description: 'ヘルスチェック',
      },
      {
        method: 'POST',
        path: '/mcp',
        description:
          'ステートレス読み取り専用 Streamable HTTP MCP エンドポイント（JSON-RPC 2.0 / SEP-2640 Skills over MCP 対応）',
      },
      {
        method: 'GET',
        path: '/skill.md',
        aliases: ['/SKILL.md'],
        description: 'AI エージェント向けスキルドキュメント（text/markdown）',
      },
      {
        method: 'GET',
        path: '/.well-known/mcp.json',
        description: 'MCP サーバー・スキルディスカバリメタデータ（JSON）',
      },
    ],
  };
}

export function renderDocsHtml(): string {
  return `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>shukujitsu.2-38.com — 日本の祝日API &amp; MCP</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #fafafa;
      --fg: #18181b;
      --muted: #52525b;
      --card: #ffffff;
      --border: #e4e4e7;
      --code-bg: #f4f4f5;
      --accent: #b91c1c;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #09090b;
        --fg: #f4f4f5;
        --muted: #a1a1aa;
        --card: #18181b;
        --border: #27272a;
        --code-bg: #27272a;
        --accent: #f87171;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "Hiragino Sans", "Noto Sans JP", sans-serif;
      background: var(--bg);
      color: var(--fg);
      line-height: 1.65;
    }
    main {
      max-width: 820px;
      margin: 0 auto;
      padding: 2.5rem 1.25rem 4rem;
    }
    header { margin-bottom: 2rem; }
    h1 {
      font-size: 1.75rem;
      margin: 0 0 0.5rem;
      letter-spacing: -0.02em;
    }
    h1 span { color: var(--accent); }
    .lead { color: var(--muted); margin: 0; }
    h2 {
      font-size: 1.15rem;
      margin: 2.25rem 0 0.85rem;
      padding-bottom: 0.35rem;
      border-bottom: 1px solid var(--border);
    }
    h3 {
      font-size: 0.98rem;
      margin: 1.4rem 0 0.65rem;
    }
    .note {
      font-size: 0.88rem;
      color: var(--muted);
      margin: 0.4rem 0 1rem;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 8px;
      overflow: hidden;
      font-size: 0.92rem;
    }
    th, td {
      text-align: left;
      padding: 0.7rem 0.9rem;
      border-bottom: 1px solid var(--border);
      vertical-align: top;
    }
    tr:last-child td { border-bottom: none; }
    th { color: var(--muted); font-weight: 600; font-size: 0.82rem; }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.88em;
      background: var(--code-bg);
      padding: 0.12rem 0.35rem;
      border-radius: 4px;
    }
    .example {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 8px;
      margin-bottom: 0.85rem;
      overflow: hidden;
    }
    .example-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 0.5rem 0.9rem;
      border-bottom: 1px solid var(--border);
      font-size: 0.85rem;
      color: var(--muted);
    }
    .copy-btn {
      background: transparent;
      color: var(--fg);
      border: 1px solid var(--border);
      border-radius: 5px;
      padding: 0.2rem 0.6rem;
      font-size: 0.78rem;
      cursor: pointer;
    }
    .copy-btn:hover { background: var(--code-bg); }
    pre {
      margin: 0;
      padding: 0.85rem 0.9rem;
      overflow-x: auto;
      font-size: 0.86rem;
    }
    pre code { background: none; padding: 0; }
    footer {
      margin-top: 3rem;
      padding-top: 1.25rem;
      border-top: 1px solid var(--border);
      font-size: 0.85rem;
      color: var(--muted);
    }
    a { color: var(--accent); text-decoration: none; }
    a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <main>
    <header>
      <h1><span>祝日</span>API &amp; MCP — shukujitsu.2-38.com</h1>
      <p class="lead">内閣府公式の「国民の祝日」CSVを毎日自動同期し、UTF-8 JSON / CSV および Streamable HTTP MCP サーバーとして配信する無料・認証不要のサービスです（CORS全開放）。</p>
    </header>

    <section>
      <h2>エンドポイント一覧</h2>
      <table>
        <thead>
          <tr>
            <th>パス</th>
            <th>説明</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><code>GET /v1/holidays</code><br /><code>GET /v1/holidays.json</code></td>
            <td>全期間の祝日マップ（<code>{"YYYY-MM-DD": "名称"}</code>）。<code>?from=YYYY-MM-DD</code>、<code>?to=YYYY-MM-DD</code>、<code>?format=array</code> に対応。</td>
          </tr>
          <tr>
            <td><code>GET /v1/holidays/:year</code><br /><code>GET /v1/holidays/:year.json</code></td>
            <td>西暦4桁（例: <code>2026</code>）の祝日一覧。<code>?format=array</code> に対応。</td>
          </tr>
          <tr>
            <td><code>GET /v1/check</code></td>
            <td>指定日（省略時はJSTの今日）の曜日・土日・祝日・営業日判定。<code>?date=YYYY-MM-DD</code>。</td>
          </tr>
          <tr>
            <td><code>GET /v1/next</code></td>
            <td>基準日（省略時はJSTの今日）以降の直近の祝日と残り日数。<code>?from=YYYY-MM-DD</code>。</td>
          </tr>
          <tr>
            <td><code>GET /v1/business-days/add</code></td>
            <td>基準日（省略時はJSTの今日）から <code>days</code> 営業日（<code>-365</code>〜<code>365</code>）後／前の日付を算出。土日・内閣府祝日を除外（<code>days=0</code> は基準日をそのまま返却）。<code>?from=YYYY-MM-DD&amp;days=3</code>。</td>
          </tr>
          <tr>
            <td><code>GET /v1/meta</code></td>
            <td>収録件数・期間・ETag・最終同期日時などのメタ情報。</td>
          </tr>
          <tr>
            <td><code>GET /v1/raw.csv</code></td>
            <td>UTF-8・ISO日付（<code>date,name</code>）に変換済みのCSV。</td>
          </tr>
          <tr>
            <td><code>GET /health</code></td>
            <td>稼働状態とキャッシュ件数を返却。</td>
          </tr>
          <tr>
            <td><code>POST /mcp</code></td>
            <td>ステートレス・読み取り専用の Streamable HTTP MCP サーバー（JSON-RPC 2.0 / <code>io.modelcontextprotocol/skills</code> SEP-2640 対応）。</td>
          </tr>
          <tr>
            <td><code>GET /skill.md</code><br /><code>GET /SKILL.md</code></td>
            <td>AI エージェント向けのスキル定義ファイル（<code>text/markdown</code>、<code>skill://shukujitsu-mcp/SKILL.md</code> と同一内容）。</td>
          </tr>
          <tr>
            <td><code>GET /.well-known/mcp.json</code></td>
            <td>MCP サーバーおよび Skills ディスカバリ用のメタデータ JSON。</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section>
      <h2>MCP サーバー（Streamable HTTP）</h2>
      <p class="note">
        エンドポイント: <code>${MCP_URL}</code>（ステートレス・認証不要・読み取り専用 / 対応プロトコル: <code>2024-11-05</code>, <code>2025-03-26</code>, <code>2025-06-18</code>）
      </p>

      <h3>提供ツール（すべて readOnly）</h3>
      <table>
        <thead>
          <tr>
            <th>ツール名</th>
            <th>主な引数</th>
            <th>説明</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><code>list_holidays</code></td>
            <td><code>year?</code>, <code>from?</code>, <code>to?</code>, <code>all?</code></td>
            <td>日本の祝日一覧をコンパクトな行形式で取得（引数省略時は今年＋来年のJST期間、<code>all: true</code> で全期間）。</td>
          </tr>
          <tr>
            <td><code>check_date</code></td>
            <td><code>date?</code></td>
            <td>指定日（省略時はJSTの今日）の曜日・土日・祝日・営業日を判定。</td>
          </tr>
          <tr>
            <td><code>next_holiday</code></td>
            <td><code>from?</code></td>
            <td>基準日（省略時はJSTの今日）以降の直近の祝日と残り日数を取得。</td>
          </tr>
          <tr>
            <td><code>add_business_days</code></td>
            <td><code>days</code>, <code>from?</code></td>
            <td>基準日から <code>days</code> 営業日（<code>-365</code>〜<code>365</code>）後／前の日付とスキップした土日・祝日を算出。<code>days=0</code> は基準日を返却。</td>
          </tr>
          <tr>
            <td><code>get_holiday_meta</code></td>
            <td>（なし）</td>
            <td>出典 URL・件数・収録期間・ETag・最終同期日時を取得。</td>
          </tr>
        </tbody>
      </table>

      <h3>クライアント設定スニペット</h3>

      <div class="example">
        <div class="example-head">
          <span>Claude Code</span>
          <button class="copy-btn" type="button" data-copy="claude mcp add --transport http shukujitsu ${MCP_URL}">コピー</button>
        </div>
        <pre><code>claude mcp add --transport http shukujitsu ${MCP_URL}</code></pre>
      </div>

      <div class="example">
        <div class="example-head">
          <span>Codex</span>
          <button class="copy-btn" type="button" data-copy="codex mcp add shukujitsu --url ${MCP_URL}">コピー</button>
        </div>
        <pre><code>codex mcp add shukujitsu --url ${MCP_URL}</code></pre>
      </div>

      <div class="example">
        <div class="example-head">
          <span>Gemini CLI</span>
          <button class="copy-btn" type="button" data-copy="gemini mcp add --transport http shukujitsu ${MCP_URL}">コピー</button>
        </div>
        <pre><code>gemini mcp add --transport http shukujitsu ${MCP_URL}</code></pre>
      </div>

      <div class="example">
        <div class="example-head">
          <span>Orca</span>
          <button class="copy-btn" type="button" data-copy="orca bot tools add ${MCP_URL}">コピー</button>
        </div>
        <pre><code>orca bot tools add ${MCP_URL}</code></pre>
      </div>

      <h3>Skills over MCP（SEP-2640）&amp; エージェント導入</h3>
      <p class="note">
        公式拡張 <code>${MCP_SKILLS_EXTENSION}</code>（SEP-2640）に対応しており、<code>skills/list</code>・<code>skills/get</code>・<code>resources/list</code>・<code>resources/read</code>・<code>server/discover</code> 経由で <code>${SKILL_URI}</code> を取得できます。HTTP でも <a href="/skill.md"><code>GET /skill.md</code></a> と <a href="/.well-known/mcp.json"><code>GET /.well-known/mcp.json</code></a> を配信しています。
      </p>

      <div class="example">
        <div class="example-head">
          <span>Skills CLI でインストール</span>
          <button class="copy-btn" type="button" data-copy="npx skills add kandotrun/shukujitsu">コピー</button>
        </div>
        <pre><code>npx skills add kandotrun/shukujitsu</code></pre>
      </div>

      <div class="example">
        <div class="example-head">
          <span>AI エージェント向けインストールプロンプト</span>
          <button class="copy-btn" type="button" data-copy="${AGENT_INSTALL_PROMPT}">コピー</button>
        </div>
        <pre><code>${AGENT_INSTALL_PROMPT}</code></pre>
      </div>
    </section>

    <section>
      <h2>curl 使用例</h2>

      <div class="example">
        <div class="example-head">
          <span>2026年の祝日一覧を取得</span>
          <button class="copy-btn" type="button" data-copy="curl -s ${BASE_URL}/v1/holidays/2026">コピー</button>
        </div>
        <pre><code>curl -s ${BASE_URL}/v1/holidays/2026</code></pre>
      </div>

      <div class="example">
        <div class="example-head">
          <span>期間指定＋配列形式で取得</span>
          <button class="copy-btn" type="button" data-copy="curl -s '${BASE_URL}/v1/holidays?from=2026-04-01&amp;to=2026-05-31&amp;format=array'">コピー</button>
        </div>
        <pre><code>curl -s '${BASE_URL}/v1/holidays?from=2026-04-01&amp;to=2026-05-31&amp;format=array'</code></pre>
      </div>

      <div class="example">
        <div class="example-head">
          <span>特定日の祝日・営業日判定</span>
          <button class="copy-btn" type="button" data-copy="curl -s '${BASE_URL}/v1/check?date=2027-01-01'">コピー</button>
        </div>
        <pre><code>curl -s '${BASE_URL}/v1/check?date=2027-01-01'</code></pre>
      </div>

      <div class="example">
        <div class="example-head">
          <span>営業日加算（ゴールデンウィークを跨ぐ例）</span>
          <button class="copy-btn" type="button" data-copy="curl -s '${BASE_URL}/v1/business-days/add?from=2026-04-28&amp;days=3'">コピー</button>
        </div>
        <pre><code>curl -s '${BASE_URL}/v1/business-days/add?from=2026-04-28&amp;days=3'</code></pre>
      </div>

      <div class="example">
        <div class="example-head">
          <span>次の祝日を取得</span>
          <button class="copy-btn" type="button" data-copy="curl -s ${BASE_URL}/v1/next">コピー</button>
        </div>
        <pre><code>curl -s ${BASE_URL}/v1/next</code></pre>
      </div>

      <div class="example">
        <div class="example-head">
          <span>メタ情報 / UTF-8 CSV を取得</span>
          <button class="copy-btn" type="button" data-copy="curl -s ${BASE_URL}/v1/meta">コピー</button>
        </div>
        <pre><code>curl -s ${BASE_URL}/v1/meta
curl -s ${BASE_URL}/v1/raw.csv | head -n 5</code></pre>
      </div>
    </section>

    <footer>
      データ出典: <a href="${SOURCE_URL}" rel="noopener noreferrer">内閣府「国民の祝日」について（syukujitsu.csv）</a> ／
      JSON形式でエンドポイント一覧を取得するには <code>Accept: application/json</code> を指定してください。
        <p>Feedback / 要望・不具合報告: <a href="https://kan.2-38.com/feedback" target="_blank" rel="noopener noreferrer">kan.2-38.com/feedback</a>（AI エージェントは <a href="https://kan.2-38.com/SKILL.md" target="_blank" rel="noopener noreferrer">SKILL.md</a> / <code>https://kan.2-38.com/mcp</code>）</p>
  </footer>
  </main>
  <script>
    document.querySelectorAll('.copy-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const text = btn.getAttribute('data-copy');
        if (!text) return;
        try {
          await navigator.clipboard.writeText(text);
          const prev = btn.textContent;
          btn.textContent = 'コピー済み';
          setTimeout(() => { btn.textContent = prev; }, 1500);
        } catch {}
      });
    });
  </script>
</body>
</html>`;
}
