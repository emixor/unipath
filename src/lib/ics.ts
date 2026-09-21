/**
 * Minimal iCalendar (RFC 5545) builder — used by the event RSVP export and
 * the counselor caseload digest. Runs on the client; produces a UTF-8 blob
 * of VEVENTS with sane line folding for long descriptions.
 */

export type IcsEvent = {
  uid: string;
  title: string;
  /** ISO datetime the event starts (omit when allDayDate is given) */
  start?: string;
  /** ISO datetime the event ends (defaults to start + 1h) */
  end?: string;
  description?: string;
  location?: string;
  /** All-day date (YYYY-MM-DD) instead of a timed event — used for deadlines */
  allDayDate?: string;
};

/** Escape per RFC 5545 §3.3.11 (TEXT). */
function esc(s: string) {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Fold lines > 75 octets with a CRLF + space continuation. */
function fold(line: string) {
  if (line.length <= 74) return line;
  const parts: string[] = [];
  let rest = line;
  while (rest.length > 74) {
    parts.push(rest.slice(0, 74));
    rest = " " + rest.slice(74);
  }
  parts.push(rest);
  return parts.join("\r\n");
}

function fmtTimed(iso: string) {
  const d = new Date(iso);
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

export function buildIcs(events: IcsEvent[], calendarName = "UniPath"): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//UniPath//UniPath//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${esc(calendarName)}`,
  ];
  const stamp = fmtTimed(new Date().toISOString());
  for (const e of events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${esc(e.uid)}`,
      `DTSTAMP:${stamp}`,
      e.allDayDate
        ? `DTSTART;VALUE=DATE:${e.allDayDate.replace(/-/g, "")}`
        : `DTSTART:${fmtTimed(e.start ?? new Date().toISOString())}`,
      e.allDayDate
        ? `DTEND;VALUE=DATE:${e.allDayDate.replace(/-/g, "")}`
        : `DTEND:${fmtTimed(e.end ?? new Date(new Date(e.start ?? Date.now()).getTime() + 3600000).toISOString())}`,
      `SUMMARY:${esc(e.title)}`,
    );
    if (e.description) lines.push(fold(`DESCRIPTION:${esc(e.description)}`));
    if (e.location) lines.push(fold(`LOCATION:${esc(e.location)}`));
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

/** Download an .ics file from the browser. */
export function downloadIcs(ics: string, filename: string) {
  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
