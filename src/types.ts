// 领域类型：这里是整个项目唯一的类型事实来源（single source of truth）。
//
// 分层约定：
//  1. MCP 边界层 —— 服务端返回的形状未知且会漂移，一律用 RawPayload = unknown，
//     由 normalize.ts 负责收窄。不要在这里为它们编造类型。
//  2. 领域层 —— 归一化之后的数据，形状我们自己说了算，这里全部写死。
//     任何一处改名都会在编译期暴露，而不是等卡片渲染出来才发现。

// ---------- 1. MCP 边界层 ----------

/** MCP tool 返回值的原始形态：对象、数组、JSON 文本、Markdown 文本皆有可能。刻意保持 unknown。 */
export type RawPayload = unknown;

/** JSON 解析后可能出现的值。 */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/** MCP tools/call 返回信封里我们实际会读的两个字段。 */
export interface ToolResult {
  structuredContent?: unknown;
  content?: ToolResultContent[] | null;
}

export interface ToolResultContent {
  type?: string;
  text?: string;
}

/** bundle：{ "<tool-name>": <工具返回> }。在线采集 / --from 文件 / --demo 三条路径共用此形状。 */
export type Bundle = Record<string, RawPayload>;

// ---------- 2. 领域层 ----------

export type Category = '汉堡' | '小食' | '饮品' | '咖啡' | '甜品' | '早餐' | '其他';

export type Channel = '麦乐送' | '得来速' | '到店取餐';

/** 套餐拆出来的叶子单品：n=名 q=数量 c=品类 */
export interface Leaf {
  n: string;
  q: number;
  c: Category;
}

/** 订单里的一行。套餐时 leaves 是拆出来的子项，非套餐时 leaves 只有自己。 */
export interface Line {
  n: string;
  q: number;
  leaves: Leaf[];
}

/** normalizeOrders 的产物 */
export interface Order {
  id: string;
  time: Date;
  channel: Channel | null;
  lines: Line[];
}

/** 落盘到 history.json 的最小条目：不含门店、金额、地址、原始订单号。 */
export interface Entry {
  k: string;
  ymd: string;
  h: number;
  ch?: Channel;
  lines: Line[];
}

/** 北京时间拆解结果：dow 以周一为 0 */
export interface CnTime {
  ymd: string;
  ym: string;
  hour: number;
  dow: number;
  hm: string;
}

export interface PointsInfo {
  available: number;
  expiring: number;
}

export interface Campaigns {
  ongoing: string[];
  upcoming: string[];
}

// ---------- 3. 职级与指标 ----------

export interface LevelDef {
  code: string;
  at: number;
  zh: string;
  en: string;
  medal: string;
  icons: string;
  color: string;
  tag: string;
}

export interface LevelInfo extends LevelDef {
  idx: number;
  xp: number;
  /** 满级时为 null */
  next: LevelDef | null;
  need: number;
  progress: number;
}

export interface Persona {
  from: number;
  to: number;
  zh: string;
  en: string;
}

export interface StackSlice {
  name: Category;
  pct: number;
  color: string;
}

export interface GraphData {
  weeks: number;
  start: string;
  end: string;
  /** 有开饭记录的日期集合（yyyy-mm-dd） */
  days: ReadonlySet<string>;
  activeWeeks: number;
}

/**
 * computeStats 的产物 —— 渲染层唯一的输入契约。
 * 三个主题里共有 100+ 处字段访问依赖这份定义，改动前请先改这里。
 */
export interface Stats {
  user: string;
  orderNo: string;
  generatedAt: string;
  today: string;
  level: LevelInfo;
  mainDep: { name: string; count: number } | null;
  persona: Persona | null;
  channel: Channel | null;
  distinctItems: number;
  distinctCats: number;
  sinceMonths: number;
  orderCount: number;
  stack: StackSlice[];
  graph: GraphData;
  points: PointsInfo | null;
  coupons: number | null;
  campaign: string | null;
}

// ---------- 4. 渲染层 ----------

export type HideKey = 'points' | 'coupons' | 'campaign' | 'graph' | 'stack' | 'channel' | 'maindep';

export type ThemeName = 'receipt' | 'neofetch' | 'native';

export type ThemeRenderer = (stats: Stats, hide: ReadonlySet<HideKey>) => string;

// ---------- 5. CLI ----------

export interface CliArgs {
  theme: string;
  out: string;
  user: string;
  history: string;
  hide: string;
  privacy: string;
  demo?: boolean;
  help?: boolean;
  from?: string;
  now?: string;
}
