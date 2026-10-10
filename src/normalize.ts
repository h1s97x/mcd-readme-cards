// 把 MCP 原始数据归一化成卡片需要的结构。字段名以实测为主，同时保留候选键兜底。
//
// 职责边界：本模块是 unknown → 领域类型的唯一收窄点。
// 入参一律 RawPayload（unknown），出参一律 types.ts 里的领域类型。

import type { Campaigns, Category, Channel, CnTime, Line, Leaf, Order, PointsInfo, RawPayload } from './types.js';

export const CATEGORY_COLORS: Record<Category, string> = {
  汉堡: '#DA291C',
  小食: '#FFBC0D',
  饮品: '#2D9CDB',
  咖啡: '#8B5E3C',
  甜品: '#F48FB1',
  早餐: '#F2994A',
  其他: '#9AA0A6',
};

/** 有序：命中即返回，所以早餐必须排在汉堡前面（"麦满分"不能被判成汉堡）。 */
const CATEGORY_RULES: ReadonlyArray<readonly [Category, RegExp]> = [
  ['早餐', /麦满分|猪柳|吉士蛋|薯饼|粥|豆浆|油条|早餐|晨/],
  ['甜品', /麦旋风|圆筒|新地|冰淇淋|甜筒|派|蛋挞|雪芭/],
  ['咖啡', /咖啡|拿铁|美式|卡布|摩卡|馥芮白|澳白|McCafe|麦咖啡/i],
  ['饮品', /可乐|雪碧|芬达|茶|果汁|奶昔|饮|水|牛奶|柠檬|气泡/],
  ['汉堡', /堡|卷|板烧|巨无霸|麦香鸡|麦香鱼/],
  ['小食', /薯条|鸡块|麦乐鸡|翅|鸡米花|小食|鸡腿|鸡排|薯|鸡/],
];

const FALLBACK_CATEGORY: Category = '其他';

export function classify(name: string): Category {
  for (const [cat, re] of CATEGORY_RULES) if (re.test(name)) return cat;
  return FALLBACK_CATEGORY;
}

export function canonicalName(name: unknown): string {
  return String(name || '')
    .replace(/[（(【\[].*?[)）】\]]/g, '')
    .replace(/套餐|单点|[大中小](份|杯|号)|\s+/g, '')
    .trim();
}

export function pick(obj: RawPayload, keys: readonly string[]): unknown {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const k of keys) {
    const v = (obj as Record<string, unknown>)[k];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}

const MAX_SCAN_DEPTH = 5;

// 在任意嵌套结构里找第一个"元素含有指定键"的对象数组
export function findList(data: RawPayload, hintKeys: readonly string[], depth = 0): Record<string, unknown>[] | null {
  if (data == null || depth > MAX_SCAN_DEPTH) return null;
  if (Array.isArray(data)) {
    // 与原实现一致：只要有元素带 hintKeys 就命中；剔除其中的原始值元素（下游会跳过它们）
    if (data.some((x) => Boolean(x) && typeof x === 'object' && hintKeys.some((k) => k in (x as Record<string, unknown>)))) {
      return data.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object');
    }
    for (const x of data) {
      const r: Record<string, unknown>[] | null = findList(x, hintKeys, depth + 1);
      if (r) return r;
    }
    return null;
  }
  if (typeof data === 'object') {
    for (const v of Object.values(data as Record<string, unknown>)) {
      const r: Record<string, unknown>[] | null = findList(v, hintKeys, depth + 1);
      if (r) return r;
    }
  }
  return null;
}

function findObject(data: RawPayload, hintKey: string, depth = 0): Record<string, unknown> | null {
  if (data == null || typeof data !== 'object' || depth > MAX_SCAN_DEPTH) return null;
  if (!Array.isArray(data) && hintKey in (data as Record<string, unknown>)) return data as Record<string, unknown>;
  for (const v of Object.values(data as Record<string, unknown>)) {
    const r: Record<string, unknown> | null = findObject(v, hintKey, depth + 1);
    if (r) return r;
  }
  return null;
}

// ---------- 时间：MCP 返回的是北京时间字符串 ----------

export function parseCnTime(v: unknown): Date | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number' || /^\d{10,13}$/.test(String(v))) {
    const n = Number(v);
    return new Date(n < 1e12 ? n * 1000 : n);
  }
  const m = String(v).match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  // 正则保证 1~3 组必现；给默认值只为满足 noUncheckedIndexedAccess，不改变取值
  const [, y = '', mo = '', d = '', h = '12', mi = '0', s = '0'] = m;
  const pad = (x: string): string => String(x).padStart(2, '0');
  return new Date(`${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(s)}+08:00`);
}

export function cst(date: Date): CnTime {
  const t = new Date(date.getTime() + 8 * 3600 * 1000);
  const ymd = t.toISOString().slice(0, 10);
  return { ymd, ym: ymd.slice(0, 7), hour: t.getUTCHours(), dow: (t.getUTCDay() + 6) % 7, hm: t.toISOString().slice(11, 16) };
}

// ---------- 订单 ----------

const ORDER_KEYS = ['orderId', 'orderProductList', 'createTime', 'orderNo'];
const CHANNEL_KEYS = ['orderTypeName', 'orderTypeDesc', 'channelName', 'sceneName', 'beTypeName', 'orderType', 'channel', 'scene'];

function channelOf(order: RawPayload): Channel | null {
  const v = String(pick(order, CHANNEL_KEYS) ?? '');
  if (/外送|麦乐送|配送|delivery/i.test(v)) return '麦乐送';
  if (/得来速|drive/i.test(v)) return '得来速';
  if (/到店|堂食|外带|自取|pickup|dine/i.test(v)) return '到店取餐';
  return null;
}

function lineItems(order: RawPayload): Line[] {
  const list = pick(order, ['orderProductList', 'productList', 'products', 'items', 'goods']) || [];
  const lines: Line[] = [];
  for (const p of Array.isArray(list) ? list : []) {
    const name = canonicalName(pick(p, ['productName', 'mealName', 'itemName', 'goodsName', 'name', 'title']));
    if (!name) continue;
    const qty = Number(pick(p, ['quantity', 'qty', 'num', 'count'])) || 1;
    const combo = pick(p, ['comboItemList', 'comboItems', 'subProducts']) || [];
    const leaves: Leaf[] = [];
    for (const c of Array.isArray(combo) ? combo : []) {
      const cn = canonicalName(pick(c, ['productName', 'name', 'itemName', 'mealName']));
      if (cn) leaves.push({ n: cn, q: (Number(pick(c, ['quantity', 'qty', 'num'])) || 1) * qty, c: classify(cn) });
    }
    if (!leaves.length) leaves.push({ n: name, q: qty, c: classify(name) });
    lines.push({ n: name, q: qty, leaves });
  }
  return lines;
}

export function normalizeOrders(raw: RawPayload): Order[] {
  const list = findList(raw, ORDER_KEYS) || [];
  const orders: Order[] = [];
  for (const o of list) {
    const status = String(pick(o, ['orderStatusName', 'orderStatusDesc', 'orderStatus', 'status']) ?? '');
    if (/取消|退款|cancel|refund|关闭/i.test(status)) continue;
    const time = parseCnTime(pick(o, ['createTime', 'orderTime', 'payTime', 'createdAt', 'gmtCreate', 'time', 'date']));
    // 原实现用 isNaN(time) 依赖 Date → number 的隐式转换；这里显式取时间戳，行为一致但不再靠隐式 coercion
    if (!time || Number.isNaN(time.getTime())) continue;
    const lines = lineItems(o);
    if (!lines.length) continue;
    orders.push({
      id: String(pick(o, ['orderId', 'orderNo', 'id']) ?? ''),
      time,
      channel: channelOf(o),
      lines,
    });
  }
  return orders;
}

// ---------- 积分 / 券 / 活动 / 时间 ----------

export function normalizeAccount(raw: RawPayload): PointsInfo | null {
  const acc = findObject(raw, 'availablePoint');
  if (!acc) return null;
  const num = (v: unknown): number => (v == null || v === '' ? 0 : Number(String(v).replace(/,/g, '')) || 0);
  return {
    available: num(acc.availablePoint),
    // MCP 实际字段拼作 Mouth（非笔误修正，是服务端拼写），同时兼容正确拼写作兜底
    expiring: num(acc.currentMouthExpirePoint ?? acc.currentMonthExpirePoint),
  };
}

export function countCoupons(raw: RawPayload): number | null {
  if (raw == null) return null;
  const meta = findObject(raw, 'totalCount');
  if (meta && Number.isFinite(Number(meta.totalCount))) return Number(meta.totalCount);
  if (typeof raw === 'string') {
    const h = (raw.match(/^##\s+/gm) || []).length;
    return h || (raw.match(/优惠券标题[：:]/g) || []).length;
  }
  const list = findList(raw, ['couponId', 'couponName', 'couponCode', 'title', 'name']);
  if (list) return list.length;
  const inner = typeof raw === 'object' ? (raw as { data?: unknown }).data : null;
  return typeof inner === 'string' ? countCoupons(inner) : 0;
}

// 活动标题里常有 emoji 和"数学粗体"数字（𝟗.𝟗），NFKC 归一化后去掉 emoji，避免卡片排版错乱
export function cleanTitle(s: unknown): string {
  return String(s || '')
    .normalize('NFKC')
    .replace(/\p{Extended_Pictographic}|[️‍]|[\u{1F1E6}-\u{1F1FF}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

type CampaignBucket = 'ongoing' | 'upcoming' | 'past' | 'other';

// 实测结构：data.dailyList[].{ date, dateText, events[].articleDto.title }
function parseDailyList(cal: RawPayload, now?: Date | null): Campaigns {
  const dailyList = (cal as { dailyList?: unknown }).dailyList;
  if (!Array.isArray(dailyList)) return { ongoing: [], upcoming: [] };

  type Daily = { date?: string; dateText?: string; events?: unknown[] };
  const items = dailyList.filter((d): d is Daily => Boolean(d) && typeof d === 'object');
  const today = now ? cst(now).ymd : null;
  const titleOf = (e: unknown): string => {
    const ev = e as { articleDto?: { title?: string }; activityTitle?: string; activitySubTitle?: string } | null;
    return cleanTitle(ev?.articleDto?.title || ev?.activityTitle || ev?.activitySubTitle);
  };
  const uniq = (arr: string[]): string[] => [...new Set(arr.filter(Boolean))];
  const todayBlock = items.find((d) => d.date === today) || items.find((d) => /今日/.test(d.dateText || ''));
  const ongoing = uniq((todayBlock?.events || []).map(titleOf));
  const upcoming = uniq(items.filter((d) => today && (d.date ?? '') > today).flatMap((d) => (d.events || []).map(titleOf)));
  return { ongoing, upcoming };
}

export function parseCampaigns(raw: RawPayload, now?: Date | null): Campaigns {
  const cal = findObject(raw, 'dailyList');
  if (cal && Array.isArray(cal.dailyList)) return parseDailyList(cal, now);
  let text: unknown = raw;
  if (raw && typeof raw === 'object') {
    const list = findList(raw, ['title', 'name', 'campaignName', 'activityName']);
    if (list) {
      const names = list.map((x) => cleanTitle(pick(x, ['title', 'name', 'campaignName', 'activityName']))).filter(Boolean);
      return { ongoing: names, upcoming: [] };
    }
    text = typeof (raw as { data?: unknown }).data === 'string' ? (raw as { data: string }).data : JSON.stringify(raw);
  }
  if (typeof text !== 'string') return { ongoing: [], upcoming: [] };

  const out: Record<CampaignBucket, string[]> = { ongoing: [], upcoming: [], past: [], other: [] };
  let bucket: CampaignBucket = 'other';
  for (const line of text.split(/\r?\n/)) {
    if (/^#+\s/.test(line) || /^\*\*[^*]+\*\*\s*$/.test(line.trim())) {
      if (/进行中|当前|正在/.test(line)) bucket = 'ongoing';
      else if (/未来|即将|预告|upcoming/i.test(line)) bucket = 'upcoming';
      else if (/往期|已结束|过去/.test(line)) bucket = 'past';
    }
    const m = line.match(/活动(?:标题|名称)\**\s*[：:]\s*(.+)/);
    if (m?.[1] && bucket !== 'past') {
      const name = cleanTitle(m[1].replace(/[*`]/g, ''));
      if (name && !out[bucket].includes(name)) out[bucket].push(name);
    }
  }
  return { ongoing: out.ongoing.length ? out.ongoing : out.other, upcoming: out.upcoming };
}

export function parseNow(raw: RawPayload): Date | null {
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw ?? '');
  const m = text.match(/\d{4}-\d{1,2}-\d{1,2}[ T]\d{1,2}:\d{2}(:\d{2})?/);
  return m ? parseCnTime(m[0]) : null;
}
