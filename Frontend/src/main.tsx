import "@fontsource/ibm-plex-sans-arabic/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@fontsource/ibm-plex-sans-arabic/500.css";
import "@fontsource/ibm-plex-sans-arabic/600.css";
import "@fontsource/ibm-plex-sans-arabic/700.css";
import "./design-system/base.css";
import "./design-system/rtl.css";
// ?demo=1 runs the real app on recorded data (for the product mockups on the public site): the demo layer must be
// in place before any module reads storage or calls the API, so the app itself loads after it.
const demo = new URLSearchParams(location.search).has("demo");
(demo ? import("./demo/install").then((m) => m.install()) : Promise.resolve()).then(() => import("./boot"));
