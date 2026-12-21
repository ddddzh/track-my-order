import type { RefObject } from 'react';
import { Check, ImagePlus, Sparkles, X } from 'lucide-react';
import type { ItemDecision, ItemRecord } from '../../../types/domain';
import { useI18n } from '../../../i18n';
import { ItemThumbnail } from '../../ui/ItemThumbnail';

interface ItemFieldsCardProps {
  isEditing: boolean;
  name: string;
  onNameChange: (val: string) => void;
  category: string;
  onCategoryChange: (val: string) => void;
  variant: string;
  onVariantChange: (val: string) => void;
  sku: string;
  onSkuChange: (val: string) => void;
  sizesInput: string;
  onSizesInputChange: (val: string) => void;
  quantity: number;
  onQuantityChange: (val: number) => void;
  unitPrice: string;
  onUnitPriceChange: (val: string) => void;
  decision: ItemDecision;
  onDecisionChange: (val: ItemDecision) => void;
  notes: string;
  onNotesChange: (val: string) => void;
}

interface ItemEditDecisionAndNotesRowsProps {
  decision: ItemDecision;
  onDecisionChange: (val: ItemDecision) => void;
  notes: string;
  onNotesChange: (val: string) => void;
}

function ItemEditDecisionAndNotesRows({
  decision,
  onDecisionChange,
  notes,
  onNotesChange,
}: ItemEditDecisionAndNotesRowsProps) {
  const { dict } = useI18n();
  const f = dict.forms.item;

  return (
    <>
      <div className="p-3.5">
        <label className="mb-2 block text-[12px] font-medium text-[#8E8E93]">
          {dict.status.decision[decision]}
        </label>
        <div className="grid grid-cols-4 rounded-[10px] bg-[#E5E5EA]/70 p-0.5 text-[12px] font-medium">
          {(['undecided', 'keep', 'return', 'cancelled'] as const).map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => onDecisionChange(opt)}
              className={`rounded-[8px] py-1.5 transition ${
                decision === opt
                  ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                  : 'text-[#6E6E73]'
              }`}
            >
              {dict.status.decision[opt]}
            </button>
          ))}
        </div>
      </div>
      <div className="p-3.5">
        <label className="block text-[12px] font-medium text-[#8E8E93]">{f.notesLabel}</label>
        <input
          type="text"
          value={notes}
          onChange={(e) => onNotesChange(e.target.value)}
          placeholder={dict.app.optional}
          className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
        />
      </div>
    </>
  );
}

export function ItemFieldsCard({
  isEditing,
  name,
  onNameChange,
  category,
  onCategoryChange,
  variant,
  onVariantChange,
  sku,
  onSkuChange,
  sizesInput,
  onSizesInputChange,
  quantity,
  onQuantityChange,
  unitPrice,
  onUnitPriceChange,
  decision,
  onDecisionChange,
  notes,
  onNotesChange,
}: ItemFieldsCardProps) {
  const { dict } = useI18n();
  const f = dict.forms.item;

  return (
    <div className="ios-card divide-y divide-black/[0.07] overflow-hidden">
      <div className="p-3.5">
        <label className="block text-[12px] font-medium text-[#8E8E93]">{f.nameLabel}</label>
        <input
          type="text"
          required
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
          placeholder="Luxe Jersey Rugby Polo"
          className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
        />
      </div>
      <div className="grid grid-cols-2 divide-x divide-black/[0.07]">
        <div className="p-3.5">
          <label className="block text-[12px] font-medium text-[#8E8E93]">{f.variantLabel}</label>
          <input
            type="text"
            value={variant}
            onChange={(e) => onVariantChange(e.target.value)}
            placeholder="White HQ8683-100"
            className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
          />
        </div>
        <div className="p-3.5">
          <label className="block text-[12px] font-medium text-[#8E8E93]">{f.skuLabel}</label>
          <input
            type="text"
            value={sku}
            onChange={(e) => onSkuChange(e.target.value)}
            placeholder="HQ8683-100"
            className="mt-1 w-full bg-transparent font-mono text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
          />
        </div>
      </div>
      <div className="grid grid-cols-2 divide-x divide-black/[0.07]">
        <div className="p-3.5">
          <label className="block text-[12px] font-medium text-[#8E8E93]">
            {isEditing ? f.sizeSingleLabel : f.sizeMultiLabel}
          </label>
          <input
            type="text"
            value={sizesInput}
            onChange={(e) => onSizesInputChange(e.target.value)}
            placeholder={isEditing ? 'Large' : 'L Tall, XL, S *2'}
            className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
          />
        </div>
        <div className="p-3.5">
          <label className="block text-[12px] font-medium text-[#8E8E93]">
            {f.unitPriceLabel}
          </label>
          <div className="mt-1 flex items-center gap-1">
            <span className="text-[#8E8E93]">$</span>
            <input
              type="text"
              inputMode="decimal"
              value={unitPrice}
              onChange={(e) => onUnitPriceChange(e.target.value)}
              placeholder={dict.app.optional}
              className="w-full bg-transparent tabular-nums text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
            />
          </div>
        </div>
      </div>
      <div className="grid grid-cols-2 divide-x divide-black/[0.07]">
        {isEditing ? (
          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">
              {f.quantityLabel}
            </label>
            <input
              type="number"
              min={1}
              value={quantity}
              onChange={(e) => onQuantityChange(Math.max(1, parseInt(e.target.value, 10) || 1))}
              className="mt-1 w-full bg-transparent tabular-nums text-[#1C1C1E] focus:outline-none"
            />
          </div>
        ) : (
          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">{f.notesLabel}</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => onNotesChange(e.target.value)}
              placeholder={dict.app.optional}
              className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
            />
          </div>
        )}
        <div className="p-3.5">
          <label className="block text-[12px] font-medium text-[#8E8E93]">
            {f.categoryLabel}
          </label>
          <input
            type="text"
            value={category}
            onChange={(e) => onCategoryChange(e.target.value)}
            placeholder="Top / Cleats / Shorts"
            className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
          />
        </div>
      </div>
      {isEditing && (
        <ItemEditDecisionAndNotesRows
          decision={decision}
          onDecisionChange={onDecisionChange}
          notes={notes}
          onNotesChange={onNotesChange}
        />
      )}
    </div>
  );
}

interface ItemImageSectionProps {
  isEditing: boolean;
  isBusy: boolean;
  name: string;
  imageUrl: string;
  onImageUrlChange: (val: string) => void;
  previewUrl: string;
  inheritedImageUrl: string;
  fileInputRef: RefObject<HTMLInputElement>;
  onImageUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  siblingItemsInOrder: readonly ItemRecord[];
  syncToSiblings: boolean;
  onToggleSyncToSiblings: () => void;
}

export function ItemImageSection({
  isEditing,
  isBusy,
  name,
  imageUrl,
  onImageUrlChange,
  previewUrl,
  inheritedImageUrl,
  fileInputRef,
  onImageUpload,
  siblingItemsInOrder,
  syncToSiblings,
  onToggleSyncToSiblings,
}: ItemImageSectionProps) {
  const { dict, fmt } = useI18n();
  const f = dict.forms.item;

  return (
    <section>
      <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
        {f.secImage}
      </h3>
      <div className="ios-card space-y-3 p-3.5">
        <div className="flex items-center gap-3">
          {previewUrl && <ItemThumbnail imageUrl={previewUrl} alt={name || 'Preview'} size="lg" />}
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={imageUrl}
                onChange={(e) => onImageUrlChange(e.target.value)}
                placeholder={f.imageUrlPlaceholder}
                className="w-full rounded-xl bg-[#F2F2F7] px-3 py-2 text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
              />
              {imageUrl && (
                <button
                  type="button"
                  onClick={() => onImageUrlChange('')}
                  aria-label={dict.app.delete}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F2F2F7] text-[#8E8E93]"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#007AFF]/10 px-3 py-1 text-[12px] font-semibold text-[#007AFF]"
              >
                <ImagePlus className="h-3.5 w-3.5" />
                {f.uploadFromFiles}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={onImageUpload}
                className="hidden"
              />
              {inheritedImageUrl && !imageUrl && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#34C759]">
                  <Sparkles className="h-3 w-3" />
                  {f.autoMatchedImage}
                </span>
              )}
            </div>
          </div>
        </div>

        {isEditing && siblingItemsInOrder.length > 0 && (
          <button
            type="button"
            onClick={onToggleSyncToSiblings}
            className="flex w-full items-center gap-2.5 rounded-xl bg-[#F2F2F7] px-3 py-2.5 text-left text-[12px] text-[#3A3A3C]"
          >
            <span
              className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md border transition ${
                syncToSiblings
                  ? 'border-[#007AFF] bg-[#007AFF] text-white'
                  : 'border-[#C7C7CC] bg-white'
              }`}
            >
              {syncToSiblings && <Check className="h-3 w-3 stroke-[3]" />}
            </span>
            <span>
              {fmt(f.syncSiblings, {
                count: siblingItemsInOrder.length,
                sizes: siblingItemsInOrder
                  .map((s) => s.size || '—')
                  .slice(0, 4)
                  .join(', '),
              })}
            </span>
          </button>
        )}
      </div>
    </section>
  );
}
