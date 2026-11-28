import type { IncomingMessage, ServerResponse } from "node:http";
import { jamHandler } from "../server/jam.js";

export default function handler(req: IncomingMessage, res: ServerResponse) {
	return jamHandler(req, res);
}
