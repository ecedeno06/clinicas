const router = require('express').Router();
const ctrl = require('../controllers/sucursales.controller');
const { requireAuth, requireEmpresa, requirePersonal, requirePermiso } = require('../middleware/auth');

// Lectura: cualquier usuario STAFF logueado de la clinica (un
// recepcionista necesita listar sucursales para agendar una cita); el rol
// 'paciente' no accede aqui. Escritura: solo super-admin (con clinica
// seleccionada) o el administrador de esa misma clinica -- ver
// DISENO-ZONA-HORARIA-SUCURSALES.md seccion 4.
router.use(requireAuth, requireEmpresa, requirePersonal);

router.get('/', ctrl.listar);
router.get('/:id', ctrl.obtener);
router.post('/', requirePermiso('sucursales.crear'), ctrl.crear);
router.put('/:id', requirePermiso('sucursales.editar'), ctrl.actualizar);

module.exports = router;
