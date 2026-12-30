export interface HostState {
  lastChannelId: string | null;
  lastPostedAt?: number;
}

export interface NotifierState {
  version: 1;
  hosts: Record<string, HostState>;
}

export function emptyState(): NotifierState {
  return { version: 1, hosts: {} };
}
