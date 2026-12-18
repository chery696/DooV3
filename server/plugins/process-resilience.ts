/**
 * Nitro plugin: install process-level guards on the deployed server so a stray
 * rejected promise or non-fatal exception is logged safely instead of bringing
 * the whole process down (and never leaks to visitors).
 */
import { definePlugin } from "nitro";
import { installProcessGuards } from "../../src/lib/resilience.server";

export default definePlugin(() => {
  installProcessGuards();
});
