"use client";

import { useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  GitCompare,
  RefreshCw,
  ShieldAlert,
  TriangleAlert,
  XCircle,
} from "lucide-react";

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
  EvidenceReference,
  MISSING_VALUE,
  ProductSpecData,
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
  reports: SupplierComparisonReport[];
  artifacts: Artifact[];
  onRecompared: () => Promise<void>;
  onGoToUploads: () => void;
  onSelectEvidence: (payload: {
    citation?: EvidenceReference | null;
    artifact?: Artifact | null;
  }) => void;
}

interface CellState {
  display: string;
  tone: "compliant" | "mismatch" | "missing" | "neutral";
  citation: EvidenceReference | null;
  artifact: Artifact | null;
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
    artifacts.find((a) => a.supplier_id === supplierId) ?? null;
  return { artifact: fallback, citation: null };
}

function resolveCellState(
  rep: SupplierComparisonReport,
  row: DynamicRow,
  artifacts: Artifact[]
): CellState {
  if (row.kind === "status") {
    const fallbackArt =
      getLatestSafeArtifact(rep.supplier_id, artifacts) ??
      artifacts.find((a) => a.supplier_id === rep.supplier_id) ??
      null;

    if (
      rep.guardrail_flags_count > 0 &&
      rep.evidence_summary.safe_artifact_count === 0
    ) {
      return {
        display: "Blocked",
        tone: "mismatch",
        citation: null,
        artifact: fallbackArt,
      };
    }
    if (rep.technical_status === "compliant") {
      return {
        display: "Compliant",
        tone: "compliant",
        citation: null,
        artifact: fallbackArt,
      };
    }
    if (rep.technical_status === "non_compliant") {
      return {
        display: "Non-Compliant",
        tone: "mismatch",
        citation: null,
        artifact: fallbackArt,
      };
    }
    return {
      display: "Insufficient Data",
      tone: "missing",
      citation: null,
      artifact: fallbackArt,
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
  const hasIssue = fieldDevs.some(
    (d) =>
      d.axis !== "evidence_missing" &&
      (d.severity === "critical" || d.severity === "warning")
  );

  if (rawVal === undefined || rawVal === null || rawVal === MISSING_VALUE) {
    return {
      display: "Missing",
      tone: "missing",
      citation,
      artifact,
    };
  }

  const display =
    row.kind === "commercial"
      ? formatFieldValue(row.key, rawVal)
      : formatDynamicSpecValue(rawVal, row.unit);

  return {
    display,
    tone: hasIssue ? "mismatch" : "compliant",
    citation: citation ?? fieldDevs[0]?.evidence?.[0] ?? null,
    artifact,
  };
}

const TONE_CLASSES: Record<CellState["tone"], string> = {
  compliant:
    "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100/70",
  mismatch:
    "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100/70",
  missing:
    "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100/70",
  neutral: "border-border bg-secondary/50 text-foreground/85 hover:bg-secondary",
};

export function MismatchMatrixTab({
  projectId,
  specData,
  reports,
  artifacts,
  onRecompared,
  onGoToUploads,
  onSelectEvidence,
}: MismatchMatrixTabProps) {
  const [running, setRunning] = useState(false);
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
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
              <GitCompare className="size-4 text-foreground/85" />
              Supplier Comparison
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Click any cell to inspect the source PDF excerpt or voice
              recording.
            </CardDescription>
          </div>
          {reports.length > 0 && (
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
                    {reports.map((rep) => (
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
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {dynamicRows.map((row) => (
                    <tr key={row.key}>
                      <td className="py-3 pr-4 text-xs font-medium text-muted-foreground">
                        {row.label}
                      </td>
                      {reports.map((rep) => {
                        const cell = resolveCellState(rep, row, artifacts);
                        return (
                          <td
                            key={`${rep.supplier_id}-${row.key}`}
                            className="px-3 py-2.5"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                onSelectEvidence({
                                  citation: cell.citation,
                                  artifact: cell.artifact,
                                })
                              }
                              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${TONE_CLASSES[cell.tone]}`}
                            >
                              {cell.tone === "compliant" && (
                                <CheckCircle2 className="size-3 shrink-0" />
                              )}
                              {cell.tone === "mismatch" && (
                                <XCircle className="size-3 shrink-0" />
                              )}
                              {cell.tone === "missing" && (
                                <TriangleAlert className="size-3 shrink-0" />
                              )}
                              <span>{cell.display}</span>
                            </button>
                            {row.key === "unit_price_usd" &&
                              rep.commercial_summary.fx_note && (
                                <p className="mt-1 text-[10px] text-muted-foreground">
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
                                  ? "border-rose-200 bg-rose-50 text-rose-700"
                                  : isMissing
                                    ? "border-amber-200 bg-amber-50 text-amber-800"
                                    : "border-border bg-secondary/50 text-foreground/85"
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
