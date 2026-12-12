import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createApiErrorResponse,
  resolveChatScope,
  type ApiErrorResponse,
  type VersionStatus,
} from '@virallens/shared';

describe('@virallens/shared web consumer', () => {
  it('imports shared contracts and helpers cleanly', () => {
    const status: VersionStatus = 'COMPLETED';
    assert.equal(status, 'COMPLETED');

    const scope = resolveChatScope({});
    assert.equal(scope.mode, 'ALL_LATEST');

    const error: ApiErrorResponse = createApiErrorResponse({
      code: 'UNAUTHORIZED',
      message: 'Authentication required',
    });
    assert.equal(error.error.code, 'UNAUTHORIZED');
  });
});
