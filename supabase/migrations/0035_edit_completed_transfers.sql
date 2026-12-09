alter table public.stock_transfers
  add column if not exists edited_at timestamptz;

create or replace function public.edit_completed_transfer(
  p_transfer_id uuid,
  p_expected_edited_at timestamptz,
  p_items jsonb,
  p_notes text,
  p_correction_note text
) returns public.stock_transfers
language plpgsql
security definer
set search_path = public
as $$
declare
  transfer public.stock_transfers;
  actor public.app_role;
  item jsonb;
  old_items jsonb;
  shipped_value numeric;
  received_value numeric;
  distinct_product_count integer;
  stock_row record;
  stock_quantity integer;
  reserved_quantity integer;
  updated_transfer public.stock_transfers;
begin
  perform public.require_authenticated();
  actor := public.current_user_role();
  if actor is distinct from 'MASTER' then
    raise exception 'PERMISSION_DENIED';
  end if;
  if p_transfer_id is null then
    raise exception 'TRANSFER_NOT_FOUND';
  end if;

  select * into transfer
  from public.stock_transfers
  where id = p_transfer_id
  for update;
  if transfer.id is null then
    raise exception 'TRANSFER_NOT_FOUND';
  end if;
  if transfer.status is distinct from 'COMPLETED' then
    raise exception 'TRANSFER_NOT_COMPLETED';
  end if;
  if transfer.edited_at is distinct from p_expected_edited_at then
    raise exception 'TRANSFER_CHANGED';
  end if;
  if p_items is null or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'INVALID_TRANSFER_ITEM';
  end if;
  if jsonb_array_length(p_items) = 0
    or coalesce(trim(p_correction_note), '') = '' then
    raise exception 'INVALID_TRANSFER_ITEM';
  end if;

  for item in select value from jsonb_array_elements(p_items) as entries(value) loop
    if jsonb_typeof(item->'product_id') is distinct from 'string'
      or (item->>'product_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or jsonb_typeof(item->'shipped_quantity') is distinct from 'number'
      or jsonb_typeof(item->'received_quantity') is distinct from 'number'
      or (item ? 'discrepancy_reason' and jsonb_typeof(item->'discrepancy_reason') not in ('string', 'null')) then
      raise exception 'INVALID_TRANSFER_ITEM';
    end if;

    shipped_value := (item->>'shipped_quantity')::numeric;
    received_value := (item->>'received_quantity')::numeric;
    if shipped_value <= 0
      or shipped_value <> trunc(shipped_value)
      or shipped_value > 2147483647
      or received_value < 0
      or received_value <> trunc(received_value)
      or received_value > shipped_value then
      raise exception 'INVALID_TRANSFER_ITEM';
    end if;
    if received_value < shipped_value and coalesce(trim(item->>'discrepancy_reason'), '') = '' then
      raise exception 'DISCREPANCY_REASON_REQUIRED';
    end if;
    if not exists (
      select 1
      from public.products product
      where product.id = (item->>'product_id')::uuid
    ) then
      raise exception 'PRODUCT_NOT_FOUND';
    end if;
  end loop;

  select count(distinct (entry->>'product_id')::uuid)
  into distinct_product_count
  from jsonb_array_elements(p_items) as entries(entry);
  if distinct_product_count <> jsonb_array_length(p_items) then
    raise exception 'DUPLICATE_PRODUCT';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'product_id', old_item.product_id,
    'shipped_quantity', old_item.shipped_quantity,
    'received_quantity', old_item.received_quantity,
    'discrepancy_reason', old_item.discrepancy_reason
  ) order by old_item.product_id), '[]'::jsonb)
  into old_items
  from public.stock_transfer_items old_item
  where old_item.transfer_id = transfer.id;

  for stock_row in
    with old_totals as (
      select product_id,
        sum(shipped_quantity)::bigint as shipped,
        sum(coalesce(received_quantity, shipped_quantity))::bigint as received
      from public.stock_transfer_items
      where transfer_id = transfer.id
      group by product_id
    ),
    new_totals as (
      select (entry->>'product_id')::uuid as product_id,
        sum((entry->>'shipped_quantity')::bigint) as shipped,
        sum((entry->>'received_quantity')::bigint) as received
      from jsonb_array_elements(p_items) as entries(entry)
      group by (entry->>'product_id')::uuid
    ),
    deltas as (
      select coalesce(old_totals.product_id, new_totals.product_id) as product_id,
        transfer.source_location_id as location_id,
        coalesce(old_totals.shipped, 0) - coalesce(new_totals.shipped, 0) as delta
      from old_totals
      full outer join new_totals using (product_id)
      union all
      select coalesce(old_totals.product_id, new_totals.product_id) as product_id,
        transfer.destination_location_id as location_id,
        coalesce(new_totals.received, 0) - coalesce(old_totals.received, 0) as delta
      from old_totals
      full outer join new_totals using (product_id)
    )
    select product_id, location_id, sum(delta)::bigint as delta
    from deltas
    where delta <> 0
    group by product_id, location_id
    order by product_id, location_id
  loop
    if stock_row.delta < -2147483648 or stock_row.delta > 2147483647 then
      raise exception 'STOCK_QUANTITY_OVERFLOW';
    end if;

    select stock.quantity, stock.reserved_quantity
    into stock_quantity, reserved_quantity
    from public.stocks stock
    where stock.product_id = stock_row.product_id
      and stock.location_id = stock_row.location_id
    for update;

    if not found then
      if stock_row.delta < 0 then
        raise exception 'INSUFFICIENT_STOCK';
      end if;
      insert into public.stocks(product_id, location_id, quantity)
      values (stock_row.product_id, stock_row.location_id, stock_row.delta::integer);
    else
      if stock_quantity::bigint + stock_row.delta < reserved_quantity
        or stock_quantity::bigint + stock_row.delta > 2147483647 then
        if stock_quantity::bigint + stock_row.delta > 2147483647 then
          raise exception 'STOCK_QUANTITY_OVERFLOW';
        end if;
        raise exception 'INSUFFICIENT_STOCK';
      end if;
      update public.stocks
      set quantity = (stock_quantity::bigint + stock_row.delta)::integer,
          updated_at = now()
      where product_id = stock_row.product_id
        and location_id = stock_row.location_id;
    end if;

    insert into public.stock_movements(
      product_id, location_id, movement_type, quantity,
      reference_type, reference_id, created_by
    )
    values (
      stock_row.product_id,
      stock_row.location_id,
      'ADJUSTMENT',
      stock_row.delta::integer,
      'STOCK_TRANSFER_EDIT',
      transfer.id,
      auth.uid()
    );
  end loop;

  delete from public.stock_transfer_items
  where transfer_id = transfer.id;
  for item in select value from jsonb_array_elements(p_items) as entries(value) loop
    insert into public.stock_transfer_items(
      transfer_id, product_id, shipped_quantity, received_quantity, discrepancy_reason
    )
    values (
      transfer.id,
      (item->>'product_id')::uuid,
      (item->>'shipped_quantity')::integer,
      (item->>'received_quantity')::integer,
      nullif(trim(item->>'discrepancy_reason'), '')
    );
  end loop;

  update public.stock_transfers
  set notes = nullif(trim(coalesce(p_notes, '')), ''),
      edited_at = now()
  where id = transfer.id
  returning * into updated_transfer;

  insert into public.stock_transfer_events(transfer_id, status, created_by, note)
  values (transfer.id, 'COMPLETED', auth.uid(), 'Koreksi MASTER: ' || trim(p_correction_note));

  insert into public.audit_logs(
    user_id, role, location_id, action, reference_type, reference_id, description, metadata
  )
  values (
    auth.uid(),
    actor,
    transfer.source_location_id,
    'TRANSFER_EDIT',
    'STOCK_TRANSFER',
    transfer.id,
    trim(p_correction_note),
    jsonb_build_object(
      'before', jsonb_build_object('items', old_items, 'notes', transfer.notes),
      'after', jsonb_build_object('items', p_items, 'notes', updated_transfer.notes)
    )
  );

  return updated_transfer;
end;
$$;

revoke all on function public.edit_completed_transfer(uuid, timestamptz, jsonb, text, text) from public, anon;
grant execute on function public.edit_completed_transfer(uuid, timestamptz, jsonb, text, text) to authenticated;
