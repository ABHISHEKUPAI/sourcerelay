"use client";

import { useCallback, useState } from "react";
import { useDropzone } from "react-dropzone";
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  History,
  Mic,
  Save,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  MISSING_VALUE,
  ProductSpec,
  ProductSpecData,
  submitMultimodalIntake,
  updateProjectSpec,
} from "@/lib/api";

interface SpecIntakeTabProps {
  projectId: string;
  specs: ProductSpec[];
  activeVersion: number;
  rawIntakeText: string | null;
  onUpdated: () => Promise<void>;
}

function asInputValue(val: unknown): string {
  if (val === undefined || val === null || val === MISSING_VALUE) {
    return "";
  }
  if (typeof val === "object") {
    return JSON.stringify(val);
  }
  return String(val);
}

export function SpecIntakeTab({
  projectId,
  specs,
  activeVersion,
  rawIntakeText,
  onUpdated,
}: SpecIntakeTabProps) {
  const activeSpec =
    specs.find((s) => s.version === activeVersion) ?? specs[specs.length - 1];

  const [intakeText, setIntakeText] = useState(rawIntakeText ?? "");
  const [intakeFile, setIntakeFile] = useState<File | null>(null);
  const [intakeModality, setIntakeModality] = useState<
    "text" | "voice" | "pdf" | "image" | "multimodal"
  >("text");
  const [submittingIntake, setSubmittingIntake] = useState(false);
  const [savingSpec, setSavingSpec] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [formState, setFormState] = useState<ProductSpecData>(() =>
    activeSpec
      ? activeSpec.spec_data
      : {
          product_name: MISSING_VALUE,
          quantity: MISSING_VALUE,
          target_gsm: MISSING_VALUE,
          gsm_tolerance: MISSING_VALUE,
          cotton_pct: MISSING_VALUE,
          fabric_finish: MISSING_VALUE,
          fit_style: MISSING_VALUE,
          custom_neck_labels_included: MISSING_VALUE,
          size_distribution: MISSING_VALUE,
          incoterm: MISSING_VALUE,
          destination: MISSING_VALUE,
          target_unit_price_usd: MISSING_VALUE,
          max_lead_time_days: MISSING_VALUE,
          notes: "",
        }
  );
  const [sizeDistText, setSizeDistText] = useState<string>(
    activeSpec ? asInputValue(activeSpec.spec_data.size_distribution) : ""
  );

  const onDrop = useCallback((acceptedFiles: File[]) => {
    const file = acceptedFiles[0];
    if (!file) return;
    setIntakeFile(file);
    const lower = file.name.toLowerCase();
    if (/\.(wav|mp3|ogg|m4a|webm)$/.test(lower)) {
      setIntakeModality("voice");
    } else if (lower.endsWith(".pdf")) {
      setIntakeModality("pdf");
    } else {
      setIntakeModality("image");
    }
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    multiple: false,
    accept: {
      "application/pdf": [".pdf"],
      "image/*": [".png", ".jpg", ".jpeg", ".webp"],
      "audio/*": [".wav", ".mp3", ".ogg", ".m4a", ".webm"],
    },
  });

  const handleRunIntake = async () => {
    setSubmittingIntake(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const created = await submitMultimodalIntake(projectId, {
        rawText: intakeText,
        modality: intakeFile && intakeText.trim() ? "multimodal" : intakeModality,
        file: intakeFile,
      });
      setIntakeFile(null);
      setStatusMsg(
        `Generated ProductSpec v${created.version} via Sarvam AI (${created.missing_fields.length} missing fields flagged).`
      );
      await onUpdated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Intake parsing failed");
    } finally {
      setSubmittingIntake(false);
    }
  };

  const handleSaveNewVersion = async () => {
    setSavingSpec(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      let parsedSizeDist: Record<string, number> | "missing" = MISSING_VALUE;
      if (sizeDistText.trim()) {
        try {
          const obj = JSON.parse(sizeDistText.trim()) as Record<string, number>;
          if (obj && typeof obj === "object") {
            parsedSizeDist = obj;
          }
        } catch {
          throw new Error(
            'Size distribution must be valid JSON like {"S": 200, "M": 400, "L": 400} or blank for missing.'
          );
        }
      }

      const payload: ProductSpecData = {
        ...formState,
        size_distribution: parsedSizeDist,
      };
      const updated = await updateProjectSpec(projectId, {
        spec_data: payload,
        evidence: activeSpec?.evidence ?? {},
        created_by: "buyer_edit",
      });
      setStatusMsg(
        `Saved ProductSpec v${updated.version} and re-ran deterministic compliance checks.`
      );
      await onUpdated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save spec");
    } finally {
      setSavingSpec(false);
    }
  };

  const missingSet = new Set(activeSpec?.missing_fields ?? []);

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Left: Multimodal Buyer Intake */}
      <div className="space-y-4 lg:col-span-5">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="size-4 text-primary" />
              Multimodal Buyer Intake
            </CardTitle>
            <CardDescription>
              Submit text, voice note (Saaras v4), spec PDF, or reference image
              (Sarvam Vision v1). Sarvam 105B parses into a versioned spec and
              explicitly flags missing terms.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="intake-text">Buyer Requirements (Text)</Label>
              <Textarea
                id="intake-text"
                rows={4}
                value={intakeText}
                onChange={(e) => setIntakeText(e.target.value)}
                placeholder="e.g., 1,000 customised oversized cotton T-shirts, 220 GSM, 100% combed cotton, custom neck labels, delivered to London..."
              />
            </div>

            <div
              {...getRootProps()}
              className={`cursor-pointer rounded-lg border-2 border-dashed p-4 text-center transition-colors ${
                isDragActive
                  ? "border-primary bg-primary/5"
                  : "border-border hover:border-primary/50"
              }`}
            >
              <input {...getInputProps()} />
              <div className="flex flex-col items-center gap-1.5">
                {intakeFile ? (
                  <>
                    {intakeModality === "voice" ? (
                      <Mic className="size-5 text-primary" />
                    ) : (
                      <FileText className="size-5 text-primary" />
                    )}
                    <p className="text-sm font-medium">{intakeFile.name}</p>
                    <p className="text-xs text-muted-foreground">
                      Detected modality: {intakeModality} · Drop another to replace
                    </p>
                  </>
                ) : (
                  <>
                    <Upload className="size-5 text-muted-foreground" />
                    <p className="text-sm font-medium">
                      Drop buyer voice note, spec PDF, or image
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Optional · supports .pdf, .png/.jpg, .wav/.mp3/.m4a
                    </p>
                  </>
                )}
              </div>
            </div>

            <Button
              className="w-full"
              onClick={() => void handleRunIntake()}
              disabled={submittingIntake || (!intakeText.trim() && !intakeFile)}
            >
              {submittingIntake
                ? "Parsing via Sarvam AI..."
                : "Generate Next Spec Version"}
            </Button>
          </CardContent>
        </Card>

        {/* Version History */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <History className="size-4 text-primary" />
              Spec Version History
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {specs.map((spec) => (
              <div
                key={spec.id}
                className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm"
              >
                <div className="flex items-center gap-2">
                  <Badge variant={spec.is_active ? "default" : "outline"}>
                    v{spec.version}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {spec.created_by}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Badge
                    variant={
                      spec.missing_fields.length > 0 ? "secondary" : "default"
                    }
                  >
                    {spec.missing_fields.length} missing
                  </Badge>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Right: Structured Editable Spec (v1 -> v2) */}
      <div className="space-y-4 lg:col-span-7">
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                Active ProductSpec v{activeSpec?.version ?? 1}
                {missingSet.size > 0 ? (
                  <Badge variant="secondary" className="gap-1 bg-amber-100 text-amber-900">
                    <AlertTriangle className="size-3" />
                    {missingSet.size} Missing Fields
                  </Badge>
                ) : (
                  <Badge variant="default" className="gap-1">
                    <CheckCircle2 className="size-3" />
                    Complete
                  </Badge>
                )}
              </CardTitle>
              <CardDescription>
                Fields not supplied during intake stay explicitly marked{" "}
                <code className="font-mono text-xs">&quot;missing&quot;</code>. Edit
                any field below and save to create v{(activeSpec?.version ?? 1) + 1}{" "}
                and recompute supplier deviations.
              </CardDescription>
            </div>
            <Button
              onClick={() => void handleSaveNewVersion()}
              disabled={savingSpec}
            >
              <Save className="size-4" />
              {savingSpec
                ? "Saving..."
                : `Save as v${(activeSpec?.version ?? 1) + 1}`}
            </Button>
          </CardHeader>

          <CardContent className="space-y-4">
            {statusMsg && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
                {statusMsg}
              </div>
            )}
            {errorMsg && (
              <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                {errorMsg}
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="spec-product">Product Name</Label>
                  {missingSet.has("product_name") && (
                    <Badge variant="outline" className="text-amber-700">
                      missing
                    </Badge>
                  )}
                </div>
                <Input
                  id="spec-product"
                  value={asInputValue(formState.product_name)}
                  placeholder="missing"
                  onChange={(e) =>
                    setFormState({
                      ...formState,
                      product_name: e.target.value || MISSING_VALUE,
                    })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="spec-qty">Quantity (pcs)</Label>
                  {missingSet.has("quantity") && (
                    <Badge variant="outline" className="text-amber-700">
                      missing
                    </Badge>
                  )}
                </div>
                <Input
                  id="spec-qty"
                  type="number"
                  value={asInputValue(formState.quantity)}
                  placeholder="missing"
                  onChange={(e) =>
                    setFormState({
                      ...formState,
                      quantity: e.target.value
                        ? Number(e.target.value)
                        : MISSING_VALUE,
                    })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="spec-gsm">Target GSM</Label>
                  {missingSet.has("target_gsm") && (
                    <Badge variant="outline" className="text-amber-700">
                      missing
                    </Badge>
                  )}
                </div>
                <Input
                  id="spec-gsm"
                  type="number"
                  value={asInputValue(formState.target_gsm)}
                  placeholder="missing"
                  onChange={(e) =>
                    setFormState({
                      ...formState,
                      target_gsm: e.target.value
                        ? Number(e.target.value)
                        : MISSING_VALUE,
                    })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="spec-tol">GSM Tolerance</Label>
                  {missingSet.has("gsm_tolerance") && (
                    <Badge variant="outline" className="text-amber-700">
                      missing
                    </Badge>
                  )}
                </div>
                <Input
                  id="spec-tol"
                  value={asInputValue(formState.gsm_tolerance)}
                  placeholder="e.g. +/- 5 GSM (currently missing)"
                  onChange={(e) =>
                    setFormState({
                      ...formState,
                      gsm_tolerance: e.target.value || MISSING_VALUE,
                    })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="spec-cotton">Cotton %</Label>
                  {missingSet.has("cotton_pct") && (
                    <Badge variant="outline" className="text-amber-700">
                      missing
                    </Badge>
                  )}
                </div>
                <Input
                  id="spec-cotton"
                  type="number"
                  value={asInputValue(formState.cotton_pct)}
                  placeholder="missing"
                  onChange={(e) =>
                    setFormState({
                      ...formState,
                      cotton_pct: e.target.value
                        ? Number(e.target.value)
                        : MISSING_VALUE,
                    })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="spec-finish">Fabric Finish</Label>
                  {missingSet.has("fabric_finish") && (
                    <Badge variant="outline" className="text-amber-700">
                      missing
                    </Badge>
                  )}
                </div>
                <Input
                  id="spec-finish"
                  value={asInputValue(formState.fabric_finish)}
                  placeholder="e.g. 100% Combed Cotton"
                  onChange={(e) =>
                    setFormState({
                      ...formState,
                      fabric_finish: e.target.value || MISSING_VALUE,
                    })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="spec-labels">Custom Neck Labels Included</Label>
                  {missingSet.has("custom_neck_labels_included") && (
                    <Badge variant="outline" className="text-amber-700">
                      missing
                    </Badge>
                  )}
                </div>
                <select
                  id="spec-labels"
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs"
                  value={
                    formState.custom_neck_labels_included === true
                      ? "true"
                      : formState.custom_neck_labels_included === false
                        ? "false"
                        : "missing"
                  }
                  onChange={(e) =>
                    setFormState({
                      ...formState,
                      custom_neck_labels_included:
                        e.target.value === "true"
                          ? true
                          : e.target.value === "false"
                            ? false
                            : MISSING_VALUE,
                    })
                  }
                >
                  <option value="true">Yes — Included</option>
                  <option value="false">No — Not Required</option>
                  <option value="missing">missing</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="spec-incoterm">Incoterm</Label>
                  {missingSet.has("incoterm") && (
                    <Badge variant="outline" className="text-amber-700">
                      missing
                    </Badge>
                  )}
                </div>
                <Input
                  id="spec-incoterm"
                  value={asInputValue(formState.incoterm)}
                  placeholder="e.g. DDP London / CIF Felixstowe"
                  onChange={(e) =>
                    setFormState({
                      ...formState,
                      incoterm: e.target.value || MISSING_VALUE,
                    })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="spec-dest">Destination</Label>
                  {missingSet.has("destination") && (
                    <Badge variant="outline" className="text-amber-700">
                      missing
                    </Badge>
                  )}
                </div>
                <Input
                  id="spec-dest"
                  value={asInputValue(formState.destination)}
                  placeholder="London, United Kingdom"
                  onChange={(e) =>
                    setFormState({
                      ...formState,
                      destination: e.target.value || MISSING_VALUE,
                    })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="spec-price">Target Unit Price (USD)</Label>
                  {missingSet.has("target_unit_price_usd") && (
                    <Badge variant="outline" className="text-amber-700">
                      missing
                    </Badge>
                  )}
                </div>
                <Input
                  id="spec-price"
                  type="number"
                  step="0.01"
                  value={asInputValue(formState.target_unit_price_usd)}
                  placeholder="missing"
                  onChange={(e) =>
                    setFormState({
                      ...formState,
                      target_unit_price_usd: e.target.value
                        ? Number(e.target.value)
                        : MISSING_VALUE,
                    })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="spec-lead">Max Lead Time (Days)</Label>
                  {missingSet.has("max_lead_time_days") && (
                    <Badge variant="outline" className="text-amber-700">
                      missing
                    </Badge>
                  )}
                </div>
                <Input
                  id="spec-lead"
                  type="number"
                  value={asInputValue(formState.max_lead_time_days)}
                  placeholder="missing"
                  onChange={(e) =>
                    setFormState({
                      ...formState,
                      max_lead_time_days: e.target.value
                        ? Number(e.target.value)
                        : MISSING_VALUE,
                    })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="spec-sizes">Size Distribution (JSON)</Label>
                  {missingSet.has("size_distribution") && (
                    <Badge variant="outline" className="text-amber-700">
                      missing
                    </Badge>
                  )}
                </div>
                <Input
                  id="spec-sizes"
                  value={sizeDistText}
                  placeholder='{"S": 200, "M": 400, "L": 400}'
                  onChange={(e) => setSizeDistText(e.target.value)}
                />
              </div>
            </div>

            {activeSpec && Object.keys(activeSpec.evidence).length > 0 && (
              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="mb-2 text-xs font-medium text-muted-foreground">
                  Spec Field Citations (v{activeSpec.version})
                </p>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(activeSpec.evidence).map(([field, ref]) => (
                    <Badge key={field} variant="outline" className="font-mono text-xs">
                      {field}: &quot;{ref.raw_snippet}&quot;
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
