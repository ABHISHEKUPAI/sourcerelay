import { AuditEvent, MISSING_VALUE } from "@/lib/api";

export const FIELD_LABELS: Record<string, string> = {
  product_name: "Product Name",
  quantity: "Quantity",
  target_gsm: "Target GSM",
  gsm: "GSM",
  gsm_tolerance: "GSM Tolerance",
  cotton_pct: "Cotton %",
  fabric_finish: "Fabric Finish",
  fit_style: "Fit Style",
  custom_neck_labels_included: "Custom Neck Labels",
  size_distribution: "Size Distribution",
  incoterm: "Incoterm",
  destination: "Destination",
  target_unit_price_usd: "Target Price",
  unit_price_usd: "Unit Price",
  max_lead_time_days: "Max Lead Time",
  lead_time_days: "Lead Time",
  moq: "MOQ",
  payment_terms: "Payment Terms",
  exclusions: "Exclusions",
  supplier_name: "Supplier",
  currency: "Currency",
  document_integrity: "Document Security",
  cert_expiry: "Certificate Expiry",
  cert_entity_name: "Certificate Holder",
};

export const RULE_LABELS: Record<string, string> = {
  GSM_BELOW_TARGET: "GSM Shortfall",
  GSM_ABOVE_TOLERANCE: "GSM Above Tolerance",
  COTTON_PCT_MISMATCH: "Cotton % Mismatch",
  NECK_LABELS_EXCLUDED: "Custom Labels Excluded",
  SPEC_BELOW_MIN: "Below Minimum",
  SPEC_ABOVE_MAX: "Exceeds Maximum",
  SPEC_BELOW_TOLERANCE: "Below Tolerance",
  SPEC_ABOVE_TOLERANCE: "Above Tolerance",
  SPEC_BOOLEAN_MISMATCH: "Requirement Excluded",
  SPEC_EXACT_MISMATCH: "Spec Mismatch",
  UNIT_OR_CURRENCY_UNVERIFIED: "Unverified Unit / Currency",
  EXCLUSION_COST_ALERT: "Extra Charges",
  MOQ_EXCEEDS_BUYER_QTY: "MOQ Above Order Qty",
  UNIT_PRICE_OVER_TARGET: "Above Target Price",
  LEAD_TIME_EXCEEDS_MAX: "Lead Time Over Limit",
  INCOTERM_MISMATCH: "Incoterm Mismatch",
  INCOTERM_DELIVERY_GAP: "Delivery Scope Gap",
  MISSING_EVIDENCE: "Missing Info",
  CROSS_SOURCE_CONTRADICTION: "Cross-Document Conflict",
  PROMPT_INJECTION_QUARANTINED: "Security Quarantined",
  CERT_EXPIRED: "Certificate Expired",
  CERT_ENTITY_MISMATCH: "Certificate Entity Mismatch",
};

export const EVENT_TYPE_LABELS: Record<string, string> = {
  spec_created: "Spec Created",
  spec_version_created: "Spec Updated",
  suppliers_discovered: "Suppliers Discovered",
  supplier_removed: "Supplier Removed",
  credibility_checked: "Public Credibility Check",
  artifact_ingested: "Quote Analyzed",
  quote_revision_uploaded: "Quote Revised",
  guardrail_triggered: "Security Alert",
  compliance_evaluated: "Compliance Check",
  clarification_approved_and_synthesized: "Hindi Voice Sent",
  clarification_rejected: "Draft Declined",
  po_draft_generated: "Draft PO Preview",
  rag_question_answered: "Assistant Q&A",
};

export const ACTOR_LABELS: Record<string, string> = {
  buyer: "Buyer",
  sarvam_ai: "Sarvam AI",
  system_deterministic: "Compliance Check",
  system_discovery: "Live Web Discovery",
  langgraph: "Workflow",
};

export function formatSupplierType(supplierType: string): string {
  switch (supplierType) {
    case "direct_manufacturer":
    case "Direct Manufacturer":
      return "Direct Manufacturer";
    case "exporter":
    case "Exporter":
      return "Exporter";
    case "trading_company":
    case "Trading Company":
      return "Trading Co.";
    case "unverified":
    case "Unverified":
      return "Unverified";
    default:
      return humanizeField(supplierType);
  }
}

export function humanizeField(key: string): string {
  if (FIELD_LABELS[key]) return FIELD_LABELS[key];
  return key
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function humanizeRule(code: string): string {
  return RULE_LABELS[code] ?? humanizeField(code.toLowerCase());
}

export function humanizeEventType(type: string): string {
  return EVENT_TYPE_LABELS[type] ?? humanizeField(type);
}

export function humanizeActor(actor: string): string {
  return ACTOR_LABELS[actor] ?? humanizeField(actor);
}

export function formatFieldValue(key: string, value: unknown): string {
  if (value === undefined || value === null || value === MISSING_VALUE) {
    return "Missing";
  }
  if (key === "unit_price_usd" || key === "target_unit_price_usd") {
    return `$${Number(value).toFixed(2)}`;
  }
  if (key === "cotton_pct") {
    return `${value}%`;
  }
  if (key === "gsm" || key === "target_gsm") {
    return `${value} GSM`;
  }
  if (key === "lead_time_days" || key === "max_lead_time_days") {
    return `${value} days`;
  }
  if (key === "moq" || key === "quantity") {
    return `${Number(value).toLocaleString()} pcs`;
  }
  if (key === "custom_neck_labels_included") {
    if (value === true) return "Included";
    if (value === false) return "Extra / Excluded";
  }
  if (typeof value === "boolean") {
    return value ? "Included / Yes" : "Excluded / No";
  }
  if (Array.isArray(value)) {
    return value.join("; ");
  }
  return String(value);
}

export function formatDynamicSpecValue(
  value: unknown,
  unit?: string | null
): string {
  if (value === undefined || value === null || value === MISSING_VALUE) {
    return "Missing";
  }
  if (typeof value === "boolean") {
    return value ? "Yes / Included" : "No / Excluded";
  }
  return unit ? `${value} ${unit}` : String(value);
}

/**
 * Deduplicate repeated 0-supplier compliance log entries created on empty refreshes.
 */
export function deduplicateAuditEvents(events: AuditEvent[]): AuditEvent[] {
  const out: AuditEvent[] = [];
  for (const ev of events) {
    const isEmptyEval =
      ev.event_type === "compliance_evaluated" &&
      ev.payload?.suppliers_evaluated === 0;
    const prev = out[out.length - 1];
    const prevIsEmptyEval =
      prev?.event_type === "compliance_evaluated" &&
      prev.payload?.suppliers_evaluated === 0;
    if (isEmptyEval && prevIsEmptyEval) {
      continue;
    }
    out.push(ev);
  }
  return out;
}
