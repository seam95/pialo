import { z } from 'zod';
import type { SubsessionNewTaskPrompt } from '@pialo/contracts';

import type { SettingsDocument } from './settings-helpers.js';

const subsessionNewTaskPromptSchema = z.enum(['ask', 'here', 'new_session']);
const subsessionWaitsEnabledSchema = z.boolean();

export interface SubsessionSettings {
  subsessionNewTaskPrompt?: SubsessionNewTaskPrompt | undefined;
  subsessionWaitsEnabled?: boolean | undefined;
  subsessionLeadEnabled?: boolean | undefined;
  subsessionLeadWakeImmediately?: boolean | undefined;
  subsessionLeadModelApproval?: boolean | undefined;
}

export const subsessionSettingsOf = (candidate: SettingsDocument): SubsessionSettings => {
  const settings: SubsessionSettings = {};
  const parsed = subsessionNewTaskPromptSchema.safeParse(candidate.subsessionNewTaskPrompt);
  if (parsed.success) settings.subsessionNewTaskPrompt = parsed.data;
  const waitsEnabled = subsessionWaitsEnabledSchema.safeParse(candidate.subsessionWaitsEnabled);
  if (waitsEnabled.success) settings.subsessionWaitsEnabled = waitsEnabled.data;
  const leadEnabled = subsessionWaitsEnabledSchema.safeParse(candidate.subsessionLeadEnabled);
  if (leadEnabled.success) settings.subsessionLeadEnabled = leadEnabled.data;
  const wakeImmediately = subsessionWaitsEnabledSchema.safeParse(candidate.subsessionLeadWakeImmediately);
  if (wakeImmediately.success) settings.subsessionLeadWakeImmediately = wakeImmediately.data;
  const modelApproval = subsessionWaitsEnabledSchema.safeParse(candidate.subsessionLeadModelApproval);
  if (modelApproval.success) settings.subsessionLeadModelApproval = modelApproval.data;
  return settings;
};

export const readSubsessionNewTaskPrompt = async (
  readSettings: () => Promise<SettingsDocument | null>,
): Promise<SubsessionNewTaskPrompt> => {
  const settings = await readSettings();
  return subsessionSettingsOf(settings ?? {}).subsessionNewTaskPrompt ?? 'ask';
};

export const readSubsessionWaitsEnabled = async (
  readSettings: () => Promise<SettingsDocument | null>,
): Promise<boolean> => {
  const settings = await readSettings();
  return settings?.subsessionWaitsEnabled !== false;
};

export const readSubsessionLeadEnabled = async (
  readSettings: () => Promise<SettingsDocument | null>,
): Promise<boolean> => {
  const settings = await readSettings();
  return settings?.subsessionLeadEnabled !== false;
};

export const readSubsessionLeadWakeImmediately = async (
  readSettings: () => Promise<SettingsDocument | null>,
): Promise<boolean> => {
  const settings = await readSettings();
  return settings?.subsessionLeadWakeImmediately === true;
};

export const readSubsessionLeadModelApproval = async (
  readSettings: () => Promise<SettingsDocument | null>,
): Promise<boolean> => {
  const settings = await readSettings();
  return settings?.subsessionLeadModelApproval === true;
};
