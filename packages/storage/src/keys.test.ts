import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { StorageValidationError } from './errors.js';
import { assertValidObjectKey, generateOpaqueObjectKey } from './keys.js';

describe('opaque object keys', () => {
  it('generates unique opaque keys that do not contain user filenames', () => {
    const key1 = generateOpaqueObjectKey('documents');
    const key2 = generateOpaqueObjectKey('documents');

    assert.notEqual(key1, key2);
    assert.match(
      key1,
      /^documents\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    assert.equal(key1.includes('.pdf'), false);
  });

  it('rejects invalid prefixes and path traversal keys', () => {
    assert.throws(() => generateOpaqueObjectKey('../secrets'), StorageValidationError);
    assert.throws(() => generateOpaqueObjectKey('my file.pdf'), StorageValidationError);

    assert.throws(() => assertValidObjectKey(''), StorageValidationError);
    assert.throws(() => assertValidObjectKey('/leading/slash'), StorageValidationError);
    assert.throws(() => assertValidObjectKey('documents\\file'), StorageValidationError);
    assert.throws(() => assertValidObjectKey('documents/../other'), StorageValidationError);
    assert.equal(assertValidObjectKey('documents/abc-123'), 'documents/abc-123');
  });
});
