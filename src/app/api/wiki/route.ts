import { NextRequest } from "next/server";
import { db } from "@/lib/db";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const slug = sp.get("slug");
  if (slug) {
    const article = await db.wikiArticle.findUnique({ where: { slug } });
    if (!article) return Response.json({ error: "Article not found" }, { status: 404 });
    return Response.json({ article });
  }
  const articles = await db.wikiArticle.findMany({ orderBy: { updatedAt: "desc" } });
  return Response.json({ articles });
}
