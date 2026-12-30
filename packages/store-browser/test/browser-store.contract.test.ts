import "fake-indexeddb/auto";
import { createId } from "@sorot/core";
import { runStoreContractTests } from "@sorot/store-contract";
import { createBrowserStore } from "../src/index.js";

runStoreContractTests("BrowserStore (Dexie / IndexedDB)", async () => {
  return createBrowserStore(`sorot-test-${createId()}`);
});
