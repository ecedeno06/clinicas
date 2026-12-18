const router = require('express').Router();
const ctrl = require('../controllers/doctores.controller');
const horariosCtrl = require('../controllers/doctorHorarios.controller');
const { requireAuth, requireEmpresa, requirePersonal, requirePermiso } = require('../middleware/auth');

// Router de gestion clinica (staff): el rol 'paciente' no accede aqui.
router.use(requireAuth, requireEmpresa, requirePersonal);

router.get('/', ctrl.listar);
router.get('/buscar', ctrl.buscarPorIdentificacion);
// Portal del doctor: sus propios datos + en que clinicas tiene rol
// 'doctor' -- antes de "/:id" para que "mi-perfil" no se confunda con un id.
router.get('/mi-perfil', ctrl.miPerfil);
router.get('/mis-pacientes', requirePermiso('citas.ver'), ctrl.soloDoctor, ctrl.misPacientes);
router.get('/mis-pacientes/:pacienteId/historial', requirePermiso('historial.ver'), ctrl.soloDoctor, ctrl.miHistorialPaciente);
// Bloques activos de todos los doctores, para el calendario de Citas.
router.get('/horarios', horariosCtrl.listarDeLaClinica);

router.get('/:id', ctrl.obtener);
router.post('/', requirePermiso('doctores.crear'), ctrl.crear);
router.put('/:id', requirePermiso('doctores.editar'), ctrl.actualizar);
router.delete('/:id', requirePermiso('doctores.eliminar'), ctrl.eliminar);
// Dar/quitar acceso al sistema (rol 'doctor') y resetear su contrasena --
// solo admin: es una accion administrativa, no algo que un doctor haga
// sobre otro (a diferencia de invitar-paciente, que si permite doctor).
router.post('/:id/invitar', requirePermiso('doctores.acceso'), ctrl.invitar);
router.delete('/:id/invitar', requirePermiso('doctores.acceso'), ctrl.desinvitar);
router.put('/:id/correo-acceso', requirePermiso('doctores.acceso'), ctrl.cambiarCorreoAcceso);
router.post('/:id/resetear-password', requirePermiso('doctores.acceso'), ctrl.resetearPassword);

// Disponibilidad calculada (horario semanal - citas ya agendadas ese dia).
router.get('/:id/disponibilidad', horariosCtrl.disponibilidad);

// Horario semanal recurrente del doctor (tablero de turnos). 'doctor' puede
// crear bloques -- el controller (crear()) restringe a que solo sean para
// su propia agenda, igual que ya hace con actualizar/eliminar.
router.get('/:doctorId/horarios', horariosCtrl.listarPorDoctor);
router.post('/:doctorId/horarios', requirePermiso('horarios.crear'), horariosCtrl.crear);

module.exports = router;
