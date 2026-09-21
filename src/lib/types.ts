export type View =
  | "dashboard" | "atlas" | "university" | "compare" | "shortlist" | "scholarships"
  | "applications" | "documents" | "roadmap" | "counselor" | "portfolio" | "offers" | "wellbeing"
  | "community" | "stories" | "people" | "messages" | "events" | "wiki"
  | "tools" | "profile" | "settings";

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
};

export type University = {
  id: string; slug: string; name: string; country: string; countryCode: string;
  city: string; region: string; website: string; description: string; founded: number;
  size: string; acceptanceRate: number | null; tuitionIntl: number; tuitionLocal: number;
  livingCost: number; currency: string; languages: string[]; fields: string[];
  deadlines: { intake: string; date: string; note: string }[]; tests: string[];
  visaNotes: string; lat: number; lng: number; ranking: number; avgGpa: number; avgSat: number;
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
