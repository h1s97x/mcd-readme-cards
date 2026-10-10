// 采集：通过 MCP 拉取卡片所需的只读数据，得到一个"原始数据包"（bundle）。
// bundle 的形状与 --from 文件、--demo 数据一致：{ "<tool-name>": <工具返回> }

import { McdMcpClient } from './mcp-client.js';
import type { Bundle } from './types.js';

export const CARD_TOOLS: readonly string[] = ['now-time-info', 'order-list', 'query-my-account', 'query-my-coupons', 'campaign-calendar'];

export interface CollectOptions {
  token: string;
  url?: string;
  /** 采集日志回调。注意：不要在 Actions 日志里打印任何原始返回数据。 */
  log?: (message: string) => void;
}

export async function collectBundle({ token, url, log = () => {} }: CollectOptions): Promise<Bundle> {
  const client = new McdMcpClient({ token, url });
  await client.connect();
  let available: ReadonlySet<string> | null = null;
  try {
    available = new Set(await client.listTools());
  } catch {
    /* tools/list 失败时直接尝试调用 */
  }

  const bundle: Bundle = {};
  for (const name of CARD_TOOLS) {
    if (available && !available.has(name)) {
      log(`  - ${name}: 服务端未提供，跳过`);
      continue;
    }
    try {
      bundle[name] = await client.callTool(name, {});
      log(`  ✓ ${name}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // 401 必须向上抛：鉴权失败不能被当成"某个工具暂时不可用"，否则会静默产出一张空卡
      if (/401/.test(msg)) throw err;
      log(`  ✗ ${name}: ${msg}`);
    }
  }
  return bundle;
}
