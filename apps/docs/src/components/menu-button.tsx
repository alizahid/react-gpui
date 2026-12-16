import { cn } from 'cn'

interface Props {
  className?: string
  classNameIcon?: string
  onClick?: () => void
  open?: boolean
}

export function MenuButton({ className, classNameIcon, open, onClick }: Props) {
  return (
    <button
      aria-label={open ? 'Close' : 'Open'}
      className={cn('flex items-center justify-center', className)}
      onClick={onClick}
      type="button"
    >
      <svg
        aria-hidden
        className={cn('size-6 stroke-current stroke-2', classNameIcon)}
        strokeLinecap="round"
        viewBox="0 0 16 16"
      >
        <line
          className={cn(
            'origin-center transition-transform transform-fill',
            open && 'translate-y-1 rotate-45'
          )}
          x1={2}
          x2={14}
          y1={4}
          y2={4}
        />

        <line
          className={cn(
            'origin-center transition-transform transform-fill',
            open && '-translate-y-1 -rotate-45'
          )}
          x1={2}
          x2={14}
          y1={12}
          y2={12}
        />
      </svg>
    </button>
  )
}
