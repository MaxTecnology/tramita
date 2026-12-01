import { forwardRef, useState, type InputHTMLAttributes } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  // Shared visibility (a password and its confirmation show together); the field without
  // `onVisibleChange` follows it and has no button of its own
  visible?: boolean
  onVisibleChange?: (visible: boolean) => void
}

// Password input with a button to show what is typed (people who struggle with passwords check it)
export const PasswordField = forwardRef<HTMLInputElement, Props>(
  ({ className, visible: visibleProp, onVisibleChange, ...props }, ref) => {
    const [own, setOwn] = useState(false)
    const visible = visibleProp ?? own
    const hasButton = visibleProp === undefined || onVisibleChange !== undefined
    const setVisible = (next: boolean) => (onVisibleChange ? onVisibleChange(next) : setOwn(next))
    return (
      <div className="relative">
        <Input
          ref={ref}
          type={visible ? 'text' : 'password'}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={cn('h-11 text-base sm:text-sm', hasButton && 'pr-11', className)}
          {...props}
        />
        {hasButton && <button
          type="button"
          onClick={() => setVisible(!visible)}
          aria-pressed={visible}
          aria-label={visible ? 'Ocultar senha' : 'Mostrar senha'}
          title={visible ? 'Ocultar senha' : 'Mostrar senha'}
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {visible ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
        </button>}
      </div>
    )
  },
)
PasswordField.displayName = 'PasswordField'
