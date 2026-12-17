const bcrypt = require('bcryptjs');
const { pool } = require('../config/db');
const { obtenerPolitica, validarPassword, generarPasswordSegunPolitica } = require('../utils/politicaPassword');
const { enviarCorreo, escaparHtml } = require('../utils/correo');
const { rechazoGestion, rechazoAsignar } = require('../utils/permisos');
const { INTENTOS, olvidarIntentos } = require('../utils/intentosLogin');
const { BLOQUEADO, cerrarSesionesDe } = require('../utils/accesoSesion');

// Estado de seguridad de la cuenta; bloqueado_hasta nulo = sin fecha.
const SEGURIDAD = `u.two_factor_enabled, u.exige_2fa, ${BLOQUEADO} as bloqueado, case when ${BLOQUEADO} then bloqueado_hasta end as bloqueado_hasta`;

// Cuenta de doctor sin enlazar con su ficha (doctores.usuario_id): entra, pero no
// ve ninguna cita. Se enlaza con "Invitar acceso" en Doctores.
const FALTA_FICHA = "(uer.rol = 'doctor' and not exists (select 1 from doctores d where d.usuario_id = u.id)) as falta_ficha_doctor";

// GET /api/usuarios  -> STAFF de la clinica activa, con su rol. El rol
// 'paciente' nunca aparece aqui -- esta pantalla es de gestion de staff,
// no del portal de pacientes (ver portalPaciente.controller.js); sin este
// filtro, alguien que ademas es paciente de su propia clinica saldria
// duplicado.
//
// Si quien consulta es super-admin, se agregan ademas las cuentas de
// super-admin "huerfanas": sin ningun rol de staff en NINGUNA clinica
// (ej. el super-admin inicial que crea bootstrapSuperAdmin.js,
// admin@clinica) -- de otra forma son invisibles sin importar cual sea
// la clinica activa. Aparecen con rol = null.
async function listar(req, res, next) {
  try {
    const huerfanos = req.usuario.es_super_admin
      ? `union all
         select u.id, u.nombre, u.email, u.telefono, u.acepta_whatsapp, u.activo, u.avatar, u.es_super_admin,
                u.acepta_correo_super_admin, null::text as rol, null::text as rol_nombre, u.created_at, ${SEGURIDAD}, ${INTENTOS}, false as falta_ficha_doctor
         from usuarios u
         where u.es_super_admin = true
           and not exists (select 1 from usuarios_empresas_rol x where x.usuario_id = u.id and x.rol <> 'paciente')`
      : '';
    const { rows } = await pool.query(
      `select u.id, u.nombre, u.email, u.telefono, u.acepta_whatsapp, u.activo, u.avatar, u.es_super_admin,
              u.acepta_correo_super_admin, uer.rol, r.nombre as rol_nombre, u.created_at, ${SEGURIDAD}, ${INTENTOS}, ${FALTA_FICHA}
       from usuarios u
       join usuarios_empresas_rol uer on uer.usuario_id = u.id
       join roles r on r.codigo = uer.rol
       where uer.empresa_id = $1 and uer.rol <> 'paciente'
       ${huerfanos}
       order by nombre`,
      [req.empresaId]
    );
    res.json(rows);
  } catch (err) { next(err); }
}

async function obtener(req, res, next) {
  try {
    const { rows } = await pool.query(
      `select u.id, u.nombre, u.email, u.telefono, u.acepta_whatsapp, u.activo, u.avatar, u.es_super_admin,
              u.acepta_correo_super_admin, uer.rol, r.nombre as rol_nombre, u.created_at, ${SEGURIDAD}
       from usuarios u
       join usuarios_empresas_rol uer on uer.usuario_id = u.id
       join roles r on r.codigo = uer.rol
       where u.id = $1 and uer.empresa_id = $2 and uer.rol <> 'paciente'`,
      [req.params.id, req.empresaId]
    );
    if (!rows[0]) return res.status(404).json({ mensaje: 'Usuario no encontrado en esta clinica' });
    res.json(rows[0]);
  } catch (err) { next(err); }
}

// GET /api/usuarios/buscar?email=...
async function buscarPorEmail(req, res, next) {
  try {
    const email = (req.query.email || '').trim();
    if (!email) return res.status(400).json({ mensaje: 'email es requerido' });

    const { rows } = await pool.query('select nombre from usuarios where email = $1', [email]);
    if (!rows[0]) return res.json({ existe: false });
    res.json({ existe: true, nombre: rows[0].nombre });
  } catch (err) { next(err); }
}

// POST /api/usuarios  { nombre, email, password, telefono, acepta_whatsapp, rol, activo, empresa_id?, es_super_admin?, acepta_correo_super_admin? }
async function crear(req, res, next) {
  try {
    const { nombre, email, password, telefono, acepta_whatsapp, rol, activo, empresa_id, es_super_admin, acepta_correo_super_admin, exige_2fa } = req.body;
    if (!email) return res.status(400).json({ mensaje: 'email es requerido' });
    const rolFinal = rol || 'recepcionista';
    const rechazo = await rechazoAsignar(req.usuario, rolFinal);
    if (rechazo) return res.status(403).json({ mensaje: rechazo });

    // es_super_admin es un permiso global (independiente de la clinica) --
    // solo otro super-admin puede otorgarlo, igual que solo un super-admin
    // puede elegir a que clinica va este usuario (empresa_id abajo). Un
    // admin normal que intente mandar este campo simplemente se ignora.
    const otorgarSuperAdmin = req.usuario.es_super_admin && es_super_admin === true;
    // Solo tiene sentido para un super-admin, y solo otro super-admin
    // puede cambiarselo a alguien mas -- mismo criterio que es_super_admin.
    const nuevaAceptaCorreo = req.usuario.es_super_admin && acepta_correo_super_admin !== undefined ? acepta_correo_super_admin : undefined;

    let empresaDestino = req.empresaId;
    if (req.usuario.es_super_admin && empresa_id) {
      const empresa = await pool.query('select id from empresas where id = $1 and activo = true', [empresa_id]);
      if (!empresa.rows[0]) return res.status(400).json({ mensaje: 'La clinica indicada no existe o esta inactiva' });
      empresaDestino = empresa_id;
    }

    const existente = await pool.query('select id from usuarios where email = $1', [email]);
    let usuarioId;

    if (existente.rows[0]) {
      usuarioId = existente.rows[0].id;
      if (otorgarSuperAdmin) {
        await pool.query('update usuarios set es_super_admin = true where id = $1', [usuarioId]);
      }
      if (nuevaAceptaCorreo !== undefined) {
        await pool.query('update usuarios set acepta_correo_super_admin = $1 where id = $2', [nuevaAceptaCorreo, usuarioId]);
      }
    } else {
      if (!nombre || !password) {
        return res.status(400).json({ mensaje: 'nombre y password son requeridos para un usuario nuevo' });
      }
      const erroresPassword = validarPassword(password, await obtenerPolitica());
      if (erroresPassword.length) return res.status(400).json({ mensaje: erroresPassword.join('. ') });
      const password_hash = await bcrypt.hash(password, 10);
      const { rows } = await pool.query(
        `insert into usuarios (nombre, email, password_hash, telefono, acepta_whatsapp, activo, debe_cambiar_password, es_super_admin, acepta_correo_super_admin, exige_2fa)
         values ($1,$2,$3,$4, coalesce($5, false), coalesce($6, true), true, $7, coalesce($8, true), $9) returning id`,
        [nombre, email, password_hash, telefono, acepta_whatsapp, activo, otorgarSuperAdmin, nuevaAceptaCorreo, exige_2fa === true]
      );
      usuarioId = rows[0].id;
    }

    // El rol aqui siempre es de staff, nunca 'paciente' (rechazoAsignar). Una cuenta
    // puede tener MAS de un rol de staff en la misma clinica (ej. admin Y
    // doctor -- ver uq_usuarios_empresas_rol_staff, incluye "rol" en la
    // clave unica) -- por eso ya no se hace upsert reemplazando el rol
    // anterior: si ya tenia ESE rol especifico no se duplica (on conflict
    // do nothing), si tenia uno distinto ahora simplemente se suma.
    await pool.query(
      `insert into usuarios_empresas_rol (usuario_id, empresa_id, rol)
       values ($1, $2, $3)
       on conflict (usuario_id, empresa_id, rol) where rol <> 'paciente' do nothing`,
      [usuarioId, empresaDestino, rolFinal]
    );

    const { rows: usuarioRows } = await pool.query(
      `select u.id, u.nombre, u.email, u.telefono, u.acepta_whatsapp, u.activo, u.avatar, u.es_super_admin, u.acepta_correo_super_admin, u.created_at, ${FALTA_FICHA}
       from usuarios u join usuarios_empresas_rol uer on uer.usuario_id = u.id and uer.empresa_id = $2 and uer.rol = $3 where u.id = $1`,
      [usuarioId, empresaDestino, rolFinal]
    );

    res.status(201).json({ ...usuarioRows[0], rol: rolFinal });
  } catch (err) { next(err); }
}

// PUT /api/usuarios/:id  { nombre, password, avatar, telefono, acepta_whatsapp, activo, rol, rol_actual?, es_super_admin?, acepta_correo_super_admin? }
// rol_actual: cual de sus roles de staff en esta clinica se esta
// editando -- solo hace falta si el usuario tiene mas de uno (ver
// uq_usuarios_empresas_rol_staff, ahora permite admin+doctor a la vez).
async function actualizar(req, res, next) {
  try {
    const { nombre, password, avatar, telefono, acepta_whatsapp, activo, rol, rol_actual, es_super_admin, acepta_correo_super_admin, exige_2fa } = req.body;

    const pertenece = await pool.query(
      "select 1 from usuarios_empresas_rol where usuario_id = $1 and empresa_id = $2 and rol <> 'paciente'",
      [req.params.id, req.empresaId]
    );
    // Un super-admin ademas puede editar una cuenta de super-admin
    // "huerfana" (sin ningun rol de staff en NINGUNA clinica, ver
    // listar() arriba) aunque no tenga rol en la clinica activa -- para
    // cualquier otro usuario que no pertenezca a esta clinica, se sigue
    // respondiendo 404 (evita editar staff de OTRA clinica desde aca).
    let esHuerfanoGlobal = false;
    if (!pertenece.rows[0]) {
      if (!req.usuario.es_super_admin) return res.status(404).json({ mensaje: 'Usuario no encontrado en esta clinica' });
      const tieneAlgunRol = await pool.query(
        "select 1 from usuarios_empresas_rol where usuario_id = $1 and rol <> 'paciente'",
        [req.params.id]
      );
      if (tieneAlgunRol.rows[0]) return res.status(404).json({ mensaje: 'Usuario no encontrado en esta clinica' });
      esHuerfanoGlobal = true;
    }

    const rechazo = await rechazoGestion(req.usuario, req.params.id);
    if (rechazo) return res.status(403).json({ mensaje: rechazo });
    if (activo === false && req.params.id === req.usuario.id) return res.status(400).json({ mensaje: 'No puedes desactivar tu propia cuenta' });

    if (password) {
      const erroresPassword = validarPassword(password, await obtenerPolitica());
      if (erroresPassword.length) return res.status(400).json({ mensaje: erroresPassword.join('. ') });
    }
    const password_hash = password ? await bcrypt.hash(password, 10) : null;
    // es_super_admin es un permiso global -- solo otro super-admin puede
    // otorgarlo o quitarlo; un admin normal que lo mande se ignora
    // silenciosamente (coalesce deja el valor actual sin tocar).
    const nuevoSuperAdmin = req.usuario.es_super_admin && es_super_admin !== undefined ? es_super_admin : null;
    // Solo tiene sentido para un super-admin, y solo otro super-admin
    // puede cambiarselo a alguien mas -- mismo criterio que es_super_admin.
    const nuevaAceptaCorreo = req.usuario.es_super_admin && acepta_correo_super_admin !== undefined ? acepta_correo_super_admin : null;
    // Si un admin le pone una contrasena nueva a otro usuario (reset), esa
    // contrasena es temporal -- la conoce el admin, no la eligio el
    // usuario, asi que se le exige cambiarla en su siguiente login.
    await pool.query(
      `update usuarios set
         nombre = coalesce($1, nombre),
         avatar = coalesce($2, avatar),
         telefono = coalesce($3, telefono),
         acepta_whatsapp = coalesce($4, acepta_whatsapp),
         activo = coalesce($5, activo),
         password_hash = coalesce($6, password_hash),
         debe_cambiar_password = case when $6::text is not null then true else debe_cambiar_password end,
         es_super_admin = coalesce($8, es_super_admin),
         acepta_correo_super_admin = coalesce($9, acepta_correo_super_admin),
         exige_2fa = coalesce($10, exige_2fa)
       where id = $7`,
      [nombre, avatar, telefono, acepta_whatsapp, activo, password_hash, req.params.id, nuevoSuperAdmin, nuevaAceptaCorreo, typeof exige_2fa === 'boolean' ? exige_2fa : null]
    );
    if (activo === false) await cerrarSesionesDe(req.params.id, 'usuario_desactivado');

    if (rol && !esHuerfanoGlobal) {
      // Si tiene mas de un rol de staff aca (ej. admin Y doctor), hace
      // falta saber cual de los dos se esta editando -- sin eso, un
      // update "a ciegas" cambiaria AMBAS filas al mismo rol nuevo y
      // chocaria contra la restriccion unica (dos filas identicas).
      const filasStaff = await pool.query(
        "select rol from usuarios_empresas_rol where usuario_id = $1 and empresa_id = $2 and rol <> 'paciente'",
        [req.params.id, req.empresaId]
      );
      if (filasStaff.rows.length > 1 && !rol_actual) {
        return res.status(400).json({ mensaje: 'Este usuario tiene mas de un rol de staff en esta clinica -- especifica cual rol estas editando (rol_actual).' });
      }
      const rolObjetivo = rol_actual || filasStaff.rows[0]?.rol;
      if (rolObjetivo && rolObjetivo !== rol) {
        const noAsignable = await rechazoAsignar(req.usuario, rol);
        if (noAsignable) return res.status(403).json({ mensaje: noAsignable });
        await pool.query(
          'update usuarios_empresas_rol set rol = $1 where usuario_id = $2 and empresa_id = $3 and rol = $4',
          [rol, req.params.id, req.empresaId, rolObjetivo]
        );
        // Que vuelva a entrar con el rol nuevo, no con el que tenia.
        if (req.params.id !== req.usuario.id) await cerrarSesionesDe(req.params.id, 'cambio_de_rol', { empresaId: req.empresaId, rol: rolObjetivo });
      }
    }

    // Si tiene mas de un rol de staff, se devuelve puntualmente la fila que
    // se acaba de editar (el nuevo valor de "rol") en vez de una fila
    // arbitraria entre las que tenga.
    const { rows } = esHuerfanoGlobal
      ? await pool.query(
          `select u.id, u.nombre, u.email, u.telefono, u.acepta_whatsapp, u.activo, u.avatar, u.es_super_admin,
                  u.acepta_correo_super_admin, null::text as rol, u.created_at, ${SEGURIDAD}
           from usuarios u where u.id = $1`,
          [req.params.id]
        )
      : await pool.query(
          `select u.id, u.nombre, u.email, u.telefono, u.acepta_whatsapp, u.activo, u.avatar, u.es_super_admin,
                  u.acepta_correo_super_admin, uer.rol, u.created_at, ${SEGURIDAD}, ${FALTA_FICHA}
           from usuarios u
           join usuarios_empresas_rol uer on uer.usuario_id = u.id
           where u.id = $1 and uer.empresa_id = $2 and uer.rol <> 'paciente' ${rol ? 'and uer.rol = $3' : ''}`,
          rol ? [req.params.id, req.empresaId, rol] : [req.params.id, req.empresaId]
        );
    res.json(rows[0]);
  } catch (err) { next(err); }
}

// DELETE /api/usuarios/:id?rol=admin -> quita al usuario del STAFF de la
// clinica activa. Si ademas es paciente de esta clinica, ese acceso NO se
// toca (son cosas independientes -- dejar de trabajar ahi no le quita su
// portal de paciente). ?rol= indica cual rol de staff quitar -- solo hace
// falta si tiene mas de uno (ej. admin Y doctor); sin eso se quitarian
// TODOS sus roles de staff de un tiron.
async function eliminar(req, res, next) {
  try {
    const rolAQuitar = req.query.rol;
    const filasStaff = await pool.query(
      "select rol from usuarios_empresas_rol where usuario_id = $1 and empresa_id = $2 and rol <> 'paciente'",
      [req.params.id, req.empresaId]
    );
    if (filasStaff.rows.length > 1 && !rolAQuitar) {
      return res.status(400).json({ mensaje: 'Este usuario tiene mas de un rol de staff en esta clinica -- especifica cual rol estas quitando (?rol=).' });
    }
    const rechazo = await rechazoGestion(req.usuario, req.params.id);
    if (rechazo) return res.status(403).json({ mensaje: rechazo });

    const condicion = rolAQuitar ? 'and rol = $3' : "and rol <> 'paciente'";
    const valores = rolAQuitar ? [req.params.id, req.empresaId, rolAQuitar] : [req.params.id, req.empresaId];
    const { rowCount } = await pool.query(
      `delete from usuarios_empresas_rol where usuario_id = $1 and empresa_id = $2 ${condicion}`,
      valores
    );
    if (!rowCount) return res.status(404).json({ mensaje: 'Usuario no encontrado en esta clinica' });
    await cerrarSesionesDe(req.params.id, 'acceso_revocado', { empresaId: req.empresaId, rol: rolAQuitar || filasStaff.rows[0]?.rol });
    res.status(204).send();
  } catch (err) { next(err); }
}

// POST /api/usuarios/:id/resetear-password -- genera un password nuevo
// (segun la politica activa, no solo el minimo) y lo envia por correo al
// usuario; nunca se devuelve en la respuesta. El correo se envia ANTES
// de guardar el cambio: si el envio falla, la contrasena actual no se
// toca (evita dejar al usuario sin acceso y sin saber la clave nueva).
async function resetearPassword(req, res, next) {
  try {
    const { rows } = await pool.query(
      `select u.id, u.nombre, u.email from usuarios u
       join usuarios_empresas_rol uer on uer.usuario_id = u.id
       where u.id = $1 and uer.empresa_id = $2 and uer.rol <> 'paciente'`,
      [req.params.id, req.empresaId]
    );
    let usuario = rows[0];
    // Mismo bypass que actualizar(): un super-admin puede resetear la
    // contrasena de una cuenta de super-admin huerfana (sin rol de staff
    // en ninguna clinica) aunque no pertenezca a la clinica activa.
    if (!usuario && req.usuario.es_super_admin) {
      const tieneAlgunRol = await pool.query(
        "select 1 from usuarios_empresas_rol where usuario_id = $1 and rol <> 'paciente'",
        [req.params.id]
      );
      if (!tieneAlgunRol.rows[0]) {
        const global = await pool.query('select id, nombre, email from usuarios where id = $1', [req.params.id]);
        usuario = global.rows[0];
      }
    }
    if (!usuario) return res.status(404).json({ mensaje: 'Usuario no encontrado en esta clinica' });
    const rechazo = await rechazoGestion(req.usuario, usuario.id);
    if (rechazo) return res.status(403).json({ mensaje: rechazo });

    const politica = await obtenerPolitica();
    const passwordTemporal = generarPasswordSegunPolitica(politica);
    const password_hash = await bcrypt.hash(passwordTemporal, 10);

    const empresaRes = await pool.query('select nombre from empresas where id = $1', [req.empresaId]);
    const empresaNombre = empresaRes.rows[0]?.nombre || 'la clinica';
    const enlace = `${process.env.CORS_ORIGIN || 'http://localhost:4201'}/login`;

    try {
      await enviarCorreo({
        destinatario: usuario.email,
        asunto: `Tu contrasena fue restablecida - ${empresaNombre}`,
        texto: `Hola ${usuario.nombre},\n\nUn administrador de ${empresaNombre} restablecio tu contrasena.\n\nUsuario: ${usuario.email}\nContrasena temporal: ${passwordTemporal}\n\nIngresa aqui: ${enlace}\n\nPor seguridad, se te pedira cambiar esta contrasena la primera vez que inicies sesion.`,
        html: `<p>Hola ${escaparHtml(usuario.nombre)},</p><p>Un administrador de ${escaparHtml(empresaNombre)} restablecio tu contrasena.</p><p>Usuario: ${escaparHtml(usuario.email)}<br>Contrasena temporal: <code style="font-size:16px;font-weight:bold;">${escaparHtml(passwordTemporal)}</code></p><p>Ingresa aqui: <a href="${enlace}">${enlace}</a></p><p>Por seguridad, se te pedira cambiar esta contrasena la primera vez que inicies sesion.</p>`,
      });
    } catch (err) {
      return res.status(502).json({ mensaje: 'No se pudo enviar el correo con la nueva contrasena. Intenta de nuevo.' });
    }

    await pool.query(
      'update usuarios set password_hash = $1, debe_cambiar_password = true where id = $2',
      [password_hash, usuario.id]
    );
    await olvidarIntentos(usuario.id);

    res.json({ mensaje: `Se envio una nueva contrasena al correo ${usuario.email}` });
  } catch (err) { next(err); }
}

const BLOQUEO_MAX_MINUTOS = 60 * 24 * 365;

// PUT /api/usuarios/:id/bloqueo  { bloquear: true, minutos: number | null } | { bloquear: false }
// minutos null = hasta que alguien lo desbloquee. Se bloquea a la persona, no
// a su rol en una clinica: pierde el acceso en todas y se cierran sus sesiones.
async function cambiarBloqueo(req, res, next) {
  try {
    const { id } = req.params;
    const { bloquear, minutos = null } = req.body || {};
    if (typeof bloquear !== 'boolean') return res.status(400).json({ mensaje: 'bloquear debe ser true o false' });
    if (minutos !== null && (!Number.isInteger(minutos) || minutos < 1 || minutos > BLOQUEO_MAX_MINUTOS)) {
      return res.status(400).json({ mensaje: 'El tiempo de bloqueo debe ser de 1 minuto a 1 año' });
    }
    if (id === req.usuario.id) return res.status(400).json({ mensaje: 'No puedes bloquearte a ti mismo' });
    // Personal de esta clinica; el super-admin, ademas, las cuentas sin clinica que ve en la lista.
    const { rows: visible } = await pool.query(
      `select 1 from usuarios u where u.id = $1 and (
         exists (select 1 from usuarios_empresas_rol x where x.usuario_id = u.id and x.empresa_id = $2 and x.rol <> 'paciente')
         or ($3 and u.es_super_admin and not exists (select 1 from usuarios_empresas_rol x where x.usuario_id = u.id and x.rol <> 'paciente')))`,
      [id, req.empresaId, !!req.usuario.es_super_admin]
    );
    if (!visible[0]) return res.status(404).json({ mensaje: 'Usuario no encontrado en esta clinica' });
    const rechazo = await rechazoGestion(req.usuario, id);
    if (rechazo) return res.status(403).json({ mensaje: rechazo });

    const { rows } = await pool.query(
      `update usuarios u set bloqueado_en = case when $2 then now() end,
         bloqueado_hasta = case when $2 then now() + make_interval(mins => $3::int) end
       where u.id = $1 returning u.id, ${SEGURIDAD}`,
      [id, bloquear, minutos]
    );
    if (bloquear) await cerrarSesionesDe(id, 'usuario_bloqueado');
    else await olvidarIntentos(id);
    res.json(rows[0]);
  } catch (err) { next(err); }
}

module.exports = { listar, obtener, crear, actualizar, eliminar, buscarPorEmail, resetearPassword, cambiarBloqueo };
