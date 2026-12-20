import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ImagePlus, Sparkles, X } from 'lucide-react';
import type { ItemDecision, ItemRecord } from '../../types/domain';
import { parseSizeTokens, splitVariantAndSku } from '../../lib/itemParser';
import { findSiblingStyleItems, resolveItemImageUrl } from '../../lib/itemImage';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';
import { ItemThumbnail } from '../ui/ItemThumbnail';
import { useAsyncModalGuard } from '../ui/useAsyncModalGuard';
import {
  buildDirtyItemPatch,
  captureItemFormBaseline,
  parseCurrencyAmount,
  resolveDraftItemInheritedImage,
  type ItemFormBaseline,
} from './formDirtyPatch';

const EMPTY_ITEMS: ItemRecord[] = [];

interface ItemFormSheetProps {
  open: boolean;
  onClose: () => void;
  orderId: string;
  editingItem?: ItemRecord | null;
}

export function ItemFormSheet({ open, onClose, orderId, editingItem }: ItemFormSheetProps) {
  const { dict, fmt } = useI18n();
  const { snapshot, busyMessage, addItemsToOrder, updateItem, uploadItemImage } = useAppStore();
  const f = dict.forms.item;

  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [variant, setVariant] = useState('');
  const [sku, setSku] = useState('');
  const [sizesInput, setSizesInput] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [unitPrice, setUnitPrice] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [syncToSiblings, setSyncToSiblings] = useState(true);
  const [decision, setDecision] = useState<ItemDecision>('undecided');
  const [notes, setNotes] = useState('');

  const [imageExplicitlyChanged, setImageExplicitlyChanged] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const initialBaselineRef = useRef<ItemFormBaseline | null>(null);
  const allItems = snapshot?.items ?? EMPTY_ITEMS;
  const modalGuard = useAsyncModalGuard(open, `${orderId}:${editingItem?.item_id ?? 'new'}`);
  const guardedClose = modalGuard.createGuardedClose(onClose);
  const isBusy = Boolean(busyMessage) || modalGuard.submitting;

  useEffect(() => {
    if (!open) return;
    setImageExplicitlyChanged(false);
    if (editingItem) {
      const initialEffectiveImg =
        editingItem.image_url.trim() || resolveItemImageUrl(editingItem, allItems);
      initialBaselineRef.current = captureItemFormBaseline(editingItem, initialEffectiveImg);
      setName(editingItem.name);
      setCategory(editingItem.category);
      setVariant(editingItem.variant);
      setSku(editingItem.sku);
      setSizesInput(editingItem.size);
      setQuantity(editingItem.quantity);
      setUnitPrice(editingItem.unit_price !== null ? String(editingItem.unit_price) : '');
      setImageUrl(editingItem.image_url);
      setSyncToSiblings(true);
      setDecision(editingItem.decision);
      setNotes(editingItem.notes);
    } else {
      initialBaselineRef.current = null;
      setName('');
      setCategory('');
      setVariant('');
      setSku('');
      setSizesInput('');
      setQuantity(1);
      setUnitPrice('');
      setImageUrl('');
      setSyncToSiblings(true);
      setDecision('undecided');
      setNotes('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingItem?.item_id]);

  // Sibling items with same SKU or name + variant in this order (for 1-tap image reuse!)
  const siblingItemsInOrder = useMemo(() => {
    const split = sku.trim() ? { variant: variant.trim(), sku: sku.trim() } : splitVariantAndSku(variant);
    return findSiblingStyleItems(
      {
        item_id: editingItem?.item_id,
        order_id: orderId,
        name,
        variant: split.variant,
        sku: split.sku,
      },
      allItems,
      true,
    );
  }, [allItems, editingItem?.item_id, orderId, name, variant, sku]);

  // Detect any reusable image from matching style/colorway across the DB
  const inheritedImageUrl = useMemo(() => {
    const split = sku.trim() ? { variant: variant.trim(), sku: sku.trim() } : splitVariantAndSku(variant);
    return resolveDraftItemInheritedImage(
      {
        editingItemId: editingItem?.item_id,
        orderId,
        name,
        variant: split.variant,
        sku: split.sku,
        imageUrl,
      },
      allItems,
    );
  }, [allItems, editingItem?.item_id, orderId, name, variant, sku, imageUrl]);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await modalGuard.runGuardedAsync(async (isCurrent) => {
      const uploadedUrl = await uploadItemImage(file, orderId);
      if (uploadedUrl && isCurrent()) {
        setImageExplicitlyChanged(true);
        setImageUrl(uploadedUrl);
      }
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const split = sku.trim() ? { variant: variant.trim(), sku: sku.trim() } : splitVariantAndSku(variant);
    const validPrice = parseCurrencyAmount(unitPrice);
    const finalImageUrl = imageUrl.trim() || inheritedImageUrl;

    await modalGuard.runGuardedAsync(async (isCurrent) => {
      if (editingItem) {
        const { dirtyPatch, imageActuallyChanged } = buildDirtyItemPatch({
          base: initialBaselineRef.current,
          editingItem,
          name,
          category,
          variant: split.variant,
          sku: split.sku,
          size: sizesInput,
          quantity,
          validPrice,
          imageUrl,
          finalImageUrl,
          imageExplicitlyChanged,
          decision,
          notes,
        });
        const siblingIds =
          syncToSiblings && imageActuallyChanged ? siblingItemsInOrder.map((s) => s.item_id) : [];
        if (Object.keys(dirtyPatch).length > 0 || siblingIds.length > 0) {
          await updateItem(editingItem.item_id, dirtyPatch, siblingIds);
        }
        if (isCurrent()) onClose();
        return;
      }

      const tokens = parseSizeTokens(sizesInput);
      await addItemsToOrder(
        orderId,
        tokens.map((tok) => ({
          name: name.trim(),
          category: category.trim(),
          variant: split.variant,
          sku: split.sku,
          size: tok.size,
          quantity: tok.quantity,
          unit_price: validPrice,
          image_url: finalImageUrl,
          notes: notes.trim(),
        })),
      );
      if (isCurrent()) onClose();
    });
  };

  const previewUrl = imageUrl.trim() || inheritedImageUrl;

  return (
    <SheetModal
      open={open}
      onClose={guardedClose}
      dismissDisabled={modalGuard.submitting}
      title={editingItem ? f.editTitle : f.createTitle}
      subtitle={editingItem ? editingItem.name : f.createSub}
      footer={
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={modalGuard.submitting}
            onClick={guardedClose}
            className="rounded-xl px-4 py-2.5 text-[15px] font-medium text-[#6E6E73] disabled:opacity-40"
          >
            {dict.app.cancel}
          </button>
          <button
            type="submit"
            form="item-form"
            disabled={!name.trim() || isBusy}
            className="flex-1 rounded-xl bg-[#007AFF] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm disabled:opacity-40 sm:flex-none"
          >
            {editingItem ? dict.app.saveChanges : f.createSubmit}
          </button>
        </div>
      }
    >
      <form id="item-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="ios-card divide-y divide-black/[0.07] overflow-hidden">
          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">{f.nameLabel}</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Luxe Jersey Rugby Polo"
              className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-2 divide-x divide-black/[0.07]">
            <div className="p-3.5">
              <label className="block text-[12px] font-medium text-[#8E8E93]">
                {f.variantLabel}
              </label>
              <input
                type="text"
                value={variant}
                onChange={(e) => setVariant(e.target.value)}
                placeholder="White HQ8683-100"
                className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
              />
            </div>
            <div className="p-3.5">
              <label className="block text-[12px] font-medium text-[#8E8E93]">{f.skuLabel}</label>
              <input
                type="text"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="HQ8683-100"
                className="mt-1 w-full bg-transparent font-mono text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 divide-x divide-black/[0.07]">
            <div className="p-3.5">
              <label className="block text-[12px] font-medium text-[#8E8E93]">
                {editingItem ? f.sizeSingleLabel : f.sizeMultiLabel}
              </label>
              <input
                type="text"
                value={sizesInput}
                onChange={(e) => setSizesInput(e.target.value)}
                placeholder={editingItem ? 'Large' : 'L Tall, XL, S *2'}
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
                  onChange={(e) => setUnitPrice(e.target.value)}
                  placeholder={dict.app.optional}
                  className="w-full bg-transparent tabular-nums text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
                />
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 divide-x divide-black/[0.07]">
            {editingItem ? (
              <div className="p-3.5">
                <label className="block text-[12px] font-medium text-[#8E8E93]">
                  {f.quantityLabel}
                </label>
                <input
                  type="number"
                  min={1}
                  value={quantity}
                  onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="mt-1 w-full bg-transparent tabular-nums text-[#1C1C1E] focus:outline-none"
                />
              </div>
            ) : (
              <div className="p-3.5">
                <label className="block text-[12px] font-medium text-[#8E8E93]">
                  {f.notesLabel}
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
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
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Top / Cleats / Shorts"
                className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
              />
            </div>
          </div>
          {editingItem && (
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
                      onClick={() => setDecision(opt)}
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
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={dict.app.optional}
                  className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
                />
              </div>
            </>
          )}
        </div>

        {/* Product Image (Optional + Reuse across sizes!) */}
        <section>
          <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
            {f.secImage}
          </h3>
          <div className="ios-card space-y-3 p-3.5">
            <div className="flex items-center gap-3">
              {previewUrl && (
                <ItemThumbnail imageUrl={previewUrl} alt={name || 'Preview'} size="lg" />
              )}
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                    placeholder={f.imageUrlPlaceholder}
                    className="w-full rounded-xl bg-[#F2F2F7] px-3 py-2 text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
                  />
                  {imageUrl && (
                    <button
                      type="button"
                      onClick={() => setImageUrl('')}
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
                    onChange={handleImageUpload}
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

            {editingItem && siblingItemsInOrder.length > 0 && (
              <button
                type="button"
                onClick={() => setSyncToSiblings((v) => !v)}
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
      </form>
    </SheetModal>
  );
}
