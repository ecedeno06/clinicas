-- Visita a domicilio: a donde va el doctor (copia, porque las direcciones del
-- paciente se reemplazan al guardar su ficha, y puede ser otro lugar) y el
-- seguimiento de su viaje. El paciente confirma el lugar y sigue el viaje desde un
-- enlace, con su fecha de nacimiento, igual que en enlaces_video.
-- De la ubicacion del doctor solo se guarda la ultima, y se borra al llegar.
-- Se puede ejecutar mas de una vez.
create table if not exists visitas_domicilio (
    cita_id          uuid primary key references citas(id) on delete cascade,
    direccion        text,
    latitud          double precision check (latitud between -90 and 90),
    longitud         double precision check (longitud between -180 and 180),
    -- El punto del personal es aproximado hasta que el paciente lo confirma.
    referencias      text,
    confirmada_en    timestamptz,
    token            text not null unique,
    intentos         integer not null default 0,
    abierto_en       timestamptz,
    salida_en        timestamptz,
    llegada_en       timestamptz,
    -- Ya se aviso que esta a punto de llegar.
    cerca_en         timestamptz,
    doctor_latitud   double precision check (doctor_latitud between -90 and 90),
    doctor_longitud  double precision check (doctor_longitud between -180 and 180),
    ubicacion_en     timestamptz,
    -- {km, minutos, aprox, trazo} desde donde estaba en ruta_en.
    ruta             jsonb,
    ruta_en          timestamptz,
    created_at       timestamptz not null default now()
);

-- Las visitas que ya estaban agendadas: el paciente podra decir a donde.
insert into visitas_domicilio (cita_id, token)
select id, left(replace(gen_random_uuid()::text, '-', ''), 20) from citas
where es_domicilio and estado in ('pendiente', 'confirmada', 'reagendar')
on conflict (cita_id) do nothing;
