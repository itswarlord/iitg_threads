import { Fragment } from 'react';
import { useNavigate } from 'react-router-dom';
import { tokenizeText } from '../../utils/tokenizer';

interface RichTextProps {
  content: string;
  onHashtagClick?: (tag: string) => void;
  onMentionClick?: (handle: string) => void;
  className?: string;
}

export function RichText({
  content,
  onHashtagClick,
  onMentionClick,
  className = '',
}: RichTextProps) {
  const navigate = useNavigate();
  const tokens = tokenizeText(content);

  return (
    <span className={`whitespace-pre-wrap break-words leading-[1.4] text-[#0F1419] ${className}`}>
      {tokens.map((token, idx) => {
        if (token.type === 'code') {
          if (token.isBlock) {
            return (
              <pre
                key={idx}
                className="my-2 overflow-x-auto rounded-xl border border-[#EFF3F4] bg-[#F7F9F9] p-3 font-mono text-[13px] leading-snug text-[#0F1419]"
              >
                <code>{token.value}</code>
              </pre>
            );
          }
          return (
            <code
              key={idx}
              className="rounded bg-[#EFF3F4] px-1.5 py-0.5 font-mono text-[13px] text-[#0F1419]"
            >
              {token.value}
            </code>
          );
        }

        if (token.type === 'link' && token.href) {
          return (
            <a
              key={idx}
              href={token.href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="text-[#1D9BF0] hover:underline"
            >
              {token.value}
            </a>
          );
        }

        if (token.type === 'mention') {
          const handle = token.value.slice(1).toLowerCase();
          return (
            <button
              key={idx}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (onMentionClick) {
                  onMentionClick(handle);
                } else {
                  navigate(`/profile/${handle}`);
                }
              }}
              className="inline font-normal text-[#1D9BF0] hover:underline"
            >
              {token.value}
            </button>
          );
        }

        if (token.type === 'hashtag') {
          const tag = token.value.slice(1).toLowerCase();
          return (
            <button
              key={idx}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (onHashtagClick) {
                  onHashtagClick(tag);
                } else {
                  navigate(`/explore?q=${encodeURIComponent(`#${tag}`)}`);
                }
              }}
              className="inline font-normal text-[#1D9BF0] hover:underline"
            >
              {token.value}
            </button>
          );
        }

        return <Fragment key={idx}>{token.value}</Fragment>;
      })}
    </span>
  );
}
