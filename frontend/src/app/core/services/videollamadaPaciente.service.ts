import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AccesoVideollamada, EstadoVideollamada, SalaVideollamada } from '../models/models';

export interface CitaPorVideo {
  fecha: string;
  hora_inicio: string;
  doctor_nombre: string;
  empresa_nombre: string;
  empresa_logo: string | null;
  paciente_nombre: string;
  // Para poder entrar; 0 o menos: ya se puede.
  faltan_segundos: number;
  autorizacion: { version: string; contenido: string } | null;
}

// El paciente entra desde su enlace, sin sesion: cada llamada lleva el enlace
// y la fecha de nacimiento.
@Injectable({ providedIn: 'root' })
export class VideollamadaPacienteService {
  private base = `${environment.apiUrl}/videollamada-paciente`;
  constructor(private http: HttpClient) {}

  ver(token: string, fecha_nacimiento: string): Observable<CitaPorVideo> {
    return this.http.post<CitaPorVideo>(`${this.base}/ver`, { token, fecha_nacimiento });
  }
  autorizar(token: string, fecha_nacimiento: string, version: string): Observable<void> {
    return this.http.post<void>(`${this.base}/autorizar`, { token, fecha_nacimiento, version });
  }
  sala(token: string, fecha_nacimiento: string): SalaVideollamada {
    return {
      entrar: this.http.post<AccesoVideollamada>(`${this.base}/entrar`, { token, fecha_nacimiento }),
      estado: this.http.post<EstadoVideollamada>(`${this.base}/estado`, { token }),
    };
  }
}
