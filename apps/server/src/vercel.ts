import { getRequestListener } from "@hono/node-server";
import { createFunctionHandler } from "./function.js";

const handle = createFunctionHandler();

export default getRequestListener((request) => handle(request));
