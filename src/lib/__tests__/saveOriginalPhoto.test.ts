import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StagedAttachmentDraftList } from '../../components/attachments/StagedAttachmentDraftList';
import type { StagedAttachmentDraft } from '../../components/attachments/useStagedAttachments';
import {
  buildOriginalPhotoSaveName,
  isLikelyFreshCameraCapture,
  saveOriginalPhotoFile,
} from '../saveOriginalPhoto';

describe('saveOriginalPhoto — uncompressed camera capture detection & saving', () => {
  const originalNavigator = globalThis.navigator;
  const originalDocument = globalThis.document;
  const originalUrl = globalThis.URL;

  afterEach(() => {
    Object.defineProperty(globalThis, 'navigator', {
      value: originalNavigator,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: originalDocument,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'URL', {
      value: originalUrl,
      configurable: true,
      writable: true,
    });
    vi.restoreAllMocks();
  });

  it('identifies fresh browser camera captures while distinguishing older or named gallery images', () => {
    const now = 1_765_940_000_000;
    expect(isLikelyFreshCameraCapture({ name: 'image.jpg', lastModified: now - 4_000 }, now)).toBe(
      true,
    );
    expect(
      isLikelyFreshCameraCapture({ name: '1765939998123.jpg', lastModified: now - 2_000 }, now),
    ).toBe(true);
    expect(isLikelyFreshCameraCapture({ name: '照片.heic', lastModified: now - 10_000 }, now)).toBe(
      true,
    );

    // Gallery pick with Apple IMG_xxxx naming or older timestamp is not flagged as fresh camera shot
    expect(
      isLikelyFreshCameraCapture({ name: 'IMG_4821.HEIC', lastModified: now - 5_000 }, now),
    ).toBe(false);
    expect(
      isLikelyFreshCameraCapture({ name: 'image.jpg', lastModified: now - 600_000 }, now),
    ).toBe(false);
  });

  it('generates collision-free timestamped names for generic camera files while preserving custom names', () => {
    const fixed = new Date(2026, 11, 16, 18, 5, 9);
    expect(
      buildOriginalPhotoSaveName(
        { name: 'image.jpg', type: 'image/jpeg', lastModified: fixed.getTime() },
        fixed,
      ),
    ).toBe('IMG_20261216_180509.jpg');

    expect(
      buildOriginalPhotoSaveName(
        { name: 'photo', type: 'image/heic', lastModified: fixed.getTime() },
        fixed,
      ),
    ).toBe('IMG_20261216_180509.heic');

    expect(
      buildOriginalPhotoSaveName(
        { name: 'IMG_8899.JPG', type: 'image/jpeg', lastModified: fixed.getTime() },
        fixed,
      ),
    ).toBe('IMG_8899.JPG');
  });

  it('uses native Web Share API with unmodified original file bytes on iOS Safari / Standalone PWA', async () => {
    const rawOriginalBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const originalFile = new File([rawOriginalBytes], 'image.jpg', {
      type: 'image/jpeg',
      lastModified: new Date(2026, 11, 16, 20, 10, 30).getTime(),
    });

    let sharedFiles: File[] = [];
    const shareMock = vi.fn(async (data: { files?: File[] }) => {
      sharedFiles = data.files ?? [];
    });
    const canShareMock = vi.fn(() => true);

    Object.defineProperty(globalThis, 'navigator', {
      value: {
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
        platform: 'iPhone',
        maxTouchPoints: 5,
        canShare: canShareMock,
        share: shareMock,
      },
      configurable: true,
      writable: true,
    });

    const outcome = await saveOriginalPhotoFile(originalFile);
    expect(outcome).toBe('shared');
    expect(shareMock).toHaveBeenCalledTimes(1);
    expect(sharedFiles).toHaveLength(1);
    expect(sharedFiles[0].name).toBe('IMG_20261216_201030.jpg');
    expect(sharedFiles[0].size).toBe(rawOriginalBytes.byteLength);
  });

  it('returns cancelled cleanly without triggering fallback download when user dismisses iOS share sheet', async () => {
    const originalFile = new File([new Uint8Array([9, 8, 7])], 'image.jpg', {
      type: 'image/jpeg',
      lastModified: Date.now(),
    });
    const abortErr = Object.assign(new Error('Share canceled'), { name: 'AbortError' });

    Object.defineProperty(globalThis, 'navigator', {
      value: {
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
        platform: 'iPhone',
        maxTouchPoints: 5,
        canShare: () => true,
        share: vi.fn(async () => {
          throw abortErr;
        }),
      },
      configurable: true,
      writable: true,
    });

    const outcome = await saveOriginalPhotoFile(originalFile);
    expect(outcome).toBe('cancelled');
  });

  it('falls back to direct <a download> blob download on desktop browsers', async () => {
    const originalFile = new File([new Uint8Array([42, 43, 44, 45])], 'IMG_2048.JPG', {
      type: 'image/jpeg',
      lastModified: Date.now(),
    });

    let clickedDownloadName = '';
    let clickedHref = '';
    const fakeAnchor = {
      href: '',
      download: '',
      rel: '',
      style: { display: '' },
      click() {
        clickedDownloadName = this.download;
        clickedHref = this.href;
      },
    };

    Object.defineProperty(globalThis, 'navigator', {
      value: {
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15',
        platform: 'MacIntel',
        maxTouchPoints: 0,
      },
      configurable: true,
      writable: true,
    });

    Object.defineProperty(globalThis, 'URL', {
      value: {
        createObjectURL: vi.fn(() => 'blob:mock-original-photo'),
        revokeObjectURL: vi.fn(),
      },
      configurable: true,
      writable: true,
    });

    Object.defineProperty(globalThis, 'document', {
      value: {
        createElement: vi.fn(() => fakeAnchor),
        body: {
          appendChild: vi.fn(),
          removeChild: vi.fn(),
        },
      },
      configurable: true,
      writable: true,
    });

    const outcome = await saveOriginalPhotoFile(originalFile);
    expect(outcome).toBe('downloaded');
    expect(clickedDownloadName).toBe('IMG_2048.JPG');
    expect(clickedHref).toBe('blob:mock-original-photo');
  });

  it('renders Save Original button for staged image drafts and omits it for PDFs', () => {
    const imgFile = new File([new Uint8Array(1024)], 'image.jpg', {
      type: 'image/jpeg',
      lastModified: Date.now(),
    });
    const pdfFile = new File([new Uint8Array(1024)], 'label.pdf', {
      type: 'application/pdf',
      lastModified: Date.now(),
    });
    const drafts: StagedAttachmentDraft[] = [
      {
        id: 'd_img',
        originalFile: imgFile,
        compressedFile: new File([new Uint8Array(128)], 'image.webp', { type: 'image/webp' }),
        category: 'return_carrier_receipt',
        originalSize: 1024,
        compressedSize: 128,
        wasCompressed: true,
        previewUrl: 'blob:preview',
        isPdf: false,
        compressing: false,
        compressionEpoch: 1,
      },
      {
        id: 'd_pdf',
        originalFile: pdfFile,
        compressedFile: pdfFile,
        category: 'return_label',
        originalSize: 1024,
        compressedSize: 1024,
        wasCompressed: false,
        previewUrl: '',
        isPdf: true,
        compressing: false,
        compressionEpoch: 1,
      },
    ];

    const html = renderToStaticMarkup(
      createElement(StagedAttachmentDraftList, {
        drafts,
        onAddMore: () => undefined,
        onRemoveDraft: () => undefined,
        onRetagSingleDraft: () => undefined,
      }),
    );

    const matches = html.match(/data-testid="save-original-photo-btn"/g) ?? [];
    expect(matches).toHaveLength(1);
    expect(html).toContain('Return Drop-off');
  });
});
