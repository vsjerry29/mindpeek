import { createMindPeekApp } from "../server/index.js";

const { app, store } = createMindPeekApp();

export default async function handler(req, res) {
  try {
    await store.initRemote();
  } catch {
    // Allow local fallback path when optional remote DB sync is unconfigured
  }
  return app(req, res);
}
