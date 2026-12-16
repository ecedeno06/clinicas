const { pool } = require('../config/db');
const { DOCUMENTOS, CONSENTIMIENTOS, vigente, versionesVigentes, versionNueva, sanitizar } = require('../utils/textosLegales');
const { ipCliente } = require('../utils/logs');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CONTENIDO = 300000;
const quien = (req) => `${req.usuario.nombre || ''} <${req.usuario.email || ''}>`.slice(0, 200);

const EDITABLES = [...DOCUMENTOS, ...CONSENTIMIENTOS];
const documentoValido = (req, res, validos = EDITABLES) => {
  if (validos.includes(req.params.documento)) return true;
  res.status(404).json({ mensaje: 'Ese documento no existe' });
  return false;
};

// Documentos cuya version vigente el usuario no ha aceptado.
async function pendientesDe(usuarioId) {
  const versiones = await versionesVigentes();
  const { rows } = await pool.query(
    'select documento, version from aceptaciones_legales where usuario_id = $1 and anulada_en is null',
    [usuarioId]
  );
  return DOCUMENTOS
    .filter((d) => !rows.some((r) => r.documento === d && r.version === versiones[d]))
    .map((documento) => ({ documento, version: versiones[documento] }));
}

// GET /api/legales/publico/:documento (sin sesion) -- paginas /terminos y /privacidad.
async function publico(req, res, next) {
  try {
    if (!documentoValido(req, res, DOCUMENTOS)) return;
    res.json(await vigente(req.params.documento));
  } catch (err) { next(err); }
}

// GET /api/legales/estado -- que le falta aceptar a la sesion.
async function estado(req, res, next) {
  try {
    if (req.usuario.parcial) return res.status(403).json({ mensaje: 'Selecciona una clinica primero' });
    res.json({ pendientes: await pendientesDe(req.usuario.id) });
  } catch (err) { next(err); }
}

// POST /api/legales/aceptar { versiones: { terminos?, privacidad? }, datos_sensibles, transferencia_internacional }
// Idempotente. Las versiones son las que el usuario tuvo a la vista: si se
// publico otra mientras leia, 409 con lo que ahora falta.
async function aceptar(req, res, next) {
  try {
    if (req.usuario.parcial) return res.status(403).json({ mensaje: 'Selecciona una clinica primero' });
    const { versiones, datos_sensibles, transferencia_internacional } = req.body || {};
    const pendientes = await pendientesDe(req.usuario.id);
    if (pendientes.some((p) => versiones?.[p.documento] !== p.version)) {
      return res.status(409).json({ mensaje: 'El texto cambio mientras lo leias: revisa la version vigente y acepta de nuevo', pendientes });
    }
    if (pendientes.some((p) => p.documento === 'privacidad') && (datos_sensibles !== true || transferencia_internacional !== true)) {
      return res.status(400).json({ mensaje: 'Debes dar los consentimientos de la politica de privacidad para continuar' });
    }
    if (pendientes.length) {
      const valores = [req.usuario.id, ipCliente(req) || null, String(req.get('user-agent') || '').slice(0, 300) || null];
      const filas = pendientes.map((p) => {
        valores.push(p.documento, p.version, p.documento === 'privacidad' ? true : null);
        const n = valores.length;
        return `($1, $${n - 2}, $${n - 1}, $${n}::boolean, $${n}::boolean, $2, $3)`;
      });
      await pool.query(
        `insert into aceptaciones_legales (usuario_id, documento, version, datos_sensibles, transferencia_internacional, ip, navegador)
         values ${filas.join(', ')}
         on conflict (usuario_id, documento, version) where anulada_en is null do nothing`,
        valores
      );
    }
    res.json({ pendientes: [] });
  } catch (err) { next(err); }
}

// GET /api/legales/aceptaciones (super-admin) -- todos los usuarios con sus
// clinicas y todas sus aceptaciones (tambien las anuladas y anteriores).
async function listarAceptaciones(req, res, next) {
  try {
    const [versiones, { rows: usuarios }] = await Promise.all([
      versionesVigentes(),
      pool.query(
        `select u.id, u.nombre, u.email, u.activo, u.es_super_admin,
                coalesce((select json_agg(json_build_object('empresa_nombre', e.nombre, 'rol', uer.rol) order by e.nombre, uer.rol)
                          from usuarios_empresas_rol uer join empresas e on e.id = uer.empresa_id
                          where uer.usuario_id = u.id), '[]') as clinicas,
                coalesce((select json_agg(json_build_object(
                            'id', a.id, 'documento', a.documento, 'version', a.version, 'created_at', a.created_at,
                            'datos_sensibles', a.datos_sensibles, 'transferencia_internacional', a.transferencia_internacional,
                            'ip', a.ip, 'navegador', a.navegador, 'anulada_en', a.anulada_en, 'anulada_por', a.anulada_por
                          ) order by a.created_at desc)
                          from aceptaciones_legales a where a.usuario_id = u.id), '[]') as aceptaciones
         from usuarios u order by u.nombre`
      ),
    ]);
    res.json({ versiones, usuarios });
  } catch (err) { next(err); }
}

// POST /api/legales/aceptaciones/pendiente { usuario_ids, password } (super-admin)
// Vuelve a pedir la aceptacion: anula las vigentes sin borrarlas.
async function ponerPendiente(req, res, next) {
  try {
    const ids = Array.isArray(req.body?.usuario_ids) ? [...new Set(req.body.usuario_ids.map(String))].filter((x) => UUID.test(x)) : [];
    if (!ids.length) return res.status(400).json({ mensaje: 'Elige al menos un usuario' });
    const { rowCount } = await pool.query(
      `update aceptaciones_legales set anulada_en = now(), anulada_por = $2
       where usuario_id = any($1::uuid[]) and anulada_en is null`,
      [ids, quien(req)]
    );
    res.json({ anuladas: rowCount });
  } catch (err) { next(err); }
}

// GET /api/legales/textos/:documento (super-admin) -- borrador, vigente e historial.
async function verTextos(req, res, next) {
  try {
    if (!documentoValido(req, res)) return;
    const { documento } = req.params;
    const [actual, { rows }] = await Promise.all([
      vigente(documento),
      pool.query(
        `select id, estado, version, editado_por, publicado_por, publicado_en, updated_at,
                case when estado = 'borrador' then contenido end as contenido
         from textos_legales where documento = $1 order by publicado_en desc`,
        [documento]
      ),
    ]);
    res.json({
      vigente: actual,
      borrador: rows.find((r) => r.estado === 'borrador') || null,
      publicadas: rows.filter((r) => r.estado === 'publicada').map(({ contenido, ...r }) => r),
    });
  } catch (err) { next(err); }
}

// GET /api/legales/versiones/:id (super-admin) -- el texto de una version publicada.
async function verVersion(req, res, next) {
  try {
    const { rows } = UUID.test(req.params.id)
      ? await pool.query(`select documento, version, contenido, publicado_en from textos_legales where id = $1 and estado = 'publicada'`, [req.params.id])
      : { rows: [] };
    if (!rows[0]) return res.status(404).json({ mensaje: 'No existe esa version' });
    res.json(rows[0]);
  } catch (err) { next(err); }
}

// PUT /api/legales/textos/:documento { contenido } (super-admin) -- no afecta a nadie hasta publicar.
async function guardarBorrador(req, res, next) {
  try {
    if (!documentoValido(req, res)) return;
    const bruto = String(req.body?.contenido ?? '');
    if (bruto.length > MAX_CONTENIDO) return res.status(400).json({ mensaje: 'El texto es demasiado largo' });
    const contenido = sanitizar(bruto);
    if (!contenido.replace(/<[^>]*>|&nbsp;/g, '').trim()) return res.status(400).json({ mensaje: 'El texto no puede quedar vacio' });
    await pool.query(
      `insert into textos_legales (documento, estado, contenido, editado_por) values ($1, 'borrador', $2, $3)
       on conflict (documento) where estado = 'borrador'
       do update set contenido = excluded.contenido, editado_por = excluded.editado_por`,
      [req.params.documento, contenido, quien(req)]
    );
    res.json({ contenido });
  } catch (err) { next(err); }
}

// DELETE /api/legales/textos/:documento (super-admin) -- descarta el borrador.
async function descartarBorrador(req, res, next) {
  try {
    if (!documentoValido(req, res)) return;
    await pool.query(`delete from textos_legales where documento = $1 and estado = 'borrador'`, [req.params.documento]);
    res.status(204).end();
  } catch (err) { next(err); }
}

// POST /api/legales/textos/:documento/publicar { password } (super-admin)
// El borrador pasa a ser la version vigente: todos deben volver a aceptarla (en
// telemedicina y grabacion, solo el paciente que quiera autorizarla).
async function publicar(req, res, next) {
  try {
    if (!documentoValido(req, res)) return;
    const { documento } = req.params;
    const version = await versionNueva(documento);
    const { rows } = await pool.query(
      `update textos_legales set estado = 'publicada', version = $2, publicado_por = $3, publicado_en = now()
       where documento = $1 and estado = 'borrador' returning version`,
      [documento, version, quien(req)]
    );
    if (!rows[0]) return res.status(400).json({ mensaje: 'No hay un borrador para publicar: guarda primero los cambios' });
    res.json({ version });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ mensaje: 'Se publico otra version al mismo tiempo: recarga la pantalla' });
    next(err);
  }
}

module.exports = { publico, estado, aceptar, listarAceptaciones, ponerPendiente, verTextos, verVersion, guardarBorrador, descartarBorrador, publicar };
