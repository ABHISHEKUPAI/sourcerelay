"use client";

import { useState } from "react";
import {
  Bot,
  ExternalLink,
  FileSearch,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Artifact,
  EvidenceReference,
  RagAskResponse,
  askProjectAssistant,
  getArtifactFileUrl,
} from "@/lib/api";

interface EvidenceAssistantDrawerProps {
  open: boolean;
  onClose: () => void;
  projectId: string;
  artifacts: Artifact[];
  selectedCitation: EvidenceReference | null;
  selectedArtifact: Artifact | null;
  initialMode?: "evidence" | "assistant";
  onSelectArtifact?: (artifact: Artifact) => void;
}

const STARTER_QUESTIONS = [
  "Did any supplier confirm custom neck labels included?",
  "Compare unit price, GSM, cotton %, and MOQ across all quotes.",
  "Which supplier documents were flagged or quarantined?",
];

export function EvidenceAssistantDrawer({
  open,
  onClose,
  projectId,
  artifacts,
  selectedCitation,
  selectedArtifact,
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

  const matchedArtifact =
    selectedArtifact ??
    (selectedCitation
      ? artifacts.find((a) => a.filename === selectedCitation.document_name) ??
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

  const guardrailDetails = matchedArtifact?.guardrail_details ?? {};
  const injProb =
    typeof guardrailDetails.prompt_injection_probability === "number"
      ? guardrailDetails.prompt_injection_probability
      : null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-xl flex-col border-l bg-background shadow-2xl">
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b px-5 py-4">
          <div className="space-y-0.5">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Sparkles className="size-4 text-primary" />
              Evidence &amp; Project RAG Assistant
            </h2>
            <p className="text-xs text-muted-foreground">
              Click citations to inspect raw PDF/audio evidence, or ask{" "}
              <code className="font-mono">embeddinggemma-2 + sarvam-105b</code>.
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
          <div className="border-b px-5 py-2">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="evidence" className="gap-1.5">
                <FileSearch className="size-3.5" />
                Source Evidence
              </TabsTrigger>
              <TabsTrigger value="assistant" className="gap-1.5">
                <Bot className="size-3.5" />
                Project Q&amp;A
              </TabsTrigger>
            </TabsList>
          </div>

          {/* Evidence Inspector Tab */}
          <TabsContent
            value="evidence"
            className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5"
          >
            {selectedCitation && (
              <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <Badge variant="default" className="font-mono">
                    {selectedCitation.document_name}
                    {selectedCitation.page ? ` · p.${selectedCitation.page}` : ""}
                    {selectedCitation.audio_timestamp
                      ? ` · ${selectedCitation.audio_timestamp}`
                      : ""}
                  </Badge>
                  <span className="text-muted-foreground">
                    Confidence: {(selectedCitation.confidence * 100).toFixed(1)}%
                  </span>
                </div>
                <p className="text-sm font-medium">
                  &quot;{selectedCitation.raw_snippet}&quot;
                </p>
                {selectedCitation.bbox && (
                  <p className="font-mono text-[11px] text-muted-foreground">
                    BBox [x1,y1,x2,y2]: [
                    {selectedCitation.bbox.map((n) => n.toFixed(3)).join(", ")}]
                  </p>
                )}
              </div>
            )}

            {matchedArtifact ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
                  <div>
                    <p className="text-sm font-medium">
                      {matchedArtifact.filename}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {matchedArtifact.artifact_type} · Source lang:{" "}
                      {matchedArtifact.source_language ?? "auto"}
                    </p>
                  </div>
                  <Badge
                    variant={
                      matchedArtifact.guardrail_status === "safe"
                        ? "default"
                        : "destructive"
                    }
                    className="gap-1"
                  >
                    {matchedArtifact.guardrail_status === "safe" ? (
                      <ShieldCheck className="size-3" />
                    ) : (
                      <ShieldAlert className="size-3" />
                    )}
                    {matchedArtifact.guardrail_status}
                    {injProb !== null ? ` (inj=${(injProb * 100).toFixed(1)}%)` : ""}
                  </Badge>
                </div>

                {/* Inline Media Preview (Audio / Image / PDF) */}
                {fileUrl && (
                  <div className="space-y-2 rounded-lg border p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-muted-foreground">
                        Original Source Artifact
                      </span>
                      <a
                        href={fileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                      >
                        Open Raw File
                        <ExternalLink className="size-3" />
                      </a>
                    </div>
                    {matchedArtifact.artifact_type.includes("voice") ? (
                      <div className="flex items-center gap-2">
                        <Volume2 className="size-4 text-primary" />
                        <audio controls className="w-full" src={fileUrl} />
                      </div>
                    ) : matchedArtifact.artifact_type.includes("image") ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={fileUrl}
                        alt={matchedArtifact.filename}
                        className="max-h-72 w-full rounded border object-contain"
                      />
                    ) : matchedArtifact.filename.toLowerCase().endsWith(".pdf") ? (
                      <iframe
                        src={fileUrl}
                        title={matchedArtifact.filename}
                        className="h-72 w-full rounded border"
                      />
                    ) : null}
                  </div>
                )}

                {matchedArtifact.raw_text && (
                  <div className="space-y-1 rounded-lg border bg-muted/30 p-3 text-xs">
                    <p className="font-medium text-muted-foreground">
                      Original Transcript / Parsed Text
                    </p>
                    <p className="whitespace-pre-wrap leading-relaxed">
                      {matchedArtifact.raw_text}
                    </p>
                  </div>
                )}

                {matchedArtifact.translated_text &&
                  matchedArtifact.translated_text !== matchedArtifact.raw_text && (
                    <div className="space-y-1 rounded-lg border bg-muted/10 p-3 text-xs">
                      <p className="font-medium text-muted-foreground">
                        English Translation (Mayura v1)
                      </p>
                      <p className="whitespace-pre-wrap leading-relaxed">
                        {matchedArtifact.translated_text}
                      </p>
                    </div>
                  )}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                No source artifact selected yet. Click any citation pill in the
                Mismatch Matrix or Suppliers tab to inspect raw evidence.
              </p>
            )}
          </TabsContent>

          {/* Project-Scoped RAG Assistant Tab */}
          <TabsContent
            value="assistant"
            className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5"
          >
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">
                Suggested Project Questions
              </p>
              <div className="flex flex-wrap gap-1.5">
                {STARTER_QUESTIONS.map((q) => (
                  <Button
                    key={q}
                    size="xs"
                    variant="outline"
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
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask anything grounded in this project's quotes & voice notes..."
                disabled={asking}
              />
              <Button type="submit" disabled={asking || !question.trim()}>
                <Send className="size-4" />
                {asking ? "..." : "Ask"}
              </Button>
            </form>

            {ragError && (
              <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
                {ragError}
              </div>
            )}

            <div className="space-y-4">
              {history.length === 0 ? (
                <p className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
                  Answers are retrieved strictly from this project&apos;s
                  Prism-verified artifacts using{" "}
                  <code className="font-mono">embeddinggemma-2</code> and
                  synthesized with citations by{" "}
                  <code className="font-mono">sarvam-105b</code>.
                </p>
              ) : (
                history.map((item, idx) => (
                  <div key={idx} className="space-y-2.5 rounded-lg border p-3.5">
                    <p className="text-xs font-semibold text-primary">
                      Q: {item.question}
                    </p>
                    <p className="whitespace-pre-wrap text-sm leading-relaxed">
                      {item.response.answer}
                    </p>
                    {item.response.chunks.length > 0 && (
                      <div className="space-y-1.5 border-t pt-2">
                        <p className="text-[11px] font-medium text-muted-foreground">
                          Retrieved Evidence Chunks (embeddinggemma-2)
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {item.response.chunks.map((c, cIdx) => {
                            const art = artifacts.find(
                              (a) => a.id === c.artifact_id
                            );
                            return (
                              <Button
                                key={`${c.artifact_id}-${cIdx}`}
                                size="xs"
                                variant="outline"
                                className="font-mono text-[11px]"
                                onClick={() => {
                                  if (art && onSelectArtifact) {
                                    onSelectArtifact(art);
                                    setMode("evidence");
                                  }
                                }}
                              >
                                {c.document_name} ({c.location} · sim{" "}
                                {c.similarity.toFixed(2)})
                              </Button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
