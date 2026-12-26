"use client";

import { useCallback, useState } from "react";
import { useDropzone } from "react-dropzone";
import {
  FileText,
  Mic,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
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
import {
  Artifact,
  MISSING_VALUE,
  Supplier,
  createSupplier,
  uploadSupplierArtifact,
} from "@/lib/api";
import { formatFieldValue, humanizeField } from "@/lib/labels";

interface SuppliersUploadsTabProps {
  projectId: string;
  category: string;
  suppliers: Supplier[];
  artifacts: Artifact[];
  onUpdated: () => Promise<void>;
  onSelectCitation?: (artifact: Artifact) => void;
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
}: SuppliersUploadsTabProps) {
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(
    suppliers[0]?.id ?? ""
  );
  const [file, setFile] = useState<File | null>(null);
  const [textMode, setTextMode] = useState<boolean>(false);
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
  const [supLang, setSupLang] = useState<"hi" | "ta" | "gu" | "en">("hi");
  const [supMoq, setSupMoq] = useState("500");
  const [addingSupplier, setAddingSupplier] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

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
      });
      setSelectedSupplierId(created.id);
      setSupName("");
      setSupCluster("");
      setSupMoq("500");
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

  const handleUpload = async () => {
    if (!activeSupplierId) return;
    setUploading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const detectedType: DetectedArtifactType = textMode
        ? "text_message"
        : file
          ? detectArtifactType(file)
          : "quotation_pdf";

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

  return (
    <div className="space-y-6">
      {/* Header Row with + Add Supplier */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-zinc-500">
            {hasApparelDemoSuppliers
              ? "Curated Tiruppur demo suppliers & project suppliers · Select a supplier to upload a quote"
              : `${category} suppliers for this project`}
          </p>

          <Dialog open={addOpen} onOpenChange={setAddOpen}>
            <DialogTrigger
              render={
                <Button variant="outline" size="sm" className="border-zinc-200" />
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
                      className="flex h-8 w-full rounded-lg border border-zinc-200 bg-white px-2 text-xs"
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
                      className="flex h-8 w-full rounded-lg border border-zinc-200 bg-white px-2 text-xs"
                      value={supLang}
                      onChange={(e) =>
                        setSupLang(
                          e.target.value as "hi" | "ta" | "gu" | "en"
                        )
                      }
                    >
                      <option value="hi">Hindi</option>
                      <option value="ta">Tamil</option>
                      <option value="gu">Gujarati</option>
                      <option value="en">English</option>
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

        {suppliers.length === 0 ? (
          <Card className="border-dashed border-zinc-300 bg-white shadow-2xs">
            <CardContent className="flex flex-col items-center gap-2 p-8 text-center">
              <p className="text-sm font-medium text-zinc-800">
                No suppliers added to this {category} project yet
              </p>
              <p className="text-xs text-zinc-500">
                Add a supplier above to start uploading PDF quotes or voice
                notes.
              </p>
              <Button size="sm" onClick={() => setAddOpen(true)}>
                <Plus className="size-3.5" />
                Add Supplier
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-3">
            {suppliers.map((sup) => {
              const isSelected = activeSupplierId === sup.id;
              const gstBadge =
                sup.verification_badges.find(
                  (b) => b.status === "verified_demo"
                )?.label ?? "Buyer Added";
              return (
                <Card
                  key={sup.id}
                  onClick={() => setSelectedSupplierId(sup.id)}
                  className={`cursor-pointer border-zinc-200 bg-white transition-all shadow-2xs ${
                    isSelected
                      ? "border-zinc-900 ring-1 ring-zinc-900"
                      : "hover:border-zinc-300"
                  }`}
                >
                  <CardHeader className="space-y-1.5 pb-2">
                    <CardTitle className="text-sm font-semibold text-zinc-900">
                      {sup.name}
                    </CardTitle>
                    <CardDescription className="text-xs text-zinc-500">
                      {sup.cluster}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant="outline"
                        className="border-zinc-200 bg-zinc-50 text-[11px] font-medium text-zinc-700"
                      >
                        {sup.supplier_type === "direct_manufacturer"
                          ? "Manufacturer"
                          : "Trading Co."}
                      </Badge>
                      <Badge
                        variant="outline"
                        className="border-emerald-200 bg-emerald-50 text-[11px] font-medium text-emerald-700"
                      >
                        {gstBadge.replace(" (Demo)", "")}
                      </Badge>
                    </div>
                    <span className="text-xs font-medium text-zinc-600">
                      MOQ {sup.stated_moq}
                    </span>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Upload & Uploaded Artifacts */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="h-fit border-zinc-200 bg-white shadow-2xs lg:col-span-5">
          <CardHeader>
            <CardTitle className="text-base font-semibold text-zinc-900">
              Upload Quote or Voice Note
            </CardTitle>
            <CardDescription className="text-xs text-zinc-500">
              PDFs, images, and regional voice notes are automatically detected,
              screened, and extracted against your spec.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="upload-supplier" className="text-xs text-zinc-700">
                Supplier
              </Label>
              <select
                id="upload-supplier"
                className="flex h-8 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-sm outline-none focus:border-zinc-400"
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
                <Label htmlFor="msg-body" className="text-xs text-zinc-700">
                  Supplier Message
                </Label>
                <Textarea
                  id="msg-body"
                  rows={4}
                  className="border-zinc-200"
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
                    ? "border-zinc-900 bg-zinc-50"
                    : "border-zinc-300 hover:border-zinc-400 hover:bg-zinc-50/50"
                }`}
              >
                <input {...getInputProps()} />
                <div className="flex flex-col items-center gap-1.5">
                  {file ? (
                    <>
                      {detectedPreview === "voice_note" ? (
                        <Mic className="size-4 text-zinc-700" />
                      ) : (
                        <FileText className="size-4 text-zinc-700" />
                      )}
                      <p className="text-xs font-medium text-zinc-900">
                        {file.name}
                      </p>
                      <p className="text-[11px] text-zinc-500">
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
                      <Upload className="size-4 text-zinc-400" />
                      <p className="text-xs font-medium text-zinc-700">
                        Drop PDF, image, or audio file here
                      </p>
                      <p className="text-[11px] text-zinc-400">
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
                className="text-xs font-medium text-zinc-500 underline-offset-4 hover:text-zinc-900 hover:underline"
              >
                {textMode ? "Upload a file instead" : "Or paste a text message"}
              </button>

              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-zinc-600">
                <input
                  type="checkbox"
                  className="size-3.5 rounded border-zinc-300 accent-zinc-900"
                  checked={isRevision}
                  onChange={(e) => setIsRevision(e.target.checked)}
                />
                <span>Revised quote (supersedes earlier)</span>
              </label>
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
                  className="w-full border-zinc-200"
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
        <Card className="border-zinc-200 bg-white shadow-2xs lg:col-span-7">
          <CardHeader>
            <CardTitle className="text-base font-semibold text-zinc-900">
              Uploaded Quotes &amp; Notes ({supplierArtifacts.length})
            </CardTitle>
            <CardDescription className="text-xs text-zinc-500">
              Extracted terms and translated messages linked to original files.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {supplierArtifacts.length === 0 ? (
              <div className="rounded-lg border border-dashed border-zinc-200 p-8 text-center text-xs text-zinc-500">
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
                        : "border-zinc-200 bg-white"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium text-zinc-900">
                          {art.filename}
                        </p>
                        <p className="text-xs text-zinc-500">
                          {supplier?.name ?? "Supplier"}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {art.superseded_by_id && (
                          <Badge
                            variant="outline"
                            className="border-zinc-200 bg-zinc-100 text-zinc-500"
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
                            className="border-zinc-200"
                            onClick={() => onSelectCitation(art)}
                          >
                            View Evidence
                          </Button>
                        )}
                      </div>
                    </div>

                    {art.translated_text &&
                      art.translated_text !== art.raw_text && (
                        <p className="rounded-md bg-zinc-50 px-2.5 py-2 text-xs text-zinc-700">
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
                      <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-[11px] text-zinc-700">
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
                            className="border-zinc-200 bg-white text-[11px] font-normal"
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
                                  : "border-zinc-200 bg-zinc-50 text-zinc-700"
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
