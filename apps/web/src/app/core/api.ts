import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';
import type { ApiError } from './models';

/** Erro de API ja desembrulhado - as telas mostram `message` direto. */
export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiFailure';
  }
}

function unwrap(error: HttpErrorResponse): ApiFailure {
  const body = error.error as ApiError | undefined;
  if (body?.error?.message) {
    return new ApiFailure(error.status, body.error.code, body.error.message, body.error.details);
  }
  if (error.status === 0) {
    return new ApiFailure(0, 'network', 'Nao foi possivel falar com a API. Ela esta no ar?');
  }
  return new ApiFailure(error.status, 'unknown', error.message);
}

export type QueryValue = string | number | boolean | null | undefined;

@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient);

  private params(query?: Record<string, QueryValue>): HttpParams {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value === null || value === undefined || value === '') continue;
      params = params.set(key, String(value));
    }
    return params;
  }

  get<T>(path: string, query?: Record<string, QueryValue>): Observable<T> {
    return this.http.get<T>(path, { params: this.params(query) }).pipe(catchError((e) => throwError(() => unwrap(e))));
  }

  post<T>(path: string, body?: unknown): Observable<T> {
    return this.http.post<T>(path, body ?? {}).pipe(catchError((e) => throwError(() => unwrap(e))));
  }

  put<T>(path: string, body?: unknown): Observable<T> {
    return this.http.put<T>(path, body ?? {}).pipe(catchError((e) => throwError(() => unwrap(e))));
  }

  delete<T>(path: string): Observable<T> {
    return this.http.delete<T>(path).pipe(catchError((e) => throwError(() => unwrap(e))));
  }
}
