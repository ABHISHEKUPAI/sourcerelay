"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeftRight,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Cpu,
  Layers,
  X,
} from "lucide-react";

import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export type WorkspaceTabKey = "spec" | "suppliers" | "matrix" | "decision";

interface HowToUseDrawerProps {
  open: boolean;
  onClose: () => void;
  demoProjectId?: string | null;
  onJumpToStep?: (tab: WorkspaceTabKey) => void;
}

const WALKTHROUGH_STEPS: Array<{
  num: string;
  tab: WorkspaceTabKey;
  title: string;
  line: string;
}> = [
  {
    num: "01",
    tab: "spec",
    title: "Describe Your Product",
    line: "Paste plain text, a PDF, or a voice note to create a clear, versioned product spec.",
  },
  {
    num: "02",
    tab: "suppliers",
    title: "Discover & Upload",
    line: "Find Indian manufacturers, inspect trade credentials, and upload quotes or regional voice notes.",
  },
  {
    num: "03",
    tab: "matrix",
    title: "Review & Compare",
    line: "Compare unit prices, MOQs, technical terms, and certificates side by side with proof links.",
  },
  {
    num: "04",
    tab: "decision",
    title: "Speak & Decide",
    line: "Approve an English follow-up message and send natural spoken Hindi audio to the factory.",
  },
];

const SARVAM_MODELS: Array<{
  id: string;
  chip: string;
  role: string;
  where: string;
}> = [
  {
    id: "Saaras",
    chip: "Saaras",
    role: "Speech-to-Text",
    where: "Transcribes codemix Hindi and Tamil factory voice notes with exact timestamps.",
  },
  {
    id: "Mayura",
    chip: "Mayura",
    role: "Translation",
    where: "Bridges factory replies into English and translates approved buyer messages into Hindi.",
  },
  {
    id: "Bulbul",
    chip: "Bulbul",
    role: "Voice Synthesis",
    where: "Generates warm, natural spoken Hindi audio replies for factory owners.",
  },
  {
    id: "Document AI",
    chip: "Document AI",
    role: "Vision Extraction",
    where: "Extracts structured commercial terms and certificate details directly from PDFs & images.",
  },
  {
    id: "Sarvam 105B",
    chip: "Sarvam 105B",
    role: "Reasoning & Q&A",
    where: "Structures product specs, summarizes quote gaps, and answers cited project questions.",
  },
  {
    id: "Sarvam Prism",
    chip: "Sarvam Prism",
    role: "Document Safety",
    where: "Screens untrusted uploads for hidden instruction overrides before downstream analysis.",
  },
  {
    id: "Token Factory / Embeddings",
    chip: "Token Factory / Embeddings",
    role: "Grounded Search",
    where: "Indexes verified project documents for instant, source-cited Q&A.",
  },
];

export function HowToUseDrawer({
  open,
  onClose,
  demoProjectId,
  onJumpToStep,
}: HowToUseDrawerProps) {
  const router = useRouter();
  const [selectedModel, setSelectedModel] = useState<string>(
    SARVAM_MODELS[0].id
  );

  if (!open) return null;

  const activeModel =
    SARVAM_MODELS.find((m) => m.id === selectedModel) ?? SARVAM_MODELS[0];

  const handleJump = (tab: WorkspaceTabKey) => {
    if (onJumpToStep) {
      onJumpToStep(tab);
      onClose();
      return;
    }
    if (demoProjectId) {
      onClose();
      router.push(`/projects/${demoProjectId}?tab=${tab}`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#0e2e30]/35 backdrop-blur-[2px]">
      <div className="flex h-full w-full max-w-lg flex-col border-l border-border bg-card shadow-2xl">
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <div className="space-y-0.5">
            <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight text-foreground">
              <BookOpen className="size-4 text-primary" />
              How to Use SourceRelay
            </h2>
            <p className="text-xs text-muted-foreground">
              Bring suppliers from IndiaMART, Alibaba, Global Sources, expo
              business cards, or WhatsApp chats—verify quotes and align
              factories in any language.
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Close guide"
          >
            <X className="size-4" />
          </Button>
        </div>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {/* Two-Way Bridge Strip */}
          <section className="rounded-xl border border-border bg-secondary/55 p-3.5">
            <p className="font-mono text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              Two-Way Language Bridge
            </p>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-foreground">
              <span className="rounded-md border border-border bg-card px-2.5 py-1">
                Buyer (English)
              </span>
              <span className="inline-flex items-center gap-1 font-mono text-[11px] text-primary">
                <ArrowLeftRight className="size-3.5" />
                Live Relay
              </span>
              <span className="rounded-md border border-border bg-card px-2.5 py-1">
                Factory (Hindi / Tamil / Gujarati)
              </span>
            </div>
          </section>

          {/* 4-Step Visual Walkthrough */}
          <section className="space-y-3">
            <p className="font-mono text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              4-Step Sourcing Walkthrough
            </p>
            <div className="space-y-2.5">
              {WALKTHROUGH_STEPS.map((step) => (
                <div
                  key={step.num}
                  className="flex items-start justify-between gap-3 rounded-xl border border-border bg-background/60 p-3.5 transition-colors hover:border-primary/40"
                >
                  <div className="flex gap-3">
                    <span className="mt-0.5 inline-flex h-6 w-7 shrink-0 items-center justify-center rounded-md bg-secondary font-mono text-[11px] font-semibold text-primary">
                      {step.num}
                    </span>
                    <div className="space-y-0.5">
                      <p className="text-sm font-semibold text-foreground">
                        {step.title}
                      </p>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {step.line}
                      </p>
                    </div>
                  </div>
                  {(onJumpToStep || demoProjectId) && (
                    <button
                      type="button"
                      onClick={() => handleJump(step.tab)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-primary hover:text-primary"
                    >
                      Jump to Step
                      <ArrowRight className="size-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Powered by Sarvam AI: Compact 7-model chip strip */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 font-mono text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                <Cpu className="size-3.5 text-primary" />
                Powered by Sarvam AI
              </p>
              <span className="font-mono text-[11px] text-primary">
                7 Models
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {SARVAM_MODELS.map((m) => {
                const isSelected = m.id === activeModel.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedModel(m.id)}
                    className={`rounded-md border px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                      isSelected
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-foreground"
                    }`}
                  >
                    {m.chip}
                  </button>
                );
              })}
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#0d141b] p-3.5 text-xs text-slate-100">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-emerald-400">
                  {activeModel.id}
                </span>
                <Badge
                  variant="outline"
                  className="border-emerald-700/60 bg-emerald-950/60 font-mono text-[10px] text-emerald-300"
                >
                  {activeModel.role}
                </Badge>
              </div>
              <p className="mt-1.5 leading-relaxed text-slate-300">
                {activeModel.where}
              </p>
            </div>
          </section>

          <section className="rounded-xl border border-border bg-secondary/45 p-3.5 text-xs text-foreground/90">
            <p className="flex items-start gap-2 leading-relaxed">
              <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-primary" />
              <span>
                Need clusters, export councils, or upcoming trade fairs? Visit{" "}
                <Link
                  href="/ecosystem"
                  onClick={onClose}
                  className="font-semibold text-primary underline-offset-4 hover:underline"
                >
                  Clusters &amp; Expos →
                </Link>
              </span>
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}

interface TopNavbarProps {
  workspaceHref?: string;
  onOpenHowToUse: () => void;
}

export function TopNavbar({
  workspaceHref = "/",
  onOpenHowToUse,
}: TopNavbarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-border bg-card/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-3">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-base font-bold tracking-tight text-foreground"
        >
          <span className="inline-flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Layers className="size-4" />
          </span>
          <span>SourceRelay</span>
        </Link>

        <nav className="flex items-center gap-1.5 sm:gap-3">
          <Link
            href={workspaceHref}
            className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            Workspace
          </Link>
          <Link
            href="/ecosystem"
            className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            Clusters &amp; Expos
          </Link>
          <button
            type="button"
            onClick={onOpenHowToUse}
            className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            How to Use
          </button>
          <ThemeToggle />
        </nav>
      </div>
    </header>
  );
}
