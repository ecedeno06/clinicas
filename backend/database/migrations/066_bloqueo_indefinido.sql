-- espera_minutos = 0: la cuenta queda bloqueada hasta que alguien la
-- desbloquee o la persona restablezca su contrasena. Las filas de
-- intentos_login bloqueadas asi tienen vence = 'infinity'.
alter table parametros_login drop constraint if exists parametros_login_espera_minutos_check;
alter table parametros_login add constraint parametros_login_espera_minutos_check check (espera_minutos between 0 and 1440);
