import { createMindPeekApp } from "../server/index.js";

const { app, store, knowledgeSync, hybridEngine } = createMindPeekApp();

export default async function handler(req, res) {
  await Promise.allSettled([
    store.initRemote(),
    knowledgeSync
      ?.syncFromRemote()
      .then((synced) => {
        if (synced) hybridEngine.refreshCalibrator();
      }),
  ]);
  return app(req, res);
}
