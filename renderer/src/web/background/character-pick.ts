// Decides whose level-up the app follows when no character is set. Pure: tested by `npm run test:character`.

// After the character selection screen a party member often levels first; two level-ups in a row of the same
// name, before ours, confirm a real switch (checked against a real Client.txt with party play).
export const SWITCH_AFTER_LOGIN = 2;

export interface PickState {
  // Character shown now ('' = none yet).
  current: string;
  // Current came from the saved level, not from this log.
  seeded: boolean;
  // A character name is set in the settings (the log reader already drops the others).
  configured: boolean;
  // The player went through the login/character selection screen and the current one has not leveled since.
  afterLogin: boolean;
  // Level-ups in a row of this event's character since that screen, this one included.
  timesSinceLogin: number;
}

export interface LevelSeen {
  character: string;
  level: number;
  initial?: boolean;
}

// A party member also levels up in the log, so another name only takes over when it is new (level ≤ 2)
// or keeps leveling right after the character selection screen, where a switch really happens.
export function acceptLevel(s: PickState, ev: LevelSeen): boolean {
  if (s.configured || s.seeded || !s.current || ev.initial) return true;
  if (ev.character === s.current) return true;
  return ev.level <= 2 || (s.afterLogin && s.timesSinceLogin >= SWITCH_AFTER_LOGIN);
}
