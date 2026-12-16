import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { AuthService } from '../services/auth.service';
import { ClaveProgreso, PasoGuia, guiaPara, rolGuia } from './guia-pasos';

export type ProgresoGuia = Partial<Record<ClaveProgreso, boolean | null>>;

// Guia del rol de la sesion y que pasos ya hizo, segun sus propios datos.
@Injectable({ providedIn: 'root' })
export class GuiaService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  readonly rol = computed(() => rolGuia(this.auth.usuario()));
  // De los pasos de su rol, los que sus permisos le dejan hacer.
  readonly secciones = computed(() => guiaPara(this.rol(), (permiso) => this.auth.puede(permiso)));
  readonly pasos = computed(() => this.secciones().flatMap((s) => s.pasos));

  readonly progreso = signal<ProgresoGuia>({});
  readonly cargado = signal(false);

  private readonly principales = computed(() => this.pasos().filter((p) => p.hecho && !p.opcional));
  readonly avance = computed(() => {
    const total = this.principales().length;
    const hechos = this.principales().filter((p) => this.esHecho(p)).length;
    return { hechos, total, pct: total ? Math.round((hechos / total) * 100) : 0 };
  });
  readonly siguiente = computed(() => this.principales().find((p) => !this.esHecho(p)) ?? null);

  esHecho(p: PasoGuia): boolean { return !!(p.hecho && this.progreso()[p.hecho]); }

  // Si falla, la guia se muestra igual, sin marcas.
  cargar(): void {
    this.cargado.set(false);
    this.progreso.set({}); // nunca el avance del usuario anterior
    this.http.get<ProgresoGuia>(`${environment.apiUrl}/guia/progreso`).subscribe({
      next: (p) => { this.progreso.set(p); this.cargado.set(true); },
      error: () => {},
    });
  }
}
