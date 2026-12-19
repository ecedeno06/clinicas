-- Tarifas de consulta: cada doctor tiene en cada clinica su precio presencial,
-- por video y a domicilio (null = sin definir). La cita guarda la tarifa que se
-- le confirmo al paciente, para que no cambie si despues sube la del doctor.
-- Se puede ejecutar mas de una vez.

alter table doctores_empresas add column if not exists precio_presencial numeric(10,2);
alter table doctores_empresas add column if not exists precio_virtual numeric(10,2);
alter table doctores_empresas add column if not exists precio_domicilio numeric(10,2);

alter table citas add column if not exists precio numeric(10,2);

do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'chk_doctores_empresas_precios') then
        alter table doctores_empresas add constraint chk_doctores_empresas_precios
            check (coalesce(precio_presencial, 0) >= 0 and coalesce(precio_virtual, 0) >= 0 and coalesce(precio_domicilio, 0) >= 0);
    end if;
    if not exists (select 1 from pg_constraint where conname = 'chk_citas_precio') then
        alter table citas add constraint chk_citas_precio check (coalesce(precio, 0) >= 0);
    end if;
end $$;

-- La solicitud publica puede ser por video o a domicilio; a domicilio lleva
-- la direccion o zona que escribio la persona.
alter table solicitudes_cita add column if not exists modalidad text not null default 'virtual';
alter table solicitudes_cita add column if not exists direccion text;
do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'chk_solicitudes_cita_modalidad') then
        alter table solicitudes_cita add constraint chk_solicitudes_cita_modalidad check (modalidad in ('virtual', 'domicilio'));
    end if;
end $$;
