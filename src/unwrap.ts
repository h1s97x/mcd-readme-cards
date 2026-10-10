// 把 MCP 工具返回的各种形态统一成 JS 对象。
// 麦当劳 MCP 实测会出现：structuredContent、纯 JSON 文本、
// "Markdown 说明 + ## Original Response + JSON" 的包装、纯 Markdown 文本。
//
// 注意：这里刻意不对结果做进一步收窄。服务端形状会漂移，
// 定型的责任在 normalize.ts（那里才有候选键兜底策略）。

import type { JsonValue, ToolResult, ToolResultContent } from './types.js';

export function unwrapToolResult(result: unknown): unknown {
  const sc = (result as ToolResult | null | undefined)?.structuredContent;
  if (sc && typeof sc === 'object' && Object.keys(sc as object).length > 0) return sc;

  const content: readonly ToolResultContent[] = (result as ToolResult | null | undefined)?.content || [];
  const text = content
    .filter((c): c is ToolResultContent & { text: string } => Boolean(c && c.type === 'text' && c.text))
    .map((c) => c.text)
    .join('\n')
    .trim();
  return parsePayload(text);
}

/**
 * 把一段文本尽量解析成 JSON；解析不出来就原样返回文本。
 * @returns 对象 / 数组 / 字符串 / null
 */
export function parsePayload(input: unknown): unknown {
  if (input == null) return null;
  if (typeof input !== 'string') return input;
  const trimmed = input.trim();
  if (!trimmed) return null;

  const direct = tryJson(trimmed);
  if (direct !== undefined) return direct;

  const idx = trimmed.search(/#+\s*Original Response/i);
  if (idx >= 0) {
    const tail = trimmed.slice(idx);
    const fenced = tail.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fenced?.[1]) {
      const j = tryJson(fenced[1].trim());
      if (j !== undefined) return j;
    }
    const j = extractFirstJson(tail);
    if (j !== undefined) return j;
  }
  return trimmed;
}

function tryJson(s: string): JsonValue | undefined {
  if (!/^[[{]/.test(s)) return undefined;
  try {
    return JSON.parse(s) as JsonValue;
  } catch {
    return undefined;
  }
}

// 从文本中找出第一个括号配平的 JSON 对象/数组
export function extractFirstJson(text: string): JsonValue | undefined {
  for (let start = 0; start < text.length; start++) {
    const open = text[start];
    if (open !== '{' && open !== '[') continue;
    const close = open === '{' ? '}' : ']';
    let depth = 0;
    let inStr = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inStr) {
        if (ch === '\\') i++;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === open) depth++;
      else if (ch === close && --depth === 0) {
        const j = tryJson(text.slice(start, i + 1));
        if (j !== undefined) return j;
        break;
      }
    }
  }
  return undefined;
}
