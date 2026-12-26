"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  FolderKanban,
  MapPin,
  Plus,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

import { BackendHealthCard } from "@/components/backend-health-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Project, createProject, listProjects } from "@/lib/api";

const DEMO_SCENARIO_TEXT =
  "Looking to source 1,000 customised oversized cotton T-shirts, 220 GSM, 100% combed cotton, custom neck labels included, delivered to London from Tiruppur.";

export default function OverviewPage() {
  const router = useRouter();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loadingProjects, setLoadingProjects] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [buyerCompany, setBuyerCompany] = useState("Thames Streetwear Ltd.");
  const [destinationCity, setDestinationCity] = useState("London");
  const [destinationCountry, setDestinationCountry] = useState("United Kingdom");
  const [rawIntakeText, setRawIntakeText] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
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
      router.push(`/projects/${created.id}`);
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : "Failed to create project"
      );
      setCreating(false);
    }
  };

  return (
    <div className="min-h-screen bg-muted/20">
      <header className="border-b bg-background">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="gap-1.5 text-xs">
                <ShieldCheck className="size-3.5 text-primary" />
                Powered by Sarvam AI
              </Badge>
              <span className="text-xs text-muted-foreground">
                Tiruppur Textile Sourcing Intelligence
              </span>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight">SourceRelay</h1>
            <p className="text-sm text-muted-foreground">
              From multimodal sourcing requirements to verified manufacturing
              decisions.
            </p>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-7xl gap-6 px-6 py-8 lg:grid-cols-12">
        {/* Left: Existing Sourcing Projects + Gateway Health */}
        <div className="space-y-6 lg:col-span-7">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <FolderKanban className="size-4 text-primary" />
                Sourcing Projects
              </CardTitle>
              <CardDescription>
                Open a workspace to inspect versioned specs, upload supplier
                PDFs or Hindi voice notes, and run deterministic compliance checks.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {loadingProjects ? (
                <p className="text-sm text-muted-foreground">
                  Loading sourcing projects…
                </p>
              ) : loadError ? (
                <p className="text-sm text-destructive">{loadError}</p>
              ) : projects.length === 0 ? (
                <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                  No sourcing projects yet. Create one on the right to begin.
                </p>
              ) : (
                projects.map((proj) => (
                  <Link
                    key={proj.id}
                    href={`/projects/${proj.id}`}
                    className="flex items-center justify-between gap-4 rounded-lg border bg-background p-4 transition-colors hover:border-primary/60"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{proj.title}</span>
                        <Badge variant="secondary">
                          Spec v{proj.active_spec_version}
                        </Badge>
                      </div>
                      <p className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span>{proj.buyer_company ?? "International Buyer"}</span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="size-3" />
                          {proj.destination_city}, {proj.destination_country}
                        </span>
                      </p>
                    </div>
                    <Button size="sm" variant="outline">
                      Open Workspace
                      <ArrowRight className="size-3.5" />
                    </Button>
                  </Link>
                ))
              )}
            </CardContent>
          </Card>

          <BackendHealthCard />
        </div>

        {/* Right: Create New Project */}
        <div className="lg:col-span-5">
          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3">
              <div>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Plus className="size-4 text-primary" />
                  New Sourcing Project
                </CardTitle>
                <CardDescription>
                  Parses buyer intake via <code className="font-mono text-xs">sarvam-105b</code>{" "}
                  into ProductSpec v1 and flags missing terms.
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={handleFillDemo}
              >
                <Sparkles className="size-3" />
                Fill Demo
              </Button>
            </CardHeader>
            <CardContent>
              <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="proj-title">Project Title</Label>
                  <Input
                    id="proj-title"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="1,000 Oversized Combed Cotton Tees — London"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="proj-company">Buyer Company</Label>
                  <Input
                    id="proj-company"
                    value={buyerCompany}
                    onChange={(e) => setBuyerCompany(e.target.value)}
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="proj-city">Destination City</Label>
                    <Input
                      id="proj-city"
                      value={destinationCity}
                      onChange={(e) => setDestinationCity(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="proj-country">Destination Country</Label>
                    <Input
                      id="proj-country"
                      value={destinationCountry}
                      onChange={(e) => setDestinationCountry(e.target.value)}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="proj-intake">
                    Initial Buyer Requirements (Text)
                  </Label>
                  <Textarea
                    id="proj-intake"
                    rows={4}
                    value={rawIntakeText}
                    onChange={(e) => setRawIntakeText(e.target.value)}
                    placeholder={DEMO_SCENARIO_TEXT}
                  />
                </div>

                {createError && (
                  <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
                    {createError}
                  </div>
                )}

                <Button type="submit" className="w-full" disabled={creating}>
                  {creating
                    ? "Creating Project & Parsing Spec..."
                    : "Create Project & Open Workspace"}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
