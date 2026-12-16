import { Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router } from '@angular/router';
import { Notificacion } from '../../models/models';
import { NotificacionesService } from '../../services/notificaciones.service';

// Campanita de la barra superior: contador de no leidas y la lista. Al hacer
// clic en una se marca leida y se abre su enlace.
@Component({
  selector: 'app-campanita',
  standalone: true,
  imports: [DatePipe],
  templateUrl: './campanita.component.html',
  styleUrl: './campanita.component.css',
})
export class CampanitaComponent {
  protected readonly srv = inject(NotificacionesService);
  private readonly router = inject(Router);
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;

  protected readonly abierta = signal(false);
  protected readonly hayLeidas = computed(() => this.srv.lista().some((n) => n.leida_en));
  protected readonly etiqueta = computed(() => {
    const n = this.srv.noLeidas();
    return n ? `Notificaciones: ${n} sin leer` : 'Notificaciones';
  });
  // Celular: el panel va fijo a lo ancho, justo debajo de la campana.
  protected readonly topPanel = signal(64);

  protected alternar(): void {
    this.abierta.update((a) => !a);
    if (!this.abierta()) return;
    this.topPanel.set(Math.round(this.host.getBoundingClientRect().bottom + 8));
    this.srv.cargar();
  }

  protected abrir(n: Notificacion): void {
    this.srv.marcarLeida(n);
    if (!n.enlace) return; // solo informa: se queda en la lista
    this.abierta.set(false);
    void this.router.navigateByUrl(n.enlace);
  }

  // composedPath: conserva el recorrido aunque la X ya haya quitado la fila.
  @HostListener('document:click', ['$event'])
  protected clicFuera(e: MouseEvent): void {
    if (this.abierta() && !e.composedPath().includes(this.host)) this.abierta.set(false);
  }

  @HostListener('document:keydown.escape')
  protected cerrar(): void {
    this.abierta.set(false);
  }
}
