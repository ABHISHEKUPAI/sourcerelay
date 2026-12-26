"use client";

import { useCallback, useState } from "react";
import { useDropzone } from "react-dropzone";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Info,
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
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  EvidenceReference,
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

const SECONDARY_FIELD_KEYS = [
  "gsm_tolerance",
  "fabric_finish",
  "incoterm",
  "target_unit_price_usd",
  "max_lead_time_days",
  "size_distribution",
] as const;

function asInputValue(val: unknown): string {
  if (val === undefined || val === null || val === MISSING_VALUE) {
    return "";
  }
  return String(val);
}

function getInitialSizes(val: ProductSpecData["size_distribution"]): {
  S: string;
  M: string;
  L: string;
} {
  if (val && typeof val === "object") {
    return {
      S: val.S !== undefined ? String(val.S) : "",
      M: val.M !== undefined ? String(val.M) : "",
      L: val.L !== undefined ? String(val.L) : "",
    };
  }
  return { S: "", M: "", L: "" };
}

function FieldLabelWithCitation({
  htmlFor,
  label,
  isMissing,
  citation,
}: {
  htmlFor: string;
  label: string;
  isMissing: boolean;
  citation?: EvidenceReference;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-1.5">
        <Label htmlFor={htmlFor} className="text-xs font-medium text-zinc-700">
          {label}
        </Label>
        {citation && (
          <Tooltip>
            <TooltipTrigger
              render={
                <span className="inline-flex cursor-help items-center text-zinc-400 hover:text-zinc-700" />
              }
            >
              <Info className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-xs text-xs">
              Source quote: &quot;{citation.raw_snippet}&quot;
            </TooltipContent>
          </Tooltip>
        )}
      </div>
      {isMissing && (
        <Badge
          variant="outline"
          className="h-4 border-amber-200 bg-amber-50 px-1.5 text-[10px] font-medium text-amber-800"
        >
          Missing
        </Badge>
      )}
    </div>
  );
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
  const [showAdditional, setShowAdditional] = useState(false);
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

  const [sizes, setSizes] = useState<{ S: string; M: string; L: string }>(() =>
    getInitialSizes(activeSpec?.spec_data.size_distribution ?? MISSING_VALUE)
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
        `Created Spec v${created.version} (${created.missing_fields.length} missing fields flagged).`
      );
      await onUpdated();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not parse requirements"
      );
    } finally {
      setSubmittingIntake(false);
    }
  };

  const handleSaveNewVersion = async () => {
    setSavingSpec(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const sizeObj: Record<string, number> = {};
      if (sizes.S.trim()) sizeObj.S = Number(sizes.S);
      if (sizes.M.trim()) sizeObj.M = Number(sizes.M);
      if (sizes.L.trim()) sizeObj.L = Number(sizes.L);

      const payload: ProductSpecData = {
        ...formState,
        size_distribution:
          Object.keys(sizeObj).length > 0 ? sizeObj : MISSING_VALUE,
      };
      const updated = await updateProjectSpec(projectId, {
        spec_data: payload,
        evidence: activeSpec?.evidence ?? {},
        created_by: "buyer_edit",
      });
      setStatusMsg(
        `Saved Spec v${updated.version} and re-checked all supplier quotes.`
      );
      await onUpdated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save spec");
    } finally {
      setSavingSpec(false);
    }
  };

  const missingSet = new Set(activeSpec?.missing_fields ?? []);
  const evidence = activeSpec?.evidence ?? {};
  const secondaryMissingCount = SECONDARY_FIELD_KEYS.filter((k) =>
    missingSet.has(k)
  ).length;

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Left: Multimodal Intake */}
      <Card className="h-fit border-zinc-200 bg-white shadow-2xs lg:col-span-5">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base font-semibold text-zinc-900">
            <Sparkles className="size-4 text-zinc-700" />
            Update from Brief or File
          </CardTitle>
          <CardDescription className="text-xs text-zinc-500">
            Paste buyer requirements or drop a voice note, PDF, or reference
            image to generate a new spec version.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="intake-text" className="text-xs text-zinc-700">
              Buyer Requirements
            </Label>
            <Textarea
              id="intake-text"
              rows={4}
              className="border-zinc-200 text-sm"
              value={intakeText}
              onChange={(e) => setIntakeText(e.target.value)}
              placeholder="1,000 customised oversized cotton T-shirts, 220 GSM, 100% combed cotton, custom neck labels included, delivered to London..."
            />
          </div>

          <div
            {...getRootProps()}
            className={`cursor-pointer rounded-lg border border-dashed p-4 text-center transition-colors ${
              isDragActive
                ? "border-zinc-900 bg-zinc-50"
                : "border-zinc-300 hover:border-zinc-400 hover:bg-zinc-50/50"
            }`}
          >
            <input {...getInputProps()} />
            <div className="flex flex-col items-center gap-1.5">
              {intakeFile ? (
                <>
                  {intakeModality === "voice" ? (
                    <Mic className="size-4 text-zinc-700" />
                  ) : (
                    <FileText className="size-4 text-zinc-700" />
                  )}
                  <p className="text-xs font-medium text-zinc-900">
                    {intakeFile.name}
                  </p>
                  <p className="text-[11px] text-zinc-500">
                    Drop another file to replace
                  </p>
                </>
              ) : (
                <>
                  <Upload className="size-4 text-zinc-400" />
                  <p className="text-xs font-medium text-zinc-700">
                    Drop voice note, spec PDF, or image
                  </p>
                  <p className="text-[11px] text-zinc-400">
                    Optional · PDF, PNG/JPG, WAV/MP3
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
              ? "Parsing Requirements..."
              : "Parse into New Spec Version"}
          </Button>
        </CardContent>
      </Card>

      {/* Right: Editable Active Spec (6 Core Fields + Collapsible Secondary) */}
      <Card className="border-zinc-200 bg-white shadow-2xs lg:col-span-7">
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div className="space-y-1">
            <CardTitle className="text-base font-semibold text-zinc-900">
              Product Specification · v{activeSpec?.version ?? 1}
            </CardTitle>
            <CardDescription className="text-xs text-zinc-500">
              Core requirements used to verify every supplier quote. Hover the
              info icon to view the source excerpt.
            </CardDescription>
          </div>
          <Button
            size="sm"
            onClick={() => void handleSaveNewVersion()}
            disabled={savingSpec}
          >
            <Save className="size-3.5" />
            {savingSpec
              ? "Saving..."
              : `Save as v${(activeSpec?.version ?? 1) + 1}`}
          </Button>
        </CardHeader>

        <CardContent className="space-y-5">
          {statusMsg && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
              {statusMsg}
            </div>
          )}
          {errorMsg && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
              {errorMsg}
            </div>
          )}

          {/* 6 Core Fields */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <FieldLabelWithCitation
                htmlFor="spec-product"
                label="Product Name"
                isMissing={missingSet.has("product_name")}
                citation={evidence.product_name}
              />
              <Input
                id="spec-product"
                className="border-zinc-200"
                value={asInputValue(formState.product_name)}
                placeholder="Enter product name"
                onChange={(e) =>
                  setFormState({
                    ...formState,
                    product_name: e.target.value || MISSING_VALUE,
                  })
                }
              />
            </div>

            <div className="space-y-1.5">
              <FieldLabelWithCitation
                htmlFor="spec-qty"
                label="Quantity"
                isMissing={missingSet.has("quantity")}
                citation={evidence.quantity}
              />
              <Input
                id="spec-qty"
                type="number"
                className="border-zinc-200"
                value={asInputValue(formState.quantity)}
                placeholder="e.g. 1000"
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
              <FieldLabelWithCitation
                htmlFor="spec-gsm"
                label="Target GSM"
                isMissing={missingSet.has("target_gsm")}
                citation={evidence.target_gsm}
              />
              <Input
                id="spec-gsm"
                type="number"
                className="border-zinc-200"
                value={asInputValue(formState.target_gsm)}
                placeholder="e.g. 220"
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
              <FieldLabelWithCitation
                htmlFor="spec-cotton"
                label="Cotton %"
                isMissing={missingSet.has("cotton_pct")}
                citation={evidence.cotton_pct}
              />
              <Input
                id="spec-cotton"
                type="number"
                className="border-zinc-200"
                value={asInputValue(formState.cotton_pct)}
                placeholder="e.g. 100"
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
              <FieldLabelWithCitation
                htmlFor="spec-labels"
                label="Custom Neck Labels"
                isMissing={missingSet.has("custom_neck_labels_included")}
                citation={evidence.custom_neck_labels_included}
              />
              <select
                id="spec-labels"
                className="flex h-8 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-sm outline-none focus:border-zinc-400"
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
                <option value="true">Included</option>
                <option value="false">Not Required</option>
                <option value="missing">Unspecified</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <FieldLabelWithCitation
                htmlFor="spec-dest"
                label="Destination"
                isMissing={missingSet.has("destination")}
                citation={evidence.destination}
              />
              <Input
                id="spec-dest"
                className="border-zinc-200"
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
          </div>

          {/* Collapsible Additional & Missing Specs */}
          <div className="rounded-lg border border-zinc-200 bg-zinc-50/50">
            <button
              type="button"
              onClick={() => setShowAdditional((prev) => !prev)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-zinc-700 hover:text-zinc-900"
            >
              <span className="flex items-center gap-2">
                {showAdditional ? (
                  <ChevronDown className="size-3.5" />
                ) : (
                  <ChevronRight className="size-3.5" />
                )}
                Additional &amp; Missing Specs ({secondaryMissingCount} missing)
              </span>
              <span className="text-[11px] text-zinc-500">
                {showAdditional ? "Hide" : "Expand"}
              </span>
            </button>

            {showAdditional && (
              <div className="grid gap-4 border-t border-zinc-200 p-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <FieldLabelWithCitation
                    htmlFor="spec-tol"
                    label="GSM Tolerance"
                    isMissing={missingSet.has("gsm_tolerance")}
                    citation={evidence.gsm_tolerance}
                  />
                  <Input
                    id="spec-tol"
                    className="border-zinc-200 bg-white"
                    value={asInputValue(formState.gsm_tolerance)}
                    placeholder="e.g. +/- 5 GSM"
                    onChange={(e) =>
                      setFormState({
                        ...formState,
                        gsm_tolerance: e.target.value || MISSING_VALUE,
                      })
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <FieldLabelWithCitation
                    htmlFor="spec-finish"
                    label="Fabric Finish"
                    isMissing={missingSet.has("fabric_finish")}
                    citation={evidence.fabric_finish}
                  />
                  <Input
                    id="spec-finish"
                    className="border-zinc-200 bg-white"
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
                  <FieldLabelWithCitation
                    htmlFor="spec-incoterm"
                    label="Incoterm"
                    isMissing={missingSet.has("incoterm")}
                    citation={evidence.incoterm}
                  />
                  <Input
                    id="spec-incoterm"
                    className="border-zinc-200 bg-white"
                    value={asInputValue(formState.incoterm)}
                    placeholder="e.g. CIF London / DDP"
                    onChange={(e) =>
                      setFormState({
                        ...formState,
                        incoterm: e.target.value || MISSING_VALUE,
                      })
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <FieldLabelWithCitation
                    htmlFor="spec-price"
                    label="Target Price (USD)"
                    isMissing={missingSet.has("target_unit_price_usd")}
                    citation={evidence.target_unit_price_usd}
                  />
                  <Input
                    id="spec-price"
                    type="number"
                    step="0.01"
                    className="border-zinc-200 bg-white"
                    value={asInputValue(formState.target_unit_price_usd)}
                    placeholder="e.g. 4.50"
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
                  <FieldLabelWithCitation
                    htmlFor="spec-lead"
                    label="Max Lead Time (Days)"
                    isMissing={missingSet.has("max_lead_time_days")}
                    citation={evidence.max_lead_time_days}
                  />
                  <Input
                    id="spec-lead"
                    type="number"
                    className="border-zinc-200 bg-white"
                    value={asInputValue(formState.max_lead_time_days)}
                    placeholder="e.g. 30"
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
                  <FieldLabelWithCitation
                    htmlFor="spec-size-s"
                    label="Size Distribution (S / M / L)"
                    isMissing={missingSet.has("size_distribution")}
                    citation={evidence.size_distribution}
                  />
                  <div className="grid grid-cols-3 gap-2">
                    <Input
                      id="spec-size-s"
                      type="number"
                      className="border-zinc-200 bg-white"
                      placeholder="S"
                      value={sizes.S}
                      onChange={(e) =>
                        setSizes({ ...sizes, S: e.target.value })
                      }
                    />
                    <Input
                      id="spec-size-m"
                      type="number"
                      className="border-zinc-200 bg-white"
                      placeholder="M"
                      value={sizes.M}
                      onChange={(e) =>
                        setSizes({ ...sizes, M: e.target.value })
                      }
                    />
                    <Input
                      id="spec-size-l"
                      type="number"
                      className="border-zinc-200 bg-white"
                      placeholder="L"
                      value={sizes.L}
                      onChange={(e) =>
                        setSizes({ ...sizes, L: e.target.value })
                      }
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
