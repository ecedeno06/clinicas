import { Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, Subject, tap } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface Punto { lat: number; lng: number; }

// Visita a domicilio: el lugar y, mientras el doctor viaja, por donde viene.
export interface Visita {
  fase: 'programada' | 'en_camino' | 'llego';
  vigente: boolean;
  puede_salir: boolean;
  direccion: string | null;
  // null: todavia nadie ha dicho donde es.
  destino: Punto | null;
  referencias: string | null;
  // El paciente confirmo el punto; si no, es aproximado.
  confirmada: boolean;
  salida_en: string | null;
  llegada_en: string | null;
  doctor: Punto | null;
  hace_segundos: number | null;
  cerca: boolean;
  km: number | null;
  minutos: number | null;
  aprox: boolean;
  trazo: [number, number][] | null;
}

// Quien viene: su etiqueta en el mapa. La foto es un data URI.
export interface FichaDoctor { nombre: string; especialidad: string | null; telefono: string | null; foto: string | null; }

export interface VisitaDelPaciente {
  fecha: string;
  hora_inicio: string;
  doctor_nombre: string;
  empresa_nombre: string;
  paciente_nombre: string;
  visita: Visita;
}

// Lo que se abre en el panel; propia: la ve su doctor, que puede salir y llegar.
export interface VisitaAbierta { citaId: string; paciente: string; propia: boolean; }

// Lo que se manda al guardar la cita: una direccion del paciente, u otro lugar.
export type LugarVisita =
  | { direccion_id: string }
  | (Punto & { direccion: string; autoriza: boolean });

@Injectable({ providedIn: 'root' })
export class VisitasService {
  private base = `${environment.apiUrl}/citas`;
  private basePaciente = `${environment.apiUrl}/visita-paciente`;

  // El panel esta montado una sola vez, en el layout: se abre desde Citas y
  // desde la barra del viaje en curso.
  readonly abierta = signal<VisitaAbierta | null>(null);
  // Salio, llego o cancelo: la lista de citas se actualiza.
  readonly cambios = new Subject<void>();

  constructor(private http: HttpClient) {}

  ver(citaId: string): Observable<Visita> { return this.http.get<Visita>(`${this.base}/${citaId}/visita`); }
  doctor(citaId: string): Observable<FichaDoctor> { return this.http.get<FichaDoctor>(`${this.base}/${citaId}/visita/doctor`); }
  salir(citaId: string): Observable<Visita> {
    return this.http.post<Visita>(`${this.base}/${citaId}/visita/salir`, {}).pipe(tap(() => this.cambios.next()));
  }
  cancelarSalida(citaId: string): Observable<Visita> {
    return this.http.delete<Visita>(`${this.base}/${citaId}/visita/salir`).pipe(tap(() => this.cambios.next()));
  }
  llegar(citaId: string): Observable<Visita> {
    return this.http.post<Visita>(`${this.base}/${citaId}/visita/llegar`, {}).pipe(tap(() => this.cambios.next()));
  }
  // activa false: el viaje termino y hay que dejar de enviar.
  enviarUbicacion(citaId: string, punto: Punto): Observable<{ activa: boolean }> {
    return this.http.post<{ activa: boolean }>(`${this.base}/${citaId}/visita/ubicacion`, punto);
  }
  renovarEnlace(citaId: string): Observable<void> { return this.http.post<void>(`${this.base}/${citaId}/visita/enlace`, {}); }

  // ---------- El paciente, desde su enlace y sin sesion ----------
  verComoPaciente(token: string, fecha_nacimiento: string): Observable<VisitaDelPaciente> {
    return this.http.post<VisitaDelPaciente>(`${this.basePaciente}/ver`, { token, fecha_nacimiento });
  }
  doctorComoPaciente(token: string, fecha_nacimiento: string): Observable<FichaDoctor> {
    return this.http.post<FichaDoctor>(`${this.basePaciente}/doctor`, { token, fecha_nacimiento });
  }
  confirmarLugar(token: string, fecha_nacimiento: string, punto: Punto, referencias: string): Observable<VisitaDelPaciente> {
    return this.http.post<VisitaDelPaciente>(`${this.basePaciente}/lugar`, { token, fecha_nacimiento, ...punto, referencias });
  }
}
