"use client";

import { useEffect } from "react";

/** Applies persisted theme / accent / density / reduced-motion before paint-ish. */
export function ThemeBoot() {
  useEffect(() => {
    const theme = localStorage.getItem("unipath-theme") ?? "light";
    const accent = localStorage.getItem("unipath-accent") ?? "terracotta";
    const density = localStorage.getItem("unipath-density") ?? "comfortable";
    const reduce = localStorage.getItem("unipath-reduce") === "1";
    applyTheme(theme, accent, density, reduce);
  }, []);
  return null;
}

export function applyTheme(theme: string, accent: string, density: string, reduce: boolean) {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.classList.remove("density-compact", "density-comfortable", "reduce-motion");
  root.classList.add(`density-${density}`);
  if (reduce) root.classList.add("reduce-motion");
  const accents: Record<string, string> = {
    terracotta: "#C86B3C",
    moss: "#5E6B3C",
    ochre: "#B98A2F",
    plum: "#7A3E52",
    slate: "#4E6E77",
  };
  root.style.setProperty("--accent", accents[accent] ?? accents.terracotta);
  root.style.setProperty("--chart-2", accents[accent] ?? accents.terracotta);
}
