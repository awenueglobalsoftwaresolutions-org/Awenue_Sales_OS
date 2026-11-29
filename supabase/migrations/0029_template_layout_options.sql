-- Phase 4 Polish: Extend approved invoice template layout options (header_layout, seal.placement = bottom_left)
-- Preserves all brand locks (colours, fonts, page size, margins, 4-column table structure) and existing config keys.

create or replace function public.validate_template_config(c jsonb) returns jsonb language plpgsql immutable as $$
declare
  sizes text[] := array['small', 'medium', 'large'];
  k text;
  sec text;
  allowed jsonb := '{"title":null,"tax_label":null,"header_layout":null,"logo":["visible","size"],"client":["show_contact"],"payment":["visible"],"terms":["visible"],"footer":["visible"],"signature":["visible","size"],"seal":["visible","size","placement"]}'::jsonb;
begin
  if jsonb_typeof(c) <> 'object' then raise exception 'The template settings must be an object.' using errcode = 'P0001'; end if;
  for k in select jsonb_object_keys(c) loop
    if not (allowed ? k) then raise exception 'Unknown template setting: %', k using errcode = 'P0001'; end if;
  end loop;
  if c ? 'title' and (jsonb_typeof(c->'title') <> 'string' or char_length(c->>'title') not between 1 and 30) then raise exception 'The title must be 1 to 30 characters.' using errcode = 'P0001'; end if;
  if c ? 'tax_label' and (c->>'tax_label') not in ('Tax ID', 'Registration No.', 'GSTIN', 'VAT No.') then raise exception 'Choose an approved tax label.' using errcode = 'P0001'; end if;
  if c ? 'header_layout' and (c->>'header_layout') not in ('split', 'reversed', 'centered') then raise exception 'Header layout must be split, reversed or centered.' using errcode = 'P0001'; end if;
  foreach sec in array array['logo', 'client', 'payment', 'terms', 'footer', 'signature', 'seal'] loop
    if c ? sec then
      if jsonb_typeof(c->sec) <> 'object' then raise exception 'Section % must be an object.', sec using errcode = 'P0001'; end if;
      for k in select jsonb_object_keys(c->sec) loop
        if not (allowed->sec) ? k then raise exception 'Unknown setting %.%', sec, k using errcode = 'P0001'; end if;
      end loop;
      if (c->sec) ? 'visible' and jsonb_typeof(c->sec->'visible') <> 'boolean' then raise exception '% visibility must be on or off.', sec using errcode = 'P0001'; end if;
      if (c->sec) ? 'size' and not ((c->sec->>'size') = any(sizes)) then raise exception 'Size for % must be small, medium or large.', sec using errcode = 'P0001'; end if;
      if (c->sec) ? 'show_contact' and jsonb_typeof(c->sec->'show_contact') <> 'boolean' then raise exception 'show_contact must be on or off.' using errcode = 'P0001'; end if;
      if (c->sec) ? 'placement' and (c->'seal'->>'placement') not in ('signature', 'beside', 'bottom_left') then raise exception 'Seal placement must be signature, beside or bottom_left.' using errcode = 'P0001'; end if;
    end if;
  end loop;
  return c;
end $$;
