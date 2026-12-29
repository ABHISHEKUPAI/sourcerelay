"use client";

import { useCallback, useState } from "react";
import { useDropzone } from "react-dropzone";
import {
  Compass,
  ExternalLink,
  FileText,
  Mic,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { VoiceRecorderButton } from "@/components/workspace/voice-recorder-button";
import {
  Artifact,
  LANGUAGE_ROUTING,
  MISSING_VALUE,
  Supplier,
  SupportedLanguageCode,
  createSupplier,
  discoverProjectSuppliers,
  normalizeLanguageCode,
  removeProjectSupplier,
  uploadSupplierArtifact,
} from "@/lib/api";
import { formatFieldValue, formatSupplierType, humanizeField } from "@/lib/labels";
import { getCredibilitySummary } from "@/lib/credibility";

interface SuppliersUploadsTabProps {
  projectId: string;
  category: string;
  suppliers: Supplier[];
  artifacts: Artifact[];
  onUpdated: () => Promise<void>;
  onSelectCitation?: (artifact: Artifact) => void;
  onOpenCredibility?: (supplier: Supplier) => void;
}

type DetectedArtifactType =
  | "quotation_pdf"
  | "quotation_image"
  | "voice_note"
  | "text_message";

function detectArtifactType(file: File): DetectedArtifactType {
  const lower = file.name.toLowerCase();
  if (/\.(wav|mp3|ogg|m4a|webm)$/.test(lower)) return "voice_note";
  if (lower.endsWith(".pdf")) return "quotation_pdf";
  if (/\.(png|jpg|jpeg|webp)$/.test(lower)) return "quotation_image";
  return "text_message";
}

export function SuppliersUploadsTab({
  projectId,
  category,
  suppliers,
  artifacts,
  onUpdated,
  onSelectCitation,
  onOpenCredibility,
}: SuppliersUploadsTabProps) {
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(
    suppliers[0]?.id ?? ""
  );
  const [file, setFile] = useState<File | null>(null);
  const [textMode, setTextMode] = useState<boolean>(false);
  const [uploadAsCertificate, setUploadAsCertificate] = useState<boolean>(false);
  const [textBody, setTextBody] = useState<string>("");
  const [isRevision, setIsRevision] = useState<boolean>(false);
  const [uploading, setUploading] = useState(false);
  const [loadingSample, setLoadingSample] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Add Supplier modal state
  const [addOpen, setAddOpen] = useState(false);
  const [supName, setSupName] = useState("");
  const [supCluster, setSupCluster] = useState("");
  const [supType, setSupType] = useState<
    "direct_manufacturer" | "trading_company"
  >("direct_manufacturer");
  const [supLang, setSupLang] = useState<SupportedLanguageCode>("hi-IN");
  const [supMoq, setSupMoq] = useState("500");
  const [supGstin, setSupGstin] = useState("");
  const [addingSupplier, setAddingSupplier] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  // Live discovery state
  const [discovering, setDiscovering] = useState(false);
  const [discoveryNotice, setDiscoveryNotice] = useState<{
    message: string;
    isCached: boolean;
  } | null>(null);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const onDrop = useCallback((accepted: File[]) => {
    const picked = accepted[0];
    if (!picked) return;
    setFile(picked);
    setTextMode(false);
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    multiple: false,
    accept: {
      "application/pdf": [".pdf"],
      "image/*": [".png", ".jpg", ".jpeg", ".webp"],
      "audio/*": [".wav", ".mp3", ".ogg", ".m4a", ".webm"],
      "text/plain": [".txt"],
    },
  });

  const activeSupplierId =
    suppliers.some((s) => s.id === selectedSupplierId)
      ? selectedSupplierId
      : suppliers[0]?.id ?? "";

  const handleAddSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supName.trim() || !supCluster.trim()) return;
    setAddingSupplier(true);
    setAddError(null);
    try {
      const created = await createSupplier({
        name: supName.trim(),
        cluster: supCluster.trim(),
        supplier_type: supType,
        preferred_language: supLang,
        stated_moq: Number(supMoq) || 500,
        project_id: projectId,
        gstin: supGstin.trim() || undefined,
      });
      setSelectedSupplierId(created.id);
      setSupName("");
      setSupCluster("");
      setSupMoq("500");
      setSupGstin("");
      setAddOpen(false);
      await onUpdated();
    } catch (err) {
      setAddError(
        err instanceof Error ? err.message : "Failed to add supplier"
      );
    } finally {
      setAddingSupplier(false);
    }
  };

  const handleDiscoverSuppliers = async (forceRefresh = false) => {
    setDiscovering(true);
    setDiscoveryError(null);
    setDiscoveryNotice(null);
    try {
      const res = await discoverProjectSuppliers(projectId, forceRefresh);
      if (res.suppliers.length > 0) {
        setSelectedSupplierId(res.suppliers[0].id);
      }
      if (res.cached) {
        setDiscoveryNotice({
          message: `Showing ${res.discovered_count} cached live-discovered supplier(s) to save API tokens.`,
          isCached: true,
        });
      } else if (res.discovered_count === 0) {
        setDiscoveryNotice({
          message:
            "No matching public supplier listings were returned for this spec. Try refining the spec or adding a supplier manually.",
          isCached: false,
        });
      } else {
        setDiscoveryNotice({
          message: `Discovered ${res.discovered_count} Indian supplier listing(s) via ${res.search_provider ?? "web search"}.`,
          isCached: false,
        });
      }
      await onUpdated();
    } catch (err) {
      setDiscoveryError(
        err instanceof Error ? err.message : "Live supplier discovery failed"
      );
    } finally {
      setDiscovering(false);
    }
  };

  const handleRemoveSupplier = async (supplierId: string) => {
    setRemovingId(supplierId);
    setDiscoveryError(null);
    try {
      await removeProjectSupplier(projectId, supplierId);
      if (selectedSupplierId === supplierId) {
        setSelectedSupplierId("");
      }
      await onUpdated();
    } catch (err) {
      setDiscoveryError(
        err instanceof Error ? err.message : "Failed to remove supplier"
      );
    } finally {
      setRemovingId(null);
    }
  };

  const handleLiveSupplierVoiceNote = async (
    audioFile: File,
    sourceLanguage: string
  ) => {
    if (!activeSupplierId) return;
    setUploading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const artifact = await uploadSupplierArtifact(projectId, {
        supplierId: activeSupplierId,
        artifactType: "voice_note",
        sourceLanguage:
          sourceLanguage && sourceLanguage !== "unknown"
            ? sourceLanguage
            : activeSupplierPreferredLang,
        isRevision,
        file: audioFile,
      });
      setIsRevision(false);
      setSuccessMsg(
        artifact.guardrail_status === "flagged_injection"
          ? `Blocked "${artifact.filename}" — hidden prompt instructions detected.`
          : `Transcribed live voice note "${artifact.filename}" via saaras:v4 and updated quote comparison.`
      );
      await onUpdated();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Live voice upload failed"
      );
    } finally {
      setUploading(false);
    }
  };

  const activeSupplierObj = suppliers.find((s) => s.id === activeSupplierId);
  const activeSupplierPreferredLang = normalizeLanguageCode(
    activeSupplierObj?.preferred_language
  );

  const handleUpload = async () => {
    if (!activeSupplierId) return;
    setUploading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const detectedType = textMode
        ? ("text_message" as const)
        : uploadAsCertificate
          ? ("certificate" as const)
          : file
            ? detectArtifactType(file)
            : ("quotation_pdf" as const);

      const artifact = await uploadSupplierArtifact(projectId, {
        supplierId: activeSupplierId,
        artifactType: detectedType,
        sourceLanguage: detectedType === "voice_note" ? "hi-IN" : "unknown",
        textBody: textMode ? textBody : undefined,
        filename: textMode ? "supplier_message.txt" : undefined,
        isRevision,
        file: textMode ? null : file,
      });
      setFile(null);
      setTextBody("");
      setIsRevision(false);
      setUploadAsCertificate(false);
      setSuccessMsg(
        artifact.guardrail_status === "flagged_injection"
          ? `Blocked "${artifact.filename}" — hidden prompt instructions detected.`
          : `Analyzed "${artifact.filename}" and updated quote comparison.`
      );
      await onUpdated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const handleLoadSampleDemoFiles = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);

    const kaveri = suppliers.find((s) => s.slug === "kaveri-knitwear-mills");
    const deccan = suppliers.find((s) => s.slug === "deccan-apparel-sourcing");
    const noyyal = suppliers.find((s) => s.slug === "noyyal-cotton-exports");

    const samplePlan: Array<{
      supplier: Supplier | undefined;
      path: string;
      filename: string;
      mime: string;
      type: DetectedArtifactType;
      lang: string;
    }> = [
      {
        supplier: kaveri,
        path: "/demo_fixtures/kaveri_knitwear_compliant_quote.pdf",
        filename: "kaveri_knitwear_compliant_quote.pdf",
        mime: "application/pdf",
        type: "quotation_pdf",
        lang: "en-IN",
      },
      {
        supplier: deccan,
        path: "/demo_fixtures/deccan_apparel_200gsm_trap_quote.pdf",
        filename: "deccan_apparel_200gsm_trap_quote.pdf",
        mime: "application/pdf",
        type: "quotation_pdf",
        lang: "en-IN",
      },
      {
        supplier: noyyal,
        path: "/demo_fixtures/noyyal_cotton_hindi_voice_note.wav",
        filename: "noyyal_cotton_hindi_voice_note.wav",
        mime: "audio/wav",
        type: "voice_note",
        lang: "hi-IN",
      },
    ];

    const existingNames = new Set(artifacts.map((a) => a.filename));
    let uploadedCount = 0;

    try {
      for (const item of samplePlan) {
        if (!item.supplier || existingNames.has(item.filename)) {
          continue;
        }
        setLoadingSample(`Uploading ${item.filename}…`);
        const res = await fetch(item.path);
        if (!res.ok) {
          throw new Error(`Could not load sample file ${item.filename}`);
        }
        const blob = await res.blob();
        const sampleFile = new File([blob], item.filename, {
          type: item.mime,
        });
        await uploadSupplierArtifact(projectId, {
          supplierId: item.supplier.id,
          artifactType: item.type,
          sourceLanguage: item.lang,
          file: sampleFile,
        });
        uploadedCount += 1;
      }

      setSuccessMsg(
        uploadedCount > 0
          ? `Loaded and analyzed ${uploadedCount} sample supplier file(s).`
          : "All sample demo files are already uploaded for this project."
      );
      await onUpdated();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load sample files"
      );
    } finally {
      setLoadingSample(null);
    }
  };

  const supplierMap = new Map(suppliers.map((s) => [s.id, s]));
  const supplierArtifacts = artifacts.filter((a) => a.supplier_id !== null);
  const detectedPreview = file ? detectArtifactType(file) : null;
  const hasApparelDemoSuppliers = suppliers.some(
    (s) => s.slug === "kaveri-knitwear-mills"
  );
  const hasLiveDiscoveredSuppliers = suppliers.some(
    (s) =>
      s.source_type === "live_web_discovery" ||
      s.profile_metadata?.source_type === "live_web_discovery"
  );

  return (
    <div className="space-y-6">
      {/* Header Row with Discover Real Suppliers + Add Supplier */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            {hasApparelDemoSuppliers
              ? "Demo Preset Tiruppur suppliers & project suppliers · Select a supplier to upload a quote"
              : `${category} suppliers for this project · Discover real Indian suppliers or add one manually`}
          </p>

          <div className="flex flex-wrap items-center gap-2">
            {hasLiveDiscoveredSuppliers && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-muted-foreground"
                disabled={discovering}
                onClick={() => void handleDiscoverSuppliers(true)}
                title="Re-run web search and refresh discovered suppliers"
              >
                <RefreshCw
                  className={`size-3.5 ${discovering ? "animate-spin" : ""}`}
                />
                Refresh Discovery
              </Button>
            )}

            <Button
              type="button"
              size="sm"
              disabled={discovering}
              onClick={() => void handleDiscoverSuppliers(false)}
            >
              <Compass className="size-3.5" />
              {discovering ? "Discovering..." : "Discover Real Suppliers"}
            </Button>

            <Dialog open={addOpen} onOpenChange={setAddOpen}>
              <DialogTrigger
                render={
                  <Button variant="outline" size="sm" className="border-border" />
                }
              >
                <Plus className="size-3.5" />
                Add Supplier
              </DialogTrigger>
              <DialogContent className="sm:max-w-md">
                <DialogHeader>
                  <DialogTitle>Add Supplier</DialogTitle>
                  <DialogDescription>
                    Add an Indian manufacturer or trading company for this project.
                  </DialogDescription>
                </DialogHeader>
                <form
                  onSubmit={(e) => void handleAddSupplier(e)}
                  className="space-y-4"
                >
                  <div className="space-y-1.5">
                    <Label htmlFor="sup-name">Supplier Name</Label>
                    <Input
                      id="sup-name"
                      required
                      value={supName}
                      onChange={(e) => setSupName(e.target.value)}
                      placeholder="e.g. Deccan Boxworks Pvt. Ltd."
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="sup-cluster">City / Cluster</Label>
                    <Input
                      id="sup-cluster"
                      required
                      value={supCluster}
                      onChange={(e) => setSupCluster(e.target.value)}
                      placeholder="e.g. Pune, Maharashtra"
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="sup-type">Type</Label>
                      <select
                        id="sup-type"
                        className="flex h-8 w-full rounded-lg border border-border bg-card px-2 text-xs"
                        value={supType}
                        onChange={(e) =>
                          setSupType(
                            e.target.value as
                              | "direct_manufacturer"
                              | "trading_company"
                          )
                        }
                      >
                        <option value="direct_manufacturer">Manufacturer</option>
                        <option value="trading_company">Trader</option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="sup-lang">Language</Label>
                      <select
                        id="sup-lang"
                        className="flex h-8 w-full rounded-lg border border-border bg-card px-2 text-xs"
                        value={supLang}
                        onChange={(e) =>
                          setSupLang(e.target.value as SupportedLanguageCode)
                        }
                      >
                        <option value="hi-IN">Hindi (hi-IN)</option>
                        <option value="ta-IN">Tamil (ta-IN)</option>
                        <option value="gu-IN">Gujarati (gu-IN)</option>
                        <option value="ml-IN">Malayalam (ml-IN)</option>
                        <option value="en-IN">English (en-IN)</option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="sup-moq">MOQ</Label>
                      <Input
                        id="sup-moq"
                        type="number"
                        min={1}
                        value={supMoq}
                        onChange={(e) => setSupMoq(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="sup-gstin">GSTIN (Optional)</Label>
                    <Input
                      id="sup-gstin"
                      maxLength={15}
                      value={supGstin}
                      onChange={(e) => setSupGstin(e.target.value.toUpperCase())}
                      placeholder="15-character GSTIN (checksum validated)"
                    />
                  </div>
                  {addError && (
                    <p className="text-xs text-rose-600">{addError}</p>
                  )}
                  <DialogFooter>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setAddOpen(false)}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" disabled={addingSupplier}>
                      {addingSupplier ? "Adding..." : "Add Supplier"}
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          </div>
        </div>

        {discoveryNotice && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3.5 py-2.5 text-xs text-foreground/85">
            <span>{discoveryNotice.message}</span>
            {discoveryNotice.isCached && (
              <button
                type="button"
                disabled={discovering}
                onClick={() => void handleDiscoverSuppliers(true)}
                className="font-medium text-foreground underline-offset-4 hover:underline"
              >
                Force Refresh
              </button>
            )}
          </div>
        )}

        {discoveryError && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
            {discoveryError}
          </div>
        )}

        {suppliers.length === 0 ? (
          <Card className="border-dashed border-border bg-card shadow-2xs">
            <CardContent className="flex flex-col items-center gap-3 p-8 text-center">
              <p className="text-sm font-medium text-foreground">
                No suppliers added to this {category} project yet
              </p>
              <p className="max-w-md text-xs text-muted-foreground">
                Run live Indian supplier discovery for your active spec or add a
                factory manually to start uploading quotes.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  size="sm"
                  disabled={discovering}
                  onClick={() => void handleDiscoverSuppliers(false)}
                >
                  <Compass className="size-3.5" />
                  {discovering ? "Discovering..." : "Discover Real Suppliers"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="border-border"
                  onClick={() => setAddOpen(true)}
                >
                  <Plus className="size-3.5" />
                  Add Supplier
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-3">
            {suppliers.map((sup) => {
              const isSelected = activeSupplierId === sup.id;
              const isDiscovered =
                sup.source_type === "live_web_discovery" ||
                sup.profile_metadata?.source_type === "live_web_discovery";
              const isDemoPreset =
                sup.project_id == null ||
                sup.profile_metadata?.is_demo_data === true;
              const sourceUrl =
                sup.source_url ??
                (typeof sup.profile_metadata?.source_url === "string"
                  ? sup.profile_metadata.source_url
                  : null);
              const capabilities =
                sup.claimed_capabilities ??
                (typeof sup.profile_metadata?.claimed_capabilities === "string"
                  ? sup.profile_metadata.claimed_capabilities
                  : null);
              const hasValidGstin = sup.verification_badges.some(
                (b) => b.label === "GST Format Valid"
              );
              const credSummary = getCredibilitySummary(sup);

              return (
                <Card
                  key={sup.id}
                  onClick={() => setSelectedSupplierId(sup.id)}
                  className={`cursor-pointer border-border bg-card transition-all shadow-2xs ${
                    isSelected
                      ? "border-primary ring-1 ring-primary"
                      : "hover:border-border"
                  }`}
                >
                  <CardHeader className="space-y-1.5 pb-2">
                    <div className="flex items-start justify-between gap-2">
                      <CardTitle className="text-sm font-semibold leading-snug text-foreground">
                        {sup.name}
                      </CardTitle>
                      {!isDemoPreset && (
                        <button
                          type="button"
                          disabled={removingId === sup.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleRemoveSupplier(sup.id);
                          }}
                          className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-rose-50 hover:text-rose-600"
                          title="Remove supplier from shortlist"
                        >
                          <Trash2 className="size-3" />
                          {removingId === sup.id ? "..." : "Remove"}
                        </button>
                      )}
                    </div>
                    <CardDescription className="text-xs text-muted-foreground">
                      {sup.cluster}
                    </CardDescription>
                    {isDiscovered && capabilities && (
                      <p className="line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                        {capabilities}
                      </p>
                    )}
                  </CardHeader>
                  <CardContent className="space-y-2.5 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant="outline"
                        className="border-border bg-secondary/50 text-[11px] font-medium text-foreground/85"
                      >
                        {formatSupplierType(sup.supplier_type)}
                      </Badge>

                      {isDemoPreset ? (
                        <Badge
                          variant="outline"
                          className="border-border bg-secondary text-[11px] font-medium text-foreground/85"
                        >
                          Demo Preset
                        </Badge>
                      ) : isDiscovered ? (
                        <Badge
                          variant="outline"
                          className="border-amber-200 bg-amber-50 text-[11px] font-medium text-amber-800"
                        >
                          Web Listing
                        </Badge>
                      ) : hasValidGstin ? (
                        <Badge
                          variant="outline"
                          className="border-border bg-secondary/50 text-[11px] font-medium text-foreground/85"
                        >
                          Buyer Added
                        </Badge>
                      ) : (
                        <Badge
                          variant="outline"
                          className="border-border bg-secondary/50 text-[11px] font-medium text-muted-foreground"
                        >
                          Buyer Added
                        </Badge>
                      )}

                      <Badge
                        variant="outline"
                        className={`text-[11px] font-medium ${credSummary.pillClassName}`}
                      >
                        {credSummary.pillLabel}
                      </Badge>
                      <Badge
                        variant="outline"
                        className="border-border bg-secondary/40 font-mono text-[10px] font-medium text-foreground/80"
                      >
                        {
                          LANGUAGE_ROUTING[
                            normalizeLanguageCode(sup.preferred_language)
                          ].shortLabel
                        }
                      </Badge>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        {sourceUrl ? (
                          <a
                            href={sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 font-medium text-foreground/85 underline-offset-4 hover:text-foreground hover:underline"
                          >
                            View Source
                            <ExternalLink className="size-3" />
                          </a>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">
                            {isDemoPreset ? "Tiruppur preset" : "Manual entry"}
                          </span>
                        )}
                        {sup.stated_moq != null && (
                          <span className="text-[11px] font-medium text-muted-foreground">
                            · MOQ {sup.stated_moq}
                          </span>
                        )}
                      </div>

                      {onOpenCredibility && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenCredibility(sup);
                          }}
                          className="rounded-md border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-foreground/85 transition-colors hover:border-border hover:bg-secondary/60 hover:text-foreground"
                        >
                          Trust Profile
                        </button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Upload & Uploaded Artifacts */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="h-fit border-border bg-card shadow-2xs lg:col-span-5">
          <CardHeader>
            <CardTitle className="text-base font-semibold text-foreground">
              Upload Quote or Voice Note
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              PDFs, images, and regional voice notes are automatically detected,
              screened, and extracted against your spec.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="upload-supplier" className="text-xs text-foreground/85">
                Supplier
              </Label>
              <select
                id="upload-supplier"
                className="flex h-8 w-full rounded-lg border border-border bg-card px-2.5 text-sm outline-none focus:border-primary"
                value={activeSupplierId}
                onChange={(e) => setSelectedSupplierId(e.target.value)}
                disabled={suppliers.length === 0}
              >
                {suppliers.length === 0 ? (
                  <option value="">Add a supplier first</option>
                ) : (
                  suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))
                )}
              </select>
            </div>

            {textMode ? (
              <div className="space-y-2">
                <Label htmlFor="msg-body" className="text-xs text-foreground/85">
                  Supplier Message
                </Label>
                <Textarea
                  id="msg-body"
                  rows={4}
                  className="border-border"
                  value={textBody}
                  onChange={(e) => setTextBody(e.target.value)}
                  placeholder="Paste supplier quote text in Hindi, Tamil, Gujarati, or English..."
                />
              </div>
            ) : (
              <div
                {...getRootProps()}
                className={`cursor-pointer rounded-lg border border-dashed p-5 text-center transition-colors ${
                  isDragActive
                    ? "border-primary bg-secondary/60"
                    : "border-border hover:border-primary/50 hover:bg-secondary/40"
                }`}
              >
                <input {...getInputProps()} />
                <div className="flex flex-col items-center gap-1.5">
                  {file ? (
                    <>
                      {detectedPreview === "voice_note" ? (
                        <Mic className="size-4 text-foreground/85" />
                      ) : (
                        <FileText className="size-4 text-foreground/85" />
                      )}
                      <p className="text-xs font-medium text-foreground">
                        {file.name}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {detectedPreview === "voice_note"
                          ? "Voice note detected"
                          : detectedPreview === "quotation_image"
                            ? "Image quote detected"
                            : "PDF quote detected"}{" "}
                        · {(file.size / 1024).toFixed(1)} KB
                      </p>
                    </>
                  ) : (
                    <>
                      <Upload className="size-4 text-muted-foreground" />
                      <p className="text-xs font-medium text-foreground/85">
                        Drop PDF, image, or audio file here
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Auto-detects PDF/Image vs. Audio
                      </p>
                    </>
                  )}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setTextMode((prev) => !prev)}
                className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                {textMode ? "Upload a file instead" : "Or paste a text message"}
              </button>

              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  className="size-3.5 rounded border-border accent-primary"
                  checked={uploadAsCertificate}
                  onChange={(e) => {
                    setUploadAsCertificate(e.target.checked);
                    if (e.target.checked) setTextMode(false);
                  }}
                />
                <span>Certificate PDF (ISO / GOTS / OEKO-TEX / IEC / GST)</span>
              </label>

              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  className="size-3.5 rounded border-border accent-primary"
                  checked={isRevision}
                  onChange={(e) => setIsRevision(e.target.checked)}
                />
                <span>Revised quote (supersedes earlier)</span>
              </label>
            </div>

            <div className="space-y-2 rounded-lg border border-border bg-secondary/30 p-3">
              <p className="text-[11px] font-medium text-foreground/85">
                Record Live Supplier Voice Note (Saaras v4)
              </p>
              <VoiceRecorderButton
                disabled={!activeSupplierId || uploading || loadingSample !== null}
                defaultLanguage={activeSupplierPreferredLang}
                idleLabel="Record Voice"
                onRecordingComplete={handleLiveSupplierVoiceNote}
              />
            </div>

            {successMsg && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                {successMsg}
              </div>
            )}
            {errorMsg && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                {errorMsg}
              </div>
            )}

            <div className="flex flex-col gap-2">
              <Button
                className="w-full"
                onClick={() => void handleUpload()}
                disabled={
                  !activeSupplierId ||
                  uploading ||
                  loadingSample !== null ||
                  (textMode ? !textBody.trim() : !file)
                }
              >
                {uploading ? "Analyzing..." : "Upload & Analyze"}
              </Button>
              {hasApparelDemoSuppliers && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full border-border"
                  onClick={() => void handleLoadSampleDemoFiles()}
                  disabled={uploading || loadingSample !== null}
                >
                  <Sparkles className="size-3.5" />
                  {loadingSample ?? "Load Sample Demo Files"}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Clean Uploaded Quotes Feed */}
        <Card className="border-border bg-card shadow-2xs lg:col-span-7">
          <CardHeader>
            <CardTitle className="text-base font-semibold text-foreground">
              Uploaded Quotes &amp; Notes ({supplierArtifacts.length})
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Extracted terms and translated messages linked to original files.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {supplierArtifacts.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
                No quotes uploaded yet. Drop a supplier PDF, voice note, or text
                message on the left.
              </div>
            ) : (
              supplierArtifacts.map((art) => {
                const supplier = art.supplier_id
                  ? supplierMap.get(art.supplier_id)
                  : undefined;
                const isFlagged = art.guardrail_status !== "safe";
                const techMap =
                  (art.extracted_fields?.technical_values as
                    | Record<string, unknown>
                    | undefined) ?? {};
                const flatBadges: Array<[string, unknown]> = [];
                for (const [k, v] of Object.entries(art.extracted_fields)) {
                  if (
                    k === "currency" ||
                    k === "supplier_name" ||
                    k === "technical_values" ||
                    (k === "exclusions" && Array.isArray(v) && v.length === 0)
                  ) {
                    continue;
                  }
                  flatBadges.push([k, v]);
                }
                for (const [tk, tv] of Object.entries(techMap)) {
                  if (!flatBadges.some(([k]) => k === tk)) {
                    flatBadges.push([tk, tv]);
                  }
                }

                return (
                  <div
                    key={art.id}
                    className={`space-y-2.5 rounded-lg border p-3.5 ${
                      isFlagged
                        ? "border-rose-200 bg-rose-50/40"
                        : "border-border bg-card"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium text-foreground">
                          {art.filename}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {supplier?.name ?? "Supplier"}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {art.artifact_type === "certificate" && (
                          <Badge
                            variant="outline"
                            className="border-border bg-secondary/50 text-foreground/85"
                          >
                            Certificate
                          </Badge>
                        )}
                        {art.superseded_by_id && (
                          <Badge
                            variant="outline"
                            className="border-border bg-secondary text-muted-foreground"
                          >
                            Superseded
                          </Badge>
                        )}
                        <Badge
                          variant="outline"
                          className={
                            isFlagged
                              ? "gap-1 border-rose-200 bg-rose-50 text-rose-700"
                              : "gap-1 border-emerald-200 bg-emerald-50 text-emerald-700"
                          }
                        >
                          {isFlagged ? (
                            <ShieldAlert className="size-3" />
                          ) : (
                            <ShieldCheck className="size-3" />
                          )}
                          {isFlagged ? "Blocked" : "Verified Safe"}
                        </Badge>
                        {onSelectCitation && (
                          <Button
                            size="xs"
                            variant="outline"
                            className="border-border"
                            onClick={() => onSelectCitation(art)}
                          >
                            View Evidence
                          </Button>
                        )}
                      </div>
                    </div>

                    {art.translated_text &&
                      art.translated_text !== art.raw_text && (
                        <p className="rounded-md bg-secondary/50 px-2.5 py-2 text-xs text-foreground/85">
                          {art.translated_text.slice(0, 220)}
                          {art.translated_text.length > 220 ? "…" : ""}
                        </p>
                      )}

                    {Boolean(
                      art.guardrail_details?.revision_diff &&
                        typeof art.guardrail_details.revision_diff === "object" &&
                        Object.keys(
                          art.guardrail_details.revision_diff as Record<string, unknown>
                        ).length > 0
                    ) && (
                      <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-border bg-secondary/50 px-2.5 py-1.5 text-[11px] text-foreground/85">
                        <span className="font-medium">Revision changes:</span>
                        {Object.entries(
                          art.guardrail_details.revision_diff as Record<
                            string,
                            { from: unknown; to: unknown }
                          >
                        ).map(([k, diff]) => (
                          <Badge
                            key={k}
                            variant="outline"
                            className="border-border bg-card text-[11px] font-normal"
                          >
                            {humanizeField(k)}: {String(diff.from)} →{" "}
                            {String(diff.to)}
                          </Badge>
                        ))}
                      </div>
                    )}

                    {!isFlagged && (
                      <div className="flex flex-wrap gap-1.5">
                        {flatBadges.map(([k, v]) => {
                          const isMissing = v === MISSING_VALUE || v === null;
                          return (
                            <Badge
                              key={k}
                              variant="outline"
                              className={`text-[11px] font-normal ${
                                isMissing
                                  ? "border-amber-200 bg-amber-50 text-amber-800"
                                  : "border-border bg-secondary/50 text-foreground/85"
                              }`}
                            >
                              {humanizeField(k)}: {formatFieldValue(k, v)}
                            </Badge>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
