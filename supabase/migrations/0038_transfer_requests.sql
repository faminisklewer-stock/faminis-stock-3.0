-- Transfer requests: the location that needs goods asks for them, and the location that has them
-- approves (possibly fewer) or rejects.
--
-- Additive only: existing transfers keep is_request = false and none of the existing transfer
-- functions are replaced, so transfers already under way continue exactly as before.
-- After approval a request is an ordinary APPROVED transfer.

alter table public.stock_transfers
  add column is_request boolean not null default false,
  add column response_note text;

-- What was asked for; shipped_quantity holds what was approved. Null on ordinary transfers.
alter table public.stock_transfer_items
  add column requested_quantity integer check (requested_quantity is null or requested_quantity > 0);

-- transition_transfer lets the destination approve a REQUESTED transfer. For a request the destination
-- is the one asking, so only the source may answer it and only the destination may withdraw it.
create function public.guard_transfer_request()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status in ('APPROVED', 'REJECTED') and public.can_access_location(old.source_location_id) then return new; end if;
  if new.status = 'CANCELLED' and public.can_access_location(old.destination_location_id) then return new; end if;
  raise exception 'PERMISSION_DENIED';
end;
$$;

create trigger guard_transfer_request
  before update of status on public.stock_transfers
  for each row
  when (old.is_request and old.status = 'REQUESTED' and new.status is distinct from old.status)
  execute function public.guard_transfer_request();

create function public.request_transfer(
  p_source_location_id uuid,
  p_destination_location_id uuid,
  p_items jsonb,
  p_notes text default null
)
returns public.stock_transfers
language plpgsql
security definer
set search_path = public
as $$
declare
  transfer public.stock_transfers;
  actor public.app_role;
  item record;
begin
  perform public.require_authenticated();
  actor := public.current_user_role();
  if actor is null or actor not in ('MASTER', 'WAREHOUSE', 'LIVE', 'RUKO')
     or p_source_location_id is null or p_destination_location_id is null
     or p_source_location_id = p_destination_location_id
     or not public.can_access_location(p_destination_location_id) then
    raise exception 'PERMISSION_DENIED';
  end if;
  if (select count(*) from public.locations where id in (p_source_location_id, p_destination_location_id) and active) <> 2 then
    raise exception 'INVALID_LOCATION';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'INVALID_TRANSFER_REQUEST';
  end if;
  -- Receiving goods matches lines by product, so a product may appear only once.
  if (select count(*) <> count(distinct value->>'product_id') from jsonb_array_elements(p_items)) then
    raise exception 'DUPLICATE_PRODUCT';
  end if;
  for item in select (value->>'product_id')::uuid as product_id, (value->>'quantity')::integer as quantity from jsonb_array_elements(p_items) loop
    if coalesce(item.quantity, 0) <= 0 then raise exception 'INVALID_QUANTITY'; end if;
    if not exists (select 1 from public.products where id = item.product_id and active) then raise exception 'PRODUCT_NOT_ACTIVE'; end if;
  end loop;

  insert into public.stock_transfers(source_location_id, destination_location_id, status, requested_by, notes, is_request)
  values (p_source_location_id, p_destination_location_id, 'REQUESTED', auth.uid(), nullif(btrim(p_notes), ''), true)
  returning * into transfer;
  insert into public.stock_transfer_items(transfer_id, product_id, shipped_quantity, requested_quantity)
  select transfer.id, (value->>'product_id')::uuid, (value->>'quantity')::integer, (value->>'quantity')::integer
  from jsonb_array_elements(p_items);
  insert into public.stock_transfer_events(transfer_id, status, created_by, note)
  values (transfer.id, 'REQUESTED', auth.uid(), transfer.notes);
  insert into public.audit_logs(user_id, role, location_id, action, reference_type, reference_id, description)
  values (auth.uid(), actor, p_destination_location_id, 'TRANSFER_REQUESTED', 'STOCK_TRANSFER', transfer.id, transfer.notes);
  return transfer;
end;
$$;

-- p_items: [{product_id, quantity}] with the approved quantity of every requested product; 0 leaves it out.
create function public.answer_transfer_request(
  p_transfer_id uuid,
  p_approve boolean,
  p_items jsonb default null,
  p_note text default null
)
returns public.stock_transfers
language plpgsql
security definer
set search_path = public
as $$
declare
  transfer public.stock_transfers;
  actor public.app_role;
  item record;
  answer text := nullif(btrim(p_note), '');
  left_out text;
begin
  perform public.require_authenticated();
  actor := public.current_user_role();
  select * into transfer from public.stock_transfers where id = p_transfer_id for update;
  if transfer.id is null or actor is null or actor = 'OWNER' or not public.can_access_location(transfer.source_location_id) then
    raise exception 'PERMISSION_DENIED';
  end if;
  if not transfer.is_request or transfer.status <> 'REQUESTED' then raise exception 'REQUEST_ALREADY_ANSWERED'; end if;

  if p_approve is not true then
    if answer is null then raise exception 'REJECTION_REASON_REQUIRED'; end if;
  else
    if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'INVALID_TRANSFER_REQUEST'; end if;
    for item in
      select line.id, line.product_id, line.requested_quantity, product.name,
        (select (value->>'quantity')::integer from jsonb_array_elements(p_items) where (value->>'product_id')::uuid = line.product_id limit 1) as approved
      from public.stock_transfer_items line
      join public.products product on product.id = line.product_id
      where line.transfer_id = p_transfer_id
      order by product.name
    loop
      if item.approved is null or item.approved < 0 or item.approved > item.requested_quantity then raise exception 'INVALID_QUANTITY'; end if;
      if item.approved = 0 then
        left_out := concat_ws(', ', left_out, item.name || ' (diminta ' || item.requested_quantity || ')');
        delete from public.stock_transfer_items where id = item.id;
      else
        if not exists (
          select 1 from public.stocks
          where product_id = item.product_id and location_id = transfer.source_location_id and quantity >= item.approved
        ) then
          raise exception 'INSUFFICIENT_STOCK';
        end if;
        update public.stock_transfer_items set shipped_quantity = item.approved where id = item.id;
      end if;
    end loop;
    if not exists (select 1 from public.stock_transfer_items where transfer_id = p_transfer_id) then raise exception 'NOTHING_APPROVED'; end if;
    -- Lines that are left out disappear from the transfer, so the answer has to name them.
    if left_out is not null then answer := concat_ws('. ', answer, 'Tidak dikirim: ' || left_out); end if;
  end if;

  update public.stock_transfers
  set status = case when p_approve is true then 'APPROVED' else 'REJECTED' end::public.transfer_status,
      approved_by = case when p_approve is true then auth.uid() end,
      response_note = answer
  where id = p_transfer_id
  returning * into transfer;
  insert into public.stock_transfer_events(transfer_id, status, created_by, note)
  values (p_transfer_id, transfer.status, auth.uid(), answer);
  insert into public.audit_logs(user_id, role, location_id, action, reference_type, reference_id, description)
  values (auth.uid(), actor, transfer.source_location_id, 'TRANSFER_' || transfer.status::text, 'STOCK_TRANSFER', p_transfer_id, answer);
  return transfer;
end;
$$;

create function public.cancel_transfer_request(p_transfer_id uuid)
returns public.stock_transfers
language plpgsql
security definer
set search_path = public
as $$
declare
  transfer public.stock_transfers;
  actor public.app_role;
begin
  perform public.require_authenticated();
  actor := public.current_user_role();
  select * into transfer from public.stock_transfers where id = p_transfer_id for update;
  if transfer.id is null or actor is null or actor = 'OWNER' or not public.can_access_location(transfer.destination_location_id) then
    raise exception 'PERMISSION_DENIED';
  end if;
  if not transfer.is_request or transfer.status <> 'REQUESTED' then raise exception 'REQUEST_ALREADY_ANSWERED'; end if;
  update public.stock_transfers set status = 'CANCELLED' where id = p_transfer_id returning * into transfer;
  insert into public.stock_transfer_events(transfer_id, status, created_by) values (p_transfer_id, 'CANCELLED', auth.uid());
  insert into public.audit_logs(user_id, role, location_id, action, reference_type, reference_id, description)
  values (auth.uid(), actor, transfer.destination_location_id, 'TRANSFER_CANCELLED', 'STOCK_TRANSFER', p_transfer_id, null);
  return transfer;
end;
$$;

revoke all on function public.guard_transfer_request() from public, anon, authenticated;
revoke all on function public.request_transfer(uuid, uuid, jsonb, text) from public, anon;
revoke all on function public.answer_transfer_request(uuid, boolean, jsonb, text) from public, anon;
revoke all on function public.cancel_transfer_request(uuid) from public, anon;
grant execute on function public.request_transfer(uuid, uuid, jsonb, text) to authenticated;
grant execute on function public.answer_transfer_request(uuid, boolean, jsonb, text) to authenticated;
grant execute on function public.cancel_transfer_request(uuid) to authenticated;
