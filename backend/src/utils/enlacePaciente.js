const { pool } = require('../config/db');
const { MAX_INTENTOS, avisoIntentos } = require('./tokenEnlace');

// Enlaces que el paciente abre sin cuenta, solo con su fecha de nacimiento
// (videollamada, visita a domicilio). Nunca responde 401: no hay sesion que renovar.

const BLOQUEADO = 'Demasiados intentos. Pídele un enlace nuevo a tu clínica.';

// Middleware: deja la cita en req.cita si el enlace sirve y la fecha coincide.
// tabla: donde esta el token (cita_id, token, intentos, abierto_en). admite:
// condicion SQL (alias c = citas, s = sucursales) para que el enlace siga vivo.
const validarEnlace = ({ tabla, admite, noSirve }) => async (req, res, next) => {
  try {
    const { token, fecha_nacimiento } = req.body || {};
    if (typeof token !== 'string' || !token) return res.status(404).json({ mensaje: noSirve });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha_nacimiento))) return res.status(400).json({ mensaje: 'Escribe tu fecha de nacimiento' });

    // El intento se cuenta antes de comparar: muchos a la vez tampoco pasan del tope.
    const { rows: [c] } = await pool.query(
      `update ${tabla} t set intentos = least(t.intentos + 1, ${MAX_INTENTOS + 1})
       from citas c
       join sucursales s on s.id = c.sucursal_id
       join pacientes p on p.id = c.paciente_id
       where t.cita_id = c.id and t.token = $1 and ${admite}
       returning t.intentos, c.id, c.paciente_id, p.nombre as paciente_nombre,
                 coalesce(to_char(p.fecha_nacimiento, 'YYYY-MM-DD') = $2, false) as coincide`,
      [token, fecha_nacimiento]
    );
    if (!c) return res.status(404).json({ mensaje: noSirve });
    if (c.intentos > MAX_INTENTOS || (!c.coincide && c.intentos === MAX_INTENTOS)) return res.status(404).json({ mensaje: BLOQUEADO });
    if (!c.coincide) return res.status(400).json({ mensaje: avisoIntentos(c.intentos) });

    await pool.query(`update ${tabla} set intentos = 0, abierto_en = coalesce(abierto_en, now()) where cita_id = $1`, [c.id]);
    res.set('Cache-Control', 'no-store');
    req.cita = c;
    next();
  } catch (err) { next(err); }
};

module.exports = { validarEnlace };
