import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  FileText,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { EntityCandidate, ReturnStatus } from '../../types/domain';
import {
  buildEntityMap,
  getEntityCandidates,
  normalizeEntityName,
  resolveOrderMerchant,
} from '../../lib/google/schema';
import { formatUsd } from '../../lib/id';
import {
  parseMarkdownOrders,
  type ParsedMarkdownOrder,
} from '../../lib/markdownImporter';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';

interface MarkdownImportSheetProps {
  open: boolean;
  onClose: () => void;
}

const SAMPLE_NOTE = `# Order
## Merchant
soccer.com
## Order Number
0438256363
## Date
2026-08-07
## Items
- Adidas Predator 94 Reverse FG
  - 9.5
  - 10
## Purchase
- Amount
  - 375.32
- Card
  - Amex Platinum Charles Schwab

# Shipping
## Tracking Number
383162322307
## Tracking Link
https://www.fedex.com/wtrk/track/?tracknumbers=383162322307&locale=en_US
## Ship Date
2026-08-14
## Received Date
2026-08-21

# Return
## Return Tracking Number
9202394653041557740945
## Return Tracking Link
?
## Ship Date
2026-08-28
## Delivery Date
2026-0`;

/**
 * Finds an active canonical payment card name to unify an imported card string against:
 * matches normalized text variants (casing/spacing) or trailing 4-digit card numbers.
 */
export function findCanonicalCardSuggestion(
  card: string,
  cardCandidates: readonly EntityCandidate[],
): string | null {
  const clean = card.trim();
  if (!clean) return null;
  const activeCards = cardCandidates.filter((c) => c.status === 'active');
  if (activeCards.some((c) => c.name === clean)) return null;

  const norm = normalizeEntityName(clean);
  const normMatch = activeCards.find(
    (c) => normalizeEntityName(c.normalized_name || c.name) === norm,
  );
  if (normMatch && normMatch.name !== clean) {
    return normMatch.name;
  }

  const digits = clean.match(/\d{4}$/)?.[0];
  if (digits) {
    const digitMatch = activeCards.find((c) => c.name.includes(digits) && c.name !== clean);
    if (digitMatch) return digitMatch.name;
  }
  return null;
}

/**
 * Resolves a parsed merchant string against active canonical catalog merchants for preview & duplicate detection.
 */
export function resolveCanonicalMerchantName(
  rawMerchant: string,
  merchantCandidates: readonly EntityCandidate[],
): string {
  const clean = rawMerchant.trim();
  if (!clean) return '';
  const norm = normalizeEntityName(clean);
  const match = merchantCandidates.find(
    (c) =>
      c.status === 'active' &&
      normalizeEntityName(c.normalized_name || c.name) === norm,
  );
  return match ? match.name : clean;
}

export function MarkdownImportSheet({ open, onClose }: MarkdownImportSheetProps) {
  const { locale, dict, fmt } = useI18n();
  const { activeWorkspace, snapshot, busyMessage, importMarkdownOrders } = useAppStore();
  const canEdit = activeWorkspace ? activeWorkspace.canEdit : true;
  const [rawText, setRawText] = useState('');
  const [excludedIndexes, setExcludedIndexes] = useState<Record<number, boolean>>({});
  const [cardOverrides, setCardOverrides] = useState<Record<number, string>>({});
  const [returnStatusOverrides, setReturnStatusOverrides] = useState<Record<number, ReturnStatus>>(
    {},
  );
  const [expandedIndexes, setExpandedIndexes] = useState<Record<number, boolean>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setRawText('');
    setExcludedIndexes({});
    setCardOverrides({});
    setReturnStatusOverrides({});
    setExpandedIndexes({});
  }, [open]);

  const parsedOrders = useMemo(() => {
    void locale;
    return parseMarkdownOrders(rawText);
  }, [rawText, locale]);

  const merchantCandidates = useMemo(
    () => (snapshot ? getEntityCandidates(snapshot, 'merchant') : []),
    [snapshot],
  );
  const cardCandidates = useMemo(
    () => (snapshot ? getEntityCandidates(snapshot, 'payment_card') : []),
    [snapshot],
  );

  const existingOrderKeys = useMemo(() => {
    const set = new Set<string>();
    const entityMap = buildEntityMap(snapshot?.entities ?? []);
    for (const o of snapshot?.orders ?? []) {
      const canonicalMerchant = resolveOrderMerchant(o, entityMap).displayName;
      if (canonicalMerchant && o.order_number) {
        set.add(
          `${normalizeEntityName(canonicalMerchant)}||${o.order_number.trim().toLowerCase()}`,
        );
      }
    }
    return set;
  }, [snapshot?.orders, snapshot?.entities]);

  const finalOrdersToImport = useMemo<ParsedMarkdownOrder[]>(() => {
    return parsedOrders
      .map((order, idx) => {
        if (excludedIndexes[idx]) return null;
        const overriddenCard = cardOverrides[idx] ?? order.card;
        const canonicalMerchant = resolveCanonicalMerchantName(order.merchant, merchantCandidates);
        const overriddenRetStatus = returnStatusOverrides[idx];
        return {
          ...order,
          merchant: canonicalMerchant || order.merchant,
          card: overriddenCard,
          returns: overriddenRetStatus
            ? order.returns.map((r) => ({ ...r, status: overriddenRetStatus }))
            : order.returns,
        };
      })
      .filter((o): o is ParsedMarkdownOrder => o !== null);
  }, [parsedOrders, excludedIndexes, cardOverrides, returnStatusOverrides, merchantCandidates]);

  const handleLoadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    const texts = await Promise.all(files.map((f) => f.text()));
    setRawText((prev) => [prev.trim(), ...texts.map((t) => t.trim())].filter(Boolean).join('\n\n'));
  };

  const handleImport = async () => {
    if (!canEdit || finalOrdersToImport.length === 0) return;
    const count = await importMarkdownOrders(finalOrdersToImport);
    if (count > 0) onClose();
  };

  const totalUnitsSelected = finalOrdersToImport.reduce(
    (sum, o) => sum + o.items.reduce((s, i) => s + i.quantity, 0),
    0,
  );
  const f = dict.forms.markdownImport;

  return (
    <SheetModal
      open={open}
      onClose={onClose}
      variant="drawer"
      title={f.title}
      subtitle={f.subtitle}
      footer={
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2.5 text-[15px] font-medium text-[#6E6E73]"
          >
            {dict.app.cancel}
          </button>
          <button
            type="button"
            disabled={!canEdit || finalOrdersToImport.length === 0 || Boolean(busyMessage)}
            onClick={handleImport}
            className="flex-1 rounded-xl bg-[#007AFF] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm hover:bg-[#0066D6] disabled:opacity-40 sm:flex-none"
          >
            {finalOrdersToImport.length > 0
              ? fmt(f.submitReady, {
                  orders: finalOrdersToImport.length,
                  units: totalUnitsSelected,
                })
              : f.submitEmpty}
          </button>
        </div>
      }
    >
      <div className="space-y-5 pb-4">
        {/* Paste & File Upload Area */}
        <section>
          <div className="mb-1.5 flex items-center justify-between px-1">
            <span className="text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
              {f.pasteHeader}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-full bg-[#007AFF]/10 px-2.5 py-1 text-[12px] font-semibold text-[#007AFF]"
              >
                <Upload className="h-3 w-3" aria-hidden="true" />
                {f.pickFiles}
              </button>
              <button
                type="button"
                onClick={() => setRawText(SAMPLE_NOTE)}
                className="inline-flex items-center gap-1 rounded-full bg-[#F2F2F7] px-2.5 py-1 text-[12px] font-medium text-[#48484A] hover:bg-[#E5E5EA]"
              >
                <FileText className="h-3 w-3" aria-hidden="true" />
                {f.loadSample}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".md,.txt,text/markdown,text/plain"
                onChange={handleLoadFiles}
                className="hidden"
              />
            </div>
          </div>

          <div className="ios-card overflow-hidden p-3">
            <textarea
              rows={8}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={f.placeholder}
              className="w-full resize-y bg-transparent font-mono text-[13px] leading-relaxed text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:outline-none"
            />
          </div>
        </section>

        {/* Live Parsed Preview */}
        {rawText.trim() && parsedOrders.length === 0 && (
          <div className="rounded-2xl bg-[#FF9500]/12 p-4 text-[13px] text-[#9E5200]">
            {f.noOrderFound}
          </div>
        )}

        {parsedOrders.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center gap-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#007AFF]">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{fmt(f.previewHeader, { count: parsedOrders.length })}</span>
            </div>

            {parsedOrders.map((order, idx) => {
              const canonicalMerchant = resolveCanonicalMerchantName(
                order.merchant,
                merchantCandidates,
              );
              const dupKey = `${normalizeEntityName(canonicalMerchant || order.merchant)}||${order.order_number.trim().toLowerCase()}`;
              const isDuplicate = Boolean(order.order_number && existingOrderKeys.has(dupKey));
              const excluded = Boolean(excludedIndexes[idx]);
              const expanded = Boolean(expandedIndexes[idx]);
              const effectiveCard = cardOverrides[idx] ?? order.card;
              const similarCard = findCanonicalCardSuggestion(effectiveCard, cardCandidates);
              const totalUnits = order.items.reduce((s, i) => s + i.quantity, 0);
              const unshippedCount = order.items
                .filter((i) => !i.shipmentTempId)
                .reduce((s, i) => s + i.quantity, 0);

              return (
                <div
                  key={idx}
                  className={`ios-card overflow-hidden transition ${excluded ? 'opacity-50' : ''}`}
                >
                  <div className="flex items-start gap-3 p-4">
                    <button
                      type="button"
                      onClick={() =>
                        setExcludedIndexes((prev) => ({ ...prev, [idx]: !prev[idx] }))
                      }
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition ${
                        !excluded
                          ? 'border-[#007AFF] bg-[#007AFF] text-white'
                          : 'border-[#C7C7CC] bg-white'
                      }`}
                    >
                      {!excluded && <Check className="h-3.5 w-3.5 stroke-[3]" aria-hidden="true" />}
                    </button>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[15px] font-bold text-[#1C1C1E]">
                            {canonicalMerchant || order.merchant}
                          </span>
                          {order.order_number && (
                            <span className="rounded bg-[#F2F2F7] px-1.5 py-0.5 font-mono text-[11px] text-[#48484A]">
                              {order.order_number}
                            </span>
                          )}
                          {isDuplicate && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#FF9500]/15 px-2 py-0.5 text-[11px] font-semibold text-[#B25E00]">
                              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                              {f.duplicateBadge}
                            </span>
                          )}
                        </div>
                        <span className="text-[15px] font-bold tabular-nums text-[#1C1C1E]">
                          {formatUsd(order.total_amount)}
                        </span>
                      </div>

                      <p className="text-[12px] text-[#6E6E73]">
                        {fmt(f.summaryLine, {
                          date: order.order_date || dict.app.noDate,
                          card: effectiveCard || dict.app.unknownCard,
                          units: totalUnits,
                          shipments: order.shipments.length,
                          unshipped:
                            unshippedCount > 0
                              ? fmt(f.summaryUnshipped, { count: unshippedCount })
                              : '',
                          returns:
                            order.returns.length > 0
                              ? fmt(f.summaryReturns, { count: order.returns.length })
                              : '',
                        })}
                      </p>

                      {order.return_window_days && (
                        <p className="text-[11px] font-medium text-[#007AFF]">
                          {fmt(f.windowLine, {
                            days: order.return_window_days,
                            anchor: order.return_window_anchor || 'delivery',
                          })}
                        </p>
                      )}

                      {/* Card name unification helper */}
                      {similarCard && (
                        <button
                          type="button"
                          onClick={() =>
                            setCardOverrides((prev) => ({ ...prev, [idx]: similarCard }))
                          }
                          className="inline-flex items-center gap-1 rounded-full bg-[#007AFF]/10 px-2.5 py-1 text-[11px] font-semibold text-[#007AFF]"
                        >
                          <Sparkles className="h-3 w-3" />
                          {fmt(f.unifyCard, { card: similarCard })}
                        </button>
                      )}

                      {/* Quick return status override */}
                      {order.returns.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <span className="text-[11px] text-[#8E8E93]">{f.returnImportStatus}</span>
                          {(['shipped', 'delivered', 'return_completed', 'refunded'] as ReturnStatus[]).map(
                            (st) => {
                              const current = returnStatusOverrides[idx] ?? order.returns[0].status;
                              return (
                                <button
                                  key={st}
                                  type="button"
                                  onClick={() =>
                                    setReturnStatusOverrides((prev) => ({ ...prev, [idx]: st }))
                                  }
                                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition ${
                                    current === st
                                      ? st === 'refunded'
                                        ? 'bg-[#34C759] text-white'
                                        : 'bg-[#5856D6] text-white'
                                      : 'bg-[#F2F2F7] text-[#48484A]'
                                  }`}
                                >
                                  {dict.status.returnStatus[st]}
                                </button>
                              );
                            },
                          )}
                        </div>
                      )}

                      {/* Toggle details & parser notices */}
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedIndexes((prev) => ({ ...prev, [idx]: !prev[idx] }))
                        }
                        className="inline-flex items-center gap-1 pt-1 text-[12px] font-medium text-[#8E8E93] hover:text-[#1C1C1E]"
                      >
                        {expanded ? (
                          <>
                            {f.hideDetails} <ChevronUp className="h-3.5 w-3.5" />
                          </>
                        ) : (
                          <>
                            {f.showDetails}
                            {order.notices.length > 0 ? ` (${order.notices.length})` : ''}{' '}
                            <ChevronDown className="h-3.5 w-3.5" />
                          </>
                        )}
                      </button>

                      {expanded && (
                        <div className="mt-2 space-y-2 rounded-xl bg-[#F2F2F7] p-3 text-[12px] text-[#48484A]">
                          {order.shipments.map((s) => {
                            const cnt = order.items
                              .filter((i) => i.shipmentTempId === s.tempId)
                              .reduce((sum, i) => sum + i.quantity, 0);
                            return (
                              <div key={s.tempId} className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-[#1C1C1E]">{s.label}</span>
                                <span className="text-[#007AFF]">{s.carrier || '—'}</span>
                                <span className="font-mono text-[11px] text-[#6E6E73]">
                                  {s.tracking_number}
                                </span>
                                <span>· {fmt(dict.inbox.itemsCount, { count: cnt })}</span>
                                <span className="text-[#8E8E93]">
                                  ({dict.status.shipment[s.status]})
                                </span>
                              </div>
                            );
                          })}
                          {order.notices.length > 0 && (
                            <div className="border-t border-black/[0.06] pt-2 text-[11px] text-[#8E8E93]">
                              {order.notices.map((n, i) => (
                                <div key={i}>• {n}</div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </section>
        )}
      </div>
    </SheetModal>
  );
}
