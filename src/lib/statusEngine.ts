/**
 * Thin public facade for 4-layer order status derivation, LD1+S1 micro-steppers,
 * Orders 5-section classification & 7-day archive folding, and C3 Action Inbox derivation.
 * Sub-modules under `./status/` depend strictly downward and never import this facade.
 */

export { needsReturnAction } from './returnWindow';

export {
  deriveOrderSummary,
  deriveUnitBreakdown,
  getReturnSteps,
  isDropoffReturnStatus,
  isProcessingReturnStatus,
  isReturnSettled,
  type UnitBreakdownChip,
} from './status/orderSummary';

export {
  deriveDeliveryStepper,
  deriveOrderSectionSteppers,
  deriveReturnStepper,
  ORDERS_SECTION_ORDER,
  type MicroStepperDescriptor,
  type OrdersSectionKey,
  type StepperChannel,
  type StepperIconKind,
} from './status/microSteppers';

export {
  classifyOrderSection,
  classifyOrdersForView,
  deriveCompletedOutcome,
  getCompletedOutcomeLabel,
  groupArchivedByMonth,
  isCompletedOrderArchived,
  type ClassifiedOrderEntry,
} from './status/ordersClassification';

export {
  foldInboxInTransit,
  IN_TRANSIT_FOLD_LIMIT,
  INBOX_SECTION_ORDER,
  type InboxExpiringSoonEntry,
  type InboxInTransitEntry,
  type InboxKeepOrReturnEntry,
  type InboxReturnDropoffEntry,
  type InboxReturnProcessingEntry,
  type InboxSectionKey,
  type InboxUnshippedEntry,
} from './status/actionInboxTypes';

export { buildActionInbox } from './status/actionInbox';
