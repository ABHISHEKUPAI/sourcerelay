"use client";

import { useCallback, useState } from "react";
import { useDropzone } from "react-dropzone";
import {
  Building2,
  FileText,
  Info,
  Mic,
  ShieldAlert,
  ShieldCheck,
  Store,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Artifact,
  MISSING_VALUE,
  Supplier,
  uploadSupplierArtifact,
} from "@/lib/api";

interface SuppliersUploadsTabProps {
  projectId: string;
  suppliers: Supplier[];
  artifacts: Artifact[];
  onUpdated: () => Promise<void>;
  onSelectCitation?: (artifact: Artifact) => void;
}

export function SuppliersUploadsTab({
  projectId,
  suppliers,
  artifacts,
  onUpdated,
  onSelectCitation,
}: SuppliersUploadsTabProps) {
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(
    suppliers[0]?.id ?? ""
  );
  const [artifactType, setArtifactType] = useState<
    "quotation_pdf" | "quotation_image" | "voice_note" | "text_message"
  >("quotation_pdf");
  const [sourceLanguage, setSourceLanguage] = useState<string>("unknown");
  const [textBody, setTextBody] = useState<string>("");
  const [filenameOverride, setFilenameOverride] = useState<string>("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const onDrop = useCallback((accepted: File[]) => {
    const picked = accepted[0];
    if (!picked) return;
    setFile(picked);
    const lower = picked.name.toLowerCase();
    if (/\.(wav|mp3|ogg|m4a|webm)$/.test(lower)) {
      setArtifactType("voice_note");
      setSourceLanguage("hi-IN");
    } else if (lower.endsWith(".pdf")) {
      setArtifactType("quotation_pdf");
      setSourceLanguage("en-IN");
    } else if (/\.(png|jpg|jpeg|webp)$/.test(lower)) {
      setArtifactType("quotation_image");
      setSourceLanguage("en-IN");
    } else {
      setArtifactType("text_message");
    }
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

  const activeSupplierId = selectedSupplierId || suppliers[0]?.id || "";

  const handleUpload = async () => {
    if (!activeSupplierId) return;
    setUploading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const artifact = await uploadSupplierArtifact(projectId, {
        supplierId: activeSupplierId,
        artifactType,
        sourceLanguage,
        textBody: artifactType === "text_message" ? textBody : undefined,
        filename: filenameOverride || undefined,
        file,
      });
      setFile(null);
      setTextBody("");
      setFilenameOverride("");
      setSuccessMsg(
        artifact.guardrail_status === "flagged_injection"
          ? `Quarantined "${artifact.filename}": sarvam-prism flagged prompt injection.`
          : `Ingested "${artifact.filename}" (${artifact.guardrail_status}) and updated compliance matrix.`
      );
      await onUpdated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const supplierMap = new Map(suppliers.map((s) => [s.id, s]));
  const supplierArtifacts = artifacts.filter((a) => a.supplier_id !== null);

  return (
    <div className="space-y-6">
      {/* Explicit Demo Dataset Banner */}
      <div className="flex items-start gap-3 rounded-lg border border-blue-200 bg-blue-50/70 p-3.5 text-sm text-blue-950">
        <Info className="mt-0.5 size-4 shrink-0 text-blue-700" />
        <div>
          <p className="font-medium">
            Curated Tiruppur Demonstration Supplier Directory
          </p>
          <p className="text-xs text-blue-900/80">
            Profiles and verification badges below are demonstration dataset
            records (never live government or physical factory audits).
          </p>
        </div>
      </div>

      {/* 3 Curated Tiruppur Suppliers */}
      <div className="grid gap-4 md:grid-cols-3">
        {suppliers.map((sup) => {
          const isSelected = activeSupplierId === sup.id;
          return (
            <Card
              key={sup.id}
              onClick={() => setSelectedSupplierId(sup.id)}
              className={`cursor-pointer transition-all ${
                isSelected
                  ? "border-primary ring-2 ring-primary/20"
                  : "hover:border-primary/40"
              }`}
            >
              <CardHeader className="space-y-2 pb-3">
                <div className="flex items-center justify-between gap-2">
                  <Badge
                    variant={
                      sup.supplier_type === "direct_manufacturer"
                        ? "default"
                        : "secondary"
                    }
                    className="gap-1"
                  >
                    {sup.supplier_type === "direct_manufacturer" ? (
                      <Building2 className="size-3" />
                    ) : (
                      <Store className="size-3" />
                    )}
                    {sup.supplier_type === "direct_manufacturer"
                      ? "Direct Manufacturer"
                      : "Trading Company"}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    MOQ {sup.stated_moq}
                  </span>
                </div>
                <CardTitle className="text-base">{sup.name}</CardTitle>
                <CardDescription className="text-xs">
                  {sup.cluster}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {sup.verification_badges.map((b) => (
                    <Badge
                      key={b.label}
                      variant="outline"
                      className={`text-[11px] ${
                        b.status === "verified_demo"
                          ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                          : b.status === "pending_demo"
                            ? "border-amber-300 bg-amber-50 text-amber-900"
                            : "border-zinc-300 bg-zinc-100 text-zinc-800"
                      }`}
                    >
                      {b.label}
                    </Badge>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  {sup.specialties.join(" · ")}
                </p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Upload & Artifact Feed */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Upload className="size-4 text-primary" />
              Upload Supplier Quote or Voice Note
            </CardTitle>
            <CardDescription>
              Files run through <code className="font-mono text-xs">sarvam-prism</code>{" "}
              guardrail before <code className="font-mono text-xs">sarvam-vision-v1</code>{" "}
              / <code className="font-mono text-xs">saaras:v4</code> extraction.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="upload-supplier">Target Supplier</Label>
              <select
                id="upload-supplier"
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs"
                value={activeSupplierId}
                onChange={(e) => setSelectedSupplierId(e.target.value)}
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.supplier_type.replace("_", " ")})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="upload-type">Artifact Type</Label>
                <select
                  id="upload-type"
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs"
                  value={artifactType}
                  onChange={(e) =>
                    setArtifactType(
                      e.target.value as
                        | "quotation_pdf"
                        | "quotation_image"
                        | "voice_note"
                        | "text_message"
                    )
                  }
                >
                  <option value="quotation_pdf">Quotation PDF</option>
                  <option value="quotation_image">Quotation Image</option>
                  <option value="voice_note">Hindi/Hinglish Voice Note</option>
                  <option value="text_message">Supplier Message / Email</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="upload-lang">Source Language</Label>
                <select
                  id="upload-lang"
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs"
                  value={sourceLanguage}
                  onChange={(e) => setSourceLanguage(e.target.value)}
                >
                  <option value="unknown">Auto-detect</option>
                  <option value="hi-IN">Hindi (hi-IN)</option>
                  <option value="en-IN">English (en-IN)</option>
                  <option value="ta-IN">Tamil (ta-IN)</option>
                </select>
              </div>
            </div>

            {artifactType === "text_message" ? (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="msg-filename">Message Label</Label>
                  <Input
                    id="msg-filename"
                    value={filenameOverride}
                    onChange={(e) => setFilenameOverride(e.target.value)}
                    placeholder="whatsapp_update.txt"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="msg-body">Supplier Message (Hindi / English)</Label>
                  <Textarea
                    id="msg-body"
                    rows={4}
                    value={textBody}
                    onChange={(e) => setTextBody(e.target.value)}
                    placeholder="Paste supplier WhatsApp/email quote or prompt-injection test..."
                  />
                </div>
              </div>
            ) : (
              <div
                {...getRootProps()}
                className={`cursor-pointer rounded-lg border-2 border-dashed p-5 text-center transition-colors ${
                  isDragActive
                    ? "border-primary bg-primary/5"
                    : "border-border hover:border-primary/50"
                }`}
              >
                <input {...getInputProps()} />
                <div className="flex flex-col items-center gap-1.5">
                  {file ? (
                    <>
                      {artifactType === "voice_note" ? (
                        <Mic className="size-5 text-primary" />
                      ) : (
                        <FileText className="size-5 text-primary" />
                      )}
                      <p className="text-sm font-medium">{file.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {(file.size / 1024).toFixed(1)} KB · Click or drop to replace
                      </p>
                    </>
                  ) : (
                    <>
                      <Upload className="size-5 text-muted-foreground" />
                      <p className="text-sm font-medium">
                        Drop supplier PDF, image, or audio file here
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Multipart upload directly to FastAPI
                      </p>
                    </>
                  )}
                </div>
              </div>
            )}

            {successMsg && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                {successMsg}
              </div>
            )}
            {errorMsg && (
              <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
                {errorMsg}
              </div>
            )}

            <Button
              className="w-full"
              onClick={() => void handleUpload()}
              disabled={
                uploading ||
                (artifactType === "text_message" ? !textBody.trim() : !file)
              }
            >
              {uploading ? "Ingesting via Sarvam AI..." : "Upload & Analyze"}
            </Button>
          </CardContent>
        </Card>

        {/* Ingested Artifacts List */}
        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle className="text-base">
              Ingested Supplier Artifacts ({supplierArtifacts.length})
            </CardTitle>
            <CardDescription>
              Original transcripts/OCR are preserved alongside English
              translations and extracted evidence fields.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {supplierArtifacts.length === 0 ? (
              <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                No supplier artifacts uploaded yet. Select a supplier and upload a
                quotation PDF or Hindi voice note to populate the evidence matrix.
              </p>
            ) : (
              supplierArtifacts.map((art) => {
                const supplier = art.supplier_id
                  ? supplierMap.get(art.supplier_id)
                  : undefined;
                const isFlagged = art.guardrail_status !== "safe";
                return (
                  <div
                    key={art.id}
                    className={`space-y-2.5 rounded-lg border p-3.5 ${
                      isFlagged ? "border-destructive/50 bg-destructive/5" : ""
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium">{art.filename}</p>
                        <p className="text-xs text-muted-foreground">
                          {supplier?.name ?? "Unknown Supplier"} · {art.artifact_type}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge
                          variant={isFlagged ? "destructive" : "default"}
                          className="gap-1"
                        >
                          {isFlagged ? (
                            <ShieldAlert className="size-3" />
                          ) : (
                            <ShieldCheck className="size-3" />
                          )}
                          {isFlagged
                            ? "Quarantined (Prompt Injection)"
                            : "Prism Verified Safe"}
                        </Badge>
                        {onSelectCitation && (
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => onSelectCitation(art)}
                          >
                            Inspect Evidence
                          </Button>
                        )}
                      </div>
                    </div>

                    {art.raw_text && (
                      <div className="rounded bg-muted/40 p-2 text-xs">
                        <span className="font-medium text-muted-foreground">
                          Source ({art.source_language ?? "auto"}):{" "}
                        </span>
                        {art.raw_text.slice(0, 260)}
                        {art.raw_text.length > 260 ? "…" : ""}
                      </div>
                    )}

                    {art.translated_text &&
                      art.translated_text !== art.raw_text && (
                        <div className="rounded bg-muted/20 p-2 text-xs">
                          <span className="font-medium text-muted-foreground">
                            English (Mayura v1):{" "}
                          </span>
                          {art.translated_text.slice(0, 260)}
                          {art.translated_text.length > 260 ? "…" : ""}
                        </div>
                      )}

                    {!isFlagged && (
                      <div className="flex flex-wrap gap-1.5">
                        {Object.entries(art.extracted_fields).map(([k, v]) => {
                          if (k === "exclusions" && Array.isArray(v) && v.length === 0) {
                            return null;
                          }
                          const isMissing = v === MISSING_VALUE;
                          return (
                            <Badge
                              key={k}
                              variant={isMissing ? "outline" : "secondary"}
                              className={`font-mono text-[11px] ${
                                isMissing ? "border-amber-300 text-amber-800" : ""
                              }`}
                            >
                              {k}: {Array.isArray(v) ? v.join("; ") : String(v)}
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
