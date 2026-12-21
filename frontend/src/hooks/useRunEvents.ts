import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiSchemas } from '../api/client';

export const RUN_EVENT_TYPES = [
  'run_started',
  'case_started',
  'step_log',
  'heal_attempt',
  'heal_result',
  'case_finished',
  'run_finished',
  'analysis_ready',
] as const;

export type RunEventType = (typeof RUN_EVENT_TYPES)[number];

export type RunStreamStatus =
  | 'idle'
  | 'connecting'
  | 'live'
  | 'finished'
  | 'disconnected';

export interface RunEventData {
  run_id: number;
  case_id?: number | null;
  step?: number | null;
  level?: string;
  msg: string;
  ts: number;
  data_row?: string | null;
  status?: string;
  duration_ms?: number;
  stats?: ApiSchemas['RunStats'] | null;
}

export interface RunEventItem {
  key: string;
  id: string;
  event: RunEventType;
  data: RunEventData;
  receivedAt: number;
}

export interface UseRunEventsOptions {
  onEvent?: (item: RunEventItem) => void;
  onFinished?: (item: RunEventItem) => void;
}

const CURSOR_PATTERN = /^[0-9]{1,19}-[0-9]{1,19}$/;
const MAX_EVENTS = 3000;
const MAX_RECONNECT_ATTEMPTS = 5;

function buildEventsUrl(runId: number, cursor: string | null): string {
  const baseUrl = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
  const path = `${baseUrl}/api/v1/runs/${runId}/events`;
  if (cursor && CURSOR_PATTERN.test(cursor)) {
    return `${path}?last_event_id=${encodeURIComponent(cursor)}`;
  }
  return path;
}

function parseEventData(raw: string, runId: number): RunEventData {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null) {
      const record = parsed as Record<string, unknown>;
      return {
        run_id: typeof record.run_id === 'number' ? record.run_id : runId,
        case_id: typeof record.case_id === 'number' ? record.case_id : null,
        step: typeof record.step === 'number' ? record.step : null,
        level: typeof record.level === 'string' ? record.level : 'info',
        msg: typeof record.msg === 'string' ? record.msg : raw,
        ts: typeof record.ts === 'number' ? record.ts : Date.now(),
        data_row: typeof record.data_row === 'string' ? record.data_row : null,
        status: typeof record.status === 'string' ? record.status : undefined,
        duration_ms:
          typeof record.duration_ms === 'number' ? record.duration_ms : undefined,
        stats:
          typeof record.stats === 'object' && record.stats !== null
            ? (record.stats as ApiSchemas['RunStats'])
            : record.stats === null
              ? null
              : undefined,
      };
    }
  } catch {
    // Fall back to plain message payload
  }

  return {
    run_id: runId,
    level: 'info',
    msg: raw,
    ts: Date.now(),
  };
}

export function useRunEvents(runId: number | null, options: UseRunEventsOptions = {}) {
  const [events, setEvents] = useState<RunEventItem[]>([]);
  const [status, setStatus] = useState<RunStreamStatus>('idle');
  const [lastEventId, setLastEventId] = useState<string | null>(null);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [connectSeq, setConnectSeq] = useState(0);

  const onEventRef = useRef(options.onEvent);
  const onFinishedRef = useRef(options.onFinished);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const lastCursorRef = useRef<string | null>(null);
  const finishedRef = useRef(false);
  const attemptRef = useRef(0);
  const seqRef = useRef(0);
  const prevRunIdRef = useRef<number | null>(null);
  const sourceRef = useRef<EventSource | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    onEventRef.current = options.onEvent;
    onFinishedRef.current = options.onFinished;
  }, [options.onEvent, options.onFinished]);

  const clearTimer = useCallback(() => {
    if (retryTimerRef.current !== null) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const closeSource = useCallback(() => {
    if (sourceRef.current) {
      sourceRef.current.close();
      sourceRef.current = null;
    }
  }, []);

  const clearEvents = useCallback(() => {
    setEvents([]);
  }, []);

  const reconnect = useCallback(() => {
    if (runId === null) {
      return;
    }
    clearTimer();
    closeSource();
    finishedRef.current = false;
    attemptRef.current = 0;
    setReconnectAttempt(0);
    setConnectSeq((prev) => prev + 1);
  }, [runId, clearTimer, closeSource]);

  useEffect(() => {
    const handleProjectChanged = () => {
      clearTimer();
      closeSource();
      seenIdsRef.current.clear();
      lastCursorRef.current = null;
      finishedRef.current = false;
      attemptRef.current = 0;
      seqRef.current = 0;
      setEvents([]);
      setLastEventId(null);
      setReconnectAttempt(0);
      setStatus('idle');
    };
    window.addEventListener('testpilot:project-changed', handleProjectChanged);
    return () => {
      window.removeEventListener('testpilot:project-changed', handleProjectChanged);
    };
  }, [clearTimer, closeSource]);

  useEffect(() => {
    if (prevRunIdRef.current !== runId) {
      prevRunIdRef.current = runId;
      seenIdsRef.current.clear();
      lastCursorRef.current = null;
      finishedRef.current = false;
      attemptRef.current = 0;
      seqRef.current = 0;
      setEvents([]);
      setLastEventId(null);
      setReconnectAttempt(0);
    }

    if (runId === null) {
      clearTimer();
      closeSource();
      setStatus('idle');
      return undefined;
    }

    if (finishedRef.current) {
      return undefined;
    }

    let disposed = false;

    const openStream = () => {
      if (disposed || finishedRef.current) {
        return;
      }

      clearTimer();
      closeSource();
      setStatus('connecting');

      const url = buildEventsUrl(runId, lastCursorRef.current);
      const source = new EventSource(url, { withCredentials: true });
      sourceRef.current = source;

      source.onopen = () => {
        if (disposed || sourceRef.current !== source) {
          return;
        }
        attemptRef.current = 0;
        setReconnectAttempt(0);
        setStatus('live');
      };

      const handleHeartbeat = () => {
        if (disposed || sourceRef.current !== source) {
          return;
        }
        setStatus('live');
      };
      source.addEventListener('heartbeat', handleHeartbeat);

      for (const eventType of RUN_EVENT_TYPES) {
        source.addEventListener(eventType, (evt) => {
          if (disposed || sourceRef.current !== source) {
            return;
          }

          const messageEvent = evt as MessageEvent<string>;
          const eventId = messageEvent.lastEventId ?? '';

          if (eventId) {
            if (seenIdsRef.current.has(eventId)) {
              return;
            }
            seenIdsRef.current.add(eventId);
            if (CURSOR_PATTERN.test(eventId)) {
              lastCursorRef.current = eventId;
              setLastEventId(eventId);
            }
          }

          seqRef.current += 1;
          const item: RunEventItem = {
            key: eventId || `local-${seqRef.current}`,
            id: eventId,
            event: eventType,
            data: parseEventData(messageEvent.data, runId),
            receivedAt: Date.now(),
          };

          setStatus('live');
          setEvents((prev) => {
            const next = [...prev, item];
            return next.length > MAX_EVENTS ? next.slice(next.length - MAX_EVENTS) : next;
          });
          onEventRef.current?.(item);

          if (eventType === 'run_finished') {
            finishedRef.current = true;
            clearTimer();
            source.close();
            if (sourceRef.current === source) {
              sourceRef.current = null;
            }
            setStatus('finished');
            onFinishedRef.current?.(item);
          }
        });
      }

      source.onerror = () => {
        if (disposed || sourceRef.current !== source) {
          return;
        }
        source.close();
        sourceRef.current = null;

        if (finishedRef.current) {
          setStatus('finished');
          return;
        }

        setStatus('disconnected');
        if (attemptRef.current < MAX_RECONNECT_ATTEMPTS) {
          const delayMs = Math.min(1000 * 2 ** attemptRef.current, 8000);
          attemptRef.current += 1;
          setReconnectAttempt(attemptRef.current);
          retryTimerRef.current = setTimeout(() => {
            openStream();
          }, delayMs);
        }
      };
    };

    openStream();

    return () => {
      disposed = true;
      clearTimer();
      closeSource();
    };
  }, [runId, connectSeq, clearTimer, closeSource]);

  return {
    events,
    status,
    lastEventId,
    reconnectAttempt,
    clearEvents,
    reconnect,
  };
}
