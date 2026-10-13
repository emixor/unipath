"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { api, timeAgo } from "@/lib/api";
import { PageBanner, EmptyState, HueAvatar, SkeletonList } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Rss, Heart, MessageSquare, Bookmark, Send, EyeOff, BookOpen, X, AtSign, Clock, Trash2 } from "lucide-react";
import type { FeedPost } from "@/lib/types";

export function CommunityView({ saved, stories }: { saved?: boolean; stories?: boolean }) {
  const { user, feedMode, setFeedMode, toast } = useApp();
  const [posts, setPosts] = useState<FeedPost[] | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [activeTag, setActiveTag] = useState("");
  const [content, setContent] = useState("");
  const [anon, setAnon] = useState(user?.anonDefault ?? false);
  const [isStory, setIsStory] = useState(false);
  const [storyOutcome, setStoryOutcome] = useState({ university: "", program: "", award: "", profile: "", reflections: "" });
  const [openComments, setOpenComments] = useState<string | null>(null);
  const [comments, setComments] = useState<FeedPost["comments"]>([]);
  const [commentText, setCommentText] = useState("");
  const [posting, setPosting] = useState(false);

  const load = () => {
    const sp = new URLSearchParams({ mode: feedMode });
    if (activeTag) sp.set("tag", activeTag);
    if (saved) sp.set("saved", "1");
    if (stories) sp.set("stories", "1");
    api<{ posts: FeedPost[]; tags: string[] }>(`/api/posts?${sp}`).then((r) => { setPosts(r.posts); setTags(r.tags); });
  };
  useEffect(load, [feedMode, activeTag, saved, stories]);

  const post = async () => {
    if (!content.trim()) return;
    const asStory = isStory || !!stories; // the Success Stories view IS the story composer
    setPosting(true);
    try {
      await api("/api/posts", { method: "POST", body: { content, anonymous: anon, isStory: asStory, outcome: asStory ? storyOutcome : undefined, tags: [] } });
      setContent(""); setStoryOutcome({ university: "", program: "", award: "", profile: "", reflections: "" });
      load(); toast({ title: asStory ? "Story shared — you're a lighthouse" : "Posted", variant: "success" });
    } catch (e: any) { toast({ title: e.message, variant: "error" }); }
    finally { setPosting(false); }
  };

  const removePost = async (p: FeedPost) => {
    // Deleting your own words should never be a one-tap accident.
    if (!window.confirm("Delete this post? This cannot be undone.")) return;
    try {
      await api("/api/posts", { method: "DELETE", body: { id: p.id } });
      setPosts((ps) => ps?.filter((x) => x.id !== p.id) ?? null);
      toast({ title: "Post deleted", variant: "success" });
    } catch (e: any) { toast({ title: e.message, variant: "error" }); }
  };

  const like = async (p: FeedPost) => {
    setPosts((ps) => ps?.map((x) => x.id === p.id ? { ...x, liked: !x.liked, likeCount: x.likeCount + (x.liked ? -1 : 1) } : x) ?? null);
    await api("/api/posts", { method: "PATCH", body: { id: p.id, op: "like" } });
  };
  const bookmark = async (p: FeedPost) => {
    setPosts((ps) => ps?.map((x) => x.id === p.id ? { ...x, bookmarked: !x.bookmarked } : x) ?? null);
    await api("/api/posts", { method: "PATCH", body: { id: p.id, op: "bookmark" } });
  };

  const showComments = async (p: FeedPost) => {
    if (openComments === p.id) { setOpenComments(null); return; }
    setOpenComments(p.id); setComments([]);
    const r = await api<{ comments: FeedPost["comments"] }>(`/api/posts/comments?postId=${p.id}`);
    setComments(r.comments);
  };
  const addComment = async (p: FeedPost) => {
    if (!commentText.trim()) return;
    const r = await api<{ comment: any }>("/api/posts/comments", { method: "POST", body: { postId: p.id, content: commentText, anonymous: user?.anonDefault } });
    setComments((c) => [...(c ?? []), r.comment]); setCommentText("");
  };

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="People" title={saved ? "Bookmarked posts" : stories ? "Success Stories" : "Community"}
        lede={saved ? "Posts you've saved for later." : stories ? "Real outcomes from students a few steps ahead — university, program, and what actually made the difference. Share yours and become a lighthouse." : "Chronological by default or engagement-ranked — your choice, no tracking behind the toggle. Post anonymously when the process feels too personal."} />

      <div className="grid lg:grid-cols-[1fr_260px] gap-8">
        <div className="min-w-0 space-y-5 max-w-2xl">
          {/* composer */}
          {!saved && (
            <div className="rounded-xl border hairline bg-card p-4">
              <Textarea value={content} onChange={(e) => setContent(e.target.value)} rows={3}
                placeholder={stories ? "Tell the story of your outcome — the odds you beat, and how…" : "Share a win, a question, or the thing you wish someone had told you…"}
                className="border-0 p-0 focus-visible:ring-0 resize-none text-[14px] leading-relaxed" />
              {(isStory || stories) && (
                <div className="grid sm:grid-cols-2 gap-2.5 mt-3 animate-fadein">
                  <Input value={storyOutcome.university} onChange={(e) => setStoryOutcome({ ...storyOutcome, university: e.target.value })} placeholder="University" className="h-8 text-xs" />
                  <Input value={storyOutcome.program} onChange={(e) => setStoryOutcome({ ...storyOutcome, program: e.target.value })} placeholder="Program" className="h-8 text-xs" />
                  <Input value={storyOutcome.award} onChange={(e) => setStoryOutcome({ ...storyOutcome, award: e.target.value })} placeholder="Scholarship / outcome" className="h-8 text-xs" />
                  <Input value={storyOutcome.profile} onChange={(e) => setStoryOutcome({ ...storyOutcome, profile: e.target.value })} placeholder="Your profile in one line" className="h-8 text-xs" />
                  <Input value={storyOutcome.reflections} onChange={(e) => setStoryOutcome({ ...storyOutcome, reflections: e.target.value })} placeholder="What made the difference?" className="h-8 text-xs sm:col-span-2" />
                </div>
              )}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-3 pt-3 border-t hairline">
                <div className="flex items-center gap-1.5">
                  <Switch id="anon" checked={anon} onCheckedChange={setAnon} className="scale-90" />
                  <Label htmlFor="anon" className="text-xs text-muted-foreground cursor-pointer"><EyeOff size={11} className="inline mr-0.5" /> anonymous</Label>
                </div>
                {!stories && (
                  <div className="flex items-center gap-1.5">
                    <Switch id="story" checked={isStory} onCheckedChange={setIsStory} className="scale-90" />
                    <Label htmlFor="story" className="text-xs text-muted-foreground cursor-pointer"><BookOpen size={11} className="inline mr-0.5" /> success story</Label>
                  </div>
                )}
                {content.length > 2700 && (
                  <span className={`text-[11px] tabular-nums ${content.length >= 3000 ? "text-destructive font-medium" : "text-muted-foreground"}`} aria-live="polite">
                    {content.length >= 3000 ? "Long posts are trimmed to 3,000 characters" : `${content.length} / 3,000`}
                  </span>
                )}
                <Button size="sm" onClick={post} disabled={!content.trim() || posting} className="ml-auto">
                  <Send size={13} className="mr-1" /> {posting ? "Posting…" : "Post"}
                </Button>
              </div>
            </div>
          )}

          {/* mode toggle */}
          {!saved && (
            <div className="flex items-center gap-3 text-xs">
              <span className="text-muted-foreground">Feed order:</span>
              <div className="inline-flex rounded-lg border hairline overflow-hidden">
                {(["chronological", "smart"] as const).map((m) => (
                  <button key={m} onClick={() => setFeedMode(m)}
                    className={`px-3 py-1.5 capitalize transition-colors ${feedMode === m ? "bg-primary text-primary-foreground" : "hover:bg-secondary"}`}>
                    {m === "smart" ? "engagement" : "chronological"}
                  </button>
                ))}
              </div>
              <span className="text-muted-foreground/70 ml-auto inline-flex items-center gap-1"><Clock size={11} /> no algorithmic dark patterns</span>
            </div>
          )}

          {posts === null ? <SkeletonList rows={5} /> :
            posts.length === 0 ? (
              <EmptyState icon={Rss} title={saved ? "No bookmarks yet" : "The feed is quiet"} body={saved ? "Tap the bookmark on any post to keep it here." : "Be the first to post — or follow people in Discover to fill your feed."} />
            ) : posts.map((p) => (
              <article key={p.id} className="rounded-xl border hairline bg-card overflow-hidden animate-fadein">
                {p.isStory && (
                  <div className="bg-accent/8 border-b border-accent/20 px-5 py-2 flex items-center gap-2">
                    <BookOpen size={13} className="text-accent" />
                    <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">Success story</span>
                  </div>
                )}
                <div className="p-5">
                  <div className="flex items-center gap-2.5 mb-3">
                    <HueAvatar name={p.author.name} hue={p.author.avatarHue} size={34} verified={p.author.verified} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm font-medium">{p.author.name}</div>
                      <div className="text-[11px] text-muted-foreground">{p.author.role}{p.author.country && ` · ${p.author.country}`} · {timeAgo(p.createdAt)}</div>
                    </div>
                    {p.bookmarked && <Bookmark size={14} className="ml-auto text-accent fill-current" />}
                  </div>

                  <p className="text-[14px] leading-[1.75] whitespace-pre-wrap">{p.content}</p>

                  {p.isStory && p.outcome && <StoryOutcome outcome={p.outcome} />}

                  <div className="flex items-center gap-1 mt-4 pt-3 border-t hairline">
                    <button onClick={() => like(p)} className={`flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md hover:bg-secondary transition-colors ${p.liked ? "text-accent" : "text-muted-foreground"}`} aria-label="Like">
                      <Heart size={14} className={p.liked ? "fill-current" : ""} /> {p.likeCount}
                    </button>
                    <button onClick={() => showComments(p)} className="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md hover:bg-secondary transition-colors text-muted-foreground" aria-label="Comments">
                      <MessageSquare size={14} /> {p.commentCount}
                    </button>
                    {user?.id === p.author.id && p.author.id !== "anon" && (
                      <button onClick={() => removePost(p)} className="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md hover:bg-secondary transition-colors text-muted-foreground hover:text-destructive" aria-label="Delete your post">
                        <Trash2 size={14} />
                      </button>
                    )}
                    <button onClick={() => bookmark(p)} className={`ml-auto flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md hover:bg-secondary transition-colors ${p.bookmarked ? "text-accent" : "text-muted-foreground"}`} aria-label="Bookmark">
                      <Bookmark size={14} className={p.bookmarked ? "fill-current" : ""} />
                    </button>
                  </div>

                  {openComments === p.id && (
                    <div className="mt-3 space-y-2.5 animate-fadein">
                      {(comments ?? []).map((c) => (
                        <div key={c.id} className="flex gap-2.5">
                          <HueAvatar name={c.author.name} hue={c.author.avatarHue} size={24} />
                          <div className="flex-1 bg-secondary/50 rounded-lg px-3 py-2">
                            <div className="text-xs font-medium">{c.author.name} <span className="text-muted-foreground font-normal">· {timeAgo(c.createdAt)}</span></div>
                            <p className="text-[13px] mt-0.5">{c.content}</p>
                          </div>
                        </div>
                      ))}
                      <div className="flex gap-2">
                        <Input value={commentText} onChange={(e) => setCommentText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addComment(p)} placeholder="Add a kind, useful comment…" className="h-9 text-[13px]" />
                        <Button size="sm" variant="outline" onClick={() => addComment(p)}><Send size={13} /></Button>
                      </div>
                    </div>
                  )}
                </div>
              </article>
            ))}
        </div>

        {/* tag rail */}
        {!saved && (
          <aside className="h-fit lg:sticky lg:top-20 space-y-4">
            <div className="rounded-xl border hairline bg-card p-4">
              <h3 className="text-[11px] uppercase tracking-[0.16em] text-muted-foreground font-semibold mb-2.5">Tags</h3>
              <div className="flex flex-wrap gap-1.5">
                <button onClick={() => setActiveTag("")} className={`text-xs px-2 py-1 rounded-full border transition-colors ${!activeTag ? "bg-primary text-primary-foreground border-primary" : "hairline hover:bg-secondary"}`}>all</button>
                {tags.map((t) => (
                  <button key={t} onClick={() => setActiveTag(t)} className={`text-xs px-2 py-1 rounded-full border transition-colors ${activeTag === t ? "bg-primary text-primary-foreground border-primary" : "hairline hover:bg-secondary"}`}>#{t}</button>
                ))}
              </div>
            </div>
            <div className="rounded-xl border border-primary/25 bg-primary/5 p-4 text-[13px] text-muted-foreground leading-relaxed">
              <strong className="text-foreground">House rules:</strong> kind, useful, honest. Report anything that isn't — moderators see every report with an audit trail.
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

function StoryOutcome({ outcome }: { outcome: string }) {
  try {
    const o = JSON.parse(outcome);
    if (!o.outcome) return null;
    return (
      <div className="mt-4 rounded-lg border border-accent/30 bg-accent/5 p-4 text-sm space-y-1.5 animate-fadein">
        <div className="font-display font-semibold text-accent text-[15px]">Profile → Outcome</div>
        {o.profile?.grades && <div><span className="text-muted-foreground">Grades:</span> {o.profile.grades}{o.profile.tests ? ` · ${o.profile.tests}` : ""}</div>}
        {o.profile?.highlight && <div><span className="text-muted-foreground">Highlight:</span> {o.profile.highlight}</div>}
        {o.outcome?.university && <div><span className="text-muted-foreground">Offer:</span> <strong>{o.outcome.university}</strong> — {o.outcome.program}{o.outcome.award ? ` (${o.outcome.award})` : ""}</div>}
        {o.reflections && <div className="font-display italic text-[13.5px] pt-1 border-t border-accent/20 mt-2 pt-2">"{o.reflections}"</div>}
      </div>
    );
  } catch { return null; }
}
