const router = require('express').Router();
const ctrl = require('../controllers/seguridad.controller');
const { requireAuth, requireEmpresa, requirePermiso, requireSuperAdmin, requirePassword } = require('../middleware/auth');

router.use(requireAuth);
router.get('/mis-permisos', ctrl.misPermisos);
router.get('/roles-asignables', requireEmpresa, requirePermiso('usuarios.ver'), ctrl.rolesAsignables);

router.use(requireSuperAdmin);
router.get('/catalogo', ctrl.catalogo);
router.get('/roles', ctrl.listar);
router.post('/roles', ctrl.crear);
router.put('/roles/:codigo', ctrl.actualizar);
router.delete('/roles/:codigo', requirePassword, ctrl.eliminar);
router.put('/roles/:codigo/permisos', ctrl.guardarPermisos);

module.exports = router;
