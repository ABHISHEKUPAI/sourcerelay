"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Bot,
  ClipboardCheck,
  FileStack,
  GitCompare,
  Languages,
  MapPin,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  const [drawerMode, setDrawerMode] = useState<"evidence" | "assistant">("assistant");
  const [selectedCitation, setSelectedCitation] =
    useState<EvidenceReference | null>(null);
  const [selectedArtifact, setSelectedArtifact] = useState<Artifact | null>(null);

  const reloadWorkspace = useCallback(async () => {
    try {
      const [proj, sups, cmp] = await Promise.all([
        getProject(projectId),
        listSuppliers(),
        getProjectComparison(projectId),
      ]);
      setProject(proj);
      setSuppliers(sups);
      setReports(cmp.suppliers);
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load project workspace"
      );
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    let active = true;
    Promise.all([
      getProject(projectId),
      listSuppliers(),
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
          err instanceof Error
            ? err.message
            : "Failed to load project workspace"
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
      <main className="mx-auto flex min-h-screen max-w-7xl items-center justify-center px-6">
        <p className="text-sm text-muted-foreground">
          Loading SourceRelay workspace…
        </p>
      </main>
    );
  }

  if (error || !project) {
    return (
      <main className="mx-auto flex min-h-screen max-w-3xl flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-base font-medium text-destructive">
          {error ?? "Project not found"}
        </p>
        <Link href="/">
          <Button variant="outline">
            <ArrowLeft className="size-4" />
            Back to Overview
          </Button>
        </Link>
      </main>
    );
  }

  const activeSpec =
    project.specs.find((s) => s.version === project.active_spec_version) ??
    project.specs[project.specs.length - 1];

  return (
    <div className="min-h-screen bg-muted/20">
      {/* Top Workspace Header */}
      <header className="border-b bg-background">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Link
                href="/"
                className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="size-3.5" />
                Projects
              </Link>
              <span className="text-muted-foreground">/</span>
              <Badge variant="outline" className="gap-1 text-xs">
                <ShieldCheck className="size-3 text-primary" />
                Sarvam AI Powered
              </Badge>
              <Badge variant="default">Spec v{project.active_spec_version}</Badge>
              {activeSpec && activeSpec.missing_fields.length > 0 && (
                <Badge
                  variant="secondary"
                  className="bg-amber-100 text-amber-900"
                >
                  {activeSpec.missing_fields.length} Missing Spec Fields
                </Badge>
              )}
            </div>
            <h1 className="text-xl font-semibold tracking-tight">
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

          <div className="flex flex-wrap items-center gap-2">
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
            <Button
              variant="outline"
              size="sm"
              onClick={() => void reloadWorkspace()}
            >
              <RefreshCw className="size-3.5" />
              Refresh
            </Button>
          </div>
        </div>
      </header>

      {/* 4-Tab Workspace */}
      <main className="mx-auto max-w-7xl px-6 py-6">
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <TabsList className="grid h-auto w-full grid-cols-2 gap-1 p-1 md:grid-cols-4">
            <TabsTrigger value="spec" className="gap-2 py-2">
              <ClipboardCheck className="size-4" />
              <span>1. Spec &amp; Intake</span>
            </TabsTrigger>
            <TabsTrigger value="suppliers" className="gap-2 py-2">
              <FileStack className="size-4" />
              <span>2. Suppliers &amp; Uploads</span>
            </TabsTrigger>
            <TabsTrigger value="matrix" className="gap-2 py-2">
              <GitCompare className="size-4" />
              <span>3. Mismatch &amp; Evidence Matrix</span>
            </TabsTrigger>
            <TabsTrigger value="decision" className="gap-2 py-2">
              <Languages className="size-4" />
              <span>4. Decision &amp; Voice Clarification</span>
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
              suppliers={suppliers}
              artifacts={project.artifacts}
              onUpdated={reloadWorkspace}
              onSelectCitation={(artifact) => {
                setSelectedArtifact(artifact);
                setSelectedCitation(null);
                setDrawerMode("evidence");
                setDrawerOpen(true);
              }}
            />
          </TabsContent>

          <TabsContent value="matrix">
            <MismatchMatrixTab
              projectId={project.id}
              reports={reports}
              onRecompared={reloadWorkspace}
              onSelectCitation={(ref) => {
                setSelectedCitation(ref);
                setSelectedArtifact(null);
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
              auditEvents={project.audit_events}
              onUpdated={reloadWorkspace}
            />
          </TabsContent>
        </Tabs>
      </main>

      <EvidenceAssistantDrawer
        key={`${drawerMode}-${selectedArtifact?.id ?? selectedCitation?.document_name ?? "none"}`}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        projectId={project.id}
        artifacts={project.artifacts}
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
