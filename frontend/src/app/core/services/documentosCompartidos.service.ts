import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ContextoDocumento, OrdenPdf, RecetaPdf } from '../utils/documentosPdf.util';

export type TipoDocumento = 'receta' | 'orden';

// Enlace vigente que se le mando al paciente. documento_id: la receta u orden.
export interface EnlaceDocumento {
  id: string;
  documento_id: string;
  expira_en: string;
  aperturas: number;
  abierto_en: string | null;
  created_at: string;
}

export interface DocumentoCompartido extends ContextoDocumento {
  fecha_cita: string;
  expira_en: string;
  receta?: RecetaPdf;
  orden?: OrdenPdf;
}

@Injectable({ providedIn: 'root' })
export class DocumentosCompartidosService {
  private base = `${environment.apiUrl}/documentos-compartidos`;
  constructor(private http: HttpClient) {}

  listar(pacienteId: string): Observable<EnlaceDocumento[]> {
    return this.http.get<EnlaceDocumento[]>(this.base, { params: { paciente_id: pacienteId } });
  }
  // El token solo viene aqui, al crearlo.
  crear(tipo: TipoDocumento, documentoId: string): Observable<EnlaceDocumento & { token: string }> {
    return this.http.post<EnlaceDocumento & { token: string }>(this.base, { tipo, documento_id: documentoId });
  }
  anular(id: string): Observable<void> { return this.http.delete<void>(`${this.base}/${id}`); }

  // Publica, sin sesion.
  ver(token: string, fechaNacimiento: string): Observable<DocumentoCompartido> {
    return this.http.post<DocumentoCompartido>(`${this.base}/ver`, { token, fecha_nacimiento: fechaNacimiento });
  }
}
