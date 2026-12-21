import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Plus, Sparkles, Trash2 } from 'lucide-react';
import type { NewItemInput } from '../../../services/workspaceService';
import { useI18n } from '../../../i18n';
import { ItemThumbnail } from '../../ui/ItemThumbnail';
import type { DraftItemGroup } from './useOrderFormController';

interface DraftStyleGroupCardProps {
  group: DraftItemGroup;
  index: number;
  canRemove: boolean;
  uploadDisabled: boolean;
  onRemove: () => void;
  onUpdate: (patch: Partial<DraftItemGroup>) => void;
  onTriggerUpload: () => void;
}

function DraftStyleGroupCard({
  group,
  index,
  canRemove,
  uploadDisabled,
  onRemove,
  onUpdate,
  onTriggerUpload,
}: DraftStyleGroupCardProps) {
  const { dict, fmt } = useI18n();
  const f = dict.forms.order;

  return (
    <div className="ios-card space-y-2.5 p-3.5">
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-semibold text-[#8E8E93]">
          {fmt(f.styleIndex, { index: index + 1 })}
        </span>
        {canRemove && (
          <button
            type="button"
            onClick={onRemove}
            className="rounded-lg p-1 text-[#FF3B30] hover:bg-[#FF3B30]/10"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <input
        type="text"
        value={group.name}
        onChange={(e) => onUpdate({ name: e.target.value })}
        placeholder={f.itemNamePlaceholder}
        className="w-full rounded-xl bg-[#F2F2F7] px-3 py-2 text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
      />

      <div className="grid grid-cols-2 gap-2">
        <input
          type="text"
          value={group.variant}
          onChange={(e) => onUpdate({ variant: e.target.value })}
          placeholder={f.variantPlaceholder}
          className="w-full rounded-xl bg-[#F2F2F7] px-3 py-2 text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
        />
        <input
          type="text"
          value={group.sku}
          onChange={(e) => onUpdate({ sku: e.target.value })}
          placeholder={f.skuPlaceholder}
          className="w-full rounded-xl bg-[#F2F2F7] px-3 py-2 font-mono text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
        />
      </div>

      <div className="grid grid-cols-3 gap-2">
        <input
          type="text"
          value={group.sizesInput}
          onChange={(e) => onUpdate({ sizesInput: e.target.value })}
          placeholder={f.sizesPlaceholder}
          className="col-span-2 w-full rounded-xl bg-[#F2F2F7] px-3 py-2 text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
        />
        <input
          type="text"
          inputMode="decimal"
          value={group.unitPrice}
          onChange={(e) => onUpdate({ unitPrice: e.target.value })}
          placeholder={f.unitPricePlaceholder}
          className="w-full rounded-xl bg-[#F2F2F7] px-3 py-2 tabular-nums text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
        />
      </div>

      <div className="flex items-center gap-2">
        <ItemThumbnail imageUrl={group.imageUrl} alt={group.name || 'Preview'} size="sm" />
        <input
          type="text"
          value={group.imageUrl}
          onChange={(e) => onUpdate({ imageUrl: e.target.value })}
          placeholder={f.imagePlaceholder}
          className="min-w-0 flex-1 rounded-xl bg-[#F2F2F7] px-3 py-2 text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
        />
        <button
          type="button"
          disabled={uploadDisabled}
          onClick={onTriggerUpload}
          title={f.uploadImageTitle}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#007AFF]/10 text-[#007AFF] hover:bg-[#007AFF]/15"
        >
          <ImagePlus className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function ExpandedItemsPreview({ items }: { items: readonly NewItemInput[] }) {
  const { dict, fmt } = useI18n();
  const f = dict.forms.order;

  return (
    <div className="mt-2.5 rounded-2xl bg-[#007AFF]/[0.07] p-3">
      <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#007AFF]">
        <Sparkles className="h-3.5 w-3.5" />
        {fmt(f.generatedPreview, { count: items.length })}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {items.map((it, i) => (
          <span
            key={i}
            className="rounded-lg bg-white px-2 py-1 text-[11px] text-[#3A3A3C] shadow-sm"
          >
            {it.name}
            {it.variant ? ` · ${it.variant}` : ''}
            {it.sku ? ` (${it.sku})` : ''}
            {it.size ? ` · ${it.size}` : ''}
            {(it.quantity ?? 1) > 1 ? ` ×${it.quantity}` : ''}
          </span>
        ))}
      </div>
    </div>
  );
}

interface OrderMatrixItemsSectionProps {
  groups: readonly DraftItemGroup[];
  expandedItems: readonly NewItemInput[];
  busyMessage: string | null;
  onAddGroup: () => void;
  onRemoveGroup: (key: string) => void;
  onUpdateGroup: (key: string, patch: Partial<DraftItemGroup>) => void;
  onUploadItemImage: (file: File) => Promise<string | null>;
}

export function OrderMatrixItemsSection({
  groups,
  expandedItems,
  busyMessage,
  onAddGroup,
  onRemoveGroup,
  onUpdateGroup,
  onUploadItemImage,
}: OrderMatrixItemsSectionProps) {
  const { dict } = useI18n();
  const f = dict.forms.order;
  const [uploadingGroupKey, setUploadingGroupKey] = useState<string | null>(null);
  const [uploadInFlight, setUploadInFlight] = useState(false);
  const groupFileInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);
  const groupsRef = useRef(groups);
  groupsRef.current = groups;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const targetKey = uploadingGroupKey;
    setUploadingGroupKey(null);
    if (!file || !targetKey || uploadInFlight) return;
    setUploadInFlight(true);
    try {
      const url = await onUploadItemImage(file);
      if (
        url &&
        mountedRef.current &&
        groupsRef.current.some((grp) => grp.key === targetKey)
      ) {
        onUpdateGroup(targetKey, { imageUrl: url });
      }
    } finally {
      if (mountedRef.current) {
        setUploadInFlight(false);
      }
    }
  };

  return (
    <section>
      <div className="mb-1.5 flex items-center justify-between px-1">
        <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          {f.secItems}
        </h3>
        <button
          type="button"
          onClick={onAddGroup}
          className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#007AFF]"
        >
          <Plus className="h-3.5 w-3.5" />
          {f.addStyle}
        </button>
      </div>

      <div className="space-y-3">
        {groups.map((g, idx) => (
          <DraftStyleGroupCard
            key={g.key}
            group={g}
            index={idx}
            canRemove={groups.length > 1}
            uploadDisabled={Boolean(busyMessage) || uploadInFlight}
            onRemove={() => {
              if (uploadingGroupKey === g.key) setUploadingGroupKey(null);
              onRemoveGroup(g.key);
            }}
            onUpdate={(patch) => onUpdateGroup(g.key, patch)}
            onTriggerUpload={() => {
              setUploadingGroupKey(g.key);
              groupFileInputRef.current?.click();
            }}
          />
        ))}
        <input
          ref={groupFileInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileChange}
          className="hidden"
        />
      </div>

      {expandedItems.length > 0 && <ExpandedItemsPreview items={expandedItems} />}
    </section>
  );
}
