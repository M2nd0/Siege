/** Tutorial completion (TECH_PLAN §12.4): +200 XP once for logged-in players, a flag for guests. */
import { authToken, supabase } from '../auth/supabase';

const FLAG = 'siege.tutorialDone';

export interface TutorialReward {
  /** XP actually granted (0 for guests and repeat runs). */
  xp: number;
  guest: boolean;
  /** The server could not be reached; the flag is set anyway. */
  offline: boolean;
}

export const tutorialSeen = (): boolean => {
  try {
    return globalThis.localStorage?.getItem(FLAG) === '1';
  } catch {
    return false;
  }
};

export const markTutorialSeen = (): void => {
  try {
    globalThis.localStorage?.setItem(FLAG, '1');
  } catch {
    /* ignore */
  }
};

export async function completeTutorial(): Promise<TutorialReward> {
  markTutorialSeen();
  try {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return { xp: 0, guest: true, offline: false };
    const res = await fetch('/api/tutorial-done', {
      method: 'POST',
      headers: { authorization: `Bearer ${await authToken()}` },
    });
    if (!res.ok) return { xp: 0, guest: false, offline: true };
    const j = (await res.json()) as { granted?: boolean; xpGained?: number };
    return { xp: j.granted ? (j.xpGained ?? 0) : 0, guest: false, offline: false };
  } catch {
    return { xp: 0, guest: true, offline: true };
  }
}

const PROMPT = 'siege.tutorialPrompt';
export const tutorialPromptDismissed = (): boolean => {
  try {
    return globalThis.localStorage?.getItem(PROMPT) === '1';
  } catch {
    return false;
  }
};
export const dismissTutorialPrompt = (): void => {
  try {
    globalThis.localStorage?.setItem(PROMPT, '1');
  } catch {
    /* ignore */
  }
};
