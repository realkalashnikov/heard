import { createServer } from 'node:http';
import { accountHandler } from '../server/account/http.js';

export default createServer(accountHandler);
