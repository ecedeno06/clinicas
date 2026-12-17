-- Solicitudes de cita a distancia de personas que todavia no son pacientes: las
-- llenan en la pagina publica de la clinica (/c/<codigo>), confirman su correo y
-- recepcion las acepta o rechaza. Hasta aceptarla no hay ficha ni cita.
-- Se puede ejecutar mas de una vez: no repone los permisos si se quitaron.

-- Modulo nuevo 'solicitudes' de utils/permisos.js. Solo la primera vez.
do $$
begin
    if to_regclass('solicitudes_cita') is null then
        insert into rol_permisos (rol, modulo, accion)
        select r, 'solicitudes', a from unnest(array['admin', 'recepcionista']) r, unnest(array['ver', 'editar']) a
        on conflict do nothing;
    end if;
end $$;

-- La pagina de cada clinica. Sin fila, o inactiva, no existe para el publico.
create table if not exists paginas_solicitud (
    empresa_id  uuid primary key references empresas(id) on delete cascade,
    codigo      text not null unique,
    activa      boolean not null default false,
    created_at  timestamptz not null default now()
);

create table if not exists solicitudes_cita (
    id                  uuid primary key default gen_random_uuid(),
    empresa_id          uuid not null references empresas(id) on delete cascade,
    nombre              text not null,
    identificacion      text not null,
    fecha_nacimiento    date not null,
    -- Quien la pide, si es para un menor de edad.
    responsable         text,
    telefono            text not null,
    acepta_whatsapp     boolean not null default false,
    email               text not null,
    especialidad_id     uuid references especialidades(id) on delete set null,
    motivo              text not null,
    fecha_preferida     date not null,
    jornada             text not null check (jornada in ('manana', 'tarde', 'cualquiera')),
    -- Codigo que se le manda al correo: solo su huella.
    codigo_hash         text,
    codigo_vence        timestamptz,
    codigo_enviado_en   timestamptz,
    envios              integer not null default 1,
    intentos            integer not null default 0,
    verificada_en       timestamptz,
    estado              text not null default 'sin_verificar' check (estado in ('sin_verificar', 'pendiente', 'aceptada', 'rechazada')),
    paciente_id         uuid references pacientes(id) on delete set null,
    cita_id             uuid references citas(id) on delete set null,
    motivo_rechazo      text,
    atendida_por        uuid references usuarios(id) on delete set null,
    atendida_en         timestamptz,
    -- Prueba de que acepto la politica de privacidad.
    privacidad_version  text not null,
    ip                  text,
    navegador           text,
    created_at          timestamptz not null default now()
);
create index if not exists idx_solicitudes_cita_empresa on solicitudes_cita (empresa_id, estado, created_at desc);
create index if not exists idx_solicitudes_cita_email on solicitudes_cita (email, created_at desc);
