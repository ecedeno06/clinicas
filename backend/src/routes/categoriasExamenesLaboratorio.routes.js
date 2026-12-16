const router = require('express').Router();
const ctrl = require('../controllers/categoriasExamenesLaboratorio.controller');
const { requireAuth, requireEmpresa, requirePersonal, requirePermiso } = require('../middleware/auth');

// Lectura: cualquier usuario STAFF logueado ve el catalogo global + el
// propio de su clinica activa (el rol 'paciente' no accede aqui).
// Escritura: requiere rol admin en la clinica activa (un super admin
// siempre lo tiene, ver auth.controller.js seleccionarEmpresa) -- el
// controller valida ademas si la fila es global o de otra clinica.
router.use(requireAuth, requireEmpresa, requirePersonal);

router.get('/', ctrl.listar);
router.post('/', requirePermiso('examenes.crear'), ctrl.crear);
router.put('/:id', requirePermiso('examenes.editar'), ctrl.actualizar);
router.delete('/:id', requirePermiso('examenes.eliminar'), ctrl.eliminar);

module.exports = router;
