// @vitest-environment jsdom
import { useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PendingAIReplyDTO, PostDTO } from '@shared';
import { useDebounce } from '../../frontend/src/hooks/useDebounce';
import { useKeyboardShortcuts } from '../../frontend/src/hooks/useKeyboardShortcuts';
import { useModalFocusTrap } from '../../frontend/src/hooks/useModalFocusTrap';
import { usePolling } from '../../frontend/src/hooks/usePolling';
import { useSSE } from '../../frontend/src/hooks/useSSE';
import {
  formatAICategoryLabel,
  formatChannelLabel,
  formatCheckpointModeLabel,
  formatCount,
  formatFullTimestamp,
  formatHashtagLabel,
  formatRelativeTime,
  getAvatarColors,
  getInitials,
} from '../../frontend/src/utils/format';
import { isSafeHttpUrl, tokenizeText } from '../../frontend/src/utils/tokenizer';

const mockNavigate = vi.fn();
const mockShowToast = vi.fn();
const mockFeed = {
  toggleLike: vi.fn(async () => {}),
  toggleRepost: vi.fn(async () => {}),
  toggleBookmark: vi.fn(async () => {}),
  deletePost: vi.fn(async () => {}),
  retryFailedAI: vi.fn(async () => ({ pendingId: 'p1', parentPostId: 'parent1', triggerTag: 'grok' })),
};
let mockUser: { id: string; handle: string } | null = null;

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}));

vi.mock('../../frontend/src/components/common/Toast', () => ({
  useToast: () => ({ showToast: mockShowToast }),
}));

vi.mock('../../frontend/src/context/AuthContext', () => ({
  useAuth: () => ({ user: mockUser }),
}));

vi.mock('../../frontend/src/context/FeedContext', () => ({
  useFeed: () => mockFeed,
}));

import { usePostActions } from '../../frontend/src/hooks/usePostActions';

function makePost(authorId: string): PostDTO {
  return {
    id: 'post-1',
    author: { id: authorId, handle: 'owner', name: 'Owner', isAI: false },
    content: 'hello',
    deleted: false,
    parentPostId: null,
    rootPostId: null,
    repostOf: null,
    hashtags: [],
    mentions: [],
    likesCount: 0,
    repostsCount: 0,
    repliesCount: 0,
    bookmarksCount: 0,
    views: 0,
    likedByMe: false,
    repostedByMe: false,
    bookmarkedByMe: false,
    aiFailure: null,
    aiMeta: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('frontend/src/utils/format.ts', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('formats relative and full timestamps across units and years', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-15T12:00:00.000Z'));

    expect(formatRelativeTime('2026-06-15T12:00:05.000Z')).toBe('1s');
    expect(formatRelativeTime('2026-06-15T11:59:30.000Z')).toBe('30s');
    expect(formatRelativeTime('2026-06-15T11:55:00.000Z')).toBe('5m');
    expect(formatRelativeTime('2026-06-15T09:00:00.000Z')).toBe('3h');
    expect(formatRelativeTime('2026-06-12T12:00:00.000Z')).toBe('3d');
    expect(formatRelativeTime('2026-01-10T12:00:00.000Z')).toBe('Jan 10');
    expect(formatRelativeTime('2025-01-10T12:00:00.000Z')).toContain('2025');
    expect(formatFullTimestamp('2026-06-15T12:00:00.000Z')).toContain('·');
  });

  it('formats counts, initials, and deterministic avatar colors', () => {
    expect(formatCount(0)).toBe('');
    expect(formatCount(42)).toBe('42');
    expect(formatCount(1000)).toBe('1K');
    expect(formatCount(1500)).toBe('1.5K');
    expect(formatCount(125_400)).toBe('125K');
    expect(formatCount(2_500_000)).toBe('2.5M');

    expect(getInitials('  ')).toBe('?');
    expect(getInitials('Grok')).toBe('GR');
    expect(getInitials('Ada Byron Lovelace')).toBe('AL');

    expect(getAvatarColors('Grok', true)).toEqual({ bg: '#0F1419', text: '#FFFFFF' });
    expect(getAvatarColors('alice')).toEqual(getAvatarColors('ALICE'));
  });

  it('formats AI categories, checkpoint modes, channels, and hashtags with proper capitalization', () => {
    expect(formatAICategoryLabel('quick_qa')).toBe('Quick Q&A');
    expect(formatAICategoryLabel('coding')).toBe('Coding');
    expect(formatAICategoryLabel('reasoning')).toBe('Reasoning');
    expect(formatAICategoryLabel('custom_type')).toBe('custom_type');

    expect(formatCheckpointModeLabel('none')).toBe('None');
    expect(formatCheckpointModeLabel('llm')).toBe('LLM');
    expect(formatCheckpointModeLabel('heuristic')).toBe('Heuristic');

    expect(formatChannelLabel('clubs')).toBe('Clubs & Fests');
    expect(formatChannelLabel('lostfound')).toBe('Lost & Found');
    expect(formatChannelLabel('study_group')).toBe('Study group');

    expect(formatHashtagLabel('dsa')).toBe('#dsa');
    expect(formatHashtagLabel('#dsa')).toBe('#dsa');
    expect(formatHashtagLabel('   ')).toBe('   ');
  });
});

describe('frontend/src/utils/tokenizer.ts', () => {
  it('allows only http and https URLs', () => {
    expect(isSafeHttpUrl('https://example.com')).toBe(true);
    expect(isSafeHttpUrl('http://localhost:5173/path')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,hi')).toBe(false);
    expect(isSafeHttpUrl('not a url')).toBe(false);
  });

  it('tokenizes code blocks, inline code, links with trimmed punctuation, and ignores mid-word @/#', () => {
    expect(tokenizeText('')).toEqual([]);

    const tokens = tokenizeText(
      'Hi @grok check https://example.com/a., email@test.com foo#bar #ai `x` ```\ncode\n```',
    );
    expect(tokens).toEqual([
      { type: 'text', value: 'Hi ' },
      { type: 'mention', value: '@grok' },
      { type: 'text', value: ' check ' },
      { type: 'link', value: 'https://example.com/a', href: 'https://example.com/a' },
      { type: 'text', value: '.,' },
      { type: 'text', value: ' email@test.com foo#bar ' },
      { type: 'hashtag', value: '#ai' },
      { type: 'text', value: ' ' },
      { type: 'code', value: 'x', isBlock: false },
      { type: 'text', value: ' ' },
      { type: 'code', value: 'code', isBlock: true },
    ]);
  });

  it('preserves balanced URL parentheses while excluding trailing closing parens', () => {
    expect(
      tokenizeText(
        'See https://en.wikipedia.org/wiki/Foo_(bar) and (https://en.wikipedia.org/wiki/Baz_(qux)) or (https://example.com/a).',
      ),
    ).toEqual([
      { type: 'text', value: 'See ' },
      {
        type: 'link',
        value: 'https://en.wikipedia.org/wiki/Foo_(bar)',
        href: 'https://en.wikipedia.org/wiki/Foo_(bar)',
      },
      { type: 'text', value: ' and (' },
      {
        type: 'link',
        value: 'https://en.wikipedia.org/wiki/Baz_(qux)',
        href: 'https://en.wikipedia.org/wiki/Baz_(qux)',
      },
      { type: 'text', value: ')' },
      { type: 'text', value: ' or (' },
      { type: 'link', value: 'https://example.com/a', href: 'https://example.com/a' },
      { type: 'text', value: ').' },
    ]);
  });

  it('strips opening language identifier line from fenced code blocks', () => {
    expect(tokenizeText('```ts\nconst a = 1;\n```')).toEqual([
      { type: 'code', value: 'const a = 1;', isBlock: true },
    ]);
    expect(tokenizeText('```c++\r\nint x;\r\n```')).toEqual([
      { type: 'code', value: 'int x;', isBlock: true },
    ]);
    expect(tokenizeText('```\n  indented\n```')).toEqual([
      { type: 'code', value: '  indented', isBlock: true },
    ]);
  });
});

describe('frontend hooks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUser = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('useDebounce updates only after delayMs elapses', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ v }) => useDebounce(v, 200), {
      initialProps: { v: 'a' },
    });
    expect(result.current).toBe('a');

    rerender({ v: 'ab' });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(result.current).toBe('a');

    rerender({ v: 'abc' });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current).toBe('abc');
  });

  it('usePolling polls, ignores errors silently, clears count, and resets when disabled', async () => {
    vi.useFakeTimers();
    const fetcher = vi
      .fn<() => Promise<number>>()
      .mockResolvedValueOnce(3)
      .mockRejectedValueOnce(new Error('offline'));

    const { result, rerender } = renderHook(
      ({ enabled }) => usePolling({ enabled, intervalMs: 1000, fetcher }),
      { initialProps: { enabled: true } },
    );

    await act(async () => {
      vi.advanceTimersByTime(1000);
      await Promise.resolve();
    });
    expect(result.current.pendingCount).toBe(3);

    await act(async () => {
      vi.advanceTimersByTime(1000);
      await Promise.resolve();
    });
    expect(result.current.pendingCount).toBe(3);

    act(() => result.current.clearPending());
    expect(result.current.pendingCount).toBe(0);

    await act(async () => {
      fetcher.mockResolvedValueOnce(2);
      await result.current.checkNow();
    });
    expect(result.current.pendingCount).toBe(2);

    rerender({ enabled: false });
    expect(result.current.pendingCount).toBe(0);
  });

  it('useKeyboardShortcuts dispatches shortcuts and ignores editable targets and modifiers', () => {
    const handlers = {
      onCompose: vi.fn(),
      onSearch: vi.fn(),
      onNext: vi.fn(),
      onPrev: vi.fn(),
      onLike: vi.fn(),
      onEnter: vi.fn(),
      onEscape: vi.fn(),
    };

    const { unmount } = renderHook(() => useKeyboardShortcuts(handlers, true));

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '/' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true }));
    expect(handlers.onCompose).toHaveBeenCalledTimes(1);
    expect(handlers.onSearch).toHaveBeenCalledTimes(1);
    expect(handlers.onNext).toHaveBeenCalledTimes(1);
    expect(handlers.onPrev).toHaveBeenCalledTimes(1);
    expect(handlers.onLike).toHaveBeenCalledTimes(1);
    expect(handlers.onEnter).toHaveBeenCalledTimes(1);

    const input = document.createElement('input');
    const button = document.createElement('button');
    const link = document.createElement('a');
    link.href = 'https://example.com';
    const roleBtn = document.createElement('div');
    roleBtn.setAttribute('role', 'button');
    const roleLink = document.createElement('div');
    roleLink.setAttribute('role', 'link');
    document.body.append(input, button, link, roleBtn, roleLink);

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    link.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    roleBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    roleLink.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(handlers.onCompose).toHaveBeenCalledTimes(1);
    expect(handlers.onEnter).toHaveBeenCalledTimes(1);
    expect(handlers.onEscape).toHaveBeenCalledTimes(1);

    const modal = document.createElement('div');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    document.body.appendChild(modal);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(handlers.onEnter).toHaveBeenCalledTimes(1);

    input.remove();
    button.remove();
    link.remove();
    roleBtn.remove();
    roleLink.remove();
    modal.remove();

    unmount();
  });

  it('useModalFocusTrap traps Tab/Shift+Tab cycling and restores trigger focus on close', () => {
    function ModalHarness() {
      const [open, setOpen] = useState(false);
      const modalRef = useRef<HTMLDivElement>(null);
      useModalFocusTrap(open, modalRef);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Open modal
          </button>
          {open && (
            <div role="dialog" aria-modal="true" ref={modalRef}>
              <button type="button">First</button>
              <button type="button" onClick={() => setOpen(false)}>
                Last
              </button>
            </div>
          )}
        </div>
      );
    }

    render(<ModalHarness />);
    const trigger = screen.getByRole('button', { name: 'Open modal' });
    trigger.focus();
    fireEvent.click(trigger);

    const first = screen.getByRole('button', { name: 'First' });
    const last = screen.getByRole('button', { name: 'Last' });
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);

    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    fireEvent.click(last);
    expect(document.activeElement).toBe(trigger);
    cleanup();
  });

  it('usePostActions guards guest actions, checks ownership on canDelete, and navigates cleanly', async () => {
    const { result } = renderHook(() => usePostActions());
    const ownedPost = makePost('u1');
    const otherPost = makePost('u2');

    expect(result.current.canDelete(ownedPost)).toBe(false);
    act(() => result.current.handleQuote(ownedPost));
    expect(result.current.quotingPost).toBeNull();
    expect(mockShowToast).toHaveBeenCalledWith('Please sign in to quote posts', 'error');

    mockUser = { id: 'u1', handle: 'owner' };
    const { result: authed } = renderHook(() => usePostActions());
    expect(authed.current.canDelete(ownedPost)).toBe(true);
    expect(authed.current.canDelete(otherPost)).toBe(false);

    act(() => {
      authed.current.handleNavigatePost('p1');
      authed.current.handleHashtagClick('ai');
      authed.current.handleMentionClick('grok');
    });
    expect(mockNavigate).toHaveBeenNthCalledWith(1, '/post/p1');
    expect(mockNavigate).toHaveBeenNthCalledWith(2, '/explore?q=%23ai');
    expect(mockNavigate).toHaveBeenNthCalledWith(3, '/profile/grok');

    const deleted = await authed.current.handleDelete('p1');
    expect(deleted).toBe(true);
    expect(mockFeed.deletePost).toHaveBeenCalledWith('p1');
  });

  it('useSSE rejects malformed done payloads without invoking onDone', async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('event: done\ndata: {"post":{"id":"   "}}\n\n'));
        controller.close();
      },
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );

    const onDone = vi.fn();
    const onError = vi.fn();
    const pending: PendingAIReplyDTO[] = [
      { pendingId: 'pend-bad', targetPostId: 'root-1', triggerTag: 'grok' },
    ];

    const { result, unmount } = renderHook(() => useSSE(pending, { onDone, onError }));

    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onDone).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(pending[0], {
      message: 'Received malformed AI response payload',
    });
    expect(result.current.streamsById['pend-bad']?.status).toBe('error');

    fetchSpy.mockRestore();
    unmount();
  });
});
