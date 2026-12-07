-- Security, RLS, storage, and relational integrity fixes

-- 1. Safe UUID parsing helper for storage object path validation
create or replace function public.try_parse_uuid(value text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when value is not null
      and value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then value::uuid
    else null
  end;
$$;

revoke all on function public.try_parse_uuid(text) from public;
grant execute on function public.try_parse_uuid(text) to anon, authenticated;

-- 2. Storage RLS hardening: prevent draft map leaks and invalid UUID cast errors
drop policy if exists campus_maps_read_authorized on storage.objects;
drop policy if exists campus_maps_admin_upload on storage.objects;
drop policy if exists campus_maps_admin_update on storage.objects;
drop policy if exists campus_maps_admin_delete on storage.objects;

create policy campus_maps_read_authorized
  on storage.objects for select to anon, authenticated
  using (
    bucket_id = 'campus-maps'
    and array_length(storage.foldername(name), 1) >= 2
    and public.try_parse_uuid((storage.foldername(name))[1]) is not null
    and public.try_parse_uuid((storage.foldername(name))[2]) is not null
    and (
      public.can_manage_campus(public.try_parse_uuid((storage.foldername(name))[2]))
      or (
        public.can_access_campus(public.try_parse_uuid((storage.foldername(name))[2]))
        and exists (
          select 1
          from public.campus_maps m
          where m.campus_id = public.try_parse_uuid((storage.foldername(name))[2])
            and m.institution_id = public.try_parse_uuid((storage.foldername(name))[1])
            and m.image_path = storage.objects.name
            and m.is_public
            and m.is_published
        )
      )
    )
  );

create policy campus_maps_admin_upload
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'campus-maps'
    and array_length(storage.foldername(name), 1) >= 2
    and public.try_parse_uuid((storage.foldername(name))[1]) is not null
    and public.try_parse_uuid((storage.foldername(name))[2]) is not null
    and public.can_manage_campus(public.try_parse_uuid((storage.foldername(name))[2]))
    and exists (
      select 1
      from public.campuses c
      where c.id = public.try_parse_uuid((storage.foldername(name))[2])
        and c.institution_id = public.try_parse_uuid((storage.foldername(name))[1])
    )
  );

create policy campus_maps_admin_update
  on storage.objects for update to authenticated
  using (
    bucket_id = 'campus-maps'
    and array_length(storage.foldername(name), 1) >= 2
    and public.try_parse_uuid((storage.foldername(name))[1]) is not null
    and public.try_parse_uuid((storage.foldername(name))[2]) is not null
    and public.can_manage_campus(public.try_parse_uuid((storage.foldername(name))[2]))
  )
  with check (
    bucket_id = 'campus-maps'
    and array_length(storage.foldername(name), 1) >= 2
    and public.try_parse_uuid((storage.foldername(name))[1]) is not null
    and public.try_parse_uuid((storage.foldername(name))[2]) is not null
    and public.can_manage_campus(public.try_parse_uuid((storage.foldername(name))[2]))
    and exists (
      select 1
      from public.campuses c
      where c.id = public.try_parse_uuid((storage.foldername(name))[2])
        and c.institution_id = public.try_parse_uuid((storage.foldername(name))[1])
    )
  );

create policy campus_maps_admin_delete
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'campus-maps'
    and array_length(storage.foldername(name), 1) >= 2
    and public.try_parse_uuid((storage.foldername(name))[1]) is not null
    and public.try_parse_uuid((storage.foldername(name))[2]) is not null
    and public.can_manage_campus(public.try_parse_uuid((storage.foldername(name))[2]))
  );

-- 3. Allow campus/institution admins to read profiles of pending and suspended members
drop policy if exists profiles_admin_read on public.profiles;
create policy profiles_admin_read on public.profiles
  for select to authenticated
  using (
    exists (
      select 1
      from public.institution_members own_membership
      join public.institution_members target_membership
        on target_membership.institution_id = own_membership.institution_id
      where own_membership.user_id = (select auth.uid())
        and own_membership.role = 'campus_admin'
        and own_membership.status = 'active'
        and (own_membership.campus_id is null or own_membership.campus_id = target_membership.campus_id)
        and target_membership.user_id = profiles.id
    )
  );

-- 4. Enforce building visibility for public rooms and facilities
drop policy if exists rooms_accessible_read on public.rooms;
create policy rooms_accessible_read on public.rooms
  for select to anon, authenticated
  using (
    public.can_access_campus(campus_id)
    and (
      public.can_manage_campus(campus_id)
      or (
        is_public
        and exists (
          select 1
          from public.buildings b
          where b.id = rooms.building_id
            and b.is_public
        )
      )
    )
  );

drop policy if exists facilities_accessible_read on public.facilities;
create policy facilities_accessible_read on public.facilities
  for select to anon, authenticated
  using (
    public.can_access_campus(campus_id)
    and (
      public.can_manage_campus(campus_id)
      or (
        is_public
        and (
          building_id is null
          or exists (
            select 1
            from public.buildings b
            where b.id = facilities.building_id
              and b.is_public
          )
        )
      )
    )
  );

-- 5. Fix QR code read policy: admins can read active and inactive QR codes;
--    public users only read active QR codes for publicly accessible targets
drop policy if exists qr_public_or_admin_read on public.qr_codes;
create policy qr_public_or_admin_read on public.qr_codes
  for select to anon, authenticated
  using (
    public.can_access_campus(campus_id)
    and (
      public.can_manage_campus(campus_id)
      or (
        is_active
        and (
          exists (
            select 1
            from public.buildings b
            where b.id = qr_codes.building_id
              and b.is_public
          )
          or exists (
            select 1
            from public.rooms r
            join public.buildings b on b.id = r.building_id
            where r.id = qr_codes.room_id
              and r.is_public
              and b.is_public
          )
          or exists (
            select 1
            from public.facilities f
            left join public.buildings b on b.id = f.building_id
            where f.id = qr_codes.facility_id
              and f.is_public
              and (f.building_id is null or b.is_public)
          )
        )
      )
    )
  );

-- 6. Relational integrity for rooms, facilities, route_nodes, and published maps
alter table public.rooms
  add constraint rooms_id_floor_building_tenant_unique
  unique (id, floor_id, building_id, campus_id, institution_id);

alter table public.facilities
  add constraint facilities_floor_building_tenant_fk
  foreign key (floor_id, building_id, campus_id, institution_id)
  references public.floors(id, building_id, campus_id, institution_id) on delete restrict;

alter table public.facilities
  add constraint facilities_room_floor_building_tenant_fk
  foreign key (room_id, floor_id, building_id, campus_id, institution_id)
  references public.rooms(id, floor_id, building_id, campus_id, institution_id) on delete restrict;

alter table public.route_nodes
  add constraint route_nodes_floor_requires_building_check
  check (floor_id is null or building_id is not null);

alter table public.route_nodes
  add constraint route_nodes_floor_building_tenant_fk
  foreign key (floor_id, building_id, campus_id, institution_id)
  references public.floors(id, building_id, campus_id, institution_id) on delete restrict;

create unique index campus_maps_one_published_outdoor_idx
  on public.campus_maps (campus_id)
  where is_published and floor_id is null;

create unique index campus_maps_one_published_floor_idx
  on public.campus_maps (campus_id, floor_id)
  where is_published and floor_id is not null;

-- 7. Synchronize floors.map_id when publishing a floor map and serialize concurrent publishes
create or replace function public.publish_campus_map(target_map_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  target_map public.campus_maps%rowtype;
begin
  select * into target_map
  from public.campus_maps
  where id = target_map_id
  for update;

  if not found then
    raise exception 'Campus map not found or unavailable';
  end if;
  if not public.can_manage_campus(target_map.campus_id) then
    raise exception 'Campus administrator access is required' using errcode = '42501';
  end if;
  if target_map.image_path is null then
    raise exception 'Upload a map image before publishing';
  end if;

  perform 1
  from public.campus_maps
  where campus_id = target_map.campus_id
    and floor_id is not distinct from target_map.floor_id
  for update;

  update public.campus_maps
  set is_published = false
  where campus_id = target_map.campus_id
    and floor_id is not distinct from target_map.floor_id
    and id <> target_map.id
    and is_published;

  update public.campus_maps
  set is_public = true, is_published = true
  where id = target_map.id;

  if target_map.floor_id is not null then
    update public.floors
    set map_id = target_map.id
    where id = target_map.floor_id
      and campus_id = target_map.campus_id;
  end if;
end;
$$;
