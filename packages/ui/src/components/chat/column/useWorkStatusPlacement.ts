import React from 'react';
import { useUIStore } from '@/stores/useUIStore';
import { useRightSlotStore } from '@/components/layout/rightSlot';
import { isChatDirectoryPath } from '@/lib/chatDirectories';
import { useWorkStatusVisibility } from '../work-status/useWorkStatusVisibility';

export const isWorkStatusPanelMountable = ({
    isMobile,
    pinned,
    sessionStarted,
}: {
    isMobile: boolean;
    pinned: boolean;
    sessionStarted: boolean;
}): boolean => !isMobile && !pinned && sessionStarted;

export const useWorkStatusPlacement = ({
    pinned,
    isMobile,
    sessionStarted,
    effectiveSessionDirectory,
    columnRootRef,
}: {
    pinned: boolean;
    isMobile: boolean;
    sessionStarted: boolean;
    effectiveSessionDirectory: string | undefined;
    columnRootRef: React.MutableRefObject<HTMLDivElement | null>;
}) => {
    const isManagedChatContext = isChatDirectoryPath(effectiveSessionDirectory);
    const {
        rowRef: workStatusRowRef,
        visible: workStatusVisible,
        fits: workStatusFits,
        measured: workStatusMeasured,
        roomy: workStatusRoomy,
        roomyBesidePanel: workStatusRoomyBesidePanel,
    } = useWorkStatusVisibility({
        isMobile,
    });
    const attachColumnRoot = React.useCallback((node: HTMLDivElement | null) => {
        columnRootRef.current = node;
        workStatusRowRef(node);
    }, [columnRootRef, workStatusRowRef]);
    const workStatusPanelMountable = isWorkStatusPanelMountable({ isMobile, pinned, sessionStarted });
    const showWorkStatusPanel = workStatusPanelMountable && workStatusVisible;
    const workStatusHost = useRightSlotStore((state) => state.workStatusHost);
    const workStatusOverlayHost = useRightSlotStore((state) => state.workStatusOverlayHost);
    const narrowSingleView = useRightSlotStore((state) => state.narrowSingleView);
    const chatCovered = useRightSlotStore((state) => state.chatCovered);
    const expandedContextZone = useUIStore((state) => state.expandedContextZone);

    const workStatusPanelEnabled = useUIStore((state) => state.workStatusPanelEnabled);
    const workStatusOverlayOpen = useUIStore((state) => state.workStatusOverlayOpen);
    const setWorkStatusPanelFits = useUIStore((state) => state.setWorkStatusPanelFits);
    const setWorkStatusOverlayOpen = useUIStore((state) => state.setWorkStatusOverlayOpen);
    const setWorkStatusScrollTop = useUIStore((state) => state.setWorkStatusScrollTop);
    const overlayAllowed = !isMobile && !pinned && !chatCovered && (
        !sessionStarted || !workStatusFits || narrowSingleView || expandedContextZone !== null
    );
    const workStatusOverlayMountable = overlayAllowed;
    const workStatusReserved = workStatusPanelMountable && workStatusPanelEnabled && workStatusRoomy;
    const showWorkStatusOverlay = workStatusOverlayMountable && workStatusOverlayOpen;

    React.useEffect(() => {
        if (pinned) return;
        setWorkStatusPanelFits(workStatusPanelMountable && workStatusFits && !narrowSingleView && expandedContextZone === null);
        return () => setWorkStatusPanelFits(false);
    }, [expandedContextZone, narrowSingleView, pinned, setWorkStatusPanelFits, workStatusFits, workStatusPanelMountable]);

    React.useEffect(() => {
        if (pinned || sessionStarted) return;
        setWorkStatusScrollTop(0);
    }, [pinned, sessionStarted, setWorkStatusScrollTop]);

    const setWorkStatusPanelVisible = useUIStore((state) => state.setWorkStatusPanelVisible);
    React.useEffect(() => {
        if (pinned) return;
        setWorkStatusPanelVisible(showWorkStatusPanel);
        return () => setWorkStatusPanelVisible(false);
    }, [pinned, setWorkStatusPanelVisible, showWorkStatusPanel]);

    return {
        attachColumnRoot,
        isManagedChatContext,
        workStatusPanelMountable,
        showWorkStatusPanel,
        workStatusHost,
        workStatusOverlayHost,
        workStatusOverlayMountable,
        showWorkStatusOverlay,
        workStatusMeasured,
        workStatusReserved,
        workStatusRoomyBesidePanel,
        setWorkStatusOverlayOpen,
    };
};
