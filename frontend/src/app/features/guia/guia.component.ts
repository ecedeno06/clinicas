import { Component, ElementRef, OnInit, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { GuiaService } from '../../core/guia/guia.service';
import { ImagenGuia, NOMBRE_ROL } from '../../core/guia/guia-pasos';
import { ToastService } from '../../core/services/toast.service';

// Guia de usuario: que hacer, en orden, con imagenes de cada pantalla y marca
// de "Hecho" segun los datos de quien entra. Cada rol ve solo sus pasos.
@Component({
  selector: 'app-guia',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './guia.component.html',
  styleUrl: './guia.component.css',
})
export class GuiaComponent implements OnInit {
  readonly svc = inject(GuiaService);
  private readonly toast = inject(ToastService);
  private readonly visor = viewChild.required<ElementRef<HTMLDialogElement>>('visor');

  readonly rol = computed(() => (this.svc.rol() === 'otro' ? 'con tu rol' : `como ${NOMBRE_ROL[this.svc.rol()]}`));
  readonly numeros = computed(() => new Map(this.svc.pasos().map((p, i) => [p.id, i + 1])));
  readonly ampliada = signal<ImagenGuia | null>(null);
  readonly generando = signal(false);

  constructor() {
    const fragmento = inject(ActivatedRoute).snapshot.fragment;
    afterNextRender(() => { if (fragmento) document.getElementById(fragmento)?.scrollIntoView(); });
  }

  ngOnInit(): void { this.svc.cargar(); }

  irA(id: string): void {
    document.getElementById('paso-' + id)?.scrollIntoView({ behavior: 'smooth' });
  }

  ampliar(imagen: ImagenGuia): void {
    this.ampliada.set(imagen);
    this.visor().nativeElement.showModal();
  }

  async descargar(): Promise<void> {
    this.generando.set(true);
    try {
      const { descargarGuiaPdf } = await import('../../core/guia/guia-pdf');
      await descargarGuiaPdf(this.svc.secciones(), this.svc.rol(), (p) => this.svc.esHecho(p));
    } catch {
      this.toast.error('No se pudo generar el PDF. Inténtalo de nuevo.');
    } finally {
      this.generando.set(false);
    }
  }
}
