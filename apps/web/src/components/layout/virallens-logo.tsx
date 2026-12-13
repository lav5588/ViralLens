import { cn } from 'cn';

export interface ViralLensLogoProps {
  className?: string;
  showWordmark?: boolean;
  size?: 'sm' | 'md';
}

export function ViralLensLogo({ className, showWordmark = true, size = 'sm' }: ViralLensLogoProps) {
  const iconBoxSize = size === 'md' ? 'size-8 rounded-lg' : 'size-7 rounded-md';
  const textSize = size === 'md' ? 'text-base' : 'text-sm';

  return (
    <span className={cn('inline-flex items-center gap-2 select-none', className)}>
      <span
        className={cn(
          'inline-flex shrink-0 items-center justify-center bg-primary text-primary-foreground shadow-xs',
          iconBoxSize,
        )}
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className={size === 'md' ? 'size-4.5' : 'size-4'}
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            d="M7 3.75H13.5L17.25 7.5V19.25C17.25 19.8023 16.8023 20.25 16.25 20.25H7C6.44772 20.25 6 19.8023 6 19.25V4.75C6 4.19772 6.44772 3.75 7 3.75Z"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="round"
          />
          <circle cx="11.5" cy="13" r="3" stroke="currentColor" strokeWidth="1.75" />
          <path
            d="M13.75 15.25L15.75 17.25"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
        </svg>
      </span>
      {showWordmark ? (
        <span className={cn('font-semibold tracking-tight text-foreground', textSize)}>
          ViralLens
        </span>
      ) : null}
    </span>
  );
}
