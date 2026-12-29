"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  FileSearch,
  GitCompareArrows,
  History,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Volume2,
  X,
  XCircle,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PdfEvidenceViewer } from "@/components/workspace/pdf-evidence-viewer";
import {
  Artifact,
  AuditEvent,
  EvidenceComparisonResult,
  EvidenceReference,
  RagAskResponse,
  SelectedCellEvidence,
  askProjectAssistant,
  getArtifactFileUrl,
  getAuditAudioUrl,
} from "@/lib/api";
import {
  deduplicateAuditEvents,
  humanizeActor,
  humanizeEventType,
} from "@/lib/labels";

interface EvidenceAssistantDrawerProps {
  open: boolean;
  onClose: () => void;
  projectId: string;
  artifacts: Artifact[];
  auditEvents: AuditEvent[];
  selectedCitation: EvidenceReference | null;
  selectedArtifact: Artifact | null;
  selectedEvidence?: SelectedCellEvidence | null;
  initialMode?: "evidence" | "assistant" | "activity";
  onSelectArtifact?: (artifact: Artifact) => void;
}

const STARTER_QUESTIONS = [
  "Did any supplier confirm custom neck labels included?",
  "Compare unit price, GSM, cotton %, and MOQ across quotes.",
  "Were any supplier documents blocked for security issues?",
];

const COMPARISON_BADGE_STYLES: Record<
  EvidenceComparisonResult,
  { className: string; icon: "ok" | "bad" | "warn" | "conflict" | "stale" }
> = {
  COMPLIANT: {
    className:
      "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-700/60 dark:bg-emerald-950/50 dark:text-emerald-300",
    icon: "ok",
  },
  "NON-COMPLIANT": {
    className:
      "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-700/60 dark:bg-rose-950/50 dark:text-rose-300",
    icon: "bad",
  },
  "INSUFFICIENT DATA": {
    className:
      "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-300",
    icon: "warn",
  },
  "CONTRADICTION DETECTED": {
    className:
      "border-rose-300 bg-rose-100 text-rose-800 dark:border-rose-700/60 dark:bg-rose-950/60 dark:text-rose-300",
    icon: "conflict",
  },
  "STALE AGAINST CURRENT SPEC": {
    className:
      "border-amber-300 bg-amber-100 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/60 dark:text-amber-300",
    icon: "stale",
  },
};

function renderComparisonIcon(kind: "ok" | "bad" | "warn" | "conflict" | "stale") {
  switch (kind) {
    case "ok":
      return <CheckCircle2 className="size-3" />;
    case "bad":
      return <XCircle className="size-3" />;
    case "conflict":
      return <GitCompareArrows className="size-3" />;
    case "stale":
      return <History className="size-3" />;
    default:
      return <AlertTriangle className="size-3" />;
  }
}

export function EvidenceAssistantDrawer({
  open,
  onClose,
  projectId,
  artifacts,
  auditEvents,
  selectedCitation,
  selectedArtifact,
  selectedEvidence = null,
  initialMode = "assistant",
  onSelectArtifact,
}: EvidenceAssistantDrawerProps) {
  const [mode, setMode] = useState<string>(initialMode);
  const [question, setQuestion] = useState<string>("");
  const [asking, setAsking] = useState<boolean>(false);
  const [ragError, setRagError] = useState<string | null>(null);
  const [history, setHistory] = useState<
    Array<{ question: string; response: RagAskResponse }>
  >([]);

  if (!open) return null;

  const activeCitation = selectedEvidence?.citation ?? selectedCitation;
  const matchedArtifact =
    selectedEvidence?.artifact ??
    selectedArtifact ??
    (activeCitation
      ? artifacts.find((a) => a.filename === activeCitation.document_name) ??
        null
      : artifacts[0] ?? null);

  const handleAsk = async (qText: string) => {
    const trimmed = qText.trim();
    if (!trimmed) return;
    setAsking(true);
    setRagError(null);
    try {
      const res = await askProjectAssistant(projectId, trimmed);
      setHistory((prev) => [{ question: trimmed, response: res }, ...prev]);
      setQuestion("");
    } catch (err) {
      setRagError(
        err instanceof Error ? err.message : "Assistant request failed"
      );
    } finally {
      setAsking(false);
    }
  };

  const fileUrl =
    matchedArtifact && matchedArtifact.storage_path
      ? getArtifactFileUrl(projectId, matchedArtifact.id)
      : null;

  const isPdf =
    Boolean(matchedArtifact?.filename.toLowerCase().endsWith(".pdf")) ||
    matchedArtifact?.mime_type === "application/pdf";
  const isVoice =
    Boolean(matchedArtifact?.artifact_type.includes("voice")) ||
    Boolean(matchedArtifact?.mime_type?.startsWith("audio/"));
  const isImage =
    Boolean(matchedArtifact?.artifact_type.includes("image")) ||
    Boolean(matchedArtifact?.mime_type?.startsWith("image/"));

  const guardrailDetails = matchedArtifact?.guardrail_details ?? {};
  const injProb =
    typeof guardrailDetails.prompt_injection_probability === "number"
      ? guardrailDetails.prompt_injection_probability
      : null;

  const cleanEvents = deduplicateAuditEvents(auditEvents);

  const highlightTone: "compliant" | "mismatch" | "missing" | "neutral" =
    selectedEvidence?.comparisonResult === "COMPLIANT"
      ? "compliant"
      : selectedEvidence?.comparisonResult === "NON-COMPLIANT" ||
          selectedEvidence?.comparisonResult === "CONTRADICTION DETECTED"
        ? "mismatch"
        : selectedEvidence?.comparisonResult === "INSUFFICIENT DATA" ||
            selectedEvidence?.comparisonResult === "STALE AGAINST CURRENT SPEC"
          ? "missing"
          : "neutral";

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#0e2e30]/35 backdrop-blur-[2px]">
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-border bg-card shadow-2xl">
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="space-y-0.5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Sparkles className="size-4 text-primary" />
              SourceRelay Evidence &amp; AI Assistant
            </h2>
            <p className="text-xs text-muted-foreground">
              Field-level proof, PDF bounding-box grounding, and project Q&amp;A.
            </p>
          </div>
          <Button variant="ghost" size="icon-sm" onClick={onClose}>
            <X className="size-4" />
          </Button>
        </div>

        <Tabs
          value={mode}
          onValueChange={setMode}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="border-b border-border px-5 py-2">
            <TabsList className="grid w-full grid-cols-3 bg-secondary">
              <TabsTrigger value="evidence" className="gap-1.5 text-xs">
                <FileSearch className="size-3.5" />
                Evidence Record
              </TabsTrigger>
              <TabsTrigger value="assistant" className="gap-1.5 text-xs">
                <Bot className="size-3.5" />
                Project Q&amp;A
              </TabsTrigger>
              <TabsTrigger value="activity" className="gap-1.5 text-xs">
                <ClipboardList className="size-3.5" />
                Activity Log
              </TabsTrigger>
            </TabsList>
          </div>

          {/* 1. Structured Evidence Record + Visual Grounding */}
          <TabsContent
            value="evidence"
            className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5"
          >
            {selectedEvidence && (
              <div className="space-y-3.5 rounded-xl border border-border bg-secondary/35 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      {selectedEvidence.supplierName}
                    </p>
                    <h3 className="text-sm font-bold text-foreground">
                      {selectedEvidence.fieldLabel}
                    </h3>
                  </div>
                  <Badge
                    variant="outline"
                    className={`gap-1 font-mono text-[11px] font-semibold ${
                      COMPARISON_BADGE_STYLES[selectedEvidence.comparisonResult]
                        .className
                    }`}
                  >
                    {renderComparisonIcon(
                      COMPARISON_BADGE_STYLES[selectedEvidence.comparisonResult]
                        .icon
                    )}
                    {selectedEvidence.comparisonResult}
                  </Badge>
                </div>

                {/* Requested vs Supplier Stated */}
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div className="rounded-lg border border-border bg-card p-3">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      Requested Value (Spec v{selectedEvidence.activeSpecVersion})
                    </p>
                    <p className="mt-1 font-mono text-xs font-semibold text-foreground">
                      {selectedEvidence.requestedValue}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border bg-card p-3">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      Supplier Stated Value
                    </p>
                    <p className="mt-1 font-mono text-xs font-semibold text-foreground">
                      {selectedEvidence.supplierStatedValue}
                    </p>
                  </div>
                </div>

                {/* Deterministic Reason + Recommended Next Action */}
                <div className="space-y-2 rounded-lg border border-border bg-card p-3 text-xs">
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      Deterministic Reason
                    </p>
                    <p className="mt-0.5 leading-relaxed text-foreground">
                      {selectedEvidence.deterministicReason}
                    </p>
                  </div>
                  <div className="border-t border-border pt-2">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-primary">
                      Recommended Next Action
                    </p>
                    <p className="mt-0.5 leading-relaxed text-foreground/90">
                      {selectedEvidence.recommendedNextAction}
                    </p>
                  </div>
                </div>

                {/* Source Provenance Metadata Grid */}
                <div className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-3">
                  <div className="rounded-md border border-border bg-card px-2.5 py-1.5">
                    <span className="block font-mono text-[10px] text-muted-foreground">
                      Source Type
                    </span>
                    <span className="font-semibold text-foreground">
                      {selectedEvidence.sourceType}
                    </span>
                  </div>
                  <div className="rounded-md border border-border bg-card px-2.5 py-1.5">
                    <span className="block font-mono text-[10px] text-muted-foreground">
                      File Name
                    </span>
                    <span className="block truncate font-mono font-medium text-foreground">
                      {selectedEvidence.fileName}
                    </span>
                  </div>
                  <div className="rounded-md border border-border bg-card px-2.5 py-1.5">
                    <span className="block font-mono text-[10px] text-muted-foreground">
                      Page / Timestamp
                    </span>
                    <span className="font-mono font-medium text-foreground">
                      {selectedEvidence.pageOrTimestamp}
                    </span>
                  </div>
                  <div className="rounded-md border border-border bg-card px-2.5 py-1.5">
                    <span className="block font-mono text-[10px] text-muted-foreground">
                      Extraction Confidence
                    </span>
                    <span className="font-mono font-semibold text-foreground">
                      {selectedEvidence.extractionConfidence !== null
                        ? `${Math.round(selectedEvidence.extractionConfidence * 100)}%`
                        : "N/A"}
                    </span>
                  </div>
                  <div className="rounded-md border border-border bg-card px-2.5 py-1.5">
                    <span className="block font-mono text-[10px] text-muted-foreground">
                      Evidence Tier
                    </span>
                    <span className="font-mono font-semibold text-primary">
                      {selectedEvidence.evidenceTier}
                    </span>
                  </div>
                  <div className="rounded-md border border-border bg-card px-2.5 py-1.5">
                    <span className="block font-mono text-[10px] text-muted-foreground">
                      Spec Version Used
                    </span>
                    <span className="font-mono font-semibold text-foreground">
                      {selectedEvidence.specVersionUsed !== null
                        ? `v${selectedEvidence.specVersionUsed} (Active v${selectedEvidence.activeSpecVersion})`
                        : `Active v${selectedEvidence.activeSpecVersion}`}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {activeCitation && (
              <div className="space-y-2 rounded-xl border border-slate-800 bg-[#0d141b] p-3.5 text-xs text-slate-100">
                <div className="flex items-center justify-between gap-2">
                  <Badge
                    variant="outline"
                    className="border-emerald-700/60 bg-emerald-950/50 font-mono text-[11px] text-emerald-300"
                  >
                    {activeCitation.document_name}
                    {activeCitation.page ? ` · p.${activeCitation.page}` : ""}
                    {activeCitation.audio_timestamp
                      ? ` · ${activeCitation.audio_timestamp}`
                      : ""}
                  </Badge>
                  <span className="font-mono text-[11px] text-slate-400">
                    {(activeCitation.confidence * 100).toFixed(0)}% conf
                  </span>
                </div>
                <p className="font-mono text-xs leading-relaxed text-slate-100">
                  &quot;{activeCitation.raw_snippet}&quot;
                </p>
              </div>
            )}

            {matchedArtifact ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background/60 p-3">
                  <div>
                    <p className="font-mono text-xs font-semibold text-foreground">
                      {matchedArtifact.filename}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Language: {matchedArtifact.source_language ?? "Auto"} · Spec
                      v{matchedArtifact.spec_version ?? 1}
                    </p>
                  </div>
                  <Badge
                    variant="outline"
                    className={
                      matchedArtifact.guardrail_status === "safe"
                        ? "gap-1 rounded-md border-emerald-500/30 bg-emerald-500/10 font-mono text-primary"
                        : "gap-1 rounded-md border-[#c9252c]/30 bg-[#c9252c]/10 font-mono text-[#c9252c]"
                    }
                  >
                    {matchedArtifact.guardrail_status === "safe" ? (
                      <ShieldCheck className="size-3" />
                    ) : (
                      <ShieldAlert className="size-3" />
                    )}
                    {matchedArtifact.guardrail_status === "safe"
                      ? "Verified Safe"
                      : `Blocked (${injProb !== null ? `${(injProb * 100).toFixed(0)}% risk` : "Security"})`}
                  </Badge>
                </div>

                {/* Visual Grounding: PDF Canvas + BBox OR Voice Player + Dual Transcript OR Image */}
                {fileUrl && isPdf && (
                  <PdfEvidenceViewer
                    fileUrl={fileUrl}
                    filename={matchedArtifact.filename}
                    initialPage={activeCitation?.page ?? 1}
                    bbox={activeCitation?.bbox ?? null}
                    rawSnippet={activeCitation?.raw_snippet ?? null}
                    highlightTone={highlightTone}
                  />
                )}

                {fileUrl && isVoice && (
                  <div className="space-y-3.5 rounded-xl border border-primary/30 bg-secondary/40 p-4 shadow-2xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-mono text-xs font-semibold text-foreground">
                        <Volume2 className="size-4 text-primary" />
                        Original Factory Audio
                      </span>
                      <a
                        href={fileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                      >
                        Download Audio
                        <ExternalLink className="size-3" />
                      </a>
                    </div>
                    <div className="rounded-lg border border-border bg-card p-2">
                      <audio controls className="w-full" src={fileUrl} />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {matchedArtifact.raw_text && (
                        <div className="space-y-1.5 rounded-lg border border-slate-800 bg-[#0d141b] p-3.5 text-xs text-slate-200">
                          <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                            Original Regional Transcript (
                            {matchedArtifact.source_language ?? "saaras:v4"})
                          </p>
                          <p className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-slate-100">
                            {matchedArtifact.raw_text}
                          </p>
                        </div>
                      )}
                      {matchedArtifact.translated_text && (
                        <div className="space-y-1.5 rounded-lg border border-border bg-card p-3.5 text-xs shadow-2xs">
                          <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-primary">
                            English Translation (mayura:v1)
                          </p>
                          <p className="whitespace-pre-wrap leading-relaxed text-foreground">
                            {matchedArtifact.translated_text}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {fileUrl && isImage && !isPdf && (
                  <div className="space-y-2 rounded-xl border border-border p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-muted-foreground">
                        Uploaded Image Quote
                      </span>
                      <a
                        href={fileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                      >
                        Open Image
                        <ExternalLink className="size-3" />
                      </a>
                    </div>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={fileUrl}
                      alt={matchedArtifact.filename}
                      className="max-h-72 w-full rounded-lg border border-border object-contain"
                    />
                  </div>
                )}

                {!isVoice && matchedArtifact.raw_text && (
                  <div className="space-y-1.5 rounded-xl border border-slate-800 bg-[#0d141b] p-3.5 text-xs text-slate-200">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                      Original Transcript / Extracted Text
                    </p>
                    <p className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-100">
                      {matchedArtifact.raw_text}
                    </p>
                  </div>
                )}

                {!isVoice &&
                  matchedArtifact.translated_text &&
                  matchedArtifact.translated_text !== matchedArtifact.raw_text && (
                    <div className="space-y-1.5 rounded-xl border border-border bg-secondary/40 p-3.5 text-xs">
                      <p className="font-mono text-[10px] uppercase tracking-wider text-primary">
                        English Translation
                      </p>
                      <p className="whitespace-pre-wrap leading-relaxed text-foreground">
                        {matchedArtifact.translated_text}
                      </p>
                    </div>
                  )}
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                Click any cell or source link in the comparison table to inspect
                the Evidence Record, PDF bounding box, or voice recording.
              </p>
            )}
          </TabsContent>

          {/* 2. Project-Scoped Q&A */}
          <TabsContent
            value="assistant"
            className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5"
          >
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">
                Suggested Questions
              </p>
              <div className="flex flex-wrap gap-1.5">
                {STARTER_QUESTIONS.map((q) => (
                  <Button
                    key={q}
                    size="xs"
                    variant="outline"
                    className="border-border text-xs font-normal text-foreground/85"
                    disabled={asking}
                    onClick={() => void handleAsk(q)}
                  >
                    {q}
                  </Button>
                ))}
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleAsk(question);
              }}
              className="flex gap-2"
            >
              <Input
                value={question}
                className="border-border"
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask a question grounded in uploaded quotes..."
                disabled={asking}
              />
              <Button type="submit" disabled={asking || !question.trim()}>
                <Send className="size-4" />
                {asking ? "..." : "Ask"}
              </Button>
            </form>

            {ragError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                {ragError}
              </div>
            )}

            <div className="space-y-4">
              {history.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                  Answers are grounded strictly in verified quotes and voice
                  notes for this project.
                </p>
              ) : (
                history.map((item, idx) => (
                  <div
                    key={idx}
                    className="space-y-2.5 rounded-lg border border-border p-3.5"
                  >
                    <p className="text-xs font-semibold text-foreground">
                      {item.question}
                    </p>
                    <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground/85">
                      {item.response.answer}
                    </p>
                    {item.response.chunks.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 border-t border-border pt-2">
                        {item.response.chunks.map((c, cIdx) => {
                          const art = artifacts.find(
                            (a) => a.id === c.artifact_id
                          );
                          return (
                            <Button
                              key={`${c.artifact_id}-${cIdx}`}
                              size="xs"
                              variant="outline"
                              className="border-border text-[11px] font-normal text-muted-foreground"
                              onClick={() => {
                                if (art && onSelectArtifact) {
                                  onSelectArtifact(art);
                                  setMode("evidence");
                                }
                              }}
                            >
                              {c.document_name} ({c.location})
                            </Button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </TabsContent>

          {/* 3. Deduplicated Activity Log */}
          <TabsContent
            value="activity"
            className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-5"
          >
            {cleanEvents.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                No activity recorded yet.
              </p>
            ) : (
              [...cleanEvents].reverse().map((ev) => {
                const localizedText =
                  (typeof ev.payload?.translated_text === "string"
                    ? ev.payload.translated_text
                    : null) ??
                  (typeof ev.payload?.hindi_text === "string"
                    ? ev.payload.hindi_text
                    : null);
                const hasAudio =
                  ev.event_type === "clarification_approved_and_synthesized" &&
                  typeof ev.payload?.audio_storage_path === "string";
                return (
                  <div
                    key={ev.id}
                    className="space-y-1.5 rounded-lg border border-border p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Badge
                        variant="outline"
                        className="border-border bg-secondary/50 text-[11px] font-medium text-foreground/85"
                      >
                        {humanizeEventType(ev.event_type)}
                      </Badge>
                      <span className="text-[11px] text-muted-foreground">
                        {humanizeActor(ev.actor)}
                      </span>
                    </div>
                    <p className="text-sm leading-snug text-foreground">
                      {ev.summary}
                    </p>
                    {localizedText && (
                      <p className="rounded-md bg-secondary/50 p-2 text-xs text-foreground/85">
                        {localizedText}
                      </p>
                    )}
                    {hasAudio && (
                      <audio
                        controls
                        className="h-8 w-full"
                        src={getAuditAudioUrl(projectId, ev.id)}
                      />
                    )}
                    <p className="text-[11px] text-muted-foreground">
                      {new Date(ev.created_at).toLocaleString()}
                    </p>
                  </div>
                );
              })
            )}
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
