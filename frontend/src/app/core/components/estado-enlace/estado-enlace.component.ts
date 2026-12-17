import { Component, EventEmitter, Input, Output } from '@angular/core';
import { DatePipe } from '@angular/common';
import { EnlaceDocumento } from '../../services/documentosCompartidos.service';

// Debajo de una receta u orden: si el paciente ya abrio el enlace que se le mando.
@Component({
  selector: 'app-estado-enlace',
  standalone: true,
  imports: [DatePipe],
  template: `
    @if (enlace; as e) {
      <div class="text-muted text-sm mt-16">
        Enlace del {{ e.created_at | date:'dd/MM/yyyy, h:mm a' }} &middot;
        @if (e.abierto_en) { <strong>abierto el {{ e.abierto_en | date:'dd/MM/yyyy, h:mm a' }}</strong> } @else { sin abrir }
        &middot; vence el {{ e.expira_en | date:'dd/MM/yyyy' }}
        <button type="button" class="btn-link" (click)="anular.emit(e)">Anular</button>
      </div>
    }
  `,
})
export class EstadoEnlaceComponent {
  @Input() enlace?: EnlaceDocumento;
  @Output() anular = new EventEmitter<EnlaceDocumento>();
}
