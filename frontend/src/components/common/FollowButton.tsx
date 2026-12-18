import { useState } from 'react';

interface FollowButtonProps {
  following: boolean;
  onToggle: () => Promise<void> | void;
  size?: 'sm' | 'md';
  disabled?: boolean;
}

export function FollowButton({
  following,
  onToggle,
  size = 'sm',
  disabled = false,
}: FollowButtonProps) {
  const [hovered, setHovered] = useState(false);
  const [pending, setPending] = useState(false);

  const handleClick = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (pending || disabled) return;
    setPending(true);
    try {
      await onToggle();
    } finally {
      setPending(false);
    }
  };

  const sizeClasses = size === 'sm' ? 'px-4 py-1.5 text-[14px]' : 'px-5 py-2 text-[15px]';

  if (following) {
    return (
      <button
        type="button"
        onClick={handleClick}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        disabled={pending || disabled}
        className={`rounded-full font-bold transition-colors border ${sizeClasses} ${
          hovered
            ? 'border-[#F4212E]/35 bg-[#F4212E]/10 text-[#F4212E]'
            : 'border-[#CFD9DE] bg-white text-[#0F1419] hover:bg-[#EFF3F4]'
        }`}
      >
        {hovered ? 'Unfollow' : 'Following'}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={pending || disabled}
      className={`rounded-full bg-[#0F1419] font-bold text-white transition-colors hover:bg-[#272C30] disabled:opacity-50 ${sizeClasses}`}
    >
      Follow
    </button>
  );
}
