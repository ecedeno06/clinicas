import { Component, ElementRef, OnInit, SecurityContext, computed, inject, output, signal, viewChild } from '@angular/core';
import { formatDate } from '@angular/common';
import { DomSanitizer } from '@angular/platform-browser';
import { FormsModule } from '@angular/forms';
import { DocumentoEditable, TextosLegales } from '../../core/models/models';
import { LegalesService, TITULO_LEGAL } from '../../core/services/legales.service';
import { ToastService } from '../../core/services/toast.service';
import { ConfirmService } from '../../core/services/confirm.service';

// Editor de los textos legales: se trabaja sobre un borrador que nadie ve
// hasta publicarlo. El backend limpia el HTML al guardar.
@Component({
  selector: 'app-editor-legal',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './editor-legal.component.html',
  styleUrl: './editor-legal.component.css',
})
export class EditorLegalComponent implements OnInit {
  private readonly srv = inject(LegalesService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly hoja = viewChild.required<ElementRef<HTMLElement>>('hoja');

  readonly publicado = output<void>();
  readonly titulos = TITULO_LEGAL;
  readonly documentos: DocumentoEditable[] = ['terminos', 'privacidad', 'telemedicina', 'grabacion'];
  // execCommand esta marcado como obsoleto, pero lo traen todos los
  // navegadores y evita cargar un editor entero para esta pantalla.
  readonly botones: { texto: string; titulo: string; comando: string; valor?: string }[] = [
    { texto: 'Título', titulo: 'Título de sección', comando: 'formatBlock', valor: 'h2' },
    { texto: 'Subtítulo', titulo: 'Subtítulo', comando: 'formatBlock', valor: 'h3' },
    { texto: 'Párrafo', titulo: 'Texto normal', comando: 'formatBlock', valor: 'p' },
    { texto: 'Negrita', titulo: 'Negrita (Ctrl+B)', comando: 'bold' },
    { texto: 'Cursiva', titulo: 'Cursiva (Ctrl+I)', comando: 'italic' },
    { texto: 'Viñetas', titulo: 'Lista con viñetas', comando: 'insertUnorderedList' },
    { texto: 'Números', titulo: 'Lista numerada', comando: 'insertOrderedList' },
    { texto: 'Deshacer', titulo: 'Deshacer (Ctrl+Z)', comando: 'undo' },
  ];

  documento = signal<DocumentoEditable>('terminos');
  textos = signal<TextosLegales | null>(null);
  cambios = signal(false);
  guardando = signal(false);
  hayBorrador = computed(() => !!this.textos()?.borrador);
  // Autorizacion que cada paciente da o no en su portal, sin pagina publica.
  voluntario = computed(() => this.documento() === 'telemedicina' || this.documento() === 'grabacion');
  sinPublicar = computed(() => !!this.textos() && !this.textos()!.vigente.version);

  ngOnInit(): void { this.cargar(); }

  fecha(iso: string): string { return formatDate(iso, 'dd/MM/yyyy HH:mm', 'en-US'); }

  private cargar(): void {
    const d = this.documento();
    this.srv.textos(d).subscribe({
      next: (t) => {
        if (this.documento() !== d) return;
        this.textos.set(t);
        this.mostrar(t.borrador?.contenido ?? t.vigente.contenido, false);
      },
      error: (err) => this.toast.errorHttp(err, 'No se pudo cargar el texto'),
    });
  }

  private mostrar(html: string, cambios: boolean): void {
    this.hoja().nativeElement.innerHTML = this.sanitizer.sanitize(SecurityContext.HTML, html) ?? '';
    this.cambios.set(cambios);
  }

  private async perderCambios(): Promise<boolean> {
    return !this.cambios() || this.confirm.confirmar({ titulo: '¿Seguir sin guardar?', mensaje: 'Perderás los cambios que no guardaste en el borrador.', aceptar: 'Seguir sin guardar', peligroso: true });
  }

  async elegir(d: DocumentoEditable): Promise<void> {
    if (d === this.documento() || !(await this.perderCambios())) return;
    this.documento.set(d);
    this.textos.set(null);
    this.mostrar('', false);
    this.cargar();
  }

  formato(b: { comando: string; valor?: string }): void {
    this.hoja().nativeElement.focus();
    document.execCommand(b.comando, false, b.valor);
  }

  async enlace(): Promise<void> {
    const sel = window.getSelection();
    if (!sel?.rangeCount || sel.isCollapsed || !this.hoja().nativeElement.contains(sel.anchorNode)) {
      this.toast.error('Primero selecciona el texto que será el enlace.');
      return;
    }
    const rango = sel.getRangeAt(0).cloneRange(); // el popup se lleva la seleccion
    const url = (await this.confirm.pedirTexto({ titulo: 'Agregar enlace', campo: 'Dirección (https://... o mailto:...)', aceptar: 'Agregar' }))?.trim();
    if (!url) return;
    if (!/^(https?:\/\/|mailto:|tel:)/i.test(url)) {
      this.toast.error('La dirección debe empezar por https://, mailto: o tel:');
      return;
    }
    this.hoja().nativeElement.focus();
    sel.removeAllRanges();
    sel.addRange(rango);
    document.execCommand('createLink', false, url);
  }

  // Sin los estilos de Word o de otra pagina.
  pegar(e: ClipboardEvent): void {
    e.preventDefault();
    document.execCommand('insertText', false, e.clipboardData?.getData('text/plain') ?? '');
  }

  // luego: que hacer al quedar guardado, en vez de avisar (abrir la publicacion).
  guardar(luego?: () => void): void {
    this.guardando.set(true);
    this.srv.guardarBorrador(this.documento(), this.hoja().nativeElement.innerHTML).subscribe({
      next: () => {
        this.guardando.set(false);
        this.cambios.set(false);
        if (luego) { luego(); return; }
        this.toast.exito('Borrador guardado. Nadie lo ve hasta que lo publiques.');
        this.cargar();
      },
      error: (err) => { this.guardando.set(false); this.toast.errorHttp(err, 'No se pudo guardar el borrador'); },
    });
  }

  async descartar(): Promise<void> {
    if (!(await this.confirm.confirmar({ titulo: '¿Descartar el borrador?', mensaje: 'Se vuelve al texto vigente. No se puede deshacer.', aceptar: 'Descartar', peligroso: true }))) return;
    this.srv.descartarBorrador(this.documento()).subscribe({
      next: () => { this.toast.exito('Borrador descartado.'); this.cargar(); },
      error: (err) => this.toast.errorHttp(err, 'No se pudo descartar el borrador'),
    });
  }

  async usarVersion(id: string): Promise<void> {
    if (!(await this.perderCambios())) return;
    this.srv.version(id).subscribe({
      next: (t) => { this.mostrar(t.contenido, true); this.toast.exito(`Texto de la versión ${t.version} cargado en el editor.`); },
      error: (err) => this.toast.errorHttp(err, 'No se pudo cargar esa versión'),
    });
  }

  // ---------- Publicar (con contrasena) ----------
  panel = signal(false);
  password = signal('');
  errorPanel = signal<string | null>(null);

  abrirPublicar(): void {
    const abrir = () => { this.password.set(''); this.errorPanel.set(null); this.panel.set(true); };
    if (this.cambios() || !this.hayBorrador()) this.guardar(abrir);
    else abrir();
  }

  cerrarPublicar(): void { this.panel.set(false); this.cargar(); }

  publicar(): void {
    this.guardando.set(true);
    this.srv.publicar(this.documento(), this.password()).subscribe({
      next: (r) => {
        this.guardando.set(false);
        this.panel.set(false);
        this.toast.exito(`Versión ${r.version} publicada. ${this.voluntario() ? 'Los pacientes ya pueden autorizarla en su portal.' : 'Todos deberán aceptarla al entrar.'}`);
        this.cargar();
        this.publicado.emit();
      },
      error: (err) => {
        this.guardando.set(false);
        this.errorPanel.set(err?.error?.mensaje || 'No se pudo publicar');
      },
    });
  }
}
