"use client";

import { create } from "zustand";
import type { View, SessionUser, PublicUser } from "@/lib/types";

export type Toast = { id: string; title: string; body?: string; variant?: "default" | "success" | "error" };

type Store = {
  booted: boolean;
  user: SessionUser | null;
  view: View;
  params: Record<string, string>;
  compareIds: string[];
  shortlistIds: string[];
  toasts: Toast[];
  commandOpen: boolean;
  notifOpen: boolean;
  feedMode: "smart" | "chronological";
  setBooted: (v: boolean) => void;
  setUser: (u: SessionUser | null) => void;
  go: (view: View, params?: Record<string, string>) => void;
  toggleCompare: (id: string) => void;
  setShortlist: (ids: string[]) => void;
  toast: (t: Omit<Toast, "id">) => void;
  dismissToast: (id: string) => void;
  setCommandOpen: (v: boolean) => void;
  setNotifOpen: (v: boolean) => void;
  setFeedMode: (m: "smart" | "chronological") => void;
};

export const useApp = create<Store>((set, get) => ({
  booted: false,
  user: null,
  view: "dashboard",
  params: {},
  compareIds: [],
  shortlistIds: [],
  toasts: [],
  commandOpen: false,
  notifOpen: false,
  feedMode: "smart",
  setBooted: (v) => set({ booted: v }),
  setUser: (u) => set({ user: u }),
  go: (view, params = {}) => {
    set({ view, params, commandOpen: false, notifOpen: false });
    window.scrollTo({ top: 0 });
  },
  toggleCompare: (id) => {
    const cur = get().compareIds;
    set({ compareIds: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].slice(-4) });
  },
  setShortlist: (ids) => set({ shortlistIds: ids }),
  toast: (t) => {
    const id = Math.random().toString(36).slice(2);
    set({ toasts: [...get().toasts, { ...t, id }] });
    setTimeout(() => set({ toasts: get().toasts.filter((x) => x.id !== id) }), 4200);
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((x) => x.id !== id) }),
  setCommandOpen: (v) => set({ commandOpen: v }),
  setNotifOpen: (v) => set({ notifOpen: v }),
  setFeedMode: (m) => set({ feedMode: m }),
}));

/** Resolve display name honoring anonymity. */
export function displayName(author: PublicUser | { name: string; id: string }, anonymous: boolean) {
  return anonymous ? "Anonymous" : author.name;
}
