export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'HttpError';
  }

  toJSON() {
    return {
      error: {
        code: this.code,
        message: this.message,
        details: this.details ?? undefined,
      },
    };
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new HttpError(400, 'bad_request', message, details);

export const unauthorized = (message = 'Credenciais ausentes ou invalidas.') =>
  new HttpError(401, 'unauthorized', message);

export const forbidden = (message: string, details?: unknown) => new HttpError(403, 'forbidden', message, details);

export const notFound = (message = 'Recurso nao encontrado.') => new HttpError(404, 'not_found', message);

export const conflict = (message: string, details?: unknown) => new HttpError(409, 'conflict', message, details);

export const unprocessable = (message: string, details?: unknown) =>
  new HttpError(422, 'unprocessable_entity', message, details);

export const tooManyRequests = (message = 'Excesso de tentativas.') =>
  new HttpError(429, 'too_many_requests', message);

export const serviceUnavailable = (message: string, details?: unknown) =>
  new HttpError(503, 'service_unavailable', message, details);
