const { pool } = require('../config/db');

// Catalogo de lo que se puede permitir. Vive en el codigo porque cada modulo
// existe solo si hay pantallas y rutas que lo usan; que rol tiene que, en
// cambio, esta en la tabla rol_permisos y se edita en Roles y permisos.
// Al agregar un modulo: ponerlo aqui, usar requirePermiso('<modulo>.<accion>')
// en sus rutas y darselo a 'admin' en la migracion.
const ACCIONES = [
  { codigo: 'ver', nombre: 'Ver' },
  { codigo: 'crear', nombre: 'Crear' },
  { codigo: 'editar', nombre: 'Editar' },
  { codigo: 'eliminar', nombre: 'Eliminar' },
  { codigo: 'acceso', nombre: 'Dar acceso', nota: 'Invitar, quitar el acceso y restablecer la contraseña' },
  { codigo: 'datos_acceso', nombre: 'Correo y autorización', nota: 'Cambiar el correo de acceso y pedir la autorización de datos' },
  { codigo: 'bloquear', nombre: 'Bloquear', nota: 'Bloquear y desbloquear usuarios' },
];
const CRUD = ['ver', 'crear', 'editar', 'eliminar'];
const MODULOS = [
  { codigo: 'dashboard', nombre: 'Resumen', grupo: 'Atención', acciones: ['ver'], nota: 'Incluye las citas y los pacientes del día' },
  { codigo: 'citas', nombre: 'Citas', grupo: 'Atención', acciones: CRUD, nota: 'Incluye buscar pacientes para agendar' },
  { codigo: 'solicitudes', nombre: 'Solicitudes de cita', grupo: 'Atención', acciones: ['ver', 'editar'], nota: 'Las que llegan por la página pública. Editar: aceptar y rechazar' },
  { codigo: 'signos_vitales', nombre: 'Signos vitales', grupo: 'Atención', acciones: ['ver', 'crear', 'editar'] },
  { codigo: 'historia_clinica', nombre: 'Consulta, recetas y laboratorio', grupo: 'Atención', acciones: CRUD },
  { codigo: 'pacientes', nombre: 'Pacientes', grupo: 'Pacientes', acciones: [...CRUD, 'acceso', 'datos_acceso'] },
  { codigo: 'antecedentes', nombre: 'Antecedentes', grupo: 'Pacientes', acciones: CRUD },
  { codigo: 'historial', nombre: 'Historial del paciente', grupo: 'Pacientes', acciones: ['ver'], nota: 'Consultas, diagnósticos y recetas anteriores' },
  { codigo: 'doctores', nombre: 'Doctores', grupo: 'Clínica', acciones: [...CRUD, 'acceso'] },
  { codigo: 'horarios', nombre: 'Horarios de doctores', grupo: 'Clínica', acciones: ['crear', 'editar', 'eliminar'], nota: 'Un doctor solo cambia el suyo' },
  { codigo: 'especialidades', nombre: 'Especialidades', grupo: 'Clínica', acciones: CRUD },
  { codigo: 'sucursales', nombre: 'Sucursales', grupo: 'Clínica', acciones: ['ver', 'crear', 'editar'] },
  { codigo: 'examenes', nombre: 'Exámenes de laboratorio', grupo: 'Clínica', acciones: CRUD, nota: 'El catálogo, no las órdenes' },
  { codigo: 'campanas', nombre: 'Campañas', grupo: 'Gestión', acciones: ['ver', 'crear', 'editar'] },
  { codigo: 'reportes', nombre: 'Reportes', grupo: 'Gestión', acciones: ['ver'] },
  { codigo: 'accesos', nombre: 'Consultas a fichas', grupo: 'Gestión', acciones: ['ver'], nota: 'Quién vio los datos de cada paciente' },
  { codigo: 'usuarios', nombre: 'Usuarios', grupo: 'Gestión', acciones: [...CRUD, 'bloquear'] },
];
const TODOS = new Set(MODULOS.flatMap((m) => m.acciones.map((a) => `${m.codigo}.${a}`)));

// Permisos por rol, en memoria. Se olvidan al guardar y vencen solos por si se
// cambian por SQL.
const CACHE_MS = 60 * 1000;
let cache = new Map();
function olvidarPermisos() { cache = new Map(); }

async function permisosDeRol(rol) {
  if (!rol) return new Set();
  const guardado = cache.get(rol);
  if (guardado && guardado.vence > Date.now()) return guardado.permisos;
  const actual = cache;
  const { rows } = await pool.query(
    'select p.modulo, p.accion from rol_permisos p join roles r on r.codigo = p.rol where p.rol = $1 and r.activo',
    [rol]
  );
  const permisos = new Set(rows.map((p) => `${p.modulo}.${p.accion}`).filter((p) => TODOS.has(p)));
  actual.set(rol, { permisos, vence: Date.now() + CACHE_MS });
  return permisos;
}

// El super-admin que entra como administrador puede todo. Si eligio entrar con
// otro de sus roles (ej. doctor), vale lo de ese rol.
const puedeTodo = (u) => !!u?.es_super_admin && (!u.rol || u.rol === 'admin');

const permisosDeSesion = async (u) => (puedeTodo(u) ? TODOS : permisosDeRol(u?.rol));

// Alcanza con uno de los permisos ('modulo.accion').
async function tienePermiso(u, ...permisos) {
  const tiene = await permisosDeSesion(u);
  return permisos.some((p) => tiene.has(p));
}

// ---------- Quien puede gestionar a quien ----------

// Nadie da, ni toca en otra persona, un rol con mas permisos que el propio:
// con "Usuarios" bastaria para volverse administrador.
async function puedeGestionarRol(u, rol) {
  if (u.es_super_admin || u.rol === 'admin') return true;
  if (rol === 'admin') return false;
  const propios = await permisosDeSesion(u);
  return [...await permisosDeRol(rol)].every((p) => propios.has(p));
}

// Mensaje de rechazo, o null si la sesion puede modificar esa cuenta.
async function rechazoGestion(u, usuarioId) {
  if (u.es_super_admin || !usuarioId) return null;
  const { rows } = await pool.query(
    `select u.es_super_admin, array(select distinct rol from usuarios_empresas_rol where usuario_id = u.id and rol <> 'paciente') as roles
     from usuarios u where u.id = $1`,
    [usuarioId]
  );
  if (!rows[0]) return null;
  if (rows[0].es_super_admin) return 'Solo un super administrador puede modificar la cuenta de otro super administrador';
  for (const rol of rows[0].roles) {
    if (!(await puedeGestionarRol(u, rol))) return 'No puedes modificar la cuenta de alguien con más permisos que tú';
  }
  return null;
}

// Mensaje de rechazo, o null si la sesion puede asignar ese rol de personal.
async function rechazoAsignar(u, rol) {
  const { rows } = await pool.query('select activo from roles where codigo = $1', [rol]);
  if (!rows[0] || rol === 'paciente') return 'El rol indicado no existe';
  if (!rows[0].activo) return 'El rol indicado está inactivo';
  return (await puedeGestionarRol(u, rol)) ? null : 'No puedes dar un rol con más permisos que el tuyo';
}

module.exports = {
  ACCIONES, MODULOS, TODOS, olvidarPermisos, permisosDeRol, permisosDeSesion, tienePermiso, puedeGestionarRol, rechazoGestion, rechazoAsignar,
};
