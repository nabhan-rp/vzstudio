/**
 * Real-Time Collaborative Room Hook (`/ws/collab`)
 * Connects to Cloudflare Durable Objects (`StudioCollabRoomDO`) in production
 * and to the Express `ws` WebSocket server on port 3000 in local dev.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CollabParticipant } from '../types/studio';

interface UseStudioCollabOptions<T> {
  roomSlug: string;
  studioKind: 'design' | 'multimedia' | 'mixer';
  displayName: string;
  onRemoteState: (payload: T) => void;
}

export function useStudioCollab<T extends Record<string, unknown>>({
  roomSlug,
  studioKind,
  displayName,
  onRemoteState,
}: UseStudioCollabOptions<T>) {
  const [connected, setConnected] = useState(false);
  const [participants, setParticipants] = useState<CollabParticipant[]>([]);
  const [clientId, setClientId] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const onRemoteRef = useRef(onRemoteState);
  const lastBroadcastRef = useRef(0);

  useEffect(() => {
    onRemoteRef.current = onRemoteState;
  }, [onRemoteState]);

  useEffect(() => {
    if (typeof window === 'undefined' || !roomSlug) return;
    let active = true;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (!active) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws/collab?room=${encodeURIComponent(roomSlug)}&studio=${encodeURIComponent(studioKind)}&name=${encodeURIComponent(displayName || 'Kreator')}`;
      try {
        const ws = new WebSocket(url);
        wsRef.current = ws;

        ws.onopen = () => {
          if (!active) return;
          setConnected(true);
        };

        ws.onmessage = (event) => {
          if (!active) return;
          try {
            const msg = JSON.parse(String(event.data)) as {
              type?: string;
              clientId?: string;
              participants?: CollabParticipant[];
              payload?: T | null;
            };
            if (msg.type === 'studio:init') {
              if (msg.clientId) setClientId(msg.clientId);
              if (Array.isArray(msg.participants)) setParticipants(msg.participants);
              if (msg.payload) onRemoteRef.current(msg.payload);
            } else if (msg.type === 'presence:update' && Array.isArray(msg.participants)) {
              setParticipants(msg.participants);
            } else if (msg.type === 'studio:sync' && msg.payload) {
              onRemoteRef.current(msg.payload);
            }
          } catch {
            // Ignore malformed socket frames
          }
        };

        ws.onclose = () => {
          if (!active) return;
          setConnected(false);
          reconnectTimer = setTimeout(connect, 3500);
        };

        ws.onerror = () => {
          // Handled cleanly on close
        };
      } catch {
        setConnected(false);
      }
    };

    connect();

    return () => {
      active = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      try {
        wsRef.current?.close();
      } catch {
        // Ignore close errors
      }
      wsRef.current = null;
    };
  }, [roomSlug, studioKind, displayName]);

  const broadcastState = useCallback((payload: T) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    if (now - lastBroadcastRef.current < 80) return;
    lastBroadcastRef.current = now;
    try {
      ws.send(JSON.stringify({ type: 'studio:sync', payload }));
    } catch {
      // Ignore send failure
    }
  }, []);

  return {
    connected,
    participants,
    clientId,
    broadcastState,
  };
}
