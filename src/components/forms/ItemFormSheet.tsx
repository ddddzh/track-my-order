import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ImagePlus, Sparkles, X } from 'lucide-react';
import type { ItemRecord } from '../../types/domain';
import { parseSizeTokens, splitVariantAndSku } from '../../lib/itemParser';
import { findSiblingStyleItems, resolveItemImageUrl } from '../../lib/itemImage';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';
import { ItemThumbnail } from '../ui/ItemThumbnail';

interface ItemFormSheetProps {
  open: boolean;
  onClose: () => void;
  orderId: string;
  editingItem?: ItemRecord | null;
}

export function ItemFormSheet({ open, onClose, orderId, editingItem }: ItemFormSheetProps) {
  const { snapshot, busyMessage, addItemsToOrder, updateItem, uploadItemImage } = useAppStore();

  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [variant, setVariant] = useState('');
  const [sku, setSku] = useState('');
  const [sizesInput, setSizesInput] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [unitPrice, setUnitPrice] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [syncToSiblings, setSyncToSiblings] = useState(true);
  const [notes, setNotes] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const allItems = snapshot?.items ?? [];

  useEffect(() => {
    if (!open) return;
    if (editingItem) {
      setName(editingItem.name);
      setCategory(editingItem.category);
      setVariant(editingItem.variant);
      setSku(editingItem.sku);
      setSizesInput(editingItem.size);
      setQuantity(editingItem.quantity);
      setUnitPrice(editingItem.unit_price !== null ? String(editingItem.unit_price) : '');
      setImageUrl(editingItem.image_url);
      setSyncToSiblings(true);
      setNotes(editingItem.notes);
    } else {
      setName('');
      setCategory('');
      setVariant('');
      setSku('');
      setSizesInput('');
      setQuantity(1);
      setUnitPrice('');
      setImageUrl('');
      setSyncToSiblings(true);
      setNotes('');
    }
  }, [open, editingItem]);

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
    if (imageUrl.trim()) return '';
    const split = sku.trim() ? { variant: variant.trim(), sku: sku.trim() } : splitVariantAndSku(variant);
    if (!name.trim() && !split.sku) return '';
    const fakeItem: ItemRecord = {
      item_id: editingItem?.item_id ?? '__draft__',
      order_id: orderId,
      category: '',
      name,
      variant: split.variant,
      sku: split.sku,
      size: '',
      quantity: 1,
      unit_price: null,
      image_url: '',
      shipment_id: '',
      decision: 'undecided',
      return_id: '',
      notes: '',
      updated_at: '',
    };
    return resolveItemImageUrl(fakeItem, allItems);
  }, [allItems, editingItem?.item_id, orderId, name, variant, sku, imageUrl]);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const uploadedUrl = await uploadItemImage(file, orderId);
    if (uploadedUrl) {
      setImageUrl(uploadedUrl);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    const split = sku.trim() ? { variant: variant.trim(), sku: sku.trim() } : splitVariantAndSku(variant);
    const cleanedPrice = unitPrice.replace(/[$,\s]/g, '');
    const parsedPrice = cleanedPrice ? Number(cleanedPrice) : null;
    const validPrice = parsedPrice !== null && Number.isFinite(parsedPrice) ? parsedPrice : null;
    const finalImageUrl = imageUrl.trim() || inheritedImageUrl;

    if (editingItem) {
      const siblingIds =
        syncToSiblings && finalImageUrl !== editingItem.image_url
          ? siblingItemsInOrder.map((s) => s.item_id)
          : [];
      await updateItem(
        editingItem.item_id,
        {
          name,
          category,
          variant: split.variant,
          sku: split.sku,
          size: sizesInput.trim(),
          quantity,
          unit_price: validPrice,
          image_url: finalImageUrl,
          notes,
        },
        siblingIds,
      );
      onClose();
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
    onClose();
  };

  const previewUrl = imageUrl.trim() || inheritedImageUrl;

  return (
    <SheetModal
      open={open}
      onClose={onClose}
      title={editingItem ? '编辑商品' : '添加商品'}
      subtitle={editingItem ? editingItem.name : '支持一次输入多个尺码，图片自动复用到同款各尺码'}
      footer={
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2.5 text-[15px] font-medium text-[#6E6E73]"
          >
            取消
          </button>
          <button
            type="submit"
            form="item-form"
            disabled={!name.trim() || Boolean(busyMessage)}
            className="flex-1 rounded-xl bg-[#007AFF] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm disabled:opacity-40 sm:flex-none"
          >
            {editingItem ? '保存修改' : '添加到订单'}
          </button>
        </div>
      }
    >
      <form id="item-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="ios-card divide-y divide-black/[0.07] overflow-hidden">
          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">商品名称 *</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如 Luxe Jersey Rugby Polo"
              className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-2 divide-x divide-black/[0.07]">
            <div className="p-3.5">
              <label className="block text-[12px] font-medium text-[#8E8E93]">颜色 / 副标题</label>
              <input
                type="text"
                value={variant}
                onChange={(e) => setVariant(e.target.value)}
                placeholder="White HQ8683-100"
                className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
              />
            </div>
            <div className="p-3.5">
              <label className="block text-[12px] font-medium text-[#8E8E93]">SKU / 型号</label>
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
                {editingItem ? '尺码' : '尺码（逗号批量 / *N）'}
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
                单价 USD（可选，助部分退货估算）
              </label>
              <div className="mt-1 flex items-center gap-1">
                <span className="text-[#8E8E93]">$</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={unitPrice}
                  onChange={(e) => setUnitPrice(e.target.value)}
                  placeholder="可选"
                  className="w-full bg-transparent tabular-nums text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
                />
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 divide-x divide-black/[0.07]">
            {editingItem ? (
              <div className="p-3.5">
                <label className="block text-[12px] font-medium text-[#8E8E93]">数量</label>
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
                <label className="block text-[12px] font-medium text-[#8E8E93]">备注</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="可选备注"
                  className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
                />
              </div>
            )}
            <div className="p-3.5">
              <label className="block text-[12px] font-medium text-[#8E8E93]">种类（可选）</label>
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
            <div className="p-3.5">
              <label className="block text-[12px] font-medium text-[#8E8E93]">备注</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="可选备注"
                className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
              />
            </div>
          )}
        </div>

        {/* Product Image (Optional + Reuse across sizes!) */}
        <section>
          <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
            商品图片（可选 · 有则展示，同款不同尺码自动复用）
          </h3>
          <div className="ios-card space-y-3 p-3.5">
            <div className="flex items-center gap-3">
              {previewUrl && <ItemThumbnail imageUrl={previewUrl} alt={name || '预览'} size="lg" />}
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                    placeholder="粘贴官网图片链接 https://... 或点击右侧上传"
                    className="w-full rounded-xl bg-[#F2F2F7] px-3 py-2 text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
                  />
                  {imageUrl && (
                    <button
                      type="button"
                      onClick={() => setImageUrl('')}
                      aria-label="清除图片"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F2F2F7] text-[#8E8E93]"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={Boolean(busyMessage)}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#007AFF]/10 px-3 py-1 text-[12px] font-semibold text-[#007AFF]"
                  >
                    <ImagePlus className="h-3.5 w-3.5" />
                    从相册 / 文件上传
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
                      已自动匹配同款图片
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
                  同时将此图片复用到本单同款同色其余{' '}
                  <strong>{siblingItemsInOrder.length}</strong> 个尺码（
                  {siblingItemsInOrder
                    .map((s) => s.size || '默认')
                    .slice(0, 4)
                    .join('、')}
                  ）
                </span>
              </button>
            )}
          </div>
        </section>
      </form>
    </SheetModal>
  );
}
