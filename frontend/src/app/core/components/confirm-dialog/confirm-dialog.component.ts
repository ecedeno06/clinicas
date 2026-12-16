import { Component, ElementRef, effect, inject, viewChild } from '@angular/core';
import { ConfirmService } from '../../services/confirm.service';

// <dialog> nativo: queda por encima de cualquier panel, no deja salir el foco
// y al cerrarse lo devuelve al boton que lo abrio.
@Component({
  selector: 'app-confirm-dialog',
  standalone: true,
  templateUrl: './confirm-dialog.component.html',
  styleUrl: './confirm-dialog.component.css',
})
export class ConfirmDialogComponent {
  protected readonly srv = inject(ConfirmService);
  private readonly dialogo = viewChild<ElementRef<HTMLDialogElement>>('dialogo');

  constructor() {
    effect(() => {
      const d = this.dialogo()?.nativeElement;
      if (d && !d.open) d.showModal();
    });
  }

  protected aceptar(campo?: HTMLTextAreaElement): void {
    const texto = campo?.value.trim() ?? '';
    if (campo && !texto) { campo.focus(); return; }
    this.responder(texto);
  }

  // close() antes de quitarlo de la pagina: es lo que devuelve el foco.
  protected responder(texto: string | null): void {
    this.dialogo()?.nativeElement.close();
    this.srv.responder(texto);
  }
}
