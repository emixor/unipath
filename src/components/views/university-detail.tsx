"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtMoney, fmtDate, daysUntil, timeAgo } from "@/lib/api";
import { PullQuote, Stat, HueAvatar, SkeletonList, EmptyState, verifiedLabel } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Badge } from "@/components/ui/badge";
import { PipelineProvenancePanel, type PipelineBlock } from "@/components/views/pipeline-provenance";
import { MapPin, ExternalLink, Scale, Star, Landmark, Plane, CalendarDays, Languages, GraduationCap, ArrowLeft, BadgeCheck, AlertTriangle, History, ShieldCheck, CircleCheck, CircleHelp, CircleAlert, CircleDashed, Flag, Heart, MessageSquare, Send, EyeOff, Trash2, ChevronDown } from "lucide-react";
import { programmeTuitionCopy, programmeLevelCls } from "@/lib/pipeline/discovery-ui";
import { cn } from "@/lib/utils";
import type { University, Scholarship, FeedPost } from "@/lib/types";

/** Fee provenance block served by serializeUniversity — null = not in the record. */
type FeeBlock = { applicationFeeUSD: number | null; waiverNote: string; source: string; verifiedAt: string | null };
type UniWithFee = University & { fee?: FeeBlock };
/** A university-scoped post (review or question) — same shape as a feed post plus kind/universityId. */
type UniPost = FeedPost & { kind: string; universityId: string | null };
type PostComment = NonNullable<FeedPost["comments"]>[number];
/** Programme row (Task 24-b) — served additively by GET /api/universities?id=. */
type ProgrammeRow = {
  id: string; universityId: string; name: string; level: string; field: string;
  language: string; durationMonths: number; tuitionIntl: number; currency: string;
  tuitionRaw: string; applicationUrl: string; pipelineState: string;
  sourceKey: string; sourceUrl: string; firstSeenAt: string; lastVerifiedAt: string;
};

const REVIEW_MIN_CHARS = 10;
const REVIEW_MAX_CHARS = 3000;

/** Unlike fmtMoney, a real $0 fee stays "$0" — only null means "not in the record". */
function fmtUSD(n: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);
}

const EXPLORER_STATUS_META: Record<string, { word: string; cls: string; icon: any }> = {
  ok: { word: "on file", cls: "bg-primary/12 text-primary border-primary/30", icon: CircleCheck },
  note: { word: "note", cls: "bg-accent/12 text-accent border-accent/30", icon: CircleAlert },
  gap: { word: "gap", cls: "bg-accent/18 text-accent border-accent/40", icon: CircleAlert },
  unknown: { word: "unknown", cls: "border-dashed text-muted-foreground", icon: CircleDashed },
};

const FLAG_FIELDS = [
  { value: "deadline", label: "Deadline" },
  { value: "tuition", label: "Tuition / costs" },
  { value: "tests", label: "Requirements" },
  { value: "visa", label: "Visa notes" },
  { value: "other", label: "Something else" },
];

/** Community re-verification entry point: report stale Atlas data. */
function ReportOutdated({ uni }: { uni: University }) {
  const { toast } = useApp();
  const [open, setOpen] = useState(false);
  const [field, setField] = useState("deadline");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      await api("/api/verification", { method: "POST", body: { universityId: uni.id, field, message } });
      toast({ title: "Flagged for review", body: "A counselor will verify it against the official page — you'll hear back either way.", variant: "success" });
      setOpen(false);
      setMessage("");
    } catch (e: any) {
      toast({ title: "Not sent", body: e?.message ?? "Try again in a moment." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-foreground">
          <Flag size={11} aria-hidden="true" /> Report outdated info
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle className="font-display flex items-center gap-2"><Flag size={15} className="text-accent" /> Report outdated info — {uni.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            The Atlas is community-maintained and can drift. Tell us what the official page says — a counselor verifies every report, and confirmed updates refresh the profile's verified date.
          </p>
          <div>
            <label htmlFor="flag-field" className="text-[12px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1.5">What's outdated?</label>
            <select
              id="flag-field"
              value={field}
              onChange={(e) => setField(e.target.value)}
              className="w-full rounded-lg border hairline bg-card px-3 py-2 text-sm"
            >
              {FLAG_FIELDS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="flag-message" className="text-[12px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1.5">
              What does the official page say? <span className="normal-case font-normal">({message.trim().length}/600, min 20)</span>
            </label>
            <textarea
              id="flag-message"
              value={message}
              onChange={(e) => setMessage(e.target.value.slice(0, 600))}
              rows={4}
              placeholder={`e.g. The ${uni.website ? "official site" : "admissions page"} lists the Fall intake deadline as March 1, not January 15.`}
              className="w-full rounded-lg border hairline bg-card px-3 py-2 text-sm leading-relaxed"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Cancel</Button>
            <Button size="sm" disabled={busy || message.trim().length < 20} onClick={submit}>
              {busy ? "Sending…" : "Send report"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Pre-shortlist eligibility check — deterministic, tracker-free, honest. */
function EligibilityExplorer({ uni }: { uni: University }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState(false);
  const [loading, setLoading] = useState(false);

  const run = () => {
    setLoading(true); setErr(false);
    api<{ readiness: any }>(`/api/readiness?universityId=${uni.id}`)
      .then((r) => setData(r.readiness))
      .catch(() => setErr(true))
      .finally(() => setLoading(false));
  };

  return (
    <div className="rounded-2xl border hairline bg-card p-5">
      <h2 className="font-display text-lg font-semibold mb-2 flex items-center gap-2"><ShieldCheck size={16} className="text-primary" /> Eligibility explorer</h2>
      <p className="text-[13px] leading-relaxed text-muted-foreground mb-4">
        A deterministic check of what's on file — your profile against this university's recorded requirements. Statuses only, never predictions.
      </p>
      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (v && !data && !loading) run(); }}>
        <DialogTrigger asChild>
          <Button size="sm" variant="outline" className="w-full"><ShieldCheck size={14} className="mr-1.5" /> Check your fit</Button>
        </DialogTrigger>
        <DialogContent className="max-w-lg" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle className="font-display flex items-center gap-2"><ShieldCheck size={16} className="text-primary" /> Your fit — {uni.name}</DialogTitle>
          </DialogHeader>
          {!data ? (
            <div className="space-y-2 py-2" role="status" aria-label="Checking your fit">
              {[0, 1, 2, 3].map((i) => <div key={i} className="h-10 rounded-lg bg-secondary/50 animate-pulse-soft" />)}
              {err && <p className="text-sm text-destructive">Couldn't load the check. Close and try again.</p>}
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-[13px] leading-relaxed text-foreground/90">{data.verdict}</p>
              <div className="space-y-2.5 max-h-[46vh] overflow-y-auto pr-1 readiness-scroll">
                {data.checks.map((c: any) => {
                  const meta = EXPLORER_STATUS_META[c.status] ?? EXPLORER_STATUS_META.unknown;
                  const Icon = meta.icon;
                  return (
                    <div key={c.id} className={`readiness-row readiness-${c.status}`}>
                      <div className="flex items-center gap-2 mb-1">
                        <Icon size={14} className="shrink-0" aria-hidden="true" />
                        <span className="text-[12px] font-semibold uppercase tracking-wider">{c.label}</span>
                        <span className={`readiness-pill ${meta.cls} ml-auto`}>{meta.word}</span>
                      </div>
                      <p className="text-[13px] leading-relaxed text-foreground/85">{c.detail}</p>
                      {c.actions.length > 0 && (
                        <ul className="mt-1.5 space-y-1">
                          {c.actions.map((x: string, i: number) => <li key={i} className="text-[12px] text-muted-foreground flex gap-1.5"><span className="text-accent shrink-0" aria-hidden="true">→</span>{x}</li>)}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className={`rounded-lg px-3.5 py-2.5 text-[11.5px] leading-relaxed ${data.provenance.stale ? "readiness-stale-banner" : "bg-secondary/50 text-muted-foreground"}`}>
                {data.provenance.stale ? (
                  <><b>Stale data warning:</b> this profile was last verified {data.provenance.staleDays} days ago. Confirm requirements on the official site before relying on them.</>
                ) : (
                  <>Checked against: {data.provenance.source} · last verified {fmtDate(data.provenance.verifiedAt)} · deterministic rules, no admission probability.</>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * Reviews & Q&A for one university — honest student signals, nothing curated.
 * Composer kind follows the active tab; like is optimistic with rollback;
 * report and delete hit the posts route; comments are one level deep.
 */
function ReviewsQA({ uni }: { uni: University }) {
  const { user, toast } = useApp();
  const [tab, setTab] = useState<"review" | "question">("review");
  const [posts, setPosts] = useState<UniPost[] | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [content, setContent] = useState("");
  const [anon, setAnon] = useState(user?.anonDefault ?? false);
  const [posting, setPosting] = useState(false);
  const [openComments, setOpenComments] = useState<string | null>(null);
  const [comments, setComments] = useState<PostComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [reportTarget, setReportTarget] = useState<UniPost | null>(null);
  const [reportReason, setReportReason] = useState("");
  const [reporting, setReporting] = useState(false);

  useEffect(() => {
    let alive = true;
    setPosts(null); setLoadErr(false);
    api<{ posts: UniPost[] }>(`/api/posts?universityId=${uni.id}`)
      .then((r) => { if (alive) setPosts(r.posts); })
      .catch(() => { if (alive) setLoadErr(true); });
    return () => { alive = false; };
  }, [uni.id]);

  const reviews = posts?.filter((p) => p.kind === "review") ?? [];
  const questions = posts?.filter((p) => p.kind === "question") ?? [];
  const visible = tab === "review" ? reviews : questions;

  const submit = async () => {
    const text = content.trim();
    if (text.length < REVIEW_MIN_CHARS || posting) return;
    setPosting(true);
    try {
      const r = await api<{ post: UniPost; duplicate?: boolean }>("/api/posts", {
        method: "POST",
        body: { content: text, anonymous: anon, universityId: uni.id, kind: tab },
      });
      setPosts((ps) => [r.post, ...(ps ?? [])]);
      setContent("");
      toast({
        title: r.duplicate ? "Already posted" : tab === "review" ? "Review posted" : "Question posted",
        body: r.duplicate ? "Your earlier post is at the top — no twin rows created." : "Thanks for the honest signal.",
        variant: "success",
      });
    } catch (e: any) {
      toast({ title: "Not posted", body: e?.message ?? "Try again in a moment.", variant: "error" });
    } finally {
      setPosting(false);
    }
  };

  const like = async (p: UniPost) => {
    // Optimistic, with rollback — a failed like must not lie on screen.
    const snapshot = posts;
    setPosts((ps) => ps?.map((x) => x.id === p.id
      ? { ...x, liked: !x.liked, likeCount: Math.max(0, x.likeCount + (x.liked ? -1 : 1)) }
      : x) ?? null);
    try {
      await api("/api/posts", { method: "PATCH", body: { id: p.id, op: "like" } });
    } catch (e: any) {
      setPosts(snapshot);
      toast({ title: "Couldn't save that", body: e?.message ?? "Like not recorded — try again.", variant: "error" });
    }
  };

  const remove = async (p: UniPost) => {
    // Deleting your own words should never be a one-tap accident.
    if (!window.confirm("Delete this post? This cannot be undone.")) return;
    try {
      await api("/api/posts", { method: "DELETE", body: { id: p.id } });
      setPosts((ps) => ps?.filter((x) => x.id !== p.id) ?? null);
      if (openComments === p.id) { setOpenComments(null); setComments([]); }
      toast({ title: "Deleted", variant: "success" });
    } catch (e: any) {
      toast({ title: "Couldn't delete", body: e?.message ?? "Try again in a moment.", variant: "error" });
    }
  };

  const report = async () => {
    if (!reportTarget) return;
    const reason = reportReason.trim();
    if (reason.length < 5 || reporting) return;
    setReporting(true);
    try {
      await api("/api/posts", { method: "PATCH", body: { id: reportTarget.id, op: "report", reason } });
      toast({ title: "Reported to moderators", body: "A human reviews every report with an audit trail.", variant: "success" });
      setReportTarget(null);
      setReportReason("");
    } catch (e: any) {
      toast({ title: "Report not sent", body: e?.message ?? "Try again in a moment.", variant: "error" });
    } finally {
      setReporting(false);
    }
  };

  const toggleComments = async (p: UniPost) => {
    if (openComments === p.id) { setOpenComments(null); return; }
    setOpenComments(p.id);
    setComments([]);
    setCommentsLoading(true);
    try {
      const r = await api<{ comments: PostComment[] }>(`/api/posts/comments?postId=${p.id}`);
      setComments(r.comments);
    } catch {
      toast({ title: "Comments couldn't load", body: "Try again in a moment.", variant: "error" });
    } finally {
      setCommentsLoading(false);
    }
  };

  const addComment = async (p: UniPost) => {
    const text = commentText.trim();
    if (!text || !user) return;
    try {
      const r = await api<{ comment: PostComment }>("/api/posts/comments", {
        method: "POST",
        body: { postId: p.id, content: text, anonymous: user.anonDefault },
      });
      setComments((c) => [...c, r.comment]);
      setPosts((ps) => ps?.map((x) => x.id === p.id ? { ...x, commentCount: x.commentCount + 1 } : x) ?? null);
      setCommentText("");
    } catch (e: any) {
      toast({ title: "Comment not posted", body: e?.message ?? "Try again in a moment.", variant: "error" });
    }
  };

  const closeReport = () => { setReportTarget(null); setReportReason(""); };

  return (
    <section className="mt-12" aria-label={`Student reviews and questions about ${uni.name}`}>
      <div className="rounded-2xl border hairline bg-card p-5 md:p-6 card-shadow">
        <h2 className="font-display text-xl font-semibold mb-1.5">Reviews &amp; Q&amp;A</h2>
        <p className="text-[13px] leading-relaxed text-muted-foreground mb-5">
          Honest signals from students — nothing here is curated by the university. Post anonymously when the process feels too personal; report anything that isn't honest.
        </p>

        <Tabs value={tab} onValueChange={(v) => setTab(v as "review" | "question")}>
          <TabsList aria-label="Switch between reviews and questions">
            <TabsTrigger value="review">Reviews ({reviews.length})</TabsTrigger>
            <TabsTrigger value="question">Questions ({questions.length})</TabsTrigger>
          </TabsList>

          {/* Composer — kind follows the active tab */}
          <div className="mt-4 rounded-xl border hairline bg-background p-4">
            {user ? (
              <>
                <Label htmlFor="uni-composer" className="sr-only">{tab === "review" ? "Write a review" : "Ask a question"}</Label>
                <Textarea
                  id="uni-composer"
                  value={content}
                  onChange={(e) => setContent(e.target.value.slice(0, REVIEW_MAX_CHARS))}
                  rows={3}
                  maxLength={REVIEW_MAX_CHARS}
                  placeholder={tab === "review"
                    ? "How did the costs, aid and teaching actually feel? Be the honest signal the next student needs…"
                    : "Ask what the brochure doesn't tell you — someone here knows…"}
                  className="border-0 p-0 focus-visible:ring-0 resize-none text-[14px] leading-relaxed"
                />
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-3 pt-3 border-t hairline">
                  <div className="flex items-center gap-1.5">
                    <Switch id="uni-anon" checked={anon} onCheckedChange={setAnon} className="scale-90" />
                    <Label htmlFor="uni-anon" className="text-xs text-muted-foreground cursor-pointer"><EyeOff size={11} className="inline mr-0.5" aria-hidden="true" /> Post anonymously</Label>
                  </div>
                  <span className={`text-[11px] tabular-nums ${content.length >= REVIEW_MAX_CHARS ? "text-destructive font-medium" : "text-muted-foreground"}`} aria-live="polite">
                    {content.length}/3,000
                  </span>
                  <Button size="sm" onClick={submit} disabled={content.trim().length < REVIEW_MIN_CHARS || posting} className="ml-auto">
                    <Send size={13} className="mr-1" aria-hidden="true" /> {posting ? "Posting…" : tab === "review" ? "Post review" : "Post question"}
                  </Button>
                </div>
              </>
            ) : (
              <p className="text-[13px] text-muted-foreground">Sign in to add a review or question — your honest signal helps the next student choose.</p>
            )}
          </div>

          {/* List — newest first, straight from the server */}
          <div className="mt-5">
            {posts === null ? (
              loadErr ? (
                <EmptyState icon={CircleAlert} title="Couldn't load" body="This list didn't load. Check your connection and reload the page." compact />
              ) : (
                <div role="status" aria-label="Loading reviews and questions"><SkeletonList rows={3} /></div>
              )
            ) : visible.length === 0 ? (
              tab === "review" ? (
                <EmptyState icon={Star} title="No reviews yet" body="Be the first honest signal for the next student." compact />
              ) : (
                <EmptyState icon={CircleHelp} title="No questions yet" body="Be the first to ask what the brochure doesn't tell you." compact />
              )
            ) : (
              <ul className="divide-y hairline">
                {visible.map((p) => (
                  <li key={p.id} className="py-4 first:pt-0 last:pb-0 animate-fadein">
                    <div className="flex items-start gap-2.5 mb-2">
                      <HueAvatar name={p.author.name} hue={p.author.avatarHue} size={32} verified={p.author.verified} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium">
                          {p.author.name}
                          {p.author.verified !== "none" && !p.anonymous && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold uppercase tracking-wider text-primary border border-primary/30 rounded-full px-1.5 py-px" title={verifiedLabel(p.author.verified)}>
                              <BadgeCheck size={10} aria-hidden="true" /> verified
                            </span>
                          )}
                          <span className={`inline-flex text-[10px] font-semibold uppercase tracking-wider rounded-full px-1.5 py-px border ${p.kind === "review" ? "text-accent border-accent/30 bg-accent/8" : "text-primary border-primary/30 bg-primary/8"}`}>
                            {p.kind === "review" ? "Review" : "Question"}
                          </span>
                        </div>
                        <div className="text-[11px] text-muted-foreground">{p.author.role}{p.author.country && ` · ${p.author.country}`} · {timeAgo(p.createdAt)}</div>
                      </div>
                      {user?.id === p.author.id && p.author.id !== "anon" && (
                        <button onClick={() => remove(p)} aria-label="Delete your post" className="p-1.5 rounded-md text-muted-foreground hover:text-destructive hover:bg-secondary transition-colors">
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    <p className="text-[14px] leading-[1.75] whitespace-pre-wrap">{p.content}</p>

                    <div className="flex items-center gap-1 mt-2.5">
                      <button onClick={() => like(p)} aria-pressed={p.liked} aria-label={`Like this ${p.kind}, ${p.likeCount} likes`} className={`flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md hover:bg-secondary transition-colors ${p.liked ? "text-accent" : "text-muted-foreground"}`}>
                        <Heart size={14} className={p.liked ? "fill-current" : ""} aria-hidden="true" /> {p.likeCount}
                      </button>
                      <button onClick={() => toggleComments(p)} aria-expanded={openComments === p.id} aria-label={`Comments, ${p.commentCount}`} className="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md hover:bg-secondary transition-colors text-muted-foreground">
                        <MessageSquare size={14} aria-hidden="true" /> {p.commentCount}
                      </button>
                      <button onClick={() => { setReportTarget(p); setReportReason(""); }} aria-label={`Report this ${p.kind} to moderators`} className="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md hover:bg-secondary transition-colors text-muted-foreground hover:text-accent">
                        <Flag size={13} aria-hidden="true" /> Report
                      </button>
                    </div>

                    {openComments === p.id && (
                      <div className="mt-3 space-y-2.5 animate-fadein" role="region" aria-label={`Comments on this ${p.kind}`}>
                        {commentsLoading ? (
                          <div className="space-y-2" role="status" aria-label="Loading comments">
                            {[0, 1].map((i) => <div key={i} className="h-10 rounded-lg bg-secondary/50 animate-pulse-soft" />)}
                          </div>
                        ) : (
                          <>
                            {comments.length === 0 && <p className="text-xs text-muted-foreground">No replies yet — one level deep, kind and useful.</p>}
                            {comments.map((c) => (
                              <div key={c.id} className="flex gap-2.5">
                                <HueAvatar name={c.author.name} hue={c.author.avatarHue} size={24} />
                                <div className="flex-1 bg-secondary/50 rounded-lg px-3 py-2">
                                  <div className="text-xs font-medium">{c.author.name} <span className="text-muted-foreground font-normal">· {timeAgo(c.createdAt)}</span></div>
                                  <p className="text-[13px] mt-0.5">{c.content}</p>
                                </div>
                              </div>
                            ))}
                          </>
                        )}
                        {user ? (
                          <div className="flex gap-2">
                            <Input
                              value={commentText}
                              onChange={(e) => setCommentText(e.target.value.slice(0, 1000))}
                              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); addComment(p); } }}
                              placeholder="Add a kind, useful reply…"
                              className="h-9 text-[13px]"
                              aria-label={`Add a reply to this ${p.kind}`}
                            />
                            <Button size="sm" variant="outline" onClick={() => addComment(p)} disabled={!commentText.trim()} aria-label="Send reply"><Send size={13} aria-hidden="true" /></Button>
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">Sign in to reply.</p>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Tabs>
      </div>

      {/* Report dialog — human moderation with an audit trail */}
      <Dialog open={reportTarget !== null} onOpenChange={(v) => { if (!v) closeReport(); }}>
        <DialogContent className="max-w-md" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle className="font-display flex items-center gap-2"><Flag size={15} className="text-accent" /> Report this {reportTarget?.kind === "question" ? "question" : "review"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-[13px] leading-relaxed text-muted-foreground">
              Tell the moderators what's wrong. Reports are reviewed by humans with an audit trail; the poster is never told who reported.
            </p>
            <div>
              <Label htmlFor="uni-report-reason" className="text-[12px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1.5">
                Reason <span className="normal-case font-normal">({reportReason.trim().length}/300, min 5)</span>
              </Label>
              <Textarea
                id="uni-report-reason"
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value.slice(0, 300))}
                rows={4}
                maxLength={300}
                placeholder="e.g. This review promotes a paid agent, not a real experience."
                className="text-sm leading-relaxed"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={closeReport}>Cancel</Button>
              <Button size="sm" onClick={report} disabled={reporting || reportReason.trim().length < 5}>
                {reporting ? "Sending…" : "Send report"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** One programme row — honest figures only: a published USD figure, the raw
 * string as the source stated it, or an explicit "Not published". Never a guess. */
function ProgrammeItem({ p }: { p: ProgrammeRow }) {
  const tuition = programmeTuitionCopy({ tuitionIntl: p.tuitionIntl, tuitionRaw: p.tuitionRaw });
  return (
    <div className="py-3 first:pt-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium leading-snug">{p.name}</span>
        {p.level ? <Badge className={cn("text-[10px] capitalize", programmeLevelCls(p.level))}>{p.level}</Badge> : null}
        {p.pipelineState === "provisional" ? (
          <Badge variant="outline" className="text-[10px]" title="Published from an official page by the pipeline, awaiting corroboration">provisional</Badge>
        ) : null}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {p.field ? <span className="text-muted-foreground">{p.field}</span> : null}
        {p.language ? <span className="text-muted-foreground">{p.language}</span> : null}
        {p.durationMonths > 0 ? <span className="text-muted-foreground tabular-nums">{p.durationMonths} mo</span> : null}
        <span className={cn("tabular-nums", tuition.muted ? "text-muted-foreground" : "font-medium text-foreground/85")}>{tuition.text}</span>
        {p.applicationUrl ? (
          <a href={p.applicationUrl} target="_blank" rel="noopener noreferrer"
            className="inline-flex min-h-[24px] items-center gap-1 font-medium underline underline-offset-2 hover:text-foreground">
            Apply <ExternalLink size={11} aria-hidden="true" />
          </a>
        ) : null}
        {p.sourceUrl ? (
          <a href={p.sourceUrl} target="_blank" rel="noopener noreferrer"
            className="inline-flex min-h-[24px] items-center gap-1 text-muted-foreground underline underline-offset-2 hover:text-foreground">
            Source <ExternalLink size={11} aria-hidden="true" />
          </a>
        ) : null}
      </div>
    </div>
  );
}

export function UniversityDetail({ id }: { id: string }) {
  const { go, compareIds, toggleCompare, toast } = useApp();
  const [uni, setUni] = useState<UniWithFee | null>(null);
  const [scholarships, setScholarships] = useState<Scholarship[]>([]);
  const [pipeline, setPipeline] = useState<PipelineBlock | null>(null);
  const [programmes, setProgrammes] = useState<ProgrammeRow[]>([]);
  const [progsOpen, setProgsOpen] = useState(true);
  const [loadErr, setLoadErr] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const release = queueMicrotask(() => setLoading(true));
    setLoadErr(false);
    // R23: the response now also carries the pipeline provenance block —
    // additive; every pre-pipeline field is untouched.
    // Task 24-b: + programmes (additive academic catalogue, name-asc, take 50).
    api<{ university: UniWithFee; scholarships: Scholarship[]; pipeline: PipelineBlock; programmes?: ProgrammeRow[] }>(`/api/universities?id=${id}`)
      .then((r) => { setUni(r.university); setScholarships(r.scholarships); setPipeline(r.pipeline ?? null); setProgrammes(r.programmes ?? []); })
      .catch(() => setLoadErr(true))
      .finally(() => setLoading(false));
  }, [id]);

  if (loadErr && !uni) return <div className="py-16"><EmptyState icon={CircleAlert} title="Couldn't load this profile" body="The server didn't answer. Reload the page to try again — nothing is shown half-loaded." /></div>;
  if (loading || !uni) return <div className="py-16"><div className="h-48 rounded-xl bg-secondary/50 animate-pulse-soft mb-4" /><div className="h-6 w-2/3 bg-secondary/50 rounded animate-pulse-soft" /></div>;

  const verifiedAt = uni.verifiedAt ? new Date(uni.verifiedAt) : null;
  const staleDays = verifiedAt ? Math.floor((Date.now() - verifiedAt.getTime()) / 86400000) : null;
  const stale = staleDays !== null && staleDays > 365;
  const changes = uni.changeLog ?? [];
  const recentChange = changes.find((c) => Date.now() - new Date(c.date + "T12:00:00Z").getTime() <= 120 * 86400000) ?? null;

  const hue = (uni.name.length * 37) % 360;
  const totalCost = uni.tuitionIntl + uni.livingCost;
  const localTotal = uni.tuitionLocal + uni.livingCost;
  const fee = uni.fee;

  const shortlist = async () => {
    try {
      await api("/api/applications", { method: "POST", body: { universityId: uni.id, program: uni.fields[0] ?? "Undecided program", status: "shortlisted" } });
      toast({ title: "Added to shortlist", body: "Track it in the Command Center.", variant: "success" });
    } catch (e: any) { toast({ title: "Note", body: "It may already be on your list — check the Command Center." }); }
  };

  return (
    <div className="py-8 animate-fadein max-w-5xl">
      <Button variant="ghost" size="sm" className="mb-5 -ml-2" onClick={() => go("atlas")}><ArrowLeft size={14} className="mr-1" /> Back to Atlas</Button>

      {/* ——— Magazine masthead ——— */}
      <header className="relative overflow-hidden rounded-2xl border hairline mb-8">
        <div className="h-36 md:h-48" style={{ background: `linear-gradient(120deg, hsl(${hue}, 38%, 32%), hsl(${(hue + 40) % 360}, 34%, 24%))` }} aria-hidden="true">
          <div className="h-full opacity-20" style={{ backgroundImage: "radial-gradient(circle at 30% 60%, white 1px, transparent 1.4px)", backgroundSize: "26px 26px" }} />
        </div>
        <div className="bg-card px-6 md:px-10 py-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.18em] text-accent font-semibold mb-2">
                <MapPin size={12} /> {uni.city}, {uni.country} · {uni.region}
              </div>
              <h1 className="font-display text-3xl md:text-4xl font-semibold leading-tight">{uni.name}</h1>
              <p className="text-sm text-muted-foreground mt-2">Founded {uni.founded} · {uni.size} · {uni.website && <a href={uni.website} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-foreground">website <ExternalLink size={11} /></a>}</p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => { toggleCompare(uni.id); toast({ title: compareIds.includes(uni.id) ? "Removed from compare" : "Added to compare", body: "Open Compare to see it side-by-side." }); }}>
                <Scale size={14} className="mr-1.5" /> {compareIds.includes(uni.id) ? "In compare" : "Compare"}
              </Button>
              <Button size="sm" onClick={shortlist}><Star size={14} className="mr-1.5" /> Shortlist</Button>
            </div>
          </div>
        </div>
      </header>

      {/* ——— Data provenance: stale banner ——— */}
      {stale && (
        <div role="alert" className="mb-6 flex items-start gap-3 rounded-xl border border-accent/45 bg-accent/8 px-4 py-3.5 provenance-stale">
          <AlertTriangle size={17} className="text-accent mt-0.5 shrink-0" />
          <div className="text-[13px] leading-relaxed">
            <b>Stale data warning.</b> This profile was last verified {staleDays} days ago — over a year. Deadlines, tuition and requirements drift; confirm anything decision-critical on {uni.website ? <a href={uni.website} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">the official site</a> : "the official site"}.
          </div>
        </div>
      )}

      {/* ——— Requirement-change detection: what moved since you last looked ——— */}
      {recentChange && (
        <div role="status" className="mb-6 flex items-start gap-3 rounded-xl border border-primary/35 bg-primary/6 px-4 py-3.5 change-recent">
          <History size={17} className="text-primary mt-0.5 shrink-0" />
          <div className="text-[13px] leading-relaxed min-w-0">
            <b>Changed since your last look:</b> {recentChange.summary} <span className="text-muted-foreground whitespace-nowrap">({fmtDate(recentChange.date)})</span>
            {changes.length > 1 && <span className="block mt-1 text-muted-foreground">{changes.length - 1} earlier change{changes.length - 1 === 1 ? "" : "s"} in this profile's history, below.</span>}
          </div>
        </div>
      )}

      <div className="grid lg:grid-cols-[1.6fr_1fr] gap-10">
        <div className="min-w-0">
          <p className="dropcap text-[15px] leading-[1.85] text-foreground/90">{uni.description}</p>

          {uni.avgGpa > 0 && (
            <PullQuote>
              Typical admitted cohort sits near a {uni.avgGpa.toFixed(2)} GPA{uni.avgSat ? ` and ${uni.avgSat} SAT` : ""} — run an estimate in the AI Counselor to see where you stand.
            </PullQuote>
          )}

          {/* programs */}
          <section className="mt-8">
            <h2 className="font-display text-xl font-semibold mb-3.5">Fields of strength</h2>
            <div className="flex flex-wrap gap-2">
              {uni.fields.map((f) => <span key={f} className="rounded-full border border-primary/30 text-primary text-xs px-3 py-1.5">{f}</span>)}
            </div>
          </section>

          {/* deadlines */}
          <section className="mt-8">
            <h2 className="font-display text-xl font-semibold mb-3.5 flex items-center gap-2"><CalendarDays size={17} className="text-primary" /> Deadlines by intake</h2>
            <div className="rounded-xl border hairline divide-y hairline overflow-hidden">
              {uni.deadlines.map((d) => {
                const days = daysUntil(d.date);
                return (
                  <div key={`${d.intake}-${d.date}`} className="flex items-center gap-4 px-4 py-3 bg-card">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium">{d.intake}</div>
                      <div className="text-xs text-muted-foreground">{d.note}</div>
                    </div>
                    <div className="text-sm font-medium">{fmtDate(d.date)}</div>
                    {days > 0 && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-primary/10 text-primary">{days}d</span>}
                  </div>
                );
              })}
              {uni.deadlines.length === 0 && <div className="px-4 py-4 text-sm text-muted-foreground">No public deadlines on file — check the website.</div>}
            </div>
          </section>

          {/* requirements + visa */}
          <section className="mt-8 grid sm:grid-cols-2 gap-5">
            <div>
              <h2 className="font-display text-lg font-semibold mb-3 flex items-center gap-2"><GraduationCap size={16} className="text-primary" /> Requirements</h2>
              <ul className="space-y-1.5 text-sm text-muted-foreground">
                {uni.tests.map((t) => <li key={t} className="flex gap-2"><span className="text-accent">–</span>{t}</li>)}
              </ul>
            </div>
            <div>
              <h2 className="font-display text-lg font-semibold mb-3 flex items-center gap-2"><Plane size={16} className="text-primary" /> Visa notes</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">{uni.visaNotes || "Standard student visa process — verify with the consulate."}</p>
            </div>
          </section>
        </div>

        {/* ——— Cost rail ——— */}
        <aside className="space-y-6">
          <EligibilityExplorer uni={uni} />

          <div className="rounded-2xl border hairline bg-card p-5 card-shadow">
            <h2 className="font-display text-lg font-semibold mb-4">Financial reality check</h2>
            <div className="space-y-3">
              <div className="flex justify-between text-sm"><span className="text-muted-foreground">Tuition (international)</span><strong>{uni.tuitionIntl > 0 ? fmtMoney(uni.tuitionIntl) : "Not published"}</strong></div>
              <div className="flex justify-between text-sm"><span className="text-muted-foreground">Living costs (est.)</span><strong>{uni.livingCost > 0 ? fmtMoney(uni.livingCost) : "Not published"}</strong></div>
              {uni.tuitionIntl > 0 && (
                <div className="flex justify-between text-sm border-t hairline pt-3"><span className="text-muted-foreground font-medium">Total / year</span><strong className="text-accent">{fmtMoney(totalCost)}</strong></div>
              )}
              {uni.tuitionLocal !== uni.tuitionIntl && (
                <div className="flex justify-between text-xs text-muted-foreground"><span>Domestic students pay</span><span>{fmtMoney(localTotal)} total</span></div>
              )}
            </div>
            {/* Application fee — provenance-honest: null means not in the record,
                never a guessed number, never a fake $0. */}
            <div className="border-t hairline mt-3 pt-3 space-y-1">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Application fee</span>
                {fee && fee.applicationFeeUSD != null
                  ? <strong>{fmtUSD(fee.applicationFeeUSD)}</strong>
                  : <strong className="text-muted-foreground font-normal">—</strong>}
              </div>
              {fee && fee.applicationFeeUSD != null ? (
                <p className="text-[11px] leading-relaxed text-muted-foreground/85">
                  {fee.source || "community-maintained"} · {fee.verifiedAt ? <>last verified {fmtDate(fee.verifiedAt)}</> : "unverified"}
                </p>
              ) : (
                <p className="text-[11px] leading-relaxed text-muted-foreground/85">Not in the record — check the official page.</p>
              )}
              {fee?.waiverNote && (
                <p className="text-[11px] leading-relaxed text-muted-foreground/85"><span className="font-medium text-foreground/70">Waivers:</span> {fee.waiverNote}</p>
              )}
            </div>
            <Button size="sm" variant="outline" className="w-full mt-4" onClick={() => go("tools")}>Open cost planner</Button>
          </div>

          <div className="rounded-2xl border hairline bg-card p-5">
            <h2 className="font-display text-lg font-semibold mb-4">At a glance</h2>
            <div className="grid grid-cols-2 gap-5">
              <Stat value={uni.ranking ? `#${uni.ranking}` : "—"} label="Ranking" />
              <Stat value={uni.acceptanceRate ? `${uni.acceptanceRate}%` : "N/A"} label="Acceptance" />
              <Stat value={uni.languages.join(", ")} label="Languages" />
              <Stat value={uni.size.split(" ")[0]} label="Students" />
            </div>
          </div>

          {scholarships.length > 0 && (
            <div className="rounded-2xl border hairline bg-card p-5">
              <h2 className="font-display text-lg font-semibold mb-3.5 flex items-center gap-2"><Landmark size={16} className="text-accent" /> Linked scholarships</h2>
              <div className="space-y-3">
                {scholarships.map((s) => (
                  <div key={s.id} className="border hairline rounded-lg p-3 hover:bg-secondary/40 transition-colors cursor-pointer" onClick={() => go("scholarships")}>
                    <div className="text-sm font-medium leading-snug">{s.name}</div>
                    <div className="text-xs text-muted-foreground mt-1">
                      {/* Amount honesty: 0 means "not stated", never "$0". */}
                      {s.amount > 0 ? <>{fmtMoney(s.amount)}{s.recurring ? " / yr" : ""}</> : "Amount not stated"} · deadline {fmtDate(s.deadline)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* ——— Programmes (Task 24-b): pipeline-published academic catalogue ——— */}
      <section className="mt-10" aria-label="Programmes">
        <Collapsible open={progsOpen} onOpenChange={setProgsOpen}>
          <div className="rounded-2xl border hairline bg-card card-shadow overflow-hidden">
            <CollapsibleTrigger asChild>
              <button className="flex w-full items-center gap-2.5 px-5 py-4 text-left min-h-[44px]" aria-expanded={progsOpen}>
                <GraduationCap size={17} className="text-primary shrink-0" aria-hidden="true" />
                <h2 className="font-display text-lg font-semibold flex-1">Programmes</h2>
                {programmes.length > 0 && (
                  <Badge variant="secondary" className="text-[10px] tabular-nums">{programmes.length}</Badge>
                )}
                <ChevronDown size={16} aria-hidden="true"
                  className={cn("shrink-0 text-muted-foreground transition-transform", progsOpen && "rotate-180")} />
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="border-t hairline px-5 pb-5 pt-4">
                {programmes.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No programmes on record yet — coverage grows as the pipeline verifies official pages.</p>
                ) : (
                  <div className="max-h-96 overflow-y-auto grabbing-scroll divide-y hairline">
                    {programmes.map((p) => <ProgrammeItem key={p.id} p={p} />)}
                  </div>
                )}
              </div>
            </CollapsibleContent>
          </div>
        </Collapsible>
      </section>

      {/* ——— Machine provenance (R23): conflicting-evidence notice + full evidence panel ——— */}
      {pipeline?.state === "needs_review" && (
        <Alert className="mt-10 border-accent/45 bg-accent/8">
          <AlertTriangle className="text-accent" />
          <AlertTitle className="font-display text-[15px]">Conflicting evidence under review</AlertTitle>
          <AlertDescription className="text-[13px] leading-relaxed">
            Some facts have conflicting evidence between sources. The conflicting claims are preserved below — we don't silently pick one.
          </AlertDescription>
        </Alert>
      )}
      <section className="mt-10" aria-label="Sources and verification">
        <PipelineProvenancePanel pipeline={pipeline} entityType="university" />
      </section>

      {/* ——— Reviews & Q&A: honest student signals for this university ——— */}
      <ReviewsQA uni={uni} />

      {/* ——— Provenance footer ——— */}
      <footer className="mt-10 pt-5 border-t hairline flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted-foreground">
        <BadgeCheck size={12} className={stale ? "text-accent" : "text-primary"} aria-hidden="true" />
        <span>Data: {uni.source || "open data"}</span>
        <span aria-hidden="true">·</span>
        <span>Last verified {verifiedAt ? fmtDate(uni.verifiedAt) : "—"}{staleDays !== null ? ` (${staleDays}d ago)` : ""}</span>
        {changes.length > 0 && (
          <>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1"><History size={11} aria-hidden="true" /> {changes.length} recorded change{changes.length === 1 ? "" : "s"}: {changes.map((c) => fmtDate(c.date)).join(", ")}</span>
          </>
        )}
        <span aria-hidden="true">·</span>
        <span>Community-maintained, non-authoritative — always confirm with the university before acting.</span>
        <span aria-hidden="true">·</span>
        <ReportOutdated uni={uni} />
      </footer>
    </div>
  );
}
