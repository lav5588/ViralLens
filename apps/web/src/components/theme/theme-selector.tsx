'use client';

import { Check, ChevronDown, Monitor, Moon, Sun } from 'lucide-react';
import * as React from 'react';
import { cn } from 'cn';
import { useTheme, type ThemeMode } from './theme-provider';

const THEME_OPTIONS: ReadonlyArray<{
  value: ThemeMode;
  label: string;
  icon: typeof Sun;
}> = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

export function ThemeSelector({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  const [isOpen, setIsOpen] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement | null>(null);

  const activeOption = THEME_OPTIONS.find((option) => option.value === theme) ?? THEME_OPTIONS[2]!;
  const ActiveIcon = activeOption.icon;

  React.useEffect(() => {
    if (!isOpen) {
      return;
    }
    function handlePointerDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div ref={containerRef} className={cn('relative inline-flex', className)}>
      <button
        type="button"
        aria-label="Theme"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        data-testid="theme-selector"
        onClick={() => setIsOpen((prev) => !prev)}
        className={cn(
          'inline-flex h-8 items-center gap-1.5 rounded-lg border bg-background px-2.5 text-xs font-medium text-foreground transition-colors outline-none',
          'hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50',
        )}
      >
        <ActiveIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
        <span className="hidden sm:inline">{activeOption.label}</span>
        <ChevronDown className="size-3 text-muted-foreground" aria-hidden="true" />
      </button>

      {isOpen ? (
        <div
          role="menu"
          aria-label="Select theme"
          data-testid="theme-menu"
          className="absolute top-full right-0 z-50 mt-1.5 w-36 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
        >
          {THEME_OPTIONS.map((option) => {
            const Icon = option.icon;
            const selected = theme === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                data-testid={`theme-option-${option.value}`}
                onClick={() => {
                  setTheme(option.value);
                  setIsOpen(false);
                }}
                className={cn(
                  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors outline-none',
                  'hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent',
                  selected ? 'font-medium text-foreground' : 'text-muted-foreground',
                )}
              >
                <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="flex-1">{option.label}</span>
                {selected ? <Check className="size-3.5 text-primary" aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
