-- Billing Phase 4: invoice template versions. Brand elements (colours, fonts, page, margins, table and totals layout) are locked in code.
-- Administrators control only the approved options in the configuration below. Each issued invoice keeps the version and assets it was made with.

-- ============ 1. seal image alongside logo and signature
alter table public.invoice_settings add column if not exists seal_url text check (char_length(seal_url) <= 500);

-- ============ 2. versions (append-only once created except for status and draft edits through the functions below)
create table public.invoice_template_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  version_no int not null check (version_no > 0),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  status text not null default 'draft' check (status in ('draft', 'active', 'archived')),
  config jsonb not null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  activated_by uuid references public.profiles(id) on delete set null,
  activated_at timestamptz,
  unique (workspace_id, version_no)
);
create unique index invoice_template_one_active on public.invoice_template_versions (workspace_id) where status = 'active';
alter table public.invoice_template_versions enable row level security;
create policy template_versions_select on public.invoice_template_versions for select to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (select public.can_do('invoices', 'view')));
create trigger audit_row_change after insert or update or delete on public.invoice_template_versions for each row execute function public.audit_row_change('invoices');

-- Allowed options. Anything else is refused, so a template can't change the brand layout.
create or replace function public.validate_template_config(c jsonb) returns jsonb language plpgsql immutable as $$
declare sizes text[] := array['small', 'medium', 'large']; k text; sec text;
  allowed jsonb := '{"title":null,"tax_label":null,"logo":["visible","size"],"client":["show_contact"],"payment":["visible"],"terms":["visible"],"footer":["visible"],"signature":["visible","size"],"seal":["visible","size","placement"]}'::jsonb;
begin
  if jsonb_typeof(c) <> 'object' then raise exception 'The template settings must be an object.' using errcode = 'P0001'; end if;
  for k in select jsonb_object_keys(c) loop
    if not (allowed ? k) then raise exception 'Unknown template setting: %', k using errcode = 'P0001'; end if;
  end loop;
  if c ? 'title' and (jsonb_typeof(c->'title') <> 'string' or char_length(c->>'title') not between 1 and 30) then raise exception 'The title must be 1 to 30 characters.' using errcode = 'P0001'; end if;
  if c ? 'tax_label' and (c->>'tax_label') not in ('Tax ID', 'Registration No.', 'GSTIN', 'VAT No.') then raise exception 'Choose an approved tax label.' using errcode = 'P0001'; end if;
  foreach sec in array array['logo', 'client', 'payment', 'terms', 'footer', 'signature', 'seal'] loop
    if c ? sec then
      if jsonb_typeof(c->sec) <> 'object' then raise exception 'Section % must be an object.', sec using errcode = 'P0001'; end if;
      for k in select jsonb_object_keys(c->sec) loop
        if not (allowed->sec) ? k then raise exception 'Unknown setting %.%', sec, k using errcode = 'P0001'; end if;
      end loop;
      if (c->sec) ? 'visible' and jsonb_typeof(c->sec->'visible') <> 'boolean' then raise exception '% visibility must be on or off.', sec using errcode = 'P0001'; end if;
      if (c->sec) ? 'size' and not ((c->sec->>'size') = any(sizes)) then raise exception 'Size for % must be small, medium or large.', sec using errcode = 'P0001'; end if;
      if (c->sec) ? 'show_contact' and jsonb_typeof(c->sec->'show_contact') <> 'boolean' then raise exception 'show_contact must be on or off.' using errcode = 'P0001'; end if;
      if (c->sec) ? 'placement' and (c->'seal'->>'placement') not in ('signature', 'beside') then raise exception 'Seal placement must be signature or beside.' using errcode = 'P0001'; end if;
    end if;
  end loop;
  return c;
end $$;

-- Seed: version 1 reproduces the current design exactly.
create or replace function public.default_template_config() returns jsonb language sql immutable as $$
  select '{"title":"INVOICE","tax_label":"Tax ID","logo":{"visible":true,"size":"medium"},"client":{"show_contact":true},
           "payment":{"visible":true},"terms":{"visible":true},"footer":{"visible":true},
           "signature":{"visible":true,"size":"medium"},"seal":{"visible":true,"size":"medium","placement":"signature"}}'::jsonb
$$;
create or replace function public.seed_template_defaults(p_ws uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from invoice_template_versions where workspace_id = p_ws) then return; end if;
  insert into invoice_template_versions (workspace_id, version_no, name, status, config, activated_at)
  values (p_ws, 1, 'Awenue standard', 'active', public.default_template_config(), now());
end $$;
revoke all on function public.seed_template_defaults(uuid) from public, anon, authenticated;
select public.seed_template_defaults(id) from public.workspaces;
create or replace function public.workspaces_seed_templates() returns trigger language plpgsql security definer set search_path = public as $$
begin perform public.seed_template_defaults(new.id); return null; end $$;
create trigger workspaces_seed_templates after insert on public.workspaces for each row execute function public.workspaces_seed_templates();

-- ============ 3. functions that change templates (administrators only: settings.manage)
create or replace function public.save_template_draft(p_name text, p_config jsonb, p_id uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_ws uuid := public.current_workspace_id(); v_id uuid; n int; v_status text;
begin
  if not public.can_do('settings', 'manage') then raise exception 'Only administrators can change invoice templates.' using errcode = 'P0001'; end if;
  perform public.validate_template_config(p_config);
  if p_id is null then
    insert into invoice_template_versions (workspace_id, version_no, name, config, created_by)
    values (v_ws, coalesce((select max(version_no) from invoice_template_versions where workspace_id = v_ws), 0) + 1, btrim(p_name), p_config, auth.uid())
    returning id into v_id;
  else
    select status into v_status from invoice_template_versions where id = p_id and workspace_id = v_ws;
    if v_status is null then raise exception 'That template version doesn''t exist.' using errcode = 'P0001'; end if;
    if v_status <> 'draft' then raise exception 'Only a draft can be edited. Make a new draft from this version instead.' using errcode = 'P0001'; end if;
    update invoice_template_versions set name = btrim(p_name), config = p_config where id = p_id;
    v_id := p_id;
  end if;
  return v_id;
end $$;
grant execute on function public.save_template_draft(text, jsonb, uuid) to authenticated;

-- Activating a version archives the current one. Rolling back is activating an earlier archived version.
create or replace function public.activate_template_version(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare v_ws uuid := public.current_workspace_id(); v_status text;
begin
  if not public.can_do('settings', 'manage') then raise exception 'Only administrators can change invoice templates.' using errcode = 'P0001'; end if;
  select status into v_status from invoice_template_versions where id = p_id and workspace_id = v_ws;
  if v_status is null then raise exception 'That template version doesn''t exist.' using errcode = 'P0001'; end if;
  if v_status = 'active' then return; end if;
  update invoice_template_versions set status = 'archived' where workspace_id = v_ws and status = 'active';
  update invoice_template_versions set status = 'active', activated_by = auth.uid(), activated_at = now() where id = p_id;
end $$;
grant execute on function public.activate_template_version(uuid) to authenticated;

create or replace function public.get_active_template() returns jsonb language sql stable security invoker set search_path = public as $$
  select jsonb_build_object('version_id', id, 'version_no', version_no, 'name', name, 'config', config)
    from invoice_template_versions where workspace_id = public.current_workspace_id() and status = 'active'
$$;
grant execute on function public.get_active_template() to authenticated;

-- ============ 4. issued invoices keep the template and the assets they were issued with
alter table public.invoices add column if not exists template_version_id uuid references public.invoice_template_versions(id) on delete set null,
  add column if not exists template_snapshot jsonb;

create or replace function public.invoices_template_snapshot() returns trigger language plpgsql security definer set search_path = public as $$
declare v record; s record;
begin
  if old.status = 'draft' and new.status is distinct from 'draft' and new.template_snapshot is null then
    select * into v from invoice_template_versions where workspace_id = new.workspace_id and status = 'active';
    select logo_url, signature_url, seal_url, company_name into s from invoice_settings where workspace_id = new.workspace_id;
    new.template_version_id := v.id;
    new.template_snapshot := jsonb_build_object('version_no', v.version_no, 'config', coalesce(v.config, public.default_template_config()),
                                               'logo_url', s.logo_url, 'signature_url', s.signature_url, 'seal_url', s.seal_url, 'company_name', s.company_name,
                                               'taken_at', now());
  end if;
  return new;
end $$;
create trigger invoices_template_snapshot before update of status on public.invoices for each row execute function public.invoices_template_snapshot();
