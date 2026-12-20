import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  restoreGlobalDescriptors,
  saveGlobalDescriptors,
} from './vitestStorageBootstrap';
import { resetAppStoreForTests } from './testCleanupHelpers';
import type {
  AttachmentRecord,
  DatabaseSnapshot,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
  WorkspaceDescriptor,
} from '../../types/domain';
import {
  ATTACHMENT_COMPRESSION_PROFILES,
  compressAttachmentFile,
  computeTargetDimensions,
  getCompressionProfileConfig,
} from '../attachmentCompression';
import {
  __attachmentPreviewTesting,
  clearAllAttachmentPreviewCaches,
  clearNegativeAttachmentPreviewCache,
  getExternalAttachmentOpenUrl,
  getLocalAttachmentPreviewUrl,
  makeAttachmentPreviewKey,
  releaseAttachmentPreviewKey,
  resolveInlineImagePreviewUrl,
  retainAttachmentPreviewKey,
  sanitizeExternalHttpUrl,
  setLocalAttachmentPreviewUrl,
} from '../attachmentPreview';
import { createSeedDemoDatabase } from '../demoData';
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
import {
  clearWorkspaceFolderCaches,
  createMemoryWorkspaceDescriptor,
  persistDeleteOrderCascade,
  persistMergeEntities,
  persistReparentAttachmentsToOrder,
  persistUpdateEntity,
  persistUploadOrderAttachments,
} from '../../services/workspaceService';
import {
  computeRetaggedDrafts,
  filterIncomingAttachmentFiles,
  MAX_IMAGE_INPUT_BYTES,
  MAX_PDF_INPUT_BYTES,
  resolveSmartAttachmentTarget,
  shouldIgnoreClipboardImagePaste,
  type StagedAttachmentDraft,
} from '../../components/attachments/useStagedAttachments';
import { AttachmentLightbox } from '../../components/attachments/AttachmentLightbox';
import { AttachmentListSection } from '../../components/attachments/AttachmentListSection';
import { registerOpenModal, unregisterOpenModal } from '../../components/ui/SheetModal';
import { useAppStore } from '../../store/useAppStore';

const authMocks = vi.hoisted(() => ({
  getValidAccessToken: vi.fn(async () => 'mock-access-token'),
  invalidateCachedToken: vi.fn(),
}));

vi.mock('../google/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../google/auth')>();
  return {
    ...actual,
    getValidAccessToken: authMocks.getValidAccessToken,
    invalidateCachedToken: authMocks.invalidateCachedToken,
  };
});

function makeFakeFile(name: string, type: string, size: number): File {
  const blob = new Blob([new Uint8Array(Math.min(size, 64))], { type });
  Object.defineProperty(blob, 'name', { value: name });
  Object.defineProperty(blob, 'size', { value: size });
  Object.defineProperty(blob, 'lastModified', { value: 1700000000000 });
  return blob as unknown as File;
}

function makeGoogleWorkspace(overrides: Partial<WorkspaceDescriptor> = {}): WorkspaceDescriptor {
  return {
    id: 'sheet_test_att',
    name: 'Test Tracker',
    mode: 'google',
    rootFolderId: 'fld_root_1',
    attachmentsFolderId: 'fld_att_root_1',
    canEdit: true,
    lastOpenedAt: '2026-12-14T00:00:00.000Z',
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('AUD-01: Strict attachment file filtering & size ceilings', () => {
  it('rejects arbitrary files even when allowPdf is true, enforces size caps, and accepts valid images/PDFs', () => {
    const files = [
      makeFakeFile('photo.jpg', 'image/jpeg', 500_000),
      makeFakeFile('label.pdf', 'application/pdf', 200_000),
      makeFakeFile('archive.zip', 'application/zip', 120_000),
      makeFakeFile('video.mp4', 'video/mp4', 800_000),
      makeFakeFile('script.exe', 'application/octet-stream', 64_000),
      makeFakeFile('empty.png', 'image/png', 0),
      makeFakeFile('huge.png', 'image/png', MAX_IMAGE_INPUT_BYTES + 1),
      makeFakeFile('huge.pdf', 'application/pdf', MAX_PDF_INPUT_BYTES + 1),
    ];

    const withPdf = filterIncomingAttachmentFiles(files, { allowPdf: true });
    expect(withPdf.accepted.map((f) => f.name)).toEqual(['photo.jpg', 'label.pdf']);
    expect(withPdf.rejectedUnsupportedCount).toBe(4); // zip, mp4, exe, empty
    expect(withPdf.rejectedTooLargeCount).toBe(2); // huge.png, huge.pdf

    const withoutPdf = filterIncomingAttachmentFiles(files, { allowPdf: false });
    expect(withoutPdf.accepted.map((f) => f.name)).toEqual(['photo.jpg']);
    expect(withoutPdf.rejectedUnsupportedCount).toBe(6); // zip, mp4, exe, empty, label.pdf, huge.pdf
    expect(withoutPdf.rejectedTooLargeCount).toBe(1); // huge.png
  });
});

describe('AUD-02: Shared-Sheet web_view_link XSS sanitization', () => {
  it('blocks javascript:, data:, and malformed URLs while preserving safe https links and fallbacks', () => {
    expect(sanitizeExternalHttpUrl('javascript:alert(document.cookie)')).toBe('');
    expect(sanitizeExternalHttpUrl('JAVASCRIPT:alert(1)')).toBe('');
    expect(sanitizeExternalHttpUrl('data:text/html,<script>alert(1)</script>')).toBe('');
    expect(sanitizeExternalHttpUrl('not a url')).toBe('');
    expect(sanitizeExternalHttpUrl('https://drive.google.com/file/d/abc/view')).toBe(
      'https://drive.google.com/file/d/abc/view',
    );

    expect(
      getExternalAttachmentOpenUrl('drv_123', 'javascript:alert(1)', 'google'),
    ).toBe('https://drive.google.com/file/d/drv_123/preview');

    const seed = createSeedDemoDatabase();
    const order = seed.orders[0];
    const maliciousAtt: AttachmentRecord = {
      attachment_id: 'att_xss',
      order_id: order.order_id,
      target_type: 'order',
      target_id: order.order_id,
      category: 'order_screenshot',
      file_name: '01_order-screenshot_20261212_xss1.webp',
      mime_type: 'image/webp',
      file_size: 1024,
      drive_file_id: 'drv_safe',
      web_view_link: 'javascript:fetch("https://evil.test")',
      uploaded_by: 'mallory@example.com',
      created_at: '2026-12-12T00:00:00.000Z',
      notes: '',
    };

    const { snapshot } = parseFullDatabaseRanges({
      _Meta: serializeMetaToRows(seed.meta),
      Orders: [[...SHEET_HEADERS.Orders], ...seed.orders.map(serializeOrderRow)],
      Items: [[...SHEET_HEADERS.Items], ...seed.items.map(serializeItemRow)],
      Shipments: [[...SHEET_HEADERS.Shipments], ...seed.shipments.map(serializeShipmentRow)],
      Returns: [[...SHEET_HEADERS.Returns], ...seed.returns.map(serializeReturnRow)],
      Attachments: [[...SHEET_HEADERS.Attachments], serializeAttachmentRow(maliciousAtt)],
      Entities: [[...SHEET_HEADERS.Entities], ...seed.entities.map(serializeEntityRow)],
    });

    expect(snapshot.attachments[0].web_view_link).toBe('');
  });
});

describe('AUD-07: Clipboard paste guard for editable text inputs', () => {
  it('ignores rich-text clipboard pastes into focused inputs while allowing pure screenshot pastes', () => {
    const inputTarget = { tagName: 'INPUT' } as unknown as EventTarget;
    const textareaTarget = { tagName: 'TEXTAREA' } as unknown as EventTarget;
    const contentEditableTarget = {
      tagName: 'DIV',
      isContentEditable: true,
    } as unknown as EventTarget;
    const divTarget = { tagName: 'DIV', isContentEditable: false } as unknown as EventTarget;

    const richCellClipboard = {
      types: ['text/plain', 'text/html', 'Files'],
      getData: (mime: string) => (mime === 'text/plain' ? '1Z999AA10123456784' : ''),
    };
    const pureScreenshotClipboard = {
      types: ['Files'],
      getData: () => '',
    };

    expect(
      shouldIgnoreClipboardImagePaste({ target: inputTarget, clipboardData: richCellClipboard }),
    ).toBe(true);
    expect(
      shouldIgnoreClipboardImagePaste({ target: textareaTarget, clipboardData: richCellClipboard }),
    ).toBe(true);
    expect(
      shouldIgnoreClipboardImagePaste({
        target: contentEditableTarget,
        clipboardData: richCellClipboard,
      }),
    ).toBe(true);

    // Pure screenshot paste into input OR outside input should still attach
    expect(
      shouldIgnoreClipboardImagePaste({
        target: inputTarget,
        clipboardData: pureScreenshotClipboard,
      }),
    ).toBe(false);
    expect(
      shouldIgnoreClipboardImagePaste({ target: divTarget, clipboardData: richCellClipboard }),
    ).toBe(false);
  });
});

describe('AUD-09 & AUD-12: Smart target resolution and SSR UI guards', () => {
  it('resolves the active return/shipment even when an order has multiple returns/shipments', () => {
    const shipments = [
      { shipment_id: 'shp_1', status: 'delivered' },
      { shipment_id: 'shp_2', status: 'shipped' },
    ] as ShipmentRecord[];
    const returns = [
      { return_id: 'ret_1', status: 'refunded' },
      { return_id: 'ret_2', status: 'requested' },
    ] as ReturnRecord[];

    expect(
      resolveSmartAttachmentTarget('return_qr', 'order', 'ord_1', 'ord_1', shipments, returns, {
        force: true,
      }),
    ).toEqual({ targetType: 'return', targetId: 'ret_2' });

    expect(
      resolveSmartAttachmentTarget('shipment_proof', 'order', 'ord_1', 'ord_1', shipments, returns, {
        force: true,
      }),
    ).toEqual({ targetType: 'shipment', targetId: 'shp_2' });

    expect(
      resolveSmartAttachmentTarget('order_screenshot', 'return', 'ret_2', 'ord_1', shipments, returns),
    ).toEqual({ targetType: 'order', targetId: 'ord_1' });
  });

  it('does not render QR scanner banner for PDF attachments tagged return_qr, and renders item scope badges', () => {
    const pdfQrAtt: AttachmentRecord = {
      attachment_id: 'att_pdf_qr',
      order_id: 'ord_1',
      target_type: 'return',
      target_id: 'ret_1',
      category: 'return_qr',
      file_name: '05_return-qr_R1_20261212_abcd.pdf',
      mime_type: 'application/pdf',
      file_size: 45_000,
      drive_file_id: 'mem_att_pdf_qr',
      web_view_link: '',
      uploaded_by: 'test@local',
      created_at: '2026-12-12T00:00:00.000Z',
      notes: '',
    };

    const pdfHtml = renderToStaticMarkup(
      createElement(AttachmentLightbox, {
        attachment: pdfQrAtt,
        onClose: () => {},
        canEdit: true,
        workspaceMode: 'memory',
      }),
    );
    expect(pdfHtml).not.toContain('quiet-zone');

    const imgQrAtt: AttachmentRecord = {
      ...pdfQrAtt,
      attachment_id: 'att_img_qr',
      file_name: '05_return-qr_R1_20261212_efgh.webp',
      mime_type: 'image/webp',
    };
    const imgHtml = renderToStaticMarkup(
      createElement(AttachmentLightbox, {
        attachment: imgQrAtt,
        onClose: () => {},
        canEdit: true,
        workspaceMode: 'memory',
      }),
    );
    expect(imgHtml).toContain('quiet-zone');

    const itemAtt: AttachmentRecord = {
      ...imgQrAtt,
      attachment_id: 'att_item_1',
      target_type: 'item',
      target_id: 'itm_1',
      category: 'received_photo',
    };
    const listHtml = renderToStaticMarkup(
      createElement(AttachmentListSection, {
        title: 'Attachments (1)',
        emptyText: 'Empty',
        attachments: [itemAtt],
        workspaceMode: 'memory',
        canEdit: true,
        items: [
          {
            item_id: 'itm_1',
            order_id: 'ord_1',
            name: 'Pegasus 41',
            category: '',
            variant: '',
            sku: '',
            size: '10',
            quantity: 1,
            unit_price: 130,
            image_url: '',
            shipment_id: '',
            return_id: '',
            decision: 'keep',
            notes: '',
            updated_at: '2026-12-12T00:00:00.000Z',
          },
        ],
        onPreview: () => {},
      }),
    );
    expect(listHtml).toContain('Item · Pegasus 41');
  });
});

describe('AUD-06 & AUD-10: Preview ObjectURL lifecycle, LRU eviction, 401 retry & 403 negative cache', () => {
  const originalFetch = globalThis.fetch;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    clearAllAttachmentPreviewCaches();
    authMocks.getValidAccessToken.mockClear();
    authMocks.invalidateCachedToken.mockClear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    clearAllAttachmentPreviewCaches();
  });

  it('revokes overwritten local preview URLs and clears all URLs on sign-out/close', () => {
    const revoked: string[] = [];
    URL.revokeObjectURL = vi.fn((url: string) => {
      revoked.push(url);
    });

    setLocalAttachmentPreviewUrl('drv_1', 'blob:first');
    setLocalAttachmentPreviewUrl('drv_1', 'blob:second');
    expect(revoked).toEqual(['blob:first']);
    expect(getLocalAttachmentPreviewUrl('drv_1')).toBe('blob:second');

    clearAllAttachmentPreviewCaches();
    expect(revoked).toEqual(['blob:first', 'blob:second']);
    expect(getLocalAttachmentPreviewUrl('drv_1')).toBeNull();
  });

  it('retries 401 once, negatively caches 403/404 collaborator errors, and enforces LRU cache bound', async () => {
    let urlCounter = 0;
    const revoked: string[] = [];
    URL.createObjectURL = vi.fn(() => `blob:drive_${++urlCounter}`);
    URL.revokeObjectURL = vi.fn((url: string) => {
      revoked.push(url);
    });

    let authAttempts = 0;
    let forbiddenCalls = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('file_401')) {
        authAttempts += 1;
        if (authAttempts === 1) return new Response('Unauthorized', { status: 401 });
        return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
      }
      if (url.includes('file_403')) {
        forbiddenCalls += 1;
        return new Response('Forbidden', { status: 403 });
      }
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    }) as typeof fetch;

    // 401 retry succeeds on second attempt
    const retried = await resolveInlineImagePreviewUrl('file_401', { workspaceMode: 'google' });
    expect(retried).toBe('blob:drive_1');
    expect(authMocks.invalidateCachedToken).toHaveBeenCalledTimes(1);

    // 403 negative cache prevents repeated network calls
    const first403 = await resolveInlineImagePreviewUrl('file_403', {
      workspaceMode: 'google',
      size: 'thumb',
    });
    const second403 = await resolveInlineImagePreviewUrl('file_403', {
      workspaceMode: 'google',
      size: 'full',
    });
    expect(first403).toBe('https://drive.google.com/thumbnail?id=file_403&sz=w360');
    expect(second403).toBe('https://drive.google.com/thumbnail?id=file_403&sz=w1600');
    expect(forbiddenCalls).toBe(1);
    expect(__attachmentPreviewTesting.isNegativelyCached('file_403')).toBe(true);

    // Bounded LRU eviction revokes oldest unmounted blob URLs beyond cap while protecting mounted retained keys
    const pinnedKey = makeAttachmentPreviewKey('file_pinned_qr');
    retainAttachmentPreviewKey(pinnedKey);
    const pinnedUrl = await resolveInlineImagePreviewUrl('file_pinned_qr', { workspaceMode: 'google' });
    expect(pinnedUrl).toBeTruthy();

    const cap = __attachmentPreviewTesting.MAX_DRIVE_BLOB_CACHE_ENTRIES;
    for (let i = 0; i < cap + 5; i += 1) {
      await resolveInlineImagePreviewUrl(`file_cap_${i}`, { workspaceMode: 'google' });
    }
    expect(__attachmentPreviewTesting.getDriveBlobCacheSize()).toBe(cap);
    expect(revoked).not.toContain(pinnedUrl);
    releaseAttachmentPreviewKey(pinnedKey);
    expect(revoked.length).toBeGreaterThanOrEqual(5);
  });
});

describe('AUD-11: Tuned compression profiles & mocked Canvas execution/teardown', () => {
  const savedDomGlobals = saveGlobalDescriptors(['window', 'document', 'Image']);
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  afterEach(() => {
    restoreGlobalDescriptors(savedDomGlobals);
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it('keeps tall images tagged other legible (screenshot profile) and improves code_crisp full-page label DPI', () => {
    const otherCfg = getCompressionProfileConfig('other');
    expect(otherCfg.profile).toBe('screenshot');
    const tallOther = computeTargetDimensions(1179, 3600, otherCfg);
    expect(tallOther.width).toBeGreaterThanOrEqual(800);

    const codeCfg = ATTACHMENT_COMPRESSION_PROFILES.code_crisp;
    expect(codeCfg.maxShortSide).toBeGreaterThanOrEqual(1200);
    const fullPageLabel = computeTargetDimensions(3024, 4032, codeCfg);
    expect(fullPageLabel.width).toBeGreaterThanOrEqual(1150);

    const photoCfg = ATTACHMENT_COMPRESSION_PROFILES.photo;
    expect(photoCfg.maxShortSide).toBeLessThan(photoCfg.maxLongSide);
  });

  it('falls back to JPEG when WebP returns PNG, runs quality steps, and clears img.src + canvas memory', async () => {
    const createdImages: Array<{ src: string; onload: (() => void) | null; onerror: (() => void) | null }> = [];
    const createdCanvases: Array<{ width: number; height: number }> = [];
    const revokedUrls: string[] = [];
    const toBlobCalls: Array<{ mime: string; quality: number }> = [];

    class MockImage {
      naturalWidth = 2000;
      naturalHeight = 1500;
      width = 2000;
      height = 1500;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = '';
      get src() {
        return this._src;
      }
      set src(val: string) {
        this._src = val;
        if (val) {
          queueMicrotask(() => this.onload?.());
        }
      }
      constructor() {
        createdImages.push(this);
      }
    }

    const mockCtx = {
      imageSmoothingEnabled: false,
      imageSmoothingQuality: 'low',
      fillStyle: '',
      fillRect: vi.fn(),
      drawImage: vi.fn(),
    };

    Object.defineProperty(globalThis, 'window', { value: globalThis, configurable: true });
    Object.defineProperty(globalThis, 'Image', { value: MockImage, configurable: true });
    Object.defineProperty(globalThis, 'document', {
      value: {
        createElement: (tag: string) => {
          if (tag !== 'canvas') return {};
          const canvas = {
            width: 0,
            height: 0,
            getContext: () => mockCtx,
            toBlob: (cb: (b: Blob | null) => void, mime: string, quality: number) => {
              toBlobCalls.push({ mime, quality });
              if (mime === 'image/webp') {
                // Simulate WebKit lacking WebP encoder (returns image/png instead)
                cb(new Blob([new Uint8Array(500_000)], { type: 'image/png' }));
                return;
              }
              const bytes = quality > 0.55 ? 200_000 : 80_000;
              cb(new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }));
            },
          };
          createdCanvases.push(canvas);
          return canvas;
        },
      },
      configurable: true,
    });
    URL.createObjectURL = vi.fn(() => 'blob:mock_decode');
    URL.revokeObjectURL = vi.fn((u: string) => {
      revokedUrls.push(u);
    });

    const input = makeFakeFile('receipt.png', 'image/png', 1_500_000);
    const result = await compressAttachmentFile(input, 'return_carrier_receipt');

    expect(result.wasCompressed).toBe(true);
    expect(result.file.type).toBe('image/jpeg');
    expect(result.file.name).toBe('receipt.jpg');
    expect(result.compressedSize).toBe(80_000);
    expect(toBlobCalls[0].mime).toBe('image/webp');
    expect(toBlobCalls.some((c) => c.mime === 'image/jpeg')).toBe(true);

    // Explicit iOS memory release checks
    expect(createdCanvases[0].width).toBe(0);
    expect(createdCanvases[0].height).toBe(0);
    expect(createdImages[0].src).toBe('');
    expect(revokedUrls).toEqual(['blob:mock_decode']);
  });
});

describe('AUD-03, AUD-08 & AUD-12: Google-mode Drive/Sheets orchestration, rollback & Store flows', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearWorkspaceFolderCaches();
    clearAllAttachmentPreviewCaches();
    authMocks.getValidAccessToken.mockClear();
    authMocks.invalidateCachedToken.mockClear();
  });

  afterEach(() => {
    resetAppStoreForTests();
    globalThis.fetch = originalFetch;
    clearWorkspaceFolderCaches();
    clearAllAttachmentPreviewCaches();
  });

  it('recovers trashed order folder before upload, rolls back Drive uploads on Sheets append error, and tracks partial failed draft IDs', async () => {
    const ws = makeGoogleWorkspace();
    const seed = createSeedDemoDatabase();
    const order: OrderRecord = {
      ...seed.orders[0],
      attachments_folder_id: 'fld_trashed_order',
    };

    const trashedCalls: string[] = [];
    const createdFolders: string[] = [];
    const uploadedParents: string[] = [];
    let failSheetAppend = false;
    let failSecondDriveUpload = false;
    let uploadCounter = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      // Metadata check for trashed order folder
      if (method === 'GET' && url.includes('/drive/v3/files/fld_trashed_order?')) {
        return jsonResponse({
          id: 'fld_trashed_order',
          name: 'old_folder',
          mimeType: 'application/vnd.google-apps.folder',
          trashed: true,
        });
      }
      // Discovery query for order subfolder -> none found
      if (method === 'GET' && url.includes('/drive/v3/files?')) {
        return jsonResponse({ files: [] });
      }
      // Create recovered order folder
      if (method === 'POST' && url.includes('/drive/v3/files?fields=')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        createdFolders.push(body.name);
        return jsonResponse({
          id: 'fld_recovered_order',
          name: body.name,
          mimeType: 'application/vnd.google-apps.folder',
        });
      }
      // Multipart upload into Drive folder
      if (method === 'POST' && url.includes('/upload/drive/v3/files?')) {
        uploadCounter += 1;
        const form = init?.body as FormData;
        const metaBlob = form.get('metadata') as Blob;
        const metaText = await metaBlob.text();
        const metaJson = JSON.parse(metaText);
        uploadedParents.push(metaJson.parents[0]);
        if (failSecondDriveUpload && uploadCounter === 2) {
          return jsonResponse({ error: { message: 'Drive transient failure' } }, 503);
        }
        return jsonResponse({
          id: `drv_up_${uploadCounter}`,
          name: metaJson.name,
          mimeType: 'image/png',
          size: '2048',
          webViewLink: `https://drive.google.com/file/d/drv_up_${uploadCounter}/view`,
        });
      }
      // Trash Drive file (rollback)
      if (method === 'PATCH' && url.includes('/drive/v3/files/')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (body.trashed) {
          const match = url.match(/\/drive\/v3\/files\/([^?]+)/);
          if (match) trashedCalls.push(decodeURIComponent(match[1]));
        }
        return jsonResponse({ id: 'ok', trashed: true });
      }
      // Sheets reads (headers/ids for updateCellsByIdRaw / appendRecordsRaw)
      if (method === 'GET' && url.includes('/values:batchGet')) {
        const parsed = new URL(url);
        const ranges = parsed.searchParams.getAll('ranges');
        const valueRanges = ranges.map((range) => {
          const tab = range.split('!')[0];
          if (tab === 'Orders') {
            return { range, values: [[...SHEET_HEADERS.Orders], serializeOrderRow(order)] };
          }
          if (tab === 'Attachments') {
            return { range, values: [[...SHEET_HEADERS.Attachments]] };
          }
          return { range, values: [] };
        });
        return jsonResponse({ valueRanges });
      }
      if (method === 'GET' && url.includes('/spreadsheets/')) {
        if (url.includes('Orders!')) {
          return jsonResponse({
            values: [[...SHEET_HEADERS.Orders], serializeOrderRow(order)],
          });
        }
        if (url.includes('Attachments!')) {
          return jsonResponse({ values: [[...SHEET_HEADERS.Attachments]] });
        }
        return jsonResponse({ values: [] });
      }
      // Sheets batchUpdate (updateCellsByIdRaw)
      if (method === 'POST' && url.includes(':batchUpdate')) {
        return jsonResponse({ totalUpdatedCells: 2 });
      }
      // Sheets append (appendRecordsRaw)
      if (method === 'POST' && url.includes(':append')) {
        if (failSheetAppend) {
          return jsonResponse({ error: { message: 'Sheets 503' } }, 503);
        }
        return jsonResponse({ updates: { updatedRows: 1 } });
      }

      return jsonResponse({});
    }) as typeof fetch;

    // 1. Trashed folder is detected BEFORE upload; partial failure returns uploadedDraftIds + failed
    failSecondDriveUpload = true;
    const partialRes = await persistUploadOrderAttachments(
      ws,
      seed.meta,
      order,
      [
        {
          clientDraftId: 'draft_1',
          file: makeFakeFile('a.png', 'image/png', 2048),
          targetType: 'order',
          targetId: order.order_id,
          category: 'order_screenshot',
        },
        {
          clientDraftId: 'draft_2',
          file: makeFakeFile('b.png', 'image/png', 2048),
          targetType: 'order',
          targetId: order.order_id,
          category: 'order_screenshot',
        },
      ],
      { uploadedBy: 'tester@example.com', snapshot: seed },
    );

    expect(createdFolders).toHaveLength(1);
    expect(uploadedParents).toEqual(['fld_recovered_order', 'fld_recovered_order']);
    expect(partialRes.uploaded).toHaveLength(1);
    expect(partialRes.uploadedDraftIds).toEqual(['draft_1']);
    expect(partialRes.failed).toHaveLength(1);
    expect(partialRes.failed[0].clientDraftId).toBe('draft_2');

    // 2. Sheets append failure rolls back uncommitted Drive uploads via trashDriveFile
    failSecondDriveUpload = false;
    failSheetAppend = true;
    await expect(
      persistUploadOrderAttachments(
        ws,
        seed.meta,
        { ...order, attachments_folder_id: 'fld_recovered_order' },
        [
          {
            clientDraftId: 'draft_3',
            file: makeFakeFile('c.png', 'image/png', 2048),
            targetType: 'order',
            targetId: order.order_id,
            category: 'order_screenshot',
          },
        ],
        { uploadedBy: 'tester@example.com', snapshot: seed },
      ),
    ).rejects.toThrow();

    expect(trashedCalls).toContain('drv_up_3');
  });

  it('syncs Drive folder names on merchant rename/merge, trashes folder on order cascade delete, and strips scope tokens on reparent', async () => {
    const ws = makeGoogleWorkspace();
    const seed = createSeedDemoDatabase();
    const merchantEntity = seed.entities.find((e) => e.entity_type === 'merchant')!;
    const secondMerchant = {
      ...merchantEntity,
      entity_id: 'ent_merchant_merge_target',
      name: 'Nike Flagship',
      normalized_name: 'nike flagship',
    };
    const orderWithFolder: OrderRecord = {
      ...seed.orders[0],
      merchant: merchantEntity.name,
      merchant_id: merchantEntity.entity_id,
      attachments_folder_id: 'fld_order_sync_1',
    };
    const boundAtt: AttachmentRecord = {
      attachment_id: 'att_reparent_1',
      order_id: orderWithFolder.order_id,
      target_type: 'return',
      target_id: 'ret_deleted',
      category: 'return_carrier_receipt',
      file_name: '06_return-carrier-receipt_R1_20261212_rep1.webp',
      mime_type: 'image/webp',
      file_size: 40_000,
      drive_file_id: 'drv_att_rep_1',
      web_view_link: '',
      uploaded_by: 'owner@example.com',
      created_at: '2026-12-12T00:00:00.000Z',
      notes: '',
    };
    const snap: DatabaseSnapshot = {
      ...seed,
      orders: [orderWithFolder],
      entities: [merchantEntity, secondMerchant],
      attachments: [boundAtt],
    };

    const renamedFiles: Array<{ id: string; name: string }> = [];
    const trashedIds: string[] = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (method === 'PATCH' && url.includes('/drive/v3/files/')) {
        const match = url.match(/\/drive\/v3\/files\/([^?]+)/);
        const fileId = match ? decodeURIComponent(match[1]) : '';
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (body.name) renamedFiles.push({ id: fileId, name: body.name });
        if (body.trashed) trashedIds.push(fileId);
        return jsonResponse({ id: fileId, name: body.name, trashed: body.trashed });
      }
      if (
        method === 'GET' &&
        url.includes('/spreadsheets/') &&
        (url.includes('fields=sheets') || decodeURIComponent(url).includes('sheets.properties'))
      ) {
        return jsonResponse({
          sheets: [
            { properties: { sheetId: 1, title: 'Orders' } },
            { properties: { sheetId: 2, title: 'Items' } },
            { properties: { sheetId: 3, title: 'Shipments' } },
            { properties: { sheetId: 4, title: 'Returns' } },
            { properties: { sheetId: 5, title: 'Attachments' } },
            { properties: { sheetId: 6, title: 'Entities' } },
          ],
        });
      }
      if (method === 'GET' && url.includes('/values:batchGet')) {
        const parsed = new URL(url);
        const ranges = parsed.searchParams.getAll('ranges');
        const valueRanges = ranges.map((range) => {
          const tab = range.split('!')[0];
          if (tab === 'Orders') {
            return { range, values: [[...SHEET_HEADERS.Orders], serializeOrderRow(orderWithFolder)] };
          }
          if (tab === 'Entities') {
            return {
              range,
              values: [
                [...SHEET_HEADERS.Entities],
                serializeEntityRow(merchantEntity),
                serializeEntityRow(secondMerchant),
              ],
            };
          }
          if (tab === 'Attachments') {
            return {
              range,
              values: [[...SHEET_HEADERS.Attachments], serializeAttachmentRow(boundAtt)],
            };
          }
          return { range, values: [] };
        });
        return jsonResponse({ valueRanges });
      }
      if (method === 'GET' && url.includes('/spreadsheets/')) {
        if (url.includes('Orders!')) {
          return jsonResponse({
            values: [[...SHEET_HEADERS.Orders], serializeOrderRow(orderWithFolder)],
          });
        }
        if (url.includes('Entities!')) {
          return jsonResponse({
            values: [
              [...SHEET_HEADERS.Entities],
              serializeEntityRow(merchantEntity),
              serializeEntityRow(secondMerchant),
            ],
          });
        }
        if (url.includes('Attachments!')) {
          return jsonResponse({
            values: [[...SHEET_HEADERS.Attachments], serializeAttachmentRow(boundAtt)],
          });
        }
        return jsonResponse({ values: [] });
      }
      return jsonResponse({});
    }) as typeof fetch;

    // 1. Merchant entity rename via persistUpdateEntity syncs Drive order folder name
    const renamed = await persistUpdateEntity(ws, snap, merchantEntity.entity_id, {
      name: 'Nike Store US',
    });
    expect(
      renamedFiles.some(
        (r) => r.id === 'fld_order_sync_1' && r.name.includes('_nike-store-us_'),
      ),
    ).toBe(true);

    // 2. Merchant entity merge syncs Drive order folder name
    await persistMergeEntities(
      ws,
      renamed.nextSnapshot,
      merchantEntity.entity_id,
      secondMerchant.entity_id,
    );
    expect(
      renamedFiles.some(
        (r) => r.id === 'fld_order_sync_1' && r.name.includes('_nike-flagship_'),
      ),
    ).toBe(true);

    // 3. Reparent strips stale _R1_ scope token and renames file in Drive
    const reparented = await persistReparentAttachmentsToOrder(ws, [boundAtt]);
    expect(reparented[0].target_type).toBe('order');
    expect(reparented[0].file_name).not.toContain('_R1_');
    expect(
      renamedFiles.some((r) => r.id === 'drv_att_rep_1' && !r.name.includes('_R1_')),
    ).toBe(true);

    // 4. Order cascade delete trashes the Drive order folder
    await persistDeleteOrderCascade(ws, snap, orderWithFolder.order_id);
    expect(trashedIds).toContain('fld_order_sync_1');
  });

  it('clears green status toast and sets statusUpdatedAttachmentFailed error in useAppStore when post-transition upload fails, and reparents item attachments on deleteItems', async () => {
    const seed = createSeedDemoDatabase();
    const ws = createMemoryWorkspaceDescriptor();
    const order = seed.orders[0];
    const item = seed.items.find((i) => i.order_id === order.order_id)!;
    const itemAtt: AttachmentRecord = {
      attachment_id: 'att_itm_bound',
      order_id: order.order_id,
      target_type: 'item',
      target_id: item.item_id,
      category: 'received_photo',
      file_name: '04_received-photo_I1_20261212_itm1.webp',
      mime_type: 'image/webp',
      file_size: 12000,
      drive_file_id: 'mem_att_itm_bound',
      web_view_link: '',
      uploaded_by: 'demo@local',
      created_at: '2026-12-12T00:00:00.000Z',
      notes: '',
    };

    useAppStore.setState({
      activeWorkspace: ws,
      snapshot: { ...seed, attachments: [...seed.attachments, itemAtt] },
      toastMessage: 'Return progress updated',
      errorMessage: null,
    });

    // deleteItems reparents item-scoped attachments to order and strips _I1_
    await useAppStore.getState().deleteItems([item.item_id]);
    const afterDelete = useAppStore.getState().snapshot!;
    const moved = afterDelete.attachments.find((a) => a.attachment_id === 'att_itm_bound')!;
    expect(moved.target_type).toBe('order');
    expect(moved.target_id).toBe(order.order_id);
    expect(moved.file_name).not.toContain('_I1_');

    // Simulate failed Google upload with silentSuccessToast: true -> green toast cleared & error set
    const googleWs = makeGoogleWorkspace();
    globalThis.fetch = vi.fn(async () => jsonResponse({ error: { message: 'Quota' } }, 500)) as typeof fetch;
    useAppStore.setState({
      activeWorkspace: googleWs,
      snapshot: afterDelete,
      toastMessage: 'Return progress updated',
      errorMessage: null,
    });

    const uploadRes = await useAppStore.getState().uploadAttachments(
      order.order_id,
      [
        {
          clientDraftId: 'd_fail',
          file: makeFakeFile('proof.png', 'image/png', 1024),
          targetType: 'order',
          targetId: order.order_id,
          category: 'order_screenshot',
        },
      ],
      { silentSuccessToast: true },
    );

    expect(uploadRes.failed).toHaveLength(1);
    expect(uploadRes.failed[0].clientDraftId).toBe('d_fail');
    expect(useAppStore.getState().toastMessage).toBeNull();
    expect(useAppStore.getState().errorMessage).toContain('Status saved');
  });

  it('deduplicates concurrent attachments/ root & per-order folder creation and patches live orders non-destructively (AUD-08 & AUD-12)', async () => {
    const seed = createSeedDemoDatabase();
    const order: OrderRecord = {
      ...seed.orders[0],
      attachments_folder_id: '',
      notes: 'original-note',
    };
    const ws = makeGoogleWorkspace({ attachmentsFolderId: '' });
    const snap: DatabaseSnapshot = {
      ...seed,
      meta: { ...seed.meta, root_folder_id: 'fld_root_1', attachments_folder_id: '' },
      orders: [order],
    };

    let rootFolderCreateCalls = 0;
    let orderFolderCreateCalls = 0;
    let resolveUploadGate!: () => void;
    const uploadGate = new Promise<void>((r) => {
      resolveUploadGate = r;
    });

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (method === 'GET' && url.includes('/drive/v3/files?')) {
        return jsonResponse({ files: [] });
      }
      if (method === 'POST' && url.includes('/drive/v3/files?fields=')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (body.name === 'attachments') {
          rootFolderCreateCalls += 1;
          return jsonResponse({ id: 'fld_att_root_new', name: 'attachments' });
        }
        orderFolderCreateCalls += 1;
        return jsonResponse({ id: 'fld_order_new', name: body.name });
      }
      if (method === 'POST' && url.includes('/upload/drive/v3/files?')) {
        await uploadGate;
        return jsonResponse({
          id: `drv_${Math.random().toString(36).slice(2, 7)}`,
          name: '01_order-screenshot_20261212_abcd.png',
          mimeType: 'image/png',
          size: '1024',
          webViewLink: 'https://drive.google.com/file/d/drv_ok/view',
        });
      }
      if (method === 'GET' && url.includes('/values:batchGet')) {
        const parsed = new URL(url);
        const ranges = parsed.searchParams.getAll('ranges');
        const valueRanges = ranges.map((range) => {
          const tab = range.split('!')[0];
          if (tab === '_Meta') return { range, values: serializeMetaToRows(snap.meta) };
          if (tab === 'Orders') {
            return { range, values: [[...SHEET_HEADERS.Orders], serializeOrderRow(order)] };
          }
          if (tab === 'Attachments') {
            return { range, values: [[...SHEET_HEADERS.Attachments]] };
          }
          return { range, values: [] };
        });
        return jsonResponse({ valueRanges });
      }
      if (method === 'GET' && url.includes('/spreadsheets/')) {
        if (url.includes('_Meta!')) return jsonResponse({ values: serializeMetaToRows(snap.meta) });
        if (url.includes('Orders!')) {
          return jsonResponse({ values: [[...SHEET_HEADERS.Orders], serializeOrderRow(order)] });
        }
        if (url.includes('Attachments!')) {
          return jsonResponse({ values: [[...SHEET_HEADERS.Attachments]] });
        }
        return jsonResponse({ values: [] });
      }
      return jsonResponse({});
    }) as typeof fetch;

    useAppStore.setState({
      activeWorkspace: ws,
      snapshot: snap,
      userProfile: { email: 'owner@example.com', name: 'Owner' },
    });

    // Fire two concurrent batch uploads on the same brand-new order without attachments_folder_id
    const p1 = useAppStore.getState().uploadAttachments(order.order_id, [
      {
        clientDraftId: 'c1',
        file: makeFakeFile('one.png', 'image/png', 1024),
        targetType: 'order',
        targetId: order.order_id,
        category: 'order_screenshot',
      },
    ]);
    const p2 = useAppStore.getState().uploadAttachments(order.order_id, [
      {
        clientDraftId: 'c2',
        file: makeFakeFile('two.png', 'image/png', 1024),
        targetType: 'order',
        targetId: order.order_id,
        category: 'order_screenshot',
      },
    ]);

    // Simulate a concurrent in-memory edit to order.notes while upload is in flight
    await new Promise((r) => setTimeout(r, 20));
    const currentSnap = useAppStore.getState().snapshot!;
    useAppStore.setState({
      snapshot: {
        ...currentSnap,
        orders: currentSnap.orders.map((o) =>
          o.order_id === order.order_id ? { ...o, notes: 'concurrent-edit-preserved' } : o,
        ),
      },
    });
    resolveUploadGate();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.failed).toEqual([]);
    expect(r2.failed).toEqual([]);
    expect(rootFolderCreateCalls).toBe(1);
    expect(orderFolderCreateCalls).toBe(1);

    const updatedLiveOrder = useAppStore
      .getState()
      .snapshot!.orders.find((o) => o.order_id === order.order_id)!;
    expect(updatedLiveOrder.attachments_folder_id).toBe('fld_order_new');
    expect(updatedLiveOrder.notes).toBe('concurrent-edit-preserved');
  });

  it('closes only the topmost Lightbox on Escape without closing the underlying detail drawer (AUD-05)', () => {
    const listeners: Array<(e: KeyboardEvent) => void> = [];
    const savedModalGlobals = saveGlobalDescriptors(['window', 'document']);

    Object.defineProperty(globalThis, 'document', {
      value: { body: { style: { overflow: '' } } },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: {
        addEventListener: (_type: string, fn: (e: KeyboardEvent) => void) => listeners.push(fn),
        removeEventListener: (_type: string, fn: (e: KeyboardEvent) => void) => {
          const i = listeners.indexOf(fn);
          if (i >= 0) listeners.splice(i, 1);
        },
      },
      configurable: true,
      writable: true,
    });

    try {
      const drawerClose = vi.fn();
      const lightboxClose = vi.fn();
      const drawerId = Symbol('drawer');
      const lightboxId = Symbol('lightbox');

      registerOpenModal({ id: drawerId, getOnClose: () => drawerClose });
      registerOpenModal({ id: lightboxId, getOnClose: () => lightboxClose });

      const escEvent = { key: 'Escape', stopPropagation: vi.fn() } as unknown as KeyboardEvent;
      for (const fn of [...listeners]) fn(escEvent);

      expect(lightboxClose).toHaveBeenCalledTimes(1);
      expect(drawerClose).not.toHaveBeenCalled();

      unregisterOpenModal(lightboxId);
      for (const fn of [...listeners]) fn(escEvent);
      expect(drawerClose).toHaveBeenCalledTimes(1);

      unregisterOpenModal(drawerId);
      expect(listeners).toHaveLength(0);
    } finally {
      restoreGlobalDescriptors(savedModalGlobals);
    }
  });
});

describe('Step 5 Regression Guards (AUD-03, AUD-04, AUD-06, AUD-08, AUD-12)', () => {
  const originalFetch = globalThis.fetch;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    clearWorkspaceFolderCaches();
    clearAllAttachmentPreviewCaches();
    authMocks.getValidAccessToken.mockClear();
    authMocks.invalidateCachedToken.mockClear();
  });

  afterEach(() => {
    resetAppStoreForTests();
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    clearWorkspaceFolderCaches();
    clearAllAttachmentPreviewCaches();
  });

  it('AUD-03: keepSheetOpen avoids premature selectedOrderId and cached-folder retry still returns updatedOrder & updatedMeta', async () => {
    const seed = createSeedDemoDatabase();
    const memWs = createMemoryWorkspaceDescriptor();
    useAppStore.setState({
      activeWorkspace: memWs,
      snapshot: seed,
      newOrderSheetOpen: true,
      selectedOrderId: null,
    });

    const createdId = await useAppStore.getState().addOrder(
      {
        merchant: 'Patagonia',
        order_number: 'PAT-100',
        order_date: '2026-12-14',
        total_amount: 199,
        card: 'Sapphire',
        items: [{ name: 'Nano Puff', quantity: 1 }],
      },
      { keepSheetOpen: true },
    );

    expect(createdId).toBeTruthy();
    expect(useAppStore.getState().newOrderSheetOpen).toBe(true);
    expect(useAppStore.getState().selectedOrderId).toBeNull();

    // Cached-folder retry after failed Sheets append must still return updatedOrder & updatedMeta
    const order: OrderRecord = { ...seed.orders[0], attachments_folder_id: '' };
    const ws = makeGoogleWorkspace({ attachmentsFolderId: '' });
    const meta = { ...seed.meta, root_folder_id: 'fld_root_1', attachments_folder_id: '' };
    let failAppend = true;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && url.includes('/drive/v3/files?')) return jsonResponse({ files: [] });
      if (method === 'GET' && url.includes('/drive/v3/files/fld_ord_cached')) {
        return jsonResponse({ id: 'fld_ord_cached', trashed: false });
      }
      if (method === 'POST' && url.includes('/drive/v3/files?fields=')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return jsonResponse({
          id: body.name === 'attachments' ? 'fld_root_cached' : 'fld_ord_cached',
          name: body.name,
        });
      }
      if (method === 'POST' && url.includes('/upload/drive/v3/files?')) {
        return jsonResponse({
          id: 'drv_retry_ok',
          name: '01_order-screenshot_20261214_abcd.png',
          mimeType: 'image/png',
          size: '1024',
          webViewLink: 'https://drive.google.com/file/d/drv_retry_ok/view',
        });
      }
      if (method === 'PATCH' && url.includes('/drive/v3/files/')) {
        return jsonResponse({ id: 'drv_retry_ok', trashed: true });
      }
      if (method === 'GET' && url.includes('/values:batchGet')) {
        const ranges = new URL(url).searchParams.getAll('ranges');
        return jsonResponse({
          valueRanges: ranges.map((range) => ({
            range,
            values: range.startsWith('Orders')
              ? [[...SHEET_HEADERS.Orders], serializeOrderRow(order)]
              : range.startsWith('_Meta')
                ? serializeMetaToRows(meta)
                : [[...SHEET_HEADERS.Attachments]],
          })),
        });
      }
      if (method === 'GET' && url.includes('/spreadsheets/')) {
        if (url.includes('Orders!')) return jsonResponse({ values: [[...SHEET_HEADERS.Orders], serializeOrderRow(order)] });
        if (url.includes('_Meta!')) return jsonResponse({ values: serializeMetaToRows(meta) });
        return jsonResponse({ values: [[...SHEET_HEADERS.Attachments]] });
      }
      if (method === 'POST' && url.includes(':append')) {
        if (failAppend) return jsonResponse({ error: { message: 'Transient 503' } }, 503);
        return jsonResponse({ updates: { updatedRows: 1 } });
      }
      return jsonResponse({});
    }) as typeof fetch;

    await expect(
      persistUploadOrderAttachments(
        ws,
        meta,
        order,
        [
          {
            clientDraftId: 'd1',
            file: makeFakeFile('a.png', 'image/png', 1024),
            targetType: 'order',
            targetId: order.order_id,
            category: 'order_screenshot',
          },
        ],
        { uploadedBy: 'owner@example.com', snapshot: seed },
      ),
    ).rejects.toThrow();

    failAppend = false;
    const retryRes = await persistUploadOrderAttachments(
      ws,
      meta,
      order, // still has attachments_folder_id === '' in caller snapshot
      [
        {
          clientDraftId: 'd1',
          file: makeFakeFile('a.png', 'image/png', 1024),
          targetType: 'order',
          targetId: order.order_id,
          category: 'order_screenshot',
        },
      ],
      { uploadedBy: 'owner@example.com', snapshot: seed },
    );

    expect(retryRes.uploaded).toHaveLength(1);
    expect(retryRes.updatedOrder?.attachments_folder_id).toBe('fld_ord_cached');
    expect(retryRes.updatedMeta?.attachments_folder_id).toBe('fld_root_cached');
  });

  it('AUD-04: computeRetaggedDrafts clears tagPinned when respectPinned is false so subsequent context switches update properly', () => {
    const f = makeFakeFile('box.jpg', 'image/jpeg', 50_000);
    const initial: StagedAttachmentDraft[] = [
      {
        id: 'draft_1',
        originalFile: f,
        compressedFile: f,
        category: 'received_photo',
        originalSize: 50_000,
        compressedSize: 50_000,
        wasCompressed: false,
        previewUrl: '',
        isPdf: false,
        compressing: false,
        compressionEpoch: 1,
        tagPinned: true,
      },
    ];

    // Switch delivered -> shipped (respectPinned: false) must overwrite category AND clear tagPinned
    const toShipped = computeRetaggedDrafts(initial, () => 'shipment_proof', {
      respectPinned: false,
    });
    expect(toShipped.updatedDrafts[0].category).toBe('shipment_proof');
    expect(toShipped.updatedDrafts[0].tagPinned).toBe(false);
    expect(toShipped.recompressJobs).toHaveLength(1); // photo -> screenshot profile change

    // Switch shipped -> delivered (respectPinned: true) must now update to delivery_proof (not stay stuck on shipment_proof!)
    const backToDelivered = computeRetaggedDrafts(toShipped.updatedDrafts, () => 'delivery_proof', {
      respectPinned: true,
    });
    expect(backToDelivered.updatedDrafts[0].category).toBe('delivery_proof');
  });

  it('AUD-06: in-flight preview fetch invalidated by clearAllAttachmentPreviewCaches revokes late blob URL and avoids cache bleed', async () => {
    let resolveFetch!: (res: Response) => void;
    let markFetchStarted!: () => void;
    const fetchStarted = new Promise<void>((r) => {
      markFetchStarted = r;
    });
    const revoked: string[] = [];
    URL.createObjectURL = vi.fn(() => 'blob:stale_account_url');
    URL.revokeObjectURL = vi.fn((u: string) => {
      revoked.push(u);
    });
    globalThis.fetch = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
          markFetchStarted();
        }),
    ) as typeof fetch;

    const inFlight = resolveInlineImagePreviewUrl('drv_stale_acct', { workspaceMode: 'google' });
    await fetchStarted;

    // User signs out / switches account while fetch is still in flight
    clearAllAttachmentPreviewCaches();

    // Late response arrives from previous account
    resolveFetch(new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    await inFlight;

    expect(revoked).toContain('blob:stale_account_url');
    expect(__attachmentPreviewTesting.getDriveBlobCacheSize()).toBe(0);

    // Negative cache clear allows retry after reconnect/Picker unlock
    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      return calls === 1
        ? new Response('Forbidden', { status: 403 })
        : new Response(new Uint8Array([9]), { status: 200 });
    }) as typeof fetch;
    URL.createObjectURL = vi.fn(() => 'blob:after_unlock');

    await resolveInlineImagePreviewUrl('drv_locked', { workspaceMode: 'google' });
    expect(__attachmentPreviewTesting.isNegativelyCached('drv_locked')).toBe(true);
    clearNegativeAttachmentPreviewCache();
    expect(__attachmentPreviewTesting.isNegativelyCached('drv_locked')).toBe(false);
    const unlocked = await resolveInlineImagePreviewUrl('drv_locked', { workspaceMode: 'google' });
    expect(unlocked).toBe('blob:after_unlock');
  });

  it('AUD-08: collaborator 404 on owner folder falls back to attachmentsRoot without overwriting order folder, and cascade delete falls back to file trash on 403', async () => {
    const seed = createSeedDemoDatabase();
    const order: OrderRecord = {
      ...seed.orders[0],
      attachments_folder_id: 'fld_owner_only_order',
    };
    const collabWs = makeGoogleWorkspace({
      isOwner: false,
      attachmentsFolderId: 'fld_shared_att_root',
    });

    const uploadedParents: string[] = [];
    const createdSubfolders: string[] = [];
    const trashedIds: string[] = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && url.includes('/drive/v3/files/fld_owner_only_order?')) {
        return jsonResponse({ error: { message: 'Not Found' } }, 404);
      }
      if (method === 'POST' && url.includes('/drive/v3/files?fields=')) {
        createdSubfolders.push(String(init?.body ?? ''));
        return jsonResponse({ id: 'fld_dup_bad', name: 'dup' });
      }
      if (method === 'POST' && url.includes('/upload/drive/v3/files?')) {
        const form = init?.body as FormData;
        const metaJson = JSON.parse(await (form.get('metadata') as Blob).text());
        uploadedParents.push(metaJson.parents[0]);
        if (metaJson.parents[0] === 'fld_owner_only_order') {
          return jsonResponse({ error: { message: 'File not found' } }, 404);
        }
        return jsonResponse({
          id: 'drv_collab_file',
          name: metaJson.name,
          mimeType: 'image/png',
          size: '1024',
          webViewLink: 'https://drive.google.com/file/d/drv_collab_file/view',
        });
      }
      if (method === 'PATCH' && url.includes('/drive/v3/files/')) {
        const id = decodeURIComponent(url.match(/\/drive\/v3\/files\/([^?]+)/)?.[1] ?? '');
        if (id === 'fld_owner_only_order') {
          return jsonResponse({ error: { message: 'Forbidden' } }, 403);
        }
        trashedIds.push(id);
        return jsonResponse({ id, trashed: true });
      }
      if (
        method === 'GET' &&
        url.includes('/spreadsheets/') &&
        (url.includes('fields=sheets') || decodeURIComponent(url).includes('sheets.properties'))
      ) {
        return jsonResponse({
          sheets: [
            { properties: { sheetId: 1, title: 'Orders' } },
            { properties: { sheetId: 2, title: 'Items' } },
            { properties: { sheetId: 3, title: 'Shipments' } },
            { properties: { sheetId: 4, title: 'Returns' } },
            { properties: { sheetId: 5, title: 'Attachments' } },
          ],
        });
      }
      if (method === 'GET' && url.includes('/spreadsheets/')) {
        return jsonResponse({ values: [[...SHEET_HEADERS.Attachments]] });
      }
      return jsonResponse({ updates: { updatedRows: 1 } });
    }) as typeof fetch;

    const collabRes = await persistUploadOrderAttachments(
      collabWs,
      { ...seed.meta, attachments_folder_id: 'fld_shared_att_root' },
      order,
      [
        {
          clientDraftId: 'c_draft',
          file: makeFakeFile('receipt.png', 'image/png', 1024),
          targetType: 'order',
          targetId: order.order_id,
          category: 'return_carrier_receipt',
        },
      ],
      { uploadedBy: 'collab@example.com', snapshot: seed },
    );

    expect(collabRes.uploaded).toHaveLength(1);
    expect(createdSubfolders).toHaveLength(0);
    expect(collabRes.updatedOrder).toBeUndefined();
    expect(uploadedParents).toEqual(['fld_owner_only_order', 'fld_shared_att_root']);

    // Cascade delete falls back to trashing collaborator's file when folder trash returns 403
    const cascadeSnap: DatabaseSnapshot = {
      ...seed,
      orders: [order],
      attachments: [collabRes.uploaded[0]],
    };
    await persistDeleteOrderCascade(collabWs, cascadeSnap, order.order_id);
    expect(trashedIds).toContain('drv_collab_file');
  });

  it('AUD-12: mid-upload closeWorkspace does not resurrect closed state and staySignedIn=false does not persist last workspace link', async () => {
    const seed = createSeedDemoDatabase();
    const order: OrderRecord = { ...seed.orders[0], attachments_folder_id: '' };
    const ws = makeGoogleWorkspace({ attachmentsFolderId: '' });
    const snap: DatabaseSnapshot = {
      ...seed,
      meta: { ...seed.meta, root_folder_id: 'fld_root_1', attachments_folder_id: '' },
      orders: [order],
    };

    const storageMap = new Map<string, string>();
    const savedLocalStorage = saveGlobalDescriptors(['localStorage']);
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => storageMap.set(k, v),
        removeItem: (k: string) => storageMap.delete(k),
        clear: () => storageMap.clear(),
      },
      configurable: true,
      writable: true,
    });

    let releaseUpload!: () => void;
    const gate = new Promise<void>((r) => {
      releaseUpload = r;
    });

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && url.includes('/drive/v3/files?')) return jsonResponse({ files: [] });
      if (method === 'POST' && url.includes('/drive/v3/files?fields=')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return jsonResponse({ id: body.name === 'attachments' ? 'fld_att_1' : 'fld_ord_1', name: body.name });
      }
      if (method === 'POST' && url.includes('/upload/drive/v3/files?')) {
        await gate;
        return jsonResponse({
          id: 'drv_late_1',
          name: '01_order-screenshot_20261214_1111.png',
          mimeType: 'image/png',
          size: '1024',
          webViewLink: 'https://drive.google.com/file/d/drv_late_1/view',
        });
      }
      if (method === 'GET' && url.includes('/spreadsheets/')) {
        if (url.includes('Orders!')) return jsonResponse({ values: [[...SHEET_HEADERS.Orders], serializeOrderRow(order)] });
        if (url.includes('_Meta!')) return jsonResponse({ values: serializeMetaToRows(snap.meta) });
        return jsonResponse({ values: [[...SHEET_HEADERS.Attachments]] });
      }
      return jsonResponse({ updates: { updatedRows: 1 } });
    }) as typeof fetch;

    try {
      // 1. staySignedIn=false does NOT write last workspace link on lazy folder creation
      useAppStore.setState({
        activeWorkspace: ws,
        snapshot: snap,
        staySignedIn: false,
        userProfile: { email: 'privacy@example.com', name: 'Privacy' },
      });
      releaseUpload();
      await useAppStore.getState().uploadAttachments(order.order_id, [
        {
          clientDraftId: 'p1',
          file: makeFakeFile('s.png', 'image/png', 1024),
          targetType: 'order',
          targetId: order.order_id,
          category: 'order_screenshot',
        },
      ]);
      const savedKeys = Array.from(storageMap.keys()).filter((k) => k.includes('last_workspace'));
      expect(savedKeys).toHaveLength(0);

      // 2. Closing workspace mid-upload must NOT resurrect closed state
      let releaseSecond!: () => void;
      const gate2 = new Promise<void>((r) => {
        releaseSecond = r;
      });
      const origFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('/upload/drive/v3/files?')) {
          await gate2;
        }
        return origFetch(input, init);
      }) as typeof fetch;

      const uploadPromise = useAppStore.getState().uploadAttachments(order.order_id, [
        {
          clientDraftId: 'p2',
          file: makeFakeFile('s2.png', 'image/png', 1024),
          targetType: 'order',
          targetId: order.order_id,
          category: 'order_screenshot',
        },
      ]);
      await new Promise((r) => setTimeout(r, 15));
      useAppStore.getState().closeWorkspace();
      expect(useAppStore.getState().activeWorkspace).toBeNull();
      releaseSecond();
      await uploadPromise;
      expect(useAppStore.getState().activeWorkspace).toBeNull();
      expect(useAppStore.getState().snapshot).toBeNull();
    } finally {
      restoreGlobalDescriptors(savedLocalStorage);
    }
  });
});
