/**
 * Typed FastAPI client for SourceRelay.
 *
 * Security boundary:
 * The browser communicates ONLY with FastAPI (`NEXT_PUBLIC_API_BASE_URL`).
 * All Sarvam AI keys and upstream calls live strictly inside `backend/app/sarvam/`.
 */

const DEFAULT_API_BASE_URL =
  process.env.NODE_ENV === "production"
    ? "https://sourcerelay-backend.vercel.app"
    : "http://localhost:8000";

function normalizeApiBaseUrl(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim().replace(/^["']+|["']+$/g, "");
  if (!trimmed) return DEFAULT_API_BASE_URL;

  // Extract URL target if a markdown link like `[label](https://...)` was pasted into env vars.
  const mdLinkMatch = /^\[[^\]]*\]\((https?:\/\/[^)\s]+)\)\/*$/i.exec(trimmed);
  const candidate = mdLinkMatch ? mdLinkMatch[1] : trimmed;

  // Strip any accidental surrounding brackets/whitespace and trailing slashes.
  const cleaned = candidate
    .replace(/\/+$/, "")
    .replace(/^[\[\]\s]+|[\[\]\s]+$/g, "")
    .replace(/\/+$/, "");

  return cleaned || DEFAULT_API_BASE_URL;
}

export const API_BASE_URL = normalizeApiBaseUrl(
  process.env.NEXT_PUBLIC_API_BASE_URL
);

export const MISSING_VALUE = "missing" as const;

export interface HealthPayload {
  status: string;
  service: string;
  version: string;
  environment: string;
  sarvam_api_key_configured: boolean;
  database_url_configured: boolean;
  database_connected: boolean;
  timestamp_utc: string;
}

export interface EvidenceReference {
  document_name: string;
  page: number | null;
  audio_timestamp: string | null;
  bbox: number[] | null;
  raw_snippet: string;
  confidence: number;
}

export type EvidenceComparisonResult =
  | "COMPLIANT"
  | "NON-COMPLIANT"
  | "INSUFFICIENT DATA"
  | "CONTRADICTION DETECTED"
  | "STALE AGAINST CURRENT SPEC";

export type EvidenceSourceType = "PDF" | "Image" | "Voice Note" | "Manual";

export type EvidenceTierLabel =
  | "DOCUMENT PROVIDED"
  | "SELF-DECLARED"
  | "DEMO DATA";

export interface SelectedCellEvidence {
  supplierId: string;
  supplierName: string;
  fieldKey: string;
  fieldLabel: string;
  requestedValue: string;
  supplierStatedValue: string;
  comparisonResult: EvidenceComparisonResult;
  deterministicReason: string;
  recommendedNextAction: string;
  sourceType: EvidenceSourceType;
  fileName: string;
  pageOrTimestamp: string;
  extractionConfidence: number | null;
  evidenceTier: EvidenceTierLabel;
  specVersionUsed: number | null;
  activeSpecVersion: number;
  citation?: EvidenceReference | null;
  artifact?: Artifact | null;
}

export type RuleType =
  | "numeric_min"
  | "numeric_max"
  | "numeric_tolerance"
  | "exact"
  | "boolean";

export interface TechnicalSpecItem {
  key: string;
  label: string;
  value: string | number | boolean | null;
  unit?: string | null;
  rule_type: RuleType;
  tolerance?: number | null;
  source_citation?: string | null;
}

export interface ProductSpecData {
  product_name: string;
  category: string;
  quantity: number | "missing";
  destination: string;
  target_unit_price_usd: number | "missing";
  max_lead_time_days: number | "missing";
  incoterm: string;
  notes: string;
  technical_specs: TechnicalSpecItem[];
}

export interface ProductSpec {
  id: string;
  project_id: string;
  version: number;
  is_active: boolean;
  spec_data: ProductSpecData;
  missing_fields: string[];
  evidence: Record<string, EvidenceReference>;
  created_by: string;
  created_at: string;
}

export interface VerificationBadge {
  label: string;
  status:
    | "verified_demo"
    | "pending_demo"
    | "unverified_demo"
    | "public_listing"
    | "unverified"
    | "pending"
    | "verified";
  is_demo_data: boolean;
  note: string;
}

export interface CredibilityLegalIdentity {
  gstin: string | null;
  gstin_valid_checksum: boolean;
  iec_status: string;
  entity_type: string;
}

export interface CredibilityExpoCouncil {
  name: string;
  year_or_status: string;
  source_url: string | null;
  verification_tier: "public_source" | "demo_preset" | "supplier_declared";
}

export interface CredibilityCertification {
  cert_type: string;
  cert_number: string | null;
  issuer: string | null;
  entity_name_on_cert: string | null;
  expiry_date: string | null;
  is_expired: boolean;
  entity_name_matches_supplier: boolean | null;
  source_artifact_id: string | null;
  source_url?: string | null;
  filename?: string | null;
  verification_tier?: string;
  status?: string | null;
}

export interface CredibilityPhysicalVerification {
  factory_audit_status: string;
  recommended_agencies: string[];
}

export interface CredibilityProfile {
  legal_identity: CredibilityLegalIdentity;
  expos_and_councils: CredibilityExpoCouncil[];
  certifications: CredibilityCertification[];
  physical_verification: CredibilityPhysicalVerification;
  public_check_cached_at?: string | null;
  public_check_provider?: string | null;
  public_check_query?: string | null;
  public_check_notes?: string | null;
}

export type DiscoveryChannel =
  | "IndiaMART"
  | "Alibaba"
  | "Global Sources"
  | "Trade Expo"
  | "WhatsApp / Direct"
  | "Live Discovery"
  | "Demo Preset";

export const IMPORT_CHANNELS: DiscoveryChannel[] = [
  "IndiaMART",
  "Alibaba",
  "Global Sources",
  "Trade Expo",
  "WhatsApp / Direct",
];

export interface Supplier {
  id: string;
  project_id?: string | null;
  slug: string;
  name: string;
  cluster: string;
  supplier_type: string;
  discovery_channel?: string | null;
  languages: string[];
  specialties: string[];
  stated_moq: number | null;
  demo_disclaimer: string;
  verification_badges: VerificationBadge[];
  profile_metadata: Record<string, unknown>;
  credibility_profile?: CredibilityProfile;
  source_type?: string | null;
  discovered_at?: string | null;
  source_url?: string | null;
  source_domain?: string | null;
  preferred_language?: string | null;
  claimed_capabilities?: string | null;
  created_at: string;
}

export interface SupplierCredibilityCheckResponse {
  supplier_id: string;
  cached: boolean;
  search_provider?: string | null;
  search_query?: string | null;
  credibility_profile: CredibilityProfile;
  supplier: Supplier;
}

export type SupportedLanguageCode =
  | "hi-IN"
  | "ta-IN"
  | "gu-IN"
  | "ml-IN"
  | "en-IN";

export const LANGUAGE_ROUTING: Record<
  SupportedLanguageCode,
  {
    label: string;
    shortLabel: string;
    speakers: Array<{ id: string; label: string }>;
  }
> = {
  "hi-IN": {
    label: "Hindi (हिन्दी)",
    shortLabel: "Hindi",
    speakers: [
      { id: "shubh_hi_customer", label: "Shubh (Hindi)" },
      { id: "ritu_hi_conversation", label: "Ritu (Hindi)" },
      { id: "aditya_hi_conversational", label: "Aditya (Hindi)" },
    ],
  },
  "ta-IN": {
    label: "Tamil (தமிழ்)",
    shortLabel: "Tamil",
    speakers: [
      { id: "gokul_ta_narration", label: "Gokul (Tamil)" },
      { id: "vijay_ta_narration", label: "Vijay (Tamil)" },
      { id: "aravind_ta_ads", label: "Aravind (Tamil)" },
    ],
  },
  "gu-IN": {
    label: "Gujarati (ગુજરાતી)",
    shortLabel: "Gujarati",
    speakers: [
      { id: "pooja_gu_customer", label: "Pooja (Gujarati)" },
      { id: "bhavik_gu_conversation", label: "Bhavik (Gujarati)" },
      { id: "pooja_gu_conversational", label: "Pooja Conversational" },
    ],
  },
  "ml-IN": {
    label: "Malayalam (മലയാളം)",
    shortLabel: "Malayalam",
    speakers: [
      { id: "shubh", label: "Shubh (Malayalam)" },
      { id: "ritu", label: "Ritu (Malayalam)" },
      { id: "priya", label: "Priya (Malayalam)" },
    ],
  },
  "en-IN": {
    label: "English (India)",
    shortLabel: "English",
    speakers: [
      { id: "shubh_en_narration", label: "Shubh (English)" },
      { id: "neha_en_customer", label: "Neha (English)" },
      { id: "ishita_en_customer", label: "Ishita (English)" },
    ],
  },
};

export function normalizeLanguageCode(
  raw: string | null | undefined,
  fallback: SupportedLanguageCode = "hi-IN"
): SupportedLanguageCode {
  if (!raw) return fallback;
  const map: Record<string, SupportedLanguageCode> = {
    hi: "hi-IN",
    "hi-in": "hi-IN",
    ta: "ta-IN",
    "ta-in": "ta-IN",
    gu: "gu-IN",
    "gu-in": "gu-IN",
    ml: "ml-IN",
    "ml-in": "ml-IN",
    en: "en-IN",
    "en-in": "en-IN",
  };
  return map[raw.trim().toLowerCase()] ?? fallback;
}

export interface SupplierCreatePayload {
  name: string;
  cluster: string;
  supplier_type: "direct_manufacturer" | "trading_company";
  preferred_language: SupportedLanguageCode;
  stated_moq?: number | null;
  project_id?: string;
  specialties?: string[];
  gstin?: string;
  discovery_channel?: DiscoveryChannel;
  source_url?: string;
}

export interface BusinessCardParseResponse {
  name: string | null;
  city: string | null;
  state: string | null;
  website_or_email: string | null;
  claimed_capabilities: string | null;
  preferred_language: string;
  gstin: string | null;
  raw_text?: string | null;
}

export interface SupplierDiscoverResponse {
  project_id: string;
  cached: boolean;
  search_provider?: string | null;
  search_query?: string | null;
  discovered_count: number;
  suppliers: Supplier[];
}

export interface Artifact {
  id: string;
  project_id: string;
  supplier_id: string | null;
  artifact_type: string;
  filename: string;
  storage_path: string | null;
  mime_type: string | null;
  source_language: string | null;
  raw_text: string | null;
  translated_text: string | null;
  extracted_fields: Record<string, unknown>;
  evidence_refs: Record<string, EvidenceReference>;
  guardrail_status: string;
  guardrail_details: Record<string, unknown>;
  spec_version?: number;
  is_revision?: boolean;
  superseded_by_id?: string | null;
  created_at: string;
}

export interface Deviation {
  id?: string;
  project_id?: string;
  supplier_id?: string | null;
  spec_version?: number;
  axis:
    | "technical"
    | "commercial"
    | "evidence_missing"
    | "contradiction"
    | "security_guardrail"
    | "credibility";
  field_name: string;
  severity: "critical" | "warning" | "info";
  expected_value: string;
  observed_value: string;
  rule_code: string;
  explanation: string;
  evidence: EvidenceReference[];
  resolved?: boolean;
  created_at?: string;
}

export interface AuditEvent {
  id: string;
  project_id: string;
  supplier_id: string | null;
  event_type: string;
  actor: string;
  summary: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface Project {
  id: string;
  title: string;
  buyer_company: string | null;
  destination_city: string;
  destination_country: string;
  raw_intake_text: string | null;
  intake_modality: string;
  active_spec_version: number;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectDetail extends Project {
  specs: ProductSpec[];
  artifacts: Artifact[];
  deviations: Deviation[];
  audit_events: AuditEvent[];
}

export type LandedCostTag =
  | "Supplier-Quoted"
  | "DEMO / ILLUSTRATIVE"
  | "Missing";

export interface LandedCostLineItem {
  key: string;
  label: string;
  amount_usd: number | null;
  tag: LandedCostTag;
  note: string;
}

export interface LandedCostEstimate {
  supplier_id: string;
  supplier_name: string;
  order_quantity: number | null;
  incoterm_code: string | null;
  incoterm_raw: string | null;
  can_calculate_reliably: boolean;
  status_message: string | null;
  has_illustrative_assumptions: boolean;
  estimated_landed_total_usd: number | null;
  effective_landed_unit_usd: number | null;
  supplier_quoted_subtotal_usd: number | null;
  lines: LandedCostLineItem[];
}

export interface LandedCostInputsPayload {
  illustrative_packaging_usd?: number | null;
  illustrative_inland_usd?: number | null;
  illustrative_export_handling_usd?: number | null;
  illustrative_freight_usd?: number | null;
  illustrative_insurance_usd?: number | null;
  import_duty_pct?: number | null;
  import_duty_usd?: number | null;
  inr_per_usd?: number | null;
}

export interface SupplierComparisonReport {
  supplier_id: string;
  supplier_name: string;
  supplier_type: string;
  spec_version: number;
  technical_status: "compliant" | "insufficient_data" | "non_compliant";
  commercial_summary: {
    unit_price_usd: number | "missing";
    moq: number | "missing";
    lead_time_days: number | "missing";
    incoterm: string;
    payment_terms: string;
    exclusions: string[];
    commercial_issues: number;
    fx_note?: string;
    original_price?: number | string;
    original_currency?: string;
  };
  technical_values: Record<string, unknown>;
  evidence_summary: {
    artifact_count: number;
    safe_artifact_count: number;
    fields_verified_count: number;
    fields_missing_count: number;
    missing_field_names: string[];
  };
  contradictions_count: number;
  guardrail_flags_count: number;
  quoted_spec_versions?: number[];
  is_stale_spec?: boolean;
  critical_count?: number;
  landed_cost?: LandedCostEstimate | null;
  deviations: Deviation[];
}

export interface ComparisonResponse {
  project_id: string;
  suppliers: SupplierComparisonReport[];
}

export interface ClarificationDraftResponse {
  thread_id: string;
  status: string;
  explanation_summary: string;
  draft_english: string;
  comparison_reports: SupplierComparisonReport[];
}

export interface ClarificationApproveResponse {
  thread_id: string;
  status: string;
  approved: boolean;
  final_english: string;
  target_language_code?: string;
  translated_text?: string | null;
  hindi_text: string | null;
  audio_base64: string | null;
  audio_mime_type: string | null;
}

export interface PendingClarificationDraft {
  thread_id: string;
  supplier_id: string;
  spec_version: number;
  status: string;
  explanation_summary: string;
  draft_english: string;
  created_at: string;
}

export interface RagChunk {
  artifact_id: string;
  document_name: string;
  location: string;
  text: string;
  similarity: number;
}

export interface RagAskResponse {
  answer: string;
  cited_documents: string[];
  chunks: RagChunk[];
}

export type ExpoCategory =
  | "all"
  | "apparel"
  | "packaging"
  | "engineering"
  | "handicrafts";

export interface TradeExpo {
  id: string;
  category: string;
  name: string;
  dates_text: string;
  city: string;
  organizer: string;
  summary: string;
  source_url: string;
  is_fallback: boolean;
  fetched_at: string;
}

export interface TradeExpoListResponse {
  category: string;
  cached: boolean;
  is_fallback: boolean;
  fetched_at: string | null;
  expos: TradeExpo[];
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    cache: "no-store",
  });

  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const body = (await response.json()) as { detail?: string };
      if (body.detail) {
        message = body.detail;
      }
    } catch {
      // Fallback to HTTP status message if error body is non-JSON
    }
    throw new Error(message);
  }

  return (await response.json()) as T;
}

export function getHealth(): Promise<HealthPayload> {
  return requestJson<HealthPayload>("/health");
}

export function listProjects(): Promise<Project[]> {
  return requestJson<Project[]>("/api/projects");
}

export function createProject(payload: {
  title: string;
  buyer_company?: string;
  destination_city: string;
  destination_country: string;
  raw_intake_text?: string;
  intake_modality?: string;
}): Promise<ProjectDetail> {
  return requestJson<ProjectDetail>("/api/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function getProject(projectId: string): Promise<ProjectDetail> {
  return requestJson<ProjectDetail>(`/api/projects/${projectId}`);
}

export function resetProjectDemo(projectId: string): Promise<ProjectDetail> {
  return requestJson<ProjectDetail>(`/api/projects/${projectId}/demo/reset`, {
    method: "POST",
  });
}

export function submitMultimodalIntake(
  projectId: string,
  params: {
    rawText?: string;
    modality: "text" | "voice" | "pdf" | "image" | "multimodal";
    sourceLanguage?: string;
    file?: File | null;
  }
): Promise<ProductSpec> {
  const form = new FormData();
  form.append("modality", params.modality);
  if (params.sourceLanguage) {
    form.append("source_language", params.sourceLanguage);
  }
  if (params.rawText && params.rawText.trim()) {
    form.append("raw_text", params.rawText.trim());
  }
  if (params.file) {
    form.append("file", params.file);
  }
  return requestJson<ProductSpec>(`/api/projects/${projectId}/intake`, {
    method: "POST",
    body: form,
  });
}

export function updateProjectSpec(
  projectId: string,
  payload: {
    spec_data: ProductSpecData;
    evidence?: Record<string, EvidenceReference>;
    created_by?: string;
  }
): Promise<ProductSpec> {
  return requestJson<ProductSpec>(`/api/projects/${projectId}/spec`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function listSuppliers(projectId?: string): Promise<Supplier[]> {
  const qs = projectId ? `?project_id=${encodeURIComponent(projectId)}` : "";
  return requestJson<Supplier[]>(`/api/suppliers${qs}`);
}

export function createSupplier(
  payload: SupplierCreatePayload
): Promise<Supplier> {
  return requestJson<Supplier>("/api/suppliers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function parseSupplierBusinessCard(
  file: File
): Promise<BusinessCardParseResponse> {
  const form = new FormData();
  form.append("file", file);
  return requestJson<BusinessCardParseResponse>(
    "/api/suppliers/parse-business-card",
    {
      method: "POST",
      body: form,
    }
  );
}

export function updateSupplierLanguage(
  supplierId: string,
  preferredLanguage: SupportedLanguageCode
): Promise<Supplier> {
  return requestJson<Supplier>(`/api/suppliers/${supplierId}/language`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ preferred_language: preferredLanguage }),
  });
}

export function discoverProjectSuppliers(
  projectId: string,
  forceRefresh = false
): Promise<SupplierDiscoverResponse> {
  return requestJson<SupplierDiscoverResponse>(
    `/api/projects/${projectId}/suppliers/discover`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force_refresh: forceRefresh }),
    }
  );
}

export function removeProjectSupplier(
  projectId: string,
  supplierId: string
): Promise<{ deleted: boolean; supplier_id: string }> {
  return requestJson<{ deleted: boolean; supplier_id: string }>(
    `/api/projects/${projectId}/suppliers/${supplierId}`,
    { method: "DELETE" }
  );
}

export function uploadSupplierArtifact(
  projectId: string,
  params: {
    supplierId: string;
    artifactType:
      | "quotation_pdf"
      | "quotation_image"
      | "voice_note"
      | "text_message"
      | "certificate";
    sourceLanguage?: string;
    textBody?: string;
    filename?: string;
    isRevision?: boolean;
    file?: File | null;
  }
): Promise<Artifact> {
  const form = new FormData();
  form.append("supplier_id", params.supplierId);
  form.append("artifact_type", params.artifactType);
  form.append("source_language", params.sourceLanguage ?? "unknown");
  form.append("is_revision", params.isRevision ? "true" : "false");
  if (params.textBody && params.textBody.trim()) {
    form.append("text_body", params.textBody.trim());
  }
  if (params.filename) {
    form.append("filename", params.filename);
  }
  if (params.file) {
    form.append("file", params.file);
  }
  return requestJson<Artifact>(`/api/projects/${projectId}/artifacts/upload`, {
    method: "POST",
    body: form,
  });
}

export function checkSupplierCredibility(
  supplierId: string,
  forceRefresh = false
): Promise<SupplierCredibilityCheckResponse> {
  return requestJson<SupplierCredibilityCheckResponse>(
    `/api/suppliers/${supplierId}/credibility/check`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force_refresh: forceRefresh }),
    }
  );
}

export function getProjectComparison(
  projectId: string
): Promise<ComparisonResponse> {
  return requestJson<ComparisonResponse>(`/api/projects/${projectId}/comparison`);
}

export function runProjectComparison(
  projectId: string
): Promise<ComparisonResponse> {
  return requestJson<ComparisonResponse>(`/api/projects/${projectId}/compare`, {
    method: "POST",
  });
}

export function estimateProjectLandedCost(
  projectId: string,
  payload: LandedCostInputsPayload
): Promise<{ project_id: string; estimates: LandedCostEstimate[] }> {
  return requestJson<{ project_id: string; estimates: LandedCostEstimate[] }>(
    `/api/projects/${projectId}/landed-cost`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
}

export function getPendingClarifications(
  projectId: string
): Promise<PendingClarificationDraft[]> {
  return requestJson<PendingClarificationDraft[]>(
    `/api/projects/${projectId}/clarify/pending`
  );
}

export interface SelectedIssueCitation {
  id: string;
  label: string;
  field_name: string;
  rule_code: string;
  expected_value: string;
  observed_value: string;
  explanation: string;
  citations: Array<{
    document_name: string;
    page?: number | null;
    audio_timestamp?: string | null;
    raw_snippet: string;
  }>;
}

export interface PoCaveat {
  severity: "critical" | "warning" | "info";
  axis: string;
  rule_code: string;
  field_name: string;
  message: string;
}

export interface PoSafetyCheckResult {
  supplier_id: string;
  supplier_name: string;
  spec_version: number;
  has_caveats: boolean;
  critical_count: number;
  warning_count: number;
  caveats: PoCaveat[];
}

export function draftClarification(
  projectId: string,
  supplierId: string,
  selectedIssues: SelectedIssueCitation[] = []
): Promise<ClarificationDraftResponse> {
  return requestJson<ClarificationDraftResponse>(
    `/api/projects/${projectId}/clarify/draft`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        supplier_id: supplierId,
        selected_issues: selectedIssues,
      }),
    }
  );
}

export function checkPoDraftSafety(
  projectId: string,
  supplierId: string
): Promise<PoSafetyCheckResult> {
  return requestJson<PoSafetyCheckResult>(
    `/api/projects/${projectId}/documents/po-draft/check?supplier_id=${encodeURIComponent(
      supplierId
    )}`
  );
}

export async function downloadPoDraftPdf(
  projectId: string,
  supplierId: string,
  confirmWithCaveats = false
): Promise<{ blob: Blob; filename: string }> {
  const response = await fetch(
    `${API_BASE_URL}/api/projects/${projectId}/documents/po-draft`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        supplier_id: supplierId,
        confirm_with_caveats: confirmWithCaveats,
      }),
      cache: "no-store",
    }
  );
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const body = (await response.json()) as { detail?: string };
      if (body.detail) message = body.detail;
    } catch {
      // ignore non-json
    }
    throw new Error(message);
  }
  const disposition = response.headers.get("content-disposition") ?? "";
  const match = /filename="([^"]+)"/i.exec(disposition);
  const filename = match?.[1] ?? "SourceRelay_DRAFT_PO.pdf";
  const blob = await response.blob();
  return { blob, filename };
}

export function approveClarification(
  projectId: string,
  payload: {
    thread_id: string;
    approved: boolean;
    edited_english?: string;
    speaker?: string;
    target_language_code?: SupportedLanguageCode;
  }
): Promise<ClarificationApproveResponse> {
  return requestJson<ClarificationApproveResponse>(
    `/api/projects/${projectId}/clarify/approve`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
}

export function getArtifactFileUrl(projectId: string, artifactId: string): string {
  return `${API_BASE_URL}/api/projects/${projectId}/artifacts/${artifactId}/file`;
}

export function getAuditAudioUrl(projectId: string, eventId: string): string {
  return `${API_BASE_URL}/api/projects/${projectId}/audit-audio/${eventId}`;
}

export function askProjectAssistant(
  projectId: string,
  question: string,
  topK = 5
): Promise<RagAskResponse> {
  return requestJson<RagAskResponse>(`/api/projects/${projectId}/ask`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, top_k: topK }),
  });
}

export function getTradeExpos(
  category: ExpoCategory = "all",
  forceRefresh = false
): Promise<TradeExpoListResponse> {
  const qs = new URLSearchParams({
    category,
    force_refresh: forceRefresh ? "true" : "false",
  });
  return requestJson<TradeExpoListResponse>(`/api/expos?${qs.toString()}`);
}
