"use client";

import { useCallback, useState } from "react";
import { useDropzone } from "react-dropzone";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Info,
  Mic,
  Plus,
  Save,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { VoiceRecorderButton } from "@/components/workspace/voice-recorder-button";
import {
  EvidenceReference,
  MISSING_VALUE,
  ProductSpec,
  ProductSpecData,
  RuleType,
  TechnicalSpecItem,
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

const CATEGORIES = [
  "Apparel",
  "Packaging",
  "Precision Manufacturing",
  "Leather",
  "Electronics",
  "General Manufacturing",
];

function asInputValue(val: unknown): string {
  if (val === undefined || val === null || val === MISSING_VALUE) {
    return "";
  }
  return String(val);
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
  citation?: EvidenceReference | string | null;
}) {
  const snippet =
    typeof citation === "string" ? citation : citation?.raw_snippet ?? null;
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-1.5">
        <Label htmlFor={htmlFor} className="text-xs font-medium text-foreground/85">
          {label}
        </Label>
        {snippet && (
          <Tooltip>
            <TooltipTrigger
              render={
                <span className="inline-flex cursor-help items-center text-muted-foreground hover:text-foreground" />
              }
            >
              <Info className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-xs text-xs">
              Source quote: &quot;{snippet}&quot;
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
  const [showCommercial, setShowCommercial] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [formState, setFormState] = useState<ProductSpecData>(() =>
    activeSpec
      ? {
          ...activeSpec.spec_data,
          technical_specs: activeSpec.spec_data.technical_specs ?? [],
        }
      : {
          product_name: MISSING_VALUE,
          category: "General Manufacturing",
          quantity: MISSING_VALUE,
          destination: MISSING_VALUE,
          target_unit_price_usd: MISSING_VALUE,
          max_lead_time_days: MISSING_VALUE,
          incoterm: MISSING_VALUE,
          notes: "",
          technical_specs: [],
        }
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

  const handleLiveVoiceIntake = async (audioFile: File, sourceLanguage: string) => {
    setSubmittingIntake(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const created = await submitMultimodalIntake(projectId, {
        rawText: intakeText.trim() || undefined,
        modality: intakeText.trim() ? "multimodal" : "voice",
        sourceLanguage,
        file: audioFile,
      });
      setStatusMsg(
        `Transcribed live voice via saaras:v4 & created Spec v${created.version} (${created.missing_fields.length} missing fields flagged).`
      );
      await onUpdated();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not process voice intake"
      );
    } finally {
      setSubmittingIntake(false);
    }
  };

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
      const cleanedTechSpecs = (formState.technical_specs ?? [])
        .filter((item) => item.label.trim() !== "")
        .map((item) => {
          const slug =
            item.key.trim() ||
            item.label
              .trim()
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "_")
              .replace(/^_|_$/g, "");
          return {
            ...item,
            key: slug || "custom_spec",
            label: item.label.trim(),
          };
        });

      const updated = await updateProjectSpec(projectId, {
        spec_data: {
          ...formState,
          technical_specs: cleanedTechSpecs,
        },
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

  const updateTechRow = (
    idx: number,
    patch: Partial<TechnicalSpecItem>
  ) => {
    setFormState((prev) => {
      const next = [...(prev.technical_specs ?? [])];
      next[idx] = { ...next[idx], ...patch };
      return { ...prev, technical_specs: next };
    });
  };

  const addTechRow = () => {
    setFormState((prev) => ({
      ...prev,
      technical_specs: [
        ...(prev.technical_specs ?? []),
        {
          key: `custom_spec_${(prev.technical_specs ?? []).length + 1}`,
          label: "",
          value: null,
          unit: null,
          rule_type: "exact",
          tolerance: null,
          source_citation: null,
        },
      ],
    }));
  };

  const removeTechRow = (idx: number) => {
    setFormState((prev) => ({
      ...prev,
      technical_specs: (prev.technical_specs ?? []).filter((_, i) => i !== idx),
    }));
  };

  const missingSet = new Set(activeSpec?.missing_fields ?? []);
  const evidence = activeSpec?.evidence ?? {};
  const commercialMissingCount = [
    "incoterm",
    "target_unit_price_usd",
    "max_lead_time_days",
  ].filter((k) => missingSet.has(k)).length;

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Left: Multimodal Intake */}
      <Card className="h-fit border-border bg-card shadow-2xs lg:col-span-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
            <Sparkles className="size-4 text-foreground/85" />
            Update from Brief or File
          </CardTitle>
          <CardDescription className="text-xs text-muted-foreground">
            Paste requirements for any product or drop a voice note, PDF, or
            drawing to build a structured spec.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="intake-text" className="text-xs text-foreground/85">
              Buyer Requirements
            </Label>
            <Textarea
              id="intake-text"
              rows={4}
              className="border-border text-sm"
              value={intakeText}
              onChange={(e) => setIntakeText(e.target.value)}
              placeholder="e.g. 5,000 custom corrugated mailer boxes, 3-ply E-flute, min 32 ECT, Pantone 286C print, DDP Pune..."
            />
          </div>

          <div
            {...getRootProps()}
            className={`cursor-pointer rounded-lg border border-dashed p-4 text-center transition-colors ${
              isDragActive
                ? "border-primary bg-secondary/60"
                : "border-border hover:border-primary/50 hover:bg-secondary/40"
            }`}
          >
            <input {...getInputProps()} />
            <div className="flex flex-col items-center gap-1.5">
              {intakeFile ? (
                <>
                  {intakeModality === "voice" ? (
                    <Mic className="size-4 text-foreground/85" />
                  ) : (
                    <FileText className="size-4 text-foreground/85" />
                  )}
                  <p className="text-xs font-medium text-foreground">
                    {intakeFile.name}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Drop another file to replace
                  </p>
                </>
              ) : (
                <>
                  <Upload className="size-4 text-muted-foreground" />
                  <p className="text-xs font-medium text-foreground/85">
                    Drop voice note, spec PDF, or image
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Optional · PDF, PNG/JPG, WAV/MP3
                  </p>
                </>
              )}
            </div>
          </div>

          <div className="space-y-2 rounded-lg border border-border bg-secondary/30 p-3">
            <p className="text-[11px] font-medium text-foreground/85">
              Live Voice Intake (Saaras v4 · EN / HI / TA / GU / Hinglish)
            </p>
            <VoiceRecorderButton
              disabled={submittingIntake}
              defaultLanguage="unknown"
              idleLabel="Record Voice"
              onRecordingComplete={handleLiveVoiceIntake}
            />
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

      {/* Right: Universal Fields + Dynamic Technical Specs */}
      <Card className="border-border bg-card shadow-2xs lg:col-span-8">
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div className="space-y-1">
            <CardTitle className="text-base font-semibold text-foreground">
              Product Specification · v{activeSpec?.version ?? 1}
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Universal order details and category-specific technical rules.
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

        <CardContent className="space-y-6">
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

          {/* Universal Fields */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Universal Order Details
            </h3>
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
                  className="border-border"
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
                <Label
                  htmlFor="spec-category"
                  className="text-xs font-medium text-foreground/85"
                >
                  Category
                </Label>
                <select
                  id="spec-category"
                  className="flex h-8 w-full rounded-lg border border-border bg-card px-2.5 text-sm outline-none focus:border-primary"
                  value={
                    CATEGORIES.includes(formState.category)
                      ? formState.category
                      : "General Manufacturing"
                  }
                  onChange={(e) =>
                    setFormState({ ...formState, category: e.target.value })
                  }
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                  {!CATEGORIES.includes(formState.category) && (
                    <option value={formState.category}>
                      {formState.category}
                    </option>
                  )}
                </select>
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
                  className="border-border"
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
                  htmlFor="spec-dest"
                  label="Destination"
                  isMissing={missingSet.has("destination")}
                  citation={evidence.destination}
                />
                <Input
                  id="spec-dest"
                  className="border-border"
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

            {/* Collapsible Commercial Targets */}
            <div className="rounded-lg border border-border bg-secondary/40">
              <button
                type="button"
                onClick={() => setShowCommercial((prev) => !prev)}
                className="flex w-full items-center justify-between px-3.5 py-2 text-left text-xs font-medium text-foreground/85 hover:text-foreground"
              >
                <span className="flex items-center gap-2">
                  {showCommercial ? (
                    <ChevronDown className="size-3.5" />
                  ) : (
                    <ChevronRight className="size-3.5" />
                  )}
                  Commercial Targets ({commercialMissingCount} missing)
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {showCommercial ? "Hide" : "Expand"}
                </span>
              </button>

              {showCommercial && (
                <div className="grid gap-4 border-t border-border p-3.5 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <FieldLabelWithCitation
                      htmlFor="spec-incoterm"
                      label="Incoterm"
                      isMissing={missingSet.has("incoterm")}
                      citation={evidence.incoterm}
                    />
                    <Input
                      id="spec-incoterm"
                      className="border-border bg-card"
                      value={asInputValue(formState.incoterm)}
                      placeholder="CIF / DDP / FOB"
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
                      className="border-border bg-card"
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
                      className="border-border bg-card"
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
                </div>
              )}
            </div>
          </div>

          {/* Dynamic Technical Specs */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Technical Specifications ({(formState.technical_specs ?? []).length})
              </h3>
              <Button
                type="button"
                variant="outline"
                size="xs"
                className="border-border"
                onClick={addTechRow}
              >
                <Plus className="size-3" />
                Add Custom Spec
              </Button>
            </div>

            {(formState.technical_specs ?? []).length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                No technical specs yet. Click <strong>+ Add Custom Spec</strong>{" "}
                or parse a brief on the left.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-border text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      <th className="w-[32%] py-2 pr-3 font-medium">
                        Specification
                      </th>
                      <th className="w-[30%] py-2 px-2 font-medium">Target</th>
                      <th className="w-[32%] py-2 px-2 font-medium">Rule</th>
                      <th className="w-[6%] py-2 pl-2 text-right font-medium">
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {(formState.technical_specs ?? []).map((item, idx) => {
                      const isMissing =
                        item.value === null ||
                        item.value === undefined ||
                        item.value === MISSING_VALUE ||
                        item.value === "";
                      const isNumericRule =
                        item.rule_type === "numeric_min" ||
                        item.rule_type === "numeric_max" ||
                        item.rule_type === "numeric_tolerance";
                      const citation =
                        item.source_citation || evidence[item.key] || null;
                      const snippet =
                        typeof citation === "string"
                          ? citation
                          : citation?.raw_snippet ?? null;

                      return (
                        <tr
                          key={`${item.key}-${idx}`}
                          className="group transition-colors hover:bg-secondary/25"
                        >
                          {/* Specification */}
                          <td className="py-2 pr-3 align-middle">
                            <div className="flex items-center gap-1.5">
                              <Input
                                id={`tech-label-${idx}`}
                                aria-label="Specification name"
                                className="h-8 rounded-none border-0 border-b border-border/50 bg-transparent px-1.5 text-xs font-medium text-foreground shadow-none hover:border-border focus-visible:border-primary focus-visible:ring-0 dark:bg-transparent"
                                value={item.label}
                                placeholder="e.g. ECT Strength"
                                onChange={(e) => {
                                  const label = e.target.value;
                                  const key = label
                                    .trim()
                                    .toLowerCase()
                                    .replace(/[^a-z0-9]+/g, "_")
                                    .replace(/^_|_$/g, "");
                                  updateTechRow(idx, {
                                    label,
                                    key: key || item.key,
                                  });
                                }}
                              />
                              {snippet && (
                                <Tooltip>
                                  <TooltipTrigger
                                    render={
                                      <span className="inline-flex shrink-0 cursor-help items-center text-muted-foreground hover:text-foreground" />
                                    }
                                  >
                                    <Info className="size-3.5" />
                                  </TooltipTrigger>
                                  <TooltipContent
                                    side="top"
                                    className="max-w-xs text-xs"
                                  >
                                    Source quote: &quot;{snippet}&quot;
                                  </TooltipContent>
                                </Tooltip>
                              )}
                              {isMissing && (
                                <Badge
                                  variant="outline"
                                  className="h-4 shrink-0 border-amber-200 bg-amber-50 px-1.5 text-[10px] font-medium text-amber-800 dark:border-amber-700/50 dark:bg-amber-950/40 dark:text-amber-300"
                                >
                                  Missing
                                </Badge>
                              )}
                            </div>
                          </td>

                          {/* Target (Value + Unit) */}
                          <td className="px-2 py-2 align-middle">
                            <div className="flex items-center gap-2">
                              {item.rule_type === "boolean" ? (
                                <select
                                  id={`tech-val-${idx}`}
                                  aria-label="Target value"
                                  className="h-8 w-full cursor-pointer rounded-none border-0 border-b border-border/50 bg-transparent px-1 text-xs text-foreground outline-none transition-colors hover:border-border focus:border-primary dark:[&>option]:bg-[#101922]"
                                  value={
                                    item.value === true
                                      ? "true"
                                      : item.value === false
                                        ? "false"
                                        : ""
                                  }
                                  onChange={(e) =>
                                    updateTechRow(idx, {
                                      value:
                                        e.target.value === "true"
                                          ? true
                                          : e.target.value === "false"
                                            ? false
                                            : null,
                                    })
                                  }
                                >
                                  <option value="">Unspecified</option>
                                  <option value="true">Included / Yes</option>
                                  <option value="false">No / Excluded</option>
                                </select>
                              ) : (
                                <>
                                  <Input
                                    id={`tech-val-${idx}`}
                                    aria-label="Target value"
                                    type={isNumericRule ? "number" : "text"}
                                    step="any"
                                    className="h-8 min-w-0 flex-1 rounded-none border-0 border-b border-border/50 bg-transparent px-1.5 font-mono text-xs tabular-nums shadow-none hover:border-border focus-visible:border-primary focus-visible:ring-0 dark:bg-transparent"
                                    value={
                                      item.value === null ||
                                      item.value === undefined
                                        ? ""
                                        : String(item.value)
                                    }
                                    placeholder="Target"
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      if (!raw) {
                                        updateTechRow(idx, { value: null });
                                      } else if (isNumericRule) {
                                        updateTechRow(idx, {
                                          value: Number(raw),
                                        });
                                      } else {
                                        updateTechRow(idx, { value: raw });
                                      }
                                    }}
                                  />
                                  <Input
                                    id={`tech-unit-${idx}`}
                                    aria-label="Unit"
                                    className="h-8 w-20 shrink-0 rounded-none border-0 border-b border-border/50 bg-transparent px-1.5 font-mono text-xs text-muted-foreground shadow-none hover:border-border focus-visible:border-primary focus-visible:text-foreground focus-visible:ring-0 dark:bg-transparent"
                                    value={item.unit ?? ""}
                                    placeholder="unit"
                                    onChange={(e) =>
                                      updateTechRow(idx, {
                                        unit: e.target.value || null,
                                      })
                                    }
                                  />
                                </>
                              )}
                            </div>
                          </td>

                          {/* Rule (+ inline Tolerance when applicable) */}
                          <td className="px-2 py-2 align-middle">
                            <div className="flex items-center gap-2">
                              <select
                                id={`tech-rule-${idx}`}
                                aria-label="Rule"
                                className="h-8 min-w-[145px] flex-1 cursor-pointer rounded-none border-0 border-b border-border/50 bg-transparent px-1 text-xs text-foreground outline-none transition-colors hover:border-border focus:border-primary dark:[&>option]:bg-[#101922]"
                                value={item.rule_type}
                                onChange={(e) =>
                                  updateTechRow(idx, {
                                    rule_type: e.target.value as RuleType,
                                  })
                                }
                              >
                                <option value="exact">Exact Match</option>
                                <option value="numeric_min">Minimum (≥)</option>
                                <option value="numeric_max">Maximum (≤)</option>
                                <option value="numeric_tolerance">
                                  Tolerance (±)
                                </option>
                                <option value="boolean">Yes / No</option>
                              </select>
                              {item.rule_type === "numeric_tolerance" && (
                                <div className="flex shrink-0 items-center gap-1">
                                  <span className="font-mono text-xs text-muted-foreground">
                                    ±
                                  </span>
                                  <Input
                                    id={`tech-tol-${idx}`}
                                    aria-label="Tolerance"
                                    type="number"
                                    step="any"
                                    className="h-8 w-16 rounded-none border-0 border-b border-border/50 bg-transparent px-1.5 font-mono text-xs tabular-nums shadow-none hover:border-border focus-visible:border-primary focus-visible:ring-0 dark:bg-transparent"
                                    value={item.tolerance ?? ""}
                                    placeholder="0"
                                    onChange={(e) =>
                                      updateTechRow(idx, {
                                        tolerance: e.target.value
                                          ? Number(e.target.value)
                                          : null,
                                      })
                                    }
                                  />
                                </div>
                              )}
                            </div>
                          </td>

                          {/* Action */}
                          <td className="py-2 pl-2 text-right align-middle">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className="text-muted-foreground opacity-70 transition-opacity hover:text-rose-600 group-hover:opacity-100"
                              onClick={() => removeTechRow(idx)}
                              title="Remove specification"
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
