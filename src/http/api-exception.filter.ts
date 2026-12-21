import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { STATUS_CODES } from 'node:http';
import type { FastifyReply, FastifyRequest } from 'fastify';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const reply = http.getResponse<FastifyReply>();
    const status =
      exception instanceof HttpException ? exception.getStatus() : 500;

    if (status >= 500) {
      request.log.error({ status }, 'request failed');
    }
    // Untrusted parser errors and exception messages may contain request data.
    const error = {
      code: HttpStatus[status] ?? 'HTTP_ERROR',
      message: STATUS_CODES[status] ?? 'Request failed',
      request_id: request.id,
    };
    void reply.code(status).send({ error });
  }
}
