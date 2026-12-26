"use client";

import { Sparkles } from "lucide-react";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const ACTIVE_MODELS = [
  "Saaras v4 (Speech-to-Text)",
  "Mayura v1 (Translation)",
  "Bulbul v4-flash (Hindi Voice)",
  "Sarvam Vision v1 (Document AI)",
  "Sarvam 105B (Reasoning & Q&A)",
  "EmbeddingGemma 2 (Search)",
  "Sarvam Prism (Security Guardrail)",
];

export function SarvamNavbarBadge() {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span className="inline-flex cursor-default items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 shadow-2xs" />
        }
      >
        <Sparkles className="size-3 text-zinc-700" />
        Powered by Sarvam AI
      </TooltipTrigger>
      <TooltipContent side="bottom" align="end" className="max-w-xs p-3">
        <p className="mb-1.5 font-medium text-white">7 Active Sarvam Models</p>
        <ul className="space-y-0.5 text-[11px] text-zinc-200">
          {ACTIVE_MODELS.map((m) => (
            <li key={m}>• {m}</li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}
