import type { ReactNode } from 'react';

interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
}

export function EmptyState({ title, description, icon, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center px-8 py-14 text-center">
      {icon && (
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#F7F9F9] text-[#536471]">
          {icon}
        </div>
      )}
      <h3 className="text-[20px] font-extrabold leading-tight text-[#0F1419]">{title}</h3>
      {description && (
        <p className="mt-1.5 max-w-sm text-[15px] leading-relaxed text-[#536471]">
          {description}
        </p>
      )}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
