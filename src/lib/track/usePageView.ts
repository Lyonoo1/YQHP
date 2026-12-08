import { useEffect, useRef } from 'react';
import type { TrackPageType } from '../../shared/trackEvents';
import { enterPage, leavePage } from './tracker';

export interface UsePageViewOptions {
  pageType?: TrackPageType;
  active?: boolean;
  props?: Record<string, string | number | boolean>;
}

export function usePageView(page: string, options?: UsePageViewOptions): void {
  const pageType = options?.pageType;
  const active = options?.active !== false;
  const propsRef = useRef(options?.props);
  propsRef.current = options?.props;

  useEffect(() => {
    if (!active || !page) {
      return;
    }
    enterPage(page, pageType, propsRef.current);
    return () => {
      leavePage(page);
    };
  }, [page, pageType, active]);
}
