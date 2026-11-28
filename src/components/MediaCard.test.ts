import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { getProgress, initialState } from '../core/model';
import type { Media } from '../core/types';
import { MediaCard } from './MediaCard';

// Node-only action-contract tests, not a substitute for a mounted memo/render-count test.
// Keep React elements and memo real; stub only hooks that need a mounted renderer.
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useRef: () => ({ current: null }),
  useId: () => 'card-preview',
  useState: () => [null, vi.fn()],
  useEffect: () => {},
}));

type Props = ComponentProps<typeof MediaCard>;
type ButtonProps = {
  children?: ReactNode;
  className?: string;
  'aria-label'?: string;
  onClick?: (event: { detail: number }) => void;
};
function buttons(node: ReactNode): ReactElement<ButtonProps>[] {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement<ButtonProps>(node)) return [];
  return [...(node.type === 'button' ? [node] : []), ...buttons(node.props.children)];
}
function render(props: Props) {
  // React.memo wraps the component; directly inspect the element tree without a fake DOM.
  const component = MediaCard as unknown as { type: (props: Props) => ReactNode };
  const tree = component.type(props);
  return {
    click(label: string) {
      const button = buttons(tree).find(
        (item) => item.props['aria-label'] === label || item.props.className === label,
      );
      expect(button, `button ${label}`).toBeDefined();
      button!.props.onClick!({ detail: 1 });
    },
  };
}
const media: Media = {
  id: 'tmdb:tv:1',
  provider: 'tmdb',
  providerId: '1',
  kind: 'tv',
  title: 'Canonical title',
  description: '',
  genres: [],
};
const candidate: Media = {
  ...media,
  id: 'tvmaze:2',
  provider: 'tvmaze',
  providerId: '2',
  title: 'Provider candidate',
};
function props(): Props {
  return {
    media,
    saved: true,
    progress: { ...getProgress(initialState(), media.id), status: 'watching' },
    onOpen: vi.fn(),
    onAdd: vi.fn(),
    onIncrement: vi.fn(),
    onMove: vi.fn(),
  };
}

describe('MediaCard action identity', () => {
  for (const actionMedia of [undefined, candidate]) {
    it(`passes ${actionMedia ? 'the original candidate' : 'the displayed media by default'} to every card action`, () => {
      const actions = props();
      const card = render({ ...actions, actionMedia });
      const expected = actionMedia ?? media;
      card.click(`View ${media.title}`);
      card.click('title-button');
      // A preview cannot be placed without a DOM rect: the Info fallback opens details.
      card.click(`Info preview for ${media.title}`);
      expect(actions.onOpen).toHaveBeenCalledTimes(3);
      for (const call of vi.mocked(actions.onOpen).mock.calls) expect(call).toEqual([expected]);
      card.click(`Manage playlists for ${media.title}`);
      expect(actions.onAdd).toHaveBeenCalledExactlyOnceWith(expected);
      card.click(`+1 episode, ${media.title}`);
      expect(actions.onIncrement).toHaveBeenCalledExactlyOnceWith(expected);
      card.click(`Earlier, ${media.title}`);
      card.click(`Later, ${media.title}`);
      expect(actions.onMove).toHaveBeenNthCalledWith(1, expected, -1);
      expect(actions.onMove).toHaveBeenNthCalledWith(2, expected, 1);
    });
  }

  it('uses the saved check to remove only on a playlist card', () => {
    const actions = props(), onRemove = vi.fn();
    const card = render({ ...actions, actionMedia: candidate, onRemove });
    card.click(`Remove ${media.title} from this playlist`);
    expect(onRemove).toHaveBeenCalledExactlyOnceWith(candidate, false);
    expect(actions.onAdd).not.toHaveBeenCalled();
  });

  it('does not dispatch duplicate increments while pending and uses the latest callback afterward', () => {
    const actions = props();
    const pending = render({ ...actions, actionMedia: candidate, incrementPending: true });
    pending.click(`Saving…, ${media.title}`);
    pending.click(`Saving…, ${media.title}`);
    expect(actions.onIncrement).not.toHaveBeenCalled();
    const latest = vi.fn();
    render({ ...actions, actionMedia: candidate, onIncrement: latest }).click(
      `+1 episode, ${media.title}`,
    );
    expect(latest).toHaveBeenCalledExactlyOnceWith(candidate);
    expect(actions.onIncrement).not.toHaveBeenCalled();
  });
});
