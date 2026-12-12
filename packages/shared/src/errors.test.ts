import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  API_ERROR_CODES,
  apiErrorResponseSchema,
  createApiErrorResponse,
  createValidationErrorResponse,
  getHttpStatusForErrorCode,
  signupRequestSchema,
} from './index.js';

describe('API error contracts', () => {
  it('serializes standard API error responses and validates against schema', () => {
    const payload = createApiErrorResponse({
      code: 'INVALID_CHAT_SCOPE',
      message: 'versionId cannot be specified without documentId',
      details: [
        {
          field: 'versionId',
          code: 'custom',
          message: 'versionId cannot be specified without documentId',
        },
      ],
      requestId: 'req_123',
    });

    const parsed = apiErrorResponseSchema.safeParse(payload);
    assert.equal(parsed.success, true);
    assert.deepEqual(JSON.parse(JSON.stringify(payload)), {
      error: {
        code: 'INVALID_CHAT_SCOPE',
        message: 'versionId cannot be specified without documentId',
        details: [
          {
            field: 'versionId',
            code: 'custom',
            message: 'versionId cannot be specified without documentId',
          },
        ],
        requestId: 'req_123',
      },
    });
  });

  it('never echoes secrets or raw invalid values in validation error responses', () => {
    const secretPassword = 'my-secret-password-999';
    const result = signupRequestSchema.safeParse({
      email: 'not-valid',
      password: 'x',
      extraSecret: secretPassword,
    });

    assert.equal(result.success, false);
    if (!result.success) {
      const errorResponse = createValidationErrorResponse(result.error, {
        requestId: 'req_secret_check',
      });
      const serialized = JSON.stringify(errorResponse);

      assert.equal(errorResponse.error.code, 'VALIDATION_ERROR');
      assert.equal(serialized.includes(secretPassword), false);
      assert.equal(serialized.includes('not-valid'), false);
      assert.equal(apiErrorResponseSchema.safeParse(errorResponse).success, true);
    }
  });

  it('maps every standardized error code to a valid HTTP status code', () => {
    for (const code of API_ERROR_CODES) {
      const status = getHttpStatusForErrorCode(code);
      assert.ok(status >= 400 && status <= 599, `Unexpected status ${String(status)} for ${code}`);
    }
  });
});
