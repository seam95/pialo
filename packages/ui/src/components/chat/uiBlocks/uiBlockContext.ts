import * as React from 'react'

import type { BlockPath, BlockValue } from './catalog'
import type { UiBlockFieldValue } from './answer'

type Chosen = ReadonlyMap<string, string | null>;
type Notes = ReadonlyMap<string, string>;

type FormState = {
  values: Record<string, UiBlockFieldValue>;
  setValue: (name: string, value: UiBlockFieldValue) => void;
  press: (button: string, value?: string) => void;
  disabled: boolean;
  chosen: Chosen;
  titled: boolean;
  folds: boolean;
  titles: ReadonlySet<string>;
  notes: Notes;
  setNote: (decision: string, note: string) => void;
  answerWithNote: (decision: string) => void;
  reopen: (decision: string) => void;
};

const FormContext = React.createContext<FormState>({
  values: {},
  setValue: () => {},
  press: () => {},
  disabled: true,
  chosen: new Map(),
  titled: false,
  folds: false,
  titles: new Set(),
  notes: new Map(),
  setNote: () => {},
  answerWithNote: () => {},
  reopen: () => {},
});

export const PathContext = React.createContext<BlockPath>('')

type Slot = { parent: BlockPath; index: number; element: React.ReactNode; trailing?: React.ReactNode };
const SlotContext = React.createContext<Slot | null>(null);
const RowTrailingContext = React.createContext<React.ReactNode>(null);

export const InCardContext = React.createContext(false)
export const CardTitleContext = React.createContext('')

export const WaitingFormContext = React.createContext<{ endPath: BlockPath | null; end: React.ReactNode } | null>(null)

export const NodeRendererContext = React.createContext<React.FC<{ value: BlockValue }>>(() => null)

export type { Chosen, Notes, FormState, Slot }
export { FormContext, SlotContext, RowTrailingContext }
