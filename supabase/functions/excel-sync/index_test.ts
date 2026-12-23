import { assertEquals } from "https://deno.land/std@0.223.0/assert/mod.ts";
import { syncOnce, type SyncDeps, type SupabaseAdapter, type BudgetRow } from "./index.ts";
import { type SyncState } from "./sync.ts";

function makeSupabase(overrides: Partial<SupabaseAdapter> = {}): SupabaseAdapter {
  const state: { value: SyncState | null } = { value: null };
  const adapter: SupabaseAdapter = {
    getUserId: async () => "user-1",
    getBudget: async () => ({ id: 1, account_balance: 100 }),
    updateBudgetConditional: async () => true,
    getSyncState: async () => state.value,
    upsertSyncState: async (s) => { state.value = s; },
    acquireLock: async () => true,
    ...overrides,
  };
  // expose state via closure for tests that need it
  (adapter as unknown as { __state: typeof state }).__state = state;
  return adapter;
}

Deno.test("Excel -> Supabase", async () => {
  const supabase = makeSupabase({
    getBudget: async () => ({ id: 1, account_balance: 100 }),
    getSyncState: async () => ({ userId: "user-1", budgetId: 1, lastSyncedValue: 100, dropboxRev: "rev1", lockedUntil: null }),
  });
  const deps: SyncDeps = {
    supabase,
    credentials: { accessToken: "a", refreshToken: "r", appKey: "k", appSecret: "s" },
    downloadFile: async () => ({ data: new Uint8Array(), rev: "rev1" }),
    readXlsmCell: async () => 200,
    now: () => new Date(),
  };
  const result = await syncOnce(deps);
  assertEquals(result.status, "excel-to-supabase");
});

Deno.test("Supabase -> Excel", async () => {
  const supabase = makeSupabase({
    getBudget: async () => ({ id: 1, account_balance: 300 }),
    getSyncState: async () => ({ userId: "user-1", budgetId: 1, lastSyncedValue: 100, dropboxRev: "rev1", lockedUntil: null }),
  });
  const deps: SyncDeps = {
    supabase,
    credentials: { accessToken: "a", refreshToken: "r", appKey: "k", appSecret: "s" },
    downloadFile: async () => ({ data: new Uint8Array(), rev: "rev1" }),
    readXlsmCell: async () => 100,
    writeXlsmCell: async () => new Uint8Array([1, 2, 3]),
    uploadFile: async () => ({ rev: "rev2", size: 3 }),
    now: () => new Date(),
  };
  const result = await syncOnce(deps);
  assertEquals(result.status, "supabase-to-excel");
});

Deno.test("Unchanged values -> no-op", async () => {
  const supabase = makeSupabase({
    getBudget: async () => ({ id: 1, account_balance: 100 }),
    getSyncState: async () => ({ userId: "user-1", budgetId: 1, lastSyncedValue: 100, dropboxRev: "rev1", lockedUntil: null }),
  });
  const deps: SyncDeps = {
    supabase,
    credentials: { accessToken: "a", refreshToken: "r", appKey: "k", appSecret: "s" },
    downloadFile: async () => ({ data: new Uint8Array(), rev: "rev1" }),
    readXlsmCell: async () => 100,
    now: () => new Date(),
  };
  const result = await syncOnce(deps);
  assertEquals(result.status, "no-op");
});

Deno.test("no-op etablerar baseline när raden saknar lastSyncedValue", async () => {
  const supabase = makeSupabase({
    getBudget: async () => ({ id: 1, account_balance: 100 }),
    getSyncState: async () => ({ userId: "user-1", budgetId: 1, lastSyncedValue: null, dropboxRev: null, lockedUntil: null }),
  });
  const deps: SyncDeps = {
    supabase,
    credentials: { accessToken: "a", refreshToken: "r", appKey: "k", appSecret: "s" },
    downloadFile: async () => ({ data: new Uint8Array(), rev: "rev1" }),
    readXlsmCell: async () => 100,
    now: () => new Date(),
  };
  const result = await syncOnce(deps);
  assertEquals(result.status, "no-op");
  const saved = (supabase as unknown as { __state: { value: SyncState | null } }).__state.value;
  assertEquals(saved?.lastSyncedValue, 100);
  assertEquals(saved?.dropboxRev, "rev1");
});

Deno.test("initial-mismatch skriver ingen rad vid första körning när värdena skiljer sig", async () => {
  let upserted = false;
  const supabase = makeSupabase({
    getBudget: async () => ({ id: 1, account_balance: 300 }),
    getSyncState: async () => null,
    upsertSyncState: async () => { upserted = true; },
  });
  const deps: SyncDeps = {
    supabase,
    credentials: { accessToken: "a", refreshToken: "r", appKey: "k", appSecret: "s" },
    downloadFile: async () => ({ data: new Uint8Array(), rev: "rev1" }),
    readXlsmCell: async () => 200,
    now: () => new Date(),
  };
  const result = await syncOnce(deps);
  assertEquals(result.status, "initial-mismatch");
  assertEquals(upserted, false);
});

Deno.test("flöde: först lika etablerar baseline, sedan synkas båda riktningarna", async () => {
  let budgetBalance = 100;
  let syncState: SyncState = { userId: "user-1", budgetId: 1, lastSyncedValue: null, dropboxRev: null, lockedUntil: null };

  const supabase = makeSupabase({
    getBudget: async () => ({ id: 1, account_balance: budgetBalance }),
    getSyncState: async () => syncState,
    updateBudgetConditional: async (_id, _uid, _old, _new) => { budgetBalance = _new; return true; },
    upsertSyncState: async (s) => { syncState = { ...s }; },
  });

  const creds = { accessToken: "a", refreshToken: "r", appKey: "k", appSecret: "s" };
  const makeDeps = (excelValue: number, rev: string): SyncDeps => ({
    supabase,
    credentials: creds,
    downloadFile: async () => ({ data: new Uint8Array(), rev }),
    readXlsmCell: async () => excelValue,
    writeXlsmCell: async () => new Uint8Array([1, 2, 3]),
    uploadFile: async () => ({ rev: "rev3", size: 3 }),
    now: () => new Date(),
  });

  // Körning 1: lika värden, ingen baseline → etablera baseline utan skrivningar
  let result = await syncOnce(makeDeps(100, "rev1"));
  assertEquals(result.status, "no-op");
  assertEquals(syncState.lastSyncedValue, 100);
  assertEquals(budgetBalance, 100);

  // Körning 2: Excel ändrades till 200, Supabase kvar på 100 → Excel → Supabase
  result = await syncOnce(makeDeps(200, "rev2"));
  assertEquals(result.status, "excel-to-supabase");
  assertEquals(budgetBalance, 200);
  assertEquals(syncState.lastSyncedValue, 200);
  assertEquals(syncState.dropboxRev, "rev2");

  // Körning 3: Supabase ändrades till 300, Excel kvar på 200 → Supabase → Excel
  budgetBalance = 300;
  result = await syncOnce(makeDeps(200, "rev2"));
  assertEquals(result.status, "supabase-to-excel");
  assertEquals(syncState.lastSyncedValue, 300);
  assertEquals(syncState.dropboxRev, "rev3");
});

Deno.test("initialSource 'excel' synkar och etablerar baseline vid första körning", async () => {
  let budgetBalance = 300;
  let syncState: SyncState = { userId: "user-1", budgetId: 1, lastSyncedValue: null, dropboxRev: null, lockedUntil: null };
  const supabase = makeSupabase({
    getBudget: async () => ({ id: 1, account_balance: budgetBalance }),
    getSyncState: async () => syncState,
    updateBudgetConditional: async (_id, _uid, _old, _new) => { budgetBalance = _new; return true; },
    upsertSyncState: async (s) => { syncState = { ...s }; },
  });
  const deps: SyncDeps = {
    supabase,
    credentials: { accessToken: "a", refreshToken: "r", appKey: "k", appSecret: "s" },
    downloadFile: async () => ({ data: new Uint8Array(), rev: "rev1" }),
    readXlsmCell: async () => 200,
    now: () => new Date(),
  };
  const result = await syncOnce(deps, "excel");
  assertEquals(result.status, "excel-to-supabase");
  assertEquals(budgetBalance, 200);
  assertEquals(syncState.lastSyncedValue, 200);
  assertEquals(syncState.dropboxRev, "rev1");
});

Deno.test("initialSource 'supabase' synkar och etablerar baseline vid första körning", async () => {
  let budgetBalance = 300;
  let syncState: SyncState = { userId: "user-1", budgetId: 1, lastSyncedValue: null, dropboxRev: null, lockedUntil: null };
  const supabase = makeSupabase({
    getBudget: async () => ({ id: 1, account_balance: budgetBalance }),
    getSyncState: async () => syncState,
    upsertSyncState: async (s) => { syncState = { ...s }; },
  });
  const deps: SyncDeps = {
    supabase,
    credentials: { accessToken: "a", refreshToken: "r", appKey: "k", appSecret: "s" },
    downloadFile: async () => ({ data: new Uint8Array(), rev: "rev1" }),
    readXlsmCell: async () => 200,
    writeXlsmCell: async () => new Uint8Array([1, 2, 3]),
    uploadFile: async () => ({ rev: "rev2", size: 3 }),
    now: () => new Date(),
  };
  const result = await syncOnce(deps, "supabase");
  assertEquals(result.status, "supabase-to-excel");
  assertEquals(budgetBalance, 300);
  assertEquals(syncState.lastSyncedValue, 300);
  assertEquals(syncState.dropboxRev, "rev2");
});

Deno.test("Conflict when both changed", async () => {
  const supabase = makeSupabase({
    getBudget: async () => ({ id: 1, account_balance: 300 }),
    getSyncState: async () => ({ userId: "user-1", budgetId: 1, lastSyncedValue: 100, dropboxRev: "rev1", lockedUntil: null }),
  });
  const deps: SyncDeps = {
    supabase,
    credentials: { accessToken: "a", refreshToken: "r", appKey: "k", appSecret: "s" },
    downloadFile: async () => ({ data: new Uint8Array(), rev: "rev1" }),
    readXlsmCell: async () => 200,
    now: () => new Date(),
  };
  const result = await syncOnce(deps);
  assertEquals(result.status, "conflict");
});

Deno.test("Initial sync mismatch", async () => {
  const supabase = makeSupabase({
    getBudget: async () => ({ id: 1, account_balance: 300 }),
    getSyncState: async () => null,
  });
  const deps: SyncDeps = {
    supabase,
    credentials: { accessToken: "a", refreshToken: "r", appKey: "k", appSecret: "s" },
    downloadFile: async () => ({ data: new Uint8Array(), rev: "rev1" }),
    readXlsmCell: async () => 200,
    now: () => new Date(),
  };
  const result = await syncOnce(deps);
  assertEquals(result.status, "initial-mismatch");
});

Deno.test("Dropbox rev conflict on upload", async () => {
  const supabase = makeSupabase({
    getBudget: async () => ({ id: 1, account_balance: 300 }),
    getSyncState: async () => ({ userId: "user-1", budgetId: 1, lastSyncedValue: 100, dropboxRev: "rev1", lockedUntil: null }),
    updateBudgetConditional: async () => true,
  });
  const deps: SyncDeps = {
    supabase,
    credentials: { accessToken: "a", refreshToken: "r", appKey: "k", appSecret: "s" },
    downloadFile: async () => ({ data: new Uint8Array(), rev: "rev1" }),
    readXlsmCell: async () => 100,
    writeXlsmCell: async () => new Uint8Array([1, 2, 3]),
    uploadFile: async () => { throw new Error("rev conflict"); },
    now: () => new Date(),
  };
  const result = await syncOnce(deps);
  assertEquals(result.status, "conflict");
});

Deno.test("Supabase update conflict", async () => {
  const supabase = makeSupabase({
    getBudget: async () => ({ id: 1, account_balance: 100 }),
    getSyncState: async () => ({ userId: "user-1", budgetId: 1, lastSyncedValue: 100, dropboxRev: "rev1", lockedUntil: null }),
    updateBudgetConditional: async () => false,
  });
  const deps: SyncDeps = {
    supabase,
    credentials: { accessToken: "a", refreshToken: "r", appKey: "k", appSecret: "s" },
    downloadFile: async () => ({ data: new Uint8Array(), rev: "rev1" }),
    readXlsmCell: async () => 200,
    now: () => new Date(),
  };
  const result = await syncOnce(deps);
  assertEquals(result.status, "conflict");
});

Deno.test("Dry-run: inga skrivningar", async () => {
  let updateCalled = false;
  let uploadCalled = false;
  let upsertCalled = false;
  let lockCalled = false;

  const supabase = makeSupabase({
    getBudget: async () => ({ id: 1, account_balance: 100 }),
    getSyncState: async () => ({ userId: "user-1", budgetId: 1, lastSyncedValue: 100, dropboxRev: "rev1", lockedUntil: null }),
    updateBudgetConditional: async () => { updateCalled = true; return true; },
    upsertSyncState: async () => { upsertCalled = true; },
    acquireLock: async () => { lockCalled = true; return true; },
  });

  const deps: SyncDeps = {
    supabase,
    credentials: { accessToken: "a", refreshToken: "r", appKey: "k", appSecret: "s" },
    downloadFile: async () => ({ data: new Uint8Array(), rev: "rev1" }),
    readXlsmCell: async () => 200,
    writeXlsmCell: async () => new Uint8Array([1, 2, 3]),
    uploadFile: async () => { uploadCalled = true; return { rev: "rev2", size: 3 }; },
    dryRun: true,
    now: () => new Date(),
  };

  const result = await syncOnce(deps);
  assertEquals(result.status, "excel-to-supabase");
  assertEquals(updateCalled, false);
  assertEquals(uploadCalled, false);
  assertEquals(upsertCalled, false);
  assertEquals(lockCalled, false);
});

Deno.test("Dry-run: konflikt returneras utan skrivning", async () => {
  let upsertCalled = false;
  const supabase = makeSupabase({
    getBudget: async () => ({ id: 1, account_balance: 300 }),
    getSyncState: async () => ({ userId: "user-1", budgetId: 1, lastSyncedValue: 100, dropboxRev: "rev1", lockedUntil: null }),
    upsertSyncState: async () => { upsertCalled = true; },
    acquireLock: async () => true,
  });
  const deps: SyncDeps = {
    supabase,
    credentials: { accessToken: "a", refreshToken: "r", appKey: "k", appSecret: "s" },
    downloadFile: async () => ({ data: new Uint8Array(), rev: "rev1" }),
    readXlsmCell: async () => 200,
    dryRun: true,
    now: () => new Date(),
  };
  const result = await syncOnce(deps);
  assertEquals(result.status, "conflict");
  assertEquals(upsertCalled, false);
});
