"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Bot,
  ChevronDown,
  MapPin,
  RotateCcw,
  ShieldAlert,
} from "lucide-react";

import {
  HowToUseDrawer,
  TopNavbar,
  WorkspaceTabKey,
} from "@/components/how-to-use-drawer";
import { SarvamNavbarBadge } from "@/components/sarvam-navbar-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CredibilityDossierDialog } from "@/components/workspace/credibility-dossier-dialog";
import { DecisionClarificationTab } from "@/components/workspace/decision-clarification-tab";
import { EvidenceAssistantDrawer } from "@/components/workspace/evidence-assistant-drawer";
import { MismatchMatrixTab } from "@/components/workspace/mismatch-matrix-tab";
import { SpecIntakeTab } from "@/components/workspace/spec-intake-tab";
import { SuppliersUploadsTab } from "@/components/workspace/suppliers-uploads-tab";
import {
  Artifact,
  EvidenceReference,
  ProjectDetail,
  SelectedCellEvidence,
  Supplier,
  SupplierComparisonReport,
  getProject,
  getProjectComparison,
  listSuppliers,
} from "@/lib/api";
import { replayTiruppurDemoScenario } from "@/lib/demo-replay";

export function ProjectWorkspaceClient({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = use(params);
  const searchParams = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const initialTab: WorkspaceTabKey =
    requestedTab === "suppliers" ||
    requestedTab === "matrix" ||
    requestedTab === "decision" ||
    requestedTab === "spec"
      ? requestedTab
      : "spec";

  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [reports, setReports] = useState<SupplierComparisonReport[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<string>(initialTab);
  const [howToOpen, setHowToOpen] = useState<boolean>(false);

  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [drawerMode, setDrawerMode] = useState<
    "evidence" | "assistant" | "activity"
  >("assistant");
  const [selectedCitation, setSelectedCitation] =
    useState<EvidenceReference | null>(null);
  const [selectedArtifact, setSelectedArtifact] = useState<Artifact | null>(
    null
  );
  const [selectedEvidence, setSelectedEvidence] =
    useState<SelectedCellEvidence | null>(null);
  const [dossierSupplierId, setDossierSupplierId] = useState<string | null>(
    null
  );
  const [replayingDemo, setReplayingDemo] = useState<string | null>(null);

  const reloadWorkspace = useCallback(async () => {
    try {
      const [proj, sups, cmp] = await Promise.all([
        getProject(projectId),
        listSuppliers(projectId),
        getProjectComparison(projectId),
      ]);
      setProject(proj);
      setSuppliers(sups);
      setReports(cmp.suppliers);
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load workspace"
      );
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    let active = true;
    Promise.all([
      getProject(projectId),
      listSuppliers(projectId),
      getProjectComparison(projectId),
    ])
      .then(([proj, sups, cmp]) => {
        if (!active) return;
        setProject(proj);
        setSuppliers(sups);
        setReports(cmp.suppliers);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : "Failed to load workspace"
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [projectId]);

  if (loading) {
    return (
      <div className="min-h-screen bg-background">
        <TopNavbar onOpenHowToUse={() => setHowToOpen(true)} />
        <main className="mx-auto flex min-h-[70vh] max-w-7xl items-center justify-center px-6">
          <p className="font-mono text-sm text-muted-foreground">
            Loading workspace…
          </p>
        </main>
        <HowToUseDrawer
          open={howToOpen}
          onClose={() => setHowToOpen(false)}
          demoProjectId={projectId}
          onJumpToStep={(tab) => setActiveTab(tab)}
        />
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="min-h-screen bg-background">
        <TopNavbar onOpenHowToUse={() => setHowToOpen(true)} />
        <main className="mx-auto flex min-h-[70vh] max-w-xl flex-col items-center justify-center gap-4 px-6 text-center">
          <p className="text-sm font-medium text-[#c9252c]">
            {error ?? "Project not found"}
          </p>
          <Link href="/">
            <Button variant="outline" size="sm" className="rounded-xl">
              <ArrowLeft className="size-4" />
              Back to Projects
            </Button>
          </Link>
        </main>
      </div>
    );
  }

  const activeSpec =
    project.specs.find((s) => s.version === project.active_spec_version) ??
    project.specs[project.specs.length - 1];

  const missingCount = activeSpec?.missing_fields.length ?? 0;
  const quarantinedCount = project.artifacts.filter(
    (a) => a.guardrail_status !== "safe"
  ).length;
  const hasTiruppurDemoSuppliers = suppliers.some(
    (s) => s.slug === "kaveri-knitwear-mills"
  );

  const handleResetReplayDemo = async () => {
    setReplayingDemo("Resetting workspace…");
    try {
      await replayTiruppurDemoScenario({
        projectId: project.id,
        suppliers,
        resetFirst: true,
        onProgress: (msg) => setReplayingDemo(msg),
      });
      await reloadWorkspace();
      setActiveTab("matrix");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to replay Tiruppur demo"
      );
    } finally {
      setReplayingDemo(null);
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <TopNavbar
        workspaceHref={`/projects/${project.id}`}
        onOpenHowToUse={() => setHowToOpen(true)}
      />

      {/* Project Workspace Context Header */}
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/"
                className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="size-3.5" />
                Projects
              </Link>
              <span className="text-border">/</span>

              {/* Spec Version Dropdown Popover */}
              <Popover>
                <PopoverTrigger
                  render={
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded-md border border-border bg-secondary/75 px-2.5 py-0.5 font-mono text-xs font-medium text-foreground transition-colors hover:bg-secondary"
                    />
                  }
                >
                  Spec v{project.active_spec_version}
                  <ChevronDown className="size-3 text-muted-foreground" />
                </PopoverTrigger>
                <PopoverContent align="start" className="w-72 bg-card p-3">
                  <p className="mb-2 text-xs font-semibold text-foreground">
                    Specification Versions
                  </p>
                  <div className="space-y-1.5">
                    {[...project.specs].reverse().map((spec) => (
                      <div
                        key={spec.id}
                        className="flex items-center justify-between rounded-lg border border-border px-2.5 py-1.5 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-foreground">
                            v{spec.version}
                          </span>
                          <span className="text-muted-foreground">
                            {spec.created_by === "buyer_edit"
                              ? "Buyer edit"
                              : "Initial parse"}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-amber-700 dark:text-amber-300">
                            {spec.missing_fields.length} missing
                          </span>
                          {spec.is_active && (
                            <Badge className="h-4 rounded-md px-1.5 font-mono text-[10px]">
                              Active
                            </Badge>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>

              {activeSpec?.spec_data?.category && (
                <Badge
                  variant="outline"
                  className="rounded-md border-border bg-card text-foreground"
                >
                  {activeSpec.spec_data.category}
                </Badge>
              )}

              {missingCount > 0 && (
                <Badge
                  variant="outline"
                  className="rounded-md border-amber-500/40 bg-amber-500/10 font-mono text-amber-800 dark:text-amber-300"
                >
                  {missingCount} Missing
                </Badge>
              )}

              {quarantinedCount > 0 && (
                <Badge
                  variant="outline"
                  className="gap-1 rounded-md border-[#c9252c]/40 bg-[#c9252c]/10 font-mono text-[#c9252c] dark:border-rose-700/60 dark:bg-rose-950/50 dark:text-rose-300"
                >
                  <ShieldAlert className="size-3" />
                  {quarantinedCount} Injection Blocked
                </Badge>
              )}
            </div>

            <h1 className="truncate text-xl font-bold tracking-tight text-foreground">
              {project.title}
            </h1>
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <span>{project.buyer_company ?? "International Buyer"}</span>
              <span>·</span>
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-3" />
                {project.destination_city}, {project.destination_country}
              </span>
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2.5">
            <SarvamNavbarBadge />
            {hasTiruppurDemoSuppliers && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={replayingDemo !== null}
                onClick={() => void handleResetReplayDemo()}
                className="rounded-xl border-border bg-card text-foreground hover:bg-secondary"
              >
                <RotateCcw
                  className={`size-3.5 ${replayingDemo ? "animate-spin" : ""}`}
                />
                {replayingDemo ?? "Reset / Replay Demo"}
              </Button>
            )}
            <Button
              variant="default"
              size="sm"
              className="rounded-xl bg-primary text-primary-foreground hover:bg-primary/90"
              onClick={() => {
                setDrawerMode("assistant");
                setDrawerOpen(true);
              }}
            >
              <Bot className="size-3.5" />
              Evidence &amp; AI Assistant
            </Button>
          </div>
        </div>
      </header>

      {/* Clean Horizontal Stepper Tabs */}
      <main className="mx-auto max-w-7xl px-6 py-7">
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <TabsList
            variant="line"
            className="h-auto w-full flex-wrap justify-start gap-6 overflow-visible border-b border-border bg-transparent p-0 group-data-horizontal/tabs:h-auto"
          >
            <TabsTrigger
              value="spec"
              className="flex-none px-1 pb-3 pt-1 text-sm after:bottom-[-1px]"
            >
              1. Product Spec
            </TabsTrigger>
            <TabsTrigger
              value="suppliers"
              className="flex-none px-1 pb-3 pt-1 text-sm after:bottom-[-1px]"
            >
              2. Discover &amp; Upload
            </TabsTrigger>
            <TabsTrigger
              value="matrix"
              className="flex-none px-1 pb-3 pt-1 text-sm after:bottom-[-1px]"
            >
              3. Review &amp; Compare
            </TabsTrigger>
            <TabsTrigger
              value="decision"
              className="flex-none px-1 pb-3 pt-1 text-sm after:bottom-[-1px]"
            >
              4. Speak &amp; Decide
            </TabsTrigger>
          </TabsList>

          <TabsContent value="spec">
            <SpecIntakeTab
              key={`${project.id}-v${project.active_spec_version}`}
              projectId={project.id}
              specs={project.specs}
              activeVersion={project.active_spec_version}
              rawIntakeText={project.raw_intake_text}
              onUpdated={reloadWorkspace}
            />
          </TabsContent>

          <TabsContent value="suppliers">
            <SuppliersUploadsTab
              projectId={project.id}
              category={activeSpec?.spec_data?.category ?? "General Manufacturing"}
              suppliers={suppliers}
              artifacts={project.artifacts}
              onUpdated={reloadWorkspace}
              onSelectCitation={(artifact) => {
                setSelectedArtifact(artifact);
                setSelectedCitation(null);
                setSelectedEvidence(null);
                setDrawerMode("evidence");
                setDrawerOpen(true);
              }}
              onOpenCredibility={(sup) => setDossierSupplierId(sup.id)}
            />
          </TabsContent>

          <TabsContent value="matrix">
            <MismatchMatrixTab
              projectId={project.id}
              specData={activeSpec?.spec_data ?? null}
              activeSpecVersion={project.active_spec_version}
              suppliers={suppliers}
              reports={reports}
              artifacts={project.artifacts}
              onRecompared={reloadWorkspace}
              onGoToUploads={() => setActiveTab("suppliers")}
              onSelectEvidence={({ citation, artifact, evidence }) => {
                setSelectedCitation(citation ?? null);
                setSelectedArtifact(artifact ?? null);
                setSelectedEvidence(evidence ?? null);
                setDrawerMode("evidence");
                setDrawerOpen(true);
              }}
            />
          </TabsContent>

          <TabsContent value="decision">
            <DecisionClarificationTab
              projectId={project.id}
              activeSpecVersion={project.active_spec_version}
              destination={`${project.destination_city}, ${project.destination_country}`}
              suppliers={suppliers}
              reports={reports}
              auditEvents={project.audit_events}
              onUpdated={reloadWorkspace}
              onNavigateTab={(tab) => setActiveTab(tab)}
              onOpenCredibility={(sup) => setDossierSupplierId(sup.id)}
            />
          </TabsContent>
        </Tabs>
      </main>

      <CredibilityDossierDialog
        projectId={project.id}
        supplier={suppliers.find((s) => s.id === dossierSupplierId) ?? null}
        open={Boolean(dossierSupplierId)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setDossierSupplierId(null);
        }}
        onUpdated={reloadWorkspace}
      />

      <EvidenceAssistantDrawer
        key={`${drawerMode}-${selectedEvidence?.fieldKey ?? "none"}-${selectedEvidence?.supplierId ?? "none"}-${selectedArtifact?.id ?? selectedCitation?.document_name ?? "none"}`}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        projectId={project.id}
        artifacts={project.artifacts}
        auditEvents={project.audit_events}
        selectedCitation={selectedCitation}
        selectedArtifact={selectedArtifact}
        selectedEvidence={selectedEvidence}
        initialMode={drawerMode}
        onSelectArtifact={(art) => {
          setSelectedArtifact(art);
          setSelectedCitation(null);
          setSelectedEvidence(null);
        }}
      />

      <HowToUseDrawer
        open={howToOpen}
        onClose={() => setHowToOpen(false)}
        demoProjectId={project.id}
        onJumpToStep={(tab) => setActiveTab(tab)}
      />
    </div>
  );
}
