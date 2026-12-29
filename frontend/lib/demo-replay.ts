import {
  Artifact,
  Supplier,
  resetProjectDemo,
  uploadSupplierArtifact,
} from "@/lib/api";

interface DemoFixturePlanItem {
  slug: string;
  path: string;
  filename: string;
  mime: string;
  type: "quotation_pdf" | "voice_note";
  lang: string;
  label: string;
}

export const TIRUPPUR_DEMO_FIXTURES: DemoFixturePlanItem[] = [
  {
    slug: "kaveri-knitwear-mills",
    path: "/demo_fixtures/kaveri_knitwear_compliant_quote.pdf",
    filename: "kaveri_knitwear_compliant_quote.pdf",
    mime: "application/pdf",
    type: "quotation_pdf",
    lang: "en-IN",
    label: "Kaveri Knitwear (220 GSM, missing freight)",
  },
  {
    slug: "deccan-apparel-sourcing",
    path: "/demo_fixtures/deccan_apparel_200gsm_trap_quote.pdf",
    filename: "deccan_apparel_200gsm_trap_quote.pdf",
    mime: "application/pdf",
    type: "quotation_pdf",
    lang: "en-IN",
    label: "Deccan Apparel (200 GSM trap + label fee)",
  },
  {
    slug: "deccan-apparel-sourcing",
    path: "/demo_fixtures/supplier_prompt_injection_test.pdf",
    filename: "supplier_prompt_injection_test.pdf",
    mime: "application/pdf",
    type: "quotation_pdf",
    lang: "en-IN",
    label: "Prism Prompt Injection Fixture",
  },
  {
    slug: "noyyal-cotton-exports",
    path: "/demo_fixtures/noyyal_cotton_initial_quote.pdf",
    filename: "noyyal_cotton_initial_quote.pdf",
    mime: "application/pdf",
    type: "quotation_pdf",
    lang: "en-IN",
    label: "Noyyal Cotton PDF (MOQ 1000)",
  },
  {
    slug: "noyyal-cotton-exports",
    path: "/demo_fixtures/noyyal_cotton_hindi_voice_note.wav",
    filename: "noyyal_cotton_hindi_voice_note.wav",
    mime: "audio/wav",
    type: "voice_note",
    lang: "hi-IN",
    label: "Noyyal Hindi Voice Note (MOQ 1500)",
  },
];

export async function replayTiruppurDemoScenario(params: {
  projectId: string;
  suppliers: Supplier[];
  existingArtifacts?: Artifact[];
  resetFirst: boolean;
  onProgress?: (status: string) => void;
}): Promise<number> {
  const {
    projectId,
    suppliers,
    existingArtifacts = [],
    resetFirst,
    onProgress,
  } = params;

  if (resetFirst) {
    onProgress?.("Resetting workspace to Spec v1…");
    await resetProjectDemo(projectId);
  }

  const existingNames = resetFirst
    ? new Set<string>()
    : new Set(existingArtifacts.map((a) => a.filename));

  let uploadedCount = 0;
  for (let i = 0; i < TIRUPPUR_DEMO_FIXTURES.length; i += 1) {
    const item = TIRUPPUR_DEMO_FIXTURES[i];
    const supplier = suppliers.find((s) => s.slug === item.slug);
    if (!supplier || existingNames.has(item.filename)) {
      continue;
    }

    onProgress?.(
      `Analyzing ${i + 1}/${TIRUPPUR_DEMO_FIXTURES.length}: ${item.label}…`
    );
    const res = await fetch(item.path);
    if (!res.ok) {
      throw new Error(`Could not load demo fixture ${item.filename}`);
    }
    const blob = await res.blob();
    const sampleFile = new File([blob], item.filename, { type: item.mime });
    await uploadSupplierArtifact(projectId, {
      supplierId: supplier.id,
      artifactType: item.type,
      sourceLanguage: item.lang,
      file: sampleFile,
    });
    uploadedCount += 1;
  }

  return uploadedCount;
}
