const router = require('express').Router();
const ctrl = require('../controllers/logs.controller');
const { requireAuth, requireSuperAdmin, requirePassword } = require('../middleware/auth');

// Logs del sistema: solo super-admin, global (sin requireEmpresa). Borrar o
// acortar la retencion elimina evidencia, por eso exige la contrasena.
router.use(requireAuth);

// Cualquier sesion: lo llama ToastService con cada mensaje de exito.
router.post('/registrar', ctrl.registrarExito);

router.use(requireSuperAdmin);

router.get('/', ctrl.listar);
router.post('/eliminar', requirePassword, ctrl.eliminar);
router.get('/parametros', ctrl.verParametros);
router.put('/parametros', requirePassword, ctrl.guardarParametros);

module.exports = router;
