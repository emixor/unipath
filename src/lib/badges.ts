export const BADGES: Record<string, { label: string; description: string }> = {
  onboarded: { label: "Charted Course", description: "Completed onboarding — your journey has a map now." },
  "first-shortlist": { label: "First Landmark", description: "Shortlisted your first university in the Atlas." },
  "first-application": { label: "Expedition Started", description: "Added your first application to the Command Center." },
  "submitted-first": { label: "Message in a Bottle", description: "Moved an application to Submitted." },
  "first-offer": { label: "The Letter", description: "Recorded your first offer. It happens." },
  "essay-coached": { label: "Chiseled Draft", description: "Ran an essay through the coach and edited it." },
  "profile-audit": { label: "Honest Mirror", description: "Ran a profile-strength audit." },
  "estimate-run": { label: "Probability Thinker", description: "Explored an admission estimate — with a confidence band, not a verdict." },
  "story-shared": { label: "Lighthouse", description: "Shared a success story others can navigate by." },
  "streak-7": { label: "Seven Suns", description: "7-day activity streak." },
  "streak-30": { label: "Thirty Moons", description: "30-day activity streak. Formidable." },
  "event-rsvp": { label: "Room Spacer", description: "RSVP'd to your first community event." },
  "first-post": { label: "Voice", description: "Posted to the community feed." },
  "mentor-connect": { label: "Borrowed Compass", description: "Started a conversation with a mentor." },
  "portfolio-ready": { label: "Case Bound", description: "Built a portfolio with 3+ documented entries." },
  "deadline-hero": { label: "Deadline Hero", description: "Cleared every task that was due this week." },
  "pact-keeper": { label: "Pact Keeper", description: "Checked in all 7 days of a study pact week. Your partner saw every dot." },
  "self-aware": { label: "Honest Compass", description: "Logged 5 pace check-ins in the Wellbeing hub. You're mapping your own rhythm now." },
  "steady-rhythm": { label: "Fourteen Nights", description: "14 days of wellbeing check-ins — a real record of your own pace, dips included." },
};

export const BADGE_CODES = Object.keys(BADGES);
