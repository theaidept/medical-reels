import "@fontsource/inter/700.css";
import "@fontsource/inter/900.css";
import "@fontsource/noto-color-emoji/emoji-400.css";
import { continueRender, delayRender } from "remotion";

// Bundled fonts: preview and export must never fall back to whatever the machine has.
const h = delayRender("Loading fonts");
Promise.all([document.fonts.load('700 40px "Inter"'), document.fonts.load('900 40px "Inter"')]).then(() => continueRender(h));
