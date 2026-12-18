// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RichText } from '../../frontend/src/components/common/RichText';
import { ToastProvider } from '../../frontend/src/components/common/Toast';
import { AppShell } from '../../frontend/src/components/layout/AppShell';
import { PostCard } from '../../frontend/src/components/post/PostCard';
import { PostComposer } from '../../frontend/src/components/post/PostComposer';
import { StreamingReplyCard } from '../../frontend/src/components/post/StreamingReplyCard';
import { AuthProvider } from '../../frontend/src/context/AuthContext';
import { FeedProvider } from '../../frontend/src/context/FeedContext';
import { useKeyboardShortcuts } from '../../frontend/src/hooks/useKeyboardShortcuts';
import { MOCK_POSTS } from '../../frontend/src/mocks/seedData';

afterEach(() => {
  cleanup();
});

function ShortcutHarness({
  handlers,
}: {
  handlers: Parameters<typeof useKeyboardShortcuts>[0];
}) {
  useKeyboardShortcuts(handlers);
  return (
    <div>
      <input aria-label="search-input" />
      <textarea aria-label="post-textarea" />
      <div aria-label="editable-box" contentEditable suppressContentEditableWarning>
        hello
      </div>
    </div>
  );
}

describe('Stage 1 Core Components', () => {
  it('blocks javascript: URLs and raw HTML injection in RichText', () => {
    const onMentionClick = vi.fn();
    const onHashtagClick = vi.fn();

    const { container } = render(
      <MemoryRouter>
        <RichText
          content="Click javascript:alert(1) or https://example.com <script>bad</script> with @grok and #iitg"
          onMentionClick={onMentionClick}
          onHashtagClick={onHashtagClick}
        />
      </MemoryRouter>,
    );

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(container.textContent).toContain('<script>bad</script>');

    const safeLink = screen.getByRole('link', { name: /https:\/\/example\.com/i });
    expect(safeLink.getAttribute('href')).toBe('https://example.com');
    expect(safeLink.getAttribute('rel')).toContain('noopener');

    fireEvent.click(screen.getByRole('button', { name: '@grok' }));
    expect(onMentionClick).toHaveBeenCalledWith('grok');

    fireEvent.click(screen.getByRole('button', { name: '#iitg' }));
    expect(onHashtagClick).toHaveBeenCalledWith('iitg');
  });

  it('enforces 280 char limit and opens @grok autocomplete in PostComposer', () => {
    const onSubmit = vi.fn();
    render(
      <MemoryRouter>
        <PostComposer onSubmit={onSubmit} />
      </MemoryRouter>,
    );

    const submitBtn = screen.getByRole('button', { name: /^post$/i }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);

    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '@gr', selectionStart: 3 } });
    expect(screen.getByText('@grok')).toBeTruthy();

    fireEvent.change(textarea, { target: { value: 'x'.repeat(281), selectionStart: 281 } });
    expect(submitBtn.disabled).toBe(true);

    fireEvent.change(textarea, { target: { value: 'Hello @grok', selectionStart: 11 } });
    expect(submitBtn.disabled).toBe(false);
    fireEvent.click(submitBtn);
    expect(onSubmit).toHaveBeenCalledWith('Hello @grok');
  });

  it('runs keyboard shortcuts outside inputs and ignores them inside INPUT, TEXTAREA, and contentEditable', () => {
    const onCompose = vi.fn();
    const onSearch = vi.fn();
    const onNext = vi.fn();
    const onPrev = vi.fn();
    const onLike = vi.fn();
    const onEscape = vi.fn();

    render(
      <ShortcutHarness
        handlers={{
          onCompose,
          onSearch,
          onNext,
          onPrev,
          onLike,
          onEscape,
        }}
      />,
    );

    fireEvent.keyDown(document.body, { key: 'n' });
    fireEvent.keyDown(document.body, { key: '/' });
    fireEvent.keyDown(document.body, { key: 'j' });
    fireEvent.keyDown(document.body, { key: 'k' });
    fireEvent.keyDown(document.body, { key: 'l' });
    fireEvent.keyDown(document.body, { key: 'Escape' });

    expect(onCompose).toHaveBeenCalledTimes(1);
    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onPrev).toHaveBeenCalledTimes(1);
    expect(onLike).toHaveBeenCalledTimes(1);
    expect(onEscape).toHaveBeenCalledTimes(1);

    const input = screen.getByLabelText('search-input');
    const textarea = screen.getByLabelText('post-textarea');
    const editable = screen.getByLabelText('editable-box');

    fireEvent.keyDown(input, { key: 'n' });
    fireEvent.keyDown(textarea, { key: 'j' });
    fireEvent.keyDown(editable, { key: 'l' });

    expect(onCompose).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onLike).toHaveBeenCalledTimes(1);
  });

  it('renders PostCard actions, 2-option Repost/Quote menu, GrokXRayPill, ConfirmModal, and tombstones', () => {
    const onRepost = vi.fn();
    const onQuote = vi.fn();
    const onDelete = vi.fn();
    const aiPost = MOCK_POSTS.find((p) => p.id === 'post-thread-10')!;
    const tombstonePost = MOCK_POSTS.find((p) => p.deleted)!;

    render(
      <MemoryRouter>
        <PostCard
          post={aiPost}
          onRepost={onRepost}
          onQuote={onQuote}
          onDelete={onDelete}
        />
        <PostCard post={tombstonePost} />
      </MemoryRouter>,
    );

    expect(screen.getByText('This post was deleted')).toBeTruthy();

    // Expand GrokXRayPill
    const xrayBtn = screen.getByRole('button', { name: /gemini\/gemini-2\.5-flash/i });
    fireEvent.click(xrayBtn);
    expect(screen.getByText(/Stickiness:/i)).toBeTruthy();

    // Open Repost/Quote popover and choose Quote
    fireEvent.click(screen.getByRole('button', { name: /repost \(/i }));
    fireEvent.click(screen.getByRole('button', { name: /^quote$/i }));
    expect(onQuote).toHaveBeenCalledWith(aiPost);

    // Trigger delete ConfirmModal and confirm
    fireEvent.click(screen.getByRole('button', { name: /delete post/i }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));
    expect(onDelete).toHaveBeenCalledWith(aiPost.id);
  });

  it('renders FailedReplyCard retry button, StreamingReplyCard, and 3-column AppShell', () => {
    const onRetryAI = vi.fn();
    const failedPost = MOCK_POSTS.find((p) => p.aiStatus === 'failed')!;

    render(
      <MemoryRouter>
        <ToastProvider>
          <AuthProvider>
            <FeedProvider>
              <AppShell title="Home">
                <StreamingReplyCard
                  triggerTag="grok"
                  content="Routing stream chunk..."
                  meta={{
                    provider: 'groq',
                    model: 'llama-3.1-8b-instant',
                    category: 'quick_qa',
                    routingReason: 'Quick Q&A -> groq',
                    stickinessApplied: false,
                    cacheHit: false,
                    fallbackUsed: false,
                    contextTurns: 1,
                    siblingCount: 0,
                    checkpointMode: 'none',
                  }}
                />
                <PostCard post={failedPost} onRetryAI={onRetryAI} />
              </AppShell>
            </FeedProvider>
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>,
    );

    expect(screen.getByText(/Today’s News/i)).toBeTruthy();
    expect(screen.getByText(/What’s happening/i)).toBeTruthy();
    expect(screen.getByText(/Routing stream chunk/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(onRetryAI).toHaveBeenCalledWith(failedPost.id);
  });
});
