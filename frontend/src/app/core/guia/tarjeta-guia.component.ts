import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../services/auth.service';
import { GuiaService } from './guia.service';

const CLAVE_OCULTA = 'clinica_guia_oculta_';

// Invita a seguir la Guia de usuario mientras falten pasos principales. Al
// ocultarla queda oculta para ese usuario en este navegador.
@Component({
  selector: 'app-tarjeta-guia',
  standalone: true,
  imports: [RouterLink],
  template: `
    @if (visible()) {
      <section aria-label="Guía de usuario">
        <div class="texto">
          <strong>{{ svc.avance().hechos === 0 ? 'Te damos la bienvenida a Gestor Clínico' : 'Sigue con los primeros pasos' }}</strong>
          <span>Llevas {{ svc.avance().hechos }} de {{ svc.avance().total }}. @if (svc.siguiente(); as s) { Sigue: {{ s.titulo }}. }</span>
          <div class="barra"><div [style.width.%]="svc.avance().pct"></div></div>
        </div>
        <a class="btn btn-accent" routerLink="/guia" [fragment]="svc.siguiente() ? 'paso-' + svc.siguiente()!.id : undefined">Ver la guía</a>
        <button type="button" (click)="ocultar()" title="Ocultar" aria-label="Ocultar esta tarjeta">&times;</button>
      </section>
    }
  `,
  styles: [`
    section { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; margin-bottom: 20px; padding: 14px 18px; border: 1px solid var(--teal-600); border-radius: 12px; background: var(--white); }
    .texto { flex: 1; min-width: 220px; display: grid; gap: 4px; font-size: 13.5px; }
    .texto span { color: var(--slate-500); }
    .barra { height: 6px; max-width: 360px; margin-top: 4px; border-radius: 4px; background: var(--slate-100); overflow: hidden; }
    .barra div { height: 100%; background: var(--teal-600); }
    a { text-decoration: none; }
    button { border: 0; background: none; color: var(--slate-500); font-size: 20px; line-height: 1; cursor: pointer; }
  `],
})
export class TarjetaGuiaComponent implements OnInit {
  readonly svc = inject(GuiaService);
  private readonly clave = CLAVE_OCULTA + (inject(AuthService).usuario()?.id ?? '');
  private readonly oculta = signal(localStorage.getItem(this.clave) === '1');
  readonly visible = computed(() => !this.oculta() && this.svc.cargado() && this.svc.avance().pct < 100);

  ngOnInit(): void { if (!this.oculta()) this.svc.cargar(); }

  ocultar(): void {
    localStorage.setItem(this.clave, '1');
    this.oculta.set(true);
  }
}
