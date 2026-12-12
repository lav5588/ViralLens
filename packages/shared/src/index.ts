/**
 * Health check response shared between the API and clients.
 */
export interface HealthStatus {
  status: 'ok';
  service: string;
  timestamp: string;
}

/**
 * Creates a standardized health check payload.
 */
export function createHealthStatus(service: string): HealthStatus {
  return {
    status: 'ok',
    service,
    timestamp: new Date().toISOString(),
  };
}
