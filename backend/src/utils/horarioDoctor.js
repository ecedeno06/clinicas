const { pool } = require('../config/db');
const { registrarEventoCita } = require('./citaLog');

// Si el doctor atiende a esa hora en esa sucursal: la cita tiene que caber entera
// en uno de sus bloques. Sin ningun bloque, en ninguna clinica, no hay horario que
// respetar y puede recibir citas a cualquier hora.
async function atiendeEnHorario({ doctorId, sucursalId, fecha, horaInicio, horaFin }) {
  const { rows } = await pool.query(
    `select not exists (select 1 from doctor_horarios where doctor_id = $1 and activo)
         or exists (
           select 1 from doctor_horarios
           where doctor_id = $1 and activo and sucursal_id = $2
             and dia_semana = extract(dow from $3::date)
             and hora_inicio <= $4 and hora_fin >= $5
         ) as atiende`,
    [doctorId, sucursalId, fecha, horaInicio, horaFin]
  );
  return rows[0].atiende;
}

// Citas por venir de ese dia de la semana que no caben en ningun bloque activo.
// Una urgencia o una cita de campana no dependen del horario del doctor.
async function citasFueraDeHorario(client, { doctorId, empresaId, diaSemana }) {
  const { rows } = await client.query(
    `select c.id, c.estado, to_char(c.fecha, 'YYYY-MM-DD') as fecha,
            to_char(c.hora_inicio, 'HH24:MI') as hora_inicio, p.nombre as paciente_nombre
     from citas c
     join pacientes p on p.id = c.paciente_id
     left join sucursales s on s.id = c.sucursal_id
     where c.doctor_id = $1 and c.empresa_id = $2
       and c.estado in ('pendiente', 'confirmada')
       and c.es_urgencia is not true and c.campana_id is null
       and extract(dow from c.fecha) = $3
       and (c.fecha + c.hora_inicio) > (now() at time zone coalesce(s.zona_horaria, 'America/Panama'))
       and not exists (
         select 1 from doctor_horarios h
         where h.doctor_id = c.doctor_id and h.activo
           and h.dia_semana = $3
           and h.sucursal_id = coalesce(c.sucursal_id, h.sucursal_id)
           and h.hora_inicio <= c.hora_inicio and h.hora_fin >= c.hora_fin
       )
     order by c.fecha, c.hora_inicio
     for update of c`,
    [doctorId, empresaId, diaSemana]
  );
  return rows;
}

async function pasarAReagendar(client, citas, usuario) {
  for (const c of citas) {
    await client.query(`update citas set estado = 'reagendar' where id = $1`, [c.id]);
    await registrarEventoCita(
      client, c.id, usuario,
      'Marcada para reagendar: un cambio en el horario del doctor la dejo fuera',
      c.estado, 'reagendar'
    );
  }
}

module.exports = { atiendeEnHorario, citasFueraDeHorario, pasarAReagendar };
