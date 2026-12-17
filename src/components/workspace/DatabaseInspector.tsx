import { useState } from 'react';
import {
  CheckCircle2,
  Database,
  ExternalLink,
  FolderOpen,
  Lock,
  Plus,
  ShieldCheck,
  Table2,
} from 'lucide-react';
import type { SheetTabName } from '../../types/domain';
import {
  PLAIN_TEXT_COLUMNS,
  serializeMetaToRows,
  SHEET_HEADERS,
  SHEET_TABS,
} from '../../lib/google/schema';
import {
  getDriveFolderUrl,
  getSpreadsheetEditUrl,
  getWorkspaceDisplayName,
} from '../../lib/workspaceUrl';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';

export function DatabaseInspector() {
  const { dict, fmt } = useI18n();
  const { activeWorkspace, snapshot, busyMessage, addOrder } = useAppStore();
  const [selectedTab, setSelectedTab] = useState<SheetTabName>('Orders');

  if (!activeWorkspace || !snapshot) return null;

  const counts: Record<SheetTabName, number> = {
    _Meta: serializeMetaToRows(snapshot.meta).length - 1,
    Orders: snapshot.orders.length,
    Items: snapshot.items.length,
    Shipments: snapshot.shipments.length,
    Returns: snapshot.returns.length,
    Attachments: snapshot.attachments.length,
    Entities: (snapshot.entities ?? []).length,
  };

  const handleCreateSmokeTestOrder = async () => {
    const firstActiveCard = (snapshot.entities ?? []).find(
      (e) => e.entity_type === 'payment_card' && e.status === 'active',
    );
    await addOrder({
      merchant: 'test-merchant.com',
      order_number: '0042918273',
      order_date: '2026-12-03',
      total_amount: 199.95,
      card: firstActiveCard?.name ?? '',
      payment_card_id: firstActiveCard?.entity_id ?? '',
      notes: 'RAW write smoke test (verifying leading zeros 0042918273 are preserved)',
      items: [
        {
          category: 'Test',
          name: 'Smoke Test Sneaker',
          variant: 'Cloud White',
          sku: '001-TEST',
          size: '10',
          quantity: 2,
        },
      ],
    });
  };

  const renderTablePreview = () => {
    const headers = SHEET_HEADERS[selectedTab];
    const plainTextSet = new Set(PLAIN_TEXT_COLUMNS[selectedTab] ?? []);

    let rows: Array<Record<string, unknown>> = [];
    if (selectedTab === '_Meta') {
      const metaRows = serializeMetaToRows(snapshot.meta).slice(1);
      rows = metaRows.map(([k, v]) => ({ key: k, value: v }));
    } else if (selectedTab === 'Orders') {
      rows = snapshot.orders as unknown as Array<Record<string, unknown>>;
    } else if (selectedTab === 'Items') {
      rows = snapshot.items as unknown as Array<Record<string, unknown>>;
    } else if (selectedTab === 'Shipments') {
      rows = snapshot.shipments as unknown as Array<Record<string, unknown>>;
    } else if (selectedTab === 'Returns') {
      rows = snapshot.returns as unknown as Array<Record<string, unknown>>;
    } else if (selectedTab === 'Attachments') {
      rows = snapshot.attachments as unknown as Array<Record<string, unknown>>;
    } else if (selectedTab === 'Entities') {
      rows = (snapshot.entities ?? []) as unknown as Array<Record<string, unknown>>;
    }

    return (
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
          <thead className="bg-slate-900 text-white">
            <tr>
              {headers.map((col) => (
                <th key={col} className="whitespace-nowrap px-3 py-2.5 font-mono font-medium">
                  <span className="inline-flex items-center gap-1">
                    {col}
                    {plainTextSet.has(col) && (
                      <span
                        title={dict.inspector.textBadgeHint}
                        className="rounded bg-sky-500/20 px-1 py-0.5 text-[10px] text-sky-200"
                      >
                        TEXT
                      </span>
                    )}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={headers.length} className="px-4 py-8 text-center text-slate-400">
                  {fmt(dict.inspector.emptyTable, { tab: selectedTab })}
                </td>
              </tr>
            ) : (
              rows.map((row, idx) => (
                <tr key={idx} className="hover:bg-slate-50/80">
                  {headers.map((col) => {
                    const val = row[col];
                    const display =
                      val === null || val === undefined || val === '' ? '—' : String(val);
                    return (
                      <td
                        key={col}
                        className="max-w-[260px] truncate whitespace-nowrap px-3 py-2 font-mono text-[11px] text-slate-700"
                        title={display}
                      >
                        {display}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                <Database className="h-3.5 w-3.5" />
                Schema v{snapshot.meta.schema_version}
              </span>
              {activeWorkspace.canEdit ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {dict.inspector.rwBadge}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                  <Lock className="h-3.5 w-3.5" />
                  {dict.inspector.roBadge}
                </span>
              )}
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                <ShieldCheck className="h-3.5 w-3.5" />
                {dict.inspector.rawBadge}
              </span>
            </div>
            <h2 className="mt-2 text-lg font-semibold text-slate-900">
              {getWorkspaceDisplayName(activeWorkspace)}
            </h2>
            <p className="mt-0.5 font-mono text-xs text-slate-400">
              Sheet ID: {activeWorkspace.id}
              {activeWorkspace.isDedicatedRootFolder && snapshot.meta.root_folder_id
                ? ` · Folder: ${snapshot.meta.root_folder_id}`
                : ''}
              {snapshot.meta.images_folder_id
                ? ` · images/: ${snapshot.meta.images_folder_id}`
                : ''}
              {snapshot.meta.attachments_folder_id
                ? ` · attachments/: ${snapshot.meta.attachments_folder_id}`
                : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeWorkspace.mode === 'google' && (
              <>
                <a
                  href={getSpreadsheetEditUrl(activeWorkspace.id)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {dict.inspector.openSheet}
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
                {activeWorkspace.isDedicatedRootFolder && snapshot.meta.root_folder_id && (
                  <a
                    href={getDriveFolderUrl(snapshot.meta.root_folder_id)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-amber-600" />
                    {dict.inspector.openRoot}
                  </a>
                )}
                {snapshot.meta.images_folder_id && (
                  <a
                    href={getDriveFolderUrl(snapshot.meta.images_folder_id)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-teal-600" />
                    {dict.inspector.openImages}
                  </a>
                )}
                {snapshot.meta.attachments_folder_id && (
                  <a
                    href={getDriveFolderUrl(snapshot.meta.attachments_folder_id)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-sky-600" />
                    {dict.inspector.openAttachments}
                  </a>
                )}
              </>
            )}

            {activeWorkspace.canEdit && (
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={handleCreateSmokeTestOrder}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                {dict.inspector.writeSmokeTest}
              </button>
            )}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
          {SHEET_TABS.map((tab) => {
            const active = tab === selectedTab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setSelectedTab(tab)}
                className={`flex flex-col rounded-xl border p-3 text-left transition ${
                  active
                    ? 'border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500'
                    : 'border-slate-200 bg-slate-50/50 hover:bg-slate-100/70'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-slate-800">
                  <Table2 className="h-3.5 w-3.5 text-indigo-600" />
                  {tab}
                </span>
                <span className="mt-1.5 text-lg font-bold text-slate-900">{counts[tab]}</span>
                <span className="text-[11px] text-slate-500">
                  {fmt(dict.inspector.columnsCount, { count: SHEET_HEADERS[tab].length })}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">
            {dict.inspector.livePreview}{' '}
            <code className="font-mono text-indigo-700">{selectedTab}</code>
          </h3>
          <span className="text-xs text-slate-500">{dict.inspector.textBadgeHint}</span>
        </div>
        {renderTablePreview()}
      </div>
    </div>
  );
}
