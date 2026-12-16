import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Plus,
  QrCode,
  Receipt,
  Star,
} from 'lucide-react';
import type {
  AttachmentRecord,
  CanonicalAttachmentTag,
  ItemRecord,
  ReturnRecord,
  ShipmentRecord,
} from '../../types/domain';
import { formatFileSize } from '../../lib/attachmentCompression';
import {
  getMediaAuthEpoch,
  resolveInlineImagePreviewUrl,
  subscribeMediaAuthEpoch,
} from '../../lib/attachmentPreview';
import {
  getAttachmentTagLabel,
  getAttachmentTagMeta,
  isImageFileLike,
  isImportantAttachmentCategory,
  isPdfFileLike,
  isReturnQrCategory,
  normalizeAttachmentCategory,
  sortAttachmentsByLifecycle,
} from '../../lib/attachmentTags';
import { getDriveFolderUrl } from '../../lib/google/driveClient';
import { isPendingQueuedAttachment } from '../../store/useAppStore';
import { useI18n } from '../../i18n';

interface AttachmentThumbProps {
  attachment: AttachmentRecord;
  workspaceMode: 'google' | 'memory';
}

function AttachmentThumb({ attachment, workspaceMode }: AttachmentThumbProps) {
  const [src, setSrc] = useState<string>('');
  const [failed, setFailed] = useState(false);
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined');
  const [authEpoch, setAuthEpoch] = useState<number>(() => getMediaAuthEpoch());
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return subscribeMediaAuthEpoch((nextEpoch) => setAuthEpoch(nextEpoch));
  }, []);

  const isPdf = isPdfFileLike({ type: attachment.mime_type, name: attachment.file_name });
  const isImage = !isPdf && isImageFileLike({ type: attachment.mime_type, name: attachment.file_name });

  useEffect(() => {
    if (!isImage || visible) return;
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '120px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [isImage, visible]);

  useEffect(() => {
    setFailed(false);
    if (!isImage) {
      setSrc('');
      return;
    }
    if (!visible) return;
    let cancelled = false;
    void resolveInlineImagePreviewUrl(attachment.drive_file_id, {
      workspaceMode,
      size: 'thumb',
    }).then((url) => {
      if (!cancelled) setSrc(url ?? '');
    });
    return () => {
      cancelled = true;
    };
  }, [attachment.drive_file_id, isImage, visible, workspaceMode, authEpoch]);

  if (isPdf) {
    return (
      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#FF3B30]/10 text-[#FF3B30] ring-1 ring-black/[0.05]">
        <FileText className="h-5 w-5" />
      </div>
    );
  }

  return (
    <div ref={containerRef} className="h-11 w-11 shrink-0">
      {isImage && src && !failed ? (
        <img
          src={src}
          alt={attachment.file_name}
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-11 w-11 rounded-xl bg-[#F2F2F7] object-cover ring-1 ring-black/[0.06]"
        />
      ) : (
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#F2F2F7] text-[#8E8E93] ring-1 ring-black/[0.05]">
          <ImageIcon className="h-5 w-5" />
        </div>
      )}
    </div>
  );
}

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
  const { locale, dict, fmt } = useI18n();
  const [filter, setFilter] = useState<FilterBucket>('all');
  const a = dict.attachments;

  const sorted = useMemo(() => sortAttachmentsByLifecycle(attachments), [attachments]);

  const counts = useMemo(() => {
    let important = 0;
    let orderShipping = 0;
    let retCount = 0;
    for (const att of sorted) {
      const meta = getAttachmentTagMeta(att.category);
      if (meta.isImportant) important += 1;
      if (meta.group === 'order' || meta.group === 'shipping') orderShipping += 1;
      if (meta.group === 'return') retCount += 1;
    }
    return {
      all: sorted.length,
      important,
      order_shipping: orderShipping,
      returns: retCount,
    };
  }, [sorted]);

  const filtered = useMemo(() => {
    if (!showFilters || filter === 'all') return sorted;
    return sorted.filter((att) => {
      const meta = getAttachmentTagMeta(att.category);
      if (filter === 'important') return meta.isImportant;
      if (filter === 'order_shipping') return meta.group === 'order' || meta.group === 'shipping';
      return meta.group === 'return';
    });
  }, [sorted, showFilters, filter]);

  const shipmentSeqMap = useMemo(() => {
    const m = new Map<string, number>();
    shipments.forEach((s, idx) => m.set(s.shipment_id, idx + 1));
    return m;
  }, [shipments]);

  const returnSeqMap = useMemo(() => {
    const m = new Map<string, number>();
    returns.forEach((r, idx) => m.set(r.return_id, idx + 1));
    return m;
  }, [returns]);

  const itemNameMap = useMemo(() => {
    const m = new Map<string, string>();
    items.forEach((it) => m.set(it.item_id, it.name));
    return m;
  }, [items]);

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

      {/* Contextual 1-tap quick upload tag chips */}
      {canEdit && onOpenUpload && quickUploadTags && quickUploadTags.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-0.5">
          {quickUploadTags.map((tag) => {
            const meta = getAttachmentTagMeta(tag);
            const label = getAttachmentTagLabel(tag, locale);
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
                {fmt(a.quickAddTagBtn, { tag: label })}
              </button>
            );
          })}
        </div>
      )}

      {/* Filter bar (only shown when order has >= 2 attachments and showFilters is enabled) */}
      {showFilters && sorted.length >= 2 && (
        <div className="flex flex-wrap gap-1.5 px-0.5">
          {(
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
          )
            .filter((item) => item.show)
            .map((item) => (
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

      {filtered.length === 0 ? (
        <div className="ios-card px-4 py-5 text-center text-[13px] text-[#8E8E93]">{emptyText}</div>
      ) : (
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
      )}
    </section>
  );
}

interface ReturnProofStripProps {
  ret: ReturnRecord;
  attachments: readonly AttachmentRecord[];
  canEdit: boolean;
  onPreview: (attachment: AttachmentRecord) => void;
  onQuickUpload?: (presetTag: CanonicalAttachmentTag) => void;
}

/**
 * High-priority proof strip rendered directly inside Return cards & ReturnDetailSheet:
 * - Surfaces `return_qr` (Drop-off QR Code) with a prominent 1-tap scanner-ready button
 * - Surfaces `return_label`, `return_carrier_receipt`, and `return_store_receipt` right inline
 * - Offers contextual 1-tap quick upload when a key proof for the current stage is missing
 */
export function ReturnProofStrip({
  ret,
  attachments,
  canEdit,
  onPreview,
  onQuickUpload,
}: ReturnProofStripProps) {
  const { locale, dict, fmt } = useI18n();
  const a = dict.attachments;

  const sorted = useMemo(() => sortAttachmentsByLifecycle(attachments), [attachments]);

  const qrAttachments = sorted.filter((att) => isReturnQrCategory(att.category));
  const labelAttachments = sorted.filter(
    (att) => normalizeAttachmentCategory(att.category) === 'return_label',
  );
  const receiptAttachments = sorted.filter((att) => {
    const c = normalizeAttachmentCategory(att.category);
    return c === 'return_carrier_receipt' || c === 'return_store_receipt';
  });
  const otherAttachments = sorted.filter((att) => !isImportantAttachmentCategory(att.category));

  // Suggest the most relevant missing important proof for the return's current stage
  let suggestedUploadTag: CanonicalAttachmentTag | null = null;
  if (canEdit && onQuickUpload) {
    if (
      (ret.status === 'pending' || ret.status === 'requested' || ret.status === 'packed') &&
      qrAttachments.length === 0 &&
      labelAttachments.length === 0
    ) {
      suggestedUploadTag = 'return_qr';
    } else if (
      ret.return_method === 'mail' &&
      (ret.status === 'shipped' || ret.status === 'delivered' || ret.status === 'return_completed') &&
      receiptAttachments.length === 0
    ) {
      suggestedUploadTag = 'return_carrier_receipt';
    } else if (
      ret.return_method === 'in_store' &&
      ret.status === 'return_completed' &&
      receiptAttachments.length === 0
    ) {
      suggestedUploadTag = 'return_store_receipt';
    }
  }

  if (sorted.length === 0 && !suggestedUploadTag) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
      {qrAttachments.map((att, idx) => (
        <button
          key={att.attachment_id}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onPreview(att);
          }}
          className="inline-flex items-center gap-1 rounded-full bg-[#7E22CE] px-2.5 py-1 text-[11.5px] font-semibold text-white shadow-xs transition hover:bg-[#6B21A8] active:scale-95"
        >
          <QrCode className="h-3.5 w-3.5" />
          {qrAttachments.length > 1 ? `${a.showQrQuickBtn} #${idx + 1}` : a.showQrQuickBtn}
        </button>
      ))}

      {labelAttachments.map((att, idx) => (
        <button
          key={att.attachment_id}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onPreview(att);
          }}
          className="inline-flex items-center gap-1 rounded-full bg-[#EDE9FE] px-2.5 py-1 text-[11.5px] font-semibold text-[#5B21B6] ring-1 ring-[#5B21B6]/20 transition hover:bg-[#DDD6FE] active:scale-95"
        >
          <FileText className="h-3 w-3" />
          {labelAttachments.length > 1
            ? `${a.viewReturnLabelBtn} #${idx + 1}`
            : a.viewReturnLabelBtn}
        </button>
      ))}

      {receiptAttachments.map((att, idx) => {
        const isStore = normalizeAttachmentCategory(att.category) === 'return_store_receipt';
        const baseLabel = isStore ? a.storeReceiptPill : a.carrierReceiptPill;
        return (
          <button
            key={att.attachment_id}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onPreview(att);
            }}
            className="inline-flex items-center gap-1 rounded-full bg-[#FFE4E6] px-2.5 py-1 text-[11.5px] font-semibold text-[#BE123C] ring-1 ring-[#BE123C]/20 transition hover:bg-[#FECDD3] active:scale-95"
          >
            <Receipt className="h-3 w-3" />
            {receiptAttachments.length > 1 ? `${baseLabel} #${idx + 1}` : baseLabel}
          </button>
        );
      })}

      {otherAttachments.map((att) => {
        const meta = getAttachmentTagMeta(att.category);
        return (
          <button
            key={att.attachment_id}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onPreview(att);
            }}
            style={{ backgroundColor: meta.pillBg, color: meta.pillText }}
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold transition hover:opacity-85 active:scale-95"
          >
            {getAttachmentTagLabel(att.category, locale)}
          </button>
        );
      })}

      {suggestedUploadTag && onQuickUpload && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onQuickUpload(suggestedUploadTag!);
          }}
          className="inline-flex items-center gap-1 rounded-full border border-dashed border-[#6D28D9]/40 bg-white/70 px-2.5 py-0.5 text-[11px] font-semibold text-[#5B21B6] transition hover:bg-white active:scale-95"
        >
          <Plus className="h-3 w-3" />
          {fmt(a.quickAddTagBtn, { tag: getAttachmentTagLabel(suggestedUploadTag, locale) })}
        </button>
      )}
    </div>
  );
}

interface ShipmentProofStripProps {
  attachments: readonly AttachmentRecord[];
  onPreview: (attachment: AttachmentRecord) => void;
}

export function ShipmentProofStrip({ attachments, onPreview }: ShipmentProofStripProps) {
  const { locale } = useI18n();
  const sorted = useMemo(() => sortAttachmentsByLifecycle(attachments), [attachments]);
  if (sorted.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-1">
      {sorted.map((att) => {
        const meta = getAttachmentTagMeta(att.category);
        return (
          <button
            key={att.attachment_id}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onPreview(att);
            }}
            style={{ backgroundColor: meta.pillBg, color: meta.pillText }}
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold transition hover:opacity-85 active:scale-95"
          >
            {getAttachmentTagLabel(att.category, locale)}
          </button>
        );
      })}
    </div>
  );
}
