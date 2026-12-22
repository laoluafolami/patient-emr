import request from 'supertest';
import app from '../app';

describe('CORS_ORIGIN list', () => {
  const original = process.env.CORS_ORIGIN;

  beforeEach(() => {
    process.env.CORS_ORIGIN = 'https://task-app.online, https://www.task-app.online';
  });

  afterAll(() => {
    if (original === undefined) delete process.env.CORS_ORIGIN;
    else process.env.CORS_ORIGIN = original;
  });

  it('allows every origin in the comma-separated list', async () => {
    for (const origin of ['https://task-app.online', 'https://www.task-app.online']) {
      const res = await request(app).get('/health').set('Origin', origin);
      expect(res.status).toBe(200);
      expect(res.headers['access-control-allow-origin']).toBe(origin);
    }
  });

  it('does not echo an origin that is not in the list', async () => {
    const res = await request(app).get('/health').set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows requests with no Origin header (health probes, curl)', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
  });
});
