import type { EntityRecord } from '../../../types/domain';
import { normalizeMerchantReturnPolicy } from '../../../lib/returnWindow';
import { useI18n } from '../../../i18n';

export function EntityMetadataBadges({ entity }: { entity: EntityRecord }) {
  const { dict, fmt } = useI18n();
  const pDict = dict.entities.merchantPolicy;

  if (entity.entity_type === 'merchant') {
    const pol = normalizeMerchantReturnPolicy(
      'merchant',
      entity.default_return_window_days,
      entity.default_return_window_anchor,
    );
    if (pol.days === 0) {
      return (
        <span
          data-entity-policy-badge="none"
          className="inline-flex shrink-0 items-center rounded-full bg-[#FEF2F2] px-2 py-0.5 text-[11px] font-semibold text-[#B91C1C]"
        >
          {pDict.badgeNoReturns}
        </span>
      );
    }
    if (pol.days !== null && pol.days > 0) {
      const anchorShort =
        pol.anchor === 'order'
          ? pDict.anchorOrderShort
          : pol.anchor === 'shipment'
            ? pDict.anchorShipmentShort
            : pDict.anchorDeliveryShort;
      return (
        <span
          data-entity-policy-badge="custom"
          className="inline-flex shrink-0 items-center rounded-full bg-[#007AFF]/10 px-2 py-0.5 text-[11px] font-semibold text-[#007AFF]"
        >
          {fmt(pDict.badgeWindow, { days: pol.days, anchor: anchorShort })}
        </span>
      );
    }
    return (
      <span
        data-entity-policy-badge="unset"
        className="inline-flex shrink-0 items-center rounded-full bg-[#F2F3F6] px-2 py-0.5 text-[11px] font-medium text-[#6E6E73]"
      >
        {pDict.badgeUnset}
      </span>
    );
  }

  if (entity.entity_type === 'payment_card') {
    const digits = (entity.card_last_digits ?? '').trim();
    const holder = (entity.card_holder ?? '').trim();
    if (!digits && !holder) return null;
    return (
      <>
        {digits && (
          <span
            data-entity-card-digits-badge="true"
            className="inline-flex shrink-0 items-center rounded-full bg-[#F2F3F6] px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[#3A3A3C]"
          >
            •••• {digits}
          </span>
        )}
        {holder && (
          <span
            data-entity-card-holder-badge="true"
            className="inline-flex shrink-0 items-center rounded-full bg-[#EEF2FF] px-2 py-0.5 text-[11px] font-medium text-[#4338CA]"
          >
            {holder}
          </span>
        )}
      </>
    );
  }

  return null;
}
