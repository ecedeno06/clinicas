import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AccionSeguridad, BloqueoIntentos, ModuloSeguridad, ParametrosLogin, RolSeguridad } from '../models/models';

@Injectable({ providedIn: 'root' })
export class SeguridadService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/seguridad`;

  // Los que la sesion puede dar al personal de su clinica.
  rolesAsignables(): Observable<Pick<RolSeguridad, 'codigo' | 'nombre'>[]> {
    return this.http.get<Pick<RolSeguridad, 'codigo' | 'nombre'>[]>(`${this.base}/roles-asignables`);
  }

  // Lo siguiente, solo super-admin.
  catalogo(): Observable<{ modulos: ModuloSeguridad[]; acciones: AccionSeguridad[] }> {
    return this.http.get<{ modulos: ModuloSeguridad[]; acciones: AccionSeguridad[] }>(`${this.base}/catalogo`);
  }
  roles(): Observable<RolSeguridad[]> { return this.http.get<RolSeguridad[]>(`${this.base}/roles`); }
  crearRol(nombre: string, copiar_de: string | null): Observable<RolSeguridad> {
    return this.http.post<RolSeguridad>(`${this.base}/roles`, { nombre, copiar_de });
  }
  actualizarRol(codigo: string, datos: { nombre?: string; activo?: boolean }): Observable<RolSeguridad> {
    return this.http.put<RolSeguridad>(`${this.base}/roles/${codigo}`, datos);
  }
  eliminarRol(codigo: string, password: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/roles/${codigo}`, { body: { password } });
  }
  guardarPermisos(codigo: string, permisos: string[], exige_2fa: boolean): Observable<{ permisos: string[]; exige_2fa: boolean }> {
    return this.http.put<{ permisos: string[]; exige_2fa: boolean }>(`${this.base}/roles/${codigo}/permisos`, { permisos, exige_2fa });
  }

  intentos(): Observable<{ parametros: ParametrosLogin; bloqueados: BloqueoIntentos[] }> {
    return this.http.get<{ parametros: ParametrosLogin; bloqueados: BloqueoIntentos[] }>(`${this.base}/intentos`);
  }
  guardarIntentos(p: ParametrosLogin): Observable<ParametrosLogin> { return this.http.put<ParametrosLogin>(`${this.base}/intentos`, p); }
  desbloquearIntentos(b: BloqueoIntentos): Observable<void> {
    return this.http.post<void>(`${this.base}/intentos/desbloquear`, { tipo: b.tipo, cuenta: b.cuenta });
  }
}
