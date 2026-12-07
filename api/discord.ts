import { createServer } from "node:http";
import { discordHandler } from "../server/discord/http.js";
import { attachPresence } from "../server/discord/socket.js";

const server = createServer(discordHandler);
attachPresence(server);
export default server;
