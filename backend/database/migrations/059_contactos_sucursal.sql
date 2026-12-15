-- Contactos de una sucursal (ej. encargado de sede, contacto administrativo,
-- recepcion alterna) -- no son usuarios del sistema ni tienen acceso al
-- login, son solo informacion de contacto asociada a la sucursal.

create table if not exists contactos_sucursal (
    id               uuid primary key default gen_random_uuid(),
    sucursal_id      uuid not null references sucursales(id) on delete cascade,
    nombre           text not null,
    cargo            text,
    correo           text,
    telefono         text,
    -- mismo patron que sucursales.acepta_whatsapp (migracion 053) y
    -- pacientes.acepta_whatsapp.
    acepta_whatsapp  boolean not null default false,
    activo           boolean not null default true,
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now()
);

create index if not exists idx_contactos_sucursal_sucursal on contactos_sucursal(sucursal_id);

drop trigger if exists trg_set_updated_at on contactos_sucursal;
create trigger trg_set_updated_at before update on contactos_sucursal for each row execute function set_updated_at();
