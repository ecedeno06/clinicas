const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { pool } = require('../config/db');
const { tienePermiso, permisosDeSesion } = require('../utils/permisos');
const { sesionVigente } = require('../utils/accesoSesion');

// Rutas que siguen accesibles aunque el token traiga debe_cambiar_password
// -- sin esto el usuario quedaria atrapado sin poder ni cambiar su propia
// contrasena ni cerrar sesion.
const RUTAS_EXENTAS_CAMBIO_PASSWORD = ['/api/auth/password', '/api/auth/logout', '/api/auth/me', '/api/seguridad/mis-permisos'];
// Igual, con el 2FA obligatorio todavia sin activar.
const RUTAS_EXENTAS_2FA = [...RUTAS_EXENTAS_CAMBIO_PASSWORD, '/api/auth/2fa/setup', '/api/auth/2fa/enable'];

async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ mensaje: 'Token no proporcionado' });
  }

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    return res.status(401).json({ mensaje: 'Token invalido o expirado' });
  }

  try {
    // Cuenta bloqueada o desactivada, o sesion cerrada: 401 para que el
    // frontend intente renovar, no pueda, y vuelva al login.
    if (!(await sesionVigente(payload.id, payload.sid))) {
      return res.status(401).json({ mensaje: 'Tu sesion se cerro. Vuelve a iniciar sesion.' });
    }
    req.usuario = payload; // { id, sid, nombre, email, rol, empresa_id, es_super_admin, debe_cambiar_password, debe_activar_2fa } o { id, nombre, email, parcial: true }

    const ruta = (req.originalUrl || '').split('?')[0];
    if (payload.debe_cambiar_password) {
      if (!RUTAS_EXENTAS_CAMBIO_PASSWORD.includes(ruta)) {
        return res.status(403).json({ mensaje: 'Debes cambiar tu contrasena antes de continuar', requiereCambioPassword: true });
      }
    } else if (payload.debe_activar_2fa && !RUTAS_EXENTAS_2FA.includes(ruta)) {
      return res.status(403).json({ mensaje: 'Debes activar la verificacion en dos pasos antes de continuar', requiereActivar2FA: true });
    }

    next();
  } catch (err) {
    next(err);
  }
}

function requireRol(...rolesPermitidos) {
  return (req, res, next) => {
    if (!req.usuario || !rolesPermitidos.includes(req.usuario.rol)) {
      return res.status(403).json({ mensaje: 'No tienes permisos para esta accion' });
    }
    next();
  };
}

// Pasa quien tenga al menos uno de los permisos ('modulo.accion', ver
// utils/permisos.js), segun la matriz de Roles y permisos.
function requirePermiso(...permisos) {
  return async (req, res, next) => {
    try {
      if (!(await tienePermiso(req.usuario, ...permisos))) return res.status(403).json({ mensaje: 'No tienes permisos para esta accion' });
      next();
    } catch (err) { next(err); }
  };
}

// Personal de la clinica con cualquier permiso: catalogos que usan varias
// pantallas (doctores, especialidades, sucursales...). Nunca el paciente.
async function requirePersonal(req, res, next) {
  try {
    if (req.usuario.rol === 'paciente' || !(await permisosDeSesion(req.usuario)).size) {
      return res.status(403).json({ mensaje: 'No tienes permisos para esta accion' });
    }
    next();
  } catch (err) { next(err); }
}

// Deja disponible req.empresaId a partir de la clinica activa del token.
// Bloquea tokens parciales (login pendiente de seleccionar clinica) y a
// usuarios sin ninguna clinica activa asociada.
function requireEmpresa(req, res, next) {
  if (!req.usuario || !req.usuario.empresa_id) {
    return res.status(403).json({ mensaje: 'La sesion no tiene una clinica activa seleccionada' });
  }
  req.empresaId = req.usuario.empresa_id;
  next();
}

function requireSuperAdmin(req, res, next) {
  if (!req.usuario || !req.usuario.es_super_admin) {
    return res.status(403).json({ mensaje: 'Requiere permisos de super administrador' });
  }
  next();
}

// Exige repetir la contrasena de la sesion (body.password) en acciones
// destructivas. Responde 403 y no 401: un 401 haria que el frontend lo tome
// como token vencido y cierre la sesion.
async function requirePassword(req, res, next) {
  try {
    const { rows } = await pool.query('select password_hash from usuarios where id = $1 and activo = true', [req.usuario.id]);
    const valida = rows[0] && (await bcrypt.compare(String(req.body?.password || ''), rows[0].password_hash));
    if (!valida) return res.status(403).json({ mensaje: 'La contraseña no es correcta' });
    next();
  } catch (err) { next(err); }
}

module.exports = { requireAuth, requireRol, requirePermiso, requirePersonal, requireEmpresa, requireSuperAdmin, requirePassword };
