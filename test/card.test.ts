import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePayload, unwrapToolResult } from '../src/unwrap.js';
import { normalizeOrders, normalizeAccount, countCoupons, parseCampaigns, classify, canonicalName, cleanTitle, parseCnTime } from '../src/normalize.js';
import { mergeHistory } from '../src/history.js';
import { computeStats, levelOf } from '../src/stats.js';
import { renderCard, THEMES, parseHide } from '../src/render.js';
import { demoBundle, DEMO_NOW } from '../src/demo.js';
import { collectBundle, assertUsableBundle } from '../src/collect.js';
import { McdMcpClient, pickSseMessage } from '../src/mcp-client.js';
import type { FetchImpl, FetchResponse } from '../src/mcp-client.js';
import type { ThemeName } from '../src/types.js';

/** 断言值存在并返回它——避免在测试里到处写非空断言。 */
function must<T>(v: T | null | undefined, msg: string): T {
  assert.ok(v !== null && v !== undefined, msg);
  return v;
}

const wrapped = '# API Response\n\n- **data.list**: 订单列表\n\n## Original Response\n\n```json\n{"data":{"list":[{"orderId":"1"}]}}\n```';

test('parsePayload 解析 Markdown 包装与纯 JSON', () => {
  assert.deepEqual(parsePayload(wrapped), { data: { list: [{ orderId: '1' }] } });
  assert.deepEqual(parsePayload('{"a":1}'), { a: 1 });
  assert.equal(parsePayload('## 纯文本'), '## 纯文本');
  assert.deepEqual(unwrapToolResult({ content: [{ type: 'text', text: '{"b":2}' }] }), { b: 2 });
});

test('品类识别与餐品名归一化', () => {
  assert.equal(classify('麦辣鸡腿堡'), '汉堡');
  assert.equal(classify('中薯条'), '小食');
  assert.equal(classify('大杯拿铁'), '咖啡');
  assert.equal(classify('猪柳蛋麦满分'), '早餐');
  assert.equal(classify('麦旋风奥利奥'), '甜品');
  assert.equal(canonicalName('麦辣鸡腿堡套餐（中）'), '麦辣鸡腿堡');
});

test('订单归一化：拆套餐、跳过取消单、按北京时间解析', () => {
  const orders = normalizeOrders({
    data: {
      list: [
        { orderId: 'A', createTime: '2026-10-09 12:30:00', orderStatus: '已完成', orderProductList: [{ productName: '巨无霸套餐', quantity: 1, comboItemList: [{ productName: '巨无霸' }, { productName: '中薯条' }] }] },
        { orderId: 'B', createTime: '2026-10-09 13:00:00', orderStatus: '已取消', orderProductList: [{ productName: '可乐' }] },
      ],
    },
  });
  assert.equal(orders.length, 1);
  assert.equal(must(orders[0], '应有 1 单').lines[0]?.leaves.length, 2);
  assert.equal(must(parseCnTime('2026-10-09 12:30:00'), '应解析出时间').toISOString(), '2026-10-09T04:30:00.000Z');
});

test('实测返回结构：积分 / 券 / 活动日历', () => {
  assert.deepEqual(normalizeAccount({ data: { availablePoint: '43.8', currentMouthExpirePoint: '12' } }), { available: 43.8, expiring: 12 });
  assert.equal(countCoupons({ data: { coupons: [], totalCount: 0 } }), 0);
  assert.equal(countCoupons('## 券A\n\n## 券B'), 2);
  const cal = {
    data: {
      dailyList: [
        { date: '2026-10-09', dateText: '往期回顾', events: [{ articleDto: { title: '旧活动' } }] },
        { date: '2026-10-10', dateText: '今日', events: [{ articleDto: { title: '超值𝟗.𝟗元早餐😋' } }] },
        { date: '2026-10-12', dateText: '', events: [{ articleDto: { title: '新活动' } }] },
      ],
    },
  };
  const c = parseCampaigns(cal, must(parseCnTime('2026-10-10 09:00'), '应解析出时间'));
  assert.deepEqual(c.ongoing, ['超值9.9元早餐']);
  assert.deepEqual(c.upcoming, ['新活动']);
  assert.equal(cleanTitle('🍫麦咖啡 黑巧'), '麦咖啡 黑巧');
});

test('历史累积按订单哈希去重', () => {
  const o = normalizeOrders({ data: { list: [{ orderId: 'X', createTime: '2026-10-01 12:00:00', orderProductList: [{ productName: '可乐' }] }] } });
  const now = must(parseCnTime('2026-10-10 09:00'), '应解析出时间');
  const once = mergeHistory([], o, now);
  const twice = mergeHistory(once, o, now);
  assert.equal(twice.length, 1);
  assert.ok(!JSON.stringify(twice).includes('"X"'), '不保存原始订单号');
});

test('职级只看探索广度与麦龄', () => {
  assert.equal(levelOf(0).code, 'L1');
  assert.equal(levelOf(100).code, 'L5');
  assert.equal(levelOf(500).next, null);
});

test('三套主题都能渲染出合法 SVG，且转义了特殊字符', () => {
  const now = must(parseCnTime(DEMO_NOW), '应解析出演示时间');
  const data = Object.fromEntries(Object.entries(demoBundle()).map(([k, v]) => [k, parsePayload(v)]));
  const entries = mergeHistory([], normalizeOrders(data['order-list']), now);
  const stats = computeStats({
    entries,
    account: normalizeAccount(data['query-my-account']),
    coupons: countCoupons(data['query-my-coupons']),
    campaigns: { ongoing: ['<script>&"活动"'], upcoming: [] },
    now,
    user: 'a&b<c>',
  });
  for (const theme of Object.keys(THEMES) as ThemeName[]) {
    const svg = renderCard(stats, { theme, hide: new Set() });
    assert.ok(svg.startsWith('<svg'), theme);
    assert.ok(!svg.includes('<script>'), `${theme} 未转义`);
    assert.ok(!/&(?!amp;|lt;|gt;|quot;|#)/.test(svg), `${theme} 存在裸 &`);
  }
  const strict = renderCard(stats, { theme: 'receipt', hide: parseHide('', 'strict') });
  assert.ok(!strict.includes('1,024'), 'strict 模式不展示积分');
});

test('空账号（无订单）也能渲染', () => {
  const stats = computeStats({ entries: [], account: null, coupons: null, campaigns: null, now: new Date(), user: 'nobody' });
  for (const theme of Object.keys(THEMES) as ThemeName[]) assert.ok(renderCard(stats, { theme, hide: new Set() }).includes('</svg>'));
});

test('MCP 客户端拒绝调用写操作工具', async () => {
  const c = new McdMcpClient({ token: 'test', fetchImpl: async () => assert.fail('不应发出请求') });
  await assert.rejects(() => c.callTool('create-order', {}), /拒绝调用/);
  await assert.rejects(() => c.callTool('draw-lottery', {}), /拒绝调用/);
});

test('SSE 响应解析', () => {
  const sse = 'event: message\ndata: {"jsonrpc":"2.0","id":3,"result":{"ok":1}}\n\n';
  assert.deepEqual(must(pickSseMessage(sse, 3), '应解析出 SSE 消息').result, { ok: 1 });
});

function jsonResponse(message: unknown): FetchResponse {
  const text = message === null ? '' : JSON.stringify(message);
  return { ok: true, status: 200, headers: { get: () => null }, text: async () => text };
}

function fakeMcp(tools: readonly string[], errors: Record<string, string> = {}): FetchImpl {
  return async (_url, init) => {
    const req = JSON.parse(init.body) as { id?: number; method: string; params?: { name?: string } };
    if (req.method === 'notifications/initialized') return jsonResponse(null);
    let result: unknown = {};
    if (req.method === 'initialize') result = { protocolVersion: '2025-06-18' };
    else if (req.method === 'tools/list') result = { tools: tools.map((name) => ({ name })) };
    else if (req.method === 'tools/call') {
      const name = String(req.params?.name ?? '');
      const error = errors[name];
      result = error
        ? { isError: true, content: [{ type: 'text', text: error }] }
        : { content: [{ type: 'text', text: JSON.stringify({ tool: name }) }] };
    }
    return jsonResponse({ jsonrpc: '2.0', id: req.id, result });
  };
}

const ALL_TOOLS = ['now-time-info', 'order-list', 'query-my-account', 'query-my-coupons', 'campaign-calendar'];

test('MCP 采集：关键工具缺失或失败抛错，非关键工具失败可跳过', async () => {
  await assert.rejects(
    () => collectBundle({ token: 't', fetchImpl: fakeMcp(ALL_TOOLS.filter((n) => n !== 'order-list')) }),
    /关键工具 order-list 不可用/,
  );
  await assert.rejects(
    () => collectBundle({ token: 't', fetchImpl: fakeMcp(ALL_TOOLS, { 'query-my-account': '账号接口超时' }) }),
    /工具 query-my-account 返回错误/,
  );
  const bundle = await collectBundle({ token: 't', fetchImpl: fakeMcp(ALL_TOOLS, { 'query-my-coupons': '券接口暂不可用' }) });
  assert.deepEqual(Object.keys(bundle).sort(), ['campaign-calendar', 'now-time-info', 'order-list', 'query-my-account']);
});

test('渲染前校验拒绝空包与缺关键工具的包', () => {
  assert.throws(() => assertUsableBundle({}), /bundle 为空/);
  assert.throws(() => assertUsableBundle({ 'order-list': { data: {} } }), /缺少关键工具数据/);
  assert.throws(
    () => assertUsableBundle({ 'now-time-info': '  ', 'order-list': 'ok', 'query-my-account': 'ok' }),
    /now-time-info/,
  );
  assert.doesNotThrow(() => assertUsableBundle(demoBundle()));
});

test('CLI 遇到空数据包时非零退出且不写卡片', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcd-cli-'));
  try {
    const from = join(dir, 'bundle.json');
    const out = join(dir, 'card.svg');
    writeFileSync(from, '{}');
    const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
    const r = spawnSync(process.execPath, [cli, '--from', from, '--out', out, '--history', 'off'], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /bundle 为空/);
    assert.equal(existsSync(out), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI 使用 --from 离线渲染：多主题、--privacy strict、--history off', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcd-cli-'));
  try {
    const from = join(dir, 'bundle.json');
    const out = join(dir, 'nested', 'out', 'card.svg');
    writeFileSync(from, JSON.stringify(demoBundle()));
    const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
    const r = spawnSync(
      process.execPath,
      [cli, '--from', from, '--out', out, '--theme', 'receipt,neofetch', '--user', 'tester', '--history', 'off', '--privacy', 'strict', '--now', DEMO_NOW],
      { encoding: 'utf8' },
    );
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /本次获取 \d+ 单/);
    assert.equal(existsSync(out), false, '多主题不应写出无后缀的基础路径');
    for (const theme of ['receipt', 'neofetch']) {
      const file = out.replace(/\.svg$/, `-${theme}.svg`);
      const svg = readFileSync(file, 'utf8');
      assert.ok(svg.startsWith('<svg'), theme);
      assert.ok(svg.includes('</svg>'), theme);
      assert.ok(!svg.includes('1,024'), `${theme} strict 模式不应展示积分数字`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI 跳过缺失的非关键工具数据，并在 now-time-info 无法解析时回退系统时钟', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcd-cli-'));
  try {
    const bundle = demoBundle();
    delete bundle['query-my-coupons'];
    bundle['now-time-info'] = '时间信息无法解析';
    const from = join(dir, 'bundle.json');
    const out = join(dir, 'card.svg');
    writeFileSync(from, JSON.stringify(bundle));
    const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
    const r = spawnSync(process.execPath, [cli, '--from', from, '--out', out, '--history', 'off'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(existsSync(out), '应生成卡片');
    const svg = readFileSync(out, 'utf8');
    assert.ok(svg.startsWith('<svg'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
