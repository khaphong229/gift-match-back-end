export type GiftMatchServiceName =
  | 'api-gateway'
  | 'user-service'
  | 'catalog-service'
  | 'matching-service'
  | 'reminder-service'
  | 'billing-service';

export interface ServiceMetadata {
  name: GiftMatchServiceName;
  owner: string;
  defaultPort: number;
  urlEnvKey: string;
  databaseName: string | null;
}

export const SERVICE_REGISTRY: Record<GiftMatchServiceName, ServiceMetadata> = {
  'api-gateway': {
    name: 'api-gateway',
    owner: 'Phong',
    defaultPort: 8080,
    urlEnvKey: 'API_GATEWAY_URL',
    databaseName: null,
  },
  'user-service': {
    name: 'user-service',
    owner: 'Tú',
    defaultPort: 3001,
    urlEnvKey: 'USER_SERVICE_URL',
    databaseName: 'user_db',
  },
  'catalog-service': {
    name: 'catalog-service',
    owner: 'Phong',
    defaultPort: 3002,
    urlEnvKey: 'CATALOG_SERVICE_URL',
    databaseName: 'catalog_db',
  },
  'matching-service': {
    name: 'matching-service',
    owner: 'Minh',
    defaultPort: 3003,
    urlEnvKey: 'MATCHING_SERVICE_URL',
    databaseName: 'matching_db',
  },
  'reminder-service': {
    name: 'reminder-service',
    owner: 'Hòa',
    defaultPort: 3004,
    urlEnvKey: 'REMINDER_SERVICE_URL',
    databaseName: 'reminder_db',
  },
  'billing-service': {
    name: 'billing-service',
    owner: 'Phúc',
    defaultPort: 3005,
    urlEnvKey: 'BILLING_SERVICE_URL',
    databaseName: 'billing_db',
  },
};

export function getServiceUrl(serviceName: GiftMatchServiceName): string {
  const meta = SERVICE_REGISTRY[serviceName];
  return process.env[meta.urlEnvKey] ?? `http://localhost:${meta.defaultPort}`;
}
