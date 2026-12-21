import { afterEach, describe, expect, it } from 'vitest';
import { en } from '../en';
import { zh } from '../zh';
import { fmt, getDict, useI18nStore } from '../index';

function flattenLeaves(node: unknown, prefix = '', out = new Map<string, string>()): Map<string, string> {
  if (typeof node === 'string') {
    out.set(prefix, node);
    return out;
  }
  if (Array.isArray(node)) {
    node.forEach((item, idx) => flattenLeaves(item, `${prefix}[${idx}]`, out));
    return out;
  }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      flattenLeaves(v, prefix ? `${prefix}.${k}` : k, out);
    }
  }
  return out;
}

function extractPlaceholderTokens(str: string): string[] {
  const tokens = new Set<string>();
  const re = /\{([a-zA-Z0-9_]+)(?:\|[^{}]*)?\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(str)) !== null) {
    tokens.add(match[1]);
  }
  return Array.from(tokens).sort();
}

describe('i18n language packs', () => {
  afterEach(() => {
    if (useI18nStore.getState().locale !== 'en') {
      useI18nStore.getState().setLocale('en');
    }
  });
  it('defaults to English (en) and switches cleanly to zh-CN and back', () => {
    expect(useI18nStore.getState().locale).toBe('en');
    expect(getDict().nav.inbox).toBe('Action Inbox');

    useI18nStore.getState().setLocale('zh-CN');
    expect(useI18nStore.getState().locale).toBe('zh-CN');
    expect(getDict().nav.inbox).toBe('待办清单');

    useI18nStore.getState().setLocale('en');
    expect(useI18nStore.getState().locale).toBe('en');
  });

  it('maintains 100% key and {placeholder} token parity between en and zh-CN dictionaries', () => {
    const enLeaves = flattenLeaves(en);
    const zhLeaves = flattenLeaves(zh);

    expect(Array.from(zhLeaves.keys()).sort()).toEqual(Array.from(enLeaves.keys()).sort());

    const tokenMismatches: string[] = [];
    for (const [key, enVal] of enLeaves.entries()) {
      const zhVal = zhLeaves.get(key) ?? '';
      const enTokens = extractPlaceholderTokens(enVal);
      const zhTokens = extractPlaceholderTokens(zhVal);
      if (enTokens.join(',') !== zhTokens.join(',')) {
        tokenMismatches.push(`${key}: en={${enTokens.join(', ')}} vs zh={${zhTokens.join(', ')}}`);
      }
    }
    expect(tokenMismatches).toEqual([]);
  });

  it('interpolates placeholders and singular/plural forms cleanly with fmt()', () => {
    expect(fmt('{count} item(s) · {amount}', { count: 3, amount: '$42.00' })).toBe(
      '3 item(s) · $42.00',
    );
    expect(fmt(en.inbox.itemsCount, { count: 1 })).toBe('1 item');
    expect(fmt(en.inbox.itemsCount, { count: 2 })).toBe('2 items');
    expect(fmt(en.inbox.itemsCount, { count: 0 })).toBe('0 items');
    expect(fmt(en.orders.shipmentsSuffix, { count: 1 })).toBe(' · 1 parcel');
    expect(fmt(en.orders.shipmentsSuffix, { count: 3 })).toBe(' · 3 parcels');
  });

  it('includes locked Groups 1–5 bilingual copy and enforces Keep (never Kept) for unit chips', () => {
    // Group 1: Orders 5 sections & Inbox 6 sections
    expect(en.orders.sections.deliveries).toBe('Deliveries');
    expect(zh.orders.sections.deliveries).toBe('配送中');
    expect(en.orders.sections.keep_or_return).toBe('Keep or Return');
    expect(zh.orders.sections.keep_or_return).toBe('决定留退');
    expect(en.inbox.sections.expiring_soon).toBe('Expiring Soon');
    expect(zh.inbox.sections.expiring_soon).toBe('即将截止');
    expect(fmt(en.orders.archive.viewArchivedLink, { count: 1 })).toBe('View 1 archived order ›');
    expect(fmt(en.orders.archive.viewArchivedLink, { count: 4 })).toBe('View 4 archived orders ›');

    // Group 2 & 3: Stepper, Completed outcome, Unit chips (Keep, NEVER Kept)
    expect(en.status.unitChip.keep).toBe('Keep');
    expect(en.status.completedOutcome.keep_all).toBe('Keep All');
    expect(zh.status.completedOutcome.keep_all).toBe('全部留用');
    expect(en.status.stepper.pending_return).toBe('Pending Return');
    expect(zh.status.stepper.pending_return).toBe('待到店退');
    expect(en.status.stepper.pending_refund).toBe('Pending Refund');
    expect(zh.status.stepper.pending_refund).toBe('待退款');

    // Entities manager & structured merchant/card config
    expect(en.entities.merchantPolicy.sectionLabel).toBe('Default Return Window');
    expect(zh.entities.merchantPolicy.sectionLabel).toBe('默认退货窗口计算');
    expect(en.entities.cardConfig.lastDigitsLabel).toBe('Last digits (up to 5)');
    expect(zh.entities.cardConfig.lastDigitsLabel).toBe('卡号末位（最多 5 位数字）');
    expect(fmt(en.entities.combobox.createOption, { name: 'Patagonia' })).toBe('+ Create "Patagonia"');
    expect(fmt(zh.entities.combobox.createOption, { name: 'Patagonia' })).toBe('+ 新建「Patagonia」');
  });

  it('contains zero occurrences of "Kept" / "kept" in any English string value (Group 3 lock)', () => {
    const violations: string[] = [];
    const scan = (node: unknown, path: string) => {
      if (typeof node === 'string') {
        if (/\bkept\b/i.test(node)) {
          violations.push(`${path}: ${node}`);
        }
      } else if (Array.isArray(node)) {
        node.forEach((item, idx) => scan(item, `${path}[${idx}]`));
      } else if (node && typeof node === 'object') {
        for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
          scan(v, path ? `${path}.${k}` : k);
        }
      }
    };
    scan(en, 'en');
    expect(violations).toEqual([]);
  });
});
