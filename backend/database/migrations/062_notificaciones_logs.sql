-- Notificaciones dentro de la app (campanita + avisos fijos) y bitacora de
-- logs del sistema con retencion configurable. Logica portada del proyecto
-- ise. Ver src/utils/notificaciones.js, src/utils/logs.js.

-- Una fila por destinatario. Se crean como efecto de otra accion (cita,
-- laboratorio, campana, consentimiento): si fallan, la accion NO se revierte.
create table if not exists notificaciones (
    id               uuid primary key default gen_random_uuid(),
    usuario_id       uuid not null references usuarios(id) on delete cascade,
    empresa_id       uuid not null references empresas(id) on delete cascade,
    -- La misma cuenta puede ser staff y paciente a la vez (migracion 049):
    -- cada sesion ve solo las de su lado.
    audiencia        text not null default 'staff' check (audiencia in ('staff', 'paciente')),
    tipo             text not null,
    titulo           text not null,
    mensaje          text,
    -- Ruta interna del frontend a abrir al hacer clic (null: solo informa).
    enlace           text,
    cita_id          uuid references citas(id) on delete cascade,
    actor_id         uuid references usuarios(id) on delete set null,
    leida_en         timestamptz,
    -- La X del aviso fijo: lo oculta, pero sigue sin leer en la campanita.
    aviso_cerrado_en timestamptz,
    created_at       timestamptz not null default now()
);

create index if not exists idx_notificaciones_usuario on notificaciones (usuario_id, audiencia, created_at desc);
create index if not exists idx_notificaciones_no_leidas on notificaciones (usuario_id) where leida_en is null;
create index if not exists idx_notificaciones_cita on notificaciones (cita_id) where cita_id is not null;

-- Errores del servidor, operaciones rechazadas y acciones exitosas. NUNCA
-- guarda datos clinicos ni personales del body (ver sanitizarBody).
create table if not exists logs_sistema (
    id           uuid primary key default gen_random_uuid(),
    nivel        text not null default 'error' check (nivel in ('error', 'advertencia', 'exito')),
    mensaje      text not null,
    stack        text,
    codigo       text,
    metodo_http  text,
    ruta         text,
    status_http  int,
    empresa_id   uuid references empresas(id) on delete set null,
    usuario_id   uuid references usuarios(id) on delete set null,
    ip           text,
    body         jsonb,
    created_at   timestamptz not null default now()
);

create index if not exists idx_logs_sistema_fecha on logs_sistema (created_at desc);

-- Fila unica: cuantos dias se guardan los logs y que niveles se registran.
create table if not exists parametros_logs (
    id              int primary key default 1 check (id = 1),
    dias_retencion  int not null default 90 check (dias_retencion between 7 and 730),
    niveles         text[] not null default array['error', 'advertencia', 'exito']
                    check (cardinality(niveles) > 0 and niveles <@ array['error', 'advertencia', 'exito']),
    updated_at      timestamptz not null default now()
);

insert into parametros_logs (id) values (1) on conflict (id) do nothing;

drop trigger if exists trg_set_updated_at on parametros_logs;
create trigger trg_set_updated_at before update on parametros_logs for each row execute function set_updated_at();
