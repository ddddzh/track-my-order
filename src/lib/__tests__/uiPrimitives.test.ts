import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../../i18n';
import {
  COMPLETED_OUTCOME_STYLES,
  QUICK_ACTION_BUTTON_STYLES,
  RETURN_STAGE_THEMES,
  S3D_FUTURE_OPACITY,
  S5A_COUNTDOWN_STYLES,
  SECTION_HEADER_PILL_STYLES,
  STEPPER_STAGE_STYLES,
  UNIT_CHIP_STYLES,
  hexToRgba,
} from '../stageStyles';
import {
  deriveDeliveryStepper,
  deriveOrderSectionSteppers,
  deriveReturnStepper,
  deriveUnitBreakdown,
} from '../statusEngine';
import { computeReturnWindow, evaluateS5aCountdown } from '../returnWindow';
import type { OrderRecord, ReturnRecord, ShipmentRecord } from '../../types/domain';
import { SectionHeaderA3 } from '../../components/ui/SectionHeaderA3';
import {
  CompletedOutcomeTag,
  MicroStepperLD1,
  MicroStepperStackLD1,
} from '../../components/ui/MicroStepperLD1';
import { FixedStatusSlots } from '../../components/ui/FixedStatusSlots';
import { HairlineStrip } from '../../components/ui/HairlineStrip';
import { UnitChipsC1 } from '../../components/ui/UnitChipsC1';
import { QuickActionButtonB54 } from '../../components/ui/QuickActionButtonB54';
import { StatusActionPill } from '../../components/ui/StatusActionPill';
import {
  TrackingLinkWithCopy,
  formatTruncatedTracking,
  handleTrackingCopyClick,
  stopTrackingActivationKeyDown,
  stopTrackingLinkClick,
} from '../../components/ui/TrackingLinkWithCopy';
import { ReturnCountdownS5a } from '../../components/ui/ReturnCountdownS5a';
import {
  InteractiveRow,
  RowChevronU2b,
  isEventFromNestedInteractive,
  shouldActivateRowClick,
  shouldActivateRowKeyDown,
  type MinimalElementNode,
} from '../../components/ui/RowChevronU2b';
import {
  ItemDecisionBadge,
  OrderStatusBadge,
  ReturnStatusBadge,
  ReturnWindowBadge,
  ShipmentStatusBadge,
  resolveOrderStatusTags,
} from '../../components/orders/StatusBadge';

const REPO_ROOT = resolve(__dirname, '../../..');

function hasNestedNativeButton(html: string): boolean {
  let depth = 0;
  const tagRe = /<\/?button\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(html)) !== null) {
    const token = match[0];
    if (token.startsWith('</')) {
      depth = Math.max(0, depth - 1);
    } else {
      depth += 1;
      if (depth > 1) return true;
    }
  }
  return false;
}

const EMOJI_RE = /\p{Extended_Pictographic}/u;

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    order_id: 'ord_test_1',
    merchant: 'nike.com',
    merchant_id: '',
    order_number: 'NK-100',
    title: 'nike.com | Dri-FIT Top',
    order_date: '2026-12-01',
    total_amount: 120,
    card: 'Amex Gold',
    payment_card_id: '',
    return_window_days: 30,
    return_window_anchor: 'delivery',
    return_deadline: '',
    status_override: '',
    attachments_folder_id: '',
    notes: '',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeShipment(overrides: Partial<ShipmentRecord> = {}): ShipmentRecord {
  return {
    shipment_id: 'shp_test_1',
    order_id: 'ord_test_1',
    label: 'Parcel 1',
    carrier: 'UPS',
    carrier_id: '',
    tracking_number: '1Z999AA10123456784',
    tracking_url: '',
    status: 'delivered',
    ship_date: '2026-12-02',
    deliver_date: '2026-12-04',
    notes: '',
    updated_at: '2026-12-04T00:00:00Z',
    ...overrides,
  };
}

function makeReturn(overrides: Partial<ReturnRecord> = {}): ReturnRecord {
  return {
    return_id: 'ret_test_1',
    order_id: 'ord_test_1',
    return_method: 'mail',
    status: 'pending',
    carrier: 'UPS',
    carrier_id: '',
    tracking_number: '',
    tracking_url: '',
    rma_number: '',
    refund_amount: null,
    requested_date: '',
    packed_date: '',
    ship_date: '',
    deliver_date: '',
    completed_date: '',
    refunded_date: '',
    notes: '',
    updated_at: '2026-12-05T00:00:00Z',
    ...overrides,
  };
}

afterEach(() => {
  useI18nStore.getState().setLocale('en');
});

describe('SectionHeaderA3 (locked A3 + F1 collapse + empty skeleton)', () => {
  it('renders A3 typography, monochrome SVG icon, semantic count pill, hairline, and F1 expanded/collapsed toggles', () => {
    const expandedHtml = renderToStaticMarkup(
      createElement(SectionHeaderA3, {
        title: 'Deliveries',
        count: 4,
        tone: 'deliveries',
        collapsible: true,
        collapsed: false,
        controlsId: 'sec-deliveries',
        onToggleCollapse: () => {},
      }),
    );

    expect(expandedHtml).toContain('font-size:12px');
    expect(expandedHtml).toContain('font-weight:600');
    expect(expandedHtml).toContain('color:#58585E');
    expect(expandedHtml).toContain('letter-spacing:0.08em');
    expect(expandedHtml).toContain('text-transform:uppercase');
    expect(expandedHtml).toContain(`background-color:${SECTION_HEADER_PILL_STYLES.deliveries.bg}`);
    expect(expandedHtml).toContain(`color:${SECTION_HEADER_PILL_STYLES.deliveries.text}`);
    expect(expandedHtml).toContain('>4<');
    expect(expandedHtml).toContain('data-a3-hairline="true"');
    expect(expandedHtml).toContain('aria-expanded="true"');
    expect(expandedHtml).toContain('aria-controls="sec-deliveries"');
    expect(expandedHtml).toContain('data-a3-collapse-chevron="true"');
    expect(expandedHtml).toContain('lucide-chevron-down');
    expect(expandedHtml).toContain('<svg');
    expect(expandedHtml).not.toContain('role="status"');
    expect(EMOJI_RE.test(expandedHtml)).toBe(false);
    expect(hasNestedNativeButton(expandedHtml)).toBe(false);

    // Collapsed state renders aria-expanded="false" and ChevronRight
    const collapsedHtml = renderToStaticMarkup(
      createElement(SectionHeaderA3, {
        title: 'Deliveries',
        count: 4,
        tone: 'deliveries',
        collapsible: true,
        collapsed: true,
        controlsId: 'sec-deliveries',
        onToggleCollapse: () => {},
      }),
    );
    expect(collapsedHtml).toContain('aria-expanded="false"');
    expect(collapsedHtml).toContain('lucide-chevron-right');
    expect(collapsedHtml).not.toContain('lucide-chevron-down');
  });

  it('renders 100% identical empty single-line skeleton with uniform icon fade, light-gray 0 pill, faint hairline, and NOTHING on right', () => {
    const html = renderToStaticMarkup(
      createElement(SectionHeaderA3, {
        title: 'Return Drop-off',
        count: 0,
        tone: 'return_dropoff',
        collapsible: true,
        collapsed: true,
        onToggleCollapse: () => {},
        rightSlot: createElement('span', null, 'Should Not Render'),
      }),
    );

    expect(html).toContain('data-a3-empty="true"');
    expect(html).toContain(`background-color:${SECTION_HEADER_PILL_STYLES.empty.bg}`);
    expect(html).toContain(`color:${SECTION_HEADER_PILL_STYLES.empty.text}`);
    expect(html).toContain('rgba(60, 60, 67, 0.06)');
    expect(html).toContain('>0<');
    expect(html).toContain('opacity-45');
    expect(html).toContain('<svg');
    // Strictly NOTHING on right: no chevron, no button, no All clear, no ✓, no rightSlot
    expect(html).not.toContain('data-a3-collapse-chevron');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('All clear');
    expect(html).not.toContain('✓');
    expect(html).not.toContain('Should Not Render');

    // Custom icon uses the exact same single fade rule (#A1A1AA only, no extra opacity-50 double fade)
    const customIconHtml = renderToStaticMarkup(
      createElement(SectionHeaderA3, {
        title: 'Deliveries',
        count: 0,
        tone: 'deliveries',
        icon: createElement('svg', { 'data-custom-icon': 'true' }),
      }),
    );
    expect(customIconHtml).toContain(`color:${SECTION_HEADER_PILL_STYLES.empty.iconColor}`);
    expect(customIconHtml).not.toContain('opacity-50');
  });

  it('never nests native <button> when collapsible header also renders an interactive rightSlot', () => {
    const html = renderToStaticMarkup(
      createElement(SectionHeaderA3, {
        title: 'NEEDS REVIEW',
        count: 2,
        tone: 'needs_review',
        collapsible: true,
        collapsed: false,
        onToggleCollapse: () => {},
        rightSlot: createElement('button', { type: 'button' }, 'Action'),
      }),
    );

    expect(hasNestedNativeButton(html)).toBe(false);
    expect(html).toContain('Action');
  });
});

describe('MicroStepperLD1, MicroStepperStackLD1, CompletedOutcomeTag & FixedStatusSlots (LD1+S1+S2a+S3d)', () => {
  it('renders 2-step Deliveries stepper with Truck SVG, S3d 22% future opacity, role=img, inner truncate span, and zero shadow', () => {
    const desc = deriveDeliveryStepper('ordered', 'en');
    const html = renderToStaticMarkup(
      createElement(MicroStepperLD1, { descriptor: desc, size: 'desktop' }),
    );

    expect(html).toContain('role="img"');
    expect(html).toContain(`aria-label="${desc.ariaLabel}"`);
    expect(html).not.toContain('role="status"');
    expect(html).toContain('data-ld1-icon="truck"');
    expect(html).toContain('lucide-truck');
    expect(html).toContain('w-[196px]');
    expect(html).toContain('w-[44px]');
    expect(html).toContain('w-[114px]');
    expect(html).toContain('rounded-[5px]');
    expect(html).toContain('shadow-none');
    expect(html).not.toContain('box-shadow');

    // F1 + F12: flex tag wraps text in inner <span class="min-w-0 truncate leading-[1.3]"> (no descender clipping)
    expect(html).toContain('<span class="min-w-0 truncate leading-[1.3]">Ordered</span>');
    expect(html).not.toContain('leading-none');

    // S2a active tag fill & text + S3d 22% future opacity on unreached in_transit step
    expect(html).toContain(`background-color:${STEPPER_STAGE_STYLES.delivery_ordered.tagBg}`);
    expect(html).toContain(`color:${STEPPER_STAGE_STYLES.delivery_ordered.tagText}`);
    const futureBlue = hexToRgba(STEPPER_STAGE_STYLES.delivery_in_transit.dotColor, S3D_FUTURE_OPACITY);
    expect(html).toContain(futureBlue);
  });

  it('renders 3-step Mail Return with Parcel Box SVG (NEVER envelope), S3d future dots, and mobile 38px/106px widths', () => {
    const desc = deriveReturnStepper(
      { return_method: 'mail', status: 'requested' },
      'en',
    )!;
    const html = renderToStaticMarkup(
      createElement(MicroStepperLD1, { descriptor: desc, size: 'mobile' }),
    );

    expect(html).toContain('role="img"');
    expect(html).not.toContain('role="status"');
    expect(html).toContain('data-ld1-icon="parcel_box"');
    expect(html).toContain('lucide-package');
    expect(html).not.toContain('lucide-mail');
    expect(html).toContain('w-[38px]');
    expect(html).toContain('w-[106px]');
    expect(html).toContain('data-ld1-rail="multi"');
    expect(html).toContain('data-step-key="pending_request" data-step-state="completed"');
    expect(html).toContain('data-step-key="requested" data-step-state="active"');
    expect(html).toContain('data-step-key="packed" data-step-state="future"');
    expect(html).toContain(STEPPER_STAGE_STYLES.return_dropoff_packed.futureColor);
    expect(html).toContain(`background-color:${STEPPER_STAGE_STYLES.return_dropoff_requested.tagBg}`);
    expect(html).toContain(`color:${STEPPER_STAGE_STYLES.return_dropoff_requested.tagText}`);
    expect(html).toContain('<span class="min-w-0 truncate leading-[1.3]">Requested</span>');
  });

  it('renders 1-step In-Store Return (S1) with Storefront SVG, centered single-node solid rail, and unified purple/indigo palette', () => {
    const dropoff = deriveReturnStepper(
      { return_method: 'in_store', status: 'pending' },
      'en',
    )!;
    const dropoffHtml = renderToStaticMarkup(
      createElement(MicroStepperLD1, { descriptor: dropoff, size: 'desktop' }),
    );
    expect(dropoffHtml).toContain('role="img"');
    expect(dropoffHtml).not.toContain('role="status"');
    expect(dropoffHtml).toContain('data-ld1-icon="storefront"');
    expect(dropoffHtml).toContain('lucide-store');
    expect(dropoffHtml).toContain('data-ld1-rail="single"');
    expect(dropoffHtml).toContain('w-[44px]');
    expect(dropoffHtml).toContain('background-color:#F3E8FF');
    expect(dropoffHtml).toContain('color:#7E22CE');
    expect(dropoffHtml).toContain('<span class="min-w-0 truncate leading-[1.3]">Pending Return</span>');

    const processing = deriveReturnStepper(
      { return_method: 'in_store', status: 'return_completed' },
      'en',
    )!;
    const processingHtml = renderToStaticMarkup(
      createElement(MicroStepperLD1, { descriptor: processing, size: 'mobile' }),
    );
    expect(processingHtml).toContain('data-ld1-icon="storefront"');
    expect(processingHtml).toContain('data-ld1-rail="single"');
    expect(processingHtml).toContain('w-[38px]');
    expect(processingHtml).toContain('background-color:#E0E7FF');
    expect(processingHtml).toContain('color:#4338CA');
    expect(processingHtml).toContain('<span class="min-w-0 truncate leading-[1.3]">Pending Refund</span>');
  });

  it('stacks Mail LD1 directly above Store LD1+S1 in MicroStepperStackLD1 and renders empty for 0-step sections', () => {
    const mail = deriveReturnStepper({ return_method: 'mail', status: 'packed' }, 'en')!;
    const store = deriveReturnStepper({ return_method: 'in_store', status: 'pending' }, 'en')!;

    // Pass reversed to verify defensive Mail-above-Store ordering
    const stackedHtml = renderToStaticMarkup(
      createElement(MicroStepperStackLD1, { steppers: [store, mail], size: 'desktop' }),
    );

    const mailIdx = stackedHtml.indexOf('data-ld1-channel="mail_return"');
    const storeIdx = stackedHtml.indexOf('data-ld1-channel="in_store_return"');
    expect(mailIdx).toBeGreaterThan(-1);
    expect(storeIdx).toBeGreaterThan(mailIdx);

    // 0-step Keep or Return returns empty markup
    const keepOrReturnSteppers = deriveOrderSectionSteppers(
      'keep_or_return',
      { inTransitUnits: 0, unboundReturnUnits: 0 },
      [makeReturn()],
      'en',
    );
    expect(
      renderToStaticMarkup(createElement(MicroStepperStackLD1, { steppers: keepOrReturnSteppers })),
    ).toBe('');
  });

  it('renders CompletedOutcomeTag with inner truncate span for all 5 outcomes (zero rail, zero shadow) plus backward-compatible FixedStatusSlots', () => {
    const outcomes = [
      'keep_all',
      'mail_return',
      'in_store_return',
      'mixed_return',
      'cancelled',
    ] as const;

    for (const outcome of outcomes) {
      const html = renderToStaticMarkup(
        createElement(CompletedOutcomeTag, { outcome, alignInStatusColumn: true, size: 'desktop' }),
      );
      expect(html).toContain(`data-completed-outcome="${outcome}"`);
      expect(html).toContain(`background-color:${COMPLETED_OUTCOME_STYLES[outcome].bg}`);
      expect(html).toContain(`color:${COMPLETED_OUTCOME_STYLES[outcome].text}`);
      expect(html).toContain('shadow-none');
      expect(html).toContain('<span class="min-w-0 truncate leading-[1.3]">');
      expect(html).not.toContain('leading-none');
      expect(html).not.toContain('data-ld1-rail');
      expect(html).not.toContain('role="status"');
    }

    const legacyHtml = renderToStaticMarkup(
      createElement(FixedStatusSlots, {
        slots: [
          { label: 'Transit', count: 2, bg: '#DBEAFE', text: '#1D4ED8' },
          { label: 'Keep', count: 0, bg: '#F2F3F6', text: '#52525B' },
        ],
      }),
    );
    expect(legacyHtml).toContain('Transit 2');
    expect(legacyHtml).toContain('Keep 0');
  });
});

describe('UnitChipsC1 (locked C1 selective accent vs quiet gray)', () => {
  it('renders Label ×N capsules with accent pastels for active states and quiet gray for Keep/Refunded', () => {
    const chips = deriveUnitBreakdown(
      {
        code: 'return_in_progress',
        activeUnits: 7,
        deliveredUndecidedUnits: 2,
        activeReturnUnits: 1,
        inTransitUnits: 1,
        unshippedUnits: 1,
        keptUnits: 1,
        refundedUnits: 1,
      },
      'en',
    );

    const html = renderToStaticMarkup(createElement(UnitChipsC1, { chips }));
    expect(html).toContain('rounded-full');
    expect(html).toContain('h-[21px]');
    expect(html).toContain('Pending');
    expect(html).toContain('×2');
    expect(html).toContain('Keep');
    expect(html).toContain('Refunded');
    expect(html).not.toContain('Kept');

    // Accent palette tokens
    expect(html).toContain(`background-color:${UNIT_CHIP_STYLES.pending.bg}`);
    expect(html).toContain(`background-color:${UNIT_CHIP_STYLES.return.bg}`);
    expect(html).toContain(`background-color:${UNIT_CHIP_STYLES.in_transit.bg}`);
    expect(html).toContain(`background-color:${UNIT_CHIP_STYLES.unshipped.bg}`);

    // Settled quiet gray tokens
    expect(html).toContain('background-color:#F2F3F6');
    expect(html).toContain('color:#71717A');
    expect(html).toContain('color:#52525B');
  });

  it('renders ×1 chip for single-item orders and returns empty markup for cancelled/empty orders', () => {
    const singleItem = deriveUnitBreakdown(
      {
        code: 'delivered_pending_decision',
        activeUnits: 1,
        deliveredUndecidedUnits: 1,
        activeReturnUnits: 0,
        inTransitUnits: 0,
        unshippedUnits: 0,
        keptUnits: 0,
        refundedUnits: 0,
      },
      'en',
    );
    expect(singleItem).toEqual([
      { kind: 'pending', label: 'Pending', count: 1, text: 'Pending ×1', emphasis: 'accent' },
    ]);
    const singleHtml = renderToStaticMarkup(createElement(UnitChipsC1, { chips: singleItem }));
    expect(singleHtml).toContain('data-c1-chip="pending"');
    expect(singleHtml).toContain('×1');

    const cancelled = deriveUnitBreakdown(
      {
        code: 'cancelled',
        activeUnits: 0,
        deliveredUndecidedUnits: 0,
        activeReturnUnits: 0,
        inTransitUnits: 0,
        unshippedUnits: 0,
        keptUnits: 0,
        refundedUnits: 0,
      },
      'en',
    );
    expect(cancelled).toEqual([]);
    expect(renderToStaticMarkup(createElement(UnitChipsC1, { chips: cancelled }))).toBe('');
  });
});

describe('QuickActionButtonB54 & StatusActionPill (locked B5-4 + LM mobile)', () => {
  it('renders pure-text rounded-[8px] B5-4 buttons with exact pastel tokens, >=40px mobile inline height, and zero icons/arrows', () => {
    const tones = ['green', 'blue', 'purple', 'indigo'] as const;
    for (const tone of tones) {
      const token = QUICK_ACTION_BUTTON_STYLES[tone];
      const html = renderToStaticMarkup(
        createElement(QuickActionButtonB54, {
          label: 'Keep All',
          tone,
          onClick: () => {},
        }),
      );

      expect(html).toContain('rounded-[8px]');
      expect(html).toContain('b54-btn');
      expect(html).toContain('min-h-[40px] md:min-h-[30px]');
      expect(html).toContain('active:translate-y-[1px]');
      expect(html).toContain(`--b54-bg:${token.bg}`);
      expect(html).toContain(`--b54-color:${token.color}`);
      expect(html).toContain(`--b54-border:${token.border}`);
      expect(html).toContain(`--b54-shadow:${token.boxShadow}`);
      expect(html).toContain('>Keep All<');
      // Pure text ONLY: no SVG icon, no → prefix
      expect(html).not.toContain('<svg');
      expect(html).not.toContain('→');
    }
  });

  it('supports LM 375px mobile 2-line (min-h-[45px]) and 1-line (min-h-[40px]) fixed 96px spanning layouts', () => {
    const html2 = renderToStaticMarkup(
      createElement(QuickActionButtonB54, {
        label: 'Delivered',
        tone: 'blue',
        layout: 'mobile-2line',
        onClick: () => {},
      }),
    );
    expect(html2).toContain('w-[96px]');
    expect(html2).toContain('shrink-0');
    expect(html2).toContain('self-stretch');
    expect(html2).toContain('min-h-[45px]');

    const html1 = renderToStaticMarkup(
      createElement(QuickActionButtonB54, {
        label: 'Keep All',
        tone: 'green',
        layout: 'mobile-1line',
        onClick: () => {},
      }),
    );
    expect(html1).toContain('w-[96px]');
    expect(html1).toContain('shrink-0');
    expect(html1).toContain('self-stretch');
    expect(html1).toContain('min-h-[40px]');
  });

  it('stops event propagation on click and Enter/Space keyDown', () => {
    const onClick = vi.fn();
    const element = QuickActionButtonB54({
      label: 'Mailed',
      tone: 'purple',
      onClick,
    });

    const stopClick = vi.fn();
    element.props.onClick({ stopPropagation: stopClick });
    expect(stopClick).toHaveBeenCalledTimes(1);
    expect(onClick).toHaveBeenCalledTimes(1);

    const stopKey = vi.fn();
    element.props.onKeyDown({ key: 'Enter', stopPropagation: stopKey });
    expect(stopKey).toHaveBeenCalledTimes(1);
  });

  it('routes both tone and legacy actionBg/actionColor StatusActionPill callers through B5-4 tonal CSS vars with >=40px mobile target', () => {
    // Explicit tone mode
    const toneHtml = renderToStaticMarkup(
      createElement(StatusActionPill, {
        statusLabel: 'Packed',
        actionLabel: 'Mark Mailed',
        tone: 'purple',
        onAction: () => {},
      }),
    );
    expect(toneHtml).toContain('b54-btn');
    expect(toneHtml).toContain('min-h-[40px] md:min-h-[28px]');
    expect(toneHtml).toContain(`--b54-bg:${QUICK_ACTION_BUTTON_STYLES.purple.bg}`);
    expect(toneHtml).toContain(`--b54-border:${QUICK_ACTION_BUTTON_STYLES.purple.border}`);
    expect(toneHtml).toContain(`--b54-shadow:${QUICK_ACTION_BUTTON_STYLES.purple.boxShadow}`);
    expect(toneHtml).not.toContain('→');

    // Legacy actionBg/actionColor mode (ShipmentDetailSheet / ReturnDetailSheet / OrderDetailSheet)
    const legacyActiveHtml = renderToStaticMarkup(
      createElement(StatusActionPill, {
        statusLabel: 'Shipped',
        actionLabel: 'Mark Delivered',
        actionBg: '#BFDBFE',
        actionColor: '#1D4ED8',
        onAction: () => {},
      }),
    );
    expect(legacyActiveHtml).toContain('b54-btn');
    expect(legacyActiveHtml).toContain('min-h-[40px] md:min-h-[28px]');
    expect(legacyActiveHtml).toContain('--b54-bg:#BFDBFE');
    expect(legacyActiveHtml).toContain('--b54-color:#1D4ED8');
    expect(legacyActiveHtml).toContain(`--b54-border:1px solid ${hexToRgba('#1D4ED8', 0.14)}`);
    expect(legacyActiveHtml).toContain(hexToRgba('#1D4ED8', 0.22));
    expect(legacyActiveHtml).toContain('0 2px 4px rgba(0,0,0,0.04)');
    expect(legacyActiveHtml).not.toContain('→');

    const settledHtml = renderToStaticMarkup(
      createElement(StatusActionPill, {
        statusLabel: 'Refunded',
        actionBg: '#D6D6DE',
        actionColor: '#48484A',
        settled: true,
      }),
    );
    expect(settledHtml).toContain('Refunded');
    expect(settledHtml).toContain('<svg');
    expect(settledHtml).not.toContain('✓');

    // Action-only mode omits redundant prefix badge when statusLabel is omitted
    const actionOnlyHtml = renderToStaticMarkup(
      createElement(StatusActionPill, {
        actionLabel: 'Keep All',
        actionBg: '#FDE68A',
        actionColor: '#92400E',
        onAction: () => {},
      }),
    );
    expect(actionOnlyHtml).toContain('>Keep All<');
    expect(actionOnlyHtml).not.toContain('data-status-action-prefix="true"');
  });
});

describe('TrackingLinkWithCopy (locked U4b integrated pill & smart middle truncation)', () => {
  it('middle-truncates long tracking numbers linearly for any maxChars and guards NaN/Infinity/negative', () => {
    expect(formatTruncatedTracking('1Z999AA10123456784')).toBe('1Z999…6784');
    expect(formatTruncatedTracking('9400111899223456789012')).toBe('94001…9012');
    expect(formatTruncatedTracking('ABC12345')).toBe('ABC12345');
    expect(formatTruncatedTracking('1234567890')).toBe('1234567890');
    expect(formatTruncatedTracking('794644790132', 12)).toBe('794644790132');
    expect(formatTruncatedTracking('1234567890', 9)).toBe('1234…7890');
    // F3: maxChars > 14 expands prefix proportionally instead of capping at 5
    expect(formatTruncatedTracking('123456789012345678901', 20)).toBe('123456789012345…8901');
    expect(formatTruncatedTracking('123456789012345678901', 20)).toHaveLength(20);
    // F3: non-finite / negative guards
    expect(formatTruncatedTracking('1Z999AA10123456784', Number.NaN)).toBe('1Z999…6784');
    expect(formatTruncatedTracking('1Z999AA10123456784', Number.POSITIVE_INFINITY)).toBe(
      '1Z999AA10123456784',
    );
    expect(formatTruncatedTracking('1Z999AA10123456784', -5)).toBe('1Z…84');
    expect(formatTruncatedTracking('   ')).toBe('');
  });

  it('defaults truncate=false so detail sheets show full numbers on touch, and enables U4b middle truncation when truncate=true', () => {
    // F2: default preserves full tracking number with break-all
    const detailHtml = renderToStaticMarkup(
      createElement(TrackingLinkWithCopy, {
        carrier: 'UPS',
        trackingNumber: '1Z999AA10123456784',
      }),
    );
    expect(detailHtml).toContain('u4b-pill');
    expect(detailHtml).toContain('1Z999AA10123456784');
    expect(detailHtml).toContain('break-all');
    expect(detailHtml).not.toContain('1Z999…6784');

    // Compact list row opt-in (URL link branch): U4b truncated pill + bounded carrier + expanded hit-area copy button
    const listHtml = renderToStaticMarkup(
      createElement(TrackingLinkWithCopy, {
        carrier: 'UPS',
        trackingNumber: '1Z999AA10123456784',
        truncate: true,
      }),
    );
    expect(listHtml).toContain('u4b-pill');
    expect(listHtml).toContain('1Z999…6784');
    expect(listHtml).toContain('title="1Z999AA10123456784"');
    expect(listHtml).toContain('href="https://www.ups.com/track?tracknum=1Z999AA10123456784"');
    // F4 + F12: carrier is bounded & truncatable with leading-[1.3] so descenders never clip
    expect(listHtml).toContain('max-w-[96px] truncate leading-[1.3]');
    expect(listHtml).toContain('overflow-hidden');
    expect(listHtml).not.toContain('leading-none');
    // F5: copy button meets >=24px visual + expanded mobile touch hit area via after:-inset-*
    expect(listHtml).toContain('data-u4b-copy="true"');
    expect(listHtml).toContain('min-h-[24px] min-w-[28px]');
    expect(listHtml).toContain('after:-inset-y-2');
    expect(listHtml).toContain('lucide-copy');
    expect(listHtml).not.toContain('>Copy<');

    // F4 + F12: long Unicode/custom carrier (non-URL span branch) is bounded & truncated with leading-[1.3]
    const longCarrierHtml = renderToStaticMarkup(
      createElement(TrackingLinkWithCopy, {
        carrier: '超长国际特快专递承运商名称',
        trackingNumber: 'CUSTOM1234567890',
        truncate: true,
      }),
    );
    expect(longCarrierHtml).toContain('max-w-[96px] truncate leading-[1.3]');
    expect(longCarrierHtml).toContain('overflow-hidden');
    expect(longCarrierHtml).not.toContain('leading-none');
    expect(longCarrierHtml).toContain('CUSTO…7890');
  });

  it('preserves existing caller props (seq, customLabel, framed=false, no-tracking fallback)', () => {
    const withSeq = renderToStaticMarkup(
      createElement(TrackingLinkWithCopy, {
        seq: 2,
        customLabel: 'Box B',
        carrier: 'FedEx',
        trackingNumber: '123456789012345',
        linkColor: '#1D4ED8',
        compact: true,
        truncate: true,
      }),
    );
    expect(withSeq).toContain('#2');
    expect(withSeq).toContain('<span class="min-w-0 truncate leading-[1.3]">Box B</span>');
    expect(withSeq).toContain('FedEx');
    expect(withSeq).toContain('12345…2345');

    const unframed = renderToStaticMarkup(
      createElement(TrackingLinkWithCopy, {
        carrier: 'USPS',
        trackingNumber: '9400111899223456789012',
        framed: false,
        truncate: true,
      }),
    );
    expect(unframed).toContain('data-u4b-framed="false"');
    expect(unframed).toContain('94001…9012');
    expect(unframed).toContain('min-h-[24px] min-w-[24px]');
    expect(unframed).toContain('after:-inset-2');

    const empty = renderToStaticMarkup(createElement(TrackingLinkWithCopy, {}));
    expect(empty).toContain('No tracking #');
    expect(empty).not.toContain('data-u4b-copy');
  });

  it('calls stopPropagation on tracking link click, activation keys, and copy button click', async () => {
    const stopLink = vi.fn();
    stopTrackingLinkClick({ stopPropagation: stopLink });
    expect(stopLink).toHaveBeenCalledTimes(1);

    const stopEnter = vi.fn();
    stopTrackingActivationKeyDown({ key: 'Enter', stopPropagation: stopEnter });
    expect(stopEnter).toHaveBeenCalledTimes(1);

    const stopSpace = vi.fn();
    stopTrackingActivationKeyDown({ key: ' ', stopPropagation: stopSpace });
    expect(stopSpace).toHaveBeenCalledTimes(1);

    const stopTab = vi.fn();
    stopTrackingActivationKeyDown({ key: 'Tab', stopPropagation: stopTab });
    expect(stopTab).not.toHaveBeenCalled();

    const stopCopy = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    const onCopied = vi.fn();
    const ok = await handleTrackingCopyClick(
      { stopPropagation: stopCopy },
      '1Z999AA10123456784',
      writeText,
      onCopied,
    );
    expect(ok).toBe(true);
    expect(stopCopy).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith('1Z999AA10123456784');
    expect(onCopied).toHaveBeenCalledTimes(1);
  });
});

describe('ReturnCountdownS5a (locked S5a tiers & needsReturnAction gating)', () => {
  const nowMs = Date.UTC(2026, 11, 12, 12, 0, 0); // 2026-12-12
  const needsActionSummary = {
    isSettled: false,
    deliveredUndecidedUnits: 1,
    unboundReturnUnits: 0,
    dropoffReturnCount: 0,
  };

  it('renders >10d plenty tier as soft green plain text + thin SVG clock with NO background capsule', () => {
    const order = makeOrder({ return_deadline: '2027-01-27' }); // +46d
    const windowInfo = computeReturnWindow(order, [makeShipment()], nowMs, 'en');
    const html = renderToStaticMarkup(
      createElement(ReturnCountdownS5a, { windowInfo, summary: needsActionSummary }),
    );

    expect(html).toContain('data-s5a-tier="plenty"');
    expect(html).toContain('data-s5a-capsule="false"');
    expect(html).toContain('46d left');
    expect(html).toContain(`color:${S5A_COUNTDOWN_STYLES.plenty.text}`);
    expect(html).toContain('lucide-clock');
    expect(html).not.toContain('rounded-full');
    expect(html).not.toContain('background-color:');
    expect(html).not.toContain('role="status"');
  });

  it('renders 1-10d urgent tier as amber capsule and <=0d expired tier as red capsule with thin SVG clock', () => {
    const urgentOrder = makeOrder({ return_deadline: '2026-12-15' }); // +3d
    const urgentInfo = computeReturnWindow(urgentOrder, [], nowMs, 'en');
    const urgentHtml = renderToStaticMarkup(
      createElement(ReturnCountdownS5a, { windowInfo: urgentInfo, summary: needsActionSummary }),
    );

    expect(urgentHtml).toContain('data-s5a-tier="urgent"');
    expect(urgentHtml).toContain('data-s5a-capsule="true"');
    expect(urgentHtml).toContain('3d left');
    expect(urgentHtml).toContain(`background-color:${S5A_COUNTDOWN_STYLES.urgent.bg}`);
    expect(urgentHtml).toContain(`color:${S5A_COUNTDOWN_STYLES.urgent.text}`);
    expect(urgentHtml).toContain('rounded-full');
    expect(urgentHtml).toContain('lucide-clock');

    const overdueOrder = makeOrder({ return_deadline: '2026-12-10' }); // -2d
    const overdueInfo = computeReturnWindow(overdueOrder, [], nowMs, 'en');
    const overdueHtml = renderToStaticMarkup(
      createElement(ReturnCountdownS5a, { windowInfo: overdueInfo, summary: needsActionSummary }),
    );

    expect(overdueHtml).toContain('data-s5a-tier="expired"');
    expect(overdueHtml).toContain('data-s5a-capsule="true"');
    expect(overdueHtml).toContain('2d over');
    expect(overdueHtml).toContain(`background-color:${S5A_COUNTDOWN_STYLES.expired.bg}`);
    expect(overdueHtml).toContain(`color:${S5A_COUNTDOWN_STYLES.expired.text}`);

    // Chinese locale check via pre-evaluated countdown prop
    const zhCountdown = evaluateS5aCountdown(urgentInfo, needsActionSummary, 'zh-CN');
    const zhHtml = renderToStaticMarkup(
      createElement(ReturnCountdownS5a, { countdown: zhCountdown }),
    );
    expect(zhHtml).toContain('剩 3 天');
  });

  it('renders null (empty markup) when gated off by needsReturnAction', () => {
    const order = makeOrder({ return_deadline: '2026-12-15' });
    const windowInfo = computeReturnWindow(order, [], nowMs, 'en');
    const settledHtml = renderToStaticMarkup(
      createElement(ReturnCountdownS5a, {
        windowInfo,
        summary: {
          isSettled: true,
          deliveredUndecidedUnits: 0,
          unboundReturnUnits: 0,
          dropoffReturnCount: 0,
        },
      }),
    );
    expect(settledHtml).toBe('');

    const inTransitOnlyHtml = renderToStaticMarkup(
      createElement(ReturnCountdownS5a, {
        windowInfo,
        summary: {
          isSettled: false,
          deliveredUndecidedUnits: 0,
          unboundReturnUnits: 0,
          dropoffReturnCount: 0,
        },
      }),
    );
    expect(inTransitOnlyHtml).toBe('');
  });
});

describe('RowChevronU2b & InteractiveRow (locked U2b + zero nested <button>)', () => {
  it('renders accessible <div role="button" tabIndex={0}> wrapping nested buttons without nesting <button> inside <button>', () => {
    const html = renderToStaticMarkup(
      createElement(
        InteractiveRow,
        {
          onActivate: () => {},
          ariaLabel: 'Open Nike order',
        },
        createElement('span', null, 'nike.com | Dri-FIT Top'),
        createElement(TrackingLinkWithCopy, {
          carrier: 'UPS',
          trackingNumber: '1Z999AA10123456784',
          truncate: true,
        }),
        createElement(QuickActionButtonB54, {
          label: 'Keep All',
          tone: 'green',
          onClick: () => {},
        }),
        createElement(RowChevronU2b),
      ),
    );

    expect(html).toContain('<div');
    expect(html).toContain('role="button"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('group cursor-pointer');
    expect(html).toContain('md:group-hover:translate-x-0.5');
    expect(html).toContain('md:group-hover:text-[#007AFF]');
    expect(html).toContain('lucide-chevron-right');
    expect(html).not.toContain('tap to review');
    expect(hasNestedNativeButton(html)).toBe(false);
  });

  it('wires InteractiveRow own onClick/onKeyDown handlers (Enter/Space preventDefault) and disables hover group & activation when disabled', () => {
    const rowNode: MinimalElementNode = {
      tagName: 'DIV',
      getAttribute: (name) => (name === 'role' ? 'button' : null),
      parentElement: null,
    };
    const innerBtn: MinimalElementNode = {
      tagName: 'BUTTON',
      getAttribute: () => null,
      parentElement: rowNode,
    };

    const onActivate = vi.fn();
    const enabledEl = InteractiveRow({
      onActivate,
      ariaLabel: 'Open order',
      children: createElement(RowChevronU2b),
    });

    expect(enabledEl.props.tabIndex).toBe(0);
    expect(enabledEl.props['aria-disabled']).toBeUndefined();
    expect(enabledEl.props.className).toContain('group cursor-pointer');

    // Click on row activates; click on nested button does not
    enabledEl.props.onClick({ defaultPrevented: false, target: rowNode, currentTarget: rowNode });
    expect(onActivate).toHaveBeenCalledTimes(1);
    enabledEl.props.onClick({ defaultPrevented: false, target: innerBtn, currentTarget: rowNode });
    expect(onActivate).toHaveBeenCalledTimes(1);

    // Space & Enter call preventDefault() and onActivate()
    const preventSpace = vi.fn();
    enabledEl.props.onKeyDown({
      key: ' ',
      defaultPrevented: false,
      target: rowNode,
      currentTarget: rowNode,
      preventDefault: preventSpace,
    });
    expect(preventSpace).toHaveBeenCalledTimes(1);
    expect(onActivate).toHaveBeenCalledTimes(2);

    const preventEnter = vi.fn();
    enabledEl.props.onKeyDown({
      key: 'Enter',
      defaultPrevented: false,
      target: rowNode,
      currentTarget: rowNode,
      preventDefault: preventEnter,
    });
    expect(preventEnter).toHaveBeenCalledTimes(1);
    expect(onActivate).toHaveBeenCalledTimes(3);

    // Disabled state: tabIndex=-1, aria-disabled=true, NO `group` hover class, blocks click & keys
    const disabledActivate = vi.fn();
    const disabledEl = InteractiveRow({
      onActivate: disabledActivate,
      disabled: true,
      children: createElement(RowChevronU2b),
    });

    expect(disabledEl.props.tabIndex).toBe(-1);
    expect(disabledEl.props['aria-disabled']).toBe(true);
    expect(disabledEl.props.className).not.toMatch(/\bgroup\b/);

    const preventDisabled = vi.fn();
    disabledEl.props.onClick({ defaultPrevented: false, target: rowNode, currentTarget: rowNode });
    disabledEl.props.onKeyDown({
      key: 'Enter',
      defaultPrevented: false,
      target: rowNode,
      currentTarget: rowNode,
      preventDefault: preventDisabled,
    });
    expect(disabledActivate).not.toHaveBeenCalled();
    expect(preventDisabled).not.toHaveBeenCalled();
  });

  it('ignores clicks and keyboard events originating from nested interactive descendants', () => {
    const rowNode: MinimalElementNode = {
      tagName: 'DIV',
      getAttribute: (name) => (name === 'role' ? 'button' : null),
      parentElement: null,
    };
    const titleSpan: MinimalElementNode = {
      tagName: 'SPAN',
      getAttribute: () => null,
      parentElement: rowNode,
    };
    const innerBtn: MinimalElementNode = {
      tagName: 'BUTTON',
      getAttribute: () => null,
      parentElement: rowNode,
    };
    const svgInsideBtn: MinimalElementNode = {
      tagName: 'SVG',
      getAttribute: () => null,
      parentElement: innerBtn,
    };
    const textInsideBtn: MinimalElementNode = {
      parentNode: innerBtn,
    };
    const innerLink: MinimalElementNode = {
      tagName: 'A',
      getAttribute: () => null,
      parentElement: rowNode,
    };
    const customIgnored: MinimalElementNode = {
      tagName: 'DIV',
      getAttribute: (name) => (name === 'data-row-ignore-activate' ? 'true' : null),
      parentElement: rowNode,
    };

    expect(isEventFromNestedInteractive(rowNode, rowNode)).toBe(false);
    expect(isEventFromNestedInteractive(titleSpan, rowNode)).toBe(false);
    expect(
      shouldActivateRowClick({
        defaultPrevented: false,
        target: titleSpan,
        currentTarget: rowNode,
      }),
    ).toBe(true);
    expect(
      shouldActivateRowKeyDown({
        key: 'Enter',
        defaultPrevented: false,
        target: rowNode,
        currentTarget: rowNode,
      }),
    ).toBe(true);
    expect(
      shouldActivateRowKeyDown({
        key: ' ',
        defaultPrevented: false,
        target: rowNode,
        currentTarget: rowNode,
      }),
    ).toBe(true);

    expect(isEventFromNestedInteractive(innerBtn, rowNode)).toBe(true);
    expect(isEventFromNestedInteractive(svgInsideBtn, rowNode)).toBe(true);
    expect(isEventFromNestedInteractive(textInsideBtn, rowNode)).toBe(true);
    expect(isEventFromNestedInteractive(innerLink, rowNode)).toBe(true);
    expect(isEventFromNestedInteractive(customIgnored, rowNode)).toBe(true);
    expect(
      shouldActivateRowClick({
        defaultPrevented: false,
        target: svgInsideBtn,
        currentTarget: rowNode,
      }),
    ).toBe(false);
    expect(
      shouldActivateRowKeyDown({
        key: 'Enter',
        defaultPrevented: false,
        target: innerBtn,
        currentTarget: rowNode,
      }),
    ).toBe(false);

    expect(
      shouldActivateRowKeyDown({
        key: 'Tab',
        defaultPrevented: false,
        target: rowNode,
        currentTarget: rowNode,
      }),
    ).toBe(false);
    expect(
      shouldActivateRowKeyDown({
        key: 'Enter',
        metaKey: true,
        defaultPrevented: false,
        target: rowNode,
        currentTarget: rowNode,
      }),
    ).toBe(false);
    expect(
      shouldActivateRowClick({
        defaultPrevented: true,
        target: rowNode,
        currentTarget: rowNode,
      }),
    ).toBe(false);
  });
});

describe('StatusBadge.tsx alignment with stageStyles.ts', () => {
  it('uses unified stageStyles palette tokens across all exported status badges and S5a transparent >10d ReturnWindowBadge', () => {
    const orderHtml = renderToStaticMarkup(
      createElement(OrderStatusBadge, { code: 'in_transit', label: 'In Transit' }),
    );
    expect(orderHtml).toContain(`background-color:${STEPPER_STAGE_STYLES.delivery_in_transit.tagBg}`);
    expect(orderHtml).toContain(`color:${STEPPER_STAGE_STYLES.delivery_in_transit.tagText}`);

    const shpHtml = renderToStaticMarkup(
      createElement(ShipmentStatusBadge, { status: 'shipped' }),
    );
    expect(shpHtml).toContain(`background-color:${STEPPER_STAGE_STYLES.delivery_in_transit.tagBg}`);

    const decHtml = renderToStaticMarkup(
      createElement(ItemDecisionBadge, { decision: 'return' }),
    );
    expect(decHtml).toContain(`background-color:${UNIT_CHIP_STYLES.return.bg}`);

    const retHtml = renderToStaticMarkup(
      createElement(ReturnStatusBadge, { status: 'shipped' }),
    );
    expect(retHtml).toContain(`background-color:${RETURN_STAGE_THEMES.shipped.pillBg}`);
    expect(retHtml).toContain(`color:${RETURN_STAGE_THEMES.shipped.pillText}`);

    const nowMs = Date.UTC(2026, 11, 12, 12, 0, 0);
    // F7: >10d normal renders S5a plain green text + thin Clock SVG with NO background capsule
    const plentyInfo = computeReturnWindow(
      makeOrder({ return_deadline: '2027-01-27' }),
      [],
      nowMs,
      'en',
    );
    const plentyHtml = renderToStaticMarkup(createElement(ReturnWindowBadge, { info: plentyInfo }));
    expect(plentyHtml).toContain(`color:${S5A_COUNTDOWN_STYLES.plenty.text}`);
    expect(plentyHtml).toContain('lucide-clock');
    expect(plentyHtml).not.toContain('rounded-full');
    expect(plentyHtml).not.toContain('background-color:');

    const urgentInfo = computeReturnWindow(
      makeOrder({ return_deadline: '2026-12-15' }),
      [],
      nowMs,
      'en',
    );
    const urgentHtml = renderToStaticMarkup(createElement(ReturnWindowBadge, { info: urgentInfo }));
    expect(urgentHtml).toContain(`background-color:${S5A_COUNTDOWN_STYLES.urgent.bg}`);
    expect(urgentHtml).toContain(`color:${S5A_COUNTDOWN_STYLES.urgent.text}`);
    expect(urgentHtml).toContain('lucide-clock');
  });

  it('renders combined order status labels (e.g. Delivered · Decide, Settled · Partial Refund) as independent tags', () => {
    const enDecideHtml = renderToStaticMarkup(
      createElement(OrderStatusBadge, {
        code: 'delivered_pending_decision',
        label: 'Delivered · Decide',
      }),
    );
    expect(enDecideHtml.match(/data-order-status-tag="true"/g)).toHaveLength(2);
    expect(enDecideHtml).toContain('>Delivered<');
    expect(enDecideHtml).toContain('>Decide<');
    expect(enDecideHtml).not.toContain('·');
    expect(enDecideHtml).toContain(`background-color:${COMPLETED_OUTCOME_STYLES.keep_all.bg}`);
    expect(enDecideHtml).toContain(`background-color:${UNIT_CHIP_STYLES.pending.bg}`);

    const zhDecideTags = resolveOrderStatusTags('delivered_pending_decision', '已送达 · 待决定');
    expect(zhDecideTags.map((t) => t.label)).toEqual(['已送达', '待决定']);

    const settledHtml = renderToStaticMarkup(
      createElement(OrderStatusBadge, {
        code: 'settled_partial_return_refunded',
        label: 'Settled · Partial Refund',
      }),
    );
    expect(settledHtml.match(/data-order-status-tag="true"/g)).toHaveLength(2);
    expect(settledHtml).toContain('>Settled<');
    expect(settledHtml).toContain('>Partial Refund<');
    expect(settledHtml).not.toContain('·');
    expect(settledHtml).toContain(`background-color:${SECTION_HEADER_PILL_STYLES.empty.bg}`);
    expect(settledHtml).toContain(`background-color:${COMPLETED_OUTCOME_STYLES.mail_return.bg}`);

    // Single-status labels still render a single tag without wrapper
    const singleHtml = renderToStaticMarkup(
      createElement(OrderStatusBadge, { code: 'in_transit', label: 'In Transit' }),
    );
    expect(singleHtml.match(/data-order-status-tag="true"/g)).toHaveLength(1);
    expect(singleHtml).not.toContain('data-order-status-badges="true"');
  });
});

describe('HairlineStrip empty cell filtering', () => {
  it('omits empty strings, whitespace strings, booleans, null, and undefined without rendering blank cells', () => {
    const emptyVariant = '';
    const emptySku = '   ';
    const html = renderToStaticMarkup(
      createElement(HairlineStrip, {
        items: [
          emptyVariant && createElement('span', null, emptyVariant),
          emptySku,
          null,
          undefined,
          false,
          true,
          createElement('span', null, 'L'),
          createElement('span', null, '#1 FedEx'),
        ],
      }),
    );

    const cellMatches = html.match(/data-hairline-cell="true"/g) ?? [];
    expect(cellMatches).toHaveLength(2);
    expect(html).toContain('>L<');
    expect(html).toContain('>#1 FedEx<');

    // Returns empty markup when all items are empty/falsy
    expect(
      renderToStaticMarkup(
        createElement(HairlineStrip, {
          items: ['', '  ', null, undefined, false],
        }),
      ),
    ).toBe('');
  });
});

describe('Component 3 static invariant checks (zero role=status, zero emojis, CSS tokens)', () => {
  const COMPONENT3_FILES = [
    'src/components/ui/SectionHeaderA3.tsx',
    'src/components/ui/MicroStepperLD1.tsx',
    'src/components/ui/FixedStatusSlots.tsx',
    'src/components/ui/UnitChipsC1.tsx',
    'src/components/ui/QuickActionButtonB54.tsx',
    'src/components/ui/StatusActionPill.tsx',
    'src/components/ui/TrackingLinkWithCopy.tsx',
    'src/components/ui/ReturnCountdownS5a.tsx',
    'src/components/ui/RowChevronU2b.tsx',
    'src/components/orders/StatusBadge.tsx',
  ];

  it('contains zero role="status", zero emojis, zero Mail envelope imports, and zero "tap to review" strings', () => {
    const stripComments = (src: string) =>
      src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

    for (const relPath of COMPONENT3_FILES) {
      const content = readFileSync(resolve(REPO_ROOT, relPath), 'utf8');
      const codeOnly = stripComments(content);
      expect(EMOJI_RE.test(content), `${relPath} must not contain emojis`).toBe(false);
      expect(codeOnly, `${relPath} must not set role="status"`).not.toMatch(/role\s*=\s*["']status["']/);
      expect(codeOnly.toLowerCase(), `${relPath} must not render "tap to review"`).not.toContain(
        'tap to review',
      );
      expect(codeOnly, `${relPath} must not import Mail envelope icon`).not.toMatch(
        /\bMail\b\s*[,}]/,
      );
    }
  });

  it('defines .b54-btn, .u4b-pill, and .interactive-row utilities in src/index.css without unused :root duplicates', () => {
    const css = readFileSync(resolve(REPO_ROOT, 'src/index.css'), 'utf8');
    expect(css).toContain('.b54-btn');
    expect(css).toContain('var(--b54-bg)');
    expect(css).toContain('var(--b54-shadow)');
    expect(css).toContain('transform: translateY(1px)');
    expect(css).toContain('.u4b-pill');
    expect(css).toContain('.interactive-row');
    // F9: dead unused :root vars removed
    expect(css).not.toContain('--a3-header-color');
    expect(css).not.toContain('--ld1-column-desktop');
    expect(css).not.toContain('--b54-mobile-width');
  });
});
