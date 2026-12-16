import { Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { AuthService } from '../../services/auth.service';
import { LegalesService } from '../../services/legales.service';
import { ToastService } from '../../services/toast.service';
import { PendienteLegal } from '../../models/models';

// Pide aceptar los terminos y la politica de privacidad vigentes. No se puede
// cerrar sin aceptar (o salir). Espera a que el usuario haya puesto su propia
// contrasena y el 2FA si es obligatorio: antes de eso el backend rechaza cualquier otra peticion. Si la
// consulta falla no bloquea la app; se vuelve a pedir en la siguiente entrada.
@Component({
  selector: 'app-aceptar-legales',
  standalone: true,
  templateUrl: './aceptar-legales.component.html',
  styleUrl: './aceptar-legales.component.css',
})
export class AceptarLegalesComponent {
  readonly auth = inject(AuthService);
  private readonly srv = inject(LegalesService);
  private readonly toast = inject(ToastService);
  private readonly dialogo = viewChild<ElementRef<HTMLDialogElement>>('dialogo');

  readonly pendientes = signal<PendienteLegal[]>([]);
  readonly terminos = signal(false);
  readonly privacidad = signal(false);
  readonly sensibles = signal(false);
  readonly enviando = signal(false);
  readonly error = signal<string | null>(null);

  readonly pideTerminos = computed(() => this.pendientes().some((p) => p.documento === 'terminos'));
  readonly pidePrivacidad = computed(() => this.pendientes().some((p) => p.documento === 'privacidad'));
  readonly listo = computed(() =>
    (!this.pideTerminos() || this.terminos()) && (!this.pidePrivacidad() || (this.privacidad() && this.sensibles())));

  // Usuario que puede responder; cambia al entrar otra persona o al poner contrasena propia.
  private readonly usuarioId = computed(() => {
    const u = this.auth.usuario();
    return u && !u.debe_cambiar_password && !u.debe_activar_2fa ? u.id : null;
  });

  constructor() {
    effect(() => {
      const id = this.usuarioId();
      untracked(() => {
        this.pendientes.set([]);
        if (!id) return;
        this.srv.estado().subscribe({
          next: (r) => { if (this.usuarioId() === id) this.pendientes.set(r.pendientes ?? []); },
          error: () => {},
        });
      });
    }, { allowSignalWrites: true });
    effect(() => this.abrir());
  }

  // Chrome cierra el dialogo al segundo Esc aunque se cancele: se reabre.
  abrir(): void {
    const d = this.dialogo()?.nativeElement;
    if (d && !d.open) d.showModal();
  }

  aceptar(): void {
    if (!this.listo() || this.enviando()) return;
    this.enviando.set(true);
    this.error.set(null);
    this.srv.aceptar(this.pendientes(), this.sensibles(), this.privacidad()).subscribe({
      next: () => {
        this.enviando.set(false);
        this.pendientes.set([]);
        this.toast.exito('Gracias. Tu aceptación quedó registrada.');
      },
      error: (err) => {
        this.enviando.set(false);
        this.error.set(err?.error?.mensaje || 'No se pudo registrar la aceptación. Inténtalo de nuevo.');
        // Se publico otro texto mientras leia: hay que volver a marcar.
        if (err?.status === 409 && err.error?.pendientes) {
          this.pendientes.set(err.error.pendientes);
          this.terminos.set(false);
          this.privacidad.set(false);
          this.sensibles.set(false);
        }
      },
    });
  }
}
