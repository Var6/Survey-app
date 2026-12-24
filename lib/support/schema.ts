import { MODULES, type CaseField, type CaseModule } from "@/lib/cases/modules";

/**
 * The "Community Support & Follow-up" form.
 *
 * Page 1 is the same for everyone (date, community, referral, beneficiary,
 * phone). The REFERRAL chosen decides page 2 — what kind of support and which
 * extra questions are asked — then every referral ends with the same proof
 * photo / status / remarks questions. Referral = one of the app's case
 * modules, so a CM closing a case lands on the right page automatically.
 *
 * The "Document Support" page is exactly the old Google Sheet's columns.
 * The other pages are built from each module's own case fields; they can be
 * reshaped here once the original form's other pages are known.
 */
/** A referral is a case module, or "legal_aid", which has no case module behind it. */
export type SupportReferral = CaseModule | "legal_aid";

export interface Referral {
  key: SupportReferral;
  label: string;
  hi: string;
}

export const REFERRALS: Referral[] = [
  { key: "entitlements", label: "Document Support", hi: "दस्तावेज़ सहायता" },
  { key: "health", label: "Health", hi: "स्वास्थ्य" },
  { key: "legal_aid", label: "Legal Aid", hi: "विधिक सहायता" },
  { key: "maternal", label: "Maternal & ICDS", hi: "मातृ स्वास्थ्य / ICDS" },
  { key: "education", label: "Education", hi: "शिक्षा" },
  { key: "early_childhood", label: "Early childhood", hi: "प्रारंभिक बाल्यावस्था" },
  { key: "youth", label: "Youth", hi: "युवा" },
  { key: "women", label: "Women & girls", hi: "महिला एवं किशोरी" },
];

export const REFERRAL_BY_KEY: Record<string, Referral> = Object.fromEntries(
  REFERRALS.map((r) => [r.key, r])
);

export interface SupportType {
  key: string;
  label: string;
  /** Case subcategory this support belongs to. */
  subcategory: string;
  /** For certificates: the document key a case lists in `meta.docs`. */
  doc?: string;
}

/** Document Support page: what the sheet calls "Type of Support". */
const DOCUMENT_TYPES: SupportType[] = [
  { key: "residence_certificate", label: "Residence Certificate", subcategory: "other_documents", doc: "residence_cert" },
  { key: "income_certificate", label: "Income Certificate", subcategory: "other_documents", doc: "income_cert" },
  { key: "caste_certificate", label: "Caste Certificate", subcategory: "other_documents", doc: "caste_cert" },
  { key: "ayushman_card", label: "Ayushman Card", subcategory: "ayushman" },
  { key: "bank_account", label: "Bank Account", subcategory: "bank_account" },
  { key: "aadhaar_card", label: "Aadhaar Card", subcategory: "aadhaar" },
  { key: "ration_card", label: "Ration Card", subcategory: "ration_pds" },
  { key: "voter_id", label: "Voter ID", subcategory: "other_documents", doc: "voter_id" },
  { key: "birth_certificate", label: "Birth Certificate", subcategory: "birth_certificate" },
  { key: "pension", label: "Pension", subcategory: "pension" },
  { key: "disability_certificate", label: "Disability Certificate", subcategory: "disability_certificate" },
  { key: "other_scheme", label: "Other scheme / document", subcategory: "other_scheme" },
];

/** Legal Aid page: one fixed list. It is not a case module: no case is ever linked to it or closed by it. */
const LEGAL_TYPES: SupportType[] = [
  { key: "legal_aid", label: "Legal aid", subcategory: "legal_aid" },
  { key: "legal_advice", label: "Legal advice", subcategory: "legal_advice" },
  { key: "police_fir_help", label: "Police / FIR help", subcategory: "police_fir_help" },
  { key: "court_lawyer_referral", label: "Court / lawyer referral", subcategory: "court_lawyer_referral" },
  { key: "other_legal", label: "Other", subcategory: "other_legal" },
];

/**
 * Health page: the health module's own subcategories, plus what the sheet's
 * Health Referral tab names. ("Other" is the module's "Other health need".)
 */
const HEALTH_EXTRA_TYPES: SupportType[] = [
  { key: "health_camp_referral", label: "Health camp referral", subcategory: "routine_referral" },
  { key: "hospital_phc_referral", label: "Hospital / PHC referral", subcategory: "routine_referral" },
  { key: "treatment_medicine_support", label: "Treatment / medicine support", subcategory: "other_health" },
];

/** What can be chosen as "Type of support" on the page for this referral. */
export function supportTypesFor(referral: string): SupportType[] {
  if (referral === "entitlements") return DOCUMENT_TYPES;
  if (referral === "legal_aid") return LEGAL_TYPES;
  const m = MODULES[referral as CaseModule];
  if (!m) return [];
  const own = m.subcategories.map((s) => ({ key: s.key, label: s.label, subcategory: s.key }));
  return referral === "health" ? [...own, ...HEALTH_EXTRA_TYPES] : own;
}

export interface SupportField extends CaseField {
  required?: boolean;
}

/** What the sheet's Health Referral and Legal Aid tabs ask besides the common columns. */
const AGE_FIELD: SupportField = { key: "age", label: "Age", type: "text" };
const HEALTH_ISSUE_FIELD: SupportField = { key: "health_issue", label: "Health issue / concern", type: "text", required: true };
const LEGAL_ISSUE_FIELD: SupportField = { key: "legal_issue", label: "Legal issue", type: "text", required: true };

/** The referral-specific questions after "type of support" (the module's own case fields). */
export function detailFields(referral: string): SupportField[] {
  if (referral === "legal_aid") return [LEGAL_ISSUE_FIELD, AGE_FIELD];
  const m = MODULES[referral as CaseModule];
  if (!m) return [];
  const own = m.fields.filter((f) => f.key !== "notes");
  return referral === "health" ? [HEALTH_ISSUE_FIELD, AGE_FIELD, ...own] : own;
}

export const STATUSES = [
  { key: "complete", label: "Complete", hi: "पूरा" },
  { key: "follow_up_required", label: "Follow-up required", hi: "फॉलो-अप ज़रूरी" },
] as const;

/**
 * Turn the sheet's free-typed "Type of Support" into type keys:
 * "Caste Certificate, Residence Certificate," → [caste_certificate, residence_certificate];
 * tolerates "Cast Certificate", double spaces and trailing commas.
 */
export function parseDocumentTypes(text: string): { keys: string[]; unknown: string[] } {
  const keys: string[] = [];
  const unknown: string[] = [];
  for (const raw of text.split(/[,;\n]+/)) {
    const t = raw.toLowerCase().replace(/\s+/g, " ").trim();
    if (!t) continue;
    const hit = DOCUMENT_TYPES.find(
      (d) =>
        d.label.toLowerCase() === t ||
        t.replace(/^cast\b/, "caste") === d.label.toLowerCase() ||
        t.replace(/\s*certificate$/, "") === d.label.toLowerCase().replace(/\s*certificate$/, "")
    );
    if (hit) {
      if (!keys.includes(hit.key)) keys.push(hit.key);
    } else unknown.push(raw.trim());
  }
  return { keys, unknown };
}

/** Which "type of support" boxes to pre-tick when the form is opened from a case. */
export function presetTypesForCase(module: string, subcategory: string, metaDocs?: unknown): string[] {
  const types = supportTypesFor(module);
  if (module !== "entitlements") return types.some((t) => t.key === subcategory) ? [subcategory] : [];
  if (subcategory === "other_documents") {
    const docs = Array.isArray(metaDocs) ? (metaDocs as string[]) : [];
    const keys = types.filter((t) => t.doc && docs.includes(t.doc)).map((t) => t.key);
    return keys;
  }
  const hit = types.find((t) => t.subcategory === subcategory);
  return hit ? [hit.key] : [];
}

/** Hindi that went through a non-Unicode step comes out as literal "?", one per character. */
export const LOST_NAME_REGEX = "\\?{3,}";
export const isNameLost = (name: string) => new RegExp(LOST_NAME_REGEX).test(name);

export function typeLabels(referral: string, keys: string[]): string[] {
  const all = supportTypesFor(referral);
  return keys.map((k) => all.find((t) => t.key === k)?.label ?? k);
}
