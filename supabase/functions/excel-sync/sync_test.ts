import { assertEquals } from "https://deno.land/std@0.223.0/assert/mod.ts";
import { decideSyncAction, isLocked } from "./sync.ts";

Deno.test("no-op when neither changed", () => {
  const action = decideSyncAction({
    excelValue: 100,
    excelRev: "rev1",
    supabaseValue: 100,
    state: { userId: "u", budgetId: 1, lastSyncedValue: 100, dropboxRev: "rev1", lockedUntil: null },
  });
  assertEquals(action.type, "no-op");
});

Deno.test("excel-to-supabase when only Excel changed", () => {
  const action = decideSyncAction({
    excelValue: 200,
    excelRev: "rev1",
    supabaseValue: 100,
    state: { userId: "u", budgetId: 1, lastSyncedValue: 100, dropboxRev: "rev1", lockedUntil: null },
  });
  assertEquals(action.type, "excel-to-supabase");
  if (action.type === "excel-to-supabase") assertEquals(action.value, 200);
});

Deno.test("supabase-to-excel when only Supabase changed", () => {
  const action = decideSyncAction({
    excelValue: 100,
    excelRev: "rev1",
    supabaseValue: 300,
    state: { userId: "u", budgetId: 1, lastSyncedValue: 100, dropboxRev: "rev1", lockedUntil: null },
  });
  assertEquals(action.type, "supabase-to-excel");
  if (action.type === "supabase-to-excel") {
    assertEquals(action.value, 300);
    assertEquals(action.rev, "rev1");
  }
});

Deno.test("conflict when both changed", () => {
  const action = decideSyncAction({
    excelValue: 200,
    excelRev: "rev1",
    supabaseValue: 300,
    state: { userId: "u", budgetId: 1, lastSyncedValue: 100, dropboxRev: "rev1", lockedUntil: null },
  });
  assertEquals(action.type, "conflict");
});

Deno.test("initial-mismatch when first sync differs", () => {
  const action = decideSyncAction({
    excelValue: 200,
    excelRev: "rev1",
    supabaseValue: 300,
    state: null,
  });
  assertEquals(action.type, "initial-mismatch");
});

Deno.test("initialSource 'excel' tvingar Excel→Supabase vid första körning", () => {
  const action = decideSyncAction({
    excelValue: 200,
    excelRev: "rev1",
    supabaseValue: 300,
    state: null,
    initialSource: "excel",
  });
  assertEquals(action.type, "excel-to-supabase");
  if (action.type === "excel-to-supabase") assertEquals(action.value, 200);
});

Deno.test("initialSource 'supabase' tvingar Supabase→Excel vid första körning", () => {
  const action = decideSyncAction({
    excelValue: 200,
    excelRev: "rev1",
    supabaseValue: 300,
    state: null,
    initialSource: "supabase",
  });
  assertEquals(action.type, "supabase-to-excel");
  if (action.type === "supabase-to-excel") {
    assertEquals(action.value, 300);
    assertEquals(action.rev, "rev1");
  }
});

Deno.test("initialSource ignoreras när baseline finns (verklig konflikt kvarstår)", () => {
  const action = decideSyncAction({
    excelValue: 200,
    excelRev: "rev1",
    supabaseValue: 300,
    state: { userId: "u", budgetId: 1, lastSyncedValue: 100, dropboxRev: "rev1", lockedUntil: null },
    initialSource: "excel",
  });
  assertEquals(action.type, "conflict");
});

Deno.test("no-op on first sync when equal", () => {
  const action = decideSyncAction({
    excelValue: 100,
    excelRev: "rev1",
    supabaseValue: 100,
    state: null,
  });
  assertEquals(action.type, "no-op");
});

Deno.test("no-op when locked", () => {
  const future = new Date(Date.now() + 60000).toISOString();
  const state = { userId: "u", budgetId: 1, lastSyncedValue: 100, dropboxRev: "rev1", lockedUntil: future };
  assertEquals(isLocked(state), true);
  const action = decideSyncAction({
    excelValue: 200,
    excelRev: "rev1",
    supabaseValue: 100,
    state,
  });
  assertEquals(action.type, "no-op");
});
