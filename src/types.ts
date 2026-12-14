export type PoolKind = 'internal' | 'client' | 'external';
export type Protocol = 'TCP' | 'UDP' | 'TCP+UDP' | 'ICMP' | 'ANY';

export interface HostItem {
  id: string;
  ip: string;
  hostname?: string;
  note?: string;
}

export interface DevicePool {
  id: string;
  name: string;
  vlan: string;
  subnet: string;
  domain?: string;
  group?: string;
  kind: PoolKind;
  hidden?: boolean;
  description?: string;
  hosts: HostItem[];
}

export type EndpointScope = 'subnet' | 'hosts' | 'custom';

export interface EndpointRef {
  poolId?: string;
  scope?: EndpointScope;
  customAddress?: string;
  customLabel?: string;
}

export interface ConnectivityRule {
  id: string;
  group: string;
  source: EndpointRef;
  destination: EndpointRef;
  protocol: Protocol;
  ports: string;
  purpose: string;
  done: boolean;
  verified: boolean;
  ignored?: boolean;
  comment?: string;
}

export interface NodePosition {
  x: number;
  y: number;
}

export interface NetEnvironment {
  id: string;
  name: string;
  description?: string;
  updatedAt: string;
  groups?: string[];
  pools: DevicePool[];
  rules: ConnectivityRule[];
  layout?: Record<string, NodePosition>;
}
