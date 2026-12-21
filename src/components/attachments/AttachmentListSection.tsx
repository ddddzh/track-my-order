import { useMemo, useState } from 'react';
import { FolderOpen, Plus, Star } from 'lucide-react';
import type {
  AttachmentRecord,
  CanonicalAttachmentTag,
  ItemRecord,
  ReturnRecord,
  ShipmentRecord,
} from '../../types/domain';
import { formatFileSize } from '../../lib/attachmentCompression';
import {
  getAttachmentTagLabel,
  getAttachmentTagMeta,
  sortAttachmentsByLifecycle,
} from '../../lib/attachmentTags';
import { getDriveFolderUrl } from '../../lib/workspaceUrl';
import { isPendingQueuedAttachment } from '../../store/useAppStore';
import { useI18n } from '../../i18n';
import { AttachmentThumb } from './AttachmentThumb';
import { ReturnProofStrip, ShipmentProofStrip } from './AttachmentProofStrips';

export { ReturnProofStrip, ShipmentProofStrip };

type FilterBucket = 'all' | 'important' | 'order_shipping' | 'returns';

interface AttachmentListSectionProps {
  title: string;
  emptyText: string;
  attachments: readonly AttachmentRecord[];
  workspaceMode: 'google' | 'memory';
  canEdit: boolean;
  shipments?: readonly ShipmentRecord[];
  returns?: readonly ReturnRecord[];
  items?: readonly ItemRecord[];
  orderFolderId?: string;
  showFilters?: boolean;
  quickUploadTags?: readonly CanonicalAttachmentTag[];
  onPreview: (attachment: AttachmentRecord) => void;
  onOpenUpload?: (presetTag?: CanonicalAttachmentTag) => void;
}

function AttachmentListRows({
  filtered,
  emptyText,
  workspaceMode,
  resolveScopeBadge,
  onPreview,
}: {
  filtered: readonly AttachmentRecord[];
  emptyText: string;
  workspaceMode: 'google' | 'memory';
  resolveScopeBadge: (att: AttachmentRecord) => string;
  onPreview: (attachment: AttachmentRecord) => void;
}) {
  const { locale, dict } = useI18n();

  if (filtered.length === 0) {
    return (
      <div className="ios-card px-4 py-5 text-center text-[13px] text-[#8E8E93]">{emptyText}</div>
    );
  }

  return (
    <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
      {filtered.map((att) => {
        const meta = getAttachmentTagMeta(att.category);
        const tagLabel = getAttachmentTagLabel(att.category, locale);
        const scopeBadge = resolveScopeBadge(att);
        return (
          <button
            key={att.attachment_id}
            type="button"
            onClick={() => onPreview(att)}
            className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition hover:bg-black/[0.025] active:bg-black/[0.04]"
          >
            <AttachmentThumb attachment={att} workspaceMode={workspaceMode} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  style={{ backgroundColor: meta.pillBg, color: meta.pillText }}
                  className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                >
                  {meta.isImportant && <Star className="h-2.5 w-2.5 fill-current" />}
                  {tagLabel}
                </span>
                {scopeBadge && (
                  <span className="rounded-full bg-black/[0.06] px-2 py-0.5 text-[10.5px] font-medium text-[#48484A]">
                    {scopeBadge}
                  </span>
                )}
                {isPendingQueuedAttachment(att) && (
                  <span className="rounded-full bg-[#FF9500]/15 px-2 py-0.5 text-[10.5px] font-semibold text-[#C93400]">
                    {dict.sync.pendingBadge}
                  </span>
                )}
                <span className="text-[11px] tabular-nums text-[#8E8E93]">
                  {formatFileSize(att.file_size)}
                </span>
              </div>
              <div className="mt-1 truncate font-mono text-[11.5px] text-[#48484A]">
                {att.file_name}
              </div>
              {att.notes && (
                <div className="mt-0.5 truncate text-[11.5px] text-[#6E6E73]">{att.notes}</div>
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}

function computeAttachmentFilterCounts(sorted: readonly AttachmentRecord[]) {
  let important = 0;
  let orderShipping = 0;
  let retCount = 0;
  for (const att of sorted) {
    const meta = getAttachmentTagMeta(att.category);
    if (meta.isImportant) important += 1;
    if (meta.group === 'order' || meta.group === 'shipping') orderShipping += 1;
    if (meta.group === 'return') retCount += 1;
  }
  return { all: sorted.length, important, order_shipping: orderShipping, returns: retCount };
}

function AttachmentQuickUploadTags({
  quickUploadTags,
  onOpenUpload,
}: {
  quickUploadTags: readonly CanonicalAttachmentTag[];
  onOpenUpload: (presetTag?: CanonicalAttachmentTag) => void;
}) {
  const { locale, dict, fmt } = useI18n();
  return (
    <div className="flex flex-wrap gap-1.5 px-0.5">
      {quickUploadTags.map((tag) => {
        const meta = getAttachmentTagMeta(tag);
        return (
          <button
            key={tag}
            type="button"
            onClick={() => onOpenUpload(tag)}
            style={{
              backgroundColor: meta.isImportant ? meta.pillBg : 'rgba(0, 122, 255, 0.08)',
              color: meta.isImportant ? meta.pillText : '#007AFF',
            }}
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition hover:opacity-85 active:scale-95"
          >
            {meta.isImportant ? (
              <Star className="h-3 w-3 fill-current" />
            ) : (
              <Plus className="h-3 w-3" />
            )}
            {fmt(dict.attachments.quickAddTagBtn, { tag: getAttachmentTagLabel(tag, locale) })}
          </button>
        );
      })}
    </div>
  );
}

export function AttachmentListSection({
  title,
  emptyText,
  attachments,
  workspaceMode,
  canEdit,
  shipments = [],
  returns = [],
  items = [],
  orderFolderId,
  showFilters = false,
  quickUploadTags,
  onPreview,
  onOpenUpload,
}: AttachmentListSectionProps) {
  const { dict, fmt } = useI18n();
  const [filter, setFilter] = useState<FilterBucket>('all');
  const a = dict.attachments;

  const sorted = useMemo(() => sortAttachmentsByLifecycle(attachments), [attachments]);
  const counts = useMemo(() => computeAttachmentFilterCounts(sorted), [sorted]);

  const filtered = useMemo(() => {
    if (!showFilters || filter === 'all') return sorted;
    return sorted.filter((att) => {
      const meta = getAttachmentTagMeta(att.category);
      if (filter === 'important') return meta.isImportant;
      if (filter === 'order_shipping') return meta.group === 'order' || meta.group === 'shipping';
      return meta.group === 'return';
    });
  }, [sorted, showFilters, filter]);

  const shipmentSeqMap = useMemo(
    () => new Map(shipments.map((s, idx) => [s.shipment_id, idx + 1])),
    [shipments],
  );
  const returnSeqMap = useMemo(
    () => new Map(returns.map((r, idx) => [r.return_id, idx + 1])),
    [returns],
  );
  const itemNameMap = useMemo(
    () => new Map(items.map((it) => [it.item_id, it.name])),
    [items],
  );

  const resolveScopeBadge = (att: AttachmentRecord): string => {
    if (att.target_type === 'shipment') {
      const seq = shipmentSeqMap.get(att.target_id);
      return seq ? fmt(a.scopeParcel, { seq }) : '';
    }
    if (att.target_type === 'return') {
      const seq = returnSeqMap.get(att.target_id);
      return seq ? fmt(a.scopeReturn, { seq }) : '';
    }
    if (att.target_type === 'item') {
      const name = itemNameMap.get(att.target_id);
      return name ? `${a.scopeItem} · ${name}` : a.scopeItem;
    }
    return '';
  };

  const filterChips = (
    [
      { id: 'all', label: fmt(a.filters.all, { count: counts.all }), show: true },
      {
        id: 'important',
        label: fmt(a.filters.important, { count: counts.important }),
        show: counts.important > 0,
      },
      {
        id: 'order_shipping',
        label: fmt(a.filters.order_shipping, { count: counts.order_shipping }),
        show: counts.order_shipping > 0,
      },
      {
        id: 'returns',
        label: fmt(a.filters.returns, { count: counts.returns }),
        show: counts.returns > 0,
      },
    ] as const
  ).filter((item) => item.show);

  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <h3 className="text-[13px] font-semibold text-[#6E6E73]">{title}</h3>
        <div className="flex items-center gap-2.5">
          {workspaceMode === 'google' && orderFolderId && (
            <a
              href={getDriveFolderUrl(orderFolderId)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-[#6E6E73] hover:text-[#007AFF]"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              {a.openDriveFolder}
            </a>
          )}
          {canEdit && onOpenUpload && (
            <button
              type="button"
              onClick={() => onOpenUpload()}
              className="text-[13px] font-semibold text-[#007AFF] hover:underline"
            >
              {dict.detail.uploadBtn}
            </button>
          )}
        </div>
      </div>

      {canEdit && onOpenUpload && quickUploadTags && quickUploadTags.length > 0 && (
        <AttachmentQuickUploadTags
          quickUploadTags={quickUploadTags}
          onOpenUpload={onOpenUpload}
        />
      )}

      {showFilters && sorted.length >= 2 && (
        <div className="flex flex-wrap gap-1.5 px-0.5">
          {filterChips.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilter(item.id)}
              className={`rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition ${
                filter === item.id
                  ? 'bg-[#1C1C1E] text-white'
                  : 'bg-black/[0.05] text-[#6E6E73] hover:bg-black/[0.09]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      <AttachmentListRows
        filtered={filtered}
        emptyText={emptyText}
        workspaceMode={workspaceMode}
        resolveScopeBadge={resolveScopeBadge}
        onPreview={onPreview}
      />
    </section>
  );
}
