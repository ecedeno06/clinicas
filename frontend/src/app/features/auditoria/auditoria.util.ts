import { MotivoSalidaSesion } from '../../core/models/models';

export const ETIQUETAS_MOTIVO: Record<MotivoSalidaSesion, string> = {
  logout_usuario: 'Cierre de sesion',
  inactividad: 'Inactividad',
  reset_password: 'Reseteo de contrasena',
  cambio_email: 'Cambio de correo',
  recuperacion_2fa: 'Recuperacion 2FA',
  cerrada_por_admin: 'Cerrada por administrador',
  usuario_bloqueado: 'Usuario bloqueado',
  usuario_desactivado: 'Usuario desactivado',
  cambio_de_rol: 'Cambio de rol',
  acceso_revocado: 'Acceso retirado',
  en_curso: 'En curso',
  expirada_sin_cerrar: 'Expirada (sin cerrar)',
};

// "2h 15m" / "15m" / "< 1m" -- nunca segundos sueltos, no aporta nada
// en una auditoria de sesiones que suelen durar minutos u horas.
export function formatoDuracion(segundos: number | null): string {
  if (segundos === null || segundos === undefined) return '-';
  const horas = Math.floor(segundos / 3600);
  const minutos = Math.floor((segundos % 3600) / 60);
  if (horas > 0) return `${horas}h ${minutos}m`;
  if (minutos > 0) return `${minutos}m`;
  return '< 1m';
}
