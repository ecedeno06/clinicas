-- Modelo de ventas de polizas de seguro: una poliza la vende una AGENCIA
-- (colectivo de promotores) o un PROMOTOR DIRECTO (sin agencia), nunca
-- ambos a la vez. La comision se pacta por ramo + aseguradora:
--   - si vende una agencia: el % lo pacta la empresa (corredor) con la
--     agencia (comisiones_agencia), y la agencia decide cuanto de ese %
--     reparte a cada promotor propio (comisiones_promotor_agencia).
--   - si vende un promotor directo (agencia_id null): el % lo pacta la
--     empresa (corredor) directamente con el promotor (comisiones_promotor_directo).

-- Catalogo global de ramos de seguro (vida, salud, auto, etc.)
create table if not exists ramos_seguro (
    id          uuid primary key default gen_random_uuid(),
    nombre      text not null,
    activo      boolean not null default true,
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);

create unique index if not exists uq_ramos_seguro_nombre on ramos_seguro (nombre);

-- Agencias de seguros: colectivos de promotores-vendedores que venden en
-- nombre de la empresa (corredor).
create table if not exists agencias_seguros (
    id          uuid primary key default gen_random_uuid(),
    nombre      text not null,
    telefono    text,
    correo      text,
    activo      boolean not null default true,
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);

-- Promotores-vendedores. agencia_id null = promotor directo (negocia su
-- comision el mismo con la empresa); agencia_id no nulo = pertenece a esa
-- agencia (la agencia le reparte comision).
create table if not exists promotores_vendedores (
    id          uuid primary key default gen_random_uuid(),
    agencia_id  uuid references agencias_seguros(id) on delete set null,
    nombre      text not null,
    cedula      text,
    telefono    text,
    correo      text,
    activo      boolean not null default true,
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);

create index if not exists idx_promotores_vendedores_agencia on promotores_vendedores(agencia_id);

-- Comision pactada entre la empresa (corredor) y la agencia: % que la
-- agencia gana sobre la prima, segun ramo y aseguradora.
create table if not exists comisiones_agencia (
    id             uuid primary key default gen_random_uuid(),
    agencia_id     uuid not null references agencias_seguros(id) on delete cascade,
    aseguradora_id uuid not null references aseguradoras(id) on delete cascade,
    ramo_id        uuid not null references ramos_seguro(id) on delete cascade,
    porcentaje     numeric(5,2) not null check (porcentaje >= 0 and porcentaje <= 100),
    activo         boolean not null default true,
    created_at     timestamptz not null default now(),
    updated_at     timestamptz not null default now()
);

create unique index if not exists uq_comisiones_agencia on comisiones_agencia(agencia_id, aseguradora_id, ramo_id);

-- Comision pactada entre la empresa (corredor) y un promotor DIRECTO (sin
-- agencia), segun ramo y aseguradora.
create table if not exists comisiones_promotor_directo (
    id             uuid primary key default gen_random_uuid(),
    promotor_id    uuid not null references promotores_vendedores(id) on delete cascade,
    aseguradora_id uuid not null references aseguradoras(id) on delete cascade,
    ramo_id        uuid not null references ramos_seguro(id) on delete cascade,
    porcentaje     numeric(5,2) not null check (porcentaje >= 0 and porcentaje <= 100),
    activo         boolean not null default true,
    created_at     timestamptz not null default now(),
    updated_at     timestamptz not null default now()
);

create unique index if not exists uq_comisiones_promotor_directo on comisiones_promotor_directo(promotor_id, aseguradora_id, ramo_id);

-- Reparto que define la agencia: de su comision pactada (comisiones_agencia),
-- cuanto porcentaje le corresponde a cada promotor propio. ramo_id null =
-- reparto por defecto del promotor (aplica a cualquier ramo que no tenga
-- una fila especifica).
create table if not exists comisiones_promotor_agencia (
    id           uuid primary key default gen_random_uuid(),
    promotor_id  uuid not null references promotores_vendedores(id) on delete cascade,
    ramo_id      uuid references ramos_seguro(id) on delete cascade,
    porcentaje   numeric(5,2) not null check (porcentaje >= 0 and porcentaje <= 100),
    activo       boolean not null default true,
    created_at   timestamptz not null default now(),
    updated_at   timestamptz not null default now()
);

create index if not exists idx_comisiones_promotor_agencia_promotor on comisiones_promotor_agencia(promotor_id);
create unique index if not exists uq_comisiones_promotor_agencia_ramo on comisiones_promotor_agencia(promotor_id, ramo_id) where ramo_id is not null;
create unique index if not exists uq_comisiones_promotor_agencia_default on comisiones_promotor_agencia(promotor_id) where ramo_id is null;

drop trigger if exists trg_set_updated_at on ramos_seguro;
create trigger trg_set_updated_at before update on ramos_seguro for each row execute function set_updated_at();

drop trigger if exists trg_set_updated_at on agencias_seguros;
create trigger trg_set_updated_at before update on agencias_seguros for each row execute function set_updated_at();

drop trigger if exists trg_set_updated_at on promotores_vendedores;
create trigger trg_set_updated_at before update on promotores_vendedores for each row execute function set_updated_at();

drop trigger if exists trg_set_updated_at on comisiones_agencia;
create trigger trg_set_updated_at before update on comisiones_agencia for each row execute function set_updated_at();

drop trigger if exists trg_set_updated_at on comisiones_promotor_directo;
create trigger trg_set_updated_at before update on comisiones_promotor_directo for each row execute function set_updated_at();

drop trigger if exists trg_set_updated_at on comisiones_promotor_agencia;
create trigger trg_set_updated_at before update on comisiones_promotor_agencia for each row execute function set_updated_at();
