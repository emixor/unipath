/**
 * Task subtask serialization — the single source of truth shared by the API
 * routes and covered by unit tests.
 *
 * `Task.subtasks` is stored in SQLite as a JSON string (primitive columns
 * can't be lists) while the client's `Task` type declares an array. The API
 * must serialize it on the way out; the round-16 deployment QA found the
 * raw string reaching `t.subtasks.map()` and crashing the whole TasksBoard.
 * These helpers make that impossible to regress silently.
 */

export type Subtask = { label: string; done: boolean };

/** Parse any stored/incoming representation into a safe array. */
export function parseSubtasks(raw: unknown): Subtask[] {
  if (Array.isArray(raw)) return raw as Subtask[];
  if (typeof raw === "string" && raw.trim()) {
    try {
      const v = JSON.parse(raw);
      if (Array.isArray(v)) return v as Subtask[];
    } catch {
      /* stored garbage → treat as empty, never crash the list */
    }
  }
  return [];
}

/** Serialize for storage: accepts arrays (client contract) or legacy strings,
 *  never double-encodes, never persists non-JSON garbage. */
export function stringifySubtasks(raw: unknown): string {
  if (Array.isArray(raw)) return JSON.stringify(raw);
  if (typeof raw === "string") {
    try {
      const v = JSON.parse(raw);
      return JSON.stringify(Array.isArray(v) ? v : []);
    } catch {
      return "[]";
    }
  }
  return "[]";
}
