export const SETTINGS_PANEL_STYLES = `
  :host { display: block; }
  .set-group.gap { margin-top: 30px; }
  .set-ctrl input.num { width: 90px; text-align: right; }
  .set-note.warn { margin-top: 6px; }
  /* The first group sits under the section header (the global :first-child rule would glue it to the header line). */
  .panel > .set-group:first-child { margin-top: 26px; }
  .grp-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-sm); }
  .grp-title { display: inline-flex; align-items: center; gap: var(--space-sm); }
  .key-badge { padding: var(--space-xs) var(--space-sm); border: 1px solid var(--line-2); border-radius: 5px; background: rgba(255, 255, 255, 0.03); color: var(--text); font-family: inherit; font-size: var(--fs-xs); letter-spacing: 0; text-transform: none; }
  .set-intro { margin: var(--space-sm) 0 var(--space-xs); color: var(--text-2); font-size: var(--fs-sm); line-height: 1.5; }
  .set-note.foot { margin-top: 22px; }
  .profile-now { display: inline-flex; align-items: center; gap: var(--space-xs); color: var(--copper-2); font-size: var(--fs-sm); }
`;
