import React, { useLayoutEffect } from 'react';
import { useLocation } from 'react-router-dom';

const scrollToHash = (hash: string) => {
  const id = decodeURIComponent(hash.replace(/^#/, ''));
  if (!id) return;
  const target = document.getElementById(id);
  if (target) target.scrollIntoView({ block: 'start' });
};

/**
 * Resets page scroll on every route change so a new page always opens at the top.
 * Dashboard portals scroll inside a nested <main data-scroll-root>; public pages and the
 * platform console scroll the window, so both are reset.
 */
export const ScrollToTop: React.FC = () => {
  const { pathname, hash } = useLocation();

  useLayoutEffect(() => {
    if (hash) {
      scrollToHash(hash);
      return;
    }
    // 'instant' overrides the global smooth scroll-behavior so a new page never animates
    // up from the previous page's offset.
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
    document.querySelectorAll<HTMLElement>('[data-scroll-root]').forEach((el) => {
      el.scrollTop = 0;
    });
  }, [pathname, hash]);

  useLayoutEffect(() => {
    if ('scrollRestoration' in window.history) {
      const previous = window.history.scrollRestoration;
      window.history.scrollRestoration = 'manual';
      return () => {
        window.history.scrollRestoration = previous;
      };
    }
    return undefined;
  }, []);

  return null;
};
