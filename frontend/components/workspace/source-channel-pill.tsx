"use client";

import { ExternalLink } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Supplier } from "@/lib/api";

function resolveChannelAndUrl(supplier: Supplier): {
  label: string;
  url: string | null;
  isDemo: boolean;
} {
  const meta = supplier.profile_metadata ?? {};
  const isDemo = supplier.project_id == null || meta.is_demo_data === true;
  const rawChannel =
    supplier.discovery_channel ??
    (typeof meta.discovery_channel === "string"
      ? meta.discovery_channel
      : null);
  const rawUrl =
    supplier.source_url ??
    (typeof meta.source_url === "string" ? meta.source_url : null);

  let label = rawChannel;
  if (!label) {
    if (isDemo) {
      label = "Demo Preset";
    } else if (supplier.source_type === "live_web_discovery") {
      label = "Live Discovery";
    } else {
      label = "WhatsApp / Direct";
    }
  }

  const displayLabel =
    label === "Demo Preset"
      ? "Demo Preset"
      : label === "WhatsApp / Direct"
        ? "via WhatsApp"
        : `via ${label}`;

  const clickableUrl =
    rawUrl && /^https?:\/\//i.test(rawUrl) ? rawUrl : null;

  return { label: displayLabel, url: clickableUrl, isDemo };
}

export function SourceChannelPill({ supplier }: { supplier: Supplier }) {
  const { label, url, isDemo } = resolveChannelAndUrl(supplier);

  const badgeClass = isDemo
    ? "border-border bg-secondary text-[10px] font-medium text-muted-foreground"
    : "border-border bg-card text-[10px] font-medium text-foreground/80 hover:border-primary/40";

  if (url) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        className="inline-flex"
      >
        <Badge variant="outline" className={`gap-1 ${badgeClass}`}>
          <span>{label}</span>
          <ExternalLink className="size-2.5" />
        </Badge>
      </a>
    );
  }

  return (
    <Badge variant="outline" className={badgeClass}>
      {label}
    </Badge>
  );
}
