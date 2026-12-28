"use client";

import { Sparkles } from "lucide-react";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const ACTIVE_MODELS = [
  "saaras:v4 — Speech-to-Text",
  "mayura:v1 — Translation",
  "bulbul:v4-flash — Hindi Voice",
  "sarvam-vision-v1 — Document AI",
  "sarvam-105b — Reasoning & Q&A",
  "embeddinggemma-2 — Retrieval",
  "sarvam-prism — Guardrail",
];

export function SarvamNavbarBadge() {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span className="inline-flex cursor-default items-center gap-1.5 rounded-md border border-border bg-secondary/70 px-2.5 py-1 font-mono text-[11px] font-medium text-foreground shadow-2xs" />
        }
      >
        <Sparkles className="size-3 text-primary" />
        7 Sarvam Models
      </TooltipTrigger>
      <TooltipContent
        side="bottom"
        align="end"
        className="max-w-xs border border-slate-800 bg-[#0d141b] p-3 text-slate-100"
      >
        <p className="mb-1.5 font-mono text-[11px] font-semibold text-emerald-400">
          Active Sarvam AI Stack
        </p>
        <ul className="space-y-0.5 font-mono text-[11px] text-slate-300">
          {ACTIVE_MODELS.map((m) => (
            <li key={m}>• {m}</li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}
