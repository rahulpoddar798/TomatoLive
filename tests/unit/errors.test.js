import { expect, it, jest } from '@jest/globals';
import { ApiExceptionFilter } from '../../dist/http/api-exception.filter.js';

it('hides unexpected exception details from clients and logs', () => {
  const reply = { code: jest.fn().mockReturnThis(), send: jest.fn() };
  const request = { id: 'trace', log: { error: jest.fn() } };
  const host = {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => reply,
    }),
  };
  new ApiExceptionFilter().catch(new Error('private canary'), host);
  expect(reply.code).toHaveBeenCalledWith(500);
  expect(reply.send).toHaveBeenCalledWith({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Internal Server Error',
      request_id: 'trace',
    },
  });
  expect(request.log.error).toHaveBeenCalled();
  expect(JSON.stringify(request.log.error.mock.calls)).not.toContain('canary');
});
