// What an embedding can change without touching the interface itself.
export const platform = {
  classicInterface: true,
  /** Name of an edition. It stands next to the application name together with the version. */
  edition: "",
  /** Shown next to the name, for example for a preview. */
  stage: "",
  /** Address of the guide. Without one, neither the links nor the welcome are shown. */
  guide: "https://docs.horticalc.com/",
  /** Where this browser remembers that the welcome was closed. */
  welcomeKey: "horticalc.next.welcome",
  /** Runs when the welcome is closed. */
  onWelcomed: () => {},
  /** Extra content for the settings sheet. */
  settingsSection: () => null,
};
