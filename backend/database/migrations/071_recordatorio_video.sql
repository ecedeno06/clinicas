-- Hora de la cita de la que ya se le recordo al doctor que tiene videollamada:
-- un solo aviso por horario, y otro si la cita se reprograma.
-- Se puede ejecutar mas de una vez.
alter table enlaces_video add column if not exists recordado_para timestamp;
