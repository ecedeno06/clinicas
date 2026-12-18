# Plan: mover una cita a otro doctor (vista Día)

Hoy, en la vista Día, una cita solo se puede arrastrar dentro de la columna de su doctor. El backend tampoco acepta cambiar `doctor_id` en `PUT /api/citas/:id`. La idea es poder soltarla en la columna de otro doctor, a una hora en que ese doctor tenga disponibilidad.

Estado: fases 1 y 2 hechas en local el 2026-12-18 (sin publicar). Fase 3 pendiente.

## Reglas

| Regla | Decisión propuesta |
|---|---|
| Quién puede | Recepción y administrador (`citas.editar` y rol distinto de doctor). Un doctor no puede pasarle sus citas a otro. |
| Qué citas | Solo las que se pueden mover hoy: pendientes o «Por reagendar», que no sean de campaña. |
| Bloqueo por historial | No se mueve si ya tiene historia clínica, receta o laboratorio. Esos registros son del doctor que atendió. |
| Hora destino | Dentro del horario del nuevo doctor, sin choque con sus citas ni con sus campañas, y sin que pase al pasado. Una urgencia salta el horario, igual que hoy. |
| Sucursal | Pasa a la del bloque del nuevo doctor a esa hora. Si es otra sucursal, la confirmación lo dice. |
| Especialidad | Si la cita tiene una especialidad que el nuevo doctor no tiene, la confirmación avisa (por ejemplo, «Odontología → Urología») y se borra la especialidad de la cita. |
| Domicilio | Se reinicia el viaje de la visita, porque ahora lo hace otro doctor. |
| A distancia | El enlace de video se queda igual; entra el nuevo doctor. |

## Fase 1: backend (`citas.controller.js`, `actualizar`)

1. Aceptar `doctor_id` en el body, solo si `req.usuario.rol !== 'doctor'`. Comprobar que el doctor pertenece a la clínica (`doctores_empresas`).
2. Usar el doctor efectivo (`doctor_id || cita.doctor_id`) en:
   - `hayChoqueDeHorario`;
   - `hayChoqueCampanaParaCita`;
   - `atiendeEnHorario` (`utils/horarioDoctor.js`).
3. Rechazar el cambio de doctor (409 con mensaje) si:
   - la cita no está pendiente ni «Por reagendar»;
   - es de campaña;
   - ya tiene historia, receta o laboratorio.
4. Especialidad: si el nuevo doctor no la tiene en `doctor_especialidades`, guardar `especialidad_id = null`.
5. Guardar `doctor_id` en el `update`, y en el `log` de la cita: «Reasignada de Dr. X a Dr. Y por <usuario>».
6. Avisos:
   - Al paciente, el mismo correo de nueva fecha, con el nombre del nuevo doctor.
   - En la campanita, un aviso `cita_reasignada` para los dos doctores.

No hace falta migración: se reutiliza el permiso `citas.editar`.

## Fase 2: vista Día (`calendario-dia.component`)

1. En `onColumnaDragOver`, permitir soltar también en la columna de otro doctor si la cita cabe en sus rangos libres. `rangosLibresPorDoctor()` y `redondearInicioDisponible` ya existen.
2. Mientras se arrastra:
   - las columnas donde cabe se resaltan;
   - las demás se atenúan;
   - aparece la píldora con la hora destino, como en la vista Semana.
3. Al soltar en otra columna, se emite `citaMovida` con `doctor_id` (y `sucursal_id` si cambia).
4. En `citas.component` aparece la confirmación «¿Pasar la cita de Juan Cedeno a otro doctor?», con:
   - Antes: Dra. Ana Lopez · 3:00 p.m.
   - Ahora: Dr. Edwin Cedeño · 2:30 p.m.
   - Los avisos de especialidad o sucursal, si aplican.
5. Después se reutilizan `moverCita` y `avisarNuevaFecha` (correo y WhatsApp), con el nombre del nuevo doctor en el mensaje.

## Fase 3: formulario de edición (opcional)

- En «Editar cita», recepción y administrador pueden cambiar el doctor. Las horas libres y el mini-calendario se recalculan con el horario del nuevo doctor.

## Pruebas

- Demo, como recepción:
  - mover a otro doctor con hueco libre: funciona y llega el correo;
  - soltar donde no hay horario o hay choque: no deja soltar;
  - especialidad distinta: aparece el aviso;
  - otra sucursal: aparece el aviso.
- Como doctor: no puede soltar en otra columna, y la API responde 403 si se intenta a mano.
- Regresiones: mover dentro de la misma columna, la vista Semana y el reagendar con cambio de sucursal.
