import { downloadFile, uploadFile, type DropboxCredentials } from "./dropbox.ts";
import { readXlsmCell, writeXlsmCell } from "./xlsm-cell.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { decideSyncAction, type SyncState } from "./sync.ts";

export interface BudgetRow {
  id: number;
  account_balance: number;
}

export interface SupabaseAdapter {
  getUserId(): Promise<string>;
  getBudget(userId: string): Promise<BudgetRow | null>;
  updateBudgetConditional(
    budgetId: number,
    userId: string,
    oldBalance: number,
    newBalance: number,
  ): Promise<boolean>;
  getSyncState(userId: string, budgetId: number): Promise<SyncState | null>;
  upsertSyncState(state: SyncState): Promise<void>;
  acquireLock(userId: string, budgetId: number, until: string): Promise<boolean>;
}

export interface SyncDeps {
  supabase: SupabaseAdapter;
  credentials: DropboxCredentials;
  now?: () => Date;
  dryRun?: boolean;
  downloadFile?: (credentials: DropboxCredentials) => Promise<{ data: Uint8Array; rev: string }>;
  readXlsmCell?: (options: { data: Uint8Array; sheetName: string; cellRef: string }) => Promise<number>;
  writeXlsmCell?: (options: { data: Uint8Array; sheetName: string; cellRef: string; value: number }) => Promise<Uint8Array>;
  uploadFile?: (data: Uint8Array, rev: string, credentials: DropboxCredentials) => Promise<{ rev: string; size: number }>;
}

export interface SyncResult {
  status: "no-op" | "excel-to-supabase" | "supabase-to-excel" | "conflict" | "initial-mismatch" | "locked" | "error";
  message: string;
}

export interface SyncErrorInfo {
  step: string;
  message: string;
}

export interface SyncResultWithError extends SyncResult {
  error?: SyncErrorInfo;
}

function log(step: string, message: string, meta?: Record<string, unknown>): void {
  const entry = { step, message, ...(meta ?? {}) };
  console.log(JSON.stringify(entry));
}

function errorDetails(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    const e = error as Error & { code?: string; details?: string; hint?: string };
    return {
      name: error.name,
      message: error.message,
      code: e.code ?? null,
      details: e.details ?? null,
      hint: e.hint ?? null,
    };
  }
  if (typeof error === "object" && error !== null) {
    const e = error as Record<string, unknown>;
    return {
      message: typeof e.message === "string" ? e.message : String(error),
      code: e.code ?? null,
      details: e.details ?? null,
      hint: e.hint ?? null,
    };
  }
  return { message: String(error) };
}

export async function syncOnce(deps: SyncDeps, initialSource?: "excel" | "supabase"): Promise<SyncResult> {
  const now = deps.now ? deps.now() : new Date();
  const userId = await deps.supabase.getUserId();
  log("auth", "user resolved", { userId });

  let budget: BudgetRow | null = null;
  try {
    budget = await deps.supabase.getBudget(userId);
  } catch (error) {
    log("budget", "getBudget failed", errorDetails(error));
    throw error;
  }
  if (!budget) {
    log("budget", "no budget found for user", { userId });
    return { status: "no-op", message: "Ingen budget hittades för användaren." };
  }
  log("budget", "budget loaded", { budgetId: budget.id });

  let state: SyncState | null = null;
  try {
    state = await deps.supabase.getSyncState(userId, budget.id);
  } catch (error) {
    log("sync_state", "getSyncState failed", errorDetails(error));
    throw error;
  }
  if (!deps.dryRun) {
    if (state && state.lockedUntil && new Date(state.lockedUntil).getTime() > now.getTime()) {
      log("lock", "sync already locked", { budgetId: budget.id, lockedUntil: state.lockedUntil });
      return { status: "locked", message: "Synkronisering pågår redan." };
    }

    const lockUntil = new Date(now.getTime() + 30_000).toISOString();
    const acquired = await deps.supabase.acquireLock(userId, budget.id, lockUntil);
    if (!acquired) {
      log("lock", "lock not acquired", { budgetId: budget.id });
      return { status: "locked", message: "Kunde inte erhålla synkläs." };
    }
    log("lock", "lock acquired", { budgetId: budget.id, lockUntil });
  } else {
    log("lock", "dry-run, lock skipped", { budgetId: budget.id });
  }

  try {
    const file = await (deps.downloadFile ?? downloadFile)(deps.credentials);
    log("dropbox", "file downloaded", { rev: file.rev, size: file.data.length });

    const excelValue = await (deps.readXlsmCell ?? readXlsmCell)({
      data: file.data,
      sheetName: "Utgifter",
      cellRef: "C2",
    });
    log("xlsm", "cell read", { sheet: "Utgifter", cell: "C2", value: excelValue });

    const action = decideSyncAction({
      excelValue,
      excelRev: file.rev,
      supabaseValue: budget.account_balance,
      state,
      now,
      initialSource,
    });

    if (deps.dryRun) {
      const messages: Record<string, string> = {
        "no-op": "Dry-run: inga ändringar.",
        "excel-to-supabase": "Dry-run: skulle synkronisera Excel \u2192 Supabase.",
        "supabase-to-excel": "Dry-run: skulle synkronisera Supabase \u2192 Excel.",
        "conflict": "Dry-run: konflikt, ingen synkronisering.",
        "initial-mismatch": "Dry-run: f\u00f6rsta synkronisering, v\u00e4rden skiljer sig.",
        "locked": "Dry-run: l\u00e5st, ingen synkronisering.",
      };
      log("sync", "dry-run, no writes", { action: action.type });
      return { status: action.type as SyncResult["status"], message: messages[action.type] ?? "Dry-run." };
    }

    if (action.type === "no-op") {
      if (state !== null && state.lastSyncedValue !== null) {
        await deps.supabase.upsertSyncState({
          ...state,
          dropboxRev: file.rev,
          lockedUntil: null,
        });
      } else {
        await deps.supabase.upsertSyncState({
          userId,
          budgetId: budget.id,
          lastSyncedValue: excelValue,
          dropboxRev: file.rev,
          lockedUntil: null,
        });
      }
      log("sync", "no-op");
      return { status: "no-op", message: "Inga ändringar." };
    }

    if (action.type === "initial-mismatch") {
      log("sync", "initial mismatch, no overwrite", { excelValue, supabaseValue: budget.account_balance });
      return {
        status: "initial-mismatch",
        message: "Första synkronisering: värdena skiljer sig, ingen automatisk överskrivning.",
      };
    }

    if (action.type === "conflict") {
      log("sync", "conflict detected", { excelValue, supabaseValue: budget.account_balance });
      return { status: "conflict", message: "Konflikt: både Excel och Supabase har ändrats." };
    }

    if (action.type === "excel-to-supabase") {
      const updated = await deps.supabase.updateBudgetConditional(
        budget.id,
        userId,
        budget.account_balance,
        action.value,
      );
      if (!updated) {
        log("supabase", "conditional update failed", { budgetId: budget.id });
        return { status: "conflict", message: "Supabase-uppdatering misslyckades (konflikt)." };
      }
      await deps.supabase.upsertSyncState({
        userId,
        budgetId: budget.id,
        lastSyncedValue: action.value,
        dropboxRev: file.rev,
        lockedUntil: null,
      });
      log("sync", "excel-to-supabase", { budgetId: budget.id, value: action.value });
      return { status: "excel-to-supabase", message: "Excel → Supabase synkroniserad." };
    }

    if (action.type === "supabase-to-excel") {
      const modified = await (deps.writeXlsmCell ?? writeXlsmCell)({
        data: file.data,
        sheetName: "Utgifter",
        cellRef: "C2",
        value: action.value,
      });
      try {
        const result = await (deps.uploadFile ?? uploadFile)(modified, action.rev, deps.credentials);
        await deps.supabase.upsertSyncState({
          userId,
          budgetId: budget.id,
          lastSyncedValue: action.value,
          dropboxRev: result.rev,
          lockedUntil: null,
        });
        log("sync", "supabase-to-excel", { budgetId: budget.id, value: action.value, rev: result.rev });
        return { status: "supabase-to-excel", message: "Supabase → Excel synkroniserad." };
      } catch {
        log("dropbox", "upload failed", { budgetId: budget.id });
        return { status: "conflict", message: "Dropbox rev-konflikt vid uppladdning." };
      }
    }

    log("sync", "unknown action");
    return { status: "no-op", message: "Okänd åtgärd." };
  } finally {
    if (!deps.dryRun) {
      const current = await deps.supabase.getSyncState(userId, budget.id);
      if (current && current.lockedUntil && new Date(current.lockedUntil).getTime() > now.getTime()) {
        await deps.supabase.upsertSyncState({
          ...current,
          lockedUntil: null,
        }).catch(() => undefined);
        log("lock", "lock released", { budgetId: budget.id });
      }
    }
  }
}

export function createSupabaseAdapter(
  client: SupabaseClient,
  userId: string,
): SupabaseAdapter {
  return {
    getUserId: async () => userId,
    getBudget: async (uid: string) => {
      const { data, error } = await client
        .from("budgets")
        .select("id, account_balance")
        .eq("user_id", uid)
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return { id: Number(data.id), account_balance: Number(data.account_balance) };
    },
    updateBudgetConditional: async (budgetId, uid, oldBalance, newBalance) => {
      const { data, error } = await client
        .from("budgets")
        .update({ account_balance: newBalance })
        .eq("id", budgetId)
        .eq("user_id", uid)
        .eq("account_balance", oldBalance)
        .select("id")
        .maybeSingle();
      if (error) throw error;
      return data !== null;
    },
    getSyncState: async (uid, budgetId) => {
      const { data, error } = await client
        .from("excel_sync_state")
        .select("user_id, budget_id, last_synced_value, dropbox_rev, locked_until")
        .eq("user_id", uid)
        .eq("budget_id", budgetId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        userId: data.user_id as string,
        budgetId: Number(data.budget_id),
        lastSyncedValue: data.last_synced_value === null ? null : Number(data.last_synced_value),
        dropboxRev: (data.dropbox_rev as string | null) ?? null,
        lockedUntil: (data.locked_until as string | null) ?? null,
      };
    },
    upsertSyncState: async (state) => {
      const { error } = await client.from("excel_sync_state").upsert(
        {
          user_id: state.userId,
          budget_id: state.budgetId,
          last_synced_value: state.lastSyncedValue,
          dropbox_rev: state.dropboxRev,
          locked_until: state.lockedUntil,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,budget_id" },
      );
      if (error) throw error;
    },
    acquireLock: async (uid, budgetId, until) => {
      const { data, error } = await client.rpc("acquire_excel_sync_lock", {
        p_budget_id: budgetId,
        p_user_id: uid,
        p_until: until,
      });
      if (error) throw error;
      return data === true;
    },
  };
}

function errorResponse(message: string, status: number, step?: string): Response {
  const body: Record<string, unknown> = { error: message };
  if (step) body.step = step;
  log(step ?? "error", message);
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

if (import.meta.main) {
  Deno.serve(async (req: Request) => {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    try {
      const supabaseUrl = Deno.env.get("SUPABASE_URL");
      const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
      const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
      if (!supabaseUrl || !serviceRoleKey || !anonKey) {
        return errorResponse("Supabase-konfiguration saknas", 500, "config");
      }

      const dropboxRefreshToken = Deno.env.get("DROPBOX_REFRESH_TOKEN");
      const dropboxAppKey = Deno.env.get("DROPBOX_APP_KEY");
      const dropboxAppSecret = Deno.env.get("DROPBOX_APP_SECRET");
      if (!dropboxRefreshToken || !dropboxAppKey || !dropboxAppSecret) {
        return errorResponse("Dropbox-konfiguration saknas", 500, "config");
      }

      const authHeader = req.headers.get("Authorization");
      if (!authHeader) {
        return errorResponse("Autentisering krävs", 401, "auth");
      }

      const userClient = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data: userData, error: userError } = await userClient.auth.getUser();
      if (userError || !userData?.user) {
        return errorResponse("Ogiltig autentisering", 401, "auth");
      }
      const userId = userData.user.id;
      log("auth", "jwt verified", { userId });

      const serviceClient = createClient(supabaseUrl, serviceRoleKey);
      const adapter = createSupabaseAdapter(serviceClient, userId);

      const creds: DropboxCredentials = {
        accessToken: Deno.env.get("DROPBOX_ACCESS_TOKEN") ?? "",
        refreshToken: dropboxRefreshToken,
        appKey: dropboxAppKey,
        appSecret: dropboxAppSecret,
      };

      let dryRun = false;
      let initialSource: "excel" | "supabase" | null = null;
      try {
        const body = await req.json();
        if (body && typeof body === "object") {
          const b = body as Record<string, unknown>;
          if (b.dryRun === true) {
            dryRun = true;
          }
          if (b.initialSource === "excel" || b.initialSource === "supabase") {
            initialSource = b.initialSource;
          }
        }
      } catch {
        // No body or invalid JSON — treat as normal run
      }

      const result = await syncOnce({
        supabase: adapter,
        credentials: creds,
        downloadFile,
        readXlsmCell,
        writeXlsmCell,
        uploadFile,
        dryRun,
      }, initialSource ?? undefined);

      const status = result.status === "conflict" ? 409 : result.status === "error" ? 500 : 200;
      return new Response(JSON.stringify(result), {
        status,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    } catch (error) {
      const details = errorDetails(error);
      log("error", "unhandled exception", details);
      return errorResponse("Internt serverfel", 500, "unhandled");
    }
  });
}
