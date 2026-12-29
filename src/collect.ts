// 采集：通过 MCP 拉取卡片所需的只读数据，得到一个"原始数据包"（bundle）。
// bundle 的形状与 --from 文件、--demo 数据一致：{ "<tool-name>": <工具返回> }

import { McdMcpClient } from './mcp-client.js';
import type { FetchImpl } from './mcp-client.js';
import type { Bundle } from './types.js';

export const CARD_TOOLS: readonly string[] = ['now-time-info', 'order-list', 'query-my-account', 'query-my-coupons', 'campaign-calendar'];
/** 决定卡片主体数据的关键工具：缺失或调用失败时必须中止，不能用空数据覆盖用户已有的好卡。 */
export const CRITICAL_TOOLS: readonly string[] = ['now-time-info', 'order-list', 'query-my-account'];
const CRITICAL_TOOL_SET: ReadonlySet<string> = new Set(CRITICAL_TOOLS);

export interface CollectOptions {
  token: string;
  url?: string;
  fetchImpl?: FetchImpl;
  /** 采集日志回调。注意：不要在 Actions 日志里打印任何原始返回数据。 */
  log?: (message: string) => void;
}

export async function collectBundle({ token, url, fetchImpl, log = () => {} }: CollectOptions): Promise<Bundle> {
  const client = new McdMcpClient({ token, url, fetchImpl });
  await client.connect();
  let available: ReadonlySet<string> | null = null;
  try {
    available = new Set(await client.listTools());
  } catch {
    /* tools/list 失败时直接尝试调用 */
  }

  const bundle: Bundle = {};
  for (const name of CARD_TOOLS) {
    const critical = CRITICAL_TOOL_SET.has(name);
    if (available && !available.has(name)) {
      if (critical) throw new Error(`关键工具 ${name} 不可用：服务端未提供该工具，已中止渲染`);
      log(`  - ${name}: 服务端未提供，跳过`);
      continue;
    }
    try {
      bundle[name] = await client.callTool(name, {});
      log(`  ✓ ${name}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // 关键工具失败或 401 必须向上抛：不能让鉴权/接口故障静默产出一张空卡
      if (critical || /401/.test(msg)) throw err;
      log(`  ✗ ${name}: ${msg}`);
    }
  }
  return bundle;
}

/** 渲染前校验数据包：空包或缺关键工具数据时拒绝渲染，让 Action 步骤失败而不是提交坏卡。 */
export function assertUsableBundle(bundle: Bundle): void {
  if (Object.keys(bundle).length === 0) {
    throw new Error('未获取到任何 MCP 数据（bundle 为空），已中止渲染');
  }
  const missing = CRITICAL_TOOLS.filter((name) => {
    const value = bundle[name];
    if (value === undefined || value === null) return true;
    return typeof value === 'string' && value.trim() === '';
  });
  if (missing.length > 0) {
    throw new Error(`数据包缺少关键工具数据：${missing.join(', ')}，已中止渲染`);
  }
}
