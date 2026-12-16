import { Component, OnInit, WritableSignal, computed, inject, signal } from '@angular/core';
import { formatDate } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DocumentoLegal, UsuarioAceptaciones } from '../../core/models/models';
import { LegalesService, TITULO_LEGAL } from '../../core/services/legales.service';
import { ToastService } from '../../core/services/toast.service';
import { exportarCsv } from '../../core/utils/csv.util';
import { EditorLegalComponent } from './editor-legal.component';

type Pestana = 'usuarios' | 'historial' | 'textos';
type Estado = 'aceptado' | 'pendiente';

interface FilaUsuario extends UsuarioAceptaciones {
  // Fecha en que acepto la version vigente, o null si le falta.
  vigentes: Record<DocumentoLegal, string | null>;
  estado: Estado;
  clinicasTexto: string;
}

const DOCUMENTOS: DocumentoLegal[] = ['terminos', 'privacidad'];

// Terminos y politica de privacidad (solo super-admin): quien acepto que
// version, volver a pedir la aceptacion y editar los textos.
@Component({
  selector: 'app-legales',
  standalone: true,
  imports: [FormsModule, EditorLegalComponent],
  templateUrl: './legales.component.html',
  styleUrl: './legales.component.css',
})
export class LegalesComponent implements OnInit {
  private readonly srv = inject(LegalesService);
  private readonly toast = inject(ToastService);

  readonly documentos = DOCUMENTOS;
  readonly titulos = TITULO_LEGAL;

  pestana = signal<Pestana>('usuarios');
  cargando = signal(false);
  error = signal<string | null>(null);
  versiones = signal<Record<DocumentoLegal, string> | null>(null);
  private usuarios = signal<UsuarioAceptaciones[]>([]);

  ngOnInit(): void { this.cargar(); }

  cargar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.seleccionados.set(new Set());
    this.srv.aceptaciones().subscribe({
      next: (r) => { this.versiones.set(r.versiones); this.usuarios.set(r.usuarios); this.cargando.set(false); },
      error: (err) => { this.error.set(err?.error?.mensaje || 'No se pudieron cargar las aceptaciones'); this.cargando.set(false); },
    });
  }

  // ---------- Filtros ----------
  buscar = signal('');
  filtroEstado = signal('');
  filtroClinica = signal('');

  clinicas = computed(() => [...new Set(this.usuarios().flatMap((u) => u.clinicas.map((c) => c.empresa_nombre)))].sort((a, b) => a.localeCompare(b)));

  filas = computed<FilaUsuario[]>(() => {
    const v = this.versiones();
    if (!v) return [];
    return this.usuarios().map((u) => {
      const fecha = (d: DocumentoLegal) => u.aceptaciones.find((a) => a.documento === d && a.version === v[d] && !a.anulada_en)?.created_at ?? null;
      const vigentes = { terminos: fecha('terminos'), privacidad: fecha('privacidad') };
      return {
        ...u,
        vigentes,
        estado: vigentes.terminos && vigentes.privacidad ? 'aceptado' as const : 'pendiente' as const,
        clinicasTexto: u.clinicas.map((c) => `${c.empresa_nombre} (${c.rol})`).join(', ') || (u.es_super_admin ? 'Super administrador' : ''),
      };
    });
  });

  // Los inactivos no pueden entrar: no cuentan como pendientes.
  resumen = computed(() => {
    const activos = this.filas().filter((u) => u.activo);
    const aceptaron = activos.filter((u) => u.estado === 'aceptado').length;
    return { total: activos.length, aceptaron, pendientes: activos.length - aceptaron, pct: activos.length ? Math.round((aceptaron / activos.length) * 100) : 0 };
  });

  visibles = computed(() => {
    const q = this.buscar().trim().toLowerCase();
    return this.filas().filter((u) =>
      (!q || `${u.nombre} ${u.email}`.toLowerCase().includes(q)) &&
      (!this.filtroEstado() || (u.activo && u.estado === this.filtroEstado())) &&
      (!this.filtroClinica() || u.clinicas.some((c) => c.empresa_nombre === this.filtroClinica())));
  });

  historial = computed(() =>
    this.visibles()
      .flatMap((u) => u.aceptaciones.map((a) => ({ ...a, nombre: u.nombre, email: u.email })))
      .sort((a, b) => b.created_at.localeCompare(a.created_at)));

  filtrar(filtro: WritableSignal<string>, valor: string): void {
    filtro.set(valor);
    this.seleccionados.set(new Set()); // nunca actuar sobre alguien que ya no se ve
  }

  fecha(iso: string): string { return formatDate(iso, 'dd/MM/yyyy HH:mm', 'en-US'); }

  // ---------- Volver a pedir la aceptacion ----------
  seleccionados = signal<ReadonlySet<string>>(new Set());
  // Solo tiene sentido en quien ya acepto algo.
  elegibles = computed(() => this.visibles().filter((u) => u.vigentes.terminos || u.vigentes.privacidad));
  todos = computed(() => this.elegibles().length > 0 && this.elegibles().every((u) => this.seleccionados().has(u.id)));

  alternar(id: string): void {
    this.seleccionados.update((s) => {
      const nuevo = new Set(s);
      if (!nuevo.delete(id)) nuevo.add(id);
      return nuevo;
    });
  }
  alternarTodos(): void {
    this.seleccionados.set(this.todos() ? new Set() : new Set(this.elegibles().map((u) => u.id)));
  }

  panel = signal(false);
  password = signal('');
  guardando = signal(false);
  errorPanel = signal<string | null>(null);

  abrirPanel(): void {
    this.password.set('');
    this.errorPanel.set(null);
    this.panel.set(true);
  }

  ponerPendiente(): void {
    this.guardando.set(true);
    this.srv.ponerPendiente([...this.seleccionados()], this.password()).subscribe({
      next: () => {
        this.guardando.set(false);
        this.panel.set(false);
        this.toast.exito('Se les pedirá aceptar de nuevo al entrar.');
        this.cargar();
      },
      error: (err) => {
        this.guardando.set(false);
        this.errorPanel.set(err?.error?.mensaje || 'No se pudo completar la acción');
      },
    });
  }

  // Lo que se ve en la pestana actual.
  exportar(): void {
    const hoy = formatDate(new Date(), 'yyyy-MM-dd', 'en-US');
    if (this.pestana() === 'usuarios') {
      exportarCsv(`aceptaciones_${hoy}`, ['Nombre', 'Correo', 'Clínicas', 'Activo', ...DOCUMENTOS.map((d) => TITULO_LEGAL[d])],
        this.visibles().map((u) => [u.nombre, u.email, u.clinicasTexto, u.activo ? 'Sí' : 'No',
          ...DOCUMENTOS.map((d) => (u.vigentes[d] ? this.fecha(u.vigentes[d]!) : 'Pendiente'))]));
      return;
    }
    exportarCsv(`aceptaciones_historial_${hoy}`, ['Fecha', 'Nombre', 'Correo', 'Documento', 'Versión', 'IP', 'Navegador', 'Anulada', 'Anulada por'],
      this.historial().map((a) => [this.fecha(a.created_at), a.nombre, a.email, TITULO_LEGAL[a.documento], a.version, a.ip, a.navegador,
        a.anulada_en ? this.fecha(a.anulada_en) : '', a.anulada_por]));
  }
}
