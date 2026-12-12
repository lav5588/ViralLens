import type { VersionStatus } from '@virallens/shared';
import { AlertCircle, CheckCircle2, Clock, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

export interface StatusBadgeProps {
  status: VersionStatus;
}

const STATUS_CONFIG: Record<
  VersionStatus,
  {
    label: string;
    variant: 'secondary' | 'info' | 'success' | 'destructive';
  }
> = {
  UPLOADED: { label: 'Uploaded', variant: 'secondary' },
  PROCESSING: { label: 'Processing', variant: 'info' },
  COMPLETED: { label: 'Completed', variant: 'success' },
  FAILED: { label: 'Failed', variant: 'destructive' },
};

export function StatusBadge({ status }: StatusBadgeProps) {
  const config = STATUS_CONFIG[status];

  return (
    <Badge variant={config.variant} data-status={status} data-testid={`status-badge-${status}`}>
      {status === 'UPLOADED' && <Clock className="size-3" aria-hidden="true" />}
      {status === 'PROCESSING' && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
      {status === 'COMPLETED' && <CheckCircle2 className="size-3" aria-hidden="true" />}
      {status === 'FAILED' && <AlertCircle className="size-3" aria-hidden="true" />}
      <span>{config.label}</span>
    </Badge>
  );
}
