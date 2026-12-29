"use client";

import { useState } from "react";
import {
  ArrowRight,
  Calculator,
  CheckCircle2,
  GitCompare,
  RefreshCw,
  ShieldAlert,
  TriangleAlert,
  XCircle,
} from "lucide-react";

import { LandedCostPanel } from "@/components/workspace/landed-cost-panel";
import { SourceChannelPill } from "@/components/workspace/source-channel-pill";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Artifact,
  Deviation,
  EvidenceComparisonResult,
  EvidenceReference,
  EvidenceSourceType,
  EvidenceTierLabel,
  MISSING_VALUE,
  ProductSpecData,
  SelectedCellEvidence,
  Supplier,
  SupplierComparisonReport,
  runProjectComparison,
} from "@/lib/api";
import {
  formatDynamicSpecValue,
  formatFieldValue,
  formatSupplierType,
  humanizeField,
  humanizeRule,
} from "@/lib/labels";

interface MismatchMatrixTabProps {
  projectId: string;
  specData: ProductSpecData | null;
  activeSpecVersion: number;
  suppliers?: Supplier[];
  reports: SupplierComparisonReport[];
  artifacts: Artifact[];
  onRecompared: () => Promise<void>;
  onGoToUploads: () => void;
  onSelectEvidence: (payload: {
    citation?: EvidenceReference | null;
    artifact?: Artifact | null;
    evidence?: SelectedCellEvidence | null;
  }) => void;
}

interface CellState {
  display: string;
  tone: "compliant" | "mismatch" | "missing" | "neutral";
  citation: EvidenceReference | null;
  artifact: Artifact | null;
  evidence: SelectedCellEvidence;
}

interface DynamicRow {
  key: string;
  label: string;
  kind: "commercial" | "technical" | "status";
  unit?: string | null;
}

function getLatestSafeArtifact(
  supplierId: string,
  artifacts: Artifact[]
): Artifact | null {
  const safe = artifacts.filter(
    (a) =>
      a.supplier_id === supplierId &&
      a.guardrail_status === "safe" &&
      !a.superseded_by_id
  );
  return safe.length > 0 ? safe[safe.length - 1] : null;
}

function getFieldArtifactAndRef(
  supplierId: string,
  fieldKey: string,
  artifacts: Artifact[]
): { artifact: Artifact | null; citation: EvidenceReference | null } {
  const safe = [...artifacts]
    .filter(
      (a) =>
        a.supplier_id === supplierId &&
        a.guardrail_status === "safe" &&
        !a.superseded_by_id
    )
    .reverse();

  for (const art of safe) {
    const techVals =
      (art.extracted_fields?.technical_values as
        | Record<string, unknown>
        | undefined) ?? {};
    const val = art.extracted_fields?.[fieldKey] ?? techVals[fieldKey];
    if (val !== undefined && val !== null && val !== MISSING_VALUE) {
      return {
        artifact: art,
        citation: art.evidence_refs?.[fieldKey] ?? null,
      };
    }
  }
  const fallback =
    getLatestSafeArtifact(supplierId, artifacts) ??
    artifacts.find((a) => a.supplier_id === supplierId) ??
    null;
  return { artifact: fallback, citation: null };
}

function detectSourceType(artifact: Artifact | null): EvidenceSourceType {
  if (!artifact) return "Manual";
  const type = artifact.artifact_type.toLowerCase();
  const fname = artifact.filename.toLowerCase();
  if (type.includes("voice") || /\.(wav|mp3|ogg|m4a|webm)$/.test(fname)) {
    return "Voice Note";
  }
  if (type.includes("image") || /\.(png|jpg|jpeg|webp)$/.test(fname)) {
    return "Image";
  }
  if (type.includes("pdf") || fname.endsWith(".pdf")) {
    return "PDF";
  }
  return "Manual";
}

function detectEvidenceTier(
  artifact: Artifact | null,
  supplier: Supplier | undefined
): EvidenceTierLabel {
  if (!artifact) {
    return supplier?.project_id == null ||
      supplier?.profile_metadata?.is_demo_data === true
      ? "DEMO DATA"
      : "SELF-DECLARED";
  }
  if (
    artifact.artifact_type === "text_message" ||
    artifact.artifact_type === "manual"
  ) {
    return "SELF-DECLARED";
  }
  return "DOCUMENT PROVIDED";
}

function formatRequestedValue(
  row: DynamicRow,
  specData: ProductSpecData | null
): string {
  if (!specData) return "Not specified";
  if (row.kind === "status") {
    return `Compliant with Spec v${specData ? "active" : "1"}`;
  }
  if (row.kind === "commercial") {
    if (row.key === "unit_price_usd") {
      return specData.target_unit_price_usd === MISSING_VALUE
        ? "Open / Buyer Target Unset"
        : `<= $${Number(specData.target_unit_price_usd).toFixed(2)}/unit`;
    }
    if (row.key === "moq") {
      return specData.quantity === MISSING_VALUE
        ? "Missing"
        : `<= ${Number(specData.quantity).toLocaleString()} pcs`;
    }
    if (row.key === "lead_time_days") {
      return specData.max_lead_time_days === MISSING_VALUE
        ? "Open / Target Unset"
        : `<= ${specData.max_lead_time_days} days`;
    }
    if (row.key === "incoterm") {
      return specData.incoterm === MISSING_VALUE
        ? `Delivered to ${specData.destination}`
        : String(specData.incoterm);
    }
  }
  const tech = (specData.technical_specs ?? []).find((t) => t.key === row.key);
  if (!tech || tech.value === null || tech.value === undefined) {
    return "Not specified";
  }
  const base = formatDynamicSpecValue(tech.value, tech.unit);
  if (tech.rule_type === "numeric_min") return `>= ${base}`;
  if (tech.rule_type === "numeric_max") return `<= ${base}`;
  if (tech.rule_type === "numeric_tolerance" && tech.tolerance) {
    return `${base} (±${tech.tolerance})`;
  }
  return base;
}

function recommendNextAction(
  comparisonResult: EvidenceComparisonResult,
  row: DynamicRow,
  rep: SupplierComparisonReport,
  matchingDevs: Deviation[]
): string {
  if (comparisonResult === "CONTRADICTION DETECTED") {
    return `Clarify conflicting ${row.label} claims across uploaded documents in Tab 4 before shortlisting.`;
  }
  if (comparisonResult === "STALE AGAINST CURRENT SPEC") {
    return `Request an updated quote aligned to the current Spec version in Tab 4.`;
  }
  if (comparisonResult === "NON-COMPLIANT") {
    const primary = matchingDevs[0];
    if (primary?.rule_code === "PROMPT_INJECTION_QUARANTINED") {
      return "Keep document quarantined; request a clean, verified quotation PDF.";
    }
    if (primary?.rule_code === "INCOTERM_DELIVERY_GAP") {
      return "Confirm international freight & destination Incoterm (CIF/DDP) or model freight in Landed Cost Estimator.";
    }
    return `Send a targeted clarification in Tab 4 asking ${rep.supplier_name} to revise ${row.label}.`;
  }
  if (comparisonResult === "INSUFFICIENT DATA") {
    return `Request written confirmation for ${row.label} from ${rep.supplier_name} in Tab 4.`;
  }
  return `Term matches active spec (${rep.supplier_name}); ready for commercial & trust verification.`;
}

function resolveCellState(
  rep: SupplierComparisonReport,
  row: DynamicRow,
  artifacts: Artifact[],
  specData: ProductSpecData | null,
  activeSpecVersion: number,
  supplier: Supplier | undefined
): CellState {
  if (row.kind === "status") {
    const fallbackArt =
      getLatestSafeArtifact(rep.supplier_id, artifacts) ??
      artifacts.find((a) => a.supplier_id === rep.supplier_id) ??
      null;

    const isBlocked =
      rep.guardrail_flags_count > 0 &&
      rep.evidence_summary.safe_artifact_count === 0;
    const hasContradiction = rep.contradictions_count > 0;
    const isStale = Boolean(rep.is_stale_spec);

    let display = "Insufficient Data";
    let tone: CellState["tone"] = "missing";
    let comparisonResult: EvidenceComparisonResult = "INSUFFICIENT DATA";
    let reason = `Missing ${rep.evidence_summary.fields_missing_count} required term(s) across uploaded quotes.`;

    if (isBlocked) {
      display = "Blocked";
      tone = "mismatch";
      comparisonResult = "NON-COMPLIANT";
      reason =
        "Uploaded document was quarantined by sarvam-prism security screening.";
    } else if (rep.technical_status === "non_compliant") {
      display = "Non-Compliant";
      tone = "mismatch";
      comparisonResult = hasContradiction
        ? "CONTRADICTION DETECTED"
        : "NON-COMPLIANT";
      reason =
        rep.deviations[0]?.explanation ??
        "One or more critical specification or contradiction blockers were detected.";
    } else if (isStale) {
      display =
        rep.technical_status === "compliant"
          ? "Compliant (Stale Spec)"
          : "Stale Spec";
      tone = "missing";
      comparisonResult = "STALE AGAINST CURRENT SPEC";
      reason = `Supplier quoted against Spec v${rep.quoted_spec_versions?.[0] ?? 1}, while active project spec is v${activeSpecVersion}.`;
    } else if (rep.technical_status === "compliant") {
      display = "Compliant";
      tone = "compliant";
      comparisonResult = "COMPLIANT";
      reason =
        "All technical and commercial requirements verified against active specification.";
    }

    const evidence: SelectedCellEvidence = {
      supplierId: rep.supplier_id,
      supplierName: rep.supplier_name,
      fieldKey: row.key,
      fieldLabel: row.label,
      requestedValue: `Compliant with Spec v${activeSpecVersion}`,
      supplierStatedValue: display,
      comparisonResult,
      deterministicReason: reason,
      recommendedNextAction: recommendNextAction(
        comparisonResult,
        row,
        rep,
        rep.deviations
      ),
      sourceType: detectSourceType(fallbackArt),
      fileName: fallbackArt?.filename ?? "No file uploaded",
      pageOrTimestamp: fallbackArt ? "Summary" : "N/A",
      extractionConfidence: null,
      evidenceTier: detectEvidenceTier(fallbackArt, supplier),
      specVersionUsed: fallbackArt?.spec_version ?? rep.quoted_spec_versions?.[0] ?? null,
      activeSpecVersion,
      citation: null,
      artifact: fallbackArt,
    };

    return {
      display,
      tone,
      citation: null,
      artifact: fallbackArt,
      evidence,
    };
  }

  const { artifact, citation } = getFieldArtifactAndRef(
    rep.supplier_id,
    row.key,
    artifacts
  );

  let rawVal: unknown = MISSING_VALUE;
  if (row.kind === "commercial") {
    rawVal =
      rep.commercial_summary[
        row.key as keyof typeof rep.commercial_summary
      ] ?? MISSING_VALUE;
  } else {
    rawVal = rep.technical_values?.[row.key] ?? MISSING_VALUE;
  }

  const fieldDevs = rep.deviations.filter((d) => d.field_name === row.key);
  const contradictionDev = fieldDevs.find((d) => d.axis === "contradiction");
  const issueDev = fieldDevs.find(
    (d) =>
      d.axis !== "evidence_missing" &&
      (d.severity === "critical" || d.severity === "warning")
  );
  const missingDev = fieldDevs.find((d) => d.axis === "evidence_missing");
  const resolvedCitation = citation ?? fieldDevs[0]?.evidence?.[0] ?? null;

  const isMissingVal =
    rawVal === undefined || rawVal === null || rawVal === MISSING_VALUE;
  const display = isMissingVal
    ? "Missing"
    : row.kind === "commercial"
      ? formatFieldValue(row.key, rawVal)
      : formatDynamicSpecValue(rawVal, row.unit);

  const isStaleArtifact =
    artifact != null && (artifact.spec_version ?? 1) < activeSpecVersion;

  let comparisonResult: EvidenceComparisonResult;
  let tone: CellState["tone"];
  let reason: string;

  if (contradictionDev) {
    comparisonResult = "CONTRADICTION DETECTED";
    tone = "mismatch";
    reason = contradictionDev.explanation;
  } else if (isMissingVal) {
    comparisonResult = "INSUFFICIENT DATA";
    tone = "missing";
    reason =
      missingDev?.explanation ??
      `Supplier did not provide verified evidence for ${row.label}.`;
  } else if (issueDev) {
    comparisonResult = "NON-COMPLIANT";
    tone = "mismatch";
    reason = issueDev.explanation;
  } else if (isStaleArtifact) {
    comparisonResult = "STALE AGAINST CURRENT SPEC";
    tone = "missing";
    reason = `Quoted against Spec v${artifact?.spec_version ?? 1}; buyer spec is now v${activeSpecVersion}.`;
  } else {
    comparisonResult = "COMPLIANT";
    tone = "compliant";
    reason = `Verified ${row.label} (${display}) satisfies active Spec v${activeSpecVersion}.`;
  }

  const pageOrTimestamp = resolvedCitation?.audio_timestamp
    ? resolvedCitation.audio_timestamp
    : resolvedCitation?.page
      ? `Page ${resolvedCitation.page}`
      : artifact
        ? "Extracted"
        : "N/A";

  const evidence: SelectedCellEvidence = {
    supplierId: rep.supplier_id,
    supplierName: rep.supplier_name,
    fieldKey: row.key,
    fieldLabel: row.label,
    requestedValue: formatRequestedValue(row, specData),
    supplierStatedValue: display,
    comparisonResult,
    deterministicReason: reason,
    recommendedNextAction: recommendNextAction(
      comparisonResult,
      row,
      rep,
      fieldDevs
    ),
    sourceType: detectSourceType(artifact),
    fileName:
      resolvedCitation?.document_name ?? artifact?.filename ?? "Not provided",
    pageOrTimestamp,
    extractionConfidence:
      resolvedCitation?.confidence ?? (artifact ? 0.85 : null),
    evidenceTier: detectEvidenceTier(artifact, supplier),
    specVersionUsed: artifact?.spec_version ?? null,
    activeSpecVersion,
    citation: resolvedCitation,
    artifact,
  };

  return {
    display,
    tone,
    citation: resolvedCitation,
    artifact,
    evidence,
  };
}

const TONE_CLASSES: Record<CellState["tone"], string> = {
  compliant:
    "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100/80 dark:border-emerald-800/60 dark:bg-emerald-950/45 dark:text-emerald-300 dark:hover:bg-emerald-900/50",
  mismatch:
    "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100/80 dark:border-rose-800/60 dark:bg-rose-950/45 dark:text-rose-300 dark:hover:bg-rose-900/50",
  missing:
    "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100/80 dark:border-amber-800/60 dark:bg-amber-950/45 dark:text-amber-300 dark:hover:bg-amber-900/50",
  neutral:
    "border-border bg-secondary/50 text-foreground/85 hover:bg-secondary",
};

export function MismatchMatrixTab({
  projectId,
  specData,
  activeSpecVersion,
  suppliers = [],
  reports,
  artifacts,
  onRecompared,
  onGoToUploads,
  onSelectEvidence,
}: MismatchMatrixTabProps) {
  const [running, setRunning] = useState(false);
  const [showLandedCost, setShowLandedCost] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleRecompute = async () => {
    setRunning(true);
    setErrorMsg(null);
    try {
      await runProjectComparison(projectId);
      await onRecompared();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not re-check quotes"
      );
    } finally {
      setRunning(false);
    }
  };

  const supplierById = new Map(suppliers.map((s) => [s.id, s]));

  // Build comparison rows dynamically from Universal Fields + Technical Specs[]
  const dynamicRows: DynamicRow[] = [
    { key: "unit_price_usd", label: "Unit Price", kind: "commercial" },
    { key: "moq", label: "MOQ", kind: "commercial" },
    { key: "lead_time_days", label: "Lead Time", kind: "commercial" },
    { key: "incoterm", label: "Incoterm", kind: "commercial" },
    ...(specData?.technical_specs ?? [])
      .filter((item) => item.value !== null && item.value !== undefined)
      .map((item) => ({
        key: item.key,
        label: item.label,
        kind: "technical" as const,
        unit: item.unit,
      })),
    { key: "overall_status", label: "Overall Status", kind: "status" },
  ];

  return (
    <div className="space-y-6">
      <Card className="border-border bg-card shadow-2xs">
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
                <GitCompare className="size-4 text-primary" />
                Supplier Comparison Matrix
              </CardTitle>
              <span className="rounded-md border border-border bg-secondary/60 px-2 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
                Click any cell for proof
              </span>
            </div>
            <CardDescription className="text-xs text-muted-foreground">
              Every figure links directly to its PDF bounding box, voice
              recording, or deterministic rule.
            </CardDescription>
          </div>
          {reports.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant={showLandedCost ? "default" : "outline"}
                size="sm"
                className={showLandedCost ? "" : "border-border"}
                onClick={() => setShowLandedCost((prev) => !prev)}
              >
                <Calculator className="size-3.5" />
                Landed Cost Estimator
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="border-border"
                onClick={() => void handleRecompute()}
                disabled={running}
              >
                <RefreshCw
                  className={`size-3.5 ${running ? "animate-spin" : ""}`}
                />
                Re-check Quotes
              </Button>
            </div>
          )}
        </CardHeader>
        <CardContent>
          {errorMsg && (
            <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
              {errorMsg}
            </div>
          )}

          {reports.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border p-12 text-center">
              <p className="text-sm font-medium text-foreground/85">
                No supplier quotes uploaded yet
              </p>
              <p className="max-w-sm text-xs text-muted-foreground">
                Upload PDF quotes or voice notes to compare pricing, technical
                specs, and missing terms side by side.
              </p>
              <Button size="sm" onClick={onGoToUploads}>
                Upload Quotes
                <ArrowRight className="size-3.5" />
              </Button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs font-medium text-muted-foreground">
                    <th className="w-44 py-3 pr-4">Specification</th>
                    {reports.map((rep) => {
                      const sup = supplierById.get(rep.supplier_id);
                      return (
                      <th key={rep.supplier_id} className="min-w-44 px-3 py-3">
                        <div className="flex flex-col gap-1">
                          <span className="font-semibold text-foreground">
                            {rep.supplier_name}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-normal text-muted-foreground">
                              {formatSupplierType(rep.supplier_type)}
                              {rep.guardrail_flags_count > 0
                                ? ` · ${rep.guardrail_flags_count} blocked`
                                : ""}
                            </span>
                            {sup && <SourceChannelPill supplier={sup} />}
                            {rep.is_stale_spec &&
                              rep.quoted_spec_versions &&
                              rep.quoted_spec_versions.length > 0 && (
                                <Badge
                                  variant="outline"
                                  className="h-4 border-amber-200 bg-amber-50 px-1.5 text-[10px] font-medium text-amber-800"
                                >
                                  Quoted on Spec v{rep.quoted_spec_versions[0]}
                                </Badge>
                              )}
                            {rep.deviations.some(
                              (d) =>
                                d.rule_code === "CERT_EXPIRED" ||
                                d.rule_code === "CERT_ENTITY_MISMATCH"
                            ) && (
                              <Badge
                                variant="outline"
                                className="h-4 border-rose-200 bg-rose-50 px-1.5 text-[10px] font-medium text-rose-700"
                              >
                                Cert Alert ⚠
                              </Badge>
                            )}
                          </div>
                        </div>
                      </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {dynamicRows.map((row) => (
                    <tr
                      key={row.key}
                      className="transition-colors hover:bg-emerald-50/40 dark:hover:bg-white/5"
                    >
                      <td className="py-3.5 pr-4 text-xs font-medium text-muted-foreground">
                        {row.label}
                      </td>
                      {reports.map((rep) => {
                        const cell = resolveCellState(
                          rep,
                          row,
                          artifacts,
                          specData,
                          activeSpecVersion,
                          supplierById.get(rep.supplier_id)
                        );
                        return (
                          <td
                            key={`${rep.supplier_id}-${row.key}`}
                            className="px-3 py-3"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                onSelectEvidence({
                                  citation: cell.citation,
                                  artifact: cell.artifact,
                                  evidence: cell.evidence,
                                })
                              }
                              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-xs font-medium tabular-nums transition-colors ${TONE_CLASSES[cell.tone]}`}
                            >
                              {cell.tone === "compliant" && (
                                <CheckCircle2 className="size-3.5 shrink-0" />
                              )}
                              {cell.tone === "mismatch" && (
                                <XCircle className="size-3.5 shrink-0" />
                              )}
                              {cell.tone === "missing" && (
                                <TriangleAlert className="size-3.5 shrink-0" />
                              )}
                              <span>{cell.display}</span>
                            </button>
                            {row.key === "unit_price_usd" &&
                              rep.commercial_summary.fx_note && (
                                <p className="mt-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                                  {rep.commercial_summary.fx_note}
                                </p>
                              )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Transparent Landed-Cost Estimator */}
      {reports.length > 0 && showLandedCost && (
        <LandedCostPanel projectId={projectId} reports={reports} />
      )}

      {/* Clean Mismatch & Risk Highlights */}
      {reports.some((r) => r.deviations.length > 0) && (
        <div className="grid gap-4 md:grid-cols-2">
          {reports.map((rep) => {
            const nonEmpty = rep.deviations;
            if (nonEmpty.length === 0) return null;
            return (
              <Card
                key={`${rep.supplier_id}-highlights`}
                className="border-border bg-card shadow-2xs"
              >
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center justify-between text-sm font-semibold text-foreground">
                    <span>{rep.supplier_name}</span>
                    <Badge
                      variant="outline"
                      className="border-border text-xs font-normal text-muted-foreground"
                    >
                      {nonEmpty.length} finding(s)
                    </Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  {nonEmpty.map((dev: Deviation, idx: number) => {
                    const isCritical = dev.severity === "critical";
                    const isMissing = dev.axis === "evidence_missing";
                    const isCertWarning =
                      dev.rule_code === "CERT_EXPIRED" ||
                      dev.rule_code === "CERT_ENTITY_MISMATCH";
                    const matchedArt = dev.evidence?.[0]?.document_name
                      ? artifacts.find(
                          (a) => a.filename === dev.evidence[0].document_name
                        ) ?? null
                      : getLatestSafeArtifact(rep.supplier_id, artifacts);

                    return (
                      <div
                        key={`${dev.rule_code}-${dev.field_name}-${idx}`}
                        className="space-y-1.5 rounded-lg border border-border p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <Badge
                              variant="outline"
                              className={
                                isCritical || isCertWarning
                                  ? "border-rose-200 bg-rose-50 font-mono text-[11px] text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/45 dark:text-rose-300"
                                  : isMissing
                                    ? "border-amber-200 bg-amber-50 font-mono text-[11px] text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/45 dark:text-amber-300"
                                    : "border-border bg-secondary/50 font-mono text-[11px] text-foreground/85"
                              }
                            >
                              {dev.axis === "security_guardrail" && (
                                <ShieldAlert className="mr-1 size-3" />
                              )}
                              {humanizeRule(dev.rule_code)}
                            </Badge>
                            <span className="font-medium text-foreground/85">
                              {humanizeField(dev.field_name)}
                            </span>
                          </div>
                          {dev.evidence.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                onSelectEvidence({
                                  citation: dev.evidence[0],
                                  artifact: matchedArt,
                                  evidence: {
                                    supplierId: rep.supplier_id,
                                    supplierName: rep.supplier_name,
                                    fieldKey: dev.field_name,
                                    fieldLabel: humanizeField(dev.field_name),
                                    requestedValue: dev.expected_value,
                                    supplierStatedValue: dev.observed_value,
                                    comparisonResult:
                                      dev.axis === "contradiction"
                                        ? "CONTRADICTION DETECTED"
                                        : dev.axis === "evidence_missing"
                                          ? "INSUFFICIENT DATA"
                                          : "NON-COMPLIANT",
                                    deterministicReason: dev.explanation,
                                    recommendedNextAction: `Clarify ${humanizeField(dev.field_name)} with ${rep.supplier_name} in Tab 4.`,
                                    sourceType: detectSourceType(matchedArt),
                                    fileName:
                                      dev.evidence[0].document_name ??
                                      matchedArt?.filename ??
                                      "Unknown",
                                    pageOrTimestamp:
                                      dev.evidence[0].audio_timestamp ??
                                      (dev.evidence[0].page
                                        ? `Page ${dev.evidence[0].page}`
                                        : "Extracted"),
                                    extractionConfidence:
                                      dev.evidence[0].confidence ?? null,
                                    evidenceTier: detectEvidenceTier(
                                      matchedArt,
                                      supplierById.get(rep.supplier_id)
                                    ),
                                    specVersionUsed:
                                      matchedArt?.spec_version ?? null,
                                    activeSpecVersion,
                                    citation: dev.evidence[0],
                                    artifact: matchedArt,
                                  },
                                })
                              }
                              className="text-[11px] font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                            >
                              View source
                            </button>
                          )}
                        </div>
                        <p className="text-muted-foreground">{dev.explanation}</p>
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
