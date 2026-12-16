import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { Notificacion } from '../models/models';
import { AuthService } from './auth.service';

const CADA_MS = 30_000;

// Notificaciones de la sesion: alimenta la campanita y los avisos fijos con
// una sola consulta cada 30 s. Con la pestana oculta no consulta nada (para no
// tener la base despierta de balde); al volver, se actualiza en el momento.
@Injectable({ providedIn: 'root' })
export class NotificacionesService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly base = `${environment.apiUrl}/notificaciones`;
  private intervalo?: ReturnType<typeof setInterval>;
  private readonly alVolver = () => this.cargar();

  readonly lista = signal<Notificacion[]>([]);
  readonly avisos = signal<Notificacion[]>([]);
  readonly noLeidas = signal(0);

  iniciar(): void {
    this.detener();
    this.cargar();
    this.intervalo = setInterval(() => this.cargar(), CADA_MS);
    document.addEventListener('visibilitychange', this.alVolver);
  }

  detener(): void {
    clearInterval(this.intervalo);
    this.intervalo = undefined;
    document.removeEventListener('visibilitychange', this.alVolver);
    this.lista.set([]);
    this.avisos.set([]);
    this.noLeidas.set(0);
  }

  cargar(): void {
    if (document.visibilityState !== 'visible' || this.auth.usuario()?.debe_cambiar_password) return;
    this.http.get<{ no_leidas: number; lista: Notificacion[]; avisos: Notificacion[] }>(this.base).subscribe({
      next: (r) => {
        if (!this.intervalo) return; // respondio despues de cerrar la sesion
        this.lista.set(r.lista);
        this.avisos.set(r.avisos);
        this.noLeidas.set(r.no_leidas);
      },
      error: () => {}, // sin ruido: se reintenta en el siguiente ciclo
    });
  }

  // Los cambios se ven de inmediato; si el servidor falla, se vuelve a cargar.
  marcarLeida(n: Notificacion): void {
    this.avisos.update((l) => l.filter((x) => x.id !== n.id));
    if (n.leida_en) return;
    this.lista.update((l) => l.map((x) => (x.id === n.id ? { ...x, leida_en: new Date().toISOString() } : x)));
    this.noLeidas.update((c) => Math.max(c - 1, 0));
    this.enviar('post', `${n.id}/leida`);
  }

  marcarTodas(): void {
    const ahora = new Date().toISOString();
    this.lista.update((l) => l.map((x) => ({ ...x, leida_en: x.leida_en || ahora })));
    this.avisos.set([]);
    this.noLeidas.set(0);
    this.enviar('post', 'leidas');
  }

  // La X del aviso fijo: lo oculta, pero sigue sin leer en la campanita.
  cerrarAviso(n: Notificacion): void {
    this.avisos.update((l) => l.filter((x) => x.id !== n.id));
    this.enviar('post', `${n.id}/aviso-cerrado`);
  }

  eliminar(n: Notificacion): void {
    this.lista.update((l) => l.filter((x) => x.id !== n.id));
    this.avisos.update((l) => l.filter((x) => x.id !== n.id));
    if (!n.leida_en) this.noLeidas.update((c) => Math.max(c - 1, 0));
    this.enviar('delete', n.id);
  }

  limpiarLeidas(): void {
    this.lista.update((l) => l.filter((x) => !x.leida_en));
    this.enviar('delete', 'leidas');
  }

  private enviar(metodo: 'post' | 'delete', ruta: string): void {
    const url = `${this.base}/${ruta}`;
    const peticion = metodo === 'post' ? this.http.post(url, {}) : this.http.delete(url);
    peticion.subscribe({ error: () => this.cargar() });
  }
}
