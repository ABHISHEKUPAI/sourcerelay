"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  MapPin,
  Plus,
  Sparkles,
} from "lucide-react";

import { SarvamNavbarBadge } from "@/components/sarvam-navbar-badge";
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

export default function OverviewPage() {
  const router = useRouter();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loadingProjects, setLoadingProjects] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connected, setConnected] = useState<boolean | null>(null);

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

  return (
    <div className="min-h-screen bg-zinc-50/70">
      {/* Minimal Top Navbar */}
      <header className="border-b border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-3.5">
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold tracking-tight text-zinc-900">
              SourceRelay
            </span>
            <span className="hidden text-xs text-zinc-400 sm:inline">·</span>
            <span className="hidden text-xs text-zinc-500 sm:inline">
              Indian Manufacturing Sourcing Intelligence
            </span>
          </div>

          <div className="flex items-center gap-3">
            <SarvamNavbarBadge />
            <span className="inline-flex items-center gap-1.5 text-xs text-zinc-500">
              <span
                className={`size-2 rounded-full ${
                  connected === true
                    ? "bg-emerald-500"
                    : connected === false
                      ? "bg-rose-500"
                      : "bg-zinc-300"
                }`}
              />
              {connected === true
                ? "Connected"
                : connected === false
                  ? "Offline"
                  : "Checking"}
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-6 py-12">
        {/* Clean Hero Header */}
        <div className="mb-10 flex flex-col justify-between gap-6 sm:flex-row sm:items-end">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
              Sourcing Projects
            </h1>
            <p className="text-sm text-zinc-500">
              Turn multilingual supplier quotes and voice notes into verified
              manufacturing decisions.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
              <DialogTrigger
                render={<Button variant="outline" size="default" />}
              >
                <Plus className="size-4" />
                New Project
              </DialogTrigger>
              <DialogContent className="sm:max-w-lg">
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
                        Apparel Demo
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        className="border-zinc-200"
                        onClick={handleFillOtherCategory}
                      >
                        Try Another Category
                      </Button>
                    </div>
                  </div>
                  <DialogDescription>
                    Enter your product requirements in plain text to create an
                    editable specification.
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
                    <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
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

            {demoProject && (
              <Link href={`/projects/${demoProject.id}`}>
                <Button>
                  Open Demo Project
                  <ArrowRight className="size-4" />
                </Button>
              </Link>
            )}
          </div>
        </div>

        {/* Clean Projects List */}
        <div className="rounded-xl border border-zinc-200 bg-white shadow-2xs">
          {loadingProjects ? (
            <div className="p-10 text-center text-sm text-zinc-500">
              Loading projects…
            </div>
          ) : loadError ? (
            <div className="p-10 text-center text-sm text-rose-600">
              {loadError}
            </div>
          ) : projects.length === 0 ? (
            <div className="space-y-3 p-12 text-center">
              <p className="text-sm text-zinc-500">
                No sourcing projects yet.
              </p>
              <Button size="sm" onClick={() => setDialogOpen(true)}>
                <Plus className="size-4" />
                Create your first project
              </Button>
            </div>
          ) : (
            <div className="divide-y divide-zinc-200">
              {projects.map((proj) => (
                <Link
                  key={proj.id}
                  href={`/projects/${proj.id}`}
                  className="flex items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-zinc-50/80"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="truncate font-medium text-zinc-900">
                        {proj.title}
                      </span>
                      <Badge
                        variant="outline"
                        className="border-zinc-200 bg-zinc-50 text-zinc-700"
                      >
                        Spec v{proj.active_spec_version}
                      </Badge>
                    </div>
                    <p className="flex items-center gap-2 text-xs text-zinc-500">
                      <span>{proj.buyer_company ?? "International Buyer"}</span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="size-3" />
                        {proj.destination_city}, {proj.destination_country}
                      </span>
                    </p>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-zinc-600">
                    Open
                    <ArrowRight className="size-3.5" />
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
