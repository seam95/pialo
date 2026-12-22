import React from 'react';
import { turnDeepExpansionKey } from '../lib/turns/timelineRows';

const TURN_EXPANSION_CACHE_MAX = 4000;
const turnExpansionCache = new Map<string, boolean>();
let turnExpansionCacheMode: string | null = null;

const cacheKeyFor = (sessionKey: string, key: string): string => `${sessionKey}\0${key}`;

const isBareTurnKey = (key: string): boolean => (
    !key.startsWith('group:') && !key.startsWith('group-all:') && !key.startsWith('turn-deep:')
);

const readTurnExpansionCache = (activityRenderMode: string, sessionKey: string): Map<string, boolean> => {
    if (turnExpansionCacheMode !== activityRenderMode) {
        turnExpansionCache.clear();
        turnExpansionCacheMode = activityRenderMode;
    }
    const prefix = `${sessionKey}\0`;
    const scoped = new Map<string, boolean>();
    for (const [entryKey, value] of turnExpansionCache) {
        if (entryKey.startsWith(prefix)) scoped.set(entryKey.slice(prefix.length), value);
    }
    return scoped;
};

const writeTurnExpansionCache = (sessionKey: string, key: string, expanded: boolean): void => {
    const fullKey = cacheKeyFor(sessionKey, key);
    turnExpansionCache.delete(fullKey);
    turnExpansionCache.set(fullKey, expanded);
    if (turnExpansionCache.size > TURN_EXPANSION_CACHE_MAX) {
        const oldest = turnExpansionCache.keys().next().value;
        if (oldest !== undefined) turnExpansionCache.delete(oldest);
    }
};

const deleteTurnExpansionCache = (sessionKey: string, key: string): void => {
    turnExpansionCache.delete(cacheKeyFor(sessionKey, key));
};

export const useTurnExpansion = (activityRenderMode: string, sessionKey = '') => {
    const [turnExpansion, setTurnExpansion] = React.useState<Map<string, boolean>>(
        () => readTurnExpansionCache(activityRenderMode, sessionKey),
    );

    const scopeRef = React.useRef({ activityRenderMode, sessionKey });
    React.useEffect(() => {
        if (scopeRef.current.activityRenderMode === activityRenderMode && scopeRef.current.sessionKey === sessionKey) {
            return;
        }
        scopeRef.current = { activityRenderMode, sessionKey };
        setTurnExpansion(readTurnExpansionCache(activityRenderMode, sessionKey));
    }, [activityRenderMode, sessionKey]);

    const toggleTurnActivity = React.useCallback((
        turnId: string,
        currentlyExpanded: boolean,
        options?: { deep?: boolean },
    ) => {
        const activeSession = scopeRef.current.sessionKey;
        setTurnExpansion((previous) => {
            const next = new Map(previous);
            const isTurnKey = isBareTurnKey(turnId);
            const deepKey = turnDeepExpansionKey(turnId);
            if (isTurnKey && options?.deep) {
                const alreadyDeep = previous.get(deepKey) === true && currentlyExpanded;
                if (alreadyDeep) {
                    next.set(turnId, false);
                    next.delete(deepKey);
                    writeTurnExpansionCache(activeSession, turnId, false);
                    deleteTurnExpansionCache(activeSession, deepKey);
                    return next;
                }
                next.set(turnId, true);
                next.set(deepKey, true);
                writeTurnExpansionCache(activeSession, turnId, true);
                writeTurnExpansionCache(activeSession, deepKey, true);
                const groupPrefix = `group:${turnId}:`;
                const previewAllPrefix = `group-all:${turnId}:`;
                for (const [key, value] of previous) {
                    if ((key.startsWith(groupPrefix) || key.startsWith(previewAllPrefix)) && value === false) {
                        next.delete(key);
                        deleteTurnExpansionCache(activeSession, key);
                    }
                }
                return next;
            }
            const expanded = !currentlyExpanded;
            next.set(turnId, expanded);
            writeTurnExpansionCache(activeSession, turnId, expanded);
            if (isTurnKey && !expanded) {
                next.delete(deepKey);
                deleteTurnExpansionCache(activeSession, deepKey);
            }
            return next;
        });
    }, []);

    const turnExpansionRef = React.useRef(turnExpansion);
    turnExpansionRef.current = turnExpansion;

    const expandTurnActivity = React.useCallback((key: string): boolean => {
        if (turnExpansionRef.current.get(key) === true) return false;
        const activeSession = scopeRef.current.sessionKey;
        writeTurnExpansionCache(activeSession, key, true);
        setTurnExpansion((previous) => {
            const next = new Map(previous).set(key, true);
            turnExpansionRef.current = next;
            return next;
        });
        return true;
    }, []);

    return { turnExpansion, toggleTurnActivity, expandTurnActivity };
};
