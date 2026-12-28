import { create } from 'zustand';


type RightSlotState = {
  workStatusHost: HTMLElement | null;
  workStatusOverlayHost: HTMLElement | null;
  workStatusReserved: boolean;
  workStatusBesidePanel: boolean;
  workStatusAnimated: boolean;
  chatCovered: boolean;
  narrowSingleView: boolean;
  rightToolsHeaderHost: HTMLElement | null;
  rightToolsHeaderVisible: boolean;
};

export const useRightSlotStore = create<RightSlotState>(() => ({
  workStatusHost: null,
  workStatusOverlayHost: null,
  workStatusReserved: false,
  workStatusBesidePanel: false,
  workStatusAnimated: false,
  chatCovered: false,
  narrowSingleView: false,
  rightToolsHeaderHost: null,
  rightToolsHeaderVisible: false,
}));

export const setWorkStatusHost = (node: HTMLElement | null): void => {
  if (useRightSlotStore.getState().workStatusHost !== node) useRightSlotStore.setState({ workStatusHost: node });
};

export const setWorkStatusOverlayHost = (node: HTMLElement | null): void => {
  if (useRightSlotStore.getState().workStatusOverlayHost !== node) useRightSlotStore.setState({ workStatusOverlayHost: node });
};

export const setChatCovered = (covered: boolean): void => {
  if (useRightSlotStore.getState().chatCovered !== covered) useRightSlotStore.setState({ chatCovered: covered });
};

export const setNarrowSingleView = (narrow: boolean): void => {
  if (useRightSlotStore.getState().narrowSingleView !== narrow) useRightSlotStore.setState({ narrowSingleView: narrow });
};

export const setRightToolsHeaderHost = (node: HTMLElement | null): void => {
  if (useRightSlotStore.getState().rightToolsHeaderHost !== node) useRightSlotStore.setState({ rightToolsHeaderHost: node });
};

export const setRightToolsHeaderVisible = (visible: boolean): void => {
  if (useRightSlotStore.getState().rightToolsHeaderVisible !== visible) useRightSlotStore.setState({ rightToolsHeaderVisible: visible });
};

export const setWorkStatusColumn = (reserved: boolean, besidePanel: boolean, animated = false): void => {
  const state = useRightSlotStore.getState();
  if (
    state.workStatusReserved !== reserved
    || state.workStatusBesidePanel !== besidePanel
    || state.workStatusAnimated !== animated
  ) {
    useRightSlotStore.setState({
      workStatusReserved: reserved,
      workStatusBesidePanel: besidePanel,
      workStatusAnimated: animated,
    });
  }
};
