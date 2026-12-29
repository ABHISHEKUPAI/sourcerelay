"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeftRight,
  ArrowRight,
  Building2,
  CalendarDays,
  CheckCircle2,
  Compass,
  FileCheck2,
  MapPin,
  Plus,
  Sparkles,
  Volume2,
} from "lucide-react";

import { HowToUseDrawer, TopNavbar } from "@/components/how-to-use-drawer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Project, createProject, getHealth, listProjects } from "@/lib/api";

const DEMO_SCENARIO_TEXT =
  "Looking to source 1,000 customised oversized cotton T-shirts, 220 GSM, 100% combed cotton, custom neck labels included, delivered to London from Tiruppur.";

const PACKAGING_SCENARIO_TEXT =
  "Looking to source 5,000 custom corrugated mailer boxes, 3-ply E-flute kraft board, minimum 32 ECT strength, Pantone 286C exterior print, aqueous moisture coating included, delivered DDP Pune.";

type BridgePreviewStep = "brief_discover" | "language_bridge" | "verify_decide";

export default function OverviewPage() {
  const router = useRouter();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loadingProjects, setLoadingProjects] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connected, setConnected] = useState<boolean | null>(null);

  const [howToOpen, setHowToOpen] = useState<boolean>(false);
  const [activeBridge, setActiveBridge] =
    useState<BridgePreviewStep>("brief_discover");

  const [dialogOpen, setDialogOpen] = useState<boolean>(false);
  const [title, setTitle] = useState("");
  const [buyerCompany, setBuyerCompany] = useState("Thames Streetwear Ltd.");
  const [destinationCity, setDestinationCity] = useState("London");
  const [destinationCountry, setDestinationCountry] = useState("United Kingdom");
  const [rawIntakeText, setRawIntakeText] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    getHealth()
      .then((h) => {
        if (active) setConnected(h.status === "ok");
      })
      .catch(() => {
        if (active) setConnected(false);
      });

    listProjects()
      .then((items) => {
        if (!active) return;
        setProjects(items);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLoadError(
          err instanceof Error ? err.message : "Unable to load projects"
        );
      })
      .finally(() => {
        if (active) setLoadingProjects(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const handleFillDemo = () => {
    setTitle("1,000 Custom Oversized 220 GSM Cotton Tees — London");
    setBuyerCompany("Thames Streetwear Ltd.");
    setDestinationCity("London");
    setDestinationCountry("United Kingdom");
    setRawIntakeText(DEMO_SCENARIO_TEXT);
  };

  const handleFillOtherCategory = () => {
    setTitle("5,000 Custom Corrugated Mailer Boxes — Pune");
    setBuyerCompany("Sahyadri D2C Foods");
    setDestinationCity("Pune");
    setDestinationCountry("India");
    setRawIntakeText(PACKAGING_SCENARIO_TEXT);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setCreating(true);
    setCreateError(null);
    try {
      const created = await createProject({
        title: title.trim(),
        buyer_company: buyerCompany.trim() || undefined,
        destination_city: destinationCity.trim() || "London",
        destination_country: destinationCountry.trim() || "United Kingdom",
        raw_intake_text: rawIntakeText.trim() || undefined,
        intake_modality: "text",
      });
      setDialogOpen(false);
      router.push(`/projects/${created.id}`);
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : "Failed to create project"
      );
      setCreating(false);
    }
  };

  const demoProject = projects[0];
  const workspaceHref = demoProject ? `/projects/${demoProject.id}` : "#projects";

  return (
    <div className="min-h-screen bg-background text-foreground">
      <TopNavbar
        workspaceHref={workspaceHref}
        onOpenHowToUse={() => setHowToOpen(true)}
      />

      <main className="mx-auto max-w-6xl px-6">
        {/* Single-Viewport Hero + Whole-Bridge Interactive Preview */}
        <section className="grid min-h-[calc(100vh-4.5rem)] items-center gap-10 py-10 lg:grid-cols-12 lg:py-12">
          {/* Left Column: Editorial Hero */}
          <div className="space-y-5 lg:col-span-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-border bg-secondary/80 px-3.5 py-1 font-mono text-xs font-medium text-primary">
              <Sparkles className="size-3.5" />
              <span>
                AI Co-Pilot for India-to-Global Sourcing · Powered by 7 Sarvam AI Models
              </span>
            </div>

            <h1 className="text-4xl font-bold leading-[1.08] tracking-tight text-foreground sm:text-[2.75rem]">
              Source directly from Indian factories—every spec verified, every
              language understood.
            </h1>

            <p className="max-w-xl text-[15px] leading-relaxed text-muted-foreground">
              IndiaMART, Alibaba, and trade expos help you find Indian
              manufacturers. SourceRelay is the verification workbench you use
              next—turning messy PDFs, regional voice notes, and quotes into
              transparent, cost-saving export decisions without middlemen or
              factory onboarding.
            </p>

            <p className="font-mono text-xs font-medium tracking-tight text-primary">
              Every requirement checked · Every supplier claim traced to
              evidence · Every language understood
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              {demoProject ? (
                <Link href={`/projects/${demoProject.id}`}>
                  <Button
                    size="lg"
                    className="h-11 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm hover:bg-primary/90"
                  >
                    Launch Live Demo Workspace
                    <ArrowRight className="size-4" />
                  </Button>
                </Link>
              ) : (
                <Button
                  size="lg"
                  onClick={() => setDialogOpen(true)}
                  className="h-11 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm hover:bg-primary/90"
                >
                  Launch Live Demo Workspace
                  <ArrowRight className="size-4" />
                </Button>
              )}

              <Link href="/ecosystem">
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  className="h-11 rounded-xl border-border bg-card px-5 text-sm font-semibold text-foreground hover:bg-secondary"
                >
                  Explore Indian Clusters &amp; Expos
                </Button>
              </Link>
            </div>

            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card/85 px-3.5 py-2.5 text-xs text-muted-foreground">
              <span className="font-mono text-xs font-semibold text-foreground">
                Works alongside:
              </span>
              {[
                "IndiaMART",
                "Alibaba",
                "Global Sources",
                "Bharat Tex & Expos",
                "WhatsApp",
                "Email",
              ].map((channel) => (
                <span
                  key={channel}
                  className="rounded-md border border-border bg-secondary/50 px-2 py-0.5 text-xs font-medium text-foreground/85"
                >
                  {channel}
                </span>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-1 font-mono text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="size-3.5 text-primary" />
                Zero supplier signup required
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="size-3.5 text-primary" />
                Deterministic quote &amp; cert checks
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`size-2 rounded-full ${
                    connected === true
                      ? "bg-[#0c7a4b]"
                      : connected === false
                        ? "bg-[#c9252c]"
                        : "bg-muted-foreground/40"
                  }`}
                />
                {connected === true
                  ? "Workspace Online"
                  : connected === false
                    ? "API Offline"
                    : "Connecting"}
              </span>
            </div>
          </div>

          {/* Right Column: 3 Interactive "Whole Bridge" Preview Cards */}
          <div className="lg:col-span-6">
            <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
              {/* 3-Card Switcher */}
              <div className="grid grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => setActiveBridge("brief_discover")}
                  className={`rounded-xl border p-3 text-left transition-all ${
                    activeBridge === "brief_discover"
                      ? "border-primary bg-secondary/80 text-foreground shadow-2xs"
                      : "border-border bg-background/70 text-muted-foreground hover:bg-secondary/45"
                  }`}
                >
                  <p className="font-mono text-xs font-semibold text-primary">
                    01 · Bring
                  </p>
                  <p className="mt-0.5 text-xs font-semibold text-foreground">
                    Any Supplier
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveBridge("language_bridge")}
                  className={`rounded-xl border p-3 text-left transition-all ${
                    activeBridge === "language_bridge"
                      ? "border-primary bg-secondary/80 text-foreground shadow-2xs"
                      : "border-border bg-background/70 text-muted-foreground hover:bg-secondary/45"
                  }`}
                >
                  <p className="font-mono text-xs font-semibold text-primary">
                    02 · Bridge
                  </p>
                  <p className="mt-0.5 text-xs font-semibold text-foreground">
                    Every Language
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveBridge("verify_decide")}
                  className={`rounded-xl border p-3 text-left transition-all ${
                    activeBridge === "verify_decide"
                      ? "border-primary bg-secondary/80 text-foreground shadow-2xs"
                      : "border-border bg-background/70 text-muted-foreground hover:bg-secondary/45"
                  }`}
                >
                  <p className="font-mono text-xs font-semibold text-primary">
                    03 · Verify
                  </p>
                  <p className="mt-0.5 text-xs font-semibold text-foreground">
                    Save 20–30%
                  </p>
                </button>
              </div>

              {/* Active Bridge Preview Card */}
              <div className="mt-4">
                {activeBridge === "brief_discover" && (
                  <div className="space-y-4 rounded-xl border border-border bg-background/60 p-5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-foreground">
                          01 · Bring Any Supplier
                        </p>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          Paste a marketplace link, snap an expo business card,
                          or discover Indian factories directly.
                        </p>
                      </div>
                      <Badge className="rounded-md bg-primary/12 font-mono text-xs font-semibold text-primary">
                        <Compass className="mr-1 size-3" />
                        Zero Onboarding
                      </Badge>
                    </div>

                    <div className="rounded-lg border border-border bg-card p-3.5">
                      <p className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
                        Buyer Spec (Auto-Structured)
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-xs tabular-nums">
                        <span className="rounded-md border border-border bg-secondary/60 px-2.5 py-0.5 text-foreground">
                          Qty: 1,000 pcs
                        </span>
                        <span className="rounded-md border border-border bg-secondary/60 px-2.5 py-0.5 text-foreground">
                          220 GSM · 100% Cotton
                        </span>
                        <span className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-300">
                          Incoterm: Missing
                        </span>
                      </div>
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <div className="rounded-lg border border-border bg-card p-3.5">
                        <p className="text-xs font-semibold text-foreground">
                          Kaveri Knitwear Mills
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          Tiruppur, TN · via IndiaMART
                        </p>
                        <p className="mt-1.5 font-mono text-xs font-semibold text-primary">
                          Direct Mill · Tamil / Hindi
                        </p>
                      </div>
                      <div className="rounded-lg border border-border bg-card p-3.5">
                        <p className="text-xs font-semibold text-foreground">
                          Noyyal Cotton Exports
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          Tiruppur, TN · Trade Expo Card
                        </p>
                        <p className="mt-1.5 font-mono text-xs font-semibold text-primary">
                          Scanned via sarvam-vision-v1
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {activeBridge === "language_bridge" && (
                  <div className="space-y-4 rounded-xl border border-border bg-background/60 p-5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-foreground">
                          02 · Two-Way Language Bridge
                        </p>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          Buyers stay in English; factories speak and hear
                          Hindi, Tamil, Gujarati, or Malayalam—never needing
                          English.
                        </p>
                      </div>
                      <Badge className="rounded-md bg-primary/12 font-mono text-xs font-semibold text-primary">
                        <ArrowLeftRight className="mr-1 size-3" />
                        Saaras + Mayura + Bulbul
                      </Badge>
                    </div>

                    <div className="space-y-2.5">
                      <div className="rounded-lg border border-border bg-card p-3.5">
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
                            Original Factory Audio (Hindi → English)
                          </span>
                          <span className="font-mono text-xs tabular-nums text-primary">
                            00:00–00:18
                          </span>
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-foreground">
                          &ldquo;220 GSM combed cotton confirmed at{" "}
                          <span className="font-mono font-semibold tabular-nums">
                            $4.20
                          </span>
                          /pc; MOQ is{" "}
                          <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                            1,500 pcs
                          </span>
                          .&rdquo;
                        </p>
                      </div>

                      <div className="rounded-lg border border-primary/35 bg-secondary/65 p-3.5">
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-xs uppercase tracking-wider text-primary">
                            Approved Hindi Reply (Bulbul Voice)
                          </span>
                          <Volume2 className="size-4 text-primary" />
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-foreground">
                          &ldquo;क्या आप 1,000 पीस और CIF लंदन दर की पुष्टि कर
                          सकते हैं?&rdquo;
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {activeBridge === "verify_decide" && (
                  <div className="space-y-4 rounded-xl border border-border bg-background/60 p-5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-foreground">
                          03 · Verify &amp; Save 20–30%
                        </p>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          Compare true landed costs, catch hidden fees or spec
                          gaps with PDF/audio proof, and export a spec-locked
                          Draft PO.
                        </p>
                      </div>
                      <Badge className="rounded-md bg-primary/12 font-mono text-xs font-semibold text-primary">
                        <FileCheck2 className="mr-1 size-3" />
                        Source-Linked Proof
                      </Badge>
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3.5 dark:border-emerald-800/60 dark:bg-emerald-950/35">
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                            COMPLIANT
                          </span>
                          <span className="font-mono text-xs font-bold tabular-nums text-foreground">
                            $4.35 CIF
                          </span>
                        </div>
                        <p className="mt-1 text-xs font-semibold text-foreground">
                          Kaveri Knitwear Mills
                        </p>
                        <p className="mt-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                          220 GSM · Labels incl. · GOTS valid
                        </p>
                      </div>

                      <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3.5 dark:border-rose-800/60 dark:bg-rose-950/35">
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-xs font-semibold text-rose-700 dark:text-rose-300">
                            NON-COMPLIANT
                          </span>
                          <span className="font-mono text-xs font-bold tabular-nums text-rose-700 dark:text-rose-300">
                            $3.50 FOB
                          </span>
                        </div>
                        <p className="mt-1 text-xs font-semibold text-foreground">
                          Deccan Apparel (Trader)
                        </p>
                        <p className="mt-0.5 font-mono text-xs tabular-nums text-rose-700 dark:text-rose-300">
                          200 GSM · +$0.25 labels · Cert mismatch
                        </p>
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-800 bg-[#0d141b] px-3.5 py-2.5 font-mono text-xs text-emerald-300">
                      ✓ Every value links back to exact PDF page, bounding box,
                      or voice timestamp.
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Active Sourcing Projects Below the Fold */}
        <section id="projects" className="border-t border-border py-12">
          <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div className="space-y-1">
              <h2 className="text-2xl font-bold tracking-tight text-foreground">
                Active Sourcing Projects
              </h2>
              <p className="text-sm text-muted-foreground">
                Explore the pre-loaded Tiruppur workspace or start a new
                product brief across any category.
              </p>
            </div>

            <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
              <DialogTrigger
                render={
                  <Button
                    variant="outline"
                    className="rounded-xl border-border bg-card font-semibold"
                  />
                }
              >
                <Plus className="size-4" />
                New Project
              </DialogTrigger>
              <DialogContent className="bg-card sm:max-w-lg">
                <DialogHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
                    <DialogTitle>New Sourcing Project</DialogTitle>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={handleFillDemo}
                      >
                        <Sparkles className="size-3" />
                        Apparel Preset
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        className="border-border"
                        onClick={handleFillOtherCategory}
                      >
                        Packaging Preset
                      </Button>
                    </div>
                  </div>
                  <DialogDescription>
                    Enter your product requirements in plain text to generate a
                    structured, editable specification.
                  </DialogDescription>
                </DialogHeader>

                <form
                  onSubmit={(e) => void handleCreate(e)}
                  className="space-y-4"
                >
                  <div className="space-y-1.5">
                    <Label htmlFor="proj-title">Project Title</Label>
                    <Input
                      id="proj-title"
                      required
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="1,000 Oversized 220 GSM Cotton Tees — London"
                    />
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="proj-company">Buyer</Label>
                      <Input
                        id="proj-company"
                        value={buyerCompany}
                        onChange={(e) => setBuyerCompany(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="proj-city">City</Label>
                      <Input
                        id="proj-city"
                        value={destinationCity}
                        onChange={(e) => setDestinationCity(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="proj-country">Country</Label>
                      <Input
                        id="proj-country"
                        value={destinationCountry}
                        onChange={(e) => setDestinationCountry(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="proj-intake">Requirements</Label>
                    <Textarea
                      id="proj-intake"
                      rows={4}
                      value={rawIntakeText}
                      onChange={(e) => setRawIntakeText(e.target.value)}
                      placeholder={DEMO_SCENARIO_TEXT}
                    />
                  </div>

                  {createError && (
                    <div className="rounded-xl border border-[#c9252c]/30 bg-[#c9252c]/10 p-3 text-xs text-[#c9252c]">
                      {createError}
                    </div>
                  )}

                  <DialogFooter>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setDialogOpen(false)}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" disabled={creating}>
                      {creating ? "Creating..." : "Create Project"}
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          </div>

          <div className="rounded-xl border border-border bg-card shadow-2xs">
            {loadingProjects ? (
              <div className="p-10 text-center text-sm text-muted-foreground">
                Loading projects…
              </div>
            ) : loadError ? (
              <div className="p-10 text-center text-sm text-[#c9252c]">
                {loadError}
              </div>
            ) : projects.length === 0 ? (
              <div className="space-y-3 p-12 text-center">
                <p className="text-sm text-muted-foreground">
                  No sourcing projects yet.
                </p>
                <Button size="sm" onClick={() => setDialogOpen(true)}>
                  <Plus className="size-4" />
                  Create your first project
                </Button>
              </div>
            ) : (
              <div className="divide-y divide-border">
                {projects.map((proj) => (
                  <Link
                    key={proj.id}
                    href={`/projects/${proj.id}`}
                    className="flex items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-secondary/45"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="truncate font-semibold text-foreground">
                          {proj.title}
                        </span>
                        <Badge
                          variant="outline"
                          className="rounded-md border-border bg-secondary/70 font-mono text-[11px] text-foreground"
                        >
                          Spec v{proj.active_spec_version}
                        </Badge>
                      </div>
                      <p className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span>
                          {proj.buyer_company ?? "International Buyer"}
                        </span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="size-3" />
                          {proj.destination_city}, {proj.destination_country}
                        </span>
                      </p>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 font-mono text-xs font-semibold text-primary">
                      Open
                      <ArrowRight className="size-3.5" />
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Compact 2-Card Ecosystem Teaser */}
        <section className="border-t border-border py-10">
          <div className="grid gap-4 md:grid-cols-2">
            <Link
              href="/ecosystem?side=importers"
              className="group rounded-xl border border-border bg-card p-5 shadow-2xs transition-all hover:border-primary/50 hover:bg-secondary/35"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1.5">
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-secondary px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-primary">
                    <Building2 className="size-3" />
                    For Importers
                  </span>
                  <h3 className="text-base font-bold text-foreground">
                    Local Clusters &amp; Export Bodies
                  </h3>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Explore Tiruppur, Surat, Ludhiana, Pune, and Moradabad
                    clusters alongside AEPC, SRTEPC, EEPC, EPCH, and FIEO.
                  </p>
                </div>
                <ArrowRight className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
              </div>
            </Link>

            <Link
              href="/ecosystem?side=factories"
              className="group rounded-xl border border-border bg-card p-5 shadow-2xs transition-all hover:border-primary/50 hover:bg-secondary/35"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1.5">
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-[#d97706]/12 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#d97706]">
                    <CalendarDays className="size-3" />
                    For Indian Factories
                  </span>
                  <h3 className="text-base font-bold text-foreground">
                    Trade Expos &amp; Networking
                  </h3>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Browse daily-updated Indian trade fairs—Bharat Tex, IHGF
                    Delhi, PackPlus, ENGIMACH, and FIEO Buyer-Seller Meets.
                  </p>
                </div>
                <ArrowRight className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
              </div>
            </Link>
          </div>
        </section>
      </main>

      <HowToUseDrawer
        open={howToOpen}
        onClose={() => setHowToOpen(false)}
        demoProjectId={demoProject?.id}
      />
    </div>
  );
}
