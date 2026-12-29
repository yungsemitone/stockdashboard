// Typed client for the FastAPI backend.

import { getChatSettings, getIndicesMode } from "./settings";

export const API_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "http://localhost:8000";

export type Quote = {
  symbol: string;
  name: string;
  is_level: boolean;
  is_fx?: boolean;
  asset_class?: string | null;
  price: number | null;
  change: number | null;
  change_pct: number | null;
};

export type Overview = Record<string, Quote[]>;

export type Mover = {
  symbol: string;
  name: string;
  price: number;
  change_pct: number;
  is_level: boolean;
  is_fx?: boolean;
};

export type ClassSummary = {
  scope: string;
  label: string;
  average_pct: number | null;
  gainers: Mover[];
  losers: Mover[];
  all: Mover[];
};

export type Summary = Record<string, ClassSummary>;

export type Macro = {
  scope: string;
  narrative: string;
  ai: boolean;
  error?: string;
};

export type Candle = {
  time: string | number; // ISO date for daily bars, unix seconds for intraday
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  volume: number | null;
  session?: "pre" | "regular" | "post"; // tagged on the 1d equity range
};

export type SessionBounds = {
  start: number; // 4:00 ET
  open: number; // 9:30 ET
  close: number; // 16:00 ET
  end: number; // 20:00 ET
};

export type History = {
  symbol: string;
  range: string;
  candles: Candle[];
  bounds?: SessionBounds | null;
};

export type QuoteDetail = {
  symbol: string;
  name: string;
  asset_class: string | null;
  is_level: boolean;
  is_fx?: boolean;
  price: number | null;
  previous_close: number | null;
  change: number | null;
  change_pct: number | null;
  open: number | null;
  day_high: number | null;
  day_low: number | null;
  year_high: number | null;
  year_low: number | null;
  market_cap: number | null;
  volume: number | null;
  currency: string | null;
};

export type SearchResult = {
  symbol: string;
  name: string;
  type: string;
  exchange: string;
};

export type Article = {
  id: string;
  title: string;
  summary: string;
  url: string;
  publisher: string;
  published: string;
  tickers: string[];
};

export type ArticleDetail = {
  id: string;
  title: string;
  publisher: string;
  published: string;
  url: string;
  summary: string;
  ai_summary: boolean;
  assets: { symbol: string; name: string }[];
};

export type MoverItem = Mover & {
  asset_class: string;
  headline: Article | null;
};

export type MoversPayload = { scope: string; movers: MoverItem[] };

export type Analysis = {
  symbol: string;
  name?: string;
  available: boolean;
  key?: string | null;
  mean?: number | null;
  analysts?: number;
  distribution?: {
    total: number;
    counts: Record<string, number>;
    buy: number;
    hold: number;
    sell: number;
    buy_pct: number;
    hold_pct: number;
    sell_pct: number;
  };
  targets?: {
    mean: number | null;
    high: number | null;
    low: number | null;
    median: number | null;
  };
  current?: number | null;
  upside_pct?: number | null;
  summary?: string;
  bull?: string;
  hold?: string;
  bear?: string;
  ai?: boolean;
};

export type WatchList = { name: string; symbols: string[]; quotes: Quote[] };
export type WatchlistsPayload = { lists: WatchList[] };

export type Indicator = {
  id: string;
  label: string;
  unit: string;
  value: number;
  prev: number | null;
  change: number | null;
  as_of: string;
  good_when: "low" | "high" | "neutral";
  implication: string;
  series?: { t: string; v: number }[]; // ~5y monthly trend of the headline number
};

export type EconomyRecap = {
  recap: string;
  ai: boolean;
  as_of: string | null;
  error?: string;
};

export type CalEvent = {
  date: string;
  name: string;
  importance: "high" | "medium" | "low";
  approximate: boolean;
  time_et: string | null;
  implication: string;
};

export type UniverseSymbol = { symbol: string; name: string };

export type UniverseClass = {
  key: string;
  label: string;
  visible: boolean;
  symbols: UniverseSymbol[];
};

export type UniverseConfig = {
  classes: UniverseClass[];
  is_default: boolean;
  max_per_class: number;
};

export type AlertChannels = { browser: boolean; email: boolean; sms: boolean };

export type AlertRule = {
  id: string;
  symbol: string;
  name: string;
  kind: "move" | "above" | "below";
  threshold: number;
  direction: "any" | "up" | "down";
  enabled: boolean;
  active: boolean;
  last_fired: number;
  created: number;
  channels: AlertChannels;
  earnings_alert: boolean;
};

export type AlertEvent = {
  id: string;
  rule_id: string;
  symbol: string;
  name: string;
  kind: string;
  threshold: number;
  value: number | null;
  price: number | null;
  message: string;
  browser?: boolean; // false = this alert opted out of browser notifications
  ts: number;
};

export type AlertSettings = {
  email_enabled: boolean;
  email_to: string;
  sms_enabled: boolean;
  sms_number: string;
  sms_carrier: string;
  cooldown_min: number;
  earnings_alerts: boolean;
  digest_enabled: boolean;
  digest_time: string; // "HH:MM" ET
  digest_last: string;
  evening_enabled: boolean;
  evening_time: string; // "HH:MM" ET
  evening_last: string;
};

export type AlertsState = {
  rules: AlertRule[];
  settings: AlertSettings;
  events: AlertEvent[];
  email_configured: boolean;
  sms_carriers: string[];
};

export type EarningsItem = {
  symbol: string;
  name: string;
  date: string;
  days_away: number;
};

export type Holding = {
  symbol: string;
  name: string;
  shares: number;
  cost: number;
  price: number | null;
  change_pct: number | null;
  value: number | null;
  day_pl: number | null;
  total_pl: number | null;
  total_pl_pct: number | null;
  alloc_pct: number | null;
};

export type Portfolio = {
  holdings: Holding[];
  totals: {
    value: number;
    cost: number;
    day_pl: number;
    day_pl_pct: number | null;
    total_pl: number;
    total_pl_pct: number | null;
  };
};

export type PortfolioHistory = {
  series: { t: string; portfolio: number; spx: number }[];
  /** Holdings no price source could cover — charted without them. */
  missing?: string[];
};

export type SignalAction = "strong_buy" | "buy" | "hold" | "trim" | "sell";

export type SignalVerdict = {
  action: SignalAction;
  conviction: number; // 1-10
  horizon: "weeks" | "months" | "quarters";
  headline: string;
  thesis: string;
  drivers: string[];
  risks: string[];
  levels: {
    buy_below: number | null;
    take_profit: number | null;
    reassess_below: number | null;
  };
  change_mind: string;
  ai: boolean;
};

export type SignalScores = {
  momentum: number | null;
  trend: number | null;
  value: number | null;
  quality: number | null;
  sentiment: number | null;
  composite: number | null;
  quant_stance: SignalAction;
};

export type SignalTechnicals = {
  price?: number | null;
  sma50?: number | null;
  sma200?: number | null;
  vs_sma50_pct?: number | null;
  vs_sma200_pct?: number | null;
  golden_cross?: boolean | null;
  rsi14?: number | null;
  macd_hist?: number | null;
  macd_bullish?: boolean | null;
  r1m?: number | null;
  r3m?: number | null;
  r6m?: number | null;
  r12m?: number | null;
  off_52w_high_pct?: number | null;
  above_52w_low_pct?: number | null;
  vol30_pct?: number | null;
  boll_z?: number | null;
  volume_trend_pct?: number | null;
};

export type SignalFundamentals = {
  trailing_pe: number | null;
  forward_pe: number | null;
  peg: number | null;
  price_to_sales: number | null;
  ev_to_ebitda: number | null;
  revenue_growth_pct: number | null;
  earnings_growth_pct: number | null;
  profit_margin_pct: number | null;
  roe_pct: number | null;
  debt_to_equity: number | null;
  free_cashflow: number | null;
  beta: number | null;
};

export type Signal = {
  symbol: string;
  name: string | null;
  asset_class?: string;
  price?: number | null;
  change_pct?: number | null;
  held?: boolean;
  position?: {
    shares: number;
    cost: number;
    price: number | null;
    total_pl_pct: number | null;
    alloc_pct: number | null;
  } | null;
  technicals?: SignalTechnicals;
  fundamentals?: SignalFundamentals | null;
  analyst?: {
    available: boolean;
    analysts?: number | null;
    key?: string | null;
    mean?: number | null;
    buy_pct?: number | null;
    hold_pct?: number | null;
    sell_pct?: number | null;
    target_mean?: number | null;
    upside_pct?: number | null;
  } | null;
  scores?: SignalScores;
  /** Pillars a stock should have but the data source didn't return this time. */
  missing_pillars?: string[];
  projection?: {
    horizon: string;
    drift_pct: number;
    sigma_pct: number;
    mid: number;
    low: number;
    high: number;
  } | null;
  earnings_date?: string | null;
  earnings_days?: number | null;
  signal?: SignalVerdict | null;
  generated_at?: number;
  pending?: boolean;
};

export type MacroRegime = {
  regime: "risk_on" | "neutral" | "risk_off";
  score: number;
  notes: string[];
  as_of: number;
};

export type SignalsState = {
  macro: MacroRegime;
  portfolio: Signal[];
  watchlist: Signal[];
  generating: string[];
  stale_after: number;
};

export type ConvertResult = {
  base: string;
  quote: string;
  amount: number;
  rate: number | null;
  result: number | null;
};

// --- account auth ------------------------------------------------------------

const TOKEN_KEY = "dashboard-token";
const USER_KEY = "dashboard-user";

export type User = { id: string; username: string; email: string };

export const getToken = (): string | null =>
  typeof window === "undefined" ? null : localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string) => localStorage.setItem(TOKEN_KEY, t);
export const clearToken = () => {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
};

export const getUser = (): User | null => {
  if (typeof window === "undefined") return null;
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) || "null");
  } catch {
    return null;
  }
};
export const setUser = (u: User) => localStorage.setItem(USER_KEY, JSON.stringify(u));

function authHeaders(): Record<string, string> {
  const t = getToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

/** A 401 anywhere means the password is missing/rotated — pop the login gate. */
function check401(res: Response) {
  if (res.status === 401 && typeof window !== "undefined") {
    window.dispatchEvent(new Event("auth:required"));
  }
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    cache: "no-store",
    headers: authHeaders(),
  });
  if (!res.ok) {
    check401(res);
    throw new Error(`${res.status} ${res.statusText}`);
  }
  return res.json() as Promise<T>;
}

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    check401(res);
    throw new Error(`${res.status} ${res.statusText}`);
  }
  return res.json() as Promise<T>;
}

const sym = (s: string) => encodeURIComponent(s);
// Appended to endpoints whose index values depend on the futures/cash setting.
const idx = () => `indices=${getIndicesMode()}`;

export const api = {
  overview: () => get<Overview>(`/api/overview?${idx()}`),
  quotes: (symbols: string[]) =>
    get<{ quotes: Record<string, { price: number | null; change: number | null; change_pct: number | null }> }>(
      `/api/quotes?symbols=${symbols.map(encodeURIComponent).join(",")}`,
    ),
  summary: (scope: string) => get<Summary>(`/api/summary?scope=${scope}&${idx()}`),
  macro: (scope: string) => get<Macro>(`/api/macro?scope=${scope}`),
  quote: (symbol: string) => get<QuoteDetail>(`/api/quote/${sym(symbol)}?${idx()}`),
  history: (symbol: string, range: string) =>
    get<History>(`/api/history/${sym(symbol)}?range=${range}&${idx()}`),
  search: (q: string) =>
    get<{ results: SearchResult[] }>(`/api/search?q=${encodeURIComponent(q)}`),
  news: () => get<{ articles: Article[] }>("/api/news"),
  symbolNews: (symbol: string) =>
    get<{ articles: Article[] }>(`/api/news/${sym(symbol)}`),
  economy: () => get<{ indicators: Indicator[] }>("/api/economy"),
  economyRecap: () => get<EconomyRecap>("/api/economy/recap"),
  authStatus: () =>
    get<{ required: boolean; ok: boolean; has_accounts: boolean }>(
      "/api/auth/status",
    ),
  authSignup: (body: {
    email: string;
    username: string;
    password: string;
    code: string;
  }) =>
    send<{ ok: boolean; error?: string; token?: string; user?: User }>(
      "POST",
      "/api/auth/signup",
      body,
    ),
  authLogin: (identifier: string, password: string) =>
    send<{ ok: boolean; error?: string; token?: string; user?: User }>(
      "POST",
      "/api/auth/login",
      { identifier, password },
    ),
  authLogout: () => send<{ ok: boolean }>("POST", "/api/auth/logout"),
  authMe: () => get<{ user: User }>("/api/auth/me"),
  authForgot: (identifier: string) =>
    send<{ ok: boolean; error?: string }>("POST", "/api/auth/forgot", { identifier }),
  authReset: (identifier: string, code: string, password: string) =>
    send<{ ok: boolean; error?: string; token?: string; user?: User }>(
      "POST",
      "/api/auth/reset",
      { identifier, code, password },
    ),
  digestSend: (kind: "morning" | "evening") =>
    send<{ ok: boolean; error?: string }>("POST", "/api/digest/send", { kind }),
  portfolio: () => get<Portfolio>("/api/portfolio"),
  portfolioUpsert: (h: { symbol: string; shares: number; cost: number }) =>
    send<Portfolio>("POST", "/api/portfolio/holdings", h),
  portfolioRemove: (symbol: string) =>
    send<Portfolio>("DELETE", `/api/portfolio/holdings/${sym(symbol)}`),
  portfolioHistory: (range: string) =>
    get<PortfolioHistory>(`/api/portfolio/history?range=${range}`),
  signals: () => get<SignalsState>("/api/signals"),
  signalsRefresh: (symbols?: string[]) =>
    send<{ queued: string[]; generating: string[] }>(
      "POST",
      "/api/signals/refresh",
      { symbols: symbols ?? null },
    ),
  signalFor: (symbol: string, refresh = false) =>
    get<Signal>(`/api/signals/${sym(symbol)}${refresh ? "?refresh=1" : ""}`),
  earningsFor: (symbol: string) =>
    get<{ symbol: string; date: string | null }>(`/api/earnings/${sym(symbol)}`),
  earningsUpcoming: () =>
    get<{ upcoming: EarningsItem[] }>("/api/earnings/upcoming"),
  alerts: () => get<AlertsState>("/api/alerts"),
  alertCreate: (rule: {
    symbol: string;
    name?: string;
    kind: string;
    threshold: number;
    direction?: string;
  }) => send<AlertsState>("POST", "/api/alerts", rule),
  alertUpdate: (
    id: string,
    patch: {
      enabled?: boolean;
      threshold?: number;
      direction?: string;
      channels?: AlertChannels;
      earnings_alert?: boolean;
    },
  ) => send<AlertsState>("PUT", `/api/alerts/${id}`, patch),
  alertDelete: (id: string) => send<AlertsState>("DELETE", `/api/alerts/${id}`),
  alertSettings: (patch: Partial<AlertSettings>) =>
    send<AlertsState>("PUT", "/api/alerts/settings", patch),
  alertTest: (channel: "email" | "sms") =>
    send<{ ok: boolean; error?: string }>("POST", "/api/alerts/test", { channel }),
  alertEvents: (since: number) =>
    get<{ events: AlertEvent[]; now: number }>(`/api/alerts/events?since=${since}`),
  universeConfig: () => get<UniverseConfig>("/api/universe/config"),
  universeSave: (
    classes: { key: string; visible: boolean; symbols: UniverseSymbol[] }[],
  ) => send<UniverseConfig>("PUT", "/api/universe/config", { classes }),
  universeReset: () => send<UniverseConfig>("POST", "/api/universe/reset"),
  calendar: () => get<{ events: CalEvent[] }>("/api/calendar"),
  currencies: () => get<{ currencies: string[] }>("/api/currencies"),
  convert: (base: string, quote: string, amount: number) =>
    get<ConvertResult>(`/api/convert?base=${base}&quote=${quote}&amount=${amount}`),
  article: (id: string) => get<ArticleDetail>(`/api/article/${sym(id)}`),
  movers: (scope: string) => get<MoversPayload>(`/api/movers?scope=${scope}&${idx()}`),
  analysis: (symbol: string) => get<Analysis>(`/api/analysis/${sym(symbol)}`),
  watchlists: () => get<WatchlistsPayload>("/api/watchlists"),
  watchlistCreate: (name: string) =>
    send<WatchlistsPayload>("POST", "/api/watchlists", { name }),
  watchlistDelete: (name: string) =>
    send<WatchlistsPayload>("DELETE", `/api/watchlists/${sym(name)}`),
  watchlistRename: (name: string, newName: string) =>
    send<WatchlistsPayload>("PUT", `/api/watchlists/${sym(name)}`, { name: newName }),
  watchlistAddItem: (name: string, symbol: string) =>
    send<WatchlistsPayload>("POST", `/api/watchlists/${sym(name)}/items`, { symbol }),
  watchlistRemoveItem: (name: string, symbol: string) =>
    send<WatchlistsPayload>(
      "DELETE",
      `/api/watchlists/${sym(name)}/items/${sym(symbol)}`,
    ),
};

export type ChatEvent = { type: "delta" | "status" | "error" | "done"; text?: string };

/** Streams the agentic chat reply: calls onEvent for each delta/status/error. */
export async function chatStream(
  messages: { role: string; content: string }[],
  onEvent: (e: ChatEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const chat = getChatSettings();
  const res = await fetch(`${API_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({
      messages,
      web_search: chat.webSearch,
      model: chat.model,
    }),
    signal,
  });
  if (!res.ok || !res.body) {
    check401(res);
    throw new Error(`${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const parts = buf.split("\n\n");
    buf = parts.pop() ?? "";
    for (const part of parts) {
      const line = part.trim();
      if (line.startsWith("data:")) {
        try {
          onEvent(JSON.parse(line.slice(5).trim()));
        } catch {
          /* ignore malformed event */
        }
      }
    }
  }
}

export const CLASS_ORDER = [
  "stocks",
  "indices",
  "commodities",
  "bonds",
  "currencies",
] as const;

export const CLASS_LABELS: Record<string, string> = {
  stocks: "Stocks",
  indices: "Indices",
  commodities: "Commodities",
  bonds: "Bonds & Rates",
  currencies: "Currencies",
};
