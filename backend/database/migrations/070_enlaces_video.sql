-- Enlace con el que el paciente entra a la videollamada de su cita sin cuenta en
-- el portal: solo le pide su fecha de nacimiento. Deja de servir cuando la cita
-- ya no admite video (finalizada, cancelada o pasada). No guarda nada medico, y
-- el token queda legible para poder reenviar siempre el mismo enlace.
-- intentos: fechas equivocadas seguidas.
-- Se puede ejecutar mas de una vez.
create table if not exists enlaces_video (
    cita_id     uuid primary key references citas(id) on delete cascade,
    token       text not null unique,
    intentos    integer not null default 0,
    abierto_en  timestamptz,
    created_at  timestamptz not null default now()
);

-- Las citas a distancia que ya estaban agendadas.
insert into enlaces_video (cita_id, token)
select id, left(replace(gen_random_uuid()::text, '-', ''), 20) from citas
where es_virtual and estado in ('pendiente', 'confirmada', 'reagendar')
on conflict (cita_id) do nothing;
