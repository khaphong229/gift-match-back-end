export interface DatabaseConfig {
  host: string;
  port: number;
  username: string;
  password?: string;
  name: string;
  synchronize: boolean;
  maxConnections: number;
  logging: boolean;
  sslEnabled: boolean;
  rejectUnauthorized: boolean;
  ca?: string;
  key?: string;
  cert?: string;
}
