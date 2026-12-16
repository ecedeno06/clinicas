import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AccesoFicha } from '../models/models';

@Injectable({ providedIn: 'root' })
export class AccesosFichaService {
  private readonly http = inject(HttpClient);

  listar(filtros: { desde: string; hasta: string; buscar: string }): Observable<{ accesos: AccesoFicha[]; hay_mas: boolean }> {
    return this.http.get<{ accesos: AccesoFicha[]; hay_mas: boolean }>(`${environment.apiUrl}/accesos-ficha`, { params: filtros });
  }
}
