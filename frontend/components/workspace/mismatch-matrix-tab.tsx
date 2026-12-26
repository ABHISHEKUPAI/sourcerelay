"use client";

import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileSearch,
  GitCompare,
  RefreshCw,
  ShieldAlert,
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
  Deviation,
  EvidenceReference,
  MISSING_VALUE,
  SupplierComparisonReport,
  runProjectComparison,
} from "@/lib/api";

interface MismatchMatrixTabProps {
  projectId: string;
  reports: SupplierComparisonReport[];
  onRecompared: () => Promise<void>;
  onSelectCitation?: (ref: EvidenceReference) => void;
}

function formatCitationLabel(ref: EvidenceReference): string {
  if (ref.audio_timestamp) {
    return `${ref.document_name} (${ref.audio_timestamp})`;
  }
  if (ref.page) {
    return `${ref.document_name} (p.${ref.page})`;
  }
  return ref.document_name;
}

export function MismatchMatrixTab({
  projectId,
  reports,
  onRecompared,
  onSelectCitation,
}: MismatchMatrixTabProps) {
  const [running, setRunning] = useState(false);
  const [selectedRef, setSelectedRef] = useState<EvidenceReference | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleRecompute = async () => {
    setRunning(true);
    setErrorMsg(null);
    try {
      await runProjectComparison(projectId);
      await onRecompared();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Comparison failed");
    } finally {
      setRunning(false);
    }
  };

  const handleCitationClick = (ref: EvidenceReference) => {
    setSelectedRef(ref);
    if (onSelectCitation) {
      onSelectCitation(ref);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <GitCompare className="size-4 text-primary" />
              Multi-Axis Mismatch &amp; Evidence Matrix
            </CardTitle>
            <CardDescription>
              Transparent deterministic comparison across Technical, Commercial,
              Evidence/Missing, Contradictions, and Guardrails — no opaque single
              AI score.
            </CardDescription>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleRecompute()}
            disabled={running}
          >
            <RefreshCw className={`size-3.5 ${running ? "animate-spin" : ""}`} />
            Re-run Deterministic Engine
          </Button>
        </CardHeader>
        <CardContent>
          {errorMsg && (
            <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              {errorMsg}
            </div>
          )}

          {reports.length === 0 ? (
            <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              Upload at least one supplier quotation PDF or voice note in{" "}
              <strong>Suppliers &amp; Uploads</strong> to populate the comparison
              matrix.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b text-xs uppercase text-muted-foreground">
                    <th className="py-2.5 pr-4">Supplier</th>
                    <th className="py-2.5 pr-4">Technical Axis</th>
                    <th className="py-2.5 pr-4">Commercial Axis</th>
                    <th className="py-2.5 pr-4">Evidence / Missing</th>
                    <th className="py-2.5 pr-4">Contradictions</th>
                    <th className="py-2.5">Prism Guardrail</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {reports.map((rep) => (
                    <tr key={rep.supplier_id} className="align-top">
                      <td className="py-3 pr-4">
                        <p className="font-medium">{rep.supplier_name}</p>
                        <p className="text-xs text-muted-foreground">
                          {rep.supplier_type === "direct_manufacturer"
                            ? "Direct Manufacturer"
                            : "Trading Company"}{" "}
                          · Spec v{rep.spec_version}
                        </p>
                      </td>
                      <td className="py-3 pr-4">
                        <Badge
                          variant={
                            rep.technical_status === "compliant"
                              ? "default"
                              : rep.technical_status === "non_compliant"
                                ? "destructive"
                                : "secondary"
                          }
                          className="gap-1"
                        >
                          {rep.technical_status === "compliant" ? (
                            <CheckCircle2 className="size-3" />
                          ) : rep.technical_status === "non_compliant" ? (
                            <XCircle className="size-3" />
                          ) : (
                            <AlertTriangle className="size-3" />
                          )}
                          {rep.technical_status}
                        </Badge>
                      </td>
                      <td className="py-3 pr-4 text-xs">
                        <div className="space-y-0.5">
                          <p>
                            Price:{" "}
                            <span className="font-mono font-medium">
                              {rep.commercial_summary.unit_price_usd ===
                              MISSING_VALUE
                                ? "missing"
                                : `$${rep.commercial_summary.unit_price_usd}`}
                            </span>
                          </p>
                          <p>
                            MOQ:{" "}
                            <span className="font-mono">
                              {rep.commercial_summary.moq}
                            </span>{" "}
                            · Lead:{" "}
                            <span className="font-mono">
                              {rep.commercial_summary.lead_time_days ===
                              MISSING_VALUE
                                ? "missing"
                                : `${rep.commercial_summary.lead_time_days}d`}
                            </span>
                          </p>
                          <p>
                            Incoterm:{" "}
                            <span className="font-mono">
                              {rep.commercial_summary.incoterm}
                            </span>
                          </p>
                        </div>
                      </td>
                      <td className="py-3 pr-4 text-xs">
                        <p className="font-medium">
                          {rep.evidence_summary.fields_verified_count} verified /{" "}
                          {rep.evidence_summary.fields_missing_count} missing
                        </p>
                        {rep.evidence_summary.missing_field_names.length > 0 && (
                          <p className="mt-0.5 text-amber-700">
                            Missing:{" "}
                            {rep.evidence_summary.missing_field_names.join(", ")}
                          </p>
                        )}
                      </td>
                      <td className="py-3 pr-4">
                        <Badge
                          variant={
                            rep.contradictions_count > 0
                              ? "destructive"
                              : "outline"
                          }
                        >
                          {rep.contradictions_count} conflict(s)
                        </Badge>
                      </td>
                      <td className="py-3">
                        {rep.guardrail_flags_count > 0 ? (
                          <Badge variant="destructive" className="gap-1">
                            <ShieldAlert className="size-3" />
                            {rep.guardrail_flags_count} Quarantined
                          </Badge>
                        ) : (
                          <Badge variant="outline">Clean</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Inline Evidence Preview (expanded by Phase 5 Drawer) */}
      {selectedRef && (
        <Card className="border-primary/40 bg-primary/5">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-2">
                <FileSearch className="size-4 text-primary" />
                Selected Evidence Citation: {formatCitationLabel(selectedRef)}
              </span>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => setSelectedRef(null)}
              >
                Dismiss
              </Button>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-xs">
            <p>
              <strong>Raw Snippet:</strong> &quot;{selectedRef.raw_snippet}&quot;
            </p>
            <p className="text-muted-foreground">
              Confidence: {(selectedRef.confidence * 100).toFixed(1)}%
              {selectedRef.bbox
                ? ` · Normalized BBox: [${selectedRef.bbox.map((n) => n.toFixed(3)).join(", ")}]`
                : ""}
            </p>
          </CardContent>
        </Card>
      )}

      {/* Detailed Deviations per Supplier */}
      <div className="grid gap-4">
        {reports.map((rep) => (
          <Card key={`${rep.supplier_id}-deviations`}>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">
                {rep.supplier_name} — Findings &amp; Citations (
                {rep.deviations.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {rep.deviations.length === 0 ? (
                <p className="text-sm text-emerald-700">
                  All checked fields match the active ProductSpec with complete
                  evidence.
                </p>
              ) : (
                rep.deviations.map((dev: Deviation, idx: number) => (
                  <div
                    key={`${dev.rule_code}-${dev.field_name}-${idx}`}
                    className="space-y-2 rounded-lg border p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge
                          variant={
                            dev.severity === "critical"
                              ? "destructive"
                              : dev.severity === "warning"
                                ? "secondary"
                                : "outline"
                          }
                        >
                          {dev.severity}
                        </Badge>
                        <Badge variant="outline" className="font-mono text-[11px]">
                          {dev.axis}
                        </Badge>
                        <span className="font-mono text-xs font-medium">
                          {dev.rule_code}
                        </span>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        Expected: <strong>{dev.expected_value}</strong> · Observed:{" "}
                        <strong>{dev.observed_value}</strong>
                      </span>
                    </div>
                    <p className="text-sm">{dev.explanation}</p>
                    {dev.evidence.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {dev.evidence.map((ev, evIdx) => (
                          <Button
                            key={`${ev.document_name}-${evIdx}`}
                            size="xs"
                            variant="outline"
                            className="font-mono text-[11px]"
                            onClick={() => handleCitationClick(ev)}
                          >
                            {formatCitationLabel(ev)}
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
