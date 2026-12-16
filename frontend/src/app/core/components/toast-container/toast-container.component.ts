import { Component, inject } from '@angular/core';
import { ToastService } from '../../services/toast.service';

@Component({
  selector: 'app-toast-container',
  standalone: true,
  template: `
    <div class="toasts" aria-live="polite">
      @for (t of toast.toasts(); track t.id) {
        <div class="toast" [class]="'toast-' + t.tipo" role="status">
          <span>{{ t.mensaje }}</span>
          <button type="button" aria-label="Cerrar mensaje" (click)="toast.cerrar(t.id)">&times;</button>
        </div>
      }
    </div>
  `,
  styleUrl: './toast-container.component.css',
})
export class ToastContainerComponent {
  protected readonly toast = inject(ToastService);
}
