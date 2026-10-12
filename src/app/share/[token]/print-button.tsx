"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

/** The only client-side interactivity on the share page: hand it to the printer. */
export function PrintButton() {
  return (
    <Button variant="outline" size="sm" onClick={() => window.print()} aria-label="Print this summary">
      <Printer size={14} className="mr-1.5" /> Print
    </Button>
  );
}
