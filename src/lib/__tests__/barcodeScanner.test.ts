import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import BarcodeScannerSheet from '../../components/ui/BarcodeScannerSheet';
import { TrackingBarcodeScanButton } from '../../components/ui/TrackingBarcodeScanButton';
import {
  DropzoneBarcodeBanner,
  resolveUploadedBarcodeAction,
} from '../../components/attachments/DropzoneBarcodeAutoDetect';
import { resolveTracking } from '../carrier';
import { scanShippingBarcodeFromImageData } from '../barcodeScanner';
import {
  parseShippingBarcode,
  selectBestShippingBarcode,
  stripUspsRoutingPrefix,
} from '../shippingBarcodeParser';

const CODE128_PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212',
  '221213', '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221',
  '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221',
  '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321',
  '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131',
  '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131',
  '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111',
  '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114',
  '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', '111242',
  '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311',
  '113141', '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

const CODE39_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%*';
const CODE39_BITS = [
  0x034, 0x121, 0x061, 0x160, 0x031, 0x130, 0x070, 0x025, 0x124, 0x064, 0x109, 0x049, 0x148,
  0x019, 0x118, 0x058, 0x00d, 0x10c, 0x04c, 0x01c, 0x103, 0x043, 0x142, 0x013, 0x112, 0x052,
  0x007, 0x106, 0x046, 0x016, 0x181, 0x0c1, 0x1c0, 0x091, 0x190, 0x0d0, 0x085, 0x184, 0x0c4,
  0x0a8, 0x0a2, 0x08a, 0x02a, 0x094,
];

/**
 * Encodes a Code 128 barcode module sequence (`true` = black bar, `false` = white space)
 * supporting pure numeric Code C, mixed Code B -> Code C (real UPS 1Z format!), and GS1-128 FNC1.
 */
function encodeCode128Modules(
  text: string,
  options?: { gs1Fnc1AtStart?: boolean; fnc1BeforeIndex?: number },
): boolean[] {
  const symbols: number[] = [];
  const allEvenDigits = /^\d+$/.test(text) && text.length % 2 === 0;

  if (allEvenDigits) {
    symbols.push(105); // START_C
    if (options?.gs1Fnc1AtStart) symbols.push(102);
    for (let i = 0; i < text.length; i += 2) {
      if (options?.fnc1BeforeIndex === i) symbols.push(102);
      symbols.push(Number(text.slice(i, i + 2)));
    }
  } else {
    // Mixed Code B with automatic switch to Code C on trailing even digit run (UPS 1Z style)
    symbols.push(104); // START_B
    const tailMatch = text.match(/^(.*?)(\d{8,})$/);
    if (tailMatch && tailMatch[2].length % 2 === 0) {
      const prefix = tailMatch[1];
      const digitTail = tailMatch[2];
      for (const ch of prefix) symbols.push(ch.charCodeAt(0) - 32);
      symbols.push(99); // CODE_C
      for (let i = 0; i < digitTail.length; i += 2) {
        symbols.push(Number(digitTail.slice(i, i + 2)));
      }
    } else {
      for (const ch of text) symbols.push(ch.charCodeAt(0) - 32);
    }
  }

  let checksum = symbols[0];
  for (let i = 1; i < symbols.length; i += 1) {
    checksum += i * symbols[i];
  }
  symbols.push(checksum % 103);
  symbols.push(106); // STOP

  const modules: boolean[] = [];
  for (const sym of symbols) {
    const pat = CODE128_PATTERNS[sym];
    for (let k = 0; k < pat.length; k += 1) {
      const width = pat.charCodeAt(k) - 48;
      const isDark = k % 2 === 0;
      for (let m = 0; m < width; m += 1) modules.push(isDark);
    }
  }
  return modules;
}

function encodeCode39Modules(payload: string): boolean[] {
  const full = `*${payload.toUpperCase()}*`;
  const modules: boolean[] = [];
  for (let idx = 0; idx < full.length; idx += 1) {
    const charIdx = CODE39_CHARS.indexOf(full[idx]);
    const mask = CODE39_BITS[charIdx];
    for (let b = 0; b < 9; b += 1) {
      const isWide = ((mask >> (8 - b)) & 1) === 1;
      const width = isWide ? 3 : 1;
      const isDark = b % 2 === 0;
      for (let m = 0; m < width; m += 1) modules.push(isDark);
    }
    if (idx < full.length - 1) modules.push(false);
  }
  return modules;
}

function renderSyntheticLabelImage(params: {
  width: number;
  height: number;
  barcodes: Array<{
    modules: boolean[];
    cx: number;
    cy: number;
    modulePx: number;
    barHeightPx: number;
    angleDeg?: number;
  }>;
  lightingGradient?: boolean;
}): { data: Uint8ClampedArray; width: number; height: number } {
  const { width, height, barcodes, lightingGradient = false } = params;
  const data = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const paperLuma = lightingGradient
        ? Math.round(115 + (130 * x) / Math.max(1, width - 1))
        : 245;
      let isInk = false;

      for (const bc of barcodes) {
        const rad = ((bc.angleDeg ?? 0) * Math.PI) / 180;
        const cosA = Math.cos(-rad);
        const sinA = Math.sin(-rad);
        const dx = x - bc.cx;
        const dy = y - bc.cy;
        const lx = dx * cosA - dy * sinA;
        const ly = dx * sinA + dy * cosA;

        const totalBarW = bc.modules.length * bc.modulePx;
        const quietPad = 12 * bc.modulePx;
        if (Math.abs(ly) <= bc.barHeightPx * 0.5 && Math.abs(lx) <= totalBarW * 0.5 + quietPad) {
          const bx = lx + totalBarW * 0.5;
          if (bx >= 0 && bx < totalBarW) {
            const modIdx = Math.floor(bx / bc.modulePx);
            if (bc.modules[modIdx]) {
              isInk = true;
              break;
            }
          }
        }
      }

      const luma = isInk ? (lightingGradient ? 28 : 16) : paperLuma;
      const p = (y * width + x) * 4;
      data[p] = luma;
      data[p + 1] = luma;
      data[p + 2] = luma;
      data[p + 3] = 255;
    }
  }

  return { data, width, height };
}

describe('shippingBarcodeParser — carrier barcode payload normalization', () => {
  it('parses UPS 1Z, strips USPS GS1-128 420+ZIP headers, and extracts FedEx 34-digit tail tracking numbers', () => {
    expect(parseShippingBarcode('1Z999AA10123456784')).toEqual({
      trackingNumber: '1Z999AA10123456784',
      carrier: 'UPS',
      rawBarcode: '1Z999AA10123456784',
      confidence: 100,
    });

    // 30-digit USPS GS1-128: 420 + 5-digit ZIP (90221) + 22-digit IMpb
    const usps30 = '420902219400111899562537843214';
    expect(stripUspsRoutingPrefix(usps30)).toBe('9400111899562537843214');
    const parsedUsps = parseShippingBarcode(usps30);
    expect(parsedUsps?.carrier).toBe('USPS');
    expect(parsedUsps?.trackingNumber).toBe('9400111899562537843214');

    // FNC1 (\x1d) delimited 34-digit USPS GS1-128 with 9-digit ZIP+4
    const uspsFnc1 = '420902211234\x1d9400111899562537843214';
    expect(parseShippingBarcode(uspsFnc1)?.trackingNumber).toBe('9400111899562537843214');

    // FedEx 34-digit linear barcode -> extracts last 12 digits
    const fedex34 = '9240251452585145236258749512003264';
    const parsedFedex = parseShippingBarcode(fedex34);
    expect(parsedFedex?.carrier).toBe('FedEx');
    expect(parsedFedex?.trackingNumber).toBe('749512003264');

    // Synthesized USPS tracking URL also strips 420+ZIP automatically
    const resolvedUsps = resolveTracking({ trackingNumber: usps30 });
    expect(resolvedUsps.carrier).toBe('USPS');
    expect(resolvedUsps.url).toBe(
      'https://tools.usps.com/go/TrackConfirmAction?tLabels=9400111899562537843214',
    );
  });

  it('rejects 8-digit and 12-digit 420+ZIP postal routing barcodes and picks master tracking on multi-barcode labels', () => {
    // 12-digit `420 + 9-digit ZIP+4` must NEVER be misidentified as a 12-digit FedEx tracking number!
    expect(parseShippingBarcode('42094107')).toBeNull();
    expect(parseShippingBarcode('420941071234')).toBeNull();

    const picked = selectBestShippingBarcode(['420941071234', '1Z999AA10123456784']);
    expect(picked?.carrier).toBe('UPS');
    expect(picked?.trackingNumber).toBe('1Z999AA10123456784');
  });

  it('extracts tracking numbers and carrier links from QR code tracking URLs', () => {
    const fromQrUrl = parseShippingBarcode(
      'https://tools.usps.com/go/TrackConfirmAction?tLabels=9202394653041557740945',
    );
    expect(fromQrUrl?.carrier).toBe('USPS');
    expect(fromQrUrl?.trackingNumber).toBe('9202394653041557740945');
    expect(fromQrUrl?.trackingUrl).toContain('tools.usps.com');
  });
});

describe('barcodeScanner — pixel-level 1D shipping label barcode decoding', () => {
  it('decodes multi-barcode UPS label (Code B -> Code C switch) while ignoring upper 420+ZIP routing barcode', () => {
    const img = renderSyntheticLabelImage({
      width: 900,
      height: 600,
      barcodes: [
        {
          modules: encodeCode128Modules('420941071234'),
          cx: 260,
          cy: 140,
          modulePx: 2.5,
          barHeightPx: 60,
        },
        {
          modules: encodeCode128Modules('1Z999AA10123456784'),
          cx: 450,
          cy: 400,
          modulePx: 3,
          barHeightPx: 90,
        },
      ],
    });

    const hit = scanShippingBarcodeFromImageData(img, 'photo');
    expect(hit?.carrier).toBe('UPS');
    expect(hit?.trackingNumber).toBe('1Z999AA10123456784');
  });

  it('decodes 30-digit USPS GS1-128 barcode under uneven shadow-to-glare lighting and strips 420+ZIP', () => {
    const img = renderSyntheticLabelImage({
      width: 1100,
      height: 420,
      lightingGradient: true,
      barcodes: [
        {
          modules: encodeCode128Modules('420902219400111899562537843214', {
            gs1Fnc1AtStart: true,
            fnc1BeforeIndex: 8,
          }),
          cx: 550,
          cy: 210,
          modulePx: 2.4,
          barHeightPx: 95,
        },
      ],
    });

    const hit = scanShippingBarcodeFromImageData(img, 'photo');
    expect(hit?.carrier).toBe('USPS');
    expect(hit?.trackingNumber).toBe('9400111899562537843214');
  });

  it('decodes 34-digit FedEx barcode when rotated 90 deg, upside-down 180 deg, or tilted 12 deg on a box', () => {
    const fedex34Modules = encodeCode128Modules('9240251452585145236258749512003264');

    const verticalImg = renderSyntheticLabelImage({
      width: 500,
      height: 1100,
      barcodes: [
        {
          modules: fedex34Modules,
          cx: 250,
          cy: 550,
          modulePx: 2.5,
          barHeightPx: 96,
          angleDeg: 90,
        },
      ],
    });
    expect(scanShippingBarcodeFromImageData(verticalImg, 'photo')?.trackingNumber).toBe(
      '749512003264',
    );

    const upsideDownImg = renderSyntheticLabelImage({
      width: 1100,
      height: 420,
      barcodes: [
        {
          modules: fedex34Modules,
          cx: 550,
          cy: 210,
          modulePx: 2.5,
          barHeightPx: 96,
          angleDeg: 180,
        },
      ],
    });
    expect(scanShippingBarcodeFromImageData(upsideDownImg, 'frame')?.trackingNumber).toBe(
      '749512003264',
    );

    const tiltedBoxImg = renderSyntheticLabelImage({
      width: 1200,
      height: 800,
      lightingGradient: true,
      barcodes: [
        {
          modules: fedex34Modules,
          cx: 620,
          cy: 430,
          modulePx: 2.5,
          barHeightPx: 110,
          angleDeg: 12,
        },
      ],
    });
    const tiltedHit = scanShippingBarcodeFromImageData(tiltedBoxImg, 'photo');
    expect(tiltedHit?.carrier).toBe('FedEx');
    expect(tiltedHit?.trackingNumber).toBe('749512003264');
  });

  it('decodes Code 39 OnTrac barcode and renders TrackingBarcodeScanButton + BarcodeScannerSheet cleanly', () => {
    const code39Img = renderSyntheticLabelImage({
      width: 1000,
      height: 360,
      barcodes: [
        {
          modules: encodeCode39Modules('C12345678901234'),
          cx: 500,
          cy: 180,
          modulePx: 2.6,
          barHeightPx: 85,
        },
      ],
    });
    const hit = scanShippingBarcodeFromImageData(code39Img, 'photo');
    expect(hit?.carrier).toBe('OnTrac');
    expect(hit?.trackingNumber).toBe('C12345678901234');

    const btnHtml = renderToStaticMarkup(
      createElement(TrackingBarcodeScanButton, {
        onDetected: () => undefined,
      }),
    );
    expect(btnHtml).toContain('data-testid="tracking-barcode-scan-btn"');

    const sheetHtml = renderToStaticMarkup(
      createElement(BarcodeScannerSheet, {
        open: true,
        onClose: () => undefined,
        onDetected: () => undefined,
      }),
    );
    expect(sheetHtml).toContain('data-testid="barcode-scanner-sheet"');
    expect(sheetHtml).toContain('data-testid="scan-barcode-from-image-btn"');
  });

  it('auto-fills blank tracking on drop-off photo upload and suggests 1-tap replacement when pre-filled', () => {
    const detected = {
      trackingNumber: '1Z999AA10123456784',
      carrier: 'UPS',
      rawBarcode: '1Z999AA10123456784',
      confidence: 100,
    };

    expect(resolveUploadedBarcodeAction('', detected)).toBe('auto_apply');
    expect(resolveUploadedBarcodeAction('   ', detected)).toBe('auto_apply');
    expect(resolveUploadedBarcodeAction('1z999aa10123456784', detected)).toBe('already_matches');
    expect(resolveUploadedBarcodeAction('9400111899562537843214', detected)).toBe(
      'suggest_replace',
    );

    const appliedHtml = renderToStaticMarkup(
      createElement(DropzoneBarcodeBanner, {
        state: { status: 'applied', result: detected },
        onAcceptSuggestion: () => undefined,
        onDismiss: () => undefined,
      }),
    );
    expect(appliedHtml).toContain('data-testid="dropzone-barcode-applied"');
    expect(appliedHtml).toContain('UPS');
    expect(appliedHtml).toContain('1Z999AA10123456784');

    const suggestedHtml = renderToStaticMarkup(
      createElement(DropzoneBarcodeBanner, {
        state: { status: 'suggested', result: detected },
        onAcceptSuggestion: () => undefined,
        onDismiss: () => undefined,
      }),
    );
    expect(suggestedHtml).toContain('data-testid="dropzone-barcode-suggested"');
    expect(suggestedHtml).toContain('1Z999AA10123456784');
  });
});
