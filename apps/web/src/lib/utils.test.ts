import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cn } from './utils.js';

describe('cn', () => {
  it('merges class names cleanly', () => {
    assert.equal(cn('px-2', 'py-1', 'px-4'), 'py-1 px-4');
  });
});
