import { renderReceipt } from './themes/receipt.js';
import { renderNeofetch } from './themes/neofetch.js';
import { renderNative } from './themes/native.js';
import type { HideKey, Stats, ThemeName, ThemeRenderer } from './types.js';

export const THEMES: Record<ThemeName, ThemeRenderer> = {
  receipt: renderReceipt,
  neofetch: renderNeofetch,
  native: renderNative,
};

/** 可隐藏的模块。这是隐藏键的唯一事实来源——过去它与 parseHide 里的字面量数组重复且互不引用。 */
export const HIDE_KEYS: readonly HideKey[] = ['points', 'coupons', 'campaign', 'graph', 'stack', 'channel', 'maindep'];

const HIDE_KEY_SET: ReadonlySet<string> = new Set<string>(HIDE_KEYS);

// privacy=strict：不展示任何账户数字
export function parseHide(hide = '', privacy = 'normal'): Set<HideKey> {
  const set = new Set<HideKey>(
    String(hide)
      .split(/[,\s]+/)
      .map((x) => x.trim().toLowerCase())
      .filter((x): x is HideKey => HIDE_KEY_SET.has(x))
  );
  if (privacy === 'strict') {
    set.add('points');
    set.add('coupons');
  }
  return set;
}

export interface RenderOptions {
  theme?: ThemeName;
  hide?: ReadonlySet<HideKey>;
}

export function renderCard(stats: Stats, { theme = 'receipt', hide = new Set<HideKey>() }: RenderOptions = {}): string {
  const fn = THEMES[theme];
  if (!fn) throw new Error(`未知主题：${theme}（可选：${Object.keys(THEMES).join(', ')}）`);
  return fn(stats, hide);
}
