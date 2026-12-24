-- Marketplace list, and MARKETPLACE / FREE_SAMPLE sales.
--
-- Additive only: no existing row is updated or deleted. Old TIKTOK / SHOPEE sales keep their
-- sale type, and the app shows them as "Marketplace · TikTok" and "Marketplace · Shopee".
--
-- The replaced record_sale keeps accepting calls from app versions that do not send
-- p_marketplace_id, so this can be pushed before the new frontend is deployed.

create table public.marketplaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint marketplaces_name_check check (char_length(btrim(name)) between 1 and 40)
);

create unique index marketplaces_name_key on public.marketplaces (lower(btrim(name)));

alter table public.marketplaces enable row level security;

create policy "active users read marketplaces" on public.marketplaces
  for select to authenticated
  using ((select public.current_user_role()) is not null);
create policy "master adds marketplaces" on public.marketplaces
  for insert to authenticated
  with check ((select public.current_user_role()) = 'MASTER');
create policy "master updates marketplaces" on public.marketplaces
  for update to authenticated
  using ((select public.current_user_role()) = 'MASTER')
  with check ((select public.current_user_role()) = 'MASTER');

-- Marketplaces are deactivated, never deleted, so old sales keep their marketplace name.
revoke all on table public.marketplaces from anon, authenticated;
grant select, insert, update on table public.marketplaces to authenticated;

insert into public.marketplaces (name) values ('Shopee'), ('TikTok');

alter table public.transactions
  add column marketplace_id uuid references public.marketplaces(id) on delete restrict;
create index transactions_marketplace_id_idx on public.transactions (marketplace_id);
alter table public.transactions
  add constraint transactions_marketplace_matches_sale_type
  check ((sale_type in ('MARKETPLACE', 'FREE_SAMPLE')) = (marketplace_id is not null));

-- ----------------------------------------------------------------------
-- record_sale with a marketplace
-- ----------------------------------------------------------------------

drop function public.record_sale(uuid, jsonb, numeric, public.payment_method, numeric, uuid, public.sale_type);

create function public.record_sale(
  p_location_id uuid,
  p_items jsonb,
  p_discount numeric,
  p_method payment_method,
  p_paid_amount numeric,
  p_idempotency_key uuid,
  p_sale_type sale_type default 'ECER'::sale_type,
  p_marketplace_id uuid default null
)
returns transactions
language plpgsql
security definer
set search_path = public
as $$
declare
  sale public.transactions;
  item jsonb;
  subtotal numeric := 0;
  total numeric := 0;
  existing public.transactions;
  actor public.app_role;
  product_active boolean;
  sale_kind public.sale_type := coalesce(p_sale_type, 'ECER');
  market_id uuid := p_marketplace_id;
  is_sample boolean;
begin
  perform public.require_authenticated();
  actor := public.current_user_role();
  if actor not in ('MASTER', 'LIVE', 'RUKO', 'WAREHOUSE') or not public.can_access_location(p_location_id) then
    raise exception 'PERMISSION_DENIED';
  end if;
  if p_idempotency_key is null or p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'INVALID_SALE_REQUEST';
  end if;
  if coalesce(p_discount, 0) < 0 or coalesce(p_paid_amount, 0) < 0 then
    raise exception 'INVALID_PAYMENT';
  end if;

  select * into existing
  from public.transactions
  where idempotency_key = p_idempotency_key;
  if existing.id is not null then return existing; end if;

  -- Clients from before marketplaces still send TIKTOK or SHOPEE.
  if sale_kind in ('TIKTOK', 'SHOPEE') then
    select id into market_id
    from public.marketplaces
    where lower(btrim(name)) = case sale_kind when 'TIKTOK' then 'tiktok' else 'shopee' end;
    -- Without a match (the Master renamed it) the sale keeps its old type instead of failing.
    if market_id is not null then sale_kind := 'MARKETPLACE'; end if;
  end if;

  if sale_kind in ('MARKETPLACE', 'FREE_SAMPLE') then
    if market_id is null then raise exception 'MARKETPLACE_REQUIRED'; end if;
    if not exists (
      select 1 from public.marketplaces
      where id = market_id and active
    ) then
      raise exception 'MARKETPLACE_NOT_FOUND';
    end if;
  else
    market_id := null;
  end if;
  is_sample := sale_kind = 'FREE_SAMPLE';

  if is_sample and (coalesce(p_discount, 0) <> 0 or coalesce(p_paid_amount, 0) <> 0) then
    raise exception 'INVALID_PAYMENT';
  end if;

  for item in select * from jsonb_array_elements(p_items) loop
    if coalesce((item->>'quantity')::integer, 0) <= 0 then
      raise exception 'INVALID_LINE_ITEM';
    end if;
    if is_sample then
      if coalesce((item->>'unit_price')::numeric, 0) <> 0 then raise exception 'INVALID_LINE_ITEM'; end if;
    elsif coalesce((item->>'unit_price')::numeric, 0) <= 0 then
      raise exception 'INVALID_LINE_ITEM';
    end if;
    select active into product_active
    from public.products
    where id = (item->>'product_id')::uuid;
    if product_active is distinct from true then raise exception 'PRODUCT_NOT_ACTIVE'; end if;
    if not is_sample then
      subtotal := subtotal + ((item->>'quantity')::integer * (item->>'unit_price')::numeric);
    end if;
  end loop;

  total := greatest(0, subtotal - coalesce(p_discount, 0));
  if not is_sample and p_paid_amount < total then raise exception 'INSUFFICIENT_PAYMENT'; end if;
  insert into public.transactions(invoice_no, location_id, created_by, subtotal, discount, grand_total, idempotency_key, sale_type, marketplace_id)
  values (public.next_invoice_number(), p_location_id, auth.uid(), subtotal, coalesce(p_discount, 0), total, p_idempotency_key, sale_kind, market_id)
  returning * into sale;

  for item in select * from jsonb_array_elements(p_items) loop
    insert into public.transaction_items(transaction_id, product_id, quantity, unit_price)
    values (sale.id, (item->>'product_id')::uuid, (item->>'quantity')::integer, case when is_sample then 0 else (item->>'unit_price')::numeric end);
    update public.stocks
    set quantity = quantity - (item->>'quantity')::integer, updated_at = now()
    where product_id = (item->>'product_id')::uuid
      and location_id = p_location_id
      and quantity >= (item->>'quantity')::integer;
    if not found then raise exception 'INSUFFICIENT_STOCK'; end if;
    insert into public.stock_movements(product_id, location_id, movement_type, quantity, reference_type, reference_id, created_by)
    values ((item->>'product_id')::uuid, p_location_id, 'SALE', -((item->>'quantity')::integer), 'TRANSACTION', sale.id, auth.uid());
  end loop;

  -- A free sample has nothing to pay, so it has no payment row.
  if not is_sample then
    insert into public.payments(transaction_id, method, paid_amount, change_amount)
    values (sale.id, p_method, p_paid_amount, p_paid_amount - total);
  end if;
  insert into public.audit_logs(user_id, role, location_id, action, reference_type, reference_id, description, metadata)
  values (auth.uid(), actor, p_location_id, 'SALE', 'TRANSACTION', sale.id, sale.invoice_no,
    jsonb_build_object('sale_type', sale_kind, 'marketplace_id', market_id));
  return sale;
end;
$$;

revoke all on function public.record_sale(uuid, jsonb, numeric, payment_method, numeric, uuid, sale_type, uuid) from public, anon;
grant execute on function public.record_sale(uuid, jsonb, numeric, payment_method, numeric, uuid, sale_type, uuid) to authenticated, service_role;
