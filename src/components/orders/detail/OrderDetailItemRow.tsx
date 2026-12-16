import type { ReactNode } from 'react';
import { Check, Pencil } from 'lucide-react';
import type { ItemDecision, ItemRecord } from '../../../types/domain';
import { formatUsd } from '../../../lib/id';
import { resolveItemImageUrl } from '../../../lib/itemImage';
import { useI18n } from '../../../i18n';
import { ItemThumbnail } from '../../ui/ItemThumbnail';
import { HairlineStrip } from '../../ui/HairlineStrip';
import { FixedStatusSlots } from '../../ui/FixedStatusSlots';
import { ItemDecisionBadge } from '../StatusBadge';
import type { DetailStatusSlot } from './orderDetailLifecycle';

export interface SharedOrderItemRowActions {
  allDbItems: readonly ItemRecord[];
  canEdit: boolean;
  busy: boolean;
  selectedItemIds: readonly string[];
  onToggleSelectItem: (itemId: string) => void;
  onSetItemsDecision: (itemIds: string[], decision: ItemDecision) => void | Promise<void>;
  onEditItem: (item: ItemRecord) => void;
}

interface OrderDetailItemRowProps {
  item: ItemRecord;
  allDbItems: readonly ItemRecord[];
  canEdit: boolean;
  busy: boolean;
  checked: boolean;
  originTag?: string;
  showKeepButton?: boolean;
  showUndoButton?: boolean;
  showCheckbox?: boolean;
  showDecisionBadge?: boolean;
  compact?: boolean;
  onToggleSelect: (itemId: string) => void;
  onSetDecision: (itemIds: string[], decision: ItemDecision) => void | Promise<void>;
  onEditItem: (item: ItemRecord) => void;
}

export function OrderDetailItemRow({
  item,
  allDbItems,
  canEdit,
  busy,
  checked,
  originTag = '',
  showKeepButton,
  showUndoButton,
  showCheckbox,
  showDecisionBadge,
  compact,
  onToggleSelect,
  onSetDecision,
  onEditItem,
}: OrderDetailItemRowProps) {
  const { dict } = useI18n();
  const d = dict.detail;
  const thumbUrl = resolveItemImageUrl(item, allDbItems);

  return (
    <div className={`flex items-start gap-2.5 px-3.5 ${compact ? 'py-2' : 'py-2.5'}`}>
      {showCheckbox && canEdit && (
        <button
          type="button"
          onClick={() => onToggleSelect(item.item_id)}
          aria-label={item.name}
          className={`mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition ${
            checked
              ? 'border-[#B45309] bg-[#B45309] text-white'
              : 'border-[#C7C7CC] bg-white hover:border-[#B45309]/60'
          }`}
        >
          {checked && <Check className="h-3 w-3 stroke-[3]" />}
        </button>
      )}

      <ItemThumbnail imageUrl={thumbUrl} alt={item.name} size={compact ? 'sm' : 'md'} />

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="text-[13.5px] font-semibold leading-snug text-[#1C1C1E]">{item.name}</div>
          <div className="flex shrink-0 items-center gap-1.5">
            {showKeepButton && canEdit && item.decision === 'undecided' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onSetDecision([item.item_id], 'keep')}
                className="shrink-0 rounded-full bg-[#FDE68A]/75 px-2.5 py-0.5 text-[11px] font-semibold text-[#92400E] transition hover:bg-[#FDE68A] active:scale-95"
              >
                {dict.status.decision.keep}
              </button>
            )}
            {showUndoButton && canEdit && item.decision !== 'undecided' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onSetDecision([item.item_id], 'undecided')}
                className="px-1 py-0.5 text-[11px] font-medium text-[#8E8E93] transition hover:text-[#1C1C1E]"
              >
                {d.backToUndecided}
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                onClick={() => onEditItem(item)}
                className="rounded-md p-1 text-[#8E8E93] hover:bg-black/[0.05] hover:text-[#1C1C1E]"
                title={d.editItemTooltip}
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
          <HairlineStrip
            items={[
              item.variant.trim() && <span className="text-[#52525B]">{item.variant.trim()}</span>,
              item.sku.trim() && <span className="font-mono text-[#6E6E73]">{item.sku.trim()}</span>,
              item.size.trim() && (
                <span className="font-semibold text-[#1C1C1E]">{item.size.trim()}</span>
              ),
              item.quantity > 1 && (
                <span className="font-semibold text-[#1D4ED8]">×{item.quantity}</span>
              ),
              item.unit_price !== null && (
                <span className="tabular-nums text-[#6E6E73]">{formatUsd(item.unit_price)}</span>
              ),
              originTag && <span className="font-mono text-[#6E6E73]">{originTag}</span>,
            ]}
          />
          {showDecisionBadge && <ItemDecisionBadge decision={item.decision} />}
        </div>
      </div>
    </div>
  );
}

interface OrderTimelineZoneProps {
  title: string;
  railColor: string;
  slots: DetailStatusSlot[];
  children: ReactNode;
}

export function OrderTimelineZone({ title, railColor, slots, children }: OrderTimelineZoneProps) {
  return (
    <section className="relative pl-5">
      <div
        className="absolute bottom-1 left-[6px] top-3 w-[2px] rounded-full"
        style={{ backgroundColor: `${railColor}33` }}
      />
      <div
        className="absolute left-0 top-1.5 h-3.5 w-3.5 rounded-full ring-[3px] ring-[#F2F2F7]"
        style={{ backgroundColor: railColor }}
      />
      <div className="space-y-2.5">
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
          <h4 className="text-[14px] font-bold tracking-tight text-[#1C1C1E]">{title}</h4>
          <FixedStatusSlots slots={slots} />
        </div>
        <div className="space-y-2.5">{children}</div>
      </div>
    </section>
  );
}
