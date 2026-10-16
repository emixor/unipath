export type View =
  | "dashboard" | "atlas" | "university" | "compare" | "shortlist" | "scholarships"
  | "applications" | "documents" | "roadmap" | "planner" | "counselor" | "portfolio" | "offers" | "wellbeing"
  | "roster"
  | "community" | "stories" | "people" | "messages" | "events" | "wiki"
  | "tools" | "profile" | "settings"
  | "datahub";

export type RosterStudent = {
  linkId: string; flag: string; linkedAt: string;
  student: {
    id: string; name: string; avatarHue: number; country: string; city: string;
    field: string; stage: string; level: string; verified: string;
    grade: string; streak: number; lastActiveDay: string;
  };
  readiness?: {
    applicationId: string; university: string; program: string; deadline: string | null;
    counts: { ok: number; note: number; gap: number; unknown: number };
    status: "steady" | "unknowns" | "attention";
    verdict: string; topActions: string[];
  } | null;
  stats: {
    apps: number; byStatus: Record<string, number>; submitted: number;
    decisions: number; offers: number; docs: number; openTasks: number; overdueTasks: number;
  };
  nextDeadline: { university: string; program: string; deadline: string; days: number } | null;
  signals: string[];
  pulse: { days: number; mood: number; load: number; lastNote: string } | null;
  reviews: { id: string; docId: string; docName: string; requestNote: string; status: string; createdAt: string; reviewedAt: string | null; openNotes?: number }[];
  plans?: { id: string; title: string; templateId: string; status: string; createdAt: string; respondedAt: string | null; mine: boolean }[];
  applications: { id: string; university: string; program: string; status: string; decision: string; deadline: string | null }[];
  tasks: { id: string; title: string; due: string | null; assignedBy: string; assignedById: string; assignedAt: string | null }[];
  notes: { id: string; body: string; pinned: boolean; createdAt: string }[];
};

export type RosterData = {
  students: RosterStudent[];
  suggestable: { id: string; name: string; avatarHue: number; country: string; field: string; stage: string }[];
  insights: {
    notes: { total: number; open: number };
    docs: { doc: string; student: string; count: number }[];
    passages: { quote: string; count: number; students: string[] }[];
  };
  readinessDistribution?: {
    steady: number; unknowns: number; attention: number; undated: number;
    attentionList: { name: string; studentId: string; university: string; gaps: number; unknowns: number; topAction: string }[];
  };
  summary: { students: number; appsInFlight: number; deadlinesSoon: number; flagged: number; totalOffers: number };
};

export type RoommateProfileT = {
  id: string; universityId: string | null;
  university: { id: string; name: string; country: string; city: string; slug: string } | null;
  intake: string; budget: number; bio: string; active: boolean; updatedAt: string;
  user: { id: string; name: string; avatarHue: number; country: string; city: string; field: string; verified: string };
  prefs: { sleep: string; cleanliness: number; guests: string; smoking: boolean; noise: string; study: string };
  match: { matches: number; total: number; aligned: string[]; differed: string[] } | null;
  prefsVsMine: { label: string; mine: string; theirs: string; ok: boolean }[] | null;
};

export type PublicUser = {
  id: string; name: string; role: string; avatarHue: number; bio: string;
  country: string; city: string; field: string; verified: string; mentor: boolean;
  streakCount?: number; targetCountries?: string[]; stage?: string; level?: string;
};

export type SessionUser = PublicUser & {
  email: string;
  onboarded: boolean;
  languages: string[];
  grades: { system?: string; value?: number; max?: number };
  tests: { exam: string; score: number; max?: number; date?: string }[];
  examTimeline: { exam: string; date: string; note?: string }[];
  visibility: Record<string, string>;
  targetLevel: string;
  budgetBand: string;
  accent: string;
  density: string;
  reducedMotion: boolean;
  focusMode: boolean;
  anonDefault: boolean;
  quietHours: { from?: string; to?: string };
  notifCats: Partial<NotifCats>;
  moodSharing: boolean;
};

export type University = {
  id: string; slug: string; name: string; country: string; countryCode: string;
  city: string; region: string; website: string; description: string; founded: number;
  size: string; acceptanceRate: number | null; tuitionIntl: number; tuitionLocal: number;
  livingCost: number; currency: string; languages: string[]; fields: string[];
  deadlines: { intake: string; date: string; note: string }[]; tests: string[];
  visaNotes: string; lat: number; lng: number; ranking: number; avgGpa: number; avgSat: number;
  source?: string; verifiedAt?: string | null;
  changeLog?: { date: string; summary: string; fields: string[] }[];
  scholarshipCount?: number;
};

export type Scholarship = {
  id: string; name: string; provider: string; kind: string; amount: number;
  recurring: boolean; deadline: string | null; countryEligibility: string[];
  fields: string[]; levels: string[]; minGpa: number; needsEssay: boolean;
  description: string; url: string; universityId: string | null;
  matchScore?: number; matchReasons?: string[];
};

export type Application = {
  id: string; universityId: string; university: { name: string; country: string; city: string; slug: string };
  program: string; degree: string; intake: string; status: string; decision: string;
  deadline: string | null; notes: string; priority: number; createdAt: string;
};

export type Task = {
  id: string; applicationId: string | null; title: string; detail: string;
  subtasks: { label: string; done: boolean }[]; estimateMins: number; done: boolean;
  due: string | null; createdAt: string;
  assignedBy?: string; assignedById?: string; assignedAt?: string | null;
};

export type FeedPost = {
  id: string; content: string; tags: string[]; anonymous: boolean; isStory: boolean;
  outcome: string; hue: number; likeCount: number; createdAt: string;
  author: { id: string; name: string; role: string; avatarHue: number; verified: string; country: string };
  liked: boolean; bookmarked: boolean; commentCount: number;
  comments?: { id: string; content: string; createdAt: string; anonymous: boolean;
    author: { id: string; name: string; avatarHue: number } }[];
};

export type EventItem = {
  id: string; title: string; kind: string; mode: string; location: string;
  startAt: string; endAt: string; timezone: string; capacity: number;
  description: string; tags: string[]; hue: number;
  host: { id: string; name: string; avatarHue: number; verified: string };
  going: number; waitlisted: number; me: string | null;
};

export type NotificationItem = {
  id: string; kind: string; title: string; body: string; ref: string;
  read: boolean; createdAt: string;
};

export type BadgeItem = { code: string; label: string; description: string; earnedAt: string | null };

/* ——— R21 additions ——— */

export type MentorshipT = {
  id: string;
  status: "requested" | "active" | "closed" | "declined";
  goal: string;
  cadence: string;
  log: { date: string; notes: string }[];
  createdAt: string;
  respondedAt: string | null;
  closedAt: string | null;
  student: { id: string; name: string; avatarHue: number; field: string; country: string };
  mentor: { id: string; name: string; avatarHue: number; field: string; country: string; verified: string };
  role: "student" | "mentor";
  checkinDue: boolean;
};

export type SharedLinkT = {
  id: string;
  label: string;
  scopes: string[];
  expiresAt: string;
  revokedAt: string | null;
  views: number;
  createdAt: string;
};

export type NotifCats = { deadlines: boolean; social: boolean; events: boolean; badges: boolean; messages: boolean };

export type UniFee = {
  applicationFeeUSD: number | null;
  feeWaiverNote: string;
  feeSource: string;
  feeVerifiedAt: string | null;
};
