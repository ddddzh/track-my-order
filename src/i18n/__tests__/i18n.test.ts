import { describe, expect, it } from 'vitest';
import { en } from '../en';
import { zh } from '../zh';
import { fmt, getDict, useI18nStore } from '../index';

function collectKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectKeys(v as Record<string, unknown>, path));
    } else {
      keys.push(path);
    }
  }
  return keys.sort();
}

describe('i18n language packs', () => {
  it('defaults to English (en) and switches cleanly to zh-CN and back', () => {
    expect(useI18nStore.getState().locale).toBe('en');
    expect(getDict().nav.inbox).toBe('Action Inbox');

    useI18nStore.getState().setLocale('zh-CN');
    expect(useI18nStore.getState().locale).toBe('zh-CN');
    expect(getDict().nav.inbox).toBe('待办清单');

    useI18nStore.getState().setLocale('en');
    expect(useI18nStore.getState().locale).toBe('en');
  });

  it('maintains 100% key parity between en and zh-CN dictionaries', () => {
    expect(collectKeys(zh)).toEqual(collectKeys(en));
    expect(zh.guide.steps.length).toBe(en.guide.steps.length);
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
});
