'use client';

import type { VersionStatusResponse } from '@virallens/shared';
import * as React from 'react';
import { getVersionStatus } from './documents-client';
import { isTerminalVersionStatus } from './document-validation';

export interface PollingBackoffConfig {
  initialDelayMs?: number;
  maxDelayMs?: number;
  backoffFactor?: number;
  maxAttempts?: number;
  maxConsecutiveErrors?: number;
}

const DEFAULT_INITIAL_DELAY_MS = 1500;
const DEFAULT_MAX_DELAY_MS = 10_000;
const DEFAULT_BACKOFF_FACTOR = 1.5;
const DEFAULT_MAX_ATTEMPTS = 40;
const DEFAULT_MAX_CONSECUTIVE_ERRORS = 5;

export function computeNextPollDelay(attempt: number, config: PollingBackoffConfig = {}): number {
  const initial = config.initialDelayMs ?? DEFAULT_INITIAL_DELAY_MS;
  const max = config.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const factor = config.backoffFactor ?? DEFAULT_BACKOFF_FACTOR;
  const safeAttempt = Math.max(0, attempt);
  return Math.min(max, Math.round(initial * Math.pow(factor, safeAttempt)));
}

export interface UseVersionPollingOptions extends PollingBackoffConfig {
  versionIds: string[];
  onStatusUpdate?: (status: VersionStatusResponse) => void;
  onTerminalStatus?: (status: VersionStatusResponse) => void;
  onPollError?: (versionId: string, error: unknown) => void;
  fetchStatus?: (versionId: string) => Promise<VersionStatusResponse>;
}

/**
 * Polls non-terminal document versions with bounded exponential backoff.
 * Automatically stops polling each version once it reaches COMPLETED or FAILED,
 * or when bounded limits are reached.
 */
export function useVersionPolling({
  versionIds,
  onStatusUpdate,
  onTerminalStatus,
  onPollError,
  fetchStatus = getVersionStatus,
  initialDelayMs = DEFAULT_INITIAL_DELAY_MS,
  maxDelayMs = DEFAULT_MAX_DELAY_MS,
  backoffFactor = DEFAULT_BACKOFF_FACTOR,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  maxConsecutiveErrors = DEFAULT_MAX_CONSECUTIVE_ERRORS,
}: UseVersionPollingOptions): void {
  const onStatusUpdateRef = React.useRef(onStatusUpdate);
  const onTerminalStatusRef = React.useRef(onTerminalStatus);
  const onPollErrorRef = React.useRef(onPollError);
  const fetchStatusRef = React.useRef(fetchStatus);

  React.useEffect(() => {
    onStatusUpdateRef.current = onStatusUpdate;
    onTerminalStatusRef.current = onTerminalStatus;
    onPollErrorRef.current = onPollError;
    fetchStatusRef.current = fetchStatus;
  });

  const versionKey = versionIds.slice().sort().join(',');

  React.useEffect(() => {
    const activeIds = versionKey ? versionKey.split(',') : [];
    if (activeIds.length === 0) {
      return;
    }

    let cancelled = false;
    const timers = new Map<string, ReturnType<typeof setTimeout>>();

    const schedulePoll = (versionId: string, attempt: number, consecutiveErrors: number) => {
      if (cancelled || attempt >= maxAttempts) {
        return;
      }

      const delay = computeNextPollDelay(attempt, {
        initialDelayMs,
        maxDelayMs,
        backoffFactor,
      });

      const timer = setTimeout(async () => {
        timers.delete(versionId);
        if (cancelled) {
          return;
        }

        try {
          const status = await fetchStatusRef.current(versionId);
          if (cancelled) {
            return;
          }

          onStatusUpdateRef.current?.(status);

          if (isTerminalVersionStatus(status.status)) {
            onTerminalStatusRef.current?.(status);
            return;
          }

          schedulePoll(versionId, attempt + 1, 0);
        } catch (error) {
          if (cancelled) {
            return;
          }

          const nextErrors = consecutiveErrors + 1;
          onPollErrorRef.current?.(versionId, error);
          if (nextErrors < maxConsecutiveErrors) {
            schedulePoll(versionId, attempt + 1, nextErrors);
          }
        }
      }, delay);

      timers.set(versionId, timer);
    };

    for (const versionId of activeIds) {
      schedulePoll(versionId, 0, 0);
    }

    return () => {
      cancelled = true;
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, [backoffFactor, initialDelayMs, maxAttempts, maxConsecutiveErrors, maxDelayMs, versionKey]);
}
