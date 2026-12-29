"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  FileDown,
  Languages,
  Paperclip,
  Send,
  ShieldAlert,
  Ship,
  TriangleAlert,
  Volume2,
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  AuditEvent,
  ClarificationApproveResponse,
  ClarificationDraftResponse,
  LANGUAGE_ROUTING,
  MISSING_VALUE,
  PoSafetyCheckResult,
  SelectedIssueCitation,
  Supplier,
  SupplierComparisonReport,
  SupportedLanguageCode,
  approveClarification,
  checkPoDraftSafety,
  downloadPoDraftPdf,
  draftClarification,
  getPendingClarifications,
  normalizeLanguageCode,
} from "@/lib/api";
import { getCredibilitySummary, normalizeCredibilityProfile } from "@/lib/credibility";
import { humanizeField, humanizeRule } from "@/lib/labels";

interface DecisionClarificationTabProps {
  projectId: string;
  activeSpecVersion: number;
  destination: string;
  suppliers: Supplier[];
  reports: SupplierComparisonReport[];
  auditEvents: AuditEvent[];
  onUpdated: () => Promise<void>;
  onNavigateTab: (tab: "spec" | "suppliers" | "matrix" | "decision") => void;
  onOpenCredibility?: (supplier: Supplier) => void;
}

function buildIssuePills(
  report: SupplierComparisonReport | undefined,
  supplier: Supplier | undefined
): SelectedIssueCitation[] {
  const pills: SelectedIssueCitation[] = [];
  if (!report) return pills;

  const seenLabels = new Set<string>();
  const addPill = (pill: SelectedIssueCitation) => {
    if (seenLabels.has(pill.label)) return;
    seenLabels.add(pill.label);
    pills.push(pill);
  };

  for (const dev of report.deviations) {
    const citations = (dev.evidence ?? []).map((ev) => ({
      document_name: ev.document_name,
      page: ev.page,
      audio_timestamp: ev.audio_timestamp,
      raw_snippet: ev.raw_snippet,
    }));

    let label = "";
    if (dev.rule_code === "CROSS_SOURCE_CONTRADICTION") {
      label = `Resolve ${humanizeField(dev.field_name)} conflict`;
    } else if (
      dev.rule_code === "EXCLUSION_COST_ALERT" ||
      (dev.field_name === "custom_neck_labels_included" &&
        dev.rule_code === "SPEC_BOOLEAN_MISMATCH")
    ) {
      label = "Clarify hidden label fee";
    } else if (
      dev.field_name === "incoterm" &&
      (dev.rule_code === "MISSING_EVIDENCE" ||
        dev.rule_code === "INCOTERM_DELIVERY_GAP" ||
        dev.rule_code === "INCOTERM_MISMATCH")
    ) {
      label = "Confirm freight & Incoterm";
    } else if (
      dev.rule_code === "CERT_EXPIRED" ||
      dev.rule_code === "CERT_ENTITY_MISMATCH"
    ) {
      label = "Request valid certificate";
    } else if (dev.rule_code === "MOQ_EXCEEDS_BUYER_QTY") {
      label = `Negotiate MOQ (${dev.expected_value})`;
    } else if (dev.rule_code === "MISSING_EVIDENCE") {
      label = `Confirm ${humanizeField(dev.field_name)}`;
    } else if (dev.field_name === "gsm") {
      label = `Confirm ${dev.expected_value.replace(/\s*\(tol.*\)/, "")}`;
    } else {
      label = `Clarify ${humanizeField(dev.field_name)}`;
    }

    addPill({
      id: `${dev.rule_code}-${dev.field_name}`,
      label,
      field_name: dev.field_name,
      rule_code: dev.rule_code,
      expected_value: dev.expected_value,
      observed_value: dev.observed_value,
      explanation: dev.explanation,
      citations,
    });
  }

  if (report.is_stale_spec && report.quoted_spec_versions?.length) {
    addPill({
      id: "stale-spec",
      label: `Re-quote against Spec v${report.spec_version}`,
      field_name: "spec_version",
      rule_code: "STALE_AGAINST_CURRENT_SPEC",
      expected_value: `Spec v${report.spec_version}`,
      observed_value: `Spec v${report.quoted_spec_versions[0]}`,
      explanation: `Quote was prepared against Spec v${report.quoted_spec_versions[0]}, while active spec is v${report.spec_version}.`,
      citations: [],
    });
  }

  if (supplier) {
    const profile = normalizeCredibilityProfile(supplier);
    const hasUploadedCert = profile.certifications.some(
      (c) =>
        c.verification_tier === "uploaded_artifact" &&
        !c.is_expired &&
        c.entity_name_matches_supplier !== false
    );
    if (!hasUploadedCert) {
      addPill({
        id: "request-missing-cert",
        label: "Request missing certificate",
        field_name: "certifications",
        rule_code: "MISSING_CERTIFICATE_PDF",
        expected_value: "Valid ISO / GOTS / OEKO-TEX / IEC PDF",
        observed_value: "Not uploaded",
        explanation:
          "No verified compliance certificate PDF has been uploaded for this supplier yet.",
        citations: [],
      });
    }
  }

  return pills;
}

function formatCitationInline(pill: SelectedIssueCitation): string {
  const first = pill.citations[0];
  if (!first) return `${pill.label} (${pill.explanation})`;
  const loc = first.audio_timestamp
    ? first.audio_timestamp
    : first.page
      ? `p.${first.page}`
      : "";
  const ref = loc ? `${first.document_name}, ${loc}` : first.document_name;
  return `${pill.label} [${ref}: "${first.raw_snippet}"]`;
}

export function DecisionClarificationTab({
  projectId,
  activeSpecVersion,
  destination,
  suppliers,
  reports,
  auditEvents,
  onUpdated,
  onNavigateTab,
  onOpenCredibility,
}: DecisionClarificationTabProps) {
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(
    reports[0]?.supplier_id ?? suppliers[0]?.id ?? ""
  );
  const [selectedPillIds, setSelectedPillIds] = useState<string[]>([]);
  const [draftState, setDraftState] =
    useState<ClarificationDraftResponse | null>(null);
  const [editedEnglish, setEditedEnglish] = useState<string>("");
  const [targetLanguage, setTargetLanguage] =
    useState<SupportedLanguageCode>("hi-IN");
  const [speaker, setSpeaker] = useState<string>("shubh_hi_customer");
  const [approvalResult, setApprovalResult] =
    useState<ClarificationApproveResponse | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [approving, setApproving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // PO Draft Preview & Pre-Draft Safety Check state
  const [checkingPo, setCheckingPo] = useState(false);
  const [generatingPo, setGeneratingPo] = useState(false);
  const [poSafetyResult, setPoSafetyResult] =
    useState<PoSafetyCheckResult | null>(null);
  const [poModalOpen, setPoModalOpen] = useState(false);
  const [poNotice, setPoNotice] = useState<string | null>(null);

  // Recover any durable pending clarification draft stored in PostgreSQL
  useEffect(() => {
    let active = true;
    getPendingClarifications(projectId)
      .then((pending) => {
        if (!active || pending.length === 0) return;
        const latest = pending[0];
        setSelectedSupplierId(latest.supplier_id);
        setDraftState({
          thread_id: latest.thread_id,
          status: latest.status,
          explanation_summary: latest.explanation_summary,
          draft_english: latest.draft_english,
          comparison_reports: [],
        });
        setEditedEnglish(latest.draft_english);
      })
      .catch(() => {
        // Non-blocking: ignore if offline
      });
    return () => {
      active = false;
    };
  }, [projectId]);

  const activeSupplierId =
    selectedSupplierId || reports[0]?.supplier_id || suppliers[0]?.id || "";

  const activeSupplier = useMemo(
    () => suppliers.find((s) => s.id === activeSupplierId),
    [suppliers, activeSupplierId]
  );
  const activeReport = useMemo(
    () => reports.find((r) => r.supplier_id === activeSupplierId),
    [reports, activeSupplierId]
  );
  const issuePills = useMemo(
    () => buildIssuePills(activeReport, activeSupplier),
    [activeReport, activeSupplier]
  );

  // Reset selected pills when switching suppliers
  useEffect(() => {
    setSelectedPillIds([]);
  }, [activeSupplierId]);

  // Auto-route to the selected supplier's preferred native language
  useEffect(() => {
    if (!activeSupplier) return;
    const pref = normalizeLanguageCode(
      activeSupplier.preferred_language,
      "hi-IN"
    );
    setTargetLanguage(pref);
    setSpeaker(LANGUAGE_ROUTING[pref].speakers[0].id);
  }, [activeSupplier]);

  const handleLanguageChange = (nextLang: SupportedLanguageCode) => {
    setTargetLanguage(nextLang);
    setSpeaker(LANGUAGE_ROUTING[nextLang].speakers[0].id);
  };

  const toggleIssuePill = (pill: SelectedIssueCitation) => {
    setSelectedPillIds((prev) => {
      const exists = prev.includes(pill.id);
      const next = exists
        ? prev.filter((id) => id !== pill.id)
        : [...prev, pill.id];

      if (!exists && draftState) {
        const citeLine = formatCitationInline(pill);
        setEditedEnglish((curr) =>
          curr.includes(pill.label)
            ? curr
            : `${curr.trim()}\n- Also please clarify: ${citeLine}`
        );
      }
      return next;
    });
  };

  const rankedReports = [...reports].sort((a, b) => {
    const critA =
      a.critical_count ??
      a.deviations.filter((d) => d.severity === "critical").length;
    const critB =
      b.critical_count ??
      b.deviations.filter((d) => d.severity === "critical").length;
    if (critA !== critB) return critA - critB;
    return (
      a.evidence_summary.fields_missing_count -
      b.evidence_summary.fields_missing_count
    );
  });

  const hasCompliantSupplier = reports.some(
    (r) => r.technical_status === "compliant"
  );
  const closestSupplier = rankedReports[0] ?? null;

  const handleDraftForSupplier = async (supplierId: string) => {
    if (!supplierId) return;
    setSelectedSupplierId(supplierId);
    setDrafting(true);
    setErrorMsg(null);
    setApprovalResult(null);
    try {
      const attachedIssues =
        supplierId === activeSupplierId
          ? issuePills.filter((p) => selectedPillIds.includes(p.id))
          : [];
      const res = await draftClarification(
        projectId,
        supplierId,
        attachedIssues
      );
      setDraftState(res);
      setEditedEnglish(res.draft_english);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to draft clarification"
      );
    } finally {
      setDrafting(false);
    }
  };

  const handleDecision = async (approved: boolean) => {
    if (!draftState) return;
    setApproving(true);
    setErrorMsg(null);
    try {
      const res = await approveClarification(projectId, {
        thread_id: draftState.thread_id,
        approved,
        edited_english: editedEnglish,
        speaker,
        target_language_code: targetLanguage,
      });
      setApprovalResult(res);
      setDraftState(null);
      await onUpdated();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to submit decision"
      );
    } finally {
      setApproving(false);
    }
  };

  const triggerPdfDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handlePreviewPoDraft = async (supplierId: string) => {
    if (!supplierId) return;
    setSelectedSupplierId(supplierId);
    setCheckingPo(true);
    setErrorMsg(null);
    setPoNotice(null);
    try {
      const check = await checkPoDraftSafety(projectId, supplierId);
      if (check.has_caveats) {
        setPoSafetyResult(check);
        setPoModalOpen(true);
        return;
      }
      const { blob, filename } = await downloadPoDraftPdf(
        projectId,
        supplierId,
        true
      );
      triggerPdfDownload(blob, filename);
      setPoNotice(`Downloaded ${filename} (DRAFT — FOR REVIEW).`);
      await onUpdated();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to run PO safety check"
      );
    } finally {
      setCheckingPo(false);
    }
  };

  const handleConfirmGeneratePoWithCaveats = async () => {
    if (!activeSupplierId) return;
    setGeneratingPo(true);
    setErrorMsg(null);
    try {
      const { blob, filename } = await downloadPoDraftPdf(
        projectId,
        activeSupplierId,
        true
      );
      triggerPdfDownload(blob, filename);
      setPoModalOpen(false);
      setPoNotice(
        `Downloaded ${filename} (DRAFT — FOR REVIEW with Open Caveats).`
      );
      await onUpdated();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to generate Draft PO PDF"
      );
    } finally {
      setGeneratingPo(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Explicit "No Supplier Meets All Requirements Yet" State */}
      {reports.length > 0 && !hasCompliantSupplier && (
        <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-800/60 dark:bg-amber-950/30">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-amber-950 dark:text-amber-200">
                No Supplier Meets All Requirements Yet
              </p>
              <p className="text-xs text-amber-900/80 dark:text-amber-200/80">
                None of the uploaded quotes satisfy all technical and commercial
                terms with complete evidence.
                {closestSupplier
                  ? ` Closest option: ${closestSupplier.supplier_name} (${closestSupplier.critical_count ?? closestSupplier.deviations.filter((d) => d.severity === "critical").length} critical blocker(s), ${closestSupplier.evidence_summary.fields_missing_count} missing).`
                  : ""}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pl-7">
            {closestSupplier && (
              <Button
                size="sm"
                onClick={() =>
                  void handleDraftForSupplier(closestSupplier.supplier_id)
                }
                disabled={drafting}
              >
                Clarify with Closest Supplier
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className="border-amber-300 bg-card text-amber-950 hover:bg-amber-100/50 dark:text-amber-200"
              onClick={() => onNavigateTab("spec")}
            >
              Revise Spec
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="border-amber-300 bg-card text-amber-950 hover:bg-amber-100/50 dark:text-amber-200"
              onClick={() => onNavigateTab("suppliers")}
            >
              Upload Another Quote
            </Button>
          </div>
        </div>
      )}

      {/* 1. Supplier Decision Summary (ranked by fewest critical blockers) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-foreground">
            Supplier Decision Summary
          </h2>
          <span className="text-xs text-muted-foreground">
            Ranked by fewest critical blockers
          </span>
        </div>

        {rankedReports.length === 0 ? (
          <Card className="border-border bg-card shadow-2xs">
            <CardContent className="p-6 text-center text-xs text-muted-foreground">
              Upload supplier quotes first to review side-by-side decision
              summaries.
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-3">
            {rankedReports.map((rep) => {
              const isSelected = activeSupplierId === rep.supplier_id;
              const openRisks = rep.deviations.length;
              const sup = suppliers.find((s) => s.id === rep.supplier_id);
              const credSummary = sup
                ? getCredibilitySummary(sup, rep.deviations)
                : null;

              return (
                <Card
                  key={rep.supplier_id}
                  className={`border-border bg-card shadow-2xs transition-all ${
                    isSelected ? "border-primary ring-1 ring-primary" : ""
                  }`}
                >
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between gap-2">
                      <Badge
                        variant="outline"
                        className={
                          rep.technical_status === "compliant"
                            ? "border-emerald-200 bg-emerald-50 font-mono text-[11px] font-semibold text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/45 dark:text-emerald-300"
                            : rep.technical_status === "non_compliant"
                              ? "border-rose-200 bg-rose-50 font-mono text-[11px] font-semibold text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/45 dark:text-rose-300"
                              : "border-amber-200 bg-amber-50 font-mono text-[11px] font-semibold text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/45 dark:text-amber-300"
                        }
                      >
                        {rep.technical_status === "compliant" && (
                          <CheckCircle2 className="mr-1 size-3" />
                        )}
                        {rep.technical_status === "non_compliant" && (
                          <XCircle className="mr-1 size-3" />
                        )}
                        {rep.technical_status === "insufficient_data" && (
                          <TriangleAlert className="mr-1 size-3" />
                        )}
                        {rep.technical_status === "compliant"
                          ? "COMPLIANT"
                          : rep.technical_status === "non_compliant"
                            ? "NON-COMPLIANT"
                            : "INSUFFICIENT DATA"}
                      </Badge>
                      <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                        {rep.commercial_summary.unit_price_usd === MISSING_VALUE
                          ? "Price missing"
                          : `$${Number(rep.commercial_summary.unit_price_usd).toFixed(2)}`}
                      </span>
                    </div>
                    <CardTitle className="pt-1 text-sm font-semibold text-foreground">
                      {rep.supplier_name}
                    </CardTitle>
                    <CardDescription className="flex flex-wrap items-center justify-between gap-1.5 text-xs text-muted-foreground">
                      <span>
                        {openRisks === 0
                          ? "0 open risks"
                          : `${openRisks} open risk(s) · ${rep.evidence_summary.fields_missing_count} missing`}
                      </span>
                      {credSummary && (
                        <Badge
                          variant="outline"
                          className={`text-[10px] font-medium ${credSummary.pillClassName}`}
                        >
                          {credSummary.pillLabel}
                        </Badge>
                      )}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2.5 pt-1">
                    {credSummary?.hasCertAlert && (
                      <p className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700">
                        {credSummary.certAlertDetails[0]}
                      </p>
                    )}
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant={isSelected ? "default" : "outline"}
                        className="flex-1"
                        onClick={() => setSelectedSupplierId(rep.supplier_id)}
                      >
                        {isSelected ? "Selected" : "Select Supplier"}
                      </Button>
                      {sup && onOpenCredibility && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="border border-border px-2.5 text-xs text-foreground/85 hover:bg-secondary/60"
                          onClick={() => onOpenCredibility(sup)}
                        >
                          Trust Profile
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* 2. Evidence-Cited Negotiation Copilot + Draft PO Preview */}
      <Card className="border-border bg-card shadow-2xs">
        <CardHeader className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
              <Languages className="size-4 text-foreground/85" />
              Evidence-Cited Negotiation Copilot &amp; Draft PO
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Attach source-cited issue pills into your clarification draft,
              route to the factory&apos;s native language, or preview a{" "}
              <span className="font-mono font-medium">DRAFT — FOR REVIEW</span>{" "}
              Purchase Order PDF.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="border-border"
            disabled={!activeSupplierId || checkingPo || generatingPo}
            onClick={() => void handlePreviewPoDraft(activeSupplierId)}
          >
            <FileDown className="size-3.5 text-primary" />
            {checkingPo ? "Checking PO Safety..." : "Preview Draft PO (PDF)"}
          </Button>
        </CardHeader>

        <CardContent className="space-y-5">
          {poNotice && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
              {poNotice}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="clarify-supplier" className="text-xs text-foreground/85">
                Supplier
              </Label>
              <select
                id="clarify-supplier"
                className="flex h-8 w-full rounded-lg border border-border bg-card px-2.5 text-sm outline-none focus:border-primary"
                value={activeSupplierId}
                onChange={(e) => setSelectedSupplierId(e.target.value)}
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="clarify-language" className="text-xs text-foreground/85">
                Target Language (Auto-routed)
              </Label>
              <select
                id="clarify-language"
                className="flex h-8 w-full rounded-lg border border-border bg-card px-2.5 text-sm outline-none focus:border-primary"
                value={targetLanguage}
                onChange={(e) =>
                  handleLanguageChange(e.target.value as SupportedLanguageCode)
                }
              >
                {(
                  Object.keys(LANGUAGE_ROUTING) as SupportedLanguageCode[]
                ).map((code) => (
                  <option key={code} value={code}>
                    {LANGUAGE_ROUTING[code].label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="clarify-speaker" className="text-xs text-foreground/85">
                Bulbul Voice ({LANGUAGE_ROUTING[targetLanguage].shortLabel})
              </Label>
              <select
                id="clarify-speaker"
                className="flex h-8 w-full rounded-lg border border-border bg-card px-2.5 text-sm outline-none focus:border-primary"
                value={speaker}
                onChange={(e) => setSpeaker(e.target.value)}
              >
                {LANGUAGE_ROUTING[targetLanguage].speakers.map((sp) => (
                  <option key={sp.id} value={sp.id}>
                    {sp.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* One-Click Issue Pills derived from deterministic findings */}
          {issuePills.length > 0 && (
            <div className="space-y-2 rounded-xl border border-border bg-secondary/30 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Paperclip className="size-3.5 text-primary" />
                  One-Click Evidence-Cited Issue Pills
                </p>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {selectedPillIds.length > 0
                    ? `${selectedPillIds.length} citation(s) attached`
                    : "Click pills to attach source citations"}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {issuePills.map((pill) => {
                  const selected = selectedPillIds.includes(pill.id);
                  const firstCite = pill.citations[0];
                  const citeTag = firstCite
                    ? firstCite.audio_timestamp ??
                      (firstCite.page ? `p.${firstCite.page}` : null)
                    : null;
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      onClick={() => toggleIssuePill(pill)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                        selected
                          ? "border-primary bg-primary text-primary-foreground shadow-2xs"
                          : "border-border bg-card text-foreground/85 hover:border-primary/50 hover:bg-secondary/60"
                      }`}
                    >
                      <span>{pill.label}</span>
                      {citeTag && (
                        <span
                          className={`rounded px-1 font-mono text-[10px] ${
                            selected
                              ? "bg-primary-foreground/20 text-primary-foreground"
                              : "bg-secondary text-muted-foreground"
                          }`}
                        >
                          {citeTag}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              onClick={() => void handleDraftForSupplier(activeSupplierId)}
              disabled={drafting || !activeSupplierId}
            >
              <Send className="size-3.5" />
              {drafting
                ? "Preparing Cited Draft..."
                : selectedPillIds.length > 0
                  ? `Draft Clarification (${selectedPillIds.length} Cited Issue${selectedPillIds.length > 1 ? "s" : ""})`
                  : "Draft Clarification"}
            </Button>
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
              {errorMsg}
            </div>
          )}

          {draftState && (
            <div className="space-y-4 rounded-xl border border-border bg-secondary/45 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge
                  variant="outline"
                  className="border-amber-200 bg-amber-50 text-amber-800"
                >
                  Awaiting Buyer Review
                </Badge>
              </div>

              {draftState.explanation_summary && (
                <p className="rounded-lg border border-border bg-card p-3 text-xs text-muted-foreground">
                  <strong className="text-foreground">Summary of Issues: </strong>
                  {draftState.explanation_summary}
                </p>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="edited-english" className="text-xs text-foreground/85">
                  English Clarification Draft (Editable)
                </Label>
                <Textarea
                  id="edited-english"
                  rows={4}
                  className="border-border bg-card text-sm"
                  value={editedEnglish}
                  onChange={(e) => setEditedEnglish(e.target.value)}
                />
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={() => void handleDecision(true)}
                  disabled={approving || !editedEnglish.trim()}
                >
                  <CheckCircle2 className="size-4" />
                  {approving
                    ? `Generating ${LANGUAGE_ROUTING[targetLanguage].shortLabel} Voice...`
                    : `Approve & Generate ${LANGUAGE_ROUTING[targetLanguage].shortLabel} Voice`}
                </Button>
                <Button
                  variant="outline"
                  className="border-border"
                  onClick={() => void handleDecision(false)}
                  disabled={approving}
                >
                  Discard Draft
                </Button>
              </div>
            </div>
          )}

          {approvalResult && (
            <div className="space-y-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-5 shadow-2xs dark:border-emerald-800/60 dark:bg-emerald-950/35">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge
                  variant="outline"
                  className="border-emerald-200 bg-emerald-100 font-mono text-xs font-semibold text-emerald-800 dark:border-emerald-700/60 dark:bg-emerald-900/60 dark:text-emerald-200"
                >
                  {approvalResult.approved
                    ? "Approved & Synthesized"
                    : "Draft Discarded"}
                </Badge>
                {approvalResult.approved && (
                  <span className="font-mono text-xs text-muted-foreground">
                    Logged to immutable audit trail
                  </span>
                )}
              </div>

              {approvalResult.approved && (
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-1.5 rounded-xl border border-border bg-card p-4 text-sm shadow-2xs">
                    <p className="font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Approved English Message
                    </p>
                    <p className="leading-relaxed text-foreground">
                      {approvalResult.final_english}
                    </p>
                  </div>
                  {(approvalResult.translated_text ?? approvalResult.hindi_text) && (
                    <div className="space-y-1.5 rounded-xl border border-slate-800 bg-[#0d141b] p-4 text-sm text-slate-100 shadow-2xs">
                      <p className="font-mono text-xs font-semibold uppercase tracking-wider text-emerald-300">
                        Approved{" "}
                        {
                          LANGUAGE_ROUTING[
                            normalizeLanguageCode(
                              approvalResult.target_language_code,
                              targetLanguage
                            )
                          ].shortLabel
                        }{" "}
                        Reply (mayura:v1)
                      </p>
                      <p className="leading-relaxed text-slate-100">
                        {approvalResult.translated_text ??
                          approvalResult.hindi_text}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {approvalResult.audio_base64 && approvalResult.audio_mime_type && (
                <div className="space-y-2.5 rounded-xl border border-primary/35 bg-card p-4 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-primary">
                      <Volume2 className="size-4 text-primary" />
                      Approved{" "}
                      {
                        LANGUAGE_ROUTING[
                          normalizeLanguageCode(
                            approvalResult.target_language_code,
                            targetLanguage
                          )
                        ].shortLabel
                      }{" "}
                      Reply · Bulbul Voice (bulbul:v4-flash)
                    </p>
                    <span className="font-mono text-xs text-muted-foreground">
                      Ready to send to factory
                    </span>
                  </div>
                  <audio
                    controls
                    className="w-full"
                    src={`data:${approvalResult.audio_mime_type};base64,${approvalResult.audio_base64}`}
                  />
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 3. End-to-End Export Handoff Checklist */}
      {activeSupplier && (
        <Card className="border-border bg-card shadow-2xs">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
              <Ship className="size-4 text-primary" />
              Export Handoff Checklist · {activeSupplier.name}
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Prepared verification packs for real-world trade partners—SourceRelay
              verifies terms before handoff without replacing inspection agencies
              or freight forwarders.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {(() => {
              const hasVoiceOrTextReply =
                Boolean(approvalResult?.approved) ||
                auditEvents.some(
                  (ev) =>
                    ev.supplier_id === activeSupplier.id &&
                    ev.event_type === "clarification_approved_and_synthesized"
                );
              const alignmentReady =
                hasVoiceOrTextReply ||
                activeReport?.technical_status === "compliant";

              const incotermVal = activeReport?.commercial_summary.incoterm;
              const hasIncoterm =
                Boolean(incotermVal) && incotermVal !== MISSING_VALUE;
              const freightReady =
                hasIncoterm &&
                Boolean(activeReport?.landed_cost?.can_calculate_reliably);

              const openDevsCount = activeReport?.deviations.length ?? 0;

              return (
                <div className="grid gap-3 md:grid-cols-3">
                  <div className="space-y-1.5 rounded-xl border border-border bg-background/60 p-3.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-foreground">
                        1. Factory Alignment
                      </span>
                      <Badge
                        variant="outline"
                        className={
                          alignmentReady
                            ? "border-emerald-200 bg-emerald-50 font-mono text-[10px] text-emerald-700"
                            : "border-amber-200 bg-amber-50 font-mono text-[10px] text-amber-800"
                        }
                      >
                        {alignmentReady ? "Ready" : "Pending"}
                      </Badge>
                    </div>
                    <p className="leading-relaxed text-muted-foreground">
                      Approved{" "}
                      <span className="font-mono font-medium text-foreground">
                        Spec v{activeSpecVersion}
                      </span>{" "}
                      +{" "}
                      {LANGUAGE_ROUTING[targetLanguage].shortLabel}{" "}
                      voice/text clarification{" "}
                      {hasVoiceOrTextReply ? "synthesized & logged." : "ready to send."}
                    </p>
                  </div>

                  <div className="space-y-1.5 rounded-xl border border-border bg-background/60 p-3.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-foreground">
                        2. Quality Inspection Pack
                      </span>
                      <Badge
                        variant="outline"
                        className="border-border bg-secondary font-mono text-[10px] text-foreground/85"
                      >
                        <ClipboardCheck className="mr-1 size-2.5" />
                        SGS · Intertek · QIMA
                      </Badge>
                    </div>
                    <p className="leading-relaxed text-muted-foreground">
                      Technical Spec v{activeSpecVersion} &amp;{" "}
                      {openDevsCount === 0
                        ? "0 open deviations"
                        : `${openDevsCount} flagged deviation(s)`}{" "}
                      ready for 3rd-party pre-shipment inspection.
                    </p>
                  </div>

                  <div className="space-y-1.5 rounded-xl border border-border bg-background/60 p-3.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-foreground">
                        3. Freight &amp; Customs Handoff
                      </span>
                      <Badge
                        variant="outline"
                        className={
                          freightReady
                            ? "border-emerald-200 bg-emerald-50 font-mono text-[10px] text-emerald-700"
                            : "border-amber-200 bg-amber-50 font-mono text-[10px] text-amber-800"
                        }
                      >
                        {freightReady
                          ? "Ready"
                          : hasIncoterm
                            ? "Confirm Freight"
                            : "Missing Incoterm"}
                      </Badge>
                    </div>
                    <p className="leading-relaxed text-muted-foreground">
                      Incoterm:{" "}
                      <span className="font-mono font-medium text-foreground">
                        {hasIncoterm ? incotermVal : "Missing"}
                      </span>{" "}
                      · Dest:{" "}
                      <span className="font-medium text-foreground">
                        {destination}
                      </span>{" "}
                      &amp; Landed-Cost breakdown for your Forwarder / Broker.
                    </p>
                  </div>
                </div>
              );
            })()}
          </CardContent>
        </Card>
      )}

      {/* Pre-Draft PO Safety Check Warning Modal */}
      <Dialog open={poModalOpen} onOpenChange={setPoModalOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto bg-card sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base text-foreground">
              <ShieldAlert className="size-4 text-[#c9252c]" />
              Pre-Draft PO Safety Check — Open Caveats
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              {poSafetyResult?.supplier_name} has{" "}
              <strong>{poSafetyResult?.caveats.length ?? 0}</strong> unresolved
              deviation(s), contradiction(s), or missing term(s) against Spec v
              {poSafetyResult?.spec_version}. They will appear in the{" "}
              <strong>Open Caveats</strong> section and missing terms will print
              as <span className="font-mono">[PENDING CONFIRMATION]</span>.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            {(poSafetyResult?.caveats ?? []).map((cav, idx) => (
              <div
                key={`${cav.rule_code}-${cav.field_name}-${idx}`}
                className="space-y-1 rounded-lg border border-border bg-secondary/35 p-2.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <Badge
                    variant="outline"
                    className={
                      cav.severity === "critical"
                        ? "border-rose-200 bg-rose-50 text-[10px] text-rose-700"
                        : "border-amber-200 bg-amber-50 text-[10px] text-amber-800"
                    }
                  >
                    {humanizeRule(cav.rule_code)}
                  </Badge>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {humanizeField(cav.field_name)}
                  </span>
                </div>
                <p className="text-foreground/90">{cav.message}</p>
              </div>
            ))}
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setPoModalOpen(false)}
              disabled={generatingPo}
            >
              Cancel &amp; Clarify First
            </Button>
            <Button
              type="button"
              disabled={generatingPo}
              onClick={() => void handleConfirmGeneratePoWithCaveats()}
            >
              <FileDown className="size-3.5" />
              {generatingPo
                ? "Generating PDF..."
                : "Generate Draft PO with Open Caveats"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
