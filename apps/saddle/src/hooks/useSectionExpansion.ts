import { appStorage } from '../services/appStorage';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

import { reportBackgroundFailure } from '../services/backgroundOperations';

// A recorder journey must start independently of previous interactions.
export const PersistSectionExpansion = createContext(true);

/** Persists presentation state independently from the settings inside a section. */
export function useSectionExpansion(
  section:
    | 'notifications'
    | 'security'
    | 'appearance'
    | 'herd'
    | 'hosts'
    | 'downloads'
    | 'xr'
    | 'terminal',
  defaultExpanded = false,
) {
  const persist = useContext(PersistSectionExpansion);
  const storageKey = `whip.${section}.expanded.v1`;
  const [expanded, setExpanded] = useState(defaultExpanded);
  const expandedRef = useRef(defaultExpanded);
  const expansionChanged = useRef(false);

  useEffect(() => {
    if (!persist) return;
    let active = true;
    reportBackgroundFailure(
      appStorage.getItem(storageKey).then(value => {
        if (active && !expansionChanged.current) {
          const next = value === null ? defaultExpanded : value === 'true';
          expandedRef.current = next;
          setExpanded(next);
        }
      }),
      `${section}-expansion-load`,
    );
    return () => {
      active = false;
    };
  }, [defaultExpanded, persist, section, storageKey]);

  const toggleExpanded = useCallback(() => {
    const next = !expandedRef.current;
    expansionChanged.current = true;
    expandedRef.current = next;
    setExpanded(next);
    if (!persist) return;
    reportBackgroundFailure(
      appStorage.setItem(storageKey, String(next)),
      `${section}-expansion-persist`,
    );
  }, [persist, section, storageKey]);

  return { expanded, toggleExpanded };
}
