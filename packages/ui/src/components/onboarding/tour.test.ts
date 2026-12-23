import { describe, expect, test } from 'bun:test';
import {
  canReplayTour,
  shouldAutoOpenTour,
  shouldMarkExistingUserSeen,
  shouldOpenTour,
  tourSteps,
} from './tour';

describe('tourSteps', () => {
  test('returns all 6 steps when unrestricted', () => {
    expect(tourSteps({ enterpriseMode: false, remoteAccessRestricted: false })).toEqual([
      'welcome',
      'providers',
      'changes',
      'workStatus',
      'lead',
      'remote',
    ]);
  });

  test('hides providers in enterprise mode and hides remote when restricted', () => {
    expect(tourSteps({ enterpriseMode: true, remoteAccessRestricted: false })).toEqual([
      'welcome',
      'changes',
      'workStatus',
      'lead',
      'remote',
    ]);
    expect(tourSteps({ enterpriseMode: true, remoteAccessRestricted: true })).toEqual([
      'welcome',
      'changes',
      'workStatus',
      'lead',
    ]);
  });
});

describe('tour visibility gates', () => {
  const baseAuto = {
    seen: false,
    policyKnown: true,
    skipOnboarding: false,
    projectsReady: true,
    hasProjects: false,
    blocked: false,
    isMobile: false,
  };

  test('auto-opens only when every gate passes', () => {
    expect(shouldAutoOpenTour(baseAuto)).toBe(true);
    expect(shouldAutoOpenTour({ ...baseAuto, seen: true })).toBe(false);
    expect(shouldAutoOpenTour({ ...baseAuto, policyKnown: false })).toBe(false);
    expect(shouldAutoOpenTour({ ...baseAuto, skipOnboarding: true })).toBe(false);
    expect(shouldAutoOpenTour({ ...baseAuto, projectsReady: false })).toBe(false);
    expect(shouldAutoOpenTour({ ...baseAuto, hasProjects: true })).toBe(false);
    expect(shouldAutoOpenTour({ ...baseAuto, blocked: true })).toBe(false);
    expect(shouldAutoOpenTour({ ...baseAuto, isMobile: true })).toBe(false);
  });

  test('marks existing users seen only after policy and projects load without skip flag', () => {
    expect(shouldMarkExistingUserSeen({
      seen: false,
      policyKnown: true,
      skipOnboarding: false,
      projectsReady: true,
      hasProjects: true,
    })).toBe(true);
    expect(shouldMarkExistingUserSeen({
      seen: false,
      policyKnown: true,
      skipOnboarding: true,
      projectsReady: true,
      hasProjects: true,
    })).toBe(false);
    expect(shouldMarkExistingUserSeen({
      seen: false,
      policyKnown: false,
      skipOnboarding: false,
      projectsReady: true,
      hasProjects: true,
    })).toBe(false);
  });

  test('allows replay on desktop even when policy has not loaded and opens requested tour once not loading', () => {
    expect(canReplayTour({ known: true, isMobile: false, isCapacitor: false, isHostedMobile: false })).toBe(true);
    expect(canReplayTour({ known: false, isMobile: false, isCapacitor: false, isHostedMobile: false })).toBe(true);
    expect(canReplayTour({ known: true, isMobile: true, isCapacitor: false, isHostedMobile: false })).toBe(false);
    expect(canReplayTour({ known: true, isMobile: false, isCapacitor: true, isHostedMobile: false })).toBe(false);
    expect(canReplayTour({ known: true, isMobile: false, isCapacitor: false, isHostedMobile: true })).toBe(false);
    expect(shouldOpenTour({ requested: true, autoOpen: false, policyKnown: false, policyLoading: false })).toBe(true);
    expect(shouldOpenTour({ requested: true, autoOpen: false, policyKnown: false, policyLoading: true })).toBe(false);
    expect(shouldOpenTour({ requested: false, autoOpen: true, policyKnown: false, policyLoading: false })).toBe(false);
    expect(shouldOpenTour({ requested: false, autoOpen: true, policyKnown: true, policyLoading: false })).toBe(true);
  });
});
