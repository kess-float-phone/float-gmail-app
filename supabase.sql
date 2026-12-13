-- float Gmail App — Supabase 建表
-- 在 Supabase Dashboard → SQL Editor 貼上執行（專案「AI Phone Personal Cloud」）。
--
-- 安全設計：
--   * 只用 service_role key 從服務端（Vercel）讀寫。
--   * 這兩張表不需要 RLS：service_role 會繞過 RLS；anon key 不應該被用來碰這些表。
--   * 如果你希望多一層保險，可以開啟 RLS 但「不建任何 policy」：
--     那樣 anon key 完全讀不到、寫不進，而 service_role 仍可正常讀寫。
--     開啟 RLS 的語法在下方（預設註解掉，依需求打開）。
--   * 絕對不要把 service_role key 放進前端、App 或任何公開 repo。

create table if not exists public.gmail_accounts (
  id text primary key,
  email text not null,
  display_name text not null default '',
  refresh_token text not null,
  app_key text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now()
);

create table if not exists public.gmail_pairings (
  pairing text primary key,
  created_at timestamptz not null default now(),
  used boolean not null default false,
  account_id text references public.gmail_accounts (id) on delete set null
);

-- 過期配對碼可定期清理（例如每週一次，手動或排程）：
-- delete from public.gmail_pairings
--  where used = false and created_at < now() - interval '10 minutes';

-- ── 選填：開啟 RLS、不建 policy（anon 完全無權限，service_role 不受影響）──
-- alter table public.gmail_accounts enable row level security;
-- alter table public.gmail_pairings enable row level security;
