import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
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

describe('GET /ready', () => {
  it('returns 503 when dependencies are unavailable', async () => {
    const app = createApp({
      storageService: {
        upload: async () => ({ key: 'k', sizeBytes: 0 }),
        download: async () => ({ key: 'k', body: Readable.from([]) }),
        delete: async () => {},
        exists: async () => false,
        checkHealth: async () => {
          throw new Error('storage unavailable');
        },
      },
    });
    const server = app.listen(0);

    try {
      const address = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${String(address.port)}/ready`);
      assert.equal(response.status, 503);

      const body = (await response.json()) as {
        status: string;
        service: string;
        timestamp: string;
      };
      assert.equal(body.status, 'error');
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
