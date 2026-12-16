import type {
  EntityType,
  MismatchReconciliationIssue,
  ReconciliationIssue,
  UnlinkedReconciliationIssue,
} from '../../../types/domain';
import { useI18n } from '../../../i18n';
import { QuickActionButtonB54 } from '../../ui/QuickActionButtonB54';
import { SectionHeaderA3 } from '../../ui/SectionHeaderA3';
import {
  dispatchReconciliationAction,
  type ReconciliationActionHandlers,
} from './entitiesManagerHelpers';

interface UnlinkedIssueCardProps {
  issue: UnlinkedReconciliationIssue;
  hasManualMergeTargets: boolean;
  categorySingularLabels: Record<EntityType, string>;
  canManageEntities: boolean;
  isBusy: boolean;
  reconcileHandlers: ReconciliationActionHandlers;
  onOpenMergeUnlinkedModal: (issue: UnlinkedReconciliationIssue) => void;
}

function UnlinkedIssueCard({
  issue,
  hasManualMergeTargets,
  categorySingularLabels,
  canManageEntities,
  isBusy,
  reconcileHandlers,
  onOpenMergeUnlinkedModal,
}: UnlinkedIssueCardProps) {
  const { dict, fmt } = useI18n();
  const rDict = dict.entities.reconcile;
  const canDismiss = issue.refs.every((r) => !r.currentEntityId.trim());
  const suggested = issue.suggestedMatch;
  const disabled = !canManageEntities || isBusy;

  return (
    <div
      data-reconcile-card="true"
      data-reconcile-kind="unlinked"
      data-reconcile-key={issue.issueKey}
      className="rounded-2xl border border-[#D97706]/20 bg-[#FFFBEB]/85 p-3.5 shadow-sm"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[12px] font-semibold text-[#B45309]">{rDict.unlinkedTitle}</span>
            <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#92400E]">
              {issue.count}
            </span>
          </div>
          <p className="mt-1 text-[13px] leading-snug text-[#1C1C1E]">
            {fmt(rDict.unlinkedDesc, {
              count: issue.count,
              text: issue.rawText,
              type: categorySingularLabels[issue.entityType],
            })}
          </p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {suggested ? (
          <QuickActionButtonB54
            label={fmt(rDict.mergeIntoBtn, { name: suggested.name })}
            tone="blue"
            disabled={disabled}
            onClick={() =>
              void dispatchReconciliationAction(
                {
                  type: 'unlinked_merge',
                  issue,
                  targetEntityId: suggested.entity_id,
                },
                reconcileHandlers,
              )
            }
          />
        ) : hasManualMergeTargets ? (
          <QuickActionButtonB54
            label={rDict.selectMergeTarget}
            tone="blue"
            disabled={disabled}
            onClick={() => onOpenMergeUnlinkedModal(issue)}
          />
        ) : null}

        <QuickActionButtonB54
          label={rDict.createNewBtn}
          tone="green"
          disabled={disabled}
          onClick={() =>
            void dispatchReconciliationAction(
              { type: 'unlinked_create', issue },
              reconcileHandlers,
            )
          }
        />

        {canDismiss && (
          <button
            type="button"
            data-reconcile-dismiss="true"
            disabled={disabled}
            onClick={() =>
              void dispatchReconciliationAction(
                { type: 'unlinked_dismiss', issue },
                reconcileHandlers,
              )
            }
            className="inline-flex min-h-[40px] md:min-h-[30px] items-center justify-center rounded-[8px] border border-black/[0.08] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#52525B] transition hover:bg-[#F2F3F6] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {rDict.dismissBtn}
          </button>
        )}
      </div>
    </div>
  );
}

interface MismatchIssueCardProps {
  issue: MismatchReconciliationIssue;
  canManageEntities: boolean;
  isBusy: boolean;
  reconcileHandlers: ReconciliationActionHandlers;
}

function MismatchIssueCard({
  issue,
  canManageEntities,
  isBusy,
  reconcileHandlers,
}: MismatchIssueCardProps) {
  const { dict, fmt } = useI18n();
  const rDict = dict.entities.reconcile;
  const disabled = !canManageEntities || isBusy;

  return (
    <div
      data-reconcile-card="true"
      data-reconcile-kind="mismatch"
      data-reconcile-key={issue.issueKey}
      className="rounded-2xl border border-[#D97706]/20 bg-[#FFFBEB]/85 p-3.5 shadow-sm"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[12px] font-semibold text-[#B45309]">{rDict.mismatchTitle}</span>
            <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#92400E]">
              {issue.count}
            </span>
          </div>
          <p className="mt-1 text-[13px] leading-snug text-[#1C1C1E]">
            {fmt(rDict.mismatchDesc, {
              count: issue.count,
              rawText: issue.rawText,
              entityName: issue.entityName,
            })}
          </p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <QuickActionButtonB54
          label={fmt(rDict.adoptNewTextBtn, { text: issue.rawText })}
          tone="indigo"
          disabled={disabled}
          onClick={() =>
            void dispatchReconciliationAction({ type: 'mismatch_adopt', issue }, reconcileHandlers)
          }
        />
        <QuickActionButtonB54
          label={fmt(rDict.revertToEntityBtn, { name: issue.entityName })}
          tone="blue"
          disabled={disabled}
          onClick={() =>
            void dispatchReconciliationAction({ type: 'mismatch_revert', issue }, reconcileHandlers)
          }
        />
      </div>
    </div>
  );
}

interface ReconciliationNeedsReviewSectionProps {
  categoryIssues: readonly ReconciliationIssue[];
  hasManualMergeTargets: boolean;
  categorySingularLabels: Record<EntityType, string>;
  canManageEntities: boolean;
  isBusy: boolean;
  reconcileHandlers: ReconciliationActionHandlers;
  onOpenMergeUnlinkedModal: (issue: UnlinkedReconciliationIssue) => void;
}

export function ReconciliationNeedsReviewSection({
  categoryIssues,
  hasManualMergeTargets,
  categorySingularLabels,
  canManageEntities,
  isBusy,
  reconcileHandlers,
  onOpenMergeUnlinkedModal,
}: ReconciliationNeedsReviewSectionProps) {
  const { dict } = useI18n();
  if (categoryIssues.length === 0) return null;

  return (
    <section data-testid="rc2-needs-review-section" className="space-y-2.5">
      <SectionHeaderA3
        title={dict.entities.reconcile.sectionTitle}
        count={categoryIssues.length}
        tone="needs_review"
      />

      <div className="space-y-2.5">
        {categoryIssues.map((issue) =>
          issue.kind === 'unlinked' ? (
            <UnlinkedIssueCard
              key={issue.issueKey}
              issue={issue}
              hasManualMergeTargets={hasManualMergeTargets}
              categorySingularLabels={categorySingularLabels}
              canManageEntities={canManageEntities}
              isBusy={isBusy}
              reconcileHandlers={reconcileHandlers}
              onOpenMergeUnlinkedModal={onOpenMergeUnlinkedModal}
            />
          ) : (
            <MismatchIssueCard
              key={issue.issueKey}
              issue={issue}
              canManageEntities={canManageEntities}
              isBusy={isBusy}
              reconcileHandlers={reconcileHandlers}
            />
          ),
        )}
      </div>
    </section>
  );
}
