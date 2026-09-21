"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { api, fmtDate } from "@/lib/api";
import { PageBanner, PullQuote } from "@/components/ui-extra";
import { Button } from "@/components/ui/button";
import { BookOpen, ShieldCheck, ArrowLeft } from "lucide-react";

type Article = { id: string; slug: string; title: string; category: string; body: string; updatedAt: string; reviewed: boolean };

const CATS: Record<string, string> = { systems: "Admission systems", visa: "Visas & money", essays: "Essays", interviews: "Interviews" };

/** Minimal markdown-ish renderer for wiki bodies (bold + lists + paragraphs). */
function renderBody(body: string) {
  return body.split(/\n{2,}/).map((para, i) => {
    if (para.startsWith("1. ") || para.startsWith("- ") || /^\d+\.\s/m.test(para.split("\n")[0])) {
      const lines = para.split("\n");
      const ordered = /^\d+\./.test(lines[0]);
      const items = lines.map((l) => l.replace(/^(\d+\.|-)\s*/, ""));
      const Tag = ordered ? "ol" : "ul";
      return (
        <Tag key={i} className={`my-3 space-y-1.5 pl-5 text-[14.5px] leading-[1.8] ${ordered ? "list-decimal" : "list-disc"}`}>
          {items.map((item, j) => (
            <li key={j}>{inline(item)}</li>
          ))}
        </Tag>
      );
    }
    return <p key={i} className="my-3 text-[14.5px] leading-[1.85]">{inline(para)}</p>;
  });
}

function inline(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((p, i) => p.startsWith("**") ? <strong key={i} className="text-foreground">{p.slice(2, -2)}</strong> : p);
}

export function WikiView() {
  const { go } = useApp();
  const [articles, setArticles] = useState<Article[] | null>(null);
  const [active, setActive] = useState<Article | null>(null);

  useEffect(() => {
    api<{ articles: Article[] }>("/api/wiki").then((r) => setArticles(r.articles));
  }, []);

  const openArticle = async (slug: string) => {
    const r = await api<{ article: Article }>(`/api/wiki?slug=${slug}`);
    setActive(r.article);
  };

  if (active) {
    return (
      <div className="py-8 animate-fadein max-w-3xl">
        <Button variant="ghost" size="sm" className="mb-5 -ml-2" onClick={() => setActive(null)}><ArrowLeft size={14} className="mr-1" /> All guides</Button>
        <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.18em] text-accent font-semibold mb-2">
          <BookOpen size={12} /> {CATS[active.category] ?? active.category}
        </div>
        <h1 className="font-display text-3xl font-semibold leading-tight mb-2">{active.title}</h1>
        <p className="text-xs text-muted-foreground mb-6 flex items-center gap-1.5"><ShieldCheck size={12} className="text-primary" /> community-reviewed · updated {fmtDate(active.updatedAt)}</p>
        <div className="editorial-rule pt-4 [&>*:first-child]:mt-0">{renderBody(active.body)}</div>
        <PullQuote>Guides are community wiki — flag anything outdated and the review queue handles the rest.</PullQuote>
      </div>
    );
  }

  return (
    <div className="py-8 animate-fadein">
      <PageBanner kicker="Knowledge" title="Guides & community wiki"
        lede="Country admission systems, visa primers, scholarship essays, interview prep — written by the community, reviewed before publishing, updated like wiki pages." />
      <div className="space-y-8 max-w-3xl">
        {Object.entries(CATS).map(([cat, label]) => {
          const items = articles?.filter((a) => a.category === cat) ?? [];
          if (!items.length) return null;
          return (
            <section key={cat}>
              <h2 className="font-display text-lg font-semibold mb-3">{label}</h2>
              <div className="rounded-xl border hairline bg-card divide-y hairline overflow-hidden">
                {items.map((a) => (
                  <button key={a.id} onClick={() => openArticle(a.slug)} className="w-full text-left px-5 py-4 hover:bg-secondary/40 transition-colors flex items-center gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium">{a.title}</div>
                      <div className="text-[11px] text-muted-foreground mt-0.5 line-clamp-1">{a.body.split("\n")[0]}</div>
                    </div>
                    {a.reviewed && <span className="text-[10px] uppercase tracking-wider text-primary font-semibold shrink-0">reviewed ✓</span>}
                  </button>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
