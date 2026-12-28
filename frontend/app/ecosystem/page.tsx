"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Building2,
  CalendarDays,
  ExternalLink,
  Globe,
  MapPin,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";

import { HowToUseDrawer, TopNavbar } from "@/components/how-to-use-drawer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ExpoCategory,
  TradeExpo,
  getTradeExpos,
  listProjects,
} from "@/lib/api";

type EcosystemSide = "importers" | "factories";
type ClusterFilter =
  | "all"
  | "apparel"
  | "engineering"
  | "handicrafts"
  | "apex";

interface ClusterEntry {
  id: string;
  name: string;
  region: string;
  focus: string;
  council: string;
  councilFull: string;
  url: string;
  filter: Exclude<ClusterFilter, "all">;
  highlight: string;
}

const INDIAN_CLUSTERS: ClusterEntry[] = [
  {
    id: "tiruppur",
    name: "Tiruppur Knitwear Cluster",
    region: "Tamil Nadu",
    focus: "Combed cotton jersey, oversized tees, babywear & knit exports",
    council: "AEPC",
    councilFull: "Apparel Export Promotion Council",
    url: "https://www.aepcindia.com",
    filter: "apparel",
    highlight: "Accounts for over half of India's knitwear exports.",
  },
  {
    id: "surat",
    name: "Surat Textile & Synthetics Hub",
    region: "Gujarat",
    focus: "Man-made fibres, polyester blends, technical fabrics & dyeing",
    council: "SRTEPC",
    councilFull: "Synthetic & Rayon Textiles Export Promotion Council",
    url: "https://www.srtepc.org",
    filter: "apparel",
    highlight: "Vertical weaving, digital printing & fabric finishing.",
  },
  {
    id: "ludhiana",
    name: "Ludhiana Hosiery & Auto Hub",
    region: "Punjab",
    focus: "Winterwear, fleece hoodies, hosiery & precision auto components",
    council: "AEPC / EEPC",
    councilFull: "Apparel & Engineering Export Councils",
    url: "https://www.aepcindia.com",
    filter: "apparel",
    highlight: "Dual cluster for heavyweight winter knits and machined parts.",
  },
  {
    id: "pune-bengaluru",
    name: "Pune & Bengaluru Industrial Belt",
    region: "Maharashtra / Karnataka",
    focus: "Corrugated packaging, precision CNC, tooling & electronics",
    council: "EEPC",
    councilFull: "Engineering Export Promotion Council of India",
    url: "https://www.eepcindia.org",
    filter: "engineering",
    highlight: "ISO-certified contract manufacturers & custom packaging mills.",
  },
  {
    id: "moradabad-jaipur",
    name: "Moradabad & Jaipur Craft Hubs",
    region: "Uttar Pradesh / Rajasthan",
    focus: "Metalware, home decor, block-printed textiles & handicrafts",
    council: "EPCH",
    councilFull: "Export Promotion Council for Handicrafts",
    url: "https://www.epch.in",
    filter: "handicrafts",
    highlight: "Direct artisan cooperatives & export-ready decor factories.",
  },
  {
    id: "fieo-apex",
    name: "Apex Indian Export Body",
    region: "Pan-India",
    focus: "Verified exporter directory, RCMC records & buyer-seller meets",
    council: "FIEO",
    councilFull: "Federation of Indian Export Organisations",
    url: "https://www.fieo.org",
    filter: "apex",
    highlight: "Official apex trade promotion body set up by Ministry of Commerce.",
  },
];

const EXPO_CATEGORIES: Array<{ key: ExpoCategory; label: string }> = [
  { key: "all", label: "All" },
  { key: "apparel", label: "Apparel" },
  { key: "packaging", label: "Packaging" },
  { key: "engineering", label: "Engineering" },
  { key: "handicrafts", label: "Handicrafts" },
];

const CLUSTER_FILTERS: Array<{ key: ClusterFilter; label: string }> = [
  { key: "all", label: "All Hubs" },
  { key: "apparel", label: "Apparel & Textiles" },
  { key: "engineering", label: "Packaging & Engineering" },
  { key: "handicrafts", label: "Handicrafts & Decor" },
  { key: "apex", label: "Apex Body" },
];

function formatRelativeTime(isoDate: string | null): string {
  if (!isoDate) return "Just now";
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return "Recently";
  const diffMin = Math.max(
    0,
    Math.floor((Date.now() - parsed.getTime()) / 60000)
  );
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function EcosystemHubContent() {
  const searchParams = useSearchParams();
  const initialSide: EcosystemSide =
    searchParams.get("side") === "factories" ? "factories" : "importers";

  const [side, setSide] = useState<EcosystemSide>(initialSide);
  const [clusterFilter, setClusterFilter] = useState<ClusterFilter>("all");
  const [expoCategory, setExpoCategory] = useState<ExpoCategory>("all");

  const [expos, setExpos] = useState<TradeExpo[]>([]);
  const [exposFetchedAt, setExposFetchedAt] = useState<string | null>(null);
  const [exposIsFallback, setExposIsFallback] = useState<boolean>(false);
  const [loadingExpos, setLoadingExpos] = useState<boolean>(false);
  const [expoError, setExpoError] = useState<string | null>(null);

  const [demoProjectId, setDemoProjectId] = useState<string | null>(null);
  const [howToOpen, setHowToOpen] = useState<boolean>(false);

  useEffect(() => {
    listProjects()
      .then((items) => {
        if (items[0]) setDemoProjectId(items[0].id);
      })
      .catch(() => {});
  }, []);

  const loadExpos = useCallback(
    async (category: ExpoCategory, forceRefresh = false) => {
      setLoadingExpos(true);
      setExpoError(null);
      try {
        const res = await getTradeExpos(category, forceRefresh);
        setExpos(res.expos);
        setExposFetchedAt(res.fetched_at);
        setExposIsFallback(res.is_fallback);
      } catch (err) {
        setExpoError(
          err instanceof Error ? err.message : "Could not load trade expos"
        );
      } finally {
        setLoadingExpos(false);
      }
    },
    []
  );

  useEffect(() => {
    let active = true;
    getTradeExpos(expoCategory, false)
      .then((res) => {
        if (!active) return;
        setExpos(res.expos);
        setExposFetchedAt(res.fetched_at);
        setExposIsFallback(res.is_fallback);
        setExpoError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setExpoError(
          err instanceof Error ? err.message : "Could not load trade expos"
        );
      })
      .finally(() => {
        if (active) setLoadingExpos(false);
      });
    return () => {
      active = false;
    };
  }, [expoCategory]);

  const filteredClusters =
    clusterFilter === "all"
      ? INDIAN_CLUSTERS
      : INDIAN_CLUSTERS.filter((c) => c.filter === clusterFilter);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <TopNavbar
        workspaceHref={demoProjectId ? `/projects/${demoProjectId}` : "/"}
        onOpenHowToUse={() => setHowToOpen(true)}
      />

      <main className="mx-auto max-w-6xl space-y-8 px-6 py-10">
        {/* Header + Crisp Pill Switcher */}
        <div className="flex flex-col justify-between gap-5 border-b border-border pb-6 sm:flex-row sm:items-end">
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-secondary/75 px-2.5 py-0.5 font-mono text-[11px] font-medium text-primary">
              <Globe className="size-3" />
              One-Stop Indian Sourcing Ecosystem
            </span>
            <h1 className="text-3xl font-bold tracking-tight text-foreground">
              Clusters, Export Councils &amp; Live Trade Expos
            </h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Built for both sides of the bridge—helping global importers locate
              authentic Indian manufacturing hubs and helping Indian MSMEs
              connect at B2B trade fairs.
            </p>
          </div>

          <div className="inline-flex shrink-0 rounded-xl border border-border bg-card p-1 shadow-2xs">
            <button
              type="button"
              onClick={() => setSide("importers")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                side === "importers"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Building2 className="size-3.5" />
              For Importers
            </button>
            <button
              type="button"
              onClick={() => setSide("factories")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                side === "factories"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <CalendarDays className="size-3.5" />
              For Indian Factories
            </button>
          </div>
        </div>

        {/* Section 1: For Importers — Clusters & Export Councils */}
        {side === "importers" ? (
          <section className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {CLUSTER_FILTERS.map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setClusterFilter(f.key)}
                    className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                      clusterFilter === f.key
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-card text-muted-foreground hover:bg-secondary hover:text-foreground"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <span className="font-mono text-[11px] text-muted-foreground">
                {filteredClusters.length} verified hub(s)
              </span>
            </div>

            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {filteredClusters.map((cluster) => (
                <div
                  key={cluster.id}
                  className="flex flex-col justify-between space-y-4 rounded-xl border border-border bg-card p-5 shadow-2xs transition-colors hover:border-primary/40"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <Badge
                        variant="outline"
                        className="rounded-md border-border bg-secondary/70 font-mono text-[11px] font-semibold text-primary"
                      >
                        {cluster.council}
                      </Badge>
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
                        <MapPin className="size-3" />
                        {cluster.region}
                      </span>
                    </div>

                    <div>
                      <h2 className="text-base font-bold text-foreground">
                        {cluster.name}
                      </h2>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        {cluster.focus}
                      </p>
                    </div>

                    <p className="rounded-lg border border-border bg-background/70 px-3 py-2 text-[11px] text-foreground/90">
                      {cluster.highlight}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-border pt-3 text-xs">
                    <span className="truncate text-[11px] text-muted-foreground">
                      {cluster.councilFull}
                    </span>
                    <a
                      href={cluster.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] font-semibold text-primary hover:underline"
                    >
                      Council Site
                      <ExternalLink className="size-3" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : (
          /* Section 2: For Indian Factories & Buyers — Daily Cached Trade Expos */
          <section className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {EXPO_CATEGORIES.map((cat) => (
                  <button
                    key={cat.key}
                    type="button"
                    onClick={() => setExpoCategory(cat.key)}
                    className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                      expoCategory === cat.key
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-card text-muted-foreground hover:bg-secondary hover:text-foreground"
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {exposFetchedAt && (
                  <Badge
                    variant="outline"
                    className="rounded-md border-border bg-card font-mono text-[11px] text-muted-foreground"
                  >
                    Updated {formatRelativeTime(exposFetchedAt)}
                    {exposIsFallback ? " · Curated Directory" : ""}
                  </Badge>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loadingExpos}
                  onClick={() => void loadExpos(expoCategory, true)}
                  className="rounded-xl border-border bg-card text-xs"
                >
                  <RefreshCw
                    className={`size-3.5 ${loadingExpos ? "animate-spin" : ""}`}
                  />
                  Refresh
                </Button>
              </div>
            </div>

            {expoError && (
              <div className="rounded-xl border border-[#c9252c]/30 bg-[#c9252c]/10 p-4 text-xs text-[#c9252c]">
                {expoError}
              </div>
            )}

            {loadingExpos && expos.length === 0 ? (
              <div className="grid gap-4 md:grid-cols-2">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="h-44 animate-pulse rounded-xl border border-border bg-card p-5"
                  />
                ))}
              </div>
            ) : expos.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center text-xs text-muted-foreground">
                No trade expos found for this category. Click Refresh to check
                again.
              </div>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {expos.map((expo) => (
                  <div
                    key={expo.id}
                    className="flex flex-col justify-between space-y-4 rounded-xl border border-border bg-card p-5 shadow-2xs transition-colors hover:border-primary/40"
                  >
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Badge
                          variant="outline"
                          className="rounded-md border-[#d97706]/35 bg-[#d97706]/10 font-mono text-[11px] font-medium text-amber-800 dark:text-amber-300"
                        >
                          <CalendarDays className="mr-1 size-3" />
                          {expo.dates_text}
                        </Badge>
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
                          <MapPin className="size-3" />
                          {expo.city}
                        </span>
                      </div>

                      <div>
                        <h2 className="text-base font-bold text-foreground">
                          {expo.name}
                        </h2>
                        <p className="mt-0.5 text-[11px] font-medium text-primary">
                          {expo.organizer}
                        </p>
                      </div>

                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {expo.summary}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
                      <span className="inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
                        <ShieldCheck className="size-3 text-primary" />
                        {expo.is_fallback ? "Official Directory" : "Daily Live Search"}
                      </span>
                      <a
                        href={expo.source_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-primary hover:underline"
                      >
                        Official Site ↗
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </main>

      <HowToUseDrawer
        open={howToOpen}
        onClose={() => setHowToOpen(false)}
        demoProjectId={demoProjectId}
      />
    </div>
  );
}

export default function EcosystemPage() {
  return (
    <Suspense
      fallback={
        <main className="mx-auto flex min-h-screen max-w-6xl items-center justify-center px-6">
          <p className="font-mono text-sm text-muted-foreground">
            Loading Clusters &amp; Expos…
          </p>
        </main>
      }
    >
      <EcosystemHubContent />
    </Suspense>
  );
}
