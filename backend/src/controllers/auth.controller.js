const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { authenticator } = require('otplib');
const QRCode = require('qrcode');
const { pool } = require('../config/db');
const { encriptar, desencriptar } = require('../utils/cifrado2fa');
const { obtenerPolitica, validarPassword, validarPista } = require('../utils/politicaPassword');
const { enviarCorreo } = require('../utils/correo');
const { nombreInstanciaDb } = require('../utils/instanciaDb');
const { iniciarIntento, olvidarIntentos } = require('../utils/intentosLogin');
const { BLOQUEADO, olvidarSesiones, mensajeBloqueo, estado2FA } = require('../utils/accesoSesion');

// Access token: corto (JWT_EXPIRES_IN, recomendado 15-30m) y stateless --
// se verifica solo por firma, sin tocar la base de datos, en cada request.
// Refresh token: opaco y de vida larga (REFRESH_TOKEN_EXPIRES_IN_HOURS),
// guardado en la tabla "sesiones" (migracion 026) -- es lo unico que se
// valida contra la BD, y solo cuando se pide /auth/refresh (no en cada
// request). Se rota en cada uso: cada refresh invalida el anterior, para
// que un refresh token filtrado no sirva mas de una vez sin ser detectado.
function firmarAccessToken(payload, expiresIn) {
  return jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: expiresIn || process.env.JWT_EXPIRES_IN || '30m' });
}

function generarRefreshToken() {
  return 'ref_' + crypto.randomBytes(32).toString('hex');
}

function horasRefreshToken() {
  return Number(process.env.REFRESH_TOKEN_EXPIRES_IN_HOURS) || 12;
}

// Emite el par access+refresh de un login completo (o de una seleccion de
// empresa) e inserta la fila de "sesiones" -- nunca se llama para los
// tokens parciales (10 min, en espera de elegir empresa o completar 2FA),
// esos no tienen refresh token.
async function emitirTokens({ usuarioId, empresaId, empresaNombre, rol, payloadAccessToken }) {
  const refreshToken = generarRefreshToken();
  const expiraEn = new Date(Date.now() + horasRefreshToken() * 60 * 60 * 1000);

  const { rows } = await pool.query(
    `insert into sesiones (usuario_id, empresa_id, empresa_nombre, rol, token, expira_en)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [usuarioId, empresaId || null, empresaNombre || null, rol || null, refreshToken, expiraEn]
  );

  const debe_activar_2fa = (await estado2FA(usuarioId, rol)).pendiente;
  const accessToken = firmarAccessToken({ ...payloadAccessToken, sid: rows[0].id, debe_activar_2fa });

  return { accessToken, refreshToken, debe_activar_2fa };
}

async function tienePaciente(usuarioId) {
  const { rows } = await pool.query(
    "select 1 from usuarios_empresas_rol where usuario_id = $1 and rol = 'paciente' limit 1",
    [usuarioId]
  );
  return !!rows[0];
}

// Continua el login despues de validar password (o codigo 2FA): resuelve
// la(s) clinica(s) del usuario y emite el JWT final, o pide seleccionar
// empresa si tiene mas de una. Compartido entre login() y verificar2FA().
async function continuarLoginTrasPassword(usuario, res) {
  // Un super-admin elige SIEMPRE la clinica activa al iniciar sesion
  // (incluso si solo tiene una), viendo todas las clinicas del sistema.
  if (usuario.es_super_admin) {
    // El super-admin tiene acceso implicito de 'admin' a TODAS las
    // clinicas activas -- eso nunca se pierde. Si ademas tiene un rol
    // explicito no-admin en alguna (ej. 'doctor' puntual), se muestra
    // como una opcion SEPARADA en vez de reemplazar el admin implicito.
    // El rol 'paciente' es un caso especial: sin importar en cuantas
    // clinicas lo autoricen, se colapsa en UNA sola opcion "Paciente"
    // (sesion sin clinica activa, agrega todas -- ver mas abajo).
    const { rows: empresasBase } = await pool.query(
      `select id as empresa_id, nombre as empresa_nombre from empresas where activo = true order by nombre`
    );
    const { rows: rolesExtra } = await pool.query(
      `select uer.empresa_id, uer.rol, e.nombre as empresa_nombre
       from usuarios_empresas_rol uer
       join empresas e on e.id = uer.empresa_id
       where uer.usuario_id = $1 and uer.rol <> 'admin' and uer.rol <> 'paciente' and e.activo = true`,
      [usuario.id]
    );
    const esPaciente = await tienePaciente(usuario.id);
    const todasEmpresas = [
      ...empresasBase.map((e) => ({ empresa_id: e.empresa_id, empresa_nombre: e.empresa_nombre, rol: 'admin' })),
      ...rolesExtra,
      ...(esPaciente ? [{ empresa_id: null, empresa_nombre: null, rol: 'paciente' }] : []),
    ];

    if (todasEmpresas.length === 0) {
      const payload = {
        id: usuario.id, nombre: usuario.nombre, email: usuario.email,
        rol: null, empresa_id: null, empresa_nombre: null, empresa_logo: null,
        es_super_admin: true, avatar: usuario.avatar, debe_cambiar_password: usuario.debe_cambiar_password,
      };
      const { accessToken, refreshToken, debe_activar_2fa } = await emitirTokens({
        usuarioId: usuario.id, empresaId: null, empresaNombre: null, rol: null,
        payloadAccessToken: { id: payload.id, nombre: payload.nombre, email: payload.email, rol: null, empresa_id: null, es_super_admin: true, debe_cambiar_password: usuario.debe_cambiar_password },
      });
      return res.json({ token: accessToken, refreshToken, usuario: { ...payload, debe_activar_2fa } });
    }

    const tokenParcial = firmarAccessToken(
      { id: usuario.id, nombre: usuario.nombre, email: usuario.email, parcial: true },
      '10m'
    );
    return res.json({
      requiereSeleccionEmpresa: true,
      tokenParcial,
      empresas: todasEmpresas.map((e) => ({ empresa_id: e.empresa_id, empresa_nombre: e.empresa_nombre, rol: e.rol })),
    });
  }

  const { rows: filas } = await pool.query(
    `select uer.empresa_id, uer.rol, e.nombre as empresa_nombre, e.logo as empresa_logo
     from usuarios_empresas_rol uer
     join empresas e on e.id = uer.empresa_id
     where uer.usuario_id = $1 and e.activo = true
     order by e.nombre`,
    [usuario.id]
  );
  // Igual criterio que la rama super-admin: sin importar en cuantas
  // clinicas es paciente, se colapsa en UNA sola opcion "Paciente".
  const filasStaff = filas.filter((f) => f.rol !== 'paciente');
  const esPaciente = filas.some((f) => f.rol === 'paciente');
  const empresas = [
    ...filasStaff,
    ...(esPaciente ? [{ empresa_id: null, empresa_nombre: null, empresa_logo: null, rol: 'paciente' }] : []),
  ];

  if (empresas.length === 0) {
    return res.status(401).json({ mensaje: 'El usuario no tiene ninguna clinica asignada' });
  }

  if (empresas.length > 1) {
    const tokenParcial = firmarAccessToken(
      { id: usuario.id, nombre: usuario.nombre, email: usuario.email, parcial: true },
      '10m'
    );
    return res.json({
      requiereSeleccionEmpresa: true,
      tokenParcial,
      empresas: empresas.map((e) => ({ empresa_id: e.empresa_id, empresa_nombre: e.empresa_nombre, rol: e.rol })),
    });
  }

  const empresaActiva = empresas[0];
  const payload = {
    id: usuario.id,
    nombre: usuario.nombre,
    email: usuario.email,
    rol: empresaActiva ? empresaActiva.rol : null,
    empresa_id: empresaActiva ? empresaActiva.empresa_id : null,
    empresa_nombre: empresaActiva ? empresaActiva.empresa_nombre : null,
    empresa_logo: empresaActiva ? empresaActiva.empresa_logo : null,
    es_super_admin: usuario.es_super_admin,
    avatar: usuario.avatar,
    debe_cambiar_password: usuario.debe_cambiar_password,
  };
  const { accessToken, refreshToken, debe_activar_2fa } = await emitirTokens({
    usuarioId: usuario.id, empresaId: payload.empresa_id, empresaNombre: payload.empresa_nombre, rol: payload.rol,
    payloadAccessToken: { id: payload.id, nombre: payload.nombre, email: payload.email, rol: payload.rol, empresa_id: payload.empresa_id, es_super_admin: payload.es_super_admin, debe_cambiar_password: payload.debe_cambiar_password },
  });

  res.json({ token: accessToken, refreshToken, usuario: { ...payload, debe_activar_2fa } });
}

// POST /api/auth/login
// Si el usuario tiene 2FA activo, responde { requiere2FA, usuarioId } y el
// frontend debe llamar a /auth/2fa/verify-login con el codigo. Si no,
// continua el flujo normal (una clinica: JWT final; varias: seleccion).
async function login(req, res, next) {
  let intento;
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ mensaje: 'Email y password son requeridos' });
    }
    // Igual para un correo que no existe: no debe notarse la diferencia.
    intento = await iniciarIntento(req, 'clave', email);
    if (intento.agotado) return intento.rechazar(res);

    const { rows } = await pool.query(
      `select id, nombre, email, password_hash, activo, avatar, es_super_admin,
              two_factor_enabled, two_factor_secret, debe_cambiar_password
       from usuarios where email = $1`,
      [email]
    );
    const usuario = rows[0];

    if (!usuario || !usuario.activo) {
      return intento.fallo(res, 'Credenciales invalidas');
    }

    const passwordOk = await bcrypt.compare(password, usuario.password_hash);
    if (!passwordOk) {
      return intento.fallo(res, 'Credenciales invalidas');
    }
    await intento.exito();
    intento = null;

    // Solo con la contrasena correcta: no se revela a un tercero que la
    // cuenta existe y esta bloqueada.
    const bloqueo = await mensajeBloqueo(usuario.id);
    if (bloqueo) return res.status(403).json({ mensaje: bloqueo });

    if (usuario.two_factor_enabled) {
      return res.json({ requiere2FA: true, usuarioId: usuario.id });
    }

    await continuarLoginTrasPassword(usuario, res);
  } catch (err) {
    await intento?.cancelar();
    next(err);
  }
}

// POST /api/auth/2fa/verify-login  { usuarioId, code }
async function verificar2FA(req, res, next) {
  let intento;
  try {
    const { usuarioId, code } = req.body;
    if (!usuarioId || !code) {
      return res.status(400).json({ mensaje: 'usuarioId y code son requeridos' });
    }
    intento = await iniciarIntento(req, '2fa', usuarioId);
    if (intento.agotado) return intento.rechazar(res);

    const { rows } = await pool.query(
      `select id, nombre, email, activo, avatar, es_super_admin, two_factor_enabled, two_factor_secret, debe_cambiar_password
       from usuarios where id = $1`,
      [usuarioId]
    );
    const usuario = rows[0];

    if (!usuario || !usuario.activo || !usuario.two_factor_enabled || !usuario.two_factor_secret) {
      return intento.fallo(res, 'Sesion invalida, inicia sesion nuevamente');
    }

    const secret = desencriptar(usuario.two_factor_secret);
    const esValido = authenticator.check(String(code).trim(), secret);
    if (!esValido) {
      return intento.fallo(res, 'Codigo invalido');
    }
    await intento.exito();
    intento = null;
    const bloqueo = await mensajeBloqueo(usuario.id);
    if (bloqueo) return res.status(403).json({ mensaje: bloqueo });

    await continuarLoginTrasPassword(usuario, res);
  } catch (err) {
    await intento?.cancelar();
    next(err);
  }
}

// POST /api/auth/2fa/setup  (autenticado)
// Genera un secreto nuevo + QR de enrolamiento. No se guarda todavia --
// se confirma con /auth/2fa/enable una vez el usuario escanea y valida un
// codigo, para evitar guardar un secreto que el usuario nunca configuro.
async function setup2FA(req, res, next) {
  try {
    const { rows } = await pool.query('select email from usuarios where id = $1', [req.usuario.id]);
    const usuario = rows[0];
    if (!usuario) return res.status(404).json({ mensaje: 'Usuario no encontrado' });

    const secret = authenticator.generateSecret();
    const otpauth = authenticator.keyuri(usuario.email, 'Clinica', secret);
    const qrCode = await QRCode.toDataURL(otpauth);

    res.json({ secret, qrCode });
  } catch (err) {
    next(err);
  }
}

// POST /api/auth/2fa/enable  { secret, code, frase_reto }  (autenticado)
// frase_reto es un secreto independiente de la contrasena (nunca se
// autocompleta con uno anterior -- siempre se pide en blanco): se exige
// para poder pedir la recuperacion de 2FA por correo (ver
// solicitarRecuperacion2FA), asi alguien con acceso solo al correo del
// usuario no puede desactivarle el 2FA sin conocer tambien esta frase.
async function enable2FA(req, res, next) {
  try {
    const { secret, code, frase_reto } = req.body;
    if (!secret || !code) return res.status(400).json({ mensaje: 'secret y code son requeridos' });
    const fraseLimpia = String(frase_reto || '').trim().toLowerCase();
    if (fraseLimpia.length < 4) return res.status(400).json({ mensaje: 'La frase-reto debe tener al menos 4 caracteres' });

    const esValido = authenticator.check(String(code).trim(), secret);
    if (!esValido) return res.status(400).json({ mensaje: 'Codigo invalido' });

    const secretCifrado = encriptar(secret);
    const fraseHash = await bcrypt.hash(fraseLimpia, 10);
    await pool.query(
      'update usuarios set two_factor_secret = $1, two_factor_enabled = true, two_factor_challenge_hash = $2 where id = $3',
      [secretCifrado, fraseHash, req.usuario.id]
    );

    // Token sin debe_activar_2fa, para seguir sin esperar al proximo refresh.
    const { iat, exp, ...sesion } = req.usuario;
    const token = sesion.parcial ? undefined : firmarAccessToken({ ...sesion, debe_activar_2fa: false });
    res.json({ mensaje: '2FA activado correctamente', token });
  } catch (err) {
    next(err);
  }
}

// POST /api/auth/2fa/disable  { code }  (autenticado)
async function disable2FA(req, res, next) {
  try {
    const { code } = req.body;
    if (!code) return res.status(400).json({ mensaje: 'code es requerido' });

    const { rows } = await pool.query('select two_factor_secret from usuarios where id = $1', [req.usuario.id]);
    const usuario = rows[0];
    if (!usuario || !usuario.two_factor_secret) {
      return res.status(400).json({ mensaje: 'El 2FA no esta activo' });
    }
    if ((await estado2FA(req.usuario.id, req.usuario.rol)).exigido) {
      return res.status(403).json({ mensaje: 'Tu clínica exige la verificación en dos pasos: no se puede desactivar' });
    }

    const secret = desencriptar(usuario.two_factor_secret);
    const esValido = authenticator.check(String(code).trim(), secret);
    if (!esValido) return res.status(400).json({ mensaje: 'Codigo invalido' });

    // Se limpia tambien la frase-reto: la proxima vez que se active el
    // 2FA (aca o en otro equipo) se debe definir una nueva, en blanco.
    await pool.query(
      'update usuarios set two_factor_secret = null, two_factor_enabled = false, two_factor_challenge_hash = null where id = $1',
      [req.usuario.id]
    );

    res.json({ mensaje: '2FA desactivado correctamente' });
  } catch (err) {
    next(err);
  }
}

// POST /api/auth/logout  { refreshToken, razon? }  (autenticado)
// Cierra la fila de "sesiones" duena de ese refresh token. Razones
// esperadas: 'logout_usuario' (default), 'inactividad'.
async function logout(req, res, next) {
  try {
    const { refreshToken, razon } = req.body || {};
    const razonSalida = razon || 'logout_usuario';
    if (refreshToken) {
      const { rows } = await pool.query(
        `update sesiones set activo = false, razon_salida = $1,
           duracion_segundos = extract(epoch from (now() - created_at))::integer
         where token = $2 and activo = true returning usuario_id`,
        [razonSalida, refreshToken]
      );
      if (rows[0]) olvidarSesiones(rows[0].usuario_id);
    }
    res.json({ mensaje: 'Sesion cerrada' });
  } catch (err) {
    next(err);
  }
}

// POST /api/auth/refresh  { refreshToken }  (publico -- se usa cuando el
// access token ya expiro, asi que no puede exigir requireAuth)
// Valida el refresh token contra "sesiones" (la unica consulta a BD de
// todo el ciclo de autenticacion) y, si sigue activo y vigente, emite un
// access token nuevo + ROTA el refresh token (invalida el anterior) para
// que uno filtrado no se pueda reutilizar sin ser detectado.
async function refrescarToken(req, res, next) {
  try {
    const { refreshToken } = req.body || {};
    if (!refreshToken) return res.status(400).json({ mensaje: 'refreshToken es requerido' });

    const { rows } = await pool.query(
      `select s.id as sesion_id, s.usuario_id, s.empresa_id, s.empresa_nombre, s.rol as sesion_rol,
              u.nombre, u.email, u.avatar, u.es_super_admin, u.activo and not ${BLOQUEADO} as usuario_activo, u.debe_cambiar_password
       from sesiones s
       join usuarios u on u.id = s.usuario_id
       where s.token = $1 and s.activo = true and s.expira_en > now()`,
      [refreshToken]
    );
    const sesion = rows[0];
    if (!sesion || !sesion.usuario_activo) {
      return res.status(401).json({ mensaje: 'Sesion invalida o expirada, inicia sesion nuevamente' });
    }

    const debe_activar_2fa = (await estado2FA(sesion.usuario_id, sesion.sesion_rol)).pendiente;
    const accessToken = firmarAccessToken({
      id: sesion.usuario_id,
      sid: sesion.sesion_id,
      nombre: sesion.nombre,
      email: sesion.email,
      rol: sesion.sesion_rol,
      empresa_id: sesion.empresa_id,
      es_super_admin: sesion.es_super_admin,
      debe_cambiar_password: sesion.debe_cambiar_password,
      debe_activar_2fa,
    });
    const nuevoRefreshToken = generarRefreshToken();
    const nuevaExpiracion = new Date(Date.now() + horasRefreshToken() * 60 * 60 * 1000);
    await pool.query('update sesiones set token = $1, expira_en = $2 where id = $3', [nuevoRefreshToken, nuevaExpiracion, sesion.sesion_id]);

    res.json({
      token: accessToken,
      refreshToken: nuevoRefreshToken,
      usuario: {
        id: sesion.usuario_id,
        nombre: sesion.nombre,
        email: sesion.email,
        rol: sesion.sesion_rol,
        empresa_id: sesion.empresa_id,
        empresa_nombre: sesion.empresa_nombre,
        es_super_admin: sesion.es_super_admin,
        avatar: sesion.avatar,
        debe_cambiar_password: sesion.debe_cambiar_password,
        debe_activar_2fa,
      },
    });
  } catch (err) {
    next(err);
  }
}

// GET /api/auth/pista?email=...  (publico, con rate-limit en la ruta)
async function obtenerPista(req, res, next) {
  try {
    const email = String(req.query.email || '').trim().toLowerCase();
    if (!email) return res.status(400).json({ mensaje: 'email es requerido' });

    const { rows } = await pool.query('select pista from usuarios where email = $1 and activo = true', [email]);
    const pista = rows[0]?.pista;
    if (!pista) return res.status(404).json({ mensaje: 'No hay una pista configurada para ese usuario' });

    res.json({ pista });
  } catch (err) {
    next(err);
  }
}

function generarTokenReset() {
  return 'rst_' + crypto.randomBytes(32).toString('hex');
}

// POST /api/auth/forgot-password  { email }  (publico, con rate-limit en la ruta)
// Nunca revela si el correo existe o no (evita enumeracion de usuarios) --
// la respuesta es siempre el mismo mensaje generico, exista o no la cuenta.
async function olvidoPassword(req, res, next) {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!email) return res.status(400).json({ mensaje: 'email es requerido' });

    const { rows } = await pool.query('select id, nombre from usuarios where email = $1 and activo = true', [email]);
    const usuario = rows[0];

    if (usuario) {
      const token = generarTokenReset();
      const expiraEn = new Date(Date.now() + 60 * 60 * 1000); // 1 hora
      await pool.query(
        'insert into password_reset_tokens (usuario_id, token, expira_en) values ($1, $2, $3)',
        [usuario.id, token, expiraEn]
      );

      const enlace = `${process.env.CORS_ORIGIN || 'http://localhost:4201'}/restablecer-password?token=${token}`;
      // El envio de correo no debe tumbar la respuesta si falla (SMTP
      // caido, etc.) -- de todas formas el mensaje al cliente es generico.
      enviarCorreo({
        destinatario: email,
        asunto: 'Recuperar tu contrasena',
        texto: `Hola ${usuario.nombre},\n\nRecibimos una solicitud para restablecer tu contrasena. Este enlace es valido por 1 hora:\n${enlace}\n\nSi no fuiste tu, ignora este correo.`,
        html: `<p>Hola ${usuario.nombre},</p><p>Recibimos una solicitud para restablecer tu contrasena. Este enlace es valido por 1 hora:</p><p><a href="${enlace}">${enlace}</a></p><p>Si no fuiste tu, ignora este correo.</p>`,
      }).catch((err) => console.error('Error enviando correo de recuperacion de contrasena:', err.message));
    }

    res.json({ mensaje: 'Si el correo existe en nuestro sistema, recibiras un enlace para restablecer tu contrasena.' });
  } catch (err) {
    next(err);
  }
}

// POST /api/auth/reset-password  { token, password_nueva }  (publico)
async function restablecerPassword(req, res, next) {
  try {
    const { token, password_nueva } = req.body || {};
    if (!token || !password_nueva) return res.status(400).json({ mensaje: 'token y password_nueva son requeridos' });

    const erroresPassword = validarPassword(password_nueva, await obtenerPolitica());
    if (erroresPassword.length) return res.status(400).json({ mensaje: erroresPassword.join('. ') });

    const { rows } = await pool.query(
      `select id, usuario_id from password_reset_tokens where token = $1 and usado = false and expira_en > now()`,
      [token]
    );
    const registro = rows[0];
    if (!registro) return res.status(400).json({ mensaje: 'El enlace es invalido o ya expiro. Solicita uno nuevo.' });

    const password_hash = await bcrypt.hash(password_nueva, 10);
    await pool.query('update usuarios set password_hash = $1, debe_cambiar_password = false where id = $2', [password_hash, registro.usuario_id]);
    await pool.query('update password_reset_tokens set usado = true where id = $1', [registro.id]);
    await olvidarIntentos(registro.usuario_id);
    // Cierra todas las sesiones activas de este usuario: si alguien mas
    // tenia acceso (motivo mas comun para pedir esto), queda desconectado
    // de inmediato en cuanto su access token vigente expire/intente refrescar.
    await pool.query(
      `update sesiones set activo = false, razon_salida = 'reset_password',
         duracion_segundos = extract(epoch from (now() - created_at))::integer
       where usuario_id = $1 and activo = true`,
      [registro.usuario_id]
    );

    res.json({ mensaje: 'Contrasena actualizada correctamente. Ya puedes iniciar sesion.' });
  } catch (err) {
    next(err);
  }
}

function generarTokenCambioEmail() {
  return 'cem_' + crypto.randomBytes(32).toString('hex');
}

// POST /api/auth/cambiar-email/solicitar { password_actual, nuevo_email }
// (requiere sesion). Autoservicio para cuando el usuario perdio acceso a
// su correo de login actual, o simplemente quiere cambiarlo: confirma su
// identidad con la contrasena actual, y el cambio de usuarios.email solo
// se aplica cuando confirma el enlace que le llega al correo NUEVO (ver
// confirmarCambioEmail) -- nunca de inmediato, para no dejar una cuenta
// con un correo al que nadie tiene acceso ni permitir reclamar el correo
// de otra persona sin comprobar que se puede recibir algo ahi.
async function solicitarCambioEmail(req, res, next) {
  try {
    const { password_actual, nuevo_email } = req.body || {};
    if (!password_actual || !nuevo_email) {
      return res.status(400).json({ mensaje: 'password_actual y nuevo_email son requeridos' });
    }
    const email = String(nuevo_email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ mensaje: 'Correo invalido' });

    const { rows } = await pool.query('select password_hash from usuarios where id = $1', [req.usuario.id]);
    if (!rows[0]) return res.status(404).json({ mensaje: 'Usuario no encontrado' });
    const passwordOk = await bcrypt.compare(password_actual, rows[0].password_hash);
    if (!passwordOk) return res.status(401).json({ mensaje: 'La contrasena actual no es correcta' });

    const ocupado = await pool.query('select id from usuarios where email = $1 and id <> $2', [email, req.usuario.id]);
    if (ocupado.rows[0]) return res.status(409).json({ mensaje: 'Ese correo ya pertenece a otra cuenta.' });

    const token = generarTokenCambioEmail();
    const expiraEn = new Date(Date.now() + 60 * 60 * 1000); // 1 hora
    await pool.query(
      'insert into cambio_email_tokens (usuario_id, nuevo_email, token, expira_en) values ($1, $2, $3, $4)',
      [req.usuario.id, email, token, expiraEn]
    );

    const enlace = `${process.env.CORS_ORIGIN || 'http://localhost:4201'}/confirmar-cambio-email?token=${token}`;
    try {
      await enviarCorreo({
        destinatario: email,
        asunto: 'Confirma tu nuevo correo de acceso',
        texto: `Hola ${req.usuario.nombre},\n\nPediste cambiar el correo con el que inicias sesion a este. Confirma el cambio con este enlace (valido por 1 hora):\n${enlace}\n\nSi no fuiste tu, ignora este correo -- tu cuenta sigue igual hasta que se confirme.`,
        html: `<p>Hola ${req.usuario.nombre},</p><p>Pediste cambiar el correo con el que inicias sesion a este. Confirma el cambio con este enlace (valido por 1 hora):</p><p><a href="${enlace}">${enlace}</a></p><p>Si no fuiste tu, ignora este correo -- tu cuenta sigue igual hasta que se confirme.</p>`,
      });
    } catch (err) {
      return res.status(502).json({ mensaje: 'No se pudo enviar el correo de confirmacion. Intenta de nuevo.' });
    }

    res.json({ mensaje: `Te enviamos un enlace de confirmacion a ${email}. Tu correo de acceso no cambia hasta que lo confirmes.` });
  } catch (err) { next(err); }
}

// POST /api/auth/cambiar-email/confirmar { token } (publico -- se llega
// desde el enlace del correo, sin sesion necesariamente activa en ese
// dispositivo). Revisa de nuevo que el correo nuevo siga libre (pudo
// haberlo tomado alguien mas mientras el token estaba pendiente) antes de
// aplicar el cambio.
async function confirmarCambioEmail(req, res, next) {
  try {
    const { token } = req.body || {};
    if (!token) return res.status(400).json({ mensaje: 'token es requerido' });

    const { rows } = await pool.query(
      `select id, usuario_id, nuevo_email from cambio_email_tokens where token = $1 and usado = false and expira_en > now()`,
      [token]
    );
    const registro = rows[0];
    if (!registro) return res.status(400).json({ mensaje: 'El enlace es invalido o ya expiro. Solicita el cambio de nuevo.' });

    const ocupado = await pool.query('select id from usuarios where email = $1 and id <> $2', [registro.nuevo_email, registro.usuario_id]);
    if (ocupado.rows[0]) {
      return res.status(409).json({ mensaje: 'Ese correo ya fue tomado por otra cuenta mientras tanto. Solicita el cambio de nuevo con otro correo.' });
    }

    await pool.query('update usuarios set email = $1 where id = $2', [registro.nuevo_email, registro.usuario_id]);
    // Via autoservicio el usuario esta cambiando SU PROPIO correo -- a
    // diferencia del boton de admin (pacientes/doctores.controller.js
    // #cambiarCorreoAcceso), aca se sincroniza el correo de contacto
    // siempre, sin condicion, porque es el propio dueno de los datos
    // quien decide su correo. No-op si la cuenta no esta vinculada a un
    // paciente o doctor.
    await pool.query('update pacientes set email = $1 where usuario_id = $2', [registro.nuevo_email, registro.usuario_id]);
    await pool.query('update doctores set email = $1 where usuario_id = $2', [registro.nuevo_email, registro.usuario_id]);
    await pool.query('update cambio_email_tokens set usado = true where id = $1', [registro.id]);
    // Mismo criterio que restablecerPassword: cambiar el identificador de
    // login es sensible, se cierran las sesiones activas por seguridad.
    await pool.query(
      `update sesiones set activo = false, razon_salida = 'cambio_email',
         duracion_segundos = extract(epoch from (now() - created_at))::integer
       where usuario_id = $1 and activo = true`,
      [registro.usuario_id]
    );

    res.json({ mensaje: 'Correo de acceso actualizado. Ya puedes iniciar sesion con el.' });
  } catch (err) { next(err); }
}

function generarTokenRecuperacion2FA() {
  return 'r2f_' + crypto.randomBytes(32).toString('hex');
}

// POST /api/auth/2fa/recovery  { usuarioId, frase_reto }  (publico, con
// rate-limit en la ruta) -- se llama desde la pantalla que pide el codigo
// de la app autenticadora ("perdi acceso a mi 2FA"), NO desde el login
// inicial. El usuarioId ya viene validado por contrasena (lo devolvio
// POST /auth/login al detectar 2FA activo), asi que no hace falta pedir
// el email de nuevo.
//
// frase_reto es un segundo secreto (definido al activar el 2FA, ver
// enable2FA) que hay que acertar ANTES de que se envie el correo -- de un
// solo intento, sin reintentos (si falla, el frontend vuelve al login sin
// llamar de nuevo a este endpoint). Cuentas que activaron el 2FA antes de
// que existiera este campo no tienen two_factor_challenge_hash: para
// ellas se salta el reto y se comporta como antes, para no bloquearlas.
async function solicitarRecuperacion2FA(req, res, next) {
  try {
    const usuarioId = String(req.body?.usuarioId || '').trim();
    if (!usuarioId) return res.status(400).json({ mensaje: 'usuarioId es requerido' });

    const { rows } = await pool.query(
      'select id, nombre, email, two_factor_challenge_hash from usuarios where id = $1 and activo = true and two_factor_enabled = true',
      [usuarioId]
    );
    const usuario = rows[0];

    if (usuario && usuario.two_factor_challenge_hash) {
      const fraseOk = await bcrypt.compare(String(req.body?.frase_reto || '').trim().toLowerCase(), usuario.two_factor_challenge_hash);
      if (!fraseOk) return res.status(400).json({ mensaje: 'Frase incorrecta.' });
    }

    if (usuario) {
      const token = generarTokenRecuperacion2FA();
      const expiraEn = new Date(Date.now() + 60 * 60 * 1000); // 1 hora
      await pool.query(
        'insert into dos_factor_recovery_tokens (usuario_id, token, expira_en) values ($1, $2, $3)',
        [usuario.id, token, expiraEn]
      );

      const enlace = `${process.env.CORS_ORIGIN || 'http://localhost:4201'}/recuperar-2fa?token=${token}`;
      enviarCorreo({
        destinatario: usuario.email,
        asunto: 'Recuperar acceso (perdiste tu autenticador)',
        texto: `Hola ${usuario.nombre},\n\nRecibimos una solicitud para desactivar la verificacion en dos pasos de tu cuenta porque perdiste acceso a tu app autenticadora. Este enlace es valido por 1 hora:\n${enlace}\n\nUna vez confirmes, podras iniciar sesion solo con tu contrasena y, si quieres, activar el 2FA de nuevo en otro equipo.\n\nSi no fuiste tu, ignora este correo.`,
        html: `<p>Hola ${usuario.nombre},</p><p>Recibimos una solicitud para desactivar la verificacion en dos pasos de tu cuenta porque perdiste acceso a tu app autenticadora. Este enlace es valido por 1 hora:</p><p><a href="${enlace}">${enlace}</a></p><p>Una vez confirmes, podras iniciar sesion solo con tu contrasena y, si quieres, activar el 2FA de nuevo en otro equipo.</p><p>Si no fuiste tu, ignora este correo.</p>`,
      }).catch((err) => console.error('Error enviando correo de recuperacion de 2FA:', err.message));
    }

    res.json({ mensaje: 'Si la cuenta tiene el 2FA activo, enviamos un enlace a su correo para desactivarlo.' });
  } catch (err) {
    next(err);
  }
}

// POST /api/auth/2fa/recovery/confirm  { token }  (publico)
async function confirmarRecuperacion2FA(req, res, next) {
  try {
    const { token } = req.body || {};
    if (!token) return res.status(400).json({ mensaje: 'token es requerido' });

    const { rows } = await pool.query(
      `select id, usuario_id from dos_factor_recovery_tokens where token = $1 and usado = false and expira_en > now()`,
      [token]
    );
    const registro = rows[0];
    if (!registro) return res.status(400).json({ mensaje: 'El enlace es invalido o ya expiro. Solicita uno nuevo.' });

    // Se limpia tambien la frase-reto: la proxima vez que se active el
    // 2FA se debe definir una nueva, en blanco (ver enable2FA).
    await pool.query('update usuarios set two_factor_secret = null, two_factor_enabled = false, two_factor_challenge_hash = null where id = $1', [registro.usuario_id]);
    await pool.query('update dos_factor_recovery_tokens set usado = true where id = $1', [registro.id]);
    // Mismo criterio que reset-password: cierra las sesiones activas, por
    // si alguien mas tenia acceso.
    await pool.query(
      `update sesiones set activo = false, razon_salida = 'recuperacion_2fa',
         duracion_segundos = extract(epoch from (now() - created_at))::integer
       where usuario_id = $1 and activo = true`,
      [registro.usuario_id]
    );

    res.json({ mensaje: 'Verificacion en dos pasos desactivada. Ya puedes iniciar sesion solo con tu contrasena.' });
  } catch (err) {
    next(err);
  }
}

// POST /api/auth/2fa/recovery/notificar-admin  { usuarioId }  (publico,
// con rate-limit en la ruta) -- boton de escape para el caso legitimo de
// que el usuario tambien olvido su frase-reto: avisa a los super admins
// por correo para que puedan desactivarle el 2FA a mano desde Usuarios.
// No revela nada sobre si el usuario existe -- respuesta generica siempre.
async function notificarIntentoFallido2FA(req, res, next) {
  try {
    const usuarioId = String(req.body?.usuarioId || '').trim();
    if (!usuarioId) return res.status(400).json({ mensaje: 'usuarioId es requerido' });

    const { rows } = await pool.query('select nombre, email from usuarios where id = $1', [usuarioId]);
    const usuario = rows[0];

    if (usuario) {
      const { rows: admins } = await pool.query(
        'select email from usuarios where es_super_admin = true and activo = true'
      );
      const fecha = new Date().toLocaleString('es-PA');
      for (const admin of admins) {
        enviarCorreo({
          destinatario: admin.email,
          asunto: 'Solicitud de ayuda: recuperacion de 2FA fallida',
          texto: `El usuario ${usuario.nombre} (${usuario.email}) intento recuperar el acceso a su 2FA el ${fecha}, pero no acerto su frase-reto.\n\nSi perdio legitimamente su dispositivo, puedes desactivarle el 2FA manualmente desde Usuarios.`,
          html: `<p>El usuario <strong>${usuario.nombre}</strong> (${usuario.email}) intento recuperar el acceso a su 2FA el ${fecha}, pero no acerto su frase-reto.</p><p>Si perdio legitimamente su dispositivo, puedes desactivarle el 2FA manualmente desde Usuarios.</p>`,
        }).catch((err) => console.error('Error enviando correo de aviso de 2FA a un admin:', err.message));
      }
    }

    res.json({ mensaje: 'Se notifico al equipo de soporte.' });
  } catch (err) {
    next(err);
  }
}

// GET /api/auth/session-config  (publico -- el login lo necesita antes de autenticarse)
function sessionConfig(req, res) {
  res.json({
    inactivityLimitMinutes: Number(process.env.SESSION_INACTIVITY_LIMIT_MINUTES) || 15,
    warningBeforeMinutes: Number(process.env.SESSION_WARNING_BEFORE_MINUTES) || 2,
    refreshIntervalMinutes: Number(process.env.SESSION_REFRESH_INTERVAL_MINUTES) || 10,
  });
}

// POST /api/auth/seleccionar-empresa  { empresa_id }
async function seleccionarEmpresa(req, res, next) {
  try {
    if (!req.usuario.parcial) {
      return res.status(403).json({ mensaje: 'Para cambiar de clinica activa cierra sesion y vuelve a entrar.' });
    }

    const { empresa_id, rol: rolSolicitado } = req.body;
    if (!rolSolicitado) return res.status(400).json({ mensaje: 'rol es requerido' });

    const { rows: usuarioRows } = await pool.query(
      'select id, nombre, email, avatar, es_super_admin, debe_cambiar_password from usuarios where id = $1',
      [req.usuario.id]
    );
    const usuario = usuarioRows[0];

    let rol, empresaId, empresaNombre, empresaLogo;

    if (rolSolicitado === 'paciente') {
      // Sesion agregada: sin clinica activa, sin importar en cuantas
      // clinicas lo autorizan (ver portalPaciente.controller.js, que
      // resuelve todas via usuarios_empresas_rol en cada consulta).
      if (!(await tienePaciente(usuario.id))) {
        return res.status(403).json({ mensaje: 'No tienes acceso de paciente' });
      }
      rol = 'paciente';
      empresaId = null;
      empresaNombre = null;
      empresaLogo = null;
    } else {
      if (!empresa_id) return res.status(400).json({ mensaje: 'empresa_id es requerido' });

      // Una misma clinica puede tener DOS filas para este usuario (ej. su
      // rol de staff y su rol de paciente) -- por eso el rol elegido en la
      // pantalla de seleccion viene explicito en el body, no se infiere.
      const { rows: relacion } = await pool.query(
        `select uer.rol, e.nombre as empresa_nombre, e.logo as empresa_logo
         from usuarios_empresas_rol uer
         join empresas e on e.id = uer.empresa_id
         where uer.usuario_id = $1 and uer.empresa_id = $2 and uer.rol = $3 and e.activo = true`,
        [req.usuario.id, empresa_id, rolSolicitado]
      );

      if (relacion[0]) {
        rol = relacion[0].rol;
        empresaNombre = relacion[0].empresa_nombre;
        empresaLogo = relacion[0].empresa_logo;
      } else if (usuario.es_super_admin && rolSolicitado === 'admin') {
        const { rows: empresaRows } = await pool.query('select nombre, logo from empresas where id = $1 and activo = true', [empresa_id]);
        if (!empresaRows[0]) return res.status(404).json({ mensaje: 'Clinica no encontrada' });
        rol = 'admin';
        empresaNombre = empresaRows[0].nombre;
        empresaLogo = empresaRows[0].logo;
      } else {
        return res.status(403).json({ mensaje: 'No tienes acceso a esa clinica con ese rol' });
      }
      empresaId = empresa_id;
    }

    const payload = {
      id: usuario.id,
      nombre: usuario.nombre,
      email: usuario.email,
      rol,
      empresa_id: empresaId,
      empresa_nombre: empresaNombre,
      empresa_logo: empresaLogo,
      es_super_admin: usuario.es_super_admin,
      avatar: usuario.avatar,
      debe_cambiar_password: usuario.debe_cambiar_password,
    };
    const { accessToken, refreshToken, debe_activar_2fa } = await emitirTokens({
      usuarioId: usuario.id, empresaId, empresaNombre, rol,
      payloadAccessToken: { id: payload.id, nombre: payload.nombre, email: payload.email, rol: payload.rol, empresa_id: payload.empresa_id, es_super_admin: payload.es_super_admin, debe_cambiar_password: payload.debe_cambiar_password },
    });

    res.json({ token: accessToken, refreshToken, usuario: { ...payload, debe_activar_2fa } });
  } catch (err) {
    next(err);
  }
}

// GET /api/auth/mis-empresas
async function misEmpresas(req, res, next) {
  try {
    if (req.usuario.es_super_admin) {
      // Mismo criterio que continuarLoginTrasPassword: admin implicito en
      // todas + cualquier rol explicito no-admin como opcion aparte, y
      // 'paciente' colapsado en una sola entrada sin importar en cuantas.
      const { rows: empresasBase } = await pool.query(
        `select id as empresa_id, nombre as empresa_nombre from empresas where activo = true order by nombre`
      );
      const { rows: rolesExtra } = await pool.query(
        `select uer.empresa_id, uer.rol, e.nombre as empresa_nombre
         from usuarios_empresas_rol uer
         join empresas e on e.id = uer.empresa_id
         where uer.usuario_id = $1 and uer.rol <> 'admin' and uer.rol <> 'paciente' and e.activo = true`,
        [req.usuario.id]
      );
      const esPaciente = await tienePaciente(req.usuario.id);
      return res.json([
        ...empresasBase.map((e) => ({ empresa_id: e.empresa_id, empresa_nombre: e.empresa_nombre, rol: 'admin' })),
        ...rolesExtra,
        ...(esPaciente ? [{ empresa_id: null, empresa_nombre: null, rol: 'paciente' }] : []),
      ]);
    }

    const { rows: filas } = await pool.query(
      `select e.id as empresa_id, e.nombre as empresa_nombre, uer.rol
       from usuarios_empresas_rol uer
       join empresas e on e.id = uer.empresa_id
       where uer.usuario_id = $1 and e.activo = true
       order by e.nombre`,
      [req.usuario.id]
    );
    const filasStaff = filas.filter((f) => f.rol !== 'paciente');
    const esPaciente = filas.some((f) => f.rol === 'paciente');
    res.json([
      ...filasStaff,
      ...(esPaciente ? [{ empresa_id: null, empresa_nombre: null, rol: 'paciente' }] : []),
    ]);
  } catch (err) {
    next(err);
  }
}

// GET /api/auth/me
async function me(req, res, next) {
  try {
    const { rows } = await pool.query(
      'select id, nombre, email, activo, avatar, es_super_admin, two_factor_enabled, created_at from usuarios where id = $1',
      [req.usuario.id]
    );
    if (!rows[0]) return res.status(404).json({ mensaje: 'Usuario no encontrado' });
    res.json({ ...rows[0], base_datos: nombreInstanciaDb(), rol: req.usuario.rol, empresa_id: req.usuario.empresa_id, empresa_nombre: req.usuario.empresa_nombre });
  } catch (err) {
    next(err);
  }
}

// PUT /api/auth/me  { avatar }
async function actualizarPerfil(req, res, next) {
  try {
    const { avatar } = req.body;
    const { rows } = await pool.query(
      `update usuarios set avatar = $1 where id = $2
       returning id, nombre, email, activo, avatar, es_super_admin`,
      [avatar ?? null, req.usuario.id]
    );
    if (!rows[0]) return res.status(404).json({ mensaje: 'Usuario no encontrado' });
    res.json({ ...rows[0], rol: req.usuario.rol, empresa_id: req.usuario.empresa_id });
  } catch (err) {
    next(err);
  }
}

// PUT /api/auth/password  { password_actual, password_nueva, pista? }
// "pista" es opcional: si no se envia la clave en el body, no se toca la
// pista guardada; si se envia vacia, se borra; si se envia con texto, se
// valida que no se parezca demasiado a la nueva contrasena.
async function cambiarPassword(req, res, next) {
  try {
    const { password_actual, password_nueva, pista } = req.body;
    if (!password_actual || !password_nueva) {
      return res.status(400).json({ mensaje: 'password_actual y password_nueva son requeridos' });
    }

    const politica = await obtenerPolitica();
    const erroresPassword = validarPassword(password_nueva, politica);
    if (erroresPassword.length) {
      return res.status(400).json({ mensaje: erroresPassword.join('. ') });
    }

    const { rows } = await pool.query('select password_hash from usuarios where id = $1', [req.usuario.id]);
    if (!rows[0]) return res.status(404).json({ mensaje: 'Usuario no encontrado' });

    const passwordOk = await bcrypt.compare(password_actual, rows[0].password_hash);
    if (!passwordOk) {
      return res.status(401).json({ mensaje: 'La contrasena actual no es correcta' });
    }

    let pistaFinal;
    if (pista !== undefined) {
      pistaFinal = String(pista).trim() || null;
      if (pistaFinal) {
        const erroresPista = validarPista(pistaFinal, password_nueva, politica);
        if (erroresPista.length) {
          return res.status(400).json({ mensaje: erroresPista.join('. ') });
        }
      }
    }

    const password_hash = await bcrypt.hash(password_nueva, 10);
    if (pista !== undefined) {
      await pool.query('update usuarios set password_hash = $1, pista = $2, debe_cambiar_password = false where id = $3', [password_hash, pistaFinal, req.usuario.id]);
    } else {
      await pool.query('update usuarios set password_hash = $1, debe_cambiar_password = false where id = $2', [password_hash, req.usuario.id]);
    }

    // Reemite el access token con debe_cambiar_password=false para que,
    // si este cambio era obligatorio, el frontend quede desbloqueado de
    // inmediato -- sin esto tendria que esperar hasta el proximo refresh
    // (proactivo cada SESSION_REFRESH_INTERVAL_MINUTES) para dejar de
    // recibir el 403 de "debes cambiar tu contrasena".
    const token = firmarAccessToken({
      id: req.usuario.id,
      sid: req.usuario.sid,
      nombre: req.usuario.nombre,
      email: req.usuario.email,
      rol: req.usuario.rol,
      empresa_id: req.usuario.empresa_id,
      es_super_admin: req.usuario.es_super_admin,
      debe_cambiar_password: false,
      debe_activar_2fa: req.usuario.debe_activar_2fa,
    });

    res.json({ mensaje: 'Contrasena actualizada correctamente', token });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  login,
  verificar2FA,
  setup2FA,
  enable2FA,
  disable2FA,
  logout,
  refrescarToken,
  olvidoPassword,
  restablecerPassword,
  solicitarRecuperacion2FA,
  confirmarRecuperacion2FA,
  notificarIntentoFallido2FA,
  obtenerPista,
  sessionConfig,
  seleccionarEmpresa,
  misEmpresas,
  me,
  actualizarPerfil,
  cambiarPassword,
  solicitarCambioEmail,
  confirmarCambioEmail,
};
