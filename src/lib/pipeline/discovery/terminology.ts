/**
 * UniPath Autonomous Source Discovery — multilingual terminology registry.
 *
 * Spec §5.2: discovery must not assume English. This registry carries
 * curated translations/synonyms for the core education-funding concepts so
 * link classification, sitemap filtering and search query generation work
 * across major international education markets.
 *
 * EXTENSIBILITY: entries are plain data — the registry grows from observed
 * sources (an assessor that sees a recurring new term in a relevant context
 * can append it; additions persist in PipelineState KV so restarts keep them).
 *
 * HONESTY: machine-generated translations live ONLY here (discovery input) —
 * they never enter published records. Public text always stores the source's
 * original words.
 */

export type Concept =
  | "scholarship"
  | "financial-aid"
  | "tuition"
  | "admissions"
  | "funding"
  | "grant"
  | "stipend"
  | "fellowship"
  | "international-students"
  | "deadline"
  | "university"
  | "programme"
  | "eligibility";

/** concept → language → terms. Languages are ISO-639-1 (+ regional when the term is country-specific). */
export const TERMS: Record<Concept, Record<string, string[]>> = {
  scholarship: {
    en: ["scholarship", "scholarships", "bursary", "bursaries", "scholarship program"],
    fr: ["bourse", "bourses"],
    es: ["beca", "becas"],
    de: ["stipendium", "stipendien"],
    it: ["borsa di studio", "borse di studio"],
    pt: ["bolsa", "bolsas", "bolsa de estudo"],
    nl: ["beurs", "beurzen"],
    sv: ["stipendium", "stipendier"],
    da: ["stipendium"],
    no: ["stipend", "stipender"],
    fi: ["stipendi", "apuraha"],
    pl: ["stypendium", "stypendia"],
    cs: ["stipendium"],
    hu: ["ösztöndíj"],
    ro: ["bursă", "burse"],
    el: ["υποτροφία", "υποτροφίες"],
    tr: ["burs"],
    ru: ["стипендия", "стипендии"],
    uk: ["стипендія", "стипендії"],
    ar: ["منحة", "منح دراسية"],
    fa: ["بورسیه"],
    hi: ["छात्रवृत्ति"],
    id: ["beasiswa"],
    ms: ["biasiswa"],
    vi: ["học bổng"],
    th: ["ทุนการศึกษา"],
    "zh-hans": ["奖学金"],
    "zh-hant": ["獎學金"],
    ja: ["奨学金"],
    ko: ["장학금"],
  },
  "financial-aid": {
    en: ["financial aid", "student finance", "student funding", "fee waiver"],
    fr: ["aide financière"],
    es: ["ayuda financiera", "apoyo económico"],
    de: ["finanzielle förderung", "bildungskredit"],
    pt: ["apoio financeiro"],
    nl: ["financiële ondersteuning", "studiefinanciering"],
    ru: ["финансовая помощь"],
    tr: ["maddi destek"],
    "zh-hans": ["财政援助", "助学金"],
    ja: ["経済的支援", "給付"],
    ko: ["재정 지원", "학자금"],
  },
  tuition: {
    en: ["tuition", "tuition fees", "fees", "tuition waiver"],
    fr: ["frais de scolarité", "frais d'inscription"],
    es: ["tasas académicas", "matrícula"],
    de: ["studiengebühren", "semesterbeitrag"],
    it: ["tasse universitarie"],
    pt: ["propinas", "taxas de matrícula"],
    nl: ["collegegeld"],
    sv: ["studieavgift", "terminsavgift"],
    ru: ["плата за обучение"],
    tr: ["öğrenim ücreti", "harç"],
    "zh-hans": ["学费"],
    ja: ["授業料"],
    ko: ["등록금"],
    vi: ["học phí"],
  },
  admissions: {
    en: ["admissions", "admission", "apply", "how to apply", "application"],
    fr: ["admission", "candidature"],
    es: ["admisión", "solicitud"],
    de: ["zulassung", "bewerbung"],
    it: ["ammissione", "iscrizione"],
    pt: ["admissão", "candidatura"],
    nl: ["toelating", "aanmelding"],
    sv: ["antagning", "ansökan"],
    da: ["optagelse"],
    fi: ["hakeminen", "haku"],
    pl: ["rekrutacja"],
    ru: ["поступление", "приём"],
    tr: ["başvuru", "kabul"],
    "zh-hans": ["招生", "申请"],
    ja: ["入学案内", "出願"],
    ko: ["입학", "지원"],
  },
  funding: {
    en: ["funding", "funded", "fund", "financing", "sponsorship"],
    fr: ["financement"],
    es: ["financiamiento", "financiación"],
    de: ["finanzierung", "förderung"],
    nl: ["financiering"],
    ru: ["финансирование"],
    tr: ["finansman"],
    "zh-hans": ["资助", "经费"],
    ja: ["資金", "助成"],
    ko: ["지원금", "연구비"],
  },
  grant: {
    en: ["grant", "grants", "student grant", "award"],
    fr: ["subvention", "allocation"],
    de: ["zuschuss", "förderung"],
    nl: ["subsidie"],
    sv: ["bidrag"],
    ru: ["грант", "гранты"],
    tr: ["hibe"],
    id: ["hibah"],
  },
  stipend: {
    en: ["stipend", "monthly stipend", "allowance"],
    de: ["stipendium"],
    ru: ["стипендия"],
    ja: ["給付金"],
  },
  fellowship: {
    en: ["fellowship", "fellowships"],
    fr: ["bourse de recherche"],
    de: ["forschungsstipendium"],
    ru: ["стипендия", "грант"],
  },
  "international-students": {
    en: ["international students", "overseas students", "foreign students", "study abroad", "incoming students"],
    fr: ["étudiants internationaux", "étudiants étrangers"],
    es: ["estudiantes internacionales", "estudiantes extranjeros"],
    de: ["internationale studierende", "ausländische studierende"],
    it: ["studenti internazionali"],
    pt: ["estudantes internacionais", "estudantes estrangeiros"],
    nl: ["internationale studenten"],
    sv: ["internationella studenter"],
    ru: ["иностранные студенты"],
    tr: ["uluslararası öğrenciler", "yabancı öğrenciler"],
    "zh-hans": ["国际学生", "留学生"],
    "zh-hant": ["國際學生", "留學生"],
    ja: ["留学生"],
    ko: ["유학생", "외국인 학생"],
    ar: ["الطلاب الدوليين"],
  },
  deadline: {
    en: ["deadline", "application deadline", "closing date", "due date"],
    fr: ["date limite"],
    es: ["fecha límite", "plazo de solicitud"],
    de: ["bewerbungsfrist", "frist"],
    it: ["scadenza", "termine"],
    pt: ["prazo", "data limite"],
    nl: ["deadline", "sluitingsdatum"],
    sv: ["sista ansökningsdag"],
    ru: ["крайний срок", "срок подачи"],
    tr: ["son başvuru", "başvuru tarihi"],
    "zh-hans": ["截止日期", "申请截止"],
    ja: ["締切", "締め切り"],
    ko: ["마감", "마감일"],
  },
  university: {
    en: ["university", "universities", "college", "institute of technology", "institution"],
    fr: ["université"],
    es: ["universidad"],
    de: ["universität", "hochschule"],
    it: ["università"],
    pt: ["universidade"],
    nl: ["universiteit", "hogeschool"],
    sv: ["universitet", "högskola"],
    da: ["universitet"],
    no: ["universitet", "høgskole"],
    fi: ["yliopisto", "ammattikorkeakoulu"],
    pl: ["uniwersytet", "uczelnia"],
    tr: ["üniversite"],
    ru: ["университет"],
    "zh-hans": ["大学"],
    ja: ["大学"],
    ko: ["대학교", "대학"],
  },
  programme: {
    en: ["programme", "program", "course", "degree", "study programme", "master's programme", "bachelor's programme"],
    fr: ["programme", "formation", "diplôme"],
    de: ["studiengang", "studiengänge"],
    nl: ["opleiding", "studieprogramma"],
    sv: ["utbildning", "program"],
    ru: ["программа", "направление"],
    "zh-hans": ["专业", "课程"],
    ja: ["プログラム", "課程"],
    ko: ["과정", "전공"],
  },
  eligibility: {
    en: ["eligibility", "eligible", "who can apply", "requirements", "entry requirements"],
    fr: ["éligibilité", "conditions"],
    es: ["requisitos", "elegibilidad"],
    de: ["voraussetzungen", "anspruchsvoraussetzungen"],
    pt: ["requisitos", "elegibilidade"],
    ru: ["требования", "право на участие"],
    tr: ["başvuru koşulları", "şartlar"],
    "zh-hans": ["申请条件", "资格"],
    ja: ["応募資格"],
    ko: ["지원 자격", "자격 요건"],
  },
};

/** URL path fragments that signal a relevant page in any registered language. */
export const PATH_PATTERNS: Record<Concept, RegExp> = buildPathPatterns();

function buildPathPatterns(): Record<Concept, RegExp> {
  const frag: Record<Concept, string[]> = {
    scholarship: ["scholarship", "scholarships", "bourse", "bourses", "beca", "becas", "stipendium", "stipendien", "bolsa", "bolsas", "beurs", "stipend", "stypendium", "bursary", "beasiswa"],
    "financial-aid": ["financial-aid", "financialaid", "student-finance", "studiefinanciering", "studentfinance"],
    tuition: ["tuition", "fees", "collegegeld", "studiengebuehren", "studiengebühren", "frais"],
    admissions: ["admission", "admissions", "apply", "application", "zulassung", "bewerbung", "antagning", "toelating", "candidature", "ammissione"],
    funding: ["funding", "grants", "fellowship", "fellowships", "financement", "foerderprogramme", "förderprogramme", "sponsorship"],
    grant: ["award", "awards", "subvention", "subsidie"],
    stipend: ["stipend"],
    fellowship: [],
    "international-students": ["international", "internacional", "exchange", "incoming", "ausland"],
    deadline: ["deadline", "deadlines", "frist", "calendario"],
    university: ["university", "universidad", "universite", "universitat", "universita", "universidade", "universitet", "yliopisto", "universiteit"],
    programme: ["programme", "programmes", "program", "programs", "course", "courses", "studiengang", "studiengaenge", "studiengänge", "opleiding", "degree", "degrees", "masters", "bachelors", "phd", "doctoral"],
    eligibility: ["eligibility", "requirements", "requisitos", "voraussetzungen"],
  };
  const out = {} as Record<Concept, RegExp>;
  for (const [concept, frags] of Object.entries(frag) as [Concept, string[]][]) {
    if (frags.length === 0) {
      // no unique path fragments — never matches (fellowship overlaps funding/grant)
      out[concept] = /$^/;
      continue;
    }
    // segment-ish boundary: "/scholarships/" matches, "/scholarshipx/" does not
    out[concept] = new RegExp(`(?:^|[/_.-])(${frags.map(escapeRe).join("|")})(?=$|[/_.-])`, "i");
  }
  return out;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Spam/irrelevance deny-list — instant reject signal for candidate URLs. */
export const SPAM_PATTERNS: RegExp[] = [
  /casino|gambling|betting|poker|slots?\b/i,
  /porn|xxx|escort|explicit|dating/i,
  /pharmacy|viagra|cialis|-pills/i,
  /crypto|forex|trading-signals|binary-options/i,
  /essay-writing-service|paper-writing|write-my-essay/i,
  /loan|payday|mortgage|debt-relief/i,
  /download-crack|keygen|torrent|warez/i,
];

export interface TermMatch {
  concept: Concept;
  language: string;
  term: string;
}

/**
 * Match registry terms against free text (expected lowercased).
 * Returns distinct concept matches — used for link scoring and category.
 */
export function matchConcepts(textLower: string): TermMatch[] {
  if (!textLower) return [];
  const out: TermMatch[] = [];
  const seen = new Set<Concept>();
  for (const [concept, langs] of Object.entries(TERMS) as [Concept, Record<string, string[]>][]) {
    if (seen.has(concept)) continue;
    outer: for (const [lang, terms] of Object.entries(langs)) {
      for (const term of terms) {
        if (textLower.includes(term)) {
          out.push({ concept, language: lang, term });
          seen.add(concept);
          break outer;
        }
      }
    }
  }
  return out;
}

/** Match a URL path (not the full URL — querystrings are noisy) against path patterns. */
export function matchPath(pathname: string): Concept[] {
  const out: Concept[] = [];
  for (const [concept, re] of Object.entries(PATH_PATTERNS) as [Concept, RegExp][]) {
    if (re.test(pathname)) out.push(concept);
  }
  return out;
}

/** Category inference from matched concepts. */
export function categoryFromConcepts(concepts: Concept[]): "scholarship" | "university" | "programme" | "page" {
  const has = (c: Concept) => concepts.includes(c);
  if (has("scholarship") || has("financial-aid") || has("grant") || has("fellowship") || has("stipend")) return "scholarship";
  if (has("programme")) return "programme";
  if (has("university")) return "university";
  return "page";
}

/** Relevance score 0..1 from matched concepts (weighted; funding concepts weigh most). */
const CONCEPT_WEIGHTS: Record<Concept, number> = {
  scholarship: 0.4,
  "financial-aid": 0.3,
  funding: 0.2,
  grant: 0.2,
  fellowship: 0.2,
  stipend: 0.15,
  tuition: 0.2,
  deadline: 0.1,
  admissions: 0.1,
  "international-students": 0.2,
  university: 0.15,
  programme: 0.1,
  eligibility: 0.1,
};

export function scoreFromConcepts(concepts: Concept[]): number {
  let s = 0;
  for (const c of new Set(concepts)) s += CONCEPT_WEIGHTS[c] ?? 0.05;
  return Math.min(1, Math.round(s * 100) / 100);
}

/**
 * Search query templates (spec §5.1-D). {country}/{domain}/{year} placeholders
 * are filled from coverage gaps; templates are data, not a hardcoded list of
 * geographies.
 */
export const SEARCH_TEMPLATES: { id: string; template: string; category: "scholarship" | "university" }[] = [
  { id: "sch-country-official", template: "undergraduate scholarships for international students {country} official", category: "scholarship" },
  { id: "sch-gov-country", template: "government scholarship programme foreign students {country}", category: "scholarship" },
  { id: "sch-ministry", template: "ministry of education scholarship {country} international", category: "scholarship" },
  { id: "sch-uni-domain", template: "site:{domain} scholarships international undergraduate", category: "scholarship" },
  { id: "uni-directory-country", template: "official directory higher education institutions {country}", category: "university" },
  { id: "sch-academic-year", template: "scholarship announcement {year} {country} international students apply", category: "scholarship" },
];
