import axios from 'axios';
import * as httpClient from '../../src/helpers/httpClient';
import * as cookieJars from '../../src/helpers/cookieJars';
import { createReporterMock } from '../mocks/reporter.mock';

// Mock axios
jest.mock('axios');

describe('httpClient', () => {
  let ctx;
  let mockReporter;

  beforeEach(() => {
    // Reset mocks
    jest.clearAllMocks();
    
    // Create mock reporter
    mockReporter = createReporterMock();
    
    // Create test context
    ctx = {
      env: {
        BASE_URL: 'https://api.example.com'
      },
      reporter: mockReporter
    };

    // Mock process.exit to prevent test termination
    process.exit = jest.fn() as unknown as typeof process.exit;
  });

  describe('headers generation', () => {
    it('should include X-API-KEY header when provided', async () => {
      ctx.env.X_API_KEY = 'test-api-key';
      
      (axios.request as jest.Mock).mockResolvedValue({
        headers: { get: jest.fn().mockReturnValue('application/json') },
        status: 200,
        data: { success: true }
      });

      await httpClient.get(ctx, '/test');

      expect(axios.request).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: expect.objectContaining({
            'x-api-key': 'test-api-key'
          })
        })
      );
    });

    it('should include Basic Auth header when HTTP_BASIC_AUTH is provided', async () => {
      ctx.env.HTTP_BASIC_AUTH = 'user:password';
      
      (axios.request as jest.Mock).mockResolvedValue({
        headers: { get: jest.fn().mockReturnValue('application/json') },
        status: 200,
        data: { success: true }
      });

      await httpClient.get(ctx, '/test');

      const expectedAuth = `Basic ${Buffer.from('user:password').toString('base64')}`;
      expect(axios.request).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: expect.objectContaining({
            'Authorization': expectedAuth
          })
        })
      );
    });

    it('should merge multiple headers', async () => {
      ctx.env.X_API_KEY = 'test-api-key';
      ctx.env.HTTP_BASIC_AUTH = 'user:password';
      
      (axios.request as jest.Mock).mockResolvedValue({
        headers: { get: jest.fn().mockReturnValue('application/json') },
        status: 200,
        data: { success: true }
      });

      await httpClient.get(ctx, '/test');

      const expectedAuth = `Basic ${Buffer.from('user:password').toString('base64')}`;
      expect(axios.request).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: expect.objectContaining({
            'x-api-key': 'test-api-key',
            'Authorization': expectedAuth
          })
        })
      );
    });
  });

  describe('GET requests', () => {
    it('should make a successful GET request', async () => {
      const mockResponse = {
        headers: { get: jest.fn().mockReturnValue('application/json') },
        status: 200,
        data: { message: 'success' }
      };
      
      (axios.request as jest.Mock).mockResolvedValue(mockResponse);

      const [_headers, status, body] = await httpClient.get(ctx, '/users');

      expect(axios.request).toHaveBeenCalledWith({
        url: 'https://api.example.com/users',
        method: 'GET',
        headers: {}
      });
      
      expect(status).toBe(200);
      expect(body).toEqual({ message: 'success' });
      expect(mockReporter.request).toHaveBeenCalled();
      expect(mockReporter.response).toHaveBeenCalled();
    });

    it('should handle GET request with custom headers', async () => {
      const mockResponse = {
        headers: { get: jest.fn().mockReturnValue('application/json') },
        status: 200,
        data: { message: 'success' }
      };
      
      (axios.request as jest.Mock).mockResolvedValue(mockResponse);

      await httpClient.get(ctx, '/users', {
        headers: { 'Custom-Header': 'value' }
      });

      expect(axios.request).toHaveBeenCalledWith({
        url: 'https://api.example.com/users',
        method: 'GET',
        headers: { 'Custom-Header': 'value' }
      });
    });
  });

  describe('POST requests', () => {
    it('should make a POST request with JSON data', async () => {
      const mockResponse = {
        headers: { get: jest.fn().mockReturnValue('application/json') },
        status: 201,
        data: { id: 1, name: 'Test' }
      };
      
      (axios.request as jest.Mock).mockResolvedValue(mockResponse);

      const postData = { name: 'Test User', email: 'test@example.com' };
      const [_headers, status, body] = await httpClient.post(ctx, '/users', {
        data: postData
      });

      expect(axios.request).toHaveBeenCalledWith({
        url: 'https://api.example.com/users',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        data: JSON.stringify(postData)
      });
      
      expect(status).toBe(201);
      expect(body).toEqual({ id: 1, name: 'Test' });
    });

    it('should handle POST request with body property', async () => {
      const mockResponse = {
        headers: { get: jest.fn().mockReturnValue('application/json') },
        status: 201,
        data: { success: true }
      };
      
      (axios.request as jest.Mock).mockResolvedValue(mockResponse);

      const postBody = { key: 'value' };
      await httpClient.post(ctx, '/endpoint', {
        body: postBody
      });

      expect(axios.request).toHaveBeenCalledWith({
        url: 'https://api.example.com/endpoint',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        data: JSON.stringify(postBody)
      });
    });

    it('should handle POST request with string data', async () => {
      const mockResponse = {
        headers: { get: jest.fn().mockReturnValue('text/plain') },
        status: 200,
        data: 'OK'
      };
      
      (axios.request as jest.Mock).mockResolvedValue(mockResponse);

      await httpClient.post(ctx, '/text', {
        data: 'plain text data'
      });

      expect(axios.request).toHaveBeenCalledWith({
        url: 'https://api.example.com/text',
        method: 'POST',
        headers: {},
        data: 'plain text data'
      });
    });
  });

  describe('PUT requests', () => {
    it('should make a PUT request', async () => {
      const mockResponse = {
        headers: { get: jest.fn().mockReturnValue('application/json') },
        status: 200,
        data: { updated: true }
      };
      
      (axios.request as jest.Mock).mockResolvedValue(mockResponse);

      const putData = { name: 'Updated Name' };
      const [_headers, status, body] = await httpClient.put(ctx, '/users/1', {
        data: putData
      });

      expect(axios.request).toHaveBeenCalledWith({
        url: 'https://api.example.com/users/1',
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        data: JSON.stringify(putData)
      });
      
      expect(status).toBe(200);
      expect(body).toEqual({ updated: true });
    });
  });

  describe('DELETE requests', () => {
    it('should make a DELETE request', async () => {
      const mockResponse = {
        headers: { get: jest.fn().mockReturnValue('application/json') },
        status: 204,
        data: ''
      };
      
      (axios.request as jest.Mock).mockResolvedValue(mockResponse);

      const [_headers, status, body] = await httpClient.del(ctx, '/users/1');

      expect(axios.request).toHaveBeenCalledWith({
        url: 'https://api.example.com/users/1',
        method: 'DELETE',
        headers: {}
      });
      
      expect(status).toBe(204);
      expect(body).toBe('');
    });
  });

  describe('PATCH requests', () => {
    it('should make a PATCH request', async () => {
      const mockResponse = {
        headers: { get: jest.fn().mockReturnValue('application/json') },
        status: 200,
        data: { patched: true }
      };
      
      (axios.request as jest.Mock).mockResolvedValue(mockResponse);

      const patchData = { field: 'new value' };
      const [_headers, status, body] = await httpClient.patch(ctx, '/users/1', {
        data: patchData
      });

      expect(axios.request).toHaveBeenCalledWith({
        url: 'https://api.example.com/users/1',
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        data: JSON.stringify(patchData)
      });
      
      expect(status).toBe(200);
      expect(body).toEqual({ patched: true });
    });
  });

  describe('Error handling', () => {
    it('should reject on network errors without killing the process', async () => {
      const networkError = new Error('Network Error');

      (axios.request as jest.Mock).mockRejectedValue(networkError);

      await expect(httpClient.get(ctx, '/test')).rejects.toThrow('Network Error');

      expect(process.exit).not.toHaveBeenCalled();
      expect(console.error).toHaveBeenCalledWith('Error:', 'Network Error');
    });

    it('should return HTTP error responses as regular responses', async () => {
      const errorResponse = new Error('Request failed');
      (errorResponse as any).response = {
        status: 404,
        headers: { 'content-type': 'application/json' },
        data: { error: 'Not Found' }
      };

      (axios.request as jest.Mock).mockRejectedValue(errorResponse);

      const [, status, body] = await httpClient.get(ctx, '/notfound');

      expect(process.exit).not.toHaveBeenCalled();
      expect(status).toBe(404);
      expect(body).toEqual({ error: 'Not Found' });
    });

    it('should return error responses with string data', async () => {
      const errorResponse = new Error('Request failed');
      (errorResponse as any).response = {
        status: 500,
        headers: { 'content-type': 'text/plain' },
        data: 'Internal Server Error'
      };

      (axios.request as jest.Mock).mockRejectedValue(errorResponse);

      const [, status, body] = await httpClient.get(ctx, '/error');

      expect(process.exit).not.toHaveBeenCalled();
      expect(status).toBe(500);
      expect(body).toBe('Internal Server Error');
    });
  });

  describe('SSL certificate handling', () => {
    it('should bypass SSL certificate check when skipCertCheck is true', async () => {
      // Store original value and delete it to ensure it's undefined
      const originalValue = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      
      const mockResponse = {
        headers: { get: jest.fn().mockReturnValue('application/json') },
        status: 200,
        data: { success: true }
      };
      
      (axios.request as jest.Mock).mockResolvedValue(mockResponse);

      await httpClient.get(ctx, '/secure', { skipCertCheck: true });

      // Verify that the environment variable was temporarily set to 0
      expect(axios.request).toHaveBeenCalled();
      
      // After the request, the original value should be restored
      // The httpClient sets it back to undefined string if it was undefined
      expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).toBe('undefined');
      
      // Restore original value if it existed
      if (originalValue !== undefined) {
        process.env.NODE_TLS_REJECT_UNAUTHORIZED = originalValue;
      }
    });

    it('should not modify SSL settings when skipCertCheck is false', async () => {
      const originalValue = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      
      const mockResponse = {
        headers: { get: jest.fn().mockReturnValue('application/json') },
        status: 200,
        data: { success: true }
      };
      
      (axios.request as jest.Mock).mockResolvedValue(mockResponse);

      await httpClient.get(ctx, '/secure', { skipCertCheck: false });

      expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).toBe(originalValue);
    });
  });

  describe('Context case filtering', () => {
    it('should use case-specific environment variables', async () => {
      ctx.case = 'dev';
      ctx.env = {
        BASE_URL: 'https://api.example.com',
        BASE_URL_dev: 'https://dev.api.example.com',
        X_API_KEY: 'prod-key',
        X_API_KEY_dev: 'dev-key'
      };
      
      const mockResponse = {
        headers: { get: jest.fn().mockReturnValue('application/json') },
        status: 200,
        data: { success: true }
      };
      
      (axios.request as jest.Mock).mockResolvedValue(mockResponse);

      await httpClient.get(ctx, '/test');

      expect(axios.request).toHaveBeenCalledWith({
        url: 'https://dev.api.example.com/test',
        method: 'GET',
        headers: { 'x-api-key': 'dev-key' }
      });
    });

    it('should handle missing case gracefully', async () => {
      ctx.case = '';
      
      const mockResponse = {
        headers: { get: jest.fn().mockReturnValue('application/json') },
        status: 200,
        data: { success: true }
      };
      
      (axios.request as jest.Mock).mockResolvedValue(mockResponse);

      await httpClient.get(ctx, '/test');

      expect(axios.request).toHaveBeenCalledWith({
        url: 'https://api.example.com/test',
        method: 'GET',
        headers: {}
      });
    });
  });

  describe('Response formatting', () => {
    it('should handle JSON responses correctly', async () => {
      const mockResponse = {
        headers: { 
          get: jest.fn().mockReturnValue('application/json')
        },
        status: 200,
        data: { key: 'value' }
      };
      
      (axios.request as jest.Mock).mockResolvedValue(mockResponse);

      const [_headers, status, body] = await httpClient.get(ctx, '/json');

      expect(status).toBe(200);
      expect(body).toEqual({ key: 'value' });
    });

    it('should handle non-JSON responses', async () => {
      const mockResponse = {
        headers: { 
          get: jest.fn().mockReturnValue('text/html')
        },
        status: 200,
        data: '<html>Test</html>'
      };
      
      (axios.request as jest.Mock).mockResolvedValue(mockResponse);

      const [_headers, status, body] = await httpClient.get(ctx, '/html');

      expect(status).toBe(200);
      expect(body).toBe('<html>Test</html>');
    });

    it('should handle empty response body', async () => {
      const mockResponse = {
        headers: { 
          get: jest.fn().mockReturnValue(null)
        },
        status: 204,
        data: ''
      };
      
      (axios.request as jest.Mock).mockResolvedValue(mockResponse);

      const [_headers, status, body] = await httpClient.get(ctx, '/empty');

      expect(status).toBe(204);
      expect(body).toBe('');
    });
  });

  describe('Reporter integration', () => {
    it('should call reporter.request before making request', async () => {
      const mockResponse = {
        headers: { get: jest.fn().mockReturnValue('application/json') },
        status: 200,
        data: { success: true }
      };
      
      (axios.request as jest.Mock).mockResolvedValue(mockResponse);

      await httpClient.post(ctx, '/test', {
        data: { test: 'data' }
      });

      expect(mockReporter.request).toHaveBeenCalledWith('POST', {
        url: 'https://api.example.com/test',
        options: expect.objectContaining({
          method: 'POST',
          data: JSON.stringify({ test: 'data' })
        })
      });
    });

    it('should call reporter.response after receiving response', async () => {
      const mockResponse = {
        headers: { get: jest.fn().mockReturnValue('application/json') },
        status: 200,
        data: { success: true }
      };
      
      (axios.request as jest.Mock).mockResolvedValue(mockResponse);

      await httpClient.get(ctx, '/test');

      expect(mockReporter.response).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 200,
          body: { success: true }
        }),
        expect.objectContaining({
          timing: expect.any(Number)
        })
      );
    });
  });

  describe('Cookies', () => {
    /** A response, with its headers the way axios really hands them over. */
    const answering = (setCookie?: string[]) => ({
      headers: {
        get: (name: string) => (name === 'set-cookie' ? setCookie : 'application/json')
      },
      status: 200,
      data: { ok: true }
    });

    afterEach(() => cookieJars.clearAll());

    it('should give axios exactly what it always did when cookies were not asked for', async () => {
      (axios.request as jest.Mock).mockResolvedValue(answering(['sid=abc123; Path=/']));

      await httpClient.get(ctx, '/test', { headers: { Cookie: 'by=hand' }, timeout: 500 });
      await httpClient.get(ctx, '/test');

      expect((axios.request as jest.Mock).mock.calls[0][0]).toEqual({
        url: 'https://api.example.com/test', method: 'GET', headers: { Cookie: 'by=hand' }, timeout: 500
      });
      expect((axios.request as jest.Mock).mock.calls[1][0]).toEqual({
        url: 'https://api.example.com/test', method: 'GET', headers: {}
      });
      expect(cookieJars.openJars()).toEqual([]);
    });

    it('should never hand the cookies and session options to axios', async () => {
      (axios.request as jest.Mock).mockResolvedValue(answering());

      await httpClient.get(ctx, '/test', { cookies: false, session: 'ada' });
      await httpClient.get(ctx, '/test', { cookies: true, session: 'ada' });

      (axios.request as jest.Mock).mock.calls.forEach(([request]) => {
        expect(request).not.toHaveProperty('cookies');
        expect(request).not.toHaveProperty('session');
      });
    });

    it('should add a Cookie header and a redirect hook, and nothing else, when they were', async () => {
      ctx.env.HTTP_COOKIES = 'true';
      ctx.name = 'shop';
      (axios.request as jest.Mock).mockResolvedValue(answering(['sid=abc123; Path=/']));

      await httpClient.get(ctx, '/login');
      await httpClient.get(ctx, '/test', { skipCertCheck: true, timeout: 500 });

      const [first, second] = (axios.request as jest.Mock).mock.calls.map(([request]) => request);

      expect(first).toEqual({
        url: 'https://api.example.com/login', method: 'GET', headers: {}, beforeRedirect: expect.any(Function)
      });
      expect(second).toEqual({
        url: 'https://api.example.com/test',
        method: 'GET',
        headers: { Cookie: 'sid=abc123' },
        timeout: 500,
        beforeRedirect: expect.any(Function)
      });
    });

    it('should leave the options object a method passes as it found it', async () => {
      ctx.env.HTTP_COOKIES = 'true';
      (axios.request as jest.Mock).mockResolvedValue(answering(['sid=abc123; Path=/']));

      const mine = { headers: { 'x-request-id': 'r-1' } };

      await httpClient.get(ctx, '/login', mine);
      await httpClient.get(ctx, '/test', mine);

      expect(mine).toEqual({ headers: { 'x-request-id': 'r-1' }, method: 'GET' });
    });

    it('should keep the cookies of a response whose headers are a plain object', async () => {
      ctx.env.HTTP_COOKIES = 'true';
      (axios.request as jest.Mock).mockResolvedValue({
        headers: { 'Content-Type': 'application/json', 'Set-Cookie': ['sid=abc123; Path=/'] },
        status: 200,
        data: {}
      });

      await httpClient.get(ctx, '/login');
      await httpClient.get(ctx, '/test');

      expect((axios.request as jest.Mock).mock.calls[1][0].headers).toEqual({ Cookie: 'sid=abc123' });
    });

    it('should cope with a response that has no headers, or no set-cookie among them', async () => {
      ctx.env.HTTP_COOKIES = 'true';
      (axios.request as jest.Mock)
        .mockResolvedValueOnce({ status: 204, data: '' })
        .mockResolvedValueOnce({ headers: { 'content-type': 'text/plain' }, status: 200, data: 'ok' });

      await expect(httpClient.get(ctx, '/nothing')).resolves.toEqual([undefined, 204, '']);
      await expect(httpClient.get(ctx, '/plain')).resolves.toEqual([{ 'content-type': 'text/plain' }, 200, 'ok']);

      expect(httpClient.cookies.all(ctx)).toEqual({});
    });

    it('should keep the cookies of an error response', async () => {
      ctx.env.HTTP_COOKIES = 'true';
      (axios.request as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('Request failed with status code 401'), {
        response: { headers: { 'set-cookie': ['attempts=1; Path=/'] }, status: 401, data: 'no' }
      }));

      const [, status] = await httpClient.get(ctx, '/login');

      expect(status).toBe(401);
      expect(httpClient.cookies.get(ctx, 'attempts')).toBe('1');
    });

    it('should fail as before when there was no response at all', async () => {
      ctx.env.HTTP_COOKIES = 'true';
      (axios.request as jest.Mock).mockRejectedValueOnce(new Error('socket hang up'));

      await expect(httpClient.get(ctx, '/login')).rejects.toThrow('socket hang up');
    });

    it('should treat an empty Cookie header as no header', async () => {
      ctx.env.HTTP_COOKIES = 'true';
      (axios.request as jest.Mock).mockResolvedValue(answering(['sid=abc123; Path=/']));

      await httpClient.get(ctx, '/login', { headers: { Cookie: null } });
      await httpClient.get(ctx, '/test', { headers: { Cookie: null } });

      const [first, second] = (axios.request as jest.Mock).mock.calls.map(([request]) => request);

      expect(first.headers).toEqual({});
      expect(second.headers).toEqual({ Cookie: 'sid=abc123' });
    });

    describe('the redirect hook', () => {
      /** Make a request with a jar and hand back the hook axios was given. */
      const hookOf = async (options: Record<string, any> = {}) => {
        ctx.env.HTTP_COOKIES = 'true';
        (axios.request as jest.Mock).mockResolvedValue(answering());

        await httpClient.get(ctx, '/login', options);

        const calls = (axios.request as jest.Mock).mock.calls;
        return calls[calls.length - 1][0].beforeRedirect;
      };

      it('should keep what the redirect set and give the next hop its cookies', async () => {
        const beforeRedirect = await hookOf();
        const redirect = { href: 'https://api.example.com/home', headers: {} as Record<string, string> };

        beforeRedirect(
          redirect,
          { headers: { 'set-cookie': ['sid=abc123; Path=/'] }, statusCode: 302 },
          { url: 'https://api.example.com/login', method: 'GET', headers: {} }
        );

        expect(redirect.headers).toEqual({ Cookie: 'sid=abc123' });
      });

      it('should take the cookies of the redirect for the request URL when the hop does not say its own', async () => {
        const beforeRedirect = await hookOf();
        const redirect = { href: 'https://api.example.com/home', headers: {} as Record<string, string> };

        beforeRedirect(redirect, { headers: { 'set-cookie': 'sid=abc123; Path=/' } }, undefined);

        expect(redirect.headers).toEqual({ Cookie: 'sid=abc123' });
      });

      it('should replace the Cookie header the transport carried over, under the name it had', async () => {
        const beforeRedirect = await hookOf();
        const redirect = { href: 'https://api.example.com/home', headers: { cookie: 'sid=stale' } as Record<string, string> };

        beforeRedirect(redirect, { headers: { 'set-cookie': ['sid=fresh; Path=/'] } }, { url: 'https://api.example.com/login' });

        expect(redirect.headers).toEqual({ cookie: 'sid=fresh' });
      });

      it('should send a hop with nothing to carry without a Cookie header', async () => {
        const beforeRedirect = await hookOf();
        const redirect = { href: 'https://elsewhere.example.org/arrive', headers: { Cookie: 'sid=stale' } as Record<string, string> };

        beforeRedirect(redirect, { headers: {} }, { url: 'https://api.example.com/login' });

        expect(redirect.headers).toEqual({});
      });

      it('should cope with a redirect that says next to nothing about itself', async () => {
        const beforeRedirect = await hookOf();
        const redirect: Record<string, any> = {};

        expect(() => beforeRedirect(redirect, undefined, undefined)).not.toThrow();
        expect(redirect.headers).toEqual({});
      });

      it('should hand what the method wrote on only while the transport kept it', async () => {
        const beforeRedirect = await hookOf({ headers: { Cookie: 'debug=1' } });

        const sameHost = { href: 'https://api.example.com/home', headers: { Cookie: 'debug=1' } as Record<string, string> };
        beforeRedirect(sameHost, { headers: {} }, { url: 'https://api.example.com/login' });
        expect(sameHost.headers).toEqual({ Cookie: 'debug=1' });

        // The transport drops the header when a redirect leaves the host
        const away = { href: 'https://elsewhere.example.org/arrive', headers: {} as Record<string, string> };
        beforeRedirect(away, { headers: {} }, { url: 'https://api.example.com/home' });
        expect(away.headers).toEqual({});

        // ...and coming back does not bring it back
        const back = { href: 'https://api.example.com/home', headers: {} as Record<string, string> };
        beforeRedirect(back, { headers: {} }, { url: 'https://elsewhere.example.org/arrive' });
        expect(back.headers).toEqual({});
      });

      it('should call the hook the method passed, and return what it returns', async () => {
        const theirs = jest.fn().mockReturnValue('theirs');
        const beforeRedirect = await hookOf({ beforeRedirect: theirs });

        const redirect = { href: 'https://api.example.com/home', headers: {} };
        const response = { headers: {} };
        const request = { url: 'https://api.example.com/login' };

        expect(beforeRedirect(redirect, response, request)).toBe('theirs');
        expect(theirs).toHaveBeenCalledWith(redirect, response, request);
      });

      it('should store the final response against the URL the redirects ended on', async () => {
        ctx.env.HTTP_COOKIES = 'true';
        (axios.request as jest.Mock).mockImplementationOnce(async (request) => {
          request.beforeRedirect(
            { href: 'https://api.example.com/account/home', headers: {} },
            { headers: {} },
            { url: 'https://api.example.com/login' }
          );
          // No Path: the cookie belongs to the folder of the URL that set it
          return answering(['area=account']);
        });

        await httpClient.get(ctx, '/login');

        expect(httpClient.cookies.list(ctx)).toEqual([expect.objectContaining({ name: 'area', path: '/account' })]);
      });
    });

    describe('httpClient.cookies', () => {
      beforeEach(() => {
        ctx.name = 'shop';
      });

      it('should read, list, set and clear the jar of the step', () => {
        httpClient.cookies.set(ctx, 'locale', 'en');
        httpClient.cookies.set(ctx, 'area', 'admin', { path: '/admin' });

        expect(httpClient.cookies.get(ctx, 'locale')).toBe('en');
        expect(httpClient.cookies.all(ctx)).toEqual({ locale: 'en', area: 'admin' });
        expect(httpClient.cookies.list(ctx).map(cookie => [cookie.name, cookie.path])).toEqual([
          ['locale', '/'], ['area', '/admin']
        ]);

        expect(httpClient.cookies.clear(ctx)).toBe(true);
        expect(httpClient.cookies.all(ctx)).toEqual({});
        expect(httpClient.cookies.clear(ctx)).toBe(false);
      });

      it('should reach the jar of another session when asked to', () => {
        httpClient.cookies.set(ctx, 'locale', 'nl', { session: 'grace' });

        expect(httpClient.cookies.get(ctx, 'locale')).toBeUndefined();
        expect(httpClient.cookies.get(ctx, 'locale', { session: 'grace' })).toBe('nl');
        expect(httpClient.cookies.all(ctx, { session: 'grace' })).toEqual({ locale: 'nl' });
        expect(httpClient.cookies.list(ctx, { session: 'grace' })).toHaveLength(1);
        expect(httpClient.cookies.clear(ctx, { session: 'grace' })).toBe(true);
      });

      it('should work whether or not requests use the jar', async () => {
        // Reading and planting are explicit: they do not wait for HTTP_COOKIES
        httpClient.cookies.set(ctx, 'locale', 'en');
        (axios.request as jest.Mock).mockResolvedValue(answering());

        await httpClient.get(ctx, '/without');
        await httpClient.get(ctx, '/with', { cookies: true });

        const [without, withJar] = (axios.request as jest.Mock).mock.calls.map(([request]) => request);

        expect(without.headers).toEqual({});
        expect(withJar.headers).toEqual({ Cookie: 'locale=en' });
      });
    });
  });
});
