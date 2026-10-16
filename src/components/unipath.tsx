"use client";

import { useEffect } from "react";
import { useApp } from "@/lib/store";
import { api } from "@/lib/api";
import { AppShell } from "@/components/app-shell";
import { Landing } from "@/components/landing";
import { Onboarding } from "@/components/onboarding";
import { DashboardView } from "@/components/views/dashboard";
import { AtlasView } from "@/components/views/atlas";
import { UniversityDetail } from "@/components/views/university-detail";
import { CompareView } from "@/components/views/compare";
import { ShortlistView } from "@/components/views/shortlist";
import { ScholarshipsView } from "@/components/views/scholarships";
import { ApplicationsView } from "@/components/views/applications";
import { DocumentsView } from "@/components/views/documents";
import { RoadmapView } from "@/components/views/roadmap";
import { PlannerView } from "@/components/views/planner";
import { CounselorView } from "@/components/views/counselor";
import { PortfolioView } from "@/components/views/portfolio";
import { OffersView } from "@/components/views/offers";
import { WellbeingView } from "@/components/views/wellbeing";
import { RosterView } from "@/components/views/roster";
import { DataHub } from "@/components/views/data-hub";
import { CommunityView } from "@/components/views/community";
import { PeopleView } from "@/components/views/people";
import { MessagesView } from "@/components/views/messages";
import { EventsView } from "@/components/views/events";
import { WikiView } from "@/components/views/wiki";
import { ToolsView } from "@/components/views/tools";
import { ProfileView } from "@/components/views/profile";
import { SettingsView } from "@/components/views/settings";

export function UniPath() {
  const { booted, user, view, params, setBooted, setUser } = useApp();

  useEffect(() => {
    api<{ user: any }>("/api/auth")
      .then((r) => {
        if (r.user) {
          // normalize JSON-string fields
          setUser({
            ...r.user,
            languages: typeof r.user.languages === "string" ? JSON.parse(r.user.languages || "[]") : r.user.languages ?? [],
            grades: typeof r.user.grades === "string" ? JSON.parse(r.user.grades || "{}") : r.user.grades ?? {},
            tests: typeof r.user.tests === "string" ? JSON.parse(r.user.tests || "[]") : r.user.tests ?? [],
            examTimeline: typeof r.user.examTimeline === "string" ? JSON.parse(r.user.examTimeline || "[]") : r.user.examTimeline ?? [],
            visibility: typeof r.user.visibility === "string" ? JSON.parse(r.user.visibility || "{}") : r.user.visibility ?? {},
            quietHours: typeof r.user.quietHours === "string" ? JSON.parse(r.user.quietHours || "{}") : r.user.quietHours ?? {},
            notifCats: typeof r.user.notifCats === "string" ? JSON.parse(r.user.notifCats || "{}") : r.user.notifCats ?? {},
            targetCountries: typeof r.user.targetCountries === "string" ? JSON.parse(r.user.targetCountries || "[]") : r.user.targetCountries ?? [],
          });
        } else setUser(null);
      })
      .catch(() => setUser(null))
      .finally(() => setBooted(true));
  }, [setUser, setBooted]);

  if (!booted) {
    return (
      <div className="min-h-screen grid place-items-center bg-background">
        <div className="text-center animate-fadein">
          <div className="font-display text-2xl font-semibold tracking-tight mb-3">UniPath</div>
          <div className="w-7 h-7 mx-auto rounded-full border-2 border-primary border-t-transparent animate-spin" aria-label="Loading" />
        </div>
      </div>
    );
  }

  if (!user) return <Landing />;
  if (!user.onboarded) return <Onboarding user={user} />;

  const body = (() => {
    switch (view) {
      case "dashboard": return <DashboardView />;
      case "atlas": return <AtlasView />;
      case "university": return <UniversityDetail id={params.id} />;
      case "compare": return <CompareView />;
      case "shortlist": return <ShortlistView />;
      case "scholarships": return <ScholarshipsView />;
      case "applications": return <ApplicationsView />;
      case "offers": return <OffersView />;
      case "wellbeing": return <WellbeingView />;
      case "roster": return <RosterView />;
      case "datahub": return <DataHub />;
      case "documents": return <DocumentsView />;
      case "roadmap": return <RoadmapView />;
      case "planner": return <PlannerView />;
      case "counselor": return <CounselorView />;
      case "portfolio": return <PortfolioView />;
      case "community": return <CommunityView />;
      case "stories": return <CommunityView saved={false} stories />;
      case "people": return <PeopleView />;
      case "messages": return <MessagesView />;
      case "events": return <EventsView />;
      case "wiki": return <WikiView />;
      case "tools": return <ToolsView />;
      case "profile": return <ProfileView />;
      case "settings": return <SettingsView />;
      default: return <DashboardView />;
    }
  })();

  return <AppShell>{body}</AppShell>;
}
