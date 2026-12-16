import { Injectable, inject, signal } from '@angular/core';
import { AuthService } from './auth.service';
import { LogsService } from './logs.service';

// Mensajes al usuario (en vez de alert()): se apilan arriba a la derecha y se
// cierran solos. Montado una sola vez en AppComponent.
export type TipoToast = 'exito' | 'error' | 'advertencia';

export interface Toast {
  id: number;
  tipo: TipoToast;
  mensaje: string;
}

const DURACION_MS: Record<TipoToast, number> = { exito: 4000, advertencia: 7000, error: 9000 };

@Injectable({ providedIn: 'root' })
export class ToastService {
  private readonly auth = inject(AuthService);
  private readonly logs = inject(LogsService);
  private contador = 0;
  readonly toasts = signal<Toast[]>([]);

  // Ademas de mostrarse, queda en Logs. El mensaje no debe llevar datos del
  // paciente. Solo con sesion: sin ella el POST daria 401.
  exito(mensaje: string): void {
    this.mostrar('exito', mensaje);
    if (this.auth.estaAutenticado()) {
      this.logs.registrarExito(mensaje, location.pathname).subscribe({ error: () => {} });
    }
  }

  // Los errores y rechazos no se registran aqui: ya lo hizo el servidor.
  error(mensaje: string): void { this.mostrar('error', mensaje); }
  advertencia(mensaje: string): void { this.mostrar('advertencia', mensaje); }

  // El mensaje del backend ({ mensaje }) o, si no trae, uno generico.
  errorHttp(err: unknown, porDefecto: string): void {
    this.error((err as { error?: { mensaje?: string } } | null)?.error?.mensaje || porDefecto);
  }

  cerrar(id: number): void {
    this.toasts.update((lista) => lista.filter((t) => t.id !== id));
  }

  limpiar(): void {
    this.toasts.set([]);
  }

  private mostrar(tipo: TipoToast, mensaje: string): void {
    const id = ++this.contador;
    this.toasts.update((lista) => [...lista, { id, tipo, mensaje }]);
    setTimeout(() => this.cerrar(id), DURACION_MS[tipo]);
  }
}
