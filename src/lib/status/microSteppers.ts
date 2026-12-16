import { fmt, getDict, type Locale } from '../../i18n';
import type { ReturnRecord, ReturnStatus } from '../../types/domain';
import type { StepperPaletteKey } from '../stageStyles';
import {
  isDropoffReturnStatus,
  isProcessingReturnStatus,
  isReturnSettled,
  type ExtendedOrderSummary,
} from './orderSummary';

export type OrdersSectionKey =
  | 'deliveries'
  | 'keep_or_return'
  | 'return_dropoff'
  | 'return_processing'
  | 'completed';

export const ORDERS_SECTION_ORDER: readonly OrdersSectionKey[] = [
  'deliveries',
  'keep_or_return',
  'return_dropoff',
  'return_processing',
  'completed',
];

export type StepperChannel = 'delivery' | 'mail_return' | 'in_store_return';
export type StepperIconKind = 'truck' | 'parcel_box' | 'storefront';

type StepperStepKey =
  | 'ordered'
  | 'in_transit'
  | 'pending_request'
  | 'requested'
  | 'packed'
  | 'pending_return'
  | 'delivered'
  | 'processed'
  | 'pending_refund';

type StepperStepState = 'completed' | 'active' | 'future';

interface MicroStepperStep {
  key: StepperStepKey;
  paletteKey: StepperPaletteKey;
  label: string;
  state: StepperStepState;
}

export interface MicroStepperDescriptor {
  channel: StepperChannel;
  icon: StepperIconKind;
  section: 'deliveries' | 'return_dropoff' | 'return_processing';
  steps: MicroStepperStep[];
  activeStepIndex: number;
  activeStepKey: StepperStepKey;
  activePaletteKey: StepperPaletteKey;
  activeLabel: string;
  /** True for 1-step In-Store S1 centered single-node rail (━━◉━━) */
  isSingleStep: boolean;
  /** Localized aria-label for `role="img"` (NEVER `role="status"`) */
  ariaLabel: string;
}

function buildSteps(
  defs: ReadonlyArray<{ key: StepperStepKey; paletteKey: StepperPaletteKey }>,
  activeIndex: number,
  locale?: Locale,
): MicroStepperStep[] {
  const labels = getDict(locale).status.stepper;
  return defs.map((def, idx) => ({
    key: def.key,
    paletteKey: def.paletteKey,
    label: labels[def.key],
    state: idx < activeIndex ? 'completed' : idx === activeIndex ? 'active' : 'future',
  }));
}

export function deriveDeliveryStepper(
  stage: 'ordered' | 'in_transit',
  locale?: Locale,
): MicroStepperDescriptor {
  const stepperDict = getDict(locale).status.stepper;
  const activeIndex = stage === 'in_transit' ? 1 : 0;
  const steps = buildSteps(
    [
      { key: 'ordered', paletteKey: 'delivery_ordered' },
      { key: 'in_transit', paletteKey: 'delivery_in_transit' },
    ],
    activeIndex,
    locale,
  );
  const activeStep = steps[activeIndex];
  return {
    channel: 'delivery',
    icon: 'truck',
    section: 'deliveries',
    steps,
    activeStepIndex: activeIndex,
    activeStepKey: activeStep.key,
    activePaletteKey: activeStep.paletteKey,
    activeLabel: activeStep.label,
    isSingleStep: false,
    ariaLabel: fmt(stepperDict.ariaDelivery, {
      step: activeIndex + 1,
      total: steps.length,
      label: activeStep.label,
    }),
  };
}

function deriveInStoreReturnStepper(
  status: ReturnStatus,
  locale?: Locale,
): MicroStepperDescriptor {
  const stepperDict = getDict(locale).status.stepper;
  if (isDropoffReturnStatus(status)) {
    const steps = buildSteps(
      [{ key: 'pending_return', paletteKey: 'return_dropoff_pending_return' }],
      0,
      locale,
    );
    return {
      channel: 'in_store_return',
      icon: 'storefront',
      section: 'return_dropoff',
      steps,
      activeStepIndex: 0,
      activeStepKey: 'pending_return',
      activePaletteKey: 'return_dropoff_pending_return',
      activeLabel: steps[0].label,
      isSingleStep: true,
      ariaLabel: fmt(stepperDict.ariaInStoreReturn, { label: steps[0].label }),
    };
  }

  const steps = buildSteps(
    [{ key: 'pending_refund', paletteKey: 'return_processing_pending_refund' }],
    0,
    locale,
  );
  return {
    channel: 'in_store_return',
    icon: 'storefront',
    section: 'return_processing',
    steps,
    activeStepIndex: 0,
    activeStepKey: 'pending_refund',
    activePaletteKey: 'return_processing_pending_refund',
    activeLabel: steps[0].label,
    isSingleStep: true,
    ariaLabel: fmt(stepperDict.ariaInStoreReturn, { label: steps[0].label }),
  };
}

export function deriveReturnStepper(
  ret: Pick<ReturnRecord, 'return_method' | 'status'>,
  locale?: Locale,
): MicroStepperDescriptor | null {
  if (isReturnSettled(ret)) return null;
  if (ret.return_method === 'in_store') {
    return deriveInStoreReturnStepper(ret.status, locale);
  }

  const stepperDict = getDict(locale).status.stepper;

  if (isDropoffReturnStatus(ret.status)) {
    const activeIndex = ret.status === 'packed' ? 2 : ret.status === 'requested' ? 1 : 0;
    const steps = buildSteps(
      [
        { key: 'pending_request', paletteKey: 'return_dropoff_pending_request' },
        { key: 'requested', paletteKey: 'return_dropoff_requested' },
        { key: 'packed', paletteKey: 'return_dropoff_packed' },
      ],
      activeIndex,
      locale,
    );
    const activeStep = steps[activeIndex];
    return {
      channel: 'mail_return',
      icon: 'parcel_box',
      section: 'return_dropoff',
      steps,
      activeStepIndex: activeIndex,
      activeStepKey: activeStep.key,
      activePaletteKey: activeStep.paletteKey,
      activeLabel: activeStep.label,
      isSingleStep: false,
      ariaLabel: fmt(stepperDict.ariaMailReturn, {
        step: activeIndex + 1,
        total: steps.length,
        label: activeStep.label,
      }),
    };
  }

  // Mail Return Processing: in_transit (shipped) -> delivered -> processed (return_completed)
  const activeIndex =
    ret.status === 'return_completed' ? 2 : ret.status === 'delivered' ? 1 : 0;
  const steps = buildSteps(
    [
      { key: 'in_transit', paletteKey: 'return_processing_in_transit' },
      { key: 'delivered', paletteKey: 'return_processing_delivered' },
      { key: 'processed', paletteKey: 'return_processing_processed' },
    ],
    activeIndex,
    locale,
  );
  const activeStep = steps[activeIndex];
  return {
    channel: 'mail_return',
    icon: 'parcel_box',
    section: 'return_processing',
    steps,
    activeStepIndex: activeIndex,
    activeStepKey: activeStep.key,
    activePaletteKey: activeStep.paletteKey,
    activeLabel: activeStep.label,
    isSingleStep: false,
    ariaLabel: fmt(stepperDict.ariaMailReturn, {
      step: activeIndex + 1,
      total: steps.length,
      label: activeStep.label,
    }),
  };
}

const MAIL_DROPOFF_RANK: Record<ReturnStatus, number> = {
  pending: 0,
  requested: 1,
  packed: 2,
  shipped: 3,
  delivered: 4,
  return_completed: 5,
  refunded: 6,
};

function pickLeastProgressedReturn(returns: readonly ReturnRecord[]): ReturnRecord | null {
  if (returns.length === 0) return null;
  let chosen = returns[0];
  for (let i = 1; i < returns.length; i += 1) {
    if (MAIL_DROPOFF_RANK[returns[i].status] < MAIL_DROPOFF_RANK[chosen.status]) {
      chosen = returns[i];
    }
  }
  return chosen;
}

/**
 * Derives per-section micro-stepper descriptors for an Order row in `OrdersView`.
 * - `Deliveries`: 2-step `ordered -> in_transit`
 * - `Keep or Return`: 0-step (`[]`)
 * - `Return Drop-off`: Mail 3-step &/or In-Store 1-step (strictly drop-off returns + unbound fallback; stacked Mail above Store)
 * - `Return Processing`: Mail 3-step &/or In-Store 1-step (strictly processing returns; stacked Mail above Store)
 * - `Completed`: 0-step (`[]` — flat terminal outcome tag only)
 */
export function deriveOrderSectionSteppers(
  section: OrdersSectionKey,
  summary: Pick<ExtendedOrderSummary, 'inTransitUnits' | 'unboundReturnUnits'>,
  orderReturns: readonly ReturnRecord[],
  locale?: Locale,
): MicroStepperDescriptor[] {
  if (section === 'keep_or_return' || section === 'completed') {
    return [];
  }

  if (section === 'deliveries') {
    return [deriveDeliveryStepper(summary.inTransitUnits > 0 ? 'in_transit' : 'ordered', locale)];
  }

  const activeReturns = orderReturns.filter((r) => !isReturnSettled(r));
  const mailReturns = activeReturns.filter((r) => r.return_method === 'mail');
  const inStoreReturns = activeReturns.filter((r) => r.return_method === 'in_store');

  if (section === 'return_dropoff') {
    const out: MicroStepperDescriptor[] = [];

    const chosenMail = pickLeastProgressedReturn(
      mailReturns.filter((r) => isDropoffReturnStatus(r.status)),
    );
    if (chosenMail) {
      const desc = deriveReturnStepper(chosenMail, locale);
      if (desc) out.push(desc);
    } else if (summary.unboundReturnUnits > 0) {
      const fallback = deriveReturnStepper({ return_method: 'mail', status: 'pending' }, locale);
      if (fallback) out.push(fallback);
    }

    const chosenStore = pickLeastProgressedReturn(
      inStoreReturns.filter((r) => isDropoffReturnStatus(r.status)),
    );
    if (chosenStore) {
      const desc = deriveReturnStepper(chosenStore, locale);
      if (desc) out.push(desc);
    }

    return out;
  }

  const out: MicroStepperDescriptor[] = [];
  const chosenMail = pickLeastProgressedReturn(
    mailReturns.filter((r) => isProcessingReturnStatus(r.status)),
  );
  if (chosenMail) {
    const desc = deriveReturnStepper(chosenMail, locale);
    if (desc) out.push(desc);
  }

  const chosenStore = pickLeastProgressedReturn(
    inStoreReturns.filter((r) => isProcessingReturnStatus(r.status)),
  );
  if (chosenStore) {
    const desc = deriveReturnStepper(chosenStore, locale);
    if (desc) out.push(desc);
  }

  return out;
}
