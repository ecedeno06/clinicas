-- Catalogo global de aseguradoras (companias de seguro medico) --
-- compartido por todas las clinicas, mismo patron que el catalogo
-- global de antecedentes patologicos (migracion 004): no lleva
-- empresa_id, administrado por super admin.

create table if not exists aseguradoras (
    id                  uuid primary key default gen_random_uuid(),
    nombre              text not null,
    pais                text,
    provincia           text,
    distrito            text,
    corregimiento       text,
    pagina_web          text,
    telefono_asistencia text,
    activo              boolean not null default true,
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now()
);

create unique index if not exists uq_aseguradoras_nombre on aseguradoras (nombre);

drop trigger if exists trg_set_updated_at on aseguradoras;
create trigger trg_set_updated_at before update on aseguradoras for each row execute function set_updated_at();
