export interface ParsedSizeToken {
  size: string;
  quantity: number;
}

/**
 * Parses comma / newline separated size tokens with optional `*N` or `xN` multiplier.
 * Examples:
 * - "L Tall, XL, XL Tall" -> [{size:"L Tall", quantity:1}, {size:"XL", quantity:1}, {size:"XL Tall", quantity:1}]
 * - "S *2" -> [{size:"S", quantity:2}]
 * - "9.5, 10, 10.5" -> [{size:"9.5", quantity:1}, {size:"10", quantity:1}, {size:"10.5", quantity:1}]
 */
export function parseSizeTokens(input: string): ParsedSizeToken[] {
  const parts = input
    .split(/[,，;\n]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return [{ size: '', quantity: 1 }];
  }

  return parts.map((token) => {
    const match = token.match(/^(.+?)\s*[*×xX]\s*(\d+)$/);
    if (match) {
      const size = match[1].trim();
      const qty = Math.max(1, parseInt(match[2], 10) || 1);
      return { size, quantity: qty };
    }
    return { size: token, quantity: 1 };
  });
}

/**
 * Splits a combined color + style code string (e.g., "White HQ8683-100" or "Black/White FB7919-010")
 * when SKU is not entered separately.
 */
export function splitVariantAndSku(rawVariant: string): { variant: string; sku: string } {
  const trimmed = rawVariant.trim();
  const match = trimmed.match(/^(.*?)\s+([A-Z]{2}\d{4}-\d{3})$/);
  if (match) {
    return { variant: match[1].trim(), sku: match[2].trim() };
  }
  return { variant: trimmed, sku: '' };
}
