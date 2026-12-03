-- FARO · esquema para Supabase
-- No está entero ya que hubo mejoras, pero este es el "original"
-- Pegar entero en: SQL Editor > New query > Run

-- ============ TABLAS ============

-- Una fila por unidad con su "orden" de navegación actual.
-- Los clientes calculan la posición con (ahora_servidor - t0) / duracion_ms.
create table if not exists public.ordenes (
  unit_id      text primary key,                 -- id estable de la unidad (campo "id" en unidades.js)
  estado       text not null default 'origen',   -- origen | navegando | parada | llegada
  from_lat     double precision,
  from_lon     double precision,
  to_lat       double precision,
  to_lon       double precision,
  t0_ms        bigint,                           -- inicio del tramo (ms epoch, hora de servidor)
  duracion_ms  bigint,
  velocidad    double precision not null default 1,
  sar_id       uuid,                             -- anotación (área SAR) asignada, si la hay
  updated_at   timestamptz not null default now()
);

-- Dibujos y textos del mapa (polígonos, círculos, rectángulos, líneas, marcadores, textos).
create table if not exists public.anotaciones (
  id           uuid primary key default gen_random_uuid(),
  tipo         text not null,                    -- polygon | rectangle | circle | polyline | marker | text
  geojson      jsonb not null,                   -- geometría (layer.toGeoJSON())
  radius       double precision,                 -- solo círculos (en metros)
  texto        text,                             -- solo textos y marcadores con etiqueta
  unidad_id    text,                             -- unidad asignada a un área SAR, si la hay
  borrada      boolean not null default false,   -- borrado lógico
  updated_at   timestamptz not null default now()
);

create index if not exists idx_anotaciones_updated on public.anotaciones (updated_at);

-- ============ updated_at AUTOMÁTICO ============

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists trg_ordenes_updated on public.ordenes;
create trigger trg_ordenes_updated before update on public.ordenes
  for each row execute function public.set_updated_at();

drop trigger if exists trg_anotaciones_updated on public.anotaciones;
create trigger trg_anotaciones_updated before update on public.anotaciones
  for each row execute function public.set_updated_at();

-- ============ SEGURIDAD (RLS) ============
-- Sin login: la clave pública puede leer, crear y actualizar. NO puede borrar filas.

alter table public.ordenes     enable row level security;
alter table public.anotaciones enable row level security;

drop policy if exists "ordenes_select" on public.ordenes;
drop policy if exists "ordenes_insert" on public.ordenes;
drop policy if exists "ordenes_update" on public.ordenes;
create policy "ordenes_select" on public.ordenes for select to anon using (true);
create policy "ordenes_insert" on public.ordenes for insert to anon with check (true);
create policy "ordenes_update" on public.ordenes for update to anon using (true) with check (true);

drop policy if exists "anot_select" on public.anotaciones;
drop policy if exists "anot_insert" on public.anotaciones;
drop policy if exists "anot_update" on public.anotaciones;
create policy "anot_select" on public.anotaciones for select to anon using (true);
create policy "anot_insert" on public.anotaciones for insert to anon with check (true);
create policy "anot_update" on public.anotaciones for update to anon using (true) with check (true);

-- ============ REALTIME ============

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and tablename = 'ordenes') then
    alter publication supabase_realtime add table public.ordenes;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and tablename = 'anotaciones') then
    alter publication supabase_realtime add table public.anotaciones;
  end if;
end $$;
