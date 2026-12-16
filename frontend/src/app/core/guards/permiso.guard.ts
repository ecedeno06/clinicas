import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { map } from 'rxjs';
import { AuthService } from '../services/auth.service';

// La ruta declara su permiso: data: { permiso: 'citas.ver' }. Esto es solo la
// pantalla: la proteccion real es requirePermiso en el backend. Si los
// permisos no se pudieron cargar se deja pasar, y la pantalla muestra su error.
export const permisoGuard: CanActivateFn = (ruta) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return auth.permisosListos().pipe(
    map((ok) => !ok || auth.puede(ruta.data['permiso']) || router.parseUrl(auth.rutaInicio()))
  );
};
