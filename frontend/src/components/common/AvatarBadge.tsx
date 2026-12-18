import { Sparkles } from 'lucide-react';
import { getAvatarColors, getInitials } from '../../utils/format';

interface AvatarBadgeProps {
  name: string;
  handle: string;
  isAI?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarBadgeProps['size']>, string> = {
  xs: 'h-5 w-5 text-[10px]',
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-12 w-12 text-base',
  xl: 'h-20 w-20 text-2xl',
};

export function AvatarBadge({
  name,
  handle,
  isAI = false,
  size = 'md',
  className = '',
}: AvatarBadgeProps) {
  const { bg, text } = getAvatarColors(handle, isAI);
  const initials = getInitials(name);

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full font-bold select-none ${SIZE_CLASSES[size]} ${
        isAI ? 'ring-1 ring-[#1D9BF0]/30' : 'ring-1 ring-black/5'
      } ${className}`}
      style={{ backgroundColor: bg, color: text }}
      aria-label={`${name} (@${handle}) avatar`}
    >
      <span>{initials}</span>
      {isAI && size !== 'xs' && (
        <span
          className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[#1D9BF0] text-white ring-2 ring-white"
          title="AI Assistant"
        >
          <Sparkles className="h-2.5 w-2.5" />
        </span>
      )}
    </div>
  );
}
