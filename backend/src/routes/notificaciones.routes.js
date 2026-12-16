const router = require('express').Router();
const ctrl = require('../controllers/notificaciones.controller');
const { requireAuth } = require('../middleware/auth');

// Cualquier rol: cada quien solo ve y cambia las suyas (ver deLaSesion).
router.use(requireAuth);

router.get('/', ctrl.listar);
router.post('/leidas', ctrl.marcarLeida);
router.delete('/leidas', ctrl.eliminarLeidas); // antes de /:id
router.post('/:id/leida', ctrl.marcarLeida);
router.post('/:id/aviso-cerrado', ctrl.cerrarAviso);
router.delete('/:id', ctrl.eliminar);

module.exports = router;
