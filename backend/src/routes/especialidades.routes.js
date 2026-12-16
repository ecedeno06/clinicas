const router = require('express').Router();
const ctrl = require('../controllers/especialidades.controller');
const { requireAuth, requireEmpresa, requirePersonal, requirePermiso, requireSuperAdmin } = require('../middleware/auth');

// Router de gestion clinica (staff): el rol 'paciente' no accede aqui.
router.use(requireAuth, requireEmpresa, requirePersonal);

router.get('/', ctrl.listar);
router.get('/globales', requirePermiso('especialidades.crear', 'especialidades.editar'), ctrl.listarCatalogoGlobal);
router.get('/:id', ctrl.obtener);
router.post('/', requirePermiso('especialidades.crear'), ctrl.crear);
router.put('/:id', requirePermiso('especialidades.editar'), ctrl.actualizar);
router.delete('/:id', requirePermiso('especialidades.eliminar'), ctrl.eliminar);
// Borrado del catalogo global de raiz -- accion aparte y explicita, solo
// super admin (ver comentario en eliminarGlobal()).
router.delete('/:id/global', requireSuperAdmin, ctrl.eliminarGlobal);

module.exports = router;
