-- Enlaces que se le mandan al paciente para ver una receta o una orden de
-- laboratorio sin entrar al portal. Caducan y piden su fecha de nacimiento. Del
-- enlace solo se guarda el hash. intentos: fechas equivocadas seguidas.
-- Se puede ejecutar mas de una vez.
create table if not exists documentos_compartidos (
    id           uuid primary key default gen_random_uuid(),
    empresa_id   uuid not null references empresas(id) on delete cascade,
    paciente_id  uuid not null references pacientes(id) on delete cascade,
    receta_id    uuid references recetas(id) on delete cascade,
    orden_id     uuid references ordenes_laboratorio(id) on delete cascade,
    token_hash   text not null unique,
    creado_por   uuid references usuarios(id) on delete set null,
    expira_en    timestamptz not null,
    anulado_en   timestamptz,
    intentos     integer not null default 0,
    aperturas    integer not null default 0,
    abierto_en   timestamptz,
    created_at   timestamptz not null default now(),
    constraint chk_documento_compartido check (num_nonnulls(receta_id, orden_id) = 1)
);
create index if not exists idx_documentos_compartidos_paciente on documentos_compartidos (paciente_id, empresa_id);
create index if not exists idx_documentos_compartidos_receta on documentos_compartidos (receta_id);
create index if not exists idx_documentos_compartidos_orden on documentos_compartidos (orden_id);
