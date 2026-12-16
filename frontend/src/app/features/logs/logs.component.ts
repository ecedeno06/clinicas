import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { formatDate, JsonPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LogSistema, NivelLog, ParametrosLogs } from '../../core/models/models';
import { LogsService } from '../../core/services/logs.service';
import { ToastService } from '../../core/services/toast.service';

type ColumnaLog = 'fecha' | 'mensaje' | 'ruta' | 'usuario' | 'clinica' | 'status';
const FILTROS_VACIOS: Record<ColumnaLog, string> = { fecha: '', mensaje: '', ruta: '', usuario: '', clinica: '', status: '' };

const diaISO = (d: Date) => formatDate(d, 'yyyy-MM-dd', 'en-US');

// Logs del sistema (solo super-admin, todas las clinicas): errores,
// operaciones rechazadas y los mensajes de exito que vio el usuario. La
// busqueda por fechas, nivel y texto es del servidor (max. 500); los filtros
// por columna y el orden, sobre lo ya cargado.
@Component({
  selector: 'app-logs',
  standalone: true,
  imports: [FormsModule, JsonPipe],
  templateUrl: './logs.component.html',
  styleUrl: './logs.component.css',
})
export class LogsComponent implements OnInit {
  private readonly srv = inject(LogsService);
  private readonly toast = inject(ToastService);

  readonly niveles: { valor: NivelLog; texto: string; nota: string }[] = [
    { valor: 'error', texto: 'Errores', nota: 'Fallas del sistema' },
    { valor: 'advertencia', texto: 'Advertencias', nota: 'Operaciones que el sistema rechazó: datos inválidos, choques de horario, contraseñas incorrectas' },
    { valor: 'exito', texto: 'Éxito', nota: 'Mensajes de confirmación que vio el usuario: cita creada, paciente guardado...' },
  ];
  readonly columnas: { id: ColumnaLog; titulo: string }[] = [
    { id: 'fecha', titulo: 'Fecha' },
    { id: 'mensaje', titulo: 'Mensaje' },
    { id: 'ruta', titulo: 'Ruta' },
    { id: 'usuario', titulo: 'Usuario' },
    { id: 'clinica', titulo: 'Clínica' },
    { id: 'status', titulo: 'Código' },
  ];

  logs = signal<LogSistema[]>([]);
  cargando = signal(false);
  error = signal<string | null>(null);

  // ---------- Busqueda (servidor) ----------
  desde = signal('');
  hasta = signal('');
  nivel = signal('');
  mensaje = signal('');

  ngOnInit(): void {
    const hoy = new Date();
    this.hasta.set(diaISO(hoy));
    this.desde.set(diaISO(new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 7)));
    this.buscar();
  }

  buscar(): void {
    this.cargando.set(true);
    this.error.set(null);
    this.seleccionados.set(new Set());
    this.srv.listar({ desde: this.desde(), hasta: this.hasta(), nivel: this.nivel(), mensaje: this.mensaje().trim() }).subscribe({
      next: (data) => { this.logs.set(data); this.cargando.set(false); },
      error: (err) => {
        this.logs.set([]);
        this.error.set(err?.error?.mensaje || 'No se pudieron cargar los logs');
        this.cargando.set(false);
      },
    });
  }

  // ---------- Filtros por columna y orden ----------
  filtros = signal({ ...FILTROS_VACIOS });
  hayFiltros = computed(() => Object.values(this.filtros()).some((v) => v.trim()));
  orden = signal<{ columna: ColumnaLog; asc: boolean }>({ columna: 'fecha', asc: false });

  filtrar(columna: ColumnaLog, valor: string): void {
    this.filtros.update((f) => ({ ...f, [columna]: valor }));
    this.seleccionados.set(new Set()); // nunca borrar algo que ya no se ve
  }
  limpiarFiltros(): void { this.filtros.set({ ...FILTROS_VACIOS }); }

  ordenarPor(columna: ColumnaLog): void {
    this.orden.update((o) => ({ columna, asc: o.columna === columna ? !o.asc : true }));
  }

  texto(l: LogSistema, columna: ColumnaLog): string {
    switch (columna) {
      case 'fecha': return this.fecha(l.created_at);
      case 'mensaje': return l.mensaje;
      case 'ruta': return `${l.metodo_http || ''} ${l.ruta || ''}`.trim();
      case 'usuario': return `${l.usuario_nombre || ''} ${l.usuario_email || ''}`.trim();
      case 'clinica': return l.empresa_nombre || '';
      case 'status': return String(l.status_http ?? '');
    }
  }

  visibles = computed(() => {
    const activos = (Object.entries(this.filtros()) as [ColumnaLog, string][])
      .map(([c, v]) => [c, v.trim().toLowerCase()] as const).filter(([, v]) => v);
    const { columna, asc } = this.orden();
    const valor = (l: LogSistema) => (columna === 'fecha' ? l.created_at : this.texto(l, columna).toLowerCase());
    return this.logs()
      .filter((l) => activos.every(([c, v]) => this.texto(l, c).toLowerCase().includes(v)))
      .sort((a, b) => valor(a).localeCompare(valor(b)) * (asc ? 1 : -1));
  });

  fecha(iso: string): string { return formatDate(iso, 'dd/MM/yyyy HH:mm:ss', 'en-US'); }
  nombreNivel(n: NivelLog): string { return { error: 'Error', advertencia: 'Advertencia', exito: 'Éxito' }[n]; }
  claseNivel(n: NivelLog): string { return { error: 'badge-red', advertencia: 'badge-amber', exito: 'badge-green' }[n]; }

  detalle = signal<LogSistema | null>(null);

  // ---------- Seleccion, exportar ----------
  seleccionados = signal<ReadonlySet<string>>(new Set());
  todosSeleccionados = computed(() => this.visibles().length > 0 && this.visibles().every((l) => this.seleccionados().has(l.id)));

  alternar(id: string): void {
    this.seleccionados.update((s) => {
      const nuevo = new Set(s);
      if (!nuevo.delete(id)) nuevo.add(id);
      return nuevo;
    });
  }
  alternarTodos(): void {
    this.seleccionados.set(this.todosSeleccionados() ? new Set() : new Set(this.visibles().map((l) => l.id)));
  }

  // Exactamente lo que se ve (filtrado y ordenado), una linea por log.
  exportar(): void {
    const lineas = this.visibles().map((l) =>
      `[${this.fecha(l.created_at)}] [${l.nivel}] ${this.texto(l, 'ruta') || '-'} | ${l.status_http ?? '-'} | ${l.mensaje} | ${this.texto(l, 'usuario') || 'Sin usuario'} | ${l.empresa_nombre || '-'}`);
    const url = URL.createObjectURL(new Blob([lineas.join('\r\n')], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `logs_${diaISO(new Date())}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ---------- Acciones con contrasena ----------
  panel = signal<'eliminar' | 'retencion' | null>(null);
  password = signal('');
  guardando = signal(false);
  errorPanel = signal<string | null>(null);

  abrirEliminar(): void { this.abrirPanel('eliminar'); }

  private abrirPanel(cual: 'eliminar' | 'retencion'): void {
    this.password.set('');
    this.errorPanel.set(null);
    this.panel.set(cual);
  }

  private fallaPanel(err: { error?: { mensaje?: string } }): void {
    this.guardando.set(false);
    this.errorPanel.set(err?.error?.mensaje || 'No se pudo completar la acción');
  }

  eliminar(): void {
    this.guardando.set(true);
    this.srv.eliminar([...this.seleccionados()], this.password()).subscribe({
      next: (r) => {
        this.guardando.set(false);
        this.panel.set(null);
        this.toast.exito(`${r.eliminados} log(s) eliminado(s).`);
        this.buscar();
      },
      error: (err) => this.fallaPanel(err),
    });
  }

  // ---------- Retencion ----------
  retencion = signal<ParametrosLogs | null>(null);
  dias = signal<number | null>(null);
  nivelesElegidos = signal<ReadonlySet<NivelLog>>(new Set());
  diasValidos = computed(() => {
    const d = this.dias();
    const r = this.retencion();
    return d !== null && !!r && Number.isInteger(d) && d >= r.minimo && d <= r.maximo;
  });
  private espera?: ReturnType<typeof setTimeout>;

  abrirRetencion(): void {
    this.srv.parametros().subscribe({
      next: (r) => {
        this.retencion.set(r);
        this.dias.set(r.dias_retencion);
        this.nivelesElegidos.set(new Set(r.niveles));
        this.abrirPanel('retencion');
      },
      error: (err) => this.toast.errorHttp(err, 'No se pudo cargar la retención'),
    });
  }

  // Al cambiar los dias se vuelve a contar cuantos se borrarian.
  cambiarDias(d: number | null): void {
    this.dias.set(d);
    clearTimeout(this.espera);
    if (!this.diasValidos()) return;
    this.espera = setTimeout(() => {
      this.srv.parametros(d!).subscribe({ next: (r) => { if (this.dias() === d) this.retencion.set(r); }, error: () => {} });
    }, 300);
  }

  alternarNivel(n: NivelLog): void {
    this.nivelesElegidos.update((s) => {
      const nuevo = new Set(s);
      if (!nuevo.delete(n)) nuevo.add(n);
      return nuevo;
    });
  }

  peso(bytes: number): string {
    return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
  }

  guardarRetencion(): void {
    this.guardando.set(true);
    this.srv.guardarParametros(this.dias()!, [...this.nivelesElegidos()], this.password()).subscribe({
      next: (r) => {
        this.guardando.set(false);
        this.panel.set(null);
        this.toast.exito(`Retención de logs: ${this.dias()} días. ${r.borrados} registro(s) borrado(s).`);
        this.buscar();
      },
      error: (err) => this.fallaPanel(err),
    });
  }
}
