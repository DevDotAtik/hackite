import type {
  DeviceEventName,
  DeviceIdentity,
  RelayOutboundMessage,
  RpcMethod,
  RpcResponseEnvelope,
  SavedDeviceSummary,
} from './protocol';

export type LinkConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'ready'
  | 'waiting_peer'
  | 'paired'
  | 'error';

export interface DeviceLinkHandlers {
  onStateChange?: (state: LinkConnectionState, detail?: string) => void;
  onRoomCreated?: (info: { pin: string; token: string; createdAt: number }) => void;
  onPeerJoined?: (device: DeviceIdentity, persistent?: boolean) => void;
  onPeerLeft?: (reason?: string) => void;
  onDeviceOffline?: (deviceId: string) => void;
  onSavedDevicesSnapshot?: (devices: SavedDeviceSummary[]) => void;
  onSavedDeviceStatus?: (update: {
    deviceId: string;
    online: boolean;
    device?: DeviceIdentity;
    lastSeenAt: number;
  }) => void;
  onEvent?: (event: DeviceEventName, data: unknown, ts: number) => void;
  onRpcCompleted?: (entry: {
    method: RpcMethod;
    params: Record<string, unknown>;
    ok: boolean;
    error?: string;
    ts: number;
  }) => void;
}

export interface ConnectOptions {
  preferredPin?: string;
  createRoomOnOpen?: boolean;
  watchDevices?: boolean;
  attachDeviceId?: string;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export function normalizeRelayWsUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (trimmed.startsWith('https://')) return `wss://${trimmed.slice('https://'.length)}`;
  if (trimmed.startsWith('http://')) return `ws://${trimmed.slice('http://'.length)}`;
  return trimmed;
}

export class DeviceLinkClient {
  private ws: WebSocket | null = null;
  private activeUrl = '';
  private pending = new Map<string, PendingRpc>();
  private handlers: DeviceLinkHandlers;
  private state: LinkConnectionState = 'disconnected';
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pongTimeoutTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(handlers: DeviceLinkHandlers = {}) {
    this.handlers = handlers;
  }

  setHandlers(handlers: DeviceLinkHandlers) {
    this.handlers = handlers;
  }

  getState(): LinkConnectionState {
    return this.state;
  }

  getActiveUrl(): string {
    return this.activeUrl;
  }

  isSocketOpen(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  private updateState(state: LinkConnectionState, detail?: string) {
    this.state = state;
    this.handlers.onStateChange?.(state, detail);
  }

  connect(wsUrl: string, options: ConnectOptions = {}) {
    const trimmed = normalizeRelayWsUrl(wsUrl);
    if (!trimmed) {
      this.updateState('error', 'Relay WebSocket URL is required.');
      return;
    }

    // Reuse existing open socket if pointing to the same relay URL
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.activeUrl === trimmed) {
      if (options.watchDevices) {
        this.watchDevices();
      }
      if (options.attachDeviceId) {
        this.attachDevice(options.attachDeviceId);
      }
      if (options.createRoomOnOpen) {
        this.createRoom(options.preferredPin);
      }
      return;
    }

    this.disconnect();
    this.activeUrl = trimmed;
    this.updateState('connecting');

    let socket: WebSocket;
    try {
      socket = new WebSocket(trimmed);
    } catch (err) {
      this.updateState('error', err instanceof Error ? err.message : 'Invalid WebSocket URL');
      return;
    }

    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.updateState('ready');
      if (options.watchDevices) {
        this.watchDevices();
      }
      if (options.attachDeviceId) {
        this.attachDevice(options.attachDeviceId);
      }
      if (options.createRoomOnOpen) {
        this.createRoom(options.preferredPin);
      }
      this.pingTimer = setInterval(() => {
        this.sendPingWithWatchdog(socket);
      }, 12_000);
    };

    socket.onmessage = (ev) => {
      if (this.ws !== socket) return;
      let msg: RelayOutboundMessage;
      try {
        msg = JSON.parse(String(ev.data)) as RelayOutboundMessage;
      } catch {
        return;
      }

      switch (msg.type) {
        case 'room_created':
          this.updateState('waiting_peer');
          this.handlers.onRoomCreated?.({
            pin: msg.pin,
            token: msg.token,
            createdAt: msg.createdAt,
          });
          break;
        case 'peer_joined':
          this.updateState('paired');
          this.handlers.onPeerJoined?.(msg.device, msg.persistent);
          break;
        case 'peer_left':
          this.rejectAllPending(msg.reason || 'Android device disconnected');
          this.updateState('ready', msg.reason);
          this.handlers.onPeerLeft?.(msg.reason);
          break;
        case 'device_offline':
          if (this.state === 'paired') {
            this.updateState('ready', 'Saved device is currently offline');
          }
          this.handlers.onDeviceOffline?.(msg.deviceId);
          break;
        case 'saved_devices_snapshot':
          this.handlers.onSavedDevicesSnapshot?.(msg.devices);
          break;
        case 'saved_device_status':
          this.handlers.onSavedDeviceStatus?.({
            deviceId: msg.deviceId,
            online: msg.online,
            device: msg.device,
            lastSeenAt: msg.lastSeenAt,
          });
          break;
        case 'relay_error':
          this.updateState('error', msg.message);
          break;
        case 'rpc_res':
          this.handleRpcResponse(msg);
          break;
        case 'event':
          this.handlers.onEvent?.(msg.event, msg.data, msg.ts);
          break;
        case 'pong':
          if (this.pongTimeoutTimer) {
            clearTimeout(this.pongTimeoutTimer);
            this.pongTimeoutTimer = null;
          }
          break;
      }
    };

    socket.onerror = () => {
      if (this.ws !== socket) return;
      const isLocal = trimmed.includes('127.0.0.1') || trimmed.includes('localhost');
      this.updateState(
        'error',
        isLocal
          ? `Unable to reach local relay at ${trimmed}. Click "Start Relay + Tunnel" or run "npm run relay".`
          : `Unable to reach relay at ${trimmed}. Verify the relay URL and network connectivity.`
      );
    };

    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.cleanupTimers();
      this.rejectAllPending('Relay connection closed');
      this.ws = null;
      if (this.state !== 'error') {
        this.updateState('disconnected');
      }
    };
  }

  createRoom(preferredPin?: string) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'create_room', pin: preferredPin }));
  }

  watchDevices() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'watch_devices' }));
  }

  attachDevice(deviceId: string) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'attach_device', deviceId }));
  }

  detachDevice() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'detach_device' }));
    if (this.state === 'paired') {
      this.updateState('ready', 'Detached from device');
    }
  }

  disconnect() {
    this.cleanupTimers();
    this.rejectAllPending('Disconnected');
    this.activeUrl = '';
    if (this.ws) {
      const s = this.ws;
      this.ws = null;
      try {
        s.close(1000, 'Client closed');
      } catch {
        // ignore
      }
    }
    this.updateState('disconnected');
  }

  probeConnection() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendPingWithWatchdog(this.ws);
    }
  }

  private sendPingWithWatchdog(socket: WebSocket) {
    if (this.ws !== socket || socket.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(JSON.stringify({ type: 'ping' }));
      if (this.pongTimeoutTimer) clearTimeout(this.pongTimeoutTimer);
      this.pongTimeoutTimer = setTimeout(() => {
        if (this.ws === socket) {
          try {
            socket.close();
          } catch {
            // ignore
          }
        }
      }, 6_000);
    } catch {
      try {
        socket.close();
      } catch {
        // ignore
      }
    }
  }

  private cleanupTimers() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.pongTimeoutTimer) {
      clearTimeout(this.pongTimeoutTimer);
      this.pongTimeoutTimer = null;
    }
  }

  private rejectAllPending(reason: string) {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      this.pending.delete(id);
    }
  }

  private handleRpcResponse(msg: RpcResponseEnvelope) {
    const entry = this.pending.get(msg.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(msg.id);
    if (msg.ok) {
      entry.resolve(msg.result);
    } else {
      entry.reject(new Error(msg.error || 'Device RPC failed'));
    }
  }

  call<T = unknown>(
    method: RpcMethod,
    params: Record<string, unknown> = {},
    timeoutMs = 20_000
  ): Promise<T> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Relay socket is not connected'));
    }
    if (this.state !== 'paired') {
      return Promise.reject(new Error('No Android device paired yet'));
    }

    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        const errMsg = `RPC ${method} timed out after ${timeoutMs}ms`;
        this.handlers.onRpcCompleted?.({ method, params, ok: false, error: errMsg, ts: Date.now() });
        reject(new Error(errMsg));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (val: unknown) => {
          this.handlers.onRpcCompleted?.({ method, params, ok: true, ts: Date.now() });
          resolve(val as T);
        },
        reject: (err: Error) => {
          this.handlers.onRpcCompleted?.({
            method,
            params,
            ok: false,
            error: err.message,
            ts: Date.now(),
          });
          reject(err);
        },
        timer,
      });

      this.ws!.send(
        JSON.stringify({
          type: 'rpc_req',
          id,
          method,
          params,
        })
      );
    });
  }
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}
