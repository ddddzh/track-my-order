import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  compressImageToDataUrl,
  compressImageToFile,
  findSiblingStyleItems,
  resolveItemImageUrl,
} from '../itemImage';
import {
  restoreGlobalDescriptors,
  saveGlobalDescriptors,
} from './vitestStorageBootstrap';
import { computeRefundSuggestions, summarizePendingRefunds } from '../refundEstimator';
import { createSeedDemoDatabase } from '../demoData';

describe('itemImage reuse across sizes (same SKU or Name+Variant)', () => {
  it('reuses image across different sizes of the same SKU in Nike Example 4', () => {
    const db = createSeedDemoDatabase();
    // Set image only on Nike Tech L Tall (itm_nk_08, SKU IM5729-009)
    const items = db.items.map((it) =>
      it.item_id === 'itm_nk_08'
        ? { ...it, image_url: 'https://example.com/nike-tech-grey.jpg' }
        : it,
    );

    const xlItem = items.find((i) => i.item_id === 'itm_nk_09')!; // XL, same SKU IM5729-009
    const xlTallItem = items.find((i) => i.item_id === 'itm_nk_10')!; // XL Tall, same SKU
    const otherColor = items.find((i) => i.item_id === 'itm_nk_01')!; // Jordan White HQ8683-100

    expect(resolveItemImageUrl(xlItem, items)).toBe('https://example.com/nike-tech-grey.jpg');
    expect(resolveItemImageUrl(xlTallItem, items)).toBe('https://example.com/nike-tech-grey.jpg');
    expect(resolveItemImageUrl(otherColor, items)).toBe('');

    const siblings = findSiblingStyleItems(items.find((i) => i.item_id === 'itm_nk_08')!, items, true);
    expect(siblings.map((s) => s.size)).toEqual(['XL', 'XL Tall']);
  });

  it('reuses image across sizes when SKU is blank (matched by Name + Variant)', () => {
    const db = createSeedDemoDatabase();
    // Set image on Sokito 9.5 (no SKU, no variant)
    const items = db.items.map((it) =>
      it.item_id === 'itm_sc2_01' ? { ...it, image_url: 'drive:file_sokito_123' } : it,
    );

    const size10 = items.find((i) => i.item_id === 'itm_sc2_02')!;
    const size105 = items.find((i) => i.item_id === 'itm_sc2_03')!;
    expect(resolveItemImageUrl(size10, items)).toBe('drive:file_sokito_123');
    expect(resolveItemImageUrl(size105, items)).toBe('drive:file_sokito_123');
  });

  describe('itemImage ObjectURL decoding, white background fill & canvas memory teardown', () => {
    const savedGlobals = saveGlobalDescriptors(['window', 'document', 'Image']);
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;

    afterEach(() => {
      restoreGlobalDescriptors(savedGlobals);
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    });

    it('uses URL.createObjectURL, fills #ffffff background, releases canvas backing memory, and skips GIF/SVG', async () => {
      const revoked: string[] = [];
      URL.createObjectURL = vi.fn(() => 'blob:item_img_1');
      URL.revokeObjectURL = vi.fn((u: string) => {
        revoked.push(u);
      });

      const fillRectCalls: Array<{ fillStyle: string; w: number; h: number }> = [];
      let lastCanvas: { width: number; height: number } | null = null;

      class FakeImage {
        naturalWidth = 800;
        naturalHeight = 600;
        width = 800;
        height = 600;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(val: string) {
          if (val) queueMicrotask(() => this.onload?.());
        }
      }

      Object.defineProperty(globalThis, 'window', { value: {}, configurable: true, writable: true });
      Object.defineProperty(globalThis, 'Image', { value: FakeImage, configurable: true, writable: true });
      Object.defineProperty(globalThis, 'document', {
        value: {
          createElement: () => {
            const ctx = {
              fillStyle: '#000000',
              fillRect: (_x: number, _y: number, w: number, h: number) => {
                fillRectCalls.push({ fillStyle: ctx.fillStyle, w, h });
              },
              drawImage: vi.fn(),
            };
            const canvas = {
              width: 0,
              height: 0,
              getContext: () => ctx,
              toDataURL: () => 'data:image/jpeg;base64,abc',
              toBlob: (cb: (b: Blob | null) => void) =>
                cb(new Blob([new Uint8Array(32)], { type: 'image/webp' })),
            };
            lastCanvas = canvas;
            return canvas;
          },
        },
        configurable: true,
        writable: true,
      });

      const pngFile = new File([new Uint8Array(512)], 'shoe.png', { type: 'image/png' });
      const dataUrl = await compressImageToDataUrl(pngFile, 320, 0.78);
      expect(dataUrl).toBe('data:image/jpeg;base64,abc');
      expect(fillRectCalls[0]?.fillStyle).toBe('#ffffff');
      expect(lastCanvas!.width).toBe(0);
      expect(lastCanvas!.height).toBe(0);
      expect(revoked).toContain('blob:item_img_1');

      const gifFile = new File([new Uint8Array(512)], 'anim.gif', { type: 'image/gif' });
      const skipped = await compressImageToFile(gifFile);
      expect(skipped).toBe(gifFile);
    });
  });
});

describe('refundEstimator for partial returns & honest pending refund totals', () => {
  it('suggests exact equal share when returning 2 of 3 identical-model cleats (Sokito Example 3)', () => {
    const db = createSeedDemoDatabase();
    const sokitoOrder = db.orders.find((o) => o.order_id === 'ord_demo_soccer_sokito')!;
    const sokitoItems = db.items.filter((i) => i.order_id === sokitoOrder.order_id);

    const suggestions = computeRefundSuggestions(sokitoOrder, sokitoItems, [
      { item: sokitoItems[0], bindQty: 1 },
      { item: sokitoItems[1], bindQty: 1 },
    ]);

    expect(suggestions).toHaveLength(1);
    expect(suggestions[0].amount).toBe(469.16);
    expect(suggestions[0].label).toContain('Equal split');

    const zhSuggestions = computeRefundSuggestions(
      sokitoOrder,
      sokitoItems,
      [
        { item: sokitoItems[0], bindQty: 1 },
        { item: sokitoItems[1], bindQty: 1 },
      ],
      'zh-CN',
    );
    expect(zhSuggestions[0].label).toContain('同款均摊');
  });

  it('pro-rates tax/discount accurately when optional unit_price is present on items', () => {
    const db = createSeedDemoDatabase();
    const order = {
      ...db.orders[0],
      total_amount: 110, // $100 subtotal + 10% tax = $110 paid
    };
    const items = [
      { ...db.items[0], item_id: 'a', name: 'Tee', quantity: 1, unit_price: 40 },
      { ...db.items[0], item_id: 'b', name: 'Jacket', quantity: 1, unit_price: 60 },
    ];

    const suggestions = computeRefundSuggestions(order, items, [{ item: items[1], bindQty: 1 }]);
    expect(suggestions[0].amount).toBe(66); // $60 * 1.10 tax = $66.00
    expect(suggestions[1].amount).toBe(60); // raw unit price subtotal

    // $0.00 promo gift item does not disable pro-rating, and bindQty: 0 bindings are ignored
    const itemsWithFreeGift = [
      ...items,
      { ...db.items[0], item_id: 'gift', name: 'Free Sticker', quantity: 1, unit_price: 0 },
    ];
    const withGiftSuggestions = computeRefundSuggestions(order, itemsWithFreeGift, [
      { item: items[0], bindQty: 0 },
      { item: items[1], bindQty: 1 },
    ]);
    expect(withGiftSuggestions[0].amount).toBe(66);
  });

  it('summarizes pending refunds honestly when partial returns have unknown amounts', () => {
    const db = createSeedDemoDatabase();
    const knownRet = db.returns[0]; // $375.32
    const unknownRet = { ...knownRet, return_id: 'ret_partial', refund_amount: null };

    const onlyUnknown = summarizePendingRefunds([unknownRet]);
    expect(onlyUnknown.displayTotal).toBe('Amount TBD');
    expect(onlyUnknown.unknownCount).toBe(1);

    const onlyUnknownZh = summarizePendingRefunds([unknownRet], 'zh-CN');
    expect(onlyUnknownZh.displayTotal).toBe('金额待核对');

    const mixed = summarizePendingRefunds([knownRet, unknownRet]);
    expect(mixed.displayTotal).toBe('$375.32+');
    expect(mixed.knownCount).toBe(1);
    expect(mixed.unknownCount).toBe(1);
  });
});
