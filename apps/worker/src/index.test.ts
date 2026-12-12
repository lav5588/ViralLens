import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getWorkerReadiness } from './index.js';

describe('getWorkerReadiness', () => {
  it('returns ok status for the worker service', () => {
    const status = getWorkerReadiness();
    assert.equal(status.status, 'ok');
    assert.equal(status.service, 'worker');
    assert.ok(!Number.isNaN(Date.parse(status.timestamp)));
  });
});
