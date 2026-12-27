import { cn } from '@/lib/utils'
import { type ButtonHTMLAttributes, forwardRef } from 'react'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'outline' | 'ghost' | 'destructive'
  size?: 'default' | 'sm' | 'lg'
}

const variantClasses = {
  default: 'bg-button text-button-foreground hover:bg-button-hover',
  outline: 'border border-border bg-surface text-foreground hover:bg-neutral-bg',
  ghost: 'text-foreground hover:bg-neutral-bg',
  destructive: 'bg-danger-text text-danger-foreground hover:bg-danger-hover',
}

const sizeClasses = {
  default: 'h-[var(--control-h)] px-4 py-2 text-sm',
  sm: 'h-[var(--control-h-sm)] px-3 text-[length:var(--control-text-sm)] leading-4',
  lg: 'h-11 px-6 text-base',
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'default', size = 'default', ...props }, ref) => (
    <button
      ref={ref}
      className={cn(
        'inline-flex items-center justify-center rounded-md font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 disabled:pointer-events-none',
        variantClasses[variant],
        sizeClasses[size],
        className,
      )}
      {...props}
    />
  ),
)
Button.displayName = 'Button'
