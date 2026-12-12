import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createHealthStatus } from './index.js';

describe('createHealthStatus', () => {
  it('returns ok status with service name and ISO timestamp', () => {
    const result = createHealthStatus('api');
    assert.equal(result.status, 'ok');
    assert.equal(result.service, 'api');
    assert.ok(!Number.isNaN(Date.parse(result.timestamp)));
  });
});
