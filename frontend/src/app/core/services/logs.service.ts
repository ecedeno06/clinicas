import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { LogSistema, NivelLog, ParametrosLogs } from '../models/models';

@Injectable({ providedIn: 'root' })
export class LogsService {
  private base = `${environment.apiUrl}/logs`;
  constructor(private http: HttpClient) {}

  // Cualquier sesion (lo usa ToastService). El resto, solo super-admin.
  registrarExito(mensaje: string, pantalla: string): Observable<unknown> {
    return this.http.post(`${this.base}/registrar`, { mensaje, pantalla });
  }

  // Los filtros vacios no se envian; sin fechas trae todo (max. 500).
  listar(filtros: Record<string, string>): Observable<LogSistema[]> {
    const params = Object.fromEntries(Object.entries(filtros).filter(([, v]) => v));
    return this.http.get<LogSistema[]>(this.base, { params });
  }

  eliminar(ids: string[], password: string): Observable<{ eliminados: number }> {
    return this.http.post<{ eliminados: number }>(`${this.base}/eliminar`, { ids, password });
  }

  // Con dias: cuantos registros se borrarian con ese valor.
  parametros(dias?: number): Observable<ParametrosLogs> {
    return this.http.get<ParametrosLogs>(`${this.base}/parametros`, { params: dias ? { dias } : {} });
  }

  guardarParametros(dias_retencion: number, niveles: NivelLog[], password: string): Observable<{ borrados: number }> {
    return this.http.put<{ borrados: number }>(`${this.base}/parametros`, { dias_retencion, niveles, password });
  }
}
