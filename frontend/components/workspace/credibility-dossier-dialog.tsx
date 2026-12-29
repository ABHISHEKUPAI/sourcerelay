"use client";

import { useRef, useState } from "react";
import {
  Award,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileUp,
  Globe,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  TriangleAlert,
  XCircle,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Supplier,
  checkSupplierCredibility,
  uploadSupplierArtifact,
} from "@/lib/api";
import {
  TRUST_STATUS_BADGE_CLASS,
  buildSupplierTrustDimensions,
  getCredibilitySummary,
  normalizeCredibilityProfile,
} from "@/lib/credibility";
import { formatSupplierType } from "@/lib/labels";

interface CredibilityDossierDialogProps {
  projectId: string;
  supplier: Supplier | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: () => Promise<void>;
}

function tierBadge(tier?: string) {
  switch (tier) {
    case "public_source":
      return (
        <Badge
          variant="outline"
          className="border-emerald-200 bg-emerald-50 text-[10px] font-medium text-emerald-700"
        >
          Public Source
        </Badge>
      );
    case "uploaded_artifact":
      return (
        <Badge
          variant="outline"
          className="border-border bg-secondary text-[10px] font-medium text-foreground"
        >
          Uploaded PDF
        </Badge>
      );
    case "demo_preset":
      return (
        <Badge
          variant="outline"
          className="border-border bg-secondary/50 text-[10px] font-medium text-muted-foreground"
        >
          Demo Preset
        </Badge>
      );
    default:
      return (
        <Badge
          variant="outline"
          className="border-amber-200 bg-amber-50 text-[10px] font-medium text-amber-800"
        >
          Supplier Declared
        </Badge>
      );
  }
}

export function CredibilityDossierDialog({
  projectId,
  supplier,
  open,
  onOpenChange,
  onUpdated,
}: CredibilityDossierDialogProps) {
  const [checkingPublic, setCheckingPublic] = useState(false);
  const [uploadingCert, setUploadingCert] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!supplier) return null;

  const profile = normalizeCredibilityProfile(supplier);
  const summary = getCredibilitySummary(supplier);
  const trustDimensions = buildSupplierTrustDimensions(supplier);
  const isDemoPreset =
    supplier.project_id == null ||
    supplier.profile_metadata?.is_demo_data === true;
  const isTrader =
    supplier.supplier_type === "trading_company" ||
    supplier.supplier_type === "Trading Company";

  const handlePublicCheck = async (forceRefresh = false) => {
    setCheckingPublic(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await checkSupplierCredibility(supplier.id, forceRefresh);
      setStatusMessage(
        res.cached
          ? "Showing cached public expo & council signals (0 tokens used)."
          : res.credibility_profile.public_check_notes ??
              "Public credibility signals updated."
      );
      await onUpdated();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Public credibility lookup failed"
      );
    } finally {
      setCheckingPublic(false);
    }
  };

  const handleCertificateFileSelected = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const picked = e.target.files?.[0];
    e.target.value = "";
    if (!picked) return;

    setUploadingCert(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const artifact = await uploadSupplierArtifact(projectId, {
        supplierId: supplier.id,
        artifactType: "certificate",
        sourceLanguage: "en-IN",
        file: picked,
      });
      setStatusMessage(
        artifact.guardrail_status !== "safe"
          ? `Blocked "${artifact.filename}" during security screening.`
          : `Parsed "${artifact.filename}" and ran deterministic expiry & entity checks.`
      );
      await onUpdated();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Certificate upload failed"
      );
    } finally {
      setUploadingCert(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto bg-card p-6 sm:max-w-2xl">
        <DialogHeader className="space-y-1.5 border-b border-border pb-4">
          <div className="flex flex-wrap items-center gap-2 pr-6">
            <DialogTitle className="text-base font-semibold text-foreground">
              {supplier.name}
            </DialogTitle>
            <Badge
              variant="outline"
              className={`font-mono text-[11px] font-medium ${summary.pillClassName}`}
            >
              {summary.pillLabel}
            </Badge>
          </div>
          <DialogDescription className="text-xs text-muted-foreground">
            {supplier.cluster} · 8-Dimension Supplier Trust Profile (strict evidence-only labels)
          </DialogDescription>
          {isDemoPreset && (
            <p className="rounded-lg border border-border bg-secondary/50 px-2.5 py-1.5 text-[11px] text-muted-foreground">
              {supplier.demo_disclaimer}
            </p>
          )}
        </DialogHeader>

        {statusMessage && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            {statusMessage}
          </div>
        )}
        {errorMessage && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {errorMessage}
          </div>
        )}

        <div className="space-y-5">
          {/* 8-Dimension Honest Supplier Trust Matrix */}
          <section className="space-y-2.5 rounded-xl border border-border bg-secondary/25 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-foreground/85">
                <ShieldCheck className="size-3.5 text-primary" />
                8-Dimension Evidence Matrix
              </h3>
              <span className="font-mono text-[10px] text-muted-foreground">
                No fake generic &quot;Verified Supplier&quot; badges
              </span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {trustDimensions.map((dim) => (
                <div
                  key={dim.key}
                  className="space-y-1 rounded-lg border border-border bg-card p-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-semibold text-foreground">
                      {dim.label}
                    </span>
                    <Badge
                      variant="outline"
                      className={`h-4 px-1.5 font-mono text-[9px] font-semibold ${TRUST_STATUS_BADGE_CLASS[dim.status]}`}
                    >
                      {dim.status}
                    </Badge>
                  </div>
                  <p className="text-[11px] leading-snug text-muted-foreground">
                    {dim.detail}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* 1. Legal & Export Identity */}
          <section className="space-y-2.5 rounded-xl border border-border p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-foreground/85">
                <Building2 className="size-3.5 text-muted-foreground" />
                1. Legal &amp; Export Identity
              </h3>
              <Badge
                variant="outline"
                className="border-border bg-secondary/50 text-[11px] font-medium text-foreground/85"
              >
                {formatSupplierType(profile.legal_identity.entity_type)}
              </Badge>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-border bg-secondary/40 p-3">
                <p className="text-[11px] font-medium text-muted-foreground">
                  GSTIN (15-Char Checksum)
                </p>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5">
                  <span className="font-mono text-xs font-semibold text-foreground">
                    {profile.legal_identity.gstin ?? "Not provided"}
                  </span>
                  {profile.legal_identity.gstin_valid_checksum ? (
                    <Badge
                      variant="outline"
                      className="gap-1 border-emerald-200 bg-emerald-50 text-[10px] text-emerald-700"
                    >
                      <ShieldCheck className="size-3" />
                      Checksum Valid
                    </Badge>
                  ) : (
                    <Badge
                      variant="outline"
                      className="border-slate-200 bg-slate-100 text-[10px] text-slate-600"
                    >
                      Unverified
                    </Badge>
                  )}
                </div>
              </div>

              <div className="rounded-lg border border-border bg-secondary/40 p-3">
                <p className="text-[11px] font-medium text-muted-foreground">
                  Import Export Code (IEC)
                </p>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-xs font-medium text-foreground">
                    {profile.legal_identity.iec_status === "registered_demo"
                      ? "DGFT IEC Listed"
                      : profile.legal_identity.iec_status === "registered_public"
                        ? "Public IEC Mention"
                        : "Unverified"}
                  </span>
                  {profile.legal_identity.iec_status === "registered_demo" ? (
                    tierBadge("demo_preset")
                  ) : profile.legal_identity.iec_status ===
                    "registered_public" ? (
                    tierBadge("public_source")
                  ) : (
                    <Badge
                      variant="outline"
                      className="border-slate-200 bg-slate-100 text-[10px] text-slate-600"
                    >
                      Pending Check
                    </Badge>
                  )}
                </div>
              </div>
            </div>

            {isTrader && (
              <p className="flex items-start gap-1.5 rounded-md border border-amber-200 bg-amber-50/70 px-2.5 py-2 text-[11px] text-amber-900">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-700" />
                <span>
                  Intermediary / Trading Company: confirm which subcontracted
                  mill manufactures your goods and ensure compliance
                  certificates match the actual factory.
                </span>
              </p>
            )}
          </section>

          {/* 2. Expos & Export Councils */}
          <section className="space-y-3 rounded-xl border border-border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-foreground/85">
                <Globe className="size-3.5 text-muted-foreground" />
                2. Expos &amp; Export Councils
              </h3>
              <div className="flex items-center gap-1.5">
                {profile.public_check_cached_at && (
                  <button
                    type="button"
                    disabled={checkingPublic}
                    onClick={() => void handlePublicCheck(true)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                  >
                    <RefreshCw
                      className={`size-3 ${checkingPublic ? "animate-spin" : ""}`}
                    />
                    Refresh
                  </button>
                )}
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="border-border"
                  disabled={checkingPublic}
                  onClick={() => void handlePublicCheck(false)}
                >
                  {checkingPublic ? "Checking..." : "Check Public Signals"}
                </Button>
              </div>
            </div>

            {profile.public_check_notes && (
              <p className="text-[11px] text-muted-foreground">
                {profile.public_check_notes}
              </p>
            )}

            {profile.expos_and_councils.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                No trade expo or export council listings recorded yet (AEPC,
                FIEO, EEPC, Bharat Tex, IHGF). Click &ldquo;Check Public
                Signals&rdquo; to search.
              </p>
            ) : (
              <div className="space-y-2">
                {profile.expos_and_councils.map((item, idx) => (
                  <div
                    key={`${item.name}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-xs"
                  >
                    <div className="space-y-0.5">
                      <p className="font-medium text-foreground">{item.name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {item.year_or_status}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {tierBadge(item.verification_tier)}
                      {item.source_url && (
                        <a
                          href={item.source_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-foreground/85 underline-offset-4 hover:text-foreground hover:underline"
                        >
                          Source
                          <ExternalLink className="size-3" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 3. Verified Certificates */}
          <section className="space-y-3 rounded-xl border border-border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-foreground/85">
                <Award className="size-3.5 text-muted-foreground" />
                3. Verified Certificates
              </h3>
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp"
                  className="hidden"
                  onChange={(e) => void handleCertificateFileSelected(e)}
                />
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="border-border"
                  disabled={uploadingCert}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <FileUp className="size-3" />
                  {uploadingCert ? "Analyzing..." : "Upload Certificate PDF"}
                </Button>
              </div>
            </div>

            {profile.certifications.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                No compliance certificates uploaded yet. Upload GOTS, ISO, or
                OEKO-TEX PDFs to verify expiry and holder entity name.
              </p>
            ) : (
              <div className="space-y-2">
                {profile.certifications.map((cert, idx) => {
                  const isPending = cert.status === "pending";
                  const isPublicClaim = cert.status === "public_claim";
                  const hasAlert =
                    !isPending &&
                    (cert.is_expired ||
                      cert.entity_name_matches_supplier === false);

                  return (
                    <div
                      key={`${cert.cert_type}-${cert.cert_number ?? idx}`}
                      className={`space-y-2 rounded-lg border p-3 text-xs ${
                        hasAlert
                          ? "border-rose-200 bg-rose-50/40"
                          : "border-border bg-card"
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold text-foreground">
                            {cert.cert_type}
                            {cert.cert_number ? ` · #${cert.cert_number}` : ""}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            Issuer: {cert.issuer ?? "Not specified"}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {tierBadge(cert.verification_tier)}

                          {isPending ? (
                            <Badge
                              variant="outline"
                              className="border-amber-200 bg-amber-50 text-[10px] text-amber-800"
                            >
                              Pending
                            </Badge>
                          ) : isPublicClaim ? (
                            <Badge
                              variant="outline"
                              className="border-slate-200 bg-slate-100 text-[10px] text-slate-600"
                            >
                              PDF Not Uploaded
                            </Badge>
                          ) : cert.is_expired ? (
                            <Badge
                              variant="outline"
                              className="gap-1 border-rose-200 bg-rose-50 text-[10px] text-rose-700"
                            >
                              <XCircle className="size-3" />
                              Expired ({cert.expiry_date})
                            </Badge>
                          ) : cert.expiry_date ? (
                            <Badge
                              variant="outline"
                              className="gap-1 border-emerald-200 bg-emerald-50 text-[10px] text-emerald-700"
                            >
                              <CheckCircle2 className="size-3" />
                              Valid until {cert.expiry_date}
                            </Badge>
                          ) : (
                            <Badge
                              variant="outline"
                              className="border-amber-200 bg-amber-50 text-[10px] text-amber-800"
                            >
                              Expiry Missing
                            </Badge>
                          )}
                        </div>
                      </div>

                      {!isPublicClaim && (
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-[11px]">
                          <span className="text-muted-foreground">
                            Holder on cert:{" "}
                            <strong className="font-medium text-foreground">
                              {cert.entity_name_on_cert ?? "Not stated"}
                            </strong>
                          </span>
                          {cert.entity_name_matches_supplier === true ? (
                            <Badge
                              variant="outline"
                              className="gap-1 border-emerald-200 bg-emerald-50 text-[10px] text-emerald-700"
                            >
                              <CheckCircle2 className="size-3" />
                              Entity Matches Supplier
                            </Badge>
                          ) : cert.entity_name_matches_supplier === false ? (
                            <Badge
                              variant="outline"
                              className="gap-1 border-rose-200 bg-rose-50 text-[10px] text-rose-700"
                            >
                              <ShieldAlert className="size-3" />
                              Entity Mismatch
                            </Badge>
                          ) : null}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 4. Physical Inspection Status */}
          <section className="space-y-2.5 rounded-xl border border-border bg-secondary/40 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-foreground/85">
                <ClipboardCheck className="size-3.5 text-muted-foreground" />
                4. Physical Inspection Status
              </h3>
              <Badge
                variant="outline"
                className="border-amber-200 bg-amber-50 text-[10px] font-medium text-amber-800"
              >
                {profile.physical_verification.factory_audit_status === "verified"
                  ? "Audit Completed"
                  : "Pending Third-Party Audit"}
              </Badge>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              AI extraction and public registry checks cannot verify actual
              factory machinery, production capacity, or working conditions.
              Schedule an independent on-site inspection before releasing
              advance payment:
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              {profile.physical_verification.recommended_agencies.map(
                (agency) => (
                  <Badge
                    key={agency}
                    variant="outline"
                    className="border-border bg-card text-[11px] font-medium text-foreground/85"
                  >
                    {agency}
                  </Badge>
                )
              )}
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
