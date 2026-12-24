// A secret ritual's cards and rolls, for the GMs only. Each step passes these itself, so nothing else happening on this client is affected.
import { MODULE_ID } from "./runtime-utils.js";
import { gmUserIds } from "./native-damage-receipt.js";

/** card: for ChatMessage.create. roll: for a statistic's roll, or roll.toMessage's options. */
export const privacy = gmOnly => gmOnly ? { card: { whisper: gmUserIds() }, roll: { rollMode: "gmroll", messageMode: "gm" } } : { card: {}, roll: {} };
/** Whether an Effect came from a secret ritual: its controls' cards and rolls stay with the GMs too. */
export const isGmOnly = effect => effect?.flags?.[MODULE_ID]?.ritualDegrees?.gmOnly === true;
