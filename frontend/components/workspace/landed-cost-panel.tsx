"use client";

import { useEffect, useState } from "react";
import { Calculator, RefreshCw, Sparkles, TriangleAlert } from "lucide-react";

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
import {
  LandedCostEstimate,
  LandedCostTag,
  SupplierComparisonReport,
  estimateProjectLandedCost,
} from "@/lib/api";

interface LandedCostPanelProps {
  projectId: string;
  reports: SupplierComparisonReport[];
}

const TAG_BADGE_CLASS: Record<LandedCostTag, string> = {
  "Supplier-Quoted":
    "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300",
  "DEMO / ILLUSTRATIVE":
    "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800/60 dark:bg-sky-950/40 dark:text-sky-300",
  Missing:
    "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300",
};

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

export function LandedCostPanel({ projectId, reports }: LandedCostPanelProps) {
  const [freightInput, setFreightInput] = useState<string>("");
  const [insuranceInput, setInsuranceInput] = useState<string>("");
  const [inlandInput, setInlandInput] = useState<string>("");
  const [exportHandlingInput, setExportHandlingInput] = useState<string>("");
  const [dutyPctInput, setDutyPctInput] = useState<string>("");
  const [inrRateInput, setInrRateInput] = useState<string>("84");

  const [estimates, setEstimates] = useState<LandedCostEstimate[]>(() =>
    reports
      .map((r) => r.landed_cost)
      .filter((x): x is LandedCostEstimate => Boolean(x))
  );
  const [calculating, setCalculating] = useState(false);
  const [calcError, setCalcError] = useState<string | null>(null);

  useEffect(() => {
    setEstimates(
      reports
        .map((r) => r.landed_cost)
        .filter((x): x is LandedCostEstimate => Boolean(x))
    );
  }, [reports]);

  const runEstimate = async (override?: {
    freight?: string;
    insurance?: string;
    inland?: string;
    exportHandling?: string;
    dutyPct?: string;
    inrRate?: string;
  }) => {
    setCalculating(true);
    setCalcError(null);
    try {
      const res = await estimateProjectLandedCost(projectId, {
        illustrative_freight_usd: parseOptionalNumber(
          override?.freight ?? freightInput
        ),
        illustrative_insurance_usd: parseOptionalNumber(
          override?.insurance ?? insuranceInput
        ),
        illustrative_inland_usd: parseOptionalNumber(
          override?.inland ?? inlandInput
        ),
        illustrative_export_handling_usd: parseOptionalNumber(
          override?.exportHandling ?? exportHandlingInput
        ),
        import_duty_pct: parseOptionalNumber(
          override?.dutyPct ?? dutyPctInput
        ),
        inr_per_usd: parseOptionalNumber(override?.inrRate ?? inrRateInput),
      });
      setEstimates(res.estimates);
    } catch (err) {
      setCalcError(
        err instanceof Error ? err.message : "Failed to calculate landed cost"
      );
    } finally {
      setCalculating(false);
    }
  };

  const handleLoadIllustrativePreset = () => {
    setFreightInput("650");
    setInsuranceInput("45");
    setInlandInput("90");
    setExportHandlingInput("60");
    void runEstimate({
      freight: "650",
      insurance: "45",
      inland: "90",
      exportHandling: "60",
    });
  };

  const handleClearIllustrative = () => {
    setFreightInput("");
    setInsuranceInput("");
    setInlandInput("");
    setExportHandlingInput("");
    setDutyPctInput("");
    void runEstimate({
      freight: "",
      insurance: "",
      inland: "",
      exportHandling: "",
      dutyPct: "",
    });
  };

  return (
    <Card className="border-border bg-card shadow-2xs">
      <CardHeader className="space-y-2 border-b border-border pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
              <Calculator className="size-4 text-primary" />
              Transparent Landed-Cost Estimator (Deterministic Python)
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Exposes hidden label surcharges and FOB/EXW logistics gaps without
              double-counting terms already covered by CIF/DDP.
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="border-primary/40 bg-secondary/45 text-foreground hover:bg-secondary"
              disabled={calculating}
              onClick={handleLoadIllustrativePreset}
            >
              <Sparkles className="size-3 text-primary" />
              Load Illustrative Sea Freight ($650)
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={calculating}
              onClick={handleClearIllustrative}
            >
              Clear Estimates
            </Button>
          </div>
        </div>

        {/* Compact Buyer-Editable Illustrative Inputs */}
        <div className="grid gap-2.5 pt-2 sm:grid-cols-6">
          <div className="space-y-1">
            <Label htmlFor="lc-freight" className="text-[11px] text-muted-foreground">
              Intl Freight ($)
            </Label>
            <Input
              id="lc-freight"
              type="number"
              min="0"
              step="any"
              placeholder="Missing"
              className="h-8 text-xs font-mono"
              value={freightInput}
              onChange={(e) => setFreightInput(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="lc-ins" className="text-[11px] text-muted-foreground">
              Insurance ($)
            </Label>
            <Input
              id="lc-ins"
              type="number"
              min="0"
              step="any"
              placeholder="Missing"
              className="h-8 text-xs font-mono"
              value={insuranceInput}
              onChange={(e) => setInsuranceInput(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="lc-inland" className="text-[11px] text-muted-foreground">
              Inland (EXW $)
            </Label>
            <Input
              id="lc-inland"
              type="number"
              min="0"
              step="any"
              placeholder="EXW only"
              className="h-8 text-xs font-mono"
              value={inlandInput}
              onChange={(e) => setInlandInput(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="lc-export" className="text-[11px] text-muted-foreground">
              Export Hdl (EXW $)
            </Label>
            <Input
              id="lc-export"
              type="number"
              min="0"
              step="any"
              placeholder="EXW only"
              className="h-8 text-xs font-mono"
              value={exportHandlingInput}
              onChange={(e) => setExportHandlingInput(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="lc-duty" className="text-[11px] text-muted-foreground">
              Import Duty (%)
            </Label>
            <Input
              id="lc-duty"
              type="number"
              min="0"
              step="any"
              placeholder="Optional"
              className="h-8 text-xs font-mono"
              value={dutyPctInput}
              onChange={(e) => setDutyPctInput(e.target.value)}
            />
          </div>
          <div className="flex items-end gap-1.5">
            <div className="flex-1 space-y-1">
              <Label htmlFor="lc-fx" className="text-[11px] text-muted-foreground">
                INR / USD
              </Label>
              <Input
                id="lc-fx"
                type="number"
                min="1"
                step="any"
                className="h-8 text-xs font-mono"
                value={inrRateInput}
                onChange={(e) => setInrRateInput(e.target.value)}
              />
            </div>
            <Button
              type="button"
              size="sm"
              className="h-8 px-2.5"
              disabled={calculating}
              onClick={() => void runEstimate()}
            >
              <RefreshCw
                className={`size-3.5 ${calculating ? "animate-spin" : ""}`}
              />
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-4">
        {calcError && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
            {calcError}
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-3">
          {estimates.map((est) => (
            <div
              key={est.supplier_id}
              className="flex flex-col justify-between space-y-3 rounded-xl border border-border bg-background/50 p-4"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-foreground">
                      {est.supplier_name}
                    </p>
                    <p className="font-mono text-[11px] text-muted-foreground">
                      Incoterm: {est.incoterm_raw ?? "Missing"} · Qty:{" "}
                      {est.order_quantity?.toLocaleString() ?? "Missing"}
                    </p>
                  </div>
                  {est.incoterm_code && (
                    <Badge
                      variant="outline"
                      className="border-border bg-card font-mono text-[10px]"
                    >
                      {est.incoterm_code}
                    </Badge>
                  )}
                </div>

                {est.can_calculate_reliably &&
                est.estimated_landed_total_usd !== null ? (
                  <div className="rounded-lg border border-border bg-card p-3.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-mono text-lg font-bold tabular-nums text-foreground">
                        $
                        {est.estimated_landed_total_usd.toLocaleString(
                          undefined,
                          { minimumFractionDigits: 2, maximumFractionDigits: 2 }
                        )}
                      </span>
                      {est.effective_landed_unit_usd !== null && (
                        <span className="font-mono text-xs font-semibold tabular-nums text-primary">
                          ${est.effective_landed_unit_usd.toFixed(2)}/unit
                          landed
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {est.has_illustrative_assumptions
                        ? "Includes buyer DEMO / ILLUSTRATIVE logistics inputs."
                        : "100% Supplier-Quoted terms for quoted Incoterm scope."}
                    </p>
                  </div>
                ) : (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
                    <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-700 dark:text-amber-300" />
                    <span className="font-medium">
                      {est.status_message ??
                        "Cannot calculate reliably yet — confirm freight & Incoterm"}
                    </span>
                  </div>
                )}

                <div className="divide-y divide-border rounded-lg border border-border bg-card">
                  {est.lines.map((line) => (
                    <div
                      key={line.key}
                      className="flex items-start justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-foreground">
                            {line.label}
                          </span>
                          <Badge
                            variant="outline"
                            className={`h-4 px-1.5 font-mono text-[9px] font-medium ${TAG_BADGE_CLASS[line.tag]}`}
                          >
                            {line.tag}
                          </Badge>
                        </div>
                        <p className="text-[11px] leading-snug text-muted-foreground">
                          {line.note}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-foreground">
                        {line.amount_usd !== null
                          ? `$${line.amount_usd.toLocaleString(undefined, {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}`
                          : "—"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
