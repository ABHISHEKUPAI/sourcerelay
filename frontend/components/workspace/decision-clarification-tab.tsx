"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Languages,
  Send,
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  ClarificationApproveResponse,
  ClarificationDraftResponse,
  LANGUAGE_ROUTING,
  MISSING_VALUE,
  Supplier,
  SupplierComparisonReport,
  SupportedLanguageCode,
  approveClarification,
  draftClarification,
  getPendingClarifications,
  normalizeLanguageCode,
} from "@/lib/api";
import { getCredibilitySummary } from "@/lib/credibility";

interface DecisionClarificationTabProps {
  projectId: string;
  suppliers: Supplier[];
  reports: SupplierComparisonReport[];
  onUpdated: () => Promise<void>;
  onNavigateTab: (tab: "spec" | "suppliers" | "matrix" | "decision") => void;
  onOpenCredibility?: (supplier: Supplier) => void;
}

export function DecisionClarificationTab({
  projectId,
  suppliers,
  reports,
  onUpdated,
  onNavigateTab,
  onOpenCredibility,
}: DecisionClarificationTabProps) {
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(
    reports[0]?.supplier_id ?? suppliers[0]?.id ?? ""
  );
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

  // Auto-route to the selected supplier's preferred native language
  useEffect(() => {
    const sup = suppliers.find((s) => s.id === activeSupplierId);
    if (!sup) return;
    const pref = normalizeLanguageCode(sup.preferred_language, "hi-IN");
    setTargetLanguage(pref);
    setSpeaker(LANGUAGE_ROUTING[pref].speakers[0].id);
  }, [activeSupplierId, suppliers]);

  const handleLanguageChange = (nextLang: SupportedLanguageCode) => {
    setTargetLanguage(nextLang);
    setSpeaker(LANGUAGE_ROUTING[nextLang].speakers[0].id);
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
      const res = await draftClarification(projectId, supplierId);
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

  return (
    <div className="space-y-6">
      {/* Explicit "No Supplier Meets All Requirements Yet" State */}
      {reports.length > 0 && !hasCompliantSupplier && (
        <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/70 p-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-amber-950">
                No Supplier Meets All Requirements Yet
              </p>
              <p className="text-xs text-amber-900/80">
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
              className="border-amber-300 bg-card text-amber-950 hover:bg-amber-100/50"
              onClick={() => onNavigateTab("spec")}
            >
              Revise Spec
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="border-amber-300 bg-card text-amber-950 hover:bg-amber-100/50"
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
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : rep.technical_status === "non_compliant"
                              ? "border-rose-200 bg-rose-50 text-rose-700"
                              : "border-amber-200 bg-amber-50 text-amber-800"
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
                          ? "Compliant"
                          : rep.technical_status === "non_compliant"
                            ? "Non-Compliant"
                            : "Insufficient Data"}
                      </Badge>
                      <span className="font-mono text-sm font-semibold text-foreground">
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

      {/* 2. Multilingual Clarification Card */}
      <Card className="border-border bg-card shadow-2xs">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
            <Languages className="size-4 text-foreground/85" />
            Multilingual Clarification
          </CardTitle>
          <CardDescription className="text-xs text-muted-foreground">
            Auto-routes to the supplier&apos;s preferred language via Mayura + Bulbul
            (with manual override).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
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

          <Button
            onClick={() => void handleDraftForSupplier(activeSupplierId)}
            disabled={drafting || !activeSupplierId}
          >
            <Send className="size-3.5" />
            {drafting ? "Preparing Draft..." : "Draft Clarification"}
          </Button>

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
            <div className="space-y-4 rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
              <Badge
                variant="outline"
                className="border-emerald-200 bg-emerald-100 text-emerald-800"
              >
                {approvalResult.approved
                  ? "Approved & Synthesized"
                  : "Draft Discarded"}
              </Badge>

              {approvalResult.approved && (
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-1 rounded-lg border border-border bg-card p-3.5 text-sm">
                    <p className="text-xs font-medium text-muted-foreground">
                      Approved English Message
                    </p>
                    <p className="text-foreground">
                      {approvalResult.final_english}
                    </p>
                  </div>
                  {(approvalResult.translated_text ?? approvalResult.hindi_text) && (
                    <div className="space-y-1 rounded-lg border border-border bg-card p-3.5 text-sm">
                      <p className="text-xs font-medium text-muted-foreground">
                        {
                          LANGUAGE_ROUTING[
                            normalizeLanguageCode(
                              approvalResult.target_language_code,
                              targetLanguage
                            )
                          ].shortLabel
                        }{" "}
                        Translation (mayura:v1)
                      </p>
                      <p className="text-foreground">
                        {approvalResult.translated_text ??
                          approvalResult.hindi_text}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {approvalResult.audio_base64 && approvalResult.audio_mime_type && (
                <div className="space-y-2 rounded-lg border border-border bg-card p-3.5">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-foreground/85">
                    <Volume2 className="size-3.5 text-foreground/85" />
                    Spoken{" "}
                    {
                      LANGUAGE_ROUTING[
                        normalizeLanguageCode(
                          approvalResult.target_language_code,
                          targetLanguage
                        )
                      ].shortLabel
                    }{" "}
                    Clarification (bulbul:v4-flash)
                  </p>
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
    </div>
  );
}
