import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Notificacion } from '../../models/models';
import { NotificacionesService } from '../../services/notificaciones.service';

// En el celular tres avisos taparian media pantalla.
const VISIBLES = window.matchMedia('(max-width: 640px)').matches ? 1 : 3;

// Avisos fijos abajo a la derecha para lo que no puede pasar inadvertido (que
// tipos son, lo decide el backend: TIPOS_AVISO). No se cierran solos: con la X
// siguen sin leer en la campanita; al abrirlos quedan leidos.
@Component({
  selector: 'app-avisos-fijos',
  standalone: true,
  templateUrl: './avisos-fijos.component.html',
  styleUrl: './avisos-fijos.component.css',
})
export class AvisosFijosComponent {
  protected readonly srv = inject(NotificacionesService);
  private readonly router = inject(Router);

  protected readonly todos = signal(false);
  protected readonly visibles = computed(() => (this.todos() ? this.srv.avisos() : this.srv.avisos().slice(0, VISIBLES)));
  protected readonly ocultos = computed(() => Math.max(this.srv.avisos().length - VISIBLES, 0));

  protected tono(n: Notificacion): string {
    if (/urgente|cancelada|eliminada/.test(n.tipo)) return 'rojo';
    return /reprogramada|por_aprobar/.test(n.tipo) ? 'ambar' : 'teal';
  }

  protected hace(iso: string): string {
    const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
    if (min < 1) return 'ahora';
    if (min < 60) return `hace ${min} min`;
    const h = Math.floor(min / 60);
    return h < 24 ? `hace ${h} h` : `hace ${Math.floor(h / 24)} d`;
  }

  protected abrir(n: Notificacion): void {
    this.srv.marcarLeida(n);
    if (n.enlace) void this.router.navigateByUrl(n.enlace);
  }
}
