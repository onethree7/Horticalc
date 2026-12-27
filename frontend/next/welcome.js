// Shown once, on the first start: what Horticalc does and where the guide is.
import * as api from "../app/api.js";
import { storageGet, storageSet } from "../app/storage.js";
import { t } from "../i18n/runtime.js";
import { platform } from "./platform.js";
import { data } from "./store.js";
import { formula, h, openSheet } from "./ui.js";

// The first example of the guide: 100 g CALCINIT in 100 L.
const EXAMPLE = [["Ca", 186, "is-full"], ["NO3-N", 144, "is-most"], ["NH4-N", 11, "is-trace"]];

/** The browser storage of the desktop window depends on its port, so the preferences remember it too. */
function remember() {
  storageSet(platform.welcomeKey, true);
  api.persistPreferences({ welcomed: true }).then((preferences) => { data.preferences = preferences; }).catch(() => {});
}

export function showWelcome() {
  if (!platform.guide || data.preferences.welcomed || storageGet(platform.welcomeKey, false)) return;
  const amounts = t("ui.welcome.example").split(/(100 g|100 L)/).map((part) => (/^100 [gL]$/.test(part) ? h("b", {}, part) : part));
  const { close } = openSheet({
    title: t("ui.welcome.title"), class: "welcome",
    body: h("div", { class: "stack" },
      h("p", {}, t("ui.welcome.intro")),
      h("figure", { class: "welcome-example" },
        h("figcaption", {}, amounts),
        h("dl", {}, EXAMPLE.map(([label, value, size]) => h("div", {}, h("dt", {}, formula(label)), h("dd", {}, h("i", { class: size }), h("b", {}, value), " mg/L"))))),
      h("p", { class: "muted" }, t("ui.welcome.guideNote")),
      h("p", { class: "muted" }, platform.stage ? t("ui.mix.stage", { stage: platform.stage }) : t("ui.welcome.check"))),
    footer: [
      h("button", { type: "button", class: "btn", onClick: () => close() }, t("ui.welcome.start")),
      h("a", { class: "btn btn-main", href: platform.guide, target: "_blank", rel: "noopener", autofocus: true, onClick: () => close() }, t("ui.openGuide")),
    ],
    onClose: () => { remember(); platform.onWelcomed(); },
  });
}
