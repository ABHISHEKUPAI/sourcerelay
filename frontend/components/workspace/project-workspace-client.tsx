"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Bot,
  ChevronDown,
  MapPin,
  ShieldAlert,
} from "lucide-react";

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
  Supplier,
  SupplierComparisonReport,
  getProject,
  getProjectComparison,
  listSuppliers,
} from "@/lib/api";

export function ProjectWorkspaceClient({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = use(params);

  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [reports, setReports] = useState<SupplierComparisonReport[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<string>("spec");

  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [drawerMode, setDrawerMode] = useState<
    "evidence" | "assistant" | "activity"
  >("assistant");
  const [selectedCitation, setSelectedCitation] =
    useState<EvidenceReference | null>(null);
  const [selectedArtifact, setSelectedArtifact] = useState<Artifact | null>(
    null
  );
  const [dossierSupplierId, setDossierSupplierId] = useState<string | null>(
    null
  );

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
      <main className="mx-auto flex min-h-screen max-w-6xl items-center justify-center px-6">
        <p className="text-sm text-zinc-500">Loading workspace…</p>
      </main>
    );
  }

  if (error || !project) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-sm font-medium text-rose-600">
          {error ?? "Project not found"}
        </p>
        <Link href="/">
          <Button variant="outline" size="sm">
            <ArrowLeft className="size-4" />
            Back to Projects
          </Button>
        </Link>
      </main>
    );
  }

  const activeSpec =
    project.specs.find((s) => s.version === project.active_spec_version) ??
    project.specs[project.specs.length - 1];

  const missingCount = activeSpec?.missing_fields.length ?? 0;
  const quarantinedCount = project.artifacts.filter(
    (a) => a.guardrail_status !== "safe"
  ).length;

  return (
    <div className="min-h-screen bg-zinc-50/70">
      {/* Minimal Workspace Header */}
      <header className="border-b border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/"
                className="inline-flex items-center gap-1 text-xs font-medium text-zinc-500 hover:text-zinc-900"
              >
                <ArrowLeft className="size-3.5" />
                Projects
              </Link>
              <span className="text-zinc-300">/</span>

              {/* Spec Version Dropdown Popover */}
              <Popover>
                <PopoverTrigger
                  render={
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-100"
                    />
                  }
                >
                  Spec v{project.active_spec_version}
                  <ChevronDown className="size-3 text-zinc-500" />
                </PopoverTrigger>
                <PopoverContent align="start" className="w-72 p-3">
                  <p className="mb-2 text-xs font-semibold text-zinc-900">
                    Specification Versions
                  </p>
                  <div className="space-y-1.5">
                    {[...project.specs].reverse().map((spec) => (
                      <div
                        key={spec.id}
                        className="flex items-center justify-between rounded-md border border-zinc-200 px-2.5 py-1.5 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-zinc-900">
                            v{spec.version}
                          </span>
                          <span className="text-zinc-500">
                            {spec.created_by === "buyer_edit"
                              ? "Buyer edit"
                              : "Initial parse"}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-amber-700">
                            {spec.missing_fields.length} missing
                          </span>
                          {spec.is_active && (
                            <Badge className="h-4 px-1.5 text-[10px]">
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
                  className="border-zinc-200 bg-white text-zinc-700"
                >
                  {activeSpec.spec_data.category}
                </Badge>
              )}

              {missingCount > 0 && (
                <Badge
                  variant="outline"
                  className="border-amber-200 bg-amber-50 text-amber-800"
                >
                  {missingCount} Missing
                </Badge>
              )}

              {quarantinedCount > 0 && (
                <Badge
                  variant="outline"
                  className="gap-1 border-rose-200 bg-rose-50 text-rose-700"
                >
                  <ShieldAlert className="size-3" />
                  {quarantinedCount} Blocked
                </Badge>
              )}
            </div>

            <h1 className="truncate text-lg font-semibold tracking-tight text-zinc-900">
              {project.title}
            </h1>
            <p className="flex items-center gap-2 text-xs text-zinc-500">
              <span>{project.buyer_company ?? "International Buyer"}</span>
              <span>·</span>
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-3" />
                {project.destination_city}, {project.destination_country}
              </span>
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <SarvamNavbarBadge />
            <Button
              variant="default"
              size="sm"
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
      <main className="mx-auto max-w-6xl px-6 py-7">
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <TabsList
            variant="line"
            className="w-full justify-start gap-4 overflow-x-auto border-b border-zinc-200 bg-transparent p-0"
          >
            <TabsTrigger value="spec" className="px-1 pb-3 pt-1 text-sm">
              1. Spec
            </TabsTrigger>
            <TabsTrigger value="suppliers" className="px-1 pb-3 pt-1 text-sm">
              2. Suppliers &amp; Quotes
            </TabsTrigger>
            <TabsTrigger value="matrix" className="px-1 pb-3 pt-1 text-sm">
              3. Compare &amp; Mismatches
            </TabsTrigger>
            <TabsTrigger value="decision" className="px-1 pb-3 pt-1 text-sm">
              4. Decide &amp; Clarify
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
              reports={reports}
              artifacts={project.artifacts}
              onRecompared={reloadWorkspace}
              onGoToUploads={() => setActiveTab("suppliers")}
              onSelectEvidence={({ citation, artifact }) => {
                setSelectedCitation(citation ?? null);
                setSelectedArtifact(artifact ?? null);
                setDrawerMode("evidence");
                setDrawerOpen(true);
              }}
            />
          </TabsContent>

          <TabsContent value="decision">
            <DecisionClarificationTab
              projectId={project.id}
              suppliers={suppliers}
              reports={reports}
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
        key={`${drawerMode}-${selectedArtifact?.id ?? selectedCitation?.document_name ?? "none"}`}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        projectId={project.id}
        artifacts={project.artifacts}
        auditEvents={project.audit_events}
        selectedCitation={selectedCitation}
        selectedArtifact={selectedArtifact}
        initialMode={drawerMode}
        onSelectArtifact={(art) => {
          setSelectedArtifact(art);
          setSelectedCitation(null);
        }}
      />
    </div>
  );
}
