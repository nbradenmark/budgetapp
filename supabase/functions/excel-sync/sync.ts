export interface SyncState {
  userId: string;
  budgetId: number;
  lastSyncedValue: number | null;
  dropboxRev: string | null;
  lockedUntil: string | null;
}

export type SyncAction =
  | { type: "no-op" }
  | { type: "excel-to-supabase"; value: number }
  | { type: "supabase-to-excel"; value: number; rev: string }
  | {
      type: "conflict";
      excelValue: number | null;
      supabaseValue: number | null;
      lastSyncedValue: number | null;
    }
  | {
      type: "initial-mismatch";
      excelValue: number | null;
      supabaseValue: number | null;
    };

export interface SyncDecisionInput {
  excelValue: number | null;
  excelRev: string;
  supabaseValue: number | null;
  state: SyncState | null;
  now?: Date;
  initialSource?: "excel" | "supabase";
}

export function isLocked(state: SyncState | null, now: Date = new Date()): boolean {
  if (!state?.lockedUntil) return false;
  const until = new Date(state.lockedUntil);
  return !Number.isNaN(until.getTime()) && until.getTime() > now.getTime();
}

export function decideSyncAction(input: SyncDecisionInput): SyncAction {
  const { excelValue, excelRev, supabaseValue, state } = input;

  if (isLocked(state, input.now)) {
    return { type: "no-op" };
  }

  if (!state || state.lastSyncedValue === null) {
    if (excelValue === null || supabaseValue === null) {
      return { type: "no-op" };
    }
    if (excelValue === supabaseValue) {
      return { type: "no-op" };
    }
    if (input.initialSource === "excel") {
      return { type: "excel-to-supabase", value: excelValue };
    }
    if (input.initialSource === "supabase") {
      return { type: "supabase-to-excel", value: supabaseValue, rev: excelRev };
    }
    return { type: "initial-mismatch", excelValue, supabaseValue };
  }

  const last = state.lastSyncedValue;
  const excelChanged = excelValue !== last;
  const supabaseChanged = supabaseValue !== last;

  if (!excelChanged && !supabaseChanged) {
    return { type: "no-op" };
  }

  if (excelChanged && !supabaseChanged) {
    if (excelValue === null) return { type: "no-op" };
    return { type: "excel-to-supabase", value: excelValue };
  }

  if (!excelChanged && supabaseChanged) {
    if (supabaseValue === null) return { type: "no-op" };
    return { type: "supabase-to-excel", value: supabaseValue, rev: excelRev };
  }

  return {
    type: "conflict",
    excelValue,
    supabaseValue,
    lastSyncedValue: last,
  };
}
