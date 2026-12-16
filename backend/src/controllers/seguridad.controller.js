const { pool } = require('../config/db');
const { ACCIONES, MODULOS, TODOS, olvidarPermisos, permisosDeSesion, puedeGestionarRol } = require('../utils/permisos');

// Roles y permisos: comunes a todas las clinicas, los edita el super-admin.

const COLUMNAS = 'r.codigo, r.nombre, r.es_sistema, r.activo, r.exige_2fa';
// 'super' no es un rol de la tabla, pero se usa como nombre en la guia.
const RESERVADOS = ['super', 'super_admin'];

const codigoDe = (texto) => String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+|_+$/g, '').slice(0, 40).replace(/_+$/, '');

function nombreDe(valor) {
  const nombre = String(valor || '').trim().replace(/\s+/g, ' ');
  return nombre.length >= 2 && nombre.length <= 60 ? nombre : null;
}

const repetido = (err, res, next) => (err.code === '23505' ? res.status(409).json({ mensaje: 'Ya existe un rol con ese nombre' }) : next(err));

async function rolDe(codigo) {
  const { rows } = await pool.query(`select ${COLUMNAS} from roles r where r.codigo = $1`, [codigo]);
  return rows[0];
}

// GET /api/seguridad/mis-permisos -- { rol_nombre, permisos: ['citas.ver', ...] } de la sesion.
async function misPermisos(req, res, next) {
  try {
    const [permisos, rol] = await Promise.all([permisosDeSesion(req.usuario), req.usuario.rol ? rolDe(req.usuario.rol) : null]);
    res.json({ rol_nombre: rol?.nombre || null, permisos: [...permisos] });
  } catch (err) { next(err); }
}

// GET /api/seguridad/roles-asignables -- los que la sesion puede dar al personal.
async function rolesAsignables(req, res, next) {
  try {
    const { rows } = await pool.query("select codigo, nombre from roles where activo and codigo <> 'paciente' order by es_sistema desc, nombre");
    const puede = await Promise.all(rows.map((r) => puedeGestionarRol(req.usuario, r.codigo)));
    res.json(rows.filter((_, i) => puede[i]));
  } catch (err) { next(err); }
}

// GET /api/seguridad/catalogo
function catalogo(req, res) { res.json({ modulos: MODULOS, acciones: ACCIONES }); }

// GET /api/seguridad/roles -- con sus permisos y cuantas personas lo tienen.
async function listar(req, res, next) {
  try {
    const { rows } = await pool.query(
      `select ${COLUMNAS},
              (select count(distinct x.usuario_id)::int from usuarios_empresas_rol x where x.rol = r.codigo) as usuarios,
              array(select p.modulo || '.' || p.accion from rol_permisos p where p.rol = r.codigo) as permisos
       from roles r order by r.es_sistema desc, r.nombre`
    );
    res.json(rows.map((r) => ({ ...r, permisos: r.permisos.filter((p) => TODOS.has(p)) })));
  } catch (err) { next(err); }
}

// POST /api/seguridad/roles { nombre, copiar_de? } -- el codigo sale del nombre y no cambia.
async function crear(req, res, next) {
  try {
    const nombre = nombreDe(req.body?.nombre);
    const codigo = codigoDe(nombre);
    if (!nombre || codigo.length < 2) return res.status(400).json({ mensaje: 'El nombre debe tener entre 2 y 60 caracteres y empezar con una letra' });
    if (RESERVADOS.includes(codigo)) return res.status(400).json({ mensaje: 'Ese nombre está reservado' });
    const origen = req.body?.copiar_de || null;
    if (origen && (origen === 'paciente' || !(await rolDe(origen)))) return res.status(400).json({ mensaje: 'El rol del que se copia no existe' });
    // Una sola sentencia: o se crea con sus permisos o no se crea.
    await pool.query(
      `with nuevo as (insert into roles (codigo, nombre) values ($1, $2) returning codigo)
       insert into rol_permisos (rol, modulo, accion)
       select nuevo.codigo, p.modulo, p.accion from nuevo join rol_permisos p on p.rol = $3`,
      [codigo, nombre, origen]
    );
    olvidarPermisos();
    res.status(201).json(await rolDe(codigo));
  } catch (err) { repetido(err, res, next); }
}

// PUT /api/seguridad/roles/:codigo { nombre?, activo? }
async function actualizar(req, res, next) {
  try {
    const rol = await rolDe(req.params.codigo);
    if (!rol) return res.status(404).json({ mensaje: 'Rol no encontrado' });
    const { activo } = req.body || {};
    const nombre = req.body?.nombre === undefined ? rol.nombre : nombreDe(req.body.nombre);
    if (!nombre) return res.status(400).json({ mensaje: 'El nombre debe tener entre 2 y 60 caracteres' });
    if (activo !== undefined && typeof activo !== 'boolean') return res.status(400).json({ mensaje: 'activo debe ser true o false' });
    if (rol.es_sistema && activo === false) return res.status(400).json({ mensaje: 'Un rol del sistema no se puede desactivar' });
    await pool.query('update roles set nombre = $2, activo = coalesce($3, activo) where codigo = $1', [rol.codigo, nombre, activo ?? null]);
    olvidarPermisos();
    res.json(await rolDe(rol.codigo));
  } catch (err) { repetido(err, res, next); }
}

// DELETE /api/seguridad/roles/:codigo { password }
async function eliminar(req, res, next) {
  try {
    const rol = await rolDe(req.params.codigo);
    if (!rol) return res.status(404).json({ mensaje: 'Rol no encontrado' });
    if (rol.es_sistema) return res.status(400).json({ mensaje: 'Un rol del sistema no se puede eliminar' });
    await pool.query('delete from roles where codigo = $1', [rol.codigo]);
    olvidarPermisos();
    res.status(204).send();
  } catch (err) {
    if (err.code === '23503') return res.status(409).json({ mensaje: 'Hay usuarios con este rol. Cámbiales el rol o desactívalo.' });
    next(err);
  }
}

// PUT /api/seguridad/roles/:codigo/permisos { permisos: ['citas.ver', ...], exige_2fa }
// Reemplaza todos los permisos del rol.
async function guardarPermisos(req, res, next) {
  const { permisos, exige_2fa } = req.body || {};
  if (!Array.isArray(permisos) || typeof exige_2fa !== 'boolean') return res.status(400).json({ mensaje: 'permisos y exige_2fa son requeridos' });
  const unicos = [...new Set(permisos)];
  if (unicos.some((p) => !TODOS.has(p))) return res.status(400).json({ mensaje: 'Hay un permiso que no existe' });
  // Sin "ver" no se llega a la pantalla (los horarios no tienen: van dentro de Doctores y del perfil).
  const sinVer = MODULOS.find((m) => m.acciones.includes('ver') && !unicos.includes(`${m.codigo}.ver`) && unicos.some((p) => p.startsWith(`${m.codigo}.`)));
  if (sinVer) return res.status(400).json({ mensaje: `${sinVer.nombre}: para dar otro permiso también hay que dar "Ver"` });
  let cliente;
  try {
    const rol = await rolDe(req.params.codigo);
    if (!rol) return res.status(404).json({ mensaje: 'Rol no encontrado' });
    if (rol.codigo === 'paciente' && unicos.length) return res.status(400).json({ mensaje: 'El paciente solo usa su portal' });
    cliente = await pool.connect();
    await cliente.query('begin');
    await cliente.query('update roles set exige_2fa = $2 where codigo = $1', [rol.codigo, exige_2fa]);
    await cliente.query('delete from rol_permisos where rol = $1', [rol.codigo]);
    await cliente.query(
      "insert into rol_permisos (rol, modulo, accion) select $1, split_part(p, '.', 1), split_part(p, '.', 2) from unnest($2::text[]) as p",
      [rol.codigo, unicos]
    );
    await cliente.query('commit');
    olvidarPermisos();
    res.json({ permisos: unicos, exige_2fa });
  } catch (err) {
    await cliente?.query('rollback').catch(() => {});
    next(err);
  } finally { cliente?.release(); }
}

module.exports = { misPermisos, rolesAsignables, catalogo, listar, crear, actualizar, eliminar, guardarPermisos };
