
import { connectLambda, getStore } from "@netlify/blobs";

const STORE_NAME = "siaw-fixture-finder-cache";
const TEST_KEY = "siaw-fixture-finder-diagnostic-check";

function respond(statusCode, data) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    },
    body: JSON.stringify(data)
  };
}

export const handler = async event => {
  let stage = "starting";

  try {
    stage = "connecting Netlify Blobs";
    connectLambda(event);

    stage = "opening cache store";
    const store = getStore(STORE_NAME);

    stage = "writing diagnostic test";
    await store.setJSON(TEST_KEY, {
      test: true,
      checkedAt: new Date().toISOString()
    });

    stage = "reading diagnostic test";
    const result = await store.get(TEST_KEY, {
      type: "json"
    });

    stage = "cleaning up";
    await store.delete(TEST_KEY);

    return respond(200, {
      ok: true,
      message: "Netlify Blobs connection and read/write test passed.",
      result
    });
  } catch (error) {
    return respond(500, {
      ok: false,
      failed_stage: stage,
      error: error?.message || String(error)
    });
  }
};
