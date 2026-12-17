const { pool } = require('../config/db');
const { ADMITE_VISITA, puntoValido, confirmarLugar, datosVisita, fichaDoctor } = require('../utils/visitaDomicilio');
const { registrarEventoCita } = require('../utils/citaLog');
const { notificarVisita } = require('../utils/notificaciones');
const { validarEnlace } = require('../utils/enlacePaciente');

// Desde el enlace que recibio, sin cuenta, el paciente confirma donde lo visitan y
// ve por donde viene el doctor. La pagina vuelve a preguntar cada pocos segundos.

const validar = validarEnlace({
  tabla: 'visitas_domicilio',
  admite: ADMITE_VISITA,
  noSirve: 'Este enlace ya no está disponible: la visita terminó, se canceló o el enlace cambió. Si lo necesitas, comunícate con tu clínica.',
});

// POST /api/visita-paciente/ver  { token, fecha_nacimiento }
async function ver(req, res, next) {
  try {
    const { rows: [d] } = await pool.query(
      `select c.fecha, c.hora_inicio, d.nombre as doctor_nombre, e.nombre as empresa_nombre
       from citas c
       join doctores d on d.id = c.doctor_id
       join empresas e on e.id = c.empresa_id
       where c.id = $1`,
      [req.cita.id]
    );
    res.json({ ...d, paciente_nombre: req.cita.paciente_nombre, visita: await datosVisita(req.cita.id) });
  } catch (err) { next(err); }
}

// POST /api/visita-paciente/doctor  { token, fecha_nacimiento }
async function doctor(req, res, next) {
  try { res.json(await fichaDoctor(req.cita.id)); } catch (err) { next(err); }
}

// POST /api/visita-paciente/lugar  { token, fecha_nacimiento, lat, lng, referencias }
async function lugar(req, res, next) {
  try {
    const punto = puntoValido(req.body.lat, req.body.lng);
    if (!punto) return res.status(400).json({ mensaje: 'Elige el lugar en el mapa.' });
    if (!(await confirmarLugar(req.cita.id, punto, req.body.referencias))) {
      return res.status(409).json({ mensaje: 'El doctor ya llegó: el lugar no se puede cambiar.' });
    }
    await registrarEventoCita(pool, req.cita.id, req.cita.paciente_nombre, 'El paciente confirmó el lugar de la visita');
    notificarVisita('visita_lugar', req.cita.id, {});
    await ver(req, res, next);
  } catch (err) { next(err); }
}

module.exports = { validar, ver, doctor, lugar };
