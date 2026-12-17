import { useCallback, useEffect, useMemo, useState } from 'react';
import type { EntityRecord, OrderRecord, ReturnWindowAnchor } from '../../../types/domain';
import {
  addDaysToIsoDate,
  APP_DEFAULT_RETURN_POLICY,
  isValidIsoDate,
  resolveEffectiveOrderReturnDefault,
  type EffectiveOrderReturnDefault,
} from '../../../lib/returnWindow';

interface UseOrderReturnPolicyParams {
  open: boolean;
  editingOrder?: OrderRecord | null;
  entities: readonly EntityRecord[];
  merchantId: string;
  orderDate: string;
}

export function useOrderReturnPolicy({
  open,
  editingOrder,
  entities,
  merchantId,
  orderDate,
}: UseOrderReturnPolicyParams) {
  const [returnWindowDays, setReturnWindowDays] = useState<string>(() =>
    editingOrder
      ? editingOrder.return_window_days !== null
        ? String(editingOrder.return_window_days)
        : ''
      : String(APP_DEFAULT_RETURN_POLICY.days),
  );
  const [returnWindowAnchor, setReturnWindowAnchor] = useState<ReturnWindowAnchor>(() =>
    editingOrder ? editingOrder.return_window_anchor || '' : APP_DEFAULT_RETURN_POLICY.anchor,
  );
  const [returnDeadline, setReturnDeadline] = useState<string>(
    () => editingOrder?.return_deadline || '',
  );
  const [isReturnPolicyOverridden, setIsReturnPolicyOverridden] = useState<boolean>(() =>
    Boolean(editingOrder),
  );

  const selectedMerchantEntity = useMemo(
    () =>
      merchantId
        ? entities.find((e) => e.entity_id === merchantId && e.entity_type === 'merchant') ?? null
        : null,
    [entities, merchantId],
  );

  const effectiveDefault: EffectiveOrderReturnDefault = useMemo(
    () => resolveEffectiveOrderReturnDefault(selectedMerchantEntity),
    [selectedMerchantEntity],
  );

  useEffect(() => {
    if (!open) return;
    if (editingOrder) {
      setIsReturnPolicyOverridden(true);
      setReturnWindowDays(
        editingOrder.return_window_days !== null ? String(editingOrder.return_window_days) : '',
      );
      setReturnWindowAnchor(editingOrder.return_window_anchor || '');
      setReturnDeadline(editingOrder.return_deadline);
    } else {
      setIsReturnPolicyOverridden(false);
      setReturnWindowDays(String(APP_DEFAULT_RETURN_POLICY.days));
      setReturnWindowAnchor(APP_DEFAULT_RETURN_POLICY.anchor);
      setReturnDeadline('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingOrder?.order_id]);

  // Keep Create-mode (or post-Reset) return policy automatically aligned with the bound merchant's default policy.
  useEffect(() => {
    if (!open || isReturnPolicyOverridden) return;
    setReturnWindowDays(effectiveDefault.daysInput);
    setReturnWindowAnchor(effectiveDefault.anchor);
    setReturnDeadline('');
  }, [open, isReturnPolicyOverridden, effectiveDefault.daysInput, effectiveDefault.anchor]);

  const applyMerchantPolicyIfUnmodified = useCallback(
    (nextMerchantId: string) => {
      if (isReturnPolicyOverridden) return;
      const target = nextMerchantId
        ? entities.find((e) => e.entity_id === nextMerchantId && e.entity_type === 'merchant') ??
          null
        : null;
      const nextDefault = resolveEffectiveOrderReturnDefault(target);
      setReturnWindowDays(nextDefault.daysInput);
      setReturnWindowAnchor(nextDefault.anchor);
      setReturnDeadline('');
    },
    [entities, isReturnPolicyOverridden],
  );

  const handleReturnWindowDaysChange = useCallback((nextDaysInput: string) => {
    setIsReturnPolicyOverridden(true);
    setReturnWindowDays(nextDaysInput);
    const parsed = nextDaysInput.trim() ? parseInt(nextDaysInput, 10) : 0;
    if (parsed > 0) {
      setReturnWindowAnchor((prev) => prev || APP_DEFAULT_RETURN_POLICY.anchor);
    } else if (!nextDaysInput.trim() || parsed === 0) {
      setReturnWindowAnchor('');
    }
  }, []);

  const handleReturnWindowAnchorChange = useCallback((nextAnchor: ReturnWindowAnchor) => {
    setIsReturnPolicyOverridden(true);
    setReturnWindowAnchor(nextAnchor);
  }, []);

  const handleReturnDeadlineChange = useCallback((nextDeadline: string) => {
    setIsReturnPolicyOverridden(true);
    setReturnDeadline(nextDeadline);
  }, []);

  const handleResetReturnPolicy = useCallback(() => {
    setReturnWindowDays(effectiveDefault.daysInput);
    setReturnWindowAnchor(effectiveDefault.anchor);
    setReturnDeadline('');
    setIsReturnPolicyOverridden(false);
  }, [effectiveDefault.daysInput, effectiveDefault.anchor]);

  const canResetReturnPolicy = useMemo(() => {
    const parsedDays = returnWindowDays.trim() ? parseInt(returnWindowDays, 10) : null;
    const normDaysStr = parsedDays && parsedDays > 0 ? String(parsedDays) : '';
    const normAnchor: ReturnWindowAnchor = normDaysStr
      ? returnWindowAnchor || APP_DEFAULT_RETURN_POLICY.anchor
      : '';
    return (
      normDaysStr !== effectiveDefault.daysInput ||
      normAnchor !== effectiveDefault.anchor ||
      Boolean(returnDeadline.trim())
    );
  }, [returnWindowDays, returnWindowAnchor, returnDeadline, effectiveDefault]);

  const previewWindowDates = useMemo(() => {
    const days = parseInt(returnWindowDays, 10);
    if (isValidIsoDate(returnDeadline)) {
      return {
        reminder: addDaysToIsoDate(returnDeadline, -10),
        deadline: returnDeadline,
      };
    }
    if (days > 0 && returnWindowAnchor === 'order' && isValidIsoDate(orderDate)) {
      return {
        reminder: addDaysToIsoDate(orderDate, Math.max(0, days - 10)),
        deadline: addDaysToIsoDate(orderDate, days),
      };
    }
    return null;
  }, [returnWindowDays, returnWindowAnchor, returnDeadline, orderDate]);

  return {
    selectedMerchantEntity,
    effectiveDefault,
    returnWindowDays,
    returnWindowAnchor,
    returnDeadline,
    isReturnPolicyOverridden,
    canResetReturnPolicy,
    previewWindowDates,
    applyMerchantPolicyIfUnmodified,
    handleReturnWindowDaysChange,
    handleReturnWindowAnchorChange,
    handleReturnDeadlineChange,
    handleResetReturnPolicy,
  };
}
