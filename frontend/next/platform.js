// What an embedding can change without touching the interface itself.
export const platform = {
  classicInterface: true,
  /** Shown next to the name, for example for a preview. */
  stage: "",
  /** Address of a guide. Without one, no link to it is shown. */
  guide: "",
  /** Runs once after the interface has started. */
  onStart: () => {},
  /** Extra content for the settings sheet. */
  settingsSection: () => null,
};
