"use client";

import { useState } from "react";
import {
  CheckCircle2,
  ClipboardList,
  Languages,
  Send,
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
  AuditEvent,
  ClarificationApproveResponse,
  ClarificationDraftResponse,
  Supplier,
  SupplierComparisonReport,
  approveClarification,
  draftClarification,
  getAuditAudioUrl,
} from "@/lib/api";

interface DecisionClarificationTabProps {
  projectId: string;
  suppliers: Supplier[];
  reports: SupplierComparisonReport[];
  auditEvents: AuditEvent[];
  onUpdated: () => Promise<void>;
}

export function DecisionClarificationTab({
  projectId,
  suppliers,
  reports,
  auditEvents,
  onUpdated,
}: DecisionClarificationTabProps) {
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(
    reports[0]?.supplier_id ?? suppliers[0]?.id ?? ""
  );
  const [draftState, setDraftState] =
    useState<ClarificationDraftResponse | null>(null);
  const [editedEnglish, setEditedEnglish] = useState<string>("");
  const [speaker, setSpeaker] = useState<string>("shubh_hi_customer");
  const [approvalResult, setApprovalResult] =
    useState<ClarificationApproveResponse | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [approving, setApproving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeSupplierId =
    selectedSupplierId || reports[0]?.supplier_id || suppliers[0]?.id || "";

  const handleDraft = async () => {
    if (!activeSupplierId) return;
    setDrafting(true);
    setErrorMsg(null);
    setApprovalResult(null);
    try {
      const res = await draftClarification(projectId, activeSupplierId);
      setDraftState(res);
      setEditedEnglish(res.draft_english);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to draft clarification");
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
      });
      setApprovalResult(res);
      setDraftState(null);
      await onUpdated();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to submit HITL decision"
      );
    } finally {
      setApproving(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Left: LangGraph HITL Clarification & Hindi Voice Synthesis */}
      <div className="space-y-4 lg:col-span-7">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Languages className="size-4 text-primary" />
              Human-in-the-Loop Clarification &amp; Hindi Voice Reply
            </CardTitle>
            <CardDescription>
              LangGraph pauses at an explicit buyer approval gate before{" "}
              <code className="font-mono text-xs">mayura:v1</code> translates to
              Hindi and <code className="font-mono text-xs">bulbul:v4-flash</code>{" "}
              synthesizes spoken audio.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="clarify-supplier">Supplier to Clarify</Label>
                <select
                  id="clarify-supplier"
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs"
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
                <Label htmlFor="clarify-speaker">Bulbul Voice</Label>
                <select
                  id="clarify-speaker"
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs"
                  value={speaker}
                  onChange={(e) => setSpeaker(e.target.value)}
                >
                  <option value="shubh_hi_customer">Shubh (Hindi)</option>
                  <option value="ritu_hi_conversation">Ritu (Hindi)</option>
                  <option value="aditya_hi_conversational">Aditya (Hindi)</option>
                </select>
              </div>
            </div>

            <Button
              onClick={() => void handleDraft()}
              disabled={drafting || !activeSupplierId}
            >
              <Send className="size-4" />
              {drafting
                ? "Running LangGraph -> Sarvam 105B..."
                : "Draft Clarification (HITL Pause)"}
            </Button>

            {errorMsg && (
              <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                {errorMsg}
              </div>
            )}

            {draftState && (
              <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50/50 p-4">
                <div className="flex items-center justify-between gap-2">
                  <Badge variant="secondary" className="bg-amber-200 text-amber-950">
                    LangGraph Paused · Awaiting Buyer Approval
                  </Badge>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {draftState.thread_id}
                  </span>
                </div>

                <div className="rounded bg-background p-2.5 text-xs text-muted-foreground">
                  <strong>Deterministic Deviation Summary:</strong>{" "}
                  {draftState.explanation_summary}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="edited-english">
                    Review &amp; Edit English Message Before Hindi Translation
                  </Label>
                  <Textarea
                    id="edited-english"
                    rows={5}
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
                      ? "Translating & Synthesizing Hindi Audio..."
                      : "Approve & Generate Hindi Voice Clarification"}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => void handleDecision(false)}
                    disabled={approving}
                  >
                    <XCircle className="size-4" />
                    Reject Draft
                  </Button>
                </div>
              </div>
            )}

            {approvalResult && (
              <div className="space-y-3 rounded-lg border border-emerald-300 bg-emerald-50/60 p-4">
                <div className="flex items-center gap-2">
                  <Badge variant="default">
                    {approvalResult.approved
                      ? "Buyer Approved & Synthesized"
                      : "Draft Rejected"}
                  </Badge>
                </div>
                {approvalResult.hindi_text && (
                  <div className="space-y-1 rounded bg-background p-3 text-sm">
                    <p className="text-xs font-medium text-muted-foreground">
                      Hindi Translation (Mayura v1)
                    </p>
                    <p>{approvalResult.hindi_text}</p>
                  </div>
                )}
                {approvalResult.audio_base64 && approvalResult.audio_mime_type && (
                  <div className="space-y-1.5 rounded bg-background p-3">
                    <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <Volume2 className="size-3.5 text-primary" />
                      Spoken Hindi Reply (Bulbul v4-flash)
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

      {/* Right: Immutable Audit Log */}
      <Card className="lg:col-span-5">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ClipboardList className="size-4 text-primary" />
            Immutable Audit Trace ({auditEvents.length})
          </CardTitle>
          <CardDescription>
            Append-only log of spec versions, Sarvam AI extractions, Prism
            quarantines, deterministic checks, and HITL approvals.
          </CardDescription>
        </CardHeader>
        <CardContent className="max-h-[540px] space-y-2.5 overflow-y-auto">
          {[...auditEvents].reverse().map((ev) => {
            const hindiText =
              typeof ev.payload?.hindi_text === "string"
                ? ev.payload.hindi_text
                : null;
            const hasAudio =
              ev.event_type === "clarification_approved_and_synthesized" &&
              typeof ev.payload?.audio_storage_path === "string";
            return (
              <div key={ev.id} className="space-y-1.5 rounded-lg border p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {ev.event_type}
                  </Badge>
                  <span className="text-[11px] text-muted-foreground">
                    {ev.actor}
                  </span>
                </div>
                <p className="text-sm leading-snug">{ev.summary}</p>
                {hindiText && (
                  <p className="rounded bg-muted/40 p-2 text-xs">
                    {hindiText}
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
          })}
        </CardContent>
      </Card>
    </div>
  );
}
