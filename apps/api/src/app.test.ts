import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { createApp } from './app.js';

describe('GET /health', () => {
  it('returns 200 with ok health status', async () => {
    const app = createApp();
    const server = app.listen(0);

    try {
      const address = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${String(address.port)}/health`);
      assert.equal(response.status, 200);

      const body = (await response.json()) as {
        status: string;
        service: string;
        timestamp: string;
      };
      assert.equal(body.status, 'ok');
      assert.equal(body.service, 'api');
      assert.ok(!Number.isNaN(Date.parse(body.timestamp)));
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    }
  });
});
