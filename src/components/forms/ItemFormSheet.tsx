import { useEffect, useMemo, useRef, useState } from 'react';
import type { ItemDecision, ItemRecord } from '../../types/domain';
import { parseSizeTokens, splitVariantAndSku } from '../../lib/itemParser';
import { findSiblingStyleItems, resolveItemImageUrl } from '../../lib/itemImage';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';
import { useAsyncModalGuard } from '../ui/useAsyncModalGuard';
import {
  buildDirtyItemPatch,
  captureItemFormBaseline,
  parseCurrencyAmount,
  resolveDraftItemInheritedImage,
  type ItemFormBaseline,
} from './formDirtyPatch';
import { ItemFieldsCard, ItemImageSection } from './item/ItemFormSections';

const EMPTY_ITEMS: ItemRecord[] = [];

function normalizeVariantAndSku(variant: string, sku: string): { variant: string; sku: string } {
  return sku.trim() ? { variant: variant.trim(), sku: sku.trim() } : splitVariantAndSku(variant);
}

function useItemFormFields(
  open: boolean,
  orderId: string,
  editingItem: ItemRecord | null | undefined,
  allItems: readonly ItemRecord[],
) {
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
  const initialBaselineRef = useRef<ItemFormBaseline | null>(null);

  useEffect(() => {
    if (!open) return;
    setImageExplicitlyChanged(false);
    setSyncToSiblings(true);
    if (!editingItem) {
      initialBaselineRef.current = null;
      setName('');
      setCategory('');
      setVariant('');
      setSku('');
      setSizesInput('');
      setQuantity(1);
      setUnitPrice('');
      setImageUrl('');
      setDecision('undecided');
      setNotes('');
      return;
    }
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
    setDecision(editingItem.decision);
    setNotes(editingItem.notes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingItem?.item_id]);

  const split = useMemo(() => normalizeVariantAndSku(variant, sku), [variant, sku]);

  const siblingItemsInOrder = useMemo(
    () =>
      findSiblingStyleItems(
        {
          item_id: editingItem?.item_id,
          order_id: orderId,
          name,
          variant: split.variant,
          sku: split.sku,
        },
        allItems,
        true,
      ),
    [allItems, editingItem?.item_id, orderId, name, split.variant, split.sku],
  );

  const inheritedImageUrl = useMemo(
    () =>
      resolveDraftItemInheritedImage(
        {
          editingItemId: editingItem?.item_id,
          orderId,
          name,
          variant: split.variant,
          sku: split.sku,
          imageUrl,
        },
        allItems,
      ),
    [allItems, editingItem?.item_id, orderId, name, split.variant, split.sku, imageUrl],
  );

  return {
    name,
    setName,
    category,
    setCategory,
    variant,
    setVariant,
    sku,
    setSku,
    sizesInput,
    setSizesInput,
    quantity,
    setQuantity,
    unitPrice,
    setUnitPrice,
    imageUrl,
    setImageUrl,
    syncToSiblings,
    setSyncToSiblings,
    decision,
    setDecision,
    notes,
    setNotes,
    imageExplicitlyChanged,
    setImageExplicitlyChanged,
    initialBaselineRef,
    split,
    siblingItemsInOrder,
    inheritedImageUrl,
  };
}

interface ItemFormSheetProps {
  open: boolean;
  onClose: () => void;
  orderId: string;
  editingItem?: ItemRecord | null;
}

export function ItemFormSheet({ open, onClose, orderId, editingItem }: ItemFormSheetProps) {
  const { dict } = useI18n();
  const { snapshot, busyMessage, addItemsToOrder, updateItem, uploadItemImage } = useAppStore();
  const f = dict.forms.item;
  const allItems = snapshot?.items ?? EMPTY_ITEMS;
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const fields = useItemFormFields(open, orderId, editingItem, allItems);
  const modalGuard = useAsyncModalGuard(open, `${orderId}:${editingItem?.item_id ?? 'new'}`);
  const guardedClose = modalGuard.createGuardedClose(onClose);
  const isBusy = Boolean(busyMessage) || modalGuard.submitting;

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await modalGuard.runGuardedAsync(async (isCurrent) => {
      const uploadedUrl = await uploadItemImage(file, orderId);
      if (uploadedUrl && isCurrent()) {
        fields.setImageExplicitlyChanged(true);
        fields.setImageUrl(uploadedUrl);
      }
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fields.name.trim()) return;
    const validPrice = parseCurrencyAmount(fields.unitPrice);
    const finalImageUrl = fields.imageUrl.trim() || fields.inheritedImageUrl;

    await modalGuard.runGuardedAsync(async (isCurrent) => {
      if (editingItem) {
        const { dirtyPatch, imageActuallyChanged } = buildDirtyItemPatch({
          base: fields.initialBaselineRef.current,
          editingItem,
          name: fields.name,
          category: fields.category,
          variant: fields.split.variant,
          sku: fields.split.sku,
          size: fields.sizesInput,
          quantity: fields.quantity,
          validPrice,
          imageUrl: fields.imageUrl,
          finalImageUrl,
          imageExplicitlyChanged: fields.imageExplicitlyChanged,
          decision: fields.decision,
          notes: fields.notes,
        });
        const siblingIds =
          fields.syncToSiblings && imageActuallyChanged
            ? fields.siblingItemsInOrder.map((s) => s.item_id)
            : [];
        if (Object.keys(dirtyPatch).length > 0 || siblingIds.length > 0) {
          await updateItem(editingItem.item_id, dirtyPatch, siblingIds);
        }
        if (isCurrent()) onClose();
        return;
      }

      const tokens = parseSizeTokens(fields.sizesInput);
      await addItemsToOrder(
        orderId,
        tokens.map((tok) => ({
          name: fields.name.trim(),
          category: fields.category.trim(),
          variant: fields.split.variant,
          sku: fields.split.sku,
          size: tok.size,
          quantity: tok.quantity,
          unit_price: validPrice,
          image_url: finalImageUrl,
          notes: fields.notes.trim(),
        })),
      );
      if (isCurrent()) onClose();
    });
  };

  const previewUrl = fields.imageUrl.trim() || fields.inheritedImageUrl;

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
            disabled={!fields.name.trim() || isBusy}
            className="flex-1 rounded-xl bg-[#007AFF] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm disabled:opacity-40 sm:flex-none"
          >
            {editingItem ? dict.app.saveChanges : f.createSubmit}
          </button>
        </div>
      }
    >
      <form id="item-form" onSubmit={handleSubmit} className="space-y-4">
        <ItemFieldsCard
          isEditing={Boolean(editingItem)}
          name={fields.name}
          onNameChange={fields.setName}
          category={fields.category}
          onCategoryChange={fields.setCategory}
          variant={fields.variant}
          onVariantChange={fields.setVariant}
          sku={fields.sku}
          onSkuChange={fields.setSku}
          sizesInput={fields.sizesInput}
          onSizesInputChange={fields.setSizesInput}
          quantity={fields.quantity}
          onQuantityChange={fields.setQuantity}
          unitPrice={fields.unitPrice}
          onUnitPriceChange={fields.setUnitPrice}
          decision={fields.decision}
          onDecisionChange={fields.setDecision}
          notes={fields.notes}
          onNotesChange={fields.setNotes}
        />

        <ItemImageSection
          isEditing={Boolean(editingItem)}
          isBusy={isBusy}
          name={fields.name}
          imageUrl={fields.imageUrl}
          onImageUrlChange={fields.setImageUrl}
          previewUrl={previewUrl}
          inheritedImageUrl={fields.inheritedImageUrl}
          fileInputRef={fileInputRef}
          onImageUpload={handleImageUpload}
          siblingItemsInOrder={fields.siblingItemsInOrder}
          syncToSiblings={fields.syncToSiblings}
          onToggleSyncToSiblings={() => fields.setSyncToSiblings((v) => !v)}
        />
      </form>
    </SheetModal>
  );
}
