-- Migration: excel_sync_state
-- Stores the last synchronized value and Dropbox revision per user/budget.

create table if not exists public.excel_sync_state (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  budget_id bigint not null references public.budgets(id) on delete cascade,
  last_synced_value numeric,
  dropbox_rev text,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, budget_id)
);

alter table public.excel_sync_state enable row level security;

create policy "Users can read own sync state"
  on public.excel_sync_state
  for select
  using (auth.uid() = user_id);

create policy "Users can insert own sync state"
  on public.excel_sync_state
  for insert
  with check (auth.uid() = user_id);

create policy "Users can update own sync state"
  on public.excel_sync_state
  for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create index if not exists excel_sync_state_user_budget_idx
  on public.excel_sync_state (user_id, budget_id);

-- Atomisk låsförvärv per budget.
create or replace function public.acquire_excel_sync_lock(
  p_budget_id bigint,
  p_user_id uuid,
  p_until timestamptz
)
returns boolean
language plpgsql
security definer
as $$
declare
  v_rows int;
begin
  update public.excel_sync_state
  set locked_until = p_until,
      updated_at = now()
  where budget_id = p_budget_id
    and user_id = p_user_id
    and (locked_until is null or locked_until < now());

  get diagnostics v_rows = row_count;

  if v_rows = 0 then
    -- Ingen befintlig rad: försök skapa med lås.
    insert into public.excel_sync_state (user_id, budget_id, locked_until)
    values (p_user_id, p_budget_id, p_until)
    on conflict (user_id, budget_id) do nothing;
    get diagnostics v_rows = row_count;
  end if;

  return v_rows > 0;
end;
$$;

revoke all on function public.acquire_excel_sync_lock(bigint, uuid, timestamptz) from public;
grant execute on function public.acquire_excel_sync_lock(bigint, uuid, timestamptz) to authenticated, service_role;
