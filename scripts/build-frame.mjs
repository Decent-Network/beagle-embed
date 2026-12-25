// Writes frame/beagle-frame.html from src/frame.js (the default lists). Run after changing src/frame.js.
import { writeFileSync } from "node:fs";
import { FRAME_HTML } from "../src/frame.js";
writeFileSync(new URL("../frame/beagle-frame.html", import.meta.url), FRAME_HTML);
