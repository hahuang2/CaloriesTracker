import { describe, it, expect } from '@jest/globals';
import request from 'supertest';
import fc from 'fast-check';
import app from '../src/app';

describe('API Gateway - Test Setup', () => {
  it('should pass a basic sanity check', () => {
    expect(1 + 1).toBe(2);
  });

  it('should have access to fast-check', () => {
    fc.assert(
      fc.property(fc.integer(), (n) => {
        return typeof n === 'number';
      })
    );
  });

  it('should respond to health check via supertest', async () => {
    const response = await request(app).get('/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });
});
