import { useCallback, useState } from 'react';
import { Check, Minus, Plus } from 'lucide-react';
import type { ItemRecord } from '../../types/domain';
import { resolveItemImageUrl } from '../../lib/itemImage';
import { useI18n } from '../../i18n';
import { ItemThumbnail } from '../ui/ItemThumbnail';

export function useItemQuantitySelection(onItemTouched?: (itemId: string) => void) {
  const [selectedQty, setSelectedQty] = useState<Record<string, number>>({});

  const toggleItem = useCallback(
    (item: ItemRecord) => {
      onItemTouched?.(item.item_id);
      setSelectedQty((prev) => {
        const next = { ...prev };
        if ((next[item.item_id] ?? 0) > 0) delete next[item.item_id];
        else next[item.item_id] = item.quantity;
        return next;
      });
    },
    [onItemTouched],
  );

  const adjustQty = useCallback(
    (item: ItemRecord, delta: number) => {
      onItemTouched?.(item.item_id);
      setSelectedQty((prev) => {
        const cur = prev[item.item_id] ?? 0;
        const nextVal = Math.max(0, Math.min(item.quantity, cur + delta));
        const next = { ...prev };
        if (nextVal === 0) delete next[item.item_id];
        else next[item.item_id] = nextVal;
        return next;
      });
    },
    [onItemTouched],
  );

  const toggleGroupAll = useCallback(
    (group: readonly ItemRecord[], currentlyAllSelected: boolean) => {
      for (const it of group) onItemTouched?.(it.item_id);
      setSelectedQty((prev) => {
        const next = { ...prev };
        for (const it of group) {
          if (currentlyAllSelected) delete next[it.item_id];
          else next[it.item_id] = it.quantity;
        }
        return next;
      });
    },
    [onItemTouched],
  );

  return { selectedQty, setSelectedQty, toggleItem, adjustQty, toggleGroupAll };
}

interface SelectableItemQtyListProps {
  items: readonly ItemRecord[];
  emptyText: string;
  emptyPaddingClass?: string;
  selectedQty: Readonly<Record<string, number>>;
  checkedColorClass?: string;
  allDbItemsForThumb?: readonly ItemRecord[];
  onToggleItem: (item: ItemRecord) => void;
  onAdjustQty: (item: ItemRecord, delta: number) => void;
}

export function SelectableItemQtyList({
  items,
  emptyText,
  emptyPaddingClass = 'py-5',
  selectedQty,
  checkedColorClass = 'border-[#007AFF] bg-[#007AFF] text-white',
  allDbItemsForThumb,
  onToggleItem,
  onAdjustQty,
}: SelectableItemQtyListProps) {
  const { dict, fmt } = useI18n();

  if (items.length === 0) {
    return (
      <div className={`ios-card px-4 ${emptyPaddingClass} text-center text-[13px] text-[#8E8E93]`}>
        {emptyText}
      </div>
    );
  }

  return (
    <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
      {items.map((item) => {
        const chosen = selectedQty[item.item_id] ?? 0;
        const checked = chosen > 0;
        const thumbUrl = allDbItemsForThumb
          ? resolveItemImageUrl(item, allDbItemsForThumb)
          : '';

        return (
          <div
            key={item.item_id}
            className="flex items-center justify-between gap-3 px-3.5 py-3"
          >
            <button
              type="button"
              onClick={() => onToggleItem(item)}
              className={`flex min-w-0 flex-1 items-center ${allDbItemsForThumb ? 'gap-2.5' : 'gap-3'} text-left`}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition ${
                  checked ? checkedColorClass : 'border-[#C7C7CC] bg-white'
                }`}
              >
                {checked && <Check className="h-3.5 w-3.5 stroke-[3]" />}
              </span>
              {allDbItemsForThumb && (
                <ItemThumbnail imageUrl={thumbUrl} alt={item.name} size="sm" previewable={false} />
              )}
              <div className="min-w-0">
                <div className="truncate text-[14px] font-medium text-[#1C1C1E]">{item.name}</div>
                <div className="truncate text-[12px] text-[#8E8E93]">
                  {[item.variant, item.sku, item.size].filter(Boolean).join(' · ')}
                  {item.quantity > 1
                    ? ` · ${fmt(dict.forms.shipment.qtyTotal, { qty: item.quantity })}`
                    : ''}
                </div>
              </div>
            </button>

            {item.quantity > 1 && (
              <div className="flex shrink-0 items-center gap-1.5 rounded-full bg-[#F2F2F7] px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => onAdjustQty(item, -1)}
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-white text-[#3A3A3C] shadow-sm"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <span className="min-w-[32px] text-center text-[12px] font-semibold tabular-nums text-[#1C1C1E]">
                  {chosen}/{item.quantity}
                </span>
                <button
                  type="button"
                  onClick={() => onAdjustQty(item, 1)}
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-white text-[#3A3A3C] shadow-sm"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
