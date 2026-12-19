import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

export type Jornada = 'manana' | 'tarde' | 'cualquiera';
export const TEXTO_JORNADA: Record<Jornada, string> = {
  manana: 'En la mañana',
  tarde: 'En la tarde',
  cualquiera: 'A cualquier hora',
};

export type ModalidadSolicitud = 'virtual' | 'domicilio';
export const TEXTO_MODALIDAD: Record<ModalidadSolicitud, string> = {
  virtual: 'Por video',
  domicilio: 'A domicilio',
};

// Tarifa mas baja de los doctores, en general y por especialidad (null = sin definir).
export interface TarifaDesde { desde: number | null; por_especialidad: Record<string, number> }

export type EstadoSolicitud = 'pendiente' | 'aceptada' | 'rechazada';

// Ficha que puede ser de la misma persona. exacta: tiene la misma cedula.
export interface Coincidencia {
  id: string;
  nombre: string;
  identificacion: string | null;
  telefono: string | null;
  exacta: boolean | null;
  de_la_clinica: boolean;
  nacimiento_igual: boolean;
}

export interface SolicitudCita {
  id: string;
  nombre: string;
  identificacion: string;
  fecha_nacimiento: string;
  responsable: string | null;
  telefono: string;
  acepta_whatsapp: boolean;
  email: string;
  especialidad_id: string | null;
  especialidad_nombre: string | null;
  motivo: string;
  fecha_preferida: string;
  jornada: Jornada;
  modalidad: ModalidadSolicitud;
  direccion: string | null;
  estado: EstadoSolicitud;
  verificada_en: string;
  paciente_id: string | null;
  paciente_nombre: string | null;
  motivo_rechazo: string | null;
  atendida_en: string | null;
  atendida_por_nombre: string | null;
  cita_fecha: string | null;
  cita_hora: string | null;
  coincidencias?: Coincidencia[];
}

// motivo: por que no se puede publicar, o null.
export interface PaginaSolicitud { codigo: string | null; activa: boolean; motivo: string | null }

export interface ClinicaPublica {
  nombre: string;
  logo: string | null;
  telefono: string | null;
  especialidades: { id: string; nombre: string }[];
  // Fechas que se pueden pedir.
  desde: string;
  hasta: string;
  tarifas: Record<ModalidadSolicitud, TarifaDesde>;
}

export interface DatosSolicitud {
  nombre: string;
  identificacion: string;
  fecha_nacimiento: string;
  responsable: string;
  telefono: string;
  acepta_whatsapp: boolean;
  email: string;
  especialidad_id: string;
  motivo: string;
  fecha_preferida: string;
  jornada: Jornada;
  modalidad: ModalidadSolicitud;
  direccion: string;
  acepta_privacidad: boolean;
  datos_sensibles: boolean;
}

@Injectable({ providedIn: 'root' })
export class SolicitudesService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/solicitudes`;

  // Personal de la clinica.
  listar(estado: EstadoSolicitud): Observable<SolicitudCita[]> {
    return this.http.get<SolicitudCita[]>(this.base, { params: { estado } });
  }
  obtener(id: string): Observable<SolicitudCita> { return this.http.get<SolicitudCita>(`${this.base}/${id}`); }
  // pacienteId null: crea la ficha.
  prepararPaciente(id: string, pacienteId: string | null): Observable<{ paciente_id: string }> {
    return this.http.post<{ paciente_id: string }>(`${this.base}/${id}/paciente`, { paciente_id: pacienteId });
  }
  rechazar(id: string, motivo: string): Observable<{ avisada: boolean }> {
    return this.http.post<{ avisada: boolean }>(`${this.base}/${id}/rechazar`, { motivo });
  }
  pagina(): Observable<PaginaSolicitud> { return this.http.get<PaginaSolicitud>(`${this.base}/pagina`); }
  guardarPagina(activa: boolean): Observable<PaginaSolicitud> { return this.http.put<PaginaSolicitud>(`${this.base}/pagina`, { activa }); }

  // Sin sesion: quien pide la cita.
  private publica(codigo: string): string { return `${environment.apiUrl}/pedir-cita/${encodeURIComponent(codigo)}`; }
  clinica(codigo: string): Observable<ClinicaPublica> { return this.http.get<ClinicaPublica>(this.publica(codigo)); }
  pedir(codigo: string, datos: DatosSolicitud): Observable<{ id: string; email: string }> {
    return this.http.post<{ id: string; email: string }>(this.publica(codigo), datos);
  }
  reenviar(codigo: string, id: string): Observable<unknown> { return this.http.post(`${this.publica(codigo)}/reenviar`, { id }); }
  confirmar(codigo: string, id: string, clave: string): Observable<unknown> {
    return this.http.post(`${this.publica(codigo)}/confirmar`, { id, codigo: clave });
  }
}
