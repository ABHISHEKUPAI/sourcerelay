import {
  CredibilityProfile,
  Deviation,
  Supplier,
} from "@/lib/api";

export interface CredibilitySummary {
  score: number;
  hasCertAlert: boolean;
  certAlertDetails: string[];
  pillLabel: string;
  pillTone: "emerald" | "rose" | "slate";
  pillClassName: string;
}

export function normalizeCredibilityProfile(
  supplier: Supplier
): CredibilityProfile {
  const raw = supplier.credibility_profile;
  const metaGstin =
    typeof supplier.profile_metadata?.gstin === "string"
      ? supplier.profile_metadata.gstin
      : null;

  return {
    legal_identity: {
      gstin: raw?.legal_identity?.gstin ?? metaGstin,
      gstin_valid_checksum: Boolean(
        raw?.legal_identity?.gstin_valid_checksum
      ),
      iec_status: raw?.legal_identity?.iec_status ?? "unverified",
      entity_type: raw?.legal_identity?.entity_type ?? supplier.supplier_type,
    },
    expos_and_councils: raw?.expos_and_councils ?? [],
    certifications: raw?.certifications ?? [],
    physical_verification: {
      factory_audit_status:
        raw?.physical_verification?.factory_audit_status ??
        "pending_third_party",
      recommended_agencies:
        raw?.physical_verification?.recommended_agencies ?? [
          "SGS",
          "Intertek",
          "QIMA",
        ],
    },
    public_check_cached_at: raw?.public_check_cached_at ?? null,
    public_check_provider: raw?.public_check_provider ?? null,
    public_check_query: raw?.public_check_query ?? null,
    public_check_notes: raw?.public_check_notes ?? null,
  };
}

export function getCredibilitySummary(
  supplier: Supplier,
  deviations: Deviation[] = []
): CredibilitySummary {
  const profile = normalizeCredibilityProfile(supplier);
  const certAlertDetails: string[] = [];

  for (const cert of profile.certifications) {
    if (cert.status === "pending") continue;
    if (cert.is_expired) {
      certAlertDetails.push(
        `${cert.cert_type}: expired${cert.expiry_date ? ` (${cert.expiry_date})` : ""}`
      );
    }
    if (cert.entity_name_matches_supplier === false) {
      certAlertDetails.push(
        `${cert.cert_type}: entity mismatch (${cert.entity_name_on_cert ?? "unknown"})`
      );
    }
  }

  for (const dev of deviations) {
    if (
      dev.rule_code === "CERT_EXPIRED" ||
      dev.rule_code === "CERT_ENTITY_MISMATCH"
    ) {
      const msg =
        dev.rule_code === "CERT_EXPIRED"
          ? `Expired (${dev.observed_value})`
          : `Entity mismatch (${dev.observed_value})`;
      if (!certAlertDetails.some((x) => x.includes(dev.observed_value))) {
        certAlertDetails.push(msg);
      }
    }
  }

  const hasCertAlert = certAlertDetails.length > 0;

  let score = 0;
  if (profile.legal_identity.gstin_valid_checksum) {
    score += 1;
  }
  if (profile.expos_and_councils.length > 0) {
    score += 1;
  }
  const hasValidCert = profile.certifications.some(
    (c) =>
      c.status !== "pending" &&
      c.status !== "public_claim" &&
      !c.is_expired &&
      c.entity_name_matches_supplier !== false
  );
  if (hasValidCert) {
    score += 1;
  }
  if (profile.physical_verification.factory_audit_status === "verified") {
    score += 1;
  }

  if (hasCertAlert) {
    return {
      score,
      hasCertAlert: true,
      certAlertDetails,
      pillLabel: "Cert Alert ⚠",
      pillTone: "rose",
      pillClassName: "border-rose-200 bg-rose-50 text-rose-700",
    };
  }

  if (score === 0) {
    return {
      score: 0,
      hasCertAlert: false,
      certAlertDetails: [],
      pillLabel: "Unverified",
      pillTone: "slate",
      pillClassName: "border-slate-200 bg-slate-100 text-slate-600",
    };
  }

  return {
    score,
    hasCertAlert: false,
    certAlertDetails: [],
    pillLabel: `Credibility: ${score}/4`,
    pillTone: "emerald",
    pillClassName: "border-emerald-200 bg-emerald-50 text-emerald-700",
  };
}
