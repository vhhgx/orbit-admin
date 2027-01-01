import type { BusinessModule } from "../modules/atelier/module-types.js";
import mod0 from "./equipment/index.js";

// The local module installer maintains this explicit build-time registry.
export const extensions: BusinessModule[] = [mod0];
