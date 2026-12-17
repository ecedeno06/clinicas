const { pool } = require('../config/db');
const { registrarEventoCita } = require('../utils/citaLog');
const { nuevoToken } = require('../utils/tokenEnlace');
const { notificarVisita } = require('../utils/notificaciones');
const {
  ANTES_HORAS, puntoValido, datosVisita, fichaDoctor, marcarSalida, marcarLlegada, reiniciarViaje, guardarUbicacion,
} = require('../utils/visitaDomicilio');

const SIN_VISITA = 'Esta cita no es a domicilio.';

// Middleware de /api/citas/:citaId/visita. La direccion del paciente no la ve
// otro doctor; salir, llegar y compartir la ubicacion, solo el de la cita.
const citaConVisita = (soloSuDoctor) => async (req, res, next) => {
  try {
    const { rows: [c] } = await pool.query(
      `select d.usuario_id as doctor_usuario_id
       from citas c join doctores d on d.id = c.doctor_id
       where c.id = $1 and c.empresa_id = $2`,
      [req.params.citaId, req.empresaId]
    );
    if (!c) return res.status(404).json({ mensaje: 'Cita no encontrada' });
    if ((soloSuDoctor || req.usuario.rol === 'doctor') && c.doctor_usuario_id !== req.usuario.id) {
      return res.status(403).json({ mensaje: 'Solo el doctor de la cita puede hacer esto.' });
    }
    next();
  } catch (err) { next(err); }
};

async function responder(req, res) {
  const v = await datosVisita(req.params.citaId);
  if (!v) return res.status(404).json({ mensaje: SIN_VISITA });
  res.set('Cache-Control', 'no-store');
  res.json(v);
}

// GET /api/citas/:citaId/visita
async function ver(req, res, next) {
  try { await responder(req, res); } catch (err) { next(err); }
}

// GET /api/citas/:citaId/visita/doctor
async function doctor(req, res, next) {
  try {
    const d = await fichaDoctor(req.params.citaId);
    if (!d) return res.status(404).json({ mensaje: SIN_VISITA });
    res.json(d);
  } catch (err) { next(err); }
}

// POST /api/citas/:citaId/visita/salir
async function salir(req, res, next) {
  try {
    const { citaId } = req.params;
    if (!(await marcarSalida(citaId))) {
      const v = await datosVisita(citaId);
      if (!v) return res.status(404).json({ mensaje: SIN_VISITA });
      if (v.vigente && v.fase === 'en_camino') return res.json(v); // doble clic, o desde otro telefono
      return res.status(409).json({
        mensaje: !v.vigente || v.fase === 'llego' ? 'Esta visita ya no está activa.'
          : !v.destino ? 'Falta el lugar de la visita.'
          : `Podrás salir desde ${ANTES_HORAS} horas antes de la cita.`,
      });
    }
    await registrarEventoCita(pool, citaId, req.usuario.nombre, 'El doctor va en camino');
    notificarVisita('visita_en_camino', citaId, req.usuario);
    await responder(req, res);
  } catch (err) { next(err); }
}

// DELETE /api/citas/:citaId/visita/salir  -- marco la salida por error
async function cancelarSalida(req, res, next) {
  try {
    const v = await datosVisita(req.params.citaId);
    if (v?.fase !== 'en_camino') return res.status(409).json({ mensaje: 'El viaje ya no está en curso.' });
    await reiniciarViaje(req.params.citaId);
    await registrarEventoCita(pool, req.params.citaId, req.usuario.nombre, 'El doctor canceló la salida');
    await responder(req, res);
  } catch (err) { next(err); }
}

// POST /api/citas/:citaId/visita/llegar
async function llegar(req, res, next) {
  try {
    if (!(await marcarLlegada(req.params.citaId))) return res.status(409).json({ mensaje: 'El viaje ya no está en curso.' });
    await registrarEventoCita(pool, req.params.citaId, req.usuario.nombre, 'El doctor llegó al lugar de la visita');
    await responder(req, res);
  } catch (err) { next(err); }
}

// POST /api/citas/:citaId/visita/ubicacion  { lat, lng }
async function ubicacion(req, res, next) {
  try {
    const punto = puntoValido(req.body?.lat, req.body?.lng);
    if (!punto) return res.status(400).json({ mensaje: 'Ubicación no válida' });
    const { activa, llegando } = await guardarUbicacion(req.params.citaId, punto);
    if (llegando) notificarVisita('visita_llegando', req.params.citaId, req.usuario);
    res.json({ activa });
  } catch (err) { next(err); }
}

// POST /api/citas/:citaId/visita/enlace
// Enlace nuevo para el paciente; el anterior deja de servir.
async function renovarEnlace(req, res, next) {
  try {
    const { rowCount } = await pool.query(
      'update visitas_domicilio set token = $2, intentos = 0, abierto_en = null where cita_id = $1', [req.params.citaId, nuevoToken()]
    );
    if (!rowCount) return res.status(404).json({ mensaje: SIN_VISITA });
    res.status(204).send();
  } catch (err) { next(err); }
}

module.exports = { citaConVisita, ver, doctor, salir, cancelarSalida, llegar, ubicacion, renovarEnlace };
