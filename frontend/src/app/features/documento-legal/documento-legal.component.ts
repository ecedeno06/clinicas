import { Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { LegalesService, TITULO_LEGAL } from '../../core/services/legales.service';
import { DocumentoLegal, TextoLegal } from '../../core/models/models';

// Paginas publicas /terminos y /privacidad (sin sesion): el texto vigente.
@Component({
  selector: 'app-documento-legal',
  standalone: true,
  imports: [RouterLink],
  template: `
    <header>
      <a routerLink="/" class="marca"><span>GC</span> Gestor Clínico</a>
      <nav>
        @if (documento === 'terminos') { <a routerLink="/privacidad">Política de privacidad</a> }
        @else { <a routerLink="/terminos">Términos y condiciones</a> }
      </nav>
    </header>
    <main>
      <h1>{{ titulos[documento] }}</h1>
      @if (texto(); as t) {
        <p class="version">Versión {{ t.version }}</p>
        <article class="texto-legal" [innerHTML]="t.contenido"></article>
      } @else if (error()) {
        <p role="alert">No se pudo cargar el documento. <button type="button" class="btn btn-outline btn-sm" (click)="cargar()">Reintentar</button></p>
      } @else { <p>Cargando...</p> }
    </main>
  `,
  styles: [`
    :host { display: block; min-height: 100dvh; background: var(--white); color: var(--slate-900); }
    header { position: sticky; top: 0; display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 20px; background: #0f172a; }
    header a { color: #99f6e4; font-size: 14px; text-decoration: none; }
    .marca { display: flex; align-items: center; gap: 10px; color: #fff; font-weight: 600; }
    .marca span { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 8px; background: #0d9488; font-size: 13px; font-weight: 700; }
    main { max-width: 800px; margin: 0 auto; padding: 32px 20px 64px; }
    h1 { margin: 0; font-size: 28px; }
    .version { color: var(--slate-500); font-size: 13px; }
  `],
})
export class DocumentoLegalComponent implements OnInit {
  private readonly srv = inject(LegalesService);
  private readonly pestana = inject(Title);
  readonly documento: DocumentoLegal = inject(ActivatedRoute).snapshot.data['documento'];
  readonly titulos = TITULO_LEGAL;
  readonly texto = signal<TextoLegal | null>(null);
  readonly error = signal(false);

  ngOnInit(): void {
    this.pestana.setTitle(`${TITULO_LEGAL[this.documento]} - Gestor Clínico`);
    this.cargar();
  }

  cargar(): void {
    this.error.set(false);
    this.srv.publico(this.documento).subscribe({ next: (t) => this.texto.set(t), error: () => this.error.set(true) });
  }
}
