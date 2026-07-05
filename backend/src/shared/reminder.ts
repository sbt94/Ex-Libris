// Pure logic for reminder cadence — no AWS SDK imports, so it's trivially unit-
// testable. The handler wires this up to DDB + SES.

export type ReminderKind = "due_soon" | "due_today" | "overdue";

export interface ReminderConfig {
  remindDaysBefore: number;
  overdueCadenceDays: number;
  remindOnDueDate: boolean;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): ReminderConfig {
  return {
    remindDaysBefore: Number(env.REMIND_DAYS_BEFORE ?? 3),
    overdueCadenceDays: Number(env.OVERDUE_CADENCE_DAYS ?? 7),
    remindOnDueDate: (env.REMIND_ON_DUE_DATE ?? "true").toLowerCase() !== "false",
  };
}

const DAY = 24 * 60 * 60 * 1000;

// Whole-day delta from now to dueAt (positive = future, 0 = today, negative = overdue).
export function daysLeft(dueAt: string, nowMs: number): number {
  const start = new Date(nowMs);
  start.setUTCHours(0, 0, 0, 0);
  const due = new Date(dueAt);
  due.setUTCHours(0, 0, 0, 0);
  return Math.round((due.getTime() - start.getTime()) / DAY);
}

// Decide whether this loan needs a reminder *now* and what kind. Returning null
// means "no reminder today"; the caller should not send an email or update state.
export function shouldRemind(
  loan: {
    dueAt: string;
    lastRemindedAt?: string | null;
    lastReminderKind?: ReminderKind | null;
  },
  nowMs: number,
  cfg: ReminderConfig,
): ReminderKind | null {
  const d = daysLeft(loan.dueAt, nowMs);
  const kind = loan.lastReminderKind ?? null;

  if (d < 0) {
    // Overdue — send once when it first goes overdue, then respect cadence.
    if (kind !== "overdue") return "overdue";
    if (!loan.lastRemindedAt) return "overdue";
    const daysSince = Math.floor((nowMs - Date.parse(loan.lastRemindedAt)) / DAY);
    return daysSince >= cfg.overdueCadenceDays ? "overdue" : null;
  }

  if (d === 0) {
    if (!cfg.remindOnDueDate) return null;
    // If we already reminded today or the loan already went overdue, don't nag.
    if (kind === "due_today" || kind === "overdue") return null;
    return "due_today";
  }

  if (d <= cfg.remindDaysBefore) {
    // "Heads up, this is coming due." Once, silent thereafter.
    if (kind === null) return "due_soon";
    return null;
  }

  return null;
}
