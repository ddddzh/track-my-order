import { describe, expect, it } from 'vitest';
import type { AttachmentRecord, OrderRecord } from '../../types/domain';
import {
  ALL_ATTACHMENT_CATEGORIES,
  CANONICAL_ATTACHMENT_TAGS,
  getAttachmentTagLabel,
  getAttachmentTagMeta,
  getDefaultTagForReturnForm,
  getDefaultTagForReturnTransition,
  getDefaultTagForShipmentStatus,
  isImportantAttachmentCategory,
  isReturnQrCategory,
  normalizeAttachmentCategory,
  resolveReturnDropoffCodeTag,
  sortAttachmentsByLifecycle,
} from '../attachmentTags';
import {
  buildAttachmentFileName,
  buildOrderAttachmentsFolderName,
  extractShortOrderId,
} from '../attachmentNaming';
import {
  ATTACHMENT_COMPRESSION_PROFILES,
  computeEffectiveTargetBytes,
  computeTargetDimensions,
  formatFileSize,
  getCompressionProfileConfig,
  shouldSkipAttachmentCompression,
} from '../attachmentCompression';
import {
  parseFullDatabaseRanges,
  serializeAttachmentRow,
  serializeEntityRow,
  serializeItemRow,
  serializeMetaToRows,
  serializeOrderRow,
  serializeReturnRow,
  serializeShipmentRow,
  SHEET_HEADERS,
} from '../google/schema';
import { createSeedDemoDatabase } from '../demoData';
import {
  createMemoryWorkspaceDescriptor,
  persistDeleteAttachment,
  persistReparentAttachmentsToOrder,
  persistUpdateAttachment,
  persistUploadOrderAttachments,
} from '../../services/workspaceService';

function makeOrder(overrides: Partial<OrderRecord>): OrderRecord {
  return {
    order_id: 'ord_m4k9x2_7a9f2c',
    merchant: 'nike.com',
    title: '',
    order_number: 'C01630469625',
    order_date: '2026-11-26',
    total_amount: 100,
    card: '',
    status_override: '',
    return_window_days: 30,
    return_window_anchor: 'delivery',
    return_deadline: '',
    attachments_folder_id: '',
    notes: '',
    created_at: '2026-11-26T18:00:00.000Z',
    updated_at: '2026-11-26T18:00:00.000Z',
    ...overrides,
  };
}

describe('Attachment functional tags & contextual auto-tagging', () => {
  it('marks return QR, return label, carrier receipt, and store receipt as important', () => {
    expect(isImportantAttachmentCategory('return_qr')).toBe(true);
    expect(isImportantAttachmentCategory('qr_code')).toBe(true);
    expect(isImportantAttachmentCategory('return_label')).toBe(true);
    expect(isImportantAttachmentCategory('return_carrier_receipt')).toBe(true);
    expect(isImportantAttachmentCategory('return_store_receipt')).toBe(true);

    expect(isImportantAttachmentCategory('order_screenshot')).toBe(false);
    expect(isImportantAttachmentCategory('shipment_proof')).toBe(false);
    expect(isImportantAttachmentCategory('delivery_proof')).toBe(false);
    expect(isImportantAttachmentCategory('return_delivery_proof')).toBe(false);
    expect(isImportantAttachmentCategory('received_photo')).toBe(false);
    expect(isImportantAttachmentCategory('return_completed')).toBe(false);
    expect(isImportantAttachmentCategory('bank_refund')).toBe(false);

    expect(isReturnQrCategory('return_qr')).toBe(true);
    expect(isReturnQrCategory('qr_code')).toBe(true);
    expect(isReturnQrCategory('return_label')).toBe(false);
  });

  it('normalizes legacy categories cleanly and resolves bilingual labels for all tags', () => {
    expect(normalizeAttachmentCategory('qr_code')).toBe('return_qr');
    expect(normalizeAttachmentCategory('invoice')).toBe('order_screenshot');
    expect(normalizeAttachmentCategory('receipt')).toBe('return_carrier_receipt');
    expect(normalizeAttachmentCategory('photo')).toBe('received_photo');
    expect(normalizeAttachmentCategory('unknown_garbage')).toBe('other');

    for (const cat of ALL_ATTACHMENT_CATEGORIES) {
      expect(getAttachmentTagLabel(cat, 'en').length).toBeGreaterThan(0);
      expect(getAttachmentTagLabel(cat, 'zh-CN').length).toBeGreaterThan(0);
    }
    expect(getAttachmentTagLabel('delivery_proof', 'zh-CN')).toBe('正向送达截图');
    expect(getAttachmentTagLabel('return_delivery_proof', 'zh-CN')).toBe('退货送达截图');
    expect(getAttachmentTagLabel('return_carrier_receipt', 'en')).toBe('Return Drop-off');
    expect(getAttachmentTagLabel('return_carrier_receipt', 'zh-CN')).toBe('退货寄出凭证');
  });

  it('auto-selects exact stage default tags for shipment & return transitions and forms', () => {
    expect(getDefaultTagForShipmentStatus('pending')).toBe('shipment_proof');
    expect(getDefaultTagForShipmentStatus('shipped')).toBe('shipment_proof');
    expect(getDefaultTagForShipmentStatus('delivered')).toBe('delivery_proof');

    expect(resolveReturnDropoffCodeTag({ type: 'image/png', name: 'qr.png' })).toBe('return_qr');
    expect(resolveReturnDropoffCodeTag({ type: 'application/pdf', name: 'label.pdf' })).toBe(
      'return_label',
    );

    expect(getDefaultTagForReturnTransition('requested', { type: 'image/jpeg', name: 'qr.jpg' })).toBe(
      'return_qr',
    );
    expect(
      getDefaultTagForReturnTransition('requested', { type: 'application/pdf', name: 'ups.pdf' }),
    ).toBe('return_label');
    expect(getDefaultTagForReturnTransition('shipped')).toBe('return_carrier_receipt');
    expect(getDefaultTagForReturnTransition('delivered')).toBe('return_delivery_proof');
    expect(getDefaultTagForReturnTransition('return_completed')).toBe('return_completed');
    expect(getDefaultTagForReturnTransition('in_store_completed')).toBe('return_store_receipt');
    expect(getDefaultTagForReturnTransition('refunded')).toBe('bank_refund');

    expect(getDefaultTagForReturnForm('mail', 'pending')).toBe('return_qr');
    expect(getDefaultTagForReturnForm('in_store', 'pending')).toBe('return_qr');
    expect(getDefaultTagForReturnForm('in_store', 'return_completed')).toBe('return_store_receipt');
    expect(getDefaultTagForReturnForm('mail', 'return_completed')).toBe('return_completed');
    expect(getDefaultTagForReturnForm('mail', 'shipped')).toBe('return_carrier_receipt');
    expect(getDefaultTagForReturnForm('mail', 'refunded')).toBe('bank_refund');
  });

  it('sorts attachments in deterministic shopping-to-refund lifecycle order', () => {
    const base: AttachmentRecord = {
      attachment_id: 'att_1',
      order_id: 'ord_1',
      target_type: 'order',
      target_id: 'ord_1',
      category: 'other',
      file_name: 'a.webp',
      mime_type: 'image/webp',
      file_size: 1000,
      drive_file_id: 'd1',
      web_view_link: '',
      uploaded_by: 'u',
      created_at: '2026-12-01T00:00:00.000Z',
      notes: '',
    };
    const sorted = sortAttachmentsByLifecycle([
      { ...base, attachment_id: 'att_refund', category: 'bank_refund' },
      { ...base, attachment_id: 'att_qr', category: 'return_qr' },
      { ...base, attachment_id: 'att_order', category: 'order_screenshot' },
      { ...base, attachment_id: 'att_rcpt', category: 'return_carrier_receipt' },
    ]);
    expect(sorted.map((a) => a.category)).toEqual([
      'order_screenshot',
      'return_qr',
      'return_carrier_receipt',
      'bank_refund',
    ]);
  });
});

describe('Deterministic Google Drive folder & file naming', () => {
  it('produces chronological, collision-proof folder names preserving leading zeros, email aliases, and CJK', () => {
    expect(
      buildOrderAttachmentsFolderName(
        makeOrder({
          order_id: 'ord_m4k9x2_7a9f2c',
          merchant: 'Nike.com',
          order_number: 'C01630469625',
          order_date: '2026-11-26',
        }),
      ),
    ).toBe('2026-11-26_nike.com_C01630469625__7a9f2c');

    expect(
      buildOrderAttachmentsFolderName(
        makeOrder({
          order_id: 'ord_m4ka01_3b8e1k',
          merchant: 'Marine Layer',
          order_number: 'S-3663501',
          order_date: '2026-11-27',
        }),
      ),
    ).toBe('2026-11-27_marine-layer_S-3663501__3b8e1k');

    // Leading zeros preserved verbatim
    expect(
      buildOrderAttachmentsFolderName(
        makeOrder({
          order_id: 'ord_m1x2y3_9c2d4m',
          merchant: 'soccer.com',
          order_number: '0438256363',
          order_date: '2026-08-07',
        }),
      ),
    ).toBe('2026-08-07_soccer.com_0438256363__9c2d4m');

    // Email alias order number stays searchable & readable
    expect(
      buildOrderAttachmentsFolderName(
        makeOrder({
          order_id: 'ord_m3p4q5_5f1a8p',
          merchant: 'soccer.com',
          order_number: 'zding233+soccer-a@gmail.com',
          order_date: '2026-11-15',
        }),
      ),
    ).toBe('2026-11-15_soccer.com_zding233+soccer-a@gmail.com__5f1a8p');

    // Chinese merchant preserved (never wiped to underscores), missing order number cleanly omitted
    expect(
      buildOrderAttachmentsFolderName(
        makeOrder({
          order_id: 'ord_m5z1a2_8k4p2n',
          merchant: '山姆会员店',
          order_number: '',
          order_date: '2026-12-12',
        }),
      ),
    ).toBe('2026-12-12_山姆会员店__8k4p2n');
  });

  it('never truncates the immutable shortOrderId anchor and prevents collisions on identical metadata', () => {
    const longMerchant = 'Very-Long-International-Merchant-Name-Exceeded-Limit.example.com';
    const longOrderNum = 'ORDER-NUMBER-000111222333444555666777888999';
    const folderA = buildOrderAttachmentsFolderName(
      makeOrder({
        order_id: 'ord_m50000_aaaaaa',
        merchant: longMerchant,
        order_number: longOrderNum,
        order_date: '',
        created_at: '',
      }),
    );
    const folderB = buildOrderAttachmentsFolderName(
      makeOrder({
        order_id: 'ord_m50000_bbbbbb',
        merchant: longMerchant,
        order_number: longOrderNum,
        order_date: '',
        created_at: '',
      }),
    );

    expect(folderA.startsWith('0000-00-00_')).toBe(true);
    expect(folderA.endsWith('__aaaaaa')).toBe(true);
    expect(folderB.endsWith('__bbbbbb')).toBe(true);
    expect(folderA).not.toBe(folderB);
    expect(extractShortOrderId('ord_m50000_aaaaaa')).toBe('aaaaaa');
  });

  it('normalizes canonical entity merchant override and produces lifecycle-ordered file names', () => {
    const folder = buildOrderAttachmentsFolderName(
      makeOrder({ order_id: 'ord_m1_123456', merchant: 'OLD NIKE', order_number: 'N1' }),
      'Nike Official',
    );
    expect(folder).toBe('2026-11-26_nike-official_N1__123456');

    const qrFile = buildAttachmentFileName({
      category: 'return_qr',
      targetType: 'return',
      targetSeq: 1,
      attachmentId: 'att_m4k9_a1b2c3',
      dateStr: '2026-12-03',
      mimeType: 'image/webp',
    });
    const receiptFile = buildAttachmentFileName({
      category: 'return_carrier_receipt',
      targetType: 'return',
      targetSeq: 1,
      attachmentId: 'att_m4ka_d4e5f6',
      dateStr: '2026-12-04',
      mimeType: 'image/jpeg',
    });
    const labelPdf = buildAttachmentFileName({
      category: 'return_label',
      targetType: 'return',
      targetSeq: 2,
      attachmentId: 'att_m4kb_998877',
      dateStr: '2026-12-04',
      mimeType: 'application/pdf',
      originalFileName: 'ups-label.pdf',
    });
    const deliveryFile = buildAttachmentFileName({
      category: 'delivery_proof',
      targetType: 'shipment',
      targetSeq: 2,
      attachmentId: 'att_m4kc_112233',
      dateStr: '2026-12-01',
      mimeType: 'image/webp',
    });

    expect(qrFile).toBe('05_return-qr_R1_20261203_a1b2c3.webp');
    expect(receiptFile).toBe('06_return-dropoff_R1_20261204_d4e5f6.jpg');
    expect(labelPdf).toBe('05_return-label_R2_20261204_998877.pdf');
    expect(deliveryFile).toBe('03_delivery-proof_P2_20261201_112233.webp');
    expect(deliveryFile < qrFile && qrFile < receiptFile).toBe(true);
  });
});

describe('Full-color scenario-aware compression dimension & skip math', () => {
  it('protects tall scrolling order screenshots from horizontal collapse', () => {
    const screenshotCfg = getCompressionProfileConfig('order_screenshot');
    const tall = computeTargetDimensions(1179, 4800, screenshotCfg);
    // Width remains readable (~798px, NOT ~295px as naive maxDim=1200 would cause)
    expect(tall.width).toBeGreaterThanOrEqual(750);
    expect(tall.height).toBeLessThanOrEqual(screenshotCfg.maxLongSide);
    expect(tall.width * tall.height).toBeLessThanOrEqual(screenshotCfg.maxPixels * 1.02);

    const budget = computeEffectiveTargetBytes(tall.width, tall.height, screenshotCfg);
    expect(budget).toBeGreaterThan(screenshotCfg.targetMaxBytes);
    expect(budget).toBeLessThanOrEqual(screenshotCfg.tallAspectMaxBytes!);
  });

  it('never upscales small images and preserves higher sharpness floor on QR codes & receipts', () => {
    const qrCfg = ATTACHMENT_COMPRESSION_PROFILES.code_crisp;
    const smallQr = computeTargetDimensions(420, 420, qrCfg);
    expect(smallQr).toEqual({ width: 420, height: 420, scale: 1 });
    expect(qrCfg.webpQualitySteps[qrCfg.webpQualitySteps.length - 1]).toBeGreaterThanOrEqual(0.65);

    const receiptCfg = getCompressionProfileConfig('return_carrier_receipt');
    const receiptDim = computeTargetDimensions(3024, 4032, receiptCfg);
    expect(receiptDim.width).toBeLessThanOrEqual(receiptCfg.maxShortSide);
    expect(receiptDim.height).toBeLessThanOrEqual(receiptCfg.maxLongSide);
    expect(receiptDim.width).toBeGreaterThanOrEqual(950);
  });

  it('skips Canvas compression for PDFs, SVGs, and GIFs while compressing raster images', () => {
    expect(shouldSkipAttachmentCompression({ type: 'application/pdf', name: 'label.pdf' })).toBe(true);
    expect(shouldSkipAttachmentCompression({ type: '', name: 'return-label.PDF' })).toBe(true);
    expect(shouldSkipAttachmentCompression({ type: 'image/svg+xml', name: 'icon.svg' })).toBe(true);
    expect(shouldSkipAttachmentCompression({ type: 'image/gif', name: 'anim.gif' })).toBe(true);
    expect(shouldSkipAttachmentCompression({ type: 'image/png', name: 'screen.png' })).toBe(false);
    expect(shouldSkipAttachmentCompression({ type: 'image/jpeg', name: 'receipt.jpg' })).toBe(false);

    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(72_000)).toBe('70 KB');
    expect(formatFileSize(2_621_440)).toBe('2.50 MB');
  });
});

describe('Schema round-trip & memory workspaceService attachment CRUD', () => {
  it('round-trips every canonical and legacy AttachmentCategory through Google Sheets parser', () => {
    const seed = createSeedDemoDatabase();
    const order = seed.orders[0];
    const allAtts: AttachmentRecord[] = ALL_ATTACHMENT_CATEGORIES.map((category, idx) => ({
      attachment_id: `att_rt_${idx}`,
      order_id: order.order_id,
      target_type: getAttachmentTagMeta(category).defaultTargetType,
      target_id: order.order_id,
      category,
      file_name: `file_${idx}.webp`,
      mime_type: 'image/webp',
      file_size: 42000 + idx,
      drive_file_id: `drv_${idx}`,
      web_view_link: '',
      uploaded_by: 'test@example.com',
      created_at: '2026-12-12T00:00:00.000Z',
      notes: `note_${idx}`,
    }));

    const { snapshot } = parseFullDatabaseRanges({
      _Meta: serializeMetaToRows(seed.meta),
      Orders: [[...SHEET_HEADERS.Orders], ...seed.orders.map(serializeOrderRow)],
      Items: [[...SHEET_HEADERS.Items], ...seed.items.map(serializeItemRow)],
      Shipments: [[...SHEET_HEADERS.Shipments], ...seed.shipments.map(serializeShipmentRow)],
      Returns: [[...SHEET_HEADERS.Returns], ...seed.returns.map(serializeReturnRow)],
      Attachments: [[...SHEET_HEADERS.Attachments], ...allAtts.map(serializeAttachmentRow)],
      Entities: [[...SHEET_HEADERS.Entities], ...seed.entities.map(serializeEntityRow)],
    });

    expect(snapshot.attachments).toHaveLength(ALL_ATTACHMENT_CATEGORIES.length);
    expect(snapshot.attachments.map((a) => a.category)).toEqual([...ALL_ATTACHMENT_CATEGORIES]);
    expect(CANONICAL_ATTACHMENT_TAGS).toHaveLength(12);
  });

  it('uploads, retags (updating deterministic filename), reparents, and deletes attachments in memory mode', async () => {
    const ws = createMemoryWorkspaceDescriptor();
    const seed = createSeedDemoDatabase();
    const order = seed.orders.find((o) => o.order_id === 'ord_demo_soccer_return')!;
    const ret = seed.returns[0];

    const fakeFile = {
      name: 'IMG_4829.PNG',
      type: 'image/png',
      size: 65432,
    } as unknown as File;

    const uploadedRes = await persistUploadOrderAttachments(
      ws,
      seed.meta,
      order,
      [
        {
          file: fakeFile,
          targetType: 'return',
          targetId: ret.return_id,
          category: 'return_qr',
          dateStr: '2026-12-12',
          notes: 'UPS Drop-off QR',
        },
      ],
      { uploadedBy: 'tester@local', snapshot: seed },
    );

    expect(uploadedRes.failed).toEqual([]);
    expect(uploadedRes.uploaded).toHaveLength(1);
    const created = uploadedRes.uploaded[0];
    expect(created.category).toBe('return_qr');
    expect(created.target_type).toBe('return');
    expect(created.target_id).toBe(ret.return_id);
    expect(created.file_name).toMatch(/^05_return-qr_R1_20261212_[a-z0-9]+\.png$/);

    // Updating tag deterministically updates filename prefix too
    const updated = await persistUpdateAttachment(
      ws,
      created,
      { category: 'return_carrier_receipt', notes: 'UPS Receipt #412' },
      seed,
    );
    expect(updated.category).toBe('return_carrier_receipt');
    expect(updated.notes).toBe('UPS Receipt #412');
    expect(updated.file_name).toMatch(/^06_return-dropoff_R1_\d{8}_[a-z0-9]+\.png$/);

    // Re-parenting preserves attachment under parent order when return is deleted
    const reparented = await persistReparentAttachmentsToOrder(ws, [updated]);
    expect(reparented[0].target_type).toBe('order');
    expect(reparented[0].target_id).toBe(order.order_id);

    // Deleting completes cleanly
    const deleted = await persistDeleteAttachment(ws, reparented[0]);
    expect(deleted.trashedInDrive).toBe(false);
  });
});
