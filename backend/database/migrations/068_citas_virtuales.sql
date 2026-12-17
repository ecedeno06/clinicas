-- Citas a distancia: el doctor y el paciente se ven por video (Agora). El resto
-- de la cita (horario, consulta, recetas) funciona igual que una presencial.
-- Se puede ejecutar mas de una vez.
alter table citas add column if not exists es_virtual boolean not null default false;
alter table citas drop constraint if exists chk_cita_virtual_o_domicilio;
alter table citas add constraint chk_cita_virtual_o_domicilio check (not (es_virtual and es_domicilio));
