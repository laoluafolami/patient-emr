import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TourVideoSection } from './TourVideoSection';

// react-router-dom v7 ships an "exports" map that Jest 27 (react-scripts 5) cannot resolve.
jest.mock(
  'react-router-dom',
  () => ({
    Link: ({ to, children, ...rest }: { to: string; children: React.ReactNode }) => (
      <a href={to} {...rest}>
        {children}
      </a>
    ),
  }),
  { virtual: true }
);

// jsdom lacks the browser APIs framer-motion relies on
beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }),
  });
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  (window as unknown as { IntersectionObserver: unknown }).IntersectionObserver = Observer;
  (window as unknown as { ResizeObserver: unknown }).ResizeObserver = Observer;
});

const renderSection = () => render(<TourVideoSection />);

describe('TourVideoSection', () => {
  it('shows the heading, poster and highlights without loading the video up front', () => {
    renderSection();
    expect(screen.getByRole('heading', { name: /see every role/i })).toBeInTheDocument();
    expect(screen.getByAltText(/product tour — doctor dashboard preview/i)).toHaveAttribute(
      'src',
      '/media/medicore-emr-flow-tour-poster.jpg'
    );
    expect(screen.getByText('One patient, eight roles')).toBeInTheDocument();
    expect(screen.getByText('Real screens, live data')).toBeInTheDocument();
    expect(screen.getByText('Pricing you can plan for')).toBeInTheDocument();
    expect(document.querySelector('video')).toBeNull();
  });

  it('opens a 16:9 player on play and closes it with Escape, restoring page scroll', async () => {
    renderSection();
    await userEvent.click(screen.getByRole('button', { name: /play the 44-second/i }));

    const dialog = screen.getByRole('dialog', { name: /product tour video/i });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const video = document.querySelector('video');
    expect(video).toHaveAttribute('src', '/media/medicore-emr-flow-tour-1920x1080.mp4');
    expect(video).toHaveAttribute('poster', '/media/medicore-emr-flow-tour-poster.jpg');
    expect(video).toHaveAttribute('controls');
    expect(document.body.style.overflow).toBe('hidden');

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(document.body.style.overflow).toBe('');
    expect(document.querySelector('video')).toBeNull();
  });

  it('closes when the close button or the backdrop is clicked', async () => {
    renderSection();
    await userEvent.click(screen.getByRole('button', { name: /play the 44-second/i }));
    await userEvent.click(screen.getByRole('button', { name: /close video/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: /play the 44-second/i }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(dialog.firstElementChild as HTMLElement);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
