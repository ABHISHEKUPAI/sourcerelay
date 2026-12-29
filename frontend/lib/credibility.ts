import {
  CredibilityProfile,
  Deviation,
  Supplier,
} from "@/lib/api";

export type TrustStatusLabel =
  | "VERIFIED"
  | "DOCUMENT PROVIDED"
  | "SELF-DECLARED"
  | "NOT PROVIDED"
  | "EXPIRED / NEEDS REVIEW"
  | "DEMO DATA";

export interface TrustDimension {
  key:
    | "legal_identity"
    | "gst_registration"
    | "iec"
    | "factory_address"
    | "factory_inspection"
    | "production_capacity"
    | "certifications"
    | "export_history";
  label: string;
  status: TrustStatusLabel;
  detail: string;
}

export interface CredibilitySummary {
  score: number;
  hasCertAlert: boolean;
  certAlertDetails: string[];
  pillLabel: string;
  pillTone: "emerald" | "rose" | "slate";
  pillClassName: string;
}

export const TRUST_STATUS_BADGE_CLASS: Record<TrustStatusLabel, string> = {
  VERIFIED:
    "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300",
  "DOCUMENT PROVIDED":
    "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800/60 dark:bg-sky-950/40 dark:text-sky-300",
  "SELF-DECLARED":
    "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300",
  "NOT PROVIDED":
    "border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300",
  "EXPIRED / NEEDS REVIEW":
    "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300",
  "DEMO DATA":
    "border-border bg-secondary text-muted-foreground",
};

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
      ...(raw?.legal_identity ?? {}),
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

export function buildSupplierTrustDimensions(
  supplier: Supplier,
  deviations: Deviation[] = []
): TrustDimension[] {
  const profile = normalizeCredibilityProfile(supplier);
  const meta = supplier.profile_metadata ?? {};
  const isDemo = supplier.project_id == null || meta.is_demo_data === true;
  const isTrader =
    supplier.supplier_type === "trading_company" ||
    supplier.supplier_type === "Trading Company";

  const certs = profile.certifications;
  const uploadedCerts = certs.filter(
    (c) => c.verification_tier === "uploaded_artifact"
  );
  const certAlertExists =
    certs.some(
      (c) =>
        c.status !== "pending" &&
        (c.is_expired || c.entity_name_matches_supplier === false)
    ) ||
    deviations.some(
      (d) =>
        d.rule_code === "CERT_EXPIRED" || d.rule_code === "CERT_ENTITY_MISMATCH"
    );

  // 1. Legal Business Identity
  const legalStatus: TrustStatusLabel = isDemo
    ? "DEMO DATA"
    : uploadedCerts.some(
          (c) => !c.is_expired && c.entity_name_matches_supplier === true
        )
      ? "DOCUMENT PROVIDED"
      : "SELF-DECLARED";
  const legalDetail = isTrader
    ? `${supplier.name} · Trading Company / Intermediary (verify underlying factory)`
    : `${supplier.name} · Direct Manufacturer`;

  // 2. GST Registration
  const rawLegal = profile.legal_identity as unknown as Record<string, unknown>;
  const gstDocStatus =
    typeof rawLegal.gst_doc_status === "string"
      ? rawLegal.gst_doc_status
      : null;
  let gstStatus: TrustStatusLabel = "NOT PROVIDED";
  let gstDetail = "GSTIN not provided yet.";
  if (gstDocStatus === "needs_review") {
    gstStatus = "EXPIRED / NEEDS REVIEW";
    gstDetail = `Uploaded GST document flagged (${profile.legal_identity.gstin ?? "review required"}).`;
  } else if (gstDocStatus === "document_provided") {
    gstStatus = "DOCUMENT PROVIDED";
    gstDetail = `GST certificate PDF uploaded (${profile.legal_identity.gstin ?? "on file"}).`;
  } else if (isDemo && profile.legal_identity.gstin) {
    gstStatus = "DEMO DATA";
    gstDetail = `Demo GSTIN ${profile.legal_identity.gstin} (checksum valid).`;
  } else if (profile.legal_identity.gstin_valid_checksum && profile.legal_identity.gstin) {
    gstStatus = "VERIFIED";
    gstDetail = `GSTIN ${profile.legal_identity.gstin} passed 15-char modulus-36 checksum.`;
  } else if (profile.legal_identity.gstin) {
    gstStatus = "SELF-DECLARED";
    gstDetail = `GSTIN ${profile.legal_identity.gstin} (unverified).`;
  }

  // 3. Import Export Code (IEC)
  let iecStatus: TrustStatusLabel = "NOT PROVIDED";
  let iecDetail = "DGFT Import Export Code (IEC) not provided.";
  if (profile.legal_identity.iec_status === "needs_review") {
    iecStatus = "EXPIRED / NEEDS REVIEW";
    iecDetail = "Uploaded IEC certificate failed expiry or legal entity match.";
  } else if (profile.legal_identity.iec_status === "document_provided") {
    iecStatus = "DOCUMENT PROVIDED";
    iecDetail = "IEC certificate PDF uploaded & entity-matched.";
  } else if (profile.legal_identity.iec_status === "registered_demo") {
    iecStatus = "DEMO DATA";
    iecDetail = "Demo IEC registration preset.";
  } else if (profile.legal_identity.iec_status === "registered_public") {
    iecStatus = "SELF-DECLARED";
    iecDetail = "Public web listing mentions DGFT IEC registration.";
  }

  // 4. Factory Address
  const addrStatus: TrustStatusLabel = isDemo
    ? "DEMO DATA"
    : isTrader
      ? "NOT PROVIDED"
      : supplier.cluster
        ? "SELF-DECLARED"
        : "NOT PROVIDED";
  const addrDetail = isTrader
    ? `${supplier.cluster} (intermediary office; mill address unverified)`
    : supplier.cluster || "Factory address not provided.";

  // 5. Factory Inspection
  const auditDone =
    profile.physical_verification.factory_audit_status === "verified";
  const inspectionStatus: TrustStatusLabel = auditDone
    ? "VERIFIED"
    : "NOT PROVIDED";
  const inspectionDetail = auditDone
    ? "Third-party on-site inspection completed."
    : `Not conducted yet — recommended: ${profile.physical_verification.recommended_agencies.join(", ")}.`;

  // 6. Production Capacity
  const monthlyCap =
    typeof meta.monthly_capacity_units === "number"
      ? meta.monthly_capacity_units
      : null;
  const capacityStatus: TrustStatusLabel = isDemo
    ? "DEMO DATA"
    : monthlyCap || supplier.stated_moq
      ? "SELF-DECLARED"
      : "NOT PROVIDED";
  const capacityDetail = monthlyCap
    ? `${monthlyCap.toLocaleString()} units/month (MOQ ${supplier.stated_moq?.toLocaleString() ?? "N/A"})`
    : supplier.stated_moq
      ? `Stated MOQ ${supplier.stated_moq.toLocaleString()} pcs (monthly capacity unconfirmed)`
      : "Monthly production capacity not provided.";

  // 7. Certifications
  let certStatus: TrustStatusLabel = "NOT PROVIDED";
  let certDetail = "No compliance certificates uploaded yet.";
  if (certAlertExists) {
    certStatus = "EXPIRED / NEEDS REVIEW";
    certDetail = "Expired or third-party entity mismatch detected on certificate.";
  } else if (
    uploadedCerts.some(
      (c) => !c.is_expired && c.entity_name_matches_supplier !== false
    )
  ) {
    certStatus = "DOCUMENT PROVIDED";
    certDetail = `${uploadedCerts.length} certificate PDF(s) uploaded & checked.`;
  } else if (certs.some((c) => c.verification_tier === "demo_preset")) {
    certStatus = "DEMO DATA";
    certDetail = `${certs.length} demo preset certificate(s).`;
  } else if (certs.length > 0) {
    certStatus = "SELF-DECLARED";
    certDetail = `${certs.length} public claim(s) — certificate PDF not uploaded.`;
  }

  // 8. Export History
  const exportPorts = Array.isArray(meta.export_ports)
    ? (meta.export_ports as string[])
    : [];
  const publicExpos = profile.expos_and_councils.filter(
    (e) => e.verification_tier === "public_source"
  );
  let exportStatus: TrustStatusLabel = "NOT PROVIDED";
  let exportDetail = "No verified export history or trade council records.";
  if (publicExpos.length > 0) {
    exportStatus = "VERIFIED";
    exportDetail = `${publicExpos.map((e) => e.name).join(", ")} (public source link).`;
  } else if (isDemo && (profile.expos_and_councils.length > 0 || exportPorts.length > 0)) {
    exportStatus = "DEMO DATA";
    exportDetail = `Demo export ports: ${exportPorts.join(", ") || "N/A"} · ${profile.expos_and_councils.length} council/expo preset(s).`;
  }

  return [
    {
      key: "legal_identity",
      label: "Legal Business Identity",
      status: legalStatus,
      detail: legalDetail,
    },
    {
      key: "gst_registration",
      label: "GST Registration",
      status: gstStatus,
      detail: gstDetail,
    },
    {
      key: "iec",
      label: "Import Export Code (IEC)",
      status: iecStatus,
      detail: iecDetail,
    },
    {
      key: "factory_address",
      label: "Factory Address",
      status: addrStatus,
      detail: addrDetail,
    },
    {
      key: "factory_inspection",
      label: "Factory Inspection",
      status: inspectionStatus,
      detail: inspectionDetail,
    },
    {
      key: "production_capacity",
      label: "Production Capacity",
      status: capacityStatus,
      detail: capacityDetail,
    },
    {
      key: "certifications",
      label: "Certifications",
      status: certStatus,
      detail: certDetail,
    },
    {
      key: "export_history",
      label: "Export History",
      status: exportStatus,
      detail: exportDetail,
    },
  ];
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
      pillLabel: "EXPIRED / NEEDS REVIEW",
      pillTone: "rose",
      pillClassName:
        "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/45 dark:text-rose-300",
    };
  }

  const isDemo =
    supplier.project_id == null ||
    supplier.profile_metadata?.is_demo_data === true;

  if (isDemo) {
    return {
      score,
      hasCertAlert: false,
      certAlertDetails: [],
      pillLabel: `DEMO DATA · ${score}/4`,
      pillTone: "slate",
      pillClassName: "border-border bg-secondary text-muted-foreground",
    };
  }

  const hasUploadedDoc = profile.certifications.some(
    (c) =>
      c.verification_tier === "uploaded_artifact" &&
      !c.is_expired &&
      c.entity_name_matches_supplier !== false
  );

  if (hasUploadedDoc) {
    return {
      score,
      hasCertAlert: false,
      certAlertDetails: [],
      pillLabel: `DOCUMENT PROVIDED · ${score}/4`,
      pillTone: "emerald",
      pillClassName:
        "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800/60 dark:bg-sky-950/45 dark:text-sky-300",
    };
  }

  if (score === 0) {
    return {
      score: 0,
      hasCertAlert: false,
      certAlertDetails: [],
      pillLabel: "NOT PROVIDED",
      pillTone: "slate",
      pillClassName:
        "border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300",
    };
  }

  return {
    score,
    hasCertAlert: false,
    certAlertDetails: [],
    pillLabel: `Trust: ${score}/4`,
    pillTone: "emerald",
    pillClassName:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/45 dark:text-emerald-300",
  };
}
